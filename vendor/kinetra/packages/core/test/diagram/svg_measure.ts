/**
 * Measures a finished SVG: every stroke, filled outline and text box in view
 * pixels, transforms applied. It knows nothing about how a template placed its
 * labels, so it is an independent check that no label touches a line, a shape
 * or another label, that nothing opaque erases geometry, and that circuit
 * wires neither dangle, double back nor run through a symbol.
 */
import { charWidth } from "../../src/toolkit/text_metrics.js";

export type P = { x: number; y: number };
type M = [number, number, number, number, number, number];
interface Node { tag: string; attrs: Record<string, string>; children: (Node | string)[] }
export interface Stroke { pts: P[]; hw: number; order: number; color: string; dashed: boolean; soft: boolean; group?: string }
export interface Fill { pts: P[]; fill: string; order: number; group?: string }
export interface Text { text: string; box: { x0: number; y0: number; x1: number; y1: number }; quad: P[]; size: number; order: number; group?: string }
export interface Measured { view: { x: number; y: number; w: number; h: number }; strokes: Stroke[]; fills: Fill[]; texts: Text[]; root: Node }

const unescape = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;/g, "'").replace(/&amp;/g, "&");

export function parseXml(src: string): Node {
  const root: Node = { tag: "#", attrs: {}, children: [] }, stack = [root];
  for (const m of src.replace(/<\?[^>]*\?>/, "").matchAll(/<(\/?)([\w:-]+)((?:\s+[\w:-]+="[^"]*")*)\s*(\/?)>|([^<]+)/g)) {
    const top = stack[stack.length - 1]!;
    if (m[5] !== undefined) { top.children.push(unescape(m[5])); continue; }
    if (m[1]) { stack.pop(); continue; }
    const node: Node = { tag: m[2]!, attrs: Object.fromEntries([...m[3]!.matchAll(/([\w:-]+)="([^"]*)"/g)].map(a => [a[1]!, unescape(a[2]!)])), children: [] };
    top.children.push(node);
    if (!m[4]) stack.push(node);
  }
  return root.children.find((c): c is Node => typeof c !== "string" && c.tag === "svg")!;
}

const mul = (a: M, b: M): M => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const at = (m: M, p: P): P => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
function matrix(t: string | undefined): M {
  let m: M = [1, 0, 0, 1, 0, 0];
  for (const f of (t ?? "").matchAll(/(\w+)\(([^)]*)\)/g)) {
    const n = f[2]!.trim().split(/[ ,]+/).map(Number);
    if (f[1] === "matrix") m = mul(m, n as M);
    else if (f[1] === "translate") m = mul(m, [1, 0, 0, 1, n[0]!, n[1] ?? 0]);
    else if (f[1] === "scale") m = mul(m, [n[0]!, 0, 0, n[1] ?? n[0]!, 0, 0]);
    else if (f[1] === "rotate") { const a = n[0]! * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), cx = n[1] ?? 0, cy = n[2] ?? 0; m = mul(m, mul(mul([1, 0, 0, 1, cx, cy], [c, s, -s, c, 0, 0]), [1, 0, 0, 1, -cx, -cy])); }
    else throw new Error("transform " + f[1]);
  }
  return m;
}

/** Flattens path data (M L H V Q C A Z, absolute) to polylines. */
export function flatten(d: string): { pts: P[]; closed: boolean }[] {
  const tok = d.match(/[A-Za-z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? [];
  const out: { pts: P[]; closed: boolean }[] = [];
  let i = 0, cmd = "", cur: P = { x: 0, y: 0 }, sub: { pts: P[]; closed: boolean } | undefined;
  const n = () => Number(tok[i++]);
  const push = (p: P) => { sub!.pts.push(p); cur = p; };
  while (i < tok.length) {
    if (/[A-Za-z]/.test(tok[i]!) && !/^-?\d/.test(tok[i]!)) cmd = tok[i++]!;
    if (cmd === "Z" || cmd === "z") { sub!.closed = true; cur = sub!.pts[0]!; sub = undefined; continue; }
    if (cmd === "M") { sub = { pts: [], closed: false }; out.push(sub); push({ x: n(), y: n() }); cmd = "L"; continue; }
    if (!sub) { sub = { pts: [cur], closed: false }; out.push(sub); }
    if (cmd === "L") push({ x: n(), y: n() });
    else if (cmd === "H") push({ x: n(), y: cur.y });
    else if (cmd === "V") push({ x: cur.x, y: n() });
    else if (cmd === "Q") { const a = cur, c = { x: n(), y: n() }, b = { x: n(), y: n() }; for (let k = 1; k <= 24; k++) { const t = k / 24, u = 1 - t; push({ x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y }); } }
    else if (cmd === "C") { const a = cur, c = { x: n(), y: n() }, e = { x: n(), y: n() }, b = { x: n(), y: n() }; for (let k = 1; k <= 24; k++) { const t = k / 24, u = 1 - t; push({ x: u ** 3 * a.x + 3 * u * u * t * c.x + 3 * u * t * t * e.x + t ** 3 * b.x, y: u ** 3 * a.y + 3 * u * u * t * c.y + 3 * u * t * t * e.y + t ** 3 * b.y }); } }
    else if (cmd === "A") {
      const a = cur; let rx = n(), ry = n(); const phi = n() * Math.PI / 180, large = n(), sweep = n(), b = { x: n(), y: n() };
      const cp = Math.cos(phi), sp = Math.sin(phi), dx = (a.x - b.x) / 2, dy = (a.y - b.y) / 2, x1 = cp * dx + sp * dy, y1 = -sp * dx + cp * dy;
      const l = Math.sqrt(Math.max(1, x1 * x1 / rx / rx + y1 * y1 / ry / ry)); rx *= l; ry *= l;
      const q = Math.sqrt(Math.max(0, (rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1) / (rx * rx * y1 * y1 + ry * ry * x1 * x1))) * (large === sweep ? -1 : 1);
      const cx1 = q * rx * y1 / ry, cy1 = -q * ry * x1 / rx, cx = cp * cx1 - sp * cy1 + (a.x + b.x) / 2, cy = sp * cx1 + cp * cy1 + (a.y + b.y) / 2;
      const t0 = Math.atan2((y1 - cy1) / ry, (x1 - cx1) / rx); let dt = Math.atan2((-y1 - cy1) / ry, (-x1 - cx1) / rx) - t0;
      if (sweep && dt < 0) dt += 2 * Math.PI; if (!sweep && dt > 0) dt -= 2 * Math.PI;
      for (let k = 1; k <= 48; k++) { const t = t0 + dt * k / 48; push({ x: cx + rx * Math.cos(t) * cp - ry * Math.sin(t) * sp, y: cy + rx * Math.cos(t) * sp + ry * Math.sin(t) * cp }); }
    } else throw new Error("path command " + cmd);
  }
  return out;
}

const widen = (t: Text, pts: P[]) => {
  const b = t.box;
  for (const p of pts) { b.x0 = Math.min(b.x0, p.x); b.y0 = Math.min(b.y0, p.y); b.x1 = Math.max(b.x1, p.x); b.y1 = Math.max(b.y1, p.y); }
  t.quad = [{ x: b.x0, y: b.y0 }, { x: b.x1, y: b.y0 }, { x: b.x1, y: b.y1 }, { x: b.x0, y: b.y1 }];
};
const GRID = /^#(eee|eeeeee|eaeaea|f8f8f8|f0f0f0)$/i;

export function measure(svg: string): Measured {
  const root = parseXml(svg), vb = root.attrs.viewBox!.split(/\s+/).map(Number);
  const out: Measured = { view: { x: vb[0]!, y: vb[1]!, w: vb[2]!, h: vb[3]! }, strokes: [], fills: [], texts: [], root };
  const markers = new Map<string, Node>();
  let order = 0;
  const visit = (node: Node, m: M, group: string | undefined) => {
    const a = node.attrs, me = a.transform ? mul(m, matrix(a.transform)) : m, k = Math.sqrt(Math.abs(me[0] * me[3] - me[1] * me[2]));
    order++;
    const g = a["data-component"] ?? a["data-gate"] ?? a["data-rod"] ?? group;
    const add = (pts: P[], closed: boolean) => {
      const V = pts.map(p => at(me, p));
      const sw = a["stroke-width"] === undefined ? 1 : Number(a["stroke-width"]);
      if (closed && a.fill !== "none" && node.tag !== "line") out.fills.push({ pts: V, fill: a.fill ?? "#000", order, group: g });
      if (a.stroke && a.stroke !== "none" && sw > 0) out.strokes.push({ pts: closed ? [...V, V[0]!] : V, hw: sw * (a["vector-effect"] ? 1 : k) / 2, order, color: a.stroke, dashed: !!a["stroke-dasharray"], soft: GRID.test(a.stroke), group: g });
    };
    switch (node.tag) {
      case "defs": for (const c of node.children) if (typeof c !== "string" && c.tag === "marker") markers.set(c.attrs.id!, c); return;
      case "line": {
        const p = { x: +a.x1!, y: +a.y1! }, q = { x: +a.x2!, y: +a.y2! };
        add([p, q], false);
        const mk = a["marker-end"] && markers.get(/#([^)]*)/.exec(a["marker-end"])![1]!);
        if (mk) {
          const l = Math.hypot(q.x - p.x, q.y - p.y), u = { x: (q.x - p.x) / l, y: (q.y - p.y) / l }, rx = +mk.attrs.refX!, ry = +mk.attrs.refY!;
          const d = (mk.children.find((c): c is Node => typeof c !== "string"))!.attrs.d!;
          for (const s of flatten(d)) out.fills.push({ pts: s.pts.map(r => at(me, { x: q.x + u.x * (r.x - rx) - u.y * (r.y - ry), y: q.y + u.y * (r.x - rx) + u.x * (r.y - ry) })), fill: a.stroke!, order, group: g });
        }
        return;
      }
      case "rect": {
        const x = +(a.x ?? 0), y = +(a.y ?? 0), w = +a.width!, h = +a.height!;
        if (x === vb[0] && y === vb[1] && w === vb[2] && h === vb[3]) return; // the paper
        if (w <= 0 || h <= 0) return;
        add([{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }], true);
        return;
      }
      case "circle": case "ellipse": {
        const rx = +(a.rx ?? a.r!), ry = +(a.ry ?? a.r!);
        add(Array.from({ length: 72 }, (_, i) => ({ x: +a.cx! + rx * Math.cos(i * Math.PI / 36), y: +a.cy! + ry * Math.sin(i * Math.PI / 36) })), true);
        return;
      }
      case "path":
        // The bars, roots and accents of a formula belong to the text they follow.
        if (a["data-text"]) { const t = out.texts[out.texts.length - 1]!, hw = Number(a["stroke-width"] ?? 0) * k / 2; widen(t, flatten(a.d!).flatMap(s => s.pts.flatMap(p => { const v = at(me, p); return [{ x: v.x - hw, y: v.y - hw }, { x: v.x + hw, y: v.y + hw }]; }))); return; }
        for (const s of flatten(a.d!)) add(s.pts, s.closed); return;
      case "text": {
        const size = +(a["font-size"] ?? 12);
        let w = 0, up = 0, down = 0, dy = 0, str = "";
        const bold = Number(a["font-weight"] ?? 400) >= 600 || a["font-weight"] === "bold" ? 1.08 : 1;
        const run = (t: string, sz: number) => { for (const c of t) { w += charWidth(c) * sz / 1000 * bold; if (c !== " ") { up = Math.max(up, (/[acemnorsuvwxz.,αεικμνοπρστυω]/.test(c) ? 0.54 : 0.73) * sz - dy); down = Math.max(down, dy + (/[gjpqyQ,;()[\]{}|_βγζημξρφχψ]/.test(c) ? 0.21 : 0.02) * sz); } } str += t; };
        const flat = node.children, spans = flat.filter((c): c is Node => typeof c !== "string");
        if (spans.length && spans[0]!.attrs.x !== undefined) {
          // Formula text: every run has its own exact place.
          let t: Text | undefined;
          for (const c of spans) {
            w = up = down = dy = 0; str = "";
            const b = c.attrs["font-weight"] === "700" ? 1.08 : 1; run(c.children.join(""), Number(c.attrs["font-size"] ?? size));
            const x = +c.attrs.x!, y = +c.attrs.y!, q = [{ x, y: y - up }, { x: x + w * b, y: y - up }, { x: x + w * b, y: y + down }, { x, y: y + down }].map(p => at(me, p));
            if (!t) out.texts.push(t = { text: "", size: size * k, quad: q, order, group: g, box: { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity } });
            t.text += (t.text ? " " : "") + str; widen(t, q);
          }
          return;
        }
        flat.forEach((c, i) => {
          // renderSvg puts text on its own line: that surrounding whitespace collapses away.
          if (typeof c === "string") run(i === 0 && i === flat.length - 1 ? c.trim() : i === 0 ? c.replace(/^\s+/, "") : i === flat.length - 1 ? c.replace(/\s+$/, "") : c, size);
          else { dy += Number(c.attrs.dy ?? 0); w += Number(c.attrs.dx ?? 0); run(c.children.map(x => typeof x === "string" ? x : "").join(""), Number(c.attrs["font-size"] ?? size)); }
        });
        if (!str.trim()) return;
        const x = +a.x!, y = +a.y!, x0 = a["text-anchor"] === "middle" ? x - w / 2 : a["text-anchor"] === "end" ? x - w : x;
        const quad = [{ x: x0, y: y - up }, { x: x0 + w, y: y - up }, { x: x0 + w, y: y + down }, { x: x0, y: y + down }].map(p => at(me, p));
        out.texts.push({ text: str, size: size * k, quad, order, group: g, box: { x0: Math.min(...quad.map(p => p.x)), y0: Math.min(...quad.map(p => p.y)), x1: Math.max(...quad.map(p => p.x)), y1: Math.max(...quad.map(p => p.y)) } });
        return;
      }
      default: for (const c of node.children) if (typeof c !== "string") visit(c, me, g);
    }
  };
  // Markers may be defined after use, so collect them first.
  const collect = (n: Node) => { if (n.tag === "marker") markers.set(n.attrs.id!, n); for (const c of n.children) if (typeof c !== "string") collect(c); };
  collect(root);
  for (const c of root.children) if (typeof c !== "string") visit(c, [1, 0, 0, 1, 0, 0], undefined);
  return out;
}

const segDist = (p: P, a: P, b: P) => { const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0; return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy); };
const cross = (a: P, b: P, c: P) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
const meet = (a: P, b: P, c: P, d: P) => cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0;
export const inPoly = (p: P, poly: P[]) => { let hit = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i]!, b = poly[j]!; if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) hit = !hit; } return hit; };
/** Distance from a convex quad to a polyline (0 when they meet). */
export function quadLine(q: P[], pts: P[]): number {
  if (inPoly(pts[0]!, q)) return 0;
  let d = Infinity;
  for (let i = 0; i < 4; i++) { const a = q[i]!, b = q[(i + 1) % 4]!; for (let k = 1; k < pts.length; k++) { const c = pts[k - 1]!, e = pts[k]!; if (meet(a, b, c, e)) return 0; d = Math.min(d, segDist(a, c, e), segDist(c, a, b), segDist(e, a, b)); } }
  return d;
}

export interface Fault { kind: "label-line" | "label-shape" | "label-label" | "erased" | "out-of-frame" | "raw-markup" | "wire-end" | "wire-back" | "wire-symbol" | "missing-dot"; detail: string }

/** Every label fault in a figure. `gap` is the clear distance a label must keep from ink. */
export function labelFaults(svg: string, gap = 1.5): Fault[] {
  const m = measure(svg), out: Fault[] = [];
  const add = (kind: Fault["kind"], detail: string) => out.push({ kind, detail });
  const near = (t: Text, pts: P[], r: number) => { let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; for (const p of pts) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); } return t.box.x0 - r < x1 && t.box.x1 + r > x0 && t.box.y0 - r < y1 && t.box.y1 + r > y0; };
  m.texts.forEach((t, i) => {
    if (/\\[A-Za-z(\[]|\$[^\d]|\$$|[_^]\{|[{}]\s*$|[\ue000-\uf8ff]/.test(t.text)) add("raw-markup", `"${t.text}"`);
    if (t.box.x0 < m.view.x || t.box.y0 < m.view.y || t.box.x1 > m.view.x + m.view.w || t.box.y1 > m.view.y + m.view.h) add("out-of-frame", `"${t.text}"`);
    for (const o of m.texts.slice(i + 1)) if (t.box.x0 < o.box.x1 + 1 && o.box.x0 < t.box.x1 + 1 && t.box.y0 < o.box.y1 + 1 && o.box.y0 < t.box.y1 + 1 && (quadLine(t.quad, [...o.quad, o.quad[0]!]) < 1 || inPoly(o.quad[0]!, t.quad) || inPoly(t.quad[0]!, o.quad))) add("label-label", `"${t.text}" / "${o.text}"`);
    for (const s of m.strokes) if (near(t, s.pts, s.hw + gap)) { const d = quadLine(t.quad, s.pts) - s.hw; if (d < gap) add("label-line", `"${t.text}" ${d.toFixed(1)} px from ${s.color}`); }
    // Text may sit wholly inside a filled symbol, never across its edge.
    for (const f of m.fills) if (!/^#f{3,6}$/i.test(f.fill) && near(t, f.pts, gap)) {
      const rows = Array.from({ length: 5 }, (_, a) => Array.from({ length: 5 }, (_, b) => ({ x: t.box.x0 + (t.box.x1 - t.box.x0) * a / 4, y: t.box.y0 + (t.box.y1 - t.box.y0) * b / 4 }))).flat();
      const n = rows.filter(p => inPoly(p, f.pts)).length;
      if (n === rows.length && f.group !== undefined && f.group === t.group) continue;
      const d = quadLine(t.quad, [...f.pts, f.pts[0]!]);
      if (n === rows.length ? d < gap : n > 0 || d < gap) add("label-shape", `"${t.text}" on ${f.fill}`);
    }
  });
  // An opaque white patch may not cover a stroke painted before it (its own symbol excepted).
  for (const f of m.fills) if (/^#f{3,6}$/i.test(f.fill)) for (const s of m.strokes) {
    if (s.order >= f.order || s.soft || (f.group !== undefined && f.group === s.group)) continue;
    if (f.pts.length !== 4) continue;
    // A stroke that only meets the patch's edge (a lead ending on a symbol) is not covered: look 1.5 px inside.
    const c = { x: f.pts.reduce((t, p) => t + p.x, 0) / 4, y: f.pts.reduce((t, p) => t + p.y, 0) / 4 };
    const inner = f.pts.map(p => ({ x: p.x - Math.sign(p.x - c.x) * 1.5, y: p.y - Math.sign(p.y - c.y) * 1.5 }));
    const hit = s.pts.some(p => inPoly(p, inner)) || quadLine(inner, s.pts) === 0;
    if (hit) add("erased", `white patch over ${s.color}`);
  }
  return out;
}

/** Wire faults of an analog schematic, read from the drawn paths. */
export function wireFaults(svg: string): Fault[] {
  const m = measure(svg), out: Fault[] = [];
  const add = (kind: Fault["kind"], detail: string) => out.push({ kind, detail });
  // Wires are the first unfilled path; symbols are grouped by component.
  const first = m.strokes.find(s => s.group === undefined);
  if (!first) return out;
  const wires = m.strokes.filter(s => s.order === first.order).flatMap(s => s.pts.slice(1).map((q, k) => ({ a: s.pts[k]!, b: q })));
  const syms = new Map<string, { strokes: P[][]; box: { x0: number; y0: number; x1: number; y1: number } }>();
  for (const s of m.strokes) if (s.group !== undefined) {
    const g = syms.get(s.group) ?? { strokes: [], box: { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity } };
    g.strokes.push(s.pts);
    for (const p of s.pts) { g.box.x0 = Math.min(g.box.x0, p.x); g.box.y0 = Math.min(g.box.y0, p.y); g.box.x1 = Math.max(g.box.x1, p.x); g.box.y1 = Math.max(g.box.y1, p.y); }
    syms.set(s.group, g);
  }
  const loose = m.strokes.filter(s => s.group === undefined && s.order !== first.order);
  // (An earth symbol's bars are not connections, so symbols named G are left out.)
  // Where a wire's end meets the middle of another wire, or three ends meet, there is a dot.
  const dots = m.fills.filter(f => f.group === undefined).map(f => ({ x: f.pts.reduce((t, p) => t + p.x, 0) / f.pts.length, y: f.pts.reduce((t, p) => t + p.y, 0) / f.pts.length }));
  const dotted = (p: P) => dots.some(d => Math.hypot(d.x - p.x, d.y - p.y) < 1);
  const inner = (p: P, w: { a: P; b: P }) => segDist(p, w.a, w.b) < 0.6 && Math.hypot(p.x - w.a.x, p.y - w.a.y) > 1 && Math.hypot(p.x - w.b.x, p.y - w.b.y) > 1;
  for (const p of [...wires.flatMap(w => [w.a, w.b]), ...[...syms].filter(([id]) => !/^(?:G\d*|gnd)$/i.test(id)).flatMap(([, g]) => g.strokes.flatMap(s => [s[0]!, s[s.length - 1]!]))]) if (wires.some(w => inner(p, w)) && !dotted(p)) add("missing-dot", `(${p.x.toFixed(0)}, ${p.y.toFixed(0)}) joins a wire without a dot`);
  wires.forEach((w, i) => {
    for (const p of [w.a, w.b]) {
      const joined = wires.some((o, j) => j !== i && segDist(p, o.a, o.b) < 1) || [...syms.values()].some(g => g.strokes.some(s => s.some((q, k) => k > 0 && segDist(p, s[k - 1]!, q) < 1.6)))
        || loose.some(s => s.pts.some((q, k) => k > 0 && segDist(p, s.pts[k - 1]!, q) < 1.2)) || m.fills.some(f => f.pts.some(q => Math.hypot(q.x - p.x, q.y - p.y) < 4.5));
      if (!joined) add("wire-end", `(${p.x.toFixed(0)}, ${p.y.toFixed(0)}) ends in space`);
    }
    for (const o of wires.slice(i + 1)) {
      const v = Math.abs(w.a.x - w.b.x) < 0.5 && Math.abs(o.a.x - o.b.x) < 0.5 && Math.abs(w.a.x - o.a.x) < 0.75, h = Math.abs(w.a.y - w.b.y) < 0.5 && Math.abs(o.a.y - o.b.y) < 0.5 && Math.abs(w.a.y - o.a.y) < 0.75;
      const ov = v ? Math.min(Math.max(w.a.y, w.b.y), Math.max(o.a.y, o.b.y)) - Math.max(Math.min(w.a.y, w.b.y), Math.min(o.a.y, o.b.y)) : h ? Math.min(Math.max(w.a.x, w.b.x), Math.max(o.a.x, o.b.x)) - Math.max(Math.min(w.a.x, w.b.x), Math.min(o.a.x, o.b.x)) : 0;
      if (ov > 1.5) add("wire-back", `${ov.toFixed(0)} px drawn twice`);
    }
    for (const [id, g] of syms) {
      const b = { x0: g.box.x0 + 2, y0: g.box.y0 + 2, x1: g.box.x1 - 2, y1: g.box.y1 - 2 };
      if (b.x0 >= b.x1 || b.y0 >= b.y1) continue;
      const len = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y), n = Math.max(2, Math.ceil(len));
      let inside = 0;
      for (let k = 0; k <= n; k++) { const x = w.a.x + (w.b.x - w.a.x) * k / n, y = w.a.y + (w.b.y - w.a.y) * k / n; if (x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1) inside++; }
      if (inside * len / n > 3) add("wire-symbol", `wire runs ${(inside * len / n).toFixed(0)} px through ${id}`);
    }
  });
  return out;
}
