import { test } from "node:test";
import assert from "node:assert/strict";
import { CircuitError, circuitPlacement, circuitReadback, editCircuit, layoutCircuit, layoutSchematic, renderCircuit } from "../../src/diagram/circuit_schematic.js";
import type { CircuitSpec, Schematic } from "../../src/diagram/circuit_schematic.js";
import { compareWithNetlist, readNets } from "../../src/diagram/circuit_check.js";
import type { DrawnFigure } from "../../src/diagram/circuit_check.js";

const R = (id: string, from: string, to: string, more: object = {}) => ({ id, kind: "resistor", from, to, ...more });
const stage: CircuitSpec = { elements: [
  { id: "Q1", kind: "npn", label: "Q_1", terminals: { b: "b", c: "c", e: "0" }, at: [2, 2], currents: { c: "I_C" } }, R("RC", "v", "c", { label: "R_C", at: [2, 1], direction: "down" }), R("RB", "in", "b", { label: "R_B", at: [1, 2], direction: "right" }),
  { kind: "supply", node: "v", label: "V_{CC}", at: [2, 0.4] }, { kind: "ground", node: "0", at: [2, 2.8] }, { kind: "terminal", node: "in", label: "v_i", at: [0.3, 2] }] };
const error = (spec: CircuitSpec) => { try { renderCircuit(spec); } catch (e) { assert.ok(e instanceof CircuitError, String(e)); return e; } throw new Error("drawn without an error"); };

test("circuit parts: a dot marks the node where four wires meet, whatever way the wires were merged", () => {
  for (const m of [[1, 1], [2, 1]] as const) {
    const l = layoutCircuit({ earth: false, layout: { m: [...m], a: [0, 1], b: [3, 1], t: [m[0], 0], u: [m[0], 2] }, elements: [R("1", "a", "m"), R("2", "t", "m"), R("3", "m", "u"), R("4", "m", "b")] });
    assert.equal(l.dots.length, 1);
  }
  const rail = layoutCircuit({ elements: [R("1", "a", "0"), R("2", "a", "0"), R("3", "a", "b"), R("4", "b", "0"), R("5", "a", "0")] });
  assert.ok(rail.dots.length >= 4);
});

test("circuit parts: the checker reads dots, crossings, opens and shorts from the drawing alone", () => {
  const seg = (x1: number, y1: number, x2: number, y2: number) => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 } }), t = (part: string, node: string, x: number, y: number) => ({ part, terminal: "p", node, at: { x, y } });
  const cross: DrawnFigure = { segments: [seg(0, 50, 100, 50), seg(50, 0, 50, 100)], dots: [], bodies: [], tied: [], terminals: [t("L", "a", 0, 50), t("R", "a", 100, 50), t("T", "b", 50, 0), t("B", "b", 50, 100)] };
  assert.deepEqual(compareWithNetlist(cross), []);
  assert.equal(readNets(cross).crossings.length, 1);
  assert.equal(compareWithNetlist({ ...cross, dots: [{ x: 50, y: 50 }] })[0].code, "E_SHORT");
  const joined = { ...cross, terminals: cross.terminals.map((q) => ({ ...q, node: "a" })) };
  assert.equal(compareWithNetlist(joined)[0].code, "E_OPEN");
  assert.deepEqual(compareWithNetlist({ ...joined, dots: [{ x: 50, y: 50 }] }), []);
  // A wire that runs along another one is joined to it.
  assert.equal(compareWithNetlist({ ...cross, segments: [seg(0, 50, 100, 50), seg(50, 0, 50, 50), seg(50, 50, 80, 50), seg(50, 100, 80, 50)] }).length > 0, true);
  // Two symbols of one ground are one node without a wire.
  const split: DrawnFigure = { segments: [seg(0, 0, 0, 10), seg(50, 0, 50, 10)], dots: [], bodies: [], terminals: [t("A", "0", 0, 0), t("G1", "0", 0, 10), t("B", "0", 50, 0), t("G2", "0", 50, 10)], tied: [] };
  assert.equal(compareWithNetlist(split)[0].code, "E_OPEN");
  assert.deepEqual(compareWithNetlist({ ...split, tied: ["G1", "G2"].map((part) => ({ key: "ground", part, terminal: "p" })) }), []);
});

