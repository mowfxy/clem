/**
 * Circuit symbols beyond the basic set of schematic_kit.ts, described as primitives in local pixels so one
 * renderer can turn, mirror and scale them while polarity marks and letters stay upright. This module imports
 * nothing that runs at load time: schematic_kit.ts builds its symbol list from the tables here.
 */

import type { Box, Pt } from "./schematic_kit.js";

const INK = "#1b1d21";
const FONT = "'Mowafy Sans','Segoe UI',Arial,Helvetica,sans-serif";
const STROKE = 1.6;
const num = (n: number) => (Math.round(n * 100) / 100).toString();
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

type P2 = [number, number];
export type Prim =
  | { k: "poly"; pts: P2[]; close?: boolean; fill?: string; w?: number; dash?: boolean }
  | { k: "circle"; c: P2; r: number; fill?: string }
  /** An upright + or −. */
  | { k: "mark"; p: P2; plus: boolean; s?: number }
  | { k: "text"; p: P2; t: string; size?: number; bold?: boolean; anchor?: "start" | "middle" | "end" }
  /** A filled arrowhead with its tip at `tip`, pointing away from `from`. */
  | { k: "head"; tip: P2; from: P2; s?: number }
  | { k: "dot"; c: P2; r?: number };

const line = (...pts: P2[]): Prim => ({ k: "poly", pts });
const arrow = (from: P2, tip: P2, s?: number): Prim[] => [line(from, tip), { k: "head", tip, from, s }];
const circle = (c: P2, r: number, fill = "#fff"): Prim => ({ k: "circle", c, r, fill });
const rect = (x: number, y: number, w: number, h: number, fill = "#fff"): Prim => ({ k: "poly", pts: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], close: true, fill });
const arc = (cx: number, cy: number, r: number, a0: number, a1: number, n = 14): P2[] => Array.from({ length: n + 1 }, (_, i): P2 => { const a = a0 + ((a1 - a0) * i) / n; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });

/** Draws primitives through a map from local to page coordinates. `k` scales sizes that do not follow the map. */
export function drawPrims(prims: Prim[], T: (p: P2) => Pt, k = 1): string {
  const head = (tip: Pt, from: Pt, s: number) => {
    const d = Math.hypot(tip.x - from.x, tip.y - from.y) || 1, ux = (tip.x - from.x) / d, uy = (tip.y - from.y) / d;
    const b = (side: number) => `L${num(tip.x - ux * s - uy * s * 0.6 * side)} ${num(tip.y - uy * s + ux * s * 0.6 * side)}`;
    return `<path data-mark="arrow" d="M${num(tip.x)} ${num(tip.y)} ${b(1)} ${b(-1)} Z" fill="${INK}"/>`;
  };
  return prims.map((q) => {
    switch (q.k) {
      case "poly": return `<path d="${q.pts.map((p, i) => { const v = T(p); return `${i ? "L" : "M"}${num(v.x)} ${num(v.y)}`; }).join(" ")}${q.close ? " Z" : ""}" fill="${q.fill ?? "none"}" stroke="${INK}" stroke-width="${q.w ?? STROKE}"${q.dash ? ' stroke-dasharray="4 3"' : ""} stroke-linejoin="round" stroke-linecap="round"/>`;
      case "circle": { const c = T(q.c); return `<circle cx="${num(c.x)}" cy="${num(c.y)}" r="${num(q.r * k)}" fill="${q.fill ?? "none"}" stroke="${INK}" stroke-width="${STROKE}"/>`; }
      case "dot": { const c = T(q.c); return `<circle data-mark="dot" cx="${num(c.x)}" cy="${num(c.y)}" r="${num((q.r ?? 2.8) * k)}" fill="${INK}"/>`; }
      case "mark": { const c = T(q.p), s = (q.s ?? 4) * k; return `<path data-mark="${q.plus ? "plus" : "minus"}" d="M${num(c.x - s)} ${num(c.y)} H${num(c.x + s)}${q.plus ? ` M${num(c.x)} ${num(c.y - s)} V${num(c.y + s)}` : ""}" stroke="${INK}" stroke-width="1.4" stroke-linecap="round"/>`; }
      case "text": { const c = T(q.p), size = (q.size ?? 14) * k; return `<text class="glyph" x="${num(c.x)}" y="${num(c.y + size * 0.36)}" font-family="${FONT}" font-size="${num(size)}"${q.bold === false ? "" : ' font-weight="600"'} fill="${INK}" text-anchor="${q.anchor ?? "middle"}">${esc(q.t)}</text>`; }
      case "head": return head(T(q.tip), T(q.from), (q.s ?? 8) * k);
    }
  }).join("");
}

// --- Two-terminal symbols --------------------------------------------------------
// Local u runs from the `from` terminal (−half) to the `to` terminal (+half); w is to the right of that direction.

