/**
 * What a drawn circuit shows, in plain facts an AI can compare with the picture it copied. Connections come from the
 * drawn wires and dots, never from the netlist, so a copy that shows something else says so.
 */

import { layoutCircuit } from "./circuit_schematic.js";
import { shorted } from "./circuit_figure.js";
import type { Figure, PlacedPart } from "./circuit_figure.js";
import { readNets } from "./circuit_check.js";
import { near } from "./schematic_kit.js";
import type { Box, Pt } from "./schematic_kit.js";
import { CircuitError } from "./circuit_spec.js";
import type { CircuitSpec, CircuitWarning } from "./circuit_spec.js";

export type ReadSide = "left" | "right" | "top" | "bottom";
export interface CircuitReadbackPart {
  id: string;
  kind: string;
  /** The text printed at the part, "R_1, 4 Ω". */
  label: string;
  /** Centre in grid units, x right, y down. */
  at: [number, number];
  orientation: "horizontal" | "vertical" | "slanted" | "upright";
  terminals: Record<string, { node: string; side: ReadSide; at: [number, number] }>;
  /** The nearest part on each side. */
  neighbours: { left?: string; right?: string; above?: string; below?: string };
  /** "+ at the top", for symbols with polarity marks. */
  polarity?: string;
  /** "points down", for symbols with an arrow. */
  arrow?: string;
  voltage?: { label: string; plus: ReadSide; minus: ReadSide };
  currents?: { label: string; direction: string; at?: string }[];
}
export interface CircuitReadback {
  ok: boolean;
  error?: { code: string; message: string; parts: string[] };
  /** Every fact below as lines of text, in reading order. */
  text: string;
  parts: CircuitReadbackPart[];
  nodes: { node: string; connects: string[]; dots: [number, number][] }[];
  crossings: { at: [number, number]; nodes: [string, string] }[];
  /** Voltages between nodes, mesh currents, currents on wires. */
  marks: string[];
  warnings: CircuitWarning[];
}

const heading = (d: Pt) => {
  const a = Math.abs(d.x), b = Math.abs(d.y), h = d.x > 0 ? "right" : "left", v = d.y > 0 ? "down" : "up";
  return a > 2.4 * b ? h : b > 2.4 * a ? v : `${v} and ${h}`;
};
const sideOf = (p: Pt, c: Pt): ReadSide => (Math.abs(p.x - c.x) > Math.abs(p.y - c.y) ? (p.x > c.x ? "right" : "left") : p.y > c.y ? "bottom" : "top");
const mid = (b: Box): Pt => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

/** The nearest part on each side: one that overlaps it across that direction, or lies within 45° of it. */
function neighbours(p: PlacedPart, all: PlacedPart[]): CircuitReadbackPart["neighbours"] {
  const out: CircuitReadbackPart["neighbours"] = {}, best: Record<string, number> = {}, c = mid(p.box);
  for (const o of all) {
    if (o === p) continue;
    const q = mid(o.box), dx = q.x - c.x, dy = q.y - c.y;
    const rows = o.box.y < p.box.y + p.box.h && p.box.y < o.box.y + o.box.h, cols = o.box.x < p.box.x + p.box.w && p.box.x < o.box.x + o.box.w;
    const put = (side: keyof typeof out, d: number) => { if (d > 1 && d < (best[side] ?? Infinity) - 0.5) { best[side] = d; out[side] = o.id; } };
    if (rows || Math.abs(dx) > Math.abs(dy)) put(dx > 0 ? "right" : "left", Math.abs(dx) + (rows ? 0 : Math.abs(dy) * 1.5));
    if (cols || Math.abs(dy) >= Math.abs(dx)) put(dy > 0 ? "below" : "above", Math.abs(dy) + (cols ? 0 : Math.abs(dx) * 1.5));
  }
  return out;
}

const PLAIN: Record<string, string> = { ic: "box", spdt: "SPDT switch", dpdt: "DPDT switch", npn: "NPN transistor", pnp: "PNP transistor", nmos: "N-channel MOSFET", pmos: "P-channel MOSFET", njfet: "N-channel JFET", pjfet: "P-channel JFET", opamp: "op-amp", terminal: "open terminal", supply: "supply rail", "net-label": "net label", open: "open terminals" };
/** A part's name in the text: its label when no other part shares it, else label and id. */
function namer(f: Figure): (id: string) => string {
  const label = (p: PlacedPart) => (p.lines[0] ?? (p.name !== p.id && p.name !== "ground" ? p.name : "")).replace(/\$/g, "");
  return (id) => {
    const p = f.parts.find((q) => q.id === id);
    if (!p) return id;
    const l = label(p), twin = l && f.parts.some((q) => q !== p && label(q) === l);
    return !l ? `${PLAIN[p.kind] ?? p.kind}${f.parts.some((q) => q !== p && q.kind === p.kind && !label(q)) || p.family === "two" ? ` ${p.id}` : ""}` : twin ? `${l} (${p.id})` : l;
  };
}