test("circuit parts: positions are kept exactly, turned and mirrored as asked", () => {
  const f = layoutCircuit(stage).figure!, U = f.unit, q = f.parts.find((p) => p.id === "Q1")!, term = (n: string) => q.terminals.find((t) => t.name === n)!.at;
  assert.ok(Math.abs(q.c.x - 2 * U) < 3 && Math.abs(q.c.y - 2 * U) < 3);
  assert.ok(term("c").y < q.c.y && term("e").y > q.c.y && term("b").x < q.c.x);
  const at = (more: object) => { const g = layoutCircuit({ elements: [{ id: "Q1", kind: "npn", terminals: { b: "b", c: "c", e: "e" }, at: [1, 1], ...more }], earth: false }).figure!.parts[0]; return Object.fromEntries(g.terminals.map((t) => [t.name, [Math.sign(Math.round(t.at.x - g.c.x)), Math.sign(Math.round(t.at.y - g.c.y))]])); };
  assert.deepEqual(at({}), { b: [-1, 0], c: [0, -1], e: [0, 1] });
  assert.deepEqual(at({ mirror: "x" }), { b: [1, 0], c: [0, -1], e: [0, 1] });
  assert.deepEqual(at({ mirror: "y" }), { b: [-1, 0], c: [0, 1], e: [0, -1] });
  assert.deepEqual(at({ rotate: 90 }), { b: [0, -1], c: [1, 0], e: [-1, 0] });
  // One terminal can be pinned instead of the centre.
  const op = layoutCircuit({ earth: false, elements: [{ id: "U1", kind: "opamp", terminals: { "+": "p", "-": "n", out: "o" }, at: { "-": [2, 1] } }] }).figure!, m = op.parts[0].terminals.find((t) => t.name === "-")!.at;
  assert.ok(Math.abs(m.x - 2 * op.unit) < 0.1 && Math.abs(m.y - op.unit) < 0.1);
});

test("circuit parts: precise errors instead of a wrong or rearranged figure", () => {
  const two = { a: [0, 0], b: [2, 0] } as const;
  const clash: CircuitSpec = { layout: { a: [0, 0], b: [0, 0], 0: [0, 1] }, elements: [R("R1", "a", "b"), R("R2", "b", "0"), { kind: "battery", from: "0", to: "a" }] };
  assert.equal(error(clash).code, "E_POSITION");
  assert.ok(layoutCircuit(clash).warnings!.some((w) => w.code === "W_REARRANGED"), "layoutCircuit says that it moved things");
  assert.match(error({ elements: [R("R1", "a", "b", { at: [1, 1], direction: "right" }), R("R2", "b", "0", { at: [1, 1], direction: "right" })] }).message, /both at \[1, 1\]/);
  assert.match(error({ elements: [...stage.elements, R("RX", "x", "y", { label: "R_X" })] }).message, /R_X has no place.*"at"/);
  assert.match(error({ elements: [{ kind: "npn", terminals: { b: "1", c: "2" }, at: [0, 0] }] }).message, /missing terminal "e"/);
  assert.match(error({ elements: [{ kind: "npn", terminals: { b: "1", c: "2", e: "3", x: "4" }, at: [0, 0] }] }).message, /no terminal "x"; a npn has b, c, e/);
  assert.match(error({ elements: [{ kind: "ic", terminals: { A: "1" }, pins: { left: ["B"] }, at: [0, 0] }] }).message, /not among its pins \(B\)/);
  assert.match(error({ elements: [R("R1", "a", "b")], layout: { ...two, a: [[0, 0], [2, 0]] } as never }).message, /layout|positions|room/);
  assert.match(error({ elements: stage.elements, boxes: [{ around: ["R9"] }] }).message, /"R9"/);
  assert.throws(() => renderCircuit({ elements: [{ kind: "flux-capacitor", from: "a", to: "0" }] }), /unsupported component kind/);
  // The author's own wire runs through a symbol.
  const through = error({ earth: false, layout: { a: [[0, 0], [4, 0]], b: [2, 1] }, elements: [R("R1", "a", "b", { at: [2, 0], direction: "right" }), R("R2", "a", "b")] });
  assert.match(through.message, /R1/); assert.ok(through.parts.includes("R1"));
});

