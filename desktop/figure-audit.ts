import { rawMarkup } from "../core/figure-text.ts";
import { boxOf, contrast, crosses, insidePoly, meets, penetration, readDrawing, type Drawing, type Pt, type Rect, type Shape, type TextShape } from "./figure-geometry.ts";

/**
 * The faults a reader would see in a finished figure, whichever renderer drew it: text over text, a line through text,
 * text hidden behind a shape, and anything cut off by the frame. Each one says what, where and by how much, with the
 * nearest clear spot where there is one, in the same shape as Kinetra's own placement warnings, so one correction loop
 * serves every figure (desktop/chat-figures.ts, desktop/pdf-document.ts, desktop/pptx-deck.ts).
 */
export type FigureWarning = { code: string; elements: string[]; message: string; measured?: Record<string, unknown>; suggestion?: string; /** Edits that put it right, when Kinetra could work them out. */ fix?: unknown[] };
/** World coordinates of a drawing, when its renderer has them: a suggestion is then in the units the figure is written in. */
export type Scale = { pxPerWorldUnit: number };

/** Strokes fainter than this against the paper are grid lines and texture: text may cross them. */
const FAINT = 1.6;
/** A line this thin does not hurt a label outlined in the paper's colour. */
const HAIR = 2.2;
/** Axis numbers sit among the curves by design, and charge signs are drawn in rows on the body they charge. */
const tick = (t: TextShape) => t.size <= 12 && /^[−–-]?[\d.,]+(?:e[+−-]?\d+)?[kM%]?$/.test(t.text);
const sign = (t: TextShape) => /^[+−–-]$/.test(t.text);
const short = (s: string) => `"${s.length > 40 ? s.slice(0, 39) + "…" : s}"`;
const name = (t: Shape) => (t.kind === "text" ? short(t.text) : t.part ?? "a line");
const id = (t: Shape) => t.part ?? (t.kind === "text" ? t.text.slice(0, 40) : "line");
/** The part of a text box its letters fill: what a line has to cross to touch the text. */
const core = (t: TextShape): Rect => ({ x0: t.box.x0 + 1.5, x1: t.box.x1 - 1.5, y0: t.box.y0 + t.size * 0.22, y1: t.box.y1 - t.size * 0.24 });
/** Text at an angle is tested in its own box: points turned back by its angle. */
const level = (t: TextShape) => { const [a, b] = t.quad, l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, c = (b[0] - a[0]) / l, s = (b[1] - a[1]) / l; return (p: Pt): Pt => [c * p[0] + s * p[1], -s * p[0] + c * p[1]]; };
const tilted = (t: TextShape) => Math.abs(t.quad[0][1] - t.quad[1][1]) > 0.5 && Math.abs(t.quad[0][0] - t.quad[1][0]) > 0.5;

/** Everything a label at `box` would touch: other text, visible lines, the frame. */
function clearAt(d: Drawing, t: TextShape, box: Rect) {
  const v = d.view;
  if (box.x0 < v.x0 + 2 || box.y0 < v.y0 + 2 || box.x1 > v.x1 - 2 || box.y1 > v.y1 - 2) return false;
  return !d.shapes.some((s) => s !== t && meets(s.box, box, 2) && (s.kind === "text" ? true : s.kind === "stroke" && contrast(s.color, s.opacity) >= FAINT && s.segs.some((g) => crosses(g, { x0: box.x0 - 2, y0: box.y0 - 2, x1: box.x1 + 2, y1: box.y1 + 2 }))));
}
/** The nearest place this text would be clear, as a shift from where it is; null when there is none within reach. */
function clearShift(d: Drawing, t: TextShape): Pt | null {
  const w = t.box.x1 - t.box.x0, h = t.box.y1 - t.box.y0;
  for (let r = 6; r <= Math.max(72, w); r += 6) for (let k = 0; k < 16; k++) {
    const a = ((k % 2 ? -1 : 1) * Math.ceil(k / 2) * Math.PI) / 8 - Math.PI / 2, dx = Math.round(r * Math.cos(a)), dy = Math.round(r * Math.sin(a));
    if (clearAt(d, t, { x0: t.box.x0 + dx, y0: t.box.y0 + dy, x1: t.box.x0 + dx + w, y1: t.box.y0 + dy + h })) return [dx, dy];
  }
  return null;
}
/** A shift in words, in the figure's own units when it has them ("0.4 right and 0.2 up"). */
export function shiftWords([dx, dy]: Pt, scale?: Scale) {
  const k = scale ? 1 / scale.pxPerWorldUnit : 1, unit = scale ? "" : " px", n = (v: number) => String(+Math.abs(v * k).toPrecision(2));
  return [dx ? `${n(dx)}${unit} ${dx > 0 ? "right" : "left"}` : "", dy ? `${n(dy)}${unit} ${dy > 0 ? "down" : "up"}` : ""].filter(Boolean).join(" and ");
}

