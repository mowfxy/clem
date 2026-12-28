/**
 * What a drawn figure contains, read from its SVG without a browser: every text line, stroke and filled shape as
 * geometry in view pixels, in the order they are painted. The figure audit (desktop/figure-audit.ts) and the placement
 * map (desktop/figure-placement.ts) both read a drawing through here, whichever renderer made it. It knows the SVG that
 * Kinetra, core/illustration.ts, core/visual-print.ts and desktop/kinetra-diagrams.ts write, not SVG in general.
 */
import { glyphsWidth } from "../core/glyph-widths.ts";
import "../core/glyph-widths-sans.ts";
export type Pt = [number, number];
export type Rect = { x0: number; y0: number; x1: number; y1: number };
type Common = { box: Rect; order: number; /** The part drawn (the nearest data-part around it). */ part?: string };
export type TextShape = Common & { kind: "text"; text: string; size: number; quad: Pt[]; /** Outlined in the paper's colour, so a thin line behind it stays legible. */ halo: boolean };
export type StrokeShape = Common & { kind: "stroke"; segs: [number, number, number, number][]; width: number; color: string; opacity: number; /** Cut to a clip path, or meant to run off the page (data-bleed). */ free: boolean };
export type FillShape = Common & { kind: "fill"; poly: Pt[]; color: string; opacity: number; free: boolean };
export type Shape = TextShape | StrokeShape | FillShape;
export type Drawing = { view: Rect; shapes: Shape[] };

const plain = (s: string) => s.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
const attrsOf = (tag: string) => Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*"([^"]*)"/g)].map((m) => [m[1], m[2]])) as Record<string, string>;
export const boxOf = (pts: Pt[]): Rect => pts.reduce((b, [x, y]) => ({ x0: Math.min(b.x0, x), y0: Math.min(b.y0, y), x1: Math.max(b.x1, x), y1: Math.max(b.y1, y) }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });

type Mat = [number, number, number, number, number, number];
const mul = (m: Mat, n: Mat): Mat => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const on = (m: Mat, [x, y]: Pt): Pt => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
function matrix(transform?: string): Mat {
  let m: Mat = [1, 0, 0, 1, 0, 0];
  for (const [, fn, body] of (transform || "").matchAll(/(\w+)\(([^)]*)\)/g)) {
    const v = (body.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) || []).map(Number), a = ((v[0] || 0) * Math.PI) / 180;
    if (fn === "translate") m = mul(m, [1, 0, 0, 1, v[0] || 0, v[1] || 0]);
    else if (fn === "scale") m = mul(m, [v[0] ?? 1, 0, 0, v[1] ?? v[0] ?? 1, 0, 0]);
    else if (fn === "rotate") m = mul(mul(m, [1, 0, 0, 1, v[1] || 0, v[2] || 0]), mul([Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0], [1, 0, 0, 1, -(v[1] || 0), -(v[2] || 0)]));
    else if (fn === "matrix" && v.length === 6) m = mul(m, v as Mat);
  }
  return m;
}
const round = (cx: number, cy: number, rx: number, ry: number): Pt[] => Array.from({ length: 33 }, (_, i) => [cx + rx * Math.cos((i * Math.PI) / 16), cy + ry * Math.sin((i * Math.PI) / 16)]);
/** An SVG arc as points (its end included), from the endpoint form to the centre form. */
function arc([x0, y0]: Pt, rx: number, ry: number, turn: number, large: number, sweep: number, [x1, y1]: Pt): Pt[] {
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (!rx || !ry) return [[x1, y1]];
  const f = (turn * Math.PI) / 180, c = Math.cos(f), s = Math.sin(f), dx = (x0 - x1) / 2, dy = (y0 - y1) / 2, u = c * dx + s * dy, v = -s * dx + c * dy;
  const over = Math.sqrt(Math.max(1, (u / rx) ** 2 + (v / ry) ** 2)); rx *= over; ry *= over;
  const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (rx * rx * ry * ry - rx * rx * v * v - ry * ry * u * u) / (rx * rx * v * v + ry * ry * u * u || 1)));
  const px = (k * rx * v) / ry, py = (-k * ry * u) / rx, cx = c * px - s * py + (x0 + x1) / 2, cy = s * px + c * py + (y0 + y1) / 2;
  const a0 = Math.atan2((v - py) / ry, (u - px) / rx), a1 = Math.atan2((-v - py) / ry, (-u - px) / rx);
  let d = a1 - a0; if (sweep && d < 0) d += Math.PI * 2; if (!sweep && d > 0) d -= Math.PI * 2;
  const n = Math.max(2, Math.ceil(Math.abs(d) / 0.2));
  return Array.from({ length: n }, (_, i) => { const a = a0 + (d * (i + 1)) / n, x = rx * Math.cos(a), y = ry * Math.sin(a); return [c * x - s * y + cx, s * x + c * y + cy] as Pt; });
}
/** A path's subpaths as points, curves flattened. */
function subpaths(d: string): { pts: Pt[]; closed: boolean }[] {
  const out: { pts: Pt[]; closed: boolean }[] = [], tokens = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) || [];
  let i = 0, cmd = "", at: Pt = [0, 0], start: Pt = [0, 0], ctrl: Pt | null = null, cur: { pts: Pt[]; closed: boolean } | null = null;
  const num = () => Number(tokens[i++]);
  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i])) cmd = tokens[i++];
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase(), [ox, oy] = rel ? at : [0, 0], point = (): Pt => [num() + ox, num() + oy];
    if (C === "Z") { if (cur) cur.closed = true; at = start; cur = null; ctrl = null; continue; }
    if (C === "M") { at = start = point(); out.push((cur = { pts: [at], closed: false })); cmd = rel ? "l" : "L"; ctrl = null; continue; }
    if (!cur) out.push((cur = { pts: [at], closed: false }));
    const from = at;
    const curve = (c1: Pt, c2: Pt, to: Pt) => { for (let k = 1; k <= 12; k++) { const t = k / 12, q = 1 - t; cur!.pts.push([0, 1].map((j) => q * q * q * from[j] + 3 * q * q * t * c1[j] + 3 * q * t * t * c2[j] + t * t * t * to[j]) as Pt); } at = to; ctrl = c2; };
    if (C === "L") { at = point(); cur.pts.push(at); ctrl = null; }
    else if (C === "H") { at = [num() + ox, at[1]]; cur.pts.push(at); ctrl = null; }
    else if (C === "V") { at = [at[0], num() + oy]; cur.pts.push(at); ctrl = null; }
    else if (C === "C") { const a = point(), b = point(), t = point(); curve(a, b, t); }
    else if (C === "S") { const b = point(), t = point(); curve(ctrl ? [2 * from[0] - ctrl[0], 2 * from[1] - ctrl[1]] : from, b, t); }
    else if (C === "Q") { const q = point(), t = point(); curve([from[0] + ((q[0] - from[0]) * 2) / 3, from[1] + ((q[1] - from[1]) * 2) / 3], [t[0] + ((q[0] - t[0]) * 2) / 3, t[1] + ((q[1] - t[1]) * 2) / 3], t); }
    else if (C === "A") { const rx = num(), ry = num(), turn = num(), large = num(), sweep = num(), t = point(); cur.pts.push(...arc(from, rx, ry, turn, large, sweep, t)); at = t; ctrl = null; }
    else i++;
  }
  return out;
}

