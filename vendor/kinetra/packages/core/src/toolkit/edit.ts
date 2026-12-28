/**
 * editModel(model, edits): change a composition without resending it. The
 * input is never modified. Edits apply in order; if any fails, no model is
 * returned, only precise errors. A move changes the raw coordinates or
 * offsets that place a part, so whatever is attached to it follows. A part
 * held by a relation cannot be moved: the error names the relation.
 */
import type { Vec2 } from "../diagram/primitives.js";
import { resolveComposition } from "./compose.js";
import { ToolkitFailure, closestNames, fail } from "./errors.js";
import type { ToolkitIssue } from "./errors.js";
import { DIMLESS, evalLength, evalQuantity, qdimEqual, unitQuantity, variableScope } from "./expr.js";
import { COMMON_KEYS, getPart, listParts } from "./parts.js";
import type { PartDefinition } from "./parts.js";
import { refIds, relationDeps, relationsOf, resolvePoint } from "./resolver.js";
import type { ComposeModel, ElementSpec, LabelSpec, NumLike, PointRef, Relation } from "./types.js";

export type ModelEdit =
  | { op: "move"; id: string; dx?: NumLike; dy?: NumLike }
  | { op: "move"; id: string; to: PointRef }
  /** Merge properties into an element; null removes one. */
  | { op: "set"; id: string; props: Record<string, unknown> }
  /** Add an element at the end, or right after `after`. */
  | { op: "add"; element: ElementSpec; after?: string }
  | { op: "remove"; id: string }
  /** Set the label; a string keeps the other settings of an existing label, null removes it. */
  | { op: "label"; id: string; label: string | LabelSpec | null }
  | { op: "canvas"; props: Record<string, unknown> }
  | { op: "vars"; props: Record<string, NumLike | null> }
  /** Set or (null) remove title, caption, scales, checks or description. */
  | { op: "model"; props: Record<string, unknown> };

export type EditResult = { ok: true; model: ComposeModel } | { ok: false; errors: ToolkitIssue[] };

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => !!x && typeof x === "object" && !Array.isArray(x);
/** Deep copy of JSON-like data. */
const clone = <T>(x: T): T => (Array.isArray(x) ? x.map(clone) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, clone(v)])) : x) as T;
const tidy = (x: number) => Math.round(x * 1e9) / 1e9;
const isLiteral = (p: unknown): p is { x: NumLike; y: NumLike } => isObj(p) && "x" in p && "y" in p && !("ref" in p);
const isOffsetRef = (p: unknown): p is { ref: string; dx?: NumLike; dy?: NumLike } => isObj(p) && "ref" in p && ("dx" in p || "dy" in p);

const OPS = ["move", "set", "add", "remove", "label", "canvas", "vars", "model"];

export function editModel(model: ComposeModel, edits: ModelEdit[]): EditResult {
  if (!isObj(model) || !Array.isArray(model.elements)) return { ok: false, errors: [{ code: "E_SCHEMA", elements: [], message: "The model must be an object with an \"elements\" list" }] };
  if (!Array.isArray(edits)) return { ok: false, errors: [{ code: "E_SCHEMA", elements: [], message: "\"edits\" must be a list of edits", suggestion: `Each edit is an object with "op": ${OPS.join(", ")}.` }] };
  const next = clone(model);
  const errors: ToolkitIssue[] = [], removed = new Set<string>();
  edits.forEach((e, k) => {
    try { apply(next, e, k, removed); }
    catch (err) {
      if (!(err instanceof ToolkitFailure)) throw err;
      errors.push({ ...err.issue, path: err.issue.path?.startsWith("edits") ? err.issue.path : `edits[${k}]${err.issue.path ? `: ${err.issue.path}` : ""}` });
    }
  });
  if (!errors.length) errors.push(...danglingRefs(next, removed));
  return errors.length ? { ok: false, errors } : { ok: true, model: next };
}