/** The facts of a finished figure. */
export function readFigure(f: Figure): Omit<CircuitReadback, "ok" | "error"> {
  const g = (p: Pt): [number, number] => [Math.round((p.x / f.unit) * 100) / 100, Math.round((p.y / f.unit) * 100) / 100];
  const read = readNets(f.drawn), name = namer(f), solid = f.parts.filter((p) => p.kind !== "wire" && p.kind !== "open");
  // The node a drawn net stands for is the one its terminals are meant to be on; the checker proved they agree.
  const canon = shorted(f.parts.map((p) => ({ kind: p.kind, terms: p.terminals })));
  const nodeOf = new Map<number, string>();
  for (const t of f.drawn.terminals) { const k = read.netOf.get(`${t.part}.${t.terminal}`)!; if (!nodeOf.has(k)) nodeOf.set(k, t.node); }
  const parts = f.parts.map((p): CircuitReadbackPart => {
    const c = p.c, axis = p.axis, two = p.family === "two";
    const orientation = !axis || p.family === "multi" ? "upright" : Math.abs(axis.x) > 0.99 ? "horizontal" : Math.abs(axis.y) > 0.99 ? "vertical" : "slanted";
    const out: CircuitReadbackPart = { id: p.id, kind: p.kind, label: p.lines.join(", "), at: g(c), orientation, terminals: Object.fromEntries(p.terminals.map((t) => [t.name, { node: nodeOf.get(read.netOf.get(`${p.id}.${t.name}`)!) ?? canon(t.node), side: sideOf(p.kind === "wire" && axis ? { x: t.at.x + axis.x * (t.name === "to" ? 9 : -9), y: t.at.y + axis.y * (t.name === "to" ? 9 : -9) } : t.at, p.family === "multi" ? mid(p.box) : c), at: g(t.at) }])), neighbours: p.kind === "wire" || p.kind === "open" ? {} : neighbours(p, solid) };
    if (p.plus && p.minus) out.polarity = `+ at the ${sideOf(p.plus, p.minus)}`;
    if (p.arrow) out.arrow = `points ${heading({ x: p.arrow.to.x - p.arrow.from.x, y: p.arrow.to.y - p.arrow.from.y })}`;
    const v = f.voltages.find((q) => q.of === p.id);
    if (v) out.voltage = { label: v.label, plus: sideOf(v.plus, v.minus), minus: sideOf(v.minus, v.plus) };
    const i = f.currents.filter((q) => q.of === p.id);
    if (i.length) out.currents = i.map((q) => ({ label: q.label, direction: heading(q.d), ...(q.terminal && !two ? { at: q.terminal } : { at: sideOf(q.at, c) }) }));
    return out;
  });
  // Reading order: rows from the top, each from the left.
  const row = (p: CircuitReadbackPart) => Math.round(p.at[1] * 2) / 2;
  parts.sort((a, b) => row(a) - row(b) || a.at[0] - b.at[0]);
  const rank = new Map(parts.map((p, i) => [p.id, i]));
  const nodes = read.nets.filter((n) => n.terminals.length).map((n) => {
    const split = (k: string): [string, string] => [k.slice(0, k.lastIndexOf(".")), k.slice(k.lastIndexOf(".") + 1)];
    const connects = n.terminals.slice().sort((a, b) => rank.get(split(a)[0])! - rank.get(split(b)[0])!);
    const on = (p: Pt) => n.pieces.some((s) => { const l = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y), d = Math.abs((p.x - s.a.x) * (s.b.y - s.a.y) - (p.y - s.a.y) * (s.b.x - s.a.x)) / (l || 1); return d < 0.8 && Math.hypot(p.x - s.a.x, p.y - s.a.y) + Math.hypot(p.x - s.b.x, p.y - s.b.y) < l + 1; });
    return { node: nodeOf.get(read.netOf.get(n.terminals[0])!)!, connects, dots: f.dots.filter(on).map(g) };
  });
  const crossings = read.crossings.map((c) => ({ at: g(c.at), nodes: [nodeOf.get(c.nets[0]) ?? "?", nodeOf.get(c.nets[1]) ?? "?"] as [string, string] })).filter((c) => c.nodes[0] !== c.nodes[1]);
  const marks = [
    ...f.voltages.filter((v) => !v.of).map((v) => `voltage ${v.label}: + at the ${sideOf(v.plus, v.minus)}, − at the ${sideOf(v.minus, v.plus)}, near ${JSON.stringify(g({ x: (v.plus.x + v.minus.x) / 2, y: (v.plus.y + v.minus.y) / 2 }))}`),
    ...f.currents.filter((q) => !q.of).map((q) => `current ${q.label} points ${heading(q.d)} on the wire at ${JSON.stringify(g(q.at))}`),
    ...f.meshes.map((m) => `mesh current ${m.label} runs ${m.cw ? "clockwise" : "counterclockwise"} around ${JSON.stringify(g(m.at))}`),
    ...f.labels.filter((l) => l.role === "box" || l.role === "note").map((l) => `${l.role === "box" ? "box labelled" : "text"} "${l.lines.join(" ")}" at ${JSON.stringify(g(mid(l.box)))}`),
  ];
  const lines: string[] = ["PARTS, top row first, each row from the left (positions are [x, y], y down):"];
  for (const p of parts) {
    if (p.kind === "wire") { lines.push(`- plain wire ${p.id} joins its two ends, node ${Object.values(p.terminals)[0].node}`); continue; }
    const t = Object.entries(p.terminals), kind = PLAIN[p.kind] ?? p.kind.replace(/-/g, " "), n = p.neighbours, one = f.parts.find((q) => q.id === p.id)!.family === "one";
    const facts = [
      one ? `on node ${t[0][1].node}` : t.map(([k, v]) => (k === "from" || k === "to" ? `${v.side} end on node ${v.node}` : `${k} (${v.side}) on node ${v.node}`)).join(", "),
      p.polarity, p.arrow && !one ? `arrow ${p.arrow}` : undefined,
      p.voltage && `voltage ${p.voltage.label} with + at the ${p.voltage.plus}`,
      ...(p.currents ?? []).map((q) => `current ${q.label} points ${q.direction} at its ${q.at}${f.parts.find((x) => x.id === p.id)!.family === "multi" ? " lead" : " end"}`),
    ].filter(Boolean);
    const near4 = (["left", "right", "above", "below"] as const).filter((s) => n[s]).map((s) => `${s}: ${name(n[s]!)}`);
    const text = p.label.replace(/\$/g, ""), title = name(p.id);
    lines.push(`- ${title}${text && text !== title ? ` "${text}"` : ""}: ${kind} at ${JSON.stringify(p.at)}${one || p.orientation === "upright" ? "" : `, ${p.orientation}`}; ${facts.join("; ")}${near4.length ? ` | neighbours ${near4.join(", ")}` : ""}`);
  }
  lines.push("NODES, as the drawn wires and dots connect them:");
  const sideWord = (k: string) => { const id = k.slice(0, k.lastIndexOf(".")), t = k.slice(k.lastIndexOf(".") + 1), p = parts.find((q) => q.id === id)!, part = f.parts.find((q) => q.id === id)!; return part.family === "one" ? name(id) : part.family === "two" ? `${name(id)} ${p.terminals[t].side}` : `${name(id)}.${t}`; };
  for (const n of nodes) lines.push(`- node ${n.node}: ${n.connects.map(sideWord).join(", ")}${n.dots.length ? ` (${n.dots.length} dot${n.dots.length > 1 ? "s" : ""})` : ""}`);
  if (crossings.length) { lines.push("WIRES THAT CROSS WITHOUT CONNECTING:"); for (const c of crossings) lines.push(`- node ${c.nodes[0]} over node ${c.nodes[1]} at ${JSON.stringify(c.at)}`); }
  if (marks.length) { lines.push("MARKS:"); for (const m of marks) lines.push(`- ${m}`); }
  if (f.warnings.length) { lines.push("WARNINGS:"); for (const w of f.warnings) lines.push(`- ${w.message}`); }
  return { text: lines.join("\n"), parts, nodes, crossings, marks, warnings: f.warnings };
}

