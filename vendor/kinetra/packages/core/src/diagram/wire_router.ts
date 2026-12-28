/**
 * Orthogonal wire routing for placed schematics. Pins joined by wires form
 * nets; each net is grown as one tree by a shortest-path search over the grid
 * lines that pins, corners and symbol edges suggest. Wires of one net share
 * their run instead of being drawn twice, never pass through a symbol, and
 * meet other nets only in clean right-angle crossings. Corners the caller
 * gives are kept.
 */
import type { Box, Pt, Seg } from "./schematic_kit.js";

export interface RouteWire { from: number; to: number; via: Pt[] }
export interface RouteInput {
  pins: Pt[];
  /** The direction a wire should leave each pin in (along the symbol's axis), when there is one. */
  outs: (Pt | null)[];
  /** Pins joined without a wire (both ends of a plain-wire component). */
  joined: [number, number][];
  wires: RouteWire[];
  /** Symbol bodies: no wire may enter one. */
  bodies: Box[];
  /** Leads already drawn from a pin to its symbol: the pin's index and the lead. */
  leads: { pin: number; seg: Seg }[];
  /** Pins with a fixed extra connection drawn elsewhere (an earth symbol's stem). */
  stems: number[];
  /** Where the drawing should stay. */
  area: Box;
}
export interface RouteResult { segments: Seg[]; dots: Pt[] }

const BEND = 26, CROSS = 70, NEAR = 9, HARD = 1e6;
/** Turning straight off a pin, and running a rail away from the level its parts suggest. */
const ACROSS = 60, OFF_RAIL = 1.4;

class Heap {
  private k: number[] = []; private v: number[] = [];
  get size() { return this.k.length; }
  push(key: number, val: number) { let i = this.k.length; this.k.push(key); this.v.push(val); while (i) { const p = (i - 1) >> 1; if (this.k[p]! <= key) break; this.k[i] = this.k[p]!; this.v[i] = this.v[p]!; i = p; } this.k[i] = key; this.v[i] = val; }
  pop(): number { const top = this.v[0]!, key = this.k.pop()!, val = this.v.pop()!, n = this.k.length; if (n) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && this.k[c + 1]! < this.k[c]!) c++; if (this.k[c]! >= key) break; this.k[i] = this.k[c]!; this.v[i] = this.v[c]!; i = c; } this.k[i] = key; this.v[i] = val; } return top; }
}

