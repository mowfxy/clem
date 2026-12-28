/**
 * Thermal and fluid machinery, second set: turbines, compressors, heat
 * exchangers, nozzles, manometers, the hydraulic press, aerofoils, flow past a
 * cylinder, velocity profiles and conduction through a composite wall. The
 * curves are computed (NACA sections, potential flow, conduction), not sketched.
 */
import { DIMLESS } from "../expr.js";
import { dimDiv } from "../../units.js";
import { fail } from "../errors.js";
import { P, addSample, angleProp, angleQ, between, boolProp, colorProp, enumProp, lengthProp, lengthQ, listProp, numProp, pickOf, propPath, sizeProp, textProp } from "./kit.js";
import { C, bad, box, ell, objAt, qtyProp, sketch, sub1, zigzag } from "./sketch.js";
import type { Pen, Pt } from "./sketch.js";

const METAL: string = C.mechanismFill, EDGE: string = C.mechanismDark, FLUID: string = C.bodyFill, SURF: string = C.rayAlt;
const frac = (pen: Pen, a: Pt, b: Pt) => (t: number) => t >= 0 && t <= 1 ? pen.at(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t) : undefined;

// --- turbomachines (cycle-diagram symbols) --------------------------------------------------------------

for (const [type, aliases, big, what] of [["turbine", ["steamTurbine", "gasTurbine"], 1, "Turbine symbol of a cycle diagram: a trapezium that widens in the flow direction, because the fluid expands. Fluid enters at the narrow end and leaves at the wide end."], ["gasCompressor", ["compressorSymbol"], -1, "Compressor symbol of a cycle diagram: a trapezium that narrows in the flow direction, because the fluid is compressed. Fluid enters at the wide end and leaves at the narrow end."]] as const) {
  sketch<{ w: number; h: number; text?: string; size: number; shaft: boolean }>({
    type, aliases: [...aliases], category: "fluids",
    description: `${what} Flow is left to right; origin at the centre. Anchors: inlet and outlet at the middle of the end faces, inletTop/inletBottom and outletTop/outletBottom at the corners for vertical pipes, shaftIn and shaftOut on the axis for work arrows.`,
    options: { w: "length (default 1)", h: "height of the wide end (default 1.3)", text: "text inside, e.g. T or HP", textSize: "11-13 (default 12)", shaft: "draw shaft stubs at both ends (default false)" },
    anchors: ["inlet", "outlet", "inletTop", "inletBottom", "outletTop", "outletBottom", "shaftIn", "shaftOut"], hooks: ["outline"], frame: "rotate",
    props: (s, ctx) => ({ w: lengthProp(s, "w", ctx, { default: 1, positive: true }), h: lengthProp(s, "h", ctx, { default: 1.3, positive: true }), text: textProp(s, "text"), size: sizeProp(s, "textSize", 12), shaft: boolProp(s, "shaft") }),
    draw: (pen, p) => {
      const a = p.w / 2, H = p.h / 2, l = big > 0 ? H * 0.46 : H, r = big > 0 ? H : H * 0.46, b: Pt[] = [[-a, -l], [a, -r], [a, r], [-a, l]], st = p.shaft ? p.w * 0.22 : 0;
      if (p.shaft) pen.line([-a - st, 0], [-a, 0], EDGE, 2.5).line([a, 0], [a + st, 0], EDGE, 2.5);
      pen.fill(b, METAL, EDGE, 1.6).shade("across").body(b);
      if (p.text) pen.fit(0, 0, p.text, b, p.size);
      pen.anchor("center", 0, 0).anchor("inlet", -a, 0).anchor("outlet", a, 0).anchor("inletTop", -a, l).anchor("inletBottom", -a, -l).anchor("outletTop", a, r).anchor("outletBottom", a, -r).anchor("shaftIn", -a - st, 0).anchor("shaftOut", a + st, 0);
      pen.setLabel(0, (l + r) / 2, ["above", "below", "above-left", "above-right"], 4);
    },
  });
  addSample(type, (id, c, r) => [{ id, type, at: P(c.x, c.y), w: between(r, 1.1, 1.5), h: 1.6, text: type === "turbine" ? "T" : "C", shaft: r() < 0.5 }]);
}

