/**
 * Optics: lenses, mirrors, prisms, slits, screens, fringe patterns, light
 * rays, the eye, light sources, polarisers, gratings, fibres, beam splitters
 * and detectors. Light travels left to right by convention; lenses and
 * mirrors have their optical centre / vertex at the origin with the axis
 * along +x. Light rays may cross any optical part without mayTouch.
 */
import { ANGLE, DIMLESS } from "../expr.js";
import {
  AROUND, DEG, P, addSample, alongPolyline, angleOf, angleProp, angleQ, between, boolProp, colorProp, definePart, dist, enumProp, head, lengthProp, lengthQ, lerp,
  listOf, mul, numProp, pickOf, poly, polylineLen, px, sizeProp, strokeWidthProp, sub, textProp, unit,
} from "./kit.js";
import type { PartInstance, Prim, Vec2 } from "./kit.js";
import { C, bad, box, ell, ring, sketch } from "./sketch.js";
import type { Pen, Pt } from "./sketch.js";

const GLASS: string = C.bodyFill, EDGE: string = C.optic;

// --- which contacts are ordinary for light ---------------------------------------------------

const LINES = new Set(["lightRay", "ray", "segment", "line", "polyline", "arrow", "vector", "angleArc", "angleMark"]);
const OPTICS = new Set(["lens", "mirror", "prism", "slits", "screen", "fringePattern", "eye", "lightSource", "polariser", "grating", "opticalFibre", "beamSplitter", "detector"]);
/** Rays, normals and angle marks are drawn over optical parts. */
const overOptic = (_i: PartInstance, o: PartInstance): string | undefined => LINES.has(o.type) ? "line drawn through an optical part" : undefined;

// --- lens ---------------------------------------------------------------------------------------

const LENS_KINDS = ["biconvex", "biconcave", "planoConvex", "planoConcave", "meniscus", "negativeMeniscus", "thinConverging", "thinDiverging"] as const;
/** Surface curvature signs: +1 bulges outward, -1 inward (fractions: weaker curvature). */
const LENS_CURVE: Record<string, [number, number]> = { biconvex: [1, 1], biconcave: [-1, -1], planoConvex: [0, 1], planoConcave: [0, -1], meniscus: [1, -0.5], negativeMeniscus: [0.5, -1] };
/** Height of a circular cap of half-chord a and sagitta s at distance y from the axis. */
const cap = (y: number, a: number, s: number) => { if (s <= 0) return 0; const R = (a * a + s * s) / (2 * s); return Math.sqrt(Math.max(0, R * R - y * y)) - (R - s); };
sketch<{ kind: typeof LENS_KINDS[number]; h: number; sag: number; f?: number; showFoci: boolean; axis: number }>({
  type: "lens", aliases: ["thinLens"], category: "optics",
  description: "Lens seen from the side, optical centre at the origin and axis along +x. Glass outlines (biconvex, biconcave, planoConvex, planoConcave, meniscus, negativeMeniscus) or the thin-lens symbols with outward (thinConverging) or inward (thinDiverging) arrowheads. Give `f` to get the focal points: F2 at +f (image side) and F1 at −f; a diverging lens takes a negative f. Light rays cross it without mayTouch.",
  options: { kind: LENS_KINDS.join(" | ") + " (default biconvex)", h: "height (default 2)", bulge: "sagitta of each curved face (default 0.1 h)", f: "focal length, signed; sets anchors F1, F2 and the ref f", showFoci: "draw and name F and F′ on the axis (default false)", axis: "length of a dashed principal axis centred on the lens (default none)" },
  anchors: ["F1", "F2", "at(y)"], anchorArgs: { at: "length" }, hooks: ["outline"], frame: "rotate", contactWith: overOptic,
  props: (s, ctx) => {
    const h = lengthProp(s, "h", ctx, { default: 2, positive: true });
    const f = s.f === undefined ? undefined : lengthProp(s, "f", ctx);
    if (f === 0) bad(s, `"f" of "${s.id}" must not be zero`);
    return { kind: enumProp(s, "kind", LENS_KINDS, "biconvex"), h, sag: lengthProp(s, "bulge", ctx, { default: 0.1 * h, positive: true }), f, showFoci: boolProp(s, "showFoci"), axis: lengthProp(s, "axis", ctx, { default: 0, min: 0 }) };
  },
  draw: (pen, p, ctx) => {
    const a = p.h / 2;
    if (p.sag >= a) bad({ id: "lens" }, "A lens face cannot bulge by more than half its height");
    if (p.axis) pen.prims.push(...axisLine(pen, p.axis));
    if (p.kind.startsWith("thin")) {
      const hd = Math.min(pen.px(8), a * 0.35), s = p.kind === "thinConverging" ? 1 : -1;
      pen.line([0, -a], [0, a], EDGE, 2);
      for (const e of [1, -1]) pen.poly([[-hd * 0.75, e * (a - s * hd)], [0, e * a], [hd * 0.75, e * (a - s * hd)]], EDGE, 2);
      pen.body(box(0, 0, hd * 1.5, p.h));
    } else {
      const [cl, cr] = LENS_CURVE[p.kind]!, e = 0.03 * p.h;
      const side = (c: number) => (y: number) => e + (c < 0 ? -c * p.sag : 0) + Math.sign(c) * cap(y, a, Math.abs(c) * p.sag);
      const L = side(cl), R = side(cr), N = 24, ys = Array.from({ length: N + 1 }, (_, k) => -a + p.h * k / N);
      const pts: Pt[] = [...ys.map(y => [R(y), y] as Pt), ...[...ys].reverse().map(y => [-L(y), y] as Pt)];
      pen.fill(pts, GLASS, EDGE).body(pts);
    }
    pen.anchor("center", 0, 0).anchor("top", 0, a).anchor("bottom", 0, -a).setLabel(0, a, ["above", "above-right", "above-left", "below", "below-right", "below-left"]);
    pen.argAnchors.at = y => Math.abs(y) <= a + 1e-9 ? pen.at(0, y) : undefined;
    if (p.f !== undefined) {
      pen.anchor("F1", -p.f, 0).anchor("F2", p.f, 0);
      pen.refs.f = lengthQ(p.f, ctx);
      if (p.showFoci) { pen.dot(-p.f, 0).dot(p.f, 0).text(-p.f, 0, "F", { dy: -11 }).text(p.f, 0, "F′", { dy: -11 }); }
    }
  },
});
/** Dashed principal axis of length L centred on the origin. */
function axisLine(pen: Pen, L: number, x0 = -L / 2): Prim[] { return [poly([pen.at(x0, 0), pen.at(x0 + L, 0)], C.guide, 1, false, true)]; }
addSample("lens", (id, c, r) => [{ id, type: "lens", at: P(c.x, c.y), kind: pickOf(r, LENS_KINDS), h: between(r, 1.7, 2.1), f: 1.1, showFoci: true, axis: 3.4 }]);