test("circuit parts: grounds and rails join by symbol, two different nodes on one kind of ground are an error", () => {
  const f = (second: string): CircuitSpec => ({ elements: [R("R1", "a", "0", { at: [0, 1], direction: "down" }), R("R2", "a", second, { at: [2, 1], direction: "down" }), { kind: "ground", node: "0", at: [0, 2] }, { kind: "ground", node: second, at: [2, 2] }] });
  const l = layoutCircuit(f("0"));
  assert.equal(readNets(l.figure!.drawn).nets.length, 2);
  assert.equal(error(f("other")).code, "E_SHORT");
  assert.ok(renderCircuit({ elements: f("other").elements.map((e, i) => (i === 3 ? { ...e, kind: "chassis-ground" } : e)) }));
});

test("circuit parts: hops, meshes, boxes, open terminals, notes and formulas are drawn", () => {
  const spec: CircuitSpec = { crossings: "hop", symbols: "iec", earth: false, layout: { a: [0, 1], b: [3, 1], c: [1.5, 0], d: [1.5, 2] }, elements: [{ kind: "wire", from: "a", to: "b", id: "W" }, { kind: "wire", from: "c", to: "d", id: "X" }] };
  const l = layoutCircuit(spec); assert.equal(l.figure!.crossings.length, 1); assert.match(l.svg, /A6 6 0 0 1/);
  const m = layoutCircuit({ elements: [{ id: "V", kind: "battery", from: "0", to: "a", label: "E" }, R("R1", "a", "b"), R("R2", "b", "0", { label: "\\frac{R}{2}" })], meshes: [{ label: "i_1", loop: ["V", "R2"], direction: "ccw" }], boxes: [{ label: "Load", around: ["R2"] }], notes: [{ text: "Stage 1", at: [1, -1.2] }] });
  assert.equal(m.figure!.meshes[0].cw, false); assert.match(m.svg, /stroke-dasharray="6 4"/); assert.match(m.svg, />Stage 1</); assert.ok(!/\\frac|undefined|NaN/.test(m.svg));
  const o = circuitReadback({ earth: false, layout: { a: [0, 0], b: [0, 1.5] }, elements: [{ id: "O", kind: "open", from: "a", to: "b", voltage: "V_{oc}" }] });
  assert.equal(o.parts[0].voltage!.plus, "top"); assert.equal(o.nodes.length, 2);
});

test("readback: facts in reading order, connections from the drawn wires", () => {
  const b = circuitReadback(stage), q = b.parts.find((p) => p.id === "Q1")!;
  assert.ok(b.ok); assert.deepEqual(b.parts.map((p) => p.kind), ["supply", "resistor", "terminal", "resistor", "npn", "ground"]);
  assert.deepEqual(q.neighbours, { left: "RB", above: "RC", below: "E5" });
  assert.equal(q.terminals.c.side, "top"); assert.equal(q.arrow, "points down and right"); assert.deepEqual(q.currents, [{ label: "I_C", direction: "down", at: "c" }]);
  assert.deepEqual(b.nodes.find((n) => n.node === "c")!.connects, ["RC.to", "Q1.c"]);
  assert.match(b.text, /Q_1: NPN transistor at \[2,2\]; b \(left\) on node b, c \(top\) on node c, e \(bottom\) on node 0/);
  assert.match(b.text, /node c: R_C bottom, Q_1\.c/);
  const v = circuitReadback({ elements: [{ kind: "voltage-source", from: "0", to: "a", value: 5, unit: "V" }, R("R1", "a", "0", { voltage: "v_o", voltagePlus: "to", current: "i", currentDirection: "to-from" })] });
  assert.match(v.text, /5 V: voltage source.*\+ at the top/); assert.match(v.text, /voltage v_o with \+ at the bottom; current i points up/);
  const bad = circuitReadback({ elements: [{ kind: "npn", terminals: { b: "1" } }] });
  assert.equal(bad.ok, false); assert.equal(bad.error!.code, "E_TERMINAL"); assert.match(bad.text, /^NOT DRAWN/);
  assert.equal(circuitReadback(null as never).ok, false);
});