sketch<{ kind: "coil" | "counterflow" | "parallel"; w: number; h: number; text?: string }>({
  type: "heatExchanger", aliases: ["boiler", "steamCondenser", "evaporator"], category: "fluids",
  description: "Heat exchanger, origin at the centre. coil: the cycle-diagram symbol (a box with the working fluid in a zigzag tube from tubeIn, left, to tubeOut, right); use it for boilers, condensers and evaporators, with heat arrows at top or bottom. counterflow / parallel: a double-pipe exchanger in section, with the hot stream inside running right (hotIn to hotOut) and the cold stream in the jacket running left or right (coldIn to coldOut).",
  options: { kind: "coil (default) | counterflow | parallel", w: "length (default 1.6 coil, 3 otherwise)", h: "height (default 1)", text: "text above the coil inside the box, e.g. Boiler" },
  anchors: ["tubeIn", "tubeOut", "hotIn", "hotOut", "coldIn", "coldOut"], hooks: ["outline"], frame: "none",
  props: (s, ctx) => { const kind = enumProp(s, "kind", ["coil", "counterflow", "parallel"] as const, "coil"); return { kind, w: lengthProp(s, "w", ctx, { default: kind === "coil" ? 1.6 : 3, positive: true }), h: lengthProp(s, "h", ctx, { default: 1, positive: true }), text: textProp(s, "text") }; },
  draw: (pen, p) => {
    const a = p.w / 2, H = p.h / 2;
    pen.anchor("center", 0, 0);
    if (p.kind === "coil") {
      const b = box(0, 0, p.w, p.h), y = p.text ? -H * 0.32 : 0, amp = p.text ? H * 0.36 : H * 0.5, m = a * 0.72;
      pen.fill(b, C.white, EDGE, 1.6).body(b).poly([[-a, y], [-m, y], ...zigzag(-m, m, y, amp, 3).slice(1, -1), [m, y], [a, y]], C.force, 1.8);
      if (p.text) pen.fit(0, H - pen.px(11), p.text, b, 12);
      pen.anchor("tubeIn", -a, y).anchor("tubeOut", a, y).anchor("hotIn", -a, y).anchor("hotOut", a, y).anchor("coldIn", 0, -H).anchor("coldOut", 0, H).setLabel(0, H, ["above", "below", "above-right", "above-left"]);
      return;
    }
    const t = H * 0.32, j = a * 0.74, s = H * 0.62, pw = H * 0.17, xL = -j + pw * 1.8, xR = j - pw * 1.8, ci = p.kind === "counterflow" ? xR : xL, co = -ci;
    const top = co, bot = ci; // cold stream in at the bottom port, out at the top port
    pen.fill([[-j, -s], [bot - pw, -s], [bot - pw, -H], [bot + pw, -H], [bot + pw, -s], [j, -s], [j, s], [top + pw, s], [top + pw, H], [top - pw, H], [top - pw, s], [-j, s]], FLUID).fill(box(0, 0, p.w, 2 * t), C.surfaceFill);
    pen.poly([[bot + pw, -H], [bot + pw, -s], [j, -s], [j, -t]], EDGE, 1.6).poly([[bot - pw, -H], [bot - pw, -s], [-j, -s], [-j, -t]], EDGE, 1.6).poly([[top + pw, H], [top + pw, s], [j, s], [j, t]], EDGE, 1.6).poly([[top - pw, H], [top - pw, s], [-j, s], [-j, t]], EDGE, 1.6);
    for (const q of [1, -1]) pen.line([-a, q * t], [a, q * t], EDGE, 1.6);
    pen.arrow([[-a * 0.62, 0], [a * 0.62, 0]], C.force, 1.6);
    const d = Math.sign(co - ci), yb = (t + s) / 2; if (pen.toPx(s - t) > 8) for (const q of [1, -1]) pen.arrow([[-d * j * 0.42, q * yb], [d * j * 0.42, q * yb]], SURF, 1.4);
    pen.body(box(0, 0, 2 * j, 2 * s)).anchor("hotIn", -a, 0).anchor("hotOut", a, 0).anchor("tubeIn", -a, 0).anchor("tubeOut", a, 0).anchor("coldIn", ci, -H).anchor("coldOut", co, H);
    pen.setLabel(0, s, ["above", "above-right", "above-left"]);
  },
});
addSample("heatExchanger", (id, c, r) => [{ id, type: "heatExchanger", at: P(c.x, c.y), ...pickOf(r, [{ kind: "coil", w: 2, h: 1.4, text: "Boiler" }, { kind: "coil", w: 1.8, h: 1.1 }, { kind: "counterflow", w: 3.1, h: 1.5 }, { kind: "parallel", w: 3.1, h: 1.5 }]) }]);

