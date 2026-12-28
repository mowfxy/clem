/**
 * Digital systems: a general chip box and its ready-made forms (decoder,
 * register, memory, adder), multiplexers, the ALU, buses, timing diagrams and
 * the seven-segment display. Pins are numbered from the top (or left), from 0.
 */
import { DIMLESS, LENGTH } from "../expr.js";
import { fail } from "../errors.js";
import { formatLabelMarkup } from "../text_metrics.js";
import { ABOVE_FIRST, P, addSample, alongPolyline, arrowPath, boolProp, colorProp, definePart, enumProp, lengthProp, line, listOf, listProp, numProp, perp, pickOf, poly, polylineLen, propPath, px, sizeProp, text, textProp, textPx, unit, v, sub, add, mul } from "./kit.js";
import type { ElementSpec, PartContext, Prim } from "./kit.js";
import { C, bad, box, objAt, sketch } from "./sketch.js";
import type { Pen, Pt } from "./sketch.js";

const EDGE: string = C.mechanismDark, INK: string = C.ink;

// --- chip ---------------------------------------------------------------------------------------------

type Side = "left" | "right" | "top" | "bottom";
const SIDES: Side[] = ["left", "right", "top", "bottom"];
interface ChipP { w: number; h: number; text?: string; sub?: string; size: number; pins: Record<Side, string[]>; roles: Record<string, [Side, number]>; lead: number }
const PIN_ANCHORS = ["leftPin(k)", "rightPin(k)", "topPin(k)", "bottomPin(k)"], PIN_ARGS = { leftPin: "number", rightPin: "number", topPin: "number", bottomPin: "number" } as const;
/** A pin name may start with ">" (clock wedge) or "!" (inversion bubble); "" is a pin without a name. */
function drawChip(pen: Pen, p: ChipP): void {
  const a = p.w / 2, b = p.h / 2, B = box(0, 0, p.w, p.h), bub = pen.px(3), at: Record<string, Pt> = {};
  pen.fill(B, C.white, EDGE, 1.6).body(B);
  for (const s of SIDES) p.pins[s].forEach((raw, k) => {
    const n = p.pins[s].length, vert = s === "left" || s === "right", f = (k + 1) / (n + 1), q: Pt = vert ? [s === "left" ? -a : a, b - p.h * f] : [-a + p.w * f, s === "top" ? b : -b];
    const d: Pt = s === "left" ? [-1, 0] : s === "right" ? [1, 0] : s === "top" ? [0, 1] : [0, -1], clk = raw.startsWith(">"), inv = raw.startsWith("!"), name = raw.replace(/^[>!]/, ""), e: Pt = [q[0] + d[0] * p.lead, q[1] + d[1] * p.lead];
    pen.line(inv ? [q[0] + d[0] * 2 * bub, q[1] + d[1] * 2 * bub] : q, e, EDGE, 1.2);
    if (inv) pen.circle(q[0] + d[0] * bub, q[1] + d[1] * bub, bub, C.white, EDGE);
    if (clk) { const z = pen.px(6), t: Pt = [-d[1], d[0]]; pen.poly([[q[0] + t[0] * z, q[1] + t[1] * z], [q[0] - d[0] * z * 1.4, q[1] - d[1] * z * 1.4], [q[0] - t[0] * z, q[1] - t[1] * z]], EDGE, 1.2); }
    if (name) { const o = clk ? 12 : 5; vert ? pen.text(q[0], q[1], name, { anchor: s === "left" ? "start" : "end", dx: s === "left" ? o : -o }) : pen.text(q[0], q[1], name, { dy: s === "top" ? -(o + 6) : o + 6 }); }
    at[`${s}${k}`] = e;
  });
  pen.anchor("center", 0, 0).anchor("left", -a, 0).anchor("right", a, 0).anchor("top", 0, b).anchor("bottom", 0, -b).anchor("topLeft", -a, b).anchor("topRight", a, b).anchor("bottomLeft", -a, -b).anchor("bottomRight", a, -b);
  for (const s of SIDES) pen.argAnchors[`${s}Pin`] = k => at[`${s}${k}`] ? pen.w(at[`${s}${k}`]!) : undefined;
  for (const [r, [s, k]] of Object.entries(p.roles)) if (at[`${s}${k}`]) pen.anchor(r, ...at[`${s}${k}`]!);
  if (p.text) pen.fit(0, p.sub ? pen.px(8.5) : 0, p.text, B, p.size, INK);
  if (p.sub) pen.fit(0, -pen.px(8.5), p.sub, B, 11, C.text);
  pen.setLabel(0, b, ["above", "above-right", "above-left", "below", "right"], p.pins.top.length ? 1 : 0);
}
const pinList = (s: ElementSpec, key: Side): string[] => listProp<unknown>(s, key, { optional: true, max: 24 }).map((x, k) => { if (typeof x !== "string") fail("E_SCHEMA", [s.id], `${key}[${k}] of "${s.id}" must be text (the pin name)`, { path: propPath(s, `${key}[${k}]`) }); const m = /^[>!]?/.exec(x as string)![0]; return m + ((x as string).length > m.length ? formatLabelMarkup((x as string).slice(m.length), [s.id]) : ""); });
sketch<ChipP>({
  type: "chip", aliases: ["integratedCircuit", "ic", "moduleBlock"], category: "logic",
  description: "Block with named pins on any side: an integrated circuit, a module or a datapath unit. List the pin names per side, top to bottom or left to right; a name starting with > gets a clock wedge, with ! an inversion bubble. leftPin(k), rightPin(k), topPin(k), bottomPin(k) are the outer ends of the pins, counted from 0.",
  options: { w: "width (default 1.6)", h: "height (default 2)", text: "name in the middle", subtext: "second line under the name", textSize: "11-13 (default 12)", left: "[\"A\", \"B\", \">CLK\", \"!RST\"]", right: "pin names", top: "pin names", bottom: "pin names", lead: "pin length (default 0.25)" },
  anchors: ["topLeft", "topRight", "bottomLeft", "bottomRight", ...PIN_ANCHORS], anchorArgs: PIN_ARGS, hooks: ["outline"], frame: "none",
  props: (s, ctx) => ({ w: lengthProp(s, "w", ctx, { default: 1.6, positive: true }), h: lengthProp(s, "h", ctx, { default: 2, positive: true }), text: textProp(s, "text"), sub: textProp(s, "subtext"), size: sizeProp(s, "textSize", 12), pins: { left: pinList(s, "left"), right: pinList(s, "right"), top: pinList(s, "top"), bottom: pinList(s, "bottom") }, roles: {}, lead: lengthProp(s, "lead", ctx, { default: 0.25, min: 0 }) }),
  draw: (pen, p) => drawChip(pen, p),
});
addSample("chip", (id, c, r) => [{ id, type: "chip", at: P(c.x, c.y), w: 2.2, h: 2, text: "U1", left: ["A", "B", ">C"], right: ["Q", "!Q"], top: ["EN"], bottom: pickOf(r, [["!R"], ["!R", "GND"]]) }]);