// --- mirror -------------------------------------------------------------------------------------

sketch<{ kind: "plane" | "concave" | "convex"; h: number; R: number; showPoints: boolean; axis: number }>({
  type: "mirror", aliases: ["sphericalMirror", "planeMirror"], category: "optics",
  description: "Plane, concave or convex mirror with its vertex at the origin. The reflecting face looks to −x (toward light coming from the left) and the back is hatched; rotate by 180 to face right. Curved mirrors have true circular arcs of radius R: C (centre of curvature) and F (focus, R/2) lie on the left for concave and on the right for convex.",
  options: { kind: "plane | concave | convex (default plane)", h: "height (default 2)", R: "radius of curvature (default 1.5 h)", showPoints: "draw and name C and F (default false)", axis: "length of a dashed principal axis on the reflecting side (default none)" },
  anchors: ["vertex", "C", "F", "at(y)"], anchorArgs: { at: "length" }, frame: "rotate", contactWith: overOptic,
  props: (s, ctx) => {
    const h = lengthProp(s, "h", ctx, { default: 2, positive: true }), R = lengthProp(s, "R", ctx, { default: 1.5 * h, positive: true });
    if (R < h / 2) bad(s, `Radius of "${s.id}" (${R}) is smaller than half its height (${h / 2})`, "Increase R or reduce h.");
    return { kind: enumProp(s, "kind", ["plane", "concave", "convex"] as const, "plane"), h, R, showPoints: boolProp(s, "showPoints"), axis: lengthProp(s, "axis", ctx, { default: 0, min: 0 }) };
  },
  draw: (pen, p, ctx) => {
    const a = p.h / 2, sg = p.kind === "concave" ? -1 : 1;
    const X = (y: number) => p.kind === "plane" ? 0 : sg * (p.R - Math.sqrt(Math.max(0, p.R * p.R - y * y)));
    const N = 40, face = Array.from({ length: N + 1 }, (_, k) => { const y = -a + p.h * k / N; return [X(y), y] as Pt; });
    if (p.axis) pen.prims.push(...axisLine(pen, p.axis, -p.axis));
    const n = Math.max(4, Math.round(pen.toPx(p.h) / 8)), d = pen.px(6);
    for (let k = 0; k < n; k++) { const y = -a + p.h * (k + 0.5) / n; pen.line([X(y), y], [X(y) + d, y + d], C.steel, 0.8); }
    pen.poly(face, C.mechanismDark, 2.5);
    pen.anchor("center", 0, 0).anchor("vertex", 0, 0).anchor("top", X(a), a).anchor("bottom", X(a), -a).setLabel(X(a), a, ["above-left", "above", "above-right", "below-left", "below"], 6);
    pen.argAnchors.at = y => Math.abs(y) <= a + 1e-9 ? pen.at(X(y), y) : undefined;
    if (p.kind !== "plane") {
      pen.anchor("C", sg * p.R, 0).anchor("F", sg * p.R / 2, 0);
      pen.refs.R = lengthQ(p.R, ctx); pen.refs.f = lengthQ(p.R / 2, ctx);
      if (p.showPoints) pen.dot(sg * p.R, 0).dot(sg * p.R / 2, 0).text(sg * p.R, 0, "C", { dy: -11 }).text(sg * p.R / 2, 0, "F", { dy: -11 });
    }
  },
});
addSample("mirror", (id, c, r) => { const kind = pickOf(r, ["concave", "convex"] as const); return [{ id, type: "mirror", at: P(c.x + (kind === "concave" ? 1.2 : -1.2), c.y), kind, h: between(r, 1.7, 2.1), R: 2.4, showPoints: true }]; });

// --- prism ---------------------------------------------------------------------------------------

sketch<{ apex: number; side: number; text?: string; textSize: number }>({
  type: "prism", category: "optics",
  description: "Triangular glass prism (isosceles, apex on top) with its centroid at the origin. leftFace(t) and rightFace(t) run from the base (0) to the apex (1). Rays cross it without mayTouch; the ref `apexAngle` is available to checks.",
  options: { apex: "apex angle in degrees (default 60)", side: "length of the two equal sides (default 2)", text: "text inside, e.g. n = 1.5", textSize: "11-13 (default 11)" },
  anchors: ["apex", "bottomLeft", "bottomRight", "leftFace(t)", "rightFace(t)", "base(t)"], anchorArgs: { leftFace: "number", rightFace: "number", base: "number" },
  hooks: ["outline"], frame: "rotate", contactWith: overOptic,
  props: (s, ctx) => { const apex = angleProp(s, "apex", ctx, 60 * DEG); if (apex < 10 * DEG || apex > 150 * DEG) bad(s, `Apex angle of "${s.id}" must be 10-150 degrees`); return { apex, side: lengthProp(s, "side", ctx, { default: 2, positive: true }), text: textProp(s, "text"), textSize: sizeProp(s, "textSize", 11) }; },
  draw: (pen, p) => {
    const H = p.side * Math.cos(p.apex / 2), B = p.side * Math.sin(p.apex / 2);
    const A: Pt = [0, 2 * H / 3], L: Pt = [-B, -H / 3], R: Pt = [B, -H / 3], tri = [L, R, A];
    pen.fill(tri, GLASS, EDGE).body(tri);
    if (p.text) pen.fit(0, -pen.px(4), p.text, tri, p.textSize);
    pen.anchor("center", 0, 0).anchor("apex", ...A).anchor("bottomLeft", ...L).anchor("bottomRight", ...R).setLabel(0, A[1], ["above", "above-right", "above-left"]);
    const along = (a: Pt, b: Pt) => (t: number) => t >= 0 && t <= 1 ? pen.at(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t) : undefined;
    pen.argAnchors.leftFace = along(L, A); pen.argAnchors.rightFace = along(R, A); pen.argAnchors.base = along(L, R);
    pen.refs.apexAngle = angleQ(p.apex);
  },
});
addSample("prism", (id, c, r) => [{ id, type: "prism", at: P(c.x, c.y - 0.1), side: between(r, 1.9, 2.3), apex: pickOf(r, [60, 60, 45]), text: "n" }]);