sketch<{ kind: "converging" | "diverging" | "convergingDiverging"; L: number; hi: number; ht: number; he: number; axis: boolean }>({
  type: "nozzle", aliases: ["diffuser", "deLavalNozzle"], category: "fluids",
  description: "Nozzle or diffuser in section, flow left to right, origin on the axis at mid-length: converging, diverging or converging-diverging (de Laval) with smooth walls. Anchors inlet, throat and exit are on the axis; wallTop(t) and wallBottom(t) follow the walls from the inlet (0) to the exit (1). Refs hIn, hThroat, hExit are the drawn heights.",
  options: { kind: "converging | diverging | convergingDiverging (default)", L: "length (default 2.8)", hIn: "inlet height (default 1.4; diverging 0.6)", hThroat: "throat height (default 0.5; converging-diverging only)", hExit: "exit height (default 1.1; converging 0.6)", axis: "dashed centre line (default true)" },
  anchors: ["inlet", "throat", "exit", "wallTop(t)", "wallBottom(t)"], anchorArgs: { wallTop: "number", wallBottom: "number" }, hooks: ["outline"], frame: "rotate",
  props: (s, ctx) => {
    const kind = enumProp(s, "kind", ["converging", "diverging", "convergingDiverging"] as const, s.type === "diffuser" ? "diverging" : "convergingDiverging"), hi = lengthProp(s, "hIn", ctx, { default: kind === "diverging" ? 0.6 : 1.4, positive: true }), he = lengthProp(s, "hExit", ctx, { default: kind === "converging" ? 0.6 : 1.1, positive: true }), ht = kind === "convergingDiverging" ? lengthProp(s, "hThroat", ctx, { default: 0.5, positive: true }) : Math.min(hi, he);
    if (kind === "converging" && he >= hi || kind === "diverging" && he <= hi || kind === "convergingDiverging" && ht >= Math.min(hi, he)) bad(s, `The heights of "${s.id}" do not match a ${kind} passage`, "Converging needs hExit < hIn, diverging hExit > hIn, converging-diverging a throat smaller than both.", { hi, ht, he });
    return { kind, L: lengthProp(s, "L", ctx, { default: 2.8, positive: true }), hi, ht, he, axis: boolProp(s, "axis", true) };
  },
  draw: (pen, p, ctx) => {
    const ts = p.kind === "converging" ? 1 : p.kind === "diverging" ? 0 : 0.4, S = (u: number) => (1 - Math.cos(Math.PI * u)) / 2;
    const Y = (t: number) => (t <= ts && ts > 0 ? p.hi + (p.ht - p.hi) * S(t / ts) : p.ht + (p.he - p.ht) * (p.kind === "convergingDiverging" ? Math.sin(Math.PI / 2 * (t - ts) / (1 - ts)) ** 1.35 : S((t - ts) / (1 - ts)))) / 2;
    const N = 50, X = (t: number) => (t - 0.5) * p.L, up: Pt[] = Array.from({ length: N + 1 }, (_, k) => [X(k / N), Y(k / N)] as Pt), dn = up.map(([x, y]) => [x, -y] as Pt), w = Math.max(pen.px(4), p.L * 0.03);
    pen.fill([...up, ...[...dn].reverse()], FLUID);
    for (const [e, q] of [[up, 1], [dn, -1]] as const) pen.fill([...e, ...e.map(([x, y]) => [x, y + q * w] as Pt).reverse()], METAL, EDGE, 1);
    if (p.axis) pen.line([X(0), 0], [X(1), 0], C.component, 1, true);
    pen.body([...up, ...[...dn].reverse()]).anchor("center", 0, 0).anchor("inlet", X(0), 0).anchor("exit", X(1), 0).anchor("throat", X(ts), 0);
    pen.argAnchors.wallTop = t => t >= 0 && t <= 1 ? pen.at(X(t), Y(t)) : undefined; pen.argAnchors.wallBottom = t => t >= 0 && t <= 1 ? pen.at(X(t), -Y(t)) : undefined;
    pen.refs.hIn = lengthQ(p.hi, ctx); pen.refs.hThroat = lengthQ(p.ht, ctx); pen.refs.hExit = lengthQ(p.he, ctx);
    pen.setLabel(X(0.45), Y(0.45) + w, ["above", "above-right", "above-left"]);
  },
});
addSample("nozzle", (id, c, r) => [{ id, type: "nozzle", at: P(c.x, c.y), kind: pickOf(r, ["converging", "diverging", "convergingDiverging"] as const), L: 2.8 }]);

// --- manometer and hydraulic press ------------------------------------------------------------------------

