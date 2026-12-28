/**
 * Chemistry: glassware and apparatus, the electrochemical cell, atoms with
 * shells, structural formulas, orbital boxes, atomic orbitals, reaction energy
 * profiles, crystal unit cells and element tiles. Vessels share one drawing
 * routine: a mirrored wall profile, a liquid filled to `level`, and anchors
 * for the mouth, the liquid surface and the walls.
 */
import { DIMLESS } from "../expr.js";
import { formatLabelMarkup } from "../text_metrics.js";
import { fail } from "../errors.js";
import { DEG, P, addSample, between, boolProp, colorProp, enumProp, lengthProp, listProp, numProp, pickOf, propPath, sizeProp, textProp, textPx } from "./kit.js";
import type { ElementSpec, PartContext, Vec2 } from "./kit.js";
import { C, bad, bez, box, ell, numList, objAt, qtyProp, ring, rrect, sketch, sub1 } from "./sketch.js";
import type { Pen, Pt } from "./sketch.js";

const GLASS: string = C.mechanismDark, LIQUID: string = C.bodyFill, SURF: string = C.rayAlt;

// --- vessels ---------------------------------------------------------------------------------------

/** Wall profile of the right half, bottom centre to rim: [half-width, height]. */
type Profile = Pt[];
const halfAt = (pf: Profile, y: number): number => { for (let k = 1; k < pf.length; k++) { const [r0, y0] = pf[k - 1]!, [r1, y1] = pf[k]!; if (y >= y0 - 1e-12 && y <= y1 + 1e-12 && y1 > y0) return r0 + (r1 - r0) * (y - y0) / (y1 - y0); } return pf[pf.length - 1]![0]; };
/** Draw a vessel: liquid up to height yl, then the glass. Sets mouth/surface/wall anchors and the outline. */
function vessel(pen: Pen, pf: Profile, H: number, yl: number | undefined, liquid: string, rim = true): void {
  if (yl !== undefined && yl > 0) {
    const r = halfAt(pf, yl), right = [...pf.filter(([, y]) => y < yl), [r, yl] as Pt];
    pen.fill([...right, ...right.map(([x, y]) => [-x, y] as Pt).reverse()], liquid);
    pen.line([-r, yl], [r, yl], SURF, 1.2);
    pen.anchor("surface", 0, yl);
  } else pen.anchor("surface", 0, 0);
  const wall: Pt[] = [...[...pf].reverse().map(([x, y]) => [-x, y] as Pt), ...pf];
  pen.poly(wall, GLASS, 1.6);
  if (rim) { const [r, y] = pf[pf.length - 1]!, l = pen.px(3.5); for (const s of [1, -1]) pen.line([s * r, y], [s * (r + l), y + l * 0.35], GLASS, 1.6); }
  pen.body(wall);
  pen.anchor("mouth", 0, H).anchor("bottom", 0, 0).anchor("top", 0, H).anchor("center", 0, H / 2);
  pen.argAnchors.leftAt = t => t >= 0 && t <= 1 ? pen.at(-halfAt(pf, t * H), t * H) : undefined;
  pen.argAnchors.rightAt = t => t >= 0 && t <= 1 ? pen.at(halfAt(pf, t * H), t * H) : undefined;
}
const VESSEL_ANCHORS = ["mouth", "surface", "leftAt(t)", "rightAt(t)"], VESSEL_ARGS = { leftAt: "number", rightAt: "number" } as const;
const VESSEL_DOC = "Origin at the middle of its base. Anchors: mouth (centre of the opening), surface (centre of the liquid surface), leftAt(t)/rightAt(t) on the walls from the base (0) to the rim (1).";
const levelProp = (s: ElementSpec, ctx: PartContext, def = 0.5) => numProp(s, "level", ctx, { default: def, min: 0, max: 0.95 });
const VOPT = { level: "liquid height as a fraction of the vessel height, 0-0.95 (default 0.5; 0 is empty)", liquid: "liquid colour (default bodyFill)" };

sketch<{ w: number; h: number; level: number; liquid: string; grad: boolean }>({
  type: "beaker", category: "chemistry",
  description: `Beaker with a pouring lip and graduation marks. ${VESSEL_DOC}`,
  options: { w: "outer width (default 1.4)", h: "height (default 1.6)", ...VOPT, graduations: "draw volume marks (default true)" },
  anchors: VESSEL_ANCHORS, anchorArgs: VESSEL_ARGS, hooks: ["outline"], frame: "scale",
  props: (s, ctx) => ({ w: lengthProp(s, "w", ctx, { default: 1.4, positive: true }), h: lengthProp(s, "h", ctx, { default: 1.6, positive: true }), level: levelProp(s, ctx), liquid: colorProp(s, "liquid", LIQUID), grad: boolProp(s, "graduations", true) }),
  draw: (pen, p) => {
    const r = p.w / 2, q = Math.min(r, p.h) * 0.16;
    vessel(pen, [[0, 0], ...ell(r - q, q, q, q, -Math.PI / 2, 0, 6), [r, p.h]], p.h, p.level * p.h, p.liquid);
    if (p.grad) for (let k = 1; k <= 7; k++) { const y = p.h * (0.12 + 0.1 * k); pen.line([-r * 0.88, y], [-r * (k % 2 ? 0.7 : 0.52), y], C.steel, 1); }
  },
});
addSample("beaker", (id, c, r) => [{ id, type: "beaker", at: P(c.x, c.y - 1), w: between(r, 1.4, 1.7), h: 1.8, level: between(r, 0.3, 0.7) }]);

/** Round bulb of radius R sitting on y = 0 and a neck of half-width n up to H (flat: a chord at the base). */
const bulb = (R: number, n: number, H: number, flat = false): Profile => {
  const b = flat ? 0.45 : 0, cy = R * Math.cos(Math.asin(b)), a0 = -Math.PI / 2 + Math.asin(b), a1 = Math.PI / 2 - Math.asin(n / R);
  return [[0, 0], ...ell(0, cy, R, R, a0, a1, 40).slice(flat ? 0 : 1), [n, H]];
};
sketch<{ kind: "conical" | "roundBottom" | "flatBottom" | "volumetric"; w: number; h: number; level: number; liquid: string; stopper: boolean }>({
  type: "flask", aliases: ["erlenmeyer", "conicalFlask", "roundBottomFlask", "volumetricFlask"], category: "chemistry",
  description: `Laboratory flask: conical (Erlenmeyer), roundBottom, flatBottom (Florence) or volumetric with its calibration mark. ${VESSEL_DOC}`,
  options: { kind: "conical (default) | roundBottom | flatBottom | volumetric", w: "greatest width (default 1.4)", h: "height (default 1.8, volumetric 2.2)", ...VOPT, stopper: "close the mouth with a stopper (default false)" },
  anchors: [...VESSEL_ANCHORS, "neck"], anchorArgs: VESSEL_ARGS, hooks: ["outline"], frame: "scale",
  props: (s, ctx) => {
    const byAlias = { roundBottomFlask: "roundBottom", volumetricFlask: "volumetric" }[s.type as string] as "roundBottom" | undefined;
    const kind = enumProp(s, "kind", ["conical", "roundBottom", "flatBottom", "volumetric"] as const, byAlias ?? "conical");
    const p = { kind, w: lengthProp(s, "w", ctx, { default: 1.4, positive: true }), h: lengthProp(s, "h", ctx, { default: kind === "volumetric" ? 2.2 : 1.8, positive: true }), level: levelProp(s, ctx, kind === "conical" ? 0.4 : 0.35), liquid: colorProp(s, "liquid", LIQUID), stopper: boolProp(s, "stopper") };
    if (p.h < p.w * 1.1) bad(s, `Flask "${s.id}" must be at least 1.1 times as high as it is wide`, "Increase h or reduce w.");
    return p;
  },
  draw: (pen, p) => {
    const r = p.w / 2, H = p.h, n = r * (p.kind === "volumetric" ? 0.15 : p.kind === "conical" ? 0.27 : 0.2);
    let pf: Profile;
    if (p.kind === "conical") { const q = r * 0.16, ys = H * 0.68, sl = Math.atan2(ys - q, r - n); pf = [[0, 0], ...ell(r - q, q, q, q, -Math.PI / 2, Math.PI / 2 - sl, 8), [n * 1.12, ys * 0.96], [n, ys + H * 0.03], [n, H]]; }
    else pf = bulb(r, n, H, p.kind !== "roundBottom");
    if (p.stopper) pen.fill([[-n * 0.92, H - H * 0.06], [n * 0.92, H - H * 0.06], [n * 1.25, H + H * 0.07], [-n * 1.25, H + H * 0.07]], C.steel, C.mechanismDark, 1);
    vessel(pen, pf, H, p.level * H, p.liquid);
    if (p.kind === "volumetric") pen.line([-n * 1.5, H * 0.78], [n * 1.5, H * 0.78], C.ink, 1.2);
    pen.anchor("neck", 0, H * 0.86);
  },
});
addSample("flask", (id, c, r) => [{ id, type: "flask", at: P(c.x - 0.85, c.y - 1.05), kind: pickOf(r, ["conical", "flatBottom"] as const), w: 1.35, h: 1.9 }, { id: `${id}_b`, type: "flask", at: P(c.x + 0.85, c.y - 1.05), kind: pickOf(r, ["roundBottom", "volumetric"] as const), w: 1.3, h: 2 }]);

sketch<{ w: number; h: number; level: number; liquid: string; stopper: boolean }>({
  type: "testTube", aliases: ["boilingTube"], category: "chemistry",
  description: `Test tube with a round bottom. ${VESSEL_DOC}`,
  options: { w: "width (default 0.4)", h: "height (default 1.8)", ...VOPT, stopper: "close the mouth with a stopper (default false)" },
  anchors: VESSEL_ANCHORS, anchorArgs: VESSEL_ARGS, hooks: ["outline"], frame: "scale",
  props: (s, ctx) => ({ w: lengthProp(s, "w", ctx, { default: 0.4, positive: true }), h: lengthProp(s, "h", ctx, { default: 1.8, positive: true }), level: levelProp(s, ctx, 0.35), liquid: colorProp(s, "liquid", LIQUID), stopper: boolProp(s, "stopper") }),
  draw: (pen, p) => {
    const r = p.w / 2;
    if (p.stopper) pen.fill([[-r * 0.92, p.h - r * 0.6], [r * 0.92, p.h - r * 0.6], [r * 1.2, p.h + r * 0.7], [-r * 1.2, p.h + r * 0.7]], C.steel, C.mechanismDark, 1);
    vessel(pen, [...ell(0, r, r, r, -Math.PI / 2, 0, 12), [r, p.h]], p.h, p.level * p.h, p.liquid);
  },
});
addSample("testTube", (id, c, r) => [{ id, type: "testTube", at: P(c.x, c.y - 1), w: 0.5, h: 2, level: between(r, 0.2, 0.6), stopper: r() < 0.5 }]);

