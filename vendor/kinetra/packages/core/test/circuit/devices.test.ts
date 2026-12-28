import { test } from "node:test";
import assert from "node:assert/strict";
import { circuitSolvability, solveNetlist, solveNetlistAC } from "../../src/circuit/spice.js";
import type { Netlist } from "../../src/circuit/circuit.js";

const close = (a: number, b: number, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const R = (id: string, from: string, to: string, value: number) => ({ id, kind: "resistor", from, to, value, unit: "Ω" }), V = (id: string, from: string, to: string, value: number) => ({ id, kind: "voltage-source", from, to, value, unit: "V" });
const part = (r: ReturnType<typeof solveNetlist>, id: string) => r.elements.find((e) => e.id === id)!;

test("devices: ideal op-amps follow their feedback", () => {
  const inverting: Netlist = { elements: [V("V1", "0", "in", 0.5), R("R1", "in", "n", 1000), R("Rf", "n", "out", 10000), { id: "U1", kind: "opamp", terminals: { "+": "0", "-": "n", out: "out" } }, R("RL", "out", "0", 2000)] };
  const r = solveNetlist(inverting);
  close(r.nodes.out, -5); close(r.nodes.n, 0);
  // The output sinks the load current and the feedback current: 2.5 mA + 0.5 mA into the part.
  close(part(r, "U1").terminals!.out.current!, 3e-3);
  const follower = solveNetlist({ elements: [V("V1", "0", "in", 3), { id: "U1", kind: "opamp", terminals: { "+": "in", "-": "o", out: "o" } }, R("RL", "o", "0", 50)] });
  close(follower.nodes.o, 3); close(part(follower, "V1").current, 0);
});

test("devices: an op-amp beyond its supplies is reported, not clipped silently", () => {
  const r = solveNetlist({ elements: [V("V1", "0", "in", 2), R("R1", "in", "n", 1000), R("Rf", "n", "out", 10000), { id: "U1", kind: "opamp", label: "U_1", terminals: { "+": "0", "-": "n", out: "out", "v+": "p", "v-": "m" } }, { kind: "supply", node: "p", label: "+15 V" }, { kind: "supply", node: "m", label: "−15 V" }] });
  close(r.nodes.out, -20); close(r.nodes.p, 15); close(r.nodes.m, -15);
  assert.match(r.notes!.join(" "), /U_1.*beyond its supplies/);
});

test("devices: a divider-biased BJT is active, a hard-driven one saturates, an undriven one is off", () => {
  const bias = solveNetlist({ elements: [{ kind: "supply", node: "vcc", label: "V_{CC}", value: 12, unit: "V" }, { kind: "ground", node: "0" }, R("R1", "vcc", "b", 47000), R("R2", "b", "0", 10000), R("RC", "vcc", "c", 2200), R("RE", "e", "0", 1000), { id: "Q1", kind: "npn", terminals: { b: "b", c: "c", e: "e" }, params: { beta: 150 } }] });
  // By hand: V_Th = 120/57 V, R_Th = 470/57 kΩ, I_B = (V_Th − 0.7)/(R_Th + 151 kΩ).
  const vth = 120 / 57, rth = 470000 / 57, ib = (vth - 0.7) / (rth + 151 * 1000), q = part(bias, "Q1");
  close(q.terminals!.b.current!, ib); close(q.current, 150 * ib); close(q.terminals!.e.current!, -151 * ib);
  assert.equal(q.region, "active"); close(bias.nodes.c, 12 - 2200 * 150 * ib);
  const hard = solveNetlist({ elements: [V("V1", "0", "v", 5), R("RC", "v", "c", 1000), R("RB", "v", "b", 10000), { id: "Q1", kind: "npn", terminals: { b: "b", c: "c", e: "0" } }] });
  assert.equal(part(hard, "Q1").region, "saturation"); close(hard.nodes.c, 0.2); assert.match(hard.notes!.join(), /β = 100/);
  const off = solveNetlist({ elements: [V("V1", "0", "v", 5), R("RC", "v", "c", 1000), R("RB", "0", "b", 10000), { id: "Q1", kind: "npn", terminals: { b: "b", c: "c", e: "0" } }] });
  assert.equal(part(off, "Q1").region, "cutoff"); close(off.nodes.c, 5);
  const pnp = solveNetlist({ elements: [V("V1", "0", "v", 5), R("RB", "b", "0", 430000), R("RC", "c", "0", 1000), { id: "Q1", kind: "pnp", terminals: { b: "b", c: "c", e: "v" }, params: { beta: 100 } }] });
  assert.equal(part(pnp, "Q1").region, "active"); close(pnp.nodes.c, 1); close(pnp.nodes.b, 4.3);
});

test("devices: MOSFET and JFET square law", () => {
  // V_GS = 3 V, V_t = 1 V, k = 1 mA/V²: 2 mA in saturation.
  const m = solveNetlist({ elements: [V("V1", "0", "d0", 10), V("V2", "0", "g", 3), R("RD", "d0", "d", 2000), { id: "M1", kind: "nmos", terminals: { g: "g", d: "d", s: "0" }, params: { k: 1e-3, vt: 1 } }] });
  close(part(m, "M1").current, 2e-3); close(m.nodes.d, 6); assert.equal(part(m, "M1").region, "saturation");
  const triode = solveNetlist({ elements: [V("V1", "0", "d0", 10), V("V2", "0", "g", 5), R("RD", "d0", "d", 10000), { id: "M1", kind: "nmos", terminals: { g: "g", d: "d", s: "0" }, params: { k: 1e-3, vt: 1 } }] }), i = part(triode, "M1").current, vds = triode.nodes.d;
  assert.equal(part(triode, "M1").region, "triode"); close(i, 1e-3 * (4 * vds - (vds * vds) / 2)); close(i, (10 - vds) / 10000);
  const p = solveNetlist({ elements: [V("V1", "0", "s", 10), V("V2", "0", "g", 7), R("RD", "d", "0", 1000), { id: "M1", kind: "pmos", terminals: { g: "g", d: "d", s: "s" }, params: { k: 1e-3, vt: 1 } }] });
  close(p.nodes.d, 2); close(part(p, "M1").current, -2e-3);
  // Self-biased JFET: I = I_DSS(1 − I·R/|V_P|)² with 8 mA, 4 V and 500 Ω: the solution must satisfy it.
  const j = solveNetlist({ elements: [V("V1", "0", "d", 15), R("RS", "s", "0", 500), { id: "J1", kind: "njfet", terminals: { g: "0", d: "d", s: "s" }, params: { idss: 8e-3, vp: -4 } }] }), id = part(j, "J1").current;
  close(id, 8e-3 * (1 - (id * 500) / 4) ** 2); assert.ok(id > 2e-3 && id < 4e-3);
  assert.throws(() => solveNetlist({ elements: [V("V1", "0", "d", 5), V("V2", "0", "g", 3), { id: "M1", kind: "nmos", terminals: { g: "g", d: "d", s: "0" } }] }), /needs params.*vt/);
});

test("devices: Zener regulation, potentiometer and SPDT switch", () => {
  const z = solveNetlist({ elements: [V("V1", "0", "a", 12), R("RS", "a", "b", 1000), { id: "Z", kind: "zener", from: "0", to: "b", value: 5.1, unit: "V" }, R("RL", "b", "0", 2000)] });
  close(z.nodes.b, 5.1); close(part(z, "Z").current, -(6.9e-3 - 2.55e-3)); assert.equal(part(z, "Z").region, "breakdown");
  const pot = solveNetlist({ elements: [V("V1", "0", "a", 10), { id: "P", kind: "potentiometer", value: 10, unit: "kΩ", terminals: { a: "a", b: "0", w: "w" }, params: { wiper: 0.25 } }] });
  close(pot.nodes.w, 2.5);
  const sw = (position: "a" | "b") => solveNetlist({ elements: [V("V1", "0", "x", 5), V("V2", "0", "y", 9), { kind: "spdt", terminals: { com: "c", a: "x", b: "y" }, position }, R("R", "c", "0", 100)] }).nodes.c;
  close(sw("a"), 5); close(sw("b"), 9);
});

test("devices: reversed marks give reversed quantities", () => {
  const base = [V("V1", "0", "a", 10), { ...R("R1", "a", "0", 5), current: "i", voltage: "v" }];
  close(solveNetlist({ elements: base }).quantities.i, 2);
  const r = solveNetlist({ elements: [base[0], { ...base[1], currentDirection: "to-from", voltagePlus: "to" }] });
  close(r.quantities.i, -2); close(r.quantities.v, -10);
});

test("devices: phasors for RLC, ideal transformers and op-amp filters", () => {
  const f = 1000, w = 2 * Math.PI * f, src = { id: "V1", kind: "ac-source", from: "0", to: "in", value: 10, unit: "V" };
  const rc = solveNetlistAC({ elements: [src, R("R", "in", "out", 1000), { kind: "capacitor", from: "out", to: "0", value: 1 / (w * 1000), unit: "F" }] }, { frequency: f });
  close(rc.nodes.out.magnitude, 10 / Math.SQRT2); close(rc.nodes.out.phase, -45);
  const t = solveNetlistAC({ elements: [src, { id: "T", kind: "transformer", label: "10:1", terminals: { p1: "in", p2: "0", s1: "s", s2: "0" } }, R("RL", "s", "0", 5)] }, { frequency: 50 });
  close(t.nodes.s.magnitude, 1); close(t.nodes.s.phase, 0); close(t.elements.find((e) => e.id === "V1")!.current.magnitude, 0.02);
  const flipped = solveNetlistAC({ elements: [src, { id: "T", kind: "transformer", label: "10:1", dots: ["p1", "s2"], terminals: { p1: "in", p2: "0", s1: "s", s2: "0" } }, R("RL", "s", "0", 5)] }, { frequency: 50 });
  close(Math.abs(flipped.nodes.s.phase), 180);
  const tap = solveNetlistAC({ elements: [src, { id: "T", kind: "transformer", label: "1:1", terminals: { p1: "in", p2: "0", s1: "a", sct: "0", s2: "b" } }, R("RA", "a", "0", 5), R("RB", "b", "0", 5)] }, { frequency: 50 });
  close(tap.nodes.a.re, 5); close(tap.nodes.b.re, -5);
  const integrator = solveNetlistAC({ elements: [src, R("R", "in", "n", 1000), { kind: "capacitor", from: "n", to: "out", value: 1e-6, unit: "F" }, { kind: "opamp", terminals: { "+": "0", "-": "n", out: "out" } }] }, { frequency: f });
  close(integrator.nodes.out.magnitude, 10 / (w * 1e-3)); close(integrator.nodes.out.phase, 90);
});

test("devices: parts without a model are named, not guessed", () => {
  const spec: Netlist = { elements: [V("V1", "0", "v", 5), { id: "U1", kind: "ic", label: "555", terminals: { VCC: "v", GND: "0" } }, { kind: "crystal", from: "v", to: "0", label: "X_1" }] };
  assert.throws(() => solveNetlist(spec), /can be drawn but not solved: 555: .*X_1: /);
  assert.deepEqual(circuitSolvability(spec).drawnOnly.map((d) => d.kind), ["ic", "crystal"]);
  assert.equal(circuitSolvability({ elements: [V("V1", "0", "v", 5), R("R1", "v", "0", 5)] }).solvable, true);
  assert.throws(() => solveNetlistAC({ elements: [{ kind: "ac-source", from: "0", to: "a", value: 1 }, { kind: "diode", from: "a", to: "0" }] }, { frequency: 50 }), /not linear/);
});