export const EXTRA_KINDS = [
  "zener", "schottky", "photodiode", "varactor", "polarized-capacitor", "variable-capacitor", "variable-inductor", "iron-core-inductor",
  "thermistor", "ldr", "varistor", "impedance", "fuse", "crystal", "pushbutton", "motor", "generator", "speaker", "microphone", "buzzer",
  "galvanometer", "ohmmeter", "pulse-source", "relay-coil", "diac", "open",
] as const;
export type ExtraKind = (typeof EXTRA_KINDS)[number];
export const EXTRA_SIZE: Record<ExtraKind, { half: number; thick: number }> = {
  zener: { half: 10, thick: 12 }, schottky: { half: 10, thick: 12 }, photodiode: { half: 10, thick: 20 }, varactor: { half: 13, thick: 11 },
  "polarized-capacitor": { half: 6, thick: 16 }, "variable-capacitor": { half: 5, thick: 18 }, "variable-inductor": { half: 24, thick: 17 }, "iron-core-inductor": { half: 24, thick: 13 },
  thermistor: { half: 24, thick: 17 }, ldr: { half: 24, thick: 25 }, varistor: { half: 24, thick: 15 }, impedance: { half: 24, thick: 10 }, fuse: { half: 20, thick: 8 },
  crystal: { half: 10, thick: 13 }, pushbutton: { half: 17, thick: 13 }, motor: { half: 17, thick: 17 }, generator: { half: 17, thick: 17 }, speaker: { half: 13, thick: 22 },
  microphone: { half: 14, thick: 15 }, buzzer: { half: 14, thick: 15 }, galvanometer: { half: 14, thick: 14 }, ohmmeter: { half: 14, thick: 14 },
  "pulse-source": { half: 17, thick: 17 }, "relay-coil": { half: 14, thick: 15 }, diac: { half: 10, thick: 14 }, open: { half: 0, thick: 0 },
};
export const EXTRA_ALIASES: Record<string, ExtraKind> = {
  "zener-diode": "zener", "schottky-diode": "schottky", "photo-diode": "photodiode", varicap: "varactor", "electrolytic-capacitor": "polarized-capacitor", electrolytic: "polarized-capacitor", "polarised-capacitor": "polarized-capacitor",
  "trimmer-capacitor": "variable-capacitor", "iron-core": "iron-core-inductor", ntc: "thermistor", ptc: "thermistor", photoresistor: "ldr", "light-dependent-resistor": "ldr",
  z: "impedance", box: "impedance", heater: "impedance", quartz: "crystal", xtal: "crystal", button: "pushbutton", "push-button": "pushbutton", "loudspeaker": "speaker", "square-source": "pulse-source", "clock-source": "pulse-source",
  "open-circuit": "open", "open-terminals": "open", gap: "open", coil_relay: "relay-coil",
};

const ZIGZAG: P2[] = [[-24, 0], [-20, -7], [-12, 7], [-4, -7], [4, 7], [12, -7], [20, 7], [24, 0]];
const bumps = (r = 6): Prim => ({ k: "poly", pts: [0, 1, 2, 3].flatMap((i) => arc(-24 + 12 * i + 6, 0, r, -Math.PI, 0, 10)) });
const triangle = (fill: string): Prim[] => [{ k: "poly", pts: [[-10, -10], [-10, 10], [8, 0]], close: true, fill }, line([8, 0], [10, 0])];

