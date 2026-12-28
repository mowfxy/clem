/**
 * Concept diagrams for documents: flowcharts, charts, timelines, cycles, mind maps, trees and Venn diagrams.
 * Pure functions from plain JSON to SVG in the document's own typography and colours, so a PDF never needs a
 * hand-written picture. Every label is escaped and every size is bounded.
 */
import { glyphsWidth } from "../core/glyph-widths.ts";
import "../core/glyph-widths-sans.ts";
import { builtSize, figureText, runOffsets, SCRIPT_SIZE, setLabel, tidyFigureText } from "../core/figure-text.ts";
const ACCENT = "#1f4e79", INK = "#1b1d21", MUTED = "#5c6169", LINE = "#8a9098", PAPER = "#ffffff";
const FILLS = ["#e8f0f8", "#fbeee6", "#e9f4e6", "#fbf3e0", "#efe9f6", "#e4f3f2"];
const STROKES = ["#1f4e79", "#b4532a", "#3f7a31", "#b7801a", "#6b4c9a", "#237b7b"];
const SERIES = ["#1f4e79", "#c0504d", "#4f8a3c", "#d08c1f", "#6b4c9a", "#2a8c8c", "#7a7f87", "#a33d6b"];
const FONT = "'Mowafy Sans','Mowafy Math','Segoe UI',Calibri,Arial,sans-serif";

const esc = (text: unknown) => String(text ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const num = (n: number) => (Math.round(n * 10) / 10).toString();
const textWidth = (text: string, size: number, weight = 400): number => builtSize(text, size)?.w ?? figureText(text).reduce((w, r) => w + glyphsWidth(r.text, size * (r.shift ? SCRIPT_SIZE : 1), FONT, weight), 0);
/** A label's markup resolved (core/figure-text.ts), and Greek letters spelled out as words: "rho^2 sin(phi) drho" reads
 *  "ρ² sin(φ) dρ". Powers that are numbers become the characters for them. */
const SUPER: Record<string, string> = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "−": "⁻", n: "ⁿ" };
export const symbols = (text: string) => tidyFigureText(text.replace(/(^|[^\\A-Za-z])(d?)(alpha|beta|gamma|delta|epsilon|theta|lambda|rho|sigma|tau|phi|omega)(?![A-Za-z])/g, (_, before: string, d: string, g: string) => `${before}${d}\\${g} `))
  .replace(/\^\{(−?[0-9n]+)\}/g, (_, p: string) => [...p].map((c) => SUPER[c]).join(""));
