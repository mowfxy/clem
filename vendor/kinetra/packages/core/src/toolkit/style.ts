/**
 * Kinetra SVG style contract, extracted from the Scene2D template family
 * (free-body, projectile, optics, pulley, fields) and its golden outputs.
 * See docs/toolkit/style-contract.md. The toolkit renders through
 * renderScene2D, so these values describe what that pipeline emits; the
 * checker below verifies a finished SVG against them.
 */

import { FRAME, LINE, TYPE, TYPE_SMALL, arrowHead, headId, shadeDef, shaftDash } from "../diagram/visual.js";
import type { Shade } from "../diagram/visual.js";
import { formatLabelMarkup, plainLabelText } from "./text_metrics.js";

/** Named colours a composition may use. Every value occurs in a template. */
export const TOOLKIT_PALETTE = {
  ink: "#222",
  text: "#333",
  dimension: "#444",
  caption: "#555",
  constraint: "#666",
  axis: "#777",
  component: "#888",
  guide: "#aaa",
  componentLight: "#c8c8c8",
  grid: "#eee",
  white: "#fff",
  body: "#1f4f8b",
  bodyFill: "#cfe4ff",
  force: "#c0392b",
  normal: "#377f5c",
  friction: "#357aa6",
  frame: "#66717a",
  velocity: "#117a3a",
  acceleration: "#7a3a11",
  ray: "#ba4b37",
  rayAlt: "#2679a0",
  optic: "#237f9b",
  mechanism: "#526873",
  mechanismDark: "#50616b",
  mechanismMid: "#586d78",
  mechanismLight: "#65757d",
  steel: "#8a969c",
  rope: "#a0a0a0",
  mechanismFill: "#d6e1e6",
  surfaceFill: "#e8edef",
  greenDark: "#38775c",
  point: "#225",
} as const;

export type PaletteName = keyof typeof TOOLKIT_PALETTE;

/** Pixel stroke widths found in template output. */
export const TOOLKIT_STROKE_WIDTHS = [0.6, 0.8, 1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.8, 2, 2.5, 3] as const;
export const TOOLKIT_DASHES = ["", "4 4", "3 3"] as const;
/** Stroke widths by role; see "Line weights" in the contract. */
export const TOOLKIT_LINE = LINE;

export const TOOLKIT_FONTS = {
  body: "Arial, Helvetica, sans-serif",
  title: "Inter, system-ui, sans-serif",
} as const;

let labelSize: 11 | 12 | 13 = TYPE.label;
/** Run `fn` with another default label size. Sizes a model states itself are never changed. */
export function withLabelSize<T>(size: 11 | 12 | 13, fn: () => T): T {
  const was = labelSize;
  labelSize = size;
  try { return fn(); } finally { labelSize = was; }
}

/** Text sizes: labels use 11-13 px (13 unless asked otherwise); title and caption are fixed. */
export const TOOLKIT_TEXT = {
  labelSizes: [11, 12, 13] as const,
  /** 13, or 12 while compose() retries a figure too tight for 13 (withLabelSize). */
  get defaultLabelSize(): 11 | 12 | 13 { return labelSize; },
  title: { size: TYPE.title, weight: "600", color: "#222", y: 17, small: TYPE_SMALL.title },
  caption: { size: TYPE.caption, color: "#555", bottomOffset: 8, small: TYPE_SMALL.caption },
  /** renderScene2D keeps label boxes this far inside the viewport. */
  edgeInset: 2,
} as const;

/**
 * Real sub/superscripts (toolkit addition): a <tspan> with font-size =
 * round(size x scale) and a dy shift (+0.3 em sub, -0.4 em sup), followed by a
 * <tspan dy> that returns to the baseline. Template output never has tspans.
 */
export const TOOLKIT_SCRIPT = { scale: 0.75, subShiftEm: 0.3, supShiftEm: -0.4, maxShiftEm: 0.71 } as const;

