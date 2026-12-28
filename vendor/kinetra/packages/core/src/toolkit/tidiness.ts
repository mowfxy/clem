/**
 * Tidiness warnings: near-misses the gate accepts but a reader notices. They
 * never block a render. Every rule looks for something that is almost, but not
 * quite, tidy: a line 3 px off level is reported, a 5 degree incline is not.
 * Lines whose geometry is computed with trigonometry or given by an angle are
 * taken as deliberate.
 */
import type { Vec2 } from "../diagram/primitives.js";
import { bodyBox, boxCentre, isEmptyBox, toViewBox } from "./body.js";
import { heldBy } from "./edit.js";
import type { ModelEdit } from "./edit.js";
import { ToolkitFailure } from "./errors.js";
import { bodyDistance, contactReason } from "./gate.js";
import type { Body } from "./gate.js";
import { boxesNear, pointInPolygon, pointPolylineDist, unionBox } from "./geometry.js";
import type { Box } from "./geometry.js";
import type { PartDefinition, PartInstance } from "./parts.js";
import { roundTo } from "./placement.js";
import type { Placement, PlacementInput, PlacementWarning } from "./placement.js";
import { refIds, relationDeps, relationsOf } from "./resolver.js";

/** Thresholds in view px unless noted. */
export const TIDY = {
  /** A leg that misses an axis by this much is a slip, not a slope. */
  leanMin: 0.4, leanMax: 6, leanMinLength: 18, leanMaxDegrees: 7,
  jog: 8,
  alignMin: 0.75, alignMax: 5,
  gapSpread: 3, gapRatio: 1.7,
  offCentre: 0.12, underused: 0.5,
  cramped: 4.5,
  through: 5,
} as const;

/** Parts whose lines follow data or physics, never the page. */
const CURVES = new Set(["curve", "series", "shade", "fieldLine", "transition", "selfLoop", "phasor", "slopeTriangle", "curvedArrow", "cable", "rope", "guideLine", "intercept", "plotPoint", "angleArc", "truss", "polygon", "fieldGrid", "distributedLoad", "leader"]);
/** Small marks and text: they annotate, so they need not line up with parts. */
const MARKS = new Set(["point", "junction", "text", "textBlock", "legend", "arc", "moment", "triad", "pageVector", "hinge", "plotPoint", "takeoff", "table"]);

interface Item { id: string; inst: PartInstance; def: PartDefinition; body: Box; /** view px */ px: Box }

