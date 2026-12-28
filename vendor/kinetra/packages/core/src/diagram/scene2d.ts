/**
 * 2D scene container. Provides a coordinate frame, viewport, and a
 * structured representation that downstream renderers consume.
 */

import { el, line, renderSvg, text } from "./primitives.js";
import type { SvgElement } from "./primitives.js";
import type { Color, Vec2 } from "./primitives.js";
import { LINE, TYPE, arrowHead, canShade, fitLine, frameOf, headId, inkExtent, labelMarkup as markup, pathPoints, shadeDef, shadeId, shaftDash, textExtent, textSpan } from "./visual.js";
import type { Extent, Shade } from "./visual.js";
import { finishText, isStructured, textMetrics, wrapText } from "../toolkit/formula.js";

export interface Scene2DModel {
  width: number;
  height: number;
  background?: Color;
  /** Equal world-unit scale on both axes by default. Disable only for plots. */
  preserveAspect?: boolean;
  /** Pixel inset reserved for titles, captions or annotations. */
  padding?: { left: number; right: number; top: number; bottom: number };
  /** World coordinates that map to the viewport. */
  world: { xMin: number; xMax: number; yMin: number; yMax: number };
  /** Optional title. */
  title?: string;
  /** Optional caption shown under the scene. */
  caption?: string;
  /** Title and caption sizes (px); the standard ones unless the caller had to step down. */
  textSizes?: { title: number; caption: number };
  /** Optional drawn axes flag. */
  axes?: { xLabel?: string; yLabel?: string; grid?: boolean };
  /** Trim the figure to its ink with even margins (templates and the toolkit do); coordinates stay as they are. */
  trim?: boolean;
  /** Structured shapes. */
  shapes: Scene2DShape[];
  /** Draw every label exactly where it is given, in shape order, without moving it clear of strokes (callers that place labels themselves). */
  fixedLabels?: boolean;
}

export type Scene2DShape =
  | { kind: "point"; at: Vec2; color?: Color; label?: string }
  | { kind: "segment"; from: Vec2; to: Vec2; color?: Color; width?: number; dashed?: boolean }
  | { kind: "vector"; at: Vec2; v: Vec2; label?: string; color?: Color; showComponents?: boolean; dashed?: boolean; width?: number }
  | { kind: "circle"; center: Vec2; r: number; fill?: Color; stroke?: Color; width?: number; shade?: Shade }
  | { kind: "rect"; origin: Vec2; size: { w: number; h: number }; fill?: Color; stroke?: Color; rx?: number; width?: number; shade?: Shade }
  | { kind: "arc"; center: Vec2; r: number; fromDeg: number; toDeg: number; color?: Color; width?: number }
  | { kind: "polygon"; points: Vec2[]; fill?: Color; stroke?: Color; width?: number; shade?: Shade }
  | { kind: "polyline"; points: Vec2[]; color?: Color; width?: number; dashed?: boolean }
  | { kind: "path"; d: string; space?: "world" | "view"; fill?: Color; stroke?: Color; width?: number }
  | { kind: "label"; at: Vec2; text: string; color?: Color; size?: number; anchor?: "start" | "middle" | "end"; offset?: { dx: number; dy: number }; upright?: boolean }
  | { kind: "group"; children: Scene2DShape[]; meta?: Record<string, unknown> };

export function newScene2D(opts: {
  width: number; height: number; world: { xMin: number; xMax: number; yMin: number; yMax: number };
  title?: string; caption?: string; background?: Color;
  preserveAspect?: boolean;
  padding?: { left: number; right: number; top: number; bottom: number };
  axes?: { xLabel?: string; yLabel?: string; grid?: boolean }; trim?: boolean;
}): Scene2DModel {
  return { ...opts, shapes: [] };
}

export function addShape(s: Scene2DModel, shape: Scene2DShape): void {
  s.shapes.push(shape);
}

/** Estimate pixel width of a text label at given font-size (heuristic). */
function textWidth(contents: string, size: number): number {
  return textMetrics(contents, size).w;
}

/**
 * Clamp a text anchor position so its bbox stays inside the viewport.
 * @param x anchor x (interpretation depends on anchor)
 * @param y baseline y
 * @param contents text content
 * @param size font-size
 * @param anchor text-anchor
 * @param offset additional (dx, dy) applied to anchor before clamping
 */
