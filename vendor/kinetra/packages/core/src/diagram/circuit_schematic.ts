/**
 * Circuit schematics for analog electrical circuits, drawn the way a textbook draws them: every wire runs
 * horizontally or vertically, junctions carry dots, sources show upright polarity, and every label is placed
 * clear of wires, symbols and other labels.
 *
 * Two entry points:
 * - `renderCircuit` takes a netlist (elements between named nodes) and lays the whole figure out itself:
 *   ground rail at the bottom, nodes along a top rail, shunt elements hanging between them, series elements on
 *   the rail and longer connections arched over it. This is the preferred way to draw a circuit.
 *   With a `layout` (where each node sits in the source figure) the figure is drawn with that arrangement instead,
 *   slanted branches included, and circuits too interconnected for one rail are arranged on a grid (circuit_grid.ts).
 * - `renderSchematic` takes components placed in world coordinates and wires between their pins. Wires given
 *   without right-angle corners are routed orthogonally around the symbols.
 */

import { createArtifact, withRendering } from "../artifacts.js";
import { sceneTransform, validateScene2D } from "./scene2d.js";
import { netlistGround } from "../circuit/circuit.js";
import { classify, drawFigure, readElements, shorted, symbolFacts } from "./circuit_figure.js";
import type { ArrowMark, Figure, Mark, PlacedPart } from "./circuit_figure.js";
import { autoPlace } from "./circuit_place.js";
import { compareWithNetlist, readNets } from "./circuit_check.js";
import type { DrawnFigure } from "./circuit_check.js";
import { connect, lanes, straighten, trimLoose } from "./circuit_route.js";
import type { Component as RoutePiece } from "./circuit_route.js";
import { CircuitError } from "./circuit_spec.js";
import type { CircuitElement as AnyElement, CircuitSpec, CircuitWarning } from "./circuit_spec.js";
import {
  CLEAR, INK, FONT, LINE_H, SIZE, acrossUp, aroundSymbol, blockSize, bodyBoxes, bodyEnds, boxSegDistance, dotSvg, drawSymbol, groundSymbol, isSlanted, joints, keepNear, labelLines, ASTRAY,
  leadArrow, near, num, openEnds, place, richText, collision, segBox, symbolKind, terminalSvg, textBlock, textWidth, wirePath,
} from "./schematic_kit.js";
import { autoGrid, routeGrid } from "./circuit_grid.js";
import { routeWires } from "./wire_router.js";
import { finishText } from "../toolkit/formula.js";
import type { Grid, GridElement, GridLayout, XY } from "./circuit_grid.js";
import { EXTRA_KINDS, EXTRA_SIZE } from "./circuit_symbols.js";
import type { ExtraKind } from "./circuit_symbols.js";
import type { Box, Candidate, Pt, Scene, Seg, SymbolKind } from "./schematic_kit.js";

export { CircuitError } from "./circuit_spec.js";
export type { BoxPin, CircuitElement, CircuitSpec, CircuitWarning, GridPoint, Heading, PointRef, Side } from "./circuit_spec.js";
/** An element drawn by the netlist layouts of this file: two terminals, named by `from` and `to`. */
type CircuitElement = AnyElement & { from: string; to: string };

export type ComponentKind = SymbolKind | "ground";

export interface Component {
  id: string;
  kind: ComponentKind;
  label?: string;
  /** Value (ohms, farads, henries, volts, amps) for display. */
  value?: number;
  /** Unit symbol. */
  unit?: string;
  /** Center position in world coordinates. */
  position: { x: number; y: number };
  /** Rotation in degrees. Defaults to 0 (horizontal). */
  rotationDeg?: number;
  /** Only for switches; omitted means open. */
  closed?: boolean;
  /**
   * Two pin offsets relative to the centre, in local coordinates.
   * Defaults to the standard horizontal pair for the component kind.
   */
  pins?: [{ x: number; y: number }, { x: number; y: number }];
}

export interface Wire {
  /** Optional explicit routing points in world coordinates. Crossings without a dot are not connections. */
  via?: { x: number; y: number }[];
  from: { componentId: string; pin: 0 | 1 };
  to: { componentId: string; pin: 0 | 1 } | { point: { x: number; y: number } };
}

export interface Schematic {
  components: Component[];
  wires: Wire[];
  world: { xMin: number; xMax: number; yMin: number; yMax: number };
  width: number; height: number;
  title?: string;
}

/** Pin offsets in world units for components placed without explicit pins. */
const WORLD_PIN: Record<ComponentKind, number> = {
  resistor: 0.3, "variable-resistor": 0.3, capacitor: 0.15, inductor: 0.36, "voltage-source": 0.18, "current-source": 0.18, "ac-source": 0.18,
  "dependent-voltage-source": 0.19, "dependent-current-source": 0.19, battery: 0.15, switch: 0.2, diode: 0.12, led: 0.12,
  lamp: 0.18, ammeter: 0.18, voltmeter: 0.18, wire: 0.3, ground: 0,
  ...(Object.fromEntries(EXTRA_KINDS.map((k) => [k, Math.max(0.12, EXTRA_SIZE[k].half / 90)])) as Record<ExtraKind, number>),
};

const kindOf = (kind: string): ComponentKind => (String(kind).toLowerCase() === "ground" ? "ground" : symbolKind(kind));

export function validateSchematic(s: Schematic): void {
  validateScene2D({ ...s, shapes: [] });
  if (!Array.isArray(s.components) || s.components.length === 0) throw new Error("Schematic: needs at least one component");
  if (!Array.isArray(s.wires)) throw new Error("Schematic: wires must be a list");
  const ids = new Set<string>();
  for (const c of s.components) {
    if (![c.position?.x, c.position?.y, c.rotationDeg ?? 0, ...(c.pins ?? []).flatMap((p) => [p.x, p.y])].every(Number.isFinite)) throw new Error("Schematic: component geometry must be finite");
    try { kindOf(c.kind); } catch (e) { throw new Error(`Schematic: ${(e as Error).message}`); }
    if (ids.has(c.id)) throw new Error(`Schematic: duplicate component id ${c.id}`);
    ids.add(c.id);
  }
  for (const w of s.wires) {
    if (![0, 1].includes(w.from.pin) || ("componentId" in w.to && ![0, 1].includes(w.to.pin))) throw new Error("Schematic: pin must be 0 or 1");
    if ((w.via ?? []).some((p) => ![p.x, p.y].every(Number.isFinite)) || ("point" in w.to && ![w.to.point.x, w.to.point.y].every(Number.isFinite))) throw new Error("Schematic: wire coordinates must be finite");
    if (!ids.has(w.from.componentId)) throw new Error(`Schematic: wire references unknown component ${w.from.componentId}`);
    if ("componentId" in w.to && !ids.has(w.to.componentId)) throw new Error(`Schematic: wire references unknown component ${w.to.componentId}`);
  }
}

// --- Shared drawing ------------------------------------------------------------

export type CircuitLayout = {
  svg: string;
  width: number;
  height: number;
  /** Every wire and lead: horizontal or vertical, except branches a grid arrangement slants. */
  segments: Seg[];
  /** Symbol bodies (and the ground symbol). */
  bodies: Box[];
  /** Every placed text block, with its lines. */
  labels: { box: Box; lines: string[] }[];
  dots: Pt[];
  /** Where each element's two terminals are drawn (pin 0 / `from` first). */
  pins: { id: string; at: [Pt, Pt] }[];
  /** What was drawn where, for the checker and the readback. Absent for placed schematics. */
  figure?: Figure;
  /** Labels that stand nearer to another part than to their own. */
  astray?: number;
  /** What the author should know, such as a label without a clear place. */
  warnings?: CircuitWarning[];
};

const unit = (a: Pt, b: Pt): Pt => { const d = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: (b.x - a.x) / d, y: (b.y - a.y) / d }; };
const key = (p: Pt) => `${Math.round(p.x * 2)},${Math.round(p.y * 2)}`;
/** Joins consecutive collinear pieces and drops zero-length ones. */
function tidy(segments: Seg[]) {
  const out: Seg[] = [];
  for (const s of segments) {
    if (Math.hypot(s.a.x - s.b.x, s.a.y - s.b.y) < 0.5) continue;
    const last = out[out.length - 1];
    if (last && key(last.b) === key(s.a) && ((last.a.x === last.b.x && s.a.x === s.b.x && last.a.x === s.a.x) || (last.a.y === last.b.y && s.a.y === s.b.y && last.a.y === s.a.y))) {
      const d1 = unit(last.a, last.b), d2 = unit(s.a, s.b);
      if (d1.x * d2.x + d1.y * d2.y > 0) { last.b = s.b; continue; }
    }
    out.push({ a: { ...s.a }, b: { ...s.b } });
  }
  return out;
}

function labelsClear({ labels, bodies, segments, astray }: CircuitLayout) {
  if (astray) return false;
  const gap = CLEAR - 0.01;
  return labels.every(({ box }, i) =>
    segments.every(s => boxSegDistance(box, s) >= gap) &&
    bodies.every(b => !near(box, b, gap)) &&
    labels.slice(0, i).every(l => !near(box, l.box, gap)));
}

