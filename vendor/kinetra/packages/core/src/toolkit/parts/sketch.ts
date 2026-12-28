/**
 * Sketch helper for the extended part library (optics, chemistry, structures,
 * thermal, electrical, digital, computing, mathematics, biology). A part draws
 * with a Pen in its own local coordinates (rotation, scale and mirror are
 * applied by the pen) and gets, on top of what definePart() derives, the five
 * standard anchors center/top/bottom/left/right of its drawn body and a
 * sensible label slot. Colours come from the palette by name.
 */
import { fail } from "../errors.js";
import { evalQuantity } from "../expr.js";
import type { TkQuantity } from "../expr.js";
import { shapeDistance } from "../geometry.js";
import type { CollisionShape } from "../geometry.js";
import { TOOLKIT_PALETTE } from "../style.js";
import { formatLabelMarkup } from "../text_metrics.js";
import type { LabelPosition, NumLike } from "../types.js";
import {
  add, angleOf, angleProp, arrowPath, boolProp, boxPrims, circle, collidePrims, definePart, dist, fa, fittedText, fp, head, line, lit, mul, numProp, perp, pointInPolygon, poly,
  propPath, px, shape, sub, text, unit, upright, v,
} from "./kit.js";
import type { Category, ElementSpec, Frame, Geo, KitDef, LinkLookup, PartContext, PartInstance, Prim, Vec2 } from "./kit.js";

export const C = TOOLKIT_PALETTE;
export type Pt = [number, number];
/** Label markup for a part's built-in text, e.g. mk("O_2"). */
export const mk = (t: string): string => formatLabelMarkup(t);

// --- curves in local coordinates ------------------------------------------------------------

/** Elliptical arc from angle a0 to a1 (radians), n segments (default one per 6 degrees). */
export function ell(cx: number, cy: number, rx: number, ry: number, a0 = 0, a1 = 2 * Math.PI, n = Math.max(4, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 30)))): Pt[] {
  return Array.from({ length: n + 1 }, (_, k) => { const a = a0 + (a1 - a0) * k / n; return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)] as Pt; });
}
/** Closed ellipse (no repeated end point). */
export const ring = (cx: number, cy: number, rx: number, ry = rx, n = 60): Pt[] => ell(cx, cy, rx, ry, 0, 2 * Math.PI, n).slice(0, -1);
/** Cubic Bezier samples. */
export const bez = (a: Pt, b: Pt, c: Pt, d: Pt, n = 16): Pt[] => Array.from({ length: n + 1 }, (_, k) => { const t = k / n, u = 1 - t; const f = (i: 0 | 1) => u * u * u * a[i] + 3 * u * u * t * b[i] + 3 * u * t * t * c[i] + t * t * t * d[i]; return [f(0), f(1)] as Pt; });
/** Catmull-Rom spline through the points. */
export function smooth(pts: Pt[], closed = false, n = 10): Pt[] {
  const N = pts.length, out: Pt[] = [], at = (k: number) => closed ? pts[(k + N) % N]! : pts[Math.max(0, Math.min(N - 1, k))]!;
  for (let k = 0; k < (closed ? N : N - 1); k++) {
    const [p0, p1, p2, p3] = [at(k - 1), at(k), at(k + 1), at(k + 2)];
    for (let j = 0; j < n; j++) { const t = j / n; const f = (i: 0 | 1) => 0.5 * (2 * p1[i] + (p2[i] - p0[i]) * t + (2 * p0[i] - 5 * p1[i] + 4 * p2[i] - p3[i]) * t * t + (3 * p1[i] - p0[i] - 3 * p2[i] + p3[i]) * t * t * t); out.push([f(0), f(1)]); }
  }
  if (!closed) out.push(pts[N - 1]!);
  return out;
}
/** Rounded rectangle centred at (cx, cy). */
export function rrect(cx: number, cy: number, w: number, h: number, r: number): Pt[] {
  const q = Math.max(0, Math.min(r, w / 2, h / 2));
  if (q === 0) return box(cx, cy, w, h);
  return [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]].flatMap(([sx, sy, k]) => ell(cx + sx! * (w / 2 - q), cy + sy! * (h / 2 - q), q, q, k! * Math.PI / 2, (k! + 1) * Math.PI / 2, 6));
}
export const box = (cx: number, cy: number, w: number, h: number): Pt[] => [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]];
/** Bar with round ends (a stadium) from p to q with half-width r. */
export function stadium(p: Pt, q: Pt, r: number, r2 = r): Pt[] {
  const a = Math.atan2(q[1] - p[1], q[0] - p[0]);
  return [...ell(p[0], p[1], r, r, a + Math.PI / 2, a + 3 * Math.PI / 2, 12), ...ell(q[0], q[1], r2, r2, a - Math.PI / 2, a + Math.PI / 2, 12)];
}
export const mirrorX = (pts: Pt[]): Pt[] => pts.map(([x, y]) => [-x, y] as Pt).reverse();
/** Zigzag along +x from (x0, y) to (x1, y): n peaks of height h. */
export const zigzag = (x0: number, x1: number, y: number, h: number, n: number): Pt[] => { const s = (x1 - x0) / (2 * n); return [[x0, y], ...Array.from({ length: 2 * n - 1 }, (_, k) => [x0 + s * (k + 1), y + (k % 2 ? -h : h)] as Pt), [x1, y]]; };

