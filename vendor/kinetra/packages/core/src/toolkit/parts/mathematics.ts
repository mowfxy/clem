/**
 * Mathematics: number lines, triangles solved from sides and angles, regular
 * polygons, the unit circle, sectors, parallel lines with a transversal, Venn
 * diagrams with shaded regions, solids with hidden edges, matrices, fraction
 * models, and statistics (bars, box plots, pie charts, probability trees).
 * Every figure is constructed from its data, so angles, areas and proportions
 * on the page are the real ones; the refs return them for checks.
 */
import { ANGLE, DIMLESS } from "../expr.js";
import { dim } from "../../units.js";
import { fail } from "../errors.js";
import { formatLabelMarkup } from "../text_metrics.js";
import { DEG, P, addSample, angleProp, angleQ, between, boolProp, colorProp, definePart, enumProp, idProp, lengthProp, lengthQ, line, listProp, numProp, pickOf, propPath, px, shape, sizeProp, text, textProp, textPx, v } from "./kit.js";
import type { ElementSpec, PartContext, Prim, Vec2 } from "./kit.js";
import { axesMap, markerPrims } from "./plots.js";
import type { AxesMap } from "./plots.js";
import { C, bad, box, ell, numList, objAt, ring, sketch, sub1 } from "./sketch.js";
import type { Pen, Pt } from "./sketch.js";

const INK: string = C.ink, EDGE: string = C.body, FILL: string = C.bodyFill;
const num = (x: number, d = 4) => String(Number(x.toFixed(d))).replace("-", "−");
const area2 = (a: number, ctx: PartContext) => ({ value: a * ctx.worldUnitSI ** 2, dim: { base: dim({ m: 2 }), angle: 0 } });
const vol3 = (a: number, ctx: PartContext) => ({ value: a * ctx.worldUnitSI ** 3, dim: { base: dim({ m: 3 }), angle: 0 } });
const textMap = (s: ElementSpec, key: string, allowed: string[]): Record<string, string> => { if (s[key] === undefined) return {}; const o = objAt(s, key, s[key], allowed); return Object.fromEntries(Object.entries(o).map(([k, t]) => [k, formatLabelMarkup(String(t), [s.id])])); };

// --- number line ---------------------------------------------------------------------------------------

interface NPoint { x: number; open: boolean; text?: string }
interface NRange { a: number; b: number; ao: boolean; bo: boolean }
sketch<{ min: number; max: number; w: number; step: number; minor: number; pts: NPoint[]; ranges: NRange[]; jumps: { a: number; b: number; t?: string }[]; dec?: number; color: string }>({
  type: "numberLine", category: "mathematics",
  description: "Number line with ticks and numbers, marked points (closed or open), intervals for inequalities (open or closed ends, or running off to an arrow), and curved jumps for addition and subtraction. Origin at the left end of the scale. x(v) is the point at value v. Values may be expressions such as \"1/3\".",
  options: { min: "smallest value", max: "largest value", w: "length between them (default 3.4)", step: "numbered step (default about 10 divisions)", minor: "small divisions per step (default 1)", points: "[2, {x: 3.5, open: true, text: \"b\"}, ...]", intervals: "[{from: -1, to: 3, openFrom: true, openTo: false}, ...]; leave out from or to for an interval without that end", jumps: "[{from: 2, to: 5, text: \"+3\"}, ...]", color: "colour of points and intervals (default force)" },
  keys: ["min", "max", "w", "step", "minor", "points", "intervals", "jumps"], anchors: ["x(v)"], anchorArgs: { x: "number" }, frame: "none",
  props: (s, ctx) => {
    const min = numProp(s, "min", ctx), max = numProp(s, "max", ctx); if (!(max > min)) bad(s, `"max" of "${s.id}" must exceed "min"`);
    const raw = (max - min) / 10, mag = 10 ** Math.floor(Math.log10(raw) + 1e-9), nice = [1, 2, 5, 10].map(q => q * mag).find(q => q >= raw - 1e-9)!;
    const step = numProp(s, "step", ctx, { default: nice }), minor = numProp(s, "minor", ctx, { default: 1, min: 1, max: 20, integer: true }); if (!(step > 0) || (max - min) / step > 60) bad(s, `"step" of "${s.id}" gives too many numbers`);
    const n = (val: unknown, w: string) => { const x = numProp(sub1(s, w, val), w, ctx); if (x < min - 1e-9 || x > max + 1e-9) bad(s, `${w} of "${s.id}" (${x}) lies outside ${min} to ${max}`); return x; };
    const pts = listProp<unknown>(s, "points", { optional: true, max: 30 }).map((q, k) => { if (typeof q !== "object" || q === null) return { x: n(q, `points[${k}]`), open: false }; const o = objAt(s, `points[${k}]`, q, ["x", "open", "text"]); return { x: n(o.x, `points[${k}].x`), open: o.open === true, text: o.text === undefined ? undefined : formatLabelMarkup(String(o.text), [s.id]) }; });
    const ranges = listProp<unknown>(s, "intervals", { optional: true, max: 10 }).map((q, k) => { const o = objAt(s, `intervals[${k}]`, q, ["from", "to", "openFrom", "openTo"]), a = o.from === undefined ? -Infinity : n(o.from, `intervals[${k}].from`), b = o.to === undefined ? Infinity : n(o.to, `intervals[${k}].to`); if (!(b > a)) bad(s, `intervals[${k}] of "${s.id}" must run from a smaller to a larger value`); return { a, b, ao: o.openFrom === true, bo: o.openTo === true }; });
    const jumps = listProp<unknown>(s, "jumps", { optional: true, max: 20 }).map((q, k) => { const o = objAt(s, `jumps[${k}]`, q, ["from", "to", "text"]); return { a: n(o.from, `jumps[${k}].from`), b: n(o.to, `jumps[${k}].to`), t: o.text === undefined ? undefined : formatLabelMarkup(String(o.text), [s.id]) }; });
    return { min, max, w: lengthProp(s, "w", ctx, { default: 3.4, positive: true }), step, minor, pts, ranges, jumps, color: colorProp(s, "color", C.force) };
  },
  draw: (pen, p) => {
    const X = (x: number) => p.w * (x - p.min) / (p.max - p.min), over = pen.px(16);
    pen.line([-over * 0.8, 0], [p.w + over * 0.8, 0], INK, 1.4); pen.head(-over, 0, Math.PI, INK); pen.head(p.w + over, 0, 0, INK);
    const k0 = Math.ceil(p.min / p.step - 1e-9), k1 = Math.floor(p.max / p.step + 1e-9), dec = Math.max(0, -Math.floor(Math.log10(p.step) + 1e-9) + (Number.isInteger(Number((p.step / 10 ** Math.floor(Math.log10(p.step) + 1e-9)).toFixed(6))) ? 0 : 2));
    for (let k = k0; k <= k1; k++) { const x = k * p.step; pen.line([X(x), -pen.px(4)], [X(x), pen.px(4)], INK, 1.2).text(X(x), 0, num(x, dec), { dy: -14 }); }
    if (p.minor > 1) for (let k = k0 * p.minor - p.minor; k <= k1 * p.minor + p.minor; k++) { const x = k * p.step / p.minor; if (k % p.minor === 0 || x < p.min - 1e-9 || x > p.max + 1e-9) continue; pen.line([X(x), -pen.px(2.5)], [X(x), pen.px(2.5)], INK, 0.8); }
    const mark = (x: number, open: boolean) => pen.circle(X(x), 0, pen.px(4), open ? C.white : p.color, p.color);
    for (const r of p.ranges) { const a = r.a === -Infinity ? -over : X(r.a), b = r.b === Infinity ? p.w + over : X(r.b); pen.line([r.a === -Infinity ? a + pen.px(4) : a, 0], [r.b === Infinity ? b - pen.px(4) : b, 0], p.color, 3); if (r.a === -Infinity) pen.head(a, 0, Math.PI, p.color); else mark(r.a, r.ao); if (r.b === Infinity) pen.head(b, 0, 0, p.color); else mark(r.b, r.bo); }
    for (const q of p.pts) mark(q.x, q.open);
    for (const j of p.jumps) { const a = X(j.a), b = X(j.b), h = Math.min(Math.abs(b - a) * 0.5, pen.px(34)) , y0 = pen.px(7), N = 24, arc: Pt[] = Array.from({ length: N + 1 }, (_, k) => { const t = Math.PI * (1 - k / N); return [(a + b) / 2 + (b - a) / 2 * Math.cos(t), y0 + h * Math.sin(t)] as Pt; }); pen.arrow(arc, C.rayAlt, 1.4); if (j.t) pen.text((a + b) / 2, y0 + h, j.t, { dy: 10, color: C.rayAlt }); }
    for (const q of p.pts) if (q.text) pen.place(q.text, [{ x: X(q.x), y: 0, dy: 15 }, { x: X(q.x), y: 0, dy: 20, dx: 8 }, { x: X(q.x), y: 0, dy: 20, dx: -8 }, { x: X(q.x), y: 0, dy: -30 }], { size: 12, color: p.color });
    pen.argAnchors.x = x => x >= p.min - 1e-9 && x <= p.max + 1e-9 ? pen.at(X(x), 0) : undefined; pen.anchor("center", p.w / 2, 0).anchor("left", 0, 0).anchor("right", p.w, 0);
    pen.setLabel(p.w + over, 0, ["right", "above", "below"], 1);
  },
});
addSample("numberLine", (id, c, r) => [{ id, type: "numberLine", at: P(c.x - 1.45, c.y), min: -3, max: 5, w: 2.9, ...pickOf(r, [{ intervals: [{ from: -1, to: 3, openTo: true }] }, { jumps: [{ from: -1, to: 3, text: "+4" }], points: [-1, 3] }, { intervals: [{ from: 2, openFrom: true }] }]) }]);

// --- triangle -----------------------------------------------------------------------------------------------