interface Preset { type: string; aliases: string[]; description: string; w: number; h: number; anchors: string[]; sides: Side[]; options: Record<string, string>; keys: string[]; build(s: ElementSpec, ctx: PartContext): Pick<ChipP, "text" | "sub" | "pins" | "roles"> }
const noPins = (): Record<Side, string[]> => ({ left: [], right: [], top: [], bottom: [] });
const presets: Preset[] = [
  { type: "register", aliases: ["dRegister"], w: 1.5, h: 1.6, description: "Clocked register: data in D (left), clock wedge (left, below), data out Q (right) and an optional enable on top.", anchors: ["d", "clk", "q", "en"], sides: ["left", "right"], options: { bits: "width in bits, shown under the name (optional)", enable: "enable input EN on top (default true)" }, keys: ["bits", "enable"],
    build: (s, ctx) => { const pins = noPins(); pins.left = ["D", ">"]; pins.right = ["Q", ""].slice(0, 1); if (boolProp(s, "enable", true)) pins.top = ["EN"]; return { text: textProp(s, "text", "REG"), sub: s.bits === undefined ? undefined : `${numProp(s, "bits", ctx, { min: 1, max: 1024, integer: true })}-bit`, pins, roles: { d: ["left", 0], clk: ["left", 1], q: ["right", 0], en: ["top", 0] } }; } },
  { type: "memoryBlock", aliases: ["ram", "rom"], w: 1.9, h: 2.1, description: "Memory block: address and write data on the left, read data on the right, write enable on top and a clock wedge below. rom: true leaves out the write ports. `words` and `bits` are shown as words × bits.", anchors: ["address", "writeData", "readData", "writeEnable", "clk"], sides: ["left", "right"], options: { words: "number of words (optional)", bits: "word width (optional)", rom: "read-only memory (default false)" }, keys: ["words", "bits", "rom"],
    build: (s, ctx) => { const pins = noPins(), rom = boolProp(s, "rom", s.type === "rom"); pins.left = rom ? ["A"] : ["A", "WD"]; pins.right = ["RD"]; if (!rom) { pins.top = ["WE"]; pins.bottom = [">"]; } const n = (k: string) => numProp(s, k, ctx, { min: 1, integer: true }); return { text: textProp(s, "text", rom ? "ROM" : "RAM"), sub: s.words === undefined || s.bits === undefined ? undefined : `${n("words")} × ${n("bits")}`, pins, roles: { address: ["left", 0], writeData: ["left", 1], readData: ["right", 0], writeEnable: ["top", 0], clk: ["bottom", 0] } }; } },
  { type: "decoder", aliases: ["binaryDecoder"], w: 1.5, h: 2.2, description: "Binary decoder with n address inputs and 2^n outputs (n = 1-4), or the reverse encoder; inputs A0 (top) upward on the left, outputs Y0 (top) upward on the right. Use leftPin(k) and rightPin(k).", anchors: ["en"], sides: ["left", "right"], options: { inputs: "address bits n, 1-4 (default 2)", encoder: "draw an encoder: 2^n inputs, n outputs (default false)", enable: "enable input EN on top (default true)" }, keys: ["inputs", "encoder", "enable"],
    build: (s, ctx) => { const n = numProp(s, "inputs", ctx, { default: 2, min: 1, max: 4, integer: true }), pins = noPins(), nm = (c: string, m: number) => Array.from({ length: m }, (_, k) => formatLabelMarkup(`${c}_{${k}}`)), e = boolProp(s, "encoder"); pins.left = e ? nm("D", 2 ** n) : nm("A", n); pins.right = e ? nm("A", n) : nm("Y", 2 ** n); if (boolProp(s, "enable", true)) pins.top = ["EN"]; return { text: textProp(s, "text", e ? `${2 ** n}:${n}` : `${n}:${2 ** n}`), sub: undefined, pins, roles: { en: ["top", 0] } }; } },
  { type: "adder", aliases: ["halfAdder", "fullAdder"], w: 1.6, h: 1.8, description: "Adder block: half (A, B in; S and carry C out) or full (with carry in C_in and carry out C_out).", anchors: ["a", "b", "cin", "sum", "carry"], sides: ["left", "right"], options: { kind: "full (default) | half" }, keys: ["kind"],
    build: s => { const half = enumProp(s, "kind", ["full", "half"] as const, s.type === "halfAdder" ? "half" : "full") === "half", pins = noPins(); pins.left = half ? ["A", "B"] : ["A", "B", formatLabelMarkup("C_{in}")]; pins.right = ["S", half ? "C" : formatLabelMarkup("C_{out}")]; return { text: textProp(s, "text", half ? "HA" : "FA"), sub: undefined, pins, roles: { a: ["left", 0], b: ["left", 1], cin: ["left", 2], sum: ["right", 0], carry: ["right", 1] } }; } },
];
for (const q of presets) sketch<ChipP>({
  type: q.type, aliases: q.aliases, category: "logic", description: `${q.description} Named anchors are the outer ends of the pins, as are leftPin(k) and rightPin(k), counted from the top.`,
  options: { ...q.options, text: "name in the box (default set by the part)", w: `width (default ${q.w})`, h: `height (default ${q.h})`, lead: "pin length (default 0.25)" }, keys: [...q.keys, "text", "w", "h", "lead"],
  anchors: [...q.anchors, ...q.sides.map(x => `${x}Pin(k)`)], anchorArgs: Object.fromEntries(q.sides.map(x => [`${x}Pin`, "number" as const])), hooks: ["outline"], frame: "none",
  props: (s, ctx) => ({ ...q.build(s, ctx), w: lengthProp(s, "w", ctx, { default: q.w, positive: true }), h: lengthProp(s, "h", ctx, { default: q.h, positive: true }), size: 12, lead: lengthProp(s, "lead", ctx, { default: 0.25, min: 0 }) }),
  draw: (pen, p) => {
    drawChip(pen, p);
    // A role that this variant leaves out falls back to the side it would be on, so every documented anchor resolves.
    for (const [r, [s]] of Object.entries(p.roles)) if (!pen.anchors[r]) pen.anchors[r] = pen.anchors[s]!;
  },
});
addSample("register", (id, c, r) => [{ id, type: "register", at: P(c.x, c.y - 0.1), w: 1.8, h: 1.6, ...(r() < 0.6 ? { bits: pickOf(r, [8, 32]) } : {}) }]);
addSample("memoryBlock", (id, c, r) => [{ id, type: "memoryBlock", at: P(c.x, c.y), w: 2.2, h: 1.9, rom: r() < 0.3, words: 256, bits: 8 }]);
addSample("decoder", (id, c, r) => [{ id, type: "decoder", at: P(c.x, c.y - 0.1), w: 2, h: 2, inputs: pickOf(r, [1, 2]), encoder: r() < 0.3 }]);
addSample("adder", (id, c, r) => [{ id, type: "adder", at: P(c.x, c.y), w: 2.2, h: 1.8, kind: pickOf(r, ["full", "half"] as const) }]);