function find(m: ComposeModel, id: unknown, k: number): ElementSpec {
  const el = m.elements.find(e => e.id === id);
  if (el) return el;
  const near = typeof id === "string" ? closestNames(id, m.elements.map(e => e.id)) : [];
  return fail("E_UNKNOWN_REF", typeof id === "string" ? [id] : [], `edits[${k}] names unknown element ${JSON.stringify(id)}`, { path: `edits[${k}].id`, suggestion: near.length ? `Did you mean "${near[0]}"?` : `Elements: ${m.elements.map(e => e.id).slice(0, 40).join(", ")}.` });
}

function partOf(el: ElementSpec, k: number): PartDefinition {
  const def = typeof el.type === "string" ? getPart(el.type) : undefined;
  if (def) return def;
  const near = closestNames(String(el.type), listParts().flatMap(p => [p.type, ...(p.aliases ?? [])]));
  return fail("E_UNKNOWN_PART", [el.id], `Element "${el.id}" has unknown type ${JSON.stringify(el.type)}`, { path: `edits[${k}]`, suggestion: near.length ? `Did you mean "${near[0]}"?` : undefined });
}

function merge(target: Obj, props: unknown, path: string, allowed?: Set<string>): void {
  if (!isObj(props)) fail("E_SCHEMA", [], `${path} must be an object of name: value`, { path });
  for (const [key, v] of Object.entries(props)) {
    if (allowed && !allowed.has(key)) fail("E_SCHEMA", [], `"${key}" cannot be set here`, { path: `${path}.${key}`, suggestion: `Accepted: ${[...allowed].join(", ")}.` });
    if (v === null || v === undefined) delete target[key]; else target[key] = clone(v);
  }
}

function apply(m: ComposeModel, e: ModelEdit, k: number, removed: Set<string>): void {
  const path = `edits[${k}]`;
  if (!isObj(e) || !OPS.includes(e.op as string)) fail("E_SCHEMA", [], `${path} has unknown op ${JSON.stringify((e as Obj | undefined)?.op)}`, { path: `${path}.op`, suggestion: `Use one of ${OPS.join(", ")}.` });
  switch (e.op) {
    case "move": return move(m, e as Obj & { id: string }, k);
    case "set": {
      const el = find(m, e.id, k);
      if (!isObj(e.props)) fail("E_SCHEMA", [e.id], `${path} needs "props": an object of properties to set`, { path: `${path}.props` });
      if ("id" in e.props && e.props.id !== el.id) fail("E_SCHEMA", [e.id], `The id of "${e.id}" cannot be changed`, { path: `${path}.props.id`, suggestion: "Remove the element and add it under the new id." });
      const def = partOf({ ...el, type: (e.props.type as string | undefined) ?? el.type }, k);
      const allowed = new Set([...COMMON_KEYS, ...def.propKeys]);
      for (const key of Object.keys(e.props)) if (e.props[key] !== null && !allowed.has(key)) {
        const position = ["x", "y", "dx", "dy"].includes(key);
        fail("E_SCHEMA", [e.id], `"${key}" is not a property of ${def.type} "${e.id}"`, { path: `${path}.props.${key}`, suggestion: position ? `To move it, use {"op": "move", "id": "${e.id}", "dx": ..., "dy": ...} or "to".` : `${def.type} accepts: ${[...allowed].join(", ")}.${closestNames(key, allowed).length ? ` Did you mean "${closestNames(key, allowed)[0]}"?` : ""}` });
      }
      // A new placement replaces the old one, whichever way each is written.
      if (e.props.at != null && e.props.place === undefined) delete el.place;
      if (e.props.place != null && e.props.at === undefined) delete el.at;
      return merge(el, e.props, `${path}.props`);
    }
    case "add": {
      const el = e.element;
      if (!isObj(el) || typeof el.id !== "string") fail("E_SCHEMA", [], `${path} needs "element" with an "id" and a "type"`, { path: `${path}.element` });
      if (m.elements.some(x => x.id === el.id)) fail("E_DUPLICATE_ID", [el.id], `The model already has an element "${el.id}"`, { path: `${path}.element.id`, suggestion: `Use "set" to change it, or another id such as "${el.id}2".` });
      partOf(el, k);
      let at = m.elements.length;
      if (e.after !== undefined) { find(m, e.after, k); at = m.elements.findIndex(x => x.id === e.after) + 1; }
      m.elements.splice(at, 0, clone(el));
      removed.delete(el.id);
      return;
    }
    case "remove": {
      const el = find(m, e.id, k);
      m.elements.splice(m.elements.indexOf(el), 1);
      removed.add(e.id);
      // Mentions that only grant or list the part go with it.
      for (const o of m.elements) for (const key of ["mayTouch", "avoid", "items"]) if (Array.isArray(o[key]) && (o[key] as unknown[]).includes(e.id)) {
        const rest = (o[key] as unknown[]).filter(x => x !== e.id);
        if (rest.length) o[key] = rest; else if (key !== "items") delete o[key]; else o[key] = rest;
      }
      return;
    }
    case "label": {
      const el = find(m, e.id, k), def = partOf(el, k);
      if (e.label === null) { delete el.label; return; }
      if (!(typeof e.label === "string" ? e.label !== "" : isObj(e.label))) fail("E_SCHEMA", [e.id], `${path}.label must be text, a label object or null`, { path: `${path}.label` });
      if (!def.label) fail("E_SCHEMA", [e.id], `${def.type} "${e.id}" does not take a label`, { path, suggestion: "Add a separate text element." });
      el.label = typeof e.label === "string" && isObj(el.label) ? { ...(el.label as LabelSpec), text: e.label } : clone(e.label);
      return;
    }
    case "canvas": {
      if (!isObj(e.props)) fail("E_SCHEMA", [], `${path} needs "props"`, { path: `${path}.props` });
      const { world, ...rest } = e.props;
      merge(m.canvas as unknown as Obj, rest, `${path}.props`, new Set(["width", "height", "worldUnit"]));
      if (world !== undefined) merge(m.canvas.world as unknown as Obj, world, `${path}.props.world`, new Set(["xMin", "xMax", "yMin", "yMax"]));
      return;
    }
    case "vars": m.vars ??= {}; return merge(m.vars, e.props, `${path}.props`);
    case "model": return merge(m as unknown as Obj, e.props, `${path}.props`, new Set(["title", "caption", "scales", "checks", "description"]));
  }
}