test("placement: the map gives boxes, anchors, labels and free areas in grid units", () => {
  const p = circuitPlacement(stage);
  assert.equal(p.canvas.yDown, true); assert.equal(p.parts.Q1.type, "npn"); assert.ok(p.parts.Q1.anchors.c[1] < p.parts.Q1.anchors.e[1]);
  for (const q of Object.values(p.parts)) assert.ok(q.box.x1 >= q.box.x0 && q.px.x0 >= 0 && q.px.x1 <= p.canvas.width);
  assert.ok(p.labels.some((l) => l.of === "RC" && l.text === "R_C")); assert.ok(p.free.length > 0 && p.wires.b.length > 0);
});

test("edits: by id or label, never changing the input, with errors that name the choices", () => {
  const frozen = JSON.stringify(stage), ok = (edits: Parameters<typeof editCircuit>[1], from = stage) => { const r = editCircuit(from, edits); assert.ok(r.ok, JSON.stringify(r)); return r.netlist; };
  const n = ok([{ op: "set", id: "R_C", props: { value: 2200, unit: "Ω" } }, { op: "move", id: "RB", dx: -0.2 }, { op: "label", id: "Q1", label: "T_1", side: "right" }]);
  assert.equal(n.elements[1].value, 2200); assert.deepEqual(n.elements[2].at, [0.8, 2]); assert.equal(n.elements[0].label, "T_1"); assert.equal(JSON.stringify(stage), frozen); assert.ok(circuitReadback(n).ok);
  // Moving a part of a figure without positions keeps every other part where it was drawn.
  const auto: CircuitSpec = { elements: [{ id: "V1", kind: "battery", from: "0", to: "a" }, R("R1", "a", "b"), R("R2", "b", "0")] }, was = circuitReadback(auto).parts, moved = circuitReadback(ok([{ op: "move", id: "R2", dx: 0.8 }], auto)).parts;
  const at = (l: typeof was, id: string) => l.find((p) => p.id === id)!.at;
  assert.ok(Math.abs(at(moved, "R2")[0] - at(was, "R2")[0] - 0.8) < 0.05); assert.deepEqual(at(moved, "V1"), at(was, "V1"));
  const added = ok([{ op: "add", element: { kind: "capacitor", from: "c", to: "0", label: "C_1", at: [3.2, 2], direction: "down" } }, { op: "node", node: "in", rename: "vin" }, { op: "connect", id: "Q1", terminal: "e", node: "e" }, { op: "add", element: { kind: "resistor", from: "e", to: "0", at: [2, 2.9], direction: "down" } }, { op: "move", id: "E5", dy: 1 }]);
  assert.ok(circuitReadback(added).ok); assert.equal(added.elements.find((e) => e.id === "RB")!.from, "vin");
  assert.equal(ok([{ op: "remove", id: "RB", join: true }]).elements[0].terminals!.b, "in");
  const bad = editCircuit(stage, [{ op: "set", id: "R9", props: {} }]); assert.ok(!bad.ok); assert.match(bad.errors[0].message, /no element "R9".*RC \(R_C\)/); assert.equal(bad.errors[0].path, "edits[0]");
  const same = editCircuit({ elements: [R("a", "1", "0", { label: "R" }), R("b", "1", "0", { label: "R" })] }, [{ op: "remove", id: "R" }]); assert.ok(!same.ok); assert.match(same.errors[0].message, /names 2 elements/);
});