// --- multiplexer and ALU --------------------------------------------------------------------------------

sketch<{ n: number; demux: boolean; w: number; h: number; text?: string; nums: boolean; lead: number }>({
  type: "mux", aliases: ["multiplexer", "demux", "demultiplexer"], category: "logic",
  description: "Multiplexer (or demultiplexer): a trapezium with numbered data inputs on its long side, one output, and a select input at the bottom. in(k) counts from the top, 0-based; for a demultiplexer the numbered pins are out(k) on the right and the single pin is `single` on the left. `sel` is the select pin.",
  options: { inputs: "data pins, 2-16 (default 2)", demux: "draw a demultiplexer (default false)", w: "width (default 0.7)", h: "height of the long side (default 1.8)", text: "text inside (default none)", numbers: "number the data pins (default true)", lead: "pin length (default 0.25)" },
  anchors: ["single", "out", "sel", "in(k)", "outPin(k)"], anchorArgs: { in: "number", outPin: "number" }, hooks: ["outline"], frame: "none",
  props: (s, ctx) => ({ n: numProp(s, "inputs", ctx, { default: 2, min: 2, max: 16, integer: true }), demux: boolProp(s, "demux", s.type === "demux" || s.type === "demultiplexer"), w: lengthProp(s, "w", ctx, { default: 0.7, positive: true }), h: lengthProp(s, "h", ctx, { default: 1.8, positive: true }), text: textProp(s, "text"), nums: boolProp(s, "numbers", true), lead: lengthProp(s, "lead", ctx, { default: 0.25, min: 0 }) }),
  draw: (pen, p) => {
    const a = p.w / 2, b = p.h / 2, c = b - Math.min(b * 0.4, a * 0.9), s = p.demux ? -1 : 1, B: Pt[] = [[-s * a, -b], [s * a, -c], [s * a, c], [-s * a, b]];
    pen.fill(B, C.white, EDGE, 1.6).body(B).line([s * a, 0], [s * (a + p.lead), 0], EDGE, 1.2).line([0, -(b + c) / 2], [0, -b - p.lead], EDGE, 1.2);
    const Y = (k: number) => b - p.h * (k + 0.8) / (p.n + 0.6);
    for (let k = 0; k < p.n; k++) { pen.line([-s * a, Y(k)], [-s * (a + p.lead), Y(k)], EDGE, 1.2); if (p.nums) pen.text(-s * a, Y(k), String(k), { anchor: p.demux ? "end" : "start", dx: s * 4 }); }
    if (p.text) pen.fit(s * a * 0.25, 0, p.text, B, 11, INK);
    const pin = (k: number) => Number.isInteger(k) && k >= 0 && k < p.n ? pen.at(-s * (a + p.lead), Y(k)) : undefined;
    pen.argAnchors.in = pin; pen.argAnchors.outPin = pin;
    pen.anchor("center", 0, 0).anchor("out", s * (a + p.lead), 0).anchor("single", s * (a + p.lead), 0).anchor("sel", 0, -b - p.lead).anchor("top", 0, (b + c) / 2);
    pen.refs.inputs = { value: p.n, dim: DIMLESS }; pen.refs.selectBits = { value: Math.ceil(Math.log2(p.n)), dim: DIMLESS };
    pen.setLabel(0, (b + c) / 2, ["above", "above-right", "above-left"], 4);
  },
});
addSample("mux", (id, c, r) => [{ id, type: "mux", at: P(c.x, c.y + 0.1), inputs: pickOf(r, [2, 4]), w: 0.8, h: 1.9, demux: r() < 0.3 }]);