/** Whether an opaque shape painted between `under` and the text keeps the text's letters clear of what is below it. */
const backed = (d: Drawing, t: TextShape, under: number) => {
  const c = core(t), pts: Pt[] = [[c.x0, c.y0], [c.x1, c.y0], [c.x1, c.y1], [c.x0, c.y1], [(c.x0 + c.x1) / 2, (c.y0 + c.y1) / 2]];
  return d.shapes.some((s) => s.kind === "fill" && s.order > under && s.order < t.order && s.opacity > 0.8 && meets(s.box, c) && pts.every((p) => insidePoly(p, s.poly)));
};

export function auditDrawing(d: Drawing, scale?: Scale): FigureWarning[] {
  const out: FigureWarning[] = [], texts = d.shapes.filter((s): s is TextShape => s.kind === "text" && !sign(s)), v = d.view;
  const W = v.x1 - v.x0, H = v.y1 - v.y0, moved = new Map<TextShape, Pt | null>();
  const fix = (t: TextShape, otherwise = "shorten it, or give the figure more room there") => {
    if (!moved.has(t)) moved.set(t, clearShift(d, t));
    const to = moved.get(t);
    return to ? `Move ${short(t.text)} ${shiftWords(to, scale)}.` : `No clear spot is near ${short(t.text)}: ${otherwise}.`;
  };
  const seen = new Set<string>();
  const add = (w: FigureWarning) => { const k = w.code + "|" + w.message; if (!seen.has(k)) { seen.add(k); out.push(w); } };
  texts.forEach((a, i) => {
    if (rawMarkup(a.text)) add({ code: "raw-markup", elements: [id(a)], message: `${short(a.text)} prints its markup`, suggestion: "Write it with the characters themselves (θ, ½, x₀) or as a simple script (x_{max})." });
    for (const b of texts.slice(i + 1)) {
      if (!meets(a.box, b.box)) continue;
      // The same words printed twice in one place are an outline and its text.
      if (a.text === b.text && Math.abs(a.box.x0 - b.box.x0) < 1 && Math.abs(a.box.y0 - b.box.y0) < 1) continue;
      const w = Math.min(a.box.x1, b.box.x1) - Math.max(a.box.x0, b.box.x0), h = Math.min(a.box.y1, b.box.y1) - Math.max(a.box.y0, b.box.y0), depth = penetration(a.quad, b.quad);
      // A sliver of a pixel is measurement noise; a real collision covers part of a glyph.
      if (w <= 1.5 || h <= 2 || depth <= 1.5) continue;
      const small = a.text.length <= b.text.length ? a : b;
      add({ code: "text-overlap", elements: [id(a), id(b)], message: `${short(a.text)} overlaps ${short(b.text)}`, measured: { px: Math.round(depth) }, suggestion: fix(small) });
    }
    const outside = Math.max(v.x0 - a.box.x0, v.y0 - a.box.y0, a.box.x1 - v.x1, a.box.y1 - v.y1);
    if (outside > 2) {
      const sides = [a.box.x0 < v.x0 - 2 && "left", a.box.x1 > v.x1 + 2 && "right", a.box.y0 < v.y0 - 2 && "top", a.box.y1 > v.y1 + 2 && "bottom"].filter(Boolean).join(" and ");
      add({ code: "text-clipped", elements: [id(a)], message: `${short(a.text)} runs outside the figure (${sides} edge)`, measured: { px: Math.round(outside) }, suggestion: fix(a, "shorten it, or widen the canvas on that side") });
    }
    const c = core(a), turn = tilted(a) ? level(a) : null, own = turn ? boxOf(a.quad.map(turn)) : null, test = own ? { x0: own.x0 + 1.5, x1: own.x1 - 1.5, y0: own.y0 + a.size * 0.22, y1: own.y1 - a.size * 0.24 } : c;
    for (const s of d.shapes) {
      if (s.kind === "stroke" && !s.free && !tick(a) && meets(s.box, c) && contrast(s.color, s.opacity) >= FAINT && !(a.halo && s.width < HAIR && s.order < a.order)) {
        const hit = s.segs.some((g) => { if (!turn) return crosses(g, test); const p = turn([g[0], g[1]]), q = turn([g[2], g[3]]); return crosses([p[0], p[1], q[0], q[1]], test); });
        if (hit && !(s.order < a.order && backed(d, a, s.order))) add({ code: "text-on-line", elements: [id(a), id(s)], message: `${short(a.text)} is crossed by ${name(s)}${s.part || s.kind !== "stroke" ? "" : ` at (${Math.round((Math.max(s.box.x0, a.box.x0) + Math.min(s.box.x1, a.box.x1)) / 2)}, ${Math.round((Math.max(s.box.y0, a.box.y0) + Math.min(s.box.y1, a.box.y1)) / 2)}) px`}`, suggestion: fix(a) });
      }
      if (s.kind === "fill" && s.order > a.order && s.opacity > 0.8 && meets(s.box, c)) {
        let covered = 0;
        for (let k = 0; k < 12; k++) if (insidePoly([c.x0 + ((c.x1 - c.x0) * (k + 0.5)) / 12, (c.y0 + c.y1) / 2], s.poly)) covered++;
        if (covered >= 3) add({ code: "text-hidden", elements: [id(a), id(s)], message: `${short(a.text)} is hidden behind ${s.part ?? "a shape"}`, suggestion: fix(a) });
      }
    }
  });
  for (const s of d.shapes) {
    if (s.kind === "text" || s.free || (s.kind === "fill" ? contrast(s.color, s.opacity) : contrast(s.color, s.opacity)) < FAINT) continue;
    const over = Math.max(v.x0 - s.box.x0, v.y0 - s.box.y0, s.box.x1 - v.x1, s.box.y1 - v.y1);
    // A shape reaching far past the frame on both sides is a background or a line meant to run off the page.
    if (over <= 3 || (s.box.x0 < v.x0 && s.box.x1 > v.x1) || (s.box.y0 < v.y0 && s.box.y1 > v.y1)) continue;
    const sides = [s.box.x0 < v.x0 - 3 && "left", s.box.x1 > v.x1 + 3 && "right", s.box.y0 < v.y0 - 3 && "top", s.box.y1 > v.y1 + 3 && "bottom"].filter(Boolean).join(" and ");
    add({ code: "content-clipped", elements: [id(s)], message: `${s.part ?? "Part of the drawing"} is cut off at the ${sides} edge`, measured: { px: Math.round(over) }, suggestion: `Move it ${shiftWords([s.box.x0 < v.x0 - 3 ? over : s.box.x1 > v.x1 + 3 ? -over : 0, s.box.y0 < v.y0 - 3 ? over : s.box.y1 > v.y1 + 3 ? -over : 0], scale)}, make it smaller, or widen the canvas (${Math.round(W)} × ${Math.round(H)} px now).` });
  }
  return out;
}
export const auditFigure = (svg: string, scale?: Scale) => auditDrawing(readDrawing(svg), scale);