// --- slits, screen, fringes ------------------------------------------------------------------------

sketch<{ n: number; d: number; gap: number; h: number; t: number }>({
  type: "slits", aliases: ["doubleSlit", "slitBarrier"], category: "optics",
  description: "Opaque vertical barrier with `n` equally spaced slits (1 single, 2 double, up to 12), centred on the origin. slit(k) is the centre of slit k, counted from the top starting at 0. Slit spacing `d` is centre to centre.",
  options: { n: "number of slits, 1-12 (default 2)", d: "slit spacing, centre to centre (default 0.6)", width: "slit width (default 0.25 d)", h: "barrier height (default 2.4)", thickness: "barrier thickness (default 0.1)" },
  anchors: ["slit(k)"], anchorArgs: { slit: "number" }, frame: "rotate", contactWith: overOptic,
  props: (s, ctx) => {
    const n = numProp(s, "n", ctx, { default: 2, min: 1, max: 12, integer: true }), d = lengthProp(s, "d", ctx, { default: 0.6, positive: true }), gap = lengthProp(s, "width", ctx, { default: d * 0.25, positive: true }), h = lengthProp(s, "h", ctx, { default: 2.4, positive: true });
    if (gap >= d && n > 1) bad(s, `Slits of "${s.id}" are wider than their spacing`, "Reduce width or increase d.");
    if ((n - 1) * d + gap >= h) bad(s, `The ${n} slits of "${s.id}" do not fit in a barrier ${h} high`, "Increase h or reduce d.");
    return { n, d, gap, h, t: lengthProp(s, "thickness", ctx, { default: 0.1, positive: true }) };
  },
  draw: (pen, p, ctx) => {
    let y = p.h / 2;
    const Y = (k: number) => ((p.n - 1) / 2 - k) * p.d;
    for (let k = 0; k <= p.n; k++) { const lo = k < p.n ? Y(k) + p.gap / 2 : -p.h / 2; pen.fill(box(0, (y + lo) / 2, p.t, y - lo), C.mechanismDark, C.mechanismDark, 1); y = lo - p.gap; }
    pen.anchor("center", 0, 0);
    pen.argAnchors.slit = k => Number.isInteger(k) && k >= 0 && k < p.n ? pen.at(0, Y(k)) : undefined;
    pen.refs.d = lengthQ(p.d, ctx); pen.refs.width = lengthQ(p.gap, ctx);
  },
});
addSample("slits", (id, c, r) => [{ id, type: "slits", at: P(c.x, c.y), n: pickOf(r, [1, 2, 3]), h: 2.2, d: 0.55 }]);

sketch<{ h: number; t: number }>({
  type: "screen", aliases: ["viewingScreen"], category: "optics",
  description: "Viewing screen: a thin upright slab whose left face passes through the origin (its middle). at(y) is the point on the face at height y above the axis.",
  options: { h: "height (default 2.4)", thickness: "slab thickness (default 0.08)" },
  anchors: ["at(y)"], anchorArgs: { at: "length" }, frame: "rotate", contactWith: overOptic,
  props: (s, ctx) => ({ h: lengthProp(s, "h", ctx, { default: 2.4, positive: true }), t: lengthProp(s, "thickness", ctx, { default: 0.08, positive: true }) }),
  draw: (pen, p) => { pen.fill(box(p.t / 2, 0, p.t, p.h), C.surfaceFill, C.mechanismDark, 1.4).anchor("center", 0, 0); pen.argAnchors.at = y => Math.abs(y) <= p.h / 2 + 1e-9 ? pen.at(0, y) : undefined; },
});
addSample("screen", (id, c, r) => [{ id, type: "screen", at: P(c.x, c.y), h: between(r, 1.8, 2.3) }]);