function clampText(s: Pick<Scene2DModel, "width" | "height">, x: number, y: number, contents: string, size: number, anchor: "start" | "middle" | "end", offset: { dx: number; dy: number }): { x: number; y: number } {
  const w = textWidth(contents, size);
  const m = textMetrics(contents, size), h = m.above + m.below;
  let left = x;
  if (anchor === "middle") left = x - w / 2;
  else if (anchor === "end") left = x - w;
  left += offset.dx;
  const top = y - m.above + offset.dy;
  let nx = left;
  if (nx < 2) nx = 2;
  if (nx + w > s.width - 2) nx = s.width - 2 - w;
  let ny = top;
  if (ny < 2) ny = 2;
  if (ny + h > s.height - 2) ny = s.height - 2 - h;
  // Convert clamped top-left back to anchor x. For "end" anchor: x = nx + w. For "middle": x = nx + w/2. For "start": x = nx.
  let ax: number;
  if (anchor === "middle") ax = nx + w / 2;
  else if (anchor === "end") ax = nx + w;
  else ax = nx;
  ax -= offset.dx;
  // Convert clamped top back to baseline y: y = ny + ascent. Then subtract offset.dy.
  const ay = ny + m.above - offset.dy;
  return { x: ax, y: ay };
}

/** A solid arrowhead `px` long whose point is at `tip`, facing along `dir` (world): a direction mark on a ray or a dimension line. */
export function headShape(s: Scene2DModel, tip: Vec2, dir: Vec2, color: Color, px = 10): Scene2DShape {
  const t = sceneTransform(s), l = Math.hypot(dir.x, dir.y) || 1, u = { x: dir.x / l, y: dir.y / l }, h = px / t.sx, w = h * 0.36, b = { x: tip.x - u.x * h, y: tip.y - u.y * h };
  return { kind: "polygon", points: [tip, { x: b.x - u.y * w, y: b.y + u.x * w }, { x: b.x + u.y * w, y: b.y - u.x * w }], fill: color, stroke: "none" };
}

/** Hatching behind a surface from `a` to `b`: short parallel strokes on the side of `n` (a unit normal). */
export function hatchShapes(s: Scene2DModel, a: Vec2, b: Vec2, n: Vec2, color: Color = "#666", spacing = 9, depth = 8): Scene2DShape[] {
  const k = 1 / sceneTransform(s).sx, L = Math.hypot(b.x - a.x, b.y - a.y), count = Math.max(2, Math.floor(L / (spacing * k))), u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
  return Array.from({ length: count }, (_, i): Scene2DShape => {
    const t = (i + 0.8) / count * L, p = { x: a.x + u.x * t, y: a.y + u.y * t };
    return { kind: "segment", from: p, to: { x: p.x + (n.x * depth - u.x * depth * 0.8) * k, y: p.y + (n.y * depth - u.y * depth * 0.8) * k }, color, width: LINE.construction };
  });
}

/** Map a world point to viewport (pixel) coordinates. y-axis points up. */
export function worldToView(s: Scene2DModel, p: Vec2): Vec2 {
  const t = sceneTransform(s);
  return { x: t.tx + p.x * t.sx, y: t.ty - p.y * t.sy };
}

export function sceneTransform(s: Scene2DModel) {
  const w = s.world;
  const p=s.padding ?? {left:0,right:0,top:0,bottom:0};
  const width=s.width-p.left-p.right,height=s.height-p.top-p.bottom;
  let sx = width / (w.xMax - w.xMin), sy = height / (w.yMax - w.yMin);
  if (s.preserveAspect !== false) sx = sy = Math.min(sx, sy);
  return { sx, sy, tx: p.left+(width - (w.xMax - w.xMin) * sx) / 2 - w.xMin * sx,
    ty: p.top+(height + (w.yMax - w.yMin) * sy) / 2 + w.yMin * sy };
}

export function viewToWorld(s: Scene2DModel, p: Vec2): Vec2 {
  const t = sceneTransform(s);
  const x = (p.x - t.tx) / t.sx;
  const y = (t.ty - p.y) / t.sy;
  return { x, y };
}