/** Writes the finished figure: wires, symbols, dots, then labels; the frame grows to hold anything placed outside it. */
function finish(frame: Box, title: string | undefined, parts: { segments: Seg[]; symbols: string; bodies: Box[]; labels: { box: Box; lines: string[]; anchor: "start" | "middle" | "end" }[]; extra: string; dots: Pt[]; pins: CircuitLayout["pins"] }, fit: boolean): CircuitLayout {
  const all = [...parts.labels.map((l) => l.box), ...parts.bodies, ...parts.segments.map(segBox)];
  let x0 = frame.x, y0 = frame.y, x1 = frame.x + frame.w, y1 = frame.y + frame.h;
  if (fit && all.length) {
    x0 = Math.min(...all.map((b) => b.x)) - 18; y0 = Math.min(...all.map((b) => b.y)) - 18;
    x1 = Math.max(...all.map((b) => b.x + b.w)) + 18; y1 = Math.max(...all.map((b) => b.y + b.h)) + 18;
  } else {
    for (const b of all) { x0 = Math.min(x0, b.x - 10); y0 = Math.min(y0, b.y - 10); x1 = Math.max(x1, b.x + b.w + 10); y1 = Math.max(y1, b.y + b.h + 10); }
  }
  let head = "";
  if (title) {
    const tw = textWidth(title, 15);
    x0 = Math.min(x0, (x0 + x1) / 2 - tw / 2 - 12); x1 = Math.max(x1, (x0 + x1) / 2 + tw / 2 + 12);
    if (fit) y0 -= 30;
    head = richText((x0 + x1) / 2, y0 + 22, title, "middle", 15).replace('font-size="15"', 'font-size="15" font-weight="600"');
  }
  const w = Math.ceil(x1 - x0), h = Math.ceil(y1 - y0);
  const body = head + wirePath(parts.segments) + parts.symbols + parts.extra + parts.dots.map(dotSvg).join("") + openEnds(parts.segments, parts.bodies).map(terminalSvg).join("") + parts.labels.map((l) => textBlock(l.box, l.lines, l.anchor)).join("");
  const svg = `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="${num(x0)} ${num(y0)} ${w} ${h}" width="${w}" height="${h}">\n<rect x="${num(x0)}" y="${num(y0)}" width="${w}" height="${h}" fill="#fff"/>\n${body}\n</svg>`;
  return { svg: finishText(svg), width: w, height: h, segments: parts.segments, bodies: parts.bodies, labels: parts.labels.map(({ box, lines }) => ({ box, lines })), dots: parts.dots, pins: parts.pins };
}

/** "+ v −" beside a symbol (+ at the pin-0 end), on the side the placer finds clear. */
function voltageCandidates(c: Pt, e: Pt, t: number, half: number, label: string, prefer: 1 | -1): (Candidate & { plus: Pt; minus: Pt; text: Box })[] {
  const lw = textWidth(label), out: (Candidate & { plus: Pt; minus: Pt; text: Box })[] = [];
  if (isSlanted(e)) {
    const u = Math.max(half, lw / 2 + 14);
    for (const side of [prefer, -prefer] as (1 | -1)[]) for (const [k, step] of [0, 10, 22].entries()) {
      const n = acrossUp(e, side), d = t + CLEAR + step + (Math.abs(n.x) * lw + Math.abs(n.y) * LINE_H) / 2;
      const at = (s: number): Pt => ({ x: c.x + n.x * d + e.x * s, y: c.y + n.y * d + e.y * s });
      const text = { x: at(0).x - lw / 2, y: at(0).y - LINE_H / 2, w: lw, h: LINE_H };
      out.push({ box: text, anchor: "middle", cost: (side === prefer ? 0 : 6) + k * 4, plus: at(-u), minus: at(u), text });
    }
    return out;
  }
  const horizontal = Math.abs(e.x) >= Math.abs(e.y);
  for (const side of [prefer, -prefer]) for (const [k, step] of [0, 10, 22].entries()) {
    if (horizontal) {
      const u = Math.max(half, lw / 2 + 14), y = c.y + side * (t + CLEAR + step + LINE_H / 2);
      const plus = { x: c.x - e.x * u, y }, minus = { x: c.x + e.x * u, y };
      const text = { x: c.x - lw / 2, y: y - LINE_H / 2, w: lw, h: LINE_H };
      out.push({ box: { x: c.x - u - 5, y: y - LINE_H / 2, w: 2 * u + 10, h: LINE_H }, anchor: "middle", cost: (side === prefer ? 0 : 6) + k * 4, plus, minus, text });
    } else {
      const u = Math.max(half, LINE_H / 2 + 12), cx = c.x + side * (t + CLEAR + step + Math.max(5, lw / 2));
      const plus = { x: cx, y: c.y - e.y * u }, minus = { x: cx, y: c.y + e.y * u };
      const text = { x: cx - lw / 2, y: c.y - LINE_H / 2, w: lw, h: LINE_H };
      out.push({ box: { x: cx - Math.max(5, lw / 2), y: c.y - u - 5, w: Math.max(10, lw), h: 2 * u + 10 }, anchor: "middle", cost: (side === prefer ? 0 : 6) + k * 4, plus, minus, text });
    }
  }
  return out;
}
const markSvg = (p: Pt, plus: boolean) => `<path d="M${num(p.x - 4)} ${num(p.y)} H${num(p.x + 4)}${plus ? ` M${num(p.x)} ${num(p.y - 4)} V${num(p.y + 4)}` : ""}" stroke="${INK}" stroke-width="1.4" stroke-linecap="round"/>`;

/** Candidates for a label beside a straight lead: either side, stepping outward and sliding along the lead. */
function besideLead(lead: Seg, d: Pt, size: { w: number; h: number }): Candidate[] {
  const out: Candidate[] = [];
  if (isSlanted(d)) {
    for (const [j, slide] of [0, 0.3, -0.3].entries()) for (const side of [1, -1] as const) for (const [k, step] of [0, 8, 18].entries()) {
      const n = acrossUp(d, side), off = 6 + CLEAR + step + (Math.abs(n.x) * size.w + Math.abs(n.y) * size.h) / 2, l = Math.hypot(lead.b.x - lead.a.x, lead.b.y - lead.a.y) * slide;
      out.push({ box: { x: (lead.a.x + lead.b.x) / 2 + d.x * l + n.x * off - size.w / 2, y: (lead.a.y + lead.b.y) / 2 + d.y * l + n.y * off - size.h / 2, w: size.w, h: size.h }, anchor: "middle", cost: k * 4 + j * 3 + (side > 0 ? 0 : 1) });
    }
    return out;
  }
  const horizontal = Math.abs(d.x) >= Math.abs(d.y), length = Math.hypot(lead.b.x - lead.a.x, lead.b.y - lead.a.y);
  for (const [j, slide] of [0, 0.3, -0.3, 0.45, -0.45].entries()) {
    const mid = { x: (lead.a.x + lead.b.x) / 2 + d.x * slide * length, y: (lead.a.y + lead.b.y) / 2 + d.y * slide * length };
    for (const side of [-1, 1]) for (const [k, step] of [0, 8, 18].entries()) {
      const box = horizontal
        ? { x: mid.x - size.w / 2, y: side < 0 ? mid.y - 6 - CLEAR - step - size.h : mid.y + 6 + CLEAR + step, w: size.w, h: size.h }
        : { x: side < 0 ? mid.x - 6 - CLEAR - step - size.w : mid.x + 6 + CLEAR + step, y: mid.y - size.h / 2, w: size.w, h: size.h };
      out.push({ box, anchor: horizontal ? "middle" : side < 0 ? "end" : "start", cost: k * 4 + j * 3 + (side < 0 ? 0 : 1) });
    }
  }
  return out;
}

type Drawn = { id: string; kind: SymbolKind; c: Pt; e: Pt; scale: number; lines: string[]; prefer: 1 | -1; current?: string; voltage?: string; lead?: Seg; closed?: boolean };
type Marks = { voltages: Mark[]; currents: ArrowMark[]; labelOf: (string | undefined)[]; /** Labels that stand nearer to another part. */ astray?: number };

