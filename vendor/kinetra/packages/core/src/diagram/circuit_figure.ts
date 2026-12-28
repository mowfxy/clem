/**
 * Draws a circuit from placed parts: the author says where each symbol sits (read off the source figure), this
 * module puts it exactly there, wires every node at right angles, places labels, marks and arrows on the sides asked
 * for, and reports what could not be done. It handles parts with any number of terminals.
 */

import { netlistGround } from "../circuit/circuit.js";
import {
  ASTRAY, CLEAR, INK, LINE_H, acrossUp, aroundSymbol, blockSize, bodyBoxes, bodyEnds, boxSegDistance, collision, drawSymbol, formatValue, isSlanted, keepNear, labelLines, leadArrow, near, num, place, raysAt,
  richText, segBox, sizeOf, symbolKind, textBlock, textWidth,
} from "./schematic_kit.js";
import type { Box, Candidate, Pt, Scene, Seg, SymbolKind } from "./schematic_kit.js";
import { MULTI, MULTI_ALIASES, ONE_ALIASES, ONE_KINDS, boxPinNames, drawPrims, onePrims } from "./circuit_symbols.js";
import type { OneKind, Shape } from "./circuit_symbols.js";
import { finishText } from "../toolkit/formula.js";
import { connect, lanes, straighten, trimLoose } from "./circuit_route.js";
import type { Component as Piece } from "./circuit_route.js";
import { compareWithNetlist, covered, readNets } from "./circuit_check.js";
import type { DrawnFigure } from "./circuit_check.js";
import { CircuitError } from "./circuit_spec.js";
import type { CircuitElement, CircuitSpec, CircuitWarning, GridPoint, Heading, PointRef, Side } from "./circuit_spec.js";

export type LabelBox = { box: Box; lines: string[]; anchor: "start" | "middle" | "end"; of?: string; role?: "label" | "voltage" | "current" | "node" | "mesh" | "box" | "note" };
/** A part as drawn, in page pixels. */
export type PlacedPart = {
  id: string; kind: string; family: "two" | "multi" | "one"; name: string; lines: string[];
  c: Pt; box: Box;
  /** From the `from` terminal to the `to` terminal (two-terminal), or the way the symbol points (one-terminal). */
  axis?: Pt;
  terminals: { name: string; node: string; at: Pt; out: Pt | null }[];
  /** Polarity marks and arrow drawn as part of the symbol. */
  plus?: Pt; minus?: Pt; arrow?: { from: Pt; to: Pt };
};
export type Mark = { of?: string; label: string; plus: Pt; minus: Pt };
export type ArrowMark = { of?: string; terminal?: string; label: string; at: Pt; d: Pt };
export type Figure = {
  svg: string; width: number; height: number;
  segments: Seg[]; bodies: Box[]; labels: { box: Box; lines: string[]; of?: string; role?: string }[]; dots: Pt[]; pins: { id: string; at: [Pt, Pt] }[];
  /** Pixels per grid unit, and the page position of grid point (0, 0). */
  unit: number; origin: Pt;
  parts: PlacedPart[]; nodesAt: Map<string, Pt[]>; voltages: Mark[]; currents: ArrowMark[]; meshes: { label: string; at: Pt; cw: boolean }[]; crossings: Pt[];
  drawn: DrawnFigure; warnings: CircuitWarning[]; view: Box;
};

const UNIT: Record<Heading, Pt> = { right: { x: 1, y: 0 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, up: { x: 0, y: -1 } };
const add = (a: Pt, b: Pt, k = 1): Pt => ({ x: a.x + b.x * k, y: a.y + b.y * k });
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const towards = (a: Pt, b: Pt): Pt => { const d = dist(a, b) || 1; return { x: (b.x - a.x) / d, y: (b.y - a.y) / d }; };
const level = (a: Pt, b: Pt) => Math.abs(a.x - b.x) < 0.6 || Math.abs(a.y - b.y) < 0.6;
const same = (a: Pt, b: Pt) => dist(a, b) < 0.8;
function offLine(p: Pt, s: Seg) {
  const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y, l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, ((p.x - s.a.x) * dx + (p.y - s.a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - s.a.x - dx * t, p.y - s.a.y - dy * t);
}
const cutsBox = (s: Seg, b: Box, gap = 0) => {
  const g: Box = { x: b.x - gap, y: b.y - gap, w: b.w + 2 * gap, h: b.h + 2 * gap }, n = Math.max(2, Math.ceil(dist(s.a, s.b) / 4));
  if (!near(segBox(s), g, 0.01)) return false;
  for (let i = 0; i <= n; i++) { const p = { x: s.a.x + ((s.b.x - s.a.x) * i) / n, y: s.a.y + ((s.b.y - s.a.y) * i) / n }; if (p.x > g.x && p.x < g.x + g.w && p.y > g.y && p.y < g.y + g.h) return true; }
  return false;
};

// --- Reading the netlist -------------------------------------------------------------

export type Kind = { family: "two"; kind: SymbolKind } | { family: "multi"; kind: string } | { family: "one"; kind: OneKind };
/** Which family a kind belongs to, with aliases resolved. */
export function classify(kind: string): Kind {
  const k = String(kind ?? "").trim().toLowerCase().replace(/[\s_]+/g, "-");
  const one = (ONE_KINDS as readonly string[]).includes(k) ? (k as OneKind) : ONE_ALIASES[k];
  if (one) return { family: "one", kind: one };
  const multi = MULTI[k] ? k : MULTI_ALIASES[k];
  if (multi) return { family: "multi", kind: multi };
  if (k === "bus") return { family: "multi", kind: "bus" };
  let two: SymbolKind;
  try { two = symbolKind(k); } catch {
    try { two = symbolKind(kind); } catch { throw new CircuitError("E_KIND", `unsupported component kind "${kind}"; use a two-terminal kind (${"resistor, capacitor, inductor, voltage-source, current-source, diode, switch, …"}), ${Object.keys(MULTI).join(", ")}, bus, ${ONE_KINDS.join(", ")}, or an "ic" box with named pins`); }
  }
  return { family: "two", kind: two };
}
const FROM = new Set(["from", "a", "anode", "-", "minus", "n", "1", "p1", "in"]), TO = new Set(["to", "k", "cathode", "+", "plus", "p", "2", "p2", "out", "b"]);

export type ReadElement = CircuitElement & { id: string; name: string; index: number; spec: Kind; terms: { name: string; node: string }[] };
/** Checks the elements and names every terminal with its node. */
export function readElements(spec: CircuitSpec): ReadElement[] {
  if (!spec || !Array.isArray(spec.elements) || spec.elements.length === 0) throw new CircuitError("E_INPUT", 'needs "elements": [{kind, from, to, label?, value?, unit?}]');
  if (spec.elements.length > 150) throw new CircuitError("E_INPUT", "at most 150 elements");
  const ids = new Set<string>();
  return spec.elements.map((e, i) => {
    const what = `element ${i + 1}`;
    if (!e || typeof e !== "object") throw new CircuitError("E_INPUT", `${what} must be an object`);
    const k = classify(e.kind), id = String(e.id ?? `E${i + 1}`), name = String(e.label ?? e.id ?? `${k.kind} ${i + 1}`), where = `${what} (${name})`;
    if (ids.has(id)) throw new CircuitError("E_INPUT", `two elements have the id "${id}"`, [id]);
    ids.add(id);
    if (e.value !== undefined && !Number.isFinite(e.value)) throw new CircuitError("E_INPUT", `${where} value must be a number`, [id]);
    const node = (n: unknown, t: string) => { if (typeof n !== "string" || !n.trim()) throw new CircuitError("E_INPUT", `${where} terminal "${t}" needs a node name`, [id]); return n; };
    let terms: { name: string; node: string }[];
    if (k.family === "one") {
      const n = e.node ?? e.from ?? e.to ?? Object.values(e.terminals ?? {})[0];
      terms = [{ name: "pin", node: node(n, "node") }];
    } else if (k.family === "two") {
      let from = e.from, to = e.to;
      for (const [t, n] of Object.entries(e.terminals ?? {})) {
        // A polarised capacitor and a drawn voltage have + at `from`; sources and batteries at `to`.
        const flip = k.kind === "polarized-capacitor" && /^(\+|-|plus|minus)$/.test(t), key = t.toLowerCase();
        const led = flip ? (key === "+" || key === "plus" ? "from" : "to") : FROM.has(key) ? "from" : TO.has(key) ? "to" : null;
        if (!led) throw new CircuitError("E_TERMINAL", `${where} has no terminal "${t}"; a ${k.kind} has "from" and "to"${/source|battery/.test(k.kind) ? ' (or "-" and "+")' : /diode|led|zener|schottky/.test(k.kind) ? ' (or "a" and "k")' : ""}`, [id]);
        if (led === "from") from = n; else to = n;
      }
      if (typeof from !== "string" || typeof to !== "string" || !from.trim() || !to.trim()) throw new CircuitError("E_INPUT", `${where} needs "from" and "to" node names`, [id]);
      if (from === to) throw new CircuitError("E_INPUT", `${where} connects node "${from}" to itself`, [id]);
      terms = [{ name: "from", node: from }, { name: "to", node: to }];
    } else if (k.kind === "bus") terms = Object.entries(e.terminals ?? {}).map(([t, n]) => ({ name: t, node: node(n, t) }));
    else {
      const def = MULTI[k.kind], known = [...def.need, ...(def.may ?? [])], given = e.terminals;
      if (!given || typeof given !== "object") throw new CircuitError("E_TERMINAL", `${where} needs "terminals", such as ${JSON.stringify(Object.fromEntries((def.need.length > 1 ? def.need : ["in1", "in2", "out"]).map((t, j) => [t, `n${j + 1}`])))}`, [id]);
      const boxed = k.kind === "ic" || (k.kind === "two-port" && !!e.pins), isGate = def.need.includes("out") && known.length <= 2;
      const drawn = e.pins ? boxPinNames(e.pins) : [];
      terms = Object.entries(given).map(([t, n]) => {
        let key = t;
        if (boxed) { if (e.pins && !drawn.includes(t)) throw new CircuitError("E_TERMINAL", `${where} terminal "${t}" is not among its pins (${drawn.join(", ")})`, [id]); }
        else {
          const l = t.toLowerCase();
          key = known.includes(t) ? t : def.alias?.[l] ?? (known.includes(l) ? l : isGate && /^in\d+$/.test(l) ? l : "");
          if (isGate && k.kind !== "not" && k.kind !== "buffer" && k.kind !== "schmitt" && /^[c-h]$/.test(l)) key = `in${l.charCodeAt(0) - 96}`;
          if (!key) throw new CircuitError("E_TERMINAL", `${where} has no terminal "${t}"; a ${k.kind} has ${isGate ? "in1, in2, … and out" : known.join(", ")}`, [id]);
        }
        return { name: key, node: node(n, t) };
      });
      const missing = def.need.filter((t) => !terms.some((q) => q.name === t));
      if (missing.length && !boxed) throw new CircuitError("E_TERMINAL", `${where} is missing terminal ${missing.map((t) => `"${t}"`).join(", ")}`, [id]);
      if (isGate) { const out = terms.filter((t) => t.name === "out"); terms = [...terms.filter((t) => t.name !== "out").sort((a, b) => Number(a.name.slice(2)) - Number(b.name.slice(2))), ...out]; if (terms.length < 2) throw new CircuitError("E_TERMINAL", `${where} needs at least one input (in1, in2, …)`, [id]); }
      if (new Set(terms.map((t) => t.name)).size !== terms.length) throw new CircuitError("E_TERMINAL", `${where} names a terminal twice`, [id]);
    }
    return { ...e, id, name, index: i, spec: k, terms };
  });
}

/** Plain wires make their two nodes one: each node's stand-in after joining them. */
export function shorted(els: { spec?: Kind; kind?: string; terms?: { node: string }[]; from?: string; to?: string }[]): (n: string) => string {
  const up = new Map<string, string>(), find = (n: string): string => { let r = n; while (up.has(r)) r = up.get(r)!; return r; };
  for (const e of els) if ((e.spec?.kind ?? e.kind) === "wire") { const a = find(e.terms ? e.terms[0].node : e.from!), b = find(e.terms ? e.terms[1].node : e.to!); if (a !== b) up.set(b, a); }
  return find;
}
const number = (v: unknown) => (typeof v === "number" || (typeof v === "string" && v.trim() !== "") ? Number(v) : NaN);
const isPoint = (v: unknown): v is GridPoint => Array.isArray(v) && v.length === 2 && v.every((n) => Number.isFinite(number(n)));
function readPoint(v: unknown, where: string): Pt {
  if (!isPoint(v)) throw new CircuitError("E_POSITION", `${where} must be [x, y] numbers`);
  return { x: number(v[0]), y: number(v[1]) };
}
/** The wires of each node: one list of points per wire, in grid units or as terminal references. */
function readLayout(spec: CircuitSpec, nodes: string[]): Map<string, (Pt | string)[][]> {
  const out = new Map<string, (Pt | string)[][]>(), given = spec.layout;
  if (given === undefined || given === null) return out;
  if (typeof given !== "object" || Array.isArray(given)) throw new CircuitError("E_POSITION", 'layout must give nodes positions: {"a":[0,0],"b":[[1,0],[3,0]]}');
  for (const [n, v] of Object.entries(given)) {
    if (!nodes.includes(n)) continue;
    const isRef = (p: unknown): p is string => typeof p === "string" && p.includes(".") && !Number.isFinite(Number(p)), pt = (p: unknown) => (isRef(p) ? p : readPoint(p, `layout of node "${n}"`));
    if (!Array.isArray(v) || v.length === 0) throw new CircuitError("E_POSITION", `layout of node "${n}" must be [x, y]`);
    if (isPoint(v)) out.set(n, [[pt(v)]]);
    else if ((v as unknown[]).every((p) => isPoint(p) || isRef(p))) out.set(n, [(v as unknown[]).map(pt)]);
    else out.set(n, (v as unknown[]).map((w) => { if (!Array.isArray(w)) throw new CircuitError("E_POSITION", `layout of node "${n}" must be a position, a list of positions or a list of wires`); return isPoint(w) ? [pt(w)] : w.map(pt); }));
  }
  return out;
}

// --- The figure -----------------------------------------------------------------------

type Term = { part: Part; name: string; node: string; at: Pt; out: Pt | null; free?: boolean };
type Part = {
  el: ReadElement; id: string; c: Pt; bodies: Box[]; terms: Term[]; svg: string; e?: Pt; half: number; thick: number;
  /** Text printed inside or on the symbol, already placed. */
  fixed: LabelBox[]; inside?: { c: Pt; w: number; h: number };
  leads: { seg: Seg; node: string }[]; prefer: 1 | -1;
  shape?: Shape; T?: (p: [number, number]) => Pt;
};
type Problem = { code: string; message: string; parts: string[] };
const PROBLEM = (code: string, message: string, parts: string[] = []): Problem => ({ code, message, parts });

/** The orientation map of a part: mirrored first, then turned clockwise. */
function orient(el: CircuitElement): (p: [number, number]) => Pt {
  const r = (((number(el.rotate ?? 0) % 360) + 360) % 360) / 90, mx = el.mirror === true || el.mirror === "x" ? -1 : 1, my = el.mirror === "y" ? -1 : 1;
  if (!Number.isInteger(r)) throw new CircuitError("E_POSITION", `"rotate" must be 0, 90, 180 or 270`, [String(el.id ?? "")]);
  return ([x, y]) => { let p = { x: x * mx, y: y * my }; for (let i = 0; i < r; i++) p = { x: -p.y, y: p.x }; return { x: p.x || 0, y: p.y || 0 }; };
}
const turnBox = ([x, y, w, h]: [number, number, number, number], T: (p: [number, number]) => Pt): Box => { const a = T([x, y]), b = T([x + w, y + h]); return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) }; };
const bounds = (bs: Box[]): Box => { const x = Math.min(...bs.map((b) => b.x)), y = Math.min(...bs.map((b) => b.y)); return { x, y, w: Math.max(...bs.map((b) => b.x + b.w)) - x, h: Math.max(...bs.map((b) => b.y + b.h)) - y }; };
const SCALED = new Set(["opamp", "transformer", "spdt", "dpdt", "relay", "and", "or", "nand", "nor", "xor", "xnor", "not", "buffer", "schmitt", "two-port", "ic"]);
const headingOf = (el: CircuitElement): Pt | null => {
  if (el.direction !== undefined) { const u = UNIT[el.direction]; if (!u) throw new CircuitError("E_POSITION", `"direction" must be right, down, left or up`, [String(el.id ?? "")]); return u; }
  if (el.rotate !== undefined) return orient(el)([1, 0]);
  return null;
};