/** Lines no wider than `max`: a word longer than a line is broken, and what does not fit in `lines` ends in "…". */
function wrap(text: string, max: number, size: number, lines = 4, weight = 700) {
  const fits = (t: string) => textWidth(t, size, weight) <= max;
  // A formula stays whole, when it fits.
  if (builtSize(text, size) && fits(text)) return [text];
  const words = symbols(String(text ?? "")).replace(/[ \n\t\r]+/g, " ").trim().split(" ").flatMap((word) => {
    const parts: string[] = [];
    while (!fits(word) && [...word].length > 1 && !/[_^]\{|[\u0600-\u06ff]/.test(word)) {
      let n = [...word].length - 1;
      while (n > 1 && !fits([...word].slice(0, n).join("") + "-")) n--;
      parts.push([...word].slice(0, n).join("") + "-"); word = [...word].slice(n).join("");
    }
    return [...parts, word];
  });
  const out: string[] = [];
  for (const word of words) { const last = out.length - 1; if (last >= 0 && fits(out[last] + " " + word)) out[last] += " " + word; else out.push(word); }
  if (out.length > lines) { out.length = lines; let last = out[lines - 1]; while (last && !fits(last + "…")) last = last.slice(0, -1); out[lines - 1] = last.trimEnd() + "…"; }
  return out;
}
/** What an edit or the placement map calls a piece of a diagram: a node's id, or its place in the specification. */
const part = (name: string, body: string) => `<g data-part="${esc(name)}">${body}</g>`;
/** How tall lines set at `size` are, a formula at its own height. */
const blockHeight = (lines: string[], size: number, lead = size * 1.25) => lines.reduce((h, l) => { const b = builtSize(l, size); return h + Math.max(lead, b ? b.above + b.below + 3 : 0); }, 0);
function textBlock(lines: string[], x: number, y: number, size: number, { weight = 400, color = INK, anchor = "middle" }: { weight?: number; color?: string; anchor?: string } = {}): string {
  const lead = size * 1.25, top = y - ((lines.length - 1) * lead) / 2;
  if (lines.some((l) => builtSize(l, size))) return lines.map((l, i) => setLabel(l, x, top + i * lead, size, `font-family="${FONT}" font-weight="${weight}" fill="${color}" text-anchor="${anchor}"`) ?? textBlock([l], x, top + i * lead, size, { weight, color, anchor })).join("");
  // Scripts are set lower or higher than their line; the next line starts from its own base again.
  let left = 0;
  const body = lines.map((l, i) => {
    const runs = figureText(l), dy = runOffsets(runs, size), base = left;
    left = dy.reduce((a, b) => a + b, 0);
    return runs.map((r, k) => `<tspan${k ? "" : ` x="${num(x)}"`} dy="${num(dy[k] + (k ? 0 : (i ? lead : 0) - base))}"${r.shift ? ` font-size="${num(size * SCRIPT_SIZE)}"` : ""}${r.bold ? ' font-weight="700"' : ""}>${esc(r.text)}</tspan>`).join("");
  }).join("");
  return `<text x="${num(x)}" y="${num(top)}" font-family="${FONT}" font-size="${size}" font-weight="${weight}" fill="${color}" text-anchor="${anchor}" dominant-baseline="middle">${body}</text>`;
}
const arrowDef = (id = "arrow", color = LINE) => `<marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="${color}"/></marker>`;
function svg(width: number, height: number, body: string, title?: string) {
  const w = Math.ceil(width), lines = title ? wrap(title, w - 28, 15, 3) : [], head = title ? 15 + lines.length * 19 : 0, h = Math.ceil(height + head);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="${PAPER}"/>` +
    (title ? textBlock(lines, w / 2, 8.5 + lines.length * 9.5, 15, { weight: 700, color: INK }) : "") + `<g transform="translate(0 ${head})">${body}</g></svg>`;
}
/** A requested size in pixels, clamped; anything that is not a number (such as "wide") falls back to the default instead of drawing at NaN. */
const bounded = (value: unknown, fallback: number, min: number, max: number) => { const n = Number(value); return Math.min(Math.max(Number.isFinite(n) && n ? n : fallback, min), max); };
const list = <T,>(value: unknown, name: string, max: number): T[] => {
  if (!Array.isArray(value) || !value.length) throw Error(`${name} must be a non-empty list`);
  if (value.length > max) throw Error(`${name} can have at most ${max} entries`);
  return value as T[];
};

type FlowNode = { id: string; label: string; shape?: "process" | "decision" | "start" | "end" | "io" | "note" | "data" };
type FlowEdge = { from: string; to: string; label?: string };
/**
 * A flowchart laid out in layers (top to bottom, or left to right), with decisions as diamonds, start/end as pills,
 * input/output as parallelograms, labelled arrows, and loops drawn around the side instead of through boxes.
 */
export function flowchart(spec: { title?: string; direction?: "down" | "right"; nodes: FlowNode[]; edges: FlowEdge[]; width?: number }) {
  const nodes = list<FlowNode>(spec?.nodes, "nodes", 40), edges = Array.isArray(spec?.edges) ? spec.edges.slice(0, 80) : [];
  const ids = new Set<string>();
  for (const n of nodes) { if (!n || typeof n.id !== "string" || typeof n.label !== "string") throw Error('each node needs "id" and "label"'); if (ids.has(n.id)) throw Error(`duplicate node id "${n.id}"`); ids.add(n.id); }
  for (const e of edges) if (!ids.has(e?.from) || !ids.has(e?.to)) throw Error(`edge ${e?.from} → ${e?.to} refers to a missing node`);
  // Back edges (loops) are found by depth-first search so layering follows the forward flow.
  const out = new Map<string, FlowEdge[]>(nodes.map((n) => [n.id, []]));
  edges.forEach((e) => out.get(e.from)!.push(e));
  const state = new Map<string, number>(), back = new Set<FlowEdge>();
  const visit = (id: string) => { state.set(id, 1); for (const e of out.get(id)!) { const s = state.get(e.to); if (s === 1) back.add(e); else if (!s) visit(e.to); } state.set(id, 2); };
  const incoming = new Set(edges.map((e) => e.to));
  for (const n of nodes) if (!incoming.has(n.id) && !state.get(n.id)) visit(n.id);
  for (const n of nodes) if (!state.get(n.id)) visit(n.id);
  const forward = edges.filter((e) => !back.has(e) && e.from !== e.to);
  const layer = new Map<string, number>(nodes.map((n) => [n.id, 0]));
  for (let pass = 0; pass < nodes.length; pass++) { let moved = false; for (const e of forward) if (layer.get(e.to)! < layer.get(e.from)! + 1) { layer.set(e.to, layer.get(e.from)! + 1); moved = true; } if (!moved) break; }
  const layers: string[][] = [];
  nodes.forEach((n) => (layers[layer.get(n.id)!] ||= []).push(n.id));
  // Two barycentre sweeps reduce crossings.
  for (let sweep = 0; sweep < 2; sweep++) for (let i = 1; i < layers.length; i++) {
    const prev = layers[i - 1] || [], pos = (id: string) => { const parents = forward.filter((e) => e.to === id).map((e) => prev.indexOf(e.from)).filter((x) => x >= 0); return parents.length ? parents.reduce((a, b) => a + b, 0) / parents.length : Infinity; };
    layers[i] = (layers[i] || []).slice().sort((a, b) => pos(a) - pos(b));
  }
  // A long single chain of steps (no branches or loops) is set in rows read left to right, as a textbook does, so it
  // stays readable at print width without running down a whole page. Branching charts go across only while they
  // have at most four steps; past that they run down the page.
  const chain = !back.size && layers.every((ids) => ids?.length === 1) && forward.every((e) => layer.get(e.to) === layer.get(e.from)! + 1);
  const rows = chain && layers.length > (spec.direction === "right" ? 4 : 6);
  const across = rows || (spec.direction === "right" && layers.length <= 4);
  // A layer of many steps gets narrower ones, so the chart still reads at the width of a page.
  const widest = Math.max(...layers.map((ids) => ids?.length || 0)), size = 12.5, boxW = across ? 150 : Math.max(100, Math.min(170, 1000 / widest - 26));
  const dims = new Map<string, { w: number; h: number; lines: string[] }>();
  for (const n of nodes) {
    const decision = n.shape === "decision";
    const lines = wrap(n.label, decision ? boxW * 0.62 : boxW - 22, size, decision ? 4 : 7);
    // A diamond is tall enough for its widest line to lie inside it at the height of its first and last lines.
    const h = Math.max(decision ? 70 : 42, decision ? (blockHeight(lines, size) + 4) / (1 - (Math.max(...lines.map((l) => textWidth(l, size))) + 6) / (boxW + 10)) : blockHeight(lines, size) + 20);
    dims.set(n.id, { w: decision ? boxW + 10 : boxW, h, lines });
  }
  const labelSize = (text: string) => { const lines = wrap(text, 110, 11, 3); return { lines, w: Math.max(...lines.map((l) => textWidth(l, 11, 700))) + 10, h: blockHeight(lines, 11, 14) + 4 }; };
  // Across, the gap between steps holds the widest edge label, so a label never covers a box.
  const labelRoom = Math.max(0, ...edges.map((e) => (e.label ? labelSize(e.label).w + 24 : 0)));
  const labelRows = Math.max(0, ...edges.map((e) => (e.label ? labelSize(e.label).h : 0)));
  // Steps in one layer that branch get rails at different heights in the gap below it, so two never run along one line.
  const turning = (l: number) => new Set(forward.filter((e) => layer.get(e.from) === l).map((e) => e.from)).size;
  const rails = Math.max(1, ...layers.map((_, l) => turning(l)));
  const gapMain = across ? Math.max(70, labelRoom) + (rails - 1) * 8 : Math.max(54, labelRows ? 40 + labelRows : 0) + (rails - 1) * 8, gapCross = widest > 5 ? 22 : 34;
  const layerSize = layers.map((ids) => Math.max(...(ids || []).map((id) => across ? dims.get(id)!.w : dims.get(id)!.h)));
  const crossSize = layers.map((ids) => (ids || []).reduce((s, id) => s + (across ? dims.get(id)!.h : dims.get(id)!.w) + gapCross, -gapCross));
  const crossTotal = Math.max(...crossSize), margin = 34;
  // Loops, and steps that skip a layer, run beside the chart in lanes of their own: loops on the far side, skips on the
  // near one. Two that pass the same height never share a lane, and a lane is as wide as its label.
  const laneOf = new Map<FlowEdge, { side: 1 | -1; index: number }>(), lanes = { 1: [] as { size: number; taken: [number, number][] }[], [-1]: [] as { size: number; taken: [number, number][] }[] };
  if (!rows) for (const e of [...edges].sort((p, q) => Math.abs(layer.get(p.from)! - layer.get(p.to)!) - Math.abs(layer.get(q.from)! - layer.get(q.to)!))) {
    const f = layer.get(e.from)!, t = layer.get(e.to)!, loop = back.has(e) || e.from === e.to;
    if (!loop && t === f + 1) continue;
    const side = loop ? 1 : -1, span: [number, number] = [Math.min(f, t) - 0.5, Math.max(f, t) + 0.5], room = e.label ? (across ? labelSize(e.label).h : labelSize(e.label).w) + 12 : 18;
    let index = lanes[side].findIndex((l) => l.taken.every(([p, q]) => span[1] <= p || span[0] >= q));
    if (index < 0) { index = lanes[side].length; lanes[side].push({ size: 18, taken: [] }); }
    lanes[side][index].taken.push(span); lanes[side][index].size = Math.max(lanes[side][index].size, room);
    laneOf.set(e, { side, index });
  }
  const laneRoom = (side: 1 | -1) => lanes[side].reduce((w, l) => w + l.size, lanes[side].length ? 6 : 0), near = laneRoom(-1), loopRoom = laneRoom(1);
  const pos = new Map<string, { x: number; y: number }>();
  let main = margin;
  layers.forEach((ids, i) => {
    let cross = margin + near + (crossTotal - crossSize[i]) / 2;
    for (const id of ids || []) {
      const d = dims.get(id)!, along = across ? d.w : d.h, side = across ? d.h : d.w;
      const c = { main: main + layerSize[i] / 2, cross: cross + side / 2 };
      pos.set(id, across ? { x: c.main, y: c.cross } : { x: c.cross, y: c.main });
      cross += side + gapCross;
      void along;
    }
    main += layerSize[i] + gapMain;
  });
  let width = across ? main - gapMain + margin : crossTotal + margin * 2 + loopRoom + near;
  let height = across ? crossTotal + margin * 2 + loopRoom + near : main - gapMain + margin;
  const gapRow = 58;
  if (rows) {
    const perRow = Math.ceil(layers.length / Math.ceil(layers.length / 4)), rowH: number[] = [];
    layers.forEach((ids, i) => { const r = Math.floor(i / perRow); rowH[r] = Math.max(rowH[r] || 0, dims.get(ids[0])!.h); });
    let y = margin;
    const rowY = rowH.map((h) => { const c = y + h / 2; y += h + gapRow; return c; });
    layers.forEach((ids, i) => pos.set(ids[0], { x: margin + (i % perRow) * (boxW + gapMain) + boxW / 2 + 5, y: rowY[Math.floor(i / perRow)] }));
    width = margin * 2 + perRow * boxW + (perRow - 1) * gapMain + 10;
    height = y - gapRow + margin;
  }
  const shape = (n: FlowNode) => {
    const { x, y } = pos.get(n.id)!, { w, h, lines } = dims.get(n.id)!, l = x - w / 2, t = y - h / 2;
    const k = n.shape || "process";
    const fill = k === "decision" ? "#fbf3e0" : k === "start" || k === "end" ? "#e8f0f8" : k === "note" ? "#f6f7f8" : k === "io" || k === "data" ? "#e9f4e6" : PAPER;
    const stroke = k === "decision" ? "#b7801a" : k === "note" ? "#9aa0a8" : k === "io" || k === "data" ? "#3f7a31" : ACCENT;
    const body = k === "decision" ? `<polygon points="${num(x)},${num(t)} ${num(l + w)},${num(y)} ${num(x)},${num(t + h)} ${num(l)},${num(y)}" fill="${fill}" stroke="${stroke}" stroke-width="1.4"/>`
      : k === "start" || k === "end" ? `<rect x="${num(l)}" y="${num(t)}" width="${num(w)}" height="${num(h)}" rx="${num(h / 2)}" fill="${fill}" stroke="${stroke}" stroke-width="1.4"/>`
      : k === "io" || k === "data" ? `<polygon points="${num(l + 14)},${num(t)} ${num(l + w)},${num(t)} ${num(l + w - 14)},${num(t + h)} ${num(l)},${num(t + h)}" fill="${fill}" stroke="${stroke}" stroke-width="1.4"/>`
      : `<rect x="${num(l)}" y="${num(t)}" width="${num(w)}" height="${num(h)}" rx="6" fill="${fill}" stroke="${stroke}" stroke-width="${k === "note" ? 1 : 1.4}"${k === "note" ? ' stroke-dasharray="4 3"' : ""}/>`;
    return part(n.id, body + textBlock(lines, x, y, size, { weight: k === "start" || k === "end" ? 600 : 400 }));
  };
  // Routes are worked out as [main, cross] (along the flow, across it), so both directions share them.
  type At = [number, number];
  const place = (id: string): At => { const p = pos.get(id)!; return across ? [p.x, p.y] : [p.y, p.x]; }, view = ([m, c]: At) => (across ? { x: m, y: c } : { x: c, y: m });
  const extent = (id: string): At => { const d = dims.get(id)!; return across ? [d.w / 2, d.h / 2] : [d.h / 2, d.w / 2]; };
  const layerEnd = (l: number, end: 1 | -1) => { const [m] = place(layers[l][0]); return m + (end * layerSize[l]) / 2; };
  const railSlot = (id: string) => { const l = layer.get(id)!; return [...new Set(forward.filter((e) => layer.get(e.from) === l).map((e) => e.from))].indexOf(id); };
  // Edges that meet one side of a step are spread along it.
  const ports = new Map<string, FlowEdge[]>(), port = (key: string, e: FlowEdge) => { const list = ports.get(key) || []; if (!list.includes(e)) ports.set(key, [...list, e]); };
  for (const [e, lane] of laneOf) { port(e.from + lane.side, e); port(e.to + lane.side, e); }
  const outermost = (id: string, side: 1 | -1) => { const ids = layers[layer.get(id)!]; return ids[side > 0 ? ids.length - 1 : 0] === id; };
  type Route = { e: FlowEdge; pts: At[]; loop: boolean };
  const routes: Route[] = edges.map((e) => {
    const a = place(e.from), b = place(e.to), [am] = extent(e.from), [bm] = extent(e.to), lane = laneOf.get(e), loop = back.has(e) || e.from === e.to;
    if (lane) {
      const edge = lane.side > 0 ? margin + near + crossTotal : margin + near, before = lanes[lane.side].slice(0, lane.index).reduce((w, l) => w + l.size, 6), out = edge + lane.side * (before + lanes[lane.side][lane.index].size / 2);
      const stub = (id: string, leaving: boolean): At[] => {
        const [m, c] = place(id), [hm, hc] = extent(id), list = ports.get(id + lane.side)!, k = list.indexOf(e) - (list.length - 1) / 2 + (e.from === e.to ? (leaving ? -0.5 : 0.5) : 0), shift = Math.max(-hm * 0.7, Math.min(hm * 0.7, k * Math.min(14, (hm * 1.4) / Math.max(1, list.length))));
        const diamond = nodes.find((n) => n.id === id)!.shape === "decision", at = diamond ? hc * (1 - Math.abs(shift) / hm) : hc;
        if (outermost(id, lane.side)) return [[m + shift, c + lane.side * at], [m + shift, out]];
        // A step with others beside it is left and entered through the gap between the layers.
        const l = layer.get(id)!, gap = leaving ? layerEnd(l, 1) + 8 : layerEnd(l, -1) - 12, x = c + lane.side * hc * 0.4, start = m + (leaving ? 1 : -1) * hm * (diamond ? 0.6 : 1);
        return [[start, x], [gap, x], [gap, out]];
      };
      return { e, loop, pts: [...stub(e.from, true), ...stub(e.to, false).reverse()] };
    }
    if (rows && Math.abs(pos.get(e.from)!.y - pos.get(e.to)!.y) > 1) {
      // From the end of one row down to the start of the next: down, back along the gap between the rows, down.
      const p = pos.get(e.from)!, q = pos.get(e.to)!, s = p.y + dims.get(e.from)!.h / 2, t = q.y - dims.get(e.to)!.h / 2, m = (s + t) / 2;
      return { e, loop, pts: [[p.x, s], [p.x, m], [q.x, m], [q.x, t]] };
    }
    const s: At = [a[0] + am, a[1]], t: At = [b[0] - bm, b[1]];
    if (Math.abs(a[1] - b[1]) < 2) return { e, loop, pts: [s, t] };
    const m = Math.min(t[0] - 16, layerEnd(layer.get(e.from)!, 1) + 14 + railSlot(e.from) * 8);
    return { e, loop, pts: [s, [m, s[1]], [m, t[1]], t] };
  });
  const paths = routes.map((r) => r.pts.map(view));
  // Each label sits on its own line, where its paper covers no step, no other label and no other line.
  const bodies = nodes.map((n) => { const p = pos.get(n.id)!, d = dims.get(n.id)!; return { x0: p.x - d.w / 2 - 3, y0: p.y - d.h / 2 - 3, x1: p.x + d.w / 2 + 3, y1: p.y + d.h / 2 + 3 }; }), taken: typeof bodies = [];
  const hits = (a: typeof bodies[number], b: typeof bodies[number]) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
  let drawn = "", labels = "";
  routes.forEach(({ e, loop }, i) => {
    const pts = paths[i];
    drawn += `<path d="M${pts.map((p) => `${num(p.x)} ${num(p.y)}`).join(" L")}" fill="none" stroke="${LINE}" stroke-width="${loop ? 1.3 : 1.4}"${loop ? ' stroke-dasharray="5 3"' : ""} marker-end="url(#arrow)"/>`;
    if (!e.label) return;
    const { lines, w, h } = labelSize(e.label);
    let best = pts[0], cost = Infinity;
    pts.slice(1).forEach((q, k) => {
      const p = pts[k], length = Math.hypot(q.x - p.x, q.y - p.y), along = Math.abs(q.x - p.x) > 1 ? w : h;
      for (const f of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8, 0.1, 0.9]) {
        const x = p.x + (q.x - p.x) * f, y = p.y + (q.y - p.y) * f, box = { x0: x - w / 2, y0: y - h / 2, x1: x + w / 2, y1: y + h / 2 };
        const crossed = paths.filter((o, j) => j !== i && o.slice(1).some((v, n) => hits(box, { x0: Math.min(v.x, o[n].x) - 1, y0: Math.min(v.y, o[n].y) - 1, x1: Math.max(v.x, o[n].x) + 1, y1: Math.max(v.y, o[n].y) + 1 }))).length;
        // Off the piece shared with a step's other branches, which runs across the flow. Room for the arrowhead and a little line at each end of the piece it sits on.
        const c = (bodies.filter((b) => hits(box, b)).length + taken.filter((b) => hits(box, b)).length) * 1000 + crossed * 120 + (Math.abs(across ? q.x - p.x : q.y - p.y) < 1 ? 200 : 0) + Math.max(0, along + 24 - length) * 2 + Math.abs(f - 0.5) * 20 - Math.min(length, 200) * 0.1;
        if (c < cost) { cost = c; best = { x, y }; }
      }
    });
    taken.push({ x0: best.x - w / 2, y0: best.y - h / 2, x1: best.x + w / 2, y1: best.y + h / 2 });
    labels += part(`${e.from}→${e.to}`, `<rect x="${num(best.x - w / 2)}" y="${num(best.y - h / 2)}" width="${num(w)}" height="${num(h)}" rx="3" fill="${PAPER}"/>` + textBlock(lines, best.x, best.y, 11, { color: MUTED, weight: 700 }));
  });
  return svg(Math.max(width, 260), height, `<defs>${arrowDef()}</defs>${drawn}${nodes.map(shape).join("")}${labels}`, spec.title);
}

type Series = { name: string; values: number[] };
/** Bar (vertical or horizontal, grouped or stacked), line and pie charts with a real axis scale, legend and units. */
export function chart(spec: { title?: string; type?: "bar" | "hbar" | "stacked" | "line" | "pie"; labels: string[]; series: Series[]; xLabel?: string; yLabel?: string; unit?: string; width?: number; height?: number }) {
  const labels = list<string>(spec?.labels, "labels", 40).map(String), series = list<Series>(spec?.series, "series", 8);
  for (const s of series) {
    if (!Array.isArray(s?.values) || s.values.length !== labels.length) throw Error(`series "${s?.name}" needs exactly ${labels.length} values, one per label`);
    if (s.values.some((v) => typeof v !== "number" || !Number.isFinite(v))) throw Error(`series "${s?.name}" has a value that is not a number`);
  }
  const type = spec.type || "bar", W = bounded(spec.width, 640, 320, 1000), H = bounded(spec.height, 380, 220, 800);
  const unit = spec.unit ? " " + spec.unit : "";
  const legend = series.length > 1 || type === "pie";
  if (type === "pie") {
    const values = series[0].values, total = values.reduce((a, b) => a + Math.max(0, b), 0);
    if (!(total > 0)) throw Error("a pie chart needs positive values");
    // The key takes the room beside the pie; a long one makes the figure taller rather than running off it.
    const r = Math.min(H / 2 - 24, W / 3), cx = r + 30, lx = cx + r + 40;
    const key = labels.map((l, i) => wrap(`${l} (${values[i]}${unit})`, W - lx - 32, 12, 2, 400)), keyH = key.reduce((h, l) => h + 7 + l.length * 15, 0), tall = Math.max(H, keyH + 24), cy = tall / 2;
    let angle = -Math.PI / 2, body = "";
    values.forEach((v, i) => {
      const a = (Math.max(0, v) / total) * Math.PI * 2, end = angle + a, large = a > Math.PI ? 1 : 0;
      const p = (t: number, rr = r) => `${num(cx + rr * Math.cos(t))} ${num(cy + rr * Math.sin(t))}`;
      body += a >= Math.PI * 2 - 1e-6 ? `<circle cx="${cx}" cy="${cy}" r="${num(r)}" fill="${SERIES[i % SERIES.length]}"/>` : `<path d="M${cx} ${cy} L${p(angle)} A${num(r)} ${num(r)} 0 ${large} 1 ${p(end)} Z" fill="${SERIES[i % SERIES.length]}" stroke="${PAPER}" stroke-width="1.5"/>`;
      if (a > 0.25) body += textBlock([Math.round((v / total) * 100) + "%"], cx + r * 0.62 * Math.cos(angle + a / 2), cy + r * 0.62 * Math.sin(angle + a / 2), 12, { weight: 700, color: PAPER });
      angle = end;
    });
    let ky = cy - keyH / 2;
    key.forEach((lines, i) => { const h = 7 + lines.length * 15, y = ky + h / 2; ky += h; body += part(`labels[${i}]`, `<rect x="${num(lx)}" y="${num(y - 6)}" width="12" height="12" rx="2" fill="${SERIES[i % SERIES.length]}"/>` + textBlock(lines, lx + 20, y, 12, { anchor: "start" })); });
    return svg(W, tall, body, spec.title);
  }
  const horizontal = type === "hbar", stacked = type === "stacked";
  const totals = labels.map((_, i) => series.reduce((s, x) => s + Math.max(0, x.values[i]), 0));
  const all = stacked ? [...totals, ...series.flatMap((s) => s.values.filter((v) => v < 0))] : series.flatMap((s) => s.values);
  let lo = Math.min(0, ...all), hi = Math.max(0, ...all);
  if (lo === hi) hi = lo + 1;
  const step = (() => { const raw = (hi - lo) / 5, mag = 10 ** Math.floor(Math.log10(raw)), f = raw / mag; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * mag; })();
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  const ticks: number[] = []; for (let t = lo; t <= hi + step / 2; t += step) ticks.push(Math.round(t / step) * step);
  const tickText = (t: number) => (Math.abs(t) >= 1e15 || (t && Math.abs(t) < 1e-4) ? t.toExponential(1).replace("e+", "e") : Math.abs(t) >= 1e12 ? +(t / 1e12).toFixed(2) + "T" : Math.abs(t) >= 1e9 ? +(t / 1e9).toFixed(2) + "B" : Math.abs(t) >= 1e6 ? +(t / 1e6).toFixed(2) + "M" : Math.abs(t) >= 1e4 ? +(t / 1e3).toFixed(1) + "k" : String(+t.toPrecision(6)));
  // The key runs over as many rows as it needs.
  const keyRows: { k: number; text: string; x: number }[][] = [[]];
  if (legend) { let x = 0; series.forEach((s, k) => { const text = wrap(s.name, Math.min(260, W - 110), 12, 1, 400)[0], w = textWidth(text, 12) + 42; if (x && x + w > W - 80) { keyRows.push([]); x = 0; } keyRows[keyRows.length - 1].push({ k, text, x }); x += w; }); }
  // Values are printed whole above the bars when every one fits its band, shortened (12.3M) when only that does, else not at all.
  const single = !stacked && series.length === 1 && labels.length <= 16 && type !== "line", whole = (v: number) => String(+v.toPrecision(12)) + unit;
  const labelSpace = horizontal ? Math.min(160, Math.max(...labels.map((l) => textWidth(l, 11.5, 700))) + 14) : 58;
  const tickSpace = Math.max(...ticks.map((t) => textWidth(tickText(t), 11))), left = horizontal ? labelSpace : Math.max(60, tickSpace + (spec.yLabel ? 34 : 14));
  const right = horizontal && single ? Math.max(20, 12 + Math.max(...series[0].values.map((v) => textWidth(whole(v), 11)))) : 20, top = legend ? 14 + keyRows.length * 20 : 14, slot = (W - left - right) / labels.length;
  // Category names go under their band when every word fits there; otherwise they are tilted, or upright when very many.
  const upright = horizontal || labels.every((l) => symbols(l).split(/\s+/).every((w) => textWidth(w, 11.5, 700) <= slot - 6) && wrap(l, slot - 6, 11.5, 9).length <= 3);
  const tilt = upright ? 0 : slot >= 19 ? 42 : 90, names = upright ? [] : labels.map((l) => wrap(l, 130, 11, 1, 400)[0]), every = Math.ceil(13 / slot), drop = upright ? 0 : Math.max(...names.map((l) => textWidth(l, 11))) * Math.sin((tilt * Math.PI) / 180) + 14;
  const bottom = horizontal ? 42 : upright ? (labels.some((l) => textWidth(l, 11.5, 700) > slot - 6) ? 70 : 48) : drop + 18 + (spec.xLabel ? 20 : 0);
  const pw = W - left - right, ph = H - top - bottom;
  const scale = (v: number) => ((v - lo) / (hi - lo)) * (horizontal ? pw : ph);
  let body = "";
  for (const t of ticks) {
    const at = scale(t);
    body += horizontal
      ? `<line x1="${num(left + at)}" y1="${top}" x2="${num(left + at)}" y2="${top + ph}" stroke="${t === 0 ? LINE : "#e3e6ea"}" stroke-width="${t === 0 ? 1.2 : 0.8}"/>` + textBlock([tickText(t)], left + at, top + ph + 14, 11, { color: MUTED })
      : `<line x1="${left}" y1="${num(top + ph - at)}" x2="${left + pw}" y2="${num(top + ph - at)}" stroke="${t === 0 ? LINE : "#e3e6ea"}" stroke-width="${t === 0 ? 1.2 : 0.8}"/>` + textBlock([tickText(t)], left - 8, top + ph - at, 11, { color: MUTED, anchor: "end" });
  }
  const band = (horizontal ? ph : pw) / labels.length;
  const shown = [whole, (v: number) => tickText(v) + unit, tickText].find((f) => series[0].values.every((v) => textWidth(f(v), 11) <= band - 4));
  if (type === "line") {
    series.forEach((s, k) => {
      const pts = s.values.map((v, i) => ({ x: left + band * (i + 0.5), y: top + ph - scale(v) }));
      body += `<polyline points="${pts.map((p) => num(p.x) + "," + num(p.y)).join(" ")}" fill="none" stroke="${SERIES[k % SERIES.length]}" stroke-width="2.2" stroke-linejoin="round"/>` + pts.map((p) => `<circle cx="${num(p.x)}" cy="${num(p.y)}" r="3.4" fill="${PAPER}" stroke="${SERIES[k % SERIES.length]}" stroke-width="2"/>`).join("");
    });
  } else {
    labels.forEach((_, i) => {
      let base = 0;
      const inner = band * 0.72, each = stacked ? inner : inner / series.length;
      series.forEach((s, k) => {
        const v = s.values[i], from = stacked ? base : 0, to = stacked ? base + v : v;
        if (stacked) base += v;
        const a = scale(Math.min(from, to)), b = scale(Math.max(from, to)), offset = band * 0.14 + (stacked ? 0 : each * k);
        body += horizontal
          ? `<rect x="${num(left + a)}" y="${num(top + band * i + offset)}" width="${num(Math.max(0.5, b - a))}" height="${num(each - 2)}" rx="2" fill="${SERIES[k % SERIES.length]}"/>`
          : `<rect x="${num(left + band * i + offset)}" y="${num(top + ph - b)}" width="${num(each - 2)}" height="${num(Math.max(0.5, b - a))}" rx="2" fill="${SERIES[k % SERIES.length]}"/>`;
        if (!single) return;
        if (horizontal) { const text = whole(v), before = v < 0 && a > textWidth(text, 11) + 10; body += textBlock([text], before ? left + a - 6 : left + b + 6, top + band * i + offset + each / 2 - 1, 11, { color: INK, anchor: before ? "end" : "start" }); return; }
        const text = shown?.(v);
        // Below a negative bar, above any other.
        if (text) body += textBlock([text], left + band * i + offset + each / 2 - 1, v < 0 ? top + ph - a + 9 : top + ph - b - 9, 11, { color: INK });
      });
    });
  }
  labels.forEach((l, i) => {
    if (!upright && i % every) return;
    const x = left + band * (i + 0.5), y = top + ph + (tilt === 90 ? 8 : 12);
    body += part(`labels[${i}]`, horizontal ? textBlock(wrap(l, labelSpace - 12, 11.5, 2), left - 8, top + band * (i + 0.5), 11.5, { anchor: "end" })
      : upright ? textBlock(wrap(l, band - 6, 11.5, 3), x, top + ph + 18 + (wrap(l, band - 6, 11.5, 3).length - 1) * 7, 11.5)
      : `<g transform="translate(${num(x + (tilt === 90 ? 0 : 3))} ${num(y)}) rotate(-${tilt})">${textBlock([names[i]], 0, 0, 11, { anchor: "end" })}</g>`);
  });
  if (spec.yLabel && !horizontal) body += `<g transform="translate(14 ${num(top + ph / 2)}) rotate(-90)">${textBlock([wrap(spec.yLabel + (spec.unit && !spec.yLabel.includes(spec.unit) ? ` (${spec.unit})` : ""), ph, 11.5, 1, 400)[0]], 0, 0, 11.5, { color: MUTED })}</g>`;
  if (spec.xLabel) body += textBlock(wrap(spec.xLabel, pw, 11.5, 1, 400), left + pw / 2, H - 10, 11.5, { color: MUTED });
  keyRows.forEach((row, r) => row.forEach(({ k, text, x }) => { body += part(`series[${k}]`, `<rect x="${num(left + x)}" y="${8 + r * 20}" width="12" height="12" rx="2" fill="${SERIES[k % SERIES.length]}"/>` + textBlock([text], left + x + 18, 14 + r * 20, 12, { anchor: "start" })); }));
  return svg(W, H, body, spec.title);
}

