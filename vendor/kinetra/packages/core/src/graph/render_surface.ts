/**
 * Surface plots from expressions: z = f(x, y), or a parametric surface, drawn as
 * a lit solid in a numbered box, with points and curves on it. The drawing itself
 * is in surface.ts; this file samples the expressions and writes the SVG.
 */

import type { Expr } from "../math/expression.js";
import { evaluate } from "../math/eval.js";
import { fitLine, labelMarkup, textSpan } from "../diagram/visual.js";
import { finishText } from "../toolkit/formula.js";
import { paintItems, sampleSurface, stillGraph, surfaceHeights } from "./surface.js";
import type { GraphBounds, GraphCamera, GraphPen, GraphPoint, GraphStyle, GraphTextStyle, GraphVec, SurfaceMesh } from "./surface.js";

export interface SurfaceSpec {
  /** The height as a function of x and y or, with `x` and `y` given, one coordinate of a parametric surface. */
  z: Expr;
  x?: Expr;
  y?: Expr;
  /** The names of the two variables; "x" and "y" unless given. */
  vars?: [string, string];
  /** The range of each variable. */
  ranges: [[number, number], [number, number]];
  /** One colour for the whole surface; without it the surface is coloured by height. */
  color?: string;
  /** Below 0.6 the surface is see-through. */
  opacity?: number;
  /** A stronger mesh. */
  wireframe?: boolean;
  /** Cells along each side, 8 to 90. */
  resolution?: number;
}
export interface SurfacePlotSpec {
  title?: string;
  surfaces: SurfaceSpec[];
  points?: { at: GraphVec; label?: string; color?: string }[];
  curves?: { x: Expr; y: Expr; z: Expr; var: string; range: [number, number]; color?: string; dashed?: boolean }[];
  xLabel?: string;
  yLabel?: string;
  zLabel?: string;
  /** The heights shown; a surface z = f(x, y) ends in a clean edge at them. */
  zRange?: [number, number];
  /** One scale on all three axes, so a sphere looks round. */
  equal?: boolean;
  camera?: Partial<GraphCamera>;
}
export interface SurfaceRenderOptions { width?: number; height?: number; background?: string; fontFamily?: string }

const n = (v: number) => String(Math.round(v * 10) / 10);
const escapeXml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

class SvgGraphPen implements GraphPen {
  readonly w: number;
  readonly h: number;
  private readonly font: string;
  readonly parts: string[] = [];
  constructor(w: number, h: number, font: string) { this.w = w; this.h = h; this.font = font; }
  private attrs(s: GraphStyle) {
    const width = s.width ?? 1.5;
    return `fill="${s.fill ?? "none"}"${s.stroke ? ` stroke="${s.stroke}" stroke-width="${width}"${width < 1 ? "" : ` stroke-linecap="round" stroke-linejoin="round"`}` : ""}${s.dash ? ` stroke-dasharray="${s.dash.join(" ")}"` : ""}${s.alpha !== undefined && s.alpha < 1 ? ` opacity="${+s.alpha.toFixed(2)}"` : ""}`;
  }
  path(points: GraphPoint[], s: GraphStyle, closed = false) {
    if (points.length > 1) this.parts.push(`<path d="M${points.map(p => `${n(p[0])} ${n(p[1])}`).join("L")}${closed ? "Z" : ""}" ${this.attrs(s)}/>`);
  }
  circle(x: number, y: number, r: number, s: GraphStyle) { this.parts.push(`<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" ${this.attrs(s)}/>`); }
  text(x: number, y: number, value: string, s: GraphTextStyle = {}) {
    this.parts.push(`<text x="${n(x)}" y="${n(y)}" text-anchor="${s.align ?? "start"}" font-family="${this.font}" font-size="${s.size ?? 12}"${s.weight ? ` font-weight="${s.weight}"` : ""} fill="${s.color ?? "#222"}">${escapeXml(labelMarkup(value))}</text>`);
  }
}

const valueOf = (e: Expr, vars: Record<string, number>) => { try { const v = evaluate(e, { vars }); return typeof v === "number" ? v : NaN; } catch { return NaN; } };
const checkRange = (r: readonly number[] | undefined, what: string) => { if (!r || r.length !== 2 || !r.every(Number.isFinite) || r[0]! >= r[1]!) throw new Error(`${what} needs a range [min, max] with min < max`); };

