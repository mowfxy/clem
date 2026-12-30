/**
 * 3D graphs: the box a graph stands in, sampling a surface, and drawing it as a
 * solid. A surface is lit, coloured by height and covered by a fine mesh; lines
 * and points that pass behind it are dashed, the way a textbook draws them.
 *
 * This file imports nothing. A live viewer uses the same box, colours and samples
 * as the still drawing (`stillGraph`), so a graph looks the same turned on screen
 * and printed on paper. Coordinates are data units unless "world" is said.
 */

export type GraphVec = [number, number, number];
export type GraphBounds = { x: [number, number]; y: [number, number]; z: [number, number] };
/** Where the graph is seen from, in degrees: azimuth turns round the z axis, elevation looks down on the floor. */
export type GraphCamera = { azimuth: number; elevation: number; zoom: number };
export type GraphPoint = [number, number];
export type GraphStyle = { stroke?: string; fill?: string; width?: number; dash?: number[]; alpha?: number };
export type GraphTextStyle = { size?: number; color?: string; align?: 'start' | 'middle' | 'end'; weight?: number; alpha?: number };
/** What a drawing is written with. `ink` is the colour the pen really draws a colour in, for drawings that shade it;
 *  `coarse` marks a thumbnail, drawn with fewer pieces. */
export interface GraphPen {
  readonly w: number;
  readonly h: number;
  coarse?: boolean;
  ink?(color: string): string;
  path(points: GraphPoint[], style: GraphStyle, closed?: boolean): void;
  circle(x: number, y: number, r: number, style: GraphStyle): void;
  text(x: number, y: number, value: string, style?: GraphTextStyle): void;
}
/** A surface as a grid of points (x, y, z in turn, row by row); a point where it has no value is NaN. `wire` asks for a
 *  stronger mesh, `clip` ends the surface at the z range, `colormap` colours it by height instead of by `color`. */
export type SurfaceMesh = { rows: number; cols: number; pos: Float32Array; color: string; opacity: number; dim: number; colormap: boolean; wire: boolean; clip: boolean };

/** Height colours, low to high. Lightness only ever rises, so height still reads in greyscale and to colour-blind eyes. */
export const heightRamp = ['#3b3f9e', '#3a6fc4', '#2f9dbd', '#5cc2a0', '#a9d77f', '#f3d768'] as const;

type RGB = [number, number, number];
const rgb = (hex: string): RGB => { const h = hex.length === 4 ? [...hex.slice(1)].map(c => c + c).join('') : hex.slice(1), v = parseInt(h, 16); return [v >> 16 & 255, v >> 8 & 255, v & 255]; };
const hex = (c: RGB) => '#' + c.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
const mix = (a: RGB, b: RGB, f: number): RGB => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
/** A colour meant for thin lines on paper, brightened (same hue and strength) so a whole surface of it is not a dark slab. */
const lift = (c: RGB): RGB => {
  const hi = Math.max(...c), lo = Math.min(...c), light = (hi + lo) / 510, to = 0.56;
  if (light >= to) return c;
  const span = (hi - lo) / 255, strength = span / (1 - Math.abs(2 * light - 1) || 1), next = Math.min(1, strength) * (1 - Math.abs(2 * to - 1)), base = to - next / 2;
  return c.map(v => (base + (hi === lo ? 0 : (v - lo) / (hi - lo)) * next) * 255) as RGB;
};
const rampRgb = heightRamp.map(rgb);
const heat = (f: number): RGB => { const x = Math.max(0, Math.min(0.9999, f)) * (rampRgb.length - 1), i = Math.floor(x); return mix(rampRgb[i], rampRgb[i + 1], x - i); };