sketch<{ w: number; h: number; bore: number; dh: number; mean: number; liquid: string }>({
  type: "manometer", aliases: ["uTube", "uTubeManometer"], category: "fluids",
  description: "U-tube manometer, origin at the bottom of the bend. `dh` is the level difference, right level minus left (positive: right side higher, so the pressure on the left is higher). leftSurface and rightSurface are the exact liquid levels; leftEnd and rightEnd the open tube ends, where pipes attach. Ref dh.",
  options: { w: "distance between the legs, centre to centre (default 0.9)", h: "height of the legs above the origin (default 2.2)", bore: "tube bore (default 0.16)", dh: "right level minus left level (default 0.5)", level: "mean liquid level above the origin (default 0.5 h)", liquid: "liquid colour (default bodyFill)" },
  anchors: ["leftEnd", "rightEnd", "leftSurface", "rightSurface"], frame: "none",
  props: (s, ctx) => {
    const w = lengthProp(s, "w", ctx, { default: 0.9, positive: true }), h = lengthProp(s, "h", ctx, { default: 2.2, positive: true }), bore = lengthProp(s, "bore", ctx, { default: 0.16, positive: true }), dh = lengthProp(s, "dh", ctx, { default: 0.5 }), mean = lengthProp(s, "level", ctx, { default: 0.5 * h, positive: true });
    if (bore >= w * 0.8) bad(s, `The bore of "${s.id}" is too wide for its leg spacing`);
    if (mean + Math.abs(dh) / 2 >= h || mean - Math.abs(dh) / 2 <= w / 2 + bore / 2) bad(s, `The liquid levels of "${s.id}" leave the straight legs`, "Adjust level or dh, or make the legs longer.", { lowest: mean - Math.abs(dh) / 2, bendTop: w / 2 + bore / 2, highest: mean + Math.abs(dh) / 2, h });
    return { w, h, bore, dh, mean, liquid: colorProp(s, "liquid", FLUID) };
  },
  draw: (pen, p, ctx) => {
    const a = p.w / 2, b = p.bore / 2, cy = a + b, yl = p.mean - p.dh / 2, yr = p.mean + p.dh / 2;
    pen.fill([[-a - b, yl], ...ell(0, cy, a + b, a + b, Math.PI, 2 * Math.PI, 30), [a + b, yr], [a - b, yr], ...ell(0, cy, a - b, a - b, 0, -Math.PI, 30), [-a + b, yl]], p.liquid);
    pen.line([-a - b, yl], [-a + b, yl], SURF, 1.6).line([a - b, yr], [a + b, yr], SURF, 1.6);
    pen.poly([[-a - b, p.h], ...ell(0, cy, a + b, a + b, Math.PI, 2 * Math.PI, 30), [a + b, p.h]], EDGE, 1.6).poly([[-a + b, p.h], ...ell(0, cy, a - b, a - b, Math.PI, 2 * Math.PI, 30), [a - b, p.h]], EDGE, 1.6);
    pen.anchor("bottom", 0, 0).anchor("center", 0, p.h / 2).anchor("leftEnd", -a, p.h).anchor("rightEnd", a, p.h).anchor("leftSurface", -a, yl).anchor("rightSurface", a, yr);
    pen.refs.dh = lengthQ(p.dh, ctx); pen.setLabel(0, 0, ["below", "below-right", "below-left"]);
  },
});
addSample("manometer", (id, c, r) => [{ id, type: "manometer", at: P(c.x, c.y - 1.1), w: 1.1, h: 2.2, bore: 0.22, dh: between(r, -0.7, 0.7), level: 1.25 }]);

sketch<{ w1: number; w2: number; h: number; y1: number; y2: number; gap: number; liquid: string }>({
  type: "hydraulicPress", aliases: ["hydraulicJack", "hydraulicLift"], category: "fluids",
  description: "Hydraulic press: a narrow and a wide cylinder joined at the bottom and closed by pistons. The origin is at the bottom left corner. smallPiston and largePiston are the middle of the pistons' upper faces, for load arrows. Refs d1 and d2 are the drawn bores and areaRatio = (d2/d1)² for circular pistons.",
  options: { d1: "bore of the small cylinder (default 0.5)", d2: "bore of the large cylinder (default 1.4)", h: "height of the cylinders (default 1.6)", y1: "height of the small piston's underside (default 0.62 h)", y2: "height of the large piston's underside (default 0.62 h)", gap: "wall-to-wall gap between the cylinders (default 0.5)", liquid: "liquid colour (default bodyFill)" },
  anchors: ["smallPiston", "largePiston", "smallFace", "largeFace"], frame: "none",
  props: (s, ctx) => { const h = lengthProp(s, "h", ctx, { default: 1.6, positive: true }), p = { w1: lengthProp(s, "d1", ctx, { default: 0.5, positive: true }), w2: lengthProp(s, "d2", ctx, { default: 1.4, positive: true }), h, y1: lengthProp(s, "y1", ctx, { default: 0.62 * h, positive: true }), y2: lengthProp(s, "y2", ctx, { default: 0.62 * h, positive: true }), gap: lengthProp(s, "gap", ctx, { default: 0.5, positive: true }), liquid: colorProp(s, "liquid", FLUID) }; if ([p.y1, p.y2].some(y => y < 0.3 * h || y > 0.88 * h)) bad(s, `The pistons of "${s.id}" must stay between 0.3 h and 0.88 h`); return p; },
  draw: (pen, p, ctx) => {
    const x1 = p.w1, x2 = x1 + p.gap, x3 = x2 + p.w2, c = p.h * 0.22, t = p.h * 0.1;
    pen.fill([[0, 0], [x3, 0], [x3, p.y2], [x2, p.y2], [x2, c], [x1, c], [x1, p.y1], [0, p.y1]], p.liquid);
    pen.fill(box(x1 / 2, p.y1 + t / 2, p.w1, t), C.steel, EDGE).fill(box((x2 + x3) / 2, p.y2 + t / 2, p.w2, t), C.steel, EDGE);
    pen.poly([[0, p.h], [0, 0], [x3, 0], [x3, p.h]], EDGE, 2.5).poly([[x1, p.h], [x1, c], [x2, c], [x2, p.h]], EDGE, 2.5);
    pen.anchor("center", x3 / 2, p.h / 2).anchor("bottom", x3 / 2, 0).anchor("smallPiston", x1 / 2, p.y1 + t).anchor("largePiston", (x2 + x3) / 2, p.y2 + t).anchor("smallFace", x1 / 2, p.y1).anchor("largeFace", (x2 + x3) / 2, p.y2);
    pen.refs.d1 = lengthQ(p.w1, ctx); pen.refs.d2 = lengthQ(p.w2, ctx); pen.refs.areaRatio = { value: (p.w2 / p.w1) ** 2, dim: DIMLESS };
    pen.setLabel(x3 / 2, 0, ["below", "below-right", "below-left"], 1);
  },
});
addSample("hydraulicPress", (id, c, r) => [{ id, type: "hydraulicPress", at: P(c.x - 1.3, c.y - 0.8), d1: 0.5, d2: between(r, 1.3, 1.6), h: 1.6 }]);