/** Every text line of a drawing as a box in view pixels. */
export const textBoxes = (svg: string) => readDrawing(svg).shapes.filter((s): s is TextShape => s.kind === "text").map((t) => ({ x: t.box.x0, y: t.box.y0, w: t.box.x1 - t.box.x0, h: t.box.y1 - t.box.y0, text: t.text }));

/** A warning as one line for the AI: what is wrong and what to change. */
export const warningText = (w: FigureWarning) => `${w.message}${w.measured && typeof w.measured.px === "number" ? ` by ${w.measured.px} px` : ""}${/[.!?]$/.test(w.message) ? "" : "."}${w.suggestion ? " " + w.suggestion : ""}${w.fix?.length ? ` Edits: ${JSON.stringify(w.fix)}` : ""}`;

/** Text lines that overlap another line, or stick out of the figure's frame, in words. */
export const textProblems = (svg: string): string[] => auditFigure(svg).filter((w) => w.code === "text-overlap" || w.code === "text-clipped").map((w) => w.message);

/** Figures whose text the AI places or can change: a line through a label there is worth another try. Kinetra's fixed
 *  templates (and curves on a plot) put their own labels, so the same fault is reported there but never holds an answer. */
export function holds(w: FigureWarning, f: { module?: unknown; fn?: unknown; args?: unknown }) {
  // Kinetra's tidiness notes (W_…) are advice on a sound figure; only a line drawn through a part is a fault a reader sees.
  if (w.code.startsWith("W_")) return w.code === "W_CROSSES_PART";
  if (w.code !== "text-on-line") return true;
  const kind = Array.isArray(f.args) ? f.args[0]?.kind : undefined;
  return f.module === "clem" && (f.fn === "visual" ? kind === "figure" || kind === "diagram" : !["plot", "chart", "vectorField", "scalarField", "logicDiagram"].includes(String(f.fn)));
}