/** Symbols, then labels: main labels first, then voltage marks, then current arrows and their labels. */
function decorate(drawn: Drawn[], scene: Scene, labels: { box: Box; lines: string[]; anchor: "start" | "middle" | "end" }[], marks?: Marks) {
  let symbols = "", extra = "";
  for (const d of drawn) {
    const sym = drawSymbol(d.kind, d.c, d.e, d.scale, { closed: d.closed });
    symbols += `<g data-component="${d.id.replace(/[&<>"']/g, "")}">${sym.svg}</g>`;
  }
  const arrows: { d: Drawn; box: Box }[] = [];
  for (const d of drawn) if (d.current && d.lead) {
    const mid = { x: (d.lead.a.x + d.lead.b.x) / 2, y: (d.lead.a.y + d.lead.b.y) / 2 };
    const a = leadArrow(mid, d.e);
    extra += a.svg; scene.boxes.push(a.box); arrows.push({ d, box: a.box }); marks?.currents.push({ of: d.id, label: d.current, at: mid, d: d.e });
  }
  // Each step places one kind of label. A later kind can find its only room taken, so when the usual order leaves a
  // clash the other orders are tried and the one with the least collision wins.
  type Placed = { labels: typeof labels; marks: string; clash: number; astray: number; found: Marks };
  const steps: Record<"name" | "voltage" | "current", (out: Placed) => void> = {
    name: out => { for (const d of drawn) if (d.lines.length) {
      const { thick, half } = SIZE[d.kind];
      const own = bodyBoxes(d.kind, d.c, d.e, d.scale), others = drawn.filter((o) => o !== d && o.kind !== "wire").flatMap((o) => bodyBoxes(o.kind, o.c, o.e, o.scale));
      const best = settle(keepNear(aroundSymbol(d.c, d.e, Math.max(thick * d.scale, 3), half * d.scale, blockSize(d.lines), d.prefer), own, others, scene.segments), out);
      if (best.cost >= ASTRAY) { out.clash += ASTRAY; out.astray++; }
      out.found.labelOf[labels.length + out.labels.length] = d.id;
      out.labels.push({ box: best.box, lines: d.lines, anchor: best.anchor });
    } },
    voltage: out => { for (const d of drawn) if (d.voltage) {
      const { thick, half } = SIZE[d.kind];
      const own = bodyBoxes(d.kind, d.c, d.e, d.scale), others = drawn.filter((o) => o !== d && o.kind !== "wire").flatMap((o) => bodyBoxes(o.kind, o.c, o.e, o.scale));
      const best = settle(keepNear(voltageCandidates(d.c, d.e, Math.max(thick * d.scale, 3), half * d.scale, d.voltage, (-d.prefer) as 1 | -1), own, others, scene.segments), out) as ReturnType<typeof voltageCandidates>[number];
      if (best.cost >= ASTRAY) { out.clash += ASTRAY; out.astray++; }
      out.found.voltages.push({ of: d.id, label: d.voltage, plus: best.plus, minus: best.minus });
      out.marks += markSvg(best.plus, true) + markSvg(best.minus, false);
      out.labels.push({ box: best.text, lines: [d.voltage], anchor: "middle" });
    } },
    current: out => { for (const { d } of arrows) {
      const best = settle(besideLead(d.lead!, d.e, blockSize([d.current!])), out);
      out.labels.push({ box: best.box, lines: [d.current!], anchor: best.anchor });
    } },
  };
  const settle = (cands: Candidate[], out: Placed) => {
    const before = [...scene.labels], best = place(cands, scene);
    out.clash += collision(best.box, { ...scene, labels: before });
    return best;
  };
  const start = [...scene.labels];
  let best: Placed | undefined, taken = start;
  for (const order of [["name", "voltage", "current"], ["name", "current", "voltage"], ["current", "name", "voltage"]] as const) {
    scene.labels = [...start];
    const out: Placed = { labels: [], marks: "", clash: 0, astray: 0, found: { voltages: [], currents: [], labelOf: [] } };
    for (const k of order) steps[k](out);
    if (!best || out.clash < best.clash) { best = out; taken = scene.labels; }
    if (best.clash === 0) break;
  }
  scene.labels = taken;
  if (marks) { marks.voltages.push(...best!.found.voltages); best!.found.labelOf.forEach((id, i) => { marks.labelOf[i] = id; }); }
  labels.push(...best!.labels);
  extra += best!.marks;
  if (marks) marks.astray = best!.astray;
  return { symbols, extra };
}

// --- Netlist layout -------------------------------------------------------------

/** The node order along the rail with the shortest connections and fewest crossings (exhaustive up to 8 nodes). */
function bestOrder(nodes: string[], pairs: [string, string][]): string[] {
  const cost = (order: string[]) => {
    const pos = new Map(order.map((n, i) => [n, i]));
    const spans = pairs.map(([a, b]) => [Math.min(pos.get(a)!, pos.get(b)!), Math.max(pos.get(a)!, pos.get(b)!)]);
    let c = 0;
    for (const [lo, hi] of spans) c += (hi - lo - 1) * 3;
    for (let i = 0; i < spans.length; i++) for (let j = 0; j < spans.length; j++) {
      const [a, b] = spans[i], [p, q] = spans[j];
      if (a < p && p < b && b < q) c += 12;
    }
    return c;
  };
  if (nodes.length <= 1) return nodes;
  if (nodes.length <= 8) {
    let best = nodes, score = cost(nodes);
    const permute = (rest: string[], acc: string[]) => {
      if (!rest.length) { const s = cost(acc); if (s < score) { score = s; best = acc.slice(); } return; }
      for (let i = 0; i < rest.length; i++) { acc.push(rest[i]); permute([...rest.slice(0, i), ...rest.slice(i + 1)], acc); acc.pop(); }
    };
    permute(nodes, []);
    return best;
  }
  let order = nodes.slice(), score = cost(order), improved = true;
  while (improved) {
    improved = false;
    for (let i = 0; i < order.length; i++) for (let j = i + 1; j < order.length; j++) {
      const next = order.slice(); [next[i], next[j]] = [next[j], next[i]];
      const s = cost(next);
      if (s < score) { order = next; score = s; improved = true; }
    }
  }
  return order;
}

/** [[x, y], …] in grid units; numbers written as strings are read too. */
function readPoints(v: unknown, where: string): XY[] | undefined {
  if (v === undefined || v === null) return undefined;
  const coordinate = (n: unknown) => (typeof n === "number" || (typeof n === "string" && n.trim() !== "") ? Number(n) : NaN);
  if (!Array.isArray(v)) throw new Error(`Circuit: ${where} must be a list of [x, y] positions`);
  const out = v.map((p): XY => {
    const at: XY = Array.isArray(p) && p.length === 2 ? [coordinate(p[0]), coordinate(p[1])] : [NaN, NaN];
    if (!at.every(Number.isFinite)) throw new Error(`Circuit: ${where} must be [x, y] numbers`);
    return at;
  });
  return out.length ? out : undefined;
}
function readLayout(layout: unknown, names: string[]): GridLayout {
  if (typeof layout !== "object" || Array.isArray(layout)) throw new Error('Circuit: layout must give every node a position: {"a":[0,0],"b":[1,0]}');
  const given = layout as Record<string, unknown>;
  const missing = names.filter((n) => given[n] === undefined);
  if (missing.length) throw new Error(`Circuit: layout has no position for node ${missing.map((n) => `"${n}"`).join(", ")}`);
  return Object.fromEntries(names.map((n) => {
    const v = given[n], points = readPoints(Array.isArray(v) && Array.isArray(v[0]) ? v : [v], `layout of node "${n}"`);
    if (!points) throw new Error(`Circuit: layout of node "${n}" must be [x, y]`);
    return [n, points];
  }));
}

const addDots = (dots: Pt[], nodes: Map<string, Pt[]>) => {
  for (const p of [...nodes.values()].flat()) if (!dots.some((d) => key(d) === key(p))) dots.push(p);
};

/** Node names beside their nodes, wherever there is clear space. */
function labelNodes(spec: CircuitSpec, nodes: Map<string, Pt[]>, scene: Scene, labels: { box: Box; lines: string[]; anchor: "start" | "middle" | "end" }[]) {
  if (!spec.nodeLabels) return;
  for (const [n, at] of nodes) {
    const label = spec.nodeLabels === true ? n : spec.nodeLabels[n];
    if (label === undefined || label === "") continue;
    const size = blockSize([String(label)]), out: Candidate[] = [];
    for (const [i, p] of at.entries()) for (const [k, r] of [10, 18, 28].entries()) for (const [j, [dx, dy]] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [-1, 0], [1, 0], [0, -1], [0, 1]].entries())
      out.push({ box: { x: p.x + dx * (r + size.w / 2) - size.w / 2, y: p.y + dy * (r + size.h / 2) - size.h / 2, w: size.w, h: size.h }, anchor: "middle", cost: i * 5 + k * 8 + j });
    labels.push({ box: place(out, scene).box, lines: [String(label)], anchor: "middle" });
  }
}

/** Draws a circuit whose nodes and routes are placed. */
function drawGrid(spec: CircuitSpec, els: (CircuitElement & { kind: SymbolKind; id: string; lines: string[] })[], grid: Grid, ground: string, earth: boolean): CircuitLayout {
  const segments: Seg[] = grid.rails.map((r) => ({ a: r.a, b: r.b })), drawn: Drawn[] = [], bodies: Box[] = [], pins: CircuitLayout["pins"] = [];
  // Places on the ground node's own wires where the earth symbol may hang.
  const earthAt: Pt[] = [...grid.nodes.get(ground)!];
  const hang = (s: Seg) => { if (Math.abs(s.a.y - s.b.y) < 0.5 && Math.abs(s.a.x - s.b.x) > 24) earthAt.push({ x: (s.a.x + s.b.x) / 2, y: s.a.y }); };
  for (const r of grid.rails) if (r.net === ground) hang(r);
  const corners = [...grid.nodes.values()].flat();
  for (const [i, r] of grid.routes.entries()) {
    const e = els[i], p = r.points;
    // Labels of a slanted branch on the figure's edge sit outside it.
    const up = acrossUp(r.e, 1), sides = corners.map((q) => (q.x - r.c.x) * up.x + (q.y - r.c.y) * up.y);
    const prefer = isSlanted(r.e) && sides.every((s) => s > -1) ? -1 : 1;
    const [s0, s1] = bodyEnds(e.kind, r.c, r.e, r.scale);
    const lead = { a: p[r.leg], b: s0 }, tail = { a: s1, b: p[r.leg + 1] };
    const before: Seg[] = [], after: Seg[] = [];
    for (let k = 0; k < r.leg; k++) before.push({ a: p[k], b: p[k + 1] });
    before.push(lead);
    after.push(tail);
    for (let k = r.leg + 1; k < p.length - 1; k++) after.push({ a: p[k], b: p[k + 1] });
    segments.push(...before, ...after);
    if (e.from === ground) before.forEach(hang);
    if (e.to === ground) after.forEach(hang);
    pins.push({ id: e.id, at: [p[0], p[p.length - 1]] });
    if (e.kind !== "wire") bodies.push(...bodyBoxes(e.kind, r.c, r.e, r.scale));
    drawn.push({ id: e.id, kind: e.kind, c: r.c, e: r.e, scale: r.scale, lines: e.lines, prefer, current: e.current, voltage: e.voltage, lead: e.currentAt === "to" ? tail : lead, closed: e.closed });
  }
  const wires = tidy(segments);
  const dots = joints(wires, [...[...grid.nodes.values()].flat(), ...pins.flatMap((p) => p.at)]);
  if (spec.dots === "all") addDots(dots, grid.nodes);
  // Mark intermediate test terminals without marking the corners of the loop.
  if (spec.dots === "taps") addDots(dots, new Map([...grid.nodes].map(([n, ps]) => [n, ps.slice(1, -1)])));
  let extraSvg = "", earthPoint: Pt | undefined;
  if (earth) {
    const crowd = (p: Pt) => { const b = { x: p.x - 13, y: p.y + 5, w: 26, h: 19 }; return wires.filter((s) => boxSegDistance(b, s) < 3).length + bodies.filter((o) => near(b, o, 4)).length; };
    const at = earthAt.map((p, i) => ({ p, s: crowd(p) * 100 + i * 0.1 - p.y * 0.01 })).reduce((a, b) => (b.s < a.s ? b : a)).p;
    const g = groundSymbol(at); earthPoint = at;
    extraSvg = g.svg; bodies.push(g.box);
  }
  const scene: Scene = { segments: wires, boxes: bodies.slice(), labels: [], frame: { x: -1e5, y: -1e5, w: 2e5, h: 2e5 } };
  const labels: { box: Box; lines: string[]; anchor: "start" | "middle" | "end" }[] = [];
  const marks: Marks = { voltages: [], currents: [], labelOf: [] };
  const { symbols, extra } = decorate(drawn, scene, labels, marks);
  labelNodes(spec, grid.nodes, scene, labels);
  const done = finish({ x: 0, y: 0, w: 0, h: 0 }, spec.title, { segments: wires, symbols, bodies, labels, extra: extraSvg + extra, dots, pins }, true);
  return describe(done, els, drawn, marks, grid.nodes, ground, earthPoint, grid.unit ?? 100);
}