interface GradProps { w: number; h: number; capacity: number; value: number; major: number; minor: number; numbers: boolean; liquid: string }
const gradProps = (s: ElementSpec, ctx: PartContext, d: { w: number; h: number; capacity: number; value: number; key: string }): GradProps => {
  const capacity = numProp(s, "capacity", ctx, { default: d.capacity }), value = numProp(s, d.key, ctx, { default: d.value });
  if (!(capacity > 0) || value < 0 || value > capacity) bad(s, `"${d.key}" of "${s.id}" must lie between 0 and its capacity ${capacity}`, undefined, { capacity, [d.key]: value });
  const major = numProp(s, "major", ctx, { default: capacity / 5 }), minor = numProp(s, "minor", ctx, { default: major / 5 });
  if (!(major > 0 && minor > 0) || capacity / minor > 120) bad(s, `The graduations of "${s.id}" are too fine`, "Use larger major and minor steps.");
  return { w: lengthProp(s, "w", ctx, { default: d.w, positive: true }), h: lengthProp(s, "h", ctx, { default: d.h, positive: true }), capacity, value, major, minor, numbers: boolProp(s, "numbers", true), liquid: colorProp(s, "liquid", LIQUID) };
};
/** Graduation ticks and numbers at heights Y(v) on a tube of half-width r; numbers sit right of the tube. */
function graduations(pen: Pen, p: GradProps, r: number, Y: (v: number) => number): void {
  const n = Math.round(p.capacity / p.minor), step = Math.abs(pen.toPx(Y(p.minor) - Y(0)));
  for (let k = 0; k <= n; k++) {
    const val = k * p.minor, big = Math.abs(val / p.major - Math.round(val / p.major)) < 1e-6;
    if (!big && step < 2.4) continue;
    pen.line([r, Y(val)], [r - r * (big ? 1 : 0.55), Y(val)], C.mechanismDark, big ? 1 : 0.8);
    if (big && p.numbers) pen.text(r, Y(val), String(Number(val.toFixed(6))), { anchor: "start", dx: 5 });
  }
}
/** Liquid surface with a concave meniscus whose bottom is at y: the reading. */
const meniscus = (r: number, y: number, d: number): Pt[] => Array.from({ length: 13 }, (_, k) => { const t = -1 + k / 6; return [t * r, y + d * t * t] as Pt; });

sketch<GradProps>({
  type: "measuringCylinder", aliases: ["graduatedCylinder"], category: "chemistry",
  description: "Measuring cylinder standing on the origin, with numbered graduations. The bottom of its meniscus sits exactly at `volume` on the scale. Refs volume and capacity (plain numbers in the scale's unit); mark(v) is the point on the right wall at scale value v.",
  options: { capacity: "full-scale volume (default 100)", volume: "volume of liquid shown (default 60)", major: "numbered step (default capacity/5)", minor: "tick step (default major/5)", numbers: "show the numbers (default true)", w: "tube width (default 0.5)", h: "height (default 2.2)", liquid: "liquid colour (default bodyFill)" },
  anchors: ["mouth", "surface", "mark(v)"], anchorArgs: { mark: "number" }, hooks: ["outline"], frame: "scale",
  props: (s, ctx) => gradProps(s, ctx, { w: 0.5, h: 2.2, capacity: 100, value: 60, key: "volume" }),
  draw: (pen, p) => {
    const r = p.w / 2, foot = p.h * 0.04, y0 = foot + pen.px(11), y1 = p.h * 0.9, Y = (x: number) => y0 + (y1 - y0) * x / p.capacity, men = meniscus(r, Y(p.value), Math.min(pen.px(3), r * 0.3));
    if (p.value > 0) pen.fill([[-r, y0], [r, y0], ...[...men].reverse()], p.liquid).poly(men, SURF, 1.2);
    pen.fill(rrect(0, foot / 2, p.w * 1.9, foot, foot / 2), C.mechanismFill, GLASS, 1).poly([[-r, foot], [-r, p.h]], GLASS, 1.6).poly([[-r, y0], [r, y0]], GLASS, 1.6).poly([[r, foot], [r, p.h]], GLASS, 1.6);
    pen.line([-r, p.h], [-r - pen.px(5), p.h + pen.px(2)], GLASS, 1.6);
    graduations(pen, p, r, Y);
    pen.body([[-r, foot], [r, foot], [r, p.h], [-r, p.h]]).anchor("center", 0, p.h / 2).anchor("bottom", 0, 0).anchor("top", 0, p.h).anchor("mouth", 0, p.h).anchor("surface", 0, Y(p.value));
    pen.argAnchors.mark = x => x >= 0 && x <= p.capacity ? pen.at(r, Y(x)) : undefined;
    pen.refs.volume = { value: p.value, dim: DIMLESS }; pen.refs.capacity = { value: p.capacity, dim: DIMLESS };
    pen.setLabel(-r, p.h * 0.5, ["left", "above-left", "below-left"]);
  },
});
addSample("measuringCylinder", (id, c, r) => [{ id, type: "measuringCylinder", at: P(c.x, c.y - 1.15), volume: between(r, 25, 85), h: 2.3 }]);

sketch<GradProps & { flow: boolean }>({
  type: "burette", aliases: ["buret"], category: "chemistry",
  description: "Burette with its tap and jet; the origin is the jet tip, where drops leave. Numbers run downward from 0 at the top, and the meniscus sits exactly at `reading`. Refs reading and capacity; mark(v) is the point on the right wall at scale value v; `tap` and `mouth` are anchors too.",
  options: { capacity: "full scale (default 50)", reading: "scale reading of the meniscus (default 20)", major: "numbered step (default capacity/5)", minor: "tick step (default major/5)", numbers: "show the numbers (default true)", w: "tube width (default 0.26)", h: "overall height (default 2.6)", liquid: "liquid colour (default bodyFill)", open: "tap open, with a drop at the jet (default false)" },
  anchors: ["tip", "tap", "mouth", "surface", "mark(v)"], anchorArgs: { mark: "number" }, hooks: ["outline"], frame: "scale",
  props: (s, ctx) => ({ ...gradProps(s, ctx, { w: 0.26, h: 2.6, capacity: 50, value: 20, key: "reading" }), flow: boolProp(s, "open") }),
  draw: (pen, p) => {
    const r = p.w / 2, H = p.h, yt = H * 0.17, y0 = H * 0.265, y1 = H * 0.94, j = r * 0.28, Y = (x: number) => y1 - (y1 - y0) * x / p.capacity, men = meniscus(r, Y(p.value), Math.min(pen.px(3), r * 0.4));
    const low: Pt[] = [[j, yt], [r, H * 0.225]];
    pen.fill([[-j, 0], [j, 0], ...low, ...[...men].reverse(), [-r, H * 0.225], [-j, yt]], p.liquid).poly(men, SURF, 1.2);
    for (const s of [1, -1]) pen.poly([[s * j * 0.6, 0], [s * j, H * 0.05], [s * j, yt], [s * r, H * 0.225], [s * r, H]], GLASS, 1.4);
    // Stopcock: barrel across the tube and its handle (horizontal = closed, vertical = open).
    pen.fill(rrect(0, H * 0.125, r * 2.2, H * 0.045, H * 0.015), C.mechanismFill, GLASS);
    p.flow ? pen.fill(rrect(r * 1.5, H * 0.125, r * 0.7, H * 0.09, r * 0.2), C.mechanismMid, GLASS, 1) : pen.fill(rrect(r * 2.1, H * 0.125, r * 2, H * 0.035, H * 0.012), C.mechanismMid, GLASS, 1);
    if (p.flow) pen.fill([[0, -pen.px(3)], ...ell(0, -pen.px(9), pen.px(2.5), pen.px(2.5), 30 * DEG, -210 * DEG, 14)], SURF, SURF, 1);
    graduations(pen, p, r, Y);
    pen.body([[-j, 0], [j, 0], ...low, [r, H], [-r, H], [-r, H * 0.225], [-j, yt]]).anchor("tip", 0, 0).anchor("bottom", 0, 0).anchor("tap", 0, H * 0.125).anchor("mouth", 0, H).anchor("top", 0, H).anchor("center", 0, H / 2).anchor("surface", 0, Y(p.value));
    pen.argAnchors.mark = x => x >= 0 && x <= p.capacity ? pen.at(r, Y(x)) : undefined;
    pen.refs.reading = { value: p.value, dim: DIMLESS }; pen.refs.capacity = { value: p.capacity, dim: DIMLESS };
    pen.setLabel(-r, H * 0.55, ["left", "above-left", "below-left"]);
  },
});
addSample("burette", (id, c, r) => [{ id, type: "burette", at: P(c.x, c.y - 1.2), h: 2.5, reading: between(r, 5, 40), open: r() < 0.5 }]);

// --- apparatus -----------------------------------------------------------------------------------------

sketch<{ L: number; w: number }>({
  type: "condenser", aliases: ["liebigCondenser"], category: "chemistry",
  description: "Liebig condenser along x (rotate it for the usual downward slope): an inner tube through a water jacket. Vapour enters at vapourIn (left) and distillate leaves at distillateOut (right); cooling water enters the lower port near the outlet (waterIn) and leaves the upper port near the inlet (waterOut), in counterflow. Origin at the centre.",
  options: { L: "overall length (default 3)", w: "jacket diameter (default 0.5)" },
  anchors: ["vapourIn", "distillateOut", "waterIn", "waterOut"], hooks: ["outline"], frame: "all",
  props: (s, ctx) => ({ L: lengthProp(s, "L", ctx, { default: 3, positive: true }), w: lengthProp(s, "w", ctx, { default: 0.5, positive: true }) }),
  draw: (pen, p) => {
    const a = p.L / 2, j = a * 0.72, r = p.w / 2, t = r * 0.36, port = r * 1.9, pw = r * 0.3, xi = j * 0.78, xo = -j * 0.78, tp = r * 0.55;
    const jacket: Pt[] = [[-j, -t], [-j + tp, -r], [xi - pw, -r], [xi - pw, -port], [xi + pw, -port], [xi + pw, -r], [j - tp, -r], [j, -t], [j, t], [j - tp, r], [xo + pw, r], [xo + pw, port], [xo - pw, port], [xo - pw, r], [-j + tp, r], [-j, t]];
    pen.fill(jacket, LIQUID).fill(box(0, 0, p.L, 2 * t), C.white);
    // Wall lines, leaving the ports and the tube ends open.
    pen.poly([[-j, -t], [-j + tp, -r], [xi - pw, -r], [xi - pw, -port]], GLASS).poly([[xi + pw, -port], [xi + pw, -r], [j - tp, -r], [j, -t]], GLASS).poly([[j, t], [j - tp, r], [xo + pw, r], [xo + pw, port]], GLASS).poly([[xo - pw, port], [xo - pw, r], [-j + tp, r], [-j, t]], GLASS);
    pen.line([-a, t], [a, t], GLASS, 1.4).line([-a, -t], [a, -t], GLASS, 1.4);
    pen.body([[-j, -r], [j, -r], [j, r], [-j, r]]).anchor("center", 0, 0).anchor("left", -a, 0).anchor("right", a, 0).anchor("vapourIn", -a, 0).anchor("distillateOut", a, 0).anchor("waterIn", xi, -port).anchor("waterOut", xo, port);
    pen.setLabel(j * 0.1, r, ["above", "above-right", "below"]);
  },
});
addSample("condenser", (id, c, r) => [{ id, type: "condenser", at: P(c.x, c.y), L: 3.1, w: 0.6, rotation: pickOf(r, [0, -15]) }]);

