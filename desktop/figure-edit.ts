/**
 * Small changes to a figure by the name of the part, so a correction is one short request and not the whole model again.
 * `editModel` is Kinetra's interface for its composition models; the one here stands in until the vendored toolkit
 * exports it, and edits every other figure Clem draws the same way: items, nodes and objects by their id, anything else
 * by its place in the model ("steps[2]", "series[0]", "root.children[1]").
 */
export type FigureEdit =
  | { op: "move"; id: string; dx?: number; dy?: number; to?: [number, number] }
  | { op: "set"; id: string; props?: Record<string, unknown>; value?: unknown }
  | { op: "add"; element: unknown; after?: string; into?: string }
  | { op: "remove"; id: string }
  | { op: "label"; id: string; label: string | Record<string, unknown> | null }
  | { op: "canvas"; props: Record<string, unknown> }
  | { op: "vars"; props: Record<string, unknown> };
export type EditModel = (model: any, edits: FigureEdit[]) => any;
export type FigureCall = { module: string; fn: string; args: unknown[] };
export const MAX_EDITS = 40;

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);
const LISTS = ["elements", "items", "nodes", "objects", "layers", "steps", "events", "branches", "sets", "series", "data"];
/** Merges props onto an object; null takes a field away. */
const merge = (o: Record<string, any>, props: Record<string, unknown>) => { for (const [k, v] of Object.entries(props)) { if (k === "__proto__" || k === "constructor") continue; if (v === null) delete o[k]; else o[k] = isObj(v) && isObj(o[k]) ? merge({ ...o[k] }, v) : v; } return o; };
const names = (model: any) => LISTS.flatMap((l) => (Array.isArray(model?.[l]) ? model[l].map((e: any, i: number) => (isObj(e) && typeof e.id === "string" ? e.id : l === "elements" && typeof e?.label === "string" ? e.label : l === "items" && isObj(e) ? `${e.type}-${i + 1}` : `${l}[${i}]`)) : []));