/** Draws the figure at `U` pixels per grid unit. Problems mean the netlist cannot be shown with these positions at this scale. */
function build(spec: CircuitSpec, els: ReadElement[], U: number): { figure: Figure; problems: Problem[]; cramped: number } {
  const problems: Problem[] = [], warnings: CircuitWarning[] = [];
  const px = (p: Pt): Pt => ({ x: Math.round(p.x * U * 100) / 100, y: Math.round(p.y * U * 100) / 100 });
  const at = (v: unknown, where: string) => px(readPoint(v, where));
  const nodes = [...new Set(els.flatMap((e) => e.terms.map((t) => t.node)))];
  const layout = readLayout(spec, nodes);
  const parts = new Map<string, Part>();
  const find = (ref: string) => els.find((e) => e.id === ref) ?? els.find((e) => e.label === ref);

  // Pins that miss a wire or another pin by under 3 px are lined up with it, so a rounded position leaves no jog.
  const seenX: number[] = [], seenY: number[] = [], note = (p: Pt) => { seenX.push(p.x); seenY.push(p.y); };
  for (const w of [...layout.values()].flat()) for (const p of w) if (typeof p !== "string") note(px(p));
  const snap = (c: Pt, pins: { p: Pt; out: Pt | null }[]): Pt => {
    const off = (seen: number[], at: number[]) => { let best = 0, d = 3; for (const a of at) for (const s of seen) if (Math.abs(s - a) < d) { d = Math.abs(s - a); best = s - a; } return best; };
    const dx = off(seenX, pins.filter((q) => !q.out || Math.abs(q.out.y) > 0.9).map((q) => c.x + q.p.x)), dy = off(seenY, pins.filter((q) => !q.out || Math.abs(q.out.x) > 0.9).map((q) => c.y + q.p.y));
    const to = { x: c.x + dx, y: c.y + dy };
    for (const q of pins) note(add(to, q.p));
    return to;
  };
  // Parts with named terminals sit where the author puts them.
  const setMulti = (el: ReadElement) => {
    if (el.spec.kind === "bus") {
      const pts = (el.points ?? []).map((p) => at(p, `points of bus "${el.name}"`));
      if (pts.length < 2) throw new CircuitError("E_POSITION", `bus "${el.name}" needs "points": [[x, y], [x, y], …]`, [el.id]);
      const segs = pts.slice(1).map((b, i) => ({ a: pts[i], b })), long = segs.reduce((a, b) => (dist(b.a, b.b) > dist(a.a, a.b) ? b : a));
      const part: Part = { el, id: el.id, c: add(long.a, towards(long.a, long.b), dist(long.a, long.b) / 2), half: 0, thick: 5, fixed: [], leads: [], prefer: 1, bodies: segs.map((s) => { const b = segBox(s); return { x: b.x - 2.5, y: b.y - 2.5, w: b.w + 5, h: b.h + 5 }; }), terms: [],
        svg: `<path data-mark="bus" d="${pts.map((p, i) => `${i ? "L" : "M"}${num(p.x)} ${num(p.y)}`).join(" ")}" fill="none" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>` };
      const u = towards(long.a, long.b);
      el.terms.forEach((t, i) => {
        const given = el.taps?.[t.name], p = given ? at(given, `tap "${t.name}" of bus "${el.name}"`) : add(long.a, u, (dist(long.a, long.b) * (i + 1)) / (el.terms.length + 1));
        const s = segs.reduce((a, b) => (offLine(p, b) < offLine(p, a) ? b : a));
        if (offLine(p, s) > 3) throw new CircuitError("E_POSITION", `tap "${t.name}" is not on the bus "${el.name}"`, [el.id]);
        part.terms.push({ part, name: t.name, node: t.node, at: p, out: null, free: true });
      });
      parts.set(el.id, part);
      return;
    }
    if (el.at === undefined) throw new CircuitError("E_NO_POSITION", `${el.name} needs "at": [x, y], its centre in the source figure`, [el.id]);
    const shape = MULTI[el.spec.kind].shape(U, { terminals: el.terms.map((t) => t.name), variant: el.variant, circle: el.circle, top: el.top, position: el.position, dots: el.dots, iec: (el.symbols ?? spec.symbols) === "iec", pins: el.pins, size: el.size, closed: el.closed, label: el.spec.kind === "ic" ? [el.label ?? ""].join("") : undefined });
    const O = orient(el);
    let c: Pt;
    if (isPoint(el.at)) c = at(el.at, `"at" of ${el.name}`);
    else {
      const [[t, p]] = Object.entries(el.at as Record<string, GridPoint>), key = shape.pins[t] ? t : MULTI[el.spec.kind].alias?.[t.toLowerCase()] ?? t;
      if (!shape.pins[key]) throw new CircuitError("E_POSITION", `"at" of ${el.name} names terminal "${t}", which it does not have`, [el.id]);
      c = add(at(p, `"at" of ${el.name}`), O(shape.pins[key].p), -1);
    }
    c = snap(c, el.terms.filter((t) => shape.pins[t.name]).map((t) => ({ p: O(shape.pins[t.name].p), out: shape.pins[t.name].out ? O(shape.pins[t.name].out!) : null })));
    const T = (p: [number, number]) => add(c, O(p)), part: Part = { el, id: el.id, c, half: 0, thick: 0, fixed: [], leads: [], prefer: 1, bodies: shape.bodies.map((b) => turnBox(b, T)), terms: [], svg: drawPrims(shape.prims, T), shape, T };
    for (const t of el.terms) {
      const pin = shape.pins[t.name];
      if (!pin) throw new CircuitError("E_TERMINAL", `${el.name} has no pin "${t.name}"`, [el.id]);
      part.terms.push({ part, name: t.name, node: t.node, at: T(pin.p), out: pin.out ? O(pin.out) : null });
    }
    // Pin names are printed upright wherever the part is turned.
    for (const n of shape.names ?? []) {
      const p = T(n.p), w = textWidth(n.t, n.size), o = O([1, 0]), s = n.anchor === "middle" || Math.abs(o.x) < 0.5 ? "middle" : (n.anchor === "start") === o.x > 0 ? "start" : "end";
      part.fixed.push({ box: { x: s === "start" ? p.x : s === "end" ? p.x - w : p.x - w / 2, y: p.y - n.size * 0.55, w, h: n.size * 1.1 }, lines: [n.t], anchor: s, of: el.id });
      part.svg += pinText(p.x, p.y + n.size * 0.36, n.t, s, n.size);
    }
    for (const m of shape.marks ?? []) part.fixed.push({ box: turnBox(m, T), lines: [], anchor: "middle", of: el.id });
    if (shape.inside) { const p = T(shape.inside.p), q = Math.abs(O([1, 0]).x) > 0.5; part.inside = { c: p, w: q ? shape.inside.w : shape.inside.h, h: q ? shape.inside.h : shape.inside.w }; }
    parts.set(el.id, part);
  };
  const setTwo = (el: ReadElement, c: Pt, e: Pt, prelaid?: { before: Pt[]; after: Pt[] }) => {
    if (!prelaid && !isSlanted(e)) c = snap(c, [{ p: { x: 0, y: 0 }, out: e }]);
    const kind = el.spec.kind as SymbolKind, iec = (el.symbols ?? spec.symbols) === "iec", { half, thick } = sizeOf(kind, iec), [s0, s1] = bodyEnds(kind, c, e);
    const part: Part = { el, id: el.id, c, e, half, thick, fixed: [], leads: [], prefer: 1, bodies: kind === "wire" || kind === "open" ? [] : bodyBoxes(kind, c, e, 1, iec), terms: [], svg: kind === "wire" || kind === "open" ? "" : drawSymbol(kind, c, e, 1, { closed: el.closed, iec }).svg };
    const neg = { x: -e.x || 0, y: -e.y || 0 };
    part.terms = [{ part, name: "from", node: el.terms[0].node, at: s0, out: neg }, { part, name: "to", node: el.terms[1].node, at: s1, out: e }];
    if (prelaid) {
      const chain = (pts: Pt[], node: string) => { for (let i = 1; i < pts.length; i++) if (dist(pts[i - 1], pts[i]) > 0.5) part.leads.push({ seg: { a: pts[i - 1], b: pts[i] }, node }); };
      if (kind === "open") { part.terms[0].at = prelaid.before[0]; part.terms[1].at = prelaid.after[prelaid.after.length - 1]; for (const t of part.terms) t.free = true; part.svg = drawPrims([{ k: "circle", c: [part.terms[0].at.x, part.terms[0].at.y], r: 3.6, fill: "#fff" }, { k: "circle", c: [part.terms[1].at.x, part.terms[1].at.y], r: 3.6, fill: "#fff" }], ([x, y]) => ({ x, y })); }
      else { if (kind === "wire") { part.terms[0].at = prelaid.before[0]; part.terms[1].at = prelaid.after[prelaid.after.length - 1]; for (const t of part.terms) t.free = true; } chain([...prelaid.before, s0], el.terms[0].node); chain([s1, ...prelaid.after], el.terms[1].node); }
    }
    parts.set(el.id, part);
    return part;
  };
  for (const el of els) if (el.spec.family === "multi") setMulti(el);

  // Points of a wire may name a terminal.
  const termAt = (ref: string): Pt | null => { const dot = ref.lastIndexOf("."), el = dot > 0 ? find(ref.slice(0, dot)) : undefined, p = el && parts.get(el.id), name = ref.slice(dot + 1); const t = p?.terms.find((q) => q.name === name || (el!.spec.family === "multi" && MULTI[el!.spec.kind]?.alias?.[name.toLowerCase()] === q.name)); return t ? t.at : null; };
  const wires = new Map<string, Pt[][]>(), lateWires: { node: string; k: number }[] = [];
  for (const [n, list] of layout) wires.set(n, list.map((w, k) => { if (w.some((p) => typeof p === "string" && !termAt(p))) { lateWires.push({ node: n, k }); return []; } return w.map((p) => (typeof p === "string" ? termAt(p)! : px(p))); }));
  const rails = (): { seg: Seg; node: string }[] => [...wires].flatMap(([node, list]) => list.flatMap((w) => w.slice(1).map((b, i) => ({ seg: { a: w[i], b }, node }))));
  const explicit = (n: string) => (wires.get(n) ?? []).flat();

  // One-terminal parts with a position.
  const setOne = (el: ReadElement, p: Pt) => {
    if (el.at !== undefined) p = snap(p, [{ p: { x: 0, y: 0 }, out: null }]);
    const kind = el.spec.kind as OneKind, d = headingOf({ ...el, rotate: undefined }) ?? (kind === "supply" || kind === "antenna" ? UNIT.up : UNIT.down);
    // Drawn hanging down; turned so it points along d.
    const T = ([x, y]: [number, number]) => ({ x: p.x + d.y * x + d.x * y, y: p.y + d.y * y - d.x * x }), { prims, body } = onePrims(kind, el.variant);
    const part: Part = { el, id: el.id, c: p, e: d, half: 0, thick: 0, fixed: [], leads: [], prefer: 1, bodies: body ? [turnBox(body, T)] : [], terms: [], svg: drawPrims(prims, T) };
    part.terms = [{ part, name: "pin", node: el.terms[0].node, at: p, out: null, free: true }];
    parts.set(el.id, part);
  };
  for (const el of els) if (el.spec.family === "one" && el.at !== undefined) setOne(el, isPoint(el.at) ? at(el.at, `"at" of ${el.name}`) : at(Object.values(el.at)[0], `"at" of ${el.name}`));

  // --- Two-terminal parts -------------------------------------------------------------
  type Anchor = { p: Pt; fixed: boolean; out: Pt | null };
  const anchors = (n: string, to: Pt[] = []): Anchor[] => {
    const out: Anchor[] = explicit(n).map((p) => ({ p, fixed: true, out: null }));
    for (const r of rails()) if (r.node === n) for (const q of to) {
      const { a, b } = r.seg;
      if (Math.abs(a.y - b.y) < 0.6 && q.x > Math.min(a.x, b.x) + 0.6 && q.x < Math.max(a.x, b.x) - 0.6) out.push({ p: { x: q.x, y: a.y }, fixed: true, out: null });
      if (Math.abs(a.x - b.x) < 0.6 && q.y > Math.min(a.y, b.y) + 0.6 && q.y < Math.max(a.y, b.y) - 0.6) out.push({ p: { x: a.x, y: q.y }, fixed: true, out: null });
    }
    for (const part of parts.values()) for (const t of part.terms) if (t.node === n) out.push({ p: t.at, fixed: !!t.free, out: t.out });
    return out;
  };
  const twos = els.filter((e) => e.spec.family === "two");
  const allBodies = () => [...parts.values()].flatMap((p) => p.bodies.map((box) => ({ id: p.id, box })));
  const lines: { el: ReadElement; p: Pt; q: Pt }[] = [];
  const pending = new Set(twos);
  const straightRuns = () => [...parts.values()].flatMap((p) => p.leads.map((l) => l.seg));

  const byAt = (el: ReadElement): boolean => {
    const kind = el.spec.kind as SymbolKind, c = isPoint(el.at) ? at(el.at, `"at" of ${el.name}`) : null;
    if (!c) throw new CircuitError("E_POSITION", `"at" of ${el.name} must be [x, y]`, [el.id]);
    if (kind === "open") {
      // Its place follows from its nodes; "at" may repeat it but not contradict it.
      const a = anchors(el.terms[0].node), b = anchors(el.terms[1].node);
      if (!a.length || !b.length) return false;
      if (!a.some((p) => b.some((q) => offLine(c, { a: p.p, b: q.p }) < 0.3 * U))) throw new CircuitError("E_POSITION", `"at" of ${el.name} is not between the positions of its nodes "${el.terms[0].node}" and "${el.terms[1].node}"`, [el.id]);
      return byNodes(el);
    }
    const { half } = sizeOf(kind), heading = headingOf(el), A = anchors(el.terms[0].node, [c]), B = anchors(el.terms[1].node, [c]);
    if (!heading && A.length && B.length) {
      // On the line between two positions of its nodes: that line is its axis, slanted when the figure slants it.
      let best: { p: Pt; q: Pt; l: number } | null = null;
      for (const p of A) for (const q of B) { if (!p.fixed || !q.fixed || level(p.p, q.p)) continue; const l = dist(p.p, q.p); if (l > 2 * half + 8 && offLine(c, { a: p.p, b: q.p }) < 4 && dist(p.p, c) > half && dist(q.p, c) > half && (!best || l < best.l)) best = { p: p.p, q: q.p, l }; }
      // An upright or level line through the same place comes first.
      const straight = A.some((p) => B.some((q) => p.fixed && q.fixed && level(p.p, q.p) && dist(p.p, q.p) > 2 * half && offLine(c, { a: p.p, b: q.p }) < 4));
      if (best && !straight) { setTwo(el, c, towards(best.p, best.q), { before: [best.p], after: [best.q] }); return true; }
    }
    if (heading) { setTwo(el, c, heading); return true; }
    if (!A.length && !B.length) return false;
    const reach = (p: Pt, out: Pt, list: Anchor[]) => (list.length ? Math.min(...list.map((a) => { const dx = a.p.x - p.x, dy = a.p.y - p.y, ahead = dx * out.x + dy * out.y; return Math.abs(dx) + Math.abs(dy) + (ahead < -1 ? 120 : 0) + (level(a.p, p) ? 0 : 20); })) : 0);
    const dirs = [UNIT.down, UNIT.right, UNIT.up, UNIT.left].map((e) => ({ e, s: reach(add(c, e, -half), { x: -e.x, y: -e.y }, A) + reach(add(c, e, half), e, B) })).sort((a, b) => a.s - b.s);
    // With one side unknown, wait until its other neighbours are placed.
    if ((!A.length || !B.length) && dirs[1].s - dirs[0].s < 10 && !stuck) return false;
    setTwo(el, c, dirs[0].e);
    return true;
  };
  const byVia = (el: ReadElement): boolean => {
    const via = el.via!.map((p) => at(p, `"via" of ${el.name}`)), A = anchors(el.terms[0].node, [via[0]]), B = anchors(el.terms[1].node, [via[via.length - 1]]);
    if (!A.length || !B.length) return false;
    const nearest = (list: Anchor[], t: Pt) => list.reduce((a, b) => (dist(b.p, t) * (level(b.p, t) ? 1 : 1.6) < dist(a.p, t) * (level(a.p, t) ? 1 : 1.6) - 0.5 ? b : a)).p;
    const pts = [nearest(A, via[0]), ...via, nearest(B, via[via.length - 1])].filter((p, i, l) => i === 0 || dist(p, l[i - 1]) > 0.5), { half } = sizeOf(el.spec.kind as SymbolKind);
    let leg = 0, c: Pt | null = null;
    if (isPoint(el.at)) { c = at(el.at, "at"); let best = Infinity; pts.slice(1).forEach((b, i) => { const d = offLine(c!, { a: pts[i], b }); if (d < best - 0.5) { best = d; leg = i; } }); if (best > 6) problems.push(PROBLEM("E_POSITION", `"at" of ${el.name} is not on its "via" path`, [el.id])); }
    else pts.slice(1).forEach((b, i) => { if (dist(pts[i], b) > dist(pts[leg], pts[leg + 1]) + 1) leg = i; });
    const e = towards(pts[leg], pts[leg + 1]);
    c ??= add(pts[leg], e, dist(pts[leg], pts[leg + 1]) / 2);
    if (dist(pts[leg], pts[leg + 1]) < 2 * half + 6) problems.push(PROBLEM("E_ROOM", `${el.name} has no room between its corners`, [el.id]));
    setTwo(el, c, e, { before: pts.slice(0, leg + 1), after: pts.slice(leg + 1) });
    return true;
  };
  const byNodes = (el: ReadElement): boolean => {
    const [a, b] = el.terms.map((t) => t.node), kind = el.spec.kind as SymbolKind, { half, thick } = sizeOf(kind), need = kind === "wire" ? 2 : 2 * half + 8;
    const seedA = anchors(a), seedB = anchors(b);
    if (!seedA.length || !seedB.length) return false;
    const A = anchors(a, seedB.map((p) => p.p)), B = anchors(b, seedA.map((p) => p.p)), solid = allBodies(), foreign = [...wires].filter(([n]) => n !== a && n !== b).flatMap(([, l]) => l.flat()), foreignRails = rails();
    let best: { p: Pt; q: Pt; s: number } | null = null;
    for (const p of A) for (const q of B) {
      const l = dist(p.p, q.p);
      if (l < need) continue;
      const straight = level(p.p, q.p), u = towards(p.p, q.p), seg = { a: p.p, b: q.p };
      let s = l * (straight ? 1 : 1.6) + (!straight && !(p.fixed && q.fixed) ? 400 : 0);
      for (const [end, v] of [[p, u], [q, { x: -u.x, y: -u.y }]] as const) if (end.out && end.out.x * v.x + end.out.y * v.y < 0.7) s += 500;
      if (kind !== "open") {
        for (const o of solid) if (cutsBox(seg, o.box, 3)) s += 1500;
        for (const o of foreign) if (offLine(o, seg) < 6) s += 1500;
        for (const o of lines) { if (offLine(o.p, seg) < 3 && offLine(o.q, seg) < 3 || offLine(p.p, { a: o.p, b: o.q }) < 3 && offLine(q.p, { a: o.p, b: o.q }) < 3) s += 1200; }
        for (const r of foreignRails) if (offLine(r.seg.a, seg) < 3 && offLine(r.seg.b, seg) < 3 || offLine(p.p, r.seg) < 3 && offLine(q.p, r.seg) < 3) s += 1500;
      }
      if (!best || s < best.s - 0.5) best = { p: p.p, q: q.p, s };
    }
    if (!best) { problems.push(PROBLEM("E_ROOM", `${el.name} has no room between nodes "${a}" and "${b}"; move them apart or give it "at"`, [el.id])); return true; }
    if (best.s < 1100) {
      if (level(best.p, best.q) || (explicit(a).some((p) => same(p, best!.p)) && explicit(b).some((p) => same(p, best!.q)))) { lines.push({ el, p: best.p, q: best.q }); return true; }
    }
    if (kind === "open") { lines.push({ el, p: best.p, q: best.q }); return true; }
    // The straight run is taken: stand beside it, wired out and back.
    const e0 = level(best.p, best.q) ? towards(best.p, best.q) : Math.abs(best.p.x - best.q.x) > Math.abs(best.p.y - best.q.y) ? { x: Math.sign(best.q.x - best.p.x), y: 0 } : { x: 0, y: Math.sign(best.q.y - best.p.y) };
    const mid = { x: (best.p.x + best.q.x) / 2, y: (best.p.y + best.q.y) / 2 }, n = { x: -e0.y, y: e0.x };
    const spots = [0, 0.6, -0.6, 0.9, -0.9, 1.2, -1.2, 1.6, -1.6].map((k) => add(mid, n, k * Math.max(U, 90)));
    const clear = (c: Pt) => { const b = { x: c.x - (e0.x ? half : thick) - 9, y: c.y - (e0.x ? thick : half) - 9, w: 2 * (e0.x ? half : thick) + 18, h: 2 * (e0.x ? thick : half) + 18 }; return !solid.some((o) => near(o.box, b)) && !lines.some((l) => cutsBox({ a: l.p, b: l.q }, b)) && !rails().some((r) => cutsBox(r.seg, b)) && !straightRuns().some((s) => cutsBox(s, b)); };
    const spot = spots.find(clear) ?? spots[1];
    if (dist(spot, mid) > 1 || best.s >= 1100) warnings.push({ code: "W_PLACED", message: `${el.name} has no position of its own and the straight run between "${a}" and "${b}" is taken: it is drawn at [${num(Math.round((spot.x / U) * 20) / 20)}, ${num(Math.round((spot.y / U) * 20) / 20)}]. Give it "at" to say where the figure has it`, parts: [el.id] });
    setTwo(el, spot, e0);
    return true;
  };
  let stuck = false;
  for (let round = 0; pending.size && round < 60; round++) {
    let moved = false;
    for (const el of [...pending]) if (el.via?.length ? byVia(el) : el.at !== undefined ? byAt(el) : false) { pending.delete(el); moved = true; if (stuck) { stuck = false; break; } }
    if (moved) continue;
    if (!stuck && [...pending].some((e) => e.at !== undefined)) { stuck = true; continue; }
    break;
  }
  // The rest run straight between their nodes; the shortest first, so long ones go round them.
  const reachOf = (el: ReadElement) => { const A = anchors(el.terms[0].node), B = anchors(el.terms[1].node); return A.length && B.length ? Math.min(...A.flatMap((p) => B.map((q) => dist(p.p, q.p)))) : 1e9; };
  for (const el of [...pending].filter((e) => !e.via?.length && e.at === undefined).sort((p, q) => reachOf(p) - reachOf(q) || p.index - q.index)) if (byNodes(el)) pending.delete(el);
  if (pending.size) {
    const el = [...pending][0], open = el.terms.filter((t) => !anchors(t.node).length).map((t) => `"${t.node}"`);
    throw new CircuitError("E_NO_POSITION", el.at !== undefined ? `${el.name} needs "direction" (right, down, left or up, from its "from" node to its "to" node)` : `${el.name} has no place: give it "at": [x, y] and "direction", or give node ${open.join(" and ")} a position in "layout"`, [...pending].map((e) => e.id));
  }
  // Bodies on straight runs slide clear of wires that cross them.
  const spots = new Map(lines.map((l) => [l.el.id, 0.5]));
  const bodyAt = (l: (typeof lines)[number], t: number): Box[] => { const e = towards(l.p, l.q), k = l.el.spec.kind as SymbolKind; return k === "wire" || k === "open" ? [] : bodyBoxes(k, add(l.p, e, dist(l.p, l.q) * t), e); };
  for (let pass = 0; pass < 2; pass++) for (const l of lines) {
    const { half } = sizeOf(l.el.spec.kind as SymbolKind), d = dist(l.p, l.q), m = (half + 6) / d;
    let best = 0.5, score = Infinity;
    for (const [k, t] of [0.5, 0.36, 0.64, 0.28, 0.72, 0.2, 0.8].entries()) {
      if (t < m || t > 1 - m) continue;
      const boxes = bodyAt(l, t); let s = k * 3;
      for (const o of lines) if (o !== l) { if (boxes.some((b) => cutsBox({ a: o.p, b: o.q }, b, 5))) s += 100; if (bodyAt(o, spots.get(o.el.id)!).some((b) => boxes.some((q) => near(b, q, 4)))) s += 100; }
      for (const r of rails()) if (boxes.some((b) => cutsBox(r.seg, b, 5))) s += 100;
      for (const o of allBodies()) if (boxes.some((b) => near(b, o.box, 4))) s += 100;
      if (s < score) { score = s; best = t; }
    }
    spots.set(l.el.id, best);
  }
  for (const l of lines) { const e = towards(l.p, l.q), c = add(l.p, e, dist(l.p, l.q) * spots.get(l.el.id)!); setTwo(l.el, c, e, { before: [l.p], after: [l.q] }); }
  for (const { node, k } of lateWires) wires.get(node)![k] = layout.get(node)![k].map((p) => { const q = typeof p === "string" ? termAt(p) : px(p); if (!q) throw new CircuitError("E_POSITION", `layout of node "${node}" names "${p}", which is not a terminal of any part`, []); return q; });

  // One-terminal parts without a position hang from their node.
  const { ground, named } = netlistGround(els.flatMap((e) => (e.spec.family === "two" ? [{ from: e.terms[0].node, to: e.terms[1].node }] : e.terms.map((t) => ({ from: t.node, to: t.node })))), spec.ground);
  const grounded = els.some((e) => /ground$/.test(e.spec.kind));
  const hang = (n: string, d: Pt, body: Box | null, i: number): Pt => {
    const pts = anchors(n), wiresNow = [...rails().map((r) => r.seg), ...straightRuns()], cands: { p: Pt; s: number }[] = [];
    const fit = (p: Pt) => { if (!body) return 0; const b = { x: p.x + (d.x ? (d.x > 0 ? 3 : -body.h) : -body.w / 2), y: p.y + (d.y ? (d.y > 0 ? 3 : -body.h) : -body.w / 2), w: d.x ? body.h - 3 : body.w, h: d.x ? body.w : body.h - 3 }; return wiresNow.filter((s) => cutsBox(s, b, 3)).length * 200 + allBodies().filter((o) => near(o.box, b, 4)).length * 300; };
    for (const a of pts.filter((q) => q.fixed)) cands.push({ p: a.p, s: fit(a.p) - (a.p.x * d.x + a.p.y * d.y) * 0.5 });
    for (const r of rails()) if (r.node === n && level(r.seg.a, r.seg.b)) { const m = { x: (r.seg.a.x + r.seg.b.x) / 2, y: (r.seg.a.y + r.seg.b.y) / 2 }; cands.push({ p: m, s: fit(m) + 1 - (m.x * d.x + m.y * d.y) * 0.5 }); }
    for (const a of pts.filter((q) => !q.fixed && q.out)) { const along = a.out!.x * d.x + a.out!.y * d.y > 0.7, p = add(a.p, along ? d : a.out!, along ? 0.3 * U : 0.35 * U), q = along ? p : add(p, d, 0.3 * U); cands.push({ p: q, s: fit(q) + (along ? 20 : 60) - (q.x * d.x + q.y * d.y) * 0.5 }); }
    if (!cands.length) throw new CircuitError("E_NO_POSITION", `node "${n}" has no position for its symbol; give it "at"`);
    const s = cands.sort((a, b) => a.s - b.s);
    return s[Math.min(i, s.length - 1)].p;
  };
  const hung = new Map<string, number>();
  for (const el of els) if (el.spec.family === "one" && el.at === undefined) {
    const kind = el.spec.kind as OneKind, n = el.terms[0].node, d = headingOf({ ...el, rotate: undefined }) ?? (kind === "supply" || kind === "antenna" ? UNIT.up : UNIT.down), body = onePrims(kind, el.variant).body, i = hung.get(n) ?? 0;
    hung.set(n, i + 1);
    if (kind === "terminal" || kind === "net-label") {
      const own = explicit(n), pts = anchors(n);
      if (!pts.length) throw new CircuitError("E_NO_POSITION", `${el.name} needs "at"`, [el.id]);
      const taken = (p: Pt) => [...parts.values()].some((q) => q.el.spec.family === "one" && same(q.c, p));
      if (!own.some((p) => !taken(p))) {
        // Out in the open beside the node: off a pin, or sideways off the wire just past it.
        const spots = pts.flatMap((q) => (q.out ? [{ p: add(q.p, q.out, 0.5 * U), k: 0 }, ...(Math.abs(q.out.y) > 0.9 ? [1, -1].map((s) => ({ p: add(add(q.p, q.out!, 0.28 * U), { x: s, y: 0 }, 0.55 * U), k: s > 0 ? 8 : 12 })) : [])] : [{ p: add(q.p, UNIT.right, 0.5 * U), k: 30 }, { p: add(q.p, UNIT.left, 0.5 * U), k: 34 }, { p: add(q.p, UNIT.down, 0.5 * U), k: 38 }]));
        const crowdAt = (p: Pt) => { const b = { x: p.x - 14, y: p.y - 14, w: 28, h: 28 }; let s = taken(p) ? 1000 : 0; for (const o of parts.values()) { if (o.bodies.some((q) => near(q, b))) s += 200; for (const t of o.terms) { const d = dist(t.at, p); if (d < 0.45 * U && !same(add(t.at, t.out ?? UNIT.up, 0.5 * U), p)) s += 60; } } for (const g of [...rails().map((r) => r.seg), ...straightRuns()]) if (cutsBox(g, b)) s += 80; return s; };
        setOne(el, spots.map((q) => ({ ...q, s: q.k + crowdAt(q.p) })).reduce((x, y) => (y.s < x.s ? y : x)).p);
        continue;
      }
      const loose = own.filter((p) => !taken(p)).find((p) => !straightRuns().some((s) => offLine(p, s) < 1)) ?? own.filter((p) => !taken(p)).pop() ?? null;
      const a = loose ? { p: loose, out: null } : pts.find((q) => q.out) ?? pts[0];
      setOne(el, a.out ? add(a.p, a.out, 0.5 * U) : a.p);
    } else setOne(el, hang(n, d, body ? { x: body[0], y: body[1], w: body[2], h: body[3] + 1 } : null, i));
  }
  const earth = spec.earth ?? (named && !grounded);
  if (earth && !grounded && nodes.includes(ground)) {
    const p = hang(ground, UNIT.down, { x: -13, y: 0, w: 26, h: 25 }, 0), el: ReadElement = { id: "earth", kind: "ground", name: "ground", index: els.length, spec: { family: "one", kind: "ground" }, terms: [{ name: "pin", node: ground }] };
    setOne(el, p);
  }

  // --- Wiring ---------------------------------------------------------------------------
  const list = [...parts.values()], boxes = list.flatMap((p) => p.bodies), solid = list.filter((p) => p.el.spec.kind !== "terminal").flatMap((p) => (p.el.spec.kind === "bus" ? busSides(p) : p.el.spec.family !== "one" ? p.bodies : p.bodies.map((b): Box => {
    // Wires reach the stem of a ground or rail symbol from beside it.
    const d = p.e!, k = Math.min(9, (d.x ? b.w : b.h) - 2);
    return { x: b.x + (d.x > 0.5 ? k : 0), y: b.y + (d.y > 0.5 ? k : 0), w: b.w - (d.x ? k : 0), h: b.h - (d.y ? k : 0) };
  })));
  /** A bus keeps wires off everywhere but at its taps. */
  function busSides(p: Part): Box[] {
    return p.bodies.flatMap((b) => {
      const v = b.h > b.w, lo = v ? b.y : b.x, hi = lo + (v ? b.h : b.w), cuts = p.terms.filter((t) => t.at.x > b.x - 1 && t.at.x < b.x + b.w + 1 && t.at.y > b.y - 1 && t.at.y < b.y + b.h + 1).map((t) => (v ? t.at.y : t.at.x)).sort((x, y) => x - y), out: Box[] = [];
      let from = lo;
      for (const c of [...cuts, hi + 9]) { if (c - 9 > from) out.push(v ? { x: b.x, y: from, w: b.w, h: c - 9 - from } : { x: from, y: b.y, w: c - 9 - from, h: b.h }); from = c + 9; }
      return out;
    });
  }
  const joined = (kind: string) => /ground$|supply|net-label/.test(kind);
  const tieKey = (p: Part) => (/ground$/.test(p.el.spec.kind) ? p.el.spec.kind : joined(p.el.spec.kind) ? `${p.el.spec.kind}:${p.el.label ?? p.el.terms[0].node}` : null);
  const comps = new Map<string, Piece[]>();
  const touches = (a: Piece, b: Piece) => a.segs.some((s) => b.segs.some((t) => offLine(s.a, t) < 0.8 || offLine(s.b, t) < 0.8 || offLine(t.a, s) < 0.8 || offLine(t.b, s) < 0.8) || b.points.some((p) => offLine(p, s) < 0.8)) || b.segs.some((t) => a.points.some((p) => offLine(p, t) < 0.8)) || a.points.some((p) => b.points.some((q) => same(p, q)));
  const stubs: Seg[] = [];
  const aheadOf = (t: Term): number | null => {
    const o = t.out!, hits: number[] = [];
    for (const w of wires.get(t.node) ?? []) for (let i = 0; i < w.length; i++) {
      const v = { x: w[i].x - t.at.x, y: w[i].y - t.at.y }, d = v.x * o.x + v.y * o.y;
      if (d > 2 && Math.abs(v.x * o.y - v.y * o.x) < 0.8) hits.push(d);
      const q = w[i + 1];
      if (q && level(w[i], q)) { const s = { a: w[i], b: q }, p = o.x ? { x: s.a.x, y: t.at.y } : { x: t.at.x, y: s.a.y }, e = (p.x - t.at.x) * o.x + (p.y - t.at.y) * o.y; if ((Math.abs(s.a.x - s.b.x) < 0.6) === !!o.x && e > 2 && offLine(p, s) < 0.8) hits.push(e); }
    }
    if (!hits.length || isSlanted(o)) return null;
    const d = Math.min(...hits), seg = { a: add(t.at, o, Math.min(3, d / 2)), b: add(t.at, o, d) };
    if (list.some((p) => p !== t.part && p.bodies.some((b) => cutsBox(seg, b, p.el.spec.family === "one" ? -2 : 4)))) return null;
    if ([...wires].some(([n, l]) => n !== t.node && l.some((w) => w.some((p) => offLine(p, seg) < 6)))) return null;
    if (list.some((p) => p.terms.some((q) => q.node !== t.node && offLine(q.at, seg) < 6))) return null;
    if (list.some((p) => p.leads.some((l) => l.node !== t.node && (offLine(l.seg.a, seg) < 6 || offLine(l.seg.b, seg) < 6 || (offLine(seg.a, l.seg) < 6 || offLine(seg.b, l.seg) < 6))))) return null;
    return d;
  };
  for (const n of nodes) {
    const pieces: (Piece & { tie?: string })[] = [];
    for (const w of wires.get(n) ?? []) pieces.push(w.length === 1 ? { segs: [], points: w } : { segs: w.slice(1).map((b, i) => ({ a: w[i], b })), points: [] });
    for (const p of list) for (const l of p.leads) if (l.node === n) pieces.push({ segs: [l.seg], points: [] });
    const terms = list.flatMap((p) => p.terms.filter((t) => t.node === n));
    for (const t of terms) {
      const laid = pieces.some((q) => q.segs.some((s) => offLine(t.at, s) < 0.8));
      if (laid || t.free || !t.out) { pieces.push({ segs: [], points: [t.at], tie: tieKey(t.part) ?? undefined }); continue; }
      // A wire of the author's straight ahead of the pin: the pin runs to it.
      const hit = aheadOf(t);
      if (hit !== null) { pieces.push({ segs: [{ a: t.at, b: add(t.at, t.out, hit) }], points: [] }); continue; }
      // A short straight piece out of the pin, less when what it runs to is closer.
      let l = 14;
      while (l < 40 && t.part.bodies.some((b) => { const q = add(t.at, t.out!, l); return q.x > b.x - 7 && q.x < b.x + b.w + 7 && q.y > b.y - 7 && q.y < b.y + b.h + 7; })) l += 4;
      for (const q of [...explicit(n), ...terms.filter((o) => o !== t).map((o) => o.at)]) { const v = { x: q.x - t.at.x, y: q.y - t.at.y }, ahead = v.x * t.out.x + v.y * t.out.y; if (ahead > 0.5 && Math.abs(v.x * t.out.y - v.y * t.out.x) < 0.8) l = Math.min(l, terms.some((o) => o !== t && !o.free && same(o.at, q)) ? ahead / 2 : ahead); else if (ahead >= 8 && ahead < l) l = ahead; }
      const seg = { a: t.at, b: add(t.at, t.out, l), stub: true };
      stubs.push(seg);
      pieces.push({ segs: [seg], points: [] });
    }
    // Pieces that touch already are one.
    const merged: (Piece & { ties: string[] })[] = [];
    for (const p of pieces) {
      let cur: Piece & { ties: string[] } = { segs: p.segs, points: p.points, ties: p.tie ? [p.tie] : [] };
      for (let i = merged.length - 1; i >= 0; i--) if (touches(cur, merged[i])) { const m = merged.splice(i, 1)[0]; cur = { segs: [...m.segs, ...cur.segs], points: [...m.points, ...cur.points], ties: [...m.ties, ...cur.ties] }; }
      merged.push(cur);
    }
    comps.set(n, merged);
  }
  const routed = new Map<string, Seg[]>();
  const segsOf = (n: string) => [...comps.get(n)!.flatMap((c) => c.segs), ...(routed.get(n) ?? [])];
  const pointsOf = (n: string) => [...comps.get(n)!.flatMap((c) => [...c.points, ...c.segs.flatMap((s) => [s.a, s.b])]), ...(routed.get(n) ?? []).flatMap((s) => [s.a, s.b])];
  const failed = new Map<string, string>();
  const route = (n: string): number => {
    failed.delete(n); routed.set(n, []);
    let cost = 0;
    // Pieces with the same ground or supply symbol are one node without a wire.
    const groups = comps.get(n)!.map((c) => ({ ...c, ties: (c as unknown as { ties: string[] }).ties }));
    const others = nodes.filter((m) => m !== n), foreign = others.flatMap(segsOf), points = others.flatMap(pointsOf), lane = lanes(solid, [...foreign, ...segsOf(n)], [...points, ...pointsOf(n)]);
    const tied = (a: string[], b: string[]) => a.some((t) => b.includes(t));
    const pool = groups.map((g) => ({ segs: g.segs.slice(), points: g.points.slice(), ties: g.ties.slice() }));
    for (let guard = 0; guard < 80; guard++) {
      // Groups tied by symbols count as one: any member may be wired to.
      const sets: (typeof pool)[] = [];
      for (const g of pool) { const s = sets.find((q) => q.some((m) => tied(m.ties, g.ties))); if (s) s.push(g); else sets.push([g]); }
      if (sets.length < 2) break;
      const size = (s: typeof pool) => s.reduce((k, g) => k + g.segs.length * 2 + g.points.length, 0);
      const from = sets.reduce((a, b) => (size(b) < size(a) ? b : a)), rest = sets.filter((s) => s !== from).flat();
      let best: { path: Pt[]; to: number; cost: number; g: (typeof pool)[number] } | null = null;
      // A clear distance from the dots, corners and pins of other nodes; less only when there is no other way.
      for (const berth of [Math.max(14, Math.min(0.25 * U, 26)), 11, 5]) { if (best) break; for (const g of from) { const r = connect(g, rest, { boxes: solid, foreign, points, berth }, lane); if (r && (!best || r.cost < best.cost)) best = { ...r, g, cost: r.cost + (berth < 12 ? 300 : 0) }; } }
      if (!best) { failed.set(n, `no way through for the wire of node "${n}"`); return cost + 1e5; }
      cost += best.cost;
      const added = best.path.slice(1).map((b, i) => ({ a: best!.path[i], b })), into = rest[best.to];
      routed.get(n)!.push(...added);
      into.segs.push(...added, ...best.g.segs); into.points.push(...best.g.points); into.ties.push(...best.g.ties);
      pool.splice(pool.indexOf(best.g), 1);
    }
    return cost;
  };
  const spread = (n: string) => { const p = pointsOf(n); return p.length ? Math.max(...p.map((q) => q.x)) - Math.min(...p.map((q) => q.x)) + Math.max(...p.map((q) => q.y)) - Math.min(...p.map((q) => q.y)) : 0; };
  const byNeed = nodes.slice().sort((a, b) => comps.get(a)!.length - comps.get(b)!.length || spread(a) - spread(b)), costs = new Map<string, number>();
  for (const n of byNeed) costs.set(n, route(n));
  for (let pass = 0; pass < 3; pass++) {
    let better = false;
    for (const n of byNeed) {
      if (!routed.get(n)!.length && !failed.has(n)) continue;
      const before = routed.get(n)!, was = costs.get(n)!, failure = failed.get(n), now = route(n);
      if (now < was - 1) better = true; else if (now > was + 1e-6) { routed.set(n, before); if (failure) failed.set(n, failure); else failed.delete(n); continue; }
      costs.set(n, now);
    }
    // A net with no way through makes the others step aside.
    if (failed.size) for (const n of [...failed.keys()]) {
      const saved = new Map([...routed].map(([k, v]) => [k, v] as const)), blockers = byNeed.filter((m) => m !== n && routed.get(m)!.length);
      for (const m of blockers) routed.set(m, []);
      const c = route(n);
      if (failed.has(n)) { for (const [k, v] of saved) routed.set(k, v); failed.set(n, `no way through for the wire of node "${n}"`); continue; }
      costs.set(n, c); for (const m of blockers) costs.set(m, route(m)); better = true;
    }
    if (!better) break;
  }
  for (const [n, m] of failed) problems.push(PROBLEM("E_ROUTE", m, list.filter((p) => p.terms.some((t) => t.node === n)).map((p) => p.id)));
  // A pin's own short piece that nothing reached to its tip is cut back to where the wire turns off.
  const trim = (n: string): Seg[] => trimLoose(straighten(segsOf(n)), [...explicit(n), ...list.flatMap((p) => p.terms.filter((t) => t.node === n).map((t) => t.at))], (end) => stubs.some((q) => offLine(end, q) < 0.8));
  const nets = new Map(nodes.map((n) => [n, trim(n)]));

  // Dots: where three or more ways of one node meet.
  const dots: Pt[] = [], dot = (p: Pt) => { if (!dots.some((d) => same(d, p))) dots.push(p); };
  for (const [n, segs] of nets) {
    const cand = [...segs.flatMap((s) => [s.a, s.b]), ...explicit(n), ...list.flatMap((p) => p.terms.filter((t) => t.node === n).map((t) => t.at))];
    for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) { const s = segs[i], t = segs[j], d = (s.b.x - s.a.x) * (t.b.y - t.a.y) - (s.b.y - s.a.y) * (t.b.x - t.a.x); if (Math.abs(d) < 1e-6) continue; const u = ((t.a.x - s.a.x) * (t.b.y - t.a.y) - (t.a.y - s.a.y) * (t.b.x - t.a.x)) / d, v = ((t.a.x - s.a.x) * (s.b.y - s.a.y) - (t.a.y - s.a.y) * (s.b.x - s.a.x)) / d; if (u >= 0 && u <= 1 && v >= 0 && v <= 1) cand.push(add(s.a, { x: s.b.x - s.a.x, y: s.b.y - s.a.y }, u)); }
    for (const p of cand) {
      const rays = raysAt(p, segs), behind = list.flatMap((q) => q.terms).filter((t) => t.node === n && t.out && !t.free && same(t.at, p) && !rays.some((r) => r.x * t.out!.x + r.y * t.out!.y < -0.999)).length;
      if (rays.length >= 3 || (rays.length === 2 && behind)) dot(p);
    }
    if (spec.dots === "all") for (const p of explicit(n)) dot(p);
    if (spec.dots === "taps") for (const w of wires.get(n) ?? []) for (const p of w.slice(1, -1)) dot(p);
  }
  for (const p of list) if (p.el.spec.kind === "bus") for (const t of p.terms) if (dots.some((d) => same(d, t.at)) === false && raysAt(t.at, nets.get(t.node)!).length >= 2) dot(t.at);
  const canon = shorted(els), circles = list.filter((p) => p.el.spec.kind === "terminal" || p.el.spec.kind === "open").flatMap((p) => p.terms.map((t) => t.at));
  // Wires end at their joints, so a dot is always a place where wires meet.
  const wireNodes: string[] = [], segments = [...nets].flatMap(([node, segs]) => segs.map((q) => ({ node, q }))).flatMap(({ node, q }) => { const cuts = dots.filter((d) => offLine(d, q) < 0.8 && !same(d, q.a) && !same(d, q.b)).sort((a, b) => dist(a, q.a) - dist(b, q.a)), pts = [q.a, ...cuts, q.b]; for (let i = 1; i < pts.length; i++) wireNodes.push(node); return pts.slice(1).map((b, i) => ({ a: pts[i], b })); });
  const bodies = boxes.slice();
  const drawn: DrawnFigure = {
    segments, wireNodes, dots, terminals: list.flatMap((p) => p.terms.map((t) => ({ part: p.id, terminal: t.name, node: canon(t.node), at: t.at, out: t.free ? null : t.out }))),
    bodies: list.filter((p) => p.el.spec.family !== "one" && p.el.spec.kind !== "bus").flatMap((p) => p.bodies.map((box) => ({ part: p.id, box }))),
    tied: list.flatMap((p) => { const key = tieKey(p); return key ? [{ key, part: p.id, terminal: "pin" }] : []; }),
  };
  const read = readNets(drawn);
  // A wire that brushes past a joint or pin of another node reads as joined to it.
  for (const [n, segs] of nets) for (const p of [...dots, ...list.flatMap((q) => q.terms.map((t) => t.at))]) {
    if (segs.some((s) => offLine(p, s) < 0.8)) continue;
    const s = segs.find((q) => offLine(p, q) < 10);
    if (s) warnings.push({ code: "W_CLOSE", message: `the wire of node "${n}" passes ${Math.round(offLine(p, s))} px from a joint or terminal of another node at [${num(Math.round((p.x / U) * 100) / 100)}, ${num(Math.round((p.y / U) * 100) / 100)}]`, parts: [] });
  }
  const say = (m: string) => list.reduce((t, p) => (p.id !== p.el.name && /^E\d+$/.test(p.id) ? t.replace(new RegExp(`\\b${p.id}\\b`, "g"), p.el.name.replace(/\$/g, "$$$$")) : t), m);
  if (!failed.size) for (const m of compareWithNetlist(drawn, read)) problems.push(PROBLEM(m.code, say(m.message), m.parts));
  for (const m of [...read.doubts.filter((d) => !d.parts.length || !d.parts.every((p) => parts.get(p)?.el.spec.family === "one")), ...covered(drawn)]) problems.push(PROBLEM(m.code, say(m.message), m.parts));

  // --- Marks, arrows and labels ------------------------------------------------------------
  let extra = "", cramped = 0;
  const labels: LabelBox[] = [], marks: Mark[] = [], currents: ArrowMark[] = [], meshes: Figure["meshes"] = [], frames: { seg: Seg }[] = [];
  const scene: Scene = { segments: segments.slice(), boxes: bodies.slice(), labels: [], frame: { x: -1e6, y: -1e6, w: 2e6, h: 2e6 } };
  for (const p of list) for (const f of p.fixed) scene.boxes.push(f.box);
  const crowd = (what: string, id: string | undefined, box: Box) => { const c = collision(box, scene, [box]); if (c >= 1500) { cramped++; warnings.push({ code: "W_CROWDED", message: `${what} has no clear place`, parts: id ? [id] : [] }); } };
  const putLabel = (cands: Candidate[], lines: string[], of: string | undefined, role: LabelBox["role"], what: string) => { const best = place(cands, scene); labels.push({ box: best.box, lines, anchor: best.anchor, of, role }); crowd(what, of, best.box); return best; };
  const sideOf = (cands: Candidate[], c: Pt, side: Side | undefined): Candidate[] => {
    if (!side) return cands;
    const ok = (b: Box) => { const x = b.x + b.w / 2 - c.x, y = b.y + b.h / 2 - c.y; return side === "above" ? b.y + b.h <= c.y && Math.abs(y) >= Math.abs(x) * 0.5 : side === "below" ? b.y >= c.y && Math.abs(y) >= Math.abs(x) * 0.5 : side === "left" ? b.x + b.w <= c.x && Math.abs(x) >= Math.abs(y) * 0.5 : b.x >= c.x && Math.abs(x) >= Math.abs(y) * 0.5; };
    return cands.map((q) => (ok(q.box) ? q : { ...q, cost: q.cost + 2600 }));
  };
  /** The straight wire that leaves p along `out`, up to the next corner, joint, symbol or end. */
  const run = (n: string, p: Pt, out: Pt): number => {
    let far = 0;
    for (const s of nets.get(n) ?? []) for (const q of [s.a, s.b]) if (offLine(p, s) < 0.8) { const d = (q.x - p.x) * out.x + (q.y - p.y) * out.y; if (d > far && Math.abs((q.x - p.x) * out.y - (q.y - p.y) * out.x) < 0.8) far = d; }
    for (const d of [...dots, ...circles, ...read.crossings.map((c) => c.at)]) { const v = { x: d.x - p.x, y: d.y - p.y }, ahead = v.x * out.x + v.y * out.y; if (ahead > 2 && ahead < far && Math.abs(v.x * out.y - v.y * out.x) < 0.8) far = ahead; }
    return far;
  };
  const beside = (mid: Pt, d: Pt, size: { w: number; h: number }, length: number): Candidate[] => {
    const out: Candidate[] = [];
    for (const [j, slide] of [0, 0.3, -0.3, 0.6, -0.6].entries()) for (const side of [1, -1] as const) for (const [k, step] of [0, 7, 16, 28].entries()) {
      const n = Math.abs(d.y) < 0.02 ? { x: 0, y: -side } : Math.abs(d.x) < 0.02 ? { x: -side, y: 0 } : acrossUp(d, side), off = 5 + CLEAR + step + (Math.abs(n.x) * size.w + Math.abs(n.y) * size.h) / 2;
      out.push({ box: { x: mid.x + n.x * off + d.x * slide * length - size.w / 2, y: mid.y + n.y * off + d.y * slide * length - size.h / 2, w: size.w, h: size.h }, anchor: "middle", cost: k * 4 + j * 3 + (side > 0 ? 0 : 1) });
    }
    return out;
  };
  // Boxes round subcircuits, notes and loops keep their given places; labels then avoid them.
  const partBox = (p: Part): Box => { const b = p.bodies.length ? p.bodies.slice() : [{ x: p.c.x - 2, y: p.c.y - 2, w: 4, h: 4 }]; return bounds(b); };
  const extents = () => bounds([...bodies, ...segments.map(segBox)]);
  type Later = () => void; const later: Later[] = [];
  for (const [i, b] of (spec.boxes ?? []).entries()) {
    let r: Box;
    if (b.from && b.to) { const p = at(b.from, `box ${i + 1} "from"`), q = at(b.to, `box ${i + 1} "to"`); r = { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: Math.abs(p.x - q.x), h: Math.abs(p.y - q.y) }; }
    else {
      const inside = (b.around ?? []).map((ref) => { const el = find(ref), p = el && parts.get(el.id); if (!p) throw new CircuitError("E_REF", `box ${b.label ? `"${b.label}"` : i + 1} is around "${ref}", which is not an element`); return partBox(p); });
      if (!inside.length) throw new CircuitError("E_INPUT", `box ${i + 1} needs "around": [ids] or "from" and "to"`);
      const g = bounds(inside); r = { x: g.x - 30, y: g.y - 30, w: g.w + 60, h: g.h + 60 };
    }
    const c = [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h }];
    extra += `<rect data-mark="box" x="${num(r.x)}" y="${num(r.y)}" width="${num(r.w)}" height="${num(r.h)}" fill="none" stroke="${INK}" stroke-width="1.2"${b.style === "solid" ? "" : ' stroke-dasharray="6 4"'}/>`;
    c.forEach((p, k) => { const s = { a: p, b: c[(k + 1) % 4] }; frames.push({ seg: s }); scene.segments.push(s); });
    if (b.label) {
      const size = blockSize([b.label]), cands: Candidate[] = [], order: Side[] = [b.labelSide ?? "above", "above", "below", "right", "left"];
      for (const [k, s] of order.entries()) for (const t of [0.5, 0.15, 0.85, 0.3, 0.7]) for (const inside of [0, 1]) {
        const x = r.x + r.w * t, y = r.y + r.h * t, o = inside ? -1 : 1;
        cands.push({ box: s === "above" ? { x: x - size.w / 2, y: o > 0 ? r.y - CLEAR - 1 - size.h : r.y + CLEAR + 1, ...size } : s === "below" ? { x: x - size.w / 2, y: o > 0 ? r.y + r.h + CLEAR + 1 : r.y + r.h - CLEAR - 1 - size.h, ...size } : s === "right" ? { x: o > 0 ? r.x + r.w + CLEAR + 1 : r.x + r.w - CLEAR - 1 - size.w, y: y - size.h / 2, ...size } : { x: o > 0 ? r.x - CLEAR - 1 - size.w : r.x + CLEAR + 1, y: y - size.h / 2, ...size }, anchor: "middle", cost: k * 9 + Math.abs(t - 0.5) * 6 + inside * 3 });
      }
      later.push(() => putLabel(cands, [b.label!], undefined, "box", `the label "${b.label}"`));
    }
  }
  for (const n of spec.notes ?? []) { const p = at(n.at, `note "${n.text}"`), lines = String(n.text).split("\n"), size = blockSize(lines), box = { x: p.x - size.w / 2, y: p.y - size.h / 2, ...size }; crowd(`the note "${n.text}"`, undefined, box); scene.labels.push(box); labels.push({ box, lines, anchor: "middle", role: "note" }); }
  for (const m of spec.meshes ?? []) {
    let c: Pt;
    if (m.at) c = at(m.at, `mesh "${m.label}"`);
    else {
      const boxesIn = (m.loop ?? []).map((ref) => { const el = find(ref), p = el && parts.get(el.id); if (!p) throw new CircuitError("E_REF", `mesh "${m.label}" runs through "${ref}", which is not an element`); return p; });
      if (!boxesIn.length) throw new CircuitError("E_INPUT", `mesh "${m.label}" needs "at": [x, y] or "loop": [ids of its elements]`);
      const xs = boxesIn.map((p) => p.c.x), ys = boxesIn.map((p) => p.c.y); c = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
    }
    const cw = m.direction !== "ccw", w = textWidth(m.label), r = Math.max(17, w / 2 + 9), pts: Pt[] = [];
    // Three quarters of a turn; the gap is at the lower left (clockwise) or lower right.
    for (let i = 0; i <= 24; i++) { const a = cw ? Math.PI * 0.78 + (Math.PI * 1.5 * i) / 24 : Math.PI * 0.22 - (Math.PI * 1.5 * i) / 24; pts.push({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) }); }
    const tip = pts[24], back = pts[22];
    extra += `<g data-mark="mesh"><path d="${pts.map((p, i) => `${i ? "L" : "M"}${num(p.x)} ${num(p.y)}`).join(" ")}" fill="none" stroke="${INK}" stroke-width="1.3"/>${drawPrims([{ k: "head", tip: [tip.x + (tip.x - back.x) * 0.5, tip.y + (tip.y - back.y) * 0.5], from: [back.x, back.y], s: 7 }], ([x, y]) => ({ x, y }))}</g>`;
    const ring = { x: c.x - r - 2, y: c.y - r - 2, w: 2 * r + 4, h: 2 * r + 4 }, text = { x: c.x - w / 2, y: c.y - LINE_H / 2, w, h: LINE_H };
    if (scene.segments.some((s) => boxSegDistance(ring, s) < 1) || scene.boxes.some((b) => near(b, ring, 1))) { cramped++; warnings.push({ code: "W_CROWDED", message: `the mesh current ${m.label} is drawn over a wire or symbol`, parts: [] }); }
    labels.push({ box: text, lines: [m.label], anchor: "middle", role: "mesh" }); scene.boxes.push(ring); meshes.push({ label: m.label, at: c, cw });
  }
  // Current arrows sit on wires, so they come before any label.
  const arrow = (mid: Pt, d: Pt, label: string, of: string | undefined, length: number, terminal?: string) => {
    const a = leadArrow(mid, d); extra += a.svg.replace("<path ", '<path data-mark="current" '); scene.boxes.push(a.box); currents.push({ of, terminal, label, at: mid, d });
    if (label) later.push(() => { putLabel(beside(mid, d, blockSize([label]), length), [label], of, "current", `the current label "${label}"`); });
  };
  const leadArrowOf = (p: Part, t: Term, way: 1 | -1, label: string) => {
    const lead = p.leads.find((l) => l.node === t.node && (same(l.seg.a, t.at) || same(l.seg.b, t.at))), out = t.out ?? (lead ? towards(t.at, same(lead.seg.a, t.at) ? lead.seg.b : lead.seg.a) : null);
    if (!out) return;
    const l = run(t.node, t.at, out);
    if (l < 13) { cramped++; warnings.push({ code: "W_CROWDED", message: `the current arrow "${label}" of ${p.el.name} has only ${Math.round(l)} px of wire`, parts: [p.id] }); }
    arrow(add(t.at, out, Math.max(l / 2, 5)), { x: out.x * way, y: out.y * way }, label, p.id, l, t.name);
  };
  for (const p of list) {
    if (p.el.current && p.terms.length === 2) { const end = p.el.currentAt === "to" ? 1 : 0, back = p.el.currentDirection === "to-from"; leadArrowOf(p, p.terms[end], (end === 1) !== back ? 1 : -1, p.el.current); }
    for (const [t, v] of Object.entries(p.el.currents ?? {})) {
      const key = p.terms.some((q) => q.name === t) ? t : MULTI[p.el.spec.kind]?.alias?.[t.toLowerCase()], term = p.terms.find((q) => q.name === key);
      if (!term) throw new CircuitError("E_TERMINAL", `${p.el.name} has no terminal "${t}" for the current arrow`, [p.id]);
      leadArrowOf(p, term, typeof v !== "string" && v.direction === "out" ? 1 : -1, typeof v === "string" ? v : v.label);
    }
  }
  /** A page position from a grid point, a terminal or a node name. */
  const spot = (ref: PointRef, what: string): Pt[] => {
    if (typeof ref !== "string") return [at(ref, what)];
    const t = termAt(ref); if (t) return [t];
    if (nodes.includes(ref)) { const e = explicit(ref), c = list.flatMap((p) => p.terms.filter((q) => q.node === ref && q.free).map((q) => q.at)); const all = [...c, ...e]; return all.length ? all : list.flatMap((p) => p.terms.filter((q) => q.node === ref).map((q) => q.at)); }
    throw new CircuitError("E_REF", `${what} names "${ref}", which is neither a node nor a terminal such as "R1.from"`);
  };
  for (const c of spec.currents ?? []) {
    const d = UNIT[c.direction]; if (!d) throw new CircuitError("E_INPUT", `current "${c.label}" needs "direction": right, down, left or up`);
    const p = spot(c.at, `current "${c.label}"`)[0], on = segments.find((s) => offLine(p, s) < 4 && Math.abs(towards(s.a, s.b).x * d.x + towards(s.a, s.b).y * d.y) > 0.9);
    if (!on) warnings.push({ code: "W_OFF_WIRE", message: `the current arrow "${c.label}" is not on a wire that runs ${c.direction}`, parts: [] });
    arrow(on ? (Math.abs(d.x) > 0.5 ? { x: p.x, y: on.a.y } : { x: on.a.x, y: p.y }) : p, d, c.label, undefined, 40);
  }
  const pageBox = extents(), middle = { x: pageBox.x + pageBox.w / 2, y: pageBox.y + pageBox.h / 2 };
  // Main labels.
  const order = list.slice().sort((a, b) => Number(!!b.el.labelSide) - Number(!!a.el.labelSide));
  for (const p of order) {
    const one = p.el.spec.family === "one", lines = one || p.el.spec.kind === "ic" ? [...(p.el.label ? String(p.el.label).split("\n") : []), ...(p.el.value !== undefined ? [formatValue(p.el.value, p.el.unit)] : [])] : labelLines(p.el.label, p.el.value, p.el.unit);
    if (!lines.length) continue;
    const size = blockSize(lines), what = `the label "${lines.join(" ")}"`;
    if (p.inside && !p.el.labelSide && size.w <= p.inside.w && size.h <= p.inside.h && (p.el.spec.kind === "ic" || p.el.spec.kind === "two-port" || p.el.spec.family === "multi" && SCALED.has(p.el.spec.kind))) { labels.push({ box: { x: p.inside.c.x - size.w / 2, y: p.inside.c.y - size.h / 2, ...size }, lines, anchor: "middle", of: p.id, role: "label" }); continue; }
    let cands: Candidate[];
    if (p.el.spec.family === "two" && p.el.spec.kind !== "open") {
      const e = p.e!, up = acrossUp(e, 1), outer = isSlanted(e) && (middle.x - p.c.x) * up.x + (middle.y - p.c.y) * up.y > 12;
      cands = aroundSymbol(p.c, e, Math.max(p.thick, 3), p.half, size, outer ? -1 : 1);
      p.prefer = outer ? -1 : 1;
    } else {
      const b = p.bodies.length ? partBox(p) : { x: p.c.x - 3, y: p.c.y - 3, w: 6, h: 6 }, cx = b.x + b.w / 2, cy = b.y + b.h / 2, out: Candidate[] = [];
      const away: Side[] = one ? (p.el.spec.kind === "terminal" || p.el.spec.kind === "net-label" ? wireFree(p) : p.e!.y < -0.5 ? ["above", "right", "left", "below"] : p.e!.y > 0.5 ? ["below", "right", "left", "above"] : p.e!.x > 0 ? ["right", "above", "below", "left"] : ["left", "above", "below", "right"]) : p.el.spec.kind === "opamp" || SCALED.has(p.el.spec.kind) ? ["above", "below", "right", "left"] : p.terms.some((t) => t.out && t.out.x > 0.5) ? ["left", "above", "below", "right"] : ["right", "left", "above", "below"];
      const g = one ? 5 : CLEAR;
      for (const [k, s] of away.entries()) for (const [i, step] of [Math.max(g, CLEAR + 0.01), CLEAR + 8, CLEAR + 18, CLEAR + 30].entries()) for (const [j, t] of [0, 0.4, -0.4, 0.8, -0.8].entries()) {
        const x = cx + t * (b.w / 2 + size.w / 2), y = cy + t * (b.h / 2 + size.h / 2);
        out.push({ box: s === "above" ? { x: x - size.w / 2, y: b.y - step - size.h, ...size } : s === "below" ? { x: x - size.w / 2, y: b.y + b.h + step, ...size } : s === "right" ? { x: b.x + b.w + step, y: y - size.h / 2, ...size } : { x: b.x - step - size.w, y: y - size.h / 2, ...size }, anchor: s === "right" ? "start" : s === "left" ? "end" : "middle", cost: k * 7 + i * 4 + j * 2 });
      }
      if (p.inside && size.w <= p.inside.w && size.h <= p.inside.h) { /* handled above */ }
      cands = out;
    }
    const own = p.bodies.length ? p.bodies : [partBox(p)], best = putLabel(sideOf(keepNear(cands, own, list.filter((o) => o !== p && o.bodies.length).flatMap((o) => o.bodies), segments), p.c, p.el.labelSide), lines, p.id, "label", what);
    if (best.cost % 2600 >= ASTRAY) { cramped++; warnings.push({ code: "W_CROWDED", message: `${what} stands nearer to another part than to its own`, parts: [p.id] }); }
    if (p.el.labelSide && best.cost >= 2600) warnings.push({ code: "W_LABEL_SIDE", message: `${what} does not fit ${p.el.labelSide === "above" || p.el.labelSide === "below" ? "" : "on the "}${p.el.labelSide} of its symbol`, parts: [p.id] });
  }
  function wireFree(p: Part): Side[] {
    const r = raysAt(p.c, segments), sides: [Side, Pt][] = [["right", UNIT.right], ["left", UNIT.left], ["above", UNIT.up], ["below", UNIT.down]];
    // Opposite the wire first.
    return sides.map(([s, u], i) => ({ s, k: Math.max(-1, ...r.map((q) => q.x * u.x + q.y * u.y)) + i * 0.01 })).sort((a, b) => a.k - b.k).map((q) => q.s);
  }
  // Voltages: + and − with the label between them.
  const voltageMarks = (c: Pt, e: Pt, span: number, t: number, label: string, prefer: 1 | -1, side: Side | undefined, of: string | undefined, zero: boolean) => {
    const lw = label ? textWidth(label) : 0, out: { plus: Pt; minus: Pt; text: Box; cost: number }[] = [], horizontal = Math.abs(e.x) >= Math.abs(e.y), slant = isSlanted(e);
    const u = slant ? Math.max(span, lw / 2 + 14) : horizontal ? Math.max(span, lw / 2 + 14) : Math.max(span, LINE_H / 2 + 11);
    for (const s of [prefer, -prefer as 1 | -1]) for (const [k, step] of [...(zero ? [-t - CLEAR - (slant ? 0 : horizontal ? LINE_H / 2 : Math.max(5, lw / 2))] : []), 0, 8, 18, 32].entries()) {
      const n = slant ? acrossUp(e, s) : horizontal ? { x: 0, y: -s } : { x: s, y: 0 }, half = slant ? (Math.abs(n.x) * lw + Math.abs(n.y) * LINE_H) / 2 : horizontal ? LINE_H / 2 : Math.max(5, lw / 2);
      const m = add(c, n, t + CLEAR + step + half), off = side === undefined ? 0 : (side === "above" ? n.y < -0.5 : side === "below" ? n.y > 0.5 : side === "left" ? n.x < -0.5 : n.x > 0.5) ? 0 : 2600;
      out.push({ plus: add(m, e, -u), minus: add(m, e, u), text: { x: m.x - lw / 2, y: m.y - LINE_H / 2, w: lw, h: LINE_H }, cost: (s === prefer ? 0 : 6) + k * 4 + off });
    }
    const mb = (p: Pt): Box => ({ x: p.x - 5, y: p.y - 5, w: 10, h: 10 });
    if (!zero && of) { const p = parts.get(of)!; keepNear(out.map((o) => ({ box: o.text, anchor: "middle" as const, cost: 0 })), p.bodies.length ? p.bodies : [partBox(p)], list.filter((o) => o !== p && o.bodies.length).flatMap((o) => o.bodies), segments).forEach((k, i) => { out[i].cost += k.cost; }); }
    let best = out[0], score = Infinity;
    for (const o of out) { const v = o.cost + collision(mb(o.plus), scene) + collision(mb(o.minus), scene) + (label ? collision(o.text, scene) : 0); if (v < score - 1e-9) { score = v; best = o; } }
    if (score >= 1500 && best.cost < 2600) { cramped++; warnings.push({ code: "W_CROWDED", message: `the voltage ${label} has no clear place`, parts: of ? [of] : [] }); }
    if (side && best.cost >= 2600) warnings.push({ code: "W_LABEL_SIDE", message: `the voltage ${label} does not fit on the side "${side}" of its symbol`, parts: of ? [of] : [] });
    extra += drawPrims([{ k: "mark", p: [best.plus.x, best.plus.y], plus: true }, { k: "mark", p: [best.minus.x, best.minus.y], plus: false }], ([x, y]) => ({ x, y })).replace(/data-mark="/g, 'data-mark="v');
    if (label) { labels.push({ box: best.text, lines: [label], anchor: "middle", of, role: "voltage" }); scene.labels.push(best.text); }
    scene.labels.push(mb(best.plus), mb(best.minus)); marks.push({ of, label, plus: best.plus, minus: best.minus });
  };
  for (const p of list) if (p.el.voltage !== undefined && p.e && p.terms.length === 2) {
    const flip = p.el.voltagePlus === "to", e = flip ? { x: -p.e.x || 0, y: -p.e.y || 0 } : p.e;
    if (p.el.spec.kind === "open") { const [a, b] = flip ? [p.terms[1].at, p.terms[0].at] : [p.terms[0].at, p.terms[1].at]; voltageMarks({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, towards(a, b), Math.max(0, dist(a, b) / 2 - 17), 0, p.el.voltage, 1, p.el.voltageSide, p.id, true); }
    else voltageMarks(p.c, e, Math.max(p.half, 12), Math.max(p.thick, 3), p.el.voltage, (-p.prefer) as 1 | -1, p.el.voltageSide, p.id, false);
  }
  for (const v of spec.voltages ?? []) {
    const A = spot(v.plus, `voltage "${v.label}"`), B = spot(v.minus, `voltage "${v.label}"`);
    let a = A[0], b = B[0], s = Infinity;
    for (const p of A) for (const q of B) { const d = dist(p, q) + (level(p, q) ? 0 : 200); if (d > 10 && d < s) { s = d; a = p; b = q; } }
    const c = v.at ? at(v.at, `voltage "${v.label}"`) : { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    let e = towards(a, b); if (!level(a, b)) e = Math.abs(a.x - b.x) > Math.abs(a.y - b.y) ? { x: Math.sign(b.x - a.x), y: 0 } : { x: 0, y: Math.sign(b.y - a.y) };
    voltageMarks(c, e, Math.max(0, Math.abs((b.x - a.x) * e.x + (b.y - a.y) * e.y) / 2 - 17), 0, v.label, 1, undefined, undefined, true);
  }
  later.forEach((f) => f());
  if (spec.nodeLabels) for (const n of nodes) {
    const label = spec.nodeLabels === true ? n : spec.nodeLabels[n];
    if (label === undefined || label === "") continue;
    const size = blockSize([String(label)]), out: Candidate[] = [], pts = explicit(n).length ? explicit(n) : [...dots.filter((d) => nets.get(n)!.some((s) => offLine(d, s) < 0.8)), ...nets.get(n)!.map((s) => ({ x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 }))];
    for (const [i, p] of pts.entries()) for (const [k, r] of [9, 16, 26].entries()) for (const [j, [dx, dy]] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, -1], [0, 1], [-1, 0], [1, 0]].entries()) out.push({ box: { x: p.x + dx * (r + size.w / 2) - size.w / 2, y: p.y + dy * (r + size.h / 2) - size.h / 2, ...size }, anchor: "middle", cost: i * 5 + k * 8 + j });
    if (out.length) putLabel(out, [String(label)], undefined, "node", `the name of node "${label}"`);
  }

  // --- Facts and page ------------------------------------------------------------------------
  const placed: PlacedPart[] = list.map((p) => {
    const kind = p.el.spec.kind, e = p.e, out: PlacedPart = { id: p.id, kind, family: p.el.spec.family, name: p.el.name, lines: labels.find((l) => l.of === p.id && l.role === "label")?.lines ?? [], c: p.c, box: partBox(p), axis: e, terminals: p.terms.map((t) => ({ name: t.name, node: t.node, at: t.at, out: t.out })) };
    if (e && p.el.spec.family === "two") symbolFacts(out, kind as SymbolKind, p.c, e);
    if (p.shape && p.T) {
      const heads = p.shape.prims.filter((q): q is Extract<typeof q, { k: "head" }> => q.k === "head");
      if (heads.length === 1) out.arrow = { from: p.T(heads[0].from), to: p.T(heads[0].tip) };
    }
    return out;
  });
  for (const p of read.loose) if (!explicit("").length) { const n = nodes.find((m) => nets.get(m)!.some((s) => offLine(p, s) < 0.8)); if (n !== undefined) warnings.push({ code: "W_LOOSE_END", message: `the wire of node "${n}" ends at [${num(Math.round((p.x / U) * 100) / 100)}, ${num(Math.round((p.y / U) * 100) / 100)}] without reaching anything`, parts: [] }); }
  for (const [n, segs] of nets) for (const s of segs) {
    const l = dist(s.a, s.b);
    if (l > 1 && l < 0.12 * U && l < 14 && !stubs.some((q) => offLine(s.a, q) < 1 && offLine(s.b, q) < 1)) {
      const p = list.find((q) => q.terms.some((t) => t.node === n && (Math.abs(t.at.x - s.a.x) < 0.8 || Math.abs(t.at.y - s.a.y) < 0.8 || Math.abs(t.at.y - s.b.y) < 0.8 || Math.abs(t.at.x - s.b.x) < 0.8)) && q.el.spec.family === "multi");
      warnings.push({ code: "W_SMALL_JOG", message: `the wire of node "${n}" steps by ${num(Math.round((l / U) * 100) / 100)} grid units${p ? ` near ${p.el.name}: line its neighbour up with the terminal` : ""}`, parts: p ? [p.id] : [] });
    }
  }
  const all = [...labels.map((l) => l.box), ...bodies, ...segments.map(segBox), ...frames.map((f) => segBox(f.seg)), ...scene.boxes, ...scene.labels], g = bounds(all);
  let x0 = g.x - 18, y0 = g.y - 18, x1 = g.x + g.w + 18, head = "";
  const y1 = g.y + g.h + 18;
  if (spec.title) {
    const tw = textWidth(spec.title, 15), m = (x0 + x1) / 2; x0 = Math.min(x0, m - tw / 2 - 12); x1 = Math.max(x1, m + tw / 2 + 12); y0 -= 30;
    head = richText(m, y0 + 22, spec.title, "middle", 15).replace('font-size="15"', 'font-size="15" font-weight="600"');
  }
  const crossings = read.crossings.map((c) => c.at).filter((p, i, l) => l.findIndex((q) => same(p, q)) === i);
  const w = Math.ceil(x1 - x0), h = Math.ceil(y1 - y0);
  const wireSvg = segments.length ? `<path data-mark="wires" d="${segments.map((s) => wire(s, spec.crossings === "hop" && Math.abs(s.a.y - s.b.y) < 0.6 ? crossings.filter((c) => offLine(c, s) < 0.8 && !dots.some((d) => same(d, c))) : [])).join(" ")}" fill="none" stroke="${INK}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>` : "";
  const body = head + wireSvg + list.map((p) => `<g data-component="${p.id.replace(/[&<>"']/g, "")}">${p.svg}</g>`).join("") + extra + dots.map((p) => `<circle data-mark="joint" cx="${num(p.x)}" cy="${num(p.y)}" r="3.4" fill="${INK}"/>`).join("") + labels.map((l) => textBlock(l.box, l.lines, l.anchor)).join("");
  const svg = finishText(`<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="${num(x0)} ${num(y0)} ${w} ${h}" width="${w}" height="${h}">\n<rect x="${num(x0)}" y="${num(y0)}" width="${w}" height="${h}" fill="#fff"/>\n${body}\n</svg>`);
  if (/NaN|Infinity/.test(svg)) problems.push(PROBLEM("E_POSITION", "a position is not a finite number"));
  const nodesAt = new Map(nodes.map((n) => [n, explicit(n)]));
  return {
    figure: { svg, width: w, height: h, segments, bodies, labels: labels.map(({ box, lines, of, role }) => ({ box, lines, of, role })), dots, pins: list.filter((p) => p.terms.length === 2).map((p) => ({ id: p.id, at: [p.terms[0].at, p.terms[1].at] })), unit: U, origin: { x: 0, y: 0 }, parts: placed, nodesAt, voltages: marks, currents, meshes, crossings, drawn, warnings, view: { x: x0, y: y0, w, h } },
    problems, cramped,
  };
}
/** A pin's printed name: "D0" and "OUT" stay as they are, "V_CC" gets its subscript, nothing turns italic. */
function pinText(x: number, y: number, t: string, anchor: "start" | "middle" | "end", size: number): string {
  const svg = richText(x, y, /[_\\$]/.test(t) ? t : "x", anchor, size).replace("<text ", '<text class="glyph" ');
  return /[_\\$]/.test(t) ? svg : svg.replace(/>[^<]*<\/text>/, () => `>${t.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)}</text>`);
}
function wire(s: Seg, hops: Pt[]): string {
  if (!hops.length) return `M${num(s.a.x)} ${num(s.a.y)} L${num(s.b.x)} ${num(s.b.y)}`;
  const [a, b] = s.a.x < s.b.x ? [s.a, s.b] : [s.b, s.a];
  return `M${num(a.x)} ${num(a.y)} ${hops.slice().sort((p, q) => p.x - q.x).map((p) => `L${num(p.x - 6)} ${num(a.y)} A6 6 0 0 1 ${num(p.x + 6)} ${num(a.y)}`).join(" ")} L${num(b.x)} ${num(b.y)}`;
}
/** Where the marks and the arrow of a two-terminal symbol are drawn. */
export function symbolFacts(out: Pick<PlacedPart, "plus" | "minus" | "arrow">, kind: SymbolKind, c: Pt, e: Pt) {
  if (kind === "voltage-source" || kind === "dependent-voltage-source" || kind === "battery") { out.plus = add(c, e, 8); out.minus = add(c, e, -8); }
  else if (kind === "polarized-capacitor") { out.plus = add(c, e, -8); out.minus = add(c, e, 8); }
  else if (kind === "current-source" || kind === "dependent-current-source" || kind === "diode" || kind === "led" || kind === "zener" || kind === "schottky" || kind === "photodiode" || kind === "varactor") out.arrow = { from: add(c, e, -10), to: add(c, e, 10) };
}