/** The facts of a finished netlist drawing, and proof that it shows the netlist: a drawing of another circuit is an error. */
function describe(l: CircuitLayout, els: (CircuitElement & { kind: SymbolKind; id: string })[], drawn: Drawn[], marks: Marks, nodes: Map<string, Pt[]>, ground: string, earth: Pt | undefined, unit: number): CircuitLayout {
  const canon = shorted(els);
  const parts: PlacedPart[] = drawn.map((d, i) => {
    // A plain wire has no body: its terminals are the nodes it joins.
    const [a, b] = d.kind === "wire" ? l.pins.find((p) => p.id === d.id)!.at : bodyEnds(d.kind, d.c, d.e, d.scale), boxes = d.kind === "wire" ? [{ x: d.c.x - 2, y: d.c.y - 2, w: 4, h: 4 }] : bodyBoxes(d.kind, d.c, d.e, d.scale);
    const x = Math.min(...boxes.map((q) => q.x)), y = Math.min(...boxes.map((q) => q.y)), e = els[els.findIndex((q) => q.id === d.id)] ?? els[i];
    const part: PlacedPart = { id: d.id, kind: d.kind, family: "two", name: e.label ?? d.id, lines: d.lines, c: d.c, axis: d.e, box: { x, y, w: Math.max(...boxes.map((q) => q.x + q.w)) - x, h: Math.max(...boxes.map((q) => q.y + q.h)) - y },
      terminals: [{ name: "from", node: e.from, at: a, out: { x: -d.e.x || 0, y: -d.e.y || 0 } }, { name: "to", node: e.to, at: b, out: d.e }] };
    symbolFacts(part, d.kind, d.c, d.e);
    return part;
  });
  if (earth) parts.push({ id: "earth", kind: "ground", family: "one", name: "ground", lines: [], c: earth, box: { x: earth.x - 13, y: earth.y, w: 26, h: 24 }, axis: { x: 0, y: 1 }, terminals: [{ name: "pin", node: ground, at: earth, out: null }] });
  const figure: DrawnFigure = {
    segments: l.segments, dots: l.dots, tied: [], terminals: parts.flatMap((p) => p.terminals.map((t) => ({ part: p.id, terminal: t.name, node: canon(t.node), at: t.at }))),
    bodies: drawn.filter((d) => d.kind !== "wire").flatMap((d) => bodyBoxes(d.kind, d.c, d.e, d.scale).map((box) => ({ part: d.id, box }))),
  };
  const read = readNets(figure), wrong = [...compareWithNetlist(figure, read), ...read.doubts.filter((d) => !d.parts.includes("earth"))];
  if (wrong.length) throw new CircuitError(wrong[0].code, `the drawing would not show this netlist: ${wrong.slice(0, 3).map((w) => w.message).join("; ")}`, [...new Set(wrong.flatMap((w) => w.parts))]);
  const vb = l.svg.match(/viewBox="([^"]+)"/)![1].split(" ").map(Number);
  l.figure = { ...l, labels: l.labels.map((q, i) => ({ ...q, of: marks.labelOf[i], role: marks.labelOf[i] ? "label" : undefined })), unit, origin: { x: 0, y: 0 }, parts, nodesAt: nodes, voltages: marks.voltages, currents: marks.currents, meshes: [], crossings: read.crossings.map((c) => c.at), drawn: figure, warnings: [], view: { x: vb[0], y: vb[1], w: vb[2], h: vb[3] } };
  l.warnings = l.figure.warnings;
  l.astray = marks.astray;
  if (!labelsClear(l)) l.warnings.push({ code: "W_CROWDED", message: "a label has no clear place", parts: [] });
  return l;
}

const OLD_KEYS = new Set(["id", "kind", "from", "to", "label", "value", "unit", "current", "currentAt", "via", "at", "voltage", "closed", "control", "gain", "params"]);
const OLD_SPEC = new Set(["title", "elements", "ground", "order", "layout", "dots", "nodeLabels", "earth"]);
/** Whether the netlist asks for something only the placed-parts engine draws. */
function needsPlacedParts(spec: CircuitSpec): boolean {
  const used = (o: object, known: Set<string>) => Object.entries(o).some(([k, v]) => v !== undefined && !known.has(k) && DRAWN_KEYS.has(k));
  if (used(spec, OLD_SPEC)) return true;
  if (spec.layout && typeof spec.layout === "object" && Object.values(spec.layout).some((v) => Array.isArray(v) && (v as unknown[]).some((p) => typeof p === "string" && /^[^.]*[^\d.\s-][^.]*\../.test(p) || (Array.isArray(p) && Array.isArray(p[0]))))) return true;
  if (!spec.layout && spec.elements.some((e) => e?.at !== undefined)) return true;
  return spec.elements.some((e) => {
    if (!e || typeof e !== "object") return false;
    if (used(e, OLD_KEYS) || (e.at !== undefined && !Array.isArray(e.at))) return true;
    const k = String(e.kind).toLowerCase();
    try { return symbolKind(k) === "open"; } catch { return !/^(flux|unknown)/.test(k) && isOther(k); }
  });
}
const DRAWN_KEYS = new Set(["terminals", "node", "direction", "rotate", "mirror", "labelSide", "currentDirection", "currents", "voltagePlus", "voltageSide", "position", "symbols", "top", "variant", "circle", "dots", "pins", "size", "points", "taps", "crossings", "voltages", "meshes", "boxes", "notes"]);
const isOther = (kind: string) => { try { return classify(kind).family !== "two"; } catch { return false; } };

/** A figure drawn by the placed-parts engine, in the shape the callers of this file use. */
function fromFigure(f: Figure): CircuitLayout {
  return { svg: f.svg, width: f.width, height: f.height, segments: f.segments, bodies: f.bodies, labels: f.labels.map(({ box, lines }) => ({ box, lines })), dots: f.dots, pins: f.pins, figure: f, warnings: f.warnings };
}
/** The same netlist with every position written out as it was drawn; `wires` also fixes the course of every wire. */
export function placedNetlist(spec: CircuitSpec, figure: Figure, wires = false): CircuitSpec {
  const U = figure.unit, g = (p: Pt): [number, number] => [Math.round((p.x / U) * 1000) / 1000, Math.round((p.y / U) * 1000) / 1000];
  const way = (e: Pt) => (Math.abs(e.x) > 0.999 ? (e.x > 0 ? "right" : "left") : Math.abs(e.y) > 0.999 ? (e.y > 0 ? "down" : "up") : undefined) as AnyElement["direction"];
  const slanted = new Set<string>();
  const elements = spec.elements.map((e, i): AnyElement => {
    const p = figure.parts.find((q) => q.id === (e.id ?? `E${i + 1}`));
    if (!p || p.kind === "bus" || p.kind === "open") return { ...e };
    const { via: _via, ...rest } = e, direction = p.axis ? way(p.axis) : undefined;
    if (p.axis && !direction) p.terminals.forEach((t) => slanted.add(t.node));
    return { ...rest, at: g(p.c), ...(direction && p.family !== "multi" ? { direction } : {}) };
  });
  const layout: Record<string, [number, number] | [number, number][] | [number, number][][]> = {};
  if (wires) {
    const read = readNets(figure.drawn);
    for (const n of read.nets) { const t = n.terminals[0]; if (!t) continue; const node = figure.parts.flatMap((p) => p.terminals.map((q) => ({ k: `${p.id}.${q.name}`, n: q.node }))).find((q) => q.k === t)!.n; layout[node] = n.pieces.map((s) => [g(s.a), g(s.b)]); }
  }
  for (const [n, at] of figure.nodesAt) if (!layout[n] && at.length && (slanted.has(n) || spec.layout?.[n] !== undefined || spec.nodeLabels || spec.elements.some((e) => /^open/.test(String(e.kind)) && (e.from === n || e.to === n)))) layout[n] = spec.layout?.[n] as [number, number][] ?? (at.length === 1 ? g(at[0]) : at.map(g));
  const { order: _order, ...kept } = spec;
  return { ...kept, elements, ...(Object.keys(layout).length ? { layout } : {}) };
}