export function validateScene2D(s: Scene2DModel): void {
  if (![s.width, s.height, ...Object.values(s.world)].every(Number.isFinite)) throw new Error("Scene2D: dimensions and bounds must be finite");
  if (s.width <= 0 || s.height <= 0) throw new Error("Scene2D: width/height must be positive");
  if (s.world.xMax <= s.world.xMin) throw new Error("Scene2D: xMax must be greater than xMin");
  if (s.world.yMax <= s.world.yMin) throw new Error("Scene2D: yMax must be greater than yMin");
  if (Number.isNaN(s.width) || Number.isNaN(s.height)) throw new Error("Scene2D: NaN dimensions");
  if(s.padding && (!Object.values(s.padding).every(n=>Number.isFinite(n)&&n>=0) || s.padding.left+s.padding.right>=s.width || s.padding.top+s.padding.bottom>=s.height))throw new Error("Scene2D: invalid padding");
  const visit=(value:unknown):void=>{
    if(typeof value === "number" && !Number.isFinite(value)) throw new Error("Scene2D: geometry must be finite");
    if(value && typeof value === "object") for(const v of Object.values(value)) visit(v);
  };
  visit(s.shapes);
  const shapes=(items:Scene2DShape[])=>{for(const sh of items){
    if((sh.kind === "circle" || sh.kind === "arc") && sh.r<=0) throw new Error("Scene2D: radius must be positive");
    if(sh.kind === "rect" && (sh.size.w<=0 || sh.size.h<=0)) throw new Error("Scene2D: rectangle size must be positive");
    if(sh.kind === "path" && /NaN|Infinity/.test(sh.d)) throw new Error("Scene2D: path must contain finite coordinates");
    if(sh.kind === "group") shapes(sh.children);
  }};
  shapes(s.shapes);
}

export function renderScene2D(s: Scene2DModel): string {
  validateScene2D(s);
  const children: SvgElement[] = [];
  const ctx: Context = { labels: [], strokes: [], solids: [], shades: new Set() };
  // Axes
  if (s.axes) {
    const axisColor = "#777";
    const { xMin, xMax, yMin, yMax } = s.world;
    if (s.axes.grid) {
      const ticks = 8;
      for (let i = 1; i < ticks; i++) {
        const tx = xMin + ((xMax - xMin) * i) / ticks, ty = yMin + ((yMax - yMin) * i) / ticks;
        for (const [p, q] of [[{ x: tx, y: yMin }, { x: tx, y: yMax }], [{ x: xMin, y: ty }, { x: xMax, y: ty }]] as const) {
          const a = worldToView(s, p), b = worldToView(s, q);
          children.push(line(a.x, a.y, b.x, b.y, "#eee", 1));
          ctx.strokes.push({ a, b, hw: 0.5 });
        }
      }
    }
    // Each axis is drawn where it crosses the view; its name goes to its positive end, clear of everything else.
    const axis = (p: Vec2, q: Vec2, name: string, prefer: Vec2) => {
      const a = worldToView(s, p), b = worldToView(s, q);
      children.push(line(a.x, a.y, b.x, b.y, axisColor, LINE.dimension));
      ctx.strokes.push({ a, b, hw: 0.5 });
      ctx.labels.push({ text: name, size: TYPE.label, color: "#444", anchor: "middle", x: b.x + prefer.x, y: b.y + prefer.y + TYPE.label * 0.35, at: b, clear: true });
    };
    if (yMin <= 0 && yMax >= 0) axis({ x: xMin, y: 0 }, { x: xMax, y: 0 }, s.axes.xLabel ?? "x", { x: 14, y: 0 });
    if (xMin <= 0 && xMax >= 0) axis({ x: 0, y: yMin }, { x: 0, y: yMax }, s.axes.yLabel ?? "y", { x: 0, y: -13 });
  }
  // Shapes: geometry first, then every label placed clear of strokes and of the labels before it.
  for (const sh of s.shapes) pushShape(s, sh, children, ctx);
  const grown = placeLabels(s, ctx, children);
  const ink = inkExtent(children);
  // A caption much wider than a narrow drawing breaks into lines instead of widening the page.
  // The toolkit passes a title and caption it has already formatted and fitted.
  const T = !s.title ? undefined : s.fixedLabels ? { text: s.title, size: s.textSizes?.title ?? TYPE.title } : fitLine(markup(s.title), "title", s.width - 24);
  const K = !s.caption ? undefined : s.fixedLabels ? { text: s.caption, size: s.textSizes?.caption ?? TYPE.caption } : fitLine(markup(s.caption), "caption", Math.min(s.width - 24, Math.max(300, (ink.x1 - ink.x0) * 1.35)));
  let view = { x: 0, y: 0, w: s.width, h: s.height, titleY: 17, captionY: s.height - 8 }, sizes = { title: T?.size ?? TYPE.title, caption: K?.size ?? TYPE.caption };
  if (s.trim) view = frameOf(ink, s.width, s.height, T?.text, K?.text, grown || !s.fixedLabels, sizes);
  const cx = view.x + view.w / 2;
  if (T) children.unshift(text(cx, view.titleY, T.text, "#222", sizes.title, "middle", "Inter, system-ui, sans-serif", "600"));
  if (K) children.push(text(cx, view.captionY, K.text, "#555", sizes.caption, "middle"));
  const root: SvgElement = el("g", {}, children);
  const svg = renderSvg(root, { viewBox: `${view.x} ${view.y} ${view.w} ${view.h}`, width: view.w, height: view.h, background: s.background ?? "#fff" });
  // The toolkit finishes its own text (backdrops, scripts, italics) after its own passes.
  return s.fixedLabels ? svg : finishText(svg);
}

