/**
 * Electrical symbols, second set, on the same conventions as circuits.ts: ink
 * strokes, 1.4 px bodies, 1.6 px plates, 1.2 px wires, pins pin0/pin1 at ±0.3
 * plus role names, and the options rotation, scale, flip and span. IEC 60617
 * shapes are used where IEC and ANSI differ, unless the text says otherwise.
 */
import { DIMLESS } from "../expr.js";
import { fail } from "../errors.js";
import type { LabelPosition } from "../types.js";
import { DEG, P, addSample, angleProp, boolProp, boxPrims, definePart, enumProp, lengthProp, numProp, pickOf, propPath, sizeProp, textProp, upright, v } from "./kit.js";
import type { ElementSpec, PartContext } from "./kit.js";
import { C, Pen, box, ell, ring, sketch } from "./sketch.js";
import type { Pt } from "./sketch.js";

const INK: string = C.ink, BODY = 1.4, PLATE = 1.6, WIRE = 1.2;

interface SymP { rotation: number; scale: number; flip: boolean; span?: number; variant: string; text?: string; textSize: number; on: boolean }
interface SymDef {
  type: string; aliases?: string[]; description: string;
  pins: Record<string, Pt>;
  /** Role names for pins. */
  roles?: Record<string, string>;
  variants?: string[];
  options?: Record<string, string>;
  keys?: ("text" | "textSize" | "closed" | "dots")[];
  span?: boolean;
  body?: Pt[];
  draw(p: Pen, o: SymP): void;
}
function component(d: SymDef): void {
  const names = Object.keys(d.pins), roles = Object.keys(d.roles ?? {}), span = d.span !== false && names.includes("pin0") && names.includes("pin1");
  const keys = [...(d.variants ? ["variant"] : []), ...(d.keys ?? [])];
  definePart<SymP>({
    type: d.type, aliases: d.aliases, category: "circuits", description: d.description, positioning: "placed",
    options: { ...(d.variants ? { variant: `${d.variants.join(" | ")} (default ${d.variants[0]})` } : {}), ...(d.options ?? {}), rotation: "degrees", scale: "size factor (default 1; use the same scale as the other symbols of the circuit)", flip: "mirror across the axis", ...(span ? { span: "pin-to-pin distance (world); leads are extended" } : {}) },
    propKeys: ["rotation", "scale", "flip", ...(span ? ["span"] : []), ...keys],
    props: (s: ElementSpec, ctx: PartContext) => {
      const p: SymP = { rotation: angleProp(s, "rotation", ctx, 0), scale: numProp(s, "scale", ctx, { default: 1, min: 0.2, max: 20 }), flip: boolProp(s, "flip"), span: s.span === undefined ? undefined : lengthProp(s, "span", ctx, { positive: true }), variant: d.variants ? enumProp(s, "variant", d.variants, d.variants[0]!) : "", text: textProp(s, "text"), textSize: sizeProp(s, "textSize", 11), on: boolProp(s, d.keys?.includes("dots") ? "dots" : "closed", d.keys?.includes("dots") ?? false) };
      if (p.span !== undefined) { const w = Math.abs(d.pins.pin1![0] - d.pins.pin0![0]) * p.scale; if (p.span < w - 1e-12) fail("E_INVALID_VALUE", [s.id], `span of "${s.id}" (${p.span}) is shorter than the symbol (${w.toFixed(3)})`, { path: propPath(s, "span"), measured: { span: p.span, symbolWidth: w } }); }
      return p;
    },
    anchors: ["center", ...names, ...roles, ...(span ? ["start", "end"] : [])], hooks: d.body ? ["outline"] : undefined,
    geometry: (i, ctx) => {
      const p = i.props, pen = new Pen({ o: i.origin, rot: p.rotation, s: p.scale, flip: p.flip }, ctx);
      d.draw(pen, p);
      const at: Record<string, Pt> = { center: [0, 0], ...d.pins };
      if (span && p.span !== undefined) for (const [n, s] of [["pin0", -1], ["pin1", 1]] as const) { const q = d.pins[n]!, e: Pt = [s * p.span / 2 / p.scale, q[1]]; if (Math.abs(e[0] - q[0]) > 1e-12) pen.line(q, e, INK, WIRE); at[n] = e; }
      for (const [r, n] of Object.entries(d.roles ?? {})) at[r] = at[n]!;
      if (span) { at.start = at.pin0!; at.end = at.pin1!; }
      for (const [n, q] of Object.entries(at)) pen.anchor(n, ...q);
      if (d.body) pen.body(d.body);
      const bb = boxPrims(pen.prims, ctx), vert = Math.abs(Math.sin(p.rotation)) > 0.7, mid = v((bb.x0 + bb.x1) / 2, (bb.y0 + bb.y1) / 2);
      const label = vert ? { at: v(bb.x1, mid.y), candidates: ["right", "left", "above-right", "below-right", "above", "below"] as LabelPosition[] } : { at: v(mid.x, bb.y1), candidates: ["above", "below", "above-right", "above-left", "below-right", "below-left", "right", "left"] as LabelPosition[] };
      return { prims: d.type === "motor" || d.type === "generator" ? pen.prims.map(upright) : pen.prims, fits: pen.fits, anchors: pen.anchors, outline: pen.outline, label, refs: { scale: { value: p.scale, dim: DIMLESS } } };
    },
  });
}
const TWO: Record<string, Pt> = { pin0: [-0.3, 0], pin1: [0.3, 0] };
const leads = (p: Pen, a: number, b: number, y = 0) => p.line([-0.3, y], [a, y], INK, WIRE).line([b, y], [0.3, y], INK, WIRE);
/** Small arrow from a to b with a filled head. */
const tick = (p: Pen, a: Pt, b: Pt) => p.arrow([a, b], INK, 1);
const triangle = (p: Pen, x0: number, x1: number, h: number) => p.fill([[x0, h], [x0, -h], [x1, 0]], INK, INK, 1);

