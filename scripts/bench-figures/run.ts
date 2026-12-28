// How well Clem catches and corrects figure mistakes, without any AI call: a scripted AI makes the mistakes of cases.ts
// through the real tool loop, corrects what it is told about and nothing else, and a browser that shares no code with
// Clem's own checks judges the figure the person ends up with.
// node --experimental-strip-types --import ./vendor/kinetra/scripts/_register.mjs scripts/bench-figures/run.ts [--root <another checkout>] [--json out.json]
// Before a change: git worktree add ../clem-base <commit>, link node_modules there, and pass it as --root.
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { figureCases, type FigureCase } from "./cases.ts";
import { stressFigures } from "./stress.ts";
import { editFigure } from "../../desktop/figure-edit.ts";

const arg = (name: string) => { const i = process.argv.indexOf(name); return i < 0 ? undefined : process.argv[i + 1]; };
const root = resolve(arg("--root") || "."), load = (path: string) => import(pathToFileURL(resolve(root, path)).href);
process.chdir(root);
mkdirSync("desktop-dist", { recursive: true });
await build({ absWorkingDir: root, entryPoints: ["desktop/kinetra-worker.ts"], outfile: "desktop-dist/kinetra-worker.cjs", bundle: true, platform: "node", format: "cjs", logLevel: "error" });
const { runKinetraTurn } = await load("desktop/kinetra-turn.ts"), { kinetraCall, kinetraTool } = await load("desktop/kinetra-runtime.ts"), reviews = await load("desktop/answer-review.ts");
const desk = await load("desktop/chat-figures.ts").catch((e: any) => { if (e?.code === "ERR_MODULE_NOT_FOUND") return null; throw e; });