sketch<{ n: number; fringe: number; envelope?: number; h: number; depth: number; bands: boolean; color: string }>({
  type: "fringePattern", aliases: ["interferencePattern", "diffractionPattern"], category: "optics",
  description: "Intensity on a screen from `slits` slits, plotted to the right of a vertical baseline through the origin: I(y) = [sin(Nπy/fringe) / (N sin(πy/fringe))]² × sinc²(πy/envelope). `fringe` is the spacing of the principal maxima on the drawing (λD/d) and `envelope` the distance to the first single-slit minimum (λD/a). max(m) is the peak of order m, base(m) the point below it on the baseline, dark(m) the m-th minimum of the pattern (m = 1, 2, …).",
  options: { slits: "number of slits N, 1-12 (default 2; 1 gives the single-slit pattern)", fringe: "spacing of principal maxima (default 0.4)", envelope: "distance from the centre to the first single-slit minimum (default none for N ≥ 2, required for N = 1)", h: "height covered (default 2.4)", depth: "length of the central peak (default 0.8)", bands: "also draw the bright bands on the left of the baseline (default false)", color: "curve colour (default ray)" },
  anchors: ["max(m)", "base(m)", "dark(m)"], anchorArgs: { max: "number", base: "number", dark: "number" }, frame: "rotate", contactWith: overOptic,
  props: (s, ctx) => {
    const n = numProp(s, "slits", ctx, { default: 2, min: 1, max: 12, integer: true }), envelope = s.envelope === undefined ? undefined : lengthProp(s, "envelope", ctx, { positive: true });
    if (n === 1 && envelope === undefined) bad(s, `A single-slit pattern "${s.id}" needs "envelope"`, "Give the distance from the centre to the first minimum, λD/a.");
    return { n, fringe: lengthProp(s, "fringe", ctx, { default: 0.4, positive: true }), envelope, h: lengthProp(s, "h", ctx, { default: 2.4, positive: true }), depth: lengthProp(s, "depth", ctx, { default: 0.8, positive: true }), bands: boolProp(s, "bands"), color: colorProp(s, "color", C.ray) };
  },
  draw: (pen, p, ctx) => {
    const I = (y: number) => {
      let v0 = 1;
      if (p.n > 1) { const d = Math.sin(Math.PI * y / p.fringe); v0 = Math.abs(d) < 1e-9 ? 1 : (Math.sin(p.n * Math.PI * y / p.fringe) / (p.n * d)) ** 2; }
      if (p.envelope) { const b = Math.PI * y / p.envelope; v0 *= Math.abs(b) < 1e-9 ? 1 : (Math.sin(b) / b) ** 2; }
      return v0;
    };
    const a = p.h / 2, small = Math.min(p.envelope ?? Infinity, p.n > 1 ? p.fringe / p.n : Infinity), N = Math.min(1500, Math.max(60, Math.ceil(p.h / small * 14)));
    if (pen.toPx(small) < 4) bad({ id: "fringes" }, "The fringes are closer than 4 px on screen", "Increase fringe/envelope or zoom in.");
    if (p.bands) { const w = pen.px(14), x = -pen.px(4), M = Math.min(400, Math.round(pen.toPx(p.h) / 2)); let y0: number | undefined; for (let k = 0; k <= M; k++) { const y = -a + p.h * k / M, on = k < M && I(y + p.h / M / 2) > 0.4 * I(0) * (p.envelope ? (p.n > 1 ? Math.max(0.05, Isinc(y, p.envelope)) : 0.15) : 1); if (on && y0 === undefined) y0 = y; if (!on && y0 !== undefined) { pen.fill(box(x - w / 2, (y + y0) / 2, w, y - y0), p.color); y0 = undefined; } } pen.loop(box(x - w / 2, 0, w, p.h), C.axis, 1); }
    pen.line([0, -a], [0, a], C.axis, 1);
    pen.poly(Array.from({ length: N + 1 }, (_, k) => { const y = -a + p.h * k / N; return [p.depth * I(y), y] as Pt; }), p.color, 1.6);
    const inR = (y: number) => Math.abs(y) <= a + 1e-9;
    const yMax = (m: number) => p.n > 1 ? m * p.fringe : m === 0 ? 0 : NaN;
    pen.anchor("center", 0, 0);
    pen.argAnchors.max = m => Number.isInteger(m) && inR(yMax(m)) ? pen.at(p.depth * I(yMax(m)), yMax(m)) : undefined;
    pen.argAnchors.base = m => Number.isInteger(m) && inR(yMax(m)) ? pen.at(0, yMax(m)) : undefined;
    pen.argAnchors.dark = m => { if (!Number.isInteger(m) || m === 0) return undefined; const y = p.n === 1 ? m * p.envelope! : p.n === 2 ? (m - Math.sign(m) * 0.5) * p.fringe : Math.sign(m) * (Math.floor((Math.abs(m) - 1) / (p.n - 1)) + ((Math.abs(m) - 1) % (p.n - 1) + 1) / p.n) * p.fringe; return inR(y) ? pen.at(0, y) : undefined; };
    pen.refs.fringe = lengthQ(p.fringe, ctx); if (p.envelope) pen.refs.envelope = lengthQ(p.envelope, ctx);
  },
});
const Isinc = (y: number, e: number) => { const b = Math.PI * y / e; return Math.abs(b) < 1e-9 ? 1 : (Math.sin(b) / b) ** 2; };
addSample("fringePattern", (id, c, r) => { const n = pickOf(r, [1, 2, 4]); return [{ id, type: "fringePattern", at: P(c.x - 0.4, c.y), slits: n, fringe: 0.5, ...(n === 1 ? { envelope: 0.6 } : { envelope: 1.5 }), h: 2.3, depth: 1, bands: true }]; });

// --- light ray --------------------------------------------------------------------------------------

