/**
 * The visual system shared by the templates and the toolkit: line weights,
 * arrowheads in proportion to their shafts, restrained shading, italic
 * variables with upright units, and the frame that trims a figure to its ink
 * with even margins. See docs/toolkit/style-contract.md.
 */
import { isStructured, textMetrics, typesetText, wrapText } from "../toolkit/formula.js";
import { measureLabelWidth, scriptFontSize, scriptOf } from "../toolkit/text_metrics.js";
import type { SvgElement, Vec2 } from "./primitives.js";

// --- line weights ------------------------------------------------------------------

/** Stroke widths (px) by role: a body's outline carries the figure, everything that explains it is lighter. */
export const LINE = {
  /** Outline of a physical body, a symbol or a box. */
  body: 1.6,
  /** Shaft of a quantity arrow. */
  vector: 2,
  /** Detail inside a body, leads and ropes. */
  secondary: 1.2,
  /** Axes, angle arcs, dimension lines. */
  dimension: 1,
  /** Hatching, dashed construction lines, leaders. */
  construction: 0.8,
} as const;

/** Text sizes (px). */
export const TYPE = { title: 15, label: 13, caption: 12, tick: 11 } as const;
/** A title or caption too wide for its canvas at full size steps down once, to these, before it is refused. */
export const TYPE_SMALL = { title: 14, label: 12, caption: 11 } as const;

// --- arrowheads ----------------------------------------------------------------------

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Head of an arrow whose shaft and head together are `length` px long: full size from 26 px up, smaller on short arrows. */
export function arrowHead(length: number): { length: number; halfWidth: number } {
  const l = r2(Math.min(Math.max(5, Math.min(11, length * 0.42)), length * 0.65));
  return { length: l, halfWidth: r2(l * 0.36) };
}

/** Marker id of an arrowhead: colour, a number that is unique in the figure, and the head's size, so figures on one page never borrow a head of another size. */
export const headId = (color: string, n: number, length: number) => `arr-${Array.from(color).map(c => c.codePointAt(0)!.toString(16)).join("")}-${n}-${Math.round(arrowHead(length).length * 100)}`;

/**
 * Dash array of an arrow shaft. The <line> still runs from tail to exact tip
 * (so the geometry can be read from it), but its ink stops under the head:
 * the point stays sharp instead of ending in the blunt end of the shaft.
 */
export function shaftDash(length: number, dashed = false): string {
  const ink = Math.max(0, length - arrowHead(length).length * 0.8), end = r2(length + 1);
  if (!dashed) return `${r2(ink)} ${end}`;
  const out: number[] = [];
  let at = 0;
  for (; at + 5 <= ink && out.length < 600; at += 9) out.push(5, 4);
  const rest = r2(ink - at);
  if (rest > 0.5) out.push(rest, end); else if (out.length) out[out.length - 1] = end; else out.push(r2(ink), end);
  return out.join(" ");
}

// --- ticks ------------------------------------------------------------------------------

/** Round tick values (steps of 1, 2, 2.5 or 5 x 10^n) covering [min, max], about `count` of them. */
export function niceTicks(min: number, max: number, count: number): number[] {
  if (!(max > min) || !Number.isFinite(max - min)) return [];
  const raw = (max - min) / Math.max(1, count), mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(k => k * mag).find(v => v >= raw * 0.999)!;
  const out: number[] = [];
  for (let k = Math.ceil(min / step - 1e-9); k * step <= max + step * 1e-9 && out.length < 60; k++) { const v = Number((k * step).toPrecision(12)); out.push(v === 0 ? 0 : v); }
  return out;
}
/** Tick text: a true minus sign, no trailing zeros, powers of ten written out. */
export function tickText(v: number): string {
  const a = Math.abs(v);
  let t: string;
  if (a !== 0 && (a >= 1e5 || a < 1e-3)) { const e = Math.floor(Math.log10(a) + 1e-9), m = Number((v / 10 ** e).toPrecision(3)); t = `${m === 1 ? "" : m === -1 ? "-" : m + "×"}10^{${e}}`; }
  else t = String(Number(v.toPrecision(6)));
  // Inside an exponent the sign stays "-", which label markup accepts.
  return t.replace(/-(?!\d+\})/g, "−");
}

