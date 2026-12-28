import { test, before } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdirSync, renameSync, rmSync } from "node:fs";
import { kinetraCall, kinetraTool, composeGuide, kinetraInstructions } from "../../desktop/kinetra-runtime.ts";
import { runKinetraTurn } from "../../desktop/kinetra-turn.ts";
import { auditFigure, holds, warningText, withinFrame } from "../../desktop/figure-audit.ts";
import { chatFigures, ruled } from "../../desktop/chat-figures.ts";
import { editFigure, editModel } from "../../desktop/figure-edit.ts";
import { mapText, placementFromReport, toWorld, type Placement } from "../../desktop/figure-placement.ts";
import { FIGURE_ATTEMPTS } from "../../desktop/figure-retry.ts";
import { illustrationRecipes, diagramRecipes } from "../../desktop/kinetra-recipes.ts";
import { stressFigures } from "../../scripts/bench-figures/stress.ts";

before(async () => {
  mkdirSync("desktop-dist", { recursive: true });
  const tmp = `desktop-dist/kinetra-worker.${process.pid}.tmp`;
  await build({ entryPoints: ["desktop/kinetra-worker.ts"], outfile: tmp, bundle: true, platform: "node", format: "cjs" });
  try { renameSync(tmp, "desktop-dist/kinetra-worker.cjs"); } catch { rmSync(tmp, { force: true }); }
});
const canvas = { width: 800, height: 500, world: { xMin: 0, xMax: 8, yMin: 0, yMax: 5 } };
const plant = () => ({ module: "clem", fn: "compose", args: [{ canvas, elements: [{ id: "tank", type: "tank", at: { x: 2, y: 1 }, w: 2, h: 2, label: "Tank" }, { id: "pump", type: "pump", at: { x: 5, y: 1.5 }, r: 0.45, label: "Pump" }] }] as any[] });
const draw = (f: any) => kinetraCall({ action: "call", ...f });
/** A desk whose pictures are only counted: the real drawing window needs Electron. */
const desk = (more: object = {}) => {
  const shots: string[] = [];
  const figures = chatFigures<string>({ draw, raster: async () => ({ svg: async (svg) => { shots.push(svg); return { png: new Uint8Array(10) }; }, close() {} }), save: async (p) => p.map((x) => x.name), ...more });
  return { figures, shots };
};
const svgOf = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100" width="200" height="100"><rect width="200" height="100" fill="#ffffff"/>${body}</svg>`;
const codes = (body: string) => auditFigure(svgOf(body)).map((w) => w.code);
const label = (x: number, y: number, text: string, more = "") => `<text x="${x}" y="${y}" font-size="12"${more}>${text}</text>`;

test("the audit names overlapping, crossed, hidden and cut-off content, and leaves clean drawings alone", () => {
  assert.deepEqual(codes(label(20, 40, "Pressure") + label(20, 70, "Volume")), []);
  assert.deepEqual(codes(label(20, 40, "Pressure") + label(35, 44, "Volume")), ["text-overlap"]);
  assert.deepEqual(codes('<line x1="0" y1="36" x2="150" y2="36" stroke="#000"/>' + label(20, 40, "Pressure")), ["text-on-line"]);
  assert.deepEqual(codes(label(20, 40, "Pressure") + '<rect x="10" y="20" width="80" height="30" fill="#cccccc"/>'), ["text-hidden"]);
  assert.deepEqual(codes(label(170, 40, "Pressure")), ["text-clipped"]);
  assert.deepEqual(codes('<circle cx="195" cy="50" r="30" fill="#cc0000"/>'), ["content-clipped"]);
  // Grid lines, a line behind the label's own paper, axis numbers, charge signs and content cut to a clip path are drawn that way on purpose.
  assert.deepEqual(codes('<line x1="0" y1="36" x2="150" y2="36" stroke="#e3e6ea"/>' + label(20, 40, "Pressure")), []);
  assert.deepEqual(codes('<line x1="0" y1="36" x2="150" y2="36" stroke="#000"/><rect x="15" y="25" width="80" height="22" fill="#fff"/>' + label(20, 40, "Pressure")), []);
  assert.deepEqual(codes('<line x1="25" y1="0" x2="25" y2="90" stroke="#000"/>' + label(20, 40, "−1.5") + label(60, 40, "+") + label(62, 40, "+")), []);
  assert.deepEqual(codes('<g clip-path="url(#c)"><circle cx="195" cy="50" r="30" fill="#cc0000"/></g>'), []);
  // Rotated text is measured as it lies: this axis title stands beside the line, not across it.
  assert.deepEqual(codes('<line x1="30" y1="0" x2="30" y2="100" stroke="#000"/><text transform="translate(14 50) rotate(-90)" font-size="12" text-anchor="middle">Pressure (kPa)</text>'), []);
  // A fault says how far to move, and moving that far is clean.
  const [w] = auditFigure(svgOf(label(20, 40, "Pressure") + label(35, 44, "Volume")));
  assert.match(w.suggestion!, /^Move "Volume" .*px (?:right|left|up|down)/);
});