export function routeWires(given: RouteInput): RouteResult {
  // Coordinates that differ only by rounding error must share a grid line.
  const r9 = (v: number) => Math.round(v * 1e9) / 1e9, snap = (p: Pt): Pt => ({ x: r9(p.x), y: r9(p.y) });
  const input: RouteInput = {
    ...given, pins: given.pins.map(snap), wires: given.wires.map(w => ({ ...w, via: w.via.map(snap) })),
    leads: given.leads.map(l => ({ pin: l.pin, seg: { a: snap(l.seg.a), b: snap(l.seg.b) } })),
  };
  const { pins, bodies, wires } = input;
  // --- nets
  const parent = pins.map((_, i) => i), find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  for (const [a, b] of [...input.joined, ...wires.map(w => [w.from, w.to] as [number, number])]) parent[find(a)] = find(b);
  pins.forEach((p, i) => pins.forEach((q, j) => { if (j > i && Math.hypot(p.x - q.x, p.y - q.y) < 1) parent[find(i)] = find(j); }));
  const net = (i: number) => find(i);

  // --- grid lines: exact ones first (pins, given corners), then lanes beside the symbols
  const lines = (exact: number[], extra: number[]) => {
    const out: number[] = [];
    for (const v of [...exact].sort((a, b) => a - b)) if (!out.length || v - out[out.length - 1]! > 1e-9) out.push(v);
    for (const v of extra) if (out.every(o => Math.abs(o - v) >= NEAR - 1)) out.push(v);
    return out.sort((a, b) => a - b);
  };
  const vias = wires.flatMap(w => w.via), G = 18;
  const mids = (v: number[]) => { const s = [...new Set(v.map(Math.round))].sort((a, b) => a - b); return s.slice(1).flatMap((x, i) => (x - s[i]! > 40 ? [(x + s[i]!) / 2] : [])); };
  const X = lines([...pins, ...vias].map(p => p.x), [...bodies.flatMap(b => [b.x - G, b.x + b.w + G]), ...mids(pins.map(p => p.x)), ...bodies.flatMap(b => [b.x - 2 * G, b.x + b.w + 2 * G])]);
  const Y = lines([...pins, ...vias].map(p => p.y), [...bodies.flatMap(b => [b.y - G, b.y + b.h + G]), ...mids(pins.map(p => p.y)), ...bodies.flatMap(b => [b.y - 2 * G, b.y + b.h + 2 * G])]);
  const nx = X.length, ny = Y.length, id = (i: number, j: number) => j * nx + i;
  const ix = new Map(X.map((v, i) => [v, i])), iy = new Map(Y.map((v, i) => [v, i])), nodeOf = (p: Pt) => id(ix.get(p.x)!, iy.get(p.y)!);
  const enters = (a: Pt, b: Pt, box: Box, d: number) => Math.min(a.x, b.x) < box.x + box.w - d && Math.max(a.x, b.x) > box.x + d && Math.min(a.y, b.y) < box.y + box.h - d && Math.max(a.y, b.y) > box.y + d;
  const at = (n: number): Pt => ({ x: X[n % nx]!, y: Y[Math.floor(n / nx)]! });
  // Fixed cost of each grid edge: its length, more beside a symbol or outside the drawing's area, prohibitive inside one.
  const A = input.area, right = new Float64Array(nx * ny).fill(HARD), down = new Float64Array(nx * ny).fill(HARD);
  const leadBoxes = input.leads.filter(l => Math.hypot(l.seg.a.x - l.seg.b.x, l.seg.a.y - l.seg.b.y) > 1);
  /** The grid nodes each lead covers. */
  const leadNodes = leadBoxes.map(({ pin, seg: s }) => {
    const nodes: number[] = [], x0 = Math.min(s.a.x, s.b.x) - 1, x1 = Math.max(s.a.x, s.b.x) + 1, y0 = Math.min(s.a.y, s.b.y) - 1, y1 = Math.max(s.a.y, s.b.y) + 1;
    for (let j = 0; j < ny; j++) if (Y[j]! >= y0 && Y[j]! <= y1) for (let i = 0; i < nx; i++) if (X[i]! >= x0 && X[i]! <= x1) nodes.push(id(i, j));
    return { pin, nodes };
  });
  const edgeCost = (a: Pt, b: Pt) => {
    const len = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
    let c = len;
    for (const box of bodies) { const thin = Math.min(box.w, box.h) < 3; if (enters(a, b, box, thin ? 0 : 1)) return HARD; if (enters(a, b, box, -NEAR)) c += Math.min(len, 30) * 1.2; }
    if (Math.min(a.x, b.x) < A.x || Math.max(a.x, b.x) > A.x + A.w || Math.min(a.y, b.y) < A.y || Math.max(a.y, b.y) > A.y + A.h) c += len * 3 + 40;
    return c;
  };
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (i + 1 < nx) right[id(i, j)] = edgeCost({ x: X[i]!, y: Y[j]! }, { x: X[i + 1]!, y: Y[j]! });
    if (j + 1 < ny) down[id(i, j)] = edgeCost({ x: X[i]!, y: Y[j]! }, { x: X[i]!, y: Y[j + 1]! });
  }

  type Path = number[];
  interface Net { root: number; pins: number[]; wires: RouteWire[] }
  const roots = [...new Set(wires.map(w => net(w.from)))];
  const nets: Net[] = roots.map(root => ({ root, pins: pins.flatMap((_, i) => (net(i) === root ? [i] : [])), wires: wires.filter(w => net(w.from) === root) }));

  /** What the other nets occupy: per node, which directions run through it and whether they turn or end there. */
  const occupancy = (paths: Map<number, Path[]>, self: number) => {
    const h = new Uint8Array(nx * ny), v = new Uint8Array(nx * ny), stop = new Uint8Array(nx * ny), hEdge = new Uint8Array(nx * ny), vEdge = new Uint8Array(nx * ny);
    pins.forEach((p, i) => { if (net(i) !== self) stop[nodeOf(p)] = 1; });
    for (const l of leadNodes) if (net(l.pin) !== self) for (const n of l.nodes) stop[n] = 1;
    for (const [root, ps] of paths) if (root !== self) for (const p of ps) p.forEach((n, k) => {
      const a = p[k - 1], b = p[k + 1];
      if (a === undefined || b === undefined || (Math.abs(a - n) === 1) !== (Math.abs(b - n) === 1)) stop[n] = 1;
      if (b !== undefined) { const e = Math.min(n, b); if (Math.abs(b - n) === 1) { hEdge[e] = 1; h[n] = h[b] = 1; } else { vEdge[e] = 1; v[n] = v[b] = 1; } }
    });
    return { h, v, stop, hEdge, vEdge };
  };

  /** Cheapest path from any start node to any goal node, if there is one cheaper than `under`. */
  const search = (starts: Set<number>, goals: Set<number>, occ: ReturnType<typeof occupancy>, rails: Set<number>, under = Infinity): { path: Path; cost: number } | undefined => {
    const D = 4, best = new Float64Array(nx * ny * D).fill(Infinity), from = new Int32Array(nx * ny * D).fill(-1), heap = new Heap();
    for (const s of starts) for (let d = 0; d < D; d++) { best[s * D + d] = 0; heap.push(0, s * D + d); }
    const crowd = (n: number, horizontal: boolean) => {
      // Running close alongside another net is hard to read.
      let c = 0;
      const i = n % nx, j = Math.floor(n / nx);
      if (horizontal) { for (const s of [-1, 1]) for (let q = j + s; q >= 0 && q < ny && Math.abs(Y[q]! - Y[j]!) < NEAR; q += s) if (occ.hEdge[id(i, q)]) c += 40; }
      else for (const s of [-1, 1]) for (let q = i + s; q >= 0 && q < nx && Math.abs(X[q]! - X[i]!) < NEAR; q += s) if (occ.vEdge[id(q, j)]) c += 40;
      return c;
    };
    while (heap.size) {
      const st = heap.pop(), n = Math.floor(st / D), d = st % D, g = best[st]!;
      if (g >= under) return undefined;
      if (goals.has(n)) {
        const path = [n]; let s = st;
        while (from[s]! >= 0) { s = from[s]!; path.push(Math.floor(s / D)); }
        return { path: path.reverse(), cost: g };
      }
      const i = n % nx, j = Math.floor(n / nx);
      for (let e = 0; e < D; e++) {
        if (e === (d + 2) % 4 && from[st]! >= 0) continue;
        const horizontal = e === 0 || e === 2, m = e === 0 ? (i + 1 < nx ? n + 1 : -1) : e === 2 ? (i > 0 ? n - 1 : -1) : e === 1 ? (j + 1 < ny ? n + nx : -1) : (j > 0 ? n - nx : -1), edge = Math.min(n, m);
        if (m < 0) continue;
        const w = horizontal ? right[edge]! : down[edge]!;
        if (w >= HARD || (horizontal ? occ.hEdge[edge] : occ.vEdge[edge]) || occ.stop[m]) continue;
        const turn = from[st]! >= 0 && e !== d;
        // No turning on another net's wire.
        if (turn && (occ.h[n] || occ.v[n])) continue;
        if ((horizontal ? occ.v[m] : occ.h[m]) && goals.has(m)) continue;
        // Leave and reach a pin along its symbol, not across it.
        const across = (axisOf.has(n) && horizontal !== axisOf.get(n) ? ACROSS : 0) + (axisOf.has(m) && horizontal !== axisOf.get(m) ? ACROSS : 0);
        const off = horizontal && rails.size && !rails.has(j) ? Math.abs(X[m % nx]! - X[i]!) * OFF_RAIL : 0;
        const t = m * D + e, plain = g + w + across + off + (turn ? BEND : 0) + ((horizontal ? occ.v[m] : occ.h[m]) ? CROSS : 0);
        if (plain >= best[t]!) continue;
        const c = plain + crowd(edge, horizontal);
        if (c < best[t]! - 1e-9) { best[t] = c; from[t] = st; heap.push(c, t); }
      }
    }
    return undefined;
  };

  // Pins that have an axis: whether it is horizontal.
  const axisOf = new Map<number, boolean>();
  pins.forEach((p, i) => { const o = input.outs[i]; if (o) axisOf.set(nodeOf(p), Math.abs(o.x) > Math.abs(o.y)); });
  /** The levels a net's horizontal runs belong on: its earth, else its horizontal parts. */
  const railsOf = (nt: Net) => {
    const earth = nt.pins.filter(i => input.stems.includes(i)), flat = nt.pins.filter(i => input.outs[i] && Math.abs(input.outs[i]!.x) > Math.abs(input.outs[i]!.y));
    return new Set((earth.length ? earth : flat).map(i => iy.get(pins[i]!.y)!));
  };

  // A net's route depends only on where the others lie, and most orders end in the same few arrangements.
  const known = new Map<string, { paths: Path[]; cost: number }>();
  const routeNet = (nt: Net, paths: Map<number, Path[]>): { paths: Path[]; cost: number } => {
    const key = nt.root + ":" + nets.map(o => (o === nt ? "" : (paths.get(o.root) ?? []).join("|"))).join("/");
    let r = known.get(key);
    if (!r) known.set(key, r = routeAgainst(nt, paths));
    return r;
  };
  const routeAgainst = (nt: Net, paths: Map<number, Path[]>): { paths: Path[]; cost: number } => {
    const occ = occupancy(paths, nt.root), rails = railsOf(nt), none = new Set<number>(), out: Path[] = [];
    let cost = 0;
    // Connected groups of this net's pins and the nodes drawn so far.
    let groups = nt.pins.map(p => ({ pins: new Set([p]), nodes: new Set([nodeOf(pins[p]!)]) }));
    const merge = (a: typeof groups[number], b: typeof groups[number]) => { if (a === b) return; for (const p of b.pins) a.pins.add(p); for (const n of b.nodes) a.nodes.add(n); groups = groups.filter(g => g !== b); };
    const groupOf = (p: number) => groups.find(g => g.pins.has(p))!;
    for (const [a, b] of input.joined) if (nt.pins.includes(a)) merge(groupOf(a), groupOf(b));
    for (const p of nt.pins) for (const q of nt.pins) if (p < q && nodeOf(pins[p]!) === nodeOf(pins[q]!)) merge(groupOf(p), groupOf(q));
    const lay = (path: Path, g: typeof groups[number]) => { out.push(path); for (const n of path) g.nodes.add(n); };
    // Wires with given corners run through them.
    for (const w of nt.wires) if (w.via.length) {
      const stops = [pins[w.from]!, ...w.via, pins[w.to]!].map(nodeOf);
      for (let k = 1; k < stops.length; k++) {
        const r = stops[k] === stops[k - 1] ? undefined : search(new Set([stops[k - 1]!]), new Set([stops[k]!]), occ, none);
        if (r) { lay(r.path, groupOf(w.from)); cost += r.cost; }
      }
      merge(groupOf(w.from), groupOf(w.to));
    }
    // The rest of the net is one tree: join the two cheapest groups until one is left.
    while (groups.length > 1) {
      let best: { r: { path: Path; cost: number }; a: number; b: number } | undefined;
      for (let a = 0; a < groups.length; a++) {
        const others = new Set(groups.filter((_, k) => k !== a).flatMap(g => [...g.nodes]));
        const r = search(groups[a]!.nodes, others, occ, rails, best ? best.r.cost - 1e-9 : Infinity);
        if (r && (!best || r.cost < best.r.cost - 1e-9)) best = { r, a, b: groups.findIndex((g, k) => k !== a && g.nodes.has(r.path[r.path.length - 1]!)) };
      }
      if (!best) {
        // Boxed in completely: fall back to a direct corner so that the connection is still shown.
        const [g, o] = [groups[0]!, groups[1]!], p = at([...g.nodes][0]!), q = at([...o.nodes][0]!), corner = id(ix.get(q.x)!, iy.get(p.y)!);
        const walk = (s: number, t: number) => { const step = s % nx === t % nx ? Math.sign(t - s) * nx : Math.sign(t - s), r = [s]; while (r[r.length - 1] !== t) r.push(r[r.length - 1]! + step); return r; };
        lay([...walk(nodeOf(p), corner), ...walk(corner, nodeOf(q)).slice(1)], g); merge(g, o); cost += HARD;
        continue;
      }
      const a = groups[best.a]!, b = groups[best.b]!;
      lay(best.r.path, a); merge(a, b); cost += best.r.cost;
    }
    return { paths: out, cost };
  };

  // Several orders, then each net is taken out and rerouted against the others.
  const span = (nt: Net) => { const p = nt.pins.map(i => pins[i]!); return Math.max(...p.map(q => q.x)) - Math.min(...p.map(q => q.x)) + Math.max(...p.map(q => q.y)) - Math.min(...p.map(q => q.y)); };
  const byGiven = [...nets].sort((a, b) => Number(b.wires.some(w => w.via.length)) - Number(a.wires.some(w => w.via.length)));
  const orders = [byGiven, [...nets].sort((a, b) => span(a) - span(b)), [...nets].sort((a, b) => span(b) - span(a)), [...nets].reverse()];
  if (nets.length <= 8) for (let k = 1; k < nets.length; k++) orders.push([...nets.slice(k), ...nets.slice(0, k)]);
  let result = new Map<number, Path[]>(), score = Infinity;
  // Large figures get fewer attempts, so that routing stays quick.
  const work = nx * ny * nets.length, tries = work > 6e5 ? 1 : work > 1.5e5 ? 2 : orders.length, rounds = work > 6e5 ? 0 : work > 1.5e5 ? 1 : 2;
  for (const order of orders.slice(0, tries)) {
    const paths = new Map<number, Path[]>(), costs = new Map<number, number>();
    for (const nt of order) { const r = routeNet(nt, paths); paths.set(nt.root, r.paths); costs.set(nt.root, r.cost); }
    for (let round = 0; round < rounds; round++) for (const nt of order) { const r = routeNet(nt, paths); paths.set(nt.root, r.paths); costs.set(nt.root, r.cost); }
    const total = [...costs.values()].reduce((a, b) => a + b, 0);
    if (total < score - 1e-6) { score = total; result = paths; }
  }

  // --- from grid paths and leads to wires: each stretch once, no spurs, a dot where three or more meet
  const segments: Seg[] = [], dots: Pt[] = [];
  const done = new Set<number>();
  for (const root of [...roots, ...input.leads.map(l => net(l.pin))]) {
    if (done.has(root)) continue;
    done.add(root);
    const key = (p: Pt) => `${p.x},${p.y}`, pts = new Map<string, Pt>(), link = new Map<string, Set<string>>();
    const edge = (a: Pt, b: Pt) => { const ka = key(a), kb = key(b); if (ka === kb) return; pts.set(ka, a); pts.set(kb, b); (link.get(ka) ?? link.set(ka, new Set()).get(ka)!).add(kb); (link.get(kb) ?? link.set(kb, new Set()).get(kb)!).add(ka); };
    const keep = new Set<string>(), extra = new Map<string, number>(), branch = (p: Pt) => extra.set(key(p), (extra.get(key(p)) ?? 0) + 1);
    const runs: Seg[] = (result.get(root) ?? []).flatMap(p => p.slice(1).map((n, k) => ({ a: at(p[k]!), b: at(n) })));
    for (const l of input.leads) if (net(l.pin) === root) { runs.push(l.seg); keep.add(key(l.seg.b)); keep.add(key(l.seg.a)); }
    pins.forEach((p, i) => { if (net(i) === root) keep.add(key(p)); });
    for (const i of input.stems) if (net(i) === root) branch(pins[i]!);
    // A symbol that starts right at its pin, with no lead, is a branch there too.
    for (const l of input.leads) if (net(l.pin) === root && key(l.seg.a) === key(l.seg.b)) branch(l.seg.a);
    // Split every run at the points of the others that lie on it, so shared stretches coincide.
    const ends = [...new Map(runs.flatMap(r => [r.a, r.b]).map(p => [key(p), p])).values()];
    for (const r of runs) {
      const v = r.a.x === r.b.x, h = r.a.y === r.b.y;
      if (!v && !h) { edge(r.a, r.b); continue; }
      const on = ends.filter(p => (v ? p.x === r.a.x && p.y >= Math.min(r.a.y, r.b.y) && p.y <= Math.max(r.a.y, r.b.y) : p.y === r.a.y && p.x >= Math.min(r.a.x, r.b.x) && p.x <= Math.max(r.a.x, r.b.x))).sort((p, q) => (v ? p.y - q.y : p.x - q.x));
      for (let k = 1; k < on.length; k++) edge(on[k - 1]!, on[k]!);
    }
    for (let more = true; more;) { more = false; for (const [k, l] of link) if (l.size === 1 && !keep.has(k)) { const o = [...l][0]!; link.get(o)!.delete(k); link.delete(k); more = true; } else if (l.size === 0) link.delete(k); }
    for (const [k, l] of link) if (l.size + (extra.get(k) ?? 0) >= 3) dots.push(pts.get(k)!);
    // Straight runs as single wires.
    const dir = (a: string, b: string) => { const p = pts.get(a)!, q = pts.get(b)!, l = Math.hypot(q.x - p.x, q.y - p.y); return { x: (q.x - p.x) / l, y: (q.y - p.y) / l }; };
    const seen = new Set<string>();
    for (const [k, l] of link) for (const o of l) {
      if (seen.has(k + "|" + o)) continue;
      const u = dir(k, o);
      const ahead = (p: string) => [...(link.get(p) ?? [])].find(q => { const w = dir(p, q); return w.x * u.x + w.y * u.y > 1 - 1e-9; });
      const behind = [...l].some(q => { const w = dir(k, q); return w.x * u.x + w.y * u.y < -1 + 1e-9; });
      if (behind) continue;
      let p = k, q: string | undefined = o;
      while (q !== undefined) { seen.add(p + "|" + q); seen.add(q + "|" + p); p = q; q = ahead(p); }
      segments.push({ a: { ...pts.get(k)! }, b: { ...pts.get(p)! } });
    }
  }
  return { segments, dots };
}