type Found = { list: any; key: number | string; value: any };
/** The part an edit names: by id, by "type-3" (an illustration's third item), or by its path in the model. */
function find(model: any, id: unknown): Found {
  if (typeof id !== "string" || !id) throw Error('needs the "id" of a part');
  for (const l of LISTS) if (Array.isArray(model[l])) { const i = model[l].findIndex((e: any) => isObj(e) && e.id === id); if (i >= 0) return { list: model[l], key: i, value: model[l][i] }; }
  // A circuit's parts are known by their labels ("R_1").
  if (Array.isArray(model.elements)) { const named = model.elements.flatMap((e: any, i: number) => (isObj(e) && e.id === undefined && e.label === id ? [i] : [])); if (named.length === 1) return { list: model.elements, key: named[0], value: model.elements[named[0]] }; }
  const nth = /^([A-Za-z]+)-(\d+)$/.exec(id);
  if (nth && Array.isArray(model.items) && model.items[Number(nth[2]) - 1]?.type === nth[1]) return { list: model.items, key: Number(nth[2]) - 1, value: model.items[Number(nth[2]) - 1] };
  const steps = id.match(/[A-Za-z_][\w-]*|\[\d+\]/g);
  if (steps && steps.join("") === id.replace(/\./g, "")) {
    let list: any = null, key: number | string = "", value: any = model;
    for (const s of steps) { list = value; key = s[0] === "[" ? Number(s.slice(1, -1)) : s; if (list === null || typeof list !== "object" || !Object.hasOwn(list, key)) { value = undefined; break; } value = list[key]; }
    if (value !== undefined) return { list, key, value };
  }
  const all = names(model);
  throw Error(`there is no part "${id}"${all.length ? ` (parts: ${all.slice(0, 40).join(", ")}${all.length > 40 ? ", …" : ""})` : ""}`);
}
/** A coordinate moved by a number; a formula keeps its formula. */
const plus = (v: any, d: number) => (!d ? v : typeof v === "number" ? +(v + d).toPrecision(12) : typeof v === "string" ? `(${v}) ${d < 0 ? "-" : "+"} ${Math.abs(d)}` : d);
/** A point moved: coordinates, or an anchor with an offset (written "ref" in a composition and "at" in an illustration). */
function shifted(p: any, dx: number, dy: number, ref: "ref" | "at"): any {
  if (typeof p === "string") return { [ref]: p, ...(dx ? { dx } : {}), ...(dy ? { dy } : {}) };
  if (Array.isArray(p)) return [plus(p[0], dx), plus(p[1], dy)];
  if (isObj(p) && ("ref" in p || "at" in p)) return { ...p, dx: plus(p.dx ?? 0, dx), dy: plus(p.dy ?? 0, dy) };
  if (isObj(p) && "x" in p) return { ...p, x: plus(p.x, dx), y: plus(p.y, dy) };
  throw Error("has a position that cannot be moved by an amount");
}
const POINTS = ["at", "from", "to", "center", "start", "end", "p1", "p2", "a", "b"];
const isPoint = (v: any) => typeof v === "string" || (Array.isArray(v) && v.length === 2 && !Array.isArray(v[0])) || (isObj(v) && ("x" in v || "ref" in v || "at" in v));
function move(e: any, edit: { dx?: number; dy?: number; to?: [number, number] }, ref: "ref" | "at") {
  if (!isObj(e)) throw Error("is not something with a position");
  let { dx = 0, dy = 0 } = edit;
  if (![dx, dy].every(Number.isFinite)) throw Error('"dx" and "dy" are numbers in the figure\'s units');
  if (edit.to !== undefined) {
    if (!Array.isArray(edit.to) || edit.to.length !== 2 || !edit.to.every(Number.isFinite)) throw Error('"to" is a point [x, y]');
    const at = typeof e.x === "number" && typeof e.y === "number" ? [e.x, e.y] : Array.isArray(e.at) && e.at.every(Number.isFinite) ? e.at : isObj(e.at) && Number.isFinite(e.at.x) && Number.isFinite(e.at.y) ? [e.at.x, e.at.y] : null;
    // What hangs on another part, or on formulas, is put at the point itself.
    if (!at) { if (e.x !== undefined || e.y !== undefined) { e.x = edit.to[0]; e.y = edit.to[1]; return; } if (e.at !== undefined || e.place !== undefined) { delete e.place; e.at = ref === "ref" ? { x: edit.to[0], y: edit.to[1] } : [...edit.to]; return; } throw Error('has more than one point: use "dx" and "dy"'); }
    dx = edit.to[0] - at[0]; dy = edit.to[1] - at[1];
  }
  if (!dx && !dy) { if (edit.to === undefined) throw Error('needs "dx", "dy" or "to"'); return; }
  if (e.on !== undefined) throw Error(`rests on "${e.on}": change "at" (0–1 along it) with set, or take it off with {"on":null,"x":…,"y":…}`);
  let moved = false;
  // Clem's ropes and dimensions run between points; each moves whole.
  if (e.x !== undefined || e.y !== undefined) { e.x = plus(e.x ?? 0, dx); e.y = plus(e.y ?? 0, dy); moved = true; }
  else {
    for (const k of POINTS) if (e[k] !== undefined && isPoint(e[k])) { e[k] = shifted(e[k], dx, dy, ref); moved = true; }
    for (const k of ["points", "path", "via"]) if (Array.isArray(e[k]) && e[k].every(isPoint)) { e[k] = e[k].map((p: any) => shifted(p, dx, dy, ref)); moved = true; }
  }
  if (!moved && e.place !== undefined) {
    const list = Array.isArray(e.place) ? e.place : [e.place];
    e.place = list.map((r: any) => {
      if (r.at !== undefined) { moved = true; return { ...r, at: shifted(r.at, dx, dy, ref) }; }
      if (r.attach !== undefined && r.to !== undefined) { moved = true; return { ...r, to: shifted(r.to, dx, dy, ref) }; }
      if (r.x !== undefined && dx) { moved = true; return { ...r, x: plus(r.x, dx) }; }
      if (r.y !== undefined && dy) { moved = true; return { ...r, y: plus(r.y, dy) }; }
      return r;
    });
    if (e.place.length === 1 && !Array.isArray(e.place)) e.place = e.place[0];
    if (!moved) throw Error(`is placed by a relation (${JSON.stringify(list[0]).slice(0, 120)}): change it with set {"place":…}, for example its "gap"`);
  }
  if (!moved) throw Error("has no position of its own: this drawing lays its parts out itself, so change their order, text or links instead");
}
function relabel(e: any, label: any) {
  if (!isObj(e)) throw Error("does not take a label");
  if (label === null) { delete e.label; return; }
  if (typeof label === "string") { e.label = isObj(e.label) ? { ...e.label, text: label } : label; return; }
  if (!isObj(label)) throw Error('"label" is the new text, {"position":"below"} or null to take it away');
  e.label = merge(isObj(e.label) ? { ...e.label } : { ...(typeof e.label === "string" ? { text: e.label } : {}) }, label);
}