/** Draws surfaces as a standalone SVG. Throws when a range is empty or a surface has no real values, so a blank box is never returned. */
export function renderSurfaceSvg(spec: SurfacePlotSpec, opts: SurfaceRenderOptions = {}): string {
  const width = opts.width ?? 640, height = opts.height ?? 480, bg = opts.background ?? "#ffffff", font = opts.fontFamily ?? "Arial, Helvetica, sans-serif";
  if (!spec.surfaces?.length) throw new Error("A surface plot needs at least one surface");
  if (spec.zRange) checkRange(spec.zRange, "The z axis");
  const meshes: SurfaceMesh[] = spec.surfaces.map((s, i) => {
    const [u, v] = s.vars ?? ["x", "y"], [ur, vr] = s.ranges ?? [], size = Math.max(8, Math.min(90, Math.round(s.resolution ?? 48)));
    checkRange(ur, `Surface ${i + 1}`); checkRange(vr, `Surface ${i + 1}`);
    const graph = !s.x && !s.y, pos = sampleSurface((a, b) => valueOf(s.z, { [u]: a, [v]: b }), ur, vr, size);
    if (!graph) for (let k = 0; k < pos.length; k += 3) {
      const vars = { [u]: pos[k]!, [v]: pos[k + 1]! }, x = s.x ? valueOf(s.x, vars) : pos[k]!, y = s.y ? valueOf(s.y, vars) : pos[k + 1]!;
      pos[k] = x; pos[k + 1] = y;
    }
    if (!pos.some((_, k) => k % 3 === 2 && Number.isFinite(pos[k - 2]!) && Number.isFinite(pos[k - 1]!) && Number.isFinite(pos[k]!))) throw new Error(`Surface ${i + 1} has no real values on its range`);
    return { rows: size + 1, cols: size + 1, pos, color: s.color ?? "#2d70b3", opacity: s.opacity ?? 1, dim: 1, colormap: !s.color, wire: !!s.wireframe, clip: graph };
  });
  const curves = (spec.curves ?? []).map((c, i) => {
    checkRange(c.range, `Curve ${i + 1}`);
    const runs: GraphVec[][] = [[]];
    for (let k = 0; k <= 240; k++) {
      const vars = { [c.var]: c.range[0] + (c.range[1] - c.range[0]) * k / 240 }, p: GraphVec = [valueOf(c.x, vars), valueOf(c.y, vars), valueOf(c.z, vars)];
      if (p.every(Number.isFinite)) runs.at(-1)!.push(p); else if (runs.at(-1)!.length) runs.push([]);
    }
    return { ...c, runs: runs.filter(r => r.length > 1) };
  });

  // The box holds everything drawn, with a little air; stated heights are kept exactly.
  const lo: GraphVec = [Infinity, Infinity, Infinity], hi: GraphVec = [-Infinity, -Infinity, -Infinity];
  const grow = (i: number, v: number) => { if (Number.isFinite(v)) { lo[i] = Math.min(lo[i]!, v); hi[i] = Math.max(hi[i]!, v); } };
  for (const m of meshes) {
    for (let k = 0; k < m.pos.length; k++) if (k % 3 < 2) grow(k % 3, m.pos[k]!);
    for (const z of surfaceHeights(m.pos) ?? []) grow(2, z);
  }
  for (const p of [...(spec.points ?? []).map(p => p.at), ...curves.flatMap(c => c.runs.flat())]) p.forEach((v, i) => grow(i, v));
  if (spec.zRange) { lo[2] = spec.zRange[0]; hi[2] = spec.zRange[1]; }
  else { const air = (hi[2] - lo[2]) * 0.05 || 0.5; lo[2] -= air; hi[2] += air; }
  for (const i of [0, 1]) if (hi[i] === lo[i]) { lo[i] = lo[i]! - 0.5; hi[i] = hi[i]! + 0.5; }
  const bounds: GraphBounds = { x: [lo[0], hi[0]], y: [lo[1], hi[1]], z: [lo[2], hi[2]] };
  // A pole is held just past the box, where the surface is cut off.
  const span = bounds.z[1] - bounds.z[0];
  for (const m of meshes) if (m.clip) for (let k = 2; k < m.pos.length; k += 3) if (!Number.isNaN(m.pos[k])) m.pos[k] = Math.max(bounds.z[0] - span, Math.min(bounds.z[1] + span, m.pos[k]!));

  const title = spec.title ? fitLine(labelMarkup(spec.title), "title", width - 24) : undefined, box = title ? textSpan(title.text, title.size) : undefined, top = box ? Math.ceil(box.above + box.below + 16) : 0;
  const pen = new SvgGraphPen(width, height - top, font);
  const palette = { grid: "#e3e6ea", axis: "#8a9098", soft: "#4a4f57", bg };
  const graph = stillGraph(pen, { bounds, equal: spec.equal ?? false, axes: true, labels: { x: spec.xLabel, y: spec.yLabel, z: spec.zLabel }, camera: { azimuth: 35, elevation: 26, zoom: 1, ...spec.camera }, meshes, palette });
  paintItems(graph.items);
  for (const c of curves) for (const r of c.runs) graph.stroke(r, { stroke: c.color ?? "#c74440", width: 2.4, dash: c.dashed ? [5, 6] : undefined });
  for (const p of spec.points ?? []) {
    const q = graph.project(p.at), color = p.color ?? "#c74440";
    // A point behind a surface is an open ring.
    if (graph.hidden(q)) pen.circle(q[0], q[1], 5, { stroke: color, width: 1.6, alpha: 0.75 });
    else { pen.circle(q[0], q[1], 7.3, { fill: bg }); pen.circle(q[0], q[1], 5.5, { fill: color }); }
  }
  for (const p of spec.points ?? []) if (p.label) graph.label(p.at, p.label, 12, p.color ?? "#c74440");
  return finishText(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"><rect x="0" y="0" width="${width}" height="${height}" fill="${bg}"/>${title ? `<text x="${width / 2}" y="${n(10 + box!.above)}" text-anchor="middle" font-family="${font}" font-size="${title.size}" font-weight="600" fill="#222">${escapeXml(title.text)}</text>` : ""}<g transform="translate(0 ${top})">${pen.parts.join("")}</g></svg>`);
}