sketch<{ h: number; flame: boolean }>({
  type: "bunsenBurner", aliases: ["burner"], category: "chemistry",
  description: "Bunsen burner standing on the origin: base, gas inlet on the left, collar with its air hole, barrel, and a blue flame with an inner cone. Anchors: barrelTop, flameTip, gasInlet.",
  options: { h: "height without the flame (default 1.2)", flame: "draw the flame (default true)" },
  anchors: ["barrelTop", "flameTip", "gasInlet"], frame: "scale",
  props: (s, ctx) => ({ h: lengthProp(s, "h", ctx, { default: 1.2, positive: true }), flame: boolProp(s, "flame", true) }),
  draw: (pen, p) => {
    const h = p.h, b = h * 0.075, F = h * 0.75;
    const flame = (w: number, H: number): Pt[] => [...bez([0, h + H], [w * 0.35, h + H * 0.7], [w, h + H * 0.45], [w * 0.72, h], 12), ...bez([-w * 0.72, h], [-w, h + H * 0.45], [-w * 0.35, h + H * 0.7], [0, h + H], 12)];
    if (p.flame) pen.fill(flame(b * 2, F), LIQUID, SURF, 1.2).fill(flame(b * 1.15, F * 0.5), C.white, SURF, 1);
    pen.fill([[-h * 0.42, 0], [h * 0.42, 0], [h * 0.38, h * 0.08], [b * 1.7, h * 0.15], [-b * 1.7, h * 0.15], [-h * 0.38, h * 0.08]], C.mechanismFill, GLASS);
    pen.fill(box(-b * 1.5 - h * 0.16, h * 0.21, h * 0.32, b * 0.8), C.mechanismFill, GLASS, 1);
    pen.fill(box(0, h * 0.58, 2 * b, h * 0.84), C.mechanismFill, GLASS);
    pen.fill(rrect(0, h * 0.34, b * 3, h * 0.17, b * 0.2), C.steel, GLASS, 1).circle(0, h * 0.34, b * 0.55, C.white, GLASS);
    pen.anchor("bottom", 0, 0).anchor("barrelTop", 0, h).anchor("flameTip", 0, p.flame ? h + F : h).anchor("gasInlet", -b * 1.5 - h * 0.32, h * 0.21);
    pen.setLabel(b * 1.5, h * 0.5, ["right", "below-right", "left"], 2);
  },
});
addSample("bunsenBurner", (id, c, r) => [{ id, type: "bunsenBurner", at: P(c.x, c.y - 1.1), h: between(r, 1.15, 1.35) }]);

sketch<{ h: number; clampH: number; arm: number; kind: "clamp" | "ring"; grip: number }>({
  type: "retortStand", aliases: ["clampStand", "ringStand"], category: "chemistry",
  description: "Retort stand: a heavy base, a rod, and a boss with an arm to the right that ends in a clamp (two padded jaws, seen from the front) or a support ring. The origin is the foot of the rod on the bench. `clamp` is the middle of the jaws or ring, where the axis of the held apparatus goes; list the stand in that part's mayTouch.",
  options: { h: "rod height (default 2.8)", clampHeight: "height of the arm (default 0.7 h)", arm: "distance from the rod to the middle of the jaws (default 1)", kind: "clamp (default) | ring", grip: "gap between the jaws, or ring diameter (default 0.26 clamp, 0.6 ring)" },
  anchors: ["clamp", "rodTop", "boss"], frame: "none",
  props: (s, ctx) => { const h = lengthProp(s, "h", ctx, { default: 2.8, positive: true }), kind = enumProp(s, "kind", ["clamp", "ring"] as const, "clamp"); const p = { h, clampH: lengthProp(s, "clampHeight", ctx, { default: 0.7 * h, positive: true }), arm: lengthProp(s, "arm", ctx, { default: 1, positive: true }), kind, grip: lengthProp(s, "grip", ctx, { default: kind === "clamp" ? 0.26 : 0.6, positive: true }) }; if (p.clampH > h) bad(s, `The clamp of "${s.id}" is above the top of its rod`); if (p.grip / 2 > p.arm * 0.8) bad(s, `The jaws of "${s.id}" are too wide for its arm`); return p; },
  draw: (pen, p) => {
    const t = Math.max(p.h * 0.012, pen.px(1.6)), y = p.clampH, g = p.grip / 2, b = p.h * 0.03;
    pen.fill(box(p.h * 0.09, b / 2, p.h * 0.36, b), C.mechanismMid, GLASS, 1).fill(box(0, (p.h + b) / 2, 2 * t, p.h - b), C.steel, GLASS, 1);
    if (p.kind === "ring") { pen.fill(box((p.arm - g) / 2, y, p.arm - g, 1.4 * t), C.steel, GLASS, 1).fill(box(p.arm, y, 2 * g, 1.6 * t), C.steel, GLASS, 1); }
    else {
      const jw = Math.max(p.h * 0.012, pen.px(2.5)), jh = Math.max(p.h * 0.022, pen.px(5));
      pen.fill(box((p.arm - g - jw) / 2, y, p.arm - g - jw, 1.4 * t), C.steel, GLASS, 1);
      for (const s of [1, -1]) pen.fill(box(p.arm + s * (g + jw / 2), y, jw, 2 * jh), C.mechanismMid, GLASS, 1);
    }
    pen.fill(box(0, y, 5 * t, 5 * t), C.mechanismMid, GLASS, 1);
    pen.anchor("bottom", 0, 0).anchor("clamp", p.arm, y).anchor("rodTop", 0, p.h).anchor("boss", 0, y).anchor("top", 0, p.h);
    pen.setLabel(-t, p.h * 0.45, ["left", "right"]);
  },
});
addSample("retortStand", (id, c, r) => [{ id, type: "retortStand", at: P(c.x - 0.6, c.y - 1.2), h: 2.5, arm: 1.1, kind: pickOf(r, ["clamp", "ring"] as const) }]);

sketch<{ w: number; h: number }>({
  type: "tripod", aliases: ["tripodGauze"], category: "chemistry",
  description: "Heating tripod with a wire gauze on top; the origin is on the bench midway between its legs and `top` is the middle of the gauze, where a vessel stands.",
  options: { w: "width of the top (default 1.3)", h: "height (default 1.4)" }, frame: "none",
  props: (s, ctx) => ({ w: lengthProp(s, "w", ctx, { default: 1.3, positive: true }), h: lengthProp(s, "h", ctx, { default: 1.4, positive: true }) }),
  draw: (pen, p) => {
    const a = p.w / 2, g = pen.px(4), y = p.h - g;
    for (const s of [1, -1]) pen.line([s * a * 0.8, y - pen.px(3)], [s * a, 0], GLASS, 2.5);
    pen.line([a * 0.12, y - pen.px(3)], [a * 0.12, p.h * 0.1], C.steel, 2);
    pen.fill(box(0, y - pen.px(2.5), p.w * 0.9, pen.px(3)), C.mechanismMid, GLASS, 1).fill(box(0, p.h - g / 2 - pen.px(0.5), p.w * 1.02, g - pen.px(1)), C.surfaceFill, GLASS, 1);
    pen.anchor("bottom", 0, 0).anchor("top", 0, p.h).setLabel(a * 0.95, p.h * 0.5, ["right", "left"], 3);
  },
});
addSample("tripod", (id, c) => [{ id, type: "tripod", at: P(c.x, c.y - 1), w: 1.6, h: 1.8 }]);