/** The primitives of a kind drawn from this table, or undefined when schematic_kit.ts draws it itself. */
export function twoTerminalPrims(kind: string, opts: { closed?: boolean; iec?: boolean } = {}): Prim[] | undefined {
  const { iec } = opts;
  const body: Prim[] = iec ? [rect(-24, -8, 48, 16)] : [{ k: "poly", pts: ZIGZAG }];
  const letter = (t: string, r: number): Prim[] => [circle([0, 0], r), { k: "text", p: [0, 0], t }];
  switch (kind) {
    case "zener": return [...triangle(INK), line([3, -12], [8, -9], [8, 9], [13, 12])];
    case "schottky": return [...triangle(INK), line([3, -7], [3, -11], [8, -11], [8, 11], [13, 11], [13, 7])];
    case "photodiode": return [...triangle("#fff"), line([8, -10], [8, 10]), ...arrow([12, -21], [4, -13], 6), ...arrow([4, -21], [-4, -13], 6)];
    case "varactor": return [{ k: "poly", pts: [[-13, -10], [-13, 10], [4, 0]], close: true, fill: INK }, line([4, -10], [4, 10]), line([10, -10], [10, 10]), line([10, 0], [13, 0])];
    case "diac": return [line([-7, -13], [-7, 13]), line([7, -13], [7, 13]), line([-10, 0], [-7, 0]), line([7, 0], [10, 0]), { k: "poly", pts: [[-7, -12], [-7, 0], [7, -6]], close: true, fill: INK }, { k: "poly", pts: [[7, 12], [7, 0], [-7, 6]], close: true, fill: INK }];
    // The straight plate and the + are at the `from` end.
    case "polarized-capacitor": return [line([-5, -14], [-5, 14]), { k: "poly", pts: arc(26, 0, 21, Math.PI - 0.72, Math.PI + 0.72) }, { k: "mark", p: [-12, -10], plus: true, s: 3.2 }];
    case "variable-capacitor": return [line([-5, -14], [-5, 14]), line([5, -14], [5, 14]), ...arrow([-15, 16], [15, -17], 8)];
    case "variable-inductor": return [bumps(), ...arrow([-17, 15], [17, -16], 8)];
    case "iron-core-inductor": return [bumps(), line([-23, -10], [23, -10]), line([-23, -13], [23, -13])];
    case "thermistor": return [...body, line([-22, 15], [-14, 15], [16, -16])];
    case "varistor": return [rect(-24, -8, 48, 16), line([-22, 14], [-14, 14], [16, -14])];
    case "ldr": return [...(iec ? [] : [circle([0, 0], 24)]), ...body, ...arrow([-4, -28], [2, -13], 6), ...arrow([-14, -26], [-8, -13], 6)];
    case "impedance": return [rect(-24, -9, 48, 18)];
    case "fuse": return iec ? [rect(-20, -7, 40, 14), line([-20, 0], [20, 0])] : [{ k: "poly", pts: Array.from({ length: 21 }, (_, i): P2 => [-16 + 1.6 * i, -7 * Math.sin((Math.PI * 2 * i) / 20)]) }, circle([-18, 0], 2.2), circle([18, 0], 2.2)];
    case "crystal": return [line([-10, -12], [-10, 12]), line([10, -12], [10, 12]), rect(-5.5, -12, 11, 24)];
    case "pushbutton": return [circle([-14, 0], 2.6), circle([14, 0], 2.6), line([-17, 0], [-16.6, 0]), line([16.6, 0], [17, 0]), ...(opts.closed ? [line([-14, -3], [14, -3]), line([0, -3], [0, -12])] : [line([-14, -7], [14, -7]), line([0, -7], [0, -13])]), line([-5, opts.closed ? -12 : -13], [5, opts.closed ? -12 : -13])];
    case "motor": return letter("M", 17);
    case "generator": return letter("G", 17);
    case "galvanometer": return letter("G", 14);
    case "ohmmeter": return letter("Ω", 14);
    case "speaker": return [rect(-13, -6, 26, 10), { k: "poly", pts: [[-13, -6], [-22, -21], [22, -21], [13, -6]], close: true, fill: "#fff" }];
    case "microphone": return [circle([0, 0], 14), line([-14, -14], [14, -14])];
    case "buzzer": return [{ k: "poly", pts: arc(0, 6, 16, Math.PI, 2 * Math.PI), close: true, fill: "#fff" }];
    case "pulse-source": return [circle([0, 0], 17), line([-10, 5], [-5, 5], [-5, -6], [3, -6], [3, 5], [10, 5])];
    case "relay-coil": return [rect(-14, -14, 28, 28), line([-14, 14], [14, -14])];
    case "open": return [];
  }
  if (!iec) return undefined;
  switch (kind) {
    case "resistor": return body;
    case "variable-resistor": return [...body, ...arrow([-16, 17], [17, -17], 8)];
    // A line along the leads marks a voltage source, one across them a current source; + and the arrow stand beside.
    case "voltage-source": return [circle([0, 0], 17), line([-17, 0], [17, 0]), { k: "mark", p: [14, 17], plus: true, s: 3.4 }, { k: "mark", p: [-14, 17], plus: false, s: 3.4 }];
    case "current-source": return [circle([0, 0], 17), line([0, -17], [0, 17]), ...arrow([-10, 23], [12, 23], 7)];
    case "dependent-voltage-source": return [{ k: "poly", pts: [[-19, 0], [0, -19], [19, 0], [0, 19]], close: true, fill: "#fff" }, line([-19, 0], [19, 0]), { k: "mark", p: [15, 15], plus: true, s: 3.4 }, { k: "mark", p: [-15, 15], plus: false, s: 3.4 }];
    case "dependent-current-source": return [{ k: "poly", pts: [[-19, 0], [0, -19], [19, 0], [0, 19]], close: true, fill: "#fff" }, line([0, -19], [0, 19]), ...arrow([-10, 24], [12, 24], 7)];
  }
  return undefined;
}

// --- Parts with named terminals ----------------------------------------------------

export type Pin = {
  p: P2;
  /** The way a wire leaves; null when it may leave any way. */
  out: P2 | null;
};
export type Shape = {
  pins: Record<string, Pin>;
  prims: Prim[];
  /** The boxes the symbol covers, [x, y, w, h]. */
  bodies: [number, number, number, number][];
  /** Marks beside the symbol that labels must clear and wires may pass near. */
  marks?: [number, number, number, number][];
  /** Where a label fits inside the symbol, when there is such a place. */
  inside?: { p: P2; w: number; h: number };
  /** Boxes the part's own label must keep clear of, inside the symbol. */
  names?: { p: P2; t: string; anchor: "start" | "middle" | "end"; size: number }[];
};
type BoxPins = { left?: unknown[]; right?: unknown[]; top?: unknown[]; bottom?: unknown[] };
export type ShapeOptions = {
  terminals: string[]; variant?: string; circle?: boolean; top?: "+" | "-"; position?: "a" | "b"; dots?: string[] | false; iec?: boolean;
  pins?: BoxPins; size?: [number, number]; closed?: boolean; label?: string;
};
export type MultiDef = {
  /** Terminals that must be connected, then those that may be. */
  need: string[];
  may?: string[];
  alias?: Record<string, string>;
  shape: (U: number, o: ShapeOptions) => Shape;
};

const L: P2 = [-1, 0], R: P2 = [1, 0], UP: P2 = [0, -1], DN: P2 = [0, 1];
const pin = (x: number, y: number, out: P2 | null): Pin => ({ p: [x, y], out });

