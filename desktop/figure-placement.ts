import { boxOf, contrast, readDrawing, type Drawing, type Rect } from "./figure-geometry.ts";
import { auditDrawing, type FigureWarning } from "./figure-audit.ts";
import type { FigurePlaces } from "../core/illustration.ts";

/**
 * Where everything in a drawn figure is, for the AI that drew it. The shape is Kinetra's own `report.placement` (its
 * composition toolkit reports it for `compose`); for every other renderer Clem works the same thing out from the
 * drawing. `world` units are the ones the figure is written in, with +y up; a drawing without any has pixels only.
 */
export type Placement = {
  /** `yDown`: the figure's own y runs down the page (a circuit's grid), not up. */
  canvas: { yDown?: boolean; width: number; height: number; pxPerWorldUnit?: number; world?: { xMin: number; xMax: number; yMin: number; yMax: number } };
  parts: Record<string, { type?: string; box?: Rect; px?: Rect; anchors?: Record<string, [number, number]> }>;
  labels: { of: string; text: string; px: Rect; position?: string | [number, number]; leader?: unknown }[];
  free: Rect[];
  warnings: FigureWarning[];
};

const FREE_AREAS = 3;
/** The largest empty rectangles of a drawing, in view pixels: where another part or label would fit. */
export function freeAreas(d: Drawing, count = FREE_AREAS): Rect[] {
  const v = d.view, W = v.x1 - v.x0, H = v.y1 - v.y0, cols = 40, rows = Math.max(8, Math.min(60, Math.round((cols * H) / W))), cw = W / cols, ch = H / rows;
  const taken = Array.from({ length: rows }, () => new Uint8Array(cols));
  const fill = (r: Rect) => { for (let y = Math.max(0, Math.floor((r.y0 - v.y0) / ch)); y <= Math.min(rows - 1, Math.floor((r.y1 - v.y0) / ch)); y++) for (let x = Math.max(0, Math.floor((r.x0 - v.x0) / cw)); x <= Math.min(cols - 1, Math.floor((r.x1 - v.x0) / cw)); x++) taken[y][x] = 1; };
  for (const s of d.shapes) {
    if (s.kind === "text") fill(s.box);
    else if (s.kind === "stroke") { if (contrast(s.color, s.opacity) >= 1.3) for (const [a, b, c, e] of s.segs) { const n = Math.min(400, Math.max(1, Math.ceil(Math.hypot(c - a, e - b) / Math.min(cw, ch)))); for (let i = 0; i <= n; i++) { const x = a + ((c - a) * i) / n, y = b + ((e - b) * i) / n; if (x >= v.x0 && x <= v.x1 && y >= v.y0 && y <= v.y1) fill({ x0: x, y0: y, x1: x, y1: y }); } } }
    // A shape over nearly the whole figure is its paper, not something in the way.
    else if ((s.box.x1 - s.box.x0) * (s.box.y1 - s.box.y0) < 0.7 * W * H) fill(s.box);
  }
  const out: Rect[] = [];
  for (let k = 0; k < count; k++) {
    let best = { area: 0, x: 0, y: 0, w: 0, h: 0 };
    const heights = new Array(cols).fill(0);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) heights[x] = taken[y][x] ? 0 : heights[x] + 1;
      for (let x = 0; x < cols; x++) for (let e = x, h = Infinity; e < cols && heights[e]; e++) { h = Math.min(h, heights[e]); const w = e - x + 1; if (w * h > best.area && w * cw >= 40 && h * ch >= 24) best = { area: w * h, x, y: y - h + 1, w, h }; }
    }
    if (best.area < cols * rows * 0.015) break;
    const r = { x0: v.x0 + best.x * cw, y0: v.y0 + best.y * ch, x1: v.x0 + (best.x + best.w) * cw, y1: v.y0 + (best.y + best.h) * ch };
    out.push(r);
    for (let y = best.y; y < best.y + best.h; y++) taken[y].fill(1, best.x, best.x + best.w);
  }
  return out;
}