/** Two rays may cross or share a point, but not run along each other. */
function raysMeetCleanly(a: Vec2[], b: Vec2[]): boolean {
  for (let i = 1; i < a.length; i++) for (let j = 1; j < b.length; j++) {
    const p = a[i - 1]!, u = unit(sub(a[i]!, p)), L = dist(a[i]!, p), w = unit(sub(b[j]!, b[j - 1]!)), sin = Math.abs(u.x * w.y - u.y * w.x);
    if (sin > Math.sin(1.5 * DEG)) continue;
    const s = (q: Vec2) => ({ t: (q.x - p.x) * u.x + (q.y - p.y) * u.y, d: Math.abs((q.x - p.x) * u.y - (q.y - p.y) * u.x) }), s0 = s(b[j - 1]!), s1 = s(b[j]!);
    if (Math.min(s0.d, s1.d) < 3 && Math.max(s0.t, s1.t) > 3 && Math.min(s0.t, s1.t) < L - 3) return false;
  }
  return true;
}
interface RayProps { color: string; width: number; dashed: boolean; arrows: "each" | "last" | "first" | "none"; at: number }
definePart<RayProps>({
  type: "lightRay", aliases: ["ray"], category: "optics",
  description: "Light ray through `points` (source, points on surfaces, end) with an arrowhead in the middle of its segments, as in ray diagrams. Use dashed: true with arrows: \"none\" for virtual extensions. It may cross optical parts, other rays, and dashed lines or normals without mayTouch; running along another ray is still a collision. Refs: `angle` (first segment), `angleOut` (last segment), `length`.",
  options: { points: "points the ray passes through (at least 2)", arrows: "each (default, one per segment) | first | last | none", arrowAt: "arrow position along its segment, 0.1-1 (default 0.5)", dashed: "virtual ray (default false)", color: "palette colour (default ray)", width: "px (default 1.6)" },
  positioning: "points", pointProps: [{ name: "points", list: true }], touchRefs: ["points"], propKeys: ["points", "arrows", "arrowAt", "dashed", "width"],
  props: (s, ctx) => ({ color: colorProp(s, "color", C.ray), width: strokeWidthProp(s, "width", 1.6), dashed: boolProp(s, "dashed"), arrows: enumProp(s, "arrows", ["each", "last", "first", "none"] as const, "each"), at: numProp(s, "arrowAt", ctx, { default: 0.5, min: 0.1, max: 1 }) }),
  contactWith: (i, o, ctx) => {
    if (o.type === "lightRay" || o.type === "ray") return raysMeetCleanly(listOf(i, "points").map(ctx.view.toView), (o.points.points as Vec2[]).map(ctx.view.toView)) ? "light rays cross" : undefined;
    if (OPTICS.has(o.type)) return "ray passes an optical part";
    if (["segment", "line", "polyline"].includes(o.type) && (o.props as { dashed?: boolean }).dashed) return "ray crosses a construction line";
    return undefined;
  },
  anchors: ["start", "end", "mid", "vertex(k)", "at(t)"], anchorArgs: { vertex: "number", at: "number" }, hooks: ["curve"],
  geometry: (i, ctx) => {
    const pts = listOf(i, "points"), p = i.props, n = pts.length - 1;
    const prims: Prim[] = [];
    // With a head at the very end, the shaft stops under it.
    const shaft = [...pts];
    if (p.arrows !== "none" && p.at === 1) shaft[n] = sub(pts[n]!, mul(unit(sub(pts[n]!, pts[n - 1]!)), px(ctx, 3)));
    prims.push(poly(shaft, p.color, p.width, false, p.dashed));
    for (let k = 1; k <= n; k++) {
      if (p.arrows === "none" || (p.arrows === "last" && k !== n) || (p.arrows === "first" && k !== 1)) continue;
      const a = pts[k - 1]!, b = pts[k]!;
      if (dist(a, b) * ctx.view.scale < 16 && p.arrows === "each") continue;
      const tip = p.at === 1 ? b : lerp(a, b, Math.min(1, p.at + 3 / (dist(a, b) * ctx.view.scale)));
      prims.push(head(tip, angleOf(sub(b, a)), p.color));
    }
    const mid = alongPolyline(pts, 0.5);
    return {
      prims, curve: pts, anchors: { start: pts[0]!, end: pts[n]!, mid: mid.p }, argAnchors: { vertex: k => Number.isInteger(k) ? pts[k] : undefined, at: t => t >= 0 && t <= 1 ? alongPolyline(pts, t).p : undefined },
      label: { at: lerp(pts[0]!, pts[1]!, 0.35), candidates: AROUND, clearPx: 1.5 },
      refs: { angle: angleQ(angleOf(sub(pts[1]!, pts[0]!))), angleOut: angleQ(angleOf(sub(pts[n]!, pts[n - 1]!))), length: lengthQ(polylineLen(pts), ctx) },
    };
  },
});
addSample("lightRay", (id, c, r) => [
  { id, type: "lightRay", points: [P(c.x - 1.5, c.y + 0.8), P(c.x, c.y + between(r, -0.3, 0.1)), P(c.x + 1.5, c.y + 0.6)] },
  { id: `${id}_n`, type: "segment", from: P(c.x - 0.05, c.y - 1), to: P(c.x - 0.05, c.y + 1), dashed: true, color: "guide", width: 1 },
]);

// --- the eye ----------------------------------------------------------------------------------------

sketch<{ kind: "section" | "observer"; w: number }>({
  type: "eye", category: "optics",
  description: "The eye, looking to the left. section: a labelled-diagram cross-section (sclera, cornea, iris with pupil, lens, retina, optic nerve) for image formation. observer: the small side-view eye that marks where an observer looks from. Origin at the centre of the eyeball (section) or of the eye symbol (observer).",
  options: { kind: "section (default) | observer", w: "width (default 2 for section, 0.7 for observer)" },
  anchors: ["cornea", "pupil", "lens", "retina", "opticNerve"], hooks: ["outline"], frame: "rotate", contactWith: overOptic,
  props: (s, ctx) => { const kind = enumProp(s, "kind", ["section", "observer"] as const, "section"); return { kind, w: lengthProp(s, "w", ctx, { default: kind === "section" ? 2 : 0.7, positive: true }) }; },
  draw: (pen, p) => {
    if (p.kind === "observer") {
      const w = p.w, A = 24 * DEG, X = w * 0.45, r = w * 0.78;
      const up: Pt = [X - r * Math.cos(A), r * Math.sin(A)], lo: Pt = [up[0], -up[1]];
      const front = ell(X - r * 0.62, 0, r * 0.44, r * 0.44, 125 * DEG, 235 * DEG, 14);
      pen.poly([[up[0] - r * 0.12, up[1] * 1.12], [X, 0], [lo[0] - r * 0.12, lo[1] * 1.12]], C.ink, 1.6);
      pen.poly(front, C.ink, 1.4);
      const fx = X - r * 0.62 - r * 0.40;
      pen.fill(ell(fx + r * 0.05, 0, r * 0.075, r * 0.19, 0, 2 * Math.PI, 24).slice(0, -1), C.ink);
      pen.body([[-w / 2, up[1]], [X, 0], [-w / 2, -up[1]]]);
      pen.anchor("cornea", X - r * 1.06, 0).anchor("pupil", fx, 0).anchor("lens", fx + r * 0.1, 0).anchor("retina", X, 0).anchor("opticNerve", X, 0);
      return;
    }
    const R = p.w * 0.46, cx = p.w * 0.04, open = 32 * DEG;
    // Eyeball: a white sphere with an opening for the bulging cornea.
    const ball = ell(cx, 0, R, R, -Math.PI + open, Math.PI - open, 72);
    const e0 = ball[ball.length - 1]!, ch = e0[1], rc = ch / Math.sin(58 * DEG), ccx = e0[0] + rc * Math.cos(58 * DEG);
    const cornea = ell(ccx, 0, rc, rc, Math.PI - 58 * DEG, Math.PI + 58 * DEG, 20);
    const outline = [...ball, ...cornea.slice(1, -1)];
    pen.fill(outline, C.surfaceFill).poly(ball, C.mechanismDark, 2).poly(cornea, EDGE, 1.6);
    // Retina: the inner lining of the back of the eye.
    pen.poly(ell(cx, 0, R * 0.93, R * 0.93, -115 * DEG, 115 * DEG, 50), C.ray, 1.6);
    // Optic nerve leaving the back, slightly below the axis.
    const na = -22 * DEG, n0: Pt = [cx + R * Math.cos(na), R * Math.sin(na)], nd: Pt = [Math.cos(na), Math.sin(na)], nw = R * 0.09, nl = R * 0.3, nn: Pt = [-nd[1], nd[0]];
    pen.fill([[n0[0] + nn[0] * nw, n0[1] + nn[1] * nw], [n0[0] + nd[0] * nl + nn[0] * nw, n0[1] + nd[1] * nl + nn[1] * nw], [n0[0] + nd[0] * nl - nn[0] * nw, n0[1] + nd[1] * nl - nn[1] * nw], [n0[0] - nn[0] * nw, n0[1] - nn[1] * nw]], C.mechanismFill, C.mechanismDark, 1);
    // Lens behind the iris; the iris leaves the pupil open.
    const lx = e0[0] + R * 0.17, lh = R * 0.42, lt = R * 0.13;
    const lens: Pt[] = [...ell(lx, 0, lt, lh, -Math.PI / 2, Math.PI / 2, 16), ...ell(lx, 0, lt * 0.8, lh, Math.PI / 2, 3 * Math.PI / 2, 16).slice(1, -1)];
    pen.fill(lens, GLASS, EDGE);
    const ix = e0[0] + R * 0.01, ip = R * 0.17, it = Math.sqrt(Math.max(0, (R * 0.98) ** 2 - (ix - cx) ** 2));
    for (const s of [1, -1]) pen.line([ix, s * ip], [ix, s * it], C.acceleration, 3);
    pen.body(outline);
    pen.anchor("cornea", ccx - rc, 0).anchor("pupil", ix, 0).anchor("lens", lx, 0).anchor("retina", cx + R * 0.93, 0).anchor("opticNerve", n0[0] + nd[0] * nl, n0[1] + nd[1] * nl).anchor("center", cx, 0);
    pen.setLabel(cx, R, ["above", "below"]);
  },
});
addSample("eye", (id, c) => [{ id, type: "eye", at: P(c.x - 0.6, c.y), w: 2.1 }, { id: `${id}_o`, type: "eye", kind: "observer", at: P(c.x + 1.35, c.y), w: 0.8 }]);