const bjt = (pnp: boolean, insulated = false) => (_U: number, o: ShapeOptions): Shape => {
  // The transistor is drawn with its arrow terminal at the bottom, then turned over for a PNP (emitter on top).
  const s = pnp ? -1 : 1, Y = (x: number, y: number): P2 => [x, y * s];
  const prims: Prim[] = o.circle === false || insulated ? [] : [circle([-11, 0], 25)];
  prims.push({ k: "poly", pts: [Y(-19, -14), Y(-19, 14)], w: 3 }, line(insulated ? [-25, 0] : [-19, 0], [-37, 0]), line(Y(-19, -7), Y(0, -20), Y(0, -30)), line(Y(-19, 7), Y(0, 20), Y(0, 30)));
  if (insulated) prims.push(line([-25, -14], [-25, 14]));
  prims.push(pnp ? { k: "head", tip: Y(-16.5, 8.7), from: Y(0, 20), s: 9 } : { k: "head", tip: Y(-1.5, 19), from: Y(-19, 7), s: 9 });
  return { pins: { [insulated ? "g" : "b"]: pin(-37, 0, L), c: pin(0, -30 * s, [0, -s]), e: pin(0, 30 * s, [0, s]) }, prims, bodies: o.circle === false || insulated ? [[-26, -16, 28, 32]] : [[-36, -25, 50, 50]], marks: [[-1, -30, 2, 60]] };
};
const mosfet = (p: boolean) => (_U: number, o: ShapeOptions): Shape => {
  const s = p ? -1 : 1, Y = (x: number, y: number): P2 => [x, y * s], v = o.variant ?? "arrow", bulk = o.terminals.includes("b") || v === "enhancement" || v === "depletion";
  const prims: Prim[] = o.circle ? [circle([-9, 0], 26)] : [];
  prims.push(line([-22, -13], [-22, 13]));
  prims.push(p && v === "bubble" ? line([-28, 0], [-37, 0]) : line([-22, 0], [-37, 0]));
  if (p && v === "bubble") prims.push(circle([-25, 0], 3));
  if (v === "enhancement") prims.push({ k: "poly", pts: [Y(-15, -18), Y(-15, -8)], w: 2.4 }, { k: "poly", pts: [Y(-15, -5), Y(-15, 5)], w: 2.4 }, { k: "poly", pts: [Y(-15, 8), Y(-15, 18)], w: 2.4 });
  else prims.push({ k: "poly", pts: [Y(-15, -17), Y(-15, 17)], w: 2.4 });
  prims.push(line(Y(-15, -13), Y(0, -13), Y(0, -30)), line(Y(-15, 13), Y(0, 13), Y(0, 30)));
  if (bulk) {
    const own = o.terminals.includes("b");
    prims.push(line([-15, 0], [own ? 14 : 0, 0]));
    if (!own) prims.push(line([0, 0], Y(0, 13)));
    prims.push(p ? { k: "head", tip: [-3, 0], from: [-15, 0], s: 7.5 } : { k: "head", tip: [-14, 0], from: [0, 0], s: 7.5 });
  } else if (v !== "bubble") prims.push(p ? { k: "head", tip: Y(-13.5, 13), from: Y(0, 13), s: 8.5 } : { k: "head", tip: Y(-1, 13), from: Y(-15, 13), s: 8.5 });
  const pins: Shape["pins"] = { g: pin(-37, 0, L), d: pin(0, -30 * s, [0, -s]), s: pin(0, 30 * s, [0, s]) };
  if (o.terminals.includes("b")) pins.b = pin(14, 0, R);
  return { pins, prims, bodies: [o.circle ? [-36, -26, 53, 52] : [-24, -19, 26, 38]], marks: [[-1, -30, 2, 60]] };
};
const jfet = (p: boolean) => (_U: number, o: ShapeOptions): Shape => {
  const s = p ? -1 : 1, Y = (x: number, y: number): P2 => [x, y * s];
  return {
    pins: { g: pin(-37, 0, L), d: pin(0, -30 * s, [0, -s]), s: pin(0, 30 * s, [0, s]) },
    prims: [...(o.circle === false ? [] : [circle([-10, 0], 25)]), { k: "poly", pts: [[-17, -15], [-17, 15]], w: 3 }, line(Y(-17, -10), Y(0, -10), Y(0, -30)), line(Y(-17, 10), Y(0, 10), Y(0, 30)), line([-37, 0], [-17, 0]),
      p ? { k: "head", tip: [-27, 0], from: [-17, 0], s: 8 } : { k: "head", tip: [-18, 0], from: [-37, 0], s: 8 }],
    bodies: [o.circle === false ? [-28, -17, 30, 34] : [-35, -25, 50, 50]], marks: [[-1, -30, 2, 60]],
  };
};
const opamp = (U: number, o: ShapeOptions): Shape => {
  const w = 0.42 * U, h = 0.5 * U, y = 0.25 * U, up = o.top ?? "-", low = up === "-" ? "+" : "-";
  const pins: Shape["pins"] = { [up]: pin(-w, -y, L), [low]: pin(-w, y, L), out: pin(w, 0, R) };
  if (o.terminals.includes("v+")) pins["v+"] = pin(0, -h / 2, UP);
  if (o.terminals.includes("v-")) pins["v-"] = pin(0, h / 2, DN);
  // Strips that follow the slanted sides, so labels and wires may use the corners beside the tip.
  const strips = 6, bodies = Array.from({ length: strips }, (_, i): [number, number, number, number] => { const x = -w + (2 * w * i) / strips, t = h * (1 - i / strips); return [x, -t, (2 * w) / strips, 2 * t]; });
  return { pins, bodies, prims: [{ k: "poly", pts: [[-w, -h], [-w, h], [w, 0]], close: true, fill: "#fff" }, { k: "mark", p: [-w + 11, -y], plus: up === "+", s: 4.4 }, { k: "mark", p: [-w + 11, y], plus: up === "-", s: 4.4 }], inside: { p: [-w * 0.2, 0], w: w * 1.1, h: h * 0.7 } };
};
const transformer = (U: number, o: ShapeOptions): Shape => {
  const H = 0.5 * U, n = o.terminals.includes("sct") || o.terminals.includes("pct") ? 6 : 5, r = H / n, x = 18, coil = (side: number): Prim => ({ k: "poly", pts: Array.from({ length: n }, (_, i) => i).flatMap((i) => arc(0, 0, 1, -Math.PI / 2, Math.PI / 2, 10).map(([a, b]): P2 => [side * (x - a * 9), -H + r + 2 * r * i + b * r])) });
  const prims: Prim[] = [coil(-1), coil(1)];
  if (o.variant !== "air") prims.push(line([-2.5, -H + 2], [-2.5, H - 2]), line([2.5, -H + 2], [2.5, H - 2]));
  const pins: Shape["pins"] = { p1: pin(-x, -H, L), p2: pin(-x, H, L), s1: pin(x, -H, R), s2: pin(x, H, R) };
  if (o.terminals.includes("sct")) pins.sct = pin(x, 0, R);
  if (o.terminals.includes("pct")) pins.pct = pin(-x, 0, L);
  for (const d of o.dots === false ? [] : o.dots ?? ["p1", "s1"]) if (pins[d]) prims.push({ k: "dot", c: [Math.sign(pins[d].p[0]) * (x + 8), pins[d].p[1] - Math.sign(pins[d].p[1]) * 10] });
  return { pins, prims, bodies: [[-x, -H, 2 * x, 2 * H]], marks: o.dots === false ? [] : [[-x - 11, -H + 6, 2 * x + 22, 8], [-x - 11, H - 14, 2 * x + 22, 8]] };
};
const potentiometer = (_U: number, o: ShapeOptions): Shape => ({
  pins: { a: pin(0, -24, UP), b: pin(0, 24, DN), w: pin(24, 0, R) },
  prims: [...(o.iec ? [rect(-8, -24, 16, 48)] : [{ k: "poly", pts: ZIGZAG.map(([u, w]): P2 => [-w, u]) } as Prim]), ...arrow([24, 0], [9, 0], 8)],
  bodies: [[-8, -24, 16, 48]], marks: [[8, -4, 14, 8]],
});
const spdt = (U: number, o: ShapeOptions): Shape => {
  const y = 0.25 * U, to = o.position === "b" ? 1 : -1;
  return { pins: { com: pin(-24, 0, L), a: pin(24, -y, R), b: pin(24, y, R) }, bodies: [[-24, -y - 3, 48, 2 * y + 6]],
    prims: [line([-24, 0], [-18, 0]), line([18, -y], [24, -y]), line([18, y], [24, y]), line([-16, 0], [14, to * (y - 1)]), circle([-16, 0], 2.6), circle([16, -y], 2.6), circle([16, y], 2.6)] };
};
const dpdt = (U: number, o: ShapeOptions): Shape => {
  const to = o.position === "b" ? 1 : -1, y = 0.25 * U, prims: Prim[] = [], pins: Shape["pins"] = {};
  for (const [i, c] of [-0.5 * U, 0.5 * U].entries()) {
    pins[`com${i + 1}`] = pin(-24, c, L); pins[`a${i + 1}`] = pin(24, c - y, R); pins[`b${i + 1}`] = pin(24, c + y, R);
    prims.push(line([-24, c], [-18, c]), line([18, c - y], [24, c - y]), line([18, c + y], [24, c + y]), line([-16, c], [14, c + to * (y - 1)]), circle([-16, c], 2.6), circle([16, c - y], 2.6), circle([16, c + y], 2.6));
  }
  prims.push({ k: "poly", pts: [[0, -0.5 * U + to * y * 0.5], [0, 0.5 * U + to * y * 0.5]], dash: true });
  return { pins, prims, bodies: [[-24, -0.75 * U - 3, 48, 1.5 * U + 6]] };
};
const thyristor = (): Shape => ({
  pins: { a: pin(-12, 0, L), k: pin(12, 0, R), g: pin(16, 22, DN) }, bodies: [[-12, -12, 24, 24]],
  prims: [{ k: "poly", pts: [[-10, -11], [-10, 11], [8, 0]], close: true, fill: INK }, line([8, -11], [8, 11]), line([-12, 0], [-10, 0]), line([8, 0], [12, 0]), line([8, 4], [16, 12], [16, 22])],
});
const triac = (): Shape => ({
  pins: { mt1: pin(-12, 0, L), mt2: pin(12, 0, R), g: pin(16, 24, DN) }, bodies: [[-12, -15, 24, 30]],
  prims: [line([-8, -15], [-8, 15]), line([8, -15], [8, 15]), line([-12, 0], [-8, 0]), line([8, 0], [12, 0]), { k: "poly", pts: [[-8, -14], [-8, 0], [8, -7]], close: true, fill: INK }, { k: "poly", pts: [[8, 14], [8, 0], [-8, 7]], close: true, fill: INK }, line([8, 8], [16, 15], [16, 24])],
});
const relay = (U: number, o: ShapeOptions): Shape => {
  const H = 0.5 * U, x = -0.5 * U, c = 0.5 * U, d = 0.25 * U, both = o.terminals.includes("nc"), to = o.position === "b" || !both ? 1 : -1;
  const pins: Shape["pins"] = { coil1: pin(x, -H, UP), coil2: pin(x, H, DN), com: pin(c, H, DN) };
  if (o.terminals.includes("no")) pins.no = pin(c + d, -H, UP);
  if (both) pins.nc = pin(c - d, -H, UP);
  const prims: Prim[] = [rect(x - 13, -16, 26, 32), line([x - 13, 16], [x + 13, -16]), line([x, -H], [x, -16]), line([x, 16], [x, H]), line([c, H], [c, H * 0.4 + 3])];
  const tip = -H * 0.4;
  if (both) prims.push(line([c - d, -H], [c - d, tip - 3]), circle([c - d, tip], 2.6), line([c, H * 0.4], [c + to * (d - 3), tip + 2]));
  else prims.push(line([c, H * 0.4], [c + d - 12, tip + 3]));
  if (pins.no) prims.push(line([c + d, -H], [c + d, tip - 3]), circle([c + d, tip], 2.6));
  prims.push(circle([c, H * 0.4], 2.6), { k: "poly", pts: [[x + 13, 0], [c + (both ? to : 0.5) * d * 0.5, 0]], dash: true });
  return { pins, prims, bodies: [[x - 13, -16, 26, 32], [x - 2, -H, 4, 2 * H], [c - d - 3, -H, 2 * d + 6, 2 * H], [x + 13, -1, U - d - 13, 2]] };
};
const wattmeter = (): Shape => ({ pins: { i1: pin(-17, 0, L), i2: pin(17, 0, R), v1: pin(0, -17, UP), v2: pin(0, 17, DN) }, prims: [circle([0, 0], 17), { k: "text", p: [0, 0], t: "W" }, { k: "mark", p: [-24, 8], plus: true, s: 3 }, { k: "mark", p: [9, -23], plus: true, s: 3 }], bodies: [[-17, -17, 34, 34]], marks: [[-27, 5, 6, 6], [6, -26, 6, 6]] });