test("the frame takes in a label just past its edge, and leaves one that is far too long as a fault", () => {
  const near = svgOf(label(150, 40, "Pressure drop")), grown = withinFrame(near);
  assert.deepEqual(auditFigure(near).map((w) => w.code), ["text-clipped"]);
  assert.deepEqual(auditFigure(grown), []);
  assert.match(grown, /<rect x="0" y="0" width="2\d\d" height="100" fill="#ffffff"\/>/, "on the same paper");
  const far = svgOf(label(150, 40, "A label that is far longer than the whole figure it stands in"));
  assert.equal(withinFrame(far), far);
  assert.equal(withinFrame(svgOf(label(20, 40, "ok"))), svgOf(label(20, 40, "ok")));
});

test("long labels, many parts and extreme values draw with nothing overlapping or cut off", async () => {
  for (const c of stressFigures) assert.deepEqual(auditFigure(await draw(c.figure)).map((w) => w.message), [], c.name);
  for (const r of [...illustrationRecipes, ...diagramRecipes.filter((r) => r.figure.fn !== "visual")]) assert.deepEqual(auditFigure(await draw(r.figure)).map((w) => w.message), [], r.name);
});

test("labels an AI writes in LaTeX print as figures do, in every renderer, and markup that remains is a fault", async () => {
  const { tidyFigureText, plainFigureText, figureText, rawMarkup, setRawMarkup } = await import("../../core/figure-text.ts");
  const cases: [string, string][] = [["$F_N = mg\\cos\\theta$", "F_{N} = mg cos θ"], ["v_0^2", "v_{0}^{2}"], ["\\frac{1}{2}mv^2", "½mv^{2}"], ["\\sqrt{2gh}", "√(2gh)"], ["x_{max}", "x_{max}"], ["10^{-6} m", "10^{−6} m"], ["\\Delta x", "Δx"], ["R_{eq} = 4 \\Omega", "R_{eq} = 4 Ω"], ["ΣF_x = 0", "ΣF_{x} = 0"], ["4i_o", "4i_{o}"], ["\\frac{a+b}{c}", "(a+b)/c"],
    // Ordinary text is left alone: names, prices, paths, code, Arabic.
    ["user_id", "user_id"], ["$5 and $6", "$5 and $6"], ["C:\\temp\\new", "C:\\temp\\new"], ["if (x) { y }", "if (x) { y }"], ["السرعة الابتدائية", "السرعة الابتدائية"]];
  for (const [raw, want] of cases) { assert.equal(tidyFigureText(raw), want); assert.equal(tidyFigureText(want), want); assert.ok(!rawMarkup(plainFigureText(raw)), raw); }
  assert.deepEqual(figureText("\\vec{F}_{net}"), [{ text: "F", shift: 0, bold: true }, { text: "net", shift: 1 }]);
  assert.deepEqual(auditFigure(svgOf(label(20, 40, "$V_{th}$"))).map((w) => w.code), ["raw-markup"]);
  assert.match(setRawMarkup(svgOf(label(20, 40, "x_{max}"))), /<tspan>x<\/tspan><tspan dy="[\d.]+" font-size="8.4">max<\/tspan>/);
  const all = cases.slice(0, 10).map(([raw]) => raw);
  const figures = [
    { module: "clem", fn: "illustration", args: [{ items: all.map((l, i) => ({ type: "point", x: i % 4, y: Math.floor(i / 4), label: l })) }] },
    { module: "clem", fn: "flowchart", args: [{ title: all[0], nodes: all.map((l, i) => ({ id: "n" + i, label: l })), edges: [{ from: "n0", to: "n1", label: all[2] }] }] },
    { module: "clem", fn: "chart", args: [{ labels: all, series: [{ name: all[4], values: all.map((_, i) => i + 1) }], xLabel: all[4], yLabel: all[2] }] },
    { module: "clem", fn: "visual", args: [{ kind: "plot", title: "T", x: { min: 0, max: 5, label: all[4] }, y: { min: 0, max: 5, label: all[1] }, layers: [{ type: "text", x: 2, y: 2, text: all[0] }, { type: "point", x: 1, y: 1, label: all[4] }] }] },
    { module: "clem", fn: "plot", args: [{ title: "$V_{th}$", xRange: [0, 1], xLabel: "x_{max}", functions: [{ expression: "x", label: "\\frac{1}{2}mv^2" }] }] },
    { module: "diagram/freebody", fn: "renderFBD", args: [{ bodyPosition: { x: 0, y: 0 }, bodySize: { w: 2, h: 1.2 }, bodyLabel: "m_1", frameAngleDeg: 0, forces: [{ point: { x: 0, y: 0 }, components: { x: 0, y: 40 }, magnitude: 40, unit: "N", label: "$F_N = mg\\cos\\theta$" }], world: { xMin: -5, xMax: 5, yMin: -4, yMax: 4 }, width: 520, height: 420 }] },
  ];
  for (const f of figures) assert.deepEqual(auditFigure(await draw(f)).filter((w) => w.code === "raw-markup").map((w) => w.message), [], f.fn);
  assert.ok((await draw(figures[3])).includes("mg cos θ"), "a graph with no key keeps the text put on it");
});