sketch<{ w: number; h: number; text?: string; lead: number }>({
  type: "alu", aliases: ["arithmeticLogicUnit"], category: "logic",
  description: "Arithmetic logic unit: the notched trapezium with operand inputs a (upper left) and b (lower left), result `out` on the right and the operation input `op` on top; `flags` leaves at the bottom.",
  options: { w: "width (default 1)", h: "height (default 2)", text: "text inside (default ALU)", lead: "pin length (default 0.25)" },
  anchors: ["a", "b", "out", "op", "flags"], hooks: ["outline"], frame: "none",
  props: (s, ctx) => ({ w: lengthProp(s, "w", ctx, { default: 1, positive: true }), h: lengthProp(s, "h", ctx, { default: 2, positive: true }), text: textProp(s, "text", "ALU"), lead: lengthProp(s, "lead", ctx, { default: 0.25, min: 0 }) }),
  draw: (pen, p) => {
    const a = p.w / 2, b = p.h / 2, c = b * 0.55, n = b * 0.14, B: Pt[] = [[-a, -b], [a, -c], [a, c], [-a, b], [-a, n], [-a + p.w * 0.26, 0], [-a, -n]];
    pen.fill(B, C.white, EDGE, 1.6).body(B);
    const y = (b + n) / 2, m = (b + c) / 2;
    pen.line([-a - p.lead, y], [-a, y], EDGE, 1.2).line([-a - p.lead, -y], [-a, -y], EDGE, 1.2).line([a, 0], [a + p.lead, 0], EDGE, 1.2).line([0, m], [0, b + p.lead], EDGE, 1.2);
    if (p.text) pen.fit(p.w * 0.17, 0, p.text, B, 12, INK);
    pen.anchor("center", 0, 0).anchor("a", -a - p.lead, y).anchor("b", -a - p.lead, -y).anchor("out", a + p.lead, 0).anchor("op", 0, b + p.lead).anchor("flags", 0, -m).anchor("top", 0, m).anchor("bottom", 0, -m);
    pen.setLabel(a, c, ["above-right", "right", "below-right"], 2);
  },
});
addSample("alu", (id, c) => [{ id, type: "alu", at: P(c.x, c.y - 0.1), w: 1.3, h: 1.9 }]);