interface Tri { a: number; b: number; c: number; A: number; B: number; C: number }
/** Solve a triangle from three known parts (sides a, b, c opposite the angles A, B, C, in radians). */
export function solveTriangle(k: Partial<Tri>, err: (m: string) => never): Tri {
  const { a, b, c } = k, S = [a, b, c].filter(x => x !== undefined).length, ang = (x: number, y: number, z: number) => Math.acos(Math.max(-1, Math.min(1, (y * y + z * z - x * x) / (2 * y * z))));
  if (S + [k.A, k.B, k.C].filter(x => x !== undefined).length !== 3 || S === 0) err("give exactly three of a, b, c, A, B, C, at least one of them a side");
  if (S === 3) { if (a! + b! <= c! || a! + c! <= b! || b! + c! <= a!) err("these sides break the triangle inequality"); return { a: a!, b: b!, c: c!, A: ang(a!, b!, c!), B: ang(b!, a!, c!), C: ang(c!, a!, b!) }; }
  if (S === 2) {
    // The included angle, or the side-side-angle case (rejected when ambiguous).
    const inc = c === undefined ? k.C : b === undefined ? k.B : k.A;
    if (inc !== undefined) { const [x, y] = [a, b, c].filter((q): q is number => q !== undefined) as [number, number], z = Math.sqrt(x * x + y * y - 2 * x * y * Math.cos(inc)); return solveTriangle({ a: a ?? z, b: b ?? z, c: c ?? z }, err); }
    const [sk, An] = k.A !== undefined ? ["a", k.A] as const : k.B !== undefined ? ["b", k.B] as const : ["c", k.C!] as const, opp = k[sk], other = (["a", "b", "c"] as const).find(q => q !== sk && k[q] !== undefined)!;
    if (opp === undefined) err("two sides and an angle need the angle between them or opposite one of them");
    const y = k[other]!, sn = y * Math.sin(An) / opp!; if (sn > 1 + 1e-12) err("no triangle has these parts: the side opposite the angle is too short"); if (sn < 1 - 1e-12 && opp! < y) err("two triangles fit these parts (the ambiguous case); give the third side or another angle");
    const O = Math.asin(Math.min(1, sn)), T = Math.PI - An - O, third = opp! * Math.sin(T) / Math.sin(An), m = { a, b, c }; for (const q of ["a", "b", "c"] as const) if (m[q] === undefined) m[q] = third; return solveTriangle(m, err);
  }
  const A = k.A ?? Math.PI - k.B! - k.C!, B = k.B ?? Math.PI - k.A! - k.C!, G = Math.PI - A - B; if (A <= 0 || B <= 0 || G <= 1e-9) err("the angles add up to 180° or more");
  const d = a !== undefined ? a / Math.sin(A) : b !== undefined ? b / Math.sin(B) : c! / Math.sin(G); return { a: d * Math.sin(A), b: d * Math.sin(B), c: d * Math.sin(G), A, B, C: G };
}
const SIDES3 = ["a", "b", "c"] as const, ANG3 = ["A", "B", "C"] as const;
sketch<{ t: Tri; names: string[]; sides: Record<string, string>; angles: Record<string, string>; ticks: Record<string, number>; marks: boolean; alt: boolean; fill: string }>({
  type: "triangle", aliases: ["rightTriangle"], category: "mathematics",
  description: "Triangle solved from any three parts: sides a, b, c (opposite A, B, C) and angles A, B, C, e.g. SSS, SAS, ASA or a right triangle {c: 5, a: 3, C: 90}. A is at the origin, B at distance c along +x, C above; rotate as needed. Right angles get a square automatically, other angles an arc where you name them, and sides take texts and equal-length ticks. Anchors: A, B, C, midAB, midBC, midCA, centroid, foot (of the altitude from C). Refs: a, b, c, A, B, C (angles), area, height.",
  options: { a: "side BC", b: "side CA", c: "side AB", A: "angle at A, degrees", B: "angle at B, degrees", C: "angle at C, degrees", names: "vertex names (default [\"A\", \"B\", \"C\"]; [] for none)", sideText: "{a: \"3\", b: \"4\", c: \"5\"}", angleText: "{A: \"θ\", ...}; an entry also draws the arc", ticks: "{a: 1, b: 1}: equal-length marks", altitude: "draw the dashed altitude from C (default false)", rightMarks: "square at right angles (default true)", fill: "palette colour (default none)" },
  anchors: ["A", "B", "C", "midAB", "midBC", "midCA", "centroid", "foot"], hooks: ["outline"], frame: "rotate",
  props: (s, ctx) => {
    const k: Partial<Tri> = {}; for (const q of SIDES3) if (s[q] !== undefined) k[q] = lengthProp(s, q, ctx, { positive: true }); for (const q of ANG3) if (s[q] !== undefined) { k[q] = angleProp(s, q, ctx); if (!(k[q]! > 0 && k[q]! < Math.PI)) bad(s, `Angle ${q} of "${s.id}" must lie between 0 and 180 degrees`); }
    const t = solveTriangle(k, m => fail("E_INVALID_VALUE", [s.id], `Triangle "${s.id}": ${m}`, { path: propPath(s, "a"), measured: { given: Object.keys(k) } }));
    const tk = s.ticks === undefined ? {} : Object.fromEntries(Object.entries(objAt(s, "ticks", s.ticks, [...SIDES3])).map(([q, n]) => [q, numProp(sub1(s, `ticks.${q}`, n), `ticks.${q}`, ctx, { min: 1, max: 4, integer: true })]));
    const names = s.names === undefined ? ["A", "B", "C"] : listProp<unknown>(s, "names", { max: 3 }).map(q => formatLabelMarkup(String(q), [s.id]));
    return { t, names, sides: textMap(s, "sideText", [...SIDES3]), angles: textMap(s, "angleText", [...ANG3]), ticks: tk, marks: boolProp(s, "rightMarks", true), alt: boolProp(s, "altitude"), fill: colorProp(s, "fill", "none") };
  },
  draw: (pen, p, ctx) => {
    const { t } = p, V: Record<string, Pt> = { A: [0, 0], B: [t.c, 0], C: [t.b * Math.cos(t.A), t.b * Math.sin(t.A)] }, tri = [V.A!, V.B!, V.C!], g: Pt = [(V.B![0] + V.C![0]) / 3, V.C![1] / 3];
    if (p.fill !== "none") pen.fill(tri, p.fill);
    pen.loop(tri, INK, 1.8).body(tri);
    if (p.alt) { pen.line(V.C!, [V.C![0], 0], C.component, 1.2, true); const q = pen.px(8), s = V.C![0] > t.c / 2 ? -1 : 1; pen.poly([[V.C![0] + s * q, 0], [V.C![0] + s * q, q], [V.C![0], q]], C.component, 1); if (V.C![0] < 0 || V.C![0] > t.c) pen.line([V.C![0] < 0 ? 0 : t.c, 0], [V.C![0], 0], C.component, 1, true); }
    const E: [string, string, string][] = [["a", "B", "C"], ["b", "C", "A"], ["c", "A", "B"]], nx: Record<string, [string, string]> = { A: ["B", "C"], B: ["C", "A"], C: ["A", "B"] };
    const minSide = Math.min(t.a, t.b, t.c);
    for (const n of ANG3) {
      const o = V[n]!, [u] = nx[n]!, a0 = Math.atan2(V[u]![1] - o[1], V[u]![0] - o[0]), a = t[n], right = Math.abs(a - Math.PI / 2) < 1e-9;
      if (right && p.marks) { const q = Math.min(pen.px(11), minSide * 0.25), d0: Pt = [Math.cos(a0) * q, Math.sin(a0) * q], d1: Pt = [-d0[1], d0[0]]; pen.poly([[o[0] + d0[0], o[1] + d0[1]], [o[0] + d0[0] + d1[0], o[1] + d0[1] + d1[1]], [o[0] + d1[0], o[1] + d1[1]]], INK, 1.2); }
      else if (p.angles[n]) pen.poly(ell(o[0], o[1], Math.min(pen.px(18), minSide * 0.35), Math.min(pen.px(18), minSide * 0.35), a0, a0 + a, 16), INK, 1.2);
    }
    for (const [q, u, w] of E) { const m = p.ticks[q]; if (!m) continue; const a = V[u]!, b = V[w]!, L = Math.hypot(b[0] - a[0], b[1] - a[1]), d: Pt = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], z = pen.px(5), sp = pen.px(4); for (let k = 0; k < m; k++) { const o = (k - (m - 1) / 2) * sp, c: Pt = [(a[0] + b[0]) / 2 + d[0] * o, (a[1] + b[1]) / 2 + d[1] * o]; pen.line([c[0] - d[1] * z, c[1] + d[0] * z], [c[0] + d[1] * z, c[1] - d[0] * z], INK, 1.4); } }
    // Texts last, each at the first clear spot: names outside the corners, sides outside their edges, angles inside.
    const R = pen.f.rot, rotd = (x: number, y: number): Pt => [x * Math.cos(R) - y * Math.sin(R), x * Math.sin(R) + y * Math.cos(R)];
    ANG3.forEach((n, k) => { if (!p.names[k]) return; const o = V[n]!, d = rotd(o[0] - g[0], o[1] - g[1]), L = Math.hypot(...d); pen.place(p.names[k]!, [11, 13, 16].map(q => ({ x: o[0], y: o[1], dx: d[0] / L * q, dy: d[1] / L * q })), { size: 12, color: INK }); });
    for (const [q, u, w] of E) { const s = p.sides[q]; if (!s) continue; const a = V[u]!, b = V[w]!, n = rotd(b[1] - a[1], a[0] - b[0]), L = Math.hypot(...n), tw = textPx(s, 12), d = 5 + Math.abs(n[0] / L) * tw.w / 2 + Math.abs(n[1] / L) * tw.h / 2; pen.place(s, [0.5, 0.42, 0.58].flatMap(f => [d, d + 4].map(e => ({ x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f, dx: n[0] / L * e, dy: n[1] / L * e }))), { size: 12, color: INK }); }
    for (const n of ANG3) { const s = p.angles[n]; if (!s) continue; const o = V[n]!, u = nx[n]![0], a0 = Math.atan2(V[u]![1] - o[1], V[u]![0] - o[0]) + t[n] / 2 + R; pen.place(s, [28, 32, 37, 43, 50, 60, 72].map(e => ({ x: o[0], y: o[1], dx: Math.cos(a0) * e, dy: Math.sin(a0) * e })), { size: 12, color: INK }); }
    const mid = (x: string, y: string): Pt => [(V[x]![0] + V[y]![0]) / 2, (V[x]![1] + V[y]![1]) / 2];
    pen.anchor("A", ...V.A!).anchor("B", ...V.B!).anchor("C", ...V.C!).anchor("midAB", ...mid("A", "B")).anchor("midBC", ...mid("B", "C")).anchor("midCA", ...mid("C", "A")).anchor("centroid", ...g).anchor("center", ...g).anchor("foot", V.C![0], 0);
    for (const q of SIDES3) pen.refs[q] = lengthQ(t[q], ctx); for (const q of ANG3) pen.refs[q] = angleQ(t[q]); pen.refs.area = area2(t.b * t.c * Math.sin(t.A) / 2, ctx); pen.refs.height = lengthQ(V.C![1], ctx);
    p.alt || Object.keys(p.angles).length ? pen.setLabel(...V.C!, ["above", "above-right", "above-left", "right", "left"], p.names[2] ? 14 : 0) : pen.setLabel(...g, ["center", "above", "below", "right", "left"]);
  },
});
addSample("triangle", (id, c, r) => [{ id, type: "triangle", at: P(c.x - 1.1, c.y - 0.8), ...pickOf(r, [{ c: 2.4, a: 1.8, B: 90, sideText: { a: "3", c: "4", b: "5" }, angleText: { A: "θ" } }, { c: 2.2, A: 60, B: 60, ticks: { a: 1, b: 1, c: 1 }, angleText: { A: "60°" } }, { a: 2, b: 1.8, c: 2.4, sideText: { a: "a", b: "b", c: "c" }, altitude: true }]) }]);