/** Dated events on one line, labels alternating above and below; many events switch to a vertical list. */
export function timeline(spec: { title?: string; events: { date: string; label: string; detail?: string }[]; width?: number }) {
  const events = list<{ date: string; label: string; detail?: string }>(spec?.events, "events", 30);
  if (events.length > 8) {
    const W = bounded(spec.width, 640, 420, 1000), rowH = (e: typeof events[number]) => 22 + wrap(e.label, W - 190, 12.5, 2).length * 16 + (e.detail ? wrap(e.detail, W - 190, 11.5, 3).length * 15 : 0);
    let y = 18, body = "";
    const heights = events.map(rowH), H = heights.reduce((a, b) => a + b, 0) + 30;
    body += `<line x1="130" y1="10" x2="130" y2="${H - 14}" stroke="${ACCENT}" stroke-width="2"/>`;
    events.forEach((e, i) => {
      body += `<circle cx="130" cy="${y + 8}" r="6" fill="${PAPER}" stroke="${ACCENT}" stroke-width="2.4"/>` + textBlock(wrap(e.date, 110, 12, 2), 116, y + 8, 12, { anchor: "end", weight: 700, color: ACCENT });
      const title = wrap(e.label, W - 190, 12.5, 2);
      body += textBlock(title, 150, y + 8 + ((title.length - 1) * 16) / 2, 12.5, { anchor: "start", weight: 700 });
      if (e.detail) { const d = wrap(e.detail, W - 190, 11.5, 3); body += textBlock(d, 150, y + 8 + title.length * 16 + ((d.length - 1) * 15) / 2 + 2, 11.5, { anchor: "start", color: MUTED }); }
      y += heights[i];
    });
    return svg(W, H, body, spec.title);
  }
  const W = bounded(spec.width, 680, 360, 1000), box = Math.min(150, (W - 40) / Math.max(1, events.length) * 1.7), pad = box / 2 + 10;
  const step = (W - pad * 2) / Math.max(1, events.length - 1), mid = 150;
  let body = `<line x1="16" y1="${mid}" x2="${W - 16}" y2="${mid}" stroke="${ACCENT}" stroke-width="2.4" marker-end="url(#tl)"/>`;
  events.forEach((e, i) => {
    const x = events.length === 1 ? W / 2 : pad + step * i, up = i % 2 === 0;
    const lines = wrap(e.label, box, 12, 3), detail = e.detail ? wrap(e.detail, box, 11, 3) : [];
    const block = lines.length * 15 + detail.length * 14;
    const cy = up ? mid - 28 - block / 2 - 14 : mid + 28 + block / 2 + 14;
    body += `<line x1="${num(x)}" y1="${mid}" x2="${num(x)}" y2="${num(up ? mid - 22 : mid + 22)}" stroke="${LINE}" stroke-width="1"/><circle cx="${num(x)}" cy="${mid}" r="6.5" fill="${PAPER}" stroke="${ACCENT}" stroke-width="2.6"/>`;
    body += textBlock([e.date], x, up ? mid - 30 - block - 6 : mid + 30, 12, { weight: 700, color: ACCENT });
    body += textBlock(lines, x, up ? mid - 22 - detail.length * 14 - (lines.length * 15) / 2 : mid + 46 + ((lines.length - 1) * 15) / 2, 12, { weight: 700 });
    if (detail.length) body += textBlock(detail, x, up ? mid - 20 - (detail.length * 14) / 2 : mid + 46 + lines.length * 15 + ((detail.length - 1) * 14) / 2, 11, { color: MUTED });
    void cy;
  });
  return svg(W, 300, `<defs>${arrowDef("tl", ACCENT)}</defs>${body}`, spec.title);
}