/** Applies edits to a model and returns the new one; the given model is untouched, and one edit that cannot apply means none does. */
export const editModel: EditModel = (model, edits) => edited(model, edits, "ref");
function edited(model: any, edits: FigureEdit[], ref: "ref" | "at") {
  const out = structuredClone(model);
  if (!isObj(out)) throw Error("This figure's argument is not a model that can be edited: send the call again with the new arguments.");
  edits.forEach((edit: any, i) => {
    try {
      if (!isObj(edit)) throw Error("is not an object");
      switch (edit.op) {
        case "move": move(find(out, edit.id).value, edit, ref); break;
        case "set": {
          if (edit.id === undefined || edit.id === "model") { if (!isObj(edit.props)) throw Error('needs "props"'); merge(out, edit.props); break; }
          const f = find(out, edit.id);
          if (edit.value !== undefined) f.list[f.key] = edit.value;
          else if (isObj(edit.props) && isObj(f.value)) merge(f.value, edit.props);
          else throw Error(isObj(f.value) ? 'needs "props"' : 'is a plain value: give "value"');
          break;
        }
        case "add": {
          if (edit.element === undefined) throw Error('needs "element"');
          const key = edit.into ?? LISTS.find((l) => Array.isArray(out[l])), list = edit.after !== undefined ? find(out, edit.after).list : key && (typeof key === "string" && Array.isArray(out[key]) ? out[key] : find(out, key).value);
          if (!Array.isArray(list)) throw Error('there is no list to add to: name one with "into"');
          list.splice(edit.after !== undefined ? Number(find(out, edit.after).key) + 1 : list.length, 0, edit.element);
          break;
        }
        case "remove": {
          const f = find(out, edit.id);
          if (Array.isArray(f.list)) f.list.splice(Number(f.key), 1); else delete f.list[f.key];
          // A node goes with the arrows that met it.
          if (f.list === out.nodes && Array.isArray(out.edges)) out.edges = out.edges.filter((e: any) => e?.from !== edit.id && e?.to !== edit.id);
          break;
        }
        case "label": {
          const f = find(out, edit.id);
          // An illustration keeps the side beside the text, not in it.
          if (ref === "at" && isObj(edit.label) && "position" in edit.label) { const { position, text } = edit.label; if (text !== undefined) f.value.label = text; if (position === null) delete f.value.labelPosition; else f.value.labelPosition = position; }
          else if (ref === "at" && typeof f.value === "string") f.list[f.key] = edit.label;
          else relabel(f.value, edit.label);
          break;
        }
        case "canvas": { if (!isObj(edit.props)) throw Error('needs "props"'); const at = isObj(out.canvas) ? "canvas" : isObj(out.view) && ("x" in edit.props || "y" in edit.props) ? "view" : ""; if (at) merge(out[at], edit.props); else merge(out, Array.isArray(out.items) && ("x" in edit.props || "y" in edit.props) ? { view: edit.props } : edit.props); break; }
        case "vars": if (!isObj(edit.props)) throw Error('needs "props"'); out.vars = merge({ ...(out.vars || {}) }, edit.props); break;
        default: throw Error('has no "op" this knows: use move, set, add, remove, label, canvas or vars');
      }
    } catch (error) {
      throw Error(`Edit ${i + 1}${isObj(edit) ? ` (${edit.op ?? "no op"}${edit.id ? ` ${edit.id}` : ""})` : ""} ${(error as Error).message}. Nothing was changed.`);
    }
  });
  return out;
}

const refusals = (errors: any[] = []) => errors.map((e) => (e?.message ? `${e.message}.${e.suggestion ? ` ${e.suggestion}` : ""}` : String(e))).join(" ") + " Nothing was changed.";
/** A figure with edits applied to its model (its first argument). `kit` is Kinetra's own editModel, used for compositions once it exists. */
export function editFigure(figure: FigureCall, edits: unknown, kit?: EditModel, circuitKit?: EditModel): FigureCall {
  const list = Array.isArray(edits) ? edits : isObj(edits) ? [edits] : [];
  if (!list.length) throw Error('"edits" must be a list such as [{"op":"move","id":"pump","dx":1}].');
  if (list.length > MAX_EDITS) throw Error(`At most ${MAX_EDITS} edits at a time.`);
  const [model, ...rest] = figure.args, composed = figure.module === "clem" && figure.fn === "compose";
  if (figure.fn === "renderCircuit" && circuitKit) {
    const done = circuitKit(structuredClone(model), list as FigureEdit[]);
    if (done?.ok === false) throw Error(refusals(done.errors));
    return { ...figure, args: [done?.netlist ?? done, ...rest] };
  }
  if (!composed || !kit) return { ...figure, args: [edited(model, list as FigureEdit[], composed ? "ref" : "at"), ...rest] };
  // Kinetra puts a label object in place of the old one, so one that changes only its side takes the words along.
  const labels = new Map<string, any>((Array.isArray((model as any)?.elements) ? (model as any).elements : []).map((e: any) => [e?.id, e?.label]));
  const whole = list.map((e: any) => {
    if (e?.op === "move" && Array.isArray(e.to)) return { ...e, to: { x: e.to[0], y: e.to[1] } };
    if (e?.op !== "label") return e;
    const was = labels.get(e.id), label = isObj(e.label) && e.label.text === undefined && was ? merge({ ...(isObj(was) ? was : { text: was }) }, e.label) : e.label;
    labels.set(e.id, label);
    return { ...e, label };
  });
  const done = kit(structuredClone(model), whole);
  // Kinetra may answer with the model itself or with a result that holds it.
  if (done?.ok === false || Array.isArray(done?.errors) && done.errors.length) throw Error(refusals(done.errors));
  return { ...figure, args: [Array.isArray(done?.elements) ? done : done?.model ?? done, ...rest] };
}
