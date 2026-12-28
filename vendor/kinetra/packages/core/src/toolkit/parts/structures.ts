/**
 * Mechanics and materials, second set: beam cross-sections with their section
 * properties, the plane-stress element, machine parts (bolt, bearing, shaft,
 * cam, linkages) and simple figures for problem sketches (pendulum, vehicles,
 * people, a rocket, a balance). Mechanisms are solved exactly, so their joints
 * are where the geometry puts them.
 */
import { ANGLE, DIMLESS } from "../expr.js";
import { fail } from "../errors.js";
import { dim } from "../../units.js";
import { DEG, P, addSample, angleProp, angleQ, between, boolProp, colorProp, enumProp, lengthProp, lengthQ, numProp, pickOf, propPath, textProp, listProp } from "./kit.js";
import { C, bad, bez, box, ell, mk, objAt, qtyProp, ring, rrect, sketch, stadium, sub1 } from "./sketch.js";
import type { Pen, Pt } from "./sketch.js";

const METAL: string = C.mechanismFill, EDGE: string = C.mechanismDark, MID: string = C.mechanismMid;

/** Dash-dot centre line, drawn as separate strokes. */
function centreLine(pen: Pen, a: Pt, b: Pt, color: string = C.component): void {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]), u: Pt = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], n = Math.max(1, Math.round(pen.toPx(L) / 22)), s = L / n, Q = (t: number): Pt => [a[0] + u[0] * t, a[1] + u[1] * t];
  for (let k = 0; k < n; k++) { pen.line(Q(k * s), Q((k + 0.62) * s), color, 1); if (k < n - 1) pen.line(Q((k + 0.76) * s), Q((k + 0.86) * s), color, 1); }
}
/** Hatched fixed pivot below a joint. */
function groundPivot(pen: Pen, x: number, y: number, z: number): void {
  pen.fill([[x - z, y - z * 1.5], [x + z, y - z * 1.5], [x, y]], METAL, EDGE, 1).line([x - z * 1.5, y - z * 1.5], [x + z * 1.5, y - z * 1.5], C.ink, 1.4);
  for (let k = 0; k < 6; k++) pen.line([x - z * 1.2 + k * z * 0.5, y - z * 1.5], [x - z * 1.55 + k * z * 0.5, y - z * 2], C.steel, 0.8);
}
const link = (pen: Pen, a: Pt, b: Pt, r: number, fill: string = METAL) => pen.fill(stadium(a, b, r), fill, EDGE, 1.4);
const joint = (pen: Pen, p: Pt, r: number) => pen.circle(p[0], p[1], r, C.white, C.ink);

// --- cross-sections -------------------------------------------------------------------------------

const SECTIONS = ["I", "T", "channel", "angle", "box", "tube", "rectangle", "circle"] as const;
type SectionKind = typeof SECTIONS[number];
interface SecProps { kind: SectionKind; b: number; h: number; tf: number; tw: number; axes: boolean; hatch: boolean }
/** Rectangles [x0, y0, x1, y1, sign] that make up a section, from its bottom-left corner. */
const secRects = (p: SecProps): [number, number, number, number, number][] => {
  const { b, h, tf, tw } = p;
  switch (p.kind) {
    case "I": return [[0, 0, b, tf, 1], [(b - tw) / 2, tf, (b + tw) / 2, h - tf, 1], [0, h - tf, b, h, 1]];
    case "T": return [[(b - tw) / 2, 0, (b + tw) / 2, h - tf, 1], [0, h - tf, b, h, 1]];
    case "channel": return [[0, 0, b, tf, 1], [0, tf, tw, h - tf, 1], [0, h - tf, b, h, 1]];
    case "angle": return [[0, 0, b, tf, 1], [0, tf, tw, h, 1]];
    case "box": return [[0, 0, b, h, 1], [tw, tf, b - tw, h - tf, -1]];
    default: return [[0, 0, b, h, 1]];
  }
};
/** Area, centroid (from the bottom-left corner) and centroidal second moments. */
export function sectionProperties(p: SecProps): { A: number; cx: number; cy: number; Ix: number; Iy: number } {
  if (p.kind === "circle" || p.kind === "tube") { const R = p.b / 2, r = p.kind === "tube" ? R - p.tw : 0; return { A: Math.PI * (R * R - r * r), cx: R, cy: R, Ix: Math.PI * (R ** 4 - r ** 4) / 4, Iy: Math.PI * (R ** 4 - r ** 4) / 4 }; }
  const rs = secRects(p); let A = 0, mx = 0, my = 0;
  for (const [x0, y0, x1, y1, s] of rs) { const a = s * (x1 - x0) * (y1 - y0); A += a; mx += a * (x0 + x1) / 2; my += a * (y0 + y1) / 2; }
  const cx = mx / A, cy = my / A; let Ix = 0, Iy = 0;
  for (const [x0, y0, x1, y1, s] of rs) { const w = x1 - x0, d = y1 - y0; Ix += s * (w * d ** 3 / 12 + w * d * ((y0 + y1) / 2 - cy) ** 2); Iy += s * (d * w ** 3 / 12 + w * d * ((x0 + x1) / 2 - cx) ** 2); }
  return { A, cx, cy, Ix, Iy };
}
sketch<SecProps>({
  type: "crossSection", aliases: ["beamSection", "iSection"], category: "mechanics",
  description: "Beam cross-section to scale with its CENTROID AT THE ORIGIN: I, T (flange on top), channel (open to the right), angle (corner bottom left), box (hollow rectangle), tube (hollow circle), rectangle or circle. The centroid is marked and the centroidal axes can be drawn. Section properties are computed from the drawn dimensions and exposed to checks as A, Ix (about the horizontal axis), Iy, yBottom and yTop (centroid to extreme fibres).",
  options: { kind: SECTIONS.join(" | "), b: "overall width (circle and tube: diameter)", h: "overall height (not for circle and tube)", tf: "flange thickness (default 0.12 h)", tw: "web or wall thickness (default 0.1 b)", axes: "draw the centroidal axes (default true)", hatch: "section hatching (default true)" },
  anchors: ["centroid", "topLeft", "topRight", "bottomLeft", "bottomRight", "fibre(y)", "webLeft", "webRight"], anchorArgs: { fibre: "length" }, hooks: ["outline"], frame: "rotate",
  props: (s, ctx) => {
    const kind = enumProp(s, "kind", SECTIONS, "I"), round = kind === "circle" || kind === "tube", b = lengthProp(s, "b", ctx, { default: 1.4, positive: true }), h = round ? b : lengthProp(s, "h", ctx, { default: 2, positive: true });
    if (round && s.h !== undefined) bad(s, `A ${kind} section "${s.id}" takes only its diameter "b"`);
    const p = { kind, b, h, tf: lengthProp(s, "tf", ctx, { default: 0.12 * h, positive: true }), tw: lengthProp(s, "tw", ctx, { default: 0.1 * b, positive: true }), axes: boolProp(s, "axes", true), hatch: boolProp(s, "hatch", true) };
    const flanges = kind === "I" || kind === "channel" || kind === "box" ? 2 : 1, webs = kind === "box" || kind === "tube" ? 2 : 1;
    if (!["rectangle", "circle"].includes(kind) && (flanges * p.tf >= h && kind !== "tube" || webs * p.tw >= b)) bad(s, `The flanges or webs of "${s.id}" are thicker than the section`, "Reduce tf or tw.", { b, h, tf: p.tf, tw: p.tw });
    return p;
  },
  draw: (pen, p, ctx) => {
    const S = sectionProperties(p), { b, h, tf, tw } = p, sh = ([x, y]: Pt): Pt => [x - S.cx, y - S.cy];
    const loops: Pt[][] = ({
      I: [[[0, 0], [b, 0], [b, tf], [(b + tw) / 2, tf], [(b + tw) / 2, h - tf], [b, h - tf], [b, h], [0, h], [0, h - tf], [(b - tw) / 2, h - tf], [(b - tw) / 2, tf], [0, tf]]],
      T: [[[(b - tw) / 2, 0], [(b + tw) / 2, 0], [(b + tw) / 2, h - tf], [b, h - tf], [b, h], [0, h], [0, h - tf], [(b - tw) / 2, h - tf]]],
      channel: [[[0, 0], [b, 0], [b, tf], [tw, tf], [tw, h - tf], [b, h - tf], [b, h], [0, h]]],
      angle: [[[0, 0], [b, 0], [b, tf], [tw, tf], [tw, h], [0, h]]],
      box: [box(b / 2, h / 2, b, h), box(b / 2, h / 2, b - 2 * tw, h - 2 * tf)],
      tube: [ring(b / 2, b / 2, b / 2), ring(b / 2, b / 2, b / 2 - tw)],
      rectangle: [box(b / 2, h / 2, b, h)], circle: [ring(b / 2, b / 2, b / 2)],
    } as Record<SectionKind, Pt[][]>)[p.kind].map(l => l.map(sh));
    pen.fill(loops[0]!, METAL);
    if (loops[1]) pen.fill(loops[1], C.white);
    if (p.hatch) pen.hatch(loops, 7);
    for (const l of loops) pen.loop(l, EDGE, 1.6);
    pen.body(loops[0]!);
    const x0 = -S.cx, x1 = b - S.cx, y0 = -S.cy, y1 = h - S.cy, over = pen.px(12);
    pen.anchor("center", 0, 0).anchor("centroid", 0, 0).anchor("top", (x0 + x1) / 2, y1).anchor("bottom", (x0 + x1) / 2, y0).anchor("left", x0, 0).anchor("right", x1, 0).anchor("topLeft", x0, y1).anchor("topRight", x1, y1).anchor("bottomLeft", x0, y0).anchor("bottomRight", x1, y0);
    const web = p.kind === "I" || p.kind === "T" ? [(x0 + x1 - tw) / 2, (x0 + x1 + tw) / 2] : p.kind === "channel" || p.kind === "angle" ? [x0, x0 + tw] : [x0, x1];
    pen.anchor("webLeft", web[0]!, 0).anchor("webRight", web[1]!, 0);
    if (p.axes) { centreLine(pen, [x0 - over, 0], [x1 + over, 0]); centreLine(pen, [0, y0 - over], [0, y1 + over]); }
    pen.dot(0, 0, C.force, 3);
    pen.argAnchors.fibre = y => y >= y0 - 1e-9 && y <= y1 + 1e-9 ? pen.at(0, y) : undefined;
    const u = ctx.worldUnitSI, L = (n: number) => ({ base: dim({ m: n }), angle: 0 });
    pen.refs.A = { value: S.A * u ** 2, dim: L(2) }; pen.refs.Ix = { value: S.Ix * u ** 4, dim: L(4) }; pen.refs.Iy = { value: S.Iy * u ** 4, dim: L(4) };
    pen.refs.yBottom = lengthQ(S.cy, ctx); pen.refs.yTop = lengthQ(h - S.cy, ctx); pen.refs.xLeft = lengthQ(S.cx, ctx);
    pen.setLabel(x1, y1, ["right", "above-right", "above", "below-right", "above-left"]);
  },
});
addSample("crossSection", (id, c, r) => [{ id, type: "crossSection", at: P(c.x, c.y), kind: pickOf(r, SECTIONS.filter(k => k !== "circle" && k !== "tube")), b: between(r, 1.3, 1.6), h: 1.8, tf: 0.25, tw: 0.22 }]);