/**
 * Arrow marker emitted by renderScene2D for every vector. The head grows with
 * the arrow up to `maxSize` (arrowHead); its point is the exact tip, and the
 * shaft's ink stops under it (shaftDash).
 */
export const TOOLKIT_MARKER = {
  idPattern: /^arr-[0-9a-f]+-\d+-\d+$/,
  maxSize: arrowHead(1e3).length, maxHalfWidth: arrowHead(1e3).halfWidth,
  lineWidth: LINE.vector,
} as const;

const hexAll = new Set<string>(Object.values(TOOLKIT_PALETTE).flatMap(c => [c, expandHex(c)]));
hexAll.add("#ffffff");
hexAll.add("none");

function expandHex(c: string): string {
  return /^#[0-9a-f]{3}$/i.test(c) ? "#" + [...c.slice(1)].map(ch => ch + ch).join("") : c.toLowerCase();
}

/** Resolve a palette name or palette hex value; undefined if not allowed. */
export function resolvePaletteColor(c: string): string | undefined {
  if (c in TOOLKIT_PALETTE) return TOOLKIT_PALETTE[c as PaletteName];
  const lower = c.toLowerCase();
  for (const v of Object.values(TOOLKIT_PALETTE)) if (v === lower || expandHex(v) === expandHex(lower)) return v;
  return undefined;
}

export interface StyleViolation { rule: string; detail: string }