/** A repeating process drawn as a ring of steps with curved arrows (for example the water or cell cycle). */
export function cycle(spec: { title?: string; steps: { label: string; detail?: string }[]; center?: string; width?: number }) {
  const steps = list<{ label: string; detail?: string } | string>(spec?.steps, "steps", 12).map((s) => (typeof s === "string" ? { label: s } : s));
  const detailed = steps.some((s) => s.detail);
  // Many steps make the ring (and the figure) larger, so each keeps room for its words.
  const n = steps.length, room = detailed ? 150 : 16, least = n > 7 ? (56 * n) / Math.PI : 0;
  const W = Math.max(bounded(spec.width, (detailed ? 720 : 560), 360, 1000), 2 * (least + 62 + room)), H = Math.max(Math.min(W * 0.8, 640), 2 * (least + 62 + (detailed ? 34 : 8)) + 12), cx = W / 2, cy = H / 2 + 6;
  const at = (i: number) => -Math.PI / 2 + (i / n) * Math.PI * 2;
  const R = Math.max(90, Math.min(W / 2 - 62 - room, H / 2 - 62 - (detailed ? 34 : 8)));
  let body = spec.center ? `<circle cx="${cx}" cy="${cy}" r="${num(R * 0.42)}" fill="#f3f6f9" stroke="#c9d6e3"/>` + textBlock(wrap(spec.center, R * 0.72, 13.5, 3), cx, cy, 13.5, { weight: 700, color: ACCENT }) : "";
  const nodeR = Math.min(62, (Math.PI * R) / n - 8);
  steps.forEach((s, i) => {
    const a = at(i), b = at(i + 1), gap = (nodeR + 6) / R;
    const p = (t: number) => `${num(cx + R * Math.cos(t))} ${num(cy + R * Math.sin(t))}`;
    body += `<path d="M${p(a + gap)} A${num(R)} ${num(R)} 0 0 1 ${p(b - gap)}" fill="none" stroke="${LINE}" stroke-width="1.8" marker-end="url(#cy)"/>`;
  });
  steps.forEach((s, i) => {
    const a = at(i), x = cx + R * Math.cos(a), y = cy + R * Math.sin(a), k = i % FILLS.length;
    body += `<g data-part="steps[${i}]"><circle cx="${num(x)}" cy="${num(y)}" r="${num(nodeR)}" fill="${FILLS[k]}" stroke="${STROKES[k]}" stroke-width="1.6"/>` + textBlock(wrap(s.label, nodeR * 1.62, nodeR < 56 ? 11 : 12, 4), x, y, nodeR < 56 ? 11 : 12, { weight: 700 });
    if (s.detail) {
      const vertical = Math.abs(Math.cos(a)) < 0.3, anchor = vertical ? "middle" : Math.cos(a) > 0 ? "start" : "end";
      const lines = wrap(s.detail, vertical ? 170 : 132, 11, 3), reach = nodeR + (vertical ? 10 + lines.length * 7 : 12);
      body += textBlock(lines, x + reach * Math.cos(a), y + reach * Math.sin(a), 11, { color: MUTED, anchor });
    }
    body += "</g>";
  });
  return svg(W, H, `<defs>${arrowDef("cy")}</defs>${body}`, spec.title);
}

