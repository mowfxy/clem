/** Small changes to a netlist by element id or label, for "make R2 4 kΩ" and "move the capacitor to the left". */

import { layoutCircuit, placedNetlist } from "./circuit_schematic.js";
import { CircuitError } from "./circuit_spec.js";
import type { CircuitElement, CircuitSpec, GridPoint } from "./circuit_spec.js";

export type CircuitEdit =
  /** Shifts an element, or puts its centre at a position. A netlist without positions first takes the ones it was drawn with. */
  | { op: "move"; id: string; dx?: number; dy?: number; to?: GridPoint }
  /** Merges properties; null removes one. */
  | { op: "set"; id: string; props: Record<string, unknown> }
  | { op: "add"; element: CircuitElement; after?: string }
  /** With `join`, the two nodes of a two-terminal element become one, as if a wire replaced it. */
  | { op: "remove"; id: string; join?: boolean }
  | { op: "label"; id: string; label: string | null; side?: CircuitElement["labelSide"] }
  /** Moves a node, renames it everywhere, or prints a name at it. */
  | { op: "node"; node: string; to?: GridPoint | GridPoint[]; rename?: string; label?: string | null }
  /** Moves one terminal of an element to another node. */
  | { op: "connect"; id: string; terminal: string; node: string }
  /** Merges figure settings such as title, symbols, meshes or boxes; null removes one. */
  | { op: "figure"; props: Record<string, unknown> };
export type CircuitEditResult = { ok: true; netlist: CircuitSpec } | { ok: false; errors: { code: string; message: string; path: string }[] };

const plain = (s: string) => s.replace(/[\s_{}$]/g, "").toLowerCase();