test("a text engine sets formulas whole when there is one, and nothing half-made ever leaves it", async () => {
  const { useTextEngine, setLabel, builtSize } = await import("../../core/figure-text.ts");
  const { flowchart } = await import("../../desktop/kinetra-diagrams.ts");
  const { renderIllustration } = await import("../../core/illustration.ts");
  const raw = "$\\frac{T_h - T_c}{T_h}$", private_ = /[\ue000-\uf8ff]/, asked: string[] = [];
  assert.equal(builtSize(raw, 12), null, "without an engine Clem sets it on one line");
  useTextEngine({ typesetText: (s) => { asked.push(s); return "\ue001" + s + "\ue002"; }, isStructured: (t) => private_.test(t), textMetrics: (_t, size) => ({ w: size * 3, above: size * 1.4, below: size * 0.8 }), finishText: (svg) => svg.replace(/>[^<]*[\ue000-\uf8ff][^<]*</, '><tspan x="1" y="2">FORMULA</tspan><') });
  try {
    for (const svg of [flowchart({ title: raw, nodes: [{ id: "a", label: raw }, { id: "b", label: "x_{max}" }], edges: [{ from: "a", to: "b", label: raw }] }), renderIllustration({ items: [{ type: "block", id: "m", x: 0, y: 0, w: 2, h: 1, label: raw }] })]) {
      assert.match(svg, /FORMULA/);
      assert.ok(!private_.test(svg));
    }
    assert.ok(asked.every((s) => s === raw), "ordinary labels stay Clem's own");
    assert.equal(setLabel("x_{max}", 0, 0, 12, ""), null);
  } finally { useTextEngine(null); }
  // Runs that each carry their own place (a fraction's top and bottom) are one label to the check, and its bar is not a line through it.
  assert.deepEqual(auditFigure(svgOf('<text x="20" y="40" font-size="12"><tspan x="20" y="34">a</tspan><tspan x="20" y="48">b</tspan></text><path d="M20 38H28" stroke="#000" data-text="1"/>')), []);
});

test("edits change parts by id or place, keep formulas, and apply all or none", () => {
  const model = plant().args[0] as any;
  const moved = editModel(model, [{ op: "move", id: "pump", dx: 1 }, { op: "label", id: "pump", label: { position: "below" } }, { op: "set", id: "tank", props: { h: 1.5, w: null } }, { op: "vars", props: { Q: "2 m" } }, { op: "canvas", props: { world: { xMax: 9 } } }]);
  assert.deepEqual([moved.elements[1].at, moved.elements[1].label, moved.elements[0].h, "w" in moved.elements[0], moved.vars.Q, moved.canvas.world], [{ x: 6, y: 1.5 }, { text: "Pump", position: "below" }, 1.5, false, "2 m", { ...canvas.world, xMax: 9 }]);
  assert.equal(model.elements[1].at.x, 5, "the model given is untouched");
  const more = editModel({ elements: [{ id: "a", type: "block", at: "tank.top" }, { id: "b", type: "block", at: { x: "L/2", y: 0 } }, { id: "c", type: "block", place: { rightOf: "a", gap: 1 } }] }, [{ op: "move", id: "a", dy: 0.5 }, { op: "move", id: "b", dx: -1 }, { op: "add", element: { id: "d" }, after: "a" }, { op: "remove", id: "c" }]);
  assert.deepEqual(more.elements, [{ id: "a", type: "block", at: { ref: "tank.top", dy: 0.5 } }, { id: "d" }, { id: "b", type: "block", at: { x: "(L/2) - 1", y: 0 } }]);
  assert.throws(() => editModel(model, [{ op: "move", id: "pump", dx: 1 }, { op: "move", id: "pmup", dx: 1 }]), /Edit 2 \(move pmup\) there is no part "pmup" \(parts: tank, pump\)\. Nothing was changed/);
  assert.throws(() => editModel({ elements: [{ id: "c", place: { rightOf: "a", gap: 1 } }] }, [{ op: "move", id: "c", dx: 1 }]), /placed by a relation.*"gap"/);
  // Clem's own figures: an illustration's items, a list by place, and a layout that places its parts itself.
  const ill = editFigure({ module: "clem", fn: "illustration", args: [{ items: [{ type: "ground", y: 0 }, { type: "force", at: "m.top", dir: 90, label: "N" }, { type: "block", id: "m", x: 0, y: 1 }] }] }, [{ op: "move", id: "force-2", dx: 0.5 }, { op: "label", id: "force-2", label: { position: "left" } }, { op: "move", id: "m", to: [2, 1] }]).args[0] as any;
  assert.deepEqual(ill.items.slice(1), [{ type: "force", at: { at: "m.top", dx: 0.5 }, dir: 90, label: "N", labelPosition: "left" }, { type: "block", id: "m", x: 2, y: 1 }]);
  const flow = { module: "clem", fn: "flowchart", args: [{ nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }], edges: [{ from: "a", to: "b" }] }] };
  assert.throws(() => editFigure(flow, [{ op: "move", id: "a", dx: 1 }]), /lays its parts out itself/);
  assert.deepEqual((editFigure(flow, [{ op: "remove", id: "b" }]).args[0] as any), { nodes: [{ id: "a", label: "A" }], edges: [] });
  assert.equal((editFigure({ module: "clem", fn: "cycle", args: [{ steps: ["one", "two"] }] }, [{ op: "set", id: "steps[1]", value: "three" }]).args[0] as any).steps[1], "three");
  assert.throws(() => editFigure(flow, [{ op: "set", id: "__proto__", props: { x: 1 } }]), /no part/);
  assert.throws(() => editFigure(flow, []), /"edits" must be a list/);
});