// --- shading ----------------------------------------------------------------------------

/** `down`: a flat face lit from above. `across` / `side`: a cylinder lying across / standing up. `ball`: a sphere or wheel. */
export type Shade = "down" | "across" | "side" | "ball";
const STOPS: Record<Shade, [number, number][]> = {
  down: [[0, 0.5], [0.6, 0], [1, -0.07]],
  across: [[0, -0.05], [0.32, 0.65], [1, -0.16]],
  side: [[0, -0.05], [0.32, 0.65], [1, -0.16]],
  ball: [[0, 0.7], [0.6, 0], [1, -0.12]],
};
const hex6 = (c: string) => (/^#[0-9a-f]{3}$/i.test(c) ? "#" + [...c.slice(1)].map(x => x + x).join("") : c).toLowerCase();
/** Mixes a colour toward white (k > 0) or black (k < 0). */
function tint(c: string, k: number): string {
  const n = parseInt(hex6(c).slice(1), 16), to = k > 0 ? 255 : 0, a = Math.abs(k);
  return "#" + [16, 8, 0].map(s => Math.round(((n >> s) & 255) * (1 - a) + to * a).toString(16).padStart(2, "0")).join("");
}
/** The id says exactly what the gradient holds, so equal ids in two figures on one page are the same gradient. */
export const shadeId = (kind: Shade, color: string) => `sh-${kind}-${hex6(color).slice(1)}`;
export function shadeDef(kind: Shade, color: string): SvgElement {
  const stops: SvgElement[] = STOPS[kind].map(([at, k]) => ({ tag: "stop", attrs: { offset: at, "stop-color": tint(color, k) }, children: [] }));
  return kind === "ball"
    ? { tag: "radialGradient", attrs: { id: shadeId(kind, color), cx: 0.38, cy: 0.34, r: 0.72 }, children: stops }
    : { tag: "linearGradient", attrs: { id: shadeId(kind, color), x1: 0, y1: 0, x2: kind === "side" ? 1 : 0, y2: kind === "side" ? 0 : 1 }, children: stops };
}
export const canShade = (fill: string | undefined): fill is string => !!fill && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(fill);

// --- label markup ------------------------------------------------------------------------------

const UNI = Object.fromEntries([..."₀₁₂₃₄₅₆₇₈₉₊₋ₐₑₒₓₕₖₗₘₙₚₛₜᵢⱼᵣᵤᵥ"].map((c, i) => [c, "0123456789+-aeoxhklmnpstijruv"[i]!]));
/**
 * Template label source, formatted by the shared text module: plain text or
 * LaTeX. A symbol and its index written together ("m1 = 2 kg", "R1", "v0")
 * and Unicode subscripts are set as real subscripts.
 */
export function labelMarkup(raw: string): string {
  return typesetText(raw.replace(/^([A-Za-z\u0370-\u03ff])(\d{1,2})(?=\s*=|$)/, "$1_{$2}").replace(/[₀-₋ₐₑₒₓₕₖₗₘₙₚₛₜᵢⱼᵣᵤᵥ]+/g, m => `_{${[...m].map(c => UNI[c] ?? c).join("")}}`));
}

// --- italic variables, upright units --------------------------------------------------------

const UNIT = /^(?:[pnuµμmcdkMGT]?(?:m|s|g|N|J|W|V|A|K|C|F|H|T|L|Ω|S|Pa|Hz|eV|Wb|bar|mol|rad|VA)|kWh|atm|min|h|deg|dB|rpm|ft|in|lb|psi|Nm|t|units?|dec|cd|lm|lx|ohms?)$/;
/** Products of single-letter variables that are written without a space. */
const PRODUCT = /^(?:mg|ma|mv|mgh|mgx|kx|kq|kQ|qE|qV|qB|qvB|qQ|IR|PV|nRT|RT|BIL|ILB|BLv|vt|gt|gh|ct|hc|hf|kT|nR|P[ab]|Fd|Fr|GMm|Mg|Mm|NI|nI|KG|GH|KGH|d[a-zA-Z]|j[a-zXBω]|[A-DX]{2,4})$/;
const NOT_PRODUCT = new Set(["AC", "DC", "do"]);
const WORD = /[A-Za-z\u0370-\u03ff\u00b5\u2126]/;
const MARK = /[\u0300-\u036f'\u2032\u2033]/;

/** One flag per code point of formatted label text (scripts as text_metrics carries them): set in italics or not. */
export function italicFlags(chars: string[]): boolean[] {
  const n = chars.length, base = chars.map(c => !scriptOf(c)), out = chars.map(() => false);
  const plain = chars.map((c, i) => (base[i] ? c : "\u0001"));
  type W = { i: number; j: number; t: string };
  const words: W[] = [];
  for (let i = 0; i < n; i++) if (WORD.test(plain[i]!)) {
    let j = i, t = "";
    while (j < n && (WORD.test(plain[j]!) || (t && MARK.test(plain[j]!)))) { if (!MARK.test(plain[j]!)) t += plain[j]; j++; }
    words.push({ i, j, t }); i = j - 1;
  }
  // Parenthesised units after a space: "t (s)", "v (m/s)", "E (V/m)".
  const flat = plain.join(""), units = new Set<number>();
  for (const m of flat.matchAll(/(^|[\s\u0001])\(([^()]*)\)/g)) {
    const body = m[2]!.replace(/\u0001/g, ""), parts = body.split(/[\s/·⋅×*−-]+/).filter(Boolean);
    if (parts.length && parts.every(p => UNIT.test(p) || /^\d+$/.test(p))) for (let k = 0; k < m[0].length; k++) units.add(m.index! + k);
  }
  const prose = words.filter(w => w.t.length >= 3 && !PRODUCT.test(w.t) && !/^(?:sin|cos|tan|exp|log|max|min|const)$/.test(w.t)).length >= 2;
  let chain = -1; // end of the previous unit in a chain such as "N m" or "m/s"
  for (const w of words) {
    const before = flat.slice(0, w.i), mark = (from: number, to: number) => { for (let k = from; k < to; k++) out[k] = true; };
    // Part of a longer name such as RESET_N or x_max written out.
    if (units.has(w.i) || plain[w.i - 1] === "_" || plain[w.j] === "_") continue;
    const afterNumber = /\d\u0001*\s*$/.test(before), spaced = /\d\u0001*\s+$/.test(before), linked = chain >= 0 && /^[\u0001\s/·⋅×()−-]*$/.test(flat.slice(chain, w.i));
    if (UNIT.test(w.t) && ((afterNumber && (spaced || w.t.length > 1 || /[VAWJKNΩ]/.test(w.t))) || linked)) { chain = w.j; continue; }
    chain = -1;
    if (/^[Α-Ωπ]$/.test(w.t) || (w.t === "s" && /\d$/.test(before))) continue; // "two 1s", "3s"
    if (w.t.length === 1) {
      const operator = /[=+−\-*/(<>·^]\s*$/.test(before) || /^\s*(?:[=+−*/()<>·,\u0001]|\d)/.test(flat.slice(w.j)) || !base[w.j - 1] || (w.j < n && !base[w.j]);
      if (/[aAI]/.test(w.t) && prose && !operator) continue;
      mark(w.i, w.j);
    } else if (/^[ΔΣ][A-Za-z\u0370-\u03ff]$/.test(w.t)) mark(w.i + 1, w.j);
    else if ((PRODUCT.test(w.t) && !NOT_PRODUCT.has(w.t)) || /^[αβγδεζηθκλμνξρστφχψω][A-Za-z\u0370-\u03ff]{1,3}$/.test(w.t)) for (let k = w.i; k < w.j; k++) out[k] = chars[k] !== "π";
  }
  // Index scripts are variables (x, y, i, n); descriptive scripts (max, in, N) stay upright.
  for (let i = 0; i < n; i++) if (!base[i]) {
    let j = i, t = "";
    while (j < n && !base[j] && scriptOf(chars[j]!)!.kind === scriptOf(chars[i]!)!.kind) t += scriptOf(chars[j++]!)!.ch;
    // An exponent holds variables; an index does when it is a single letter such as x or n.
    const up = scriptOf(chars[i]!)!.kind === "sup", one = up ? /^(?:[A-Za-zα-ορ-ω]|[A-Z]{2}|[a-z][xyt])$/ : /^(?:[xyzijknt]|[xy]{2}|ij)$/;
    if (up || !/[A-Za-z]{3}/.test(t)) for (const m of t.matchAll(/[A-Za-zα-ω]+/g)) if (one.test(m[0])) for (let k = 0; k < m[0].length; k++) out[i + m.index! + k] = true;
    i = j - 1;
  }
  return out;
}

/** How far (em) an italic letter leans over whatever upright mark follows it. */
const lean = (c: string) => (/[vwxyFPVWYTfγστ]/.test(c) ? 0.1 : /[A-Za-z\u0370-\u03ff]/.test(c) ? 0.06 : 0);
/**
 * Italic correction: the gap (em of the letter's own size) after each code
 * point, so that "F" does not lean into its subscript nor "x" into a bracket.
 * An italic letter straight after an upright Δ, a slash or a bracket gets a
 * little room too.
 */
export function italicGaps(chars: string[], flags: boolean[]): number[] {
  return chars.map((c, i) => {
    const next = chars[i + 1];
    if (next === undefined || /[\s\u2009\u0001]/.test(next)) return 0;
    const here = scriptOf(c), kind = scriptOf(next)?.kind;
    if (flags[i] && (!flags[i + 1] || kind !== here?.kind)) return lean(here?.ch ?? c) + (next === "/" || (kind && /[xyzj]/.test(scriptOf(next)!.ch)) ? 0.04 : 0);
    if (flags[i] || !flags[i + 1] || /\s/.test(c)) return 0;
    return next === "j" ? 0.14 : /[ΔΣ]/.test(c) ? 0.06 : /[/*]/.test(c) ? 0.1 : c === "(" && /[xyzf]/.test(next) ? 0.06 : 0;
  });
}
const gapMemo = new Map<string, { base: number; script: number }>();
/** The italic correction in a whole label: em of its base size and of its script size. */
export function gapsOf(t: string): { base: number; script: number } {
  let g = gapMemo.get(t);
  if (!g) {
    if (gapMemo.size > 4000) gapMemo.clear();
    const chars = [...t];
    g = { base: 0, script: 0 };
    for (const [i, e] of italicGaps(chars, italicFlags(chars)).entries()) if (e) g[scriptOf(chars[i]!) ? "script" : "base"] += e;
    gapMemo.set(t, g);
  }
  return g;
}

const decode = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;/g, "'").replace(/&amp;/g, "&");
const encode = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * Sets the variables of every label in italics. Runs last, on finished SVG
 * whose scripts are already tspans. Titles, bold text and text that carries
 * its own font-style (meter letters, magnet poles) are left alone. Arial's
 * and Helvetica's italics have the upright advance widths, so nothing moves.
 */
export function italiciseVariables(svg: string): string {
  return svg.replace(/<text ([^>]*)>((?:[^<]|<tspan[^>]*>[^<]*<\/tspan>)*)<\/text>/g, (whole, attrs: string, content: string) => {
    if (/font-style=|class="glyph"|font-weight="(?:600|700|bold)"/.test(attrs)) return whole;
    const [, lead, body, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(content)!;
    const runs = [...body!.matchAll(/<tspan([^>]*)>([^<]*)<\/tspan>|([^<]+)/g)].map(m => ({ a: m[1] ?? null, chars: [...decode(m[2] ?? m[3] ?? "")].map(c => (m[1] && /font-size=/.test(m[1]) && c === "−" ? "-" : c)) }));
    // A run in a smaller size is a script; carry it as one so the rules see it.
    const chars = runs.flatMap(r => r.chars.map(c => (r.a !== null && /font-size=/.test(r.a) && c.codePointAt(0)! < 0x400 ? String.fromCodePoint((/dy="-/.test(r.a) ? 0xe400 : 0xe000) + c.codePointAt(0)!) : c)));
    const flags = italicFlags(chars), size = Number(/font-size="([^"]*)"/.exec(attrs)?.[1] ?? 12), gaps = italicGaps(chars, flags).map((e, i) => Math.round(e * (scriptOf(chars[i]!) ? scriptFontSize(size) : size) * 100) / 100);
    if (!flags.some(Boolean)) return whole;
    if (runs.length === 1 && runs[0]!.a === null && flags.every(Boolean)) return `<text ${attrs} font-style="italic">${content}</text>`;
    let k = 0, out = "";
    for (const r of runs) {
      let first = true;
      for (let i = 0; i < r.chars.length;) {
        let j = i + 1;
        while (j < r.chars.length && flags[k + j] === flags[k + i] && !gaps[k + j - 1]) j++;
        const it = flags[k + i]!, t = encode(r.chars.slice(i, j).join("")).replace(/-/g, r.a !== null && /font-size=/.test(r.a) ? "−" : "-");
        const a = `${r.a === null ? "" : first ? r.a : r.a.replace(/ dy="[^"]*"/, "")}${gaps[k + i - 1] ? ` dx="${gaps[k + i - 1]}"` : ""}${it ? ' font-style="italic"' : ""}`;
        out += a ? `<tspan${a}>${t}</tspan>` : r.a === null || !first ? t : `<tspan>${t}</tspan>`;
        first = false; i = j;
      }
      k += r.chars.length;
    }
    return `<text ${attrs}>${lead}${out}${trail}</text>`;
  });
}

// --- the frame ---------------------------------------------------------------------------------

export interface Extent { x0: number; y0: number; x1: number; y1: number }
const none = (): Extent => ({ x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
const grow = (e: Extent, x: number, y: number, r = 0) => { e.x0 = Math.min(e.x0, x - r); e.y0 = Math.min(e.y0, y - r); e.x1 = Math.max(e.x1, x + r); e.y1 = Math.max(e.y1, y + r); };

/** Points of path data (absolute M L H V Q C A Z); curves by their control points, which bound them, unless `steps` samples them. */
export function pathPoints(d: string, steps = 0): Vec2[][] {
  const tok = d.match(/[A-Za-z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? [], subs: Vec2[][] = [];
  let i = 0, cmd = "", cur = { x: 0, y: 0 }, sub: Vec2[] = [];
  const n = () => Number(tok[i++]), pt = () => ({ x: n(), y: n() }), push = (p: Vec2) => { sub.push(p); cur = p; };
  while (i < tok.length) {
    if (/^[A-Za-z]$/.test(tok[i]!)) cmd = tok[i++]!;
    if (cmd === "Z") { if (sub.length) push(sub[0]!); if (!/^[A-Za-z]$/.test(tok[i] ?? "M")) break; continue; }
    if (cmd === "M") { sub = []; subs.push(sub); push(pt()); cmd = "L"; }
    else if (cmd === "L") push(pt());
    else if (cmd === "H") push({ x: n(), y: cur.y });
    else if (cmd === "V") push({ x: cur.x, y: n() });
    else if (cmd === "Q" || cmd === "C") {
      const a = cur, c = pt(), e = cmd === "C" ? pt() : c, b = pt();
      if (!steps) { sub.push(c, e); push(b); }
      else for (let k = 1; k <= steps; k++) { const t = k / steps, u = 1 - t; push(cmd === "Q" ? { x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y } : { x: u ** 3 * a.x + 3 * u * u * t * c.x + 3 * u * t * t * e.x + t ** 3 * b.x, y: u ** 3 * a.y + 3 * u * u * t * c.y + 3 * u * t * t * e.y + t ** 3 * b.y }); }
    } else if (cmd === "A") {
      const a = cur, rx = n(), ry = n(); n(); n(); n(); const b = pt(), R = 2 * Math.max(rx, ry);
      for (const p of [a, b]) sub.push({ x: p.x - R, y: p.y - R }, { x: p.x + R, y: p.y + R });
      push(b);
    } else break;
  }
  return subs;
}

/** The ink extent of rendered elements in view px. */
export function inkExtent(els: (SvgElement | string)[], e: Extent = none()): Extent {
  for (const x of els) {
    if (typeof x === "string") continue;
    const a = x.attrs, num = (k: string) => Number(a[k] ?? 0), hw = a.stroke && a.stroke !== "none" ? Number(a["stroke-width"] ?? 1) / 2 : 0;
    if (x.tag === "defs") continue;
    if (x.tag === "line") { const r = a["marker-end"] ? 4 : hw; grow(e, num("x1"), num("y1"), r); grow(e, num("x2"), num("y2"), r); }
    else if (x.tag === "rect") { if (a.fill === "#ffffff" && a.stroke === "none") continue; grow(e, num("x"), num("y"), hw); grow(e, num("x") + num("width"), num("y") + num("height"), hw); }
    else if (x.tag === "circle" || x.tag === "ellipse") { const rx = Number(a.rx ?? a.r), ry = Number(a.ry ?? a.r); grow(e, num("cx") - rx, num("cy") - ry, hw); grow(e, num("cx") + rx, num("cy") + ry, hw); }
    else if (x.tag === "path") {
      const m = /matrix\(([^)]*)\)/.exec(String(a.transform ?? ""))?.[1]!.split(/[ ,]+/).map(Number) ?? [1, 0, 0, 1, 0, 0];
      for (const p of pathPoints(String(a.d)).flat()) grow(e, m[0]! * p.x + m[2]! * p.y + m[4]!, m[1]! * p.x + m[3]! * p.y + m[5]!, hw);
    } else if (x.tag === "text") {
      const s = num("font-size"), v = textSpan(String(x.children[0] ?? ""), s), w = v.w, l = a["text-anchor"] === "middle" ? num("x") - w / 2 : a["text-anchor"] === "end" ? num("x") - w : num("x");
      grow(e, l, num("y") - v.above); grow(e, l + w, num("y") + v.below);
    } else inkExtent(x.children, e);
  }
  return e;
}
/** The measured width of formatted text. */
export const textExtent = (t: string, size: number) => measureLabelWidth(t, size);
/** The room formatted text takes around the first line's baseline: fractions, accents and further lines included. */
export function textSpan(t: string, size: number): { w: number; above: number; below: number } {
  const m = isStructured(t) || [...t].some(c => scriptOf(c)) ? textMetrics(t, size) : { above: 0, below: 0 };
  return { w: textExtent(t, size), above: Math.max(size * 0.85, m.above), below: Math.max(size * 0.3, m.below) };
}

/**
 * A title or caption (formatted text) set to fit `width`: at full size, else
 * at the smaller one, else broken into lines. A title is semibold and wider.
 */
export function fitLine(t: string, what: "title" | "caption", width: number): { text: string; size: number } {
  const k = what === "title" ? 1.15 : 1, w = (size: number) => textMetrics(t, size).w * k, size = w(TYPE[what]) <= width ? TYPE[what] : TYPE_SMALL[what];
  return { text: w(size) <= width ? t : wrapText(t, size, width / k, 4), size };
}

/** Even margin around the ink, the gap to the title and caption, and where those sit in the frame. */
export const FRAME = { margin: 16, gap: 14, titleTop: 21, captionBottom: 12, minWidth: 240, minHeight: 100 } as const;

/**
 * The frame of a figure drawn on a `w` x `h` canvas: its ink plus an even
 * margin, with the title just above and the caption just below. Coordinates
 * are not touched, only the window onto them, so geometry read from the SVG
 * still matches the scene. `grown` lets the frame pass the canvas edge when a
 * label had to be set outside it.
 */
export function frameOf(ink: Extent, w: number, h: number, title: string | undefined, caption: string | undefined, grown = false, size: { title: number; caption: number } = TYPE): { x: number; y: number; w: number; h: number; titleY: number; captionY: number } {
  const M = FRAME.margin, empty = !(ink.x1 >= ink.x0);
  const i = empty ? { x0: 0, y0: 0, x1: w, y1: h } : ink;
  let x0 = i.x0 - M, x1 = i.x1 + M;
  if (!grown) { x0 = Math.max(0, x0); x1 = Math.min(w, x1); }
  const need = Math.min(w, Math.max(FRAME.minWidth, (title ? textExtent(title, size.title) * 1.15 : 0) + 2 * M, (caption ? textExtent(caption, size.caption) : 0) + 2 * M));
  if (x1 - x0 < need) {
    const c = (x0 + x1) / 2;
    x0 = c - need / 2; x1 = c + need / 2;
    // Keep to the canvas while there is room on its other side.
    if (!grown) { if (x0 < 0) { x1 -= x0; x0 = 0; } if (x1 > w) { x0 = Math.max(0, x0 - (x1 - w)); x1 = w; } }
  }
  // The title keeps its canvas position when the drawing reaches up beside it, likewise the caption.
  // Further lines and fractions extend the title upwards and the caption downwards.
  const span = (t: string, k: number) => (isStructured(t) ? textSpan(t, k) : { above: k * 0.85, below: k * 0.3 });
  const T = title ? span(title, size.title) : { above: 0, below: 0 }, K = caption ? span(caption, size.caption) : { above: 0, below: 0 };
  const titleUp = title ? T.above - size.title * 0.85 : 0, titleDown = title ? T.below - size.title * 0.3 : 0, capUp = caption ? K.above - size.caption * 0.85 : 0, capDown = caption ? K.below - size.caption * 0.3 : 0;
  const titleY = Math.max(17, i.y0 - FRAME.gap - size.title * 0.22), captionY = Math.min(h - 8, i.y1 + FRAME.gap + size.caption * 0.85);
  const beside = (title && i.y0 < 17 + size.title * 0.25) || (caption && i.y1 > h - 8 - size.caption);
  if (beside && !grown) { x0 = Math.min(x0, 0); x1 = Math.max(x1, w); }
  let ty = titleY, cy = captionY;
  if (grown) { ty = i.y0 - FRAME.gap - size.title * 0.22; cy = i.y1 + FRAME.gap + size.caption * 0.85; }
  let y0 = title ? ty - titleDown - titleUp - FRAME.titleTop : grown ? i.y0 - M : Math.max(0, i.y0 - M), y1 = caption ? cy + capUp + capDown + FRAME.captionBottom : grown ? i.y1 + M : Math.min(h, i.y1 + M);
  const minH = Math.min(h, FRAME.minHeight);
  if (y1 - y0 < minH && !title && !caption) { const c = (y0 + y1) / 2; y0 = c - minH / 2; y1 = c + minH / 2; }
  x0 = Math.floor(x0); x1 = Math.ceil(x1); y0 = Math.floor(y0); y1 = Math.ceil(y1);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, titleY: y0 + titleUp + FRAME.titleTop, captionY: y1 - capDown - FRAME.captionBottom };
}