// --- stress element ---------------------------------------------------------------------------------

sketch<{ size: number; v: Record<"sx" | "sy" | "txy", import("../expr.js").TkQuantity>; t: Record<"sx" | "sy" | "txy", string | undefined> }>({
  type: "stressElement", aliases: ["stressBlock"], category: "mechanics",
  description: "Plane-stress element centred on the origin: normal stresses on the ±x and ±y faces (tension outward, compression inward) and the four shear arrows of τ_xy in the usual convention (positive: up on the +x face, right on the +y face). Arrow directions follow the signs of sx, sy and txy, a zero stress is not drawn, and rotation turns the whole element. Refs sx, sy, txy return the values.",
  options: { sx: "normal stress on the x faces, signed quantity (default 0)", sy: "normal stress on the y faces (default 0)", txy: "shear stress (default 0)", sxText: "text at the +x arrow (default none)", syText: "text at the +y arrow", txyText: "text at the shear corner", size: "side of the element (default 1)" },
  anchors: ["sxTip", "syTip", "topRight"], hooks: ["outline"], frame: "rotate",
  props: (s, ctx) => { const z = { value: 0, dim: DIMLESS }; return { size: lengthProp(s, "size", ctx, { default: 1, positive: true }), v: { sx: qtyProp(s, "sx", ctx, z), sy: qtyProp(s, "sy", ctx, z), txy: qtyProp(s, "txy", ctx, z) }, t: { sx: textProp(s, "sxText"), sy: textProp(s, "syText"), txy: textProp(s, "txyText") } }; },
  draw: (pen, p) => {
    const a = p.size / 2, b = box(0, 0, p.size, p.size), shear = p.v.txy.value !== 0, g = pen.px(5), g0 = shear ? pen.px(11) : pen.px(1.5), L = Math.max(pen.px(22), p.size * 0.45), R = pen.f.rot;
    pen.fill(b, METAL, EDGE, 1.6).body(b).anchor("center", 0, 0).anchor("topRight", a, a);
    const face = (dir: Pt, val: number) => { for (const s of [1, -1]) { const q = (d: number): Pt => [s * dir[0] * (a + d), s * dir[1] * (a + d)]; if (val > 0) pen.arrow([q(g0), q(g0 + L)], C.force, 1.6); else if (val < 0) pen.arrow([q(g0 + L), q(g0)], C.force, 1.6); } };
    face([1, 0], p.v.sx.value); face([0, 1], p.v.sy.value);
    if (shear) { const e = Math.sign(p.v.txy.value), k = a * 0.82; pen.arrow([[a + g, -e * k], [a + g, e * k]], C.rayAlt, 1.6).arrow([[-a - g, e * k], [-a - g, -e * k]], C.rayAlt, 1.6).arrow([[-e * k, a + g], [e * k, a + g]], C.rayAlt, 1.6).arrow([[e * k, -a - g], [-e * k, -a - g]], C.rayAlt, 1.6); }
    const tip = a + g0 + L;
    pen.anchor("sxTip", tip, 0).anchor("syTip", 0, tip);
    const dirText = (ang: number, d: number, t: string) => { const w = ang + R, cx = Math.cos(w), sy = Math.sin(w); pen.text(d * Math.cos(ang), d * Math.sin(ang), t, { size: 12, color: C.ink, anchor: cx > 0.4 ? "start" : cx < -0.4 ? "end" : "middle", dx: cx * 6, dy: sy * 11 }); };
    if (p.t.sx) dirText(0, tip, p.t.sx);
    if (p.t.sy) dirText(Math.PI / 2, tip, p.t.sy);
    if (p.t.txy && shear) dirText(Math.PI / 4, (a + g) * Math.SQRT2, p.t.txy);
    pen.refs.sx = p.v.sx; pen.refs.sy = p.v.sy; pen.refs.txy = p.v.txy;
    pen.setLabel(-a, a, ["above-left", "below-left", "above-right", "below-right"], shear ? 7 : 2);
  },
});
addSample("stressElement", (id, c, r) => [{ id, type: "stressElement", at: P(c.x, c.y - 0.1), size: 0.9, sx: pickOf(r, ["80 MPa", "-60 MPa"]), sy: pickOf(r, ["-40 MPa", "30 MPa"]), txy: pickOf(r, ["25 MPa", "-25 MPa", "0 MPa"]), sxText: "σ_x", syText: "σ_y", txyText: "τ_{xy}" }]);