type Branch = { label: string; children?: (string | Branch)[] };
/** A topic in the middle with branches and their sub-points around it. */
export function mindMap(spec: { title?: string; center: string; branches: Branch[]; width?: number }) {
  if (typeof spec?.center !== "string") throw Error('mindMap needs "center"');
  const branches = list<Branch | string>(spec.branches, "branches", 10).map((b) => (typeof b === "string" ? { label: b } : b));
  const centerLines = wrap(spec.center, 150, 15, 4), cw = Math.max(...centerLines.map((l) => textWidth(l, 15, 700))) + 36, ch = centerLines.length * 19 + 22;
  // Branches stand in a column on each side of the topic, each as tall as its own sub-points, so nothing can meet.
  const blocks = branches.map((b, i) => {
    const lines = wrap(b.label, 120, 12.5, 3), kids = (b.children || []).slice(0, 8).map((c) => wrap(typeof c === "string" ? c : c.label, 165, 11.5, 2, 400));
    const w = Math.max(...lines.map((l) => textWidth(l, 12.5, 700))) + 22, h = lines.length * 16 + 14, kidsH = kids.reduce((s, k) => s + 9 + k.length * 14.5, 0);
    return { i, lines, kids, w, h, tall: Math.max(h, kidsH) + 18, kidsW: Math.max(0, ...kids.flat().map((l) => textWidth(l, 11.5))) };
  });
  const total = blocks.reduce((s, b) => s + b.tall, 0), sides: (typeof blocks)[] = [[], []];
  let sum = 0;
  for (const b of blocks) { sides[sum + b.tall / 2 <= total / 2 || !sides[0].length ? 0 : 1].push(b); sum += b.tall; }
  sides[1].reverse();
  const reach = sides.map((side) => Math.max(0, ...side.map((b) => b.w)) + Math.max(0, ...side.map((b) => (b.kidsW ? b.kidsW + 34 : 0)))), link = 58;
  const W = Math.max(bounded(spec.width, 640, 360, 1100), cw + 2 * link + 2 * Math.max(...reach) + 36), H = Math.max(ch + 60, ...sides.map((side) => side.reduce((s, b) => s + b.tall, 0) + 24));
  const cx = W / 2, cy = H / 2;
  let body = "";
  sides.forEach((side, right) => {
    const dir = right ? -1 : 1, column = Math.max(0, ...side.map((b) => b.w));
    let y = cy - side.reduce((s, b) => s + b.tall, 0) / 2;
    for (const b of side) {
      const by = y + b.tall / 2, bx = cx + dir * (cw / 2 + link + b.w / 2), k = b.i % STROKES.length, kx = cx + dir * (cw / 2 + link + column + 26), out = bx + (dir * b.w) / 2;
      y += b.tall;
      const from = cx + (dir * cw) / 2;
      body += `<path d="M${num(from)} ${num(cy)} C${num(from + dir * link * 0.55)} ${num(cy)} ${num(from + dir * link * 0.45)} ${num(by)} ${num(bx - (dir * b.w) / 2)} ${num(by)}" fill="none" stroke="${STROKES[k]}" stroke-width="2.4" opacity=".75"/>`;
      let ky = by - b.kids.reduce((s, c) => s + 9 + c.length * 14.5, 0) / 2, kids = "";
      b.kids.forEach((c, j) => {
        const h = 9 + c.length * 14.5, at = ky + h / 2; ky += h;
        kids += `<path d="M${num(out)} ${num(by)} C${num(kx - dir * 12)} ${num(by)} ${num(kx - dir * 14)} ${num(at)} ${num(kx)} ${num(at)}" fill="none" stroke="${STROKES[k]}" stroke-width="1.2" opacity=".6"/>` + part(`branches[${b.i}].children[${j}]`, textBlock(c, kx + dir * 5, at, 11.5, { anchor: dir > 0 ? "start" : "end" }));
      });
      body += kids + part(`branches[${b.i}]`, `<rect x="${num(bx - b.w / 2)}" y="${num(by - b.h / 2)}" width="${num(b.w)}" height="${num(b.h)}" rx="${num(Math.min(b.h / 2, 16))}" fill="${FILLS[k % FILLS.length]}" stroke="${STROKES[k]}" stroke-width="1.5"/>` + textBlock(b.lines, bx, by, 12.5, { weight: 700 }));
    }
  });
  body += part("center", `<rect x="${num(cx - cw / 2)}" y="${num(cy - ch / 2)}" width="${num(cw)}" height="${num(ch)}" rx="12" fill="${ACCENT}"/>` + textBlock(centerLines, cx, cy, 15, { weight: 700, color: PAPER }));
  return svg(W, H, body, spec.title);
}

