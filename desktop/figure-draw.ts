import * as toolkit from "../vendor/kinetra/packages/core/src/toolkit/index";
import * as schematic from "../vendor/kinetra/packages/core/src/diagram/circuit_schematic";
import * as circuit from "../vendor/kinetra/packages/core/src/circuit/circuit";
import { placedIllustration } from "../core/illustration";
import { plainWords } from "../core/figure-text";
import { withinFrame } from "./figure-audit";
import { editFigure, type EditModel, type FigureCall } from "./figure-edit";
import { placementFromReport, placementOf, withFree, type Placement } from "./figure-placement";
import { issueText } from "./kinetra-adapters";

/** A drawn figure as the worker returns it when asked where things are: its (edited) call, the drawing and the map; or
 *  why it did not draw, with the map of what was placed; or the plain value of a function that draws nothing. */
export type PlacedFigure = { figure: FigureCall; svg?: string; placement?: Placement; failed?: string; value?: unknown; /** A circuit as it was drawn, in words. */ readback?: string; /** What is not as asked in a best attempt. */ imperfect?: string[] };
/**
 * A circuit in plain facts, for comparing with the picture it was copied from: every part with its nodes, and what meets
 * at each node. Kinetra's own readback is rebuilt from the drawn wires; until it is vendored this one reads the netlist.
 */
const circuitKit = { ...circuit, ...schematic } as unknown as { circuitReadback?: (netlist: unknown) => { ok: boolean; error?: string | { message: string }; text: string; warnings?: string[] }; circuitPlacement?: (netlist: unknown) => Placement; editCircuit?: EditModel };
export function readback(netlist: any): string | undefined {
  if (circuitKit.circuitReadback) { const r = circuitKit.circuitReadback(netlist); return r.ok === false && r.error ? `${r.text}\nFAULT: ${typeof r.error === "string" ? r.error : r.error.message}` : r.text; }
  if (!Array.isArray(netlist?.elements)) return undefined;
  const at = new Map<string, string[]>(), parts = netlist.elements.map((e: any, i: number) => {
    const name = String(e.label ?? e.id ?? `${e.kind} ${i + 1}`), value = e.value !== undefined ? ` ${e.value}${e.unit ? " " + e.unit : ""}` : "";
    for (const node of [e.from, e.to]) at.set(String(node), [...(at.get(String(node)) || []), name]);
    // Which way it points, for the parts where that matters.
    const way = /voltage|battery|^ac/.test(e.kind) ? `, + at ${e.to}` : /current-source/.test(e.kind) ? `, arrow ${e.from} to ${e.to}` : /diode|led/.test(e.kind) ? `, points ${e.from} to ${e.to}` : "";
    return `${name}: ${e.kind}${value}, node ${e.from} to node ${e.to}${way}${e.current ? `, current ${e.current} ${e.from} to ${e.to}` : ""}${e.voltage ? `, voltage ${e.voltage}` : ""}`;
  });
  return `${parts.length} parts. ${parts.join("; ")}. Nodes: ${[...at].map(([node, meet]) => `${node} joins ${meet.join(", ")}${meet.length < 2 ? " only (an open end)" : ""}`).join("; ")}.`;
}
/**
 * The best that can be drawn of a composition whose layout keeps failing: parts that touch are allowed to, the canvas
 * grows round what lies outside it, and a label with nowhere to go is written in the caption. Only looks give way:
 * a failed check, an unknown part or a contradiction means the figure would be wrong, and it is not drawn.
 */