// --- bolt, bearing, shaft ------------------------------------------------------------------------------

sketch<{ d: number; L: number; thread: number; nut?: number }>({
  type: "bolt", aliases: ["screw", "hexBolt"], category: "mechanics",
  description: "Hexagon-head bolt from the side with ISO proportions (head 0.7 d high, 1.8 d across the drawn corners). The origin is under the head on the axis and the shank runs along +x; `nut` puts a hex nut with its near face at that distance (the grip). Rotate by -90 for a bolt pointing down.",
  options: { d: "nominal diameter (default 0.3)", length: "shank length under the head (default 1.8)", thread: "threaded length at the end (default 0.45 of the length)", nut: "distance from the head to the near face of the nut (default no nut)" },
  anchors: ["head", "end", "nutFace", "shank(x)"], anchorArgs: { shank: "length" }, hooks: ["outline"], frame: "rotate",
  props: (s, ctx) => { const d = lengthProp(s, "d", ctx, { default: 0.3, positive: true }), L = lengthProp(s, "length", ctx, { default: 1.8, positive: true }), p = { d, L, thread: lengthProp(s, "thread", ctx, { default: 0.45 * L, min: 0 }), nut: s.nut === undefined ? undefined : lengthProp(s, "nut", ctx, { min: 0 }) }; if (p.thread > L) bad(s, `The thread of "${s.id}" is longer than its shank`); if (p.nut !== undefined && p.nut + 0.8 * d > L + 1e-9) bad(s, `The nut of "${s.id}" does not fit on the shank`, "Reduce nut or increase length."); return p; },
  draw: (pen, p) => {
    const r = p.d / 2, H = 0.7 * p.d, e = 0.9 * p.d, ch = p.d * 0.1, xt = p.L - p.thread;
    const shank: Pt[] = [[0, -r], [p.L - ch, -r], [p.L, -r + ch], [p.L, r - ch], [p.L - ch, r], [0, r]];
    pen.fill(shank, METAL, EDGE).shade("across");
    // Thread: thin minor-diameter lines and the thread limit, as in engineering drawing.
    if (p.thread > 0) { pen.line([xt, -r], [xt, r], EDGE, 1.4); for (const s of [1, -1]) pen.line([xt, s * r * 0.8], [p.L - ch * 0.3, s * r * 0.8], EDGE, 0.8); }
    const hex = (x0: number, x1: number, dir: number) => { const c = Math.min(0.12 * p.d, (x1 - x0) * 0.3), o = dir < 0 ? x0 : x1, i = dir < 0 ? x1 : x0, q = (y: number): Pt => [o - dir * c, y]; pen.fill([[i, -e], q(-e), [o, -e * 0.78], [o, e * 0.78], q(e), [i, e]], METAL, EDGE); for (const s of [1, -1]) pen.line([i, s * e * 0.5], [o - dir * c * 0.4, s * e * 0.5], EDGE, 1); };
    hex(-H, 0, -1);
    if (p.nut !== undefined) hex(p.nut, p.nut + 0.8 * p.d, 1);
    pen.body([[-H, -e], [0, -e], [0, -r], [p.L, -r], [p.L, r], [0, r], [0, e], [-H, e]]);
    pen.anchor("center", p.L / 2, 0).anchor("head", -H, 0).anchor("end", p.L, 0).anchor("nutFace", p.nut ?? p.L, 0);
    pen.argAnchors.shank = x => x >= 0 && x <= p.L ? pen.at(x, 0) : undefined;
  },
});
addSample("bolt", (id, c, r) => [{ id, type: "bolt", at: P(c.x - 1.1, c.y), d: 0.55, length: 2.3, ...(r() < 0.6 ? { nut: 1.3 } : {}) }]);

sketch<{ r: number; bore: number; n: number; plain: boolean }>({
  type: "bearing", aliases: ["ballBearing"], category: "mechanics",
  description: "Rolling bearing seen along its shaft: outer ring, balls in their raceways, inner ring and bore; or a plain (journal) bearing with its housing. Round, centred on the origin; `bore` is the shaft radius.",
  options: { r: "outer radius (default 1)", bore: "bore radius (default 0.45 r)", balls: "number of balls, 5-20 (default 9)", kind: "ball (default) | plain" },
  keys: ["r", "bore", "balls", "kind"], anchors: ["rim(angle)", "boreRim(angle)"], anchorArgs: { rim: "angle", boreRim: "angle" }, hooks: ["radius", "outline"], frame: "none",
  props: (s, ctx) => { const r = lengthProp(s, "r", ctx, { default: 1, positive: true }), bore = lengthProp(s, "bore", ctx, { default: 0.45 * r, positive: true }); if (bore > 0.75 * r) bad(s, `The bore of "${s.id}" leaves no room for its rings`, "Keep bore at or below 0.75 r."); return { r, bore, n: numProp(s, "balls", ctx, { default: 9, min: 5, max: 20, integer: true }), plain: enumProp(s, "kind", ["ball", "plain"] as const, "ball") === "plain" }; },
  draw: (pen, p) => {
    const t = p.r - p.bore, m = (p.r + p.bore) / 2, b = Math.min(t * 0.27, m * Math.sin(Math.PI / p.n) * 0.86), g = b * 0.62;
    pen.circle(0, 0, p.r, METAL, EDGE);
    if (p.plain) { pen.circle(0, 0, p.bore + t * 0.28, C.surfaceFill, EDGE); }
    else { const inner = [...ring(0, 0, m - g), [m - g, 0] as Pt, [p.bore, 0] as Pt, ...ring(0, 0, p.bore).reverse()]; pen.circle(0, 0, m + g, C.white, EDGE).fill(inner, METAL).loop(ring(0, 0, m - g), EDGE, 1); for (let k = 0; k < p.n; k++) { const a = Math.PI / 2 + 2 * Math.PI * k / p.n; pen.circle(m * Math.cos(a), m * Math.sin(a), b, C.steel, EDGE).shade("ball"); } }
    pen.circle(0, 0, p.bore, C.white, EDGE);
    pen.radius = p.r; pen.body(ring(0, 0, p.r)).anchor("center", 0, 0);
    pen.argAnchors.rim = a => pen.at(p.r * Math.cos(a), p.r * Math.sin(a)); pen.argAnchors.boreRim = a => pen.at(p.bore * Math.cos(a), p.bore * Math.sin(a));
    pen.setLabel(0, p.r, ["above", "above-right", "right", "below"]);
  },
});
addSample("bearing", (id, c, r) => [{ id, type: "bearing", at: P(c.x, c.y), r: 1.1, balls: pickOf(r, [8, 9, 10]) }]);