// --- passive parts --------------------------------------------------------------------------------

const RECT = box(0, 0, 0.4, 0.16);
component({ type: "impedance", aliases: ["resistorIEC", "resistorBox", "loadBox"], description: "Rectangle symbol: the IEC resistor, or a general impedance or load Z. Use `resistor` for the zig-zag (ANSI) form. Pins at ±0.3.", pins: TWO, body: RECT, keys: ["text", "textSize"], options: { text: "text inside, e.g. Z (must fit; usually use label instead)", textSize: "11-13 (default 11)" }, draw: (p, o) => { leads(p, -0.2, 0.2).fill(RECT, C.white, INK); if (o.text) p.fit(0, 0, o.text, RECT, o.textSize); } });
component({ type: "thermistor", description: "Thermistor (IEC): a rectangle resistor crossed by a line with a flat foot. variant ntc or ptc adds −t° or +t° at the foot. Pins at ±0.3.", pins: TWO, variants: ["plain", "ntc", "ptc"], draw: (p, o) => { leads(p, -0.2, 0.2).fill(RECT, C.white, INK).poly([[-0.23, -0.17], [-0.14, -0.17], [0.15, 0.17]], INK, BODY); if (o.variant !== "plain") p.place(o.variant === "ntc" ? "−t°" : "+t°", [{ x: -0.23, y: -0.17, anchor: "end", dx: -4 }, { x: -0.23, y: -0.17, anchor: "start", dx: 5 }, { x: -0.23, y: -0.17, dy: -11 }, { x: -0.23, y: -0.17, dy: 11 }], { color: INK }); } });
component({ type: "photoresistor", aliases: ["ldr", "lightDependentResistor"], description: "Light-dependent resistor (LDR): a rectangle resistor with two arrows of incoming light. Pins at ±0.3.", pins: TWO, draw: p => { leads(p, -0.2, 0.2).fill(RECT, C.white, INK); for (const x of [-0.12, 0]) tick(p, [x - 0.1, 0.27], [x, 0.11]); } });
component({ type: "variableCapacitor", aliases: ["trimmer"], description: "Variable capacitor: two plates crossed by a diagonal arrow. Pins at ±0.3.", pins: TWO, draw: p => { leads(p, -0.045, 0.045).line([-0.045, -0.15], [-0.045, 0.15], INK, PLATE).line([0.045, -0.15], [0.045, 0.15], INK, PLATE); tick(p, [-0.17, -0.19], [0.17, 0.19]); } });
component({ type: "crystal", aliases: ["quartzCrystal", "resonator"], description: "Quartz crystal (resonator): a rectangle between two plates. Pins at ±0.3.", pins: TWO, draw: p => { leads(p, -0.13, 0.13).line([-0.13, -0.1], [-0.13, 0.1], INK, PLATE).line([0.13, -0.1], [0.13, 0.1], INK, PLATE).fill(box(0, 0, 0.14, 0.28), C.white, INK); } });

