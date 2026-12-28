/**
 * Layout containers: `row`, `column`, `gridLayout` and `group`. A container is an
 * element that draws nothing. It is placed like any other part (at, relations,
 * canvas anchors) and in turn positions its `items`:
 *  - row, column and gridLayout place each item, so items carry no placement;
 *  - group moves items that are already placed relative to each other: their
 *    raw coordinates become local to the group.
 * The origin of a container is the centre of its items' bodies.
 */
import type { Vec2 } from "../diagram/primitives.js";
import { fail } from "./errors.js";
import { boxCentre, moveBox } from "./body.js";
import { LENGTH } from "./expr.js";
import type { Box } from "./geometry.js";
import { unionBox } from "./geometry.js";
import { lengthProp, propPath, registerPart } from "./parts.js";
import type { PartContext, PartInstance } from "./parts.js";
import type { ElementSpec } from "./types.js";

/** Size of one item about its own origin (0, 0). */
export interface ItemSize { id: string; body: Box; box: Box; /** what gaps are measured from by default */ gap?: Box }
/** Where a container puts its items, relative to its own origin. */
export interface Arrangement { offsets: Map<string, Vec2>; body: Box; box: Box; /** group only: centre of the items in local coordinates */ centre?: Vec2 }

interface ContainerProps {
  kind: Kind;
  items: (string | null)[]; gap: number; gapY: number; pitch?: number; span?: number;
  align: string; justify: string; measure?: "body" | "box"; columns: number; uniform: boolean;
  /** Filled in by the resolver. */
  arrangement?: Arrangement;
}

type Kind = "row" | "column" | "gridLayout" | "group";
const list = (s: ElementSpec) => (Array.isArray(s.items) ? s.items : []).filter((x): x is string => typeof x === "string");
const oneOf = (s: ElementSpec, key: string, values: readonly string[], def: string) => {
  const v = s[key];
  if (v === undefined) return def;
  if (!values.includes(v as string)) fail("E_SCHEMA", [s.id], `"${key}" of "${s.id}" must be one of ${values.join(", ")}`, { path: propPath(s, key), measured: { [key]: v } });
  return v as string;
};

function items(s: ElementSpec, holes: boolean): (string | null)[] {
  const v = s.items;
  if (!Array.isArray(v) || v.length === 0) fail("E_SCHEMA", [s.id], `${s.type} "${s.id}" needs "items": a non-empty list of element ids`, { path: propPath(s, "items"), suggestion: "Example: \"items\": [\"a\", \"b\", \"c\"]." });
  for (const x of v as unknown[]) if (typeof x !== "string" && !(holes && x === null)) fail("E_SCHEMA", [s.id], `"items" of "${s.id}" must list element ids${holes ? " (null leaves a cell empty)" : ""}`, { path: propPath(s, "items"), measured: { item: x } });
  if (!(v as unknown[]).some(x => x !== null)) fail("E_SCHEMA", [s.id], `"items" of "${s.id}" has no element`, { path: propPath(s, "items") });
  return v as (string | null)[];
}

/** Offsets along one axis: item sizes [lo, hi] about their origins, in order. */
function spread(p: ContainerProps, inst: { id: string }, sizes: [number, number][]): number[] {
  const n = sizes.length, total = sizes.reduce((s, [a, b]) => s + b - a, 0);
  if (p.pitch !== undefined) {
    for (let k = 1; k < n; k++) {
      const need = (sizes[k - 1]![1] - sizes[k - 1]![0] + sizes[k]![1] - sizes[k]![0]) / 2;
      if (p.pitch < need - 1e-9) fail("E_INVALID_VALUE", [inst.id], `pitch ${p.pitch} of "${inst.id}" makes its items overlap`, { path: `elements[${inst.id}].pitch`, measured: { pitch: p.pitch, minimum: need }, suggestion: `Use a pitch above ${+need.toFixed(3)}, or "gap".` });
    }
    return sizes.map(([a, b], k) => k * p.pitch! - (a + b) / 2);
  }
  let gap = p.gap;
  if (p.span !== undefined && n > 1) {
    gap = (p.span - total) / (n - 1);
    if (gap < -1e-9) fail("E_INVALID_VALUE", [inst.id], `span ${p.span} of "${inst.id}" is shorter than its items`, { path: `elements[${inst.id}].span`, measured: { span: p.span, items: total }, suggestion: `Use a span above ${+total.toFixed(3)}, or smaller items.` });
  }
  let at = 0;
  return sizes.map(([a, b]) => { const o = at - a; at += b - a + gap; return o; });
}
/** Offset that aligns [lo, hi] with 0: "start" = low side, "end" = high side. */
const alignTo = (how: "start" | "end" | "center" | "origin", lo: number, hi: number) => how === "start" ? -lo : how === "end" ? -hi : how === "origin" ? 0 : -(lo + hi) / 2;

