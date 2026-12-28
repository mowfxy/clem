/**
 * Operating points and phasors for netlists with parts beyond the basic two-terminal set: ideal op-amps and
 * transformers, transistors in their textbook regions, Zeners, switches and potentiometers. Parts without a standard
 * ideal model are drawn but not solved, and every entry point says so by name.
 */

import { readElements } from "../diagram/circuit_figure.js";
import type { ReadElement } from "../diagram/circuit_figure.js";
import { CircuitError } from "../diagram/circuit_spec.js";
import { netlistGround, parseControl, siValue } from "./circuit.js";
import type { Netlist } from "./circuit.js";
import type { SymbolKind } from "../diagram/schematic_kit.js";
import { solveLinear } from "./spice.js";
import type { NetlistDCResult, NetlistElementResult } from "./spice.js";

const RESISTIVE = new Set(["resistor", "variable-resistor", "lamp", "thermistor", "ldr", "varistor", "impedance"]);
const CAPACITIVE = new Set(["capacitor", "polarized-capacitor", "variable-capacitor"]);
const INDUCTIVE = new Set(["inductor", "variable-inductor", "iron-core-inductor"]);
const SHORTS = new Set(["wire", "ammeter", "galvanometer", "fuse"]);
const OPENS = new Set(["voltmeter", "open"]);
const SWITCHES = new Set(["switch", "pushbutton"]);
const FORWARD: Record<string, number> = { diode: 0.7, led: 2, zener: 0.7, schottky: 0.3, photodiode: 0.7, varactor: 0.7 };
const SOURCES = new Set(["voltage-source", "battery", "current-source", "dependent-voltage-source", "dependent-current-source"]);
const PASSIVE_ONE = new Set(["ground", "chassis-ground", "signal-ground", "terminal", "net-label", "antenna", "supply"]);
const DC_MULTI = new Set(["opamp", "transformer", "potentiometer", "spdt", "dpdt", "npn", "pnp", "nmos", "pmos", "njfet", "pjfet"]);
const AC_MULTI = new Set(["opamp", "transformer", "potentiometer", "spdt", "dpdt"]);
/** Parts whose resistance, when given in ohms, is all a DC circuit sees of them. */
const OHMIC_LOAD = new Set(["motor", "speaker", "relay-coil", "buzzer"]);

export interface CircuitSolvability { solvable: boolean; /** Parts that are drawn but have no model here, with the reason. */ drawnOnly: { id: string; label: string; kind: string; reason: string }[] }
/** Which parts of a netlist the solver covers: `solveNetlist` for "dc", `solveNetlistAC` for "ac". */
export function circuitSolvability(spec: Netlist, analysis: "dc" | "ac" = "dc"): CircuitSolvability {
  const drawnOnly = readElements(spec as never).flatMap((e) => { const reason = unsolved(e, analysis); return reason ? [{ id: e.id, label: e.name, kind: e.spec.kind, reason }] : []; });
  return { solvable: !drawnOnly.length, drawnOnly };
}
function unsolved(e: ReadElement, analysis: "dc" | "ac"): string | null {
  const k = e.spec.kind;
  if (PASSIVE_ONE.has(k) || RESISTIVE.has(k) || CAPACITIVE.has(k) || INDUCTIVE.has(k) || SHORTS.has(k) || OPENS.has(k) || SWITCHES.has(k) || SOURCES.has(k)) return null;
  if (OHMIC_LOAD.has(k)) return e.value !== undefined && /(Ω|ohms?)$/i.test(e.unit ?? "") ? null : `a ${k} is solved only as a resistance: give its value in Ω`;
  if (analysis === "dc") {
    if (k in FORWARD || DC_MULTI.has(k)) return null;
    if (k === "ac-source") return "an AC source has no DC value; use solveNetlistAC";
  } else {
    if (k === "ac-source" || AC_MULTI.has(k)) return null;
    if (k in FORWARD || DC_MULTI.has(k)) return `a ${k} is not linear, and small-signal models are not derived; draw its small-signal circuit instead`;
  }
  return `there is no standard ideal model for a ${k}${e.label ? ` such as "${e.label}"` : ""}`;
}

