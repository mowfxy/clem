import * as toolkit from "../vendor/kinetra/packages/core/src/toolkit/index";
import { placedIllustration } from "../core/illustration";
import { withinFrame } from "./figure-audit";
import { editFigure, type EditModel, type FigureCall } from "./figure-edit";
import { placementFromReport, placementOf, withFree, type Placement } from "./figure-placement";
import { issueText } from "./kinetra-adapters";

/** A drawn figure as the worker returns it when asked where things are: its (edited) call, the drawing and the map; or
 *  why it did not draw, with the map of what was placed; or the plain value of a function that draws nothing. */
export type PlacedFigure = { figure: FigureCall; svg?: string; placement?: Placement; failed?: string; value?: unknown };
/** Kinetra's own parts for this, used as soon as the vendored toolkit has them (`report.placement`, `editModel`). */
const kit = toolkit as unknown as { editModel?: EditModel };

/** Draws one figure with its placement. `run` calls the function as an ordinary Kinetra call would. */
export async function drawPlaced(call: FigureCall, edits: unknown, run: (call: FigureCall) => Promise<unknown>): Promise<PlacedFigure> {
  const figure = edits === undefined ? call : editFigure(call, edits, kit.editModel);
  if (figure.module === "clem" && figure.fn === "compose") {
    const r = toolkit.compose(figure.args[0] as any), report = r.report as typeof r.report & { placement?: Placement }, placement = report.placement ?? placementFromReport(report);
    if (!r.ok) return { figure, placement, failed: `The composition did not render (stage ${report.stage}): ${r.errors.map(issueText).join(" | ")}` };
    const svg = r.svg.replace(/^<\?xml[^>]*>\s*/, "");
    return { figure, svg, placement: placement && withFree(placement, svg) };
  }
  const value = await run(figure);
  if (typeof value !== "string" || !value.includes("<svg")) return { figure, value };
  const spec = figure.args[0] as any, drawing = figure.fn === "illustration" || (figure.fn === "visual" && spec?.kind === "figure");
  let places;
  // A visual with sliders is placed at its starting values, which only its own compiler knows: that one is read in pixels.
  if (figure.module === "clem" && drawing) try { places = placedIllustration({ items: spec.items, ...(spec.view ? { view: spec.view } : {}), ...(spec.width ? { width: spec.width } : {}) }).places; } catch { /* pixels, then */ }
  return { figure, svg: value, placement: placementOf(value, places, spec?.kind === "3d") };
}
export { withinFrame };