/** Union the placed items and recentre them on the container's origin. */
export function finishArrangement(sizes: ItemSize[], raw: Map<string, Vec2>): Arrangement {
  const at = (s: ItemSize, b: Box) => moveBox(b, raw.get(s.id)!);
  const body = sizes.map(s => at(s, s.body)).reduce(unionBox), box = sizes.map(s => at(s, s.box)).reduce(unionBox);
  const c = boxCentre(body), back = { x: -c.x, y: -c.y };
  return { offsets: new Map([...raw].map(([id, o]) => [id, { x: o.x - c.x, y: o.y - c.y }])), body: moveBox(body, back), box: moveBox(box, back), centre: c };
}

/** Positions of the items of a row, column or grid. */
export function arrange(inst: PartInstance<ContainerProps>, sizes: ItemSize[]): Arrangement {
  const p = inst.props, m = (s: ItemSize) => p.measure === "box" ? s.box : p.measure === "body" ? s.body : s.gap ?? s.body;
  const X = (s: ItemSize): [number, number] => [m(s).x0, m(s).x1], Y = (s: ItemSize): [number, number] => [-m(s).y1, -m(s).y0]; // Y runs downwards
  const raw = new Map<string, Vec2>();
  if (p.kind === "row") {
    const xs = spread(p, inst, sizes.map(X));
    const how = p.align === "bottom" ? "start" : p.align === "top" ? "end" : p.align as "center" | "origin";
    sizes.forEach((s, k) => raw.set(s.id, { x: xs[k]!, y: alignTo(how, m(s).y0, m(s).y1) }));
  } else if (p.kind === "column") {
    const ys = spread(p, inst, sizes.map(Y));
    const how = p.align === "left" ? "start" : p.align === "right" ? "end" : p.align as "center" | "origin";
    sizes.forEach((s, k) => raw.set(s.id, { x: alignTo(how, m(s).x0, m(s).x1), y: -ys[k]! }));
  } else {
    const byId = new Map(sizes.map(s => [s.id, s])), cols = p.columns, rows = Math.ceil(p.items.length / cols);
    const cell = (r: number, c: number) => { const id = p.items[r * cols + c]; return id ? byId.get(id) : undefined; };
    const widths = Array.from({ length: Math.min(cols, p.items.length) }, (_, c) => Math.max(0, ...Array.from({ length: rows }, (_, r) => cell(r, c)).map(s => s ? m(s).x1 - m(s).x0 : 0)));
    const heights = Array.from({ length: rows }, (_, r) => Math.max(0, ...widths.map((_, c) => cell(r, c)).map(s => s ? m(s).y1 - m(s).y0 : 0)));
    if (p.uniform) { widths.fill(Math.max(...widths)); heights.fill(Math.max(...heights)); }
    let top = 0;
    for (let r = 0; r < rows; r++) {
      let left = 0;
      for (let c = 0; c < widths.length; c++) {
        const s = cell(r, c), w = widths[c]!, h = heights[r]!;
        if (s) {
          const b = m(s);
          const x = p.justify === "left" ? left - b.x0 : p.justify === "right" ? left + w - b.x1 : left + w / 2 - (b.x0 + b.x1) / 2;
          const y = p.align === "top" ? top - b.y1 : p.align === "bottom" ? top - h - b.y0 : top - h / 2 - (b.y0 + b.y1) / 2;
          raw.set(s.id, { x, y });
        }
        left += w + p.gap;
      }
      top -= heights[r]! + p.gapY;
    }
  }
  return finishArrangement(sizes, raw);
}

const SPOTS: Record<string, [number, number]> = { center: [0, 0], top: [0, 1], bottom: [0, -1], left: [-1, 0], right: [1, 0], topLeft: [-1, 1], topRight: [1, 1], bottomLeft: [-1, -1], bottomRight: [1, -1] };
/** Named point of a box (center, top, topLeft, ...). */
export function boxAnchor(b: Box, name: string): Vec2 | undefined {
  const s = SPOTS[name];
  return s ? { x: (b.x0 + b.x1) / 2 + s[0] * (b.x1 - b.x0) / 2, y: (b.y0 + b.y1) / 2 + s[1] * (b.y1 - b.y0) / 2 } : undefined;
}
export const BOX_ANCHORS = Object.keys(SPOTS);