/** The lines of a <text> element: the baseline start of each run, joined into one line until a tspan sets x again. */
function textLines(open: Record<string, string>, inner: string) {
  const size = Number.parseFloat(open["font-size"] ?? "12") || 12, num = (v: string | undefined, d = 0) => (v === undefined ? d : Number.parseFloat(v) || 0);
  const lines: { x: number; y: number; w: number; size: number; text: string; /** Its height, when x and y are already its top-left corner. */ h?: number }[] = [];
  let x = num(open.x), y = num(open.y) + num(open.dy);
  // Kinetra's text module gives every run its own x and y: those runs are one label, whatever they stack.
  const placed = [...inner.matchAll(/<tspan\b([^>]*)>([^<]*)<\/tspan>/g)].map((m) => ({ a: attrsOf(m[1]), text: plain(m[2]).trim() })).filter((r) => r.text);
  if (placed.length && placed.every((r) => r.a.x !== undefined && r.a.y !== undefined)) {
    const runs = placed.map((r) => { const s = num(r.a["font-size"], size), rx = num(r.a.x), ry = num(r.a.y); return { x0: rx, x1: rx + (num(r.a.textLength) || glyphsWidth(r.text, s, open["font-family"], r.a["font-weight"] ?? open["font-weight"])), y0: ry - s * 0.8, y1: ry + s * 0.3 }; });
    const b = { x0: Math.min(...runs.map((r) => r.x0)), x1: Math.max(...runs.map((r) => r.x1)), y0: Math.min(...runs.map((r) => r.y0)), y1: Math.max(...runs.map((r) => r.y1)) };
    return [{ x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0, size, text: placed.map((r) => r.text).join(" ") }];
  }
  const add = (raw: string, a: Record<string, string> = {}) => {
    const text = plain(raw).replace(/\s+/g, " ").replace(lines.length && a.x === undefined ? /$^/ : /^ /, ""), s = num(a["font-size"], size);
    if (a.x !== undefined || !lines.length) { x = num(a.x, x); y = num(a.y, y) + num(a.dy); lines.push({ x, y, w: 0, size: s, text: "" }); }
    const line = lines[lines.length - 1];
    // Trailing white space does not print.
    line.w += glyphsWidth(text, s, a["font-family"] ?? open["font-family"], a["font-weight"] ?? open["font-weight"]) + num(a.dx); line.text += text; line.size = Math.max(line.size, s);
  };
  let at = 0;
  for (const m of inner.matchAll(/<tspan\b([^>]*)>([\s\S]*?)<\/tspan>/g)) {
    if (inner.slice(at, m.index).trim()) add(inner.slice(at, m.index));
    add(m[2], attrsOf(m[1])); at = m.index! + m[0].length;
  }
  if (inner.slice(at).trim() || !lines.length) add(inner.slice(at).trimEnd());
  return lines.filter((l) => l.text.trim());
}