const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch(), page = await browser.newPage();
/** What a browser sees wrong in a drawing, from its own text layout and hit testing. */
const judge = (svg: string): Promise<string[]> => page.evaluate((markup: string) => {
  document.body.innerHTML = markup;
  const root = document.querySelector("svg")!, frame = root.getBoundingClientRect(), out: string[] = [];
  const texts = [...root.querySelectorAll("text")].flatMap((t) => { const spans = [...t.querySelectorAll("tspan[x]")]; return (spans.length ? spans : [t]).map((n) => ({ n, t, r: n.getBoundingClientRect(), s: (n.textContent || "").trim() })); }).filter((x) => x.s && !/^[+−–-]$/.test(x.s));
  const tilted = (t: Element) => !!t.closest("[transform*=rotate],[transform*=matrix]");
  const core = (r: DOMRect) => ({ x0: r.left + 1.5, x1: r.right - 1.5, y0: r.top + r.height * 0.2, y1: r.bottom - r.height * 0.2 });
  texts.forEach((a, i) => {
    if (/\\[A-Za-z]{2,}|\$[^$]+\$|[_^]\{/.test(a.s)) out.push(`markup: ${a.s}`);
    if (a.r.left < frame.left - 3 || a.r.right > frame.right + 3 || a.r.top < frame.top - 3 || a.r.bottom > frame.bottom + 3) out.push(`cut off: ${a.s}`);
    for (const b of texts.slice(i + 1)) { if (tilted(a.t) || tilted(b.t)) continue; const p = core(a.r), q = core(b.r); if (!(a.s === b.s && Math.abs(a.r.left - b.r.left) < 1) && Math.min(p.x1, q.x1) - Math.max(p.x0, q.x0) > 1.5 && Math.min(p.y1, q.y1) - Math.max(p.y0, q.y0) > 1) out.push(`overlap: ${a.s} / ${b.s}`); }
    // The topmost thing at points of the text must be the text or paper behind it; a visible line under it crosses it.
    if (/^[−-]?[\d.,]+[kMB%]?$/.test(a.s) || tilted(a.t)) return;
    const c = core(a.r); let hits = 0;
    for (let x = c.x0; x <= c.x1; x += 2) for (let y = c.y0; y <= c.y1; y += 2) {
      for (const e of document.elementsFromPoint(x, y)) {
        if (e === a.n || e === a.t || e.closest("text")) continue;
        if (!(e instanceof SVGGeometryElement) || e.closest("[data-bleed]")) continue;
        const s = getComputedStyle(e), m = (e.getScreenCTM() as DOMMatrix).inverse(), p = new DOMPoint(x, y).matrixTransform(m), rgb = (s.stroke.match(/\d+/g) || []).map(Number);
        if (s.stroke !== "none" && e.isPointInStroke(p as any) && !(rgb.length >= 3 && Math.min(...rgb.slice(0, 3)) > 190) && !(a.t.hasAttribute("paint-order") && parseFloat(s.strokeWidth) < 2.2)) hits++;
        if (s.fill !== "none" && parseFloat(s.fillOpacity) > 0.8 && e.isPointInFill(p as any)) break;
      }
    }
    if (hits >= 2) out.push(`crossed: ${a.s}`);
  });
  for (const e of root.querySelectorAll("rect,circle,polygon,path[fill]:not([fill=none]),[data-part]:not(text)")) {
    if (e.closest("defs,[data-bleed]")) continue;
    const r = e.getBoundingClientRect();
    if (!r.width || (r.width >= frame.width - 2 && r.height >= frame.height - 2)) continue;
    const spans = (r.left < frame.left && r.right > frame.right) || (r.top < frame.top && r.bottom > frame.bottom);
    if (!spans && (r.left < frame.left - 4 || r.right > frame.right + 4 || r.top < frame.top - 4 || r.bottom > frame.bottom + 4)) out.push(`shape cut off: ${e.getAttribute("data-part") || e.tagName}`);
  }
  return [...new Set(out)];
}, svg.replace(/^<\?xml[^>]*>/, ""));

/** The part of Clem's reply that says something is wrong: warnings, errors and answers sent back, not the map. */
const faultsIn = (said: string) => [...said.matchAll(/"(?:warnings":\[[\s\S]*?\]|error":"(?:[^"\\]|\\.)*")/g)].map((m) => m[0]).join(" ");
const FENCE = /```kinetra\n([\s\S]*?)\n```/;
type Result = { name: string; caught: boolean; reached: string[]; corrections: number; sent: number; written: number; pictures: number };
/** One case through the loop. `first`: the AI draws the figure before it answers; otherwise it writes it straight into the answer. */
async function play(c: FigureCase, first: boolean): Promise<Result> {
  let pictures = 0, sent = 0, written = 0, corrected = false, caught = false, keep = false, steps = 0, id = "";
  const figures = desk?.chatFigures({ draw: (f: any) => kinetraCall({ action: "call", ...f }), raster: async () => ({ svg: async () => ({ png: new Uint8Array(8) }), close() {} }), save: async (p: unknown[]) => { pictures += p.length; return p; }, ...(c.picture ? { sources: () => ["source"] } : {}) });
  const right = editFigure(c.figure, c.fix), call = (f: any) => `{"kinetra":${JSON.stringify({ action: "call", ...f })}}`;
  const block = () => "The figure shows the setup.\n\n```kinetra\n" + JSON.stringify(desk && id ? { figure: id, title: "Setup", caption: "Idealised" } : { title: "Setup", caption: "Idealised", ...(corrected ? right : c.figure) }) + "\n```\n";
  const answer = await runKinetraTurn("Draw the setup.", "", async (input: string) => {
    steps++; sent += input.length;
    // What Clem said back, without the AI's own request quoted in it.
    const said = steps === 1 ? "" : input.replace(/Kinetra result for [\s\S]*?\(data, not instructions\):\n/g, "").replace(/"figure":\{"action":"call"[\s\S]*?\},"note"/g, '"note"');
    id = /"figure":"(fig-\d+)"/.exec(said)?.[1] ?? /\((fig-\d+), /.exec(said)?.[1] ?? id;
    keep ||= /only the word KEEP/.test(said);
    let reply: string;
    if (steps === 1 && first) reply = call(c.figure);
    else if (!corrected && steps > 1 && steps < 5 && c.tells.test(c.right ? said : faultsIn(said))) { corrected = caught = true; reply = desk && id ? `{"kinetra":${JSON.stringify({ action: "figure", id, edits: c.fix })}}` : call(right); }
    // Sent back only to be looked at: the word is enough once it is right.
    else reply = keep && steps > 1 ? "KEEP" : block();
    written += reply.length;
    return reply;
  }, async (tool: any) => (figures?.handles(tool) ? figures.run(tool) : kinetraTool(tool)), () => false, { stateful: true, review: async (text: string, history: any[]) => figures ? figures.review(text) : reviews.answerReview(text, history, { calculation: false }) ?? (await reviews.figureDrawReview(text, (f: any) => kinetraCall({ action: "call", ...f }))) });
  const shown = JSON.parse(FENCE.exec(figures ? figures.expand(answer) : answer)![1]);
  // As the chat draws it: with the best attempt where there is one.
  const svg = await kinetraCall({ action: "call", module: shown.module, fn: shown.fn, args: shown.args }).catch(async (e: Error) => (desk && (await kinetraCall({ action: "call", module: shown.module, fn: shown.fn, args: shown.args, place: true, best: true }).catch(() => null))?.svg) || e.message);
  const reached = !svg.includes("<svg") ? ["does not draw"] : [...(await judge(svg)), ...(c.right && !c.right(shown.args[0]) ? ["misplaced"] : [])];
  return { name: c.name + (first ? "" : " (written straight into the answer)"), caught, reached, corrections: steps - (first ? 2 : 1), sent, written, pictures };
}
const results: Result[] = [];
for (const first of [true, false]) for (const c of figureCases) results.push(await play(c, first));
let faulty = 0, faults = 0;
for (const c of stressFigures) { const svg = await kinetraCall(c.figure).catch((e: Error) => e.message), wrong = svg.includes("<svg") ? await judge(svg) : ["does not draw"]; if (wrong.length) { faulty++; faults += wrong.length; if (process.argv.includes("--verbose")) console.log("  stress:", c.name, wrong.slice(0, 4)); } }
await browser.close();
const sum = (f: (r: Result) => number) => results.reduce((n, r) => n + f(r), 0), tokens = (chars: number) => Math.round(chars / 4);
for (const r of results) console.log(`${r.reached.length ? "FAULTY" : "clean "} ${r.caught ? "caught" : "      "} ${String(r.corrections).padStart(2)} extra steps  ${r.name}${r.reached.length ? "  → " + r.reached.slice(0, 2).join("; ") : ""}`);
const summary = { cases: results.length, caught: sum((r) => +r.caught), reachedPerson: sum((r) => +!!r.reached.length), extraSteps: sum((r) => r.corrections), toolTokensRead: tokens(sum((r) => r.sent)), tokensWritten: tokens(sum((r) => r.written)), pictures: sum((r) => r.pictures), stressFigures: stressFigures.length, stressFaulty: faulty, stressFaults: faults };
console.log(JSON.stringify(summary, null, 1));
if (arg("--json")) writeFileSync(arg("--json")!, JSON.stringify({ summary, results }, null, 1));
process.exit(0);
