/**
 * Orthogonal connector router. Dijkstra over (grid node, heading) on the grid
 * of obstacle edges, channel centres and lanes beside other connectors.
 * Costs, in order of weight: running through a line that must not be crossed,
 * crossing another connector, bends, then length; small terms keep a route in
 * the middle of its channel and away from parallel lines. Costs are rounded
 * and ties broken by grid index, so equal models give equal routes.
 */
import type { Vec2 } from "../diagram/primitives.js";
import type { Box } from "./geometry.js";

export interface RouteOptions {
  /** Lines the route should cross only when there is no other way (part strokes, wires). */
  hard?: Vec2[][];
  /** Distance to keep from parallel lines (default: the clearance m). */
  lane?: number;
  /** Wider lanes beside some of `others`, by index (a connector whose label sits between the two lines). */
  lanes?: (number | undefined)[];
}

const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });
const EPS = 1e-9;
const DIRS: Vec2[] = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }];

/**
 * Route from `a`, leaving along `dA`, to `b`, whose outward direction is `dB`
 * (the route arrives against it). No corner or run enters a box grown by `m`,
 * except the straight stubs at the two ends. Undefined when there is no way.
 */
export function routeOrthogonal(a: Vec2, dA: Vec2, b: Vec2, dB: Vec2, boxes: Box[], others: Vec2[][], m: number, own: { a?: number; b?: number } = {}, bounds?: Box, opts: RouteOptions = {}): Vec2[] | undefined {
  const obstacles = boxes.map(o => ({ x0: o.x0 - m, y0: o.y0 - m, x1: o.x1 + m, y1: o.y1 + m }));
  // Each stub leaves the grown box of its own part (the box index in `own`, else any box
  // whose edge the point lies on); a point strictly inside another part cannot be routed.
  const stub = (p: Vec2, d: Vec2, ownIdx: number | undefined) => {
    let t = m * 1.05;
    obstacles.forEach((o, k) => {
      if (!(p.x >= o.x0 && p.x <= o.x1 && p.y >= o.y0 && p.y <= o.y1)) return;
      const raw = boxes[k]!, strictlyInside = p.x > raw.x0 + EPS && p.x < raw.x1 - EPS && p.y > raw.y0 + EPS && p.y < raw.y1 - EPS;
      if (strictlyInside && k !== ownIdx) return;
      t = Math.max(t, (d.x > 0 ? o.x1 - p.x : d.x < 0 ? p.x - o.x0 : d.y > 0 ? o.y1 - p.y : p.y - o.y0) + m * 0.05);
    });
    return add(p, mul(d, t));
  };
  const sA = stub(a, dA, own.a), sB = stub(b, dB, own.b);
  const outside = (p: Vec2) => !!bounds && (p.x < bounds.x0 - EPS || p.x > bounds.x1 + EPS || p.y < bounds.y0 - EPS || p.y > bounds.y1 + EPS);
  if (outside(sA) || outside(sB)) return undefined;
  const strictlyIn = (p: Vec2) => obstacles.some(o => p.x > o.x0 + EPS && p.x < o.x1 - EPS && p.y > o.y0 + EPS && p.y < o.y1 - EPS);
  if (strictlyIn(sA) || strictlyIn(sB)) return undefined;

  // --- lines to cross or to stay clear of ---------------------------------------
  const lane = opts.lane ?? m, hardLines = opts.hard ?? [];
  type Seg = { p: Vec2; q: Vec2; hard: boolean; lane: number; x0: number; x1: number; y0: number; y1: number };
  const segs: Seg[] = [];
  for (const [paths, hard] of [[others, false], [hardLines, true]] as const) for (const [n, path] of paths.entries()) for (let k = 1; k < path.length; k++) {
    const p = path[k - 1]!, q = path[k]!;
    segs.push({ p, q, hard, lane: Math.max(lane, (hard ? undefined : opts.lanes?.[n]) ?? 0), x0: Math.min(p.x, q.x), x1: Math.max(p.x, q.x), y0: Math.min(p.y, q.y), y1: Math.max(p.y, q.y) });
  }

  // --- grid -----------------------------------------------------------------------
  const lines = (axis: "x" | "y") => {
    const lo = axis === "x" ? "x0" : "y0", hi = axis === "x" ? "x1" : "y1";
    const base = [sA[axis], sB[axis], ...obstacles.flatMap(o => [o[lo], o[hi]]), ...(bounds ? [bounds[lo], bounds[hi]] : [])].sort((p, q) => p - q);
    const uniq = base.filter((x, k) => k === 0 || x - base[k - 1]! >= EPS);
    const extra = [(sA[axis] + sB[axis]) / 2, ...uniq.slice(1).map((x, k) => (x + uniq[k]!) / 2)];
    // Lanes beside connectors that run along this axis.
    const other = axis === "x" ? "y" : "x";
    for (const s of segs) if (Math.abs(s.p[axis] - s.q[axis]) < EPS && Math.abs(s.p[other] - s.q[other]) > lane) extra.push(s.p[axis] - s.lane, s.p[axis] + s.lane);
    const all = [...uniq, ...extra].filter(x => !bounds || (x >= bounds[lo] - EPS && x <= bounds[hi] + EPS)).sort((p, q) => p - q);
    const out: number[] = [];
    for (const x of all) if (!out.length || x - out[out.length - 1]! >= EPS) out.push(x);
    return out;
  };
  const X = lines("x"), Y = lines("y"), nx = X.length, ny = Y.length;
  const at = (L: number[], v: number) => { let best = 0; for (let k = 1; k < L.length; k++) if (Math.abs(L[k]! - v) < Math.abs(L[best]! - v)) best = k; return best; };

  // --- edge costs --------------------------------------------------------------------
  const span = Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + 10 * m;
  const bend = span + 5 * m, crossing = 2.2 * bend, forbidden = 60 * bend;
  const mid = { x: (sA.x + sB.x) / 2, y: (sA.y + sB.y) / 2 };
  /** Cost of the run from (c, u) to (c, w), u < w, on a vertical (x = c) or horizontal (y = c) grid line; Infinity if blocked. */
  const runCost = (vertical: boolean, c: number, u: number, w: number): number => {
    let clear = Infinity;
    for (let k = 0; k < obstacles.length; k++) {
      const o = obstacles[k]!, raw = boxes[k]!;
      const [c0, c1, r0, r1] = vertical ? [o.x0, o.x1, o.y0, o.y1] : [o.y0, o.y1, o.x0, o.x1];
      if (w <= r0 + EPS || u >= r1 - EPS) continue;
      if (c > c0 + EPS && c < c1 - EPS) return Infinity;
      const [q0, q1] = vertical ? [raw.x0, raw.x1] : [raw.y0, raw.y1];
      clear = Math.min(clear, Math.max(q0 - c, c - q1));
    }
    const length = w - u, middle = vertical ? mid.x : mid.y;
    let cost = length * (1 + 0.15 * Math.max(0, 1 - clear / (3 * m)) + 0.001 * Math.abs(c - middle) / span);
    for (const s of segs) {
      const [sc0, sc1, sr0, sr1] = vertical ? [s.x0, s.x1, s.y0, s.y1] : [s.y0, s.y1, s.x0, s.x1];
      if (c < sc0 - s.lane || c > sc1 + s.lane || w < sr0 - lane || u > sr1 + lane) continue;
      const price = s.hard ? forbidden : crossing;
      if (sc1 - sc0 < EPS) {
        // Parallel: too close beside it, or on top of it.
        // Counted a little past its ends, so two corners do not almost touch.
        const shared = Math.min(w, sr1 + 0.4 * lane) - Math.max(u, sr0 - 0.4 * lane), off = Math.abs(c - sc0);
        if (shared > EPS && off < s.lane - EPS) cost += 6 * shared + (off < lane / 4 ? price * (0.2 + shared / span) : 0);
      } else if (sr1 - sr0 < EPS) {
        // Perpendicular: a crossing, counted once (half-open run). Near a corner of the other line it is not clean.
        if (c < sc0 - EPS || c > sc1 + EPS || !(sr0 > u + EPS && sr0 <= w + EPS)) continue;
        const nearCorner = Math.min(c - sc0, sc1 - c) < 0.9 * lane;
        cost += nearCorner ? Math.max(price, 0.4 * forbidden) : price;
      } else {
        const p = vertical ? { x: c, y: u } : { x: u, y: c }, q = vertical ? { x: c, y: w } : { x: w, y: c };
        if (segCross(p, q, s.p, s.q)) cost += price;
      }
    }
    return cost;
  };
  const V = new Float64Array(nx * ny).fill(-1), H = new Float64Array(nx * ny).fill(-1);
  const quantum = m * 1e-6;
  const edge = (i: number, j: number, vertical: boolean) => { // from (i, j) to the next node up or right
    const store = vertical ? V : H, k = i * ny + j;
    if (store[k]! < 0) store[k] = vertical ? runCost(true, X[i]!, Y[j]!, Y[j + 1]!) : runCost(false, Y[j]!, X[i]!, X[i + 1]!);
    return store[k]!;
  };

  // --- search -------------------------------------------------------------------------
  const dirOf = (d: Vec2) => DIRS.findIndex(e => e.x === Math.sign(d.x) && e.y === Math.sign(d.y));
  const N = nx * ny * 4, cost = new Float64Array(N).fill(Infinity), prev = new Int32Array(N).fill(-1);
  const start = (at(X, sA.x) * ny + at(Y, sA.y)) * 4 + dirOf(dA);
  const goal = (at(X, sB.x) * ny + at(Y, sB.y)) * 4 + dirOf(mul(dB, -1));
  cost[start] = 0;
  const heap: [number, number][] = [[0, start]];
  const less = (p: [number, number], q: [number, number]) => p[0] < q[0] || (p[0] === q[0] && p[1] < q[1]);
  const push = (c: number, k: number) => { heap.push([c, k]); let n = heap.length - 1; while (n > 0) { const pa = (n - 1) >> 1; if (!less(heap[n]!, heap[pa]!)) break; [heap[pa], heap[n]] = [heap[n]!, heap[pa]!]; n = pa; } };
  const pop = () => { const top = heap[0]!, last = heap.pop()!; if (heap.length) { heap[0] = last; let n = 0; for (;;) { const l = 2 * n + 1, r = l + 1; let s = n; if (l < heap.length && less(heap[l]!, heap[s]!)) s = l; if (r < heap.length && less(heap[r]!, heap[s]!)) s = r; if (s === n) break; [heap[s], heap[n]] = [heap[n]!, heap[s]!]; n = s; } } return top; };
  const relax = (from: number, to: number, step: number) => {
    const c = cost[from]! + Math.round(step / quantum);
    if (c < cost[to]! || (c === cost[to]! && prev[to]! >= 0 && from < prev[to]!)) { const better = c < cost[to]!; cost[to] = c; prev[to] = from; if (better) push(c, to); }
  };
  while (heap.length) {
    const [c, k] = pop();
    if (c > cost[k]!) continue;
    if (k === goal) break;
    const d = k % 4, node = (k - d) / 4, j = node % ny, i = (node - j) / ny;
    for (let nd = 0; nd < 4; nd++) if (nd !== d && (nd >> 1) !== (d >> 1)) relax(k, node * 4 + nd, bend);
    const ni = i + DIRS[d]!.x, nj = j + DIRS[d]!.y;
    if (ni < 0 || nj < 0 || ni >= nx || nj >= ny) continue;
    const e = d < 2 ? edge(Math.min(i, ni), j, false) : edge(i, Math.min(j, nj), true);
    if (e !== Infinity) relax(k, (ni * ny + nj) * 4 + d, e);
  }
  if (cost[goal] === Infinity) return undefined;
  const nodes: Vec2[] = [];
  for (let k = goal; k >= 0; k = prev[k]!) { const node = Math.floor(k / 4), j = node % ny; nodes.push({ x: X[(node - j) / ny]!, y: Y[j]! }); }
  nodes.reverse();
  // The stub ends take the exact coordinates of their ports.
  nodes[0] = sA; nodes[nodes.length - 1] = sB;
  return simplify([a, ...nodes, b]);
}

