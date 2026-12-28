/** IEC-style rectangular symbols with distinct input terminals. Combinational
 * layouts are topological and independent of the caller's gate array order. */
import { createArtifact, withRendering } from "../artifacts.js";
import { LINE, TYPE, fitLine, frameOf, inkExtent, labelMarkup } from "./visual.js";
import { finishText, isStructured, textMetrics, wrapText } from "../toolkit/formula.js";
import { routeWires } from "./wire_router.js";
import { el, line, renderSvg, text } from "./primitives.js";
import type { SvgElement, Vec2 } from "./primitives.js";
import type { Circuit, Gate } from "../dld/circuit.js";
export interface LogicSchematic {
  circuit: Circuit;
  width: number;
  height: number;
  title?: string;
}
const W = 56;
const inverse = (g: Gate) => ["NAND", "NOR", "NOT", "XNOR"].includes(g.kind);
const height = (g: Gate) => Math.max(44, ((g.inputs ?? []).length + 1) * 16);
export function layoutLogic(c: Circuit): Map<string, Vec2> {
  const producers = c.gates.filter(g => g.output);
  const byNet = new Map(producers.map(g => [g.output, g]));
  if (new Set(c.gates.map(g => g.id)).size !== c.gates.length || byNet.size !== producers.length)
    throw new Error("Logic: duplicate gate id or net producer");
  const levels = new Map<string, number>(), visiting = new Set<string>();
  const visit = (g: Gate): number => {
    if (levels.has(g.id))
      return levels.get(g.id)!;
    if (visiting.has(g.id))
      throw new Error("Logic: feedback layout unsupported; provide an acyclic combinational circuit");
    visiting.add(g.id);
    const preds = (g.kind === "INPUT" ? [] : g.inputs ?? []).map(net => { const p = byNet.get(net); if (!p)
      throw new Error("Logic: input net has no producer: " + net); return visit(p); });
    const level = preds.length ? Math.max(...preds) + 1 : 0;
    visiting.delete(g.id);
    levels.set(g.id, level);
    return level;
  };
  for (const g of c.gates)
    visit(g);
  // Columns by level, wide enough for the wires that turn between them.
  const sorted = [...c.gates].sort((a, b) => a.id.localeCompare(b.id)), depth = Math.max(0, ...levels.values());
  const columns = Array.from({ length: depth + 1 }, (_, l) => sorted.filter(g => levels.get(g.id) === l));
  const x: number[] = [55];
  for (let l = 1; l <= depth; l++) {
    const turning = new Set(sorted.filter(g => levels.get(g.id)! >= l && g.kind !== "INPUT").flatMap(g => (g.inputs ?? []).filter(n => levels.get(byNet.get(n)!.id)! < l))).size;
    x.push(x[l - 1]! + 140 + Math.max(0, turning - 3) * 12);
  }
  // Each gate sits level with what feeds it, so that most wires run straight; neighbours keep a lane between them.
  const y = new Map<string, number>(), GAP = 36;
  const stack = (gates: Gate[], want: (g: Gate) => number) => {
    const order = gates.map((g, i) => ({ g, i, w: want(g) })).sort((a, b) => a.w - b.w || a.i - b.i);
    let at = -Infinity;
    for (const o of order) { const t = Math.max(o.w - height(o.g) / 2, at); y.set(o.g.id, t + height(o.g) / 2); at = t + height(o.g) + GAP; }
    // Pushed-down gates share the shift with the ones above them.
    const drift = order.reduce((s, o) => s + y.get(o.g.id)! - o.w, 0) / Math.max(1, order.length);
    for (const o of order) y.set(o.g.id, y.get(o.g.id)! - drift);
  };
  let first = 70;
  for (const g of columns[0]!) { y.set(g.id, first + height(g) / 2); first += height(g) + GAP; }
  const pinOffset = (g: Gate, i: number) => -height(g) / 2 + (i + 1) * height(g) / ((g.inputs ?? []).length + 1);
  for (let l = 1; l <= depth; l++) stack(columns[l]!, g => { const ins = g.inputs ?? []; return ins.reduce((s, n, i) => s + y.get(byNet.get(n)!.id)! - pinOffset(g, i), 0) / Math.max(1, ins.length); });
  // One input alone lines up exactly with its driver.
  const top = Math.min(...c.gates.map(g => y.get(g.id)! - height(g) / 2)), result = new Map<string, Vec2>();
  for (const g of sorted) result.set(g.id, { x: x[levels.get(g.id)!]!, y: y.get(g.id)! - top + 70 });
  return result;
}
export function logicTerminals(g: Gate, p: Vec2): {
  inputs: Vec2[];
  output: Vec2;
} {
  const inputs = g.kind === "INPUT" ? [] : g.inputs ?? [], h = height(g);
  return { inputs: inputs.map((_, i) => ({ x: p.x - 10, y: p.y - h / 2 + (i + 1) * h / (inputs.length + 1) })), output: { x: p.x + W + 12, y: p.y } };
}
export function renderLogicSchematic(s: LogicSchematic): string {
  if (![s.width, s.height].every(n => Number.isFinite(n) && n > 0))
    throw new Error("Logic: viewport must be positive and finite");
  const c = s.circuit, positions = layoutLogic(c), out: SvgElement[] = [];
  const byNet = new Map(c.gates.map(g => [g.output, g]));
  const port = (g: Gate) => g.kind === "INPUT" || (g.kind as string) === "OUTPUT";
  // One net per driven signal, routed clear of every symbol.
  const pins: Vec2[] = [], outs: (Vec2 | null)[] = [], leads: { pin: number; seg: { a: Vec2; b: Vec2 } }[] = [], wires: { from: number; to: number; via: Vec2[] }[] = [];
  const outPin = new Map<string, number>(), inPin = new Map<string, number>();
  const add = (at: Vec2, inner: Vec2, out: Vec2) => { pins.push(at); outs.push(out); leads.push({ pin: pins.length - 1, seg: { a: at, b: inner } }); return pins.length - 1; };
  const bodies = c.gates.map(g => { const p = positions.get(g.id)!, h = height(g); return { x: p.x, y: p.y - h / 2, w: W + (inverse(g) ? 6 : 0), h }; });
  for (const g of c.gates) {
    const p = positions.get(g.id)!, t = logicTerminals(g, p);
    if (g.output) outPin.set(g.id, add(t.output, { x: p.x + W + (inverse(g) ? 6 : 0), y: p.y }, { x: 1, y: 0 }));
    t.inputs.forEach((q, i) => inPin.set(g.id + ":" + i, add(q, { x: p.x, y: q.y }, { x: -1, y: 0 })));
  }
  const uses = c.gates.flatMap(g => (g.kind === "INPUT" ? [] : g.inputs ?? []).map((net, i) => ({ net, key: g.id + ":" + i, from: outPin.get(byNet.get(net)!.id)!, to: inPin.get(g.id + ":" + i)! })));
  for (const u of uses) wires.push({ from: u.from, to: u.to, via: [] });
  const xs = bodies.map(b => b.x), ys = bodies.map(b => b.y);
  const area = { x: Math.min(...xs) - 30, y: Math.min(...ys) - 40, w: Math.max(...xs) - Math.min(...xs) + W + 90, h: Math.max(...bodies.map(b => b.y + b.h)) - Math.min(...ys) + 80 };
  const { segments, dots } = uses.length ? routeWires({ pins, outs, joined: [], wires, bodies, leads, stems: [], area }) : { segments: [], dots: [] };
  // Each input's wire is its way through the net's tree from the driver.
  const same = (p: Vec2, q: Vec2) => Math.abs(p.x - q.x) < 1e-6 && Math.abs(p.y - q.y) < 1e-6;
  const on = (p: Vec2, s: { a: Vec2; b: Vec2 }) => Math.abs((s.b.x - s.a.x) * (p.y - s.a.y) - (s.b.y - s.a.y) * (p.x - s.a.x)) < 1e-6 && p.x >= Math.min(s.a.x, s.b.x) - 1e-6 && p.x <= Math.max(s.a.x, s.b.x) + 1e-6 && p.y >= Math.min(s.a.y, s.b.y) - 1e-6 && p.y <= Math.max(s.a.y, s.b.y) + 1e-6;
  const nodes: Vec2[] = [];
  const inner = leads.map(l => l.seg.b), stops = [...pins, ...inner, ...dots];
  for (const p of [...segments.flatMap(s => [s.a, s.b]), ...stops]) if (!nodes.some(q => same(p, q))) nodes.push(p);
  const next = nodes.map((): number[] => []);
  for (const s of segments) { const k = nodes.flatMap((p, i) => (on(p, s) && (same(p, s.a) || same(p, s.b) || stops.some(q => same(q, p))) ? [i] : [])).sort((i, j) => nodes[i]!.x - nodes[j]!.x || nodes[i]!.y - nodes[j]!.y); for (let i = 1; i < k.length; i++) { next[k[i - 1]!]!.push(k[i]!); next[k[i]!]!.push(k[i - 1]!); } }
  const drawnTo = new Set<number>();
  for (const u of uses) {
    const start = nodes.findIndex(p => same(p, inner[u.from]!)), goal = nodes.findIndex(p => same(p, inner[u.to]!)), from = new Map([[start, -1]]), queue = [start];
    while (queue.length && !from.has(goal)) { const n = queue.shift()!; for (const m of next[n]!) if (!from.has(m)) { from.set(m, n); queue.push(m); } }
    const way: Vec2[] = [];
    // A second input on the same net starts at its branch point: no stretch is drawn twice.
    if (from.has(goal)) for (let n = goal; n >= 0; n = from.get(n)!) { way.unshift(nodes[n]!); if (drawnTo.has(n)) break; drawnTo.add(n); }
    else way.push(inner[u.from]!, inner[u.to]!);
    let d = "M " + way[0]!.x + " " + way[0]!.y, y = way[0]!.y, turned = false;
    for (const p of way.slice(1)) if (Math.abs(p.y - y) > 1e-6) { d += " V " + p.y; y = p.y; turned = true; } else d += " H " + p.x;
    if (!turned) d += " V " + y;
    out.push(el("path", { "data-net": u.net, "data-input": u.key, d, fill: "none", stroke: "#222", "stroke-width": LINE.secondary + 0.2, "stroke-linejoin": "round" }));
  }
  for (const d of dots) out.push(el("circle", { cx: d.x, cy: d.y, r: 3.2, fill: "#222" }));
  const labels: Record<string, string> = { AND: "&", NAND: "&", OR: "≥1", NOR: "≥1", XOR: "=1", XNOR: "=1", NOT: "1", BUF: "1" };
  const wired = new Set(uses.flatMap(u => [u.from, u.to]));
  // Pins that carry a wire are drawn with it; an unused output shows its stub.
  const pin = (k: number) => { if (!wired.has(k)) { const { a, b } = leads[k]!.seg; out.push(line(a.x, a.y, b.x, b.y, "#222", LINE.secondary + 0.2)); } };
  for (const g of c.gates) {
    const p = positions.get(g.id)!, h = height(g), neg = inverse(g), parts: SvgElement[] = [];
    const named = [...c.inputs, ...c.outputs].find(q => q.id === g.id || q.id === g.output || q.id === g.meta?.inputPinId)?.label;
    if (port(g)) {
      // A signal entering or leaving the circuit is its name at the end of the wire.
      const input = g.kind === "INPUT", name = named ?? g.id, x = input ? p.x + W : p.x;
      if (input) pin(outPin.get(g.id)!);
      const shown = wrapText(labelMarkup(name), TYPE.label + 1, 150), span = textMetrics(shown, TYPE.label + 1);
      out.push(text(x + (input ? -7 : 7), p.y + (isStructured(shown) ? (span.above - span.below) / 2 : TYPE.label * 0.36), shown, "#222", TYPE.label + 1, input ? "end" : "start"));
      continue;
    }
    if (g.output) pin(outPin.get(g.id)!);
    parts.push(el("rect", { x: p.x, y: p.y - h / 2, width: W, height: h, fill: "#fff", stroke: "#222", "stroke-width": LINE.body }));
    if (neg) parts.push(el("circle", { cx: p.x + W + 3, cy: p.y, r: 3, fill: "#fff", stroke: "#222", "stroke-width": LINE.secondary + 0.2 }));
    const symbol = ["XOR", "XNOR"].includes(g.kind) && (g.inputs ?? []).length > 2 ? "odd" : labels[g.kind];
    const mark = labelMarkup(named ?? symbol ?? g.kind), room = W - 8;
    // A name too long for its gate shrinks and breaks into lines; failing that it stands under the gate.
    const fit = [14, 12, 11, 10].map(size => { const t = wrapText(mark, size, room), m = textMetrics(t, size); return { t, size, m }; }).find(q => q.m.w <= room && q.m.above + q.m.below <= h - 6);
    if (fit) parts.push(text(p.x + W / 2, p.y + (isStructured(fit.t) ? (fit.m.above - fit.m.below) / 2 : fit.size * 0.36), fit.t, "#222", fit.size, "middle"));
    else {
      parts.push(text(p.x + W / 2, p.y + 5, symbol ?? g.kind, "#222", 14, "middle"));
      parts.push(text(p.x + W / 2, p.y + h / 2 + 13, wrapText(mark, 11, W + 50, 2), "#444", 11, "middle"));
    }
    out.push(el("g", { "data-gate": g.id }, parts));
  }
  // Shrink only when the drawing is larger than the view it was given; then trim to it.
  const e = inkExtent(out), scale = Math.min(1, (s.width - 32) / Math.max(1, e.x1 - e.x0), (s.height - (s.title ? 66 : 32)) / Math.max(1, e.y1 - e.y0));
  if (!(scale > 0)) throw new Error("Logic: viewport too small");
  const tx = 16 - e.x0 * scale, ty = (s.title ? 50 : 16) - e.y0 * scale, f = (n: number) => Math.round(n * 1000) / 1000;
  const title = s.title ? fitLine(labelMarkup(s.title), "title", s.width - 24) : undefined;
  const view = frameOf({ x0: 16, y0: s.title ? 50 : 16, x1: 16 + (e.x1 - e.x0) * scale, y1: (s.title ? 50 : 16) + (e.y1 - e.y0) * scale }, s.width, s.height, title?.text, undefined, true, { title: title?.size ?? TYPE.title, caption: TYPE.caption });
  const root = el("g", {}, [el("g", { transform: `translate(${f(tx)} ${f(ty)}) scale(${f(scale)})` }, out)]);
  if (title) root.children.push(text(view.x + view.w / 2, view.titleY, title.text, "#222", title.size, "middle", "Inter, system-ui, sans-serif", "600"));
  return finishText(renderSvg(root, { viewBox: `${view.x} ${view.y} ${view.w} ${view.h}`, width: view.w, height: view.h, background: "#fff" }));
}
export function logicSchematicArtifact(c: Circuit, title = "Logic schematic", width = 800, height = 600) {
  return withRendering(createArtifact({ kind: "logic-schematic", title, model: { circuit: c, width, height } }), "svg", { format: "svg", content: renderLogicSchematic({ circuit: c, width, height, title }), contentType: "image/svg+xml" });
}
