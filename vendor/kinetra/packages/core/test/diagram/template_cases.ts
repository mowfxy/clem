/** Seeded, varied parameter sets for every fixed template (and the gallery's own values). */
import { renderOptics } from "../../src/diagram/optics.js";
import { renderProjectile } from "../../src/diagram/projectile.js";
import { renderFBD } from "../../src/diagram/freebody.js";
import { renderPulley } from "../../src/diagram/pulley.js";
import { renderScalarField, renderVectorField } from "../../src/diagram/fields.js";
import { renderCircuit, renderSchematic } from "../../src/diagram/circuit_schematic.js";
import { renderLogicSchematic } from "../../src/diagram/logic_schematic.js";
import { renderTimingDiagram } from "../../src/diagram/timing_render.js";
import { defaultElectrostaticRods, renderElectrostaticRods } from "../../src/diagram/electrostatics.js";
import { renderPlotSvg } from "../../src/graph/render_svg.js";
import { parseExpr } from "../../src/math/expression.js";

export interface TemplateCase { family: string; name: string; circuit?: boolean; render: () => string }
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const kit = (r: () => number) => ({
  num: (a: number, b: number, step = 0) => { const v = a + (b - a) * r(); return step ? Math.round(v / step) * step : v; },
  int: (a: number, b: number) => a + Math.floor(r() * (b - a + 1)),
  pick: <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!,
  yes: (p = 0.5) => r() < p,
});