test("Kinetra's own editModel and placement are used as soon as the toolkit has them", () => {
  const calls: any[] = [];
  const kit = (model: any, edits: any) => { calls.push(edits); return { ok: true, model: { ...model, by: "kinetra" } }; };
  assert.equal((editFigure(plant(), [{ op: "remove", id: "pump" }], kit).args[0] as any).by, "kinetra");
  assert.equal((editFigure({ ...plant(), fn: "illustration" }, [{ op: "remove", id: "pump" }], kit).args[0] as any).by, undefined, "only for compositions");
  assert.throws(() => editFigure(plant(), [{ op: "remove", id: "x" }], () => ({ ok: false, errors: [{ message: "no x" }] })), /no x/);
  assert.equal(calls.length, 1);
  // Its tidiness notes are told to the AI with their ready edits, and never hold an answer back.
  const advice = { code: "W_NEARLY_ALIGNED", elements: ["a"], message: "nearly level", fix: [{ op: "move", id: "a", dy: 0.1 }] };
  assert.equal(holds(advice, plant()), false);
  assert.equal(holds({ ...advice, code: "W_CROSSES_PART" }, plant()), true);
  assert.equal(warningText(advice), 'nearly level. Edits: [{"op":"move","id":"a","dy":0.1}]');
  // The agreed shape, as task 1 describes it: the map gives every number in world units.
  const p: Placement = { canvas: { width: 800, height: 500, pxPerWorldUnit: 100, world: canvas.world }, parts: { pump: { type: "pump", box: { x0: 1, y0: 2, x1: 2, y1: 3 }, px: { x0: 100, y0: 200, x1: 200, y1: 300 }, anchors: { inlet: [1, 2.5], outlet: [2, 2.5] } } }, labels: [{ of: "pump", text: "Pump", px: { x0: 100, y0: 305, x1: 150, y1: 320 }, position: "below", leader: false }], free: [{ x0: 4, y0: 0, x1: 8, y1: 5 }], warnings: [] };
  assert.equal(mapText(p), "canvas x 0..8, y 0..5 (+y up), 100 px/unit\nparts x0,y0..x1,y1: pump 1,2..2,3\nlabels: pump \"Pump\" below 1,1.8..1.5,1.95\nfree: 4,0..8,5");
  assert.match(mapText(p, { only: ["pump"] }), /anchors inlet 1,2\.5 outlet 2,2\.5/);
  assert.deepEqual(toWorld(p)!({ x0: 0, y0: 0, x1: 800, y1: 500 }), { x0: 0, y0: 0, x1: 8, y1: 5 });
  assert.equal(placementFromReport(undefined), undefined);
});

test("a drawn figure comes back with its id, map and picture; an edit redraws it; an unchanged one sends no picture", async () => {
  const { figures, shots } = desk();
  const first: any = await figures.run({ action: "call", ...plant() });
  assert.equal(first.figure, "fig-1");
  assert.match(first.map, /canvas x 0\.\.8, y 0\.\.5 \(\+y up\), 100 px\/unit/);
  assert.match(first.map, /pump 5?/);
  assert.match(first.map, /free: /);
  assert.deepEqual(first.attachPictures, ["fig-1.png"]);
  assert.ok(!JSON.stringify(first).includes("<svg") && JSON.stringify(first).length < 1600, "no drawing or model echoed: " + JSON.stringify(first).length);
  assert.match(shots[0], />fig-1<\/text>/);
  const again: any = await figures.run({ action: "call", ...plant() });
  assert.equal(again.figure, "fig-1");
  assert.equal(again.attachPictures, undefined);
  assert.match(again.picture, /unchanged/);
  const moved: any = await figures.run({ action: "figure", id: "fig-1", edits: [{ op: "move", id: "pump", dx: 1 }, { op: "label", id: "pump", label: { position: "below" } }] });
  assert.deepEqual(moved.attachPictures, ["fig-1.png"]);
  assert.match(moved.map, /"Pump" below/);
  assert.equal((figures.get("fig-1")!.args[0] as any).elements[1].at.x, 6);
  assert.match(((await figures.run({ action: "figure", id: "fig-1", parts: ["pump"] })) as any).map, /anchors /);
  assert.equal(((await figures.run({ action: "figure", id: "fig-1", show: "model" })) as any).args[0].elements.length, 2);
  assert.match(((await figures.run({ action: "figure", id: "fig-9" })) as any).error, /no figure "fig-9".*fig-1/);
  assert.equal(await figures.run({ action: "call", module: "clem", fn: "integrateExpression", args: ["2*x", "x", 0, 1] }), 1, "a calculation returns its number as before");
  // Edits that break the figure keep the last version that drew, and are mended by more edits.
  const broken: any = await figures.run({ action: "figure", id: "fig-1", edits: [{ op: "move", id: "pump", to: [2.6, 1.6] }] });
  assert.match(broken.error, /E_COLLISION|E_OVERLAP/);
  assert.match(broken.map, /pump/);
  assert.match(figures.expand('```kinetra\n{"figure":"fig-1"}\n```'), /"x":6/);
  assert.equal(((await figures.run({ action: "figure", id: "fig-1", edits: [{ op: "move", id: "pump", to: [5, 1.5] }] })) as any).rendered, true);
});

