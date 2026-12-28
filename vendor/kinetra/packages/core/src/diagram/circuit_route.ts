/**
 * Wires one net at right angles through a figure whose symbols are already placed. A wire may cross a foreign wire
 * squarely; it never touches a foreign end, corner or pin, never runs along a foreign wire, and keeps off symbols.
 */

import { raysAt, segBox } from "./schematic_kit.js";
import type { Box, Pt, Seg } from "./schematic_kit.js";

export type Obstacles = { boxes: Box[]; foreign: Seg[]; /** Foreign points no wire may touch. */ points: Pt[]; /** How far wires stay from those points when there is room; 5 px at the least. */ berth?: number };
/** A pin's short straight piece: other wires join it at its far end `b` only, so every wire leaves a symbol straight. */
export type Stub = Seg & { stub?: boolean };
export type Component = { segs: Stub[]; points: Pt[] };

const EPS = 0.6, KEEP = 7;
/** Sorted values at least 0.75 apart; earlier lists win, so exact pin and wire coordinates are never replaced by a lane beside them. */
const uniq = (...lists: number[][]) => {
  const out: number[] = [];
  for (const list of lists) for (const x of list.slice().sort((a, b) => a - b)) {
    let i = 0, j = out.length;
    while (i < j) { const m = (i + j) >> 1; if (out[m] < x) i = m + 1; else j = m; }
    if ((i > 0 && x - out[i - 1] <= 0.75) || (i < out.length && out[i] - x <= 0.75)) continue;
    out.splice(i, 0, x);
  }
  return out;
};

class Heap {
  items: { k: number; f: number }[] = [];
  push(k: number, f: number) {
    const h = this.items; h.push({ k, f });
    for (let i = h.length - 1; i > 0;) { const p = (i - 1) >> 1; if (h[p].f <= h[i].f) break; [h[p], h[i]] = [h[i], h[p]]; i = p; }
  }
  pop() {
    const h = this.items, top = h[0], last = h.pop()!;
    if (h.length) { h[0] = last; for (let i = 0; ;) { const l = 2 * i + 1; if (l >= h.length) break; const c = l + 1 < h.length && h[l + 1].f < h[l].f ? l + 1 : l; if (h[i].f <= h[c].f) break; [h[c], h[i]] = [h[i], h[c]]; i = c; } }
    return top;
  }
}