/**
 * Lays out a netlist and returns the drawing with its geometry. A netlist whose positions cannot be drawn is arranged
 * another way when that is possible, with the warning W_REARRANGED; renderCircuit refuses such a drawing.
 */
export function layoutCircuit(spec: CircuitSpec): CircuitLayout {
  if (!spec || !Array.isArray(spec.elements) || spec.elements.length === 0) return layoutNetlist(spec);
  if (!needsPlacedParts(spec)) { const l = layoutNetlist(spec); return spec.layout || !l.warnings?.length || !l.figure ? l : roomier(spec, l); }
  const els = readElements(spec), placed = !!spec.layout || els.some((e) => e.at !== undefined || e.via?.length || e.points);
  if (placed) return fromFigure(drawFigure(spec));
  const pairs = els.filter((e) => e.spec.family === "two"), ones = els.filter((e) => e.spec.family === "one"), wired = new Set(pairs.flatMap((e) => e.terms.map((t) => t.node)));
  if (pairs.length > 1 && pairs.length + ones.length === els.length && pairs.every((e) => e.spec.kind !== "open") && ones.every((e) => wired.has(e.terms[0].node))) {
    // Two-terminal parts read well along a rail: take that arrangement, then draw it with everything the netlist asks for.
    const plain: CircuitSpec = { title: spec.title, ground: spec.ground ?? ones.find((e) => /ground$/.test(e.spec.kind))?.terms[0].node, order: spec.order, dots: spec.dots, earth: spec.earth ?? (ones.some((e) => /ground$/.test(e.spec.kind)) ? false : undefined), nodeLabels: spec.nodeLabels, elements: pairs.map((e) => ({ id: e.id, kind: e.spec.kind, from: e.terms[0].node, to: e.terms[1].node, label: e.label, value: e.value, unit: e.unit, current: e.current, currentAt: e.currentAt, voltage: e.voltage, closed: e.closed })) };
    const base = layoutNetlist(plain), stand = standAside(base, ones, netlistGround(plain.elements as CircuitElement[], plain.ground).ground), whole: CircuitSpec = { ...spec, elements: spec.elements.map((e, i) => ({ ...e, id: els[i].id, ...(stand.has(els[i].id) ? { at: stand.get(els[i].id)! } : {}) })) };
    try { return fromFigure(drawFigure(placedNetlist(whole, base.figure!, true), base.figure!.unit)); } catch (e) { if (!(e instanceof CircuitError)) throw e; }
    try { return fromFigure(drawFigure(placedNetlist(whole, base.figure!))); } catch (e) { if (!(e instanceof CircuitError)) throw e; }
  }
  return fromFigure(autoPlace(spec, els));
}

/** The same automatic arrangement drawn larger, where a label found no clear place at the first size. */
function roomier(spec: CircuitSpec, tight: CircuitLayout): CircuitLayout {
  const whole = { ...spec, elements: spec.elements.map((e, i) => ({ ...e, id: e.id ?? `E${i + 1}` })) }, f = tight.figure!;
  let best: Figure | null = null, least = Infinity;
  for (const [wires, scale] of [[true, 1], [true, 1.25], [true, 1.6], [true, 2], [false, 1.6]] as const) {
    try {
      const g = drawFigure(placedNetlist(whole, f, wires), f.unit * scale), n = g.warnings.filter((w) => w.code === "W_CROWDED").length;
      if (n < least) { least = n; best = g; }
      if (!n) break;
    } catch (e) { if (!(e instanceof CircuitError)) throw e; }
  }
  if (best) return fromFigure(best);
  return tight;
}

/** Places for open terminals and rails around a finished rail drawing: out to the side their node reaches, or above it. */
function standAside(base: CircuitLayout, ones: ReturnType<typeof readElements>, ground: string): Map<string, [number, number]> {
  const f = base.figure!, out = new Map<string, [number, number]>(), read = readNets(f.drawn), all = f.segments.flatMap((s) => [s.a, s.b]), left = Math.min(...all.map((p) => p.x)), right = Math.max(...all.map((p) => p.x)), taken: Pt[] = [];
  for (const e of ones) {
    if (/ground$/.test(e.spec.kind)) continue;
    const t = f.parts.flatMap((p) => p.terminals.map((q) => ({ k: `${p.id}.${q.name}`, n: q.node }))).find((q) => q.n === e.terms[0].node);
    const pts = t ? read.nets[read.netOf.get(t.k)!].pieces.flatMap((s) => [s.a, s.b]) : [];
    if (!pts.length) continue;
    const top = pts.reduce((a, b) => (b.y < a.y - 0.5 || (Math.abs(b.y - a.y) < 0.5 && b.x < a.x) ? b : a)), rightmost = pts.filter((p) => p.x > right - 1), leftmost = pts.filter((p) => p.x < left + 1), end = (l: Pt[]) => l.reduce((a, b) => (Math.abs(b.y - top.y) < Math.abs(a.y - top.y) ? b : a));
    const bottom = Math.max(...pts.map((p) => p.y)), rail = e.terms[0].node === ground;
    const spots = rail && e.spec.kind !== "supply" ? (ones.filter((o) => o.terms[0].node === ground && o.spec.kind === "terminal").length > 1 ? [{ x: left - 70, y: bottom }, { x: right + 70, y: bottom }] : [{ x: right + 70, y: bottom }, { x: left - 70, y: bottom }]) : [...(e.spec.kind === "supply" ? [] : [...(rightmost.length ? [{ x: end(rightmost).x + 70, y: end(rightmost).y }] : []), ...(leftmost.length ? [{ x: end(leftmost).x - 70, y: end(leftmost).y }] : [])]), { x: top.x, y: top.y - (e.spec.kind === "supply" ? 30 : 55) }];
    const at = spots.find((p) => !taken.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 20));
    if (at) { taken.push(at); out.set(e.id, [at.x / f.unit, at.y / f.unit]); }
  }
  return out;
}