/** Round numbers across a range, about `want` of them. */
export function roundTicks(lo: number, hi: number, want = 4) {
  const raw = (hi - lo) / want, mag = 10 ** Math.floor(Math.log10(raw)), f = raw / mag, step = (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * mag, out: number[] = [];
  // Counted, not accumulated: far from zero the step can be below the numbers' precision.
  const first = Math.ceil(lo / step - 1e-6);
  for (let i = 0; i < 20 && (first + i) * step <= hi + step * 1e-6; i++) out.push(+((first + i) * step).toPrecision(12));
  return out;
}

/** A height or position as short text. */
export const heightLabel = (v: number) => { const a = Math.abs(v); return a >= 1e4 || (a > 0 && a < 1e-2) ? v.toExponential(1) : String(+v.toFixed(a < 10 ? 2 : 1)); };

/** Data coordinates to a z-up world about ten units wide. `equal` keeps one scale on all three axes. */
export function graphFrame(b: GraphBounds, equal: boolean) {
  const span = [b.x[1] - b.x[0], b.y[1] - b.y[0], b.z[1] - b.z[0]].map(s => s || 1), mid = [(b.x[0] + b.x[1]) / 2, (b.y[0] + b.y[1]) / 2, (b.z[0] + b.z[1]) / 2];
  const big = Math.max(...span), scale: GraphVec = equal ? [10 / big, 10 / big, 10 / big] : [10 / span[0], 10 / span[1], 7 / span[2]];
  return { scale, toWorld: (p: GraphVec): GraphVec => [(p[0] - mid[0]) * scale[0], (p[1] - mid[1]) * scale[1], (p[2] - mid[2]) * scale[2]], half: [span[0] * scale[0] / 2, span[1] * scale[1] / 2, span[2] * scale[2] / 2] as GraphVec };
}

/** Where the camera starts, in the z-up world, `distance` from the centre. */
export function graphEye(camera: GraphCamera, distance: number): GraphVec {
  const az = camera.azimuth * Math.PI / 180, el = camera.elevation * Math.PI / 180;
  return [distance * Math.cos(el) * Math.sin(az), -distance * Math.cos(el) * Math.cos(az), distance * Math.sin(el)];
}

export type AxisMark = { p: GraphVec; out: GraphVec; text: string; kind: 'tick' | 'name' };
/** The box around a graph, in the z-up world, seen from `eye`: a gridded floor and the two walls behind the graph,
 *  numbers at round values and a name along each axis. Walls and numbers change sides with the eye, so neither ever
 *  stands in front of the graph. `key` changes only when the box has to be redrawn. */
export function axisBox(b: GraphBounds, equal: boolean, eye: GraphVec, labels: { x?: string; y?: string; z?: string }) {
  const { half: [hx, hy, hz], toWorld } = graphFrame(b, equal);
  const wx = eye[0] > 0 ? -hx : hx, wy = eye[1] > 0 ? -hy : hy;
  const len = Math.hypot(eye[0], eye[1]) || 1, left: GraphVec = [eye[1] / len, -eye[0] / len, 0];
  // The upright axis stands on whichever side corner is further left on screen.
  const corner: [number, number] = wx * left[0] - wy * left[1] > -wx * left[0] + wy * left[1] ? [wx, -wy] : [-wx, wy];
  const key = `${Math.sign(wx)}${Math.sign(wy)}${corner[0] === wx}`;
  const build = () => {
    const grid: [GraphVec, GraphVec][] = [], edges: [GraphVec, GraphVec][] = [], marks: AxisMark[] = [];
    const mid: GraphVec = [(b.x[0] + b.x[1]) / 2, (b.y[0] + b.y[1]) / 2, (b.z[0] + b.z[1]) / 2];
    const sx = Math.sign(wx), sy = Math.sign(wy);
    for (const t of roundTicks(b.x[0], b.x[1])) { const x = toWorld([t, mid[1], mid[2]])[0]; grid.push([[x, -hy, -hz], [x, hy, -hz]], [[x, wy, -hz], [x, wy, hz]]); marks.push({ p: [x, -wy, -hz], out: [0, -sy, 0], text: heightLabel(t), kind: 'tick' }); }
    for (const t of roundTicks(b.y[0], b.y[1])) { const y = toWorld([mid[0], t, mid[2]])[1]; grid.push([[-hx, y, -hz], [hx, y, -hz]], [[wx, y, -hz], [wx, y, hz]]); marks.push({ p: [-wx, y, -hz], out: [-sx, 0, 0], text: heightLabel(t), kind: 'tick' }); }
    // The lowest height is written a little up, clear of the first number along the floor.
    for (const t of roundTicks(b.z[0], b.z[1])) { const z = toWorld([mid[0], mid[1], t])[2]; grid.push([[-hx, wy, z], [hx, wy, z]], [[wx, -hy, z], [wx, hy, z]]); marks.push({ p: [corner[0], corner[1], Math.max(z, -hz + 0.45)], out: left, text: heightLabel(t), kind: 'tick' }); }
    edges.push([[-hx, -wy, -hz], [hx, -wy, -hz]], [[-wx, -hy, -hz], [-wx, hy, -hz]], [[corner[0], corner[1], -hz], [corner[0], corner[1], hz]]);
    marks.push({ p: [0, -wy, -hz], out: [0, -sy, 0], text: labels.x || 'x', kind: 'name' }, { p: [-wx, 0, -hz], out: [-sx, 0, 0], text: labels.y || 'y', kind: 'name' }, { p: [corner[0], corner[1], 0], out: left, text: labels.z || 'z', kind: 'name' });
    return { grid, edges, marks };
  };
  return { key, build };
}

/** Samples z = f(x, y) on an n × n grid. Where the surface stops existing (the rim of √(1 − x² − y²)), grid points just
 *  outside move onto the rim, so it ends in a smooth edge instead of steps. A pole keeps its infinite height. */
export function sampleSurface(f: (x: number, y: number) => number, [x0, x1]: [number, number], [y0, y1]: [number, number], n: number) {
  const pos = new Float32Array((n + 1) * (n + 1) * 3);
  for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
    const x = x0 + (x1 - x0) * j / n, y = y0 + (y1 - y0) * i / n, k = (i * (n + 1) + j) * 3;
    pos[k] = x; pos[k + 1] = y; pos[k + 2] = f(x, y);
  }
  const rim: [number, number, number, number][] = [];
  for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
    const k = (i * (n + 1) + j) * 3;
    if (!Number.isNaN(pos[k + 2])) continue;
    for (const [di, dj] of [[0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
      const q = ((i + di) * (n + 1) + j + dj) * 3;
      if (i + di < 0 || i + di > n || j + dj < 0 || j + dj > n || !Number.isFinite(pos[q + 2])) continue;
      let x = pos[q]!, y = pos[q + 1]!, z = pos[q + 2]!, ox = pos[k]!, oy = pos[k + 1]!;
      for (let m = 0; m < 14; m++) { const mx = (x + ox) / 2, my = (y + oy) / 2, mz = f(mx, my); if (Number.isFinite(mz)) { x = mx; y = my; z = mz; } else { ox = mx; oy = my; } }
      rim.push([k, x, y, z]); break;
    }
  }
  // A height that ran far past all the others while closing in is a pole, not a rim.
  let lo = Infinity, hi = -Infinity;
  for (let k = 2; k < pos.length; k += 3) if (Number.isFinite(pos[k])) { lo = Math.min(lo, pos[k]!); hi = Math.max(hi, pos[k]!); }
  const far = (hi - lo || Math.abs(hi) || 1) * 2;
  for (const [k, x, y, z] of rim) { pos[k] = x; pos[k + 1] = y; pos[k + 2] = z > hi + far ? Infinity : z < lo - far ? -Infinity : z; }
  return pos;
}

/** The heights a surface needs room for. One with a pole (1/x) runs off to infinity: its middle heights, not the spike. */
export function surfaceHeights(pos: Float32Array): [number, number] | undefined {
  const zs = pos.filter((_, i) => i % 3 === 2), fine = zs.filter(Number.isFinite).sort();
  if (!fine.length) return undefined;
  const pole = zs.some(z => z === Infinity || z === -Infinity), at = (f: number) => fine[Math.min(fine.length - 1, Math.floor(fine.length * f))]!;
  return pole ? [at(0.05), at(0.95)] : [fine[0]!, fine[fine.length - 1]!];
}

/** A corner of a surface cell on the page: x, y, distance from the eye, and its height in data units. */
type Spot = [number, number, number, number];
/** The part of a cell between two heights, so a surface that leaves its box ends in a clean edge along it. */
function between(cell: Spot[], lo: number, hi: number) {
  let pts = cell;
  for (const [limit, sign] of [[lo, 1], [hi, -1]] as const) {
    if (pts.every(p => (p[3] - limit) * sign >= 0)) continue;
    const out: Spot[] = [];
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % pts.length], a = (p[3] - limit) * sign, c = (q[3] - limit) * sign;
      if (a >= 0) out.push(p);
      if ((a >= 0) !== (c >= 0)) { const f = a / (a - c); out.push([0, 1, 2, 3].map(k => p[k] + (q[k] - p[k]) * f) as Spot); }
    });
    pts = out;
  }
  return pts;
}

