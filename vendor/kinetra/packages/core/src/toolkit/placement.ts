/**
 * Placement map: where every part and label landed, the free areas left, and
 * tidiness warnings (tidiness.ts). It is built from the resolved layout, on
 * success and on any failure that got as far as resolving, so an author can
 * see where things are and what to move.
 *
 * `box` is what the part paints, without stroke widths, in world units (+y
 * up); `px` is the same box in view pixels (y down). `body` is added when the
 * part has decorations around its body (a start arrow, tick labels).
 */
import type { Vec2 } from "../diagram/primitives.js";
import { bodyBox, drawnBox, isEmptyBox, toViewBox, toWorldBox } from "./body.js";
import { ToolkitFailure } from "./errors.js";
import type { Allowances, Body } from "./gate.js";
import { shapeBox, shapeDistance } from "./geometry.js";
import type { Box, CollisionShape } from "./geometry.js";
import type { ModelEdit } from "./edit.js";
import type { PlacedLabel } from "./labels.js";
import type { PartContext } from "./parts.js";
import type { Resolved } from "./resolver.js";
import { plainLabelText } from "./text_metrics.js";
import { tidinessWarnings } from "./tidiness.js";
import type { ComposeModel } from "./types.js";

export interface PlacementPart {
  type: string;
  /** World units, +y up. */
  box: Box;
  /** The same box in view pixels, y down. */
  px: Box;
  /** Body without decorations, only when it differs from `box` by more than a pixel. */
  body?: Box;
  anchors: Record<string, [number, number]>;
  /** Corner points of a connector's route. */
  path?: [number, number][];
  /** Layout containers: the elements they position. */
  items?: string[];
}
export interface PlacementLabel { of: string; text: string; px: Box; position: string; leader: boolean }
export interface PlacementWarning {
  code: string;
  elements: string[];
  message: string;
  measured?: Record<string, unknown>;
  suggestion?: string;
  /** Edits for editModel() that resolve the warning, when they can be worked out. */
  fix?: ModelEdit[];
}
export interface Placement {
  canvas: { width: number; height: number; pxPerWorldUnit: number; world: { xMin: number; xMax: number; yMin: number; yMax: number } };
  parts: Record<string, PlacementPart>;
  labels: PlacementLabel[];
  free: Box[];
  warnings: PlacementWarning[];
}

export interface PlacementInput {
  model: ComposeModel;
  canvas: { width: number; height: number; pxPerWorldUnit: number; world: { xMin: number; xMax: number; yMin: number; yMax: number } };
  ctx: PartContext;
  res: Resolved;
  /** False when resolving stopped part-way: only the parts resolved so far are listed. */
  complete: boolean;
  bodies: Body[];
  allow?: Allowances;
  labels: PlacedLabel[];
}

/** Rounds to `digits` decimals, without a negative zero. */
export const roundTo = (x: number, digits: number): number => { const k = 10 ** digits, r = Math.round(x * k) / k; return r === 0 ? 0 : r; };
const roundBox = (b: Box, digits: number): Box => ({ x0: roundTo(b.x0, digits), y0: roundTo(b.y0, digits), x1: roundTo(b.x1, digits), y1: roundTo(b.y1, digits) });

export function buildPlacement(input: PlacementInput): Placement {
  const { ctx, res, canvas } = input;
  // World numbers are good to about a twentieth of a pixel.
  const digits = Math.max(0, Math.ceil(Math.log10(canvas.pxPerWorldUnit * 10)));
  const W = (p: Vec2): [number, number] => [roundTo(p.x, digits), roundTo(p.y, digits)];
  const parts: Placement["parts"] = {};
  for (const id of res.order) {
    const inst = res.instances.get(id), def = res.defs.get(id);
    if (!inst || !def) continue;
    try {
      const box = drawnBox(def, inst, ctx);
      if (isEmptyBox(box) || !Object.values(box).every(Number.isFinite)) continue;
      const part: PlacementPart = { type: inst.type, box: roundBox(box, digits), px: roundBox(toViewBox(box, ctx), 1), anchors: {} };
      const body = bodyBox(def, inst, ctx), slack = 1 / ctx.view.scale;
      if ((["x0", "y0", "x1", "y1"] as const).some(k => Math.abs(body[k] - box[k]) > slack)) part.body = roundBox(body, digits);
      for (const name of def.anchorNames) {
        if (name.includes("(")) continue;
        const p = def.anchor(inst, name, undefined, ctx);
        if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) part.anchors[name] = W(p);
      }
      const path = (inst.props as { path?: unknown } | undefined)?.path;
      if (def.type === "connector" && Array.isArray(path) && path.length > 2 && path.length < 12) part.path = (path as Vec2[]).map(W);
      if (def.members) part.items = def.members(inst.spec);
      parts[id] = part;
    } catch (e) {
      if (!(e instanceof ToolkitFailure)) throw e; // a part too small to draw has no box; the error says so
    }
  }
  const labels = input.labels.map(l => ({ of: l.request.owner, text: plainLabelText(l.request.text), px: roundBox(l.body.box, 1), position: l.position, leader: !!l.leader }));
  const map: Placement = { canvas: { width: canvas.width, height: canvas.height, pxPerWorldUnit: roundTo(canvas.pxPerWorldUnit, 3), world: { ...canvas.world } }, parts, labels, free: [], warnings: [] };
  if (!input.complete) return map;
  const everything = [...input.bodies, ...input.labels.flatMap(l => l.leader ? [l.body, l.leader.body] : [l.body])];
  map.free = freeAreas(everything, input).map(b => { const w = toWorldBox(b, ctx); return { x0: up(w.x0, digits), y0: up(w.y0, digits), x1: down(w.x1, digits), y1: down(w.y1, digits) }; });
  map.warnings = tidinessWarnings(input, map);
  return map;
}
// Free areas are rounded inwards, so they never claim occupied space.
const up = (x: number, d: number) => roundTo(Math.ceil(x * 10 ** d - 1e-6) / 10 ** d, d);
const down = (x: number, d: number) => roundTo(Math.floor(x * 10 ** d + 1e-6) / 10 ** d, d);