const flip = (r: Rect, k: number, x0: number, y1: number): Rect => ({ x0: x0 + r.x0 / k, x1: x0 + r.x1 / k, y0: y1 - r.y1 / k, y1: y1 - r.y0 / k });
/** A drawing's placement: `places` when core/illustration.ts drew it (world units), pixels otherwise. `deep`: a 3D picture, where lines pass behind text. */
export function placementOf(svg: string, places?: FigurePlaces, deep = false): Placement {
  const d = readDrawing(svg), v = d.view, width = v.x1 - v.x0, height = v.y1 - v.y0, k = places?.scale ?? 1;
  const px: Record<string, Rect> = {};
  for (const s of d.shapes) if (s.part && s.kind !== "text") px[s.part] = px[s.part] ? { x0: Math.min(px[s.part].x0, s.box.x0), y0: Math.min(px[s.part].y0, s.box.y0), x1: Math.max(px[s.part].x1, s.box.x1), y1: Math.max(px[s.part].y1, s.box.y1) } : { ...s.box };
  const free = freeAreas(d), warnings = auditDrawing(d, places ? { pxPerWorldUnit: k } : undefined).filter((w) => !deep || w.code !== "text-on-line");
  if (places) return {
    canvas: { width, height, pxPerWorldUnit: k, world: { xMin: places.x0, xMax: places.x0 + width / k, yMin: places.y1 - height / k, yMax: places.y1 } },
    parts: Object.fromEntries(Object.entries(places.parts).map(([id, p]) => [id, { ...p, ...(px[id] ? { px: px[id] } : {}) }])),
    labels: places.labels, free: free.map((r) => flip(r, k, places.x0, places.y1)), warnings,
  };
  const labels = d.shapes.flatMap((s) => (s.kind === "text" ? [{ of: s.part ?? "", text: s.text, px: s.box }] : []));
  return { canvas: { width, height }, parts: Object.fromEntries(Object.entries(px).map(([id, r]) => [id, { px: r }])), labels, free, warnings };
}

/** Converts view pixels to the figure's world units, or null for a figure that has none. */
export function toWorld(p: Placement): ((r: Rect) => Rect) | null {
  const { pxPerWorldUnit: k, world, width, height } = p.canvas;
  if (!k || !world) return null;
  if (p.canvas.yDown) { const at = Object.values(p.parts).find((q) => q.box && q.px), x = at ? at.box!.x0 - at.px!.x0 / k : world.xMin, y = at ? at.box!.y0 - at.px!.y0 / k : world.yMin; return (r) => ({ x0: x + r.x0 / k, y0: y + r.y0 / k, x1: x + r.x1 / k, y1: y + r.y1 / k }); }
  // A part known both ways gives the exact offset; otherwise the world is centred in the canvas, as Kinetra draws it.
  const known = Object.values(p.parts).find((q) => q.box && q.px && Math.abs(q.px.x1 - q.px.x0 - (q.box.x1 - q.box.x0) * k) < 1 && Math.abs(q.px.y1 - q.px.y0 - (q.box.y1 - q.box.y0) * k) < 1);
  const x0 = known ? known.box!.x0 - known.px!.x0 / k : world.xMin - (width / k - (world.xMax - world.xMin)) / 2, y1 = known ? known.box!.y1 + known.px!.y0 / k : world.yMax + (height / k - (world.yMax - world.yMin)) / 2;
  return (r) => flip(r, k, x0, y1);
}

const PARTS = 24, LABELS = 24;
/**
 * The map as the AI reads it: a few short lines rather than JSON, since it comes with every drawing. `only` names parts
 * to give in full (with their anchors); `full` lists everything.
 */