// --- moving ------------------------------------------------------------------------

/** What keeps a part from moving along each axis: a phrase naming the relation, or undefined when it is free. */
export function heldBy(model: ComposeModel, el: ElementSpec): { x?: string; y?: string } {
  const def = getPart(el.type);
  if (!def) return {};
  const holder = model.elements.find(o => getPart(o.type)?.positionsItems && getPart(o.type)!.members!(o).includes(el.id));
  if (holder) { const by = `${holder.type} "${holder.id}" places it as one of its items`; return { x: by, y: by }; }
  const out: { x?: string; y?: string } = {};
  const hold = (x: boolean, y: boolean, by: string) => { if (x) out.x ??= by; if (y) out.y ??= by; };
  if (def.positioning === "points") {
    let points = 0;
    for (const p of def.pointProps ?? []) {
      const v = el[p.name];
      if (v === undefined) continue;
      (Array.isArray(v) ? v : [v]).forEach((q, i) => { points++; if (!isLiteral(q) && !isOffsetRef(q)) hold(true, true, `its "${p.name}${Array.isArray(v) ? `[${i}]` : ""}" is attached to ${JSON.stringify(q)}`); });
    }
    if (!points) hold(true, true, `it is drawn on ${(def.elementRefs?.(el) ?? []).map(r => `"${r}"`).join(" and ") || "other parts"}`);
    return out;
  }
  relationsOf(el).forEach((r, i) => {
    const o = r as unknown as Obj, name = el.at !== undefined && i === 0 ? `"at": ${JSON.stringify(el.at)}` : `place[${el.at !== undefined ? i - 1 : i}] ${JSON.stringify(r)}`;
    const by = `its relation ${name} fixes it`;
    const free = { x: o.dx !== undefined, y: o.dy !== undefined };
    const pt = "at" in o ? o.at : "attach" in o ? o.to : "along" in o ? (o.along as Obj)?.from : "distance" in o ? o.from : undefined;
    if (pt !== undefined) { if (!isLiteral(pt) && !isOffsetRef(pt)) hold(!free.x, !free.y, by); }
    else if ("alignedWith" in o) { if (!isLiteral(o.alignedWith) && !isOffsetRef(o.alignedWith)) hold(o.axis === "x" && !free.x, o.axis === "y" && !free.y, by); }
    else if ("tangentTo" in o) hold(true, true, by);
    else if ("leftOf" in o || "rightOf" in o) hold(!free.x, o.align !== "none" && !free.y, by);
    else if ("above" in o || "below" in o) hold(o.align !== "none" && !free.x, !free.y, by);
  });
  return out;
}