sketch<{ n: number; R: number; names: boolean; apo: boolean; rad: boolean; ang?: string; st?: string; fill: string }>({
  type: "regularPolygon", aliases: ["nGon", "hexagon", "pentagon"], category: "mathematics",
  description: "Regular polygon centred on the origin with circumradius R, one side at the bottom. Optional vertex names (A, B, … anticlockwise from the lower right), apothem, radius lines and an interior-angle mark. vertex(k) and edge(k) (middle of the side after vertex k) are anchors. Refs: side, apothem, area, interior (angle), central (angle).",
  options: { n: "number of sides, 3-20 (default 5; hexagon 6)", R: "circumradius (default 1.1)", names: "name the vertices (default false)", apothem: "dashed apothem with its right angle (default false)", radii: "lines from the centre to two neighbouring vertices (default false)", angleText: "text of the interior angle marked at vertex 1", sideText: "text at the bottom side", fill: "palette colour (default none)" },
  anchors: ["vertex(k)", "edge(k)"], anchorArgs: { vertex: "number", edge: "number" }, hooks: ["outline"], frame: "rotate",
  props: (s, ctx) => ({ n: numProp(s, "n", ctx, { default: s.type === "hexagon" ? 6 : 5, min: 3, max: 20, integer: true }), R: lengthProp(s, "R", ctx, { default: 1.1, positive: true }), names: boolProp(s, "names"), apo: boolProp(s, "apothem"), rad: boolProp(s, "radii"), ang: textProp(s, "angleText"), st: textProp(s, "sideText"), fill: colorProp(s, "fill", "none") }),
  draw: (pen, p, ctx) => {
    const c = 2 * Math.PI / p.n, a0 = -Math.PI / 2 + c / 2, V = Array.from({ length: p.n }, (_, k) => [p.R * Math.cos(a0 + k * c), p.R * Math.sin(a0 + k * c)] as Pt), ap = p.R * Math.cos(c / 2), side = 2 * p.R * Math.sin(c / 2), int = Math.PI - c;
    if (p.fill !== "none") pen.fill(V, p.fill);
    pen.loop(V, INK, 1.8).body(V);
    if (p.rad) pen.line([0, 0], V[0]!, C.component, 1.2).line([0, 0], V[p.n - 1]!, C.component, 1.2);
    if (p.apo) { const q = pen.px(8); pen.line([0, 0], [0, -ap], C.ray, 1.2, true).poly([[q, -ap], [q, -ap + q], [0, -ap + q]], C.ray, 1); }
    if (p.rad || p.apo) pen.dot(0, 0, INK, 2.4);
    const R = pen.f.rot, sp = (o: Pt, a: number, ds: number[]) => ds.map(e => ({ x: o[0], y: o[1], dx: Math.cos(a + R) * e, dy: Math.sin(a + R) * e }));
    if (p.ang) { const o = V[1]!, th = a0 + c + Math.PI; pen.poly(ell(o[0], o[1], pen.px(16), pen.px(16), th - int / 2, th + int / 2, 16), INK, 1.2); pen.place(p.ang, sp(o, th, [30, 34, 40]), { size: 12, color: INK }); }
    if (p.names) V.forEach((q, k) => pen.place(String.fromCharCode(65 + k), sp(q, a0 + k * c, [11, 14]), { size: 12, color: INK }));
    if (p.st) pen.place(p.st, sp([0, -ap], -Math.PI / 2, [12, 16]), { size: 12, color: INK });
    pen.anchor("center", 0, 0); pen.argAnchors.vertex = k => V[k] ? pen.w(V[k]!) : undefined; pen.argAnchors.edge = k => V[k] ? pen.at((V[k]![0] + V[(k + 1) % p.n]![0]) / 2, (V[k]![1] + V[(k + 1) % p.n]![1]) / 2) : undefined;
    pen.refs.side = lengthQ(side, ctx); pen.refs.apothem = lengthQ(ap, ctx); pen.refs.area = area2(p.n * side * ap / 2, ctx); pen.refs.interior = angleQ(int); pen.refs.central = angleQ(c); pen.refs.n = { value: p.n, dim: DIMLESS };
    p.apo || p.rad ? pen.setLabel(0, p.R, ["above", "above-right", "right", "above-left", "left"], p.names ? 14 : 0) : pen.setLabel(0, 0, ["center", "above"]);
  },
});
addSample("regularPolygon", (id, c, r) => [{ id, type: "regularPolygon", at: P(c.x, c.y), n: pickOf(r, [5, 6, 8]), R: 1.05, names: r() < 0.6, apothem: r() < 0.5, fill: "surfaceFill" }]);

// --- circles ---------------------------------------------------------------------------------------------------

