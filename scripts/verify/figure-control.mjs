// Figures the AI placed, as the person sees them in the chat: the hard cases of scripts/bench-figures drawn by the real
// worker in the real chat page, light and dark, each measured in the browser for text past its figure's edge.
// node --experimental-strip-types --import ./vendor/kinetra/scripts/_register.mjs scripts/verify/figure-control.mjs [screenshot-dir] [--light]
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { build } from "esbuild";
import { openFixture } from "./local-power-fixture.mjs";
import { kinetraCall } from "../../desktop/kinetra-runtime.ts";
import { chatFigures } from "../../desktop/chat-figures.ts";
import { stressFigures } from "../bench-figures/stress.ts";

const shots = process.argv.slice(2).find((a) => !a.startsWith("--")) || "test-results/figure-control", now = Date.now();
mkdirSync(shots, { recursive: true });
mkdirSync("desktop-dist", { recursive: true });
await build({ entryPoints: ["desktop/kinetra-worker.ts"], outfile: "desktop-dist/kinetra-worker.cjs", bundle: true, platform: "node", format: "cjs", logLevel: "error" });
const pick = (name) => stressFigures.find((c) => c.name.includes(name)).figure;
const figures = chatFigures({ draw: (f) => kinetraCall({ action: "call", ...f }) });
// A plant the AI placed, corrected by two small edits, and shown by its id, as an answer of a real conversation holds it.
await figures.run({ action: "call", module: "clem", fn: "compose", args: [{ canvas: { width: 760, height: 380, world: { xMin: 0, xMax: 8, yMin: 0, yMax: 4 } }, elements: [{ id: "tank", type: "tank", at: { x: 2, y: 0.8 }, w: 2, h: 2, label: "Storage tank" }, { id: "pump", type: "pump", at: { x: 4.4, y: 3.2 }, r: 0.4, label: "Pump" }, { id: "boiler", type: "block", at: { x: 6.8, y: 1.4 }, w: 1.4, h: 1, label: "Boiler" }] }] });
await figures.run({ action: "figure", id: "fig-1", edits: [{ op: "move", id: "pump", to: [4.5, 1.4] }, { op: "label", id: "pump", label: { position: "below" } }] });
const names = ["incline with everything", "five forces", "rope, pulley", "edges that skip", "many long categories", "deep with details", "four branches"];
const answer = figures.expand('The plant, after moving the pump beside the tank:\n\n```kinetra\n{"figure":"fig-1","title":"Feedwater plant","caption":"Pump between the tank and the boiler"}\n```\n\n') + names.map((n) => "```kinetra\n" + JSON.stringify({ title: n, ...pick(n) }) + "\n```").join("\n\n");
const bridge = () => { let b; Object.defineProperty(window, "clemDesktop", { configurable: true, get: () => b, set(v) { const invoke = v.invoke; v.invoke = async (r) => (r.action === "kinetraFigure" ? { svg: await window.__kinetra(r.figure) } : invoke(r)); b = v; } }); };
const browser = await chromium.launch();
const { page, close } = await openFixture(browser, { port: 5239, viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, extraChats: [{ id: "c-fig", title: "Figure control", titled: true, renamed: true, spaceId: "bio", updated: now, messages: [{ id: "f1", role: "user", content: "Draw these", at: now - 1000 }, { id: "f2", role: "assistant", content: answer, at: now - 900 }] }], replies: ["ok"], initScripts: [bridge] });
await page.exposeFunction("__kinetra", async (json) => { const f = JSON.parse(json); return kinetraCall({ action: "call", module: f.module, fn: f.fn, args: f.args }); });
let failed = false;
try {
  await page.emulateMedia({ colorScheme: process.argv.includes("--light") ? "light" : "dark" });
  await page.locator(".side-chat .history-title", { hasText: "Figure control" }).first().click();
  await page.locator(".kinetra-figure .visual-figure svg").first().waitFor({ timeout: 30000 });
  // The reply box floats over the chat: out of the way for the pictures.
  await page.addStyleTag({ content: ".composer-wrap,.composer,[class*=composer]{visibility:hidden!important}" });
  const cards = page.locator(".kinetra-figure"), count = names.length + 1;
  for (let i = 0; i < count; i++) {
    const card = cards.nth(i);
    await card.scrollIntoViewIfNeeded(); await card.locator(".visual-figure svg").waitFor({ timeout: 30000 }); await page.waitForTimeout(150);
    const out = await card.locator(".visual-figure svg").evaluate((svg) => { const f = svg.getBoundingClientRect(); return [...svg.querySelectorAll("text")].filter((t) => { const r = t.getBoundingClientRect(); return r.left < f.left - 3 || r.right > f.right + 3 || r.top < f.top - 3 || r.bottom > f.bottom + 3; }).map((t) => t.textContent); });
    console.log((out.length ? "FAIL " : "ok   ") + (i ? names[i - 1] : "edited plant") + (out.length ? ": cut off " + out.join(", ") : "")); if (out.length) failed = true;
    await card.screenshot({ path: `${shots}/${i}.png` });
  }
} finally { await close?.(); await browser.close(); }
process.exit(failed ? 1 : 0);
