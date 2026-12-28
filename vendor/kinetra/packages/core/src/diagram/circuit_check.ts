/**
 * Reads a finished circuit drawing back the way a person does: wires that end on each other or bend are one
 * conductor, wires that cross are joined only where a dot says so. The nets found this way are compared with the
 * netlist, so a figure that shows another circuit is refused instead of handed out.
 */

import { near, segBox } from "./schematic_kit.js";
import type { Box, Pt, Seg } from "./schematic_kit.js";

/** A terminal as drawn: where it sits, and the netlist node it is meant to be on. */
export type DrawnTerminal = { part: string; terminal: string; node: string; at: Pt; /** The way its wire leaves; the symbol is on the other side. */ out?: Pt | null };
export type DrawnFigure = {
  segments: Seg[];
  /** The node each segment was drawn for, to name it in messages. */
  wireNodes?: string[];
  dots: Pt[];
  terminals: DrawnTerminal[];
  /** Symbol bodies by part, for wires that run through them. */
  bodies: { part: string; box: Box }[];
  /** Terminals that share a printed name or a ground symbol and so are one net without a wire. */
  tied: { key: string; part: string; terminal: string }[];
};
export type Net = { terminals: string[]; pieces: Seg[] };
export type Mismatch = { code: "E_OPEN" | "E_SHORT" | "E_THROUGH" | "E_AMBIGUOUS"; message: string; parts: string[]; at?: Pt };

const EPS = 0.6;
const same = (p: Pt, q: Pt) => Math.abs(p.x - q.x) < EPS && Math.abs(p.y - q.y) < EPS;
const len = (s: Seg) => Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
/** Where p lies along s, from 0 to 1, or null when it is off the segment. */
function along(p: Pt, s: Seg): number | null {
  const l = len(s);
  if (l < 1e-9) return same(p, s.a) ? 0 : null;
  const ux = (s.b.x - s.a.x) / l, uy = (s.b.y - s.a.y) / l, dx = p.x - s.a.x, dy = p.y - s.a.y, t = dx * ux + dy * uy;
  if (Math.abs(dx * uy - dy * ux) > EPS || t < -EPS || t > l + EPS) return null;
  return Math.max(0, Math.min(1, t / l));
}
function meet(s: Seg, t: Seg): Pt | null {
  const rx = s.b.x - s.a.x, ry = s.b.y - s.a.y, qx = t.b.x - t.a.x, qy = t.b.y - t.a.y, d = rx * qy - ry * qx;
  if (Math.abs(d) < 1e-6) return null;
  const u = ((t.a.x - s.a.x) * qy - (t.a.y - s.a.y) * qx) / d, v = ((t.a.x - s.a.x) * ry - (t.a.y - s.a.y) * rx) / d;
  return u > -1e-6 && u < 1 + 1e-6 && v > -1e-6 && v < 1 + 1e-6 ? { x: s.a.x + rx * u, y: s.a.y + ry * u } : null;
}
class Union {
  up: number[] = [];
  make() { this.up.push(this.up.length); return this.up.length - 1; }
  find(i: number): number { while (this.up[i] !== i) i = this.up[i] = this.up[this.up[i]]; return i; }
  join(a: number, b: number) { this.up[this.find(a)] = this.find(b); }
}