sketch<{ steps: { d: number; l: number }[] }>({
  type: "shaft", aliases: ["steppedShaft"], category: "mechanics",
  description: "Stepped shaft from the side along +x, with its centre line; the origin is the middle of its left end. at(x) is on the axis at distance x, top(x)/bottom(x) on the surface there, and step(k) is the shoulder where step k starts (0 = left end). Ref length.",
  options: { steps: "[{d: diameter, l: length}, ...] from left to right" },
  anchors: ["leftEnd", "rightEnd", "at(x)", "topAt(x)", "bottomAt(x)", "step(k)"], anchorArgs: { at: "length", topAt: "length", bottomAt: "length", step: "number" }, hooks: ["outline"], frame: "rotate",
  props: (s, ctx) => ({ steps: listProp<unknown>(s, "steps", { min: 1, max: 20 }).map((raw, k) => { const o = objAt(s, `steps[${k}]`, raw, ["d", "l"]); const n = (q: string) => lengthProp(sub1(s, `steps[${k}].${q}`, o[q]), `steps[${k}].${q}`, ctx, { positive: true }); return { d: n("d"), l: n("l") }; }) }),
  draw: (pen, p, ctx) => {
    const xs = [0]; for (const q of p.steps) xs.push(xs[xs.length - 1]! + q.l);
    const L = xs[xs.length - 1]!, up: Pt[] = p.steps.flatMap((q, k) => [[xs[k]!, q.d / 2], [xs[k + 1]!, q.d / 2]] as Pt[]), out = [...up, ...up.map(([x, y]) => [x, -y] as Pt).reverse()];
    pen.fill(out, METAL, EDGE, 1.6).shade("across");
    p.steps.slice(1).forEach((q, k) => { const m = Math.max(q.d, p.steps[k]!.d) / 2; pen.line([xs[k + 1]!, -m], [xs[k + 1]!, m], EDGE, 1.4); });
    centreLine(pen, [-pen.px(10), 0], [L + pen.px(10), 0]);
    const D = (x: number) => { const k = p.steps.findIndex((_, j) => x <= xs[j + 1]! + 1e-12); return k < 0 ? undefined : p.steps[k]!.d; };
    const at = (f: number) => (x: number) => { const d = x < 0 ? undefined : D(x); return d === undefined ? undefined : pen.at(x, f * d / 2); };
    pen.argAnchors.at = at(0); pen.argAnchors.topAt = at(1); pen.argAnchors.bottomAt = at(-1); pen.argAnchors.step = k => xs[k] !== undefined ? pen.at(xs[k]!, 0) : undefined;
    pen.body(out).anchor("leftEnd", 0, 0).anchor("rightEnd", L, 0).anchor("center", L / 2, 0); pen.refs.length = lengthQ(L, ctx);
  },
});
addSample("shaft", (id, c, r) => [{ id, type: "shaft", at: P(c.x - 1.5, c.y), steps: [{ d: 0.5, l: 0.7 }, { d: 0.8, l: between(r, 0.8, 1.1) }, { d: 1.1, l: 0.4 }, { d: 0.6, l: 0.7 }] }]);

// --- cam ------------------------------------------------------------------------------------------------

sketch<{ rb: number; rn: number; e: number; angle: number; follower: "flat" | "roller" | "none"; rr: number; rod: number }>({
  type: "cam", aliases: ["camFollower"], category: "mechanics",
  description: "Disc cam (pear-shaped: a base circle and a nose joined by tangents) turning about the origin, with an upright flat-faced or roller follower resting exactly on it. `angle` is the direction of the nose. The follower's height comes from the exact contact geometry: ref `lift` is its rise above the base-circle position and `maxLift` the total lift.",
  options: { baseRadius: "base-circle radius (default 0.6)", noseRadius: "nose radius (default 0.22)", lift: "total lift (default 0.5)", angle: "nose direction in degrees (default 50)", follower: "flat (default) | roller | none", rollerRadius: "default 0.18", rod: "follower rod length (default 0.9)" },
  anchors: ["pivot", "nose", "contactTop", "followerTop"], frame: "none",
  props: (s, ctx) => { const rb = lengthProp(s, "baseRadius", ctx, { default: 0.6, positive: true }), rn = lengthProp(s, "noseRadius", ctx, { default: 0.22, positive: true }), lift = lengthProp(s, "lift", ctx, { default: 0.5, positive: true }); if (rn > rb) bad(s, `The nose radius of "${s.id}" must not exceed its base radius`); return { rb, rn, e: rb + lift - rn, angle: angleProp(s, "angle", ctx, 50 * DEG), follower: enumProp(s, "follower", ["flat", "roller", "none"] as const, "flat"), rr: lengthProp(s, "rollerRadius", ctx, { default: 0.18, positive: true }), rod: lengthProp(s, "rod", ctx, { default: 0.9, positive: true }) }; },
  draw: (pen, p, ctx) => {
    const n: Pt = [p.e * Math.cos(p.angle), p.e * Math.sin(p.angle)], b = Math.acos((p.rb - p.rn) / p.e);
    const prof: Pt[] = [...ell(0, 0, p.rb, p.rb, p.angle + b, p.angle + 2 * Math.PI - b, 60), ...ell(n[0], n[1], p.rn, p.rn, p.angle - b, p.angle + b, 24)];
    // Flat face: the support height straight up. Roller: where x = 0 leaves the hull of the two circles grown by the roller radius.
    const inHull = (y: number, g: number) => { let lo = 0, hi = 1; const f = (t: number) => Math.hypot(-t * n[0], y - t * n[1]) - (p.rb + (p.rn - p.rb) * t) - g; for (let k = 0; k < 80; k++) { const a = lo + (hi - lo) / 3, c = hi - (hi - lo) / 3; if (f(a) < f(c)) hi = c; else lo = a; } return f((lo + hi) / 2) <= 0; };
    const rollerY = () => { let lo = 0, hi = p.e + p.rb + p.rr; for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if (inHull(m, p.rr)) lo = m; else hi = m; } return lo; };
    pen.fill(prof, METAL, EDGE, 1.6).dot(0, 0, C.ink, 3).circle(0, 0, p.rb * 0.2, "none", EDGE);
    let y = Math.max(p.rb, n[1] + p.rn), lift = y - p.rb;
    const w = Math.max(pen.px(4), p.rb * 0.09);
    if (p.follower === "flat") { const t = p.rb * 0.12, W = Math.max(p.rb, p.e * 1.05); pen.fill([[-W, y], [W, y], [W, y + t], [w, y + t], [w, y + t + p.rod], [-w, y + t + p.rod], [-w, y + t], [-W, y + t]], C.steel, EDGE); pen.anchor("followerTop", 0, y + t + p.rod); }
    else if (p.follower === "roller") { y = rollerY(); lift = y - p.rb - p.rr; pen.fill([[-w, y], [w, y], [w, y + p.rr + p.rod], [-w, y + p.rr + p.rod]], C.steel, EDGE).circle(0, y, p.rr, C.surfaceFill, EDGE).dot(0, y, C.ink, 2); pen.anchor("followerTop", 0, y + p.rr + p.rod); }
    else pen.anchor("followerTop", 0, y);
    pen.anchor("center", 0, 0).anchor("pivot", 0, 0).anchor("nose", n[0] + p.rn * Math.cos(p.angle), n[1] + p.rn * Math.sin(p.angle)).anchor("contactTop", 0, y);
    pen.refs.lift = lengthQ(lift, ctx); pen.refs.maxLift = lengthQ(p.e + p.rn - p.rb, ctx); pen.refs.angle = angleQ(p.angle);
  },
});
addSample("cam", (id, c, r) => [{ id, type: "cam", at: P(c.x, c.y - 0.55), baseRadius: 0.5, lift: 0.4, noseRadius: 0.2, rod: 0.55, angle: pickOf(r, [30, 60, 120]), follower: pickOf(r, ["flat", "roller"] as const) }]);

// --- linkages -----------------------------------------------------------------------------------------------