// --- external flow ------------------------------------------------------------------------------------------

sketch<{ naca: string; c: number; aoa: number; chord: boolean; camber: boolean }>({
  type: "airfoil", aliases: ["aerofoil", "wingSection"], category: "fluids",
  description: "NACA four-digit aerofoil section computed from the standard thickness and camber equations. The origin is the quarter-chord point, about which it is pitched by `aoa` (nose up, flow from the left). Anchors: leadingEdge, trailingEdge, quarterChord, upper(t) and lower(t) at fraction t of the chord. Refs aoa, chord, thickness.",
  options: { naca: "four digits as text (default \"2412\")", chord: "chord length (default 2.8)", aoa: "angle of attack in degrees (default 0)", showChord: "dashed chord line (default true)", showCamber: "camber line (default false)" },
  anchors: ["leadingEdge", "trailingEdge", "quarterChord", "upper(t)", "lower(t)"], anchorArgs: { upper: "number", lower: "number" }, hooks: ["outline"], frame: "none",
  props: (s, ctx) => { const naca = s.naca === undefined ? "2412" : String(s.naca); if (!/^\d{4}$/.test(naca) || Number(naca.slice(2)) < 5 || Number(naca.slice(2)) > 30 || (naca[0] !== "0") !== (naca[1] !== "0")) bad(s, `"naca" of "${s.id}" must be a four-digit section such as "0012" or "2412" (5-30% thick)`); return { naca, c: lengthProp(s, "chord", ctx, { default: 2.8, positive: true }), aoa: angleProp(s, "aoa", ctx, 0), chord: boolProp(s, "showChord", true), camber: boolProp(s, "showCamber") }; },
  draw: (pen, p, ctx) => {
    const m = Number(p.naca[0]) / 100, q = Number(p.naca[1]) / 10, t = Number(p.naca.slice(2)) / 100;
    const yt = (x: number) => 5 * t * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
    const yc = (x: number) => m === 0 ? 0 : x < q ? m / q ** 2 * (2 * q * x - x * x) : m / (1 - q) ** 2 * (1 - 2 * q + 2 * q * x - x * x), dy = (x: number) => m === 0 ? 0 : x < q ? 2 * m / q ** 2 * (q - x) : 2 * m / (1 - q) ** 2 * (q - x);
    const T = ([x, y]: Pt): Pt => { const X = (x - 0.25) * p.c, Y = y * p.c, ca = Math.cos(p.aoa), sa = Math.sin(p.aoa); return [X * ca + Y * sa, -X * sa + Y * ca]; };
    const S = (x: number, s: number): Pt => { const th = Math.atan(dy(x)); return T([x - s * yt(x) * Math.sin(th), yc(x) + s * yt(x) * Math.cos(th)]); };
    const xs = Array.from({ length: 61 }, (_, k) => (1 - Math.cos(Math.PI * k / 60)) / 2), out = [...xs.map(x => S(x, 1)), ...[...xs].reverse().slice(1, -1).map(x => S(x, -1))];
    pen.fill(out, METAL, EDGE, 1.6).body(out);
    if (p.chord) pen.line(T([0, 0]), T([1, 0]), C.component, 1, true);
    if (p.camber && m > 0) pen.poly(xs.map(x => T([x, yc(x)])), C.ray, 1.2);
    pen.anchor("center", ...T([0.4, 0])).anchor("quarterChord", 0, 0).anchor("leadingEdge", ...T([0, 0])).anchor("trailingEdge", ...T([1, 0]));
    pen.argAnchors.upper = x => x >= 0 && x <= 1 ? pen.w(S(x, 1)) : undefined; pen.argAnchors.lower = x => x >= 0 && x <= 1 ? pen.w(S(x, -1)) : undefined;
    pen.refs.aoa = angleQ(p.aoa); pen.refs.chord = lengthQ(p.c, ctx); pen.refs.thickness = lengthQ(t * p.c, ctx);
    const top = S(0.3, 1); pen.setLabel(top[0], top[1], ["above", "above-right", "above-left"], 2);
  },
});
addSample("airfoil", (id, c, r) => [{ id, type: "airfoil", at: P(c.x - 0.7, c.y), naca: pickOf(r, ["0012", "2412", "4415"]), chord: 2.9, aoa: between(r, 0, 12) }]);