/** The nets a viewer reads from the drawing, the crossings, and the places the drawing leaves open to doubt. */
export function readNets(f: DrawnFigure): { nets: Net[]; crossings: { at: Pt; nets: [number, number] }[]; doubts: Mismatch[]; netOf: Map<string, number>; loose: Pt[] } {
  const segs = f.segments.filter((s) => len(s) > EPS), points: Pt[] = [];
  const point = (p: Pt) => { if (!points.some((q) => same(p, q))) points.push(p); };
  for (const s of segs) { point(s.a); point(s.b); }
  for (const t of f.terminals) point(t.at);
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) { const p = meet(segs[i], segs[j]); if (p) point(p); }
  // Cut every segment at the points on it.
  const u = new Union(), pieces: { seg: Seg; id: number; from: number; to: number }[] = [];
  for (const s of segs) {
    const cuts = points.map((p, i) => ({ i, t: along(p, s) })).filter((c): c is { i: number; t: number } => c.t !== null).sort((a, b) => a.t - b.t);
    for (let k = 1; k < cuts.length; k++) if (cuts[k].i !== cuts[k - 1].i) pieces.push({ seg: { a: points[cuts[k - 1].i], b: points[cuts[k].i] }, id: u.make(), from: cuts[k - 1].i, to: cuts[k].i });
  }
  const doubts: Mismatch[] = [], cross: { at: Pt; ids: [number, number] }[] = [], loose: Pt[] = [];
  const touching = points.map((p, i) => {
    const rays = pieces.filter((q) => q.from === i || q.to === i).map((q) => { const o = points[q.from === i ? q.to : q.from], d = Math.hypot(o.x - p.x, o.y - p.y); return { id: q.id, x: (o.x - p.x) / d, y: (o.y - p.y) / d }; });
    // Pieces that leave the same way lie on each other: one conductor.
    const ways: { ids: number[]; x: number; y: number }[] = [];
    for (const r of rays) { const w = ways.find((v) => v.x * r.x + v.y * r.y > 0.9995); if (w) { w.ids.push(r.id); u.join(w.ids[0], r.id); } else ways.push({ ids: [r.id], x: r.x, y: r.y }); }
    const all = () => ways.forEach((w) => u.join(ways[0].ids[0], w.ids[0]));
    const terminals = f.terminals.filter((t) => same(t.at, p));
    const behind = terminals.filter((t) => t.out && !ways.some((w) => w.x * t.out!.x + w.y * t.out!.y < -0.9995)).length;
    if (f.dots.some((d) => same(d, p)) || ways.length <= 2) {
      all();
      if (ways.length === 2 && behind && !f.dots.some((d) => same(d, p))) doubts.push({ code: "E_AMBIGUOUS", message: `wires branch at ${terminals.map((t) => `${t.part}.${t.terminal}`).join(" and ")} without a dot`, parts: terminals.map((t) => t.part), at: p });
    }
    else if (ways.length === 3) { all(); doubts.push({ code: "E_AMBIGUOUS", message: `three wires meet at (${Math.round(p.x)}, ${Math.round(p.y)}) px without a dot`, parts: [...new Set(terminals.map((t) => t.part))], at: p }); }
    else {
      const left = ways.slice(), pairs: [number, number][] = [];
      while (left.length) {
        const w = left.shift()!, k = left.findIndex((v) => v.x * w.x + v.y * w.y < -0.9995);
        if (k < 0) { doubts.push({ code: "E_AMBIGUOUS", message: `wires meet at (${Math.round(p.x)}, ${Math.round(p.y)}) px without a dot`, parts: [], at: p }); all(); pairs.length = 0; break; }
        const o = left.splice(k, 1)[0]; u.join(w.ids[0], o.ids[0]); pairs.push([w.ids[0], o.ids[0]]);
      }
      for (let i = 0; i < pairs.length; i++) for (let j = i + 1; j < pairs.length; j++) cross.push({ at: p, ids: [pairs[i][0], pairs[j][0]] });
      if (terminals.length && pairs.length) doubts.push({ code: "E_AMBIGUOUS", message: `${terminals.map((t) => `${t.part}.${t.terminal}`).join(" and ")} sits on a crossing without a dot`, parts: terminals.map((t) => t.part), at: p });
    }
    if (ways.length === 1 && !terminals.length && !f.dots.some((d) => same(d, p))) loose.push(p);
    return ways.map((w) => w.ids[0]);
  });
  // A terminal joins whatever wire touches it; terminals on one spot touch each other.
  const node = points.map((_, i) => { const n = u.make(); for (const id of touching[i]) if (f.terminals.some((t) => same(t.at, points[i]))) u.join(n, id); return n; });
  const own = new Map<string, number>();
  for (const t of f.terminals) own.set(`${t.part}.${t.terminal}`, node[points.findIndex((p) => same(p, t.at))]);
  const tied = new Map<string, number>();
  for (const t of f.tied) { const id = own.get(`${t.part}.${t.terminal}`); if (id === undefined) continue; if (tied.has(t.key)) u.join(tied.get(t.key)!, id); else tied.set(t.key, id); }
  const index = new Map<number, number>(), nets: Net[] = [], netOf = new Map<string, number>();
  const net = (id: number) => { const r = u.find(id); if (!index.has(r)) { index.set(r, nets.length); nets.push({ terminals: [], pieces: [] }); } return index.get(r)!; };
  for (const [k, id] of own) { const n = net(id); nets[n].terminals.push(k); netOf.set(k, n); }
  for (const q of pieces) nets[net(q.id)].pieces.push(q.seg);
  return { nets, crossings: cross.map((c) => ({ at: c.at, nets: [net(c.ids[0]), net(c.ids[1])] })), doubts, netOf, loose };
}