export type LabelRequest = {
  text: string; size: number; color: string; anchor: "start" | "middle" | "end"; x: number; y: number;
  /** The point the label names; candidates ring it. */
  at: Vec2;
  /** Other points it may be set beside (along an arrow's shaft), tried at a small extra cost. */
  also?: Vec2[];
  /** Unit direction (view) of an arrow ending at `at`: its label may also sit level with the tip, at one fixed gap. */
  along?: Vec2;
  /** Drawn without a backdrop. Every placed label is; only fixed labels carry one. */
  clear?: boolean; upright?: boolean;
};
export type InkSegment = { a: Vec2; b: Vec2; hw: number };
type Context = { labels: LabelRequest[]; strokes: InkSegment[]; solids: Vec2[][]; shades: Set<string> };
/** Holds a label for placement after all geometry, or draws it at its given spot when the scene asks for fixed labels. */
function queue(s: Scene2DModel, ctx: Context, out: SvgElement[], l: LabelRequest) {
  if (!l.text) return;
  if (!s.fixedLabels) return void ctx.labels.push({ ...l, text: wrapText(markup(l.text), l.size, Math.max(180, s.width * 0.35)) });
  const tc = clampText(s, l.x, l.y, l.text, l.size, l.anchor, { dx: 0, dy: 0 });
  if (!l.clear) {
    const m = textMetrics(l.text, l.size), w = m.w;
    const x = l.anchor === "middle" ? tc.x - w / 2 : l.anchor === "end" ? tc.x - w : tc.x;
    out.push(el("rect", { x: x - 1, y: tc.y - m.above, width: w + 2, height: m.above + m.below, fill: "#ffffff", stroke: "none" }));
  }
  out.push(labelText(tc.x, tc.y, l));
}
const labelText = (x: number, y: number, l: LabelRequest): SvgElement => {
  const t = text(x, y, l.text, l.color, l.size, l.anchor);
  if (l.upright) t.attrs["font-style"] = "normal";
  return t;
};
const pointSeg = (p: Vec2, a: Vec2, b: Vec2) => {
  const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
};
/** Exact distance from a box to a segment, 0 when they meet. */
function boxSeg(b: Extent, p: Vec2, q: Vec2): number {
  let lo = 0, hi = 1;
  for (const [a, d, min, max] of [[p.x, q.x - p.x, b.x0, b.x1], [p.y, q.y - p.y, b.y0, b.y1]] as const) {
    if (Math.abs(d) < 1e-12) { if (a < min || a > max) { lo = 1; hi = 0; } continue; }
    const t0 = (min - a) / d, t1 = (max - a) / d;
    lo = Math.max(lo, Math.min(t0, t1)); hi = Math.min(hi, Math.max(t0, t1));
  }
  if (lo <= hi) return 0;
  const out = (v: Vec2) => Math.hypot(Math.max(b.x0 - v.x, 0, v.x - b.x1), Math.max(b.y0 - v.y, 0, v.y - b.y1));
  return Math.min(out(p), out(q), ...[[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]].map(([x, y]) => pointSeg({ x: x!, y: y! }, p, q)));
}
const inside = (p: Vec2, poly: Vec2[]) => { let hit = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i]!, b = poly[j]!; if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) hit = !hit; } return hit; };
const segsMeet = (a: Vec2, b: Vec2, c: Vec2, d: Vec2) => { const k = (p: Vec2, q: Vec2, r: Vec2) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x); return k(a, b, c) * k(a, b, d) < 0 && k(c, d, a) * k(c, d, b) < 0; };

/** Clear distance (px) a placed label keeps from every stroke, solid shape and other label. */
const CLEAR = 3.5;
/** A label set farther than this from its point gets a leader line. */
const LEADER_FROM = 30;