/** Parallel hatch segments inside a region (even-odd over its loops), at `angle`, `gap` apart. */
export function hatchLines(loops: Pt[][], gap: number, angle: number): [Pt, Pt][] {
  const cs = Math.cos(-angle), sn = Math.sin(-angle), R = ([x, y]: Pt): Pt => [x * cs - y * sn, x * sn + y * cs], B = ([x, y]: Pt): Pt => [x * cs + y * sn, -x * sn + y * cs];
  const ls = loops.map(l => l.map(R)), ys = ls.flat().map(p => p[1]), y0 = Math.min(...ys), y1 = Math.max(...ys), out: [Pt, Pt][] = [];
  const n = Math.floor((y1 - y0) / gap), off = ((y1 - y0) - n * gap) / 2 + gap / 2;
  for (let y = y0 + off; y < y1; y += gap) {
    const xs: number[] = [];
    for (const l of ls) for (let k = 0; k < l.length; k++) { const a = l[k]!, b = l[(k + 1) % l.length]!; if ((a[1] > y) !== (b[1] > y)) xs.push(a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1])); }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) if (xs[k + 1]! - xs[k]! > gap * 0.15) out.push([B([xs[k]!, y]), B([xs[k + 1]!, y])]);
  }
  return out;
}

/** Cut a world polyline into dashes of length d with gaps of length d. */
export function dashes(pts: Vec2[], d: number): Vec2[][] {
  const out: Vec2[][] = [];
  let cur: Vec2[] = [pts[0]!], on = true, left = d;
  for (let k = 1; k < pts.length; k++) {
    let a = pts[k - 1]!;
    const b = pts[k]!;
    for (let L = dist(a, b); L > 1e-12; L = dist(a, b)) {
      const s = Math.min(L, left), q = s === L ? b : add(a, mul(unit(sub(b, a)), s));
      if (on) cur.push(q);
      a = q; left -= s;
      if (left <= 1e-12) { if (on && cur.length > 1) out.push(cur); on = !on; cur = [q]; left = d; }
    }
  }
  if (on && cur.length > 1) out.push(cur);
  return out;
}

// --- pen ----------------------------------------------------------------------------------------

export class Pen {
  prims: Prim[] = [];
  fits: NonNullable<Geo["fits"]> = [];
  anchors: Record<string, Vec2> = {};
  argAnchors: NonNullable<Geo["argAnchors"]> = {};
  refs: Record<string, TkQuantity> = {};
  outline?: Vec2[];
  radius?: number;
  curve?: Vec2[];
  label?: NonNullable<Geo["label"]>;
  private lo: Pt = [Infinity, Infinity];
  private hi: Pt = [-Infinity, -Infinity];
  readonly f: Frame;
  readonly ctx: PartContext;
  constructor(f: Frame, ctx: PartContext) { this.f = f; this.ctx = ctx; }