type Cx = { re: number; im: number };
const cx = (re: number, im = 0): Cx => ({ re, im }), mul = (a: Cx, b: Cx) => cx(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re), magnitude = (a: Cx) => Math.hypot(a.re, a.im);
/** Linear equations over node voltages and branch currents, complex so that one builder serves DC and phasors. */
class Equations {
  nodes: string[]; ref: Set<string>; rows: { a: Map<number, Cx>; b: Cx }[] = []; n: number;
  constructor(nodes: string[], ref: Set<string>) { this.ref = ref; this.nodes = nodes.filter((x) => !ref.has(x)); this.n = this.nodes.length; for (let i = 0; i < this.n; i++) this.rows.push({ a: new Map(), b: cx(0) }); }
  add(row: number, col: number, v: Cx) { const m = this.rows[row].a, o = m.get(col); m.set(col, o ? cx(o.re + v.re, o.im + v.im) : v); }
  /** Adds k × V(node) to a row. */
  volt(row: number, node: string, k: Cx | number) { if (!this.ref.has(node)) this.add(row, this.nodes.indexOf(node), typeof k === "number" ? cx(k) : k); }
  /** A branch whose current flows a → b inside the part; returns the unknown and its own equation. */
  branch(a: string, b: string): number { const i = this.rows.length; this.rows.push({ a: new Map(), b: cx(0) }); if (!this.ref.has(a)) this.add(this.nodes.indexOf(a), i, cx(1)); if (!this.ref.has(b)) this.add(this.nodes.indexOf(b), i, cx(-1)); return i; }
  rhs(row: number, v: Cx | number) { this.rows[row].b = typeof v === "number" ? cx(v) : v; }
  solve(): { v: (node: string) => Cx; i: (branch: number) => Cx } {
    const N = this.rows.length, complex = this.rows.some((r) => r.b.im !== 0 || [...r.a.values()].some((v) => v.im !== 0)), M = complex ? 2 * N : N;
    const A = Array.from({ length: M }, () => new Array<number>(M).fill(0)), b = new Array<number>(M).fill(0);
    this.rows.forEach((r, i) => { for (const [j, v] of r.a) { A[i][j] = v.re; if (complex) { A[i][j + N] = -v.im; A[i + N][j] = v.im; A[i + N][j + N] = v.re; } } b[i] = r.b.re; if (complex) b[i + N] = r.b.im; });
    let x: number[];
    try { x = solveLinear(A, b); } catch { throw new CircuitError("E_SINGULAR", "the circuit has no unique solution. Look for a node joined to the rest only through capacitors, open switches or gates, a loop of voltage sources or shorts, or an op-amp without feedback."); }
    if (!x.every(Number.isFinite)) throw new CircuitError("E_SINGULAR", "the circuit has no unique solution");
    const at = (k: number) => cx(x[k], complex ? x[k + N] : 0);
    return { v: (node) => (this.ref.has(node) ? cx(0) : at(this.nodes.indexOf(node))), i: at };
  }
}