component({
  type: "transformer", description: "Transformer with facing windings. iron (two core lines), air (no core) or centreTapped (iron core and a secondary tap). Primary pins p1 (top) and p2 on the left, secondary s1 (top) and s2 on the right, 0.8 apart; `tap` is the centre tap (for other variants, the middle of the secondary). Dots mark in-phase ends.",
  pins: { p1: [-0.4, 0.4], p2: [-0.4, -0.4], s1: [0.4, 0.4], s2: [0.4, -0.4], tap: [0.4, 0] }, roles: { pin0: "p1", pin1: "p2" }, span: false, variants: ["iron", "air", "centreTapped"], keys: ["dots"], options: { dots: "polarity dots at p1 and s1 (default true)" },
  draw: (p, o) => {
    const r = 0.1, x = 0.17;
    for (const s of [-1, 1]) {
      p.poly([[s * 0.4, 0.4], [s * x, 0.4]], INK, WIRE).poly([[s * 0.4, -0.4], [s * x, -0.4]], INK, WIRE);
      const pts: Pt[] = []; for (let k = 0; k < 4; k++) pts.push(...ell(s * x, 0.3 - 0.2 * k, r * 0.9, r, Math.PI / 2, s < 0 ? -Math.PI / 2 : 3 * Math.PI / 2, 14)); p.poly(pts, INK, BODY);
      if (o.on) p.dot(s * (x + 0.075), 0.33, INK, 2);
    }
    if (o.variant !== "air") for (const s of [1, -1]) p.line([s * 0.025, -0.4], [s * 0.025, 0.4], INK, PLATE);
    if (o.variant === "centreTapped") p.line([x, 0], [0.4, 0], INK, WIRE);
  },
});

// --- machines ------------------------------------------------------------------------------------------

for (const [type, letter, aliases, words] of [["motor", "M", ["electricMotor"], "Electric motor"], ["generator", "G", ["alternator", "dynamo"], "Electric generator"]] as const) {
  component({
    type, aliases: [...aliases], description: `${words}: a circle with ${letter} and the mark of its supply (dc a bar, ac a sine, threePhase 3~). Pins at ±0.35; for a three-phase machine also take its lines to rim points a, b, c on top. The text must fit: use scale 1.8 or more at 50 px per unit.`,
    pins: { pin0: [-0.35, 0], pin1: [0.35, 0], a: [-0.12, 0.2138], b: [0, 0.245], c: [0.12, 0.2138] }, variants: ["dc", "ac", "threePhase"], body: ring(0, 0, 0.245, 0.245, 48),
    draw: (p, o) => {
      if (o.variant !== "threePhase") p.line([-0.35, 0], [-0.245, 0], INK, WIRE).line([0.245, 0], [0.35, 0], INK, WIRE);
      const R = ring(0, 0, 0.245, 0.245, 48);
      p.circle(0, 0, 0.245, C.white, INK);
      const tight = p.toPx(0.245) < (o.variant === "threePhase" ? 21 : 15), up = tight ? 0 : p.px(o.variant === "threePhase" ? 7 : 4.5);
      p.fit(0, up, letter, R, 12);
      if (!tight) { const y = -p.px(8), w = p.px(6); if (o.variant === "dc") p.line([-w, y], [w, y], INK, 1.2); else if (o.variant === "ac") p.poly(Array.from({ length: 17 }, (_, k) => { const t = -1 + k / 8; return [w * t, y + p.px(2.4) * Math.sin(Math.PI * t)] as Pt; }), INK, 1.2); else p.fit(0, -p.px(9.5), "3~", R); }
    },
  });
}