sketch<{ R: number; w: number; h: number; n: number; color: string }>({
  type: "cylinderFlow", aliases: ["flowPastCylinder", "streamlines"], category: "fluids",
  description: "Ideal (potential) flow past a circular cylinder at the origin, from left to right: 2n streamlines of ψ = U(r − R²/r) sin θ, equally spaced far upstream, with direction arrows. Lines crowd together over the top and bottom, where the speed is highest (2U). Anchors: stagnationFront, stagnationRear, surface(angle).",
  options: { R: "cylinder radius (default 0.45)", w: "width of the flow field (default 3.4)", h: "height of the flow field (default 2.4)", lines: "streamlines on each side of the axis, 1-10 (default 4)", color: "streamline colour (default rayAlt)" },
  keys: ["R", "w", "h", "lines"], anchors: ["stagnationFront", "stagnationRear", "surface(angle)"], anchorArgs: { surface: "angle" }, hooks: ["radius"], frame: "rotate",
  props: (s, ctx) => { const p = { R: lengthProp(s, "R", ctx, { default: 0.45, positive: true }), w: lengthProp(s, "w", ctx, { default: 3.4, positive: true }), h: lengthProp(s, "h", ctx, { default: 2.4, positive: true }), n: numProp(s, "lines", ctx, { default: 4, min: 1, max: 10, integer: true }), color: colorProp(s, "color", SURF) }; if (p.R > 0.35 * Math.min(p.w, p.h)) bad(s, `The cylinder of "${s.id}" fills too much of its flow field`, "Reduce R or enlarge w and h."); return p; },
  draw: (pen, p) => {
    const a = p.w / 2, N = 80;
    // On each line y(1 − R²/(x² + y²)) = ψ; solved by bisection for y > 0.
    const Y = (x: number, psi: number) => { let lo = Math.sqrt(Math.max(0, p.R ** 2 - x * x)), hi = psi + p.R * 1.5; for (let k = 0; k < 50; k++) { const y = (lo + hi) / 2; if (y * (1 - p.R ** 2 / (x * x + y * y)) < psi) lo = y; else hi = y; } return hi; };
    // Far-field height of the outer line at the field's edge is h/2.
    const top = (p.h / 2) * (1 - p.R ** 2 / (a * a + (p.h / 2) ** 2));
    for (let k = 1; k <= p.n; k++) { const psi = top * (k - 0.5) / (p.n - 0.5); for (const s of [1, -1]) { const pts: Pt[] = Array.from({ length: N + 1 }, (_, j) => { const x = -a + p.w * j / N; return [x, s * Y(x, psi)] as Pt; }); pen.poly(pts, p.color, 1.4); const i = Math.round(N * 0.14); pen.head(pts[i]![0], pts[i]![1], Math.atan2(pts[i + 1]![1] - pts[i - 1]![1], pts[i + 1]![0] - pts[i - 1]![0]), p.color); } }
    pen.circle(0, 0, p.R, METAL, EDGE); pen.radius = p.R;
    pen.anchor("center", 0, 0).anchor("stagnationFront", -p.R, 0).anchor("stagnationRear", p.R, 0); pen.argAnchors.surface = t => pen.at(p.R * Math.cos(t), p.R * Math.sin(t));
    pen.setLabel(0, p.h / 2, ["above", "above-right", "above-left"], 6);
  },
});
addSample("cylinderFlow", (id, c, r) => [{ id, type: "cylinderFlow", at: P(c.x, c.y), R: between(r, 0.4, 0.5), w: 3.3, h: 1.9, lines: pickOf(r, [3, 4]) }]);