type Setup = { els: ReadElement[]; nodes: string[]; ground: string; refs: Set<string>; si: Map<string, number | undefined>; controls: Map<string, { el: ReadElement; type: "i" | "v" }> };
const key = (s: string) => s.replace(/[\s${}]/g, "");
function setup(spec: Netlist, analysis: "dc" | "ac"): Setup {
  const els = readElements(spec as never), blocked = circuitSolvability(spec, analysis).drawnOnly;
  if (blocked.length) throw new CircuitError("E_NOT_SOLVED", `the figure can be drawn but not solved: ${blocked.map((b) => `${b.label}: ${b.reason}`).join("; ")}`, blocked.map((b) => b.id));
  const wired = els.filter((e) => e.terms.length > 1 || e.spec.kind === "supply");
  const nodes = [...new Set(wired.flatMap((e) => e.terms.map((t) => t.node)))], symbols = els.filter((e) => /ground$/.test(e.spec.kind)).map((e) => e.terms[0].node);
  const pairs = wired.flatMap((e) => (e.terms.length === 2 ? [{ from: e.terms[0].node, to: e.terms[1].node }] : e.terms.map((t) => ({ from: t.node, to: t.node }))));
  const ground = spec.ground ?? symbols[0] ?? netlistGround(pairs).ground;
  if (!nodes.includes(ground)) throw new CircuitError("E_INPUT", `ground node "${ground}" is not used by any element`);
  const si = new Map(els.map((e) => {
    const k = e.spec.kind; if (e.value === undefined || k.startsWith("dependent")) return [e.id, undefined];
    const as: SymbolKind = RESISTIVE.has(k) || OHMIC_LOAD.has(k) || k === "potentiometer" ? "resistor" : CAPACITIVE.has(k) ? "capacitor" : INDUCTIVE.has(k) ? "inductor" : k === "supply" ? "voltage-source" : k in FORWARD ? "diode" : (k as SymbolKind);
    return [e.id, siValue(e.value, e.unit, as, e.name)];
  }));
  // A rail labelled "+12 V" states its own voltage.
  for (const e of els) if (e.spec.kind === "supply" && si.get(e.id) === undefined) { const m = /^\s*([+\-−]?)\s*(\d+(?:\.\d+)?)\s*(m|k)?V\s*$/.exec(e.label ?? ""); if (m) si.set(e.id, Number(m[2]) * (/[-−]/.test(m[1]) ? -1 : 1) * (m[3] === "k" ? 1e3 : m[3] === "m" ? 1e-3 : 1)); }
  const controls: Setup["controls"] = new Map();
  for (const e of els) { if (e.current) controls.set(key(e.current), { el: e, type: "i" }); if (e.voltage) controls.set(key(e.voltage), { el: e, type: "v" }); }
  return { els, nodes, ground, refs: new Set([ground, ...symbols]), si, controls };
}
const node = (e: ReadElement, t: string) => e.terms.find((q) => q.name === t)?.node;
const need = (s: Setup, e: ReadElement, what = "a value"): number => { const v = s.si.get(e.id); if (v === undefined) throw new CircuitError("E_VALUE", `${e.name} needs ${what} to be solved`, [e.id]); return v; };
/** Primary turns over secondary turns: params.ratio, or a label such as "10:1". */
function turns(e: ReadElement): number {
  const m = /(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)/.exec(e.label ?? ""), r = e.params?.ratio ?? (m ? Number(m[1]) / Number(m[2]) : undefined);
  if (r === undefined || !(r > 0)) throw new CircuitError("E_VALUE", `${e.name} needs its turns ratio: a label such as "10:1" or params {"ratio": 10}`, [e.id]);
  return r;
}