sketch<{ r: number; th: number; names: boolean; special: boolean; tan: boolean }>({
  type: "unitCircle", category: "mathematics",
  description: "Unit circle with axes, a radius at `angle`, its point P, the angle arc, and the cosine (horizontal, red) and sine (vertical, blue) of the angle as coloured segments. Origin at the centre. Refs: cos, sin, tan, angle. on(angle) is a point on the circle.",
  options: { r: "drawn radius (default 1.1)", angle: "degrees (default 50)", names: "write θ, cos θ, sin θ (default true)", specialAngles: "dots at the multiples of 30° and 45° (default false)", tangent: "also draw tan θ on the line x = 1 (first quadrant only, default false)" },
  anchors: ["P", "foot", "on(angle)"], anchorArgs: { on: "angle" }, hooks: ["radius"], frame: "none",
  props: (s, ctx) => { const th = angleProp(s, "angle", ctx, 50 * DEG), tan = boolProp(s, "tangent"); if (tan && !(th > 0 && th < 65 * DEG)) bad(s, `The tangent of "${s.id}" is drawn only for angles between 0 and 65 degrees`); return { r: lengthProp(s, "r", ctx, { default: 1.1, positive: true }), th, names: boolProp(s, "names", true), special: boolProp(s, "specialAngles"), tan }; },
  draw: (pen, p) => {
    const r = p.r, c = Math.cos(p.th), s = Math.sin(p.th), e = pen.px(16), Q: Pt = [r * c, r * s], a = ((p.th % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    pen.arrow([[-r - e, 0], [r + e, 0]], C.axis, 1).arrow([[0, -r - e], [0, r + e]], C.axis, 1).loop(ring(0, 0, r), INK, 1.6);
    if (p.special) for (let k = 0; k < 24; k++) if (k % 2 === 0 || k % 3 === 0) pen.dot(r * Math.cos(k * 15 * DEG), r * Math.sin(k * 15 * DEG), C.component, 2);
    if (Math.abs(c) > 1e-9) pen.line([0, 0], [Q[0], 0], C.force, 2.5); if (Math.abs(s) > 1e-9) pen.line([Q[0], 0], Q, C.rayAlt, 2.5);
    pen.line([0, 0], Q, INK, 1.6); if (p.tan) { pen.line([r, 0], [r, r * s / c], C.normal, 2.5).line(Q, [r, r * s / c], C.guide, 1, true); }
    const ra = a > Math.PI ? Math.min(r * 0.2, pen.px(9)) : Math.min(r * 0.26, pen.px(20)); if (a > 0.02) pen.poly(ell(0, 0, ra, ra, 0, a), INK, 1.2);
    pen.dot(...Q, INK, 3).anchor("center", 0, 0).anchor("P", ...Q).anchor("foot", Q[0], 0); pen.radius = r; pen.argAnchors.on = t => pen.at(r * Math.cos(t), r * Math.sin(t));
    if (p.names) {
      const o = (q: number) => ({ x: 0, y: 0, dx: Math.cos(a / 2) * q, dy: Math.sin(a / 2) * q }), R = pen.toPx(ra);
      pen.place("P", [12, 15, 18, 22].flatMap(q => [0, 0.5, -0.5, 0.75, 1, -1, 1.6, -1.6].map(d => ({ x: Q[0], y: Q[1], dx: Math.cos(p.th + d) * q, dy: Math.sin(p.th + d) * q }))), { size: 12, color: INK });
      pen.place("θ", [...[R + 8, R + 11, R + 15, R + 20].map(o), ...[R + 10, R + 14, R + 18].flatMap(q => [0.6, -0.6, 1.1, -1.1].map(d => ({ x: 0, y: 0, dx: Math.cos(a / 2 + d) * q, dy: Math.sin(a / 2 + d) * q })))], { size: 12, color: INK });
      if (Math.abs(c) * pen.toPx(r) > 14) pen.place("cos θ", [s >= 0 ? -10 : 10, s >= 0 ? -13 : 13].flatMap(dy => [...[0.5, 0.6, 0.4, 0.7, 0.8, 0.9].map(f => ({ x: Q[0] * f, y: 0, dy })), { x: 0, y: 0, dy, dx: c >= 0 ? 4 : -4, anchor: c >= 0 ? "start" as const : "end" as const }]), { color: C.force });
      if (Math.abs(s) * pen.toPx(r) > 14) pen.place("sin θ", [0.5, 0.4, 0.3, 0.6].flatMap(f => (c >= 0 ? [1, -1] : [-1, 1]).map(d => ({ x: Q[0], y: Q[1] * f, dx: d * 6, anchor: d > 0 ? "start" as const : "end" as const }))).concat([0.5, 0.4, 0.6, 0.3].map(f => ({ x: Math.sign(c || 1) * r * Math.sqrt(1 - (f * s) ** 2), y: Q[1] * f, dx: c >= 0 ? 5 : -5, anchor: c >= 0 ? "start" as const : "end" as const }))), { color: C.rayAlt });
      if (p.tan) pen.place("tan θ", [0.4, 0.5, 0.3].map(f => ({ x: r, y: r * s / c * f, dx: 6, anchor: "start" as const })), { color: C.normal });
    }
    pen.refs.cos = { value: c, dim: DIMLESS }; pen.refs.sin = { value: s, dim: DIMLESS }; if (Math.abs(c) > 1e-12) pen.refs.tan = { value: s / c, dim: DIMLESS }; pen.refs.angle = angleQ(p.th);
    pen.setLabel(-r * Math.SQRT1_2, r * Math.SQRT1_2, ["above-left", "above", "left"], 1);
  },
});
addSample("unitCircle", (id, c, r) => [{ id, type: "unitCircle", at: P(c.x, c.y), r: 1.05, angle: pickOf(r, [40, 50, 140, 320]) }]);

sketch<{ r: number; ri: number; a0: number; a1: number; seg: boolean; whole: boolean; fill: string; text?: string; rt?: string }>({
  type: "sector", aliases: ["circularSector", "circularSegment"], category: "mathematics",
  description: "Shaded sector, segment or annular sector of a circle centred on the origin, from angle `from` anticlockwise to `to`, with the rest of the circle as a thin outline, the central angle's text and a radius text. Refs: angle, arc (length), area, chord.",
  options: { r: "radius (default 1.1)", from: "start angle, degrees (default 20)", to: "end angle, degrees (default 110)", kind: "sector (default) | segment (cut off by the chord)", inner: "inner radius for an annular sector (default 0)", circle: "outline of the whole circle (default true)", text: "text at the central angle, e.g. θ", radiusText: "text beside the first radius, e.g. r", fill: "palette colour (default bodyFill)" },
  anchors: ["start", "end", "arcMid", "chordMid", "on(angle)"], anchorArgs: { on: "angle" }, hooks: ["radius"], frame: "none",
  props: (s, ctx) => { const r = lengthProp(s, "r", ctx, { default: 1.1, positive: true }), a0 = angleProp(s, "from", ctx, 20 * DEG), a1 = angleProp(s, "to", ctx, 110 * DEG), ri = lengthProp(s, "inner", ctx, { default: 0, min: 0 }), seg = enumProp(s, "kind", ["sector", "segment"] as const, s.type === "circularSegment" ? "segment" : "sector") === "segment"; if (!(a1 > a0) || a1 - a0 > 2 * Math.PI) bad(s, `"to" of "${s.id}" must exceed "from" by at most 360 degrees`); if (ri >= r) bad(s, `"inner" of "${s.id}" must be smaller than r`); return { r, ri, a0, a1, seg, whole: boolProp(s, "circle", true), fill: colorProp(s, "fill", FILL), text: textProp(s, "text"), rt: textProp(s, "radiusText") }; },
  draw: (pen, p, ctx) => {
    const { r, ri, a0, a1 } = p, th = a1 - a0, at = (a: number, q = r): Pt => [q * Math.cos(a), q * Math.sin(a)], arc = ell(0, 0, r, r, a0, a1);
    if (p.whole) pen.loop(ring(0, 0, r), C.component, 1);
    const reg: Pt[] = p.seg ? arc : ri > 0 ? [...arc, ...ell(0, 0, ri, ri, a1, a0)] : [...arc, [0, 0]];
    pen.fill(reg, p.fill, EDGE, 1.6); if (p.seg) pen.line([0, 0], at(a0), C.component, 1, true).line([0, 0], at(a1), C.component, 1, true);
    pen.dot(0, 0, INK, 2.4);
    const ra = Math.min(r * 0.28, pen.px(16)); if (p.text && ri < ra) pen.poly(ell(0, 0, ra, ra, a0, a1), INK, 1.2);
    if (p.text) pen.place(p.text, [10, 11.5, 13, 15, 17, 20, 24, 28, 33].map(q => ({ x: 0, y: 0, dx: Math.cos((a0 + a1) / 2) * (pen.toPx(ra) + q), dy: Math.sin((a0 + a1) / 2) * (pen.toPx(ra) + q) })), { size: 12, color: INK });
    if (p.rt) pen.place(p.rt, [0.55, 0.65].flatMap(f => [-11, 11, -14].map(q => ({ x: at(a0, r * f)[0], y: at(a0, r * f)[1], dx: -Math.sin(a0) * q, dy: Math.cos(a0) * q }))), { size: 12, color: INK });
    pen.radius = r; pen.anchor("center", 0, 0).anchor("start", ...at(a0)).anchor("end", ...at(a1)).anchor("arcMid", ...at((a0 + a1) / 2)).anchor("chordMid", ...at((a0 + a1) / 2, r * Math.cos(th / 2))); pen.argAnchors.on = t => pen.at(...at(t));
    pen.refs.angle = angleQ(th); pen.refs.arc = lengthQ(r * th, ctx); pen.refs.chord = lengthQ(2 * r * Math.sin(th / 2), ctx); pen.refs.area = area2(p.seg ? r * r * (th - Math.sin(th)) / 2 : (r * r - ri * ri) * th / 2, ctx);
    pen.setLabel(...at((a0 + a1) / 2), ["above", "right", "left", "below", "above-right", "above-left"], 1);
  },
});
addSample("sector", (id, c, r) => [{ id, type: "sector", at: P(c.x, c.y), r: 1.15, from: 20, to: pickOf(r, [100, 135]), text: "θ", radiusText: "r", kind: pickOf(r, ["sector", "segment"] as const) }]);

sketch<{ w: number; gap: number; th: number; nums: boolean; names: string[]; on: Set<number> }>({
  type: "parallelLines", aliases: ["transversal"], category: "mathematics",
  description: "Two parallel lines cut by a transversal, with the parallel marks and the eight angles numbered 1-8 (1-4 at the upper crossing, 5-8 at the lower one; each group runs upper left, upper right, lower left, lower right). So 1 and 5 correspond, 3 and 6 are alternate interior angles. Origin midway between the crossings. angle(k) is the place of number k.",
  options: { w: "length of the lines (default 3)", gap: "distance between the lines (default 1)", angle: "transversal angle to the lines, degrees, 30-150 (default 60)", numbers: "write the numbers (default true)", highlight: "angle numbers to mark in colour, e.g. [3, 6]", names: "names of the two lines and the transversal, e.g. [\"l\", \"m\", \"t\"]" },
  anchors: ["upper", "lower", "angle(k)"], anchorArgs: { angle: "number" }, frame: "rotate",
  props: (s, ctx) => { const th = angleProp(s, "angle", ctx, 60 * DEG); if (th < 30 * DEG - 1e-9 || th > 150 * DEG + 1e-9) bad(s, `The transversal of "${s.id}" must make 30-150 degrees with the lines`); const on = numList(s, "highlight", ctx, { min: 0, max: 8, def: [], lo: 1, hi: 8, integer: true }); return { w: lengthProp(s, "w", ctx, { default: 3, positive: true }), gap: lengthProp(s, "gap", ctx, { default: 1, positive: true }), th, nums: boolProp(s, "numbers", true), names: s.names === undefined ? [] : listProp<unknown>(s, "names", { max: 3 }).map(q => formatLabelMarkup(String(q), [s.id])), on: new Set(on) }; },
  draw: (pen, p) => {
    const g = p.gap / 2, x = g / Math.tan(p.th), a = p.w / 2, ext = Math.min(p.gap * 0.55, pen.px(44)), U: Pt = [x, g], Lw: Pt = [-x, -g], e: Pt = [ext / Math.tan(p.th), ext], q: Record<number, Pt> = {};
    if (Math.abs(x) + Math.abs(e[0]) > a) bad({ id: "parallelLines" }, "The lines are too short for this transversal", "Increase w or reduce gap.");
    const lab = (o: Pt, k: number) => { const mid = [(p.th + Math.PI) / 2, p.th / 2, (p.th + 2 * Math.PI) / 2, (p.th + Math.PI) / 2 + Math.PI]; [0, 1, 2, 3].forEach(j => { const r = pen.px(17 / Math.sqrt(Math.max(0.35, Math.sin(j === 1 || j === 2 ? p.th / 2 : (Math.PI - p.th) / 2)))); q[k + j] = [o[0] + r * Math.cos(mid[j]!), o[1] + r * Math.sin(mid[j]!)]; const sp: [number, number][] = [[p.th, Math.PI], [0, p.th], [Math.PI, Math.PI + p.th], [Math.PI + p.th, 2 * Math.PI]]; if (p.on.has(k + j)) pen.poly(ell(o[0], o[1], r + pen.px(11), r + pen.px(11), ...sp[j]!), C.force, 1.8); }); };
    lab(U, 1); lab(Lw, 5);
    for (const y of [g, -g]) { pen.line([-a, y], [a, y], INK, 1.6); const z = pen.px(5), m = a * 0.72; pen.poly([[m - z, y + z], [m, y], [m - z, y - z]], INK, 1.6); }
    pen.line([Lw[0] - e[0], Lw[1] - e[1]], [U[0] + e[0], U[1] + e[1]], C.ray, 1.6);
    if (p.nums) for (const [k, o] of Object.entries(q)) pen.text(...o, k, { color: p.on.has(Number(k)) ? C.force : INK });
    if (p.names[0]) pen.text(-a, g, p.names[0], { size: 12, color: INK, anchor: "end", dx: -5 }); if (p.names[1]) pen.text(-a, -g, p.names[1], { size: 12, color: INK, anchor: "end", dx: -5 }); if (p.names[2]) pen.place(p.names[2], [[12, -2], [-12, -2], [14, 0], [0, 12]].map(([dx, dy]) => ({ x: U[0] + e[0], y: U[1] + e[1], dx, dy })), { size: 12, color: C.ray });
    pen.anchor("center", 0, 0).anchor("upper", ...U).anchor("lower", ...Lw); pen.argAnchors.angle = k => q[k] ? pen.w(q[k]!) : undefined; pen.refs.angle = { value: p.th, dim: ANGLE };
  },
});
addSample("parallelLines", (id, c, r) => [{ id, type: "parallelLines", at: P(c.x, c.y), w: 3.2, gap: 1.2, angle: pickOf(r, [60, 70, 115]), names: ["l", "m", "t"], highlight: pickOf(r, [[3, 6], [1, 5]]) }]);

// --- Venn diagrams ---------------------------------------------------------------------------------------------------

const REGIONS = ["A", "B", "C", "AB", "AC", "BC", "ABC", "outside"];
sketch<{ three: boolean; r: number; names: string[]; shade: string[]; texts: Record<string, string>; universe: boolean }>({
  type: "vennDiagram", aliases: ["setRegions"], category: "mathematics",
  description: "Venn diagram of two or three sets in a universe rectangle, centred on the origin, with any regions shaded. Regions are named by the sets they lie in and in no other: \"A\" is A only, \"AB\" is A and B but not C, \"ABC\" all three, \"outside\" none. So A ∪ B is shade [\"A\", \"B\", \"AB\"], and A ∩ B in a two-set diagram is [\"AB\"]. The regions are anchors of the same names.",
  options: { sets: "2 (default) or 3", names: "set names (default [\"A\", \"B\", \"C\"])", shade: "list of regions to shade", texts: "{A: \"12\", AB: \"5\", outside: \"3\", ...}: counts or elements per region", r: "radius of the sets (default 0.75)", universe: "draw the universe rectangle (default true)" },
  anchors: REGIONS, hooks: ["outline"], frame: "none",
  props: (s, ctx) => { const three = numProp(s, "sets", ctx, { default: 2, min: 2, max: 3, integer: true }) === 3, ok = three ? REGIONS : ["A", "B", "AB", "outside"], shade = listProp<unknown>(s, "shade", { optional: true, max: 8 }).map(String); for (const q of shade) if (!ok.includes(q)) bad(s, `Region "${q}" is not in the ${three ? 3 : 2}-set diagram "${s.id}"`, `Regions: ${ok.join(", ")}.`); const names = s.names === undefined ? ["A", "B", "C"] : listProp<unknown>(s, "names", { min: three ? 3 : 2, max: 3 }).map(q => formatLabelMarkup(String(q), [s.id])); return { three, r: lengthProp(s, "r", ctx, { default: 0.75, positive: true }), names, shade, texts: textMap(s, "texts", ok), universe: boolProp(s, "universe", true) }; },
  draw: (pen, p) => {
    const r = p.r, d = p.three ? r * 0.58 : r * 0.62, O: Pt[] = p.three ? [150, 30, -90].map(a => [d * Math.cos(a * DEG), d * Math.sin(a * DEG)] as Pt) : [[-d, 0], [d, 0]], K = ["A", "B", "C"].slice(0, O.length);
    const nameGap = pen.px(18), W = 2 * (r + Math.max(...O.map(o => Math.abs(o[0])))) + pen.px(26), top = Math.max(...O.map(o => o[1])) + r + (p.three ? pen.px(10) : nameGap + pen.px(6)), bot = Math.min(...O.map(o => o[1])) - r - pen.px(12), U = box(0, (top + bot) / 2, W, top - bot);
    /** Boundary of the region inside exactly the sets in `inn`, chained from circle arcs. */
    const region = (inn: string): Pt[] => {
      const sin = (q: Pt, j: number) => Math.hypot(q[0] - O[j]![0], q[1] - O[j]![1]) < r, arcs: Pt[][] = [];
      O.forEach((o, i) => { const cuts: number[] = []; O.forEach((q, j) => { if (i === j) return; const D = Math.hypot(q[0] - o[0], q[1] - o[1]), th = Math.atan2(q[1] - o[1], q[0] - o[0]), h = Math.acos(D / (2 * r)); cuts.push(th - h, th + h); }); const cs = cuts.map(c => ((c % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)).sort((a, b) => a - b); cs.forEach((c, k) => { const e = k + 1 < cs.length ? cs[k + 1]! : cs[0]! + 2 * Math.PI, m: Pt = [o[0] + r * Math.cos((c + e) / 2), o[1] + r * Math.sin((c + e) / 2)]; if (O.every((_, j) => j === i || sin(m, j) === inn.includes(K[j]!))) arcs.push(ell(o[0], o[1], r, r, c, e)); }); });
      const out = [...arcs.shift()!]; while (arcs.length) { const t = out[out.length - 1]!, near = (q: Pt) => Math.hypot(q[0] - t[0], q[1] - t[1]); let bi = 0, rev = false, bd = Infinity; arcs.forEach((a, i) => { for (const [q, rv] of [[a[0]!, false], [a[a.length - 1]!, true]] as const) if (near(q) < bd) { bd = near(q); bi = i; rev = rv; } }); const a = arcs.splice(bi, 1)[0]!; out.push(...(rev ? [...a].reverse() : a).slice(1)); } return out;
    };
    if (p.universe) pen.fill(U, p.shade.includes("outside") ? FILL : C.white); else if (p.shade.includes("outside")) bad({ id: "venn" }, "Shading \"outside\" needs the universe rectangle");
    if (p.shade.includes("outside")) for (const o of O) pen.fill(ring(...o, r), C.white);
    for (const q of p.shade) if (q !== "outside") pen.fill(region(q), FILL);
    if (p.universe) pen.loop(U, C.mechanismDark, 1.4);
    for (const o of O) pen.loop(ring(...o, r, r, 90), EDGE, 1.6);
    const at: Record<string, Pt> = p.three ? { ABC: [0, 0] } : { A: [-d - r * 0.38, 0], B: [d + r * 0.38, 0], AB: [0, 0] };
    if (p.three) { K.forEach((k, i) => { const l = Math.hypot(...O[i]!); at[k] = [O[i]![0] / l * (d + r * 0.38), O[i]![1] / l * (d + r * 0.38)]; }); at.AB = [0, r * 0.62]; at.AC = [r * 0.62 * Math.cos(210 * DEG), r * 0.62 * Math.sin(210 * DEG)]; at.BC = [-at.AC[0], at.AC[1]]; }
    at.outside = [W / 2 - pen.px(12), bot + pen.px(11)];
    for (const [k, q] of Object.entries(at)) pen.anchor(k, ...q);
    for (const [k, t] of Object.entries(p.texts)) if (at[k]) pen.text(...at[k]!, t, { size: 12, color: INK, ...(k === "outside" ? { anchor: "end" as const, dx: 6 } : {}) });
    O.forEach((o, i) => { const a = p.three ? [140, 40, -20][i]! * DEG : (i ? 62 : 118) * DEG; const tw = textPx(p.names[i]!, 12).w / 2 - 5; pen.place(p.names[i]!, [12.5, 14, 16].map(d => ({ x: o[0] + r * Math.cos(a), y: o[1] + r * Math.sin(a), dx: Math.cos(a) * d + Math.sign(Math.cos(a)) * tw, dy: Math.sin(a) * d })), { size: 12, color: EDGE }); });
    pen.body(U).anchor("center", 0, (top + bot) / 2).setLabel(0, p.universe ? top : top - nameGap, ["above", "above-left", "above-right", "below"]);
  },
});
addSample("vennDiagram", (id, c, r) => [{ id, type: "vennDiagram", at: P(c.x, c.y - 0.1), sets: 3, r: 0.72, shade: pickOf(r, [["AB", "ABC"], ["A"], ["AB", "AC", "BC", "ABC"]]), texts: { ABC: "2" } }]);

// --- solids ---------------------------------------------------------------------------------------------------------------

const HID: [string, number, boolean] = [C.component, 1.2, true];
interface SolidP { dims: Record<string, number>; texts: Record<string, string>; hidden: boolean; fill: string }
function solid(o: { type: string; aliases: string[]; description: string; dims: Record<string, [number, string]>; anchors: string[]; anchorArgs?: Record<string, "number">; draw(pen: Pen, d: Record<string, number>, p: SolidP, ctx: PartContext): void; sample: (r: () => number) => Record<string, unknown>; dy?: number }): void {
  sketch<SolidP>({
    type: o.type, aliases: o.aliases, category: "mathematics", description: `${o.description} Hidden edges are dashed. Refs: volume and surface (total area).`,
    options: { ...Object.fromEntries(Object.entries(o.dims).map(([k, [d, t]]) => [k, `${t} (default ${d})`])), texts: `{${Object.keys(o.dims).map(k => `${k}: "${k}"`).join(", ")}}: texts at the dimensions`, hidden: "draw the hidden edges (default true)", fill: "palette colour (default surfaceFill)" },
    anchors: o.anchors, anchorArgs: o.anchorArgs, hooks: ["outline"], frame: "none",
    props: (s, ctx) => ({ dims: Object.fromEntries(Object.entries(o.dims).map(([k, [d]]) => [k, lengthProp(s, k, ctx, { default: d, positive: true })])), texts: textMap(s, "texts", Object.keys(o.dims)), hidden: boolProp(s, "hidden", true), fill: colorProp(s, "fill", C.surfaceFill) }),
    draw: (pen, p, ctx) => o.draw(pen, p.dims, p, ctx),
  });
  addSample(o.type, (id, c, r) => [{ id, type: o.type, at: P(c.x, c.y + (o.dy ?? 0)), ...o.sample(r) }]);
}
const T12 = { size: 12, color: INK };
/** Foreshortening of depth in the oblique (cabinet-like) view: right and up. */
const OB = { x: 0.42, y: 0.32 };
solid({
  type: "cuboid", aliases: ["cube", "rectangularPrism"], description: "Cuboid (or cube) in oblique projection, centred on the origin; the front face is drawn true to scale and the depth foreshortened. vertex(k): 0-3 front face from the lower left anticlockwise, 4-7 the same on the back face.",
  dims: { w: [1.6, "width"], h: [1.1, "height"], d: [1.1, "depth"] }, anchors: ["vertex(k)"], anchorArgs: { vertex: "number" }, sample: r => ({ w: 1.6, h: between(r, 1, 1.4), d: 1.2, texts: { w: "a", h: "b", d: "c" } }),
  draw: (pen, { w, h, d }, p, ctx) => {
    const a = w! / 2, b = h! / 2, ox = d! * OB.x, oy = d! * OB.y, sh = (q: Pt, s: number): Pt => [q[0] + s * ox / 2, q[1] + s * oy / 2], F = box(0, 0, w!, h!).map(q => sh(q, -1)), B = box(0, 0, w!, h!).map(q => sh(q, 1));
    pen.fill([F[0]!, F[1]!, B[1]!, B[2]!, B[3]!, F[3]!], p.fill);
    if (p.hidden) for (const k of [1, 3, 4]) pen.line(B[0]!, k === 4 ? F[0]! : B[k]!, ...HID);
    pen.loop([F[0]!, F[1]!, B[1]!, B[2]!, B[3]!, F[3]!], INK, 1.6).line(F[3]!, F[2]!, INK, 1.6).line(F[2]!, F[1]!, INK, 1.6).line(F[2]!, B[2]!, INK, 1.6).body([F[0]!, F[1]!, B[1]!, B[2]!, B[3]!, F[3]!]);
    if (p.texts.w) pen.text(-ox / 2, -b - oy / 2, p.texts.w, { ...T12, dy: -11 }); if (p.texts.h) pen.text(-a - ox / 2, -oy / 2, p.texts.h, { ...T12, anchor: "end", dx: -5 }); if (p.texts.d) pen.text(a, -b, p.texts.d, { ...T12, anchor: "start", dx: 5, dy: -7 });
    pen.anchor("center", 0, 0); pen.argAnchors.vertex = k => [...F, ...B][k] ? pen.w([...F, ...B][k]!) : undefined;
    pen.refs.volume = vol3(w! * h! * d!, ctx); pen.refs.surface = area2(2 * (w! * h! + w! * d! + h! * d!), ctx);
  },
});
const EL = 0.28; // height/width of a circle seen from slightly above
solid({
  type: "cylinderSolid", aliases: ["solidCylinder"], description: "Upright circular cylinder seen from slightly above, centred on the origin. Anchors baseCenter, topCenter and side.",
  dims: { r: [0.8, "radius"], h: [1.5, "height"] }, anchors: ["baseCenter", "topCenter", "side"], sample: r => ({ r: 0.75, h: between(r, 1.2, 1.6), texts: { r: "r", h: "h" } }),
  draw: (pen, { r, h }, p, ctx) => {
    const b = h! / 2, e = r! * EL, front = ell(0, -b, r!, e, Math.PI, 2 * Math.PI, 40), out: Pt[] = [...front, ...ell(0, b, r!, e, 0, Math.PI, 40)];
    pen.fill(out, p.fill).shade("side"); if (p.hidden) pen.poly(ell(0, -b, r!, e, 0, Math.PI, 40), ...HID); pen.loop(ring(0, b, r!, e), INK, 1.6).poly([[-r!, b], ...front, [r!, b]], INK, 1.6).body(out);
    if (p.texts.r) pen.dot(0, b, INK, 2).line([0, b], [r!, b], C.ray, 1.2).text(r! / 2, b + e, p.texts.r, { ...T12, dy: 11 }); if (p.texts.h) pen.text(r!, 0, p.texts.h, { ...T12, anchor: "start", dx: 6 });
    pen.anchor("center", 0, 0).anchor("baseCenter", 0, -b).anchor("topCenter", 0, b).anchor("side", r!, 0); pen.refs.volume = vol3(Math.PI * r! ** 2 * h!, ctx); pen.refs.surface = area2(2 * Math.PI * r! * (r! + h!), ctx);
  },
});
solid({
  type: "coneSolid", aliases: ["solidCone"], description: "Upright circular cone seen from slightly above; the origin is the centre of its base. Its outline touches the base ellipse tangentially. Anchors apex and baseCenter; extra ref slant (slant height).",
  dims: { r: [0.85, "base radius"], h: [1.7, "height"] }, anchors: ["apex", "baseCenter"], dy: -0.75, sample: r => ({ r: 0.85, h: between(r, 1.5, 1.8), texts: { r: "r", h: "h" } }),
  draw: (pen, { r, h }, p, ctx) => {
    const e = r! * EL; if (h! <= e * 1.05) bad({ id: "cone" }, "The cone is too flat to draw", "Increase h or reduce r.");
    // Tangent from the apex (0, h) to the ellipse: sin t = e/h.
    const t = Math.asin(e / h!), R: Pt = [r! * Math.cos(t), e * Math.sin(t)], front = ell(0, 0, r!, e, Math.PI - t, 2 * Math.PI + t, 50), out: Pt[] = [...front, [0, h!]];
    pen.fill(out, p.fill).shade("side"); if (p.hidden) pen.poly(ell(0, 0, r!, e, t, Math.PI - t, 30), ...HID); pen.poly([[0, h!], [-R[0], R[1]], ...front, R, [0, h!]], INK, 1.6).body(out);
    if (p.texts.h || p.texts.r) { pen.dot(0, 0, INK, 2); if (p.texts.h) pen.line([0, 0], [0, h!], C.ray, 1.2, true).text(0, h! * 0.36, p.texts.h, { ...T12, anchor: "end", dx: -5 }); if (p.texts.r) pen.line([0, 0], [r!, 0], C.ray, 1.2).place(p.texts.r, [{ x: r! * 0.45, y: 0, dy: 10 }, { x: r! * 0.35, y: 0, dy: 10 }, { x: r! * 0.5, y: -e, dy: -11 }], T12); }
    pen.anchor("center", 0, h! / 3).anchor("apex", 0, h!).anchor("baseCenter", 0, 0).anchor("top", 0, h!); const s = Math.hypot(r!, h!); pen.refs.slant = lengthQ(s, ctx); pen.refs.volume = vol3(Math.PI * r! ** 2 * h! / 3, ctx); pen.refs.surface = area2(Math.PI * r! * (r! + s), ctx);
    pen.setLabel(0, h!, ["above", "above-right", "above-left"]);
  },
});
solid({
  type: "sphereSolid", aliases: ["solidSphere", "sphere"], description: "Sphere centred on the origin with its equator as an ellipse. Anchors north and south.",
  dims: { r: [1, "radius"] }, anchors: ["north", "south"], sample: r => ({ r: between(r, 0.95, 1.15), texts: { r: "r" } }),
  draw: (pen, { r }, p, ctx) => {
    const c = ring(0, 0, r!, r!, 90); pen.fill(c, p.fill).shade("ball"); if (p.hidden) pen.poly(ell(0, 0, r!, r! * EL, 0, Math.PI, 40), ...HID); pen.poly(ell(0, 0, r!, r! * EL, Math.PI, 2 * Math.PI, 40), INK, 1.2).loop(c, INK, 1.6).body(c);
    pen.dot(0, 0, INK, 2); if (p.texts.r) { const a = 50 * DEG; pen.line([0, 0], [r! * Math.cos(a), r! * Math.sin(a)], C.ray, 1.2).place(p.texts.r, [0.62, 0.7, 0.55].map(f => ({ x: r! * f * Math.cos(a), y: r! * f * Math.sin(a), dx: -9, dy: 7 })), T12); }
    pen.anchor("center", 0, 0).anchor("north", 0, r!).anchor("south", 0, -r!); pen.refs.volume = vol3(4 / 3 * Math.PI * r! ** 3, ctx); pen.refs.surface = area2(4 * Math.PI * r! ** 2, ctx); pen.setLabel(0, r!, ["above", "above-right", "right", "below"]);
  },
});
solid({
  type: "pyramidSolid", aliases: ["squarePyramid"], description: "Right pyramid on a square base in oblique projection; the origin is the centre of the base. Anchors apex, baseCenter; extra ref slant (height of a side face).",
  dims: { a: [1.7, "base edge"], h: [1.6, "height"] }, anchors: ["apex", "baseCenter"], dy: -0.65, sample: r => ({ a: 1.7, h: between(r, 1.4, 1.7), texts: { a: "a", h: "h" } }),
  draw: (pen, { a, h }, p, ctx) => {
    const q = a! / 2, ox = a! * OB.x / 2, oy = a! * OB.y / 2, V: Pt[] = [[-q - ox, -oy], [q - ox, -oy], [q + ox, oy], [-q + ox, oy]], A: Pt = [0, h!]; if (h! < oy * 1.8) bad({ id: "pyramid" }, "The pyramid is too flat to draw", "Increase h or reduce a.");
    pen.fill([V[0]!, V[1]!, V[2]!, A], p.fill); if (p.hidden) pen.line(V[3]!, V[0]!, ...HID).line(V[3]!, V[2]!, ...HID).line(V[3]!, A, ...HID);
    if (p.texts.h) { pen.dot(0, 0, C.ray, 2).line([0, 0], A, C.ray, 1.2, true); }
    pen.loop([V[0]!, V[1]!, V[2]!, A], INK, 1.6).line(V[1]!, A, INK, 1.6).body([V[0]!, V[1]!, V[2]!, A]);
    if (p.texts.h) pen.place(p.texts.h, [0.4, 0.45, 0.5, 0.35].flatMap(f => [{ x: 0, y: h! * f, dx: 9 }, { x: 0, y: h! * f, dx: -9 }]), T12); if (p.texts.a) pen.text(-ox, -oy, p.texts.a, { ...T12, dy: -11 });
    pen.anchor("center", 0, h! / 3).anchor("apex", ...A).anchor("baseCenter", 0, 0).anchor("top", ...A); const s = Math.hypot(h!, q); pen.refs.slant = lengthQ(s, ctx); pen.refs.volume = vol3(a! ** 2 * h! / 3, ctx); pen.refs.surface = area2(a! ** 2 + 2 * a! * s, ctx); pen.setLabel(...A, ["above", "above-right", "above-left"]);
  },
});

// --- matrices and fractions ------------------------------------------------------------------------------------------------

sketch<{ rows: string[][]; kind: "square" | "round" | "bar" | "none"; size: number; aug: number; on: string[] }>({
  type: "matrix", category: "mathematics",
  description: "Matrix, vector or determinant: entries in aligned columns between square, round or straight brackets, with an optional dividing line for an augmented matrix. Origin at the centre; the size follows the text. cell(k) is entry k in reading order; row(k) and column(k) are the outer ends of a row (left) and column (top). Refs rows, columns.",
  options: { rows: "[[1, 2], [3, 4]]: numbers or texts", brackets: "square (default) | round | bar | none", augmented: "number of columns right of a dividing line (default 0)", textSize: "11-13 (default 13)" },
  anchors: ["cell(k)", "row(k)", "column(k)"], anchorArgs: { cell: "number", row: "number", column: "number" }, hooks: ["outline"], frame: "none",
  props: (s, ctx) => { const rows = listProp<unknown>(s, "rows", { min: 1, max: 12 }).map((q, k) => { if (!Array.isArray(q)) fail("E_SCHEMA", [s.id], `rows[${k}] of "${s.id}" must be a list`, { path: propPath(s, `rows[${k}]`) }); return (q as unknown[]).map(x => formatLabelMarkup(typeof x === "number" ? num(x, 6) : String(x), [s.id])); }), n = rows[0]!.length; if (!n || rows.some(q => q.length !== n)) bad(s, `All rows of "${s.id}" must have the same number of entries`); return { rows, kind: enumProp(s, "brackets", ["square", "round", "bar", "none"] as const, "square"), size: sizeProp(s, "textSize", 13), aug: numProp(s, "augmented", ctx, { default: 0, min: 0, max: n - 1, integer: true }), on: [] }; },
  draw: (pen, p) => {
    const m = p.rows.length, n = p.rows[0]!.length, cw = Array.from({ length: n }, (_, j) => Math.max(...p.rows.map(r => textPx(r[j]!, p.size).w))), g = 14, W = cw.reduce((a, b) => a + b, 0) + g * (n - 1), rh = p.size + 9, H = m * rh, u = (x: number) => pen.px(x), xs: number[] = []; let x = -W / 2; for (const w of cw) { xs.push(x + w / 2); x += w + g; }
    p.rows.forEach((r, i) => r.forEach((t, j) => pen.text(u(xs[j]!), u(H / 2 - rh * (i + 0.5)), t, { size: p.size, color: INK })));
    const bx = W / 2 + 7, by = H / 2 + 1, lip = 5;
    for (const s of [1, -1]) { if (p.kind === "square") pen.poly([[u(s * (bx - lip)), u(by)], [u(s * bx), u(by)], [u(s * bx), u(-by)], [u(s * (bx - lip)), u(-by)]], INK, 1.6); else if (p.kind === "bar") pen.line([u(s * bx), u(by)], [u(s * bx), u(-by)], INK, 1.6); else if (p.kind === "round") { const k = Math.min(9, by * 0.35); pen.poly(Array.from({ length: 25 }, (_, q) => { const t = -1 + q / 12; return [u(s * (bx + k * (1 - t * t) - k * 0.4)), u(by * t)] as Pt; }), INK, 1.6); } }
    if (p.aug) { const j = n - p.aug, xl = (xs[j - 1]! + cw[j - 1]! / 2 + xs[j]! - cw[j]! / 2) / 2; pen.line([u(xl), u(by)], [u(xl), u(-by)], C.component, 1); }
    const xo = bx + 6; pen.body(box(0, 0, u(2 * xo), u(2 * by))).anchor("center", 0, 0).anchor("left", u(-xo), 0).anchor("right", u(xo), 0).anchor("top", 0, u(by)).anchor("bottom", 0, u(-by));
    pen.argAnchors.cell = k => Number.isInteger(k) && k >= 0 && k < m * n ? pen.at(u(xs[k % n]!), u(H / 2 - rh * (Math.floor(k / n) + 0.5))) : undefined; pen.argAnchors.row = k => p.rows[k] ? pen.at(u(-xo), u(H / 2 - rh * (k + 0.5))) : undefined; pen.argAnchors.column = k => xs[k] !== undefined ? pen.at(u(xs[k]!), u(by)) : undefined;
    pen.refs.rows = { value: m, dim: DIMLESS }; pen.refs.columns = { value: n, dim: DIMLESS }; pen.setLabel(u(-xo), 0, ["left", "above", "below", "right"]);
  },
});
addSample("matrix", (id, c, r) => [{ id, type: "matrix", at: P(c.x, c.y), rows: [[2, -1, 0], [1, 3, "a_{23}"], [0, 4, 5]], brackets: pickOf(r, ["square", "round", "bar"] as const), augmented: r() < 0.4 ? 1 : 0 }]);

sketch<{ n: number; k: number; kind: "bar" | "circle"; w: number; h: number; text?: string; fill: string }>({
  type: "fractionModel", aliases: ["fractionBar", "fractionCircle"], category: "mathematics",
  description: "Fraction as a bar or a circle divided into equal parts with some shaded, centred on the origin. The text k/n can be written below. Put two bars of the same width above each other to compare fractions. Ref value = shaded/parts.",
  options: { parts: "number of equal parts, 1-24", shaded: "number of shaded parts", kind: "bar (default) | circle", w: "bar width or circle diameter (default 2.6 / 1.8)", h: "bar height (default 0.5)", text: "text below (default shaded/parts; empty string for none)", fill: "shading colour (default bodyFill)" },
  anchors: ["part(k)"], anchorArgs: { part: "number" }, hooks: ["outline"], frame: "none",
  props: (s, ctx) => { const n = numProp(s, "parts", ctx, { min: 1, max: 24, integer: true }), k = numProp(s, "shaded", ctx, { min: 0, max: n, integer: true }), kind = enumProp(s, "kind", ["bar", "circle"] as const, s.type === "fractionCircle" ? "circle" : "bar"); return { n, k, kind, w: lengthProp(s, "w", ctx, { default: kind === "bar" ? 2.6 : 1.8, positive: true }), h: lengthProp(s, "h", ctx, { default: 0.5, positive: true }), text: s.text === "" ? undefined : textProp(s, "text", `${k}/${n}`), fill: colorProp(s, "fill", FILL) }; },
  draw: (pen, p) => {
    if (p.kind === "bar") { const c = p.w / p.n; for (let j = 0; j < p.n; j++) pen.fill(box(-p.w / 2 + c * (j + 0.5), 0, c, p.h), j < p.k ? p.fill : C.white, EDGE, 1.4); pen.body(box(0, 0, p.w, p.h)); pen.argAnchors.part = j => Number.isInteger(j) && j >= 0 && j < p.n ? pen.at(-p.w / 2 + c * (j + 0.5), 0) : undefined; }
    else { const r = p.w / 2, a = 2 * Math.PI / p.n, s = Math.PI / 2; for (let j = 0; j < p.n; j++) pen.fill(p.n === 1 ? ring(0, 0, r) : [[0, 0], ...ell(0, 0, r, r, s - a * j, s - a * (j + 1))], j < p.k ? p.fill : C.white, EDGE, 1.4); pen.body(ring(0, 0, r)); pen.argAnchors.part = j => Number.isInteger(j) && j >= 0 && j < p.n ? pen.at(r * 0.6 * Math.cos(s - a * (j + 0.5)), r * 0.6 * Math.sin(s - a * (j + 0.5))) : undefined; }
    const b = p.kind === "bar" ? p.h / 2 : p.w / 2; pen.anchor("center", 0, 0).anchor("top", 0, b).anchor("bottom", 0, -b); if (p.text) pen.text(0, -b, p.text, { size: 12, color: INK, dy: -12 }); pen.refs.value = { value: p.k / p.n, dim: DIMLESS }; pen.setLabel(0, b, ["above", "right", "left"], 0);
  },
});
addSample("fractionModel", (id, c, r) => { const n = pickOf(r, [4, 5, 8]); return [{ id, type: "fractionModel", at: P(c.x, c.y + 0.95), h: 0.4, parts: n, shaded: 3 }, { id: `${id}_c`, type: "fractionModel", at: P(c.x, c.y - 0.45), kind: "circle", w: 1.15, parts: n, shaded: 3 }]; });

// --- statistics --------------------------------------------------------------------------------------------------------------------

/** Links a statistics part to its axes: reads the data mapping and lets the two touch. */
function onAxes(i: { id: string; props: { axes: string; map?: AxesMap }; touches?: string[]; spec: ElementSpec }, get: (id: string) => { inst: import("./kit.js").PartInstance }): void { const o = get(i.props.axes).inst; if (!["axes", "plot", "chartAxes"].includes(o.type)) fail("E_SCHEMA", [i.id, o.id], `"${i.id}" names "${o.id}" (${o.type}) as its axes; it must be an axes element`, { path: propPath(i.spec, "axes") }); i.props.map = axesMap(o as never); i.touches = [...new Set([...(i.touches ?? []), i.props.axes])]; }
const axesRef = (s: ElementSpec) => typeof s.axes === "string" ? [s.axes] : [];
interface BarsP { axes: string; map?: AxesMap; h: number[]; x: number[]; edges?: number[]; w: number; names: string[]; vals: boolean; fill: string; base: number }
definePart<BarsP>({
  type: "bars", aliases: ["barChart", "histogram"], category: "mathematics",
  description: "Bars on an axes element: a bar chart (one value per category at x = 1, 2, 3, … unless x is given) or, with `edges`, a histogram whose touching bars span the class boundaries. Bars start at data y = 0. For category names give the axes an x range of 0.4 to n + 0.6 with ticks: [] and list `names`. bar(k) is the middle of the top of bar k. Refs total and max of the values, and area (histogram: Σ height × width).",
  options: { axes: "axes id", values: "bar heights in data units", x: "bar centres in data units (default 1, 2, 3, …)", edges: "class boundaries for a histogram (values + 1 numbers)", width: "bar width in data units (default 0.7)", names: "category names below the axis", showValues: "write the value above each bar (default false)", fill: "palette colour (default bodyFill)" },
  positioning: "points", pointProps: [], propKeys: ["axes", "values", "x", "edges", "width", "names", "showValues", "fill"], elementRefs: axesRef, labels: false,
  props: (s, ctx) => { const h = numList(s, "values", ctx, { max: 60 }), edges = s.edges === undefined ? undefined : numList(s, "edges", ctx, { min: h.length + 1, max: h.length + 1 }); if (edges?.some((e, k) => k && e <= edges[k - 1]!)) bad(s, `The edges of "${s.id}" must increase`); return { axes: idProp(s, "axes"), h, x: numList(s, "x", ctx, { min: h.length, max: h.length, def: h.map((_, k) => k + 1) }), edges, w: numProp(s, "width", ctx, { default: 0.7, min: 1e-9 }), names: s.names === undefined ? [] : listProp<unknown>(s, "names", { min: h.length, max: h.length }).map(q => formatLabelMarkup(String(q), [s.id])), vals: boolProp(s, "showValues"), fill: colorProp(s, "fill", FILL), base: 0 }; },
  link: (i, get) => onAxes(i, get), anchors: ["bar(k)", "base(k)"], anchorArgs: { bar: "number", base: "number" },
  geometry: (i, ctx) => {
    const p = i.props, m = p.map!, prims: Prim[] = [], ax = m.axis("y")!, y0 = m.Y(Math.max(ax.min, Math.min(ax.max, 0))), top: Vec2[] = [], bot: Vec2[] = [];
    p.h.forEach((h, k) => {
      const a = p.edges ? p.edges[k]! : p.x[k]! - p.w / 2, b = p.edges ? p.edges[k + 1]! : p.x[k]! + p.w / 2; if (!m.inX(a) || !m.inX(b) || !m.inY(h)) bad(i, `Bar ${k} of "${i.id}" (x ${a} to ${b}, value ${h}) leaves its axes`, "Widen the axis ranges.");
      const X0 = m.X(a), X1 = m.X(b), Y = m.Y(h); if (h !== 0) prims.push(shape([v(X0, y0), v(X1, y0), v(X1, Y), v(X0, Y)], p.fill, EDGE)); top.push(v((X0 + X1) / 2, Y)); bot.push(v((X0 + X1) / 2, y0));
      if (p.vals) prims.push(text(v((X0 + X1) / 2, Y + px(ctx, h >= 0 ? 10 : -10)), num(h), 11, C.text)); if (p.names[k]) prims.push(text(v((X0 + X1) / 2, m.box.y0 - px(ctx, 12)), p.names[k]!, 11, C.text));
    });
    const q = (value: number) => ({ value, dim: DIMLESS });
    return { prims, anchors: { origin: top[0]! }, argAnchors: { bar: k => top[k], base: k => bot[k] }, refs: { total: q(p.h.reduce((a, b) => a + b, 0)), max: q(Math.max(...p.h)), area: q(p.h.reduce((a, h, k) => a + h * (p.edges ? p.edges[k + 1]! - p.edges[k]! : p.w), 0)) } };
  },
});
addSample("bars", (id, c, r) => { const hist = r() < 0.5; return [{ id, type: "bars", axes: `${id}_ax`, values: [4, 7, 5, 2], showValues: true, ...(hist ? { edges: [0, 10, 20, 30, 40] } : { names: ["A", "B", "C", "D"] }) }, { id: `${id}_ax`, type: "axes", at: P(c.x - 1.2, c.y - 0.7), w: 2.7, h: 1.6, x: hist ? { min: 0, max: 40, ticks: [0, 10, 20, 30, 40] } : { min: 0.4, max: 4.6, ticks: [] }, y: { min: 0, max: 9, ticks: [0, 4, 8] } }]; });

interface BoxP { axes: string; map?: AxesMap; five: number[]; level: number; w: number; out: number[]; vert: boolean; mean?: number; fill: string }
definePart<BoxP>({
  type: "boxPlot", aliases: ["boxAndWhisker"], category: "mathematics",
  description: "Box-and-whisker plot on an axes element from its five-number summary, horizontal along x or vertical along y, at `level` on the other axis, with optional outliers and mean. Anchors min, q1, median, q3, max are at those data values. Refs: median, iqr, range.",
  options: { axes: "axes id", summary: "[min, Q1, median, Q3, max] in data units", level: "position on the other axis (default 1)", width: "box width in data units of the other axis (default 0.6)", outliers: "list of outlying values", mean: "value marked with a cross", orientation: "horizontal (default) | vertical", fill: "palette colour (default bodyFill)" },
  positioning: "points", pointProps: [], propKeys: ["axes", "summary", "level", "width", "outliers", "mean", "orientation", "fill"], elementRefs: axesRef,
  props: (s, ctx) => { const five = numList(s, "summary", ctx, { min: 5, max: 5 }); if (five.some((x, k) => k && x < five[k - 1]!)) bad(s, `The summary of "${s.id}" must be in order: min, Q1, median, Q3, max`); return { axes: idProp(s, "axes"), five, level: numProp(s, "level", ctx, { default: 1 }), w: numProp(s, "width", ctx, { default: 0.6, min: 1e-9 }), out: numList(s, "outliers", ctx, { min: 0, def: [] }), vert: enumProp(s, "orientation", ["horizontal", "vertical"] as const, "horizontal") === "vertical", mean: s.mean === undefined ? undefined : numProp(s, "mean", ctx), fill: colorProp(s, "fill", FILL) }; },
  link: (i, get) => onAxes(i, get), anchors: ["min", "q1", "median", "q3", "max"],
  geometry: (i, ctx) => {
    const p = i.props, m = p.map!, W = (val: number, o: number) => p.vert ? v(m.X(p.level + o), m.Y(val)) : v(m.X(val), m.Y(p.level + o)), h = p.w / 2; for (const x of [...p.five, ...p.out]) if (!(p.vert ? m.inY(x) : m.inX(x))) bad(i, `Value ${x} of "${i.id}" leaves its axes`, "Widen the axis range."); if (!(p.vert ? m.inX(p.level - h) && m.inX(p.level + h) : m.inY(p.level - h) && m.inY(p.level + h))) bad(i, `The box of "${i.id}" at ${p.level} leaves its axes`);
    const [a, b, c, d, e] = p.five as [number, number, number, number, number], prims: Prim[] = [line(W(a, 0), W(b, 0), EDGE, 1.4), line(W(d, 0), W(e, 0), EDGE, 1.4), line(W(a, -h / 2), W(a, h / 2), EDGE, 1.4), line(W(e, -h / 2), W(e, h / 2), EDGE, 1.4), shape([W(b, -h), W(d, -h), W(d, h), W(b, h)], p.fill, EDGE), line(W(c, -h), W(c, h), C.force, 2)];
    if (p.mean !== undefined) prims.push(...markerPrims(W(p.mean, 0), "x", INK, ctx)); for (const x of p.out) prims.push(...markerPrims(W(x, 0), "circle", EDGE, ctx));
    const q = (value: number) => ({ value, dim: DIMLESS }), top = p.vert ? W(e, 0) : W(c, h);
    return { prims, anchors: { origin: W(c, 0), min: W(a, 0), q1: W(b, 0), median: W(c, 0), q3: W(d, 0), max: W(e, 0) }, label: { at: top, candidates: ["above", "right", "above-right", "above-left"] }, refs: { median: q(c), iqr: q(d - b), range: q(e - a) } };
  },
});
addSample("boxPlot", (id, c, r) => [{ id, type: "boxPlot", axes: `${id}_ax`, summary: [12, 20, pickOf(r, [25, 28]), 34, 46], level: 1, outliers: [57], ...(r() < 0.5 ? { mean: 30 } : {}) }, { id: `${id}_ax`, type: "axes", at: P(c.x - 1.4, c.y - 0.5), w: 2.8, h: 1.2, x: { min: 0, max: 60, ticks: [0, 20, 40, 60] }, y: { min: 0, max: 2, ticks: [] } }]);

const SLICES: string[] = [C.bodyFill, C.mechanismFill, C.steel, C.surfaceFill, C.componentLight, C.white];
sketch<{ val: number[]; names: string[]; r: number; pct: boolean; fills: string[]; hole: number }>({
  type: "pieChart", category: "mathematics",
  description: "Pie (or ring) chart centred on the origin: slices proportional to their values, clockwise from the top, with percentages inside the slices that are large enough and names outside. slice(k) is the middle of slice k's rim. Ref total; share0, share1, … are the fractions.",
  options: { values: "positive numbers", names: "slice names outside the rim", r: "radius (default 1)", percent: "write percentages inside (default true)", inner: "inner radius for a ring chart (default 0)", fills: "palette colours of the slices (default a neutral set)" },
  anchors: ["slice(k)"], anchorArgs: { slice: "number" }, hooks: ["radius"], frame: "none",
  props: (s, ctx) => { const val = numList(s, "values", ctx, { min: 2, max: 12, lo: 0 }); if (val.some(x => !(x > 0))) bad(s, `The values of "${s.id}" must be positive`); const r = lengthProp(s, "r", ctx, { default: 1, positive: true }), hole = lengthProp(s, "inner", ctx, { default: 0, min: 0 }); if (hole > 0.75 * r) bad(s, `"inner" of "${s.id}" must be at most 0.75 r`); return { val, names: s.names === undefined ? [] : listProp<unknown>(s, "names", { max: val.length }).map(q => formatLabelMarkup(String(q), [s.id])), r, pct: boolProp(s, "percent", true), hole, fills: s.fills === undefined ? val.map((_, k) => k === val.length - 1 && k % 5 === 0 && k ? SLICES[2]! : SLICES[k % 5]!) : listProp<unknown>(s, "fills", { min: val.length, max: val.length }).map((q, k) => colorProp(sub1(s, `fills[${k}]`, q), `fills[${k}]`, FILL)) }; },
  draw: (pen, p) => {
    const tot = p.val.reduce((a, b) => a + b, 0), r = p.r; let a = Math.PI / 2; const mids: number[] = [];
    p.val.forEach((x, k) => { const th = 2 * Math.PI * x / tot, b = a - th, m = (a + b) / 2; mids.push(m); pen.fill(p.hole > 0 ? [...ell(0, 0, r, r, a, b), ...ell(0, 0, p.hole, p.hole, b, a)] : [[0, 0], ...ell(0, 0, r, r, a, b)], p.fills[k]!, C.mechanismDark, 1.4); pen.refs[`share${k}`] = { value: x / tot, dim: DIMLESS }; a = b; });
    a = Math.PI / 2; p.val.forEach((x, k) => { const th = 2 * Math.PI * x / tot, m = mids[k]!; a -= th; const t = `${num(100 * x / tot, 1)}%`, q = p.hole > 0 ? (r + p.hole) / 2 : r * (th > 2.4 ? 0.5 : 0.64), need = textPx(t, 11); if (p.pct && 2 * pen.toPx(q) * Math.sin(Math.min(th, Math.PI) / 2) > Math.hypot(need.w, need.h) + 10 && (p.hole === 0 || pen.toPx(r - p.hole) > Math.hypot(need.w, need.h) + 3)) pen.text(q * Math.cos(m), q * Math.sin(m), t, { color: INK });
      if (p.names[k]) { const w = textPx(p.names[k]!, 12); pen.text(r * Math.cos(m), r * Math.sin(m), p.names[k]!, { size: 12, color: INK, dx: Math.cos(m) * (6 + w.w / 2), dy: Math.sin(m) * (6 + w.h / 2) }); } });
    pen.radius = r; pen.anchor("center", 0, 0); pen.argAnchors.slice = k => mids[k] === undefined ? undefined : pen.at(r * Math.cos(mids[k]!), r * Math.sin(mids[k]!)); pen.refs.total = { value: tot, dim: DIMLESS };
  },
});
addSample("pieChart", (id, c, r) => [{ id, type: "pieChart", at: P(c.x, c.y), r: 1, values: pickOf(r, [[45, 30, 15, 10], [5, 3, 2]]), names: ["A", "B", "C", "D"].slice(0, 2), inner: r() < 0.3 ? 0.45 : 0 }]);

interface Branch { name: string; p: number; txt: string; kids: Branch[] }
sketch<{ tree: Branch[]; dx: number; dy: number; prod: boolean; depth: number }>({
  type: "probabilityTree", aliases: ["treeDiagram"], category: "mathematics",
  description: "Probability tree growing to the right from the origin: each branch carries its probability and ends in an outcome name; the probabilities at every fork must add up to 1. With products: true each path's probability is multiplied out at its end. leaf(k) is the end of path k from the top. Refs p0, p1, … are the path probabilities, total their sum.",
  options: { branches: "[{name: \"R\", p: 0.6, branches: [{name: \"R\", p: \"5/9\"}, ...]}, ...]; p may be a number or an expression such as \"3/5\", which is written as given", levelWidth: "horizontal length of a branch (default 1.3)", leafGap: "vertical distance between path ends (default 0.5)", products: "write the path probabilities at the ends (default false)" },
  anchors: ["leaf(k)", "root"], anchorArgs: { leaf: "number" }, frame: "none",
  props: (s, ctx) => {
    let depth = 0;
    const read = (raw: unknown, key: string, d: number): Branch[] => { depth = Math.max(depth, d); if (d > 4) bad(s, `The tree "${s.id}" is deeper than 4 levels`); if (!Array.isArray(raw) || !raw.length || raw.length > 6) fail("E_SCHEMA", [s.id], `"${key}" of "${s.id}" must be a list of 1-6 branches`, { path: propPath(s, key) }); const out = (raw as unknown[]).map((q, k) => { const w = `${key}[${k}]`, o = objAt(s, w, q, ["name", "p", "branches"]), pr = numProp(sub1(s, `${w}.p`, o.p), `${w}.p`, ctx, { min: 0, max: 1 }); return { name: formatLabelMarkup(String(o.name ?? ""), [s.id]), p: pr, txt: typeof o.p === "number" ? num(o.p) : String(o.p).replace(/\s/g, ""), kids: o.branches === undefined ? [] : read(o.branches, `${w}.branches`, d + 1) }; }), sum = out.reduce((a, b) => a + b.p, 0); if (Math.abs(sum - 1) > 1e-6) bad(s, `The probabilities in ${key} of "${s.id}" add up to ${num(sum, 6)}, not 1`); return out; };
    return { tree: read(s.branches, "branches", 1), dx: lengthProp(s, "levelWidth", ctx, { default: 1.3, positive: true }), dy: lengthProp(s, "leafGap", ctx, { default: 0.5, positive: true }), prod: boolProp(s, "products"), depth };
  },
  draw: (pen, p) => {
    const count = (b: Branch): number => b.kids.length ? b.kids.reduce((a, q) => a + count(q), 0) : 1, n = p.tree.reduce((a, b) => a + count(b), 0), leaves: Pt[] = [], names: { q: Pt; t: string; end: boolean }[] = [], ps: { a: Pt; b: Pt; t: string }[] = []; let i = 0;
    const nameW = pen.px(8 + Math.max(...(function all(b: Branch[]): number[] { return b.flatMap(q => [textPx(q.name, 12).w, ...all(q.kids)]); })(p.tree)));
    const go = (bs: Branch[], from: Pt, x: number, prob: number): number => { const ys = bs.map(b => { const s = i, X = x + p.dx; if (!b.kids.length) { i++; } const y0 = ((n - 1) / 2 - s) * p.dy, y = b.kids.length ? ((n - 1) / 2 - (s + (count(b) - 1) / 2)) * p.dy : y0; const e: Pt = [X, y]; pen.line(from, e, INK, 1.4); ps.push({ a: from, b: e, t: b.txt }); names.push({ q: e, t: b.name, end: !b.kids.length }); if (b.kids.length) go(b.kids, [X + nameW, y], X + nameW, prob * b.p); else { leaves.push(e); pen.refs[`p${leaves.length - 1}`] = { value: prob * b.p, dim: DIMLESS }; if (p.prod) pen.text(X + nameW, y, `${num(prob * b.p, 4)}`, { anchor: "start", dx: 6, color: C.force }); } return y; }); return ys.length; };
    go(p.tree, [0, 0], 0, 1);
    for (const q of names) if (q.t) pen.text(...q.q, q.t, { size: 12, color: INK, anchor: "start", dx: 4 });
    for (const q of ps) { const th = Math.atan2(q.b[1] - q.a[1], q.b[0] - q.a[0]), w = textPx(q.t, 11), up = th >= -1e-9 ? 1 : -1; pen.place(q.t, [0.55, 0.65, 0.45, 0.72].flatMap(f => [up, -up].map(s => { const d = 3 + w.h / 2 * Math.cos(th) + w.w / 2 * Math.abs(Math.sin(th)); return { x: q.a[0] + (q.b[0] - q.a[0]) * f, y: q.a[1] + (q.b[1] - q.a[1]) * f, dx: -s * Math.sin(th) * d, dy: s * Math.cos(th) * d }; })), { color: C.rayAlt }); }
    pen.dot(0, 0, INK, 2.4).anchor("root", 0, 0); pen.argAnchors.leaf = k => leaves[k] ? pen.w(leaves[k]!) : undefined; pen.refs.total = { value: leaves.reduce((a, _, k) => a + pen.refs[`p${k}`]!.value, 0), dim: DIMLESS }; pen.setLabel(0, 0, ["left", "above-left", "below-left", "above", "below"]);
  },
});
addSample("probabilityTree", (id, c, r) => [{ id, type: "probabilityTree", at: P(c.x - 1.55, c.y), levelWidth: 0.95, leafGap: 0.62, products: true, branches: pickOf(r, [[{ name: "H", p: 0.5, branches: [{ name: "H", p: 0.5 }, { name: "T", p: 0.5 }] }, { name: "T", p: 0.5, branches: [{ name: "H", p: 0.5 }, { name: "T", p: 0.5 }] }], [{ name: "R", p: "3/5", branches: [{ name: "R", p: "1/2" }, { name: "B", p: "1/2" }] }, { name: "B", p: "2/5", branches: [{ name: "R", p: "3/4" }, { name: "B", p: "1/4" }] }]]) }]);
