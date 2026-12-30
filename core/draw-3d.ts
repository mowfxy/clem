import type { P, Pen, Style } from './visual-spec.ts';
import type { Vars } from './expr.ts';
import { paintItems, stillGraph } from '../vendor/kinetra/packages/core/src/graph/surface.ts';
import type { Compiled3D, Prim, Vec } from './visual-3d.ts';

/** The look of a 3D graph comes from Kinetra (graph/surface.ts): the height colours and box, which the live view
 *  (src/visuals/Spec3D.tsx) shares, and the still drawing of surfaces. This adds the other things a scene can hold. */

/** The 3D scene as a still drawing, for PDFs, SVG exports, thumbnails and devices without WebGL. Surfaces are solid, lit
 *  and coloured by height with a fine mesh on them, and what passes behind one is dashed, the way a textbook draws it. */
export function drawProjected(pen: Pen, scene: Compiled3D, values: Vars, t: number, step: number | undefined, palette: { grid: string; axis: string; soft: string; bg: string }) {
  const prims = scene.primitives(values, t, step), meshes = prims.filter(p => p.k === 'mesh');
  const { frame, project, scale: s, items, hidden, stroke, label } = stillGraph(pen, { bounds: scene.bounds(values, t), equal: scene.equal, axes: scene.axes, labels: scene.labels, camera: scene.camera, meshes, palette });
  const P2 = (p: Vec): P => { const q = project(p); return [q[0], q[1]]; };
  const st = (p: { color: string; opacity: number; dim: number }, extra: Style = {}): Style => ({ stroke: p.color, width: 1.6, alpha: p.opacity * p.dim, ...extra });

  // Painter's order: farther things first. Lines and points go over the surfaces, which they are tested against.
  const lineDepth = (d: number) => (meshes.length ? -1e6 : 0) + d;
  const depthOf = (p: Exclude<Prim, { k: 'mesh' }>): number => p.k === 'line' ? lineDepth(project(p.pts[Math.floor(p.pts.length / 2)] || [0, 0, 0])[2]) : p.k === 'poly' ? project(p.pts[Math.floor(p.pts.length / 2)])[2] : p.k === 'arrow' ? lineDepth(project(p.from)[2]) : p.k === 'point' ? lineDepth(project(p.p)[2])
    : p.k === 'sphere' || p.k === 'box' ? project(p.c)[2] : p.k === 'cyl' ? project([(p.a[0] + p.b[0]) / 2, (p.a[1] + p.b[1]) / 2, (p.a[2] + p.b[2]) / 2])[2] : p.k === 'glyph' ? project(p.p)[2] - 1e-3 : -Infinity;
  for (const p of prims) if (p.k !== 'mesh') items.push({ depth: depthOf(p), draw: () => paint(p) });
  paintItems(items);

  function paint(p: Exclude<Prim, { k: 'mesh' }>) {
    if (p.k === 'line') stroke(p.pts, st(p, { width: p.width, dash: p.dash ? [5, 6] : undefined }));
    else if (p.k === 'poly') { const pts = p.pts.map(P2); pen.path(pts, { fill: p.color, alpha: 0.2 * p.dim }, true); pen.path(pts, st(p), true); }
    else if (p.k === 'point') {
      const q = project(p.p);
      // A point behind a surface is an open ring; one in front is solid, with a thin edge that lifts it off the surface.
      if (hidden(q)) pen.circle(q[0], q[1], p.size * 0.9, { stroke: p.color, width: 1.6, alpha: 0.75 * p.dim });
      else { pen.circle(q[0], q[1], p.size + 1.8, { fill: palette.bg, alpha: p.dim }); pen.circle(q[0], q[1], p.size, { fill: p.color, alpha: p.dim }); }
    }
    else if (p.k === 'arrow') {
      const a = project(p.from), z = project(p.to), len = Math.hypot(z[0] - a[0], z[1] - a[1]);
      if (len < 1) return;
      const ux = (z[0] - a[0]) / len, uy = (z[1] - a[1]) / len, h = Math.min(11, len * 0.5), f = 1 - h * 0.7 / len;
      stroke([p.from, [0, 1, 2].map(i => p.from[i] + (p.to[i] - p.from[i]) * f) as Vec], st(p, { width: 2.4 }));
      pen.path([[z[0], z[1]], [z[0] - ux * h - uy * h * 0.42, z[1] - uy * h + ux * h * 0.42], [z[0] - ux * h + uy * h * 0.42, z[1] - uy * h - ux * h * 0.42]], { fill: p.color, alpha: p.opacity * p.dim * (hidden(z) ? 0.55 : 1) }, true);
    } else if (p.k === 'sphere') {
      const q = P2(p.c), r = Math.max(2, p.r * Math.max(...frame.scale) * s * (scene.equal ? 1 : 0.8));
      pen.circle(q[0], q[1], r, { fill: p.color, alpha: 0.85 * p.opacity * p.dim }); pen.circle(q[0] - r * 0.3, q[1] - r * 0.3, r * 0.35, { fill: '#ffffff', alpha: 0.18 * p.dim });
    } else if (p.k === 'box') {
      const [x, y, zc] = p.c, [w, d, h] = p.s.map(v => v / 2), cn = (i: number, j: number, k: number): P => P2([x + i * w, y + j * d, zc + k * h]);
      for (const [a1, a2] of [[[-1, -1, -1], [1, -1, -1]], [[1, -1, -1], [1, 1, -1]], [[1, 1, -1], [-1, 1, -1]], [[-1, 1, -1], [-1, -1, -1]], [[-1, -1, 1], [1, -1, 1]], [[1, -1, 1], [1, 1, 1]], [[1, 1, 1], [-1, 1, 1]], [[-1, 1, 1], [-1, -1, 1]], [[-1, -1, -1], [-1, -1, 1]], [[1, -1, -1], [1, -1, 1]], [[1, 1, -1], [1, 1, 1]], [[-1, 1, -1], [-1, 1, 1]]] as const) pen.path([cn(a1[0], a1[1], a1[2]), cn(a2[0], a2[1], a2[2])], st(p, { alpha: p.dim }));
      pen.path([cn(-1, -1, 1), cn(1, -1, 1), cn(1, 1, 1), cn(-1, 1, 1)], { fill: p.color, alpha: 0.18 * p.dim }, true);
    } else if (p.k === 'cyl') {
      const d: Vec = [p.b[0] - p.a[0], p.b[1] - p.a[1], p.b[2] - p.a[2]], len = Math.hypot(...d) || 1, u = d.map(x => x / len) as Vec;
      const e1n: Vec = Math.abs(u[2]) < 0.9 ? [-u[1], u[0], 0] : [0, -u[2], u[1]], e1l = Math.hypot(...e1n) || 1, e1 = e1n.map(x => x / e1l) as Vec, e2: Vec = [u[1] * e1[2] - u[2] * e1[1], u[2] * e1[0] - u[0] * e1[2], u[0] * e1[1] - u[1] * e1[0]];
      const ring = (c0: Vec, r: number) => Array.from({ length: 25 }, (_, i) => { const a = Math.PI * 2 * i / 24; return P2([c0[0] + r * (Math.cos(a) * e1[0] + Math.sin(a) * e2[0]), c0[1] + r * (Math.cos(a) * e1[1] + Math.sin(a) * e2[1]), c0[2] + r * (Math.cos(a) * e1[2] + Math.sin(a) * e2[2])]); });
      if (p.r < 0.12 && !p.cone) pen.path([P2(p.a), P2(p.b)], st(p, { width: 3, alpha: p.dim }));
      else { const bottom = ring(p.a, p.r), top = p.cone ? [P2(p.b)] : ring(p.b, p.r); pen.path(bottom, st(p, { alpha: p.dim }), true); if (!p.cone) pen.path(top, { fill: p.color, alpha: 0.2 * p.dim }, true); for (const i of [0, 6, 12, 18]) pen.path([bottom[i], top[p.cone ? 0 : i]], st(p, { alpha: p.dim })); }
    } else if (p.k === 'text') {
      const q = P2(p.p);
      if (!meshes.length) { pen.text(q[0] + 6, q[1] - 6, p.text, { size: p.size, color: p.color, alpha: p.dim }); return; }
      label(p.p, p.text, p.size, p.color, p.dim);
    }
    else if (p.k === 'glyph') {
      // Only signs on the side facing the camera are printed.
      const e = 1e-3, near = project([p.p[0] + p.n[0] * e, p.p[1] + p.n[1] * e, p.p[2] + p.n[2] * e])[2] < project(p.p)[2];
      if (!near) return;
      const q = P2(p.p), a = P2([p.p[0] + p.t[0] * p.size, p.p[1] + p.t[1] * p.size, p.p[2] + p.t[2] * p.size]), dx = a[0] - q[0], dy = a[1] - q[1], k = Math.max(3, Math.hypot(dx, dy)) / (Math.hypot(dx, dy) || 1);
      pen.path([[q[0] - dx * k, q[1] - dy * k], [q[0] + dx * k, q[1] + dy * k]], { stroke: p.color, width: 1.8, alpha: p.dim });
      if (p.sign > 0) pen.path([[q[0] + dy * k, q[1] - dx * k], [q[0] - dy * k, q[1] + dx * k]], { stroke: p.color, width: 1.8, alpha: p.dim });
    }
  }
}
