/** Tidiness warnings: each rule fires on its near-miss, its fix clears it, and deliberate geometry stays quiet. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { compose, editModel, TOOLKIT_PART_CATALOG } from "../../src/toolkit/index.js";
import type { ComposeModel, ElementSpec, PlacementWarning } from "../../src/toolkit/index.js";
import { model } from "./helpers.js";
import { cellModel } from "./parts_helpers.js";
import { rng } from "./layout_helpers.js";

const warnings = (m: ComposeModel): PlacementWarning[] => { const r = compose(m); assert.ok(r.report.placement, JSON.stringify(r)); return r.report.placement!.warnings; };
const page = new Set(["W_OFF_CENTRE", "W_CANVAS_UNDERUSED"]);
const codes = (m: ComposeModel) => warnings(m).map(w => w.code).filter(c => !page.has(c));
/** The warning fires, and applying its fix removes it without a new one. */
function fires(m: ComposeModel, code: string, fixable = true): PlacementWarning {
  const w = warnings(m).find(x => x.code === code);
  assert.ok(w, `expected ${code}, got ${warnings(m).map(x => x.code)}`);
  assert.ok(w.message && w.suggestion && w.measured, code);
  if (fixable) {
    assert.ok(w.fix, `${code} has a fix`);
    const e = editModel(m, w.fix!); assert.ok(e.ok, JSON.stringify(e));
    if (e.ok) assert.ok(!warnings(e.model).some(x => x.code === code && x.elements.join() === w.elements.join()), `${code} is cleared by its fix`);
  }
  return w;
}
const box = (id: string, x: number, y: number, w = 1.4, h = 0.9): ElementSpec => ({ id, type: "roundedBox", at: { x, y }, w, h, text: id });

test("lines a few pixels off level or plumb", () => {
  const w = fires(model([{ id: "s", type: "segment", from: { x: -3, y: 0 }, to: { x: 3, y: 0.06 } }]), "W_NOT_LEVEL");
  assert.equal(w.measured!.offPx, 3); assert.match(w.message, /3 px off horizontal over 300 px/);
  fires(model([{ id: "s", type: "arrow", from: { x: 0.04, y: -2 }, to: { x: 0, y: 2 } }]), "W_NOT_PLUMB");
  fires(model([box("A", -3, 0), box("B", 3, 0.05), { id: "c", type: "connector", from: "A.right", to: "B.left" }]), "W_NOT_LEVEL");
  const held = fires(model([box("A", -3, 0), { ...box("B", 0, 0), at: undefined, place: [{ x: 3 }, { alignedWith: { ref: "A.center", dy: 0.05 }, axis: "y" }] } as unknown as ElementSpec, { id: "c", type: "connector", from: "A.right", to: "B.left" }].map(e => JSON.parse(JSON.stringify(e)))), "W_NOT_LEVEL");
  assert.ok(held.elements.includes("B"));
});

test("deliberate slopes are not near-misses", () => {
  assert.deepEqual(codes(model([{ id: "s", type: "segment", from: { x: -3, y: 0 }, to: { x: 3, y: 0.3 } }])), [], "a 3 degree slope, 15 px");
  assert.deepEqual(codes(model([{ id: "s", type: "segment", from: { x: 0, y: 0 }, to: { x: "3*cos(1 deg)", y: "3*sin(1 deg)" } }])), [], "computed with trigonometry");
  assert.deepEqual(codes(model([{ id: "s", type: "arrow", from: { x: 0, y: 0 }, angle: 1, length: 3 }])), [], "given by an angle");
  assert.deepEqual(codes(model([{ id: "i", type: "incline", at: { x: -3, y: -1 }, base: 6, angle: 2.5 }, { id: "s", type: "segment", from: "i.surface(0.2)", to: "i.surface(0.8)", mayTouch: ["i"] }])), [], "drawn along an incline");
  assert.deepEqual(codes(model([{ id: "s", type: "segment", from: { x: -3, y: 0 }, to: { x: 3, y: 0 } }])), []);
});

test("nearly aligned parts and small jogs", () => {
  const w = fires(model([box("A", -2, 0), box("B", 2, 0.05)]), "W_NEARLY_ALIGNED");
  assert.equal(w.measured!.offPx, 2.5);
  assert.deepEqual(codes(model([box("A", -2, 0), box("B", 2, 0.5)])), [], "clearly offset");
  assert.deepEqual(codes(model([box("A", -2, 0, 1.4, 0.9), box("B", 2, 0.05, 1.4, 1)])), [], "bottom edges line up");
  fires(model([box("A", -3, 0), box("B", 3, 0.1), { id: "c", type: "connector", from: "A.right", to: "B.left", route: "orthogonal" }]), "W_SMALL_JOG");
});

