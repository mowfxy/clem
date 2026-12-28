/**
 * Exact visibility for the 3D renderer. Solids are boxes and spheres; planes
 * are translucent sheets. Lines are tested against the solids with ray
 * intersections in world space, so the hidden stretch of an edge or axis is
 * known to a fraction of a pixel; filled faces are put in painting order by
 * comparing depths where their projections overlap.
 */
import type { Vec2 } from "../diagram/primitives.js";
import type { Vec3 } from "./types.js";
import { add, cross, dot, length, normalize, sub } from "./coords.js";

export const mix = (a: Vec3, b: Vec3, t: number): Vec3 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t });
const times = (a: Vec3, k: number): Vec3 => ({ x: a.x * k, y: a.y * k, z: a.z * k });

/** The pinhole camera behind `project`, in the terms the geometry needs. */
export interface Pinhole { eye: Vec3; f: Vec3; s: Vec3; u: Vec3; focal: number; cx: number; cy: number; near: number }
export function pinhole(camera: { position: Vec3; target: Vec3; up: Vec3; fovDeg: number; near: number }, width: number, height: number): Pinhole {
  const f = normalize(sub(camera.target, camera.position)), s = normalize(cross(f, camera.up));
  return { eye: camera.position, f, s, u: cross(s, f), focal: height / 2 / Math.tan(camera.fovDeg * Math.PI / 360), cx: width / 2, cy: height / 2, near: camera.near };
}
export const depthOf = (c: Pinhole, p: Vec3) => dot(sub(p, c.eye), c.f);
export function toScreen(c: Pinhole, p: Vec3): Vec2 {
  const q = sub(p, c.eye), d = dot(q, c.f);
  return { x: c.cx + c.focal * dot(q, c.s) / d, y: c.cy - c.focal * dot(q, c.u) / d };
}
/** Direction of the sight line through a screen point; its component along the view axis is 1, so ray parameters are depths. */
const sight = (c: Pinhole, p: Vec2): Vec3 => add(c.f, add(times(c.s, (p.x - c.cx) / c.focal), times(c.u, (c.cy - p.y) / c.focal)));

export type Solid =
  | { kind: "box"; centre: Vec3; axes: [Vec3, Vec3, Vec3]; half: [number, number, number] }
  | { kind: "sphere"; centre: Vec3; r: number };

/** Interval of t in which from + t (to - from) lies inside the solid. */
export function insideSpan(o: Solid, from: Vec3, d: Vec3): [number, number] | undefined {
  const q = sub(from, o.centre);
  if (o.kind === "sphere") {
    const a = dot(d, d), b = dot(q, d), disc = b * b - a * (dot(q, q) - o.r * o.r);
    if (disc <= 0) return undefined;
    const r = Math.sqrt(disc);
    return [(-b - r) / a, (-b + r) / a];
  }
  let lo = -Infinity, hi = Infinity;
  for (let i = 0; i < 3; i++) {
    const p = dot(q, o.axes[i]!), v = dot(d, o.axes[i]!), h = o.half[i]!;
    if (Math.abs(v) < 1e-14) { if (Math.abs(p) >= h) return undefined; continue; }
    const t0 = (-h - p) / v, t1 = (h - p) / v;
    lo = Math.max(lo, Math.min(t0, t1)); hi = Math.min(hi, Math.max(t0, t1));
  }
  return hi > lo ? [lo, hi] : undefined;
}

/** Whether a solid stands between the eye and p. A point on the near surface is not hidden; one inside is. */
export function hides(o: Solid, eye: Vec3, p: Vec3): boolean {
  const s = insideSpan(o, eye, sub(p, eye));
  return !!s && s[1] - s[0] > 1e-6 && s[0] < 1 - 1e-6 && s[1] > 1e-6;
}

/** Hidden stretches [t0, t1] of the segment a-b, found by sampling and bisection. */
export function hiddenSpans(solids: Solid[], eye: Vec3, a: Vec3, b: Vec3): [number, number][] {
  const test = (t: number) => solids.some(o => hides(o, eye, mix(a, b, t)));
  // Sample inside the segment: its end points may touch a surface exactly.
  const N = 160, ts = Array.from({ length: N + 1 }, (_, k) => 1e-5 + (1 - 2e-5) * k / N), out: [number, number][] = [];
  const edge = (lo: number, hi: number, at: boolean) => { for (let k = 0; k < 30; k++) { const m = (lo + hi) / 2; if (test(m) === at) lo = m; else hi = m; } return (lo + hi) / 2; };
  let on = test(ts[0]!), from = 0;
  for (let k = 1; k <= N; k++) { const now = test(ts[k]!); if (now === on) continue; const t = edge(ts[k - 1]!, ts[k]!, on); if (on) out.push([from, t]); else from = t; on = now; }
  if (on) out.push([from, 1]);
  return out;
}

/** Part of a segment in front of the near plane, or undefined. */
export function clipNear(c: Pinhole, a: Vec3, b: Vec3): [Vec3, Vec3] | undefined {
  const da = depthOf(c, a) - c.near, db = depthOf(c, b) - c.near;
  if (da <= 0 && db <= 0) return undefined;
  if (da > 0 && db > 0) return [a, b];
  const m = mix(a, b, da / (da - db));
  return da > 0 ? [a, m] : [m, b];
}
/** Split a convex polygon by the plane through q with normal n: [n-side, other side]. */
export function splitPolygon(pts: Vec3[], q: Vec3, n: Vec3): [Vec3[], Vec3[]] {
  const front: Vec3[] = [], back: Vec3[] = [], d = pts.map(p => dot(sub(p, q), n)), eps = 1e-9;
  pts.forEach((p, i) => {
    const j = (i + 1) % pts.length, a = d[i]!, b = d[j]!;
    if (a >= -eps) front.push(p); if (a <= eps) back.push(p);
    if ((a > eps && b < -eps) || (a < -eps && b > eps)) { const m = mix(p, pts[j]!, a / (a - b)); front.push(m); back.push(m); }
  });
  const real = (x: Vec3[]) => x.length > 2 && length(x.slice(1, -1).reduce((s, p, i) => add(s, cross(sub(p, x[0]!), sub(x[i + 2]!, x[0]!))), { x: 0, y: 0, z: 0 })) > 1e-9 ? x : [];
  return [real(front), real(back)];
}