/** The cheapest wire from component `from` to any of `others`; null when there is no way through. */
export function connect(from: Component, others: Component[], obs: Obstacles, lanes: { xs: number[]; ys: number[] }): { path: Pt[]; to: number; cost: number } | null {
  const own = [from, ...others];
  const xs = uniq(own.flatMap((c) => [...c.points.map((p) => p.x), ...c.segs.flatMap((s) => [s.a.x, s.b.x])]), obs.foreign.flatMap((s) => [s.a.x, s.b.x]), lanes.xs);
  const ys = uniq(own.flatMap((c) => [...c.points.map((p) => p.y), ...c.segs.flatMap((s) => [s.a.y, s.b.y])]), obs.foreign.flatMap((s) => [s.a.y, s.b.y]), lanes.ys);
  const W = xs.length, H = ys.length, N = W * H;
  // Per vertex: bit 1 blocked, 2 a foreign horizontal wire passes, 4 a foreign vertical one, 8 close beside a foreign wire.
  const mark = new Uint8Array(N);
  const range = (v: number[], lo: number, hi: number): [number, number] => { let a = 0, b = v.length - 1; while (a <= b && v[a] < lo) a++; while (b >= a && v[b] > hi) b--; return [a, b]; };
  const fill = (x0: number, x1: number, y0: number, y1: number, bit: number) => { const [a, b] = range(xs, x0, x1), [c, d] = range(ys, y0, y1); for (let j = c; j <= d; j++) for (let i = a; i <= b; i++) mark[j * W + i] |= bit; };
  for (const b of obs.boxes) fill(b.x - KEEP + 0.1, b.x + b.w + KEEP - 0.1, b.y - KEEP + 0.1, b.y + b.h + KEEP - 0.1, 1);
  const slants: Seg[] = [];
  for (const s of obs.foreign) {
    const b = segBox(s), h = b.h < EPS, v = b.w < EPS;
    if (!h && !v) { slants.push(s); continue; }
    if (h) { fill(b.x - 17, b.x + b.w + 17, b.y - 17, b.y + 17, 8); fill(b.x, b.x + b.w, b.y - EPS, b.y + EPS, 2); }
    if (v) { fill(b.x - 17, b.x + 17, b.y - 17, b.y + b.h + 17, 8); fill(b.x - EPS, b.x + EPS, b.y, b.y + b.h, 4); }
  }
  for (const c of own) for (const s of c.segs) if (s.stub) fill(s.a.x - 3, s.a.x + 3, s.a.y - 3, s.a.y + 3, 1);
  const berth = obs.berth ?? 5;
  for (const p of obs.points) fill(p.x - berth, p.x + berth, p.y - berth, p.y + berth, 1);
  // The component's own vertices are open, except on foreign wires.
  const goal = new Int16Array(N).fill(-1);
  const vertices = (c: Component): number[] => {
    const out: number[] = [];
    const at = (p: Pt): void => { const i = xs.findIndex((x) => Math.abs(x - p.x) <= 0.8), j = ys.findIndex((y) => Math.abs(y - p.y) <= 0.8); if (i >= 0 && j >= 0) out.push(j * W + i); };
    c.points.forEach(at);
    for (const s of c.segs) {
      const b = segBox(s);
      if (s.stub) { at(s.b); continue; }
      if (b.w >= EPS && b.h >= EPS) continue;
      const [a, e] = range(xs, b.x - EPS, b.x + b.w + EPS), [f, g] = range(ys, b.y - EPS, b.y + b.h + EPS);
      for (let j = f; j <= g; j++) for (let i = a; i <= e; i++) out.push(j * W + i);
    }
    return out;
  };
  const free = (v: number) => (mark[v] & 6) === 0;
  others.forEach((c, k) => { for (const v of vertices(c)) if (free(v)) goal[v] = k; });
  const starts = vertices(from).filter(free);
  if (!starts.length) return null;
  const crossSlant = (a: Pt, b: Pt): number => {
    let cost = 0;
    for (const s of slants) {
      const d = (p: Pt, q: Pt, r: Pt) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
      const l = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y), d1 = d(s.a, s.b, a) / l, d2 = d(s.a, s.b, b) / l;
      const cut = d(a, b, s.a) * d(a, b, s.b) < 0;
      if (cut && d1 * d2 < 0) { if (Math.min(Math.abs(d1), Math.abs(d2)) < 0.05) return Infinity; cost += 200; }
      else if (cut && Math.min(Math.abs(d1), Math.abs(d2)) < 4) return Infinity;
    }
    return cost;
  };
  const best = new Float64Array(N * 4).fill(Infinity), prev = new Int32Array(N * 4).fill(-1), heap = new Heap();
  const gx = [Infinity, -Infinity], gy = [Infinity, -Infinity];
  for (let v = 0; v < N; v++) if (goal[v] >= 0) { const x = xs[v % W], y = ys[(v / W) | 0]; gx[0] = Math.min(gx[0], x); gx[1] = Math.max(gx[1], x); gy[0] = Math.min(gy[0], y); gy[1] = Math.max(gy[1], y); }
  if (gx[0] === Infinity) return null;
  const guess = (v: number) => { const x = xs[v % W], y = ys[(v / W) | 0]; return Math.max(0, gx[0] - x, x - gx[1]) + Math.max(0, gy[0] - y, y - gy[1]); };
  for (const v of starts) for (let d = 0; d < 4; d++) { best[v * 4 + d] = 0; heap.push(v * 4 + d, guess(v)); }
  const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1], startSet = new Set(starts);
  while (heap.items.length) {
    const { k, f } = heap.pop(), v = k >> 2, d = k & 3, g = best[k];
    if (f > g + guess(v) + 1e-6) continue;
    if (goal[v] >= 0) {
      const path: Pt[] = [];
      for (let q = k; q >= 0; q = prev[q]) { const w = q >> 2; path.push({ x: xs[w % W], y: ys[(w / W) | 0] }); }
      const corners = path.reverse().filter((p, i, l) => i === 0 || i === l.length - 1 || !((l[i - 1].x === p.x && p.x === l[i + 1].x) || (l[i - 1].y === p.y && p.y === l[i + 1].y)));
      return { path: corners, to: goal[v], cost: g };
    }
    const i = v % W, j = (v / W) | 0, onWire = mark[v] & 6;
    for (let e = 0; e < 4; e++) {
      if ((e + 2) % 4 === d && !startSet.has(v)) continue;
      // On a foreign wire only straight across it.
      if (onWire && (e !== d || (e % 2 === 0 ? onWire !== 4 : onWire !== 2))) continue;
      const a = i + DX[e], b = j + DY[e];
      if (a < 0 || b < 0 || a >= W || b >= H) continue;
      const w = b * W + a, m = mark[w];
      if ((m & 1 && goal[w] < 0) || (m & 6) === 6 || (m & 6 && (e % 2 === 0 ? (m & 6) !== 4 : (m & 6) !== 2))) continue;
      const p = { x: xs[i], y: ys[j] }, q = { x: xs[a], y: ys[b] }, l = Math.abs(p.x - q.x) + Math.abs(p.y - q.y);
      let c = g + l + (e !== d && !startSet.has(v) ? 26 : 0) + (m & 6 ? 80 : m & 8 ? 14 + l * 0.8 : 0);
      if (slants.length) c += crossSlant(p, q);
      if (c < best[w * 4 + e] - 1e-6) { best[w * 4 + e] = c; prev[w * 4 + e] = k; heap.push(w * 4 + e, c + guess(w)); }
    }
  }
  return null;
}