  /** Local point -> world point. */
  at(x: number, y: number): Vec2 { return fp(this.f, x, y); }
  w(p: Pt): Vec2 { return fp(this.f, p[0], p[1]); }
  /** n screen px as a local length. */
  px(n: number): number { return px(this.ctx, n) / this.f.s; }
  /** Local length in screen px. */
  toPx(d: number): number { return d * this.f.s * this.ctx.view.scale; }
  private grow(pts: Pt[]) { for (const [x, y] of pts) { this.lo = [Math.min(this.lo[0], x), Math.min(this.lo[1], y)]; this.hi = [Math.max(this.hi[0], x), Math.max(this.hi[1], y)]; } }
  /** Local extent of everything drawn so far except text and arrows. */
  extent() { return { x0: this.lo[0], y0: this.lo[1], x1: this.hi[0], y1: this.hi[1] }; }

  line(a: Pt, b: Pt, color: string = C.ink, w = 1.4, dashed = false): this { this.grow([a, b]); this.prims.push(line(this.w(a), this.w(b), color, w, dashed)); return this; }
  poly(pts: Pt[], color: string = C.ink, w = 1.4, dashed = false): this {
    this.grow(pts);
    const W = pts.map(p => this.w(p));
    // A dashed curve is cut into dashes here: an SVG dash pattern restarts on every short segment and would look solid.
    if (dashed && W.length > 2) this.prims.push(...dashes(W, px(this.ctx, 4)).map(d => poly(d, color, w)));
    else this.prims.push(poly(W, color, w, false, dashed));
    return this;
  }
  /** Closed outline without fill. */
  loop(pts: Pt[], color: string = C.ink, w = 1.4, dashed = false): this { if (dashed) return this.poly([...pts, pts[0]!], color, w, true); this.grow(pts); this.prims.push(poly(pts.map(p => this.w(p)), color, w, true)); return this; }
  /** Filled region; the outline (when given) is drawn w px wide on top. */
  fill(pts: Pt[], fill: string, stroke = "none", w = 1.4): this {
    this.grow(pts);
    const W = pts.map(p => this.w(p));
    if (w === 1 || stroke === "none") this.prims.push(shape(W, fill, stroke));
    else this.prims.push(shape(W, fill, "none"), poly(W, stroke, w, true));
    return this;
  }
  circle(x: number, y: number, r: number, fill = "none", stroke: string = C.ink): this { this.grow([[x - r, y - r], [x + r, y + r]]); this.prims.push(circle(this.at(x, y), r * this.f.s, fill, stroke)); return this; }
  /** Shade the most recent filled shape so that it reads as solid. */
  shade(how: Parameters<typeof lit>[1]): this { for (let k = this.prims.length - 1; k >= 0; k--) { const q = this.prims[k]!; if ((q.k === "shape" || q.k === "circle") && q.fill !== "none") { this.prims[k] = lit(q, how); break; } } return this; }
  dot(x: number, y: number, color: string = C.ink, r = 2.4): this { this.prims.push(circle(this.at(x, y), px(this.ctx, r), color, color)); return this; }
  hatch(loops: Pt[][], gapPx = 7, angle = Math.PI / 4, color: string = C.steel, w = 0.8): this { for (const [a, b] of hatchLines(loops, this.px(gapPx), angle)) this.prims.push(line(this.w(a), this.w(b), color, w)); return this; }
  /** Arrow along a local polyline; the head is at the last point. */
  arrow(pts: Pt[], color: string = C.ink, w = 1.4, dashed = false, both = false): this { this.prims.push(...arrowPath(pts.map(p => this.w(p)), this.ctx, color, w, dashed, both)); return this; }
  /** Arrowhead alone, pointing along the local angle. */
  head(x: number, y: number, dir: number, color: string = C.ink): this { this.prims.push(head(this.at(x, y), fa(this.f, dir), color)); return this; }
  /** Upright text centred (or anchored) at a local point; `dx`, `dy` shift it in px (right, up). */
  text(x: number, y: number, t: string, o: { size?: number; color?: string; anchor?: "start" | "middle" | "end"; dx?: number; dy?: number } = {}): this {
    const q = this.at(x, y);
    this.prims.push(text(v(q.x + px(this.ctx, o.dx ?? 0), q.y + px(this.ctx, o.dy ?? 0)), t, o.size ?? 11, o.color ?? C.text, o.anchor ?? "middle"));
    return this;
  }
  /** Text at the first of several candidate spots that is clear of every line and text drawn so far (call it last). */
  place(t: string, spots: { x: number; y: number; anchor?: "start" | "middle" | "end"; dx?: number; dy?: number }[], o: { size?: number; color?: string } = {}): this {
    const obstacles = collidePrims(this.prims.filter(p => p.k !== "shape"), this.ctx);
    for (const s of [...spots, spots[0]!]) {
      this.text(s.x, s.y, t, { ...o, ...s });
      const mine = collidePrims([this.prims[this.prims.length - 1]!], this.ctx)[0]!;
      if (obstacles.every(q => shapeDistance(mine, q) >= 1.5)) return this;
      this.prims.pop();
    }
    return this.text(spots[0]!.x, spots[0]!.y, t, { ...o, ...spots[0] });
  }
  /** Text that must fit inside a local frame (E_INVALID_VALUE otherwise). */
  fit(x: number, y: number, t: string, frame: Pt[], size = 11, color: string = C.ink): this { this.prims.push(fittedText(this.fits, this.at(x, y), t, size, color, frame.map(p => this.w(p)))); return this; }
  anchor(name: string, x: number, y: number): this { this.anchors[name] = this.at(x, y); return this; }
  /** Closed outline (local) used by `inside` relations and centre labels. */
  body(pts: Pt[]): this { this.outline = pts.map(p => this.w(p)); return this; }
  setLabel(x: number, y: number, candidates: LabelPosition[], clearPx?: number): this { this.label = { at: this.at(x, y), candidates, clearPx }; return this; }
}