/** The nearest surface at every spot of the page, at half resolution, so lines and points know when they are behind one. */
class DepthMap {
  private readonly w: number;
  private readonly h: number;
  private readonly near: Float32Array;
  constructor(w: number, h: number) { this.w = Math.ceil(w / 2); this.h = Math.ceil(h / 2); this.near = new Float32Array(this.w * this.h).fill(Infinity); }
  private triangle(a: Spot, b: Spot, c: Spot) {
    const [ax, ay, bx, by, cx, cy] = [a[0] / 2, a[1] / 2, b[0] / 2, b[1] / 2, c[0] / 2, c[1] / 2], area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (Math.abs(area) < 1e-6) return;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(this.w - 1, Math.ceil(Math.max(ax, bx, cx))), y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(this.h - 1, Math.ceil(Math.max(ay, by, cy)));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const u = ((bx - x) * (cy - y) - (cx - x) * (by - y)) / area, v = ((cx - x) * (ay - y) - (ax - x) * (cy - y)) / area, w = 1 - u - v;
      if (u < -1e-3 || v < -1e-3 || w < -1e-3) continue;
      const d = u * a[2] + v * b[2] + w * c[2], i = y * this.w + x;
      if (d < this.near[i]) this.near[i] = d;
    }
  }
  add(cell: Spot[]) { for (let i = 1; i < cell.length - 1; i++) this.triangle(cell[0], cell[i], cell[i + 1]); }
  /** Whether a surface stands in front of a spot by more than `slack`, tested around it so edges do not flicker. */
  hides(x: number, y: number, depth: number, slack: number) {
    const cx = Math.round(x / 2), cy = Math.round(y / 2);
    for (let j = cy - 1; j <= cy + 1; j++) for (let i = cx - 1; i <= cx + 1; i++) if (i < 0 || j < 0 || i >= this.w || j >= this.h || this.near[j * this.w + i] >= depth - slack) return false;
    return true;
  }
}