// --- free areas ----------------------------------------------------------------------

/** The largest empty rectangles (view px), biggest first; they do not overlap each other. */
function freeAreas(bodies: Body[], { canvas, res, ctx }: PlacementInput, max = 5): Box[] {
  const { width, height } = canvas, cell = Math.max(5, Math.sqrt(width * height / 5000));
  const nx = Math.max(1, Math.floor(width / cell)), ny = Math.max(1, Math.floor(height / cell));
  const cw = width / nx, ch = height / ny, used = new Uint8Array(nx * ny);
  const clear = 3; // px kept between a free area and what is drawn
  const mark = (b: Box, hit?: (cellBox: CollisionShape) => boolean) => {
    const i0 = Math.max(0, Math.floor((b.x0 - clear) / cw)), i1 = Math.min(nx - 1, Math.floor((b.x1 + clear) / cw));
    const j0 = Math.max(0, Math.floor((b.y0 - clear) / ch)), j1 = Math.min(ny - 1, Math.floor((b.y1 + clear) / ch));
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      if (used[j * nx + i]) continue;
      if (hit) { const x0 = i * cw, y0 = j * ch, x1 = x0 + cw, y1 = y0 + ch; if (!hit({ kind: "area", points: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }] })) continue; }
      used[j * nx + i] = 1;
    }
  };
  for (const b of bodies) {
    for (const s of b.shapes) {
      if (s.kind !== "disc" && s.soft) continue; // backgrounds and grid lines may be drawn over
      if (s.kind === "stroke") {
        const pts = s.closed ? [...s.points, s.points[0]!] : s.points;
        for (let k = 1; k < pts.length; k++) { const leg: CollisionShape = { kind: "stroke", points: [pts[k - 1]!, pts[k]!], r: s.r }; const lb = shapeBox(leg); mark(lb, lb.x1 - lb.x0 < cw || lb.y1 - lb.y0 < ch ? undefined : c => shapeDistance(c, leg) < clear); }
      } else mark(shapeBox(s), c => shapeDistance(c, s) < clear);
    }
    // The inside of a plot, and of any outline that is not a large frame, is not free.
    const def = b.kind === "element" ? res.defs.get(b.owner) : undefined, inst = b.kind === "element" ? res.instances.get(b.owner) : undefined;
    const o = inst && def?.outline?.(inst).map(p => ctx.view.toView(p));
    if (o && o.length > 2 && !b.shapes.every(s => s.kind !== "disc" && s.soft)) {
      const shape: CollisionShape = { kind: "area", points: o }, ob = shapeBox(shape);
      if (def!.type === "axes" || def!.type === "polarAxes" || (ob.x1 - ob.x0) * (ob.y1 - ob.y0) < 0.12 * width * height) mark(ob, c => shapeDistance(c, shape) < clear);
    }
  }
  const out: Box[] = [], minW = 30, minH = 22;
  while (out.length < max) {
    // Largest rectangle under a histogram, row by row.
    const heights = new Int32Array(nx);
    let best = { area: 0, i0: 0, i1: 0, j0: 0, j1: 0 };
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) heights[i] = used[j * nx + i] ? 0 : heights[i]! + 1;
      const stack: number[] = [];
      for (let i = 0; i <= nx; i++) {
        const h = i < nx ? heights[i]! : 0;
        while (stack.length && heights[stack[stack.length - 1]!]! >= h) {
          const top = heights[stack.pop()!]!, left = stack.length ? stack[stack.length - 1]! + 1 : 0, w = i - left;
          if (w * cw >= minW && top * ch >= minH && w * top > best.area) best = { area: w * top, i0: left, i1: i - 1, j0: j - top + 1, j1: j };
        }
        stack.push(i);
      }
    }
    if (!best.area) break;
    out.push({ x0: best.i0 * cw, y0: best.j0 * ch, x1: (best.i1 + 1) * cw, y1: (best.j1 + 1) * ch });
    for (let j = best.j0; j <= best.j1; j++) for (let i = best.i0; i <= best.i1; i++) used[j * nx + i] = 1;
  }
  return out;
}