/** What is wrong with a figure going into a file, for the maker to send back once: each fault with its fix. */
export const drawingFaults = (svg: string, figure: { module?: unknown; fn?: unknown; args?: unknown }): string[] => auditFigure(svg).filter((w) => holds(w, figure) && !((figure.args as any)?.[0]?.kind === "3d" && w.code === "text-on-line")).map(warningText);

/** The most a frame grows on one side to take in a label, as a share of the figure: past that the figure itself needs a change. */
const GROW = 0.25;
/** The drawing with its frame moved out to hold text that would be cut off at its edge, on the same paper. */
export function withinFrame(svg: string): string {
  const d = readDrawing(svg), v = d.view, W = v.x1 - v.x0, H = v.y1 - v.y0;
  const out = d.shapes.reduce((o, s) => s.kind !== "text" ? o : { x0: Math.max(o.x0, v.x0 - s.box.x0), y0: Math.max(o.y0, v.y0 - s.box.y0), x1: Math.max(o.x1, s.box.x1 - v.x1), y1: Math.max(o.y1, s.box.y1 - v.y1) }, { x0: 0, y0: 0, x1: 0, y1: 0 });
  if (Math.max(out.x0, out.y0, out.x1, out.y1) <= 2 || out.x0 > W * GROW || out.x1 > W * GROW || out.y0 > H * GROW || out.y1 > H * GROW) return svg;
  const by = (v: number) => (v > 2 ? Math.ceil(v + 6) : 0), x = v.x0 - by(out.x0), y = v.y0 - by(out.y0), w = W + by(out.x0) + by(out.x1), h = H + by(out.y0) + by(out.y1);
  const paper = d.shapes.find((s) => s.kind === "fill" && s.box.x0 <= v.x0 && s.box.y0 <= v.y0 && s.box.x1 >= v.x1 && s.box.y1 >= v.y1), color = paper?.kind === "fill" && /^#[0-9a-f]{3,8}$|^\w+$/i.test(paper.color) ? paper.color : "";
  return svg.replace(/<svg\b[^>]*>/, (open) => {
    const attrs = open.slice(4, -1).replace(/\s(?:viewBox|width|height)\s*=\s*"[^"]*"/g, ""), k = (Number.parseFloat(/\swidth\s*=\s*"([\d.]+)/.exec(open)?.[1] ?? "") || W) / W;
    return `<svg${attrs} viewBox="${x} ${y} ${w} ${h}" width="${Math.round(w * k)}" height="${Math.round(h * k)}">${color ? `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${color}"/>` : ""}`;
  });
}