export function mapText(p: Placement, { full = false, only }: { full?: boolean; only?: string[] } = {}) {
  const world = toWorld(p), k = p.canvas.pxPerWorldUnit, digits = world && k ? Math.max(0, Math.min(12, Math.ceil(Math.log10(k)))) : 0;
  const n = (v: number) => { const a = Math.abs(v); return a && (a >= 1e6 || a < 1e-3) ? v.toExponential(2) : String(+v.toFixed(Math.min(3, digits))); };
  // A part known only by its origin is given as that point.
  const box = (r: Rect) => r.x0 === r.x1 && r.y0 === r.y1 ? `at ${n(r.x0)},${n(r.y0)}` : `${n(r.x0)},${n(r.y0)}..${n(r.x1)},${n(r.y1)}`, at = (r?: Rect, px?: Rect) => (r && world ? box(r) : px ? box(world ? world(px) : px) : "");
  const cut = <T,>(list: T[], most: number, what: string) => ({ shown: full ? list : list.slice(0, most), more: !full && list.length > most ? ` (+${list.length - most} more ${what})` : "" });
  const w = p.canvas.world, all = Object.entries(p.parts), chosen = only?.length ? all.filter(([id]) => only.includes(id)) : all;
  const parts = cut(chosen, PARTS, "parts"), labels = cut(only?.length ? p.labels.filter((l) => only.includes(l.of)) : p.labels, LABELS, "labels");
  const anchors = (a?: Record<string, [number, number]>) => (a && only?.length ? ` anchors ${Object.entries(a).slice(0, 24).map(([name, [x, y]]) => `${name} ${n(x)},${n(y)}`).join(" ")}` : "");
  return [
    w && k ? `canvas x ${n(w.xMin)}..${n(w.xMax)}, y ${n(w.yMin)}..${n(w.yMax)} (+y ${p.canvas.yDown ? "down" : "up"}), ${+k.toPrecision(4)} px/unit` : `canvas ${Math.round(p.canvas.width)} × ${Math.round(p.canvas.height)} px (y down)`,
    parts.shown.length ? `parts x0,y0..x1,y1: ${parts.shown.map(([id, q]) => `${id}${q.type && !id.startsWith(q.type) ? ` (${q.type})` : ""} ${at(q.box, q.px)}${anchors(q.anchors)}`).join("; ")}${parts.more}` : "",
    labels.shown.length ? `labels: ${labels.shown.map((l) => ({ ...l, text: l.text.replace(/\s+/g, " ") })).map((l) => `${l.of && l.of !== l.text ? l.of + " " : ""}"${l.text.length > 40 ? l.text.slice(0, 39) + "…" : l.text}"${typeof l.position === "string" && l.position ? " " + l.position : ""} ${at(undefined, l.px)}${l.leader ? " with leader" : ""}`).join("; ")}${labels.more}` : "",
    p.free.length ? `free: ${p.free.slice(0, FREE_AREAS).map((r) => box(r)).join("; ")}` : "",
  ].filter(Boolean).join("\n");
}

/**
 * Stands in for Kinetra's `report.placement` until the vendored toolkit reports it: the canvas, each part's origin and
 * named points, and the labels, from what `compose` reports today. Parts have no outline here, so their boxes are the
 * extent of their points.
 */
export function placementFromReport(report: any): Placement | undefined {
  const c = report?.canvas;
  if (!c?.width || !c.pxPerWorldUnit) return undefined;
  const point = (v: any): v is { x: number; y: number } => v && Number.isFinite(v.x) && Number.isFinite(v.y), k = c.pxPerWorldUnit;
  const parts = Object.fromEntries((report.elements || []).map((e: any) => {
    const named = Object.entries(e.points || {}).filter((q): q is [string, any] => point(q[1])), pts = [e.origin, ...Object.values(e.points || {}).flat()].filter(point).map((q: any) => [q.x, q.y] as [number, number]);
    return [e.id, { type: e.type, ...(pts.length ? { box: boxOf(pts) } : {}), anchors: Object.fromEntries(named.map(([name, q]) => [name, [q.x, q.y] as [number, number]])) }];
  }));
  const labels = (report.labels || []).map((l: any) => ({ of: l.owner, text: l.text, px: l.box, position: l.position, leader: !!l.leader }));
  return { canvas: { width: c.width, height: c.height, pxPerWorldUnit: k, world: c.world }, parts, labels, free: [], warnings: [] };
}
/** Free areas read from the finished drawing, for a placement that has none. */
export function withFree(p: Placement, svg: string): Placement {
  if (p.free.length) return p;
  const world = toWorld(p), free = freeAreas(readDrawing(svg));
  return { ...p, free: world ? free.map(world) : free };
}