// --- placed parts drawn with a pen --------------------------------------------------------------

interface FrameP { rotation: number; scale: number; flip: boolean }
export interface SketchDef<P> {
  type: string; aliases?: string[]; category: Category; description: string;
  options?: Record<string, string>;
  /** Spec keys besides rotation/scale/flip. Default: the option names. */
  keys?: string[];
  /** Anchors besides center, top, bottom, left, right. */
  anchors?: string[];
  anchorArgs?: KitDef<P>["anchorArgs"];
  hooks?: KitDef<P>["hooks"];
  /** Which frame options the part takes: all, rotation only, scale only, or none. */
  frame?: "all" | "rotate" | "scale" | "none";
  props(spec: ElementSpec, ctx: PartContext): P;
  draw(pen: Pen, p: P, ctx: PartContext, inst: PartInstance<P & FrameP>): void;
  contactWith?: KitDef<P & FrameP>["contactWith"];
  touchPlacement?: boolean;
  labels?: boolean;
  /** Set the part's own text upright: names and symbols, not variables. Default: true for chemistry, logic, computing and biology. */
  upright?: boolean;
  elementRefs?: KitDef<P>["elementRefs"];
  link?(inst: PartInstance<P & FrameP>, get: LinkLookup, ctx: PartContext): void;
}
const FRAME_DOC: Record<string, string> = { rotation: "degrees, counter-clockwise (default 0)", scale: "size factor (default 1)", flip: "mirror top to bottom, before rotation (default false)" };
const BODY_ANCHORS = ["center", "top", "bottom", "left", "right"];
const TOP_LABEL: LabelPosition[] = ["above", "above-right", "above-left", "right", "left", "below", "below-right", "below-left"];