const gate = (kind: "and" | "or" | "xor" | "not", invert: boolean, schmitt = false) => (U: number, o: ShapeOptions): Shape => {
  const names = o.terminals.filter((t) => t !== "out"), n = Math.max(1, names.length), pitch = n <= 2 ? 0.5 * U : 0.25 * U;
  const ys = names.map((_, i) => (i - (n - 1) / 2) * pitch), h = kind === "not" ? 0.26 * U : Math.max(0.4 * U, ((n - 1) / 2) * pitch + 0.13 * U), w = kind === "not" ? 0.26 * U : 0.36 * U;
  const prims: Prim[] = [], tip = invert ? w + 8 : w;
  let back = (_y: number) => -w;
  if (o.iec) prims.push(rect(-w, -h, 2 * w, 2 * h), { k: "text", p: [0, -h + 13], t: { and: "&", or: "≥1", xor: "=1", not: "1" }[kind] });
  else if (kind === "not") prims.push({ k: "poly", pts: [[-w, -h], [-w, h], [w, 0]], close: true, fill: "#fff" });
  else if (kind === "and") { const e = arc(0, 0, 1, -Math.PI / 2, Math.PI / 2, 20).map(([a, b]): P2 => [a * w, b * h]); prims.push({ k: "poly", pts: [[-w, -h], ...e, [-w, h]], close: true, fill: "#fff" }); }
  else {
    const bow = 0.12 * U, curve = (dx: number): P2[] => Array.from({ length: 13 }, (_, i): P2 => { const t = -1 + i / 6; return [-w + dx + bow * (1 - t * t), t * h]; });
    // Two arcs from the back corners to the tip.
    const q = (s: number): P2[] => Array.from({ length: 13 }, (_, i): P2 => { const t = i / 12; return [-w + 2 * w * (0.45 * 2 * t * (1 - t) + t * t) + 0.0 * s, s * h * ((1 - t) * (1 - t) + 2 * t * (1 - t))]; });
    prims.push({ k: "poly", pts: [...curve(0).reverse(), ...q(-1), ...q(1).reverse()], close: true, fill: "#fff" });
    if (kind === "xor") prims.push({ k: "poly", pts: curve(-7) });
    back = (y) => -w + bow * (1 - (y / h) ** 2) - (kind === "xor" ? 7 : 0);
    for (const y of ys) prims.push(line([-w - 7, y], [back(y), y]));
  }
  if (schmitt) prims.push(line([-w * 0.75, 5], [-w * 0.3, 5], [-w * 0.3, -5], [0, -5]), line([-w * 0.5, 5], [-w * 0.5, -5], [-w * 0.3, -5]));
  if (invert) prims.push(circle([w + 4, 0], 4));
  const x = kind === "or" || kind === "xor" ? -w - (o.iec ? 0 : 7) : -w, pins: Shape["pins"] = { out: pin(tip, 0, R) };
  names.forEach((t, i) => (pins[t] = pin(x, ys[i], L)));
  return { pins, prims, bodies: [[-w, -h, w + tip, 2 * h]], ...(o.iec ? {} : { inside: { p: [0, 0] as P2, w: 1.2 * w, h: h } }) };
};
const pinInfo = (p: unknown): { name: string; label: string; number?: string; inverted?: boolean; clock?: boolean; offset?: number } => {
  if (typeof p === "string") return { name: p, label: p };
  const o = (p ?? {}) as Record<string, unknown>;
  return { name: String(o.name ?? ""), label: String(o.label ?? o.name ?? ""), number: o.number === undefined ? undefined : String(o.number), inverted: o.inverted === true, clock: o.clock === true, offset: typeof o.offset === "number" ? o.offset : undefined };
};
/** Pin names of a box, side by side in drawing order. */
export const boxPinNames = (pins: BoxPins | undefined): string[] => (["left", "right", "top", "bottom"] as const).flatMap((s) => (pins?.[s] ?? []).map((p) => pinInfo(p).name));
const plain = (t: string) => t.replace(/[_{}$]/g, "").length;
const box = (defaults?: { pins: BoxPins; size: [number, number]; pitch: number }) => (U: number, o: ShapeOptions): Shape => {
  const given = o.pins ?? defaults?.pins ?? { left: o.terminals.slice(0, Math.ceil(o.terminals.length / 2)), right: o.terminals.slice(Math.ceil(o.terminals.length / 2)) };
  const side = (s: "left" | "right" | "top" | "bottom") => (given[s] ?? []).map(pinInfo);
  const rows = Math.max(side("left").length, side("right").length), cols = Math.max(side("top").length, side("bottom").length), pitch = o.pins || !defaults ? 0.5 : defaults.pitch;
  const wide = (s: "left" | "right") => Math.max(0, ...side(s).map((p) => plain(p.label) * 7.2));
  const size = o.size ?? defaults?.size ?? [Math.max(1, Math.ceil(((cols * 0.5 * U) || 0) / U * 2) / 2, Math.ceil(((wide("left") + wide("right") + Math.max(28, plain(o.label ?? "") * 8.5)) / U) * 4) / 4), Math.max(0.75, rows * 0.5)];
  const W = (size[0] * U) / 2, H = (size[1] * U) / 2, pins: Shape["pins"] = {}, prims: Prim[] = [rect(-W, -H, 2 * W, 2 * H)], names: NonNullable<Shape["names"]> = [];
  for (const s of ["left", "right", "top", "bottom"] as const) {
    const list = side(s), room = s === "left" || s === "right" ? size[1] : size[0], step = list.length * pitch > room + 1e-9 ? room / list.length : pitch;
    list.forEach((q, i) => {
      const t = (q.offset ?? (i - (list.length - 1) / 2) * step) * U, b = q.inverted ? 8 : 0;
      const at: P2 = s === "left" ? [-W, t] : s === "right" ? [W, t] : s === "top" ? [t, -H] : [t, H], out = { left: L, right: R, top: UP, bottom: DN }[s];
      pins[q.name] = { p: [at[0] + out[0] * b, at[1] + out[1] * b], out };
      if (q.inverted) prims.push(circle([at[0] + out[0] * 4, at[1] + out[1] * 4], 4));
      const inset = q.clock ? 14 : 6;
      if (q.clock) prims.push(line([at[0] - out[1] * 6, at[1] - out[0] * 6], [at[0] - out[0] * 10, at[1] - out[1] * 10], [at[0] + out[1] * 6, at[1] + out[0] * 6]));
      const shown = defaults && !o.pins ? "" : q.label;
      if (shown) names.push({ p: s === "left" ? [-W + inset, t] : s === "right" ? [W - inset, t] : s === "top" ? [t, -H + inset + 5] : [t, H - inset - 5], t: shown, anchor: s === "left" ? "start" : s === "right" ? "end" : "middle", size: 11 });
      if (q.number !== undefined) names.push({ p: s === "left" ? [-W - b - 5, t - 8] : s === "right" ? [W + b + 5, t - 8] : s === "top" ? [t + 5, -H - b - 8] : [t + 5, H + b + 8], t: q.number, anchor: s === "left" ? "end" : "start", size: 9.5 });
    });
  }
  const l = names.filter((n) => n.anchor === "start" && n.p[0] < 0 && n.size === 11).reduce((m, n) => Math.max(m, n.p[0] + plain(n.t) * 7.2), -W), r = names.filter((n) => n.anchor === "end" && n.p[0] > 0 && n.size === 11).reduce((m, n) => Math.min(m, n.p[0] - plain(n.t) * 7.2), W);
  return { pins, prims, bodies: [[-W, -H, 2 * W, 2 * H]], names, inside: { p: [(l + r) / 2, 0], w: r - l - 4, h: 2 * H - (side("top").length ? 22 : 0) - (side("bottom").length ? 22 : 0) } };
};
const gateAlias = { y: "out", q: "out", output: "out", a: "in1", b: "in2", in: "in1", input: "in1", x1: "in1", x2: "in2" };
const fetAlias = { gate: "g", drain: "d", source: "s", bulk: "b", body: "b" };
const bjtAlias = { base: "b", collector: "c", emitter: "e" };