/** Every way the drawing differs from the netlist; empty when it shows exactly that circuit. */
export function compareWithNetlist(f: DrawnFigure, read = readNets(f)): Mismatch[] {
  const out: Mismatch[] = [], byNode = new Map<string, Map<number, string[]>>(), byNet = new Map<number, Map<string, string[]>>();
  const put = <A, B>(m: Map<A, Map<B, string[]>>, a: A, b: B, v: string) => { const g = m.get(a) ?? m.set(a, new Map()).get(a)!; (g.get(b) ?? g.set(b, []).get(b)!).push(v); };
  for (const t of f.terminals) { const k = `${t.part}.${t.terminal}`, n = read.netOf.get(k)!; put(byNode, t.node, n, k); put(byNet, n, t.node, k); }
  const partsOf = (ks: string[]) => [...new Set(ks.map((k) => k.slice(0, k.lastIndexOf("."))))];
  for (const [node, groups] of byNode) if (groups.size > 1) {
    const g = [...groups.values()].sort((a, b) => b.length - a.length);
    out.push({ code: "E_OPEN", message: `node "${node}" is drawn in ${g.length} separate pieces: ${g.map((k) => k.join(", ")).join(" | ")}`, parts: partsOf(g.slice(1).flat()) });
  }
  for (const [, groups] of byNet) if (groups.size > 1) {
    const g = [...groups];
    out.push({ code: "E_SHORT", message: `nodes ${g.map(([n]) => `"${n}"`).join(" and ")} are drawn joined (${g.map(([, k]) => k[0]).join(", ")})`, parts: partsOf(g.map(([, k]) => k[0])) });
  }
  return out;
}

/** Wires that run through a symbol, and symbols on top of each other. */
export function covered(f: DrawnFigure): Mismatch[] {
  const out: Mismatch[] = [], seen = new Set<string>();
  const say = (key: string, m: Mismatch) => { if (!seen.has(key)) { seen.add(key); out.push(m); } };
  for (const { part, box } of f.bodies) {
    if (box.w < 7 || box.h < 7) continue;
    const inner: Box = { x: box.x + 3, y: box.y + 3, w: box.w - 6, h: box.h - 6 };
    for (const s of f.segments) {
      const b = segBox(s);
      let hit = near(inner, b);
      if (hit && b.w > EPS && b.h > EPS) { hit = false; for (let i = 0; i <= 60; i++) { const x = s.a.x + ((s.b.x - s.a.x) * i) / 60, y = s.a.y + ((s.b.y - s.a.y) * i) / 60; if (x > inner.x && x < inner.x + inner.w && y > inner.y && y < inner.y + inner.h) hit = true; } }
      if (hit) say(`${part}|wire`, { code: "E_THROUGH", message: `${f.wireNodes ? `the wire of node "${f.wireNodes[f.segments.indexOf(s)]}"` : "a wire"} runs through the symbol of ${part}`, parts: [part], at: { x: box.x + box.w / 2, y: box.y + box.h / 2 } });
    }
    for (const o of f.bodies) if (o.part > part && o.box.w >= 7 && o.box.h >= 7 && near(inner, { x: o.box.x + 3, y: o.box.y + 3, w: o.box.w - 6, h: o.box.h - 6 })) say(`${part}|${o.part}`, { code: "E_THROUGH", message: `the symbols of ${part} and ${o.part} are on top of each other`, parts: [part, o.part] });
  }
  return out;
}