// --- light sources -----------------------------------------------------------------------------------

sketch<{ kind: "point" | "laser" | "candle"; size: number; text?: string }>({
  type: "lightSource", aliases: ["lamp_source", "laser"], category: "optics",
  description: "Light source. point: a small bright disc with short radiating lines. laser: a housing with text whose beam leaves at `out` on the right. candle: the usual object of lens and mirror problems, standing on the origin with its flame tip at `tip`. For point and laser the origin is the centre.",
  options: { kind: "point (default) | laser | candle", size: "point: overall diameter (default 0.6); laser: length (default 1.3); candle: height (default 1.2)", text: "text on the laser housing (default Laser)" },
  anchors: ["out", "tip", "base"], hooks: ["outline"], frame: "rotate", contactWith: overOptic,
  props: (s, ctx) => { const kind = enumProp(s, "kind", ["point", "laser", "candle"] as const, s.type === "laser" ? "laser" : "point"); return { kind, size: lengthProp(s, "size", ctx, { default: { point: 0.6, laser: 1.3, candle: 1.2 }[kind], positive: true }), text: textProp(s, "text", "Laser") }; },
  draw: (pen, p) => {
    const z = p.size;
    if (p.kind === "point") {
      for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; pen.line([z * 0.3 * Math.cos(a), z * 0.3 * Math.sin(a)], [z * 0.5 * Math.cos(a), z * 0.5 * Math.sin(a)], C.ray, 1.4); }
      pen.circle(0, 0, z * 0.18, C.ray, C.ray).body(ring(0, 0, z / 2)).anchor("center", 0, 0).anchor("out", 0, 0).anchor("tip", 0, 0).anchor("base", 0, -z / 2);
    } else if (p.kind === "laser") {
      const h = z * 0.36, b = box(-z * 0.03, 0, z * 0.94, h);
      pen.fill(box(z * 0.47, 0, z * 0.06, h * 0.4), C.mechanismDark, C.mechanismDark, 1).fill(b, C.mechanismFill, C.mechanismDark).body(b);
      if (p.text) pen.fit(-z * 0.03, 0, p.text, b);
      pen.anchor("center", 0, 0).anchor("out", z / 2, 0).anchor("tip", z / 2, 0).anchor("base", 0, -h / 2);
    } else {
      const w = z * 0.17, hb = z * 0.66, fl = z * 0.27, fy = z - fl;
      const flame: Pt[] = [...ell(0, fy + fl * 0.32, fl * 0.24, fl * 0.32, Math.PI, 2 * Math.PI, 14), ...[0.25, 0.5, 0.75].map(t => [fl * 0.24 * (1 - t) ** 0.8, fy + fl * (0.32 + 0.68 * t)] as Pt), [0, z], ...[0.75, 0.5, 0.25].map(t => [-fl * 0.24 * (1 - t) ** 0.8, fy + fl * (0.32 + 0.68 * t)] as Pt)];
      pen.line([0, hb], [0, fy + fl * 0.2], C.ink, 1.2).fill(flame, C.ray, C.ray, 1).fill(box(0, hb / 2, w, hb), C.surfaceFill, C.mechanismDark);
      pen.body([[-w / 2, 0], [w / 2, 0], [w / 2, hb], [0, z], [-w / 2, hb]]).anchor("center", 0, z / 2).anchor("tip", 0, z).anchor("base", 0, 0).anchor("out", 0, z).anchor("top", 0, z).anchor("bottom", 0, 0);
    }
  },
});
addSample("lightSource", (id, c, r) => [{ id, type: "lightSource", kind: pickOf(r, ["point", "laser"] as const), at: P(c.x - 0.7, c.y), size: 1.4 }, { id: `${id}_c`, type: "lightSource", kind: "candle", at: P(c.x + 1.1, c.y - 0.7), size: 1.4 }]);