function layoutNetlist(input: CircuitSpec): CircuitLayout {
  const spec = input as Omit<CircuitSpec, "elements"> & { elements: CircuitElement[] };
  if (!spec || !Array.isArray(spec.elements) || spec.elements.length === 0) throw new Error('Circuit: needs "elements": [{kind, from, to, label?, value?, unit?}]');
  if (spec.elements.length > 60) throw new Error("Circuit: at most 60 elements");
  const els = spec.elements.map((e, i) => {
    if (!e || typeof e.from !== "string" || typeof e.to !== "string" || !e.from.trim() || !e.to.trim()) throw new Error(`Circuit: element ${i + 1} needs "from" and "to" node names`);
    if (e.from === e.to) throw new Error(`Circuit: element ${i + 1} (${e.label ?? e.kind}) connects node "${e.from}" to itself`);
    if (e.value !== undefined && !Number.isFinite(e.value)) throw new Error(`Circuit: element ${i + 1} value must be a number`);
    let kind: SymbolKind;
    try { kind = symbolKind(e.kind); } catch (err) { throw new Error(`Circuit: element ${i + 1}: ${(err as Error).message}`); }
    return { ...e, kind, id: e.id ?? `E${i + 1}`, index: i, lines: labelLines(e.label, e.value, e.unit) };
  });
  const names: string[] = [];
  for (const e of els) for (const n of [e.from, e.to]) if (!names.includes(n)) names.push(n);
  // The solver (circuit/spice.ts solveNetlist) picks the same reference, so a solved node is the node drawn.
  const { ground, named } = netlistGround(els, spec.ground);
  if (!names.includes(ground)) throw new Error(`Circuit: ground node "${ground}" is not used by any element`);
  for (const e of els) if (e.from === ground && e.to === ground) throw new Error("Circuit: an element connects ground to ground");
  const earth = spec.earth ?? named;
  const others = names.filter((n) => n !== ground);
  if (others.length === 0) throw new Error("Circuit: needs at least one node besides ground");
  if (others.length > 16) throw new Error("Circuit: at most 16 nodes besides ground");
  const series = els.filter((e) => e.from !== ground && e.to !== ground);
  const gridEls: GridElement[] = els.map((e) => ({ id: e.id, kind: e.kind, from: e.from, to: e.to, current: e.current, labelWidth: blockSize(e.lines).w }));
  if (spec.layout) {
    const layout = readLayout(spec.layout, names);
    const placed = gridEls.map((e, i) => ({ ...e, via: readPoints(els[i].via, `element ${i + 1} via`), at: readPoints(els[i].at && [els[i].at], `element ${i + 1} at`)?.[0] }));
    // The router checks conductors and bodies. Only the finished drawing knows
    // whether there is enough space for text between parallel legs. Enlarge the
    // same arrangement first, before relaxing any explicit corners.
    let crowded: CircuitLayout | undefined, why: string | undefined;
    for (const list of [placed, gridEls]) {
      for (const factor of [1, 1.25, 1.4, 1.6, 1.9, 2.5, 3, 4]) {
        const grid = routeGrid(list, layout, 0, factor);
        if (grid.problem) { why ??= grid.problem; continue; }
        let drawing: CircuitLayout;
        try { drawing = drawGrid(spec, els, grid, ground, earth); } catch (e) { if (!(e instanceof CircuitError)) throw e; continue; }
        if (!labelsClear(drawing)) { if (list === placed) crowded ??= drawing; continue; }
        if (list !== placed) drawing.warnings!.push({ code: "W_REARRANGED", message: `the "at" and "via" positions cannot all be kept: ${why ?? "labels or symbols collide"}`, parts: [] });
        return drawing;
      }
      if (list === placed) {
        // The placed-parts engine wires what this router cannot; positions stay as given.
        try { const f = drawFigure(spec); if (!f.warnings.some((w) => w.code === "W_CROWDED") || !crowded) return fromFigure(f); } catch (e) { if (!(e instanceof CircuitError)) throw e; why = e.message.replace(/^Circuit: /, ""); }
        // Positions come before spare room: a tight figure in the author's arrangement beats a roomy one in another.
        if (crowded) return crowded;
      }
      if (!placed.some(e => e.via || e.at)) break;
    }
    const auto = roomyGrid(spec, els, gridEls, names, ground, earth);
    if (auto) { auto.warnings!.push({ code: "W_REARRANGED", message: `the positions in "layout" cannot be drawn: ${why ?? "nodes or symbols collide"}`, parts: [] }); return auto; }
  }
  let order: string[];
  if (spec.order) {
    if (!Array.isArray(spec.order) || spec.order.some((n) => !others.includes(n))) throw new Error(`Circuit: order must list node names from: ${others.join(", ")}`);
    order = [...new Set(spec.order), ...others.filter((n) => !spec.order!.includes(n))];
  } else order = bestOrder(others, series.map((e) => [e.from, e.to]));
  const pos = new Map(order.map((n, i) => [n, i]));

  // Series elements: the first between each pair of neighbouring nodes sits on the rail; the rest arch over it.
  const rail = new Map<number, typeof els[number]>();
  const arcs: { el: typeof els[number]; lo: number; hi: number; level: number }[] = [];
  for (const e of series) {
    const lo = Math.min(pos.get(e.from)!, pos.get(e.to)!), hi = Math.max(pos.get(e.from)!, pos.get(e.to)!);
    if (hi - lo === 1 && !rail.has(lo)) rail.set(lo, e);
    else arcs.push({ el: e, lo, hi, level: 0 });
  }
  const placed: typeof arcs = [];
  for (const a of [...arcs].sort((p, q) => p.hi - p.lo - (q.hi - q.lo) || p.el.index - q.el.index)) {
    let level = 1 + Math.max(0, ...placed.filter((b) => a.lo <= b.lo && b.hi <= a.hi).map((b) => b.level));
    while (placed.some((b) => b.level === level && b.lo < a.hi && a.lo < b.hi)) level++;
    a.level = level;
    placed.push(a);
  }
  // Arches nested three deep no longer read as a schematic: such circuits are arranged on a grid.
  if (!spec.order && !spec.layout && placed.some((a) => a.level >= 3)) {
    const auto = roomyGrid(spec, els, gridEls, names, ground, earth);
    if (auto) return auto;
  }
  const shunts = els.filter((e) => e.from === ground || e.to === ground);

  // Columns: per node, arches arriving from the left (innermost first), shunts, arches leaving right (outermost first),
  // so a lower arch never crosses the riser of a higher one.
  type Slot = { kind: "arc"; arc: typeof arcs[number] } | { kind: "shunt"; el: typeof els[number] } | { kind: "point" };
  const sideNeed = (e: typeof els[number]) => Math.max(e.voltage ? textWidth(e.voltage) + 10 : 0, e.current ? textWidth(e.current) + 6 : 0);
  const extent = (s: Slot) => {
    if (s.kind !== "shunt") return { L: 22, R: 22 };
    const t = SIZE[s.el.kind].thick, label = blockSize(s.el.lines).w, side = sideNeed(s.el);
    return { L: Math.max(28, t + CLEAR + (side ? side + CLEAR : 0) + 6), R: Math.max(28, t + CLEAR + (label ? label + CLEAR : 0) + 6) };
  };
  const slots: Slot[][] = order.map((n, i) => {
    const left = arcs.filter((a) => a.hi === i).sort((p, q) => p.level - q.level);
    const right = arcs.filter((a) => a.lo === i).sort((p, q) => q.level - p.level);
    const list: Slot[] = [...left.map((arc) => ({ kind: "arc" as const, arc })), ...shunts.filter((e) => e.from === n || e.to === n).map((el) => ({ kind: "shunt" as const, el })), ...right.map((arc) => ({ kind: "arc" as const, arc }))];
    return list.length ? list : [{ kind: "point" }];
  });
  const xs: number[][] = [];
  let x = 0, prev: { L: number; R: number } | null = null;
  for (let i = 0; i < order.length; i++) {
    xs.push([]);
    for (const [k, s] of slots[i].entries()) {
      const ext = extent(s);
      if (prev) {
        if (k > 0) x += Math.max(prev.R + ext.L, 56);
        else {
          const r = rail.get(i - 1);
          if (r) {
            const lead = r.current ? 34 : 24, label = blockSize(r.lines).w;
            x += Math.max(prev.R + ext.L, 2 * SIZE[r.kind].half + 2 * lead, label + 2 * CLEAR + 20, r.voltage ? textWidth(r.voltage) + 2 * SIZE[r.kind].half + 40 : 0);
          } else x += Math.max(prev.R + ext.L, 64);
        }
      }
      xs[i].push(x);
      prev = ext;
    }
  }
  // Arches need room for their symbol between the risers.
  for (const a of arcs) {
    const need = 2 * SIZE[a.el.kind].half + 2 * (a.el.current ? 34 : 24);
    const x1 = xs[a.lo][slots[a.lo].findIndex((s) => s.kind === "arc" && s.arc === a)], x2 = xs[a.hi][slots[a.hi].findIndex((s) => s.kind === "arc" && s.arc === a)];
    if (x2 - x1 < need) for (let i = a.hi; i < order.length; i++) xs[i] = xs[i].map((v, k) => (i > a.hi || k >= slots[a.hi].findIndex((s) => s.kind === "arc" && s.arc === a) ? v + need - (x2 - x1) : v));
  }

  // Heights: room above each horizontal symbol for its label, and below it for marks.
  const horizontal = [...rail.values(), ...arcs.map((a) => a.el)];
  const maxThick = Math.max(17, ...horizontal.map((e) => SIZE[e.kind].thick));
  const above = Math.max(LINE_H, ...horizontal.map((e) => blockSize(e.lines).h));
  const below = Math.max(0, ...horizontal.map((e) => (e.voltage || e.current ? LINE_H + 6 : 0)));
  const levelGap = Math.max(72, 2 * maxThick + above + below + 4 * CLEAR);
  const levels = Math.max(0, ...arcs.map((a) => a.level));
  const y0 = (horizontal.length ? maxThick + above + 2 * CLEAR : 0) + levels * levelGap;
  const shuntH = Math.max(140, ...shunts.map((e) => Math.max(2 * SIZE[e.kind].half + 2 * (e.current ? 40 : 28), blockSize(e.lines).h + 56, e.voltage ? LINE_H + 64 : 0)));
  const yG = y0 + shuntH;

  const segments: Seg[] = [], drawn: Drawn[] = [], bodies: Box[] = [], pins: CircuitLayout["pins"] = [];
  const addElement = (e: typeof els[number], p: Pt, q: Pt, prefer: 1 | -1) => {
    // p is the `from` end, q the `to` end.
    const ev = unit(p, q), c = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
    const [s0, s1] = bodyEnds(e.kind, c, ev);
    pins.push({ id: e.id, at: [p, q] });
    const lead = { a: p, b: s0 };
    segments.push(lead, { a: s1, b: q });
    if (e.kind !== "wire") bodies.push(drawSymbol(e.kind, c, ev).box);
    drawn.push({ id: e.id, kind: e.kind, c, e: ev, scale: 1, lines: e.lines, prefer, current: e.current, voltage: e.voltage, lead: e.currentAt === "to" ? { a: s1, b: q } : lead, closed: e.closed });
  };
  const groundXs: number[] = [];
  for (let i = 0; i < order.length; i++) {
    const row = xs[i];
    for (let k = 1; k < row.length; k++) segments.push({ a: { x: row[k - 1], y: y0 }, b: { x: row[k], y: y0 } });
    for (const [k, s] of slots[i].entries()) {
      if (s.kind !== "shunt") continue;
      const top = { x: row[k], y: y0 }, bottom = { x: row[k], y: yG };
      groundXs.push(row[k]);
      addElement(s.el, s.el.from === ground ? bottom : top, s.el.from === ground ? top : bottom, 1);
    }
    const r = rail.get(i);
    if (r) {
      const a = { x: row[row.length - 1], y: y0 }, b = { x: xs[i + 1][0], y: y0 };
      addElement(r, r.from === order[i] ? a : b, r.from === order[i] ? b : a, 1);
    }
  }
  for (const a of arcs) {
    const k1 = slots[a.lo].findIndex((s) => s.kind === "arc" && s.arc === a), k2 = slots[a.hi].findIndex((s) => s.kind === "arc" && s.arc === a);
    const x1 = xs[a.lo][k1], x2 = xs[a.hi][k2], y = y0 - a.level * levelGap;
    segments.push({ a: { x: x1, y: y0 }, b: { x: x1, y } }, { a: { x: x2, y: y0 }, b: { x: x2, y } });
    const left = { x: x1, y }, right = { x: x2, y };
    addElement(a.el, order[a.lo] === a.el.from ? left : right, order[a.lo] === a.el.from ? right : left, 1);
  }
  groundXs.sort((p, q) => p - q);
  for (let k = 1; k < groundXs.length; k++) if (groundXs[k] - groundXs[k - 1] > 0.5) segments.push({ a: { x: groundXs[k - 1], y: yG }, b: { x: groundXs[k], y: yG } });
  const wires = tidy(segments);
  const dots = joints(wires, [...order.flatMap((_, i) => xs[i].map((v) => ({ x: v, y: y0 }))), ...groundXs.map((v) => ({ x: v, y: yG }))]);
  const nodeAt = new Map(order.map((n, i) => [n, [{ x: xs[i][0], y: y0 }]]));
  if (groundXs.length) nodeAt.set(ground, [{ x: groundXs[0], y: yG }]);
  if (spec.dots === "all") addDots(dots, nodeAt);
  let extraSvg = "", earthPoint: Pt | undefined;
  if (earth && groundXs.length) {
    const mid = (groundXs[0] + groundXs[groundXs.length - 1]) / 2;
    const gx = groundXs.length === 1 ? groundXs[0] : groundXs.reduce((a, b) => (Math.abs(b - mid) < Math.abs(a - mid) ? b : a));
    // Between two columns when the rail has a middle span, so the earth stem never lands on a junction.
    const i = groundXs.findIndex((v) => v > mid);
    const at = groundXs.length > 1 && !dots.some((d) => Math.abs(d.x - gx) < 0.5 && Math.abs(d.y - yG) < 0.5) ? gx : groundXs.length > 1 && i > 0 ? (groundXs[i - 1] + groundXs[i]) / 2 : gx;
    const g = groundSymbol({ x: at, y: yG }); earthPoint = { x: at, y: yG };
    extraSvg += g.svg; bodies.push(g.box);
  }
  const scene: Scene = { segments: wires, boxes: bodies.slice(), labels: [], frame: { x: -1e5, y: -1e5, w: 2e5, h: 2e5 } };
  const labels: { box: Box; lines: string[]; anchor: "start" | "middle" | "end" }[] = [];
  const marks: Marks = { voltages: [], currents: [], labelOf: [] };
  const { symbols, extra } = decorate(drawn, scene, labels, marks);
  labelNodes(spec, nodeAt, scene, labels);
  const done = finish({ x: 0, y: 0, w: 0, h: 0 }, spec.title, { segments: wires, symbols, bodies, labels, extra: extraSvg + extra, dots, pins }, true);
  return describe(done, els, drawn, marks, nodeAt, ground, earthPoint, 100);
}

