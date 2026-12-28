/**
 * The overlap gate for the fixed templates. Every figure is measured from its
 * finished SVG (svg_measure.ts knows nothing of the renderers): no label may
 * touch a line, a shape or another label, no patch may erase geometry, and no
 * wire may dangle, double back or run through a symbol.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { labelFaults, measure, wireFaults } from "./svg_measure.js";
import { renderFBD } from "../../src/diagram/freebody.js";
import { TEMPLATE_FAMILIES, templateCases } from "./template_cases.js";
import { GOLDEN_CASES } from "../compat/golden_cases.js";

const faults = (svg: string, circuit?: boolean) => [...labelFaults(svg), ...(circuit ? wireFaults(svg) : [])].map(f => `${f.kind}: ${f.detail}`);

test("clearance: every gallery, audit and fixture figure is clean", () => {
  const bad = GOLDEN_CASES.flatMap(g => { const f = faults(g.render(), /circuit|fixture-C/.test(g.name)); return f.length ? [`${g.name}: ${f.join("; ")}`] : []; });
  assert.deepEqual(bad, []);
});

for (const family of TEMPLATE_FAMILIES) {
  test(`clearance: ${family} figures stay clean over varied parameters`, () => {
    const bad: string[] = [];
    for (const seed of [1, 2]) for (const c of templateCases(family, 50, seed)) {
      const f = faults(c.render(), c.circuit);
      if (f.length) bad.push(`seed ${seed} ${c.name}: ${f.join("; ")}`);
    }
    assert.deepEqual(bad, []);
  });
}

// Parameter sets that once failed: a current label with its room taken, pins apart by rounding error only,
// and a leader line ending on its own label.
for (const [family, seed, index] of [["netlist", 77, 119], ["netlist", 77, 138], ["netlist", 4242, 154], ["netlist", 4242, 198], ["logic", 31, 27],
  ["free-body", 31, 29], ["free-body", 31, 206], ["free-body", 31, 319]] as const) {
  test(`clearance: ${family} seed ${seed} case ${index} stays clean`, () => {
    const c = templateCases(family, index + 1, seed).find(x => x.name === `${family} ${index}`)!;
    assert.ok(c, "case exists");
    assert.deepEqual(faults(c.render(), c.circuit), []);
  });
}

// --- the measurer catches what it is there to catch ---------------------------------------------------------

const page = (body: string) => `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200">\n<rect x="0" y="0" width="200" height="200" fill="#fff"/>\n<g>\n${body}\n</g>\n</svg>`;
const label = (x: number, y: number, t = "label") => `<text x="${x}" y="${y}" fill="#222" font-size="13" text-anchor="start" font-family="Arial, Helvetica, sans-serif">${t}</text>`;
const stroke = (d: string) => `<path d="${d}" fill="none" stroke="#222" stroke-width="1.6"/>`;
const kinds = (svg: string, wires = false) => new Set((wires ? wireFaults(svg) : labelFaults(svg)).map(f => f.kind));

test("clearance measurer: a clean figure has no faults", () => {
  assert.deepEqual(labelFaults(page(stroke("M10 10 L190 10") + label(50, 60))), []);
});

test("clearance measurer: labels on lines, shapes and labels, and off the page, are faults", () => {
  assert.ok(kinds(page(stroke("M10 56 L190 56") + label(50, 60))).has("label-line"));
  assert.ok(kinds(page(stroke("M40 90 C60 30 80 30 100 90") + label(55, 52))).has("label-line"));
  assert.ok(kinds(page(`<circle cx="60" cy="56" r="8" fill="#1f4f8b" stroke="none"/>` + label(50, 60))).size > 0);
  assert.ok(kinds(page(label(50, 60) + label(60, 64, "other"))).has("label-label"));
  assert.ok(kinds(page(label(190, 60, "outside"))).has("out-of-frame"));
  // Positions are read through transforms.
  assert.ok(kinds(page(stroke("M10 56 L190 56") + `<g transform="translate(20 -20)">${label(30, 80)}</g>`)).has("label-line"));
});

test("clearance measurer: raw markup in a label is a fault", () => {
  for (const t of ["$x$", "\\frac{a}{b}", "v_{max}", "10^{-6}"]) assert.ok(kinds(page(label(50, 60, t))).has("raw-markup"), t);
  for (const t of ["RESET_N", "$5", "x²"]) assert.ok(!kinds(page(label(50, 60, t))).has("raw-markup"), t);
});

test("clearance measurer: a white patch over a line is a fault, one under it is not", () => {
  const patch = `<rect x="50" y="48" width="40" height="16" fill="#ffffff" stroke="none"/>`;
  assert.ok(kinds(page(stroke("M10 56 L190 56") + patch)).has("erased"));
  assert.deepEqual(labelFaults(page(patch + stroke("M10 56 L190 56"))), []);
});

test("clearance measurer: loose, doubled and through-running wires are faults", () => {
  const symbol = `<g data-component="R1">${stroke("M80 90 L120 90 L120 110 L80 110 Z")}</g>`;
  assert.ok(kinds(page(stroke("M10 100 L60 100") + symbol), true).has("wire-end"));
  assert.ok(kinds(page(stroke("M10 100 L60 100 M40 100 L80 100") + symbol), true).has("wire-back"));
  assert.ok(kinds(page(stroke("M10 100 L190 100") + symbol), true).has("wire-symbol"));
  // A symbol or a wire that joins the middle of another wire needs a dot.
  const tee = stroke("M20 20 L20 180") + `<g data-component="R2">${stroke("M60 100 L20 100")}</g>`;
  assert.ok(kinds(page(tee), true).has("missing-dot"));
  assert.ok(!kinds(page(tee + `<circle cx="20" cy="100" r="3" fill="#222"/>`), true).has("missing-dot"));
  const ring = `<g data-component="R1">${stroke("M80 100 L85 95 L95 105 L100 100")}</g>`;
  assert.deepEqual(wireFaults(page(stroke("M80 100 L20 100 L20 160 L160 160 L160 100 L100 100") + ring)), []);
});

test("free-body labels stand at one distance from their arrow, whatever their length", () => {
  const gap = (name: string) => {
    const m = measure(renderFBD({ bodyPosition: { x: 0, y: 0 }, bodySize: { w: 2, h: 1.2 }, frameAngleDeg: 0, forces: [{ point: { x: 0, y: 0 }, components: { x: 0, y: 49 }, magnitude: 49, unit: "N", label: name }], world: { xMin: -6, xMax: 6, yMin: -4, yMax: 4 }, width: 600, height: 400 }));
    const t = m.texts.find(q => /49/.test(q.text))!, tip = m.strokes.filter(s => s.color === "#c0392b").flatMap(s => s.pts).sort((a, b) => a.y - b.y)[0]!;
    return Math.min(Math.abs(t.box.x0 - tip.x), Math.abs(t.box.x1 - tip.x));
  };
  const gaps = ["F_N = mg cos θ", "v_0^2", "x_{max}", "N"].map(gap);
  assert.ok(Math.max(...gaps) - Math.min(...gaps) < 1.5 && Math.max(...gaps) < 14, gaps.join(", "));
});