/**
 * Places every label clear of all strokes, solid shapes and other labels. The
 * preferred spot wins when it is clear; otherwise the nearest clear spot
 * around the labelled point, and a leader line when that is far away. A
 * trimmed scene may use the paper outside its canvas, so a clear spot always
 * exists. Returns whether one was needed.
 */
export function placeLabels(s: Pick<Scene2DModel, "width" | "height" | "title" | "caption" | "trim">, ctx: Pick<Context, "labels" | "strokes" | "solids">, out: SvgElement[]): boolean {
  if (!ctx.labels.length) return false;
  type Spot = { x: number; y: number; box: Extent; cost: number; leader?: [Vec2, Vec2] };
  const W = s.width, H = s.height, top = s.title && !s.trim ? 22 : 2, foot = s.caption && !s.trim ? 22 : 2;
  const boxAt = (l: LabelRequest, x: number, y: number): Extent => { const { w, above, below } = textSpan(l.text, l.size), x0 = l.anchor === "middle" ? x - w / 2 : l.anchor === "end" ? x - w : x; return { x0, y0: y - above, x1: x0 + w, y1: y + below }; };
  const placed: (Spot | undefined)[] = ctx.labels.map(() => undefined);
  const near = ctx.strokes.map(q => ({ ...q, x0: Math.min(q.a.x, q.b.x) - q.hw, x1: Math.max(q.a.x, q.b.x) + q.hw, y0: Math.min(q.a.y, q.b.y) - q.hw, y1: Math.max(q.a.y, q.b.y) + q.hw }));
  const solids = ctx.solids.map(pts => ({ pts, x0: Math.min(...pts.map(p => p.x)), x1: Math.max(...pts.map(p => p.x)), y0: Math.min(...pts.map(p => p.y)), y1: Math.max(...pts.map(p => p.y)) }));
  const apart = (b: Extent, o: Extent, g: number) => b.x1 + g <= o.x0 || o.x1 + g <= b.x0 || b.y1 + g <= o.y0 || o.y1 + g <= b.y0;
  // Hard faults cost thousands, so they are only ever accepted when nothing clear exists.
  const faults = (b: Extent, self: number, meant = false): number => {
    let c = 0;
    for (const q of near) if (!apart(b, q, CLEAR)) { const d = boxSeg(b, q.a, q.b) - q.hw; if (d < CLEAR) c += 2000 + (CLEAR - d) * 100; }
    for (const q of solids) if (!apart(b, q, CLEAR)) { if (inside({ x: b.x0, y: b.y0 }, q.pts) || inside(q.pts[0]!, [{ x: b.x0, y: b.y0 }, { x: b.x1, y: b.y0 }, { x: b.x1, y: b.y1 }, { x: b.x0, y: b.y1 }]) || q.pts.some((p, i) => boxSeg(b, p, q.pts[(i + 1) % q.pts.length]!) < CLEAR)) c += 3000; }
    placed.forEach((o, i) => { if (!o || i === self) return; if (!apart(b, o.box, CLEAR + 1)) c += 4000; if (o.leader && boxSeg(b, ...o.leader) < CLEAR) c += 2500; });
    if (b.x0 < 2 || b.x1 > W - 2 || b.y0 < top || b.y1 > H - foot) c += !s.trim ? 5000 : meant ? 0 : 2;
    return c;
  };
  const spots = (l: LabelRequest): Spot[] => {
    const list: Spot[] = [], { w, above, below } = textSpan(l.text, l.size), h = isStructured(l.text) ? above + below : l.size * 1.15, off = l.anchor === "middle" ? w / 2 : l.anchor === "end" ? w : 0;
    const add = (cx: number, cy: number, cost: number) => { const x = cx - w / 2 + off, y = cy - h / 2 + above; list.push({ x, y, box: boxAt(l, x, y), cost }); };
    const nearby = l.at.x > -60 && l.at.x < W + 60 && l.at.y > -60 && l.at.y < H + 60;
    // A point far off the canvas must not stretch the page to reach it.
    const first = s.trim && nearby ? { x: l.x, y: l.y } : clampText(s, l.x, l.y, l.text, l.size, l.anchor, { dx: 0, dy: 0 });
    list.push({ ...first, box: boxAt(l, first.x, first.y), cost: 0 });
    const pc = { x: first.x - off + w / 2, y: first.y - above + h / 2 };
    if (l.along) for (const [k, side] of [1, -1].entries()) {
      const n = { x: -l.along.y * side, y: l.along.x * side }, sl = (v: number) => Math.max(-1, Math.min(1, v * 1.5));
      add(l.at.x + n.x * 9 + sl(n.x) * w / 2, l.at.y + n.y * 9 + sl(n.y) * h / 2, 1.6 + k * 0.2);
    }
    [l.at, ...(l.also ?? [])].forEach((at, n) => {
      const want = Math.atan2(pc.y - l.at.y, pc.x - l.at.x);
      for (const g of n ? [6, 11] : [6, 10, 15, 21, 29, 40, 54, 72, 95, 125, 170, 240, 340]) for (let k = 0; k < 32; k++) {
        const a = k * Math.PI / 16, ux = Math.cos(a), uy = Math.sin(a), sl = (v: number) => Math.max(-1, Math.min(1, v * 1.5));
        const turn = Math.abs(Math.atan2(Math.sin(a - want), Math.cos(a - want)));
        add(at.x + ux * g + sl(ux) * w / 2, at.y + uy * g + sl(uy) * h / 2, 1.5 + (g - 6) * 0.7 + turn * 2.2 + n * 2);
      }
    });
    return list;
  };
  const all = ctx.labels.map(spots);
  const leaderOf = (l: LabelRequest, b: Extent): [Vec2, Vec2] | undefined => {
    const to = { x: Math.max(b.x0 - 3, Math.min(b.x1 + 3, l.at.x)), y: Math.max(b.y0 - 3, Math.min(b.y1 + 5, l.at.y)) }, d = Math.hypot(to.x - l.at.x, to.y - l.at.y);
    if (d < LEADER_FROM || (l.also ?? []).some(p => boxSeg(b, p, p) < LEADER_FROM)) return undefined;
    return [{ x: l.at.x + (to.x - l.at.x) * 5 / d, y: l.at.y + (to.y - l.at.y) * 5 / d }, to];
  };
  // Later rounds let early labels move now that the others are known.
  for (let round = 0; round < 3; round++) ctx.labels.forEach((l, i) => {
    let best: Spot | undefined, score = Infinity;
    for (const o of all[i]!) {
      if (o.cost >= score) continue;
      let c = o.cost + faults(o.box, i, o.cost === 0);
      if (c >= score) continue;
      // The preferred spot is where the figure's author expects the label, so it needs no leader.
      const leader = o.cost === 0 ? undefined : leaderOf(l, o.box);
      if (leader) { c += 8; for (const q of near) if (segsMeet(leader[0], leader[1], q.a, q.b)) c += 5; placed.forEach((p, k) => { if (p && k !== i && boxSeg(p.box, ...leader) < 2) c += 2500; }); }
      if (c < score - 1e-9) { best = { ...o, leader }; score = c; }
    }
    placed[i] = best;
  });
  let grown = false;
  ctx.labels.forEach((l, i) => {
    const p = placed[i]!;
    if (p.box.x0 < 0 || p.box.y0 < 0 || p.box.x1 > W || p.box.y1 > H) grown = true;
    if (p.leader) out.push(line(p.leader[0].x, p.leader[0].y, p.leader[1].x, p.leader[1].y, "#777", LINE.construction));
    out.push(labelText(p.x, p.y, l));
  });
  return grown;
}