test("placed schematics: random wiring is drawn as given, without loose ends", () => {
  let seed = 5;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  for (let n = 0; n < Number(process.env.FUZZ ?? 60); n++) {
    const cells = Array.from({ length: 20 }, (_, i) => ({ x: (i % 5) * 2 + 1, y: Math.floor(i / 5) * 1.5 + 1 })).sort(() => rnd() - 0.5), k = 3 + Math.floor(rnd() * 4), pin = (c: number, p: number) => ({ componentId: `C${c}`, pin: p as 0 | 1 });
    const s: Schematic = { width: 800, height: 560, world: { xMin: 0, xMax: 10, yMin: 0, yMax: 7 }, components: cells.slice(0, k).map((position, i) => ({ id: `C${i}`, kind: (["resistor", "capacitor", "voltage-source", "zener"] as const)[Math.floor(rnd() * 4)], position, rotationDeg: rnd() < 0.5 ? 90 : 0 })), wires: Array.from({ length: k }, (_, i) => ({ from: pin(i, 1), to: pin((i + 1) % k, 0) })) };
    if (k > 3) s.wires.push({ from: pin(0, 1), to: pin(2, 0) });
    const l = layoutSchematic(s), up = new Map<string, string>(), find = (a: string): string => (up.has(a) ? find(up.get(a)!) : a);
    for (const w of s.wires) { const a = find(`${w.from.componentId}.${w.from.pin}`), b = find(`${(w.to as { componentId: string }).componentId}.${(w.to as { pin: number }).pin}`); if (a !== b) up.set(a, b); }
    const f: DrawnFigure = { segments: l.segments, dots: l.dots, bodies: [], tied: [], terminals: l.pins.flatMap((p) => p.at.map((at, i) => ({ part: p.id, terminal: String(i), node: find(`${p.id}.${i}`), at }))) };
    assert.deepEqual(compareWithNetlist(f).map((m) => m.message), [], `schematic ${n}`);
  }
});

test("placed schematics: an earth symbol beside a wire keeps clear of it", () => {
  const l = layoutSchematic({ width: 600, height: 400, world: { xMin: 0, xMax: 6, yMin: 0, yMax: 4 }, components: [{ id: "R", kind: "resistor", position: { x: 2, y: 3 } }, { id: "G", kind: "ground", position: { x: 2.3, y: 2 } }, { id: "V", kind: "battery", position: { x: 2.48, y: 1 }, rotationDeg: 90 }, { id: "C", kind: "capacitor", position: { x: 4, y: 3 } }],
    wires: [{ from: { componentId: "R", pin: 1 }, to: { componentId: "G", pin: 0 } }, { from: { componentId: "C", pin: 0 }, to: { componentId: "V", pin: 1 }, via: [{ x: 2.48, y: 3.4 }] }] });
  const bar = Math.max(...[.../<g data-component="G">(.*?)<\/g>/.exec(l.svg)![1]!.matchAll(/ H([\d.]+)/g)].map((m) => Number(m[1])));
  for (const s of l.segments) if (Math.abs(s.a.x - s.b.x) < 0.5 && s.a.x > bar - 0.1 && s.a.x < bar + 60) assert.ok(s.a.x - bar >= 5, `${s.a.x - bar} px from the bar to the wire`);
});

test("automatic layout: a crowded netlist is drawn larger rather than with labels beside the wrong part", () => {
  const E = (id: string, kind: string, from: string, to: string, more: object = {}) => ({ id, kind, from, to, label: id, value: 1, unit: ({ resistor: "Ω", capacitor: "µF", inductor: "mH", "voltage-source": "V" } as Record<string, string>)[kind], ...more });
  const l = layoutCircuit({ elements: [E("V_1", "voltage-source", "0", "a"), E("R_1", "resistor", "a", "b", { current: "i_1" }), E("L_1", "inductor", "b", "c"), E("C_1", "capacitor", "c", "d"), E("R_2", "resistor", "d", "0", { voltage: "v_2" }), E("C_2", "capacitor", "b", "0"), E("L_2", "inductor", "b", "0", { voltage: "v_3" }), E("R_3", "resistor", "a", "d"), E("R_4", "resistor", "b", "0"), E("C_3", "capacitor", "c", "a")] });
  assert.ok(!l.warnings!.some((w) => w.code === "W_CROWDED"), JSON.stringify(l.warnings));
});

const awayFrom = (p: { x: number; y: number }, s: { a: { x: number; y: number }; b: { x: number; y: number } }) => { const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y, l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((p.x - s.a.x) * dx + (p.y - s.a.y) * dy) / l)) : 0; return Math.hypot(p.x - s.a.x - dx * t, p.y - s.a.y - dy * t); };