component({
  type: "relay", description: "Relay: a coil (rectangle, pins a1 top and a2 bottom) linked by a dashed line to a changeover contact on the right: common at the bottom, normally closed nc and normally open no on top. closed: true draws it energised.",
  pins: { a1: [-0.42, 0.4], a2: [-0.42, -0.4], common: [0.34, -0.4], nc: [0.22, 0.4], no: [0.46, 0.4] }, roles: { pin0: "a1", pin1: "a2" }, span: false, keys: ["closed"], options: { closed: "energised: the contact rests on no (default false)" },
  draw: (p, o) => {
    p.line([-0.42, 0.4], [-0.42, 0.09], INK, WIRE).line([-0.42, -0.4], [-0.42, -0.09], INK, WIRE).fill(box(-0.42, 0, 0.3, 0.18), C.white, INK).line([-0.49, -0.09], [-0.35, 0.09], INK, 1);
    const tip: Pt = o.on ? [0.45, 0.15] : [0.23, 0.15];
    p.line([0.34, -0.4], [0.34, -0.17], INK, WIRE).line([0.34, -0.17], tip, INK, PLATE).line([0.22, 0.4], [0.22, 0.17], INK, WIRE).line([0.46, 0.4], [0.46, 0.17], INK, WIRE);
    p.dot(0.34, -0.17, INK, 2);
    const m = 0.5; p.line([-0.27, 0], [0.34 + (tip[0] - 0.34) * m - p.px(2), 0], C.component, 1, true);
  },
});
component({ type: "circuitBreaker", aliases: ["breaker"], description: "Circuit breaker (IEC): a switch contact with a cross at the fixed contact. closed: true closes it. Pins at ±0.3.", pins: TWO, keys: ["closed"], options: { closed: "boolean (default false)" }, draw: (p, o) => { const d = 0.045; leads(p, -0.16, 0.14).line([-0.16, 0], o.on ? [0.14, 0] : [0.13, 0.15], INK, BODY).line([0.14 - d, -d], [0.14 + d, d], INK, BODY).line([0.14 - d, d], [0.14 + d, -d], INK, BODY); } });

// --- semiconductors ---------------------------------------------------------------------------------------