sketch<{ kind: "filter" | "separating"; w: number; h: number; level: number; paper: boolean; liquid: string }>({
  type: "funnel", aliases: ["filterFunnel", "separatingFunnel"], category: "chemistry",
  description: "Filter funnel (with optional filter paper) or separating funnel with two liquid layers and a tap. The origin is the tip of the stem; `mouth` is the centre of the opening and `surface` the liquid surface.",
  options: { kind: "filter (default) | separating", w: "width (default 1)", h: "height (default 1.5 filter, 2 separating)", level: "liquid level as a fraction of the cone or bulb, 0-0.95 (default 0.5)", paper: "filter paper in a filter funnel (default true)", liquid: "liquid colour; for separating, the lower layer (default bodyFill)" },
  anchors: ["tip", "mouth", "surface", "tap"], hooks: ["outline"], frame: "scale",
  props: (s, ctx) => { const kind = enumProp(s, "kind", ["filter", "separating"] as const, s.type === "separatingFunnel" ? "separating" : "filter"); return { kind, w: lengthProp(s, "w", ctx, { default: 1, positive: true }), h: lengthProp(s, "h", ctx, { default: kind === "filter" ? 1.5 : 2, positive: true }), level: levelProp(s, ctx), paper: boolProp(s, "paper", true), liquid: colorProp(s, "liquid", LIQUID) }; },
  draw: (pen, p) => {
    const r = p.w / 2, H = p.h, t = p.w * 0.06;
    if (p.kind === "filter") {
      const yc = H - r * 1.1, X = (y: number) => t + (r - t) * (y - yc) / (H - yc), yl = yc + (H - yc) * p.level;
      if (p.level > 0) pen.fill([[-X(yl), yl], [-t, yc], [t, yc], [X(yl), yl]], p.liquid).line([-X(yl), yl], [X(yl), yl], SURF, 1.2);
      if (p.paper) pen.poly([[-r * 0.8, yc + (H - yc) * 0.86], [0, yc + (H - yc) * 0.02], [r * 0.8, yc + (H - yc) * 0.86]], C.component, 1.2, true);
      for (const s of [1, -1]) pen.poly([[s * r, H], [s * t, yc], [s * t, s > 0 ? pen.px(5) : 0]], GLASS, 1.6);
      pen.body([[-r, H], [-t, yc], [-t, 0], [t, 0], [t, yc], [r, H]]).anchor("mouth", 0, H).anchor("surface", 0, yl).anchor("tap", 0, yc);
    } else {
      const yb = H * 0.3, yt = H * 0.86, bodyH = yt - yb, prof: Pt[] = [...bez([t, yb], [r * 0.4, yb + bodyH * 0.25], [r, yb + bodyH * 0.35], [r, yb + bodyH * 0.66], 14), ...bez([r, yb + bodyH * 0.66], [r, yb + bodyH * 0.95], [t * 1.6, yt - bodyH * 0.02], [t * 1.6, yt], 12).slice(1), [t * 1.6, H]];
      const layer = (y0: number, y1: number, color: string) => { const rs = [[halfAt(prof, y0), y0] as Pt, ...prof.filter(([, y]) => y > y0 && y < y1), [halfAt(prof, y1), y1] as Pt]; pen.fill([...rs, ...rs.map(([x, y]) => [-x, y] as Pt).reverse()], color); };
      const yl = yb + bodyH * p.level, ym = yb + (yl - yb) * 0.5;
      if (p.level > 0) { layer(yb, ym, p.liquid); layer(ym, yl, C.surfaceFill); for (const y of [ym, yl]) pen.line([-halfAt(prof, y), y], [halfAt(prof, y), y], SURF, 1.2); }
      for (const s of [1, -1]) pen.poly([[s * t * 0.7, 0], [s * t, H * 0.1], ...prof.map(([x, y]) => [s * x, y] as Pt)], GLASS, 1.6);
      pen.fill(rrect(0, H * 0.2, t * 3.4, H * 0.06, t * 0.4), C.mechanismFill, GLASS).fill(rrect(t * 3, H * 0.2, t * 2.6, H * 0.04, t * 0.4), C.mechanismMid, GLASS, 1);
      pen.fill([[-t * 1.4, H - t], [t * 1.4, H - t], [t * 2, H + t], [-t * 2, H + t]], C.steel, GLASS, 1);
      pen.body([[-t, 0], [t, 0], ...prof, ...prof.map(([x, y]) => [-x, y] as Pt).reverse()]).anchor("mouth", 0, H).anchor("surface", 0, yl).anchor("tap", 0, H * 0.2);
    }
    pen.anchor("tip", 0, 0).anchor("bottom", 0, 0).anchor("center", 0, H * 0.6).setLabel(r, H * 0.75, ["right", "left", "above-right", "below-right"]);
  },
});
addSample("funnel", (id, c) => [{ id, type: "funnel", at: P(c.x - 0.8, c.y - 0.9), w: 1.3, h: 1.8 }, { id: `${id}_s`, type: "funnel", kind: "separating", at: P(c.x + 0.9, c.y - 1.25), w: 1, h: 2.3 }]);

sketch<{ h: number; w: number; min: number; max: number; value: number; major: number; numbers: boolean; color: string }>({
  type: "thermometer", category: "chemistry",
  description: "Liquid-in-glass thermometer; the origin is the centre of the bulb. The column ends exactly at `value` on the scale from `min` to `max`. Ref value (plain number); mark(v) is the point on the right of the stem at scale value v, `reading` the top of the column.",
  options: { min: "bottom of the scale (default 0)", max: "top of the scale (default 100)", value: "temperature shown (default 60)", major: "numbered step (default a fifth of the range)", numbers: "show the numbers (default true)", h: "height from bulb to top (default 2.2)", w: "stem width (default 0.16)", color: "liquid colour (default force)" },
  keys: ["min", "max", "value", "major", "numbers", "h", "w"], anchors: ["bulb", "reading", "mark(v)"], anchorArgs: { mark: "number" }, hooks: ["outline"], frame: "none",
  props: (s, ctx) => {
    const min = numProp(s, "min", ctx, { default: 0 }), max = numProp(s, "max", ctx, { default: 100 }), value = numProp(s, "value", ctx, { default: min + 0.6 * (max - min) });
    if (!(max > min) || value < min || value > max) bad(s, `"${s.id}" needs min < max and a value between them`, undefined, { min, max, value });
    const major = numProp(s, "major", ctx, { default: (max - min) / 5 }); if (!(major > 0) || (max - min) / major > 25) bad(s, `"major" of "${s.id}" must give at most 25 steps`);
    return { h: lengthProp(s, "h", ctx, { default: 2.2, positive: true }), w: lengthProp(s, "w", ctx, { default: 0.16, positive: true }), min, max, value, major, numbers: boolProp(s, "numbers", true), color: colorProp(s, "color", C.force) };
  },
  draw: (pen, p) => {
    const r = p.w / 2, R = p.w * 0.85, a = Math.asin(r / R), y0 = R * 1.9, y1 = p.h - r * 2.2, Y = (x: number) => y0 + (y1 - y0) * (x - p.min) / (p.max - p.min);
    const out: Pt[] = [...ell(0, 0, R, R, Math.PI / 2 + a, 5 * Math.PI / 2 - a, 40), ...ell(0, p.h - r, r, r, 0, Math.PI, 14)];
    pen.fill(out, C.white).fill(box(0, Y(p.value) / 2, r * 0.7, Y(p.value)), p.color).circle(0, 0, R * 0.72, p.color, p.color).loop(out, GLASS, 1.4).body(out);
    const n = Math.round((p.max - p.min) / p.major), m = pen.toPx((y1 - y0) / n) > 24 ? 5 : 1;
    for (let k = 0; k <= n * m; k++) { const x = p.min + k * p.major / m, big = k % m === 0; if (x > p.max + 1e-9) break; pen.line([r, Y(x)], [r + pen.px(big ? 6 : 3), Y(x)], C.mechanismDark, big ? 1 : 0.8); if (big && p.numbers) pen.text(r, Y(x), String(Number(x.toFixed(6))).replace("-", "−"), { anchor: "start", dx: 10 }); }
    pen.anchor("bulb", 0, 0).anchor("center", 0, p.h / 2).anchor("top", 0, p.h).anchor("bottom", 0, -R).anchor("reading", 0, Y(p.value));
    pen.argAnchors.mark = x => x >= p.min && x <= p.max ? pen.at(r, Y(x)) : undefined;
    pen.refs.value = { value: p.value, dim: DIMLESS }; pen.setLabel(-r, p.h * 0.6, ["left", "above-left", "below-left"]);
  },
});
addSample("thermometer", (id, c, r) => [{ id, type: "thermometer", at: P(c.x, c.y - 0.95), h: 2.1, value: between(r, 10, 90) }]);

// --- electrochemical cell ------------------------------------------------------------------------------

interface CellProps { kind: "galvanic" | "electrolytic"; w: number; h: number; left?: string; right?: string; sl?: string; sr?: string; bridge?: string; el: string; er: string }
sketch<CellProps>({
  type: "electrochemicalCell", aliases: ["galvanicCell", "voltaicCell", "electrolyticCell"], category: "chemistry",
  description: "Electrochemical cell, origin at the middle of its base. galvanic: two half-cells in beakers joined by a salt bridge, anode on the left. electrolytic: one vessel with two electrodes. Electrode names go on the electrodes' upper part, ion names in the solutions. Wire a meter or source between the electrode tips `anode` (left) and `cathode` (right).",
  options: { kind: "galvanic (default) | electrolytic", w: "overall width (default 3)", h: "overall height (default 2)", leftElectrode: "text beside the left electrode, e.g. Zn", rightElectrode: "text beside the right electrode, e.g. Cu", leftSolution: "text in the left solution, e.g. Zn^{2+}", rightSolution: "text in the right solution, e.g. Cu^{2+}", bridge: "text above the salt bridge, e.g. KNO_3", leftColor: "left electrode colour (default steel)", rightColor: "right electrode colour (default acceleration, a copper brown; steel for electrolytic)" },
  anchors: ["anode", "cathode", "bridgeTop", "leftSurface", "rightSurface"], hooks: ["outline"], frame: "none",
  props: (s, ctx) => ({ kind: enumProp(s, "kind", ["galvanic", "electrolytic"] as const, s.type === "electrolyticCell" ? "electrolytic" : "galvanic"), w: lengthProp(s, "w", ctx, { default: 3, positive: true }), h: lengthProp(s, "h", ctx, { default: 2, positive: true }), left: textProp(s, "leftElectrode"), right: textProp(s, "rightElectrode"), sl: textProp(s, "leftSolution"), sr: textProp(s, "rightSolution"), bridge: textProp(s, "bridge"), el: colorProp(s, "leftColor", C.steel), er: colorProp(s, "rightColor", s.kind === "electrolytic" || s.type === "electrolyticCell" ? C.steel : C.acceleration) }),
  draw: (pen, p) => {
    const gal = p.kind === "galvanic", W = p.w, H = p.h, bw = gal ? W * 0.4 : W, bh = H * 0.62, lv = bh * 0.72, ew = W * 0.045, xe = gal ? W * 0.385 : W * 0.3, eb = bh * 0.2;
    const vessels = gal ? [-W * 0.3, W * 0.3] : [0];
    for (const cx of vessels) {
      const r = bw / 2, q = r * 0.1, prof: Pt[] = [[cx - r, bh], ...ell(cx - r + q, q, q, q, Math.PI, 1.5 * Math.PI, 6), ...ell(cx + r - q, q, q, q, -Math.PI / 2, 0, 6), [cx + r, bh]];
      pen.fill([[cx - r, lv], ...prof.filter(([, y]) => y < lv), [cx + r, lv]], LIQUID).line([cx - r, lv], [cx + r, lv], SURF, 1.2).poly(prof, GLASS, 1.6);
    }
    for (const [x, col] of [[-xe, p.el], [xe, p.er]] as const) pen.fill(box(x, (eb + H) / 2, 2 * ew, H - eb), col, C.ink, 1);
    if (gal) {
      // Salt bridge: an inverted U dipping into both solutions, with porous plugs.
      const t = W * 0.028, xb = W * 0.17, yb = bh * 1.24, y0 = lv * 0.55, ro = t * 2.4;
      const U = (d: number): Pt[] => { const x = xb + d, y = yb + d, q = ro + d; return [[-x, y0], ...ell(-x + q, y - q, q, q, Math.PI, Math.PI / 2, 8), ...ell(x - q, y - q, q, q, Math.PI / 2, 0, 8), [x, y0]]; };
      const outer = U(t), inner = U(-t), all = [...outer, ...[...inner].reverse()];
      pen.fill(all, C.surfaceFill, GLASS, 1.4);
      for (const s of [1, -1]) pen.fill(box(s * xb, y0 + t * 0.9, 2 * t, t * 1.8), C.component, GLASS, 1);
      pen.anchor("bridgeTop", 0, yb + t);
      if (p.bridge) pen.text(0, yb + t, p.bridge, { dy: 10 });
    } else pen.anchor("bridgeTop", 0, bh);
    // Electrode names outside the electrodes, above the beakers; ion names low in the solutions.
    const yn = Math.max((bh + H) / 2, bh + pen.px(10));
    if (p.left) pen.text(-xe - ew, yn, p.left, { anchor: "end", dx: -5 });
    if (p.right) pen.text(xe + ew, yn, p.right, { anchor: "start", dx: 5 });
    const xs = gal ? W * 0.22 : W * 0.13, ys = gal ? Math.max(eb * 0.75, pen.px(10.5)) : lv * 0.45;
    if (p.sl) pen.text(-xs, ys, p.sl);
    if (p.sr) pen.text(xs, ys, p.sr);
    pen.body([[-W / 2, 0], [W / 2, 0], [W / 2, bh], [-W / 2, bh]]);
    pen.anchor("anode", -xe, H).anchor("cathode", xe, H).anchor("bottom", 0, 0).anchor("center", 0, bh / 2).anchor("leftSurface", vessels[0]! - bw * 0.2, lv).anchor("rightSurface", vessels[vessels.length - 1]! + bw * 0.2, lv);
    pen.setLabel(0, 0, ["below", "below-right", "below-left"]);
  },
});
addSample("electrochemicalCell", (id, c, r) => [{ id, type: "electrochemicalCell", at: P(c.x, c.y - 1), w: 3.1, h: 2, ...pickOf(r, [{ leftElectrode: "Zn", rightElectrode: "Cu", leftSolution: "Zn^{2+}", rightSolution: "Cu^{2+}", bridge: "salt bridge" }, { kind: "electrolytic", leftElectrode: "+", rightElectrode: "−", leftSolution: "Cl^-", rightSolution: "Na^+" }]) }]);