/**
 * Outline of a sphere as the camera sees it: an ellipse whose long axis points
 * at the principal point. Undefined when the sphere reaches the image plane.
 */
export function sphereOutline(c: Pinhole, centre: Vec3, r: number): { cx: number; cy: number; a: number; b: number; angle: number } | undefined {
  const q = sub(centre, c.eye), D = length(q), z = dot(q, c.f);
  if (z - r <= c.near || D <= r) return undefined;
  const px = dot(q, c.s), py = -dot(q, c.u), cosT = z / D, sinT = Math.hypot(px, py) / D, sin2 = (r / D) ** 2, cos2 = 1 - sin2, k = cos2 - sinT * sinT;
  if (k <= 1e-9) return undefined;
  const h = Math.hypot(px, py), ux = h > 1e-12 ? px / h : 1, uy = h > 1e-12 ? py / h : 0, m = c.focal * sinT * cosT / k;
  return { cx: c.cx + ux * m, cy: c.cy + uy * m, a: c.focal * Math.sqrt(cos2 * sin2) / k, b: c.focal * Math.sqrt(sin2 / k), angle: Math.atan2(uy, ux) };
}

// --- painting order -----------------------------------------------------------------------

/** A filled region with its screen outline (convex) and the depth of its surface along a sight line. */
export interface Paintable { outline: Vec2[]; depthAt(p: Vec2): number | undefined; far: number }
export const facePaintable = (c: Pinhole, pts: Vec3[]): Paintable => {
  const n = normalize(pts.slice(2).reduce((s, p, i) => add(s, cross(sub(pts[i + 1]!, pts[0]!), sub(p, pts[0]!))), { x: 0, y: 0, z: 0 })), k = dot(sub(pts[0]!, c.eye), n);
  return { outline: pts.map(p => toScreen(c, p)), depthAt: p => { const v = dot(sight(c, p), n); return Math.abs(v) < 1e-12 ? undefined : k / v; }, far: Math.max(...pts.map(p => depthOf(c, p))) };
};
export const spherePaintable = (c: Pinhole, o: Extract<Solid, { kind: "sphere" }>, outline: Vec2[]): Paintable => ({ outline, depthAt: p => insideSpan(o, c.eye, sight(c, p))?.[0], far: depthOf(c, o.centre) });

const area2 = (p: Vec2[]) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]!; return s + a.x * b.y - b.x * a.y; }, 0);
/** Intersection of two convex polygons (Sutherland-Hodgman). */
function overlap(a: Vec2[], b: Vec2[]): Vec2[] {
  let out = a;
  const sg = Math.sign(area2(b)) || 1;
  for (let i = 0; i < b.length && out.length; i++) {
    const p = b[i]!, q = b[(i + 1) % b.length]!, side = (v: Vec2) => sg * ((q.x - p.x) * (v.y - p.y) - (q.y - p.y) * (v.x - p.x)), src = out;
    out = [];
    src.forEach((v, k) => { const w = src[(k + 1) % src.length]!, s = side(v), t = side(w); if (s >= 0) out.push(v); if ((s > 0 && t < 0) || (s < 0 && t > 0)) { const f = s / (s - t); out.push({ x: v.x + (w.x - v.x) * f, y: v.y + (w.y - v.y) * f }); } });
  }
  return out;
}
/** +1 when a is in front of b where they overlap on screen, -1 behind, 0 when their order does not matter. */
export function inFront(a: Paintable, b: Paintable): number {
  const o = overlap(a.outline, b.outline);
  if (o.length < 3 || Math.abs(area2(o)) < 0.5) return 0;
  const c = { x: o.reduce((s, p) => s + p.x, 0) / o.length, y: o.reduce((s, p) => s + p.y, 0) / o.length };
  // The clearest witness decides: surfaces may touch along an edge.
  let best = 0;
  for (const p of [c, ...o.map(v => ({ x: v.x * 0.9 + c.x * 0.1, y: v.y * 0.9 + c.y * 0.1 }))]) { const da = a.depthAt(p), db = b.depthAt(p); if (da !== undefined && db !== undefined && Math.abs(db - da) > Math.abs(best)) best = db - da; }
  return Math.abs(best) < 1e-7 ? 0 : Math.sign(best);
}
/** Back-to-front order. A cycle (possible only when solids interpenetrate) is broken at the farthest region. */
export function paintOrder(items: Paintable[]): number[] {
  const n = items.length, behind: Set<number>[] = items.map(() => new Set());
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const s = inFront(items[i]!, items[j]!); if (s > 0) behind[i]!.add(j); else if (s < 0) behind[j]!.add(i); }
  const left = new Set(items.map((_, i) => i)), out: number[] = [];
  while (left.size) {
    const free = [...left].filter(i => ![...behind[i]!].some(j => left.has(j))), pool = free.length ? free : [...left];
    const next = pool.reduce((p, q) => items[q]!.far > items[p]!.far ? q : p);
    out.push(next); left.delete(next);
  }
  return out;
}