test("a composition that never drew is mended by edits, without sending the model again", async () => {
  const { figures } = desk(), bad = plant();
  bad.args[0].elements[1].at = { x: 2.5, y: 1.6 };
  const r: any = await figures.run({ action: "call", ...bad });
  assert.ok(r.error && r.figure === "fig-1" && /edits/.test(r.note));
  assert.equal(((await figures.run({ action: "figure", id: "fig-1", edits: [{ op: "move", id: "pump", dx: 2.5 }] })) as any).rendered, true);
});

test("no picture window, or one that fails, still gives the map; a hung one is given up on", async () => {
  const bare = chatFigures({ draw }), r: any = await bare.run({ action: "call", ...plant() });
  assert.ok(r.map && !r.attachPictures);
  const failing = chatFigures({ draw, raster: async () => { throw Error("no window"); }, save: async (p) => p });
  assert.match(((await failing.run({ action: "call", ...plant() })) as any).picture, /not available/);
});

test("the picture is ruled in the figure's own units and keeps the drawing whole", async () => {
  const placed = await draw({ ...plant(), place: true }), out = ruled(placed.svg, "fig-7", placed.placement);
  assert.match(out, /fig-7/);
  assert.match(out, /<svg x="[\d.]+" y="[\d.]+" width="800" height="500" viewBox="0 0 800 500"/);
  const cropped = placed.svg.replace(/viewBox="[^"]*"/, 'viewBox="100 100 500 300"').replace(/width="\d+" height="\d+"/, 'width="500" height="300"');
  assert.match(ruled(cropped, "fig-7", placed.placement), /width="800" height="500" viewBox="0 0 800 500"/, "a cropped drawing stands where it does on its canvas");
  for (const n of ["1", "4", "8"]) assert.ok(out.includes(`>${n}</text>`), "x tick " + n);
});