export const MULTI: Record<string, MultiDef> = {
  npn: { need: ["b", "c", "e"], alias: bjtAlias, shape: bjt(false) },
  pnp: { need: ["b", "c", "e"], alias: bjtAlias, shape: bjt(true) },
  igbt: { need: ["g", "c", "e"], alias: { ...bjtAlias, gate: "g" }, shape: bjt(false, true) },
  nmos: { need: ["g", "d", "s"], may: ["b"], alias: fetAlias, shape: mosfet(false) },
  pmos: { need: ["g", "d", "s"], may: ["b"], alias: fetAlias, shape: mosfet(true) },
  njfet: { need: ["g", "d", "s"], alias: fetAlias, shape: jfet(false) },
  pjfet: { need: ["g", "d", "s"], alias: fetAlias, shape: jfet(true) },
  opamp: { need: ["+", "-", "out"], may: ["v+", "v-"], alias: { "in+": "+", "in-": "-", inp: "+", inn: "-", noninverting: "+", inverting: "-", output: "out", o: "out", vcc: "v+", vdd: "v+", vee: "v-", vss: "v-" }, shape: opamp },
  transformer: { need: ["p1", "p2", "s1", "s2"], may: ["pct", "sct"], alias: { ct: "sct" }, shape: transformer },
  potentiometer: { need: ["a", "b", "w"], alias: { wiper: "w" }, shape: potentiometer },
  spdt: { need: ["com", "a", "b"], alias: { common: "com", c: "com", no: "a", nc: "b" }, shape: spdt },
  dpdt: { need: ["com1", "a1", "b1", "com2", "a2", "b2"], shape: dpdt },
  thyristor: { need: ["a", "k", "g"], alias: { anode: "a", cathode: "k", gate: "g" }, shape: thyristor },
  triac: { need: ["mt1", "mt2", "g"], alias: { gate: "g" }, shape: triac },
  relay: { need: ["coil1", "coil2", "com"], may: ["no", "nc"], shape: relay },
  wattmeter: { need: ["i1", "i2", "v1", "v2"], shape: wattmeter },
  and: { need: ["out"], alias: gateAlias, shape: gate("and", false) },
  nand: { need: ["out"], alias: gateAlias, shape: gate("and", true) },
  or: { need: ["out"], alias: gateAlias, shape: gate("or", false) },
  nor: { need: ["out"], alias: gateAlias, shape: gate("or", true) },
  xor: { need: ["out"], alias: gateAlias, shape: gate("xor", false) },
  xnor: { need: ["out"], alias: gateAlias, shape: gate("xor", true) },
  not: { need: ["in1", "out"], alias: gateAlias, shape: gate("not", true) },
  buffer: { need: ["in1", "out"], alias: gateAlias, shape: gate("not", false) },
  schmitt: { need: ["in1", "out"], alias: gateAlias, shape: gate("not", true, true) },
  "two-port": { need: ["in+", "in-", "out+", "out-"], alias: { "1": "in+", "1'": "in-", "2": "out+", "2'": "out-", p1: "in+", p2: "in-", s1: "out+", s2: "out-" }, shape: box({ pins: { left: ["in+", "in-"], right: ["out+", "out-"] }, size: [1.5, 1.5], pitch: 1 }) },
  ic: { need: [], shape: box() },
};
export const MULTI_ALIASES: Record<string, string> = {
  bjt: "npn", "npn-transistor": "npn", "pnp-transistor": "pnp", nmosfet: "nmos", pmosfet: "pmos", "n-mosfet": "nmos", "p-mosfet": "pmos", mosfet: "nmos", "nmos-transistor": "nmos", "pmos-transistor": "pmos", jfet: "njfet", "n-jfet": "njfet", "p-jfet": "pjfet",
  "op-amp": "opamp", "operational-amplifier": "opamp", comparator: "opamp", pot: "potentiometer", "spdt-switch": "spdt", "dpdt-switch": "dpdt", scr: "thyristor", inverter: "not", "not-gate": "not", "and-gate": "and", "or-gate": "or", "nand-gate": "nand", "nor-gate": "nor", "xor-gate": "xor", "xnor-gate": "xnor", "schmitt-inverter": "schmitt",
  twoport: "two-port", "2-port": "two-port", network: "ic", block: "ic", chip: "ic", "ideal-transformer": "transformer",
};