/** An arrangement found by search, at the smallest scale that leaves every label a clear place. */
function roomyGrid(spec: CircuitSpec, els: (CircuitElement & { kind: SymbolKind; id: string; lines: string[] })[], gridEls: GridElement[], names: string[], ground: string, earth: boolean): CircuitLayout | null {
  const grid = autoGrid(gridEls, names, ground);
  if (!grid) return null;
  let first: CircuitLayout | null = null;
  for (const factor of [1, 1.2, 1.45, 1.8]) {
    const g = factor === 1 ? grid : routeGrid(gridEls, grid.layout!, 20, factor);
    if (g.problem) continue;
    const drawing = drawGrid(spec, els, g, ground, earth);
    if (labelsClear(drawing)) return drawing;
    first ??= drawing;
  }
  return first;
}

/**
 * A textbook circuit schematic from a netlist. With positions, the figure has exactly that arrangement or a
 * CircuitError says why it cannot; without them, layout, wiring, junction dots and labels are automatic.
 */
export function renderCircuit(spec: CircuitSpec): string {
  const l = layoutCircuit(spec), moved = l.warnings?.find((w) => w.code === "W_REARRANGED");
  if (moved) throw new CircuitError("E_POSITION", moved.message, moved.parts);
  return l.svg;
}

// --- Placed components ------------------------------------------------------------

function rotate(v: Pt, deg: number): Pt {
  const r = (deg * Math.PI) / 180, cs = Math.cos(r), sn = Math.sin(r);
  return { x: v.x * cs - v.y * sn, y: v.x * sn + v.y * cs };
}

type SchematicTerminal = { part: string; terminal: string; at: Pt; pin: Pt; out: Pt | null };
/** The node of every pin of a placed schematic: wires join pins, and so do pins and wire ends on one spot. */
function schematicNodes(s: Schematic, terminals: SchematicTerminal[], view: (p: Pt) => Pt) {
  const up = new Map<string, string>(), find = (k: string): string => { const u = up.get(k); return u === undefined || u === k ? k : find(u); }, join = (a: string, b: string) => up.set(find(a), find(b));
  const wireKey = (i: number) => `wire ${i}`, spots: { k: string; p: Pt }[] = terminals.map((t) => ({ k: `${t.part}.${t.terminal}`, p: t.pin }));
  s.wires.forEach((w, i) => {
    join(wireKey(i), `${w.from.componentId}.${w.from.pin}`);
    if ("componentId" in w.to) join(wireKey(i), `${w.to.componentId}.${w.to.pin}`); else spots.push({ k: wireKey(i), p: view(w.to.point) });
  });
  for (const c of s.components) { const k = kindOf(c.kind); if (k === "wire" || k === "ground") join(`${c.id}.0`, `${c.id}.1`); }
  // Every ground symbol is the same node.
  const grounds = s.components.filter((c) => kindOf(c.kind) === "ground"); grounds.forEach((g) => join(`${g.id}.0`, `${grounds[0].id}.0`));
  for (let i = 0; i < spots.length; i++) for (let j = i + 1; j < spots.length; j++) if (Math.hypot(spots[i].p.x - spots[j].p.x, spots[i].p.y - spots[j].p.y) < 1) join(spots[i].k, spots[j].k);
  // A wire that ends on another wire's own corner or end joins it.
  s.wires.forEach((w, i) => { if ("point" in w.to) { const p = view(w.to.point); s.wires.forEach((o, j) => { if (i !== j && (o.via ?? []).some((v) => { const q = view(v); return Math.hypot(p.x - q.x, p.y - q.y) < 1; })) join(wireKey(i), wireKey(j)); }); } });
  return { nodeOf: (part: string, pin: string) => find(`${part}.${pin}`), ofWire: (i: number) => find(wireKey(i)), points: s.wires.some((w) => "point" in w.to) };
}
function schematicFaults(s: Schematic, wires: Seg[], dots: Pt[], terminals: SchematicTerminal[], view: (p: Pt) => Pt) {
  const nodes = schematicNodes(s, terminals, view), grounds = s.components.filter((c) => kindOf(c.kind) === "ground");
  const f: DrawnFigure = { segments: wires, dots, bodies: [], terminals: terminals.map((t) => ({ part: t.part, terminal: t.terminal, at: t.at, node: nodes.nodeOf(t.part, t.terminal) })), tied: grounds.map((g) => ({ key: "ground", part: g.id, terminal: "0" })) };
  const faults = compareWithNetlist(f);
  // A wire that ends on the run of another one joins it by its place, which only the drawing knows.
  if (nodes.points) return faults.filter((m) => m.code !== "E_SHORT");
  return faults;
}
/** Wires every node of a placed schematic with the router that never touches foreign wires; `via` corners are kept. */
function rewire(s: Schematic, leads: Seg[], bodies: Box[], terminals: SchematicTerminal[], view: (p: Pt) => Pt): Seg[] {
  const nodes = schematicNodes(s, terminals, view), nets = new Map<string, RoutePiece[]>(), piece = (n: string, p: RoutePiece) => { (nets.get(n) ?? nets.set(n, []).get(n)!).push(p); };
  const level = (a: Pt, b: Pt) => Math.abs(a.x - b.x) < 0.75 || Math.abs(a.y - b.y) < 0.75;
  for (const t of terminals) {
    const lead = leads.find((l) => (key(l.a) === key(t.pin) && key(l.b) === key(t.at)) || (key(l.b) === key(t.pin) && key(l.a) === key(t.at)));
    const n = nodes.nodeOf(t.part, t.terminal);
    if (lead && Math.hypot(lead.a.x - lead.b.x, lead.a.y - lead.b.y) > 8) piece(n, { segs: [lead], points: [t.pin] });
    else { const tip = t.out ? { x: t.at.x + t.out.x * 12, y: t.at.y + t.out.y * 12 } : null; piece(n, tip ? { segs: [{ a: t.at, b: tip }], points: [t.pin] } : { segs: [], points: [t.pin] }); }
  }
  s.wires.forEach((w, i) => { const pts = [...(w.via ?? []).map(view), ...("point" in w.to ? [view(w.to.point)] : [])]; for (let k = 0; k < pts.length; k++) piece(nodes.ofWire(i), k > 0 && level(pts[k - 1], pts[k]) ? { segs: [{ a: pts[k - 1], b: pts[k] }], points: [] } : { segs: [], points: [pts[k]] }); });
  const order = [...nets.keys()].sort((a, b) => nets.get(a)!.length - nets.get(b)!.length), made = new Map<string, Seg[]>(), own = (n: string) => [...nets.get(n)!.flatMap((p) => p.segs), ...(made.get(n) ?? [])];
  const pointsOf = (n: string) => [...nets.get(n)!.flatMap((p) => p.points), ...own(n).flatMap((g) => [g.a, g.b])];
  const run = (n: string, blocked: string[]) => {
    const others = blocked.filter((m) => m !== n), foreign = others.flatMap(own), points = others.flatMap(pointsOf), added: Seg[] = [];
    const pool = nets.get(n)!.map((p) => ({ segs: p.segs.slice(), points: p.points.slice() })), lane = lanes(bodies, [...foreign, ...own(n)], [...points, ...pointsOf(n)]);
    let cost = 0;
    while (pool.length > 1) {
      const from = pool.shift()!, r = connect(from, pool, { boxes: bodies, foreign, points }, lane);
      if (!r) { cost += 1e5; break; }
      const segs = r.path.slice(1).map((b, i) => ({ a: r.path[i], b })), into = pool[r.to];
      cost += r.cost; added.push(...segs); into.segs.push(...segs, ...from.segs); into.points.push(...from.points);
    }
    made.set(n, added);
    return cost;
  };
  const costs = new Map(order.map((n) => [n, run(n, order)]));
  for (let pass = 0; pass < 3; pass++) for (const n of order) { const before = made.get(n)!; made.set(n, []); const c = run(n, order); if (c > costs.get(n)! + 1e-6) made.set(n, before); else costs.set(n, c); }
  for (const n of order) if (costs.get(n)! >= 1e5) {
    // Hemmed in: this node goes first and the others find their way round it.
    for (const m of order) if (m !== n) made.set(m, []);
    costs.set(n, run(n, order)); for (const m of order) if (m !== n) costs.set(m, run(m, order));
  }
  const ends = s.wires.flatMap((w) => ("point" in w.to ? [view(w.to.point)] : []));
  return order.flatMap((n) => trimLoose(straighten(own(n)), [...ends, ...terminals.map((t) => t.at), ...(nets.get(n)!.length === 1 ? nets.get(n)![0].points : [])]));
}