/**
 * Draws the netlist and says what the drawing shows. It never throws: when the figure cannot be drawn, or not with
 * the positions given, `ok` is false and `error` says what to change.
 */
export function circuitReadback(spec: CircuitSpec): CircuitReadback {
  try {
    const l = layoutCircuit(spec), moved = l.warnings?.find((w) => w.code === "W_REARRANGED"), facts = readFigure(l.figure!);
    if (!moved) return { ok: true, ...facts };
    return { ok: false, error: { code: "E_POSITION", message: moved.message, parts: moved.parts ?? [] }, ...facts, text: `NOT DRAWN AS WRITTEN: ${moved.message}` };
  } catch (e) {
    const err = { code: e instanceof CircuitError ? e.code : "E_INPUT", message: (e as Error).message, parts: e instanceof CircuitError ? e.parts : [] };
    return { ok: false, error: err, text: `NOT DRAWN: ${err.message}`, parts: [], nodes: [], crossings: [], marks: [], warnings: [] };
  }
}

type GridBox = { x0: number; y0: number; x1: number; y1: number };
export interface CircuitPlacement {
  /** `world` is in grid units with y DOWN, like `layout` and `at`. */
  canvas: { width: number; height: number; pxPerWorldUnit: number; world: { xMin: number; xMax: number; yMin: number; yMax: number }; yDown: true };
  parts: Record<string, { type: string; box: GridBox; px: GridBox; anchors: Record<string, [number, number]> }>;
  /** The drawn wires by node: corner points of every straight piece. */
  wires: Record<string, [number, number][][]>;
  labels: { of?: string; text: string; px: GridBox; position: [number, number] }[];
  /** The largest empty areas, biggest first. */
  free: GridBox[];
  warnings: CircuitWarning[];
}
/** Where everything landed, in the shape of the toolkit's placement map (docs/toolkit/engine.md). Throws as renderCircuit does. */
export function circuitPlacement(spec: CircuitSpec): CircuitPlacement {
  const l = layoutCircuit(spec), f = l.figure!, U = f.unit, v = f.view, r = (n: number, d = 100) => Math.round(n * d) / d;
  const world = (b: Box): GridBox => ({ x0: r(b.x / U), y0: r(b.y / U), x1: r((b.x + b.w) / U), y1: r((b.y + b.h) / U) }), px = (b: Box): GridBox => ({ x0: r(b.x - v.x, 10), y0: r(b.y - v.y, 10), x1: r(b.x + b.w - v.x, 10), y1: r(b.y + b.h - v.y, 10) }), pt = (p: Pt): [number, number] => [r(p.x / U), r(p.y / U)];
  const read = readNets(f.drawn), wires: CircuitPlacement["wires"] = {};
  for (const n of read.nets) { const t = f.drawn.terminals.find((q) => `${q.part}.${q.terminal}` === n.terminals[0]); if (t) wires[t.node] = n.pieces.map((s) => [pt(s.a), pt(s.b)]); }
  // Empty areas: grow from a coarse grid of cells no ink touches.
  const N = 24, cw = v.w / N, ch = v.h / N, ink: Box[] = [...f.labels.map((q) => q.box), ...f.parts.map((p) => p.box), ...f.segments.map((s) => ({ x: Math.min(s.a.x, s.b.x) - 1, y: Math.min(s.a.y, s.b.y) - 1, w: Math.abs(s.a.x - s.b.x) + 2, h: Math.abs(s.a.y - s.b.y) + 2 }))];
  const open = Array.from({ length: N }, (_, j) => Array.from({ length: N }, (_, i) => !ink.some((b) => near(b, { x: v.x + i * cw, y: v.y + j * ch, w: cw, h: ch }, 3)))), free: Box[] = [];
  for (let k = 0; k < 5; k++) {
    let best = { a: 0, i: 0, j: 0, w: 0, h: 0 };
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { let w = N - i; for (let h = 1; j + h <= N && w > 0; h++) { let run = 0; while (run < w && open[j + h - 1][i + run]) run++; w = run; const a = w * cw * h * ch; if (w >= 2 && h >= 2 && a > best.a) best = { a, i, j, w, h }; } }
    if (!best.a) break;
    free.push({ x: v.x + best.i * cw, y: v.y + best.j * ch, w: best.w * cw, h: best.h * ch });
    for (let j = best.j; j < best.j + best.h; j++) for (let i = best.i; i < best.i + best.w; i++) open[j][i] = false;
  }
  return {
    canvas: { width: l.width, height: l.height, pxPerWorldUnit: r(U), world: { xMin: r(v.x / U), xMax: r((v.x + v.w) / U), yMin: r(v.y / U), yMax: r((v.y + v.h) / U) }, yDown: true },
    parts: Object.fromEntries(f.parts.map((p) => [p.id, { type: p.kind, box: world(p.box), px: px(p.box), anchors: { center: pt(p.c), ...Object.fromEntries(p.terminals.map((t) => [t.name, pt(t.at)])) } }])),
    wires, labels: f.labels.filter((q) => q.lines.length).map((q) => ({ of: q.of, text: q.lines.join("\n"), px: px(q.box), position: pt(mid(q.box)) })),
    free: free.map(world), warnings: f.warnings,
  };
}