type Gen = (r: () => number, n: number) => (() => string) | { circuit: true; render: () => string };
const FAMILIES: Record<string, Gen> = {
  optics: (r, n) => {
    const k = kit(r), kinds = ["plane-mirror", "concave-mirror", "convex-mirror", "thin-lens-converging", "thin-lens-diverging"], kind = kinds[n % 5]!;
    const f = k.num(0.6, 2.2, 0.1), u = n % 11 === 3 ? f : k.num(0.35, 4.5, 0.05), span = k.pick([4.5, 6, 8]), h = k.num(0.25, 1.5, 0.05), y = k.pick([0, 0, 0.5, -0.4]);
    const positive = kind === "concave-mirror" || kind === "thin-lens-converging";
    const element = kind === "plane-mirror" ? { kind, x: 0, yMin: y - k.num(1, 2.4), yMax: y + k.num(1.6, 2.6) } : { kind, x: 0, y, focal: positive ? f : -f, ...(kind.includes("mirror") ? { radius: 2 * f } : {}) };
    const size = k.pick([[800, 460], [600, 360], [600, 400], [900, 420], [480, 360]] as const);
    return () => renderOptics({ width: size[0], height: size[1], world: { xMin: -span, xMax: span, yMin: -span * 0.58, yMax: span * 0.58 }, objectBase: { x: -u, y }, objectHeight: h, element, ...(k.yes() ? { title: "Ray diagram" } : {}) } as never);
  },
  projectile: r => {
    const k = kit(r), size = k.pick([[800, 460], [800, 400], [600, 360], [400, 300], [900, 500]] as const);
    const m = { width: size[0], height: size[1], initialPosition: { x: k.pick([0, 0, 0, 3, -2]), y: k.pick([0, 0, 1.5, 5, 12, 20, 40]) }, initialSpeed: k.num(6, 45, 0.5), launchAngleDeg: k.pick([-30, -10, 0, 10, 20, 30, 40, 45, 53, 60, 75, 85]), gravity: k.pick([9.81, 9.81, 1.62, 3.7]), ...(k.yes(0.15) ? { tMax: k.num(0.4, 2) } : {}) };
    if (m.initialPosition.y === 0 && m.launchAngleDeg <= 0) m.launchAngleDeg = 35;
    return () => renderProjectile(m as never);
  },
  "free-body": r => {
    const k = kit(r), names = ["W", "N", "T", "f", "F_{app}", "static friction", "R", "F_1", "drag"], units = ["N", "kN"];
    const frame = k.pick([0, 0, 20, 30, 37, -25, 45]), body = k.pick([0, frame]), n = k.int(1, 5), bp = { x: k.pick([0, 0, 0.6]), y: k.pick([0, 0, -0.3]) };
    const forces = Array.from({ length: n }, (_, i) => { const a = (i === 0 ? -90 : k.pick([frame, frame + 90, frame + 180, 90, 0, 180, k.num(0, 360)])) * Math.PI / 180, mag = k.num(5, 80, 0.5); const c = { x: mag * Math.cos(a), y: mag * Math.sin(a) }; return { point: k.yes(0.8) ? bp : { x: bp.x + 0.3, y: bp.y + 0.1 }, components: c, magnitude: Math.hypot(c.x, c.y), unit: k.pick(units), label: names[(i + k.int(0, 8)) % 9], color: k.pick(["#c0392b", "#377f5c", "#357aa6", undefined]) }; });
    const size = k.pick([[800, 520], [600, 400], [500, 500]] as const);
    const m = { width: size[0], height: size[1], world: { xMin: -6, xMax: 6, yMin: -4, yMax: 4 }, bodyPosition: bp, bodySize: { w: k.num(0.8, 3, 0.1), h: k.num(0.6, 1.8, 0.1) }, ...(body ? { bodyAngleDeg: body } : {}), frameAngleDeg: frame, showComponents: k.yes(), forces,
      ...(k.yes(0.8) ? { bodyLabel: k.pick(["5 kg", "m", "m1=5kg", "crate"]) } : {}), ...(k.yes(0.25) ? { velocity: { x: 1.6, y: 0.5 } } : {}), ...(k.yes(0.25) ? { acceleration: { x: -1.3, y: 0.4 } } : {}),
      ...(k.yes(0.25) ? { dimensions: [{ from: { x: -3, y: -2.6 }, to: { x: 3, y: -2.6 }, label: "6 m" }] } : {}), ...(k.yes(0.25) ? { annotations: [{ at: { x: -4, y: 3 }, text: "smooth surface" }] } : {}), ...(k.yes(0.25) ? { constraints: [{ kind: k.pick(["surface", "string", "wall-v"]), point: { x: 0, y: 0.4 }, externalPoint: { x: 2.4, y: 2.4 } }] } : {}) };
    return () => renderFBD(m as never);
  },
  pulley: (r, n) => {
    const k = kit(r), R = k.num(0.35, 0.9, 0.05), size = k.pick([[600, 520], [600, 400], [420, 460]] as const), world = { xMin: -3, xMax: 3, yMin: -2, yMax: 5 };
    const sz = () => ({ w: k.num(0.4, 1.1, 0.05), h: k.num(0.4, 1, 0.05) }), lab = () => k.pick([{ label: "2 kg" }, { label: "m1=2kg" }, {}, { label: "load of bricks" }]);
    const base = { width: size[0], height: size[1], world, tension: k.num(5, 60), ...(k.yes() ? { title: "Pulley" } : {}) };
    if (n % 4 === 0) return () => renderPulley({ ...base, configuration: "movable", pulleys: [{ center: { x: 0, y: 1.6 }, radius: R, fixed: false, ...(k.yes() ? { label: "A" } : {}) }], masses: [{ mass: 2, position: { x: 0, y: -0.7 }, size: sz(), ...lab() }] } as never);
    if (n % 4 === 1) return () => renderPulley({ ...base, pulleys: [{ center: { x: 0, y: 3 }, radius: R, fixed: true, label: "A" }], masses: [{ mass: 3, position: { x: k.pick([-R, -1.4]), y: k.num(-1, 0.8) }, size: sz(), ...lab() }] } as never);
    if (n % 4 === 2) { const s1 = sz(), s2 = sz(), d = Math.max(R, (s1.w + s2.w) / 4 + 0.1) + k.pick([0, 0, 0.6]); return () => renderPulley({ ...base, pulleys: [{ center: { x: 0, y: 3 }, radius: R, fixed: true, ...(k.yes() ? { label: "A" } : {}) }], masses: [{ mass: 2, position: { x: -d, y: k.num(-1, 1) }, size: s1, ...lab() }, { mass: 3, position: { x: d, y: k.num(-1, 1) }, size: s2, ...lab() }] } as never); }
    const q = Math.min(R, 0.6);
    return () => renderPulley({ ...base, pulleys: [{ center: { x: -1.2, y: 3 }, radius: q, fixed: true, label: "A" }, { center: { x: 1.2, y: 3 }, radius: q, fixed: true, label: "B" }], masses: [{ mass: 2, position: { x: -1.2 - k.pick([q, 0.2]), y: k.num(-1, 1) }, size: sz(), ...lab() }, { mass: 4, position: { x: 1.2 + k.pick([q, 0]), y: k.num(-1, 1) }, size: sz(), ...lab() }] } as never);
  },
  fields: (r, n) => {
    const k = kit(r), a = k.num(1.5, 5, 0.5), cx = k.pick([0, 0, 1]), size = k.pick([[600, 500], [600, 400], [420, 420]] as const), world = { xMin: cx - a, xMax: cx + a, yMin: -a, yMax: k.pick([a, a * 0.8]) }, title = k.yes(0.7) ? "Field" : undefined;
    const c = k.int(4, 16), q = k.int(4, 14);
    if (n % 2) return () => renderScalarField({ type: "scalar", width: size[0], height: size[1], world, cols: c * 2, rows: q * 2, field: (p: { x: number; y: number }) => k.pick([1]) * Math.exp(-(p.x * p.x + p.y * p.y) / a), contours: [0.1, 0.3, 0.7].slice(0, k.int(0, 3)), title } as never);
    const enc = k.pick(["direction", "magnitude"] as const);
    return () => renderVectorField({ type: "vector", width: size[0], height: size[1], world, cols: c, rows: q, encoding: enc, ...(enc === "magnitude" ? { scale: a / c / a / 1.2 } : {}), field: (p: { x: number; y: number }) => ({ x: -p.y, y: p.x }), title } as never);
  },
  rods: r => {
    const k = kit(r), m = defaultElectrostaticRods();
    m.nearby.charge = k.pick([-1, 1]); m.suspended.charge = k.pick([-1, 1]); m.nearby.material = k.pick(["rubber", "glass", "metal"]); m.suspended.material = k.pick(["rubber", "glass", "metal"]);
    m.nearby.label = k.pick(["Glass", "Ebonite rod", "Metal"]); m.suspended.label = k.pick(["Rubber", "Glass", "Suspended rod"]);
    m.suspended.to.y = 310 + k.num(-10, 110); m.nearby.to.y = 150 + k.num(0, 70); m.nearby.from.x = k.num(120, 260); m.nearby.to.x = m.nearby.from.x + k.num(230, 330);
    m.suspended.forceFraction = k.num(0.08, 0.3); m.nearby.forceFraction = k.num(0.7, 0.92); m.showRotationCue = k.yes(0.8);
    if (k.yes(0.4)) m.title = "Charged rods"; if (k.yes(0.3)) { m.width = 600; m.height = 507; }
    return () => renderElectrostaticRods(m);
  },
  schematic: (r, n) => {
    const k = kit(r), two = ["resistor", "capacitor", "inductor", "diode", "lamp", "ammeter", "switch"], val = (kind: string) => kind === "resistor" ? { value: k.int(1, 99) * 10, unit: "Ohm" } : kind === "capacitor" ? { value: 1e-6, unit: "F" } : kind === "inductor" ? { value: 0.01, unit: "H" } : {};
    const comps: object[] = [], wires: object[] = [], pin = (id: string, p: 0 | 1) => ({ componentId: id, pin: p }), wire = (a: object, b: object, via?: object[]) => wires.push({ from: a, to: b, ...(via ? { via } : {}) });
    const size = k.pick([[800, 460], [800, 400], [700, 420]] as const), mode = n % 5;
    let world = { xMin: -2, xMax: 10, yMin: -3, yMax: 3.4 };
    const source = { id: "V", kind: k.pick(["voltage-source", "battery", "ac-source"]), position: { x: 0, y: 0 }, rotationDeg: 90, label: "V_s" };
    if (mode === 0 || mode === 1) {
      // One loop: parts along the top, one down the right side; corners given (mode 0) or left to the router (mode 1).
      const top = k.int(1, 3), X = 2 * top + 2, side = k.pick(two);
      comps.push(source); let prev = pin("V", 1);
      for (let i = 0; i < top; i++) { const kind = k.pick(two); comps.push({ id: `T${i}`, kind, position: { x: 2 + 2 * i, y: 2 }, label: kind[0]!.toUpperCase() + (i + 1), ...val(kind) }); wire(prev, pin(`T${i}`, 0), i === 0 && mode === 0 ? [{ x: 0, y: 2 }] : undefined); prev = pin(`T${i}`, 1); }
      comps.push({ id: "S", kind: side, position: { x: X, y: 0 }, rotationDeg: 90, label: "Z", ...val(side) }); wire(prev, pin("S", 1), mode === 0 ? [{ x: X, y: 2 }] : undefined);
      const gx = k.pick([0, X / 2, X]); comps.push({ id: "G", kind: "ground", position: { x: gx, y: -2 } });
      wire(pin("S", 0), pin("G", 0), mode === 0 && gx !== X ? [{ x: X, y: -2 }] : undefined); wire(pin("V", 0), pin("G", 0), mode === 0 && gx !== 0 ? [{ x: 0, y: -2 }] : undefined);
      world = { xMin: -1.6, xMax: X + 1.8, yMin: -3, yMax: 3.2 };
    } else if (mode === 2 || mode === 3) {
      // Parallel shunts hanging between two rails, no corners given.
      const m = k.int(2, 4); comps.push(source, { id: "G", kind: "ground", position: { x: k.pick([0, 2, 2 * m]), y: -2.2 } });
      comps.push({ id: "R", kind: "resistor", position: { x: 1, y: 2 }, label: "R_s", value: 50, unit: "Ohm" }); wire(pin("V", 1), pin("R", 0));
      for (let i = 0; i < m; i++) { const kind = k.pick(two); comps.push({ id: `P${i}`, kind, position: { x: 2 * (i + 1) + (mode === 3 ? k.pick([0, 0.4]) : 0), y: mode === 3 ? k.pick([0, 0.3, -0.3]) : 0 }, rotationDeg: 90, label: `Z_${i + 1}`, ...val(kind) }); wire(i ? pin(`P${i - 1}`, 1) : pin("R", 1), pin(`P${i}`, 1)); wire(pin(`P${i}`, 0), pin("G", 0)); }
      wire(pin("V", 0), pin("G", 0)); world = { xMin: -1.6, xMax: 2 * m + 2, yMin: -3.4, yMax: 3.2 };
    } else {
      // Bridge with every symbol horizontal, placed anywhere on a coarse grid.
      const dx = k.num(3, 4.5, 0.5), dy = k.pick([1.5, 2]), gy = k.pick([4, -4, 3.5]);
      comps.push({ id: "V", kind: "voltage-source", position: { x: 0, y: 0 }, label: "V", value: 5, unit: "V" }, { id: "G", kind: "ground", position: { x: k.pick([0, dx, 2 * dx]), y: gy } });
      [["R1", 1, -1], ["R2", 1, 1], ["R3", 2, -1], ["R4", 2, 1]].forEach(([id, c, s]) => comps.push({ id, kind: "resistor", position: { x: dx * (c as number), y: dy * (s as number) }, label: id, value: 100, unit: "Ohm" }));
      wire(pin("V", 0), pin("R1", 0)); wire(pin("V", 0), pin("R2", 0)); wire(pin("V", 1), pin("G", 0)); wire(pin("R1", 1), pin("R3", 0)); wire(pin("R2", 1), pin("R4", 0)); wire(pin("R3", 1), pin("G", 0)); wire(pin("R4", 1), pin("G", 0));
      world = { xMin: -1, xMax: 2 * dx + 2, yMin: -5, yMax: 5 };
    }
    return { circuit: true, render: () => renderSchematic({ width: size[0], height: size[1], world, components: comps, wires, ...(k.yes() ? { title: "Circuit" } : {}) } as never) };
  },
  netlist: r => {
    const k = kit(r), kinds = ["resistor", "capacitor", "inductor", "voltage-source", "current-source", "battery", "diode", "lamp", "switch"], count = k.int(1, 5), nodes = Array.from({ length: count }, (_, i) => "n" + (i + 1)), elements: object[] = [];
    const extra = () => ({ ...(k.yes(0.6) ? { value: k.int(1, 99), unit: k.pick(["Ω", "kΩ", "V"]) } : {}), ...(k.yes(0.2) ? { current: "i_" + k.int(1, 4) } : {}), ...(k.yes(0.2) ? { voltage: "v_x" } : {}) });
    nodes.forEach((node, i) => { if (i === 0 || k.yes(0.8)) elements.push({ kind: k.pick(kinds), from: node, to: "0", label: `X_${elements.length + 1}`, ...extra() }); if (i) elements.push({ kind: k.pick(kinds), from: nodes[i - 1], to: node, label: `Y_${elements.length + 1}`, ...extra() }); });
    if (count > 2 && k.yes(0.4)) elements.push({ kind: "resistor", from: nodes[0], to: nodes[count - 1], value: 10, unit: "kΩ" });
    const m = { elements, ...(k.yes() ? { title: "Network" } : {}), ...(k.yes(0.3) ? { nodeLabels: true } : {}) };
    return { circuit: true, render: () => renderCircuit(m as never) };
  },
  logic: r => {
    const k = kit(r), nIn = k.int(1, 4), gates: { id: string; kind: string; inputs?: string[]; output?: string }[] = [], inputs = Array.from({ length: nIn }, (_, i) => ({ id: "I" + i, label: "ABCD"[i]! }));
    for (const p of inputs) gates.push({ id: p.id, kind: "INPUT", inputs: [], output: "n_" + p.id });
    const n = k.int(1, 6);
    for (let i = 0; i < n; i++) { const kind = k.pick(["AND", "OR", "NAND", "NOR", "XOR", "XNOR", "NOT", "BUF"]), one = kind === "NOT" || kind === "BUF", pool = gates.map(g => g.output!).sort(() => r() - 0.5); gates.push({ id: "G" + i, kind, inputs: pool.slice(0, one ? 1 : Math.min(pool.length, k.int(2, 3))), output: "g_" + i }); }
    gates.push({ id: "Y", kind: "OUTPUT", inputs: ["g_" + (n - 1)] });
    return () => renderLogicSchematic({ circuit: { id: "c", name: "c", inputs, outputs: [{ id: "Y", label: "Y" }], nets: [], gates, metadata: {} } as never, width: 760, height: 460, ...(k.yes() ? { title: "Logic" } : {}) });
  },
  timing: r => {
    const k = kit(r), n = k.int(1, 4), signals = ["CLK", "D", "RESET_N", "Q"].slice(0, n), duration = k.pick([10, 20, 100]);
    const transitions = signals.flatMap(signal => { let v = 0; return Array.from({ length: k.int(1, 6) }, () => k.num(0, duration, duration / 20)).sort((a, b) => a - b).map(time => ({ time, signal, to: k.yes(0.12) ? k.pick(["X", "Z"]) : (v = 1 - v) })); });
    const annotations = Array.from({ length: k.int(0, 3) }, (_, i) => ({ time: k.num(0, duration, duration / 20), text: k.pick(["setup", "capture edge", "t_" + i, "hold"]) }));
    return () => renderTimingDiagram({ name: "T", signals, duration, transitions, annotations } as never, { width: k.pick([600, 800]), height: 120 + 60 * n, ...(k.yes() ? { title: "Timing" } : {}) });
  },
  plot: r => {
    const k = kit(r), fns = [["x^2 - 3", "f(x) = x^2 - 3"], ["sin(x)", "sin x"], ["2*x + 1", "line"], ["40000*x", "steep"], ["exp(-x)", "decay"]] as const, n = k.int(1, 3), s = k.int(0, 4);
    const functions = Array.from({ length: n }, (_, i) => ({ id: "f" + i, label: fns[(s + i) % 5]![1], expression: parseExpr(fns[(s + i) % 5]![0]) })), scatter = k.yes(0.3);
    const spec = { id: "p", title: "Plot", type: scatter ? "scatter" : "function2d", xAxis: { label: k.pick(["x", "t (s)", undefined]) }, yAxis: { label: k.pick(["y", "v (m/s)", undefined]) }, xRange: k.pick([[-3, 3], [0, 10], [-1, 1]]), functions: scatter ? [] : functions, ...(scatter || k.yes(0.3) ? { data: [1, 2, 3, 0].map(x => ({ x, y: k.num(-2, 8), yerr: 0.6 })) } : {}) };
    return () => renderPlotSvg(spec as never);
  },
};

export const TEMPLATE_FAMILIES = Object.keys(FAMILIES);
export function templateCases(family: string, count: number, seed = 1): TemplateCase[] {
  return Array.from({ length: count }, (_, n) => { const g = FAMILIES[family]!(rng(seed * 7919 + n * 104729 + family.length * 31), n); return typeof g === "function" ? { family, name: `${family} ${n}`, render: g } : { family, name: `${family} ${n}`, ...g }; });
}