export function editCircuit(netlist: CircuitSpec, edits: CircuitEdit[]): CircuitEditResult {
  let spec: CircuitSpec = structuredClone(netlist);
  const fail = (k: number, code: string, message: string): CircuitEditResult => ({ ok: false, errors: [{ code, message, path: `edits[${k}]` }] });
  if (!Array.isArray(edits)) return fail(0, "E_INPUT", "edits must be a list");
  spec.elements = (spec.elements ?? []).map((e, i) => ({ ...e, id: e.id ?? `E${i + 1}` }));
  for (const [k, e] of edits.entries()) {
    const find = (ref: string): number => {
      const exact = spec.elements.findIndex((q) => q.id === ref);
      if (exact >= 0) return exact;
      const named = spec.elements.map((q, i) => ({ q, i })).filter(({ q }) => q.label !== undefined && plain(q.label) === plain(String(ref)));
      if (named.length === 1) return named[0].i;
      throw new CircuitError("E_REF", named.length ? `"${ref}" names ${named.length} elements: use one of the ids ${named.map(({ q }) => q.id).join(", ")}` : `there is no element "${ref}"; the elements are ${spec.elements.map((q) => (q.label ? `${q.id} (${q.label})` : q.id)).join(", ")}`);
    };
    const merge = (o: object, props: Record<string, unknown>) => { const out = { ...o } as Record<string, unknown>; for (const [p, v] of Object.entries(props ?? {})) if (v === null) delete out[p]; else out[p] = v; return out; };
    try {
      switch (e?.op) {
        case "move": {
          let i = find(e.id);
          if (spec.elements[i].at === undefined) { const l = layoutCircuit(spec); spec = placedNetlist(spec, l.figure!); i = find(e.id); }
          const el = spec.elements[i], shift = (p: GridPoint): GridPoint => [Math.round((p[0] + (e.dx ?? 0)) * 1000) / 1000, Math.round((p[1] + (e.dy ?? 0)) * 1000) / 1000];
          if (el.at === undefined) return fail(k, "E_POSITION", `${e.id} has no position of its own; move its nodes with {op: "node"}`);
          const at = e.to ? e.to : Array.isArray(el.at) ? shift(el.at) : Object.fromEntries(Object.entries(el.at).map(([t, p]) => [t, shift(p)]));
          const { via: _via, ...rest } = el;
          spec.elements[i] = { ...rest, at };
          break;
        }
        case "set": { const i = find(e.id); spec.elements[i] = merge(spec.elements[i], e.props) as unknown as CircuitElement; break; }
        case "add": {
          if (!e.element?.kind) return fail(k, "E_INPUT", 'add needs "element" with a "kind"');
          let id = e.element.id ?? "", n = spec.elements.length + 1;
          while (!id || (e.element.id === undefined && spec.elements.some((q) => q.id === id))) id = `E${n++}`;
          if (spec.elements.some((q) => q.id === id)) return fail(k, "E_INPUT", `there already is an element "${id}"`);
          spec.elements.splice(e.after === undefined ? spec.elements.length : find(e.after) + 1, 0, { ...e.element, id });
          break;
        }
        case "remove": {
          const i = find(e.id), el = spec.elements[i];
          if (e.join) {
            const [a, b] = el.from !== undefined ? [el.from, el.to] : Object.values(el.terminals ?? {});
            if (a === undefined || b === undefined || Object.keys(el.terminals ?? {}).length > 2) return fail(k, "E_INPUT", `${e.id} does not have two terminals to join`);
            spec.elements.splice(i, 1); spec = rename(spec, b, a);
            // Parts that now have both ends on one node are shorted out.
            const gone = spec.elements.filter((q) => q.from !== undefined && q.from === q.to);
            if (gone.length) return fail(k, "E_INPUT", `joining the ends of ${e.id} would short ${gone.map((q) => q.label ?? q.id).join(", ")}; remove those first`);
          } else spec.elements.splice(i, 1);
          break;
        }
        case "label": { const i = find(e.id); spec.elements[i] = merge(spec.elements[i], { label: e.label, ...(e.side ? { labelSide: e.side } : {}) }) as unknown as CircuitElement; break; }
        case "node": {
          const used = new Set(spec.elements.flatMap((q) => [q.from, q.to, q.node, ...Object.values(q.terminals ?? {})]));
          if (!used.has(e.node)) return fail(k, "E_REF", `there is no node "${e.node}"; the nodes are ${[...used].filter((n) => n !== undefined).join(", ")}`);
          if (e.to) spec.layout = { ...(spec.layout ?? placedNetlist(spec, layoutCircuit(spec).figure!).layout ?? {}), [e.node]: e.to };
          if (e.label !== undefined) { const l: Record<string, string> = spec.nodeLabels && typeof spec.nodeLabels === "object" ? { ...spec.nodeLabels } : spec.nodeLabels ? Object.fromEntries([...used].filter((n): n is string => !!n).map((n) => [n, n])) : {}; if (e.label === null) delete l[e.node]; else l[e.node] = e.label; spec.nodeLabels = l; }
          if (e.rename !== undefined) { if (used.has(e.rename)) return fail(k, "E_INPUT", `node "${e.rename}" already exists; renaming would join the two nodes`); spec = rename(spec, e.node, e.rename); }
          break;
        }
        case "connect": {
          const i = find(e.id), el = spec.elements[i];
          if (e.terminal === "from" || e.terminal === "to") { if (el[e.terminal] === undefined) return fail(k, "E_TERMINAL", `${e.id} names its terminals ${Object.keys(el.terminals ?? {}).join(", ")}`); spec.elements[i] = { ...el, [e.terminal]: e.node }; }
          else if (el.terminals?.[e.terminal] === undefined) return fail(k, "E_TERMINAL", `${e.id} has no terminal "${e.terminal}"; it has ${Object.keys(el.terminals ?? { from: 1, to: 1 }).join(", ")}`);
          else spec.elements[i] = { ...el, terminals: { ...el.terminals, [e.terminal]: e.node } };
          break;
        }
        case "figure": { if (e.props?.elements !== undefined) return fail(k, "E_INPUT", "figure settings do not include elements; use add, set and remove"); spec = merge(spec, e.props) as unknown as CircuitSpec; break; }
        default: return fail(k, "E_INPUT", `unknown edit ${JSON.stringify((e as { op?: string })?.op)}; use move, set, add, remove, label, node, connect or figure`);
      }
    } catch (err) { return fail(k, err instanceof CircuitError ? err.code : "E_INPUT", (err as Error).message.replace(/^Circuit: /, "")); }
  }
  return { ok: true, netlist: spec };
}
function rename(spec: CircuitSpec, from: string, to: string): CircuitSpec {
  const r = <T,>(n: T): T => ((n as unknown) === from ? (to as unknown as T) : n), key = <V,>(o: Record<string, V> | undefined) => (o ? Object.fromEntries(Object.entries(o).filter(([k]) => k !== from || !(to in o)).map(([k, v]) => [r(k), v])) : undefined);
  return {
    ...spec, ...(spec.ground !== undefined ? { ground: r(spec.ground) } : {}), ...(spec.order ? { order: [...new Set(spec.order.map(r))] } : {}), ...(spec.layout ? { layout: key(spec.layout) } : {}),
    ...(spec.nodeLabels && typeof spec.nodeLabels === "object" ? { nodeLabels: key(spec.nodeLabels) } : {}), ...(spec.voltages ? { voltages: spec.voltages.map((v) => ({ ...v, plus: r(v.plus), minus: r(v.minus) })) } : {}),
    elements: spec.elements.map((e) => ({ ...e, ...(e.from !== undefined ? { from: r(e.from) } : {}), ...(e.to !== undefined ? { to: r(e.to) } : {}), ...(e.node !== undefined ? { node: r(e.node) } : {}), ...(e.terminals ? { terminals: Object.fromEntries(Object.entries(e.terminals).map(([t, n]) => [t, r(n)])) } : {}) })),
  };
}