// --- atoms ------------------------------------------------------------------------------------------------

sketch<{ nucleus?: string; shells: number[]; r: number; rn: number; color: string }>({
  type: "atomShells", aliases: ["bohrAtom", "bohrModel", "electronShells"], category: "chemistry",
  description: "Shell (Bohr) model of an atom or ion: a nucleus with text and one ring per shell carrying its electrons, paired as in school diagrams (up to 8 as pairs at the four compass points; more are spread evenly). shell(k) is the right-hand point of shell k (1 = innermost). Refs: electrons (total), outer (electrons in the last shell).",
  options: { shells: "electrons per shell, inside out, e.g. [2, 8, 1]", nucleus: "text in the nucleus, e.g. Na or 11p", r: "radius of the outer shell (default 1.1)", nucleusRadius: "default 0.26 r", color: "electron colour (default rayAlt)" },
  keys: ["shells", "nucleus", "r", "nucleusRadius"], anchors: ["nucleus", "shell(k)"], anchorArgs: { shell: "number" }, hooks: ["outline", "radius"], frame: "none",
  props: (s, ctx) => {
    const shells = numList(s, "shells", ctx, { min: 1, max: 7, lo: 0, hi: 32, integer: true }), r = lengthProp(s, "r", ctx, { default: 1.1, positive: true });
    shells.forEach((n, k) => { if (n > 2 * (k + 1) ** 2) bad(s, `Shell ${k + 1} of "${s.id}" cannot hold ${n} electrons (at most ${2 * (k + 1) ** 2})`); });
    return { shells, nucleus: textProp(s, "nucleus"), r, rn: lengthProp(s, "nucleusRadius", ctx, { default: 0.26 * r, positive: true }), color: colorProp(s, "color", C.rayAlt) };
  },
  draw: (pen, p) => {
    const n = p.shells.length, R = (k: number) => p.rn + (p.r - p.rn) * (k + 1) / n, e = 3;
    if (pen.toPx(R(0) - p.rn) < 9) bad({ id: "atom" }, "The shells are closer than 9 px on screen", "Enlarge r or show fewer shells.");
    for (let k = n - 1; k >= 0; k--) pen.circle(0, 0, R(k), "none", C.component);
    const nuc = ring(0, 0, p.rn);
    pen.circle(0, 0, p.rn, C.surfaceFill, C.mechanismDark);
    if (p.nucleus) pen.fit(0, 0, p.nucleus, nuc, 12);
    p.shells.forEach((m, k) => {
      const rk = R(k), at = (a: number) => pen.dot(rk * Math.cos(a), rk * Math.sin(a), p.color, e), half = (e + 1.4) / pen.toPx(rk);
      if (m === 2 && k === 0) { at(Math.PI / 2 + half); at(Math.PI / 2 - half); return; }
      if (m <= 8) { const order = [90, 0, 270, 180], slots = [0, 0, 0, 0]; for (let j = 0; j < m; j++) slots[j % 4]!++; slots.forEach((c, q) => { const a = order[q]! * DEG; if (c === 1) at(a); if (c === 2) { at(a + half); at(a - half); } }); }
      else { if (2 * Math.PI * pen.toPx(rk) / m < 2 * e + 1.5) bad({ id: "atom" }, `${m} electrons do not fit on shell ${k + 1}`, "Enlarge r."); for (let j = 0; j < m; j++) at(Math.PI / 2 + 2 * Math.PI * j / m); }
    });
    pen.radius = p.r; pen.body(ring(0, 0, p.r)).anchor("center", 0, 0).anchor("nucleus", 0, 0);
    pen.argAnchors.shell = k => Number.isInteger(k) && k >= 1 && k <= n ? pen.at(R(k - 1), 0) : undefined;
    pen.refs.electrons = { value: p.shells.reduce((a, b) => a + b, 0), dim: DIMLESS }; pen.refs.outer = { value: p.shells[n - 1]!, dim: DIMLESS };
    pen.setLabel(0, p.r, ["above", "below", "above-right"], 3);
  },
});
addSample("atomShells", (id, c, r) => [{ id, type: "atomShells", at: P(c.x, c.y), r: 1.15, ...pickOf(r, [{ shells: [2, 8, 1], nucleus: "Na" }, { shells: [2, 4], nucleus: "C" }, { shells: [2, 8, 7], nucleus: "Cl" }]) }]);

// --- structural formulas -------------------------------------------------------------------------------------

