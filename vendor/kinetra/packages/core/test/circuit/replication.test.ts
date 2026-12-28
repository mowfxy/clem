import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { circuitReadback, layoutCircuit, renderCircuit } from "../../src/diagram/circuit_schematic.js";
import type { CircuitSpec } from "../../src/diagram/circuit_schematic.js";
// @ts-ignore plain JavaScript: the judge and its cases import nothing from Kinetra
import { list } from "../../../../benchmarks/circuits/cases/index.mjs";
// @ts-ignore
import { judge } from "../../../../benchmarks/circuits/judge.mjs";

type Case = { name: string; category: string; netlist: CircuitSpec; target: { nets: string[] } };
const cases = list as Case[];

test("replication: at least 80 circuits, each with its own target", () => {
  assert.ok(cases.length >= 80, `${cases.length} circuits`);
  assert.equal(new Set(cases.map((c) => c.name)).size, cases.length);
});
for (const c of cases) test(`replication: ${c.category}: ${c.name}`, () => {
  const before = JSON.stringify(c.netlist), svg = renderCircuit(c.netlist), r = judge(svg, c.target);
  assert.equal(JSON.stringify(c.netlist), before, "the netlist was changed");
  assert.equal(r.topology, 1, r.notes.join("; "));
  assert.equal(r.polarity, 1, r.notes.join("; "));
  assert.equal(r.arrangement, 1, r.notes.join("; "));
  assert.equal(r.labels, 1, r.notes.join("; "));
  assert.equal(r.overlaps, 0, r.notes.join("; "));
  assert.equal(renderCircuit(c.netlist), svg, "two renders differ");
});

test("replication: the judge catches wrong drawings", () => {
  const c = cases.find((q) => q.name === "two meshes")!, alter = (f: (n: CircuitSpec) => void) => { const n = structuredClone(c.netlist); f(n); return judge(renderCircuit(n), c.target); };
  assert.equal(alter((n) => { const e = n.elements.find((q) => q.id === "V1")!; [e.from, e.to] = [e.to, e.from]; e.direction = "down"; }).polarity < 1, true, "a turned source");
  assert.equal(alter((n) => { n.elements.find((q) => q.id === "R3")!.to = "c"; delete n.elements.find((q) => q.id === "R3")!.at; delete n.elements.find((q) => q.id === "R3")!.direction; }).topology, 0, "a moved wire");
  assert.ok(alter((n) => { n.elements.find((q) => q.id === "R1")!.value = 20; }).labels < 1, "a wrong value");
  const svg = renderCircuit(c.netlist), dot = /<circle[^>]*r="3.4"[^>]*\/>/.exec(cross())![0];
  assert.equal(judge(svg, c.target).topology, 1);
  // Without its dot, the point where four wires meet is a plain crossing.
  assert.equal(judge(cross().replace(new RegExp(dot.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")), ""), { rows: ["R2", "R1 R4", "R3"], nets: ["R1.right R2.bottom R3.top R4.left"], earth: false }).topology, 0);
  function cross() { return renderCircuit({ earth: false, layout: { m: [1, 1], a: [0, 1], b: [2, 1], t: [1, 0], u: [1, 2] }, elements: [["R1", "a", "m"], ["R2", "t", "m"], ["R3", "m", "u"], ["R4", "m", "b"]].map(([id, from, to]) => ({ id, kind: "resistor", from, to })) }); }
});

test("replication: every circuit also draws correctly without any positions", () => {
  for (const c of cases) {
    if (c.netlist.elements.some((e) => e.kind === "bus" || e.kind === "open")) continue;
    const bare: CircuitSpec = { elements: c.netlist.elements.map(({ at, direction, via, ...e }) => (e.kind === "supply" && direction ? { ...e, direction } : e)) };
    const b = circuitReadback(bare);
    assert.ok(b.ok, `${c.name}: ${b.error?.message}`);
    // The nodes read off the drawing hold exactly the terminals of the netlist.
    const drawn = new Map(b.nodes.map((n) => [n.node, n.connects.filter((k) => !k.startsWith("earth.")).length])), want = new Map<string, number>();
    for (const e of bare.elements) for (const n of e.node !== undefined ? [e.node] : e.terminals ? Object.values(e.terminals) : [e.from!, e.to!]) want.set(n, (want.get(n) ?? 0) + 1);
    for (const [n, k] of want) assert.equal(drawn.get(n), k, `${c.name}: node ${n}`);
  }
});

test("replication: positions a little off still give the same circuit", () => {
  let seed = 9;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  for (const c of cases) {
    const n = structuredClone(c.netlist);
    for (const e of n.elements) if (Array.isArray(e.at)) e.at = [e.at[0] + (rnd() - 0.5) * 0.2, e.at[1] + (rnd() - 0.5) * 0.2];
    const l = layoutCircuit(n);
    assert.ok(!l.warnings!.some((w) => w.code === "W_REARRANGED"), c.name);
  }
});

test("replication: every example in docs/circuits.md draws cleanly, and its kinds exist", () => {
  const doc = readFileSync(new URL("../../../../docs/circuits.md", import.meta.url), "utf8"), examples = [...doc.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => JSON.parse(m[1]!) as CircuitSpec);
  assert.ok(examples.length >= 3);
  for (const e of examples) { const b = circuitReadback(e); assert.ok(b.ok, b.error?.message); assert.deepEqual(b.warnings, []); }
  const kinds = /\*\*Two terminals\*\* \(`from`, `to`\): ([\s\S]*?), and `open`/.exec(doc)![1]!.replace(/\([^)]*\)/g, "").split(",").map((k) => k.trim());
  for (const kind of kinds) assert.ok(circuitReadback({ elements: [{ kind, from: "a", to: "b", id: "X" }, { kind: "resistor", from: "b", to: "0" }, { kind: "battery", from: "0", to: "a" }] }).ok, kind);
});