/** A fill, as a flat colour or as a reference to its shading gradient (defined once per figure). */
function paint(fill: Color | undefined, shade: Shade | undefined, out: SvgElement[], ctx: Context): string {
  if (!shade || !canShade(fill)) return fill ?? "none";
  const id = shadeId(shade, fill);
  if (!ctx.shades.has(id)) { ctx.shades.add(id); out.push(el("defs", {}, [shadeDef(shade, fill)])); }
  return `url(#${id})`;
}

function pushShape(s: Scene2DModel, sh: Scene2DShape, out: SvgElement[], ctx: Context): void {
  switch (sh.kind) {
    case "point": {
      const p = worldToView(s, sh.at);
      out.push(el("circle", { cx: p.x, cy: p.y, r: 3, fill: sh.color ?? "#222" }));
      ctx.strokes.push({ a: p, b: p, hw: 3 });
      if (sh.label) queue(s, ctx, out, { text: sh.label, size: TYPE.label, color: sh.color ?? "#222", anchor: "start", x: p.x + 7, y: p.y - 7, at: p, clear: true });
      return;
    }
    case "segment": {
      const a = worldToView(s, sh.from);
      const b = worldToView(s, sh.to);
      const attrs: Record<string, string | number> = { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: sh.color ?? "#222", "stroke-width": sh.width ?? 1, "stroke-linecap": "round" };
      if (sh.dashed) attrs["stroke-dasharray"] = "4 4";
      out.push(el("line", attrs));
      ctx.strokes.push({ a, b, hw: (sh.width ?? 1) / 2 });
      return;
    }
    case "polyline": {
      // One path, so its corners join and its dashes run on across vertices.
      const pts = sh.points.map(p => worldToView(s, p));
      if (pts.length < 2) return;
      const attrs: Record<string, string | number> = { d: pts.map((p, i) => `${i ? "L" : "M"} ${p.x} ${p.y}`).join(" "), fill: "none", stroke: sh.color ?? "#222", "stroke-width": sh.width ?? 1, "stroke-linecap": "round", "stroke-linejoin": "round" };
      if (sh.dashed) attrs["stroke-dasharray"] = "4 4";
      out.push(el("path", attrs));
      ring(ctx, pts, false, (sh.width ?? 1) / 2);
      return;
    }
    case "vector": {
      const a = worldToView(s, sh.at);
      const tip = worldToView(s, { x: sh.at.x + sh.v.x, y: sh.at.y + sh.v.y });
      const length = Math.hypot(tip.x - a.x, tip.y - a.y);
      if (length < 1e-10) return;
      const id = headId(sh.color ?? "#222", out.length, length);
      const h = arrowHead(length), hw = h.halfWidth;
      out.push(el("defs", {}, [el("marker", { id, markerWidth: h.length, markerHeight: 2 * hw, refX: h.length, refY: hw, orient: "auto-start-reverse", markerUnits: "userSpaceOnUse" }, [el("path", { d: `M0,0 L${h.length},${hw} L0,${2 * hw} Z`, fill: sh.color ?? "#222" })])]));
      out.push(el("line", {
        x1: a.x, y1: a.y, x2: tip.x, y2: tip.y,
        stroke: sh.color ?? "#222", "stroke-width": sh.width ?? LINE.vector,
        "marker-end": `url(#${id})`,
        "stroke-dasharray": shaftDash(length, sh.dashed),
      }));
      if (sh.showComponents) {
        const cc = "#888";
        out.push(line(a.x, a.y, tip.x, a.y, cc, LINE.construction, "4 4"));
        out.push(line(tip.x, a.y, tip.x, tip.y, cc, LINE.construction, "4 4"));
        ctx.strokes.push({ a, b: { x: tip.x, y: a.y }, hw: 0.4 }, { a: { x: tip.x, y: a.y }, b: tip, hw: 0.4 });
      }
      const u = { x: (tip.x - a.x) / length, y: (tip.y - a.y) / length }, back = { x: tip.x - u.x * h.length, y: tip.y - u.y * h.length };
      ctx.strokes.push({ a, b: tip, hw: (sh.width ?? LINE.vector) / 2 });
      ctx.solids.push([tip, { x: back.x - u.y * hw, y: back.y + u.x * hw }, { x: back.x + u.y * hw, y: back.y - u.x * hw }]);
      if (sh.label) {
        // Beyond the tip, on the line of the arrow, is where the eye looks first.
        const w = textExtent(sh.label, TYPE.label), d = 8;
        queue(s, ctx, out, { text: sh.label, size: TYPE.label, color: sh.color ?? "#222", anchor: "middle", x: tip.x + u.x * d + Math.max(-1, Math.min(1, u.x * 1.5)) * w / 2, y: tip.y + u.y * d + Math.max(-1, Math.min(1, u.y * 1.5)) * TYPE.label * 0.575 + TYPE.label * 0.275, at: tip, also: length > 40 ? [0.75, 0.5].map(t => ({ x: a.x + (tip.x - a.x) * t, y: a.y + (tip.y - a.y) * t })) : [], along: u, clear: true });
      }
      return;
    }
    case "circle": {
      const c = worldToView(s, sh.center);
      const t = sceneTransform(s), w = sh.width ?? LINE.body, rx = sh.r * t.sx, ry = sh.r * t.sy;
      out.push(el("ellipse", { cx: c.x, cy: c.y, rx, ry, fill: paint(sh.fill, sh.shade, out, ctx), stroke: sh.stroke ?? "#222", "stroke-width": w }));
      const pts = Array.from({ length: 48 }, (_, i) => ({ x: c.x + Math.cos((i * Math.PI) / 24) * rx, y: c.y + Math.sin((i * Math.PI) / 24) * ry }));
      ring(ctx, pts, true, w / 2);
      if (sh.fill && sh.fill !== "none") ctx.solids.push(pts);
      return;
    }
    case "rect": {
      const o = worldToView(s, sh.origin);
      const op = worldToView(s, { x: sh.origin.x + sh.size.w, y: sh.origin.y + sh.size.h });
      const w = sh.width ?? LINE.body;
      out.push(el("rect", { x: o.x, y: op.y, width: op.x - o.x, height: o.y - op.y, fill: paint(sh.fill, sh.shade, out, ctx), stroke: sh.stroke ?? "#222", "stroke-width": sh.stroke === "none" ? 1 : w, rx: sh.rx ?? 0 }));
      const pts = [{ x: o.x, y: op.y }, { x: op.x, y: op.y }, { x: op.x, y: o.y }, { x: o.x, y: o.y }];
      ring(ctx, pts, true, w / 2);
      if (sh.fill && sh.fill !== "none") ctx.solids.push(pts);
      return;
    }
    case "arc": {
      const steps = Math.max(2, Math.ceil(Math.abs(sh.toDeg - sh.fromDeg) / 3));
      const points = Array.from({ length: steps + 1 }, (_, i) => {
        const a = (sh.fromDeg + (sh.toDeg - sh.fromDeg) * i / steps) * Math.PI / 180;
        return worldToView(s, { x: sh.center.x + sh.r * Math.cos(a), y: sh.center.y + sh.r * Math.sin(a) });
      });
      out.push(el("path", { d: points.map((p, i) => `${i ? "L" : "M"} ${p.x} ${p.y}`).join(" "), fill: "none", stroke: sh.color ?? "#222", "stroke-width": sh.width ?? 1, "stroke-linejoin": "round" }));
      ring(ctx, points, false, (sh.width ?? 1) / 2);
      return;
    }
    case "polygon": {
      const pts = sh.points.map((p) => worldToView(s, p)), w = sh.width ?? LINE.body;
      const d = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ") + " Z";
      out.push(el("path", { d, fill: paint(sh.fill, sh.shade, out, ctx), stroke: sh.stroke ?? "#222", "stroke-width": sh.stroke === "none" ? 1 : w, "stroke-linejoin": "round" }));
      ring(ctx, pts, true, w / 2);
      if (sh.fill && sh.fill !== "none") ctx.solids.push(pts);
      return;
    }
    case "path": {
      const t = sceneTransform(s);
      const attrs: Record<string, string | number> = { d: sh.d, fill: sh.fill ?? "none", stroke: sh.stroke ?? "#222", "stroke-width": sh.width ?? 1, "stroke-linejoin": "round", "vector-effect": "non-scaling-stroke" };
      if (sh.space !== "view") attrs.transform = `matrix(${t.sx} 0 0 ${-t.sy} ${t.tx} ${t.ty})`;
      out.push(el("path", attrs));
      for (const sub of pathPoints(sh.d, 16)) ring(ctx, sh.space === "view" ? sub : sub.map(p => worldToView(s, p)), false, (sh.width ?? 1) / 2);
      return;
    }
    case "label": {
      const p = worldToView(s, sh.at);
      const dx = sh.offset?.dx ?? 0;
      const dy = sh.offset?.dy ?? 0;
      const sz = sh.size ?? TYPE.label;
      const anchor = sh.anchor ?? "start";
      // A label with an offset names the point it is offset from; without one it names its own middle.
      const at = dx || dy ? p : { x: p.x, y: p.y - sz * 0.35 };
      queue(s, ctx, out, { text: sh.text, size: sz, color: sh.color ?? "#222", anchor, x: p.x + dx, y: p.y + dy, at, upright: sh.upright });
      return;
    }
    case "group": {
      for (const c of sh.children) pushShape(s, c, out, ctx);
      return;
    }
  }
}

/** The edges of an outline, as strokes labels keep clear of. */
function ring(ctx: Context, pts: Vec2[], closed: boolean, hw: number) {
  for (let i = 1; i < pts.length; i++) ctx.strokes.push({ a: pts[i - 1]!, b: pts[i]!, hw });
  if (closed && pts.length > 2) ctx.strokes.push({ a: pts[pts.length - 1]!, b: pts[0]!, hw });
}
/**
 * Produce an SVG with a marker definition block so all vector arrowheads
 * render. The renderScene2D function uses marker ids; include the defs
 * string in the output by wrapping the scene in a slightly different root.
 */
export function renderScene2DWithArrows(s: Scene2DModel): string {
  return renderScene2D(s);
}