export function tidinessWarnings(input: PlacementInput, map: Placement): PlacementWarning[] {
  const { res, ctx, model } = input;
  const scale = ctx.view.scale, digits = Math.max(1, Math.ceil(Math.log10(scale * 10)));
  const num = (x: number) => roundTo(x, digits), px1 = (x: number) => roundTo(x, 1);
  const V = (p: Vec2) => ctx.view.toView(p);
  const out: PlacementWarning[] = [];
  const items: Item[] = [];
  for (const id of res.order) {
    const inst = res.instances.get(id)!, def = res.defs.get(id)!;
    try { const body = bodyBox(def, inst, ctx); if (!isEmptyBox(body)) items.push({ id, inst, def, body, px: toViewBox(body, ctx) }); }
    catch (e) { if (!(e instanceof ToolkitFailure)) throw e; }
  }
  const byId = new Map(items.map(i => [i.id, i]));
  const bodies = new Map(input.bodies.filter(b => b.kind === "element").map(b => [b.owner, b]));
  const deliberate = (v: unknown): boolean => /\b(sin|cos|tan|atan|asin|acos)\b/.test(JSON.stringify(v) ?? "");
  const free = (id: string) => { const h = heldBy(model, res.instances.get(id)!.spec); return { x: !h.x, y: !h.y }; };
  const move = (id: string, d: Vec2): ModelEdit => ({ op: "move", id, ...(d.x ? { dx: roundTo(d.x, 9) } : {}), ...(d.y ? { dy: roundTo(d.y, 9) } : {}) });
  const show = (e: ModelEdit) => JSON.stringify(e.op === "move" && !("to" in e) ? { ...e, ...(typeof e.dx === "number" ? { dx: roundTo(e.dx, digits + 1) } : {}), ...(typeof e.dy === "number" ? { dy: roundTo(e.dy, digits + 1) } : {}) } : e);

  // --- lines a few pixels off level or plumb ------------------------------------------
  for (const it of items) {
    if (it.def.positioning !== "points" || CURVES.has(it.def.type)) continue;
    const { inst } = it, spec = inst.spec;
    if (inst.type === "arrow" || it.def.type === "arrow") { if (spec.angle !== undefined) continue; }
    const route = (inst.props as { path?: Vec2[]; route?: string }).path;
    if ((inst.props as { route?: string }).route === "curved") continue;
    const src: unknown[] = Array.isArray(spec.points) ? spec.points : [spec.from, ...(Array.isArray(spec.via) ? spec.via : []), spec.to];
    const pts = route ?? (Array.isArray(inst.points.points) ? inst.points.points as Vec2[] : inst.points.from && inst.points.to ? [inst.points.from as Vec2, inst.points.to as Vec2] : []);
    if (pts.length < 2 || pts.length > 12 || deliberate(src)) continue;
    const legs = pts.slice(1).map((q, k) => { const a = V(pts[k]!), b = V(q), dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y); return { k, off: Math.min(dx, dy), run: Math.max(dx, dy), level: dx >= dy }; });
    // A many-legged polyline is a drawn shape unless most of its legs are square.
    const square = legs.filter(l => l.off < TIDY.leanMin).length;
    if (it.def.type === "polyline" && legs.length > 2 && square < legs.length / 2) continue;
    const matched = src.length === pts.length;
    for (const l of legs) {
      if (l.off < TIDY.leanMin || l.off > TIDY.leanMax || l.run < TIDY.leanMinLength || Math.atan2(l.off, l.run) * 180 / Math.PI > TIDY.leanMaxDegrees) continue;
      const refA = matched ? src[l.k] : undefined, refB = matched ? src[l.k + 1] : undefined;
      const idA = refIds(refA)[0], idB = refIds(refB)[0];
      if (idA !== undefined && idA === idB) continue; // both ends on one part: the part leans, not the line
      if ([idA, idB].some(id => id !== undefined && follows(id))) continue;
      const a = pts[l.k]!, b = pts[l.k + 1]!, axis = l.level ? "y" : "x", key = l.level ? "dy" : "dx";
      const dAB = b[axis] - a[axis];
      const fix = straighten(it, l.k, refA, refB, axis, dAB);
      out.push({
        code: l.level ? "W_NOT_LEVEL" : "W_NOT_PLUMB", elements: [it.id, ...[idA, idB].filter((x): x is string => !!x && byId.has(x))],
        message: `${inst.type} "${it.id}" ${legs.length > 1 ? `(leg ${l.k + 1}) ` : ""}is ${px1(l.off)} px off ${l.level ? "horizontal" : "vertical"} over ${px1(l.run)} px`,
        measured: { offPx: px1(l.off), lengthPx: px1(l.run), from: [num(a.x), num(a.y)], to: [num(b.x), num(b.y)] },
        ...(fix ? { suggestion: `${fix.why}: ${fix.edits.map(show).join(", ")}.`, fix: fix.edits } : { suggestion: `Give both ends the same ${axis}: one is at ${axis} = ${num(a[axis])}, the other at ${num(b[axis])}. For example end it at {"ref": "<part>.<anchor>", "${key}": ...}, or move one of the parts by ${num(Math.abs(dAB))}.` }),
      });
    }
    if (route && (inst.props as { route?: string }).route === "orthogonal" && !Array.isArray(spec.via)) for (const l of legs.slice(1, -1)) {
      if (l.run >= TIDY.jog) continue;
      const axis = l.level ? "x" : "y", d = pts[l.k + 1]![axis] - pts[l.k]![axis], ends = [refIds(spec.from)[0], refIds(spec.to)[0]];
      const mover = [ends[1], ends[0]].find(id => id !== undefined && byId.has(id) && free(id)[axis]);
      const edit = mover === undefined ? undefined : move(mover, { x: 0, y: 0, [axis]: mover === ends[1] ? -d : d } as unknown as Vec2);
      if (legs.length === 3) out.push({ code: "W_SMALL_JOG", elements: [it.id, ...ends.filter((x): x is string => !!x)], message: `Connector "${it.id}" makes a ${px1(l.run)} px step; its two ends nearly line up`, measured: { stepPx: px1(l.run) }, suggestion: edit ? `Line the ports up: ${show(edit)}.` : `Give the two ports the same ${axis}.`, ...(edit ? { fix: [edit] } : {}) });
    }
  }
  /** Does this element's position come from data or an incline? */
  function follows(id: string): boolean { const i = res.instances.get(id); return !!i && (CURVES.has(res.defs.get(id)!.type) || deliberate([i.spec.at, i.spec.place, i.spec.points])); }

  function straighten(it: Item, k: number, refA: unknown, refB: unknown, axis: "x" | "y", d: number): { why: string; edits: ModelEdit[] } | undefined {
    const lit = (r: unknown) => !!r && typeof r === "object" && ("ref" in (r as object) || "x" in (r as object));
    if (refA === undefined && refB === undefined) return undefined;
    // Prefer changing a raw point of the line itself.
    for (const [r, idx, want] of [[refB, k + 1, -d], [refA, k, d]] as const) {
      if (!lit(r)) continue;
      const o = { ...(r as Record<string, unknown>) }, isRef = "ref" in o, field = isRef ? `d${axis}` : axis;
      if (isRef ? typeof (o[field] ?? 0) !== "number" : typeof o[field] !== "number") continue;
      const v = roundTo((o[field] as number | undefined ?? 0) + want, 9);
      if (isRef && v === 0) delete o[field]; else o[field] = v;
      const spec = it.inst.spec, n = Array.isArray(spec.points) ? "points" : idx === 0 ? "from" : Array.isArray(spec.via) && idx <= spec.via.length ? "via" : "to";
      const value = n === "points" ? (spec.points as unknown[]).map((q, i) => i === idx ? o : q) : n === "via" ? (spec.via as unknown[]).map((q, i) => i === idx - 1 ? o : q) : o;
      return { why: `Move that end of the line onto the ${axis === "y" ? "level" : "plumb"}`, edits: [{ op: "set", id: it.id, props: { [n]: value } }] };
    }
    for (const [r, want] of [[refB, -d], [refA, d]] as const) {
      const id = refIds(r)[0];
      if (id === undefined || !byId.has(id) || !free(id)[axis]) continue;
      return { why: `Move "${id}"`, edits: [move(id, axis === "x" ? { x: want, y: 0 } : { x: 0, y: want })] };
    }
    return undefined;
  }

  // --- parts that almost line up -----------------------------------------------------------
  const refsOf = (i: Item) => new Set(relationsOf(i.inst.spec).flatMap(relationDeps));
  const placed = items.filter(i => i.def.positioning === "placed" && !i.def.members && !MARKS.has(i.def.type) && !(i.inst.spec.background === true) && !deliberate([i.inst.spec.at, i.inst.spec.place])
    && !((i.inst.props as { rotation?: number }).rotation ?? 0) && Math.max(i.px.x1 - i.px.x0, i.px.y1 - i.px.y0) >= 12);
  const near: { a: Item; b: Item; axis: "x" | "y"; d: number }[] = [];
  for (let m = 0; m < placed.length; m++) for (let n = m + 1; n < placed.length; n++) {
    const a = placed[m]!, b = placed[n]!;
    if (a.def.type === "axes" || b.def.type === "axes") continue;
    if (refsOf(a).has(b.id) || refsOf(b).has(a.id) || res.containers.has(a.id) && res.containers.get(a.id) === res.containers.get(b.id)) continue;
    if (inside(a.px, b.px) || inside(b.px, a.px)) continue;
    for (const axis of ["y", "x"] as const) {
      const [lo, hi, u0, u1] = axis === "y" ? ["y0", "y1", "x0", "x1"] as const : ["x0", "x1", "y0", "y1"] as const;
      const size = (i: Item) => i.px[hi] - i.px[lo];
      const apart = Math.max(a.px[u0] - b.px[u1], b.px[u0] - a.px[u1]);
      if (apart <= 0) continue; // side by side along the other axis
      if (Math.max(size(a), size(b)) > 3 * Math.min(size(a), size(b))) continue;
      const mis = [a.px[lo] - b.px[lo], a.px[hi] - b.px[hi], (a.px[lo] + a.px[hi] - b.px[lo] - b.px[hi]) / 2].map(Math.abs);
      const originOff = Math.abs(V(a.inst.origin)[axis] - V(b.inst.origin)[axis]);
      if (Math.min(...mis, originOff) < TIDY.alignMin) continue; // some edge or centre does line up
      const c = mis[2]!;
      if (c > TIDY.alignMax || c > 0.2 * Math.min(size(a), size(b))) continue;
      // Only immediate neighbours: nothing else stands between them.
      if (placed.some(o => o !== a && o !== b && o.px[lo] < Math.max(a.px[hi], b.px[hi]) && o.px[hi] > Math.min(a.px[lo], b.px[lo]) && o.px[u0] > Math.min(a.px[u1], b.px[u1]) - 1 && o.px[u1] < Math.max(a.px[u0], b.px[u0]) + 1)) continue;
      near.push({ a, b, axis, d: boxCentre(b.body)[axis] - boxCentre(a.body)[axis] });
    }
  }
  for (const { a, b, axis, d } of near) {
    const mover = free(b.id)[axis] ? b : free(a.id)[axis] ? a : undefined;
    const edit = mover && move(mover.id, { x: 0, y: 0, [axis]: mover === b ? -d : d } as unknown as Vec2);
    out.push({
      code: "W_NEARLY_ALIGNED", elements: [a.id, b.id],
      message: `"${a.id}" and "${b.id}" ${axis === "y" ? "sit side by side" : "are stacked"} but their centres differ by ${px1(Math.abs(d) * scale)} px ${axis === "y" ? "vertically" : "horizontally"}`,
      measured: { offPx: px1(Math.abs(d) * scale), off: num(Math.abs(d)), centres: [num(boxCentre(a.body)[axis]), num(boxCentre(b.body)[axis])] },
      suggestion: edit ? `Align them: ${show(edit)}, or put both in a ${axis === "y" ? "row" : "column"}.` : `Give both the same ${axis}, or put them in a ${axis === "y" ? "row" : "column"}.`,
      ...(edit ? { fix: [edit] } : {}),
    });
  }

  // --- uneven gaps in a row or column ---------------------------------------------------------
  for (const axis of ["x", "y"] as const) {
    const [lo, hi, c0, c1] = axis === "x" ? ["x0", "x1", "y0", "y1"] as const : ["y0", "y1", "x0", "x1"] as const;
    const seen = new Set<string>();
    for (const first of [...placed].sort((p, q) => p.px[lo] - q.px[lo] || (p.id < q.id ? -1 : 1))) {
      if (seen.has(first.id)) continue;
      const centre = (i: Item) => (i.px[c0] + i.px[c1]) / 2, cross = (i: Item) => i.px[c1] - i.px[c0], along = (i: Item) => i.px[hi] - i.px[lo];
      const line = placed.filter(i => Math.abs(centre(i) - centre(first)) < 1 && i.def.type === first.def.type && Math.abs(cross(i) - cross(first)) < 0.35 * Math.max(cross(i), cross(first))).sort((p, q) => p.px[lo] - q.px[lo]);
      line.forEach(i => seen.add(i.id));
      if (line.length < 3 || line.some((i, k) => k > 0 && i.px[lo] <= line[k - 1]!.px[hi])) continue;
      // Something else in the row explains a wider gap.
      const between = line.slice(1).some((i, k) => items.some(o => !line.includes(o) && !o.def.members && o.def.positioning === "placed" && !MARKS.has(o.def.type) && o.px[lo] >= line[k]!.px[hi] - 1 && o.px[hi] <= i.px[lo] + 1 && o.px[c0] < first.px[c1] && o.px[c1] > first.px[c0]));
      if (between) continue;
      const gaps = line.slice(1).map((i, k) => i.px[lo] - line[k]!.px[hi]), pitch = line.slice(1).map((i, k) => (i.px[lo] + i.px[hi] - line[k]!.px[lo] - line[k]!.px[hi]) / 2);
      const spread = (v: number[]) => Math.max(...v) - Math.min(...v), min = Math.min(...gaps), max = Math.max(...gaps);
      if (spread(gaps) <= TIDY.gapSpread || spread(pitch) <= 1 || max > TIDY.gapRatio * min || min <= 0) continue;
      const even = (line[line.length - 1]!.px[lo] - line[0]!.px[hi] - line.slice(1, -1).reduce((s, i) => s + along(i), 0)) / (line.length - 1);
      const edits: ModelEdit[] = []; let at = line[0]!.px[hi] + even, ok = true;
      for (const i of line.slice(1, -1)) { const d = (at - i.px[lo]) / scale * (axis === "y" ? -1 : 1); at += along(i) + even; if (Math.abs(d) * scale < 0.05) continue; if (!free(i.id)[axis]) ok = false; edits.push(move(i.id, axis === "x" ? { x: d, y: 0 } : { x: 0, y: d })); }
      // Parts chained to a moved one would shift again.
      if (line.some(i => [...refsOf(i)].some(r => line.some(j => j.id === r)))) ok = false;
      const kind = axis === "x" ? "row" : "column", ids = line.map(i => i.id);
      out.push({
        code: "W_UNEVEN_GAPS", elements: ids, message: `The gaps in the ${kind} ${ids.map(i => `"${i}"`).join(", ")} differ: ${gaps.map(px1).join(", ")} px`,
        measured: { gapsPx: gaps.map(px1), gaps: gaps.map(g => num(g / scale)), evenGap: num(even / scale) },
        suggestion: `Use an equal gap of ${num(even / scale)}: ${ok && edits.length ? edits.map(show).join(", ") + ", or " : ""}{"type": "${kind}", "items": ${JSON.stringify(ids)}, "gap": ${num(even / scale)}}.`,
        ...(ok && edits.length ? { fix: edits } : {}),
      });
    }
  }

  // --- composition on the page ------------------------------------------------------------------
  const drawn = [...input.bodies.filter(b => b.kind === "element"), ...input.labels.flatMap(l => l.leader ? [l.body, l.leader.body] : [l.body])].filter(b => b.shapes.length);
  const title = input.bodies.find(b => b.kind === "title"), caption = input.bodies.find(b => b.kind === "caption");
  if (drawn.length) {
    const all = drawn.map(b => b.box).reduce(unionBox), { width, height } = map.canvas;
    const page = { x0: 0, y0: title ? title.box.y1 : 0, x1: width, y1: caption ? caption.box.y0 : height }, pw = page.x1 - page.x0, ph = page.y1 - page.y0;
    const w = all.x1 - all.x0, h = all.y1 - all.y0, off = { x: (all.x0 + all.x1 - page.x0 - page.x1) / 2, y: (all.y0 + all.y1 - page.y0 - page.y1) / 2 };
    const small = Math.max(w / pw, h / ph) < TIDY.underused;
    const far = Math.abs(off.x) > TIDY.offCentre * pw || Math.abs(off.y) > TIDY.offCentre * ph;
    if (small || far) {
      // World bounds that centre the drawing. Text keeps its pixel size, so the zoom is
      // limited; a drawing that is still small then gets a smaller canvas as well.
      const zoom = small ? Math.min(0.8 * pw / Math.max(w, 1), 0.8 * ph / Math.max(h, 1), 2.5) : 1, s2 = scale * zoom;
      const wide = Math.max(200, ...[title, caption].map(b => b ? b.box.x1 - b.box.x0 + 24 : 0));
      const shrink = small && Math.max(w * zoom / pw, h * zoom / ph) < 0.7;
      const newW = shrink ? Math.min(width, Math.ceil(Math.max(wide, w * zoom / 0.75))) : width, newH = shrink ? Math.min(height, Math.ceil(Math.max(120, h * zoom / 0.75 + height - ph))) : height;
      const mid = ctx.view.toWorld({ x: (all.x0 + all.x1) / 2, y: (all.y0 + all.y1) / 2 });
      const cx = mid.x, cy = mid.y + (page.y0 - (height - page.y1)) / 2 / s2;
      const world = { xMin: num(cx - newW / s2 / 2), xMax: num(cx + newW / s2 / 2), yMin: num(cy - newH / s2 / 2), yMax: num(cy + newH / s2 / 2) };
      const edit: ModelEdit = { op: "canvas", props: { ...(newW !== width ? { width: newW } : {}), ...(newH !== height ? { height: newH } : {}), world } };
      const where = [Math.abs(off.x) > TIDY.offCentre * pw ? `${px1(Math.abs(off.x))} px ${off.x < 0 ? "left" : "right"}` : "", Math.abs(off.y) > TIDY.offCentre * ph ? `${px1(Math.abs(off.y))} px ${off.y < 0 ? "above" : "below"}` : ""].filter(Boolean).join(" and ");
      out.push({
        code: small ? "W_CANVAS_UNDERUSED" : "W_OFF_CENTRE", elements: [],
        message: small ? `The drawing fills only ${Math.round(100 * w / pw)}% of the width and ${Math.round(100 * h / ph)}% of the height of the canvas` : `The drawing sits ${where} of the centre of the canvas`,
        measured: { drawingPx: { x0: px1(all.x0), y0: px1(all.y0), x1: px1(all.x1), y1: px1(all.y1) }, offCentrePx: { x: px1(off.x), y: px1(off.y) }, fill: [roundTo(w / pw, 2), roundTo(h / ph, 2)] },
        suggestion: `${small ? "Zoom in and centre" : "Centre"} it with ${JSON.stringify(edit)}.`, fix: [edit],
      });
    }
  }

  // --- labels -------------------------------------------------------------------------------------
  const allow = input.allow ?? { mayTouch: new Map() };
  for (const l of input.labels) {
    const owner = l.request.owner, others: { name: string; d: number; body: Body }[] = [];
    for (const b of drawn) {
      if (b.owner === owner || b.kind === "leader" || contactReason(l.body, b, allow)) continue;
      if (!boxesNear(l.body.box, b.box, 24)) continue;
      const d = bodyDistance(l.body, b, 0);
      if (d < 24) others.push({ name: b.kind === "element" ? `"${b.owner}"` : `the label of "${b.owner}"`, d, body: b });
    }
    others.sort((p, q) => p.d - q.d);
    const text = map.labels.find(x => x.of === owner)!.text, tight = others.filter(o => o.d < TIDY.cramped);
    if (l.body.insideOwner) continue;
    const own = bodies.get(owner), ownD = own ? bodyDistance(l.body, own, 0) : 0;
    const rival = others.find(o => o.body.kind === "element" && !allowed(owner, o.body.owner));
    if (!l.leader && rival && ownD > 8 && rival.d < ownD - 3) out.push({
      code: "W_LABEL_NEARER_OTHER", elements: [owner, rival.body.owner], message: `The label "${text}" of "${owner}" is nearer to ${rival.name} (${px1(rival.d)} px) than to its own part (${px1(ownD)} px)`,
      measured: { ownPx: px1(ownD), otherPx: px1(rival.d), position: l.position }, suggestion: `Move ${rival.name} away, or try another side: {"op": "label", "id": "${owner}", "label": {"text": ${JSON.stringify(specText(owner))}, "position": ...}}.`,
    });
    if (tight.length >= 2) out.push({
      code: "W_CRAMPED_LABEL", elements: [owner, ...new Set(tight.map(o => o.body.owner))], message: `The label "${text}" of "${owner}" is squeezed between ${tight.slice(0, 3).map(o => `${o.name} (${px1(o.d)} px)`).join(" and ")}`,
      measured: { clearPx: tight.map(o => px1(o.d)), position: l.position }, suggestion: `Move the neighbours apart by about ${num((2 * 8 - tight[0]!.d - tight[1]!.d) / scale)} (${px1(2 * 8 - tight[0]!.d - tight[1]!.d)} px), or shorten the label.`,
    });
  }
  function specText(id: string): string { const l = res.instances.get(id)!.spec.label; return typeof l === "string" ? l : (l as { text: string }).text; }
  function allowed(a: string, b: string): boolean { return !!allow.mayTouch.get(a)?.has(b) || !!allow.mayTouch.get(b)?.has(a); }

  // --- connectors through parts ---------------------------------------------------------------------
  const solid = items.filter(i => i.def.outline && !i.def.members && i.inst.spec.background !== true && i.def.positioning === "placed" && !["axes", "polarAxes", "legend"].includes(i.def.type)).map(i => ({ ...i, outline: i.def.outline!(i.inst).map(V) })).filter(i => i.outline.length > 2);
  for (const it of items) {
    if (it.def.type !== "connector" && it.def.type !== "wire") continue;
    const pts = (it.def.curve?.(it.inst, ctx) ?? []).map(V);
    if (pts.length < 2) continue;
    const ends = [pts[0]!, pts[pts.length - 1]!];
    for (const s of solid) {
      const filled = bodies.get(s.id)?.shapes.some(x => x.kind !== "stroke" && !x.strict);
      const within = (p: Vec2) => pointInPolygon(p, s.outline) && pointPolylineDist(p, [...s.outline, s.outline[0]!]) > 1;
      if (!filled && ends.some(within) && !refIds(it.inst.spec.from).concat(refIds(it.inst.spec.to)).includes(s.id)) continue; // a frame around it
      const len = lengthInside(pts, within);
      if (len < TIDY.through) continue;
      const own = refIds(it.inst.spec.from).includes(s.id) ? "from" : refIds(it.inst.spec.to).includes(s.id) ? "to" : undefined;
      out.push({
        code: "W_CROSSES_PART", elements: [it.id, s.id], message: own ? `${it.inst.type} "${it.id}" runs ${px1(len)} px through "${s.id}", the part it ${own === "from" ? "starts from" : "ends on"}` : `${it.inst.type} "${it.id}" runs ${px1(len)} px through "${s.id}"`,
        measured: { insidePx: px1(len) },
        suggestion: own ? `Attach it to the side facing the other end, e.g. "${s.id}.${facing(s, own === "from" ? ends[1]! : ends[0]!)}".` : it.def.type === "connector" ? `Remove "${s.id}" from "mayTouch" and use {"op": "set", "id": "${it.id}", "props": {"route": "orthogonal", "via": null}} to go around it.` : `Route it around "${s.id}".`,
      });
    }
  }
  return out;
}

const inside = (a: Box, b: Box) => a.x0 >= b.x0 - 1 && a.x1 <= b.x1 + 1 && a.y0 >= b.y0 - 1 && a.y1 <= b.y1 + 1;
function lengthInside(pts: Vec2[], within: (p: Vec2) => boolean): number {
  let sum = 0;
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1]!, b = pts[k]!, L = Math.hypot(b.x - a.x, b.y - a.y), n = Math.max(1, Math.ceil(L));
    for (let i = 0; i < n; i++) { const t = (i + 0.5) / n; if (within({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })) sum += L / n; }
  }
  return sum;
}
/** Side of a part (view px) that faces a point. */
function facing(i: Item, p: Vec2): string {
  const c = boxCentre(i.px), dx = (p.x - c.x) / Math.max(i.px.x1 - i.px.x0, 1), dy = (p.y - c.y) / Math.max(i.px.y1 - i.px.y0, 1);
  return Math.abs(dx) >= Math.abs(dy) ? dx > 0 ? "right" : "left" : dy > 0 ? "bottom" : "top";
}