// --- polariser and grating --------------------------------------------------------------------------

sketch<{ h: number; axis: number; text?: string }>({
  type: "polariser", aliases: ["polarizer", "analyser"], category: "optics",
  description: "Polarising filter in the usual oblique view (an ellipse standing across the beam) with grid lines and a double arrow along its transmission axis. `axis` is the transmission angle from the vertical, positive toward the viewer's right.",
  options: { h: "height (default 2)", axis: "transmission axis, degrees from vertical (default 0)" },
  hooks: ["outline"], frame: "none", contactWith: overOptic,
  props: (s, ctx) => ({ h: lengthProp(s, "h", ctx, { default: 2, positive: true }), axis: angleProp(s, "axis", ctx, 0) }),
  draw: (pen, p) => {
    const ry = p.h / 2, rx = ry * 0.42, e = ring(0, 0, rx, ry);
    pen.fill(e, C.surfaceFill, C.mechanismDark).body(e);
    // Work on the true (circular) disc, then foreshorten x.
    const u: Pt = [Math.sin(p.axis), Math.cos(p.axis)], n: Pt = [u[1], -u[0]], fx = (q: Pt): Pt => [q[0] * 0.42, q[1]];
    for (const k of [-3, -2, -1, 1, 2, 3]) { const d = k * ry * 0.27, l = Math.sqrt((ry * 0.93) ** 2 - d * d); pen.line(fx([n[0] * d - u[0] * l, n[1] * d - u[1] * l]), fx([n[0] * d + u[0] * l, n[1] * d + u[1] * l]), C.guide, 0.8); }
    pen.arrow([fx([-u[0] * ry * 0.82, -u[1] * ry * 0.82]), fx([u[0] * ry * 0.82, u[1] * ry * 0.82])], C.optic, 1.6, false, true);
    pen.anchor("center", 0, 0); pen.refs.axis = { value: p.axis, dim: ANGLE };
  },
});
addSample("polariser", (id, c, r) => [{ id, type: "polariser", at: P(c.x, c.y), h: between(r, 1.8, 2.2), axis: pickOf(r, [0, 30, 90]) }]);

sketch<{ kind: "transmission" | "reflection"; h: number; t: number; n: number }>({
  type: "grating", aliases: ["diffractionGrating"], category: "optics",
  description: "Diffraction grating, upright and centred on the origin. transmission: a glass plate ruled on its right face. reflection: a blazed (sawtooth) surface facing left. The rulings are symbolic, not to scale; at(y) is a point on the ruled face.",
  options: { kind: "transmission (default) | reflection", h: "height (default 2)", thickness: "plate thickness (default 0.16)", rulings: "grooves drawn, 5-60 (default 20)" },
  anchors: ["at(y)"], anchorArgs: { at: "length" }, frame: "rotate", contactWith: overOptic,
  props: (s, ctx) => ({ kind: enumProp(s, "kind", ["transmission", "reflection"] as const, "transmission"), h: lengthProp(s, "h", ctx, { default: 2, positive: true }), t: lengthProp(s, "thickness", ctx, { default: 0.16, positive: true }), n: numProp(s, "rulings", ctx, { default: 20, min: 5, max: 60, integer: true }) }),
  draw: (pen, p) => {
    const a = p.h / 2, s = p.h / p.n, g = Math.min(s * 0.6, p.t * 0.5);
    if (pen.toPx(s) < 3) bad({ id: "grating" }, "The grating rulings are closer than 3 px on screen", "Use fewer rulings or a taller grating.");
    if (p.kind === "transmission") { pen.fill(box(-p.t / 2, 0, p.t, p.h), GLASS, EDGE, 1.4); for (let k = 0; k < p.n; k++) pen.line([0, -a + s * (k + 0.5)], [g, -a + s * (k + 0.5)], EDGE, 1.4); }
    else pen.fill([[p.t, -a], ...Array.from({ length: p.n }, (_, k) => [[0, -a + s * k], [g, -a + s * (k + 1)]] as Pt[]).flat(), [p.t, a]], C.mechanismFill, C.mechanismDark, 1.4);
    pen.anchor("center", 0, 0); pen.argAnchors.at = y => Math.abs(y) <= a + 1e-9 ? pen.at(0, y) : undefined;
    pen.refs.rulings = { value: p.n, dim: DIMLESS };
  },
});
addSample("grating", (id, c, r) => [{ id, type: "grating", at: P(c.x, c.y), kind: pickOf(r, ["transmission", "reflection"] as const), h: 2 }]);

// --- optical fibre ------------------------------------------------------------------------------------