test("a figure named by its id reaches the chat whole, however the stream is cut up", async () => {
  const { figures } = desk();
  await figures.run({ action: "call", ...plant() });
  const full = "```kinetra\n" + JSON.stringify({ title: "Own", module: "clem", fn: "tree", args: [{ root: { label: "x".repeat(1500) } }] }) + "\n```";
  const answer = "Look:\n\n```kinetra\n{\"figure\":\"fig-1\",\"title\":\"Plant\",\"caption\":\"Idealised\"}\n```\n\nThen `code`, ```js\nx```\n\n" + full + "\n\n```python\nprint(1)\n```\nEnd `k";
  const want = figures.expand(answer);
  assert.match(want, /\{"id":"fig-1","title":"Plant","caption":"Idealised","module":"clem","fn":"compose","args":\[\{"canvas"/);
  assert.ok(want.includes(full) && want.endsWith("End `k"));
  let seed = 7;
  const next = (n: number) => { seed = (seed * 16807) % 2147483647; return seed % n; };
  for (let k = 0; k < 200; k++) {
    let got = "";
    const s = figures.stream((t) => { got += t; });
    for (let i = 0; i < answer.length;) { const n = 1 + next(k < 20 ? 1 : 60); s.push(answer.slice(i, i + n)); i += n; }
    s.flush();
    assert.equal(got, want);
  }
  // Ordinary prose is never held back, and a figure that carries its own model streams as it is written.
  let live = "";
  const s = figures.stream((t) => { live += t; });
  s.push("Plain prose, no figure."); assert.equal(live, "Plain prose, no figure.");
  s.push("\n```kinetra\n{\"title\":\"T\",\"module\":\"clem\",\"fn\":\"x\",\n"); assert.match(live, /"module"/);
  s.reset(); live = "";
  s.push("New."); s.flush(); assert.equal(live, "New.");
});

test("figures of earlier answers keep their ids and are changed by part; interactive visuals stay interactive", async () => {
  const visual = { kind: "diagram", title: "Flow", nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }], edges: [{ from: "a", to: "b" }] };
  const messages = [{ role: "user", content: "draw" }, { role: "assistant", content: "```visual\n" + JSON.stringify(visual) + "\n```" }, { role: "assistant", content: "```kinetra\n" + JSON.stringify({ id: "fig-3", title: "Plant", ...plant() }) + "\n```" }];
  const { figures } = desk({ messages });
  const note = figures.note();
  assert.match(note, /fig-3 “Plant”/);
  assert.match(note, /fig-1 “Flow”/);
  assert.equal(desk().figures.note(), "", "nothing is added when there are no figures");
  const r: any = await figures.run({ action: "figure", id: "fig-3", edits: [{ op: "move", id: "pump", dx: 1 }] });
  assert.equal(r.rendered, true);
  assert.match(figures.expand('```kinetra\n{"figure":"fig-3"}\n```'), /"title":"Plant".*"x":6/);
  await figures.run({ action: "figure", id: "fig-1", edits: [{ op: "label", id: "a", label: "Start" }] });
  assert.match(figures.expand('```kinetra\n{"figure":"fig-1"}\n```'), /^```visual\n\{"kind":"diagram".*"label":"Start"/);
  // A file's section names the figure too, and gets its own copy.
  const spec = figures.resolve({ sections: [{ heading: "H", figure: "fig-3" }, { figure: { figure: "fig-3", width: 0.5 } }, { figure: { asset: "crop-1" } }] }) as any;
  assert.deepEqual([spec.sections[0].figure.fn, spec.sections[1].figure.width, spec.sections[1].figure.fn, spec.sections[2].figure.asset], ["compose", 0.5, "compose", "crop-1"]);
  assert.throws(() => figures.resolve({ sections: [{ figure: "fig-8" }] }), /no figure "fig-8"/);
});

test("every source of figures is checked before the person sees it, once, and the answer keeps its figure", async () => {
  const held = (y: number) => ({ items: [{ type: "text", id: "t1", at: [0, 0], text: "Before the collision", fixed: true }, { type: "text", id: "t2", at: [0.2, y], text: "Velocity is constant", fixed: true }, { type: "block", id: "m", x: 0, y: -2, w: 2, h: 1 }] });
  const block = (figure: object, lang = "kinetra") => "Here.\n\n```" + lang + "\n" + JSON.stringify(figure) + "\n```\n";
  const { figures } = desk();
  const bad = block({ title: "T", module: "clem", fn: "illustration", args: [held(0.05)] });
  const sent = await figures.review(bad);
  assert.match(sent!.problem, /Figure 1 \(fig-1, clem illustration\): "Before the collision" overlaps "Velocity is constant".*Move/);
  assert.match(sent!.problem, /write your whole answer again/);
  assert.equal(await figures.review(bad), undefined, "the same figure goes back once only");
  assert.match((await figures.review(block({ kind: "figure", title: "V", ...held(0.06) }, "visual")))!.problem, /Velocity/);
  assert.match((await figures.review(block({ figure: "fig-77" })))!.problem, /not a figure of this conversation/);
  assert.match((await figures.review(block({ module: "clem", fn: "tree", args: [{}] })))!.problem, /did not draw: tree needs "root"/);
  assert.equal(await figures.review("No figure."), undefined);
  // A template that places its own labels is not sent back for a line it draws itself; the AI is still told.
  const projectile = { module: "diagram/projectile", fn: "renderProjectile", args: [{ initialPosition: { x: 0, y: 0 }, initialSpeed: 20, launchAngleDeg: 40, gravity: 9.81, width: 640, height: 400, showInitialVectors: true, showKeyPoints: true }] };
  assert.equal(await figures.review(block(projectile)), undefined);
  assert.equal(holds({ code: "text-on-line", elements: [], message: "" }, projectile), false);
  assert.equal(holds({ code: "text-overlap", elements: [], message: "" }, projectile), true);
});

test("a figure placed by hand and written straight into the answer is looked at once; KEEP shows the answer without writing it again", async () => {
  const block = (figure: object, lang = "kinetra") => "Here.\n\n```" + lang + "\n" + JSON.stringify(figure) + "\n```\n\nThat is all.", { figures } = desk();
  const sent = (await figures.review(block({ title: "Plant", ...plant() })))!;
  assert.deepEqual(sent.attachPictures, ["fig-1.png"]);
  assert.match(sent.problem, /^Look at your answer's figures.*Attached: fig-1.*never drawn for you to see\. Its map: .*pump[^;\n]*\d,\d.*only the word KEEP/s);
  assert.equal(await figures.review(block({ title: "Plant", ...plant() })), undefined, "once");
  assert.equal(sent.keep, 'Here.\n\n```kinetra\n{"figure":"fig-1","title":"Plant"}\n```\n\nThat is all.');
  // Every kind the AI places itself; not a template, a plot, a circuit laid out for it, or a figure already seen.
  const scene = { module: "diagram/scene2d", fn: "renderScene2D", args: [{ width: 300, height: 200, world: { xMin: 0, xMax: 3, yMin: 0, yMax: 2 }, shapes: [{ kind: "circle", center: { x: 1, y: 1 }, radius: 0.5 }] }] };
  const laid = bridge(); laid.args[0].layout = { 0: [[0, 2], [4, 2]], 1: [0, 0], 2: [4, 0] };
  for (const f of [scene, laid, { module: "clem", fn: "illustration", args: [{ items: [{ type: "ball", id: "b", x: 0, y: 0, r: 1 }] }] }]) assert.match((await figures.review(block(f)))!.problem, /never drawn for you/, f.fn);
  assert.match((await figures.review(block({ kind: "figure", title: "V", items: [{ type: "ball", id: "b", x: 0, y: 0, r: 2 }] }, "visual")))!.keep!, /"figure":"fig-5"/);
  for (const f of [bridge(), { module: "clem", fn: "plot", args: [{ title: "Line", xRange: [0, 1], functions: [{ expression: "x" }] }] }, { module: "clem", fn: "flowchart", args: [{ nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }], edges: [{ from: "a", to: "b" }] }] }]) assert.equal(await figures.review(block(f)), undefined, f.fn);
  const drawn = desk().figures; await drawn.run({ action: "call", ...plant() });
  assert.equal(await drawn.review(block(plant())), undefined, "seen as a call");
  assert.equal(await desk({ messages: [{ role: "assistant", content: block({ id: "fig-1", ...plant() }) }] }).figures.review(block({ id: "fig-1", ...plant() })), undefined, "shown before");
  assert.doesNotMatch((await desk().figures.review(block(plant()), true))!.problem, /KEEP/);
  // Through the loop: the picture goes with the answer sent back, an edit corrects it, and KEEP brings the answer back.
  for (const edits of [true, false]) {
    const { figures } = desk(), seen: string[][] = [], back: string[] = [], replies = [block({ title: "Plant", ...plant() }), ...(edits ? ['{"kinetra":{"action":"figure","id":"fig-1","edits":[{"op":"move","id":"pump","dx":1}]}}'] : []), "KEEP"];
    const answer = await runKinetraTurn<string>("draw", "", async (_input, _follow, pictures) => { seen.push(pictures); return replies[seen.length - 1]; }, (t) => figures.run(t), () => false, { stateful: true, review: (text) => figures.review(text), sentBack: (why) => back.push(why) });
    assert.deepEqual(seen, edits ? [[], ["fig-1.png"], ["fig-1.png"]] : [[], ["fig-1.png"]]);
    assert.deepEqual(back, ["review", "review"], "the answer, then the word, leaves the screen");
    assert.match(figures.expand(answer), edits ? /^Here\.[\s\S]*"x":6[\s\S]*That is all\.$/ : /^Here\.[\s\S]*"x":5[\s\S]*That is all\.$/);
  }
});

const bridge = (more: any[] = []) => ({ module: "diagram/circuit_schematic", fn: "renderCircuit", args: [{ elements: [{ kind: "voltage-source", from: "0", to: "1", label: "V_s", value: 12, unit: "V" }, { kind: "resistor", from: "1", to: "2", label: "R_1", value: 4, unit: "Ω" }, { kind: "diode", from: "2", to: "0", label: "D_1" }, ...more] }] as any[] });
test("a circuit copied from a picture goes back beside its source with what was drawn, a few times at most", async () => {
  const { figures } = desk({ sources: () => ["source.png"] });
  const first: any = await figures.run({ action: "call", ...bridge() });
  assert.deepEqual(first.attachPictures, ["source.png", "fig-1.png"], "the source and the drawing, side by side");
  for (const want of [/V_s: voltage-source 12 V, node 0 to node 1, \+ at 1|V_s, 12 V": voltage source.*node 0.*node 1; \+ at the top/, /D_1: diode, node 2 to node 0, points 2 to 0|D_1: diode.*node 2.*node 0/, /2 joins R_1, D_1|node 2: R_1 right, D_1/]) assert.match(first.asDrawn, want);
  assert.match(first.compare, /first picture is the source, the last is fig-1.*part by part/);
  // A part is corrected by its label; the source, already in view, is not sent again.
  const next: any = await figures.run({ action: "figure", id: "fig-1", edits: [{ op: "set", id: "D_1", props: { from: "0", to: "2" } }] });
  assert.match(next.asDrawn, /D_1: diode, node 0 to node 2|D_1: diode.*node (?:0.*arrow points (?:up|left)|0.*node 2)/);
  assert.deepEqual(next.attachPictures, ["fig-1.png"]);
  let r: any;
  for (const value of [5, 6]) r = await figures.run({ action: "figure", id: "fig-1", edits: [{ op: "set", id: "R_1", props: { value } }] });
  assert.match(r.compare, /say exactly what in the answer, and never call it the same circuit/);
  assert.equal(await figures.review('```kinetra\n{"figure":"fig-1"}\n```'), undefined);
  // Written straight into the answer it was never compared: it goes back once with the facts, then shows.
  const straight = "```kinetra\n" + JSON.stringify({ title: "C", ...bridge([{ kind: "resistor", from: "2", to: "0", label: "R_2", value: 1, unit: "Ω" }]) }) + "\n```";
  assert.match((await figures.review(straight))!.problem, /not compared with the picture[\s\S]*R_2(?:: resistor 1 Ω|, 1 Ω": resistor)/);
  assert.equal(await figures.review(straight), undefined);
  // With no picture in the answer nothing is held; a follow-up is told to look at the picture again.
  assert.equal(await desk().figures.review(straight), undefined);
  const later: any = await desk({ messages: [{ role: "user", content: "a" }, { role: "assistant", content: "b" }] }).figures.run({ action: "call", ...bridge() });
  assert.match(later.compare, /no longer in view, look at that picture again/);
});

test("a layout that keeps failing ends in the best drawing there is, said plainly; a wrong figure is never drawn", async () => {
  const crowded = plant();
  crowded.args[0].elements[1].at = { x: 2.6, y: 1.6 };
  crowded.args[0].elements.push({ id: "far", type: "block", at: { x: 9, y: 2 }, w: 1, h: 1, label: "Outside" });
  const { figures } = desk();
  let r: any = await figures.run({ action: "call", ...crowded });
  assert.ok(r.error);
  for (let i = 1; i < FIGURE_ATTEMPTS; i++) r = await figures.run({ action: "figure", id: "fig-1", edits: [{ op: "move", id: "pump", dx: 0.01 }] });
  assert.equal(r.rendered, true);
  assert.match(r.imperfect.join("; "), /overlap/);
  assert.match(r.note, /say in one plain sentence what is imperfect/);
  const shown = JSON.parse(/\n(\{.*\})\n/.exec(figures.expand('```kinetra\n{"figure":"fig-1"}\n```'))![1]);
  assert.match(await draw(shown), /^<svg/, "what the chat keeps draws by itself");
  // A law that does not hold is never drawn around.
  const wrong = plant();
  wrong.args[0].checks = [{ type: "equal", left: "1", right: "2" }];
  const best = await draw({ ...wrong, place: true, best: true });
  assert.ok(!best.svg && /E_CHECK_FAILED/.test(best.failed));
});

test("anything can be drawn: LaTeX in a composition, waveforms, free shapes and 3D scenes are all in reach", async () => {
  const words = plant();
  words.args[0].elements[1].label = "$P = \\frac{1}{2}\\rho v^2$";
  words.args[0].title = "\\vec{F} on the pump";
  assert.match(await draw(words), /ρ/);
  const { kinetraRecipes } = await import("../../desktop/kinetra-recipes.ts");
  assert.deepEqual(auditFigure(await draw(kinetraRecipes.find((r) => r.name === "timing diagram")!.figure)).map((w) => w.message), []);
  assert.equal(await draw({ module: "math/probability", fn: "mean", args: [[1, 2, 3]] }), 2);
  assert.match(await draw({ module: "diagram/scene2d", fn: "renderScene2D", args: [{ width: 300, height: 200, world: { xMin: 0, xMax: 3, yMin: 0, yMax: 2 }, shapes: [{ kind: "circle", center: { x: 1, y: 1 }, radius: 0.5 }] }] }), /<svg/);
  assert.match(kinetraInstructions, /never answer that a figure is unavailable/);
});

test("correcting a figure is bounded: after a few faulty drawings the AI is told to stop, and the answer is let through", async () => {
  const { figures } = desk(), spec = (dy: number) => ({ module: "clem", fn: "illustration", args: [{ items: [{ type: "text", id: "t1", at: [0, 0], text: "Before the collision", fixed: true }, { type: "text", id: "t2", at: [0.2, dy], text: "Velocity is constant", fixed: true }, { type: "block", id: "m", x: 0, y: -2, w: 2, h: 1 }] }] });
  let r: any = await figures.run({ action: "call", ...spec(0.05) });
  assert.match(r.note, /Fix the warnings/);
  for (let i = 1; i < FIGURE_ATTEMPTS; i++) r = await figures.run({ action: "figure", id: "fig-1", edits: [{ op: "move", id: "t2", dx: 0.01 }] });
  assert.match(r.note, /Stop correcting it/);
  assert.equal(await figures.review('```kinetra\n{"figure":"fig-1","title":"T"}\n```'), undefined);
});

test("the whole loop works by the text protocol and by native calls: map and picture in, small edit out", async () => {
  for (const native of [false, true]) {
    const { figures } = desk(), inputs: string[] = [], seen: string[][] = [];
    const tool = async (t: any) => (figures.handles(t) ? figures.run(t) : kinetraTool(t));
    const call = { action: "call", ...plant() }, edit = { action: "figure", id: "fig-1", edits: [{ op: "move", id: "pump", dx: 1 }] }, final = 'Done.\n\n```kinetra\n{"figure":"fig-1","title":"Plant"}\n```';
    const answer = await runKinetraTurn<string>("draw", "", async (input, _follow, pictures, ask) => {
      inputs.push(input); seen.push(pictures);
      if (native) {
        const a = await ask(call), b = await ask(edit);
        assert.deepEqual([a.pictures, b.pictures], [["fig-1.png"], ["fig-1.png"]]);
        assert.ok((a.result as any).map && (b.result as any).map);
        return final;
      }
      return inputs.length === 1 ? JSON.stringify({ kinetra: call }) : inputs.length === 2 ? JSON.stringify({ kinetra: edit }) : final;
    }, tool, () => false, { stateful: true, review: (text) => figures.review(text) });
    assert.match(figures.expand(answer), /"x":6/);
    if (!native) {
      assert.deepEqual(seen, [[], ["fig-1.png"], ["fig-1.png"]]);
      assert.match(inputs[1], /map/);
      assert.ok(!inputs[1].includes('"xMax"'), "the model it just sent is not read back to it");
    }
  }
});

test("the guides say how to plan, place, look and correct, and stay small", () => {
  for (const want of ['"action":"figure"', '"figure":"fig-1"', '"op":"move"']) assert.ok(kinetraInstructions.includes(want), want);
  assert.match(composeGuide, /Working order: .*world units.*relations.*map and picture.*edits by id/s);
});