/** v + d for lengths written as numbers or formulas; `d` is in world units. */
function plus(v: NumLike | undefined, d: number, m: ComposeModel): NumLike {
  if (v === undefined) return tidy(d);
  if (d === 0) return v;
  if (typeof v === "number") return tidy(v + d);
  const unit = m.canvas.worldUnit ?? "m", dimless = qdimEqual(evalQuantity(v, variableScope(m.vars ?? {}), "position", []).dim, DIMLESS);
  const suffix = dimless ? "" : ` ${unit}`;
  // Fold into an offset an earlier move left at the end.
  const tail = /^(\(.*\)) ([+-]) (\d+(?:\.\d+)?)( [a-z]+)?$/.exec(v);
  if (tail && (tail[4] ?? "") === suffix && balanced(tail[1]!)) { const sum = tidy((tail[2] === "-" ? -1 : 1) * Number(tail[3]) + d); return sum === 0 ? tail[1]!.slice(1, -1) : `${tail[1]} ${sum < 0 ? "-" : "+"} ${plain(Math.abs(sum))}${suffix}`; }
  return `(${v}) ${d < 0 ? "-" : "+"} ${plain(Math.abs(tidy(d)))}${suffix}`;
}
const plain = (x: number) => String(x).includes("e") ? x.toFixed(9).replace(/0+$/, "") : String(x);
/** Is the leading "(" closed only by the final ")"? */
const balanced = (s: string) => { let n = 0; for (let i = 0; i < s.length; i++) { if (s[i] === "(") n++; else if (s[i] === ")" && --n === 0) return i === s.length - 1; } return false; };

function shiftPoint(p: unknown, d: Vec2, m: ComposeModel): void {
  const o = p as Obj, [kx, ky] = "ref" in o ? ["dx", "dy"] : ["x", "y"];
  if (d.x !== 0) o[kx!] = plus(o[kx!] as NumLike | undefined, d.x, m);
  if (d.y !== 0) o[ky!] = plus(o[ky!] as NumLike | undefined, d.y, m);
}