function attrs(tag: string): Record<string, string> {
  return Object.fromEntries([...tag.matchAll(/([\w:-]+)="([^"]*)"/g)].map(m => [m[1]!, m[2]!]));
}

/**
 * Check a finished SVG against the style contract. Returns every violation;
 * an empty list means the SVG conforms. `expect` pins title/caption text.
 */
export function checkToolkitStyle(svg: string, expect: { title?: string; caption?: string } = {}): StyleViolation[] {
  const v: StyleViolation[] = [];
  const add = (rule: string, detail: string) => v.push({ rule, detail });
  const head = svg.match(/^<\?xml version="1\.0" encoding="UTF-8"\?>\n<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="(-?\d+) (-?\d+) (\d+) (\d+)" width="(\d+)" height="(\d+)">\n/);
  if (!head) { add("root", "XML header and root <svg> must match renderSvg exactly"); return v; }
  const [x0, y0, w, h] = [Number(head[1]), Number(head[2]), Number(head[3]), Number(head[4])];
  if (head[5] !== head[3] || head[6] !== head[4]) add("root", "width/height must equal the viewBox size");
  const rest = svg.slice(head[0].length);
  if (!rest.startsWith(`\n<rect x="${x0}" y="${y0}" width="${w}" height="${h}" fill="#fff"/>\n<g>\n`)) add("background", "white background rect followed by the scene <g> expected");
  if (!svg.endsWith("</g>\n</svg>")) add("root", "document must end with </g></svg>");
  if (/NaN|Infinity/.test(svg)) add("finite", "non-finite number in SVG");
  const shades = new Set<string>();
  for (const m of svg.matchAll(/ (fill|stroke)="([^"]*)"/g)) {
    const c = m[2]!;
    // The only paint servers are the shading gradients, checked below.
    if (m[1] === "fill" && /^url\(#sh-(?:down|across|side|ball)-[0-9a-f]{6}\)$/.test(c)) { shades.add(c.slice(5, -1)); continue; }
    if (!hexAll.has(c) && !hexAll.has(expandHex(c))) add("palette", `${m[1]} colour ${c} is not in the palette`);
  }
  for (const m of svg.matchAll(/ stroke-width="([^"]*)"/g)) {
    const n = Number(m[1]);
    if (n !== 0 && !(TOOLKIT_STROKE_WIDTHS as readonly number[]).includes(n)) add("stroke-width", `stroke-width ${m[1]} not in contract`);
  }
  // Each gradient a fill names is defined exactly once, and is exactly the documented shading of a palette colour.
  const gradients = [...svg.matchAll(/<(linearGradient|radialGradient) ([^>]*)>([\s\S]*?)<\/\1>/g)].map(m => ({ tag: m[1]!, a: attrs(m[2]!), stops: [...m[3]!.matchAll(/<stop ([^>]*)\/>/g)].map(x => attrs(x[1]!)) }));
  for (const g of gradients) {
    const id = /^sh-(down|across|side|ball)-([0-9a-f]{6})$/.exec(g.a.id ?? "");
    if (!id || !hexAll.has("#" + id[2])) { add("shade", `gradient ${g.a.id} is not the shading of a palette colour`); continue; }
    const want = shadeDef(id[1] as Shade, "#" + id[2]), str = (o: Record<string, unknown>) => JSON.stringify(Object.entries(o).map(([k, x]) => [k, String(x)]));
    if (g.tag !== want.tag || str(g.a) !== str(want.attrs) || g.stops.length !== want.children.length || g.stops.some((st, k) => str(st) !== str((want.children[k] as { attrs: Record<string, unknown> }).attrs))) add("shade", `gradient ${g.a.id} differs from the contract`);
  }
  for (const id of shades) if (gradients.filter(g => g.a.id === id).length !== 1) add("shade", `shading ${id} must be defined exactly once`);
  // A dash is a contract pattern, or the shaft of an arrow whose ink stops under its head.
  for (const m of svg.matchAll(/<(\w+) ([^>]*stroke-dasharray="([^"]*)"[^>]*)>/g)) {
    const a = attrs(m[2]!);
    if (m[1] === "line" && a["marker-end"]) {
      const len = Math.hypot(Number(a.x2) - Number(a.x1), Number(a.y2) - Number(a.y1));
      if (m[3] !== shaftDash(len) && m[3] !== shaftDash(len, true)) add("dash", `arrow shaft dash ${m[3]!.slice(0, 40)} does not stop under its head`);
    } else if (!(TOOLKIT_DASHES as readonly string[]).includes(m[3]!)) add("dash", `dash ${m[3]} not in contract`);
  }
  for (const m of svg.matchAll(/<line ([^>]*marker-end=[^>]*)>/g)) if (!/stroke-dasharray=/.test(m[1]!)) add("dash", "arrow shaft without its dash");
  // Text content may carry sub/superscript tspans (toolkit addition, see the contract's "Scripts").
  const texts = [...svg.matchAll(/<text ([^>]*)>((?:[^<]|<tspan [^>]*>[^<]*<\/tspan>|<tspan>[^<]*<\/tspan>)*)<\/text>/g)].map(m => ({ a: attrs(m[1]!), t: m[2]!.replace(/<\/?tspan[^>]*>/g, "").trim(), spans: [...m[2]!.matchAll(/<tspan([^>]*)>/g)].map(x => attrs(x[1]!)), html: m[2]! }));
  if (texts.length !== (svg.match(/<text /g) ?? []).length) add("text", "every <text> must hold plain text or script tspans only");
  // Formula text (fractions, roots, accents, stacked scripts, several lines) sets every run at an exact place.
  const laid = (spans: Record<string, string>[]) => spans.length > 0 && spans.every(sp => sp.x !== undefined && sp.y !== undefined);
  const squash = (s: string) => s.replace(/[\s()/√|‖{}[\]⟨⟩]+/g, "");
  const reach = (html: string) => { const xs = [...html.matchAll(/<tspan([^>]*)>/g)].flatMap(m => { const a = attrs(m[1]!), x = Number(a.x); return [x, x + Number(a.textLength ?? 0)]; }); return [Math.min(...xs), Math.max(...xs)] as const; };
  for (const { a, t, spans, html } of texts) {
    const size = Number(a["font-size"]);
    if (laid(spans)) {
      const allowed = new Set(["x", "y", "font-size", "font-style", "font-weight", "textLength"]);
      for (const sp of spans) {
        if (Object.keys(sp).some(k => !allowed.has(k)) || ![sp.x, sp.y].every(n => Number.isFinite(Number(n)))) add("script", `formula tspan in "${t}" has attributes outside the contract`);
        const fs = Number(sp["font-size"] ?? size);
        if (!(fs >= 8 && fs <= size)) add("script", `formula font-size ${fs} in "${t}" must lie between 8 and ${size}`);
        if (sp["font-style"] !== undefined && sp["font-style"] !== "italic") add("script", `formula font-style ${sp["font-style"]} in "${t}" must be italic`);
        if (sp["font-weight"] !== undefined && sp["font-weight"] !== "700") add("script", `formula font-weight ${sp["font-weight"]} in "${t}"`);
      }
      if (a["text-anchor"] !== "start") add("script", `formula "${t}" must be anchored at its start`);
      if (a["font-family"] === TOOLKIT_FONTS.title) {
        const [lo, hi] = reach(html);
        if (![TOOLKIT_TEXT.title.size, TOOLKIT_TEXT.title.small].includes(size as 15) || a["font-weight"] !== TOOLKIT_TEXT.title.weight || lo < x0 || hi > x0 + w) add("title", `title "${t}" must be ${TOOLKIT_TEXT.title.size}px/600 inside the frame`);
        if (expect.title !== undefined && squash(t) !== squash(titleText(expect.title))) add("title", `title text "${t}" != "${expect.title}"`);
        continue;
      }
    } else for (const sp of spans) {
      const keys = Object.keys(sp);
      if (keys.some(k => k !== "font-size" && k !== "dy" && k !== "dx" && k !== "font-style")) add("script", `tspan in "${t}" has attributes other than font-size, dy, dx and font-style`);
      if (sp.dx !== undefined && !(Number(sp.dx) > 0 && Number(sp.dx) <= size * 0.14 + 0.01)) add("script", `italic correction ${sp.dx} in "${t}" must be at most 0.14 em`);
      if (sp["font-style"] !== undefined && sp["font-style"] !== "italic") add("script", `tspan font-style ${sp["font-style"]} in "${t}" must be italic`);
      if (sp["font-size"] !== undefined && Number(sp["font-size"]) !== Math.round(size * TOOLKIT_SCRIPT.scale)) add("script", `script font-size ${sp["font-size"]} in "${t}" must be round(${size} x ${TOOLKIT_SCRIPT.scale})`);
      if (sp.dy !== undefined && !(Math.abs(Number(sp.dy)) <= size * TOOLKIT_SCRIPT.maxShiftEm)) add("script", `script shift ${sp.dy} in "${t}" exceeds ${TOOLKIT_SCRIPT.maxShiftEm} em`);
    }
    if (a["font-style"] !== undefined && !["italic", "normal"].includes(a["font-style"])) add("font", `font-style ${a["font-style"]} on "${t}"`);
    const isTitle = a["font-family"] === TOOLKIT_FONTS.title;
    if (isTitle) {
      if ((size !== TOOLKIT_TEXT.title.size && size !== TOOLKIT_TEXT.title.small) || a["font-weight"] !== TOOLKIT_TEXT.title.weight || Number(a.y) !== y0 + FRAME.titleTop || Number(a.x) !== x0 + w / 2 || a["text-anchor"] !== "middle") add("title", `title "${t}" must be ${TOOLKIT_TEXT.title.size}px/600, centred ${FRAME.titleTop} px below the frame top`);
      if (expect.title !== undefined && t !== titleText(expect.title)) add("title", `title text "${t}" != "${expect.title}"`);
      continue;
    }
    if (a["font-family"] !== TOOLKIT_FONTS.body) add("font", `font-family ${a["font-family"]} on "${t}"`);
    if (a["font-weight"] !== "normal") add("font", `font-weight ${a["font-weight"]} on "${t}"`);
    if (![...TOOLKIT_TEXT.labelSizes, TOOLKIT_TEXT.caption.size].includes(size as 11)) add("font-size", `font-size ${size} on "${t}"`);
  }
  if (expect.title !== undefined && !texts.some(x => x.a["font-family"] === TOOLKIT_FONTS.title)) add("title", "title missing");
  if (expect.caption !== undefined) {
    const cap = texts.find(x => Number(x.a.y) === y0 + h - FRAME.captionBottom && x.a.fill === TOOLKIT_TEXT.caption.color);
    const set = texts.find(x => laid(x.spans) && x.a.fill === TOOLKIT_TEXT.caption.color && squash(x.t) === squash(escapeText(expect.caption!)));
    if (set) { const [lo, hi] = reach(set.html); if (lo < x0 || hi > x0 + w || ![TOOLKIT_TEXT.caption.size, TOOLKIT_TEXT.caption.small].includes(Number(set.a["font-size"]) as 12)) add("caption", `caption "${set.t}" not in contract form`); }
    else if (!cap) add("caption", `caption missing or misplaced (${TOOLKIT_TEXT.caption.size}px #555, centred, ${FRAME.captionBottom} px above the frame bottom)`);
    else if (cap.t !== escapeText(expect.caption) || ![TOOLKIT_TEXT.caption.size, TOOLKIT_TEXT.caption.small].includes(Number(cap.a["font-size"]) as 12) || cap.a["text-anchor"] !== "middle" || Number(cap.a.x) !== x0 + w / 2) add("caption", `caption "${cap.t}" not in contract form`);
  }
  const markers = new Map<string, { a: Record<string, string>; body: string }>();
  for (const m of svg.matchAll(/<marker ([^>]*)>([\s\S]*?)<\/marker>/g)) {
    const a = attrs(m[1]!);
    markers.set(a.id!, { a, body: m[2]! });
    if (!TOOLKIT_MARKER.idPattern.test(a.id ?? "")) add("marker", `marker id ${a.id} does not follow arr-<hex colour>-<n>-<size>`);
    if (a.orient !== "auto-start-reverse" || a.markerUnits !== "userSpaceOnUse") add("marker", `marker ${a.id} geometry differs`);
  }
  for (const m of svg.matchAll(/<line ([^>]*marker-end="url\(#([^)]*)\)"[^>]*)>/g)) {
    const mk = markers.get(m[2]!), a = attrs(m[1]!);
    if (!mk) { add("marker", `unresolved marker reference ${m[2]}`); continue; }
    // The head is the one arrowHead gives this shaft, with its point at the tip.
    const len = Math.hypot(Number(a.x2) - Number(a.x1), Number(a.y2) - Number(a.y1)), hd = arrowHead(len);
    if (Number(mk.a.markerWidth) !== hd.length || Number(mk.a.markerHeight) !== 2 * hd.halfWidth || Number(mk.a.refX) !== hd.length || Number(mk.a.refY) !== hd.halfWidth || !mk.body.includes(`d="M0,0 L${hd.length},${hd.halfWidth} L0,${2 * hd.halfWidth} Z"`)) add("marker", `marker ${m[2]} is not the head of a ${len.toFixed(1)} px arrow`);
    if (!mk.body.includes(`fill="${a.stroke}"`) || headId(a.stroke!, Number(m[2]!.split("-")[2]), len) !== m[2]) add("marker", `marker ${m[2]} does not match the colour or size of its shaft`);
  }
  for (const m of svg.matchAll(/marker-end="url\(#([^)]*)\)"/g)) if (!markers.has(m[1]!)) add("marker", `unresolved marker reference ${m[1]}`);
  return v;
}

const titleText = (src: string) => escapeText(plainLabelText(formatLabelMarkup(src)));

function escapeText(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