/** Reads a drawing. Definitions (markers, gradients, clip paths) are not content and are left out. */
export function readDrawing(svg: string): Drawing {
  const shapes: Shape[] = [], root = attrsOf(/<svg\b[^>]*>/.exec(svg)?.[0] || ""), vb = (root.viewBox || "").split(/[\s,]+/).map(Number);
  const view = vb.length === 4 && vb.every(Number.isFinite) ? { x0: vb[0], y0: vb[1], x1: vb[0] + vb[2], y1: vb[1] + vb[3] } : { x0: 0, y0: 0, x1: Number.parseFloat(root.width) || 800, y1: Number.parseFloat(root.height) || 450 };
  const body = svg.replace(/<(defs|clipPath|marker|mask|style|title|desc|metadata)\b[^>]*>[\s\S]*?<\/\1>/g, "");
  type Frame = { m: Mat; a: Record<string, string>; opacity: number; part?: string; free: boolean };
  const stack: Frame[] = [{ m: [1, 0, 0, 1, 0, 0], a: {}, opacity: 1, free: false }];
  let order = 0;
  for (const [token, close] of body.matchAll(/<(\/)?g\b[^>]*>|<text\b[^>]*>[\s\S]*?<\/text>|<(?:line|path|rect|circle|ellipse|polygon|polyline)\b[^>]*>/g)) {
    if (close) { if (stack.length > 1) stack.pop(); continue; }
    const tag = /^<(\w+)/.exec(token)![1], head = /^<[^>]*>/.exec(token)![0], own = attrsOf(head), up = stack[stack.length - 1];
    const { transform, opacity, "data-part": named, "clip-path": clip, "data-bleed": bleed, id: _id, class: _class, ...style } = own;
    const a = { ...up.a, ...style }, f: Frame = { m: transform ? mul(up.m, matrix(transform)) : up.m, a, opacity: up.opacity * Number(opacity ?? 1), part: named ?? up.part, free: up.free || !!clip || !!bleed || !!own["data-text"] };
    if (tag === "g") { if (!head.endsWith("/>")) stack.push({ ...f, a: Object.fromEntries(Object.entries(a).filter(([k]) => /^(?:fill|stroke|font|text-anchor)/.test(k))) }); continue; }
    order++;
    const part = f.part ? { part: f.part } : {}, n = (k: string) => Number.parseFloat(own[k]) || 0;
    if (tag === "text") {
      if (/\bglyph\b/.test(own.class || "")) continue;
      const anchor = a["text-anchor"] ?? "start", middle = /middle|central/.test(own["dominant-baseline"] ?? ""), halo = !!own["paint-order"] && Number.parseFloat(own["stroke-width"] ?? "0") >= 3;
      for (const l of textLines(a, token.slice(head.length, -"</text>".length))) {
        const x = l.h !== undefined ? l.x : anchor === "middle" ? l.x - l.w / 2 : anchor === "end" ? l.x - l.w : l.x, h = l.h ?? l.size * 1.1, y = l.h !== undefined ? l.y : middle ? l.y - h / 2 : l.y - l.size * 0.8;
        const quad = ([[x, y], [x + l.w, y], [x + l.w, y + h], [x, y + h]] as Pt[]).map((p) => on(f.m, p)), box = boxOf(quad);
        if (Number.isFinite(box.x0 + box.y0 + box.x1 + box.y1)) shapes.push({ kind: "text", text: l.text.trim(), size: l.size, quad, box, halo, order, ...part });
      }
      continue;
    }
    const paths: { pts: Pt[]; closed: boolean }[] =
      tag === "line" ? [{ pts: [[n("x1"), n("y1")], [n("x2"), n("y2")]], closed: false }]
      : tag === "rect" ? [{ pts: [[n("x"), n("y")], [n("x") + n("width"), n("y")], [n("x") + n("width"), n("y") + n("height")], [n("x"), n("y") + n("height")]], closed: true }]
      : tag === "circle" ? [{ pts: round(n("cx"), n("cy"), n("r"), n("r")), closed: true }]
      : tag === "ellipse" ? [{ pts: round(n("cx"), n("cy"), n("rx"), n("ry")), closed: true }]
      : tag === "path" ? subpaths(own.d || "")
      : [{ pts: ((own.points || "").match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) || []).map(Number).reduce<Pt[]>((o, v, i, all) => (i % 2 ? [...o, [all[i - 1], v] as Pt] : o), []), closed: tag === "polygon" }];
    const scale = Math.sqrt(Math.abs(f.m[0] * f.m[3] - f.m[1] * f.m[2])) || 1, seen = (v: string | undefined, d: string) => { const c = (v ?? d).trim(); return c === "none" || c === "transparent" ? "" : c; };
    const fill = seen(a.fill, "#000000"), stroke = seen(a.stroke, "none"), width = Number.parseFloat(a["stroke-width"] ?? "1") * scale;
    const drawn = paths.map((p) => ({ pts: p.pts.map((q) => on(f.m, q)), closed: p.closed })).filter((p) => p.pts.length > 1 && p.pts.every((q) => Number.isFinite(q[0] + q[1])));
    if (fill && tag !== "line") for (const p of drawn) if (p.pts.length > 2) shapes.push({ kind: "fill", poly: p.pts, color: fill, opacity: f.opacity * Number(a["fill-opacity"] ?? 1), free: f.free, box: boxOf(p.pts), order, ...part });
    if (stroke && width > 0 && drawn.length) {
      const segs = drawn.flatMap(({ pts, closed }) => { const all = closed ? [...pts, pts[0]] : pts; return all.slice(1).map((q, i) => [all[i][0], all[i][1], q[0], q[1]] as [number, number, number, number]); });
      shapes.push({ kind: "stroke", segs, width, color: stroke, opacity: f.opacity * Number(a["stroke-opacity"] ?? 1), free: f.free, box: boxOf(drawn.flatMap((p) => p.pts)), order: order + 0.5, ...part });
    }
  }
  return { view, shapes };
}