const DIODE_ROLES = { anode: "pin0", cathode: "pin1" };
component({ type: "schottkyDiode", aliases: ["schottky"], description: "Schottky diode: a diode whose cathode bar has square S-shaped ends; anode pin0, cathode pin1.", pins: TWO, roles: DIODE_ROLES, draw: p => { leads(p, -0.1, 0.1); triangle(p, -0.1, 0.1, 0.11).poly([[0.04, 0.07], [0.04, 0.12], [0.1, 0.12], [0.1, -0.12], [0.16, -0.12], [0.16, -0.07]], INK, PLATE); } });
component({ type: "photodiode", description: "Photodiode: a diode with two arrows of incoming light; anode pin0, cathode pin1. (An LED has outgoing arrows.)", pins: TWO, roles: DIODE_ROLES, draw: p => { leads(p, -0.1, 0.1); triangle(p, -0.1, 0.1, 0.11).line([0.1, -0.11], [0.1, 0.11], INK, PLATE); for (const x of [-0.02, 0.09]) tick(p, [x + 0.1, 0.29], [x, 0.15]); } });
component({ type: "thyristor", aliases: ["scr"], description: "Thyristor (SCR): a diode with a gate lead from the cathode side; anode pin0, cathode pin1, gate.", pins: { ...TWO, gate: [0.24, -0.25] }, roles: DIODE_ROLES, draw: p => { leads(p, -0.1, 0.1); triangle(p, -0.1, 0.1, 0.11).line([0.1, -0.11], [0.1, 0.11], INK, PLATE).poly([[0.1, -0.03], [0.24, -0.17], [0.24, -0.25]], INK, WIRE); } });
component({ type: "triac", description: "Triac: two opposed triangles between two bars with a gate; main terminals mt1 (pin1, gate side) and mt2 (pin0).", pins: { ...TWO, gate: [0.26, -0.29] }, roles: { mt2: "pin0", mt1: "pin1" }, draw: p => { leads(p, -0.1, 0.1).line([-0.1, -0.2], [-0.1, 0.2], INK, PLATE).line([0.1, -0.2], [0.1, 0.2], INK, PLATE).fill([[-0.1, 0.18], [-0.1, 0.01], [0.1, 0.095]], C.white, INK).fill([[0.1, -0.01], [0.1, -0.18], [-0.1, -0.095]], C.white, INK).poly([[0.1, -0.1], [0.26, -0.21], [0.26, -0.29]], INK, WIRE); } });
const FET_ROLES = { pin0: "gate", pin1: "drain", pin2: "source", g: "gate", d: "drain", s: "source" };
component({
  type: "jfet", description: "Junction FET, variant n (gate arrow into the channel) or p (arrow out): gate left, drain top, source bottom.", pins: { gate: [-0.3, -0.09], drain: [0.12, 0.32], source: [0.12, -0.32] }, roles: FET_ROLES, span: false, variants: ["n", "p"],
  draw: (p, o) => { p.line([-0.05, -0.17], [-0.05, 0.17], INK, 2.5).poly([[-0.05, 0.11], [0.12, 0.11], [0.12, 0.32]], INK, WIRE).poly([[-0.05, -0.11], [0.12, -0.11], [0.12, -0.32]], INK, WIRE); const y = -0.09; if (o.variant === "n") p.arrow([[-0.3, y], [-0.06, y]], INK, WIRE); else { p.line([-0.3, y], [-0.05, y], INK, WIRE); p.head(-0.2, y, Math.PI, INK); } },
});
component({
  type: "igbt", description: "Insulated-gate bipolar transistor (n-channel): gate left, collector top, emitter bottom with an outgoing arrow.", pins: { gate: [-0.3, 0], collector: [0.12, 0.32], emitter: [0.12, -0.32] }, roles: { pin0: "gate", pin1: "collector", pin2: "emitter", g: "gate", c: "collector", e: "emitter" }, span: false,
  draw: p => { p.line([-0.3, 0], [-0.13, 0], INK, WIRE).line([-0.13, -0.14], [-0.13, 0.14], INK, PLATE).line([-0.07, -0.16], [-0.07, 0.16], INK, 2.5).poly([[-0.07, 0.08], [0.12, 0.2], [0.12, 0.32]], INK, BODY).line([0.12, -0.2], [0.12, -0.32], INK, BODY); p.arrow([[-0.07, -0.08], [0.12, -0.2]], INK, BODY); },
});
const DIAMOND: Pt[] = [[-0.2, 0], [0, -0.2], [0.2, 0], [0, 0.2]];
component({ type: "dependentSource", aliases: ["controlledSource"], description: "Dependent (controlled) source: a diamond with + and − (voltage, + at pin0) or an arrow from pin0 to pin1 (current). Write the controlling law in the label, e.g. 2i_x or g_m v_{gs}. Pins at ±0.3.", pins: TWO, roles: { plus: "pin0", minus: "pin1" }, variants: ["voltage", "current"], body: DIAMOND, draw: (p, o) => { leads(p, -0.2, 0.2).fill(DIAMOND, C.white, INK); if (o.variant === "current") { p.line([-0.12, 0], [0.11, 0], INK, BODY).poly([[0.04, 0.05], [0.11, 0], [0.04, -0.05]], INK, BODY); } else p.line([-0.14, 0], [-0.06, 0], INK, WIRE).line([-0.1, -0.04], [-0.1, 0.04], INK, WIRE).line([0.06, 0], [0.14, 0], INK, WIRE); } });