/** Register a placed part drawn with a Pen. */
export function sketch<P extends object>(d: SketchDef<P>): void {
  const mode = d.frame ?? "all", fk = mode === "all" ? ["rotation", "scale", "flip"] : mode === "rotate" ? ["rotation"] : mode === "scale" ? ["scale"] : [];
  const own = d.keys ?? Object.keys(d.options ?? {}).filter(k => k !== "color");
  definePart<P & FrameP>({
    type: d.type, aliases: d.aliases, category: d.category, description: d.description, positioning: "placed",
    options: { ...(d.options ?? {}), ...Object.fromEntries(fk.map(k => [k, FRAME_DOC[k]!])) },
    propKeys: [...own, ...fk],
    props: (s, ctx) => ({ ...d.props(s, ctx), rotation: fk.includes("rotation") ? angleProp(s, "rotation", ctx, 0) : 0, scale: fk.includes("scale") ? numProp(s, "scale", ctx, { default: 1, min: 0.05, max: 50 }) : 1, flip: fk.includes("flip") && boolProp(s, "flip") }) as P & FrameP,
    anchors: [...BODY_ANCHORS, ...(d.anchors ?? []).filter(a => !BODY_ANCHORS.includes(a))],
    anchorArgs: d.anchorArgs, hooks: d.hooks, contactWith: d.contactWith, touchPlacement: d.touchPlacement, labels: d.labels, elementRefs: d.elementRefs, link: d.link,
    geometry: (i, ctx) => {
      const pen = new Pen({ o: i.origin, rot: i.props.rotation, s: i.props.scale, flip: i.props.flip }, ctx);
      d.draw(pen, i.props, ctx, i);
      const e = pen.extent(), mx = (e.x0 + e.x1) / 2, my = (e.y0 + e.y1) / 2;
      const auto: Record<string, Vec2> = { center: pen.at(mx, my), top: pen.at(mx, e.y1), bottom: pen.at(mx, e.y0), left: pen.at(e.x0, my), right: pen.at(e.x1, my) };
      const bb = boxPrims(pen.prims, ctx);
      return { prims: d.upright ?? ["chemistry", "logic", "computing", "biology"].includes(d.category) ? pen.prims.map(upright) : pen.prims, fits: pen.fits, anchors: { ...auto, ...pen.anchors }, argAnchors: pen.argAnchors, outline: pen.outline, radius: pen.radius, curve: pen.curve, refs: pen.refs, label: pen.label ?? { at: v((bb.x0 + bb.x1) / 2, bb.y1), candidates: TOP_LABEL } };
    },
  });
}

// --- property helpers -----------------------------------------------------------------------------

/** A number or quantity of any dimension, for values shown or exposed to checks. */
export function qtyProp(s: ElementSpec, key: string, ctx: PartContext, def?: TkQuantity): TkQuantity {
  const raw = s[key];
  if (raw === undefined) { if (def) return def; fail("E_SCHEMA", [s.id], `${s.type} "${s.id}" needs "${key}"`, { path: propPath(s, key) }); }
  return evalQuantity(raw as NumLike, ctx.scope, propPath(s, key), [s.id]);
}
/** Evaluate one entry of a nested value (list item, object field) with a readable path. */
export const sub1 = (s: ElementSpec, key: string, val: unknown): ElementSpec => ({ ...s, [key]: val }) as ElementSpec;
/** A list of plain numbers. */
export function numList(s: ElementSpec, key: string, ctx: PartContext, o: { min?: number; max?: number; def?: number[]; lo?: number; hi?: number; integer?: boolean } = {}): number[] {
  const raw = s[key];
  if (raw === undefined && o.def) return o.def;
  if (!Array.isArray(raw)) fail("E_SCHEMA", [s.id], `"${key}" of "${s.id}" must be a list of numbers`, { path: propPath(s, key) });
  if (raw.length < (o.min ?? 1) || raw.length > (o.max ?? 200)) fail("E_INVALID_VALUE", [s.id], `"${key}" of "${s.id}" must have ${o.min ?? 1}-${o.max ?? 200} entries`, { path: propPath(s, key), measured: { count: raw.length } });
  return raw.map((x, k) => numProp(sub1(s, `${key}[${k}]`, x), `${key}[${k}]`, ctx, { min: o.lo, max: o.hi, integer: o.integer }));
}
/** The plain object at `spec[key][k]`, with its keys checked. */
export function objAt(s: ElementSpec, key: string, raw: unknown, allowed: string[]): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail("E_SCHEMA", [s.id], `"${key}" of "${s.id}" must be an object with ${allowed.join(", ")}`, { path: propPath(s, key) });
  for (const k of Object.keys(raw as object)) if (!allowed.includes(k)) fail("E_SCHEMA", [s.id], `"${key}.${k}" is not an option of "${s.id}"`, { path: `${propPath(s, key)}.${k}`, suggestion: `Options: ${allowed.join(", ")}.` });
  return raw as Record<string, unknown>;
}
export const bad = (s: { id: string }, msg: string, suggestion?: string, measured?: Record<string, unknown>): never => fail("E_INVALID_VALUE", [s.id], msg, { suggestion, measured });

export type { Geo, KitDef, PartContext, PartInstance, Prim, Vec2, ElementSpec, CollisionShape };
export { add, angleOf, dist, mul, perp, pointInPolygon, sub, unit };