type BondKind = 1 | 2 | 3 | "wedge" | "hash" | "dotted";
interface Atom { el: string; x: number; y: number; lp: number; charge?: string }
interface MolProps { atoms: Atom[]; bonds: [number, number, BondKind][]; unit: number; size: number; preset?: string }
const pol = (a: number, r = 1): Pt => [r * Math.cos(a * DEG), r * Math.sin(a * DEG)];
type Tmpl = { a: [string, number, number, number?][]; b: [number, number, BondKind?][] };
const hex = (k: number): Pt => pol(90 - 60 * k);
/** Ready-made molecules, in units of one bond length. Bond angles are the measured ones where the molecule is planar. */
export const MOLECULES: Record<string, Tmpl> = {
  water: { a: [["O", 0, 0, 2], ["H", ...pol(-90 - 52.25)], ["H", ...pol(-90 + 52.25)]], b: [[0, 1], [0, 2]] },
  carbonDioxide: { a: [["C", 0, 0], ["O", -1.1, 0, 2], ["O", 1.1, 0, 2]], b: [[0, 1, 2], [0, 2, 2]] },
  ammonia: { a: [["N", 0, 0, 1], ["H", ...pol(205)], ["H", ...pol(-35)], ["H", ...pol(-100)]], b: [[0, 1], [0, 2, "hash"], [0, 3, "wedge"]] },
  methane: { a: [["C", 0, 0], ["H", 0, 1], ["H", ...pol(199.5)], ["H", ...pol(-20)], ["H", ...pol(-70)]], b: [[0, 1], [0, 2], [0, 3, "hash"], [0, 4, "wedge"]] },
  ethane: { a: [["C", -0.5, 0], ["C", 0.5, 0], ["H", -0.5, 1], ["H", -0.5, -1], ["H", -1.5, 0], ["H", 0.5, 1], ["H", 0.5, -1], ["H", 1.5, 0]], b: [[0, 1], [0, 2], [0, 3], [0, 4], [1, 5], [1, 6], [1, 7]] },
  ethene: { a: [["C", -0.55, 0], ["C", 0.55, 0], ["H", -0.55 + pol(121.3)[0], pol(121.3)[1]], ["H", -0.55 + pol(-121.3)[0], pol(-121.3)[1]], ["H", 0.55 + pol(58.7)[0], pol(58.7)[1]], ["H", 0.55 + pol(-58.7)[0], pol(-58.7)[1]]], b: [[0, 1, 2], [0, 2], [0, 3], [1, 4], [1, 5]] },
  ethyne: { a: [["C", -0.55, 0], ["C", 0.55, 0], ["H", -1.55, 0], ["H", 1.55, 0]], b: [[0, 1, 3], [0, 2], [1, 3]] },
  ethanol: { a: [["C", -1, 0], ["C", 0, 0], ["O", 1, 0, 2], ["H", -1, 1], ["H", -1, -1], ["H", -2, 0], ["H", 0, 1], ["H", 0, -1], ["H", 2, 0]], b: [[0, 1], [1, 2], [0, 3], [0, 4], [0, 5], [1, 6], [1, 7], [2, 8]] },
  ethanoicAcid: { a: [["C", -0.6, 0], ["C", 0.4, 0], ["O", 0.4 + pol(60)[0], pol(60)[1], 2], ["O", 0.4 + pol(-60)[0], pol(-60)[1], 2], ["H", 1.4 + pol(-60)[0], pol(-60)[1]], ["H", -0.6, 1], ["H", -0.6, -1], ["H", -1.6, 0]], b: [[0, 1], [1, 2, 2], [1, 3], [3, 4], [0, 5], [0, 6], [0, 7]] },
  benzene: { a: Array.from({ length: 6 }, (_, k) => ["", ...hex(k)] as [string, number, number]), b: [[0, 1, 2], [1, 2], [2, 3, 2], [3, 4], [4, 5, 2], [5, 0]] },
  phenol: { a: [...Array.from({ length: 6 }, (_, k) => ["", ...hex(k)] as [string, number, number]), ["OH", 0, 2]], b: [[0, 1, 2], [1, 2], [2, 3, 2], [3, 4], [4, 5, 2], [5, 0], [0, 6]] },
};
sketch<MolProps>({
  type: "molecule", aliases: ["structuralFormula", "lewisStructure", "skeletalFormula"], category: "chemistry",
  description: `Structural, Lewis or skeletal formula. Either a \`preset\` (${Object.keys(MOLECULES).join(", ")}) or your own \`atoms\` and \`bonds\`; coordinates count in bond lengths around the origin. An atom with el "" is a bare skeletal vertex. Bonds stop clear of the element symbols, and lone pairs take the widest free directions. atom(k) and bond(k) are anchors (0-based, in the order given).`,
  options: { preset: "ready-made molecule name", atoms: "[{el: \"O\", x: 0, y: 0, lonePairs: 2, charge: \"−\"}, ...]", bonds: "[[i, j, kind], ...] with kind 1 (default), 2, 3, \"wedge\" (toward the viewer), \"hash\" (away) or \"dotted\"; wedge and hash are narrow at atom i", bondLength: "world length of one bond (default 0.7)", lonePairs: "false hides the lone pairs of a preset (default true)", textSize: "11-13 (default 13)" },
  anchors: ["atom(k)", "bond(k)"], anchorArgs: { atom: "number", bond: "number" }, frame: "rotate",
  props: (s, ctx) => {
    const unit = lengthProp(s, "bondLength", ctx, { default: 0.7, positive: true }), size = sizeProp(s, "textSize", 13), show = boolProp(s, "lonePairs", true);
    if (s.preset !== undefined) {
      const name = enumProp(s, "preset", Object.keys(MOLECULES), "water"), t = MOLECULES[name]!;
      if (s.atoms !== undefined || s.bonds !== undefined) fail("E_SCHEMA", [s.id], `Give "${s.id}" either a preset or atoms and bonds, not both`, { path: propPath(s, "preset") });
      return { preset: name, unit, size, atoms: t.a.map(([el, x, y, lp]) => ({ el, x, y, lp: show ? lp ?? 0 : 0 })), bonds: t.b.map(([i, j, k]) => [i, j, k ?? 1]) };
    }
    const atoms = listProp<unknown>(s, "atoms", { min: 1, max: 80 }).map((raw, k) => {
      const o = objAt(s, `atoms[${k}]`, raw, ["el", "x", "y", "lonePairs", "charge"]), n = (key: string, def?: number, o2 = {}) => numProp(sub1(s, `atoms[${k}].${key}`, o[key]), `atoms[${k}].${key}`, ctx, { default: def, ...o2 });
      if (typeof o.el !== "string") fail("E_SCHEMA", [s.id], `atoms[${k}].el of "${s.id}" must be text ("" for a skeletal vertex)`, { path: propPath(s, `atoms[${k}].el`) });
      return { el: o.el === "" ? "" : formatLabelMarkup(o.el as string, [s.id]), x: n("x"), y: n("y"), lp: show ? n("lonePairs", 0, { min: 0, max: 4, integer: true }) : 0, charge: o.charge === undefined ? undefined : String(o.charge) };
    });
    const bonds = listProp<unknown>(s, "bonds", { max: 120, optional: true }).map((raw, k) => {
      if (!Array.isArray(raw) || raw.length < 2 || raw.length > 3) fail("E_SCHEMA", [s.id], `bonds[${k}] of "${s.id}" must be [i, j] or [i, j, kind]`, { path: propPath(s, `bonds[${k}]`) });
      const [i, j, kind = 1] = raw as [number, number, BondKind?];
      if (![i, j].every(x => Number.isInteger(x) && x >= 0 && x < atoms.length) || i === j) bad(s, `bonds[${k}] of "${s.id}" names atoms ${i} and ${j}; there are ${atoms.length} atoms (0-${atoms.length - 1})`);
      if (![1, 2, 3, "wedge", "hash", "dotted"].includes(kind as string)) bad(s, `bonds[${k}] of "${s.id}" has unknown kind ${JSON.stringify(kind)}`, "Use 1, 2, 3, wedge, hash or dotted.");
      return [i, j, kind] as [number, number, BondKind];
    });
    return { atoms, bonds, unit, size };
  },
  draw: (pen, p) => {
    const A = p.atoms.map(a => [a.x * p.unit, a.y * p.unit] as Pt), one = pen.px(1);
    // Text extents in local units; the frame only rotates, so directions are tested in world space.
    const half = p.atoms.map(a => { if (!a.el) return undefined; const t = textPx(a.el, p.size); return { w: (t.w / 2 + 1.6) * one, h: (t.h / 2 - 1) * one }; });
    const rot = pen.f.rot;
    /** Distance from atom k's centre at which a stroke reaching d px to each side of the direction a clears its symbol. */
    const clear = (k: number, a: number, d = 0) => { const h = half[k]; if (!h) return 0; const c = Math.abs(Math.cos(a + rot)), s = Math.abs(Math.sin(a + rot)), D = d * one; return Math.min(c > 1e-9 ? (h.w + one + D * s) / c : Infinity, s > 1e-9 ? (h.h + 2.2 * one + D * c) / s : Infinity) + 1.5 * one; };
    const nb: number[][] = p.atoms.map(() => []);
    for (const [i, j] of p.bonds) { nb[i]!.push(Math.atan2(A[j]![1] - A[i]![1], A[j]![0] - A[i]![0])); nb[j]!.push(Math.atan2(A[i]![1] - A[j]![1], A[i]![0] - A[j]![0])); }
    p.bonds.forEach(([i, j, kind]) => {
      const a = A[i]!, b = A[j]!, L = Math.hypot(b[0] - a[0], b[1] - a[1]), th = Math.atan2(b[1] - a[1], b[0] - a[0]), u: Pt = [Math.cos(th), Math.sin(th)], n: Pt = [-u[1], u[0]];
      const off = kind === 2 ? 3.2 : kind === 3 || kind === "wedge" || kind === "hash" ? 4.9 : 0.8;
      const s0 = clear(i, th, kind === "wedge" || kind === "hash" ? 1.5 : off), s1 = L - clear(j, th + Math.PI, off);
      if (pen.toPx(s1 - s0) < 5) bad({ id: "molecule" }, `Bond ${i}-${j} is shorter than 5 px between its symbols`, "Increase bondLength or use a smaller textSize.");
      const Q = (s: number, d: number): Pt => [a[0] + u[0] * s + n[0] * d, a[1] + u[1] * s + n[1] * d];
      const ln = (d: number, c0 = 0, c1 = 0) => pen.line(Q(s0 + c0, d), Q(s1 - c1, d), C.ink, 1.6);
      const g = 2.4 * one;
      if (kind === 1) ln(0);
      else if (kind === 2) {
        // Between two bare vertices one line follows the skeleton and the other sits inside the ring.
        if (!p.atoms[i]!.el && !p.atoms[j]!.el) {
          const side = Math.sign([i, j].reduce((t, k) => t + p.bonds.filter(q => q.includes(k as never)).reduce((q, [x, y]) => { const o = x === k ? y : x; return o === i || o === j ? q : q + (A[o]![0] - A[k]![0]) * n[0] + (A[o]![1] - A[k]![1]) * n[1]; }, 0), 0)) || 1;
          ln(0); ln(side * 5 * one, Math.min(L * 0.14, 6 * one), Math.min(L * 0.14, 6 * one));
        } else { ln(g); ln(-g); }
      } else if (kind === 3) { ln(0); ln(1.7 * g); ln(-1.7 * g); }
      else if (kind === "wedge") pen.fill([Q(s0, 0), Q(s1, 4 * one), Q(s1, -4 * one)], C.ink, C.ink, 1);
      else if (kind === "hash") { const m = Math.max(4, Math.round(pen.toPx(s1 - s0) / 4)); for (let k = 0; k <= m; k++) { const s = s0 + (s1 - s0) * k / m, d = (0.8 + 3.2 * k / m) * one; pen.line(Q(s, d), Q(s, -d), C.ink, 1.4); } }
      else pen.line(Q(s0, 0), Q(s1, 0), C.component, 1.4, true);
    });
    p.atoms.forEach((a, k) => {
      const [x, y] = A[k]!;
      if (a.el) pen.text(x, y, a.el, { size: p.size, color: C.ink });
      // Lone pairs go to the middle of the widest free gaps, one at a time.
      const used = [...nb[k]!], free: number[] = [];
      for (let m = 0; m < a.lp + (a.charge ? 1 : 0); m++) {
        const s = used.map(t => ((t % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)).sort((q, r) => q - r);
        let best = Math.PI / 2;
        if (a.lp + (a.charge ? 1 : 0) === 2 && m === 0 && s.length === 1 && !a.charge) { free.push(s[0]! + 2 * Math.PI / 3, s[0]! - 2 * Math.PI / 3); break; }
        if (a.lp === 2 && m === 0 && s.length === 2 && !a.charge) { let gap = s[1]! - s[0]!, mid = (s[0]! + s[1]!) / 2; if (gap < Math.PI) { gap = 2 * Math.PI - gap; mid += Math.PI; } const off = Math.min(gap / 6, 50 * DEG); free.push(mid + off, mid - off); break; }
        if (s.length) { let g = -1; s.forEach((t, q) => { const nx = q + 1 < s.length ? s[q + 1]! : s[0]! + 2 * Math.PI; if (nx - t > g + 1e-9) { g = nx - t; best = t + g / 2; } }); }
        free.push(best); used.push(best);
      }
      free.slice(0, a.lp).forEach(t => { const d = clear(k, t) + 2.2 * one, c: Pt = [x + d * Math.cos(t), y + d * Math.sin(t)]; for (const s of [1, -1]) pen.dot(c[0] - s * 2.6 * one * Math.sin(t), c[1] + s * 2.6 * one * Math.cos(t), C.ink, 1.4); });
      if (a.charge) { const h = half[k] ?? { w: 0, h: 0 }; pen.text(x, y, a.charge, { size: 11, color: C.ink, anchor: "start", dx: h.w / one + 2, dy: h.h / one + 5 }); }
    });
    pen.argAnchors.atom = k => A[k] ? pen.w(A[k]!) : undefined;
    pen.argAnchors.bond = k => { const b = p.bonds[k]; return b ? pen.at((A[b[0]]![0] + A[b[1]]![0]) / 2, (A[b[0]]![1] + A[b[1]]![1]) / 2) : undefined; };
    pen.anchor("center", 0, 0); pen.refs.atoms = { value: p.atoms.length, dim: DIMLESS }; pen.refs.bonds = { value: p.bonds.length, dim: DIMLESS };
  },
});
addSample("molecule", (id, c, r) => [{ id, type: "molecule", at: P(c.x, c.y), preset: pickOf(r, ["water", "methane", "ethene", "ethanoicAcid", "benzene", "carbonDioxide", "ammonia"]), bondLength: 0.75 }]);

// --- orbital boxes ---------------------------------------------------------------------------------------------

const SUBSHELL: Record<string, number> = { s: 1, p: 3, d: 5, f: 7 };
interface OrbRow { label: string; boxes: number; e: number; level?: number }
sketch<{ rows: OrbRow[]; box: number; size: number; energy: boolean }>({
  type: "orbitalBoxes", aliases: ["orbitalDiagram", "electronConfiguration"], category: "chemistry",
  description: "Orbital box diagram: each subshell is a row of boxes filled by Hund's rule (one up-arrow per box first, then paired). Subshells sit side by side with their names below; if every entry has a `level`, they are stacked at those heights as an energy diagram with an energy axis. Origin at the centre. Refs: electrons, unpaired, and e0, e1, … (electrons in each entry).",
  options: { orbitals: "[{label: \"2p\", electrons: 4, level?: 1.2}, ...]; the number of boxes follows from s, p, d, f in the label, or give boxes", box: "box side (default 0.32)", textSize: "11-13 (default 11)" },
  anchors: ["orbital(k)"], anchorArgs: { orbital: "number" }, frame: "none",
  props: (s, ctx) => {
    const rows = listProp<unknown>(s, "orbitals", { min: 1, max: 16 }).map((raw, k) => {
      const o = objAt(s, `orbitals[${k}]`, raw, ["label", "electrons", "boxes", "level"]), n = (key: string, def: number | undefined, x = {}) => numProp(sub1(s, `orbitals[${k}].${key}`, o[key]), `orbitals[${k}].${key}`, ctx, { default: def, ...x });
      if (typeof o.label !== "string" || !o.label) fail("E_SCHEMA", [s.id], `orbitals[${k}].label of "${s.id}" must be text such as "2p"`, { path: propPath(s, `orbitals[${k}].label`) });
      const boxes = n("boxes", SUBSHELL[/[spdf]/.exec(o.label as string)?.[0] ?? "s"], { min: 1, max: 7, integer: true }), e = n("electrons", undefined, { min: 0, integer: true });
      if (e > 2 * boxes) bad(s, `${o.label} of "${s.id}" holds at most ${2 * boxes} electrons, not ${e}`);
      return { label: formatLabelMarkup(o.label as string, [s.id]), boxes, e, level: o.level === undefined ? undefined : lengthProp(sub1(s, `orbitals[${k}].level`, o.level), `orbitals[${k}].level`, ctx) };
    });
    const energy = rows.every(r => r.level !== undefined);
    if (!energy && rows.some(r => r.level !== undefined)) bad(s, `Give every orbital of "${s.id}" a level, or none`);
    return { rows, box: lengthProp(s, "box", ctx, { default: 0.32, positive: true }), size: sizeProp(s, "textSize", 11), energy };
  },
  draw: (pen, p) => {
    const b = p.box, gap = b * 0.7;
    if (pen.toPx(b) < 13) bad({ id: "orbitals" }, "The orbital boxes are smaller than 13 px on screen", "Increase box.");
    const place: { x: number; y: number; row: OrbRow }[] = [];
    if (p.energy) { const lo = Math.min(...p.rows.map(r => r.level!)), hi = Math.max(...p.rows.map(r => r.level!)), mid = (lo + hi) / 2; const cols: Record<string, number> = {}; const kinds = [...new Set(p.rows.map(r => r.boxes))].sort((q, r) => q - r); let x = 0; for (const k of kinds) { cols[k] = x; x += k * b + gap + pen.px(20); } const tot = x - gap - pen.px(20); for (const r of p.rows) place.push({ x: cols[r.boxes]! - tot / 2, y: r.level! - mid - b / 2, row: r }); pen.arrow([[-tot / 2 - pen.px(34), lo - mid - b / 2], [-tot / 2 - pen.px(34), hi - mid + b]], C.axis, 1.4); pen.text(-tot / 2 - pen.px(34), hi - mid + b, "E", { dy: 9 }); }
    else { const tot = p.rows.reduce((q, r) => q + r.boxes * b, 0) + gap * (p.rows.length - 1); let x = -tot / 2; for (const r of p.rows) { place.push({ x, y: -b / 2, row: r }); x += r.boxes * b + gap; } }
    let unpaired = 0;
    place.forEach(({ x, y, row }, k) => {
      pen.anchors[`_${k}`] = pen.at(x + row.boxes * b / 2, y + b);
      for (let j = 0; j < row.boxes; j++) {
        const cx = x + b * (j + 0.5), up = row.e > j, dn = row.e > row.boxes + j, d = b * 0.16, L = b * 0.36, h = Math.min(b * 0.17, pen.px(5));
        pen.loop(box(cx, y + b / 2, b, b), C.ink, 1.2);
        if (up) { const X = dn ? cx - d : cx; pen.line([X, y + b / 2 - L], [X, y + b / 2 + L], C.force, 1.6).line([X, y + b / 2 + L], [X - h * 0.8, y + b / 2 + L - h * 1.2], C.force, 1.6); }
        if (dn) { const X = cx + d; pen.line([X, y + b / 2 + L], [X, y + b / 2 - L], C.rayAlt, 1.6).line([X, y + b / 2 - L], [X + h * 0.8, y + b / 2 - L + h * 1.2], C.rayAlt, 1.6); }
        if (up && !dn) unpaired++;
      }
      p.energy ? pen.text(x, y + b / 2, row.label, { size: p.size, anchor: "end", dx: -6 }) : pen.text(x + row.boxes * b / 2, y, row.label, { size: p.size, dy: -11 });
    });
    pen.argAnchors.orbital = k => pen.anchors[`_${k}`];
    pen.anchor("center", 0, 0); pen.refs.electrons = { value: p.rows.reduce((q, r) => q + r.e, 0), dim: DIMLESS }; p.rows.forEach((r, k) => { pen.refs[`e${k}`] = { value: r.e, dim: DIMLESS }; }); pen.refs.unpaired = { value: unpaired, dim: DIMLESS };
  },
});
addSample("orbitalBoxes", (id, c, r) => [{ id, type: "orbitalBoxes", at: P(c.x, c.y), box: 0.36, orbitals: pickOf(r, [[{ label: "1s", electrons: 2 }, { label: "2s", electrons: 2 }, { label: "2p", electrons: 4 }], [{ label: "4s", electrons: 2 }, { label: "3d", electrons: 6 }]]) }]);

sketch<{ kind: "s" | "p" | "d" | "dz2"; size: number }>({
  type: "atomicOrbital", aliases: ["orbitalShape"], category: "chemistry",
  description: "Shape of an atomic orbital about the nucleus at the origin: s (sphere), p (two lobes along x), d (four lobes at 45°) or dz2 (two lobes along y and a ring). The two colours are the two signs of the wave function. Rotate p by 90 for p_y.",
  options: { kind: "s (default) | p | d | dz2", size: "overall extent (default 1.6)" }, anchors: ["nucleus"], frame: "rotate",
  props: (s, ctx) => ({ kind: enumProp(s, "kind", ["s", "p", "d", "dz2"] as const, "s"), size: lengthProp(s, "size", ctx, { default: 1.6, positive: true }) }),
  draw: (pen, p) => {
    const R = p.size / 2, plus: [string, string] = [C.bodyFill, C.body], minus: [string, string] = [C.surfaceFill, C.mechanismDark];
    const lobe = (a: number, w: number, [f, s]: [string, string]) => { const n = 40, pts: Pt[] = Array.from({ length: n }, (_, k) => { const t = 2 * Math.PI * k / n, x = R * (1 - Math.cos(t)) / 2, y = R * w * Math.sin(t) * Math.sin(t / 2) ** 1.4; return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)] as Pt; }); pen.fill(pts, f, s); };
    if (p.kind === "s") pen.fill(ring(0, 0, R), ...plus);
    if (p.kind === "p") { lobe(0, 0.46, plus); lobe(Math.PI, 0.46, minus); }
    if (p.kind === "d") for (let k = 0; k < 4; k++) lobe((45 + 90 * k) * DEG, 0.36, k % 2 ? minus : plus);
    if (p.kind === "dz2") { lobe(Math.PI / 2, 0.42, plus); lobe(-Math.PI / 2, 0.42, plus); const o = ring(0, 0, R * 0.62, R * 0.17), i = ring(0, 0, R * 0.34, R * 0.06); pen.fill([...o, o[0]!, i[0]!, ...[...i].reverse()], minus[0]).loop(o, minus[1], 1.4).loop(i, minus[1], 1); }
    pen.dot(0, 0, C.ink, 2).anchor("center", 0, 0).anchor("nucleus", 0, 0);
  },
});
addSample("atomicOrbital", (id, c, r) => [{ id, type: "atomicOrbital", at: P(c.x, c.y), kind: pickOf(r, ["s", "p", "d", "dz2"] as const), size: 2 }]);