sketch<{ a: number; b: number; c: number; d: number; th: number; crossed: boolean; names: boolean }>({
  type: "fourBar", aliases: ["fourBarLinkage"], category: "mechanics",
  description: "Four-bar linkage solved exactly: ground O2-O4 (along x, O2 at the origin), crank O2-A at `angle`, coupler A-B and follower O4-B. The open configuration is used unless crossed: true. It fails with the reachable limits if the bars cannot close. Refs: coupler and follower angles, and `grashof` = (shortest + longest) − (sum of the others), ≤ 0 when the crank can turn fully.",
  options: { crank: "length O2-A (default 0.7)", coupler: "length A-B (default 1.8)", follower: "length O4-B (default 1.3)", ground: "length O2-O4 (default 2)", angle: "crank angle in degrees (default 60)", crossed: "the other assembly (default false)", names: "name the joints (default true)" },
  anchors: ["O2", "A", "B", "O4", "couplerPoint(t)"], anchorArgs: { couplerPoint: "number" }, frame: "none",
  props: (s, ctx) => { const L = (k: string, d: number) => lengthProp(s, k, ctx, { default: d, positive: true }); return { a: L("crank", 0.7), b: L("coupler", 1.8), c: L("follower", 1.3), d: L("ground", 2), th: angleProp(s, "angle", ctx, 60 * DEG), crossed: boolProp(s, "crossed"), names: boolProp(s, "names", true) }; },
  draw: (pen, p, ctx, inst) => {
    const A: Pt = [p.a * Math.cos(p.th), p.a * Math.sin(p.th)], O4: Pt = [p.d, 0], dx = O4[0] - A[0], dy = O4[1] - A[1], D = Math.hypot(dx, dy);
    if (D > p.b + p.c + 1e-12 || D < Math.abs(p.b - p.c) - 1e-12) fail("E_CONTRADICTORY", [inst.id], `The bars of "${inst.id}" cannot close at this crank angle: A to O4 is ${D.toFixed(3)}, but coupler and follower span only ${Math.abs(p.b - p.c).toFixed(3)} to ${(p.b + p.c).toFixed(3)}`, { path: propPath(inst.spec, "angle"), suggestion: "Change the crank angle or a bar length." });
    const x = (p.b ** 2 - p.c ** 2 + D * D) / (2 * D), h = Math.sqrt(Math.max(0, p.b ** 2 - x * x)), s = p.crossed ? -1 : 1;
    const B: Pt = [A[0] + (dx * x - s * dy * h) / D, A[1] + (dy * x + s * dx * h) / D];
    const r = Math.max(pen.px(4), Math.min(p.a, p.b, p.c) * 0.07), z = Math.max(pen.px(8), r * 1.8), O2: Pt = [0, 0];
    groundPivot(pen, 0, 0, z); groundPivot(pen, p.d, 0, z);
    link(pen, O4, B, r); link(pen, A, B, r); link(pen, O2, A, r, C.steel);
    for (const q of [O2, A, B, O4]) joint(pen, q, r * 0.55);
    if (p.names) { const n = (q: Pt, t: string, spots: Pt[]) => pen.place(t, spots.map(([dx, dy]) => ({ x: q[0], y: q[1], dx, dy })), { size: 12, color: C.ink }), k = pen.toPx(r) + 10, m = pen.toPx(z) + 15; n(A, "A", [[-k, k * 0.5], [0, k + 2], [k, -k], [k, k]]); n(B, "B", [[k, k * 0.6], [0, k + 2], [-k, k], [k, -k]]); n(O2, mk("O_2"), [[-m, 1], [m, 1], [-m, -6]]); n(O4, mk("O_4"), [[m, 1], [-m, 1], [m, -6]]); }
    pen.anchor("O2", 0, 0).anchor("A", ...A).anchor("B", ...B).anchor("O4", ...O4);
    pen.argAnchors.couplerPoint = t => t >= 0 && t <= 1 ? pen.at(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t) : undefined;
    const all = [p.a, p.b, p.c, p.d].sort((q, w) => q - w);
    pen.refs.angle = angleQ(p.th); pen.refs.couplerAngle = angleQ(Math.atan2(B[1] - A[1], B[0] - A[0])); pen.refs.followerAngle = angleQ(Math.atan2(B[1] - O4[1], B[0] - O4[0])); pen.refs.grashof = lengthQ(all[0]! + all[3]! - all[1]! - all[2]!, ctx);
  },
});
addSample("fourBar", (id, c, r) => [{ id, type: "fourBar", at: P(c.x - 0.9, c.y - 0.5), crank: 0.6, coupler: 1.7, follower: 1.2, ground: 1.8, angle: between(r, 40, 110) }]);

sketch<{ r: number; l: number; th: number; off: number; piston: boolean; names: boolean }>({
  type: "crankSlider", aliases: ["sliderCrank", "crankAndSlider"], category: "mechanics",
  description: "Crank and slider solved exactly: crank O-A turning about the origin at `angle`, connecting rod A-B, and a slider (or a piston in its cylinder) moving along x. Refs: `x` (O to B), `stroke` (2r) and `rodAngle` (rod to the slide axis).",
  options: { crank: "crank radius (default 0.5)", rod: "connecting-rod length (default 1.6)", angle: "crank angle in degrees (default 50)", piston: "draw a piston in a cylinder instead of a slider on a guide (default false)", names: "name the joints O, A, B (default true)" },
  anchors: ["O", "A", "B", "slider"], frame: "rotate",
  props: (s, ctx) => { const r = lengthProp(s, "crank", ctx, { default: 0.5, positive: true }), l = lengthProp(s, "rod", ctx, { default: 1.6, positive: true }); if (l <= r) bad(s, `The rod of "${s.id}" must be longer than its crank`); return { r, l, th: angleProp(s, "angle", ctx, 50 * DEG), off: 0, piston: boolProp(s, "piston"), names: boolProp(s, "names", true) }; },
  draw: (pen, p, ctx) => {
    const A: Pt = [p.r * Math.cos(p.th), p.r * Math.sin(p.th)], phi = Math.asin(A[1] / p.l), B: Pt = [A[0] + p.l * Math.cos(phi), 0], w = Math.max(pen.px(4), p.r * 0.11), sw = p.r * 0.75, sh = p.r * 0.5, lo = p.l - p.r - sw * 0.75, hi = p.l + p.r + sw * 0.75;
    pen.loop(ring(0, 0, p.r), C.guide, 1, true);
    if (p.piston) { const g = sh * 1.25 + pen.px(1.5); pen.poly([[lo, g], [hi, g], [hi, -g], [lo, -g]], EDGE, 2.5); pen.fill(rrect(B[0], 0, sw, 2.5 * sh, pen.px(2)), METAL, EDGE); for (const k of [0.24, 0.36]) pen.line([B[0] + sw * k, -1.25 * sh], [B[0] + sw * k, 1.25 * sh], EDGE, 1); }
    else { const y = -sh / 2 - pen.px(1.5); pen.line([lo, y], [hi, y], C.ink, 1.6); const n = Math.max(4, Math.round(pen.toPx(hi - lo) / 9)); for (let k = 0; k < n; k++) { const x = lo + (hi - lo) * (k + 0.7) / n; pen.line([x, y], [x - pen.px(5), y - pen.px(6)], C.steel, 0.8); } pen.fill(box(B[0], 0, sw, sh), METAL, EDGE); }
    groundPivot(pen, 0, 0, Math.max(pen.px(7), w * 1.7));
    link(pen, A, B, w * 0.8); link(pen, [0, 0], A, w, C.steel);
    for (const q of [[0, 0], A, B] as Pt[]) joint(pen, q, w * 0.5);
    if (p.names) { const k = pen.toPx(w) + 9; const g = A[1] >= 0 ? 1 : -1; pen.place("A", [[-2, g * (k + 3)], [-k - 2, g * k * 0.7], [k + 2, g * k], [-k - 3, 0], [k, -g * k]].map(([dx, dy]) => ({ x: A[0], y: A[1], dx, dy })), { size: 12, color: C.ink }).place("B", (p.piston ? [[0, 1.25 * sh, 0, 14], [0, 1.25 * sh, 8, 14], [0, -1.25 * sh, 0, -14]] : [[0, sh / 2, 0, 10], [0, sh / 2, 10, 10], [0, sh / 2, 0, 16], [sw / 2, 0, 10, 0]]).map(([x, y, dx, dy]) => ({ x: B[0] + x!, y: y!, dx, dy })), { size: 12, color: C.ink }).place("O", [{ x: 0, y: 0, dx: -k - 5, dy: -4 }, { x: 0, y: 0, dx: k + 5, dy: -4 }, { x: 0, y: 0, dy: -k - 14 }, { x: 0, y: -p.r, dy: -10 }], { size: 12, color: C.ink }); }
    pen.anchor("O", 0, 0).anchor("A", ...A).anchor("B", ...B).anchor("slider", B[0] + sw / 2, 0).anchor("center", (B[0] + sw / 2) / 2, 0);
    pen.refs.x = lengthQ(B[0], ctx); pen.refs.stroke = lengthQ(2 * p.r, ctx); pen.refs.rodAngle = angleQ(phi); pen.refs.angle = angleQ(p.th);
  },
});
addSample("crankSlider", (id, c, r) => [{ id, type: "crankSlider", at: P(c.x - 1.05, c.y), crank: 0.5, rod: 1.55, angle: between(r, 35, 140), piston: r() < 0.5 }]);

