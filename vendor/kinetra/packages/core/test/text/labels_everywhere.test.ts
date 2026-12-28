/**
 * One table of labels as people and language models write them, set by every
 * renderer that draws text. Each figure is measured from its finished SVG:
 * nothing of the source markup may show, and no label may touch anything.
 * (Circuit schematics draw their text through schematic_kit.ts and are not
 * covered here.)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { formatLabelMarkup, plainLabelText } from "../../src/toolkit/text_metrics.js";
import { finishText, textMetrics, typesetText, wrapText, LINE_BREAK } from "../../src/toolkit/formula.js";
import { compose } from "../../src/toolkit/index.js";
import type { ComposeModel } from "../../src/toolkit/index.js";
import { renderFBD, componentsFromPolar } from "../../src/diagram/freebody.js";
import { renderLogicSchematic } from "../../src/diagram/logic_schematic.js";
import { renderTimingDiagram } from "../../src/diagram/timing_render.js";
import { defaultElectrostaticRods, renderElectrostaticRods } from "../../src/diagram/electrostatics.js";
import { renderPlotSvg } from "../../src/graph/render_svg.js";
import { parseExpr } from "../../src/math/expression.js";
import { labelFaults, measure } from "../diagram/svg_measure.js";

const T = String.raw;
/** Source, and the line a reader sees (a fraction read as a/b, scripts in line). */
export const LABELS: [string, string][] = [
  [T`$F_N = mg\cos\theta$`, "FN = mg cos θ"], [T`F_N = mg\cos\theta`, "FN = mg cos θ"], ["F_N = mg cos θ", "FN = mg cos θ"],
  ["v_0^2", "v02"], ["x_{max}", "xmax"], ["x_max = 3 m", "xmax = 3 m"], ["10^{-6} m", "10−6 m"], ["10^-6 m", "10−6 m"],
  [T`\frac{1}{2}mv^2`, "1/2mv2"], [T`$K = \frac{1}{2} m v^2$`, "K = 1/2mv2"], [T`\frac{R}{2}`, "R/2"], [T`$\frac{dv}{dt}$`, "dv/dt"], [T`\frac{a}{b`, "a/b"],
  [T`\vec{F}_{net}`, "Fnet"], [T`\hat{n}`, "n"], [T`\bar{x} \pm \sigma`, "x ± σ"], [T`\sqrt{2gh}`, "√2gh"], [T`$v = \sqrt{2gh}$`, "v = √2gh"], [T`$\sqrt[3]{x+1}$`, "3√(x + 1)"],
  ["$y = x^{2} - 1$", "y = x2 − 1"], ["$x$ (m)", "x (m)"], ["v_{max} (m/s^2)", "vmax (m/s2)"], [T`$V_{th}$ and $R_{th}$`, "Vth and Rth"],
  [T`\Sigma F_y = 0`, "ΣFy = 0"], [T`$\sum F_y = ma_y$`, "∑ Fy = may"], [T`$\tau = RC = 1.5\,\text{ms}$`, "τ = RC = 1.5 ms"], [T`$\omega_0 = \frac{1}{\sqrt{LC}}$`, "ω0 = 1/√LC"],
  [T`$30^\circ$`, "30°"], [T`\theta = 30^{\circ}`, "θ = 30°"], [T`$\Delta v = v_f - v_i$`, "Δv = vf − vi"], [T`$E = \frac{Q}{4\pi\epsilon_0 r^2}$`, "E = Q/4πε0r2"],
  [T`$e^{-\frac{t}{RC}}$`, "e−t/RC"], [T`$9.8 m/s^2$`, "9.8 m/s2"], [T`$g = 9.81\ \mathrm{m/s^2}$`, "g = 9.81 m/s2"], [T`\SI{9.8}{\meter\per\second\squared}`, "9.8 m/s2"],
  [T`$i(t) = \frac{V}{R}\left(1 - e^{-t/RC}\right)$`, "i(t) = V/R(1 − e−t/RC)"], [T`$x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}$`, "x = (−b ± √(b2 − 4ac))/2a"],
  [T`Force $\vec{F}$ on block`, "Force F on block"], [T`Angle \theta`, "Angle θ"], [T`R_1 = 4.7 k\Omega`, "R1 = 4.7 kΩ"], [T`C = 10 \mu F`, "C = 10 μF"], [T`T_{\text{hot}} = 500 K`, "Thot = 500 K"],
  ["RESET_N", "RESET_N"], ["my_signal", "my_signal"], ["P = ρgQH_p = 653 W", "P = ρgQHp = 653 W"], ["AB \\ CD", "AB \\ CD"], ["It costs $5 and $10", "It costs $5 and $10"], ["\theta = 30°", "θ = 30°"], ["\frac{a}{b}", "a/b"], ["F = -kx", "F = −kx"], ["i <= n", "i ≤ n"],
  [T`\ce{H2O}`, "H2O"], [T`$\mathbf{F} = q\mathbf{v}\times\mathbf{B}$`, "F = qv × B"], [T`$\left|\frac{V_o}{V_i}\right|$`, "|Vo/Vi|"], [T`$\sin^2\theta + \cos^2\theta = 1$`, "sin2 θ + cos2 θ = 1"],
  [T`$force = mass \times acceleration$`, "force = mass × acceleration"], [T`$\foo{x} + \unknown$`, "x + unknown"], ["unclosed $x_1", "unclosed x1"], ["F_{}", "F"], ["F_{→}", "F→"], [T`100\%`, "100%"],
];
const spaces = (s: string) => s.replace(/[\u2009\u2003\s]+/g, " ").trim();
/** Backslashes, half of a pair of dollar signs, script marks before a brace, and the module's own codes. */
const RAW = /\\(?! )|\$(?!\d)|[_^]\{|[\ue000-\uf8ff]/;

test("labels: each reads as intended, in one line of text", () => {
  for (const [src, want] of LABELS) assert.equal(spaces(plainLabelText(formatLabelMarkup(src))), want, src);
});

test("labels: formatting is stable, and anything at all is accepted", () => {
  for (const [src] of LABELS) { const t = typesetText(src); assert.equal(typesetText(t), t, src); }
  const parts = ["\\frac", "\\sqrt", "{", "}", "$", "_", "^", "\\", "x", "12", " ", "\\left(", "\\right)", "\\vec", "\\text{a b}", "=", "-", "&", "\\\\", "[", "]", "\\begin{cases}", "\\end{cases}", "θ"];
  let a = 7;
  const r = () => (a = (a * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let k = 0; k < 4000; k++) {
    const src = Array.from({ length: 1 + Math.floor(r() * 9) }, () => parts[Math.floor(r() * parts.length)]!).join(""), t = typesetText(src), m = textMetrics(t, 13);
    assert.ok([m.w, m.above, m.below].every(Number.isFinite), src);
    const svg = finishText(`<text x="0" y="0" font-size="13" text-anchor="start">${t.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</text>`);
    assert.doesNotMatch(svg.replace(/<[^>]*>/g, ""), /\\[A-Za-z]|[\ue000-\uf8ff]/, src);
    assert.doesNotMatch(svg, /NaN|undefined|Infinity/, src);
  }
});

test("labels: variables are italic; units, words, functions and digits are upright", () => {
  const runs = (src: string) => { const svg = finishText(`<text x="0" y="0" font-size="13" text-anchor="start" font-family="Arial">${typesetText(src)}</text>`), whole = /<text [^>]*font-style="italic"/.test(svg), it = whole ? svg.replace(/<[^>]*>/g, "") : [...svg.matchAll(/<tspan[^>]*font-style="italic"[^>]*>([^<]*)/g)].map(m => m[1]).join("|"); return it.replace(/[\s\u2009]/g, ""); };
  for (const [src, want] of [[T`$F_N = mg\cos\theta$`, "F|mg|θ"], ["$9.8 m/s^2$", ""], [T`$v = 3\,\text{m/s}$`, "v"], ["10^{-6} m", ""], ["x_{max}", "x"], [T`$e^{-t/\tau}$`, "e|t|τ"], ["R_L = 1 kΩ", "R"], ["Force on block", ""], [T`$\sin x$`, "x"], ["N = 5 N", "N"]] as const) assert.equal(runs(src), want, src);
});

test("labels: the measured box holds every glyph and bar, within a pixel", () => {
  for (const [src] of LABELS) for (const size of [11, 13, 15]) {
    const t = typesetText(src), m = textMetrics(t, size), svg = `<svg viewBox="0 0 900 200" width="900" height="200"><g>${finishText(`<text x="100" y="100" fill="#222" font-size="${size}" text-anchor="start" font-family="Arial, Helvetica, sans-serif">${t.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</text>`)}</g></svg>`;
    const b = measure(svg).texts[0]!.box;
    assert.ok(b.x0 >= 99 && b.x1 <= 101 + m.w && b.y0 >= 99 - m.above && b.y1 <= 101 + m.below, `${src} at ${size}: ${JSON.stringify(b)} in ${JSON.stringify(m)}`);
    assert.ok(b.x1 - b.x0 > m.w - size * 0.4, `${src}: the box is not wider than the text`);
  }
});

test("labels: long text breaks into even lines at good places", () => {
  const t = typesetText("The block slides down the rough incline at a constant speed of 3 m/s"), w = wrapText(t, 13, 200), lines = w.split(LINE_BREAK);
  assert.ok(lines.length >= 2 && lines.length <= 3);
  for (const l of lines) assert.ok(textMetrics(l, 13).w <= 200, l);
  assert.ok(!lines.some(l => /\d$/.test(l)), "a number stays with its unit");
  const drawn = finishText(`<text x="0" y="0" font-size="13" text-anchor="middle">${w}</text>`);
  assert.equal(drawn.replace(/<[^>]*>/g, "").replace(/\s+/g, " "), "The block slides down the rough incline at a constant speed of 3 m/s", "read back, lines are joined by a space");
  assert.equal(wrapText("Supercalifragilistic", 13, 20), "Supercalifragilistic", "a single word is not cut");
});

// --- the same table through every renderer ------------------------------------------------------------------

const clean = (svg: string, name: string) => {
  const shown = measure(svg).texts.map(t => t.text);
  for (const t of shown) assert.doesNotMatch(t, RAW, `${name}: "${t}"`);
  assert.deepEqual(labelFaults(svg).map(f => `${f.kind}: ${f.detail}`), [], name);
};
const each = (run: (src: string, i: number) => void) => LABELS.forEach(([src], i) => run(src, i));

test("free-body diagrams set every label cleanly", () => each((src, i) => {
  const force = (m: number, a: number, label: string) => ({ point: { x: 0, y: 0 }, components: componentsFromPolar(m, a), magnitude: m, unit: "N", label });
  clean(renderFBD({ bodyPosition: { x: 0, y: 0 }, bodySize: { w: 2, h: 1.2 }, bodyLabel: src, frameAngleDeg: i % 2 ? 0 : 30, bodyAngleDeg: i % 2 ? 0 : 30, showComponents: i % 3 === 0, forces: [force(49, -90, src), force(40, 120, "N"), force(20, 30, src)], annotations: [{ at: { x: 4, y: -2.5 }, text: src }], world: { xMin: -6, xMax: 6, yMin: -4, yMax: 4 }, width: 640, height: 420 }), src);
}));

test("plots set every title, axis name and legend entry cleanly", () => each(src => {
  const f = (id: string, label: string, e: string) => ({ id, label, expression: parseExpr(e) });
  clean(renderPlotSvg({ id: "p", title: src, type: "function2d", xAxis: { label: src }, yAxis: { label: src }, xRange: [-3, 3], functions: [f("a", src, "x^2 - 1"), f("b", src, "sin(x)"), f("c", "line", "x")] } as never), src);
}));

test("logic schematics set every name and title cleanly", () => each(src => {
  clean(renderLogicSchematic({ circuit: { id: "c", name: "c", inputs: [{ id: "A", label: src }, { id: "B", label: "B" }], outputs: [{ id: "Y", label: src }], nets: [], gates: [{ id: "A", kind: "INPUT", inputs: [], output: "a" }, { id: "B", kind: "INPUT", inputs: [], output: "b" }, { id: "G", kind: "AND", inputs: ["a", "b"], output: "g" }, { id: "Y", kind: "OUTPUT", inputs: ["g"] }], metadata: {} }, width: 600, height: 300, title: src } as never), src);
}));

test("timing diagrams set every signal, note and title cleanly", () => each(src => {
  clean(renderTimingDiagram({ name: "T", signals: ["CLK", src], duration: 10, transitions: [{ time: 2, signal: "CLK", to: 1 }, { time: 5, signal: src, to: 1 }], annotations: [{ time: 3, text: src }, { time: 5, text: "hold" }] } as never, { width: 640, height: 220, title: src }), src);
}));

test("charged rods set every label and title cleanly", () => each(src => {
  const m = defaultElectrostaticRods();
  m.title = src; m.nearby.label = src; m.suspended.label = src;
  clean(renderElectrostaticRods(m), src);
}));

test("compositions set labels, part text, titles, captions, legends, tables and axes cleanly", () => each(src => {
  const r = compose({ canvas: { width: 900, height: 620, world: { xMin: 0, xMax: 18, yMin: 0, yMax: 12.4 } }, title: src, caption: src, elements: [
    { id: "b", type: "block", at: { x: 3.4, y: 9.6 }, w: 5.6, h: 1.6, label: src }, { id: "t", type: "roundedBox", at: { x: 13, y: 9.6 }, w: 6, h: 1.8, text: src },
    { id: "p", type: "point", at: { x: 3, y: 6.8 }, label: src }, { id: "v", type: "arrow", from: { x: 9, y: 6.6 }, angle: 0, length: 2, label: src }, { id: "tb", type: "textBlock", at: { x: 3.6, y: 4.6 }, lines: [src, "second line"] },
    { id: "lg", type: "legend", at: { x: 13.5, y: 4.4 }, entries: [{ text: src, kind: "line" }, { text: "other", kind: "dot" }] }, { id: "tab", type: "table", at: { x: 5, y: 1.9 }, rows: [["q", src], ["r", "1"]] },
  ] } as ComposeModel);
  assert.ok(r.ok, `${src}: ${JSON.stringify(!r.ok && r.errors)}`);
  if (r.ok) for (const t of measure(r.svg).texts) assert.doesNotMatch(t.text, RAW, `${src}: "${t.text}"`);
}));