// --- reaction energy profile ----------------------------------------------------------------------------------------

interface ProfProps { w: number; h: number; er: number; ep: number; ets: number; cat?: number; lab: Record<"reactants" | "products" | "transition" | "Ea" | "dH", string | undefined>; arrows: boolean; dim: import("../expr.js").QDim }
sketch<ProfProps>({
  type: "energyProfile", upright: false, aliases: ["reactionProfile", "reactionCoordinate"], category: "chemistry",
  description: "Reaction energy profile: energy against reaction coordinate from the reactants' level over the transition state to the products' level, drawn to scale, with arrows for the activation energy E_a and the enthalpy change ΔH. An optional `catalysed` barrier adds a dashed lower path. Origin at the bottom-left corner of the axes. Refs Ea, dH, EaCat are computed from the energies (EaCat equals Ea without a catalyst).",
  options: { reactants: "energy of the reactants (number or quantity)", products: "energy of the products", transition: "energy of the transition state", catalysed: "energy of the catalysed transition state (optional)", reactantsText: "text on the reactants' level (default Reactants)", productsText: "text on the products' level (default Products)", EaText: "text at the E_a arrow (default E_a)", dHText: "text at the ΔH arrow (default ΔH)", arrows: "draw the E_a and ΔH arrows (default true)", w: "width (default 3.4)", h: "height (default 2.4)" },
  anchors: ["reactantsLevel", "productsLevel", "transitionState", "catalysedState", "EaMid", "dHMid"], frame: "none",
  props: (s, ctx) => {
    const r = qtyProp(s, "reactants", ctx), q = (key: string) => { const x = qtyProp(s, key, ctx); if (JSON.stringify(x.dim) !== JSON.stringify(r.dim)) fail("E_UNIT_MISMATCH", [s.id], `"${key}" of "${s.id}" has a different unit from "reactants"`, { path: propPath(s, key) }); return x.value; };
    const p = { w: lengthProp(s, "w", ctx, { default: 3.4, positive: true }), h: lengthProp(s, "h", ctx, { default: 2.4, positive: true }), er: r.value, ep: q("products"), ets: q("transition"), cat: s.catalysed === undefined ? undefined : q("catalysed"), dim: r.dim, arrows: boolProp(s, "arrows", true), lab: { reactants: textProp(s, "reactantsText", "Reactants"), products: textProp(s, "productsText", "Products"), transition: undefined, Ea: textProp(s, "EaText", "E_a"), dH: textProp(s, "dHText", "ΔH") } };
    const hi = Math.max(p.er, p.ep);
    if (p.ets <= hi) bad(s, `The transition state of "${s.id}" must lie above both reactants and products`);
    if (p.cat !== undefined && (p.cat <= hi || p.cat >= p.ets)) bad(s, `The catalysed barrier of "${s.id}" must lie between the levels and the uncatalysed transition state`);
    return p;
  },
  draw: (pen, p) => {
    const W = p.w, H = p.h, lo = Math.min(p.er, p.ep), y0 = Math.max(H * 0.16, pen.px(22)), Y = (e: number) => y0 + (H * 0.86 - y0) * (e - lo) / (p.ets - lo), x0 = W * 0.2, xt = W * 0.43, x1 = W * 0.6;
    pen.arrow([[0, 0], [0, H]], C.axis, 1.4).arrow([[0, 0], [W, 0]], C.axis, 1.4).text(0, H, "Energy", { dy: 9, dx: -6, anchor: "start" }).text(W * 0.5, 0, "Reaction coordinate", { dy: -11 });
    const path = (top: number): Pt[] => { const hump = (a: number, b: number, ya: number, yb: number): Pt[] => Array.from({ length: 31 }, (_, k) => { const t = k / 30; return [a + (b - a) * t, ya + (yb - ya) * (1 - Math.cos(Math.PI * t)) / 2] as Pt; }); return [[W * 0.03, Y(p.er)], ...hump(x0, xt, Y(p.er), Y(top)), ...hump(xt, x1, Y(top), Y(p.ep)).slice(1), [W * 0.96, Y(p.ep)]]; };
    if (p.cat !== undefined) { const c = path(p.cat); pen.poly(c.slice(6, -7), C.rayAlt, 1.6, true); }
    pen.poly(path(p.ets), C.force, 2);
    if (p.arrows) {
      pen.line([x0, Y(p.er)], [xt * 1.07, Y(p.er)], C.guide, 1, true);
      pen.arrow([[xt, Y(p.er)], [xt, Y(p.ets) - pen.px(2)]], C.ink, 1.4, false, true);
      if (Math.abs(p.ep - p.er) > 1e-12 * Math.abs(p.ets - lo)) {
        const xd = W * 0.86; if (Y(p.er) !== Y(p.ep)) pen.line([Math.max(xt, 0), Y(p.er)], [xd + pen.px(8), Y(p.er)], C.guide, 1, true);
        if (Math.abs(pen.toPx(Y(p.ep) - Y(p.er))) >= 16) pen.arrow([[xd, Y(p.er)], [xd, Y(p.ep)]], C.ink, 1.4).text(xd, (Y(p.er) + Y(p.ep)) / 2, p.lab.dH!, { anchor: "start", dx: 5 });
      }
    }
    if (p.arrows) { const lo1 = Y(p.er) + pen.px(11), hi1 = Y(p.ets) - pen.px(8); pen.place(p.lab.Ea!, Array.from({ length: 13 }, (_, k) => lo1 + (hi1 - lo1) * k / 12).flatMap(y => [{ x: xt, y, anchor: "end" as const, dx: -4 }, { x: xt, y, anchor: "start" as const, dx: 4 }])); }
    pen.text(W * 0.03, Y(p.er), p.lab.reactants!, { anchor: "start", dy: -11, dx: 2 }).text(W * 0.96, Y(p.ep), p.lab.products!, { anchor: "end", dy: p.ep > p.er ? 11 : -11 });
    pen.anchor("center", W / 2, H / 2).anchor("reactantsLevel", W * 0.1, Y(p.er)).anchor("productsLevel", W * 0.85, Y(p.ep)).anchor("transitionState", xt, Y(p.ets)).anchor("catalysedState", xt, Y(p.cat ?? p.ets)).anchor("EaMid", xt, (Y(p.er) + Y(p.ets)) / 2).anchor("dHMid", W * 0.86, (Y(p.er) + Y(p.ep)) / 2);
    pen.refs.Ea = { value: p.ets - p.er, dim: p.dim }; pen.refs.dH = { value: p.ep - p.er, dim: p.dim }; pen.refs.EaCat = { value: (p.cat ?? p.ets) - p.er, dim: p.dim };
    pen.setLabel(xt, Y(p.ets), ["above", "above-right", "above-left"]);
  },
});
addSample("energyProfile", (id, c, r) => { const ex = r() < 0.5; return [{ id, type: "energyProfile", at: P(c.x - 1.6, c.y - 0.95), w: 3.3, h: 2.1, reactants: ex ? 50 : 10, products: ex ? 10 : 50, transition: 120, ...(!ex && r() < 0.6 ? { catalysed: 78 } : {}) }]; });