test("circuit parts: a wire keeps clear of the dots of other nodes and goes round a bridge", () => {
  const D = (id: string, from: string, to: string, at: [number, number]) => ({ id, kind: "diode", from, to, at });
  const f = layoutCircuit({ earth: false, layout: { p: [3, 0], n: [3, 2], l: [2, 1], q: [4, 1] }, elements: [{ id: "T1", kind: "transformer", terminals: { p1: "a", p2: "b", s1: "l", s2: "q" }, at: [0.4, 1] }, D("D1", "l", "p", [2.5, 0.5]), D("D2", "q", "p", [3.5, 0.5]), D("D3", "n", "l", [2.5, 1.5]), D("D4", "n", "q", [3.5, 1.5]), R("RL", "p", "n", { at: [5, 1], direction: "down" })] }).figure!;
  const { nets } = readNets(f.drawn);
  for (const dot of f.dots) for (const net of nets) {
    const d = Math.min(Infinity, ...net.pieces.map((s) => awayFrom(dot, s)));
    assert.ok(d < 0.8 || d >= 0.25 * f.unit - 1 || d >= 14, `a foreign wire passes ${d.toFixed(1)} px from a dot`);
  }
  const s2 = nets.find((n) => n.terminals.includes("T1.s2"))!, U = f.unit;
  assert.ok(!s2.pieces.some((s) => Math.abs(s.a.y - s.b.y) < 0.5 && s.a.y > 0.1 * U && s.a.y < 1.9 * U && Math.max(s.a.x, s.b.x) > 2.2 * U), "the wire runs through the bridge");
});

test("circuit parts: no wire stands between a label and its part", () => {
  const Z = (id: string, from: string, to: string) => ({ id, kind: "impedance", from, to, label: id });
  const f = layoutCircuit({ earth: false, layout: { a: [2, 0], b: [0, 3], c: [4, 3], n: [2, 1.9] }, elements: [Z("Z_{ab}", "a", "b"), Z("Z_{bc}", "b", "c"), Z("Z_{ca}", "a", "c"), R("Ra", "a", "n", { label: "R_a", at: [2, 0.95] }), R("Rb", "b", "n", { label: "R_b", at: [1, 2.45] }), R("Rc", "c", "n", { label: "R_c", at: [3, 2.45] })] }).figure!;
  assert.deepEqual(f.warnings, []);
  for (const id of ["Rb", "Rc"]) { const l = f.labels.find((q) => q.of === id)!; assert.ok(l.box.y + l.box.h < 3 * f.unit, `${id} is labelled below the bottom side`); }
});

test("readback: plain two-terminal circuits report their labels, voltages and currents too", () => {
  const b = circuitReadback({ elements: [{ id: "V1", kind: "battery", from: "0", to: "a", label: "E" }, R("R1", "a", "b", { label: "R_1", current: "i" }), R("R2", "b", "0", { label: "R_2", voltage: "v_o" })] });
  assert.deepEqual(b.parts.find((p) => p.id === "R2")!.voltage, { label: "v_o", plus: "top", minus: "bottom" });
  assert.equal(b.parts.find((p) => p.id === "R1")!.currents![0]!.direction, "right"); assert.match(b.text, /voltage v_o with \+ at the top/);
  assert.ok(circuitPlacement({ elements: [{ kind: "battery", from: "0", to: "a" }, R("R1", "a", "0", { label: "R_1" })] }).labels.some((l) => l.of === "R1"));
});

test("circuit parts: an open pair accepts a position that agrees with its nodes and refuses one that does not", () => {
  const spec = (at?: [number, number]): CircuitSpec => ({ earth: false, layout: { x: [0, 0], a: [2, 0], 0: [[0, 2], [2, 2]] }, elements: [{ kind: "battery", from: "0", to: "x", at: [0, 1] }, R("R1", "x", "a"), { id: "O1", kind: "open", from: "a", to: "0", voltage: "V_{oc}", ...(at ? { at } : {}) }] });
  const facts = (s: CircuitSpec) => circuitReadback(s).parts;
  assert.deepEqual(facts(spec([2, 1])), facts(spec()));
  assert.equal(error(spec([4, 1])).code, "E_POSITION");
});