function move(m: ComposeModel, e: Obj & { id: string }, k: number): void {
  const path = `edits[${k}]`, el = find(m, e.id, k), def = partOf(el, k);
  for (const key of Object.keys(e)) if (!["op", "id", "dx", "dy", "to"].includes(key)) fail("E_SCHEMA", [el.id], `"${key}" is not a field of a move`, { path: `${path}.${key}`, suggestion: "Use dx and/or dy (world units, +y up), or to: a point." });
  if (e.to !== undefined && (e.dx !== undefined || e.dy !== undefined)) fail("E_SCHEMA", [el.id], "A move takes dx/dy or \"to\", not both", { path });
  if (e.to === undefined && e.dx === undefined && e.dy === undefined) fail("E_SCHEMA", [el.id], `The move of "${el.id}" says neither how far nor where to`, { path, suggestion: "Give dx and/or dy (world units, +y up), or to: a point." });

  let d: Vec2;
  if (e.to !== undefined) {
    const inContainer = m.elements.some(o => getPart(o.type)?.members?.(o).includes(el.id));
    const rels = relationsOf(el);
    // Raw or absent placement: the new point simply replaces it (a reference attaches the part there).
    const simple = def.positioning === "placed" && !inContainer && el.place === undefined && (el.at === undefined || isLiteral(el.at) || isOffsetRef(el.at));
    if (simple || (def.positioning === "placed" && !inContainer && rels.length === 0)) {
      const at = clone(e.to) as PointRef;
      if (typeof at !== "string" && !isLiteral(at) && !(isObj(at) && typeof at.ref === "string")) fail("E_SCHEMA", [el.id], `${path}.to is not a point`, { path: `${path}.to`, suggestion: "Use {\"x\": 1, \"y\": 2}, \"id.anchor\" or {\"ref\": \"id.anchor\", \"dx\": 0.5}." });
      const id = refIds(at)[0];
      if (id !== undefined && id !== "canvas") { find(m, id, k); if (id === el.id) fail("E_CIRCULAR", [el.id], `"${el.id}" cannot be moved to a point of itself`, { path: `${path}.to`, suggestion: "Use dx/dy." }); }
      el.at = at;
      return;
    }
    checkFree(m, el, { x: 1, y: 1 }, path);
    const now = resolveComposition(m);
    if (!now.ok) { const w = now.error; fail(w.code, [el.id, ...w.elements.filter(x => x !== el.id)], `Cannot work out where "${el.id}" is now: ${w.message}`, { path, suggestion: w.suggestion }); }
    const target = resolvePoint(e.to as PointRef, now.res.instances, now.ctx, [el.id], `${path}.to`), here = now.res.instances.get(el.id)!.origin;
    d = { x: tidy(target.x - here.x), y: tidy(target.y - here.y) };
  } else {
    const wu = unitQuantity(m.canvas?.worldUnit ?? "m");
    const ctx = { scope: variableScope(m.vars ?? {}), worldUnitSI: wu?.value ?? 1 };
    const L = (key: "dx" | "dy") => e[key] === undefined ? 0 : evalLength(e[key] as NumLike, ctx, `${path}.${key}`, [el.id]);
    d = { x: L("dx"), y: L("dy") };
  }
  checkFree(m, el, d, path);
  if (def.positioning === "points") {
    for (const p of def.pointProps ?? []) { const v = el[p.name]; if (v !== undefined) (Array.isArray(v) ? v : [v]).forEach(q => shiftPoint(q, d, m)); }
    return;
  }
  const rels = relationsOf(el);
  if (!rels.length) {
    if (!def.members) fail("E_UNDERCONSTRAINED", [el.id], `"${el.id}" has no position yet, so it cannot be moved by an offset`, { path, suggestion: "Use \"to\": a point." });
    // A group that sat where its items are: pin it there, then shift.
    const now = resolveComposition(m);
    if (!now.ok) fail(now.error.code, now.error.elements, `Cannot work out where "${el.id}" is now: ${now.error.message}`, { path });
    const o = now.res.instances.get(el.id)!.origin, held = m.elements.find(g => getPart(g.type)?.members?.(g).includes(el.id));
    if (held) fail("E_CONTRADICTORY", [el.id, held.id], `group "${el.id}" has no placement of its own and moves with "${held.id}"`, { path, suggestion: `Move "${held.id}", or give "${el.id}" an "at".` });
    el.at = { x: tidy(o.x + d.x), y: tidy(o.y + d.y) };
    return;
  }
  for (const r of rels) {
    const o = r as unknown as Obj;
    const pt = "at" in o ? o.at : "attach" in o ? o.to : "along" in o ? (o.along as Obj).from : "distance" in o ? o.from : "alignedWith" in o ? o.alignedWith : undefined;
    const movable = isLiteral(pt) || isOffsetRef(pt);
    // rels shares its point objects with the element, so these changes reach it.
    if ("alignedWith" in o) { const ax = { x: o.axis === "x" ? d.x : 0, y: o.axis === "y" ? d.y : 0 }; if (movable) shiftPoint(pt, ax, m); else offset(o, ax, m); }
    else if (movable) shiftPoint(pt, d, m);
    else if ("x" in o) { if (d.x) o.x = plus(o.x as NumLike, d.x, m); }
    else if ("y" in o) { if (d.y) o.y = plus(o.y as NumLike, d.y, m); }
    else if (!("inside" in o)) offset(o, d, m);
  }
}
function offset(o: Obj, d: Vec2, m: ComposeModel): void {
  if (d.x && o.dx !== undefined) o.dx = plus(o.dx as NumLike, d.x, m);
  if (d.y && o.dy !== undefined) o.dy = plus(o.dy as NumLike, d.y, m);
}