type TreeNode = { label: string; detail?: string; children?: TreeNode[] };
/** A hierarchy: classification trees, organisation charts, decision trees, taxonomies. Drawn top-down, or left to right
 *  when it has so many leaves that a page could not show them side by side. */
export function tree(spec: { title?: string; root: TreeNode; width?: number }) {
  if (!spec?.root || typeof spec.root.label !== "string") throw Error('tree needs "root" with a "label"');
  let count = 0;
  const leaves = (n: TreeNode, depth: number): number => { if (++count > 60) throw Error("tree can have at most 60 nodes"); if (depth > 6) throw Error("tree can be at most 6 levels deep"); const kids = n.children || []; return kids.length ? kids.reduce((s, c) => s + leaves(c, depth + 1), 0) : 1; };
  const total = leaves(spec.root, 0);
  const boxW = 128, gap = 14, sideways = total > 8;
  type Drawn = { n: TreeNode; path: string; depth: number; lines: string[]; detail: string[]; h: number; kids: Drawn[] };
  const measured = (n: TreeNode, path: string, depth: number): Drawn => {
    const lines = wrap(n.label, boxW - 14, 12, 4), detail = n.detail ? wrap(n.detail, boxW - 14, 10.5, 3) : [];
    return { n, path, depth, lines, detail, h: lines.length * 15 + detail.length * 13 + 16, kids: (n.children || []).map((c, i) => measured(c, `${path}.children[${i}]`, depth + 1)) };
  };
  const root = measured(spec.root, "root", 0), every = (d: Drawn): Drawn[] => [d, ...d.kids.flatMap(every)], all = every(root), depthMax = Math.max(...all.map((d) => d.depth));
  // The breadth a node and everything under it take: boxes side by side (top-down) or one above the other (sideways).
  const breadth = (d: Drawn): number => Math.max((sideways ? d.h : boxW) + gap, d.kids.reduce((s, c) => s + breadth(c), 0));
  const levelStart = Array.from({ length: depthMax + 2 }, () => 0);
  for (let i = 0; i <= depthMax; i++) levelStart[i + 1] = levelStart[i] + (sideways ? boxW + 44 : Math.max(...all.filter((d) => d.depth === i).map((d) => d.h)) + 38);
  const margin = 22, W = sideways ? margin * 2 + levelStart[depthMax + 1] - 44 : Math.max(breadth(root) + 40, 300), H = sideways ? breadth(root) + margin * 2 - gap : margin * 2 + levelStart[depthMax + 1] - 38;
  let lines = "", boxes = "";
  const place = (d: Drawn, from: number): { x: number; y: number } => {
    let cursor = from + (breadth(d) - d.kids.reduce((s, c) => s + breadth(c), 0)) / 2;
    const kids = d.kids.map((c) => { const p = place(c, cursor); cursor += breadth(c); return p; });
    const middle = kids.length ? (sideways ? (kids[0].y + kids[kids.length - 1].y) / 2 : (kids[0].x + kids[kids.length - 1].x) / 2) : from + breadth(d) / 2, start = margin + levelStart[d.depth], k = d.depth % STROKES.length;
    // `x`, `y`: the middle of the side its parent's line reaches.
    const x = sideways ? start : middle, y = sideways ? middle : start, cx = sideways ? x + boxW / 2 : x, top = sideways ? y - d.h / 2 : y;
    for (const p of kids) {
      const m = sideways ? start + boxW + 22 : margin + levelStart[d.depth + 1] - 19;
      lines += `<path d="${sideways ? `M${num(x + boxW)} ${num(y)} L${num(m)} ${num(y)} L${num(m)} ${num(p.y)} L${num(p.x)} ${num(p.y)}` : `M${num(x)} ${num(top + d.h)} L${num(x)} ${num(m)} L${num(p.x)} ${num(m)} L${num(p.x)} ${num(p.y)}`}" fill="none" stroke="${LINE}" stroke-width="1.2"/>`;
    }
    boxes += part(d.path, `<rect x="${num(cx - boxW / 2)}" y="${num(top)}" width="${boxW}" height="${num(d.h)}" rx="6" fill="${d.depth ? FILLS[k] : ACCENT}" stroke="${STROKES[k]}" stroke-width="1.3"/>` +
      textBlock(d.lines, cx, top + 8 + (d.lines.length * 15) / 2, 12, { weight: 700, color: d.depth ? INK : PAPER }) +
      (d.detail.length ? textBlock(d.detail, cx, top + 10 + d.lines.length * 15 + (d.detail.length * 13) / 2, 10.5, { color: d.depth ? MUTED : "#dbe6f1" }) : ""));
    return { x, y };
  };
  place(root, sideways ? margin - gap / 2 : (W - breadth(root)) / 2);
  return svg(W, H, lines + boxes, spec.title);
}