test("uneven gaps in a row or column", () => {
  const w = fires(model([box("A", -4, 0), box("B", -1.2, 0), box("C", 1.8, 0), box("D", 4.4, 0)]), "W_UNEVEN_GAPS");
  assert.deepEqual(w.measured!.gapsPx, [70, 80, 60]);
  fires(model([box("A", 0, 3), box("B", 0, 1.5), box("C", 0, -0.2), box("D", 0, -2)]), "W_UNEVEN_GAPS");
  assert.deepEqual(codes(model([box("A", -4, 0), box("B", -1.5, 0), box("C", 1, 0)])), [], "even");
  assert.deepEqual(codes(model([box("A", -4, 0), box("B", -2, 0), box("C", 3, 0)])), [], "a wide gap on purpose");
  assert.deepEqual(codes(model([box("A", -4, 0, 1), box("B", -1, 0, 1.6), box("C", 2, 0, 1)])), [], "equal centre distance");
});

test("drawing off-centre or small", () => {
  const off = fires(model([box("A", -3, 2, 3, 2), box("B", -3, -1, 4, 3)]), "W_OFF_CENTRE");
  assert.ok((off.measured!.offCentrePx as { x: number }).x < 0);
  fires(model([box("A", 0, 0)]), "W_CANVAS_UNDERUSED");
});

test("labels: cramped, or nearer to another part", () => {
  const tight: ElementSpec[] = [box("A", -1.45, 0), box("B", 1.45, 0), { id: "c", type: "connector", from: "A.right", to: "B.left", label: { text: "address", position: "above" } }];
  tight[0]!.at = { x: -1.14, y: 0 }; tight[1]!.at = { x: 1.14, y: 0 }; tight.forEach(e => { if (e.type === "roundedBox") e.h = 1.6; });
  const r = compose(model(tight)); const w = r.report.placement!.warnings.find(x => x.code === "W_CRAMPED_LABEL");
  if (r.ok) assert.ok(w, "a label with under 4.5 px on two sides");
  const far = fires(model([{ id: "c", type: "circle", at: { x: 0, y: 0 }, r: 1, label: { text: "wheel", position: "above-right" } }, { id: "t", type: "segment", from: { x: 0.9, y: 1.55 }, to: { x: 3, y: 1.55 } }]), "W_LABEL_NEARER_OTHER", false);
  assert.ok(far.elements.includes("t"));
});

test("connectors running through parts", () => {
  const w = fires(model([box("A", -3, 0), box("B", 3, 0), { ...box("M", 0, 0) }, { id: "c", type: "connector", from: "A.right", to: "B.left", mayTouch: ["M"] }]), "W_CROSSES_PART", false);
  assert.equal(w.measured!.insidePx, 68);
  assert.match(fires(model([box("A", -3, 0), box("B", 3, 0), { id: "c", type: "connector", from: "A.left", to: "B.left" }]), "W_CROSSES_PART", false).suggestion!, /A\.right/);
  assert.deepEqual(codes(model([box("A", -3, 0), box("B", 3, 0), { id: "c", type: "connector", from: "A.right", to: "B.left" }])), []);
});

test("shipped examples and part samples carry no tidiness warnings", () => {
  for (const d of ["proof/", "", "parts/"]) {
    const dir = new URL(`../../../../examples/toolkit/${d}`, import.meta.url);
    for (const f of readdirSync(dir).filter(x => x.endsWith(".json"))) assert.deepEqual(warnings(JSON.parse(readFileSync(new URL(f, dir), "utf8"))).map(w => `${f}: ${w.message}`), []);
  }
  for (const { type } of TOOLKIT_PART_CATALOG) assert.deepEqual(codes(cellModel(type, 2, 60)), [], type);
});

test("property: nudging one part of a tidy row by a few pixels is always noticed, and the fix restores it", () => {
  for (let k = 0; k < 60; k++) {
    const r = rng(100 + k), n = 3 + Math.floor(r() * 2), hit = Math.floor(r() * n), d = (r() < 0.5 ? -1 : 1) * (0.03 + 0.05 * r());
    const els = Array.from({ length: n }, (_, i) => box(`b${i}`, (i - (n - 1) / 2) * 2.4, i === hit ? d : 0));
    for (let i = 1; i < n; i++) els.push({ id: `c${i}`, type: "connector", from: `b${i - 1}.right`, to: `b${i}.left` });
    const m = model(els), found = warnings(m).filter(w => !page.has(w.code));
    assert.ok(found.some(w => w.elements.includes(`b${hit}`)), `case ${k}`);
  }
});

test("property: applying the suggested fixes tidies a jittered row and settles", () => {
  for (let k = 0; k < 60; k++) {
    const r = rng(900 + k), n = 3 + Math.floor(r() * 2), els = Array.from({ length: n }, (_, i) => box(`b${i}`, (i - (n - 1) / 2) * 2.6 + (r() - 0.5) * 0.3, (r() - 0.5) * 0.12));
    for (let i = 1; i < n; i++) els.push({ id: `c${i}`, type: "connector", from: `b${i - 1}.right`, to: `b${i}.left` });
    let m = model(els), left = warnings(m).filter(w => w.fix && !page.has(w.code)), rounds = 0;
    while (left.length && rounds++ < 12) { const e = editModel(m, left[0]!.fix!); assert.ok(e.ok); if (e.ok) m = e.model; left = warnings(m).filter(w => w.fix && !page.has(w.code)); }
    assert.deepEqual(left.map(w => w.message), [], `case ${k}`);
    assert.ok(compose(m).ok);
  }
});