export type GraphView = { bounds: GraphBounds; equal: boolean; axes: boolean; labels: { x?: string; y?: string; z?: string }; camera: GraphCamera; meshes: SurfaceMesh[]; palette: { grid: string; axis: string; soft: string; bg: string } };
/** One thing to paint; farther things (larger depth) go first. */
export type GraphItem = { depth: number; draw(): void };

/** Draws the box of a 3D graph and prepares its surfaces. The caller adds its own things to `items`, paints them with
 *  `paintItems`, and uses `stroke` for lines and `hidden` for points, both of which know what a surface hides. */
export function stillGraph(pen: GraphPen, view: GraphView) {
  const { bounds: b, meshes } = view, frame = graphFrame(b, view.equal), [hx, hy, hz] = frame.half;
  const eye = graphEye(view.camera, 1), az = view.camera.azimuth * Math.PI / 180, el = view.camera.elevation * Math.PI / 180;
  const right: GraphVec = [Math.cos(az), Math.sin(az), 0], up: GraphVec = [-Math.sin(az) * Math.sin(el), Math.cos(az) * Math.sin(el), Math.cos(el)];
  const dot = (p: GraphVec, q: GraphVec) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  const ext = Math.hypot(hx, hy, hz) || 1;
  let s = Math.min(pen.w, pen.h) * 0.46 / ext * view.camera.zoom, cx = pen.w / 2, cy = pen.h / 2 + 8;
  if (view.axes) {
    // The box is centred and fills the page, with room round it for its numbers and names.
    const w = 2 * (hx * Math.abs(right[0]) + hy * Math.abs(right[1])), h = 2 * (hx * Math.abs(up[0]) + hy * Math.abs(up[1]) + hz * Math.abs(up[2]));
    s = Math.min((pen.w - 150) / w, (pen.h - 88) / h) * Math.min(1, view.camera.zoom); cx = pen.w / 2 + 12; cy = pen.h / 2 - 8;
  }
  const place = (w: GraphVec): [number, number, number] => [cx + dot(w, right) * s, cy - dot(w, up) * s, -dot(w, eye)];
  const project = (p: GraphVec) => place(frame.toWorld(p));
  const inked = (c: string) => rgb(pen.ink?.(c) ?? c);

  const taken: [number, number][] = [];
  if (view.axes) {
    const box = axisBox(b, view.equal, eye, view.labels).build(), at = (p: GraphVec): GraphPoint => { const q = place(p); return [q[0], q[1]]; };
    for (const [p, q] of box.grid) pen.path([at(p), at(q)], { stroke: view.palette.grid, width: 0.9 });
    for (const [p, q] of box.edges) pen.path([at(p), at(q)], { stroke: view.palette.axis, width: 1.3 });
    for (const m of box.marks) {
      const q = at(m.p), ox = dot(m.out, right), oy = -dot(m.out, up), l = Math.hypot(ox, oy) || 1, far = m.kind === 'tick' ? 15 : m.out[0] === 0 || m.out[1] === 0 ? 36 : 44;
      taken.push([q[0] + ox / l * far, q[1] + oy / l * far]);
      pen.text(q[0] + ox / l * far, q[1] + oy / l * far + 4, m.text, m.kind === 'tick' ? { size: 11.5, color: view.palette.soft, align: 'middle' } : { size: 14, color: view.palette.soft, align: 'middle', weight: 600 });
    }
  }

  // Light over the viewer's left shoulder, as in the live view.
  const light = ((v: GraphVec): GraphVec => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l]; })([0, 1, 2].map(i => eye[i] * 0.55 + up[i] * 0.75 - right[i] * 0.4) as GraphVec);
  const paper = inked(view.palette.bg), white: RGB = [255, 255, 255], black: RGB = [16, 20, 44];
  const items: GraphItem[] = [], solid = new DepthMap(pen.w, pen.h), slack = ext * 0.02;
  const cells: { spots: Spot[]; depth: number; draw(): void; covers: boolean }[] = [];
  for (const p of meshes) {
    const jump = pen.coarse ? 2 : 1, zlo = p.clip ? b.z[0] : -Infinity, zhi = p.clip ? b.z[1] : Infinity;
    const spots: Spot[] = [], worlds: GraphVec[] = [];
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < p.pos.length; i += 3) { const d: GraphVec = [p.pos[i], p.pos[i + 1], p.pos[i + 2]], w = frame.toWorld(d), q = place(w); worlds.push(w); spots.push([q[0], q[1], q[2], d[2]]); if (Number.isFinite(d[2])) { lo = Math.min(lo, Math.max(zlo, d[2])); hi = Math.max(hi, Math.min(zhi, d[2])); } }
    const every = Math.max(jump, Math.round((p.rows - 1) / (p.wire ? 20 : 12) / jump) * jump), plain = lift(inked(p.color)), clear = p.opacity < 0.6;
    for (let i = 0; i + jump < p.rows; i += jump) for (let j = 0; j + jump < p.cols; j += jump) {
      const ids = [i * p.cols + j, i * p.cols + j + jump, (i + jump) * p.cols + j + jump, (i + jump) * p.cols + j], raw = ids.map(k => spots[k]);
      if (!raw.every(q => Number.isFinite(q[0]) && Number.isFinite(q[1]) && Number.isFinite(q[2]))) continue;
      const cell = between(raw, zlo, zhi);
      if (cell.length < 3) continue;
      const [a, c, d, e] = ids.map(k => worlds[k]), u: GraphVec = [d[0] - a[0], d[1] - a[1], d[2] - a[2]], v: GraphVec = [e[0] - c[0], e[1] - c[1], e[2] - c[2]];
      let n: GraphVec = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const l = Math.hypot(...n) || 1; n = [n[0] / l, n[1] / l, n[2] / l]; if (dot(n, eye) < 0) n = [-n[0], -n[1], -n[2]];
      const glow = Math.max(0, dot(n, light)), shine = Math.max(0, 2 * dot(n, light) * dot(n, eye) - dot(light, eye)) ** 24;
      const colour = (part: Spot[]) => {
        const height = part.reduce((sum, q) => sum + q[3], 0) / part.length, base = p.colormap ? heat((height - lo) / (hi - lo || 1)) : plain;
        const lit = mix(mix(black, base, Math.min(1, 0.66 + 0.42 * glow)), white, 0.05 + 0.14 * shine);
        return clear ? lit : mix(paper, lit, p.dim);
      };
      // A steep cell spans many height colours, so it is cut into level bands of them.
      const zs = cell.map(q => q[3]), z0 = Math.min(...zs), z1 = Math.max(...zs), bands = p.colormap ? Math.max(1, Math.min(24, Math.floor((z1 - z0) / (hi - lo || 1) * 20))) : 1;
      const parts = bands === 1 ? [cell] : Array.from({ length: bands }, (_, k) => between(cell, z0 + (z1 - z0) * k / bands, z0 + (z1 - z0) * (k + 1) / bands)).filter(q => q.length > 2);
      const fills = parts.map(q => ({ at: q.map(r => [r[0], r[1]] as GraphPoint), fill: hex(colour(q)) })), shade = colour(cell), line = hex(mix(shade, black, p.wire ? 0.42 : 0.24)), depth = cell.reduce((sum, q) => sum + q[2], 0) / cell.length;
      // Each cell draws the mesh lines along its own sides, so nearer cells cover farther lines.
      const sides = [i % every === 0 && [0, 1], (j + jump) % every === 0 && [1, 2], (i + jump) % every === 0 && [2, 3], j % every === 0 && [3, 0]].filter((x): x is number[] => !!x);
      cells.push({ spots: cell, depth, covers: !clear, draw: () => {
        for (const { at, fill } of fills) pen.path(at, clear ? { fill, alpha: p.opacity * p.dim } : { fill, stroke: fill, width: 0.8 }, true);
        if (cell === raw && sides.length === 2 && sides[0][1] === sides[1][0]) pen.path([sides[0][0], sides[0][1], sides[1][1]].map(k => [raw[k][0], raw[k][1]] as GraphPoint), { stroke: line, width: p.wire ? 0.9 : 0.7, alpha: clear ? p.dim : undefined });
        else for (const [f, g] of sides) { const cut = between([raw[f], raw[g]], zlo, zhi); if (cut.length >= 2) pen.path([[cut[0][0], cut[0][1]], [cut[1][0], cut[1][1]]], { stroke: line, width: p.wire ? 0.9 : 0.7, alpha: clear ? p.dim : undefined }); }
      } });
    }
  }
  for (const c of cells) if (c.covers) solid.add(c.spots);
  // Cells wholly behind another part of a surface are left out: nothing of them shows, and files stay small.
  for (const c of cells) if (!c.spots.every(q => solid.hides(q[0], q[1], q[2], slack * 2))) items.push(c);

  const hidden = (q: readonly number[]) => meshes.length > 0 && solid.hides(q[0], q[1], q[2], slack);
  /** A line drawn whole where it shows and dashed faintly where a surface is in front of it. */
  const stroke = (pts: GraphVec[], style: GraphStyle) => {
    const q = pts.map(project);
    if (!meshes.length) { pen.path(q.map(p => [p[0], p[1]] as GraphPoint), style); return; }
    const fine: [number, number, number][] = q.slice(0, 1);
    for (let i = 1; i < q.length; i++) { const a = q[i - 1], c = q[i], n = Math.min(200, Math.max(1, Math.ceil(Math.hypot(c[0] - a[0], c[1] - a[1]) / 4))); for (let k = 1; k <= n; k++) fine.push([a[0] + (c[0] - a[0]) * k / n, a[1] + (c[1] - a[1]) * k / n, a[2] + (c[2] - a[2]) * k / n]); }
    const runs: { off: boolean; pts: GraphPoint[] }[] = [];
    for (const p of fine) { const off = hidden(p), at: GraphPoint = [p[0], p[1]], last = runs[runs.length - 1]; if (last?.off === off) last.pts.push(at); else { if (last) last.pts.push(at); runs.push({ off, pts: [at] }); } }
    for (const off of [true, false]) for (const r of runs) if (r.off === off && r.pts.length > 1) pen.path(r.pts, off ? { ...style, width: (style.width ?? 1.6) * 0.75, dash: [4, 5], alpha: (style.alpha ?? 1) * 0.6 } : style);
  };

  /** Writes a name at a point, on the side away from the middle, clear of the numbers on the axes. */
  const label = (at: GraphVec, text: string, size: number, color: string, dim = 1) => {
    const q = project(at);
    // Beside its point, outwards if it can be, clear of the numbers on the axes; on a plate so it reads over a surface.
    const w = text.length * size * 0.54 + 10, h = size * 0.78, out = q[0] < cx ? -1 : 1;
    const spots = [[out, -16], [out, -30], [-out, -16], [out, 18], [-out, 18]].map(([side, dy]) => [Math.max(4, Math.min(pen.w - w - 4, side > 0 ? q[0] + 10 : q[0] - 10 - w)), q[1] + dy]);
    const [x, y] = spots.find(([x, y]) => taken.every(([tx, ty]) => tx < x - 14 || tx > x + w + 14 || Math.abs(ty - y) > h + 8)) ?? spots[0];
    taken.push([x + w / 2, y]);
    pen.path([[x, y - h], [x + w, y - h], [x + w, y + h], [x, y + h]], { fill: view.palette.bg, alpha: 0.86 * dim }, true);
    pen.text(x + w / 2, y + size * 0.35, text, { size: size, color: color, alpha: dim, align: 'middle', weight: 600 });
  };
  return { frame, project, scale: s, items, hidden, stroke, label };
}
/** Paints items from the farthest to the nearest. */
export function paintItems(items: GraphItem[]) {
  items.map((item, i) => ({ item, i })).sort((a, c) => (c.item.depth === a.item.depth ? a.i - c.i : c.item.depth - a.item.depth)).forEach(({ item }) => item.draw());
}
