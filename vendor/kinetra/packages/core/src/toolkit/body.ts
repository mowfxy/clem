/**
 * What a part measures. `drawnBox` is everything a part paints, without
 * stroke widths, so a 1.4 wide block measures exactly 1.4. `bodyBox` leaves
 * out the decorations around the symbol (a state's start arrow, terminal
 * marks, tick labels): it is the closed outline when the part has one, else
 * the drawn geometry without text and arrows. World units.
 */
import type { Scene2DShape } from "../diagram/scene2d.js";
import type { Vec2 } from "../diagram/primitives.js";
import type { Box } from "./geometry.js";
import { unionBox } from "./geometry.js";
import { ARROW_HEAD, textBoxPolygon } from "./parts.js";
import type { PartContext, PartDefinition, PartInstance } from "./parts.js";

export const EMPTY_BOX: Box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
export const isEmptyBox = (b: Box): boolean => !(b.x1 >= b.x0 && b.y1 >= b.y0);
export const boxOfPoints = (pts: Vec2[]): Box => pts.reduce((b, p) => ({ x0: Math.min(b.x0, p.x), y0: Math.min(b.y0, p.y), x1: Math.max(b.x1, p.x), y1: Math.max(b.y1, p.y) }), EMPTY_BOX);
export const boxCentre = (b: Box): Vec2 => ({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 });
export const moveBox = (b: Box, d: Vec2): Box => ({ x0: b.x0 + d.x, y0: b.y0 + d.y, x1: b.x1 + d.x, y1: b.y1 + d.y });

/** World box -> view px box (y flips). */
export function toViewBox(b: Box, ctx: PartContext): Box {
  const lo = ctx.view.toView({ x: b.x0, y: b.y1 }), hi = ctx.view.toView({ x: b.x1, y: b.y0 });
  return { x0: lo.x, y0: lo.y, x1: hi.x, y1: hi.y };
}
/** View px box -> world box. */
export function toWorldBox(b: Box, ctx: PartContext): Box {
  const lo = ctx.view.toWorld({ x: b.x0, y: b.y1 }), hi = ctx.view.toWorld({ x: b.x1, y: b.y0 });
  return { x0: lo.x, y0: lo.y, x1: hi.x, y1: hi.y };
}

/** Points that bound one Scene2D shape (world), stroke width excluded. Undefined for raw paths. */
function shapeExtent(sh: Scene2DShape, ctx: PartContext): Vec2[] | undefined {
  const W = (p: Vec2) => ctx.view.toWorld(p), r3 = 3 / ctx.view.scale;
  switch (sh.kind) {
    case "point": return [{ x: sh.at.x - r3, y: sh.at.y - r3 }, { x: sh.at.x + r3, y: sh.at.y + r3 }];
    case "segment": return [sh.from, sh.to];
    case "vector": {
      const tip = { x: sh.at.x + sh.v.x, y: sh.at.y + sh.v.y }, l = Math.hypot(sh.v.x, sh.v.y);
      if (l === 0) return [sh.at];
      const u = { x: sh.v.x / l, y: sh.v.y / l }, k = 1 / ctx.view.scale, n = { x: -u.y, y: u.x };
      const at = (f: number, s: number) => ({ x: tip.x + (u.x * f + n.x * s) * k, y: tip.y + (u.y * f + n.y * s) * k });
      return [sh.at, at(ARROW_HEAD.forward, 0), at(-ARROW_HEAD.back, ARROW_HEAD.halfWidth), at(-ARROW_HEAD.back, -ARROW_HEAD.halfWidth)];
    }
    case "circle": return [{ x: sh.center.x - sh.r, y: sh.center.y - sh.r }, { x: sh.center.x + sh.r, y: sh.center.y + sh.r }];
    case "rect": return [sh.origin, { x: sh.origin.x + sh.size.w, y: sh.origin.y + sh.size.h }];
    case "arc": {
      const n = Math.max(2, Math.ceil(Math.abs(sh.toDeg - sh.fromDeg) / 3));
      return Array.from({ length: n + 1 }, (_, k) => { const a = (sh.fromDeg + (sh.toDeg - sh.fromDeg) * k / n) * Math.PI / 180; return { x: sh.center.x + sh.r * Math.cos(a), y: sh.center.y + sh.r * Math.sin(a) }; });
    }
    case "polygon": return sh.points;
    case "label": { const v = ctx.view.toView(sh.at); return textBoxPolygon(v.x, v.y, sh.text, sh.size ?? 12, sh.anchor ?? "middle").map(W); }
    case "group": { const all = sh.children.map(c => shapeExtent(c, ctx)); return all.some(a => !a) ? undefined : all.flat() as Vec2[]; }
    default: return undefined;
  }
}

function extent(shapes: Scene2DShape[], ctx: PartContext): Box | undefined {
  let b = EMPTY_BOX;
  for (const sh of shapes) { const pts = shapeExtent(sh, ctx); if (!pts) return undefined; b = unionBox(b, boxOfPoints(pts)); }
  return b;
}

/** Everything the part paints (text and arrowheads included), stroke widths excluded. */
export function drawnBox(def: PartDefinition, inst: PartInstance, ctx: PartContext): Box {
  if (def.members) return def.box(inst, ctx);
  const b = extent(def.draw(inst, ctx), ctx);
  return b && !isEmptyBox(b) ? b : def.box(inst, ctx);
}

/** The part's body without its decorations. */
export function bodyBox(def: PartDefinition, inst: PartInstance, ctx: PartContext): Box {
  if (def.body) return def.body(inst, ctx);
  const o = def.outline?.(inst);
  if (o && o.length > 2) return boxOfPoints(o);
  if (def.positioning === "points") return drawnBox(def, inst, ctx);
  const shapes = def.draw(inst, ctx), solid = shapes.filter(s => s.kind !== "label" && s.kind !== "vector");
  const b = extent(solid.length ? solid : shapes, ctx);
  return b && !isEmptyBox(b) ? b : def.box(inst, ctx);
}

/**
 * The box that gaps are measured from. By default the body, so a start arrow
 * or a ring never shifts the spacing; a plot counts its tick labels and axis
 * titles, which need the room. "body" and "box" force one or the other.
 */
export function gapBox(def: PartDefinition, inst: PartInstance, ctx: PartContext, measure?: "body" | "box"): Box {
  return measure === "box" || measure === undefined && (def.type === "axes" || def.type === "polarAxes") ? def.box(inst, ctx) : bodyBox(def, inst, ctx);
}