/** The scale at which every symbol fits its run and no two placed symbols touch. */
function naturalUnit(spec: CircuitSpec, els: ReadElement[]): number {
  const nodes = [...new Set(els.flatMap((e) => e.terms.map((t) => t.node)))], layout = readLayout(spec, nodes), pts = (n: string) => (layout.get(n) ?? []).flat().filter((p): p is Pt => typeof p !== "string");
  let need = 0;
  const half = (e: ReadElement): [number, number] => {
    if (e.spec.family === "one") return [14, 14];
    if (e.spec.family === "two") { const s = sizeOf(e.spec.kind as SymbolKind), h = headingOf(e); return h ? (h.x ? [s.half, s.thick] : [s.thick, s.half]) : [Math.min(s.half, s.thick), Math.min(s.half, s.thick)]; }
    return /opamp|and|or|nor|xor|ic|two-port|transformer|relay|dpdt|spdt|bus/.test(e.spec.kind) ? [0, 0] : [22, 28];
  };
  for (const e of els) if (e.spec.family === "two" && e.at === undefined && !e.via?.length && e.spec.kind !== "wire") {
    let run = 0; for (const p of pts(e.terms[0].node)) for (const q of pts(e.terms[1].node)) run = Math.max(run, level(p, q) ? dist(p, q) : dist(p, q) * 0.8);
    if (run > 1e-6) need = Math.max(need, (2 * sizeOf(e.spec.kind as SymbolKind).half + 32 + (e.current ? 14 : 0)) / run);
  }
  // A symbol needs a little wire between itself and the positions of its own nodes.
  for (const e of els) if (e.spec.family === "two" && isPoint(e.at)) { const c = readPoint(e.at, `"at" of ${e.name}`), h = headingOf(e); if (h) for (const t of e.terms) for (const w of layout.get(t.node) ?? []) for (const p of w) if (typeof p !== "string") { const d = Math.abs((p.x - c.x) * h.x + (p.y - c.y) * h.y); if (d > 0.15) need = Math.max(need, (sizeOf(e.spec.kind as SymbolKind).half + 10) / d / 1.25); } }
  const at = els.filter((e) => isPoint(e.at)).map((e) => ({ e, p: readPoint(e.at, `"at" of ${e.name}`), h: half(e) }));
  for (let i = 0; i < at.length; i++) for (let j = i + 1; j < at.length; j++) {
    const dx = Math.abs(at[i].p.x - at[j].p.x), dy = Math.abs(at[i].p.y - at[j].p.y), a = at[i].h, b = at[j].h;
    if (dx + dy < 1e-6) throw new CircuitError("E_POSITION", `${at[i].e.name} and ${at[j].e.name} are both at [${at[i].p.x}, ${at[i].p.y}]`, [at[i].e.id, at[j].e.id]);
    // A wire that turns from one part toward another needs room before the corner.
    const p = at[i].e, q = at[j].e, hp = p.spec.family === "two" && headingOf(p), hq = q.spec.family === "two" && headingOf(q);
    if (hp && hq && !!hp.x !== !!hq.x && p.terms.some((t) => q.terms.some((u) => u.node === t.node))) for (const [h, e] of [[hp, p], [hq, q]] as const) { const d = h.x ? dx : dy, r = sizeOf(e.spec.kind as SymbolKind).half + 14; if (d > 0.05 && d < 0.75) need = Math.max(need, r / d / 1.25); }
    if (a[0] && b[0]) need = Math.max(need, Math.min(dx > 1e-6 ? (a[0] + b[0] + 14) / dx : Infinity, dy > 1e-6 ? (a[1] + b[1] + 14) / dy : Infinity));
  }
  const floor = els.some((e) => SCALED.has(e.spec.kind)) ? 88 : els.some((e) => e.spec.family === "multi") ? 70 : 56;
  return Math.max(floor, Math.min(need ? need * 1.25 : 100, 260));
}

/** Draws a circuit from placed parts, or throws a CircuitError that says what cannot be drawn and why. */
export function drawFigure(spec: CircuitSpec, unit?: number): Figure {
  const els = readElements(spec), U0 = unit ?? naturalUnit(spec, els);
  let best: { figure: Figure; cramped: number } | null = null, first: Problem[] | null = null;
  for (const f of unit ? [1] : [1, 1.15, 1.35, 1.6, 1.9, 2.3]) {
    const r = build(spec, els, U0 * f);
    if (r.problems.length) { first ??= r.problems; if (f > 1.5 && !best && first[0].code !== "E_ROUTE" && f > 1.8) break; continue; }
    if (!r.cramped) return r.figure;
    if (!best || r.cramped < best.cramped) best = { figure: r.figure, cramped: r.cramped };
    if (f >= 1.6 && best) break;
  }
  if (best) return best.figure;
  const p = first![0], more = first!.length - 1;
  throw new CircuitError(p.code, `cannot be drawn with these positions: ${p.message}${more > 0 ? ` (and ${more} more: ${first!.slice(1, 4).map((q) => q.message).join("; ")})` : ""}`, [...new Set(first!.flatMap((q) => q.parts))]);
}