const PROFILES = ["uniform", "laminar", "turbulent", "couette", "boundaryLayer"] as const;
sketch<{ kind: typeof PROFILES[number]; h: number; u: number; n: number; walls: boolean; color: string }>({
  type: "velocityProfile", aliases: ["flowProfile"], category: "fluids",
  description: "Velocity profile across a duct or over a wall: arrows from a vertical base line and their envelope. laminar: u = u_max(1 − (2y/h − 1)²). turbulent: the 1/7-power law from each wall. couette: linear, moving upper wall. boundaryLayer: Blasius-like growth to a free stream, over a lower wall only (its height h is 1.4 δ). uniform: plug flow. Origin at the lower wall on the base line; tip(t) is the envelope at height fraction t. Ref meanRatio = mean/maximum velocity (circular pipe for laminar and turbulent).",
  options: { kind: PROFILES.join(" | ") + " (default laminar)", h: "duct height (default 1.8)", u: "length of the longest arrow (default 1.4)", arrows: "number of arrows, 3-15 (default 7)", walls: "draw the hatched walls (default true)", color: "arrow colour (default velocity)" },
  keys: ["kind", "h", "u", "arrows", "walls"], anchors: ["max", "topWall", "tip(t)", "base(t)"], anchorArgs: { tip: "number", base: "number" }, frame: "rotate",
  props: (s, ctx) => ({ kind: enumProp(s, "kind", PROFILES, "laminar"), h: lengthProp(s, "h", ctx, { default: 1.8, positive: true }), u: lengthProp(s, "u", ctx, { default: 1.4, positive: true }), n: numProp(s, "arrows", ctx, { default: 7, min: 3, max: 15, integer: true }), walls: boolProp(s, "walls", true), color: colorProp(s, "color", C.velocity) }),
  draw: (pen, p) => {
    const f = (t: number): number => { switch (p.kind) { case "uniform": return 1; case "laminar": return 1 - (2 * t - 1) ** 2; case "turbulent": return Math.min(1, 2 * Math.min(t, 1 - t)) ** (1 / 7); case "couette": return t; default: { const e = Math.min(1, t * 1.4); return 2 * e - 2 * e ** 3 + e ** 4; } } };
    const N = 120, two = p.kind !== "boundaryLayer", x0 = -p.u * 0.28, x1 = p.u * 1.25;
    pen.line([0, 0], [0, p.h], C.component, 1);
    // Points crowd towards the walls so steep profiles stay smooth.
    const ts = Array.from({ length: N + 1 }, (_, k) => (1 - Math.cos(Math.PI * k / N)) / 2);
    pen.poly(ts.map(t => [p.u * f(t), p.h * t] as Pt), p.color, 1.6);
    for (let k = 0; k < p.n; k++) { const t = two ? (k + 1) / (p.n + 1) : (k + 1) / p.n * 0.97, L = p.u * f(t); if (pen.toPx(L) > 9) pen.arrow([[0, p.h * t], [L - pen.px(1), p.h * t]], p.color, 1.4); }
    if (p.walls) for (const [y, s] of two ? [[0, -1], [p.h, 1]] : [[0, -1]]) { pen.line([x0, y!], [x1, y!], C.ink, 2); const n = Math.max(4, Math.round(pen.toPx(x1 - x0) / 9)); for (let k = 0; k < n; k++) { const x = x0 + (x1 - x0) * (k + 0.7) / n; pen.line([x, y!], [x - pen.px(5), y! + s! * pen.px(6)], C.steel, 0.8); } }
    const tm = p.kind === "couette" || p.kind === "boundaryLayer" ? 1 : 0.5;
    pen.anchor("max", p.u * f(tm), p.h * tm).anchor("topWall", 0, p.h).anchor("center", p.u / 2, p.h / 2).anchor("bottom", 0, 0);
    pen.argAnchors.tip = t => t >= 0 && t <= 1 ? pen.at(p.u * f(t), p.h * t) : undefined; pen.argAnchors.base = frac(pen, [0, 0], [0, p.h]);
    pen.refs.meanRatio = { value: { uniform: 1, laminar: 0.5, turbulent: 49 / 60, couette: 0.5, boundaryLayer: 1 - (0.3 / 1.4) }[p.kind], dim: DIMLESS };
    pen.setLabel(p.u * f(tm), p.h * (two ? 0.5 : 0.9), ["right", "above-right", "below-right"], 1);
  },
});
addSample("velocityProfile", (id, c, r) => [{ id, type: "velocityProfile", at: P(c.x - 0.7, c.y - 0.9), kind: pickOf(r, PROFILES), h: 1.8, u: 1.5 }]);

// --- conduction --------------------------------------------------------------------------------------------------