function container(type: Kind, aliases: string[], description: string, propKeys: string[], props: (s: ElementSpec, ctx: PartContext) => Partial<ContainerProps>): void {
  const base = { kind: type, gap: 0, gapY: 0, align: "center", justify: "center", columns: 1, uniform: false };
  const local = (i: PartInstance<ContainerProps>, k: "body" | "box") => moveBox(i.props.arrangement?.[k] ?? { x0: 0, y0: 0, x1: 0, y1: 0 }, i.origin);
  registerPart({
    type, aliases, description, positioning: "placed", propKeys: ["items", ...propKeys],
    props: (s, ctx) => {
      const p = { ...base, items: items(s, type === "gridLayout"), ...props(s, ctx) };
      if (p.pitch !== undefined && p.span !== undefined || s.gap !== undefined && (p.pitch !== undefined || p.span !== undefined)) fail("E_SCHEMA", [s.id], `"${s.id}" takes one of "gap", "pitch" and "span"`, { path: propPath(s, "gap"), suggestion: "gap: clear space between items; pitch: centre-to-centre distance; span: total length, with equal gaps." });
      return p;
    },
    members: s => list(s), positionsItems: type !== "group",
    anchorNames: BOX_ANCHORS,
    anchor: (i, n) => n === "origin" ? i.origin : boxAnchor(local(i, "body"), n),
    box: i => local(i, "box"), body: i => local(i, "body"),
    draw: () => [], collide: () => [],
    refs: (i, ctx) => { const b = local(i, "body"), q = (value: number) => ({ value: value * ctx.worldUnitSI, dim: LENGTH }); return { x: q(i.origin.x), y: q(i.origin.y), w: q(b.x1 - b.x0), h: q(b.y1 - b.y0) }; },
  });
}

const gapProp = (s: ElementSpec, ctx: PartContext, key = "gap", def = 0.5) => lengthProp(s, key, ctx, { default: def, min: 0 });
const lineProps = (align: string[]) => (s: ElementSpec, ctx: PartContext) => ({
  gap: gapProp(s, ctx),
  ...(s.pitch === undefined ? {} : { pitch: lengthProp(s, "pitch", ctx, { positive: true }) }),
  ...(s.span === undefined ? {} : { span: lengthProp(s, "span", ctx, { positive: true }) }),
  align: oneOf(s, "align", ["center", ...align, "origin"], "center"), measure: s.measure === undefined ? undefined : oneOf(s, "measure", ["body", "box"], "body") as "body" | "box",
});
container("row", ["rowLayout"], "Items side by side, left to right, with equal gaps (gap), equal centre distance (pitch) or a fixed total width (span). align: center, top, bottom or origin.", ["gap", "pitch", "span", "align", "measure"], lineProps(["top", "bottom"]));
container("column", ["columnLayout"], "Items stacked top to bottom with equal gaps (gap), equal centre distance (pitch) or a fixed total height (span). align: center, left, right or origin.", ["gap", "pitch", "span", "align", "measure"], lineProps(["left", "right"]));
container("gridLayout", [], "Items in rows of `columns`, filled left to right and top to bottom; null leaves a cell empty. gap, or columnGap and rowGap; uniform makes all cells equal; align (top, center, bottom) and justify (left, center, right) set the place in the cell.", ["columns", "gap", "columnGap", "rowGap", "uniform", "align", "justify", "measure"], (s, ctx) => {
  const n = s.columns;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1) fail("E_SCHEMA", [s.id], `gridLayout "${s.id}" needs "columns": a whole number of at least 1`, { path: propPath(s, "columns"), measured: { columns: n } });
  if (s.uniform !== undefined && typeof s.uniform !== "boolean") fail("E_SCHEMA", [s.id], `"uniform" of "${s.id}" must be true or false`, { path: propPath(s, "uniform") });
  const gap = gapProp(s, ctx);
  return { columns: n as number, gap: gapProp(s, ctx, "columnGap", gap), gapY: gapProp(s, ctx, "rowGap", gap), uniform: s.uniform === true, align: oneOf(s, "align", ["center", "top", "bottom"], "center"), justify: oneOf(s, "justify", ["center", "left", "right"], "center"), measure: s.measure === undefined ? undefined : oneOf(s, "measure", ["body", "box"], "body") as "body" | "box" };
});
container("group", ["groupLayout"], "Moves its items as one piece. Items keep their own placement; their raw coordinates are local to the group, whose origin is the centre of the items. Without a placement the items stay where they are.", [], () => ({}));