function checkFree(m: ComposeModel, el: ElementSpec, d: Vec2, path: string): void {
  const held = heldBy(m, el);
  const by = (d.x !== 0 ? held.x : undefined) ?? (d.y !== 0 ? held.y : undefined);
  if (!by) return;
  const axis = d.x !== 0 && held.x ? d.y !== 0 && held.y ? "" : " horizontally" : " vertically";
  const names = new Set([...relationsOf(el).flatMap(relationDeps), ...m.elements.filter(o => getPart(o.type)?.members?.(o).includes(el.id)).map(o => o.id), ...pointIds(el)]);
  const def = getPart(el.type)!;
  const first = [...names].find(n => m.elements.some(x => x.id === n));
  fail("E_CONTRADICTORY", [el.id, ...names], `"${el.id}" cannot move${axis}: ${by}`, { path, suggestion: `${first ? `Move "${first}" and "${el.id}" follows; or ` : ""}${def.positioning === "points" ? `set its points, e.g. {"op": "set", "id": "${el.id}", "props": {"${def.pointProps?.[0]?.name ?? "from"}": {"ref": "id.anchor", "dx": 0.5}}}` : `change the relation, e.g. {"op": "set", "id": "${el.id}", "props": {"at": {"x": ..., "y": ...}}} to free it, or add "dx"/"dy" to the relation`}.` });
}

// --- references ----------------------------------------------------------------------

function pointIds(el: ElementSpec): string[] {
  const def = getPart(el.type);
  return def?.positioning === "points" ? [...(def.pointProps ?? []).flatMap(p => (Array.isArray(el[p.name]) ? el[p.name] as unknown[] : [el[p.name]]).flatMap(refIds)), ...(def.elementRefs?.(el) ?? [])] : def?.elementRefs?.(el) ?? [];
}

/** What still needs an element that the edits removed. */
function danglingRefs(m: ComposeModel, removed: Set<string>): ToolkitIssue[] {
  if (!removed.size) return [];
  const out: ToolkitIssue[] = [];
  for (const el of m.elements) {
    const def = getPart(el.type);
    if (!def) continue;
    if (def.members && Array.isArray(el.items) && !el.items.some(x => x !== null)) out.push({ code: "E_SCHEMA", elements: [el.id], message: `Removing its items leaves ${el.type} "${el.id}" empty`, suggestion: `Remove "${el.id}" too.` });
    const ids = new Set([...(def.positioning === "placed" ? relationsOf(el).flatMap((r: Relation) => relationDeps(r)) : []), ...pointIds(el)]);
    for (const id of ids) if (removed.has(id)) out.push({ code: "E_UNKNOWN_REF", elements: [id, el.id], message: `"${id}" cannot be removed: "${el.id}" is attached to it`, suggestion: `Remove "${el.id}" too ({"op": "remove", "id": "${el.id}"}), or attach it elsewhere in the same call.` });
  }
  (Array.isArray(m.checks) ? m.checks : []).forEach((c, k) => {
    for (const id of removed) {
      const named = new RegExp(`(^|[^A-Za-z0-9_])${id}(\\.|$)`), dotted = new RegExp(`(^|[^A-Za-z0-9_.])${id}\\.`);
      const o = c as unknown as Obj;
      const uses = [...["vectors", "arrows"].flatMap(f => Array.isArray(o[f]) ? o[f] as unknown[] : []), o.curve, o.point, o.about].some(x => typeof x === "string" && named.test(x) || isObj(x) && typeof x.ref === "string" && named.test(x.ref)) || dotted.test(JSON.stringify(c));
      if (uses) out.push({ code: "E_UNKNOWN_REF", elements: [id, `check:${c.id ?? k}`], message: `"${id}" cannot be removed: check ${c.id ? `"${c.id}"` : k} uses it`, suggestion: "Change the checks in the same call: {\"op\": \"model\", \"props\": {\"checks\": [...]}}.", path: `checks[${k}]` });
    }
  });
  return out;
}