/** Equations shared by DC and phasor analysis; `branches` maps parts to their current unknowns. */
function linear(s: Setup, q: Equations, omega: number | null, branches: Map<string, number>, e: ReadElement): boolean {
  const k = e.spec.kind, [a, b] = e.terms.map((t) => t.node), own = () => { const i = q.branch(a, b); branches.set(e.id, i); return i; };
  const short = (i: number, p: string, n: string) => { q.volt(i, p, 1); q.volt(i, n, -1); };
  if (RESISTIVE.has(k) || OHMIC_LOAD.has(k)) { const R = need(s, e); if (!(R > 0)) throw new CircuitError("E_VALUE", `${e.name} needs a positive resistance`, [e.id]); const i = own(); short(i, a, b); q.add(i, i, cx(-R)); return true; }
  if (SHORTS.has(k)) { short(own(), a, b); return true; }
  if (OPENS.has(k)) { const i = own(); q.add(i, i, cx(1)); return true; }
  if (SWITCHES.has(k)) { const i = own(); if (e.closed) short(i, a, b); else q.add(i, i, cx(1)); return true; }
  if (CAPACITIVE.has(k)) { const i = own(); if (omega === null) q.add(i, i, cx(1)); else { const y = cx(0, omega * need(s, e)); q.volt(i, a, y); q.volt(i, b, cx(-y.re, -y.im)); q.add(i, i, cx(-1)); } return true; }
  if (INDUCTIVE.has(k)) { const i = own(); short(i, a, b); if (omega !== null) q.add(i, i, cx(0, -omega * need(s, e))); return true; }
  if (k === "supply") { const i = q.branch(s.ground, a); branches.set(e.id, i); q.volt(i, a, 1); q.volt(i, s.ground, -1); q.rhs(i, omega === null ? need(s, e, 'a voltage (a value in V, or a label such as "+12 V")') : 0); return true; }
  if (k === "dependent-voltage-source" || k === "dependent-current-source") {
    const parsed = e.control !== undefined ? { name: e.control, gain: e.gain ?? e.value ?? 1 } : parseControl(e.label ?? ""), found = parsed && s.controls.get(key(parsed.name));
    if (!parsed || !found) throw new CircuitError("E_VALUE", `${e.name} must say what controls it: a label such as "4i_o", or "control" and "gain", naming the "current" or "voltage" of another element`, [e.id]);
    const gain = e.gain ?? parsed.gain, i = own();
    if (k === "dependent-voltage-source") { q.volt(i, b, 1); q.volt(i, a, -1); } else q.add(i, i, cx(1));
    const sign = found.type === "v" ? (found.el.voltagePlus === "to" ? -1 : 1) : found.el.currentDirection === "to-from" ? -1 : 1;
    if (found.type === "v") { q.volt(i, found.el.terms[0].node, -gain * sign); q.volt(i, found.el.terms[1].node, gain * sign); }
    else later.push(() => { const j = branches.get(found.el.id); if (j === undefined) throw new CircuitError("E_VALUE", `${e.name} is controlled by the current of ${found.el.name}, which has none to read`, [e.id]); q.add(i, j, cx(-gain * sign)); });
    return true;
  }
  if (k === "opamp") { const p = node(e, "+")!, m = node(e, "-")!, i = q.branch(s.ground, node(e, "out")!); branches.set(e.id, i); q.volt(i, p, 1); q.volt(i, m, -1); return true; }
  if (k === "potentiometer") {
    const R = need(s, e, "a value in Ω"), w = e.params?.wiper ?? 0.5; if (!(w >= 0 && w <= 1)) throw new CircuitError("E_VALUE", `${e.name}: params.wiper runs from 0 (at b) to 1 (at a)`, [e.id]);
    for (const [t, u, r] of [["a", "w", (1 - w) * R], ["w", "b", w * R]] as const) { const i = q.branch(node(e, t)!, node(e, u)!); branches.set(`${e.id}.${t}`, i); short(i, node(e, t)!, node(e, u)!); q.add(i, i, cx(-r)); }
    return true;
  }
  if (k === "spdt" || k === "dpdt") {
    const to = e.position === "b" ? "b" : "a";
    for (const n of k === "spdt" ? [""] : ["1", "2"]) { const i = q.branch(node(e, `com${n}`)!, node(e, `${to}${n}`)!); branches.set(k === "spdt" ? e.id : `${e.id}.com${n}`, i); short(i, node(e, `com${n}`)!, node(e, `${to}${n}`)!); }
    return true;
  }
  if (k === "transformer") {
    const [p1, p2, s1, s2] = ["p1", "p2", "s1", "s2"].map((t) => node(e, t)!), halves = (x: string, y: string, ct: string | undefined): [string, string, number][] => (ct === undefined ? [[x, y, 1]] : [[x, ct, 0.5], [ct, y, 0.5]]);
    const all = [...halves(p1, p2, node(e, "pct")).map((h) => ({ h, side: 1 })), ...halves(s1, s2, node(e, "sct")).map((h) => ({ h, side: 2 }))];
    if (omega === null) { for (const [n, { h }] of all.entries()) { const i = q.branch(h[0], h[1]); branches.set(n ? `${e.id}.${n}` : e.id, i); short(i, h[0], h[1]); } return true; }
    // One flux links every winding: volts per turn agree, ampere-turns add up to zero.
    const N = turns(e), dots = e.dots === false || !e.dots ? ["p1", "s1"] : e.dots, sign = dots.some((d) => d === "p1") === dots.some((d) => d === "s1") ? 1 : -1;
    const w = all.map(({ h, side }) => ({ i: q.branch(h[0], h[1]), a: h[0], b: h[1], t: h[2] * (side === 1 ? N : sign) }));
    w.forEach((c, n) => branches.set(n ? `${e.id}.${n}` : e.id, c.i));
    for (const c of w) q.add(w[0].i, c.i, cx(c.t));
    for (const c of w.slice(1)) { q.volt(c.i, c.a, w[0].t); q.volt(c.i, c.b, -w[0].t); q.volt(c.i, w[0].a, -c.t); q.volt(c.i, w[0].b, c.t); }
    return true;
  }
  return false;
}
/** Equations that need the branch of a part that may come later in the list. */
let later: (() => void)[] = [];