// --- bus -------------------------------------------------------------------------------------------------------

definePart<{ bits?: string; color: string; arrow: "end" | "both" | "none"; at: number }>({
  type: "bus", aliases: ["busLine", "multiWire"], category: "logic",
  description: "Multi-bit bus through `points`: a thick line with a slash and its width in bits, and an arrowhead at the end. It may touch the parts whose pins it names.",
  options: { points: "pins and corner points", bits: "width shown at the slash, a number or text such as n", arrow: "end (default) | both | none", slashAt: "position of the slash, 0.05-0.95 (default 0.5)", color: "palette colour (default mechanismDark)" },
  positioning: "points", pointProps: [{ name: "points", list: true }], touchRefs: ["points"], propKeys: ["points", "bits", "arrow", "slashAt"],
  props: (s, ctx) => ({ bits: s.bits === undefined ? undefined : typeof s.bits === "number" ? String(s.bits) : textProp(s, "bits"), color: colorProp(s, "color", EDGE), arrow: enumProp(s, "arrow", ["end", "both", "none"] as const, "end"), at: numProp(s, "slashAt", ctx, { default: 0.5, min: 0.05, max: 0.95 }) }),
  anchors: ["start", "end", "mid", "vertex(k)", "at(t)"], anchorArgs: { vertex: "number", at: "number" }, hooks: ["curve"],
  geometry: (i, ctx) => {
    const pts = listOf(i, "points"), p = i.props, m = alongPolyline(pts, p.at), n = perp(m.dir), s = px(ctx, 6), prims: Prim[] = [];
    prims.push(...(p.arrow === "none" ? [poly(pts, p.color, 2.5)] : arrowPath(pts, ctx, p.color, 2.5, false, p.arrow === "both")));
    if (p.bits) {
      const u = unit(add(m.dir, n)); prims.push(line(sub(m.p, mul(u, s)), add(m.p, mul(u, s)), p.color, 1.4));
      const w = px(ctx, textPx(p.bits, 11).w / 2), hz = Math.abs(m.dir.x) >= Math.abs(m.dir.y);
      prims.push(hz ? text(v(m.p.x, m.p.y + px(ctx, 14)), p.bits, 11, C.text) : text(v(m.p.x + w + px(ctx, 9), m.p.y), p.bits, 11, C.text));
    }
    return { prims, curve: pts, anchors: { start: pts[0]!, end: pts[pts.length - 1]!, mid: alongPolyline(pts, 0.5).p }, argAnchors: { vertex: k => Number.isInteger(k) ? pts[k] : undefined, at: t => t >= 0 && t <= 1 ? alongPolyline(pts, t).p : undefined }, label: { at: alongPolyline(pts, p.at < 0.5 ? 0.75 : 0.25).p, candidates: ABOVE_FIRST, clearPx: 1 }, refs: { length: { value: polylineLen(pts) * ctx.worldUnitSI, dim: LENGTH } } };
  },
});
addSample("bus", (id, c, r) => [{ id, type: "bus", points: [P(c.x - 1.4, c.y + 0.4), P(c.x + 0.8, c.y + 0.4), P(c.x + 0.8, c.y - 0.6)], bits: pickOf(r, [8, 32]), slashAt: 0.35 }]);