/** Lays out placed components; wires without right angles are routed orthogonally around the symbols. */
export function layoutSchematic(s: Schematic): CircuitLayout {
  validateSchematic(s);
  const t = sceneTransform({ ...s, shapes: [] });
  const view = (p: Pt): Pt => ({ x: t.tx + p.x * t.sx, y: t.ty - p.y * t.sy });
  type Placed = { c: Component; kind: ComponentKind; pins: [Pt, Pt]; out: [Pt | null, Pt | null]; box: Box | null };
  const comps = new Map<string, Placed>();
  const segments: Seg[] = [], bodies: Box[] = [], drawn: Drawn[] = [], terminals: SchematicTerminal[] = [];
  let extraSvg = "";
  for (const c of s.components) {
    const kind = kindOf(c.kind), rot = c.rotationDeg ?? 0, half = WORLD_PIN[kind];
    const local = c.pins ?? [{ x: -half, y: 0 }, { x: half, y: 0 }];
    const world = local.map((p) => ({ x: c.position.x + rotate(p, rot).x, y: c.position.y + rotate(p, rot).y }));
    const pins = world.map(view) as [Pt, Pt];
    if (kind === "ground") {
      const g = groundSymbol(pins[0]);
      bodies.push(g.box);
      comps.set(c.id, { c, kind, pins, out: [{ x: 0, y: -1 }, { x: 0, y: -1 }], box: g.box });
      terminals.push({ part: c.id, terminal: "0", at: pins[0], pin: pins[0], out: null }, { part: c.id, terminal: "1", at: pins[0], pin: pins[0], out: null });
      if (c.label) drawn.push({ id: c.id, kind: "wire", c: { x: pins[0].x, y: pins[0].y + 12 }, e: { x: 0, y: 1 }, scale: 1, lines: labelLines(c.label, c.value, c.unit), prefer: 1 });
      continue;
    }
    const sk = kind as SymbolKind;
    const d = Math.hypot(pins[1].x - pins[0].x, pins[1].y - pins[0].y);
    const e = d > 0.5 ? unit(pins[0], pins[1]) : (() => { const r = rotate({ x: 1, y: 0 }, rot); return { x: r.x, y: -r.y }; })();
    const center = d > 0.5 ? { x: (pins[0].x + pins[1].x) / 2, y: (pins[0].y + pins[1].y) / 2 } : view(c.position);
    const scale = SIZE[sk].half > 0 && d > 0.5 ? Math.min(1, d / (2 * SIZE[sk].half)) : 1;
    const [b0, b1] = bodyEnds(sk, center, e, scale);
    segments.push({ a: pins[0], b: b0 }, { a: b1, b: pins[1] });
    const sym = drawSymbol(sk, center, e, scale, { closed: c.closed });
    if (sk !== "wire") bodies.push(sym.box);
    terminals.push({ part: c.id, terminal: "0", at: b0, pin: pins[0], out: { x: -e.x, y: -e.y } }, { part: c.id, terminal: "1", at: b1, pin: pins[1], out: e });
    comps.set(c.id, { c, kind, pins, out: [{ x: -e.x, y: -e.y }, e], box: sk === "wire" ? null : sym.box });
    drawn.push({ id: c.id, kind: sk, c: center, e, scale, lines: labelLines(c.label, c.value, c.unit), prefer: 1, closed: c.closed });
  }
  // Pins a hair apart are meant to line up: snap them so that no wire carries a hairline jog.
  const list = [...comps.values()];
  const ends = s.wires.map(w => "point" in w.to ? view(w.to.point) : null), vias = s.wires.map(w => (w.via ?? []).map(view));
  const snap = (axis: "x" | "y") => { const seen: number[] = []; return (p: Pt) => { const near = seen.find(v => Math.abs(v - p[axis]) < 0.75); if (near === undefined) seen.push(p[axis]); else p[axis] = near; }; };
  const sx = snap("x"), sy = snap("y");
  for (const p of [...list.flatMap(c => c.pins), ...vias.flat(), ...ends.filter((e): e is Pt => !!e)]) { sx(p); sy(p); }
  const pinIndex = new Map(list.map((c, i) => [c.c.id, 2 * i])), pinList = list.flatMap(c => c.pins);
  const joined: [number, number][] = list.flatMap((c, i) => (c.kind === "wire" || c.kind === "ground" ? [[2 * i, 2 * i + 1] as [number, number]] : []));
  const routeInput = s.wires.map((w, k) => {
    const from = pinIndex.get(w.from.componentId)! + w.from.pin;
    if ("componentId" in w.to) return { from, to: pinIndex.get(w.to.componentId)! + w.to.pin, via: vias[k]! };
    pinList.push(ends[k]!);
    return { from, to: pinList.length - 1, via: vias[k]! };
  });
  const leads = segments.flatMap((seg, k) => {
    // Leads were pushed two per symbol, each running from its pin to the body.
    const i = list.filter(c => c.kind !== "ground")[Math.floor(k / 2)]!, pin = pinIndex.get(i.c.id)! + (k % 2);
    return [{ pin, seg: k % 2 ? { a: pinList[pin]!, b: seg.a } : { a: pinList[pin]!, b: seg.b } }];
  });
  const routed = routeWires({ pins: pinList, outs: pinList.map((_, i) => { const c = list[i >> 1]; return c && i < 2 * list.length && c.kind !== "ground" && c.kind !== "wire" ? c.out[i % 2]! : null; }), joined, wires: routeInput, bodies: [...bodies], leads, stems: list.flatMap((c, i) => (c.kind === "ground" ? [2 * i] : [])), area: { x: 12, y: s.title ? 44 : 12, w: s.width - 24, h: s.height - 24 - (s.title ? 32 : 0) } });
  let wires = routed.segments, dots = routed.dots;
  if (schematicFaults(s, wires, dots, terminals, view).length) {
    // A route ran over another wire, pin or symbol: wire every node again, keeping clear of the others.
    const points = ends.filter((e): e is Pt => !!e);
    wires = rewire(s, segments, bodies, terminals, view);
    dots = joints(wires, [...terminals.map((t) => t.at), ...pinList, ...points]);
    const faults = schematicFaults(s, wires, dots, terminals, view);
    if (faults.length) throw new CircuitError(faults[0].code, `the schematic would not show its wiring: ${faults.slice(0, 3).map((f) => f.message).join("; ")}. Move the components or give the wires "via" points`, [...new Set(faults.flatMap((f) => f.parts))]);
  }
  // An earth symbol close beside a wire is drawn narrower, so that its bars never read as joined to it.
  for (const c of list) if (c.kind === "ground") {
    const p = c.pins[0], beside = wires.filter((w) => Math.abs(w.a.x - w.b.x) < 0.5 && Math.abs(w.a.x - p.x) > 1 && Math.max(w.a.y, w.b.y) > p.y + 8 && Math.min(w.a.y, w.b.y) < p.y + 30).map((w) => Math.abs(w.a.x - p.x));
    extraSvg += `<g data-component="${c.c.id.replace(/[&<>"']/g, "")}">${groundSymbol(p, Math.max(5, Math.min(13, ...beside.map((d) => d - 7)))).svg}</g>`;
  }
  const frame = { x: 0, y: 0, w: s.width, h: s.height };
  const scene: Scene = { segments: wires, boxes: bodies.slice(), labels: [], frame };
  if (s.title) scene.labels.push({ x: s.width / 2 - textWidth(s.title, 15) / 2, y: 0, w: textWidth(s.title, 15), h: 30 });
  const labels: { box: Box; lines: string[]; anchor: "start" | "middle" | "end" }[] = [];
  const { symbols, extra } = decorate(drawn, scene, labels);
  // Trimmed to the drawing, like every other figure, with the same margin all round.
  return finish(frame, s.title, { segments: wires, symbols, bodies, labels, extra: extraSvg + extra, dots, pins: [...comps.values()].map((p) => ({ id: p.c.id, at: p.pins })) }, true);
}

export function renderSchematic(s: Schematic): string {
  return layoutSchematic(s).svg;
}

export function schematicArtifact(s: Schematic, title = "Schematic"): ReturnType<typeof createArtifact<"schematic", Schematic>> {
  const a = createArtifact({ kind: "schematic", title, model: s });
  return withRendering(a, "svg", { format: "svg", content: renderSchematic(s), contentType: "image/svg+xml" });
}


export { circuitPlacement, circuitReadback } from "./circuit_readback.js";
export type { CircuitPlacement, CircuitReadback, CircuitReadbackPart } from "./circuit_readback.js";
export { editCircuit } from "./circuit_edit.js";
export type { CircuitEdit, CircuitEditResult } from "./circuit_edit.js";