// --- pendulum ---------------------------------------------------------------------------------------------------

sketch<{ L: number; th: number; r: number; text?: string; Lt?: string; arc: boolean; color: string }>({
  type: "pendulum", aliases: ["simplePendulum"], category: "mechanics",
  description: "Simple pendulum hanging from a hatched ceiling at the origin: string, bob, dashed vertical, the angle mark and the dashed path of the bob. `angle` is measured from the vertical, positive to the right. The bob is its own anchor for force arrows (list the pendulum in their mayTouch).",
  options: { length: "pivot to bob centre (default 1.8)", angle: "degrees from the vertical (default 30)", bob: "bob radius (default 0.13)", text: "angle text (default θ)", lengthText: "text beside the string (default L)", path: "draw the arc of the bob (default true)" },
  anchors: ["pivot", "bob", "rest", "string(t)"], anchorArgs: { string: "number" }, frame: "none",
  props: (s, ctx) => { const th = angleProp(s, "angle", ctx, 30 * DEG); if (Math.abs(th) > 85 * DEG) bad(s, `The angle of "${s.id}" must stay within ±85°`); return { L: lengthProp(s, "length", ctx, { default: 1.8, positive: true }), th, r: lengthProp(s, "bob", ctx, { default: 0.13, positive: true }), text: textProp(s, "text", "θ"), Lt: textProp(s, "lengthText", "L"), arc: boolProp(s, "path", true), color: colorProp(s, "color", MID) }; },
  draw: (pen, p, ctx) => {
    const s = Math.sign(p.th) || 1, B: Pt = [p.L * Math.sin(p.th), -p.L * Math.cos(p.th)], w = Math.max(p.L * 0.22, pen.px(16)), n = 6;
    pen.line([-w, 0], [w, 0], C.ink, 1.8); for (let k = 0; k < n; k++) { const x = -w + 2 * w * (k + 0.3) / n; pen.line([x, 0], [x + pen.px(6), pen.px(6)], C.steel, 0.8); }
    if (p.th !== 0) {
      pen.line([0, 0], [0, -p.L - p.r], C.guide, 1, true);
      const ra = Math.max(p.L * 0.3, pen.px(26));
      pen.poly(ell(0, 0, ra, ra, -Math.PI / 2, -Math.PI / 2 + p.th, 14), C.ink, 1);
      const gap = pen.toPx(ra * Math.abs(p.th)), rt = ra + pen.px(10);
      // The angle name sits in the wedge when it fits there, otherwise on the far side of the vertical.
      if (p.text) { const need = 9 / pen.toPx(1) / Math.max(1e-6, Math.sin(Math.min(Math.PI / 2, Math.abs(p.th) / 2))); if (need < p.L * 0.8 && gap > 0) { const q = Math.max(rt, need); pen.text(q * Math.sin(p.th / 2), -q * Math.cos(p.th / 2), p.text, { size: 12, color: C.ink }); } else pen.text(0, -ra, p.text, { size: 12, color: C.ink, anchor: s > 0 ? "end" : "start", dx: -5 * s }); }
      if (p.arc) pen.poly(ell(0, 0, p.L, p.L, -Math.PI / 2 - Math.abs(p.th), -Math.PI / 2 + Math.abs(p.th), 40), C.guide, 1, true);
    }
    pen.line([0, 0], B, C.ink, 1.4).circle(B[0], B[1], p.r, p.color, EDGE).shade("ball").dot(0, 0, C.ink, 2.4);
    if (p.Lt) pen.place(p.Lt, [0.55, 0.65, 0.45, 0.75].flatMap(t => [12.5, 15].map(d => ({ x: B[0] * t, y: B[1] * t, dx: s * d * Math.cos(p.th), dy: d * Math.abs(Math.sin(p.th)) }))), { size: 12, color: C.ink });
    pen.anchor("pivot", 0, 0).anchor("bob", ...B).anchor("rest", 0, -p.L).anchor("center", B[0] / 2, -p.L / 2).anchor("top", 0, 0);
    pen.argAnchors.string = t => t >= 0 && t <= 1 ? pen.at(B[0] * t, B[1] * t) : undefined;
    pen.refs.angle = angleQ(p.th); pen.refs.length = lengthQ(p.L, ctx); pen.refs.height = lengthQ(p.L * (1 - Math.cos(p.th)), ctx);
    pen.setLabel(B[0] + s * p.r, B[1], s > 0 ? ["right", "below-right", "below", "above-right"] : ["left", "below-left", "below", "above-left"]);
  },
});
addSample("pendulum", (id, c, r) => [{ id, type: "pendulum", at: P(c.x, c.y + 0.95), length: 1.9, angle: pickOf(r, [25, 35, -30]) }]);

// --- figures for problem sketches ---------------------------------------------------------------------------------