// --- timing diagram ----------------------------------------------------------------------------------------------

interface Sig { name: string; wave: string; data: string[] }
sketch<{ sigs: Sig[]; n: number; period: number; row: number; amp: number; size: number; grid: boolean; slope: number }>({
  type: "timingDiagram", aliases: ["waveforms", "logicTraces"], category: "logic",
  description: "Digital timing diagram: one row per signal, one character per time slot, as a logic analyser shows it. Wave characters: 0 low, 1 high, p a clock period (high then low), = a new bus value (its text comes from data, in order), x unknown (hatched), z high impedance (mid level), . repeat the previous slot. Origin at the bottom left of the wave area; names are to its left. time(t) is the top of the grid at slot t (0 = start), row(k) the middle of row k (0 = top) at the left edge.",
  options: { signals: "[{name: \"CLK\", wave: \"pppp\"}, {name: \"DATA\", wave: \"x=.=\", data: [\"A1\", \"B2\"]}, ...]", period: "width of one slot (default 0.5)", rowHeight: "row spacing (default 0.55)", grid: "dotted slot lines (default true)", textSize: "11-13 (default 11)" },
  anchors: ["time(t)", "row(k)"], anchorArgs: { time: "number", row: "number" }, frame: "none", labels: false,
  props: (s, ctx) => {
    const sigs = listProp<unknown>(s, "signals", { min: 1, max: 24 }).map((raw, k) => {
      const o = objAt(s, `signals[${k}]`, raw, ["name", "wave", "data"]);
      if (typeof o.name !== "string" || typeof o.wave !== "string" || !/^[01p=xz][01p=xz.]*$/.test(o.wave)) fail("E_SCHEMA", [s.id], `signals[${k}] of "${s.id}" needs a "name" and a "wave" of the characters 0 1 p = x z . (not starting with .)`, { path: propPath(s, `signals[${k}].wave`), measured: { wave: o.wave } });
      const data = o.data === undefined ? [] : Array.isArray(o.data) ? o.data.map(d => formatLabelMarkup(String(d), [s.id])) : fail("E_SCHEMA", [s.id], `signals[${k}].data of "${s.id}" must be a list of texts`, { path: propPath(s, `signals[${k}].data`) });
      const need = [...(o.wave as string)].filter(c => c === "=").length; if (data.length > need) bad(s, `signals[${k}] of "${s.id}" has ${data.length} data texts for ${need} "=" slots`);
      return { name: formatLabelMarkup(o.name as string, [s.id]), wave: o.wave as string, data };
    });
    const n = Math.max(...sigs.map(q => q.wave.length)); if (sigs.some(q => q.wave.length !== n)) bad(s, `All waves of "${s.id}" must have the same number of slots`, "Pad short waves with \".\".", { slots: sigs.map(q => q.wave.length) });
    const row = lengthProp(s, "rowHeight", ctx, { default: 0.55, positive: true }), period = lengthProp(s, "period", ctx, { default: 0.5, positive: true });
    return { sigs, n, period, row, amp: row * 0.66, size: sizeProp(s, "textSize", 11), grid: boolProp(s, "grid", true), slope: 0 };
  },
  draw: (pen, p) => {
    const T = p.period, W = p.n * T, H = p.sigs.length * p.row, sl = Math.min(T * 0.08, pen.px(3));
    // Bus texts and names come after the lines; the grid is light so that waves read first.
    if (p.grid) for (let k = 0; k <= p.n; k++) p.sigs.forEach((g, j) => {
      // A slot line does not run through a bus value that continues across it.
      let m = k; while (m > 0 && g.wave[m] === ".") m--;
      if (k > 0 && k < p.n && g.wave[k] === "." && (g.wave[m] === "=" || g.wave[m] === "x")) return;
      pen.line([k * T, H - p.row * (j + 1)], [k * T, H - p.row * j], C.grid, 1);
    });
    p.sigs.forEach((g, j) => {
      const ym = H - p.row * (j + 0.5), lo = ym - p.amp / 2, hi = ym + p.amp / 2;
      let prev = "", run: Pt[] = [], di = 0;
      const flush = () => { if (run.length > 1) pen.poly(run, C.rayAlt, 1.6); run = []; };
      for (let k = 0; k < p.n;) {
        const c = g.wave[k] === "." ? prev : g.wave[k]!; let e = k + 1; while (e < p.n && g.wave[e] === "." && c !== "p") e++;
        const x0 = k * T, x1 = e * T;
        if (c === "0" || c === "1" || c === "z") { const y = c === "1" ? hi : c === "0" ? lo : ym; if (run.length) run.push([x0, y]); else run.push([x0, y]); run.push([x1, y]); }
        else if (c === "p") { if (run.length) run.push([x0, hi]); else run.push([x0, lo], [x0, hi]); run.push([x0 + T / 2, hi], [x0 + T / 2, lo], [x1, lo]); }
        else {
          flush();
          const hex: Pt[] = [[x0, ym], [x0 + sl * 1.5, hi], [x1 - sl * 1.5, hi], [x1, ym], [x1 - sl * 1.5, lo], [x0 + sl * 1.5, lo]];
          pen.fill(hex, c === "x" ? C.surfaceFill : C.bodyFill, C.rayAlt, 1.4); if (c === "x") pen.hatch([hex], 5, Math.PI / 4, C.steel);
          if (c === "=") { const t = g.data[di++]; if (t) pen.fit((x0 + x1) / 2, ym, t, hex, p.size); }
        }
        prev = c; k = e;
      }
      flush();
      pen.text(0, ym, g.name, { size: p.size, color: INK, anchor: "end", dx: -8 });
    });
    pen.argAnchors.time = t => t >= 0 && t <= p.n ? pen.at(t * T, H) : undefined; pen.argAnchors.row = k => Number.isInteger(k) && k >= 0 && k < p.sigs.length ? pen.at(0, H - p.row * (k + 0.5)) : undefined;
    pen.anchor("center", W / 2, H / 2).anchor("bottom", W / 2, 0).anchor("top", W / 2, H); pen.refs.slots = { value: p.n, dim: DIMLESS };
  },
});
addSample("timingDiagram", (id, c, r) => [{ id, type: "timingDiagram", at: P(c.x - 0.9, c.y - 0.95), period: 0.45, rowHeight: 0.62, signals: [{ name: "CLK", wave: "pppppp" }, { name: "EN", wave: pickOf(r, ["01..0.", "0.1.0."]) }, { name: "D", wave: "x=.=.z", data: ["A1", "B2"] }] }]);