/** Drop repeated and collinear interior points. */
export function simplify(pts: Vec2[]): Vec2[] {
  const out: Vec2[] = [pts[0]!];
  for (let k = 1; k < pts.length - 1; k++) {
    const p0 = out[out.length - 1]!, p1 = pts[k]!, p2 = pts[k + 1]!;
    if (Math.hypot(p1.x - p0.x, p1.y - p0.y) < 1e-12) continue;
    if (Math.abs((p1.x - p0.x) * (p2.y - p1.y) - (p1.y - p0.y) * (p2.x - p1.x)) > 1e-12) out.push(p1);
  }
  out.push(pts[pts.length - 1]!);
  return out;
}

/**
 * Square up a hand-drawn orthogonal path: a corner whose leg misses horizontal
 * or vertical by at most `tol` is moved onto the axis. The ends never move;
 * legs that miss by more are left as drawn.
 */
export function squareUp(path: Vec2[], tol: number): Vec2[] {
  const n = path.length, out = path.map(p => ({ ...p }));
  for (const axis of ["y", "x"] as const) {
    const along = axis === "y" ? "x" : "y";
    // Runs of consecutive legs that should share this coordinate.
    for (let k = 0; k < n - 1;) {
      const flat = (i: number) => { const d = Math.abs(path[i + 1]![axis] - path[i]![axis]); return d <= tol && d < Math.abs(path[i + 1]![along] - path[i]![along]); };
      if (!flat(k)) { k++; continue; }
      let e = k; while (e + 1 < n - 1 && flat(e + 1)) e++;
      const first = k === 0, last = e + 1 === n - 1;
      if (first && last && Math.abs(path[0]![axis] - path[n - 1]![axis]) > EPS) { k = e + 1; continue; } // both ends fixed and different
      const value = first ? path[0]![axis] : last ? path[n - 1]![axis] : path[k]![axis];
      for (let i = k; i <= e + 1; i++) if (Math.abs(out[i]![axis] - value) <= tol && i !== 0 && i !== n - 1) out[i]![axis] = value;
      k = e + 1;
    }
  }
  return out;
}

/** Do the closed segments p-q and r-s meet? */
export function segCross(p: Vec2, q: Vec2, r: Vec2, s: Vec2): boolean {
  const c = (a: Vec2, b: Vec2, d: Vec2) => (b.x - a.x) * (d.y - a.y) - (b.y - a.y) * (d.x - a.x);
  const on = (a: Vec2, b: Vec2, d: Vec2) => Math.min(a.x, b.x) - 1e-12 <= d.x && d.x <= Math.max(a.x, b.x) + 1e-12 && Math.min(a.y, b.y) - 1e-12 <= d.y && d.y <= Math.max(a.y, b.y) + 1e-12;
  const d1 = c(p, q, r), d2 = c(p, q, s), d3 = c(r, s, p), d4 = c(r, s, q);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  const z = 1e-12;
  return (Math.abs(d1) < z && on(p, q, r)) || (Math.abs(d2) < z && on(p, q, s)) || (Math.abs(d3) < z && on(r, s, p)) || (Math.abs(d4) < z && on(r, s, q));
}