sketch<{ L: number; core: number; clad: number; n1: number; n2: number; ray?: number }>({
  type: "opticalFibre", aliases: ["fibre", "opticalFiber", "waveguide"], category: "optics",
  description: "Step-index optical fibre in section: core (index n1) between cladding (n2), centred on the origin along x. With `ray` (the angle to the axis inside the core) it draws the guided ray, reflected at the core boundary, with the matching entry ray in air by Snell's law. A ray steeper than the guiding limit is rejected. Refs: NA, acceptance (half-angle in air), critical (from the normal), entry.",
  options: { L: "length (default 3.2)", core: "core diameter (default 0.5)", cladding: "outer diameter (default 1)", n1: "core index (default 1.48)", n2: "cladding index (default 1.46)", ray: "ray angle to the axis inside the core, degrees (default no ray)" },
  anchors: ["entry", "exit", "corePoint(t)", "claddingPoint(t)", "bounce(k)"], anchorArgs: { corePoint: "number", claddingPoint: "number", bounce: "number" }, frame: "rotate", contactWith: overOptic,
  props: (s, ctx) => {
    const p = { L: lengthProp(s, "L", ctx, { default: 3.2, positive: true }), core: lengthProp(s, "core", ctx, { default: 0.5, positive: true }), clad: lengthProp(s, "cladding", ctx, { default: 1, positive: true }), n1: numProp(s, "n1", ctx, { default: 1.48, min: 1, max: 4 }), n2: numProp(s, "n2", ctx, { default: 1.46, min: 1, max: 4 }), ray: s.ray === undefined ? undefined : angleProp(s, "ray", ctx) };
    if (p.n2 >= p.n1) bad(s, `"${s.id}" does not guide light: n1 (${p.n1}) must exceed n2 (${p.n2})`);
    if (p.clad <= p.core) bad(s, `The cladding diameter of "${s.id}" must exceed the core diameter`);
    const lim = Math.PI / 2 - Math.asin(p.n2 / p.n1);
    if (p.ray !== undefined && (p.ray <= 0 || p.ray > lim + 1e-12)) bad(s, `The ray of "${s.id}" makes ${(p.ray / DEG).toFixed(2)}° with the axis; total internal reflection needs at most ${(lim / DEG).toFixed(2)}°`, "Lower ray, or raise n1/n2.");
    if (p.ray !== undefined && p.n1 * Math.sin(p.ray) >= 1) bad(s, `No ray in air can enter "${s.id}" at that angle`, "Lower ray.");
    return p;
  },
  draw: (pen, p) => {
    const L = p.L, a = p.core / 2, b = p.clad / 2;
    pen.fill(box(0, 0, L, p.clad), C.surfaceFill, C.mechanismDark).fill(box(0, 0, L, p.core), GLASS, EDGE, 1);
    const NA = Math.sqrt(p.n1 ** 2 - p.n2 ** 2), x0 = -L / 2;
    pen.anchor("center", 0, 0).anchor("entry", x0, 0).anchor("exit", L / 2, 0);
    const bounces: Pt[] = [];
    if (p.ray !== undefined) {
      const t = Math.tan(p.ray), path: Pt[] = [[x0, 0]];
      let x = x0 + a / t, y = a;
      while (x < L / 2 && path.length < 200) { path.push([x, y]); bounces.push([x, y]); x += 2 * a / t; y = -y; }
      const q = path[path.length - 1]!, dir = path.length === 1 ? 1 : -Math.sign(q[1]);
      path.push([L / 2, q[1] + dir * (L / 2 - q[0]) * t]);
      const out = Math.asin(p.n1 * Math.sin(p.ray)), e = Math.min(L * 0.18, 0.6);
      pen.poly([[x0 - e, -e * Math.tan(out)], ...path], C.ray, 1.6);
      pen.head(x0 - e * 0.45, -e * 0.45 * Math.tan(out), out, C.ray);
      for (let k = 1; k < path.length; k++) { const A = path[k - 1]!, B = path[k]!; if (pen.toPx(Math.hypot(B[0] - A[0], B[1] - A[1])) > 24) pen.head((A[0] + B[0]) / 2, (A[1] + B[1]) / 2, Math.atan2(B[1] - A[1], B[0] - A[0]), C.ray); }
      pen.refs.entry = angleQ(out);
    }
    const frac = (y: number) => (t: number) => t >= 0 && t <= 1 ? pen.at(x0 + L * t, y) : undefined;
    pen.argAnchors.corePoint = frac(0); pen.argAnchors.claddingPoint = frac((a + b) / 2); pen.argAnchors.bounce = k => bounces[k] ? pen.w(bounces[k]!) : undefined;
    pen.refs.NA = { value: NA, dim: DIMLESS }; pen.refs.acceptance = angleQ(Math.asin(Math.min(1, NA))); pen.refs.critical = angleQ(Math.asin(p.n2 / p.n1));
    pen.setLabel(0, b, ["above", "below", "above-right", "above-left"]);
  },
});
addSample("opticalFibre", (id, c) => [{ id, type: "opticalFibre", at: P(c.x + 0.2, c.y), L: 2.9, core: 0.6, cladding: 1.1, n1: 1.5, n2: 1.3, ray: 28 }]);

// --- beam splitter and detector ---------------------------------------------------------------------

sketch<{ size: number; kind: "cube" | "plate" }>({
  type: "beamSplitter", category: "optics",
  description: "Beam splitter centred on the origin: a glass cube with its semi-reflecting diagonal, or a thin half-silvered plate at 45°. Light arriving from the left is transmitted right and reflected up. Rays cross it without mayTouch.",
  options: { size: "cube side or plate length (default 0.8)", kind: "cube (default) | plate" },
  hooks: ["outline"], frame: "rotate", contactWith: overOptic,
  props: (s, ctx) => ({ size: lengthProp(s, "size", ctx, { default: 0.8, positive: true }), kind: enumProp(s, "kind", ["cube", "plate"] as const, "cube") }),
  draw: (pen, p) => {
    const a = p.size / 2, k = a * Math.SQRT1_2, t = a * 0.07;
    if (p.kind === "cube") { const b = box(0, 0, p.size, p.size); pen.fill(b, GLASS, EDGE).line([-a, -a], [a, a], EDGE, 1.6).body(b); }
    else { const b: Pt[] = [[-k - t, -k + t], [-k + t, -k - t], [k + t, k - t], [k - t, k + t]]; pen.fill(b, GLASS, EDGE).body(b); }
    pen.anchor("center", 0, 0);
  },
});
addSample("beamSplitter", (id, c, r) => [{ id, type: "beamSplitter", at: P(c.x, c.y), size: 1.2, kind: pickOf(r, ["cube", "plate"] as const) }]);

sketch<{ size: number }>({
  type: "detector", aliases: ["photodetector"], category: "optics",
  description: "Light detector: a half-disc whose flat face, centred on the origin, looks to −x (toward light coming from the left), with a signal lead from the back.",
  options: { size: "face height (default 0.7)" },
  anchors: ["face", "lead"], hooks: ["outline"], frame: "rotate", contactWith: overOptic,
  props: (s, ctx) => ({ size: lengthProp(s, "size", ctx, { default: 0.7, positive: true }) }),
  draw: (pen, p) => { const r = p.size / 2, d = ell(0, 0, r, r, -Math.PI / 2, Math.PI / 2, 30); pen.line([r, 0], [r * 1.7, 0], C.ink, 1.2).fill(d, C.mechanismMid, C.mechanismDark).body(d).anchor("face", 0, 0).anchor("lead", r * 1.7, 0).anchor("center", r * 0.45, 0); },
});
addSample("detector", (id, c) => [{ id, type: "detector", at: P(c.x, c.y), size: 1.2 }]);
