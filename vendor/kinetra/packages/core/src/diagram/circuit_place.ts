/**
 * Finds positions for a netlist that gives none and has parts with more than two terminals: signals run left to
 * right, supplies sit high and grounds low. The search is seeded, so the same netlist always draws the same.
 */

import { drawFigure } from "./circuit_figure.js";
import type { Figure, ReadElement } from "./circuit_figure.js";
import { MULTI } from "./circuit_symbols.js";
import { GROUND_NAME, netlistGround } from "../circuit/circuit.js";
import { CircuitError } from "./circuit_spec.js";
import type { CircuitSpec, Heading } from "./circuit_spec.js";

type P = { x: number; y: number };
const HEADINGS: Heading[] = ["down", "right", "up", "left"], WAY: P[] = [{ x: 0, y: 1 }, { x: 1, y: 0 }, { x: 0, y: -1 }, { x: -1, y: 0 }];

export function autoPlace(spec: CircuitSpec, els: ReadElement[]): Figure {
  const parts = els.filter((e) => e.spec.family !== "one" && e.spec.kind !== "bus" && e.spec.kind !== "open"), n = parts.length;
  if (els.some((e) => e.spec.kind === "bus" || e.spec.kind === "open")) throw new CircuitError("E_NO_POSITION", 'a netlist with a "bus" or "open" part needs positions: give every part "at" and the nodes a "layout"');
  if (n > 40) throw new CircuitError("E_NO_POSITION", 'give every part "at": the automatic arrangement handles at most 40 parts');
  const { ground } = netlistGround(els.flatMap((e) => (e.spec.family === "two" ? [{ from: e.terms[0].node, to: e.terms[1].node }] : e.terms.map((t) => ({ from: t.node, to: t.node })))), spec.ground);
  const low = new Set(els.filter((e) => /ground$/.test(e.spec.kind)).map((e) => e.terms[0].node)), high = new Set(els.filter((e) => e.spec.kind === "supply" && e.direction !== "down").map((e) => e.terms[0].node));
  if (GROUND_NAME.test(ground) || !low.size) low.add(ground);
  for (const e of els) for (const t of e.terms) if (/^v(cc|dd)$/i.test(t.node)) high.add(t.node);
  // Pins in grid units for each part, and how much room it takes.
  const shapes = parts.map((e) => (e.spec.family === "two" ? null : MULTI[e.spec.kind].shape(100, { terminals: e.terms.map((t) => t.name), pins: e.pins, size: e.size, top: e.top, label: e.label })));
  const room = shapes.map((s): P => { if (!s) return { x: 0.45, y: 0.45 }; const b = s.bodies; return { x: Math.max(...b.map((q) => Math.max(-q[0], q[0] + q[2]))) / 100 + 0.25, y: Math.max(...b.map((q) => Math.max(-q[1], q[1] + q[3]))) / 100 + 0.3 }; });
  const nets = new Map<string, { part: number; term: number }[]>();
  parts.forEach((e, i) => e.terms.forEach((t, k) => (nets.get(t.node) ?? nets.set(t.node, []).get(t.node)!).push({ part: i, term: k })));
  const pinAt = (i: number, k: number, at: P, h: number): P => { const s = shapes[i]; if (!s) { const w = WAY[h], d = k === 0 ? -0.4 : 0.4; return { x: at.x + w.x * d, y: at.y + w.y * d }; } const p = s.pins[parts[i].terms[k].name].p; return { x: at.x + p[0] / 100, y: at.y + p[1] / 100 }; };
  const energy = (at: P[], hs: number[]) => {
    let e = 0;
    for (const [node, pins] of nets) {
      const ps = pins.map((q) => pinAt(q.part, q.term, at[q.part], hs[q.part])), xs = ps.map((p) => p.x), ys = ps.map((p) => p.y), rail = low.has(node) || high.has(node);
      e += (Math.max(...xs) - Math.min(...xs)) * (rail ? 0.35 : 1.2) + (Math.max(...ys) - Math.min(...ys)) * (rail ? 1.6 : 1.4);
      if (low.has(node)) for (const y of ys) e -= y * 0.5;
      if (high.has(node)) for (const y of ys) e += y * 0.5;
      // A pin facing away from its net costs a detour.
      pins.forEach((q, i) => { const s = shapes[q.part], out = s ? s.pins[parts[q.part].terms[q.term].name].out : null, o = out ? { x: out[0], y: out[1] } : { x: WAY[hs[q.part]].x * (q.term ? 1 : -1), y: WAY[hs[q.part]].y * (q.term ? 1 : -1) }; for (const p of ps) if (p !== ps[i] && !rail) { const a = (p.x - ps[i].x) * o.x + (p.y - ps[i].y) * o.y; if (a < -0.05) e += 0.7 / ps.length; } });
    }
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const dx = room[i].x + room[j].x - Math.abs(at[i].x - at[j].x), dy = room[i].y + room[j].y - Math.abs(at[i].y - at[j].y); if (dx > 0.01 && dy > 0.01) e += 8 + 12 * Math.min(dx, dy); }
    parts.forEach((p, i) => { if (/source|battery/.test(p.spec.kind)) e += at[i].x * 0.25; e += (Math.abs(at[i].x) + Math.abs(at[i].y)) * 0.02; });
    return e;
  };
  let seed = 17, best: Figure | null = null, score = Infinity, last: unknown;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648), cols = Math.max(3, Math.ceil(Math.sqrt(n) * 1.6)), rows = Math.max(3, Math.ceil(Math.sqrt(n) * 1.2));
  for (let start = 0; start < 8 && (start < 4 || !best); start++) {
    const at = parts.map((): P => ({ x: Math.floor(rnd() * cols), y: Math.floor(rnd() * rows) })), hs = parts.map(() => Math.floor(rnd() * 4)), steps = Math.min(16000, 2500 + 900 * n);
    let cur = energy(at, hs);
    for (let s = 0; s < steps; s++) {
      const i = Math.floor(rnd() * n), was = { ...at[i] }, h = hs[i], r = rnd(), heat = 3 * (1 - s / steps) ** 2 + 0.02;
      let j = -1, other: P | null = null;
      if (r < 0.25 && !shapes[i]) hs[i] = Math.floor(rnd() * 4);
      else if (r < 0.4) { j = Math.floor(rnd() * n); other = { ...at[j] }; at[i] = { ...other }; at[j] = was; }
      else if (r < 0.75) at[i] = { x: was.x + (Math.floor(rnd() * 5) - 2) * 0.25, y: was.y + (Math.floor(rnd() * 5) - 2) * 0.25 };
      else at[i] = { x: Math.round(rnd() * cols * 2) / 2, y: Math.round(rnd() * rows * 2) / 2 };
      const next = energy(at, hs);
      if (next <= cur || rnd() < Math.exp((cur - next) / heat)) cur = next;
      else { if (j >= 0 && other) at[j] = other; at[i] = was; hs[i] = h; }
    }
    const index = new Map(parts.map((p, i) => [p.index, i])), ox = Math.min(...at.map((p) => p.x)), oy = Math.min(...at.map((p) => p.y));
    const placed: CircuitSpec = { ...spec, elements: spec.elements.map((e, k) => { const i = index.get(k); return i === undefined ? e : { ...e, at: [at[i].x - ox, at[i].y - oy], ...(shapes[i] ? {} : { direction: HEADINGS[hs[i]] }) }; }) };
    try {
      const f = drawFigure(placed), s = f.crossings.length * 60 + f.segments.length * 8 + f.warnings.length * 30 + (f.width + f.height) * 0.05;
      if (s < score) { score = s; best = f; }
    } catch (e) { last = e; }
  }
  if (!best) throw last instanceof CircuitError ? new CircuitError("E_NO_POSITION", `no arrangement was found on its own; give every part "at" as in the source figure`, last.parts) : last;
  return best;
}