// --- crystals and element tiles ---------------------------------------------------------------------------------------

sketch<{ kind: "sc" | "bcc" | "fcc"; a: number; r: number }>({
  type: "unitCell", aliases: ["crystalCell", "latticeCell"], category: "chemistry",
  description: "Cubic unit cell in oblique projection with hidden edges dashed: simple cubic (sc), body-centred (bcc) or face-centred (fcc; hollow atoms lie on the hidden faces). Origin at the cube centre. Refs: atoms (net atoms per cell: 1, 2, 4), neighbours (coordination number: 6, 8, 12) and packing (touching-sphere fraction).",
  options: { kind: "sc (default) | bcc | fcc", a: "cube edge on the front face (default 1.4)", atomRadius: "drawn atom radius (default 0.075 a; symbolic, not touching)" },
  anchors: ["corner(k)"], anchorArgs: { corner: "number" }, frame: "none",
  props: (s, ctx) => { const a = lengthProp(s, "a", ctx, { default: 1.4, positive: true }); return { kind: enumProp(s, "kind", ["sc", "bcc", "fcc"] as const, "sc"), a, r: lengthProp(s, "atomRadius", ctx, { default: 0.075 * a, positive: true }) }; },
  draw: (pen, p) => {
    const d = 0.42, Q = (x: number, y: number, z: number): Pt => [p.a * (x - 0.5 + d * (z - 0.5) * 0.9), p.a * (y - 0.5 + d * (z - 0.5) * 0.62)]; // z into the page
    const V: [number, number, number][] = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
    const E: [number, number, boolean][] = [[0, 4, true], [4, 5, true], [4, 7, true], [0, 1, false], [1, 2, false], [2, 3, false], [3, 0, false], [1, 5, false], [2, 6, false], [3, 7, false], [5, 6, false], [6, 7, false]];
    for (const [i, j, hid] of E) pen.line(Q(...V[i]!), Q(...V[j]!), hid ? C.component : C.ink, hid ? 1 : 1.4, hid);
    const at = (q: [number, number, number], f: string, s: string) => { const [x, y] = Q(...q); pen.circle(x, y, p.r, f, s).shade("ball"); };
    if (p.kind === "bcc") { for (const v0 of V) pen.line(Q(...v0), Q(0.5, 0.5, 0.5), C.guide, 0.8, true); at([0.5, 0.5, 0.5], C.ray, C.force); }
    if (p.kind === "fcc") [[0.5, 0.5, 1], [0, 0.5, 0.5], [0.5, 0, 0.5], [1, 0.5, 0.5], [0.5, 1, 0.5], [0.5, 0.5, 0]].forEach((f, k) => at(f as [number, number, number], k < 3 ? C.white : C.ray, C.force)); // hollow: on the hidden faces
    for (const v0 of V) at(v0, C.bodyFill, C.body);
    pen.argAnchors.corner = k => V[k] ? pen.w(Q(...V[k]!)) : undefined; pen.anchor("center", 0, 0);
    const T = { sc: [1, 6, Math.PI / 6], bcc: [2, 8, Math.sqrt(3) * Math.PI / 8], fcc: [4, 12, Math.SQRT2 * Math.PI / 6] }[p.kind];
    pen.refs.atoms = { value: T[0]!, dim: DIMLESS }; pen.refs.neighbours = { value: T[1]!, dim: DIMLESS }; pen.refs.packing = { value: T[2]!, dim: DIMLESS };
  },
});
addSample("unitCell", (id, c, r) => [{ id, type: "unitCell", at: P(c.x, c.y), kind: pickOf(r, ["sc", "bcc", "fcc"] as const), a: 1.6 }]);

sketch<{ symbol: string; z: string; mass?: string; name?: string; size: number; fill: string }>({
  type: "elementTile", aliases: ["periodicTile"], category: "chemistry",
  description: "Periodic-table tile centred on the origin: atomic number top left, symbol in the middle, name and relative atomic mass below.",
  options: { symbol: "element symbol, e.g. Fe", number: "atomic number", mass: "relative atomic mass (optional)", name: "element name (optional)", size: "side (default 1.4)", fill: "palette colour (default surfaceFill)" },
  hooks: ["outline"], frame: "none",
  props: (s, ctx) => ({ symbol: textProp(s, "symbol") ?? fail("E_SCHEMA", [s.id], `"${s.id}" needs a "symbol"`, { path: propPath(s, "symbol") }), z: String(numProp(s, "number", ctx, { min: 1, max: 118, integer: true })), mass: s.mass === undefined ? undefined : String(numProp(s, "mass", ctx, { min: 1 })), name: textProp(s, "name"), size: lengthProp(s, "size", ctx, { default: 1.4, positive: true }), fill: colorProp(s, "fill", C.surfaceFill) }),
  draw: (pen, p) => {
    const a = p.size / 2, b = box(0, 0, p.size, p.size), line = 14;
    pen.fill(b, p.fill, C.mechanismDark).body(b).anchor("center", 0, 0);
    const lines = [p.name, p.mass].filter((x): x is string => !!x);
    pen.text(-a, a, p.z, { anchor: "start", dx: 5, dy: -11 });
    pen.fit(0, pen.px(lines.length ? 4 : 0), p.symbol, b, 13);
    lines.forEach((t, k) => { pen.fit(0, -a + pen.px(10 + line * (lines.length - 1 - k)), t, b, 11, C.text); });
    pen.refs.number = { value: Number(p.z), dim: DIMLESS };
    pen.setLabel(0, a, ["above", "right", "below", "left"]);
  },
});
addSample("elementTile", (id, c, r) => [{ id, type: "elementTile", at: P(c.x, c.y), size: 1.5, ...pickOf(r, [{ symbol: "Fe", number: 26, mass: 55.85, name: "Iron" }, { symbol: "C", number: 6, mass: 12.01, name: "Carbon" }]) }]);

export type { Vec2 };