export function bestAttempt(given: any): { model: any; imperfect: string[] } | null {
  const model = structuredClone(given), imperfect = new Set<string>(), pinned = new Set<string>(), el = (id: string) => (model?.elements || []).find((e: any) => e?.id === id);
  for (let k = 0; k < 24; k++) {
    const r = toolkit.compose(model);
    if (r.ok) return { model, imperfect: [...imperfect] };
    let changed = false;
    for (const e of r.errors) {
      const label = e.elements.find((x) => x.startsWith("label:"))?.slice(6) ?? (e.code === "E_LABEL_UNPLACEABLE" ? e.elements[0] : undefined), owner = label !== undefined ? el(label.replace(/^label:/, "")) : undefined;
      if (!/^E_(?:COLLISION|OUT_OF_BOUNDS|LABEL_UNPLACEABLE)$/.test(e.code)) return null;
      if (owner?.label !== undefined) {
        const text = typeof owner.label === "string" ? owner.label : owner.label.text;
        if (typeof owner.label === "object" && (owner.label.position || owner.label.candidates) && !pinned.has(owner.id)) { pinned.add(owner.id); owner.label = { ...owner.label }; delete owner.label.position; delete owner.label.candidates; }
        else { delete owner.label; model.caption = `${model.caption ? model.caption + " · " : ""}${owner.id}: ${text}`; imperfect.add(`the label "${text}" had no room and is in the caption`); }
        changed = true;
      } else if (e.code === "E_COLLISION" && e.elements.length > 1 && el(e.elements[0]) && el(e.elements[1])) {
        const [a, b] = e.elements, first = el(a);
        if ((first.mayTouch || []).includes(b)) return null;
        first.mayTouch = [...(first.mayTouch || []), b]; imperfect.add(`"${a}" and "${b}" overlap`); changed = true;
      } else if (e.code === "E_OUT_OF_BOUNDS" && [model.canvas?.world?.xMin, model.canvas?.world?.xMax, model.canvas?.world?.yMin, model.canvas?.world?.yMax].every(Number.isFinite)) {
        const w = model.canvas.world, dx = (w.xMax - w.xMin) * 0.12, dy = (w.yMax - w.yMin) * 0.12;
        model.canvas = { ...model.canvas, world: { xMin: w.xMin - dx, xMax: w.xMax + dx, yMin: w.yMin - dy, yMax: w.yMax + dy } }; imperfect.add("the canvas was widened to hold every part"); changed = true;
        break;
      }
    }
    if (!changed) return null;
  }
  return null;
}
/** Kinetra's own parts for this, used as soon as the vendored toolkit has them (`report.placement`, `editModel`). */
const kit = toolkit as unknown as { editModel?: EditModel };

/** Draws one figure with its placement. `run` calls the function as an ordinary Kinetra call would. */
export async function drawPlaced(call: FigureCall, edits: unknown, run: (call: FigureCall) => Promise<unknown>, best = false): Promise<PlacedFigure> {
  const edited = edits === undefined ? call : editFigure(call, edits, kit.editModel, circuitKit.editCircuit), figure = edited.fn === "compose" ? { ...edited, args: plainWords(edited.args) } : edited;
  if (figure.module === "clem" && figure.fn === "compose") {
    const r = toolkit.compose(figure.args[0] as any), report = r.report as typeof r.report & { placement?: Placement }, placement = report.placement ?? placementFromReport(report);
    if (!r.ok && best) { const b = bestAttempt(figure.args[0]); if (b) return { ...(await drawPlaced({ ...figure, args: [b.model] }, undefined, run)), imperfect: b.imperfect }; }
    if (!r.ok) return { figure, placement, failed: `The composition did not render (stage ${report.stage}): ${r.errors.map(issueText).join(" | ")}` };
    const svg = r.svg.replace(/^<\?xml[^>]*>\s*/, "");
    return { figure, svg, placement: placement && withFree(placement, svg) };
  }
  const value = await run(figure);
  if (typeof value !== "string" || !value.includes("<svg")) return { figure, value };
  if (figure.fn === "renderCircuit") {
    let placed: Placement | undefined;
    try { placed = circuitKit.circuitPlacement?.(figure.args[0]); } catch { /* read from the drawing, then */ }
    return { figure, svg: value, placement: placed ? withFree({ ...placed, canvas: { ...placed.canvas, yDown: true }, labels: placed.labels ?? [], free: placed.free ?? [], warnings: placed.warnings ?? [] }, value) : placementOf(value), readback: readback(figure.args[0]) };
  }
  const spec = figure.args[0] as any, drawing = figure.fn === "illustration" || (figure.fn === "visual" && spec?.kind === "figure");
  let places;
  // A visual with sliders is placed at its starting values, which only its own compiler knows: that one is read in pixels.
  if (figure.module === "clem" && drawing) try { places = placedIllustration({ items: spec.items, ...(spec.view ? { view: spec.view } : {}), ...(spec.width ? { width: spec.width } : {}) }).places; } catch { /* pixels, then */ }
  return { figure, svg: value, placement: placementOf(value, places, spec?.kind === "3d") };
}
export { withinFrame };