sketch<{ kind: "car" | "truck" | "cart"; w: number; dir: 1 | -1; fill: string; text?: string }>({
  type: "vehicle", aliases: ["car", "truck", "cart", "trolley"], category: "mechanics",
  description: "Side view of a car, a truck or a laboratory cart, standing on the line through the origin (the point on the ground midway between the wheels). Anchors: `front` and `rear` at bumper height for force and velocity arrows, `cg` in the body, `wheelFront`/`wheelRear` (contact points on the ground).",
  options: { kind: "car (default) | truck | cart", w: "overall length (default 2.4)", facing: "right (default) | left", fill: "body colour (default bodyFill)", text: "text on the truck's box or the cart" },
  keys: ["kind", "w", "facing", "fill", "text"], anchors: ["front", "rear", "cg", "wheelFront", "wheelRear"], hooks: ["outline"], frame: "none",
  props: (s, ctx) => ({ kind: enumProp(s, "kind", ["car", "truck", "cart"] as const, s.type === "truck" ? "truck" : s.type === "cart" || s.type === "trolley" ? "cart" : "car"), w: lengthProp(s, "w", ctx, { default: 2.4, positive: true }), dir: enumProp(s, "facing", ["right", "left"] as const, "right") === "right" ? 1 : -1, fill: colorProp(s, "fill", C.bodyFill), text: textProp(s, "text") }),
  draw: (pen, p) => {
    const w = p.w, D = p.dir, m = (pts: Pt[]): Pt[] => pts.map(([x, y]) => [D * x * w, y * w] as Pt);
    const wheel = (x: number, r: number) => { pen.circle(D * x * w, r * w, r * w, MID, C.ink); pen.circle(D * x * w, r * w, r * w * 0.5, C.surfaceFill, EDGE); };
    if (p.kind === "car") {
      const body = m([...bez([-0.5, 0.1], [-0.51, 0.18], [-0.49, 0.23], [-0.44, 0.24], 8), ...bez([-0.38, 0.25], [-0.31, 0.36], [-0.25, 0.375], [-0.14, 0.38], 10), ...bez([-0.02, 0.385], [0.07, 0.37], [0.14, 0.29], [0.21, 0.25], 12), ...bez([0.33, 0.235], [0.46, 0.22], [0.5, 0.19], [0.5, 0.1], 10), [0.5, 0.07], [-0.5, 0.07]]);
      pen.fill(body, p.fill, C.body, 1.6).shade("down").body(body);
      pen.fill(m([[-0.33, 0.25], [-0.265, 0.34], [-0.115, 0.35], [-0.115, 0.25]]), C.white, C.body, 1).fill(m([[-0.085, 0.25], [-0.085, 0.35], ...bez([-0.03, 0.35], [0.04, 0.34], [0.09, 0.3], [0.14, 0.25], 8)]), C.white, C.body, 1);
      pen.line(...m([[-0.1, 0.25], [-0.1, 0.09]]) as [Pt, Pt], C.body, 1).line(...m([[-0.07, 0.205], [-0.03, 0.205]]) as [Pt, Pt], C.body, 1.4);
      wheel(-0.29, 0.085); wheel(0.3, 0.085);
      pen.anchor("cg", 0, 0.18 * w).anchor("front", D * 0.5 * w, 0.14 * w).anchor("rear", -D * 0.5 * w, 0.14 * w).anchor("wheelFront", D * 0.3 * w, 0).anchor("wheelRear", -D * 0.29 * w, 0).anchor("top", -D * 0.12 * w, 0.38 * w);
    } else if (p.kind === "truck") {
      const bx = m([[-0.5, 0.12], [0.2, 0.12], [0.2, 0.48], [-0.5, 0.48]]), cab = m([[0.23, 0.09], [0.5, 0.09], [0.5, 0.24], [0.45, 0.26], [0.4, 0.4], [0.23, 0.4]]);
      pen.fill(m([[-0.5, 0.085], [0.24, 0.085], [0.24, 0.12], [-0.5, 0.12]]), MID, EDGE, 1).fill(bx, p.fill, C.body, 1.6).shade("down").fill(cab, p.fill, C.body, 1.6).shade("down").fill(m([[0.32, 0.25], [0.425, 0.25], [0.38, 0.37], [0.32, 0.37]]), C.white, C.body, 1);
      wheel(-0.4, 0.075); wheel(-0.24, 0.075); wheel(0.37, 0.075);
      if (p.text) pen.fit(D * -0.15 * w, 0.3 * w, p.text, bx, 12);
      pen.body(m([[-0.5, 0.085], [0.5, 0.085], [0.5, 0.24], [0.4, 0.4], [0.2, 0.48], [-0.5, 0.48]])).anchor("cg", D * -0.08 * w, 0.26 * w).anchor("front", D * 0.5 * w, 0.17 * w).anchor("rear", -D * 0.5 * w, 0.17 * w).anchor("wheelFront", D * 0.37 * w, 0).anchor("wheelRear", -D * 0.32 * w, 0).anchor("top", -D * 0.15 * w, 0.48 * w);
    } else {
      const b = m([[-0.5, 0.14], [0.5, 0.14], [0.5, 0.42], [-0.5, 0.42]]);
      pen.fill(b, p.fill, C.body, 1.6).shade("down").body(b); wheel(-0.3, 0.08); wheel(0.3, 0.08);
      if (p.text) pen.fit(0, 0.3 * w, p.text, b, 12);
      pen.anchor("cg", 0, 0.28 * w).anchor("front", D * 0.5 * w, 0.28 * w).anchor("rear", -D * 0.5 * w, 0.28 * w).anchor("wheelFront", D * 0.3 * w, 0).anchor("wheelRear", -D * 0.3 * w, 0).anchor("top", 0, 0.42 * w);
    }
    pen.anchor("bottom", 0, 0);
  },
});
addSample("vehicle", (id, c, r) => { const kind = pickOf(r, ["car", "truck", "cart"] as const); return [{ id, type: "vehicle", at: P(c.x, c.y - 0.5), w: kind === "cart" ? 2 : 2.8, kind, facing: pickOf(r, ["right", "left"] as const), ...(kind === "car" ? {} : { text: "m" }) }]; });

sketch<{ h: number; pose: "standing" | "walking" | "pushing" | "sitting"; dir: 1 | -1; color: string }>({
  type: "person", aliases: ["humanFigure"], category: "mechanics",
  description: "Plain silhouette of a person for problem sketches: standing (seen from the front), walking, pushing (leaning forward, both hands ahead) or sitting. The origin is on the ground between the feet (sitting: under the hips, seat at 0.27 of the height). Anchors: `eye`, `hand` (the leading hand), `head`, `cg`, `feet`.",
  options: { h: "standing height (default 1.8)", pose: "standing (default) | walking | pushing | sitting", facing: "right (default) | left", color: "silhouette colour (default mechanismMid)" },
  keys: ["h", "pose", "facing"], anchors: ["head", "eye", "hand", "cg", "feet"], frame: "none",
  props: (s, ctx) => ({ h: lengthProp(s, "h", ctx, { default: 1.8, positive: true }), pose: enumProp(s, "pose", ["standing", "walking", "pushing", "sitting"] as const, "standing"), dir: enumProp(s, "facing", ["right", "left"] as const, "right") === "right" ? 1 : -1, color: colorProp(s, "color", MID) }),
  draw: (pen, p) => {
    const h = p.h, D = p.dir, q = ([x, y]: Pt): Pt => [D * x * h, y * h];
    const limb = (pts: Pt[], r0: number, r1: number) => { for (let k = 1; k < pts.length; k++) { const a = r0 + (r1 - r0) * (k - 1) / (pts.length - 1), b = r0 + (r1 - r0) * k / (pts.length - 1); pen.fill(stadium(q(pts[k - 1]!), q(pts[k]!), a * h, b * h), p.color); } };
    const foot = (x: number, y = 0, up = 0) => pen.fill(stadium(q([x - 0.012, y + 0.018]), q([x + 0.062, y + 0.014 + up]), 0.018 * h, 0.014 * h), p.color);
    const pose = {
      standing: { head: [0, 0.925], neck: [0, 0.83], hip: [0, 0.5], sh: 0.1 },
      walking: { head: [0.02, 0.925], neck: [0.01, 0.82], hip: [0, 0.5], sh: 0 },
      pushing: { head: [0.2, 0.86], neck: [0.14, 0.77], hip: [-0.06, 0.49], sh: 0 },
      sitting: { head: [0.02, 0.7], neck: [0.01, 0.6], hip: [0, 0.31], sh: 0 },
    }[p.pose] as { head: Pt; neck: Pt; hip: Pt; sh: number };
    let hand: Pt;
    if (p.pose === "standing") {
      for (const s of [1, -1]) { limb([[s * 0.092, 0.795], [s * 0.125, 0.62], [s * 0.13, 0.45]], 0.028, 0.02); limb([[s * 0.045, 0.5], [s * 0.05, 0.27], [s * 0.05, 0.03]], 0.043, 0.024); pen.fill(stadium(q([s * 0.05, 0.016]), q([s * 0.075, 0.014]), 0.016 * h, 0.014 * h), p.color); }
      pen.fill(([[-0.115, 0.8], [-0.09, 0.83], [0.09, 0.83], [0.115, 0.8], [0.082, 0.64], [0.088, 0.49], [-0.088, 0.49], [-0.082, 0.64]] as Pt[]).map(q), p.color);
      hand = [0.13, 0.45];
    } else if (p.pose === "walking") {
      limb([[0, 0.51], [0.1, 0.29], [0.15, 0.035]], 0.05, 0.024); foot(0.15, 0, 0.012); limb([[0, 0.51], [-0.03, 0.27], [-0.16, 0.07]], 0.05, 0.024); foot(-0.155, 0.03, -0.028);
      limb([[0.01, 0.79], [-0.075, 0.64], [-0.06, 0.48]], 0.03, 0.02); limb([[0.01, 0.79], [0.07, 0.63], [0.15, 0.52]], 0.03, 0.02); hand = [0.15, 0.52];
      pen.fill(stadium(q([0.01, 0.77]), q([0, 0.53]), 0.062 * h, 0.056 * h), p.color);
    } else if (p.pose === "pushing") {
      limb([[-0.06, 0.49], [0.06, 0.29], [0, 0.035]], 0.052, 0.024); foot(0); limb([[-0.06, 0.49], [-0.16, 0.26], [-0.3, 0.05]], 0.052, 0.024); foot(-0.3, 0.012, -0.012);
      limb([[0.14, 0.74], [0.25, 0.63], [0.38, 0.66]], 0.03, 0.021); limb([[0.14, 0.74], [0.24, 0.57], [0.38, 0.56]], 0.03, 0.021); hand = [0.4, 0.61];
      pen.fill(stadium(q([0.125, 0.735]), q([-0.05, 0.51]), 0.064 * h, 0.056 * h), p.color);
    } else {
      limb([[0, 0.31], [0.24, 0.31], [0.25, 0.035]], 0.05, 0.024); foot(0.25); limb([[0.01, 0.57], [0.05, 0.43], [0.19, 0.39]], 0.03, 0.02); hand = [0.19, 0.39];
      pen.fill(stadium(q([0.005, 0.55]), q([0, 0.325]), 0.062 * h, 0.058 * h), p.color);
    }
    limb([pose.neck, pose.head], 0.024, 0.024);
    const [hx, hy] = q(pose.head); pen.fill(ell(hx, hy, 0.058 * h, 0.07 * h, 0, 2 * Math.PI, 40).slice(0, -1), p.color);
    pen.anchor("head", hx, hy).anchor("eye", hx + D * (p.pose === "standing" ? 0 : 0.055) * h, hy + 0.01 * h).anchor("hand", ...q(hand)).anchor("cg", ...q([(pose.neck[0] + pose.hip[0]) / 2, pose.hip[1] + 0.06])).anchor("feet", 0, 0).anchor("bottom", 0, 0).anchor("top", hx, hy + 0.07 * h);
    pen.setLabel(hx, hy + 0.07 * h, ["above", "above-right", "above-left", "right", "left"]);
  },
});
addSample("person", (id, c, r) => [{ id, type: "person", at: P(c.x - 0.7, c.y - 1.1), h: 2.1, pose: pickOf(r, ["standing", "walking"] as const) }, { id: `${id}_b`, type: "person", at: P(c.x + 0.8, c.y - 1.1), h: 2.1, pose: pickOf(r, ["pushing", "sitting"] as const) }]);