export interface DeviceElementResult extends NetlistElementResult {
  /** Parts with named terminals: voltage to ground, and current into the part where the model gives it. */
  terminals?: Record<string, { node: string; voltage: number; current?: number }>;
  /** Transistors: "cutoff", "active", "saturation", "triode". */
  region?: string;
}
export interface DeviceDCResult extends NetlistDCResult { elements: DeviceElementResult[]; /** Model values used because the netlist gave none, and limits the ideal models ignore. */ notes?: string[] }

/** DC operating point of a netlist with any solvable part. Called by solveNetlist when the netlist needs it. */
export function solveDevices(spec: Netlist): DeviceDCResult {
  const s = setup(spec, "dc"), notes: string[] = [];
  const diodes = s.els.filter((e) => e.spec.kind in FORWARD), bjts = s.els.filter((e) => e.spec.kind === "npn" || e.spec.kind === "pnp"), fets = s.els.filter((e) => /^(nmos|pmos|njfet|pjfet)$/.test(e.spec.kind));
  const state = new Map<string, string>([...diodes.map((e) => [e.id, "off"] as const), ...bjts.map((e) => [e.id, "active"] as const)]);
  const bjt = (e: ReadElement) => { const p = e.params ?? {}; return { beta: p.beta ?? 100, vbe: p.vbe ?? 0.7, sat: p.vcesat ?? 0.2, sign: e.spec.kind === "npn" ? 1 : -1 }; };
  for (const e of bjts) if (e.params?.beta === undefined) notes.push(`${e.name}: β = 100, V_BE = ${e.params?.vbe ?? 0.7} V and V_CE(sat) = ${e.params?.vcesat ?? 0.2} V assumed`);
  const fet = (e: ReadElement) => {
    const p = e.params ?? {}, sign = /^n/.test(e.spec.kind) ? 1 : -1, j = /jfet/.test(e.spec.kind);
    if (j && !(p.idss !== undefined && p.vp !== undefined)) throw new CircuitError("E_VALUE", `${e.name} needs params {"idss": A, "vp": V} to be solved`, [e.id]);
    if (!j && !(p.k !== undefined && p.vt !== undefined)) throw new CircuitError("E_VALUE", `${e.name} needs params {"k": A/V², "vt": V} to be solved (I_D = ½k(V_GS − V_t)²)`, [e.id]);
    // A P-channel threshold is quoted as −1 V or as 1 V; both mean the same enhancement device.
    const vt = j ? -Math.abs(p.vp) : sign > 0 ? p.vt : Math.abs(p.vt);
    return { sign, k: j ? (2 * Math.abs(p.idss)) / (p.vp * p.vp) : p.k, vt, lambda: p.lambda ?? 0 };
  };
  const guess = new Map(fets.map((e) => [e.id, { vgs: fet(e).vt + 1, vds: 2 }]));
  /** Drain current of a square-law device and its slopes. */
  const drain = (m: ReturnType<typeof fet>, vgs: number, vds: number) => {
    const ov = vgs - m.vt, l = 1 + m.lambda * vds;
    if (ov <= 0) return { i: 0, gm: 0, gds: 0, region: "cutoff" };
    if (vds >= ov) return { i: 0.5 * m.k * ov * ov * l, gm: m.k * ov * l, gds: 0.5 * m.k * ov * ov * m.lambda, region: "saturation" };
    return { i: m.k * (ov * vds - (vds * vds) / 2) * l, gm: m.k * vds * l, gds: m.k * (ov - vds) * l + m.k * (ov * vds - (vds * vds) / 2) * m.lambda, region: "triode" };
  };
  let branches = new Map<string, number>(), x: ReturnType<Equations["solve"]>;
  const once = () => {
    const q = new Equations(s.nodes, s.refs); branches = new Map(); later = [];
    for (const e of s.els) {
      const k = e.spec.kind;
      if (e.terms.length === 1 && k !== "supply") continue;
      if (linear(s, q, null, branches, e)) continue;
      const [a, b] = e.terms.map((t) => t.node);
      if (k === "voltage-source" || k === "battery") { const i = q.branch(a, b); branches.set(e.id, i); q.volt(i, b, 1); q.volt(i, a, -1); q.rhs(i, need(s, e)); }
      else if (k === "current-source") { const i = q.branch(a, b); branches.set(e.id, i); q.add(i, i, cx(1)); q.rhs(i, need(s, e)); }
      else if (k in FORWARD) {
        const i = q.branch(a, b), st = state.get(e.id); branches.set(e.id, i);
        if (st === "off") q.add(i, i, cx(1)); else { q.volt(i, a, 1); q.volt(i, b, -1); q.rhs(i, st === "on" ? forward(e) : -need(s, e, "its breakdown voltage")); }
      } else if (state.has(e.id)) {
        const m = bjt(e), [B, C, E] = ["b", "c", "e"].map((t) => node(e, t)!), ib = q.branch(B, E), ic = q.branch(C, E), st = state.get(e.id); branches.set(`${e.id}.b`, ib); branches.set(`${e.id}.c`, ic);
        if (st === "cutoff") { q.add(ib, ib, cx(1)); q.add(ic, ic, cx(1)); }
        else { q.volt(ib, B, 1); q.volt(ib, E, -1); q.rhs(ib, m.sign * m.vbe); if (st === "active") { q.add(ic, ic, cx(1)); q.add(ic, ib, cx(-m.beta)); } else { q.volt(ic, C, 1); q.volt(ic, E, -1); q.rhs(ic, m.sign * m.sat); } }
      } else {
        const m = fet(e), [Gt, Dn, S] = ["g", "d", "s"].map((t) => node(e, t)!), i = q.branch(Dn, S), g = guess.get(e.id)!, d = drain(m, g.vgs, g.vds); branches.set(e.id, i);
        // sign·I = i0 + gm(Vgs − Vgs0) + gds(Vds − Vds0), with the voltages of a P device reversed.
        q.add(i, i, cx(1)); q.volt(i, Gt, -d.gm); q.volt(i, S, d.gm + d.gds + 1e-12); q.volt(i, Dn, -d.gds - 1e-12); q.rhs(i, m.sign * (d.i - d.gm * g.vgs - d.gds * g.vds));
      }
    }
    later.forEach((f) => f());
    x = q.solve();
  };
  const forward = (e: ReadElement) => (e.spec.kind === "zener" ? FORWARD.zener : s.si.get(e.id) ?? FORWARD[e.spec.kind]);
  const V = (n: string) => x!.v(n).re, I = (k: string) => { const b = branches.get(k); return b === undefined ? 0 : x!.i(b).re; };
  const settle = () => {
    for (let n = 0; n < 200; n++) {
      once();
      let change = 0;
      for (const e of fets) { const m = fet(e), g = guess.get(e.id)!, S = V(node(e, "s")!), to = { vgs: m.sign * (V(node(e, "g")!) - S), vds: Math.max(0, m.sign * (V(node(e, "d")!) - S)) }, limit = (a: number, b: number) => a + Math.max(-1, Math.min(1, b - a)); const next = { vgs: limit(g.vgs, to.vgs), vds: limit(g.vds, to.vds) }; change = Math.max(change, Math.abs(next.vgs - g.vgs), Math.abs(next.vds - g.vds)); guess.set(e.id, next); }
      if (change < 1e-9) return;
    }
    throw new CircuitError("E_NOT_SETTLED", "the transistor equations did not settle on an operating point", fets.map((e) => e.id));
  };
  const seen = new Set<string>();
  for (let round = 0; ; round++) {
    let stuck = false;
    try { settle(); } catch (err) { if (!(err instanceof CircuitError) || err.code !== "E_SINGULAR" || !bjts.some((e) => state.get(e.id) === "active")) throw err; stuck = true; }
    let wrong: [string, string] | null = null;
    if (stuck) wrong = [bjts.find((e) => state.get(e.id) === "active")!.id, "cutoff"];
    for (const e of wrong ? [] : diodes) {
      const st = state.get(e.id), v = V(e.terms[0].node) - V(e.terms[1].node), i = I(e.id), vz = e.spec.kind === "zener" ? s.si.get(e.id) : undefined;
      if (st === "off" && v > forward(e) + 1e-9) wrong = [e.id, "on"]; else if (st === "off" && vz !== undefined && v < -vz - 1e-9) wrong = [e.id, "breakdown"]; else if ((st === "on" && i < -1e-12) || (st === "breakdown" && i > 1e-12)) wrong = [e.id, "off"];
      if (wrong) break;
    }
    for (const e of wrong ? [] : bjts) {
      const m = bjt(e), st = state.get(e.id), vbe = m.sign * (V(node(e, "b")!) - V(node(e, "e")!)), vce = m.sign * (V(node(e, "c")!) - V(node(e, "e")!)), ib = m.sign * I(`${e.id}.b`), ic = m.sign * I(`${e.id}.c`);
      if (st === "cutoff" && vbe > m.vbe + 1e-9) wrong = [e.id, "active"]; else if (st !== "cutoff" && ib < -1e-15) wrong = [e.id, "cutoff"]; else if (st === "active" && vce < m.sat - 1e-9) wrong = [e.id, "saturation"]; else if (st === "saturation" && ic > m.beta * ib + 1e-12) wrong = [e.id, "active"];
      if (wrong) break;
    }
    if (!wrong) break;
    state.set(...wrong);
    const mark = JSON.stringify([...state]);
    if (seen.has(mark) || round > 200) throw new CircuitError("E_NOT_SETTLED", "the diode and transistor states did not settle on an operating point", [...state.keys()]);
    seen.add(mark);
  }
  const clean = (v: number) => (Math.abs(v) < 1e-12 ? 0 : v), quantities: Record<string, number> = {};
  const elements = s.els.filter((e) => e.terms.length > 1 || e.spec.kind === "supply").map((e): DeviceElementResult => {
    const k = e.spec.kind, two = e.terms.length === 2 && e.spec.family === "two", [a, b] = k === "supply" ? [s.ground, e.terms[0].node] : e.terms.map((t) => t.node);
    if (two || k === "supply") {
      const voltage = clean(V(a) - V(b)), current = clean(I(e.id));
      if (two) { if (e.current) quantities[e.current] = e.currentDirection === "to-from" ? -current : current; if (e.voltage) quantities[e.voltage] = e.voltagePlus === "to" ? -voltage : voltage; }
      return { id: e.id, label: e.name, kind: k, from: a, to: b, voltage, current, power: clean(voltage * current), ...(k in FORWARD ? { conducting: state.get(e.id) !== "off", ...(k === "zener" ? { region: state.get(e.id) === "breakdown" ? "breakdown" : state.get(e.id) === "on" ? "forward" : "off" } : {}) } : {}) };
    }
    const into: Record<string, number> = {}, flow = (t: string, i: number) => { into[t] = (into[t] ?? 0) + i; };
    let region: string | undefined, main: [string, string] = [e.terms[0].name, e.terms[1].name];
    if (bjts.includes(e)) { flow("b", I(`${e.id}.b`)); flow("c", I(`${e.id}.c`)); flow("e", -I(`${e.id}.b`) - I(`${e.id}.c`)); region = state.get(e.id); main = ["c", "e"]; }
    else if (fets.includes(e)) { const g = guess.get(e.id)!; region = drain(fet(e), g.vgs, g.vds).region; flow("g", 0); flow("d", I(e.id)); flow("s", -I(e.id)); main = ["d", "s"]; }
    else if (k === "opamp") {
      flow("+", 0); flow("-", 0); flow("out", -I(e.id)); main = ["out", "-"];
      const out = V(node(e, "out")!), hi = node(e, "v+"), lo = node(e, "v-");
      if ((hi !== undefined && out > V(hi) + 1e-9) || (lo !== undefined && out < V(lo) - 1e-9)) notes.push(`${e.name}: the ideal op-amp output is ${Number(out.toPrecision(4))} V, beyond its supplies; a real one would saturate`);
    } else if (k === "potentiometer") { flow("a", I(`${e.id}.a`)); flow("w", I(`${e.id}.w`) - I(`${e.id}.a`)); flow("b", -I(`${e.id}.w`)); main = ["a", "b"]; }
    else if (k === "spdt") { const to = e.position === "b" ? "b" : "a"; flow("com", I(e.id)); flow(to, -I(e.id)); main = ["com", to]; }
    else if (k === "transformer") notes.push(`${e.name}: at DC the windings are shorts and pass nothing to each other; use solveNetlistAC for its ratio`);
    const terminals = Object.fromEntries(e.terms.map((t) => [t.name, { node: t.node, voltage: clean(V(t.node)), ...(into[t.name] !== undefined ? { current: clean(into[t.name]) } : {}) }]));
    for (const [t, c] of Object.entries(e.currents ?? {})) if (into[t] !== undefined) quantities[typeof c === "string" ? c : c.label] = clean(typeof c !== "string" && c.direction === "out" ? -into[t] : into[t]);
    return { id: e.id, label: e.name, kind: k, from: node(e, main[0])!, to: node(e, main[1])!, voltage: clean(V(node(e, main[0])!) - V(node(e, main[1])!)), current: clean(into[main[0]] ?? 0), power: clean(e.terms.reduce((p, t) => p + V(t.node) * (into[t.name] ?? 0), 0)), terminals, ...(region ? { region } : {}) };
  });
  return { ground: s.ground, nodes: Object.fromEntries(s.nodes.map((n) => [n, clean(V(n))])), elements, quantities, units: { voltage: "V", current: "A", power: "W" }, ...(notes.length ? { notes } : {}) };
}