// --- transducers -------------------------------------------------------------------------------------------------

component({ type: "antenna", aliases: ["aerial"], description: "Antenna: a mast with a V-shaped top; its single pin is at the bottom (the origin).", pins: { pin0: [0, 0] }, roles: { feed: "pin0" }, span: false, draw: p => { p.line([0, 0], [0, 0.5], INK, BODY).poly([[-0.16, 0.5], [0, 0.26], [0.16, 0.5]], INK, BODY); } });
component({ type: "loudspeaker", aliases: ["speaker"], description: "Loudspeaker: a box and cone facing right, with pins pin0 (upper) and pin1 (lower) on the left.", pins: { pin0: [-0.3, 0.07], pin1: [-0.3, -0.07] }, span: false, draw: p => { p.line([-0.3, 0.07], [-0.09, 0.07], INK, WIRE).line([-0.3, -0.07], [-0.09, -0.07], INK, WIRE).fill(box(-0.02, 0, 0.14, 0.26), C.white, INK).fill([[0.05, -0.13], [0.2, -0.27], [0.2, 0.27], [0.05, 0.13]], C.white, INK); } });
component({ type: "microphone", description: "Microphone (IEC): a circle with a bar on its sound side (right), pins pin0 (upper) and pin1 (lower) on the left.", pins: { pin0: [-0.3, 0.08], pin1: [-0.3, -0.08] }, span: false, body: ring(0, 0, 0.17, 0.17, 48), draw: p => { const x = -Math.sqrt(0.17 ** 2 - 0.08 ** 2); p.line([-0.3, 0.08], [x, 0.08], INK, WIRE).line([-0.3, -0.08], [x, -0.08], INK, WIRE).circle(0, 0, 0.17, C.white, INK).line([0.17, -0.17], [0.17, 0.17], INK, 2.5); } });

for (const t of ["impedance", "photoresistor", "variableCapacitor", "crystal", "circuitBreaker", "schottkyDiode", "photodiode", "dependentSource"]) addSample(t, (id, c, r) => [{ id, type: t, at: P(c.x, c.y), scale: 2.4, ...(t === "dependentSource" ? { variant: pickOf(r, ["voltage", "current"]) } : {}) }, { id: `${id}_l`, type: "wire", points: [P(c.x - 1.5, c.y), `${id}.pin0`] }, { id: `${id}_r`, type: "wire", points: [`${id}.pin1`, P(c.x + 1.5, c.y)] }]);
addSample("thermistor", (id, c, r) => [{ id, type: "thermistor", at: P(c.x, c.y), scale: 2.4, span: 2.6, variant: pickOf(r, ["plain", "ntc", "ptc"]) }]);
for (const t of ["thyristor", "triac"]) addSample(t, (id, c) => [{ id, type: t, at: P(c.x, c.y), scale: 2.6, span: 2.6 }]);
addSample("jfet", (id, c, r) => [{ id, type: "jfet", at: P(c.x, c.y), scale: 2.4, variant: pickOf(r, ["n", "p"]) }]);
addSample("igbt", (id, c) => [{ id, type: "igbt", at: P(c.x, c.y), scale: 2.4 }]);
addSample("transformer", (id, c, r) => [{ id, type: "transformer", at: P(c.x, c.y), scale: 2.2, variant: pickOf(r, ["iron", "air", "centreTapped"]) }]);
for (const t of ["motor", "generator"]) addSample(t, (id, c, r) => [{ id, type: t, at: P(c.x, c.y), scale: 2.4, variant: pickOf(r, ["dc", "ac", "threePhase"]) }]);
addSample("relay", (id, c, r) => [{ id, type: "relay", at: P(c.x, c.y), scale: 2.2, closed: r() < 0.5 }]);
addSample("antenna", (id, c) => [{ id, type: "antenna", at: P(c.x, c.y - 0.7), scale: 2.4 }]);
for (const t of ["loudspeaker", "microphone"]) addSample(t, (id, c) => [{ id, type: t, at: P(c.x, c.y), scale: 2.6 }]);