interface Layer { t: number; k: import("../expr.js").TkQuantity; text?: string }
sketch<{ layers: Layer[]; w: number; h: number; T1: import("../expr.js").TkQuantity; T2: import("../expr.js").TkQuantity; line: boolean }>({
  type: "compositeWall", aliases: ["planeWall", "layeredWall"], category: "fluids",
  description: "Steady conduction through a plane wall of one or more layers: layer widths are to scale and the temperature line is computed from the layers' resistances t/k, so the steepest drop is in the best insulator. Origin at the bottom left corner. interface(k) is the temperature line at interface k (0 = left face). Refs: q (heat flux = ΔT / Σ(t/k)) and T0, T1, … at the interfaces.",
  options: { layers: "[{t: thickness, k: conductivity, text?: name}, ...] from left to right (t in any one unit)", T1: "left face temperature", T2: "right face temperature", w: "drawn total width (default 2.4)", h: "height (default 2)", showLine: "draw the temperature line (default true)" },
  anchors: ["interface(k)", "layer(k)"], anchorArgs: { interface: "number", layer: "number" }, hooks: ["outline"], frame: "none",
  props: (s, ctx) => {
    const layers = listProp<unknown>(s, "layers", { min: 1, max: 8 }).map((raw, k) => { const o = objAt(s, `layers[${k}]`, raw, ["t", "k", "text"]), t = qtyProp(sub1(s, `layers[${k}].t`, o.t), `layers[${k}].t`, ctx), kk = qtyProp(sub1(s, `layers[${k}].k`, o.k), `layers[${k}].k`, ctx); if (!(t.value > 0 && kk.value > 0)) bad(s, `Layer ${k} of "${s.id}" needs a positive thickness and conductivity`); return { t: t.value, tdim: t.dim, k: kk, text: o.text === undefined ? undefined : textProp(sub1(s, `layers[${k}].text`, o.text), `layers[${k}].text`) }; });
    const T1 = qtyProp(s, "T1", ctx), T2 = qtyProp(s, "T2", ctx);
    if (JSON.stringify(T1.dim) !== JSON.stringify(T2.dim)) fail("E_UNIT_MISMATCH", [s.id], `T1 and T2 of "${s.id}" have different units`, { path: propPath(s, "T2") });
    return { layers, w: lengthProp(s, "w", ctx, { default: 2.4, positive: true }), h: lengthProp(s, "h", ctx, { default: 2, positive: true }), T1, T2, line: boolProp(s, "showLine", true) };
  },
  draw: (pen, p) => {
    const tot = p.layers.reduce((q, l) => q + l.t, 0), R = p.layers.map(l => l.t / l.k.value), Rt = R.reduce((q, r) => q + r, 0), xs = [0], th = [0];
    p.layers.forEach((l, k) => { xs.push(xs[k]! + p.w * l.t / tot); th.push(th[k]! + R[k]! / Rt); });
    const hot = p.T1.value >= p.T2.value, y0 = p.layers.some(l => l.text) ? Math.max(p.h * 0.2, pen.px(24)) : p.h * 0.12, y1 = p.h * 0.9, Y = (f: number) => hot ? y1 - (y1 - y0) * f : y0 + (y1 - y0) * f, fills = [C.surfaceFill, C.bodyFill, METAL, C.white];
    p.layers.forEach((l, k) => { const b = box((xs[k]! + xs[k + 1]!) / 2, p.h / 2, xs[k + 1]! - xs[k]!, p.h); pen.fill(b, fills[k % 4]!, EDGE, 1.4); });
    if (p.line) { pen.poly(xs.map((x, k) => [x, Y(th[k]!)] as Pt), C.force, 2); xs.forEach((x, k) => pen.dot(x, Y(th[k]!), C.force, 2.6)); }
    p.layers.forEach((l, k) => { if (l.text) { const f = box((xs[k]! + xs[k + 1]!) / 2, p.h / 2, xs[k + 1]! - xs[k]!, p.h); pen.fit((xs[k]! + xs[k + 1]!) / 2, pen.px(11), l.text, f, 11, C.text); } });
    pen.body(box(p.w / 2, p.h / 2, p.w, p.h)).anchor("center", p.w / 2, p.h / 2);
    pen.argAnchors.interface = k => xs[k] === undefined ? undefined : pen.at(xs[k]!, Y(th[k]!)); pen.argAnchors.layer = k => p.layers[k] ? pen.at((xs[k]! + xs[k + 1]!) / 2, p.h / 2) : undefined;
    const kd = p.layers[0]!.k.dim, td = (p.layers[0] as Layer & { tdim: typeof kd }).tdim;
    // q = ΔT k / t, so its dimension is dim(T) dim(k) / dim(t).
    const inv = dimDiv(td.base, kd.base);
    pen.refs.q = { value: (p.T1.value - p.T2.value) / Rt, dim: { base: dimDiv(p.T1.dim.base, inv), angle: 0 } };
    th.forEach((f, k) => { pen.refs[`T${k}`] = { value: p.T1.value + (p.T2.value - p.T1.value) * f, dim: p.T1.dim }; });
    pen.setLabel(p.w / 2, p.h, ["above", "below", "above-right"]);
  },
});
addSample("compositeWall", (id, c, r) => [{ id, type: "compositeWall", at: P(c.x - 1.4, c.y - 1), w: 2.8, h: 2, T1: pickOf(r, [800, 300]), T2: pickOf(r, [350, 320]), layers: [{ t: 10, k: 0.7, text: "brick" }, { t: 8, k: 0.05, text: "wool" }, { t: 8, k: 1.2, text: "tile" }] }]);
