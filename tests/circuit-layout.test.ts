import test from "node:test";
import assert from "node:assert/strict";
import { layoutCircuit } from "../vendor/kinetra/packages/core/src/diagram/circuit_schematic.ts";

import type { CircuitSpec, CircuitLayout } from "../vendor/kinetra/packages/core/src/diagram/circuit_schematic.ts";
import { boxSegDistance, near } from "../vendor/kinetra/packages/core/src/diagram/schematic_kit.ts";
import { solveNetlist } from "../vendor/kinetra/packages/core/src/circuit/spice.ts";

// A circuit copied from a figure keeps that figure's arrangement (owner, 2026-11-25: a ladder with diagonals came out as
// one long rail with arches). The full geometry checks are in vendor/kinetra's circuit_layout.test.ts.
test("a circuit given node positions is drawn in that arrangement, diagonals included", () => {
  const R = (from: string, to: string) => ({ kind: "resistor", from, to, value: 10, unit: "Ω" });
  const layout: Record<string, [number, number]> = { 1: [1, 0], 2: [1, 1], 3: [1, 2], 0: [1, 3], 4: [3, 0], 5: [3, 1], 6: [3, 2], 7: [3, 3] };
  const elements = [{ kind: "voltage-source", from: "0", to: "1", value: 120, unit: "V", at: [0, 1.5] as [number, number] },
    R("1", "2"), R("2", "3"), R("3", "0"), R("1", "4"), R("1", "5"), R("5", "2"), R("3", "5"), R("3", "6"), R("3", "7"), R("7", "0"), R("4", "5"), R("5", "6"), R("6", "7")];
  const drawn = layoutCircuit({ layout, elements });
  const unit = drawn.pins[1].at[1].y - drawn.pins[1].at[0].y;
  elements.forEach((e, i) => [e.from, e.to].forEach((n, end) => {
    const p = drawn.pins[i].at[end as 0 | 1];
    assert.ok(Math.abs(p.x - layout[n][0] * unit) < 1 && Math.abs(p.y - layout[n][1] * unit) < 1, `node ${n} moved`);
  }));
  assert.equal(drawn.segments.filter((s) => s.a.x !== s.b.x && s.a.y !== s.b.y).length, 6, "three diagonals, each a lead on both sides of its resistor");
});

const ladder: CircuitSpec = {
  earth:false, dots:"taps",
  layout:{s:[0,0], a:[[1,0],[2,0]], "0":[[0,1.25],[1,1.25],[2,1.25]], b:[[3,0],[3.4,0],[4,0]], c:[[3,1.25],[3.4,1.25],[4,1.25]]},
  elements:[
    {kind:"voltage-source",from:"0",to:"s",value:60,unit:"V"},
    {kind:"resistor",from:"s",to:"a",value:2.4,unit:"kΩ"},
    {kind:"resistor",from:"a",to:"0",value:4.8,unit:"kΩ",at:[1,.625]},
    {kind:"current-source",from:"a",to:"0",value:15,unit:"mA",at:[2,.625]},
    {kind:"resistor",from:"a",to:"b",value:1.6,unit:"kΩ"},
    {kind:"resistor",from:"0",to:"c",value:1.8,unit:"kΩ"},
    {kind:"resistor",from:"b",to:"c",value:5,unit:"kΩ",at:[3,.625]},
    {kind:"variable-resistor",from:"b",to:"c",label:"R_o",at:[4,.625]}
  ]
};

function checkLadder(drawing: CircuitLayout) {
  const { bodies, segments, labels } = drawing;
  assert.equal(bodies.length, 8);
  const center = bodies.map(b => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 }));
  for (const i of [2, 3, 6, 7]) assert.ok(Math.abs(center[i].y - center[0].y) < 0.01);
  assert.equal(center[1].y, center[4].y);
  assert.equal(center[4].x, center[5].x);
  const columns = [0, 1, 2, 3, 4, 6, 7].map(i => center[i].x);
  assert.ok(columns.every((x, i) => !i || x > columns[i - 1]));
  for (const { box, lines } of labels) {
    assert.ok(segments.every(s => boxSegDistance(box, s) > 6.9), lines.join(" "));
    assert.ok(bodies.every(b => !near(box, b, 6.9)), lines.join(" "));
    assert.ok(labels.every(l => l.box === box || !near(box, l.box, 6.9)));
  }
}

test("a two-rail ladder preserves its taps, source directions and adjustable load", () => {
  const drawing = layoutCircuit(ladder);
  checkLadder(drawing);
  assert.equal(drawing.dots.length, 8);
  assert.ok(drawing.pins[0].at[0].y > drawing.pins[0].at[1].y);
  assert.ok(drawing.pins[3].at[0].y < drawing.pins[3].at[1].y);
  assert.deepEqual(drawing.labels.flatMap(l => l.lines), ["60 V", "2.4 kΩ", "4.8 kΩ", "15 mA", "1.6 kΩ", "1.8 kΩ", "5 kΩ", "R_o"]);
  const load = (kind: string) => ({ elements: ladder.elements.map((e, i) => i === 7 ? { ...e, kind, value: 1000 } : e) });
  assert.deepEqual(solveNetlist(load("variable-resistor")), solveNetlist(load("resistor")));
  assert.notEqual(layoutCircuit({ ...ladder, ...load("variable-resistor") }).svg, layoutCircuit({ ...ladder, ...load("resistor") }).svg);
});

test("crowded offset legs leave room for two-line labels without bending series rails", () => {
  const at: ([number, number] | undefined)[] = [[0,.5], undefined, [.5,.5], [1,.5], undefined, undefined, [1.5,.5], [2,.5]];
  const elements = ladder.elements.map((e, i) => ({ ...e, at: at[i], label: ["V_s","R_1","R_2","I_s","R_3","R_4","R_5","R_o"][i] }));
  checkLadder(layoutCircuit({ elements, earth: false, layout: { s:[0,0], a:[1,0], "0":[1,1], b:[2,0], c:[2,1] } }));
});