// --- Parts with one terminal -------------------------------------------------------

export const ONE_KINDS = ["ground", "chassis-ground", "signal-ground", "supply", "terminal", "net-label", "antenna"] as const;
export type OneKind = (typeof ONE_KINDS)[number];
export const ONE_ALIASES: Record<string, OneKind> = { gnd: "ground", earth: "ground", chassis: "chassis-ground", "common-ground": "signal-ground", "analog-ground": "signal-ground", vcc: "supply", vdd: "supply", vee: "supply", vss: "supply", rail: "supply", "power-rail": "supply", port: "terminal", "open-terminal": "terminal", "test-point": "terminal", net: "net-label", tag: "net-label" };
/** Drawn hanging down from the origin; the caller turns it. */
export function onePrims(kind: OneKind, variant?: string): { prims: Prim[]; body: [number, number, number, number] | null } {
  switch (kind) {
    case "ground": return { prims: [line([0, 0], [0, 14]), line([-13, 14], [13, 14]), line([-8, 19], [8, 19]), line([-3.5, 24], [3.5, 24])], body: [-13, 1, 26, 24] };
    case "chassis-ground": return { prims: [line([0, 0], [0, 14]), line([-13, 14], [13, 14]), line([-12, 14], [-17, 23]), line([0, 14], [-5, 23]), line([12, 14], [7, 23])], body: [-17, 1, 30, 23] };
    case "signal-ground": return { prims: [line([0, 0], [0, 13]), { k: "poly", pts: [[-11, 13], [11, 13], [0, 25]], close: true, fill: "#fff" }], body: [-11, 1, 22, 24] };
    case "supply": return variant === "arrow" ? { prims: [line([0, 0], [0, 16]), { k: "head", tip: [0, 18], from: [0, 0], s: 9 }], body: [-6, 1, 12, 18] }
      : variant === "circle" ? { prims: [line([0, 0], [0, 10]), circle([0, 14], 4)], body: [-4, 1, 8, 18] } : { prims: [line([0, 0], [0, 14]), { k: "poly", pts: [[-12, 14], [12, 14]], w: 2.2 }], body: [-12, 1, 24, 14] };
    case "terminal": return { prims: [circle([0, 0], 3.6)], body: [-3.6, -3.6, 7.2, 7.2] };
    case "net-label": return { prims: [], body: null };
    case "antenna": return { prims: [line([0, 0], [0, 26]), line([-11, 26], [0, 12], [11, 26])], body: [-11, 1, 22, 26] };
  }
}
export type { Box };