/** Relative luminance contrast of a colour over white paper, faded by its opacity: 1 is invisible, 21 is black. */
export function contrast(color: string, opacity = 1) {
  const names: Record<string, string> = { black: "#000000", white: "#ffffff", gray: "#808080", grey: "#808080", red: "#ff0000", blue: "#0000ff", green: "#008000" };
  let hex = names[color.toLowerCase()] ?? color;
  if (/^#[0-9a-f]{3}$/i.test(hex)) hex = "#" + [...hex.slice(1)].map((c) => c + c).join("");
  if (!/^#[0-9a-f]{6}/i.test(hex)) return color.startsWith("url(") ? 2 : 21;
  const [r, g, b] = [1, 3, 5].map((i) => { const v = (255 - (255 - parseInt(hex.slice(i, i + 2), 16)) * Math.min(1, opacity)) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}
/** Whether a segment passes through a rectangle (Liang–Barsky). */
export function crosses([x0, y0, x1, y1]: [number, number, number, number], r: Rect) {
  let t0 = 0, t1 = 1;
  const dx = x1 - x0, dy = y1 - y0;
  for (const [p, q] of [[-dx, x0 - r.x0], [dx, r.x1 - x0], [-dy, y0 - r.y0], [dy, r.y1 - y0]]) {
    if (!p) { if (q < 0) return false; continue; }
    const t = q / p;
    if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return true;
}
export const meets = (a: Rect, b: Rect, gap = 0) => a.x0 - gap < b.x1 && b.x0 - gap < a.x1 && a.y0 - gap < b.y1 && b.y0 - gap < a.y1;
export function insidePoly([x, y]: Pt, poly: Pt[]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) if (poly[i][1] > y !== poly[j][1] > y && x < ((poly[j][0] - poly[i][0]) * (y - poly[i][1])) / (poly[j][1] - poly[i][1]) + poly[i][0]) inside = !inside;
  return inside;
}
/** How far two convex quads overlap at least (0 when apart): the smallest shift that would separate them. */
export function penetration(a: Pt[], b: Pt[]) {
  let least = Infinity;
  for (const q of [a, b]) for (let i = 0; i < 2; i++) {
    const dx = q[i + 1][0] - q[i][0], dy = q[i + 1][1] - q[i][1], l = Math.hypot(dx, dy) || 1, ax = -dy / l, ay = dx / l;
    const span = (p: Pt[]) => { const v = p.map(([x, y]) => x * ax + y * ay); return [Math.min(...v), Math.max(...v)]; };
    const [a0, a1] = span(a), [b0, b1] = span(b);
    least = Math.min(least, Math.min(a1, b1) - Math.max(a0, b0));
  }
  return Math.max(0, least);
}