// --- seven-segment display --------------------------------------------------------------------------------------------

const SEG: Record<string, string> = { "0": "abcdef", "1": "bc", "2": "abdeg", "3": "abcdg", "4": "bcfg", "5": "acdfg", "6": "acdefg", "7": "abc", "8": "abcdefg", "9": "abcdfg", A: "abcefg", B: "cdefg", C: "adef", D: "bcdeg", E: "adefg", F: "aefg" };
sketch<{ d: string; h: number; color: string; names: boolean }>({
  type: "sevenSegment", aliases: ["segmentDisplay"], category: "logic",
  description: "Seven-segment display showing one hexadecimal digit (b and d in lower-case form); lit segments are coloured, the others pale. Optional segment letters a-g. Origin at the centre. Ref lit = number of lit segments.",
  options: { digit: "0-9 or A-F (default 8)", h: "digit height (default 1.6)", letters: "name the segments a-g (default false)", color: "lit colour (default force)" }, keys: ["digit", "h", "letters"], hooks: ["outline"], frame: "none",
  props: (s, ctx) => { const d = String(s.digit ?? "8").toUpperCase(); if (!SEG[d]) bad(s, `"digit" of "${s.id}" must be one of 0-9 or A-F`); return { d, h: lengthProp(s, "h", ctx, { default: 1.6, positive: true }), color: colorProp(s, "color", C.force), names: boolProp(s, "letters") }; },
  draw: (pen, p) => {
    const L = p.h * 0.42, t = p.h * 0.055, g = p.h * 0.012, pad = p.names ? pen.px(22) : 0, b = box(0, 0, L + p.h * 0.42 + pad, p.h * 1.24 + pad);
    pen.fill(b, C.white, EDGE, 1.4).body(b).anchor("center", 0, 0);
    const pos: Record<string, [number, number, boolean]> = { a: [0, L, true], g: [0, 0, true], d: [0, -L, true], b: [L / 2, L / 2, false], c: [L / 2, -L / 2, false], f: [-L / 2, L / 2, false], e: [-L / 2, -L / 2, false] };
    for (const [n, [x, y, hz]] of Object.entries(pos)) { const h = L / 2 - g, seg: Pt[] = [[-h, 0], [-h + t, t], [h - t, t], [h, 0], [h - t, -t], [-h + t, -t]], on = SEG[p.d]!.includes(n); pen.fill(seg.map(([u, w]) => (hz ? [x + u, y + w] : [x + w, y + u]) as Pt), on ? p.color : C.surfaceFill, on ? p.color : C.componentLight, 1); if (p.names) { const o = pen.toPx(t) + 10.5; pen.text(x, y, n, hz ? { dy: n === "a" ? o : n === "d" ? -o : o } : { dx: x > 0 ? o : -o }); } }
    pen.refs.lit = { value: SEG[p.d]!.length, dim: DIMLESS };
  },
});
addSample("sevenSegment", (id, c, r) => [{ id, type: "sevenSegment", at: P(c.x, c.y), h: 1.5, digit: pickOf(r, ["2", "3", "5", "A", "7"]), letters: r() < 0.4 }]);