export interface Phasor { re: number; im: number; magnitude: number; /** Degrees. */ phase: number }
export interface NetlistACResult {
  ground: string; frequency: number; nodes: Record<string, Phasor>;
  elements: { id: string; label: string; kind: string; voltage: Phasor; current: Phasor }[];
  quantities: Record<string, Phasor>; notes?: string[];
}
/**
 * Steady state at one frequency: R, L, C, dependent sources, ideal op-amps and ideal transformers with AC sources.
 * An AC source's phase in degrees is params.phase. DC sources count as zero.
 */
export function solveNetlistAC(spec: Netlist, opts: { frequency: number }): NetlistACResult {
  if (!(opts?.frequency > 0)) throw new CircuitError("E_INPUT", "solveNetlistAC needs a frequency in hertz above zero");
  const s = setup(spec, "ac"), omega = 2 * Math.PI * opts.frequency, q = new Equations(s.nodes, s.refs), branches = new Map<string, number>(), notes: string[] = [];
  later = [];
  for (const e of s.els) {
    const k = e.spec.kind; if (e.terms.length === 1 && k !== "supply") continue;
    if (linear(s, q, omega, branches, e)) continue;
    const [a, b] = e.terms.map((t) => t.node), i = q.branch(a, b); branches.set(e.id, i);
    if (k === "current-source") { q.add(i, i, cx(1)); notes.push(`${e.name} is a DC source and counts as zero`); continue; }
    q.volt(i, b, 1); q.volt(i, a, -1);
    if (k === "ac-source") { const p = ((e.params?.phase ?? 0) * Math.PI) / 180, v = need(s, e); q.rhs(i, cx(v * Math.cos(p), v * Math.sin(p))); } else notes.push(`${e.name} is a DC source and counts as zero`);
  }
  later.forEach((f) => f());
  const x = q.solve(), out = (c: Cx): Phasor => { const m = magnitude(c); return m < 1e-12 ? { re: 0, im: 0, magnitude: 0, phase: 0 } : { re: c.re, im: c.im, magnitude: m, phase: (Math.atan2(c.im, c.re) * 180) / Math.PI }; };
  const quantities: Record<string, Phasor> = {}, minus = (c: Cx) => mul(c, cx(-1));
  const elements = s.els.filter((e) => e.spec.family === "two").map((e) => {
    const [a, b] = e.terms.map((t) => x.v(t.node)), v = cx(a.re - b.re, a.im - b.im), i = x.i(branches.get(e.id)!);
    if (e.current) quantities[e.current] = out(e.currentDirection === "to-from" ? minus(i) : i); if (e.voltage) quantities[e.voltage] = out(e.voltagePlus === "to" ? minus(v) : v);
    return { id: e.id, label: e.name, kind: e.spec.kind, voltage: out(v), current: out(i) };
  });
  return { ground: s.ground, frequency: opts.frequency, nodes: Object.fromEntries(s.nodes.map((n) => [n, out(x.v(n))])), elements, quantities, ...(notes.length ? { notes } : {}) };
}