/** The grid lines worth running a wire on: beside every symbol, wire and pin, and midway between them. */
export function lanes(boxes: Box[], segs: Seg[], points: Pt[]): { xs: number[]; ys: number[] } {
  const axis = (lo: (b: Box) => number, hi: (b: Box) => number, at: (p: Pt) => number) => {
    const base = uniq([...segs.flatMap((s) => [at(s.a), at(s.b)]), ...points.map(at)], boxes.flatMap((b) => [lo(b) - 16, lo(b) - 1, (lo(b) + hi(b)) / 2, hi(b) + 1, hi(b) + 16])), out = base.slice();
    for (let i = 1; i < base.length; i++) if (base[i] - base[i - 1] > 26) out.push(Math.round((base[i] + base[i - 1]) / 2));
    out.push(base[0] - 24, base[0] - 44, base[base.length - 1] + 24, base[base.length - 1] + 44);
    return uniq(base, out);
  };
  return { xs: axis((b) => b.x, (b) => b.x + b.w, (p) => p.x), ys: axis((b) => b.y, (b) => b.y + b.h, (p) => p.y) };
}

/** Collinear pieces of one net joined into the longest straight wires. */
export function straighten(segs: Seg[]): Seg[] {
  const out: Seg[] = [], slant: Seg[] = [];
  const h = new Map<number, [number, number][]>(), v = new Map<number, [number, number][]>();
  const put = (m: Map<number, [number, number][]>, k: number, lo: number, hi: number) => { const key = [...m.keys()].find((q) => Math.abs(q - k) < EPS) ?? k; (m.get(key) ?? m.set(key, []).get(key)!).push([Math.min(lo, hi), Math.max(lo, hi)]); };
  for (const s of segs) {
    const dx = Math.abs(s.a.x - s.b.x), dy = Math.abs(s.a.y - s.b.y);
    if (dx < EPS && dy < EPS) continue;
    if (dy < EPS) put(h, s.a.y, s.a.x, s.b.x); else if (dx < EPS) put(v, s.a.x, s.a.y, s.b.y); else slant.push(s);
  }
  const runs = (list: [number, number][]) => { const r: [number, number][] = []; for (const [a, b] of list.sort((p, q) => p[0] - q[0])) { const l = r[r.length - 1]; if (l && a <= l[1] + EPS) l[1] = Math.max(l[1], b); else r.push([a, b]); } return r; };
  for (const [y, list] of h) for (const [a, b] of runs(list)) out.push({ a: { x: a, y }, b: { x: b, y } });
  for (const [x, list] of v) for (const [a, b] of runs(list)) out.push({ a: { x, y: a }, b: { x, y: b } });
  return [...out, ...slant.map((s) => ({ a: { ...s.a }, b: { ...s.b } }))];
}

/** Cuts straight pieces that end in nothing back to the last place something joins them. `kept` points may be ends. */
export function trimLoose(input: Seg[], kept: Pt[], may: (end: Pt) => boolean = () => true): Seg[] {
  const same = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y) < 0.8, on = (p: Pt, s: Seg) => { const l = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y); return Math.hypot(p.x - s.a.x, p.y - s.a.y) + Math.hypot(p.x - s.b.x, p.y - s.b.y) < l + 0.05 + 0.6 / (l + 1); };
  let segs = input;
  for (let guard = 0; guard < 60; guard++) {
    let hit: { s: Seg; end: Pt; other: Pt } | null = null;
    for (const s of segs) for (const [end, other] of [[s.a, s.b], [s.b, s.a]]) if (!hit && !kept.some((p) => same(p, end)) && raysAt(end, segs).length === 1 && may(end)) hit = { s, end, other };
    if (!hit) break;
    const { s, end, other } = hit, stops = [other, ...kept.filter((p) => on(p, s))];
    for (const q of segs) if (q !== s) {
      for (const p of [q.a, q.b]) if (on(p, s)) stops.push(p);
      const vs = Math.abs(s.a.x - s.b.x) < EPS, vq = Math.abs(q.a.x - q.b.x) < EPS;
      if (vs !== vq) { const p = vs ? { x: s.a.x, y: q.a.y } : { x: q.a.x, y: s.a.y }; if (on(p, s) && on(p, q)) stops.push(p); }
    }
    const stop = stops.filter((p) => !same(p, end)).reduce((a, b) => (Math.hypot(b.x - end.x, b.y - end.y) < Math.hypot(a.x - end.x, a.y - end.y) ? b : a), other);
    segs = segs.filter((q) => q !== s);
    if (!same(stop, other)) segs.push({ a: other, b: stop });
  }
  return segs;
}