/** Two or three overlapping sets, with what belongs only to each and what they share. */
export function venn(spec: { title?: string; sets: { label: string; items?: string[] }[]; overlap?: string[]; overlaps?: Record<string, string[]>; width?: number }) {
  const sets = list<{ label: string; items?: string[] }>(spec?.sets, "sets", 3);
  if (sets.length < 2) throw Error("venn needs 2 or 3 sets");
  const W = bounded(spec.width, 620, 420, 900), three = sets.length === 3, H = three ? W * 0.82 : W * 0.6;
  const r = three ? W * 0.24 : W * 0.27, cx = W / 2, cy = three ? H * 0.46 : H / 2;
  const centers = three ? [{ x: cx - r * 0.62, y: cy - r * 0.32 }, { x: cx + r * 0.62, y: cy - r * 0.32 }, { x: cx, y: cy + r * 0.62 }] : [{ x: cx - r * 0.62, y: cy }, { x: cx + r * 0.62, y: cy }];
  let body = centers.map((c, i) => `<circle cx="${num(c.x)}" cy="${num(c.y)}" r="${num(r)}" fill="${STROKES[i]}" fill-opacity=".13" stroke="${STROKES[i]}" stroke-width="1.6"/>`).join("");
  centers.forEach((c, i) => {
    const away = three ? { x: c.x + (c.x - cx) * 0.55, y: c.y + (c.y - cy) * 0.55 } : { x: c.x + (c.x - cx) * 0.62, y: c.y };
    const labelY = three ? (i === 2 ? c.y + r + 18 : c.y - r - 12) : c.y - r - 12;
    body += `<g data-part="sets[${i}]">` + textBlock(wrap(sets[i].label, r * 1.4, 13.5, 2), c.x, labelY, 13.5, { weight: 700, color: STROKES[i] });
    body += textBlock((sets[i].items || []).slice(0, 6).flatMap((t) => wrap(t, r * 0.72, 11.5, 2)), away.x, away.y, 11.5) + "</g>";
  });
  const shared = spec.overlap || spec.overlaps?.all || spec.overlaps?.[sets.map((_, i) => "ABC"[i]).join("")] || [];
  body += textBlock(shared.slice(0, 5).flatMap((t) => wrap(t, r * (three ? 0.5 : 0.62), 11.5, 2)), cx, three ? cy + r * 0.02 : cy, 11.5, { weight: 700 });
  if (three && spec.overlaps) {
    const pairs: [string, number, number][] = [["AB", 0, 1], ["AC", 0, 2], ["BC", 1, 2]];
    for (const [key, a, b] of pairs) {
      const items = spec.overlaps[key] || [];
      if (!items.length) continue;
      const m = { x: (centers[a].x + centers[b].x) / 2, y: (centers[a].y + centers[b].y) / 2 }, out = { x: m.x + (m.x - cx) * 0.9, y: m.y + (m.y - cy) * 0.9 };
      body += textBlock(items.slice(0, 3).flatMap((t) => wrap(t, r * 0.5, 11, 1)), out.x, out.y, 11);
    }
  }
  return svg(W, H + (three ? 20 : 0), body, spec.title);
}