sketch<{ h: number; flame: boolean }>({
  type: "rocket", category: "mechanics",
  description: "Rocket pointing up (rotate to aim it), with fins, nozzle and exhaust flame. The origin is the centre of the body; `nose`, `nozzle` and `exhaust` are on its axis for thrust, weight and velocity arrows.",
  options: { h: "body length, nose to nozzle (default 1.7)", flame: "draw the exhaust (default true)" }, anchors: ["nose", "nozzle", "exhaust"], hooks: ["outline"], frame: "rotate",
  props: (s, ctx) => ({ h: lengthProp(s, "h", ctx, { default: 1.7, positive: true }), flame: boolProp(s, "flame", true) }),
  draw: (pen, p) => {
    const h = p.h, r = h * 0.115, y0 = -h / 2, yb = y0 + h * 0.08, ys = h * 0.22;
    if (p.flame) pen.fill([...bez([r * 0.62, y0], [r * 1.1, y0 - h * 0.1], [r * 0.35, y0 - h * 0.17], [0, y0 - h * 0.3], 12), ...bez([0, y0 - h * 0.3], [-r * 0.35, y0 - h * 0.17], [-r * 1.1, y0 - h * 0.1], [-r * 0.62, y0], 12).slice(1)], C.ray, C.force, 1);
    for (const s of [1, -1]) pen.fill([[s * r, yb + h * 0.24], [s * r * 2.3, yb + h * 0.04], [s * r * 2.3, yb - h * 0.05], [s * r, yb]], C.steel, EDGE);
    pen.fill([[-r * 0.45, yb], [r * 0.45, yb], [r * 0.75, y0], [-r * 0.75, y0]], MID, EDGE, 1);
    const body: Pt[] = [[-r, yb], [r, yb], ...bez([r, ys], [r, ys + h * 0.14], [r * 0.45, h / 2 - h * 0.05], [0, h / 2], 14), ...bez([0, h / 2], [-r * 0.45, h / 2 - h * 0.05], [-r, ys + h * 0.14], [-r, ys], 14).slice(1)];
    pen.fill(body, METAL, EDGE, 1.6).shade("side").line([-r, ys], [r, ys], EDGE, 1).circle(0, h * 0.08, r * 0.45, C.bodyFill, EDGE).body(body);
    pen.anchor("center", 0, 0).anchor("nose", 0, h / 2).anchor("nozzle", 0, y0).anchor("exhaust", 0, p.flame ? y0 - h * 0.3 : y0);
    pen.setLabel(r, h * 0.3, ["right", "left", "above-right"], 1);
  },
});
addSample("rocket", (id, c, r) => [{ id, type: "rocket", at: P(c.x, c.y + 0.25), h: 1.7, rotation: pickOf(r, [0, -30]) }]);

sketch<{ w: number; h: number; tilt: number; l?: string; r?: string }>({
  type: "balance", aliases: ["beamBalance", "scales"], category: "mechanics",
  description: "Two-pan beam balance standing on the origin, level or tilted; the pans always hang level. `leftPan` and `rightPan` are the middle of the pans' upper faces, where weights or terms of an equation stand.",
  options: { w: "distance between the pan centres (default 2.2)", h: "height of the beam pivot (default 1.6)", tilt: "beam angle in degrees, positive lowers the left pan (default 0, at most 20 either way)", leftText: "text under the left pan", rightText: "text under the right pan" },
  anchors: ["pivot", "leftPan", "rightPan"], frame: "none",
  props: (s, ctx) => { const tilt = angleProp(s, "tilt", ctx, 0); if (Math.abs(tilt) > 20 * DEG + 1e-9) bad(s, `The tilt of "${s.id}" must be within ±20°`); return { w: lengthProp(s, "w", ctx, { default: 2.2, positive: true }), h: lengthProp(s, "h", ctx, { default: 1.6, positive: true }), tilt, l: textProp(s, "leftText"), r: textProp(s, "rightText") }; },
  draw: (pen, p) => {
    const a = p.w / 2, H = p.h, t = Math.max(pen.px(3), p.w * 0.018), pw = p.w * 0.17, drop = H * 0.52;
    pen.fill([[-p.w * 0.2, 0], [p.w * 0.2, 0], [p.w * 0.15, H * 0.05], [-p.w * 0.15, H * 0.05]], METAL, EDGE).fill([[-t, H * 0.05], [t, H * 0.05], [t, H], [-t, H]], METAL, EDGE, 1);
    const E = (s: number): Pt => [s * a * Math.cos(p.tilt), H + s * a * Math.sin(p.tilt)];
    for (const [s, txt, nm] of [[-1, p.l, "leftPan"], [1, p.r, "rightPan"]] as const) {
      const [x, y] = E(s), yp = y - drop; for (const q of [1, -1]) pen.line([x, y], [x + q * pw, yp], C.component, 1);
      pen.fill([...ell(x, yp, pw * 1.12, pw * 0.36, Math.PI, 2 * Math.PI, 20)], METAL, EDGE).anchor(nm, x, yp);
      if (txt) pen.text(x, yp - pw * 0.36, txt, { size: 12, color: C.ink, dy: -11 });
    }
    pen.fill(stadium(E(-1), E(1), t), C.steel, EDGE, 1); pen.circle(0, H, t * 1.7, C.white, EDGE); for (const s of [1, -1]) pen.dot(...E(s), C.ink, 2);
    pen.anchor("pivot", 0, H).anchor("bottom", 0, 0).anchor("top", 0, H).anchor("center", 0, H / 2); pen.refs.tilt = { value: p.tilt, dim: ANGLE };
  },
});
addSample("balance", (id, c, r) => [{ id, type: "balance", at: P(c.x, c.y - 0.95), w: 2.2, h: 1.7, tilt: pickOf(r, [0, 10, -10]) }]);