// --- three-phase source ------------------------------------------------------------------------------------------------

sketch<{ delta: boolean; d: number; r: number; names: boolean }>({
  type: "threePhaseSource", aliases: ["wyeSource", "deltaSource"], category: "circuits",
  description: "Three-phase source as three AC sources in star (wye, about the neutral n at the origin) or in delta. Terminals a (top), b (lower right) and c (lower left), in positive sequence clockwise; the phase shift of each source is up to the labels you add.",
  options: { connection: "wye (default) | delta", size: "neutral-to-terminal distance (default 1.2)", radius: "radius of the source circles (default 0.2 of size)", names: "name the terminals a, b, c and n (default true)" },
  anchors: ["a", "b", "c", "n", "phaseA", "phaseB", "phaseC"], frame: "none",
  props: (s, ctx) => { const d = lengthProp(s, "size", ctx, { default: 1.2, positive: true }); return { delta: enumProp(s, "connection", ["wye", "delta"] as const, s.type === "deltaSource" ? "delta" : "wye") === "delta", d, r: lengthProp(s, "radius", ctx, { default: 0.2 * d, positive: true }), names: boolProp(s, "names", true) }; },
  draw: (pen, p) => {
    const T = [90, -30, 210].map(a => [p.d * Math.cos(a * DEG), p.d * Math.sin(a * DEG)] as Pt), nm = ["a", "b", "c"], src: Pt[] = [];
    const branch = (q: Pt, w: Pt) => { const m: Pt = [(q[0] + w[0]) / 2, (q[1] + w[1]) / 2], L = Math.hypot(w[0] - q[0], w[1] - q[1]), u: Pt = [(w[0] - q[0]) / L, (w[1] - q[1]) / L]; pen.line(q, [m[0] - u[0] * p.r, m[1] - u[1] * p.r], INK, WIRE).line([m[0] + u[0] * p.r, m[1] + u[1] * p.r], w, INK, WIRE).circle(m[0], m[1], p.r, C.white, INK).poly(Array.from({ length: 21 }, (_, k) => { const t = -1 + k / 10; return [m[0] + p.r * 0.6 * t, m[1] + p.r * 0.33 * Math.sin(Math.PI * t)] as Pt; }), INK, WIRE); src.push(m); };
    if (p.delta) { branch(T[0]!, T[1]!); branch(T[1]!, T[2]!); branch(T[2]!, T[0]!); } else { T.forEach(t => branch([0, 0], t)); pen.dot(0, 0, INK, 2.6); }
    T.forEach((t, k) => { pen.dot(...t, INK, 2.6).anchor(nm[k]!, ...t).anchor(`phase${"ABC"[k]}`, ...src[k]!); if (p.names) pen.text(...t, nm[k]!, { size: 12, color: INK, ...[{ dx: 11, dy: 2 }, { dx: 11, dy: -4 }, { dx: -11, dy: -4 }][k]! }); });
    if (p.names && !p.delta) pen.text(0, 0, "n", { size: 12, color: INK, dy: -12 });
    pen.anchor("n", 0, 0).anchor("center", 0, 0);
  },
});
addSample("threePhaseSource", (id, c, r) => [{ id, type: "threePhaseSource", at: P(c.x, c.y - 0.25), size: 1.15, connection: pickOf(r, ["wye", "delta"] as const) }]);
