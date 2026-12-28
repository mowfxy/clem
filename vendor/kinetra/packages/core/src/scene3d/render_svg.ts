/**
 * 3D scene renderer: a structured Scene3DModel becomes an SVG through a true
 * perspective projection. Boxes and spheres are opaque solids painted back to
 * front; every edge, axis, vector and curve is drawn in full with its hidden
 * stretch dashed, so nothing is lost and nothing looks nearer than it is.
 * Planes are translucent sheets. Labels are placed clear of the drawing and the
 * figure is trimmed to its ink, both by the shared 2D machinery; coordinates in
 * the SVG are always the camera's own projection on the width x height canvas.
 */

import { createArtifact, withRendering } from "../artifacts.js";
import { el, renderSvg, text } from "../diagram/primitives.js";
import type { Color, SvgElement, Vec2 } from "../diagram/primitives.js";
import { placeLabels } from "../diagram/scene2d.js";
import type { InkSegment, LabelRequest } from "../diagram/scene2d.js";
import { LINE, TYPE, arrowHead, canShade, fitLine, frameOf, headId, inkExtent, labelMarkup, shadeDef, shadeId, textSpan } from "../diagram/visual.js";
import { finishText } from "../toolkit/formula.js";
import { validateScene3D } from "./types.js";
import type { Object3D, Scene3DModel, Vec3 } from "./types.js";
import { add, dot, eulerXYZ, normalize, sub, transformPoint } from "./coords.js";
import { clipNear, depthOf, facePaintable, hiddenSpans, paintOrder, pinhole, sphereOutline, spherePaintable, splitPolygon, toScreen } from "./visibility.js";
import type { Paintable, Pinhole, Solid } from "./visibility.js";

const EDGE = "#1f4f8b", FACE = "#cfe4ff";
/** Dash (px on, px off) of a hidden stretch. */
const DASH = 4;
const scale = (v: Vec3, s: number): Vec3 => ({ x: v.x * s, y: v.y * s, z: v.z * s });

/** A box face, a plane or a sphere, waiting for its turn in the painting order. */
interface Region { paint: Paintable; draw(out: SvgElement[]): void }
interface Stroke3 { from: Vec3; to: Vec3; color: Color; width: number; arrow?: boolean; label?: string; mid?: boolean }

/** Rotation of an object as three unit axes. */
function axesOf(o: Object3D): [Vec3, Vec3, Vec3] {
  const m = eulerXYZ(o.rotation ?? { x: 0, y: 0, z: 0 });
  return [transformPoint(m, { x: 1, y: 0, z: 0 }), transformPoint(m, { x: 0, y: 1, z: 0 }), transformPoint(m, { x: 0, y: 0, z: 1 })];
}
/** Corner k of a box: bit 0 is x, bit 1 y, bit 2 z. */
const corner = (b: Extract<Solid, { kind: "box" }>, k: number): Vec3 => add(b.centre, [0, 1, 2].reduce((s, i) => add(s, scale(b.axes[i]!, (k >> i) & 1 ? b.half[i]! : -b.half[i]!)), { x: 0, y: 0, z: 0 }));

/** Face colour under a light from the upper left behind the viewer: a gentle step between faces, never dark. */
function shadeFace(color: Color, n: Vec3, c: Pinhole): Color {
  if (!canShade(color)) return color;
  const L = normalize(add(scale(c.f, -0.55), add(scale(c.u, 0.75), scale(c.s, -0.35)))), k = 0.8 + 0.28 * Math.max(0, dot(n, L));
  const h = color.length === 4 ? "#" + [...color.slice(1)].map(x => x + x).join("") : color, v = parseInt(h.slice(1), 16);
  return "#" + [16, 8, 0].map(s => Math.min(255, Math.round(((v >> s) & 255) * k)).toString(16).padStart(2, "0")).join("");
}

/** Dash array that draws a line solid where it is visible and dashed where it is hidden. Undefined when all is visible. */
function dashes(hidden: [number, number][], stopAt: number, total: number): string | undefined {
  const seq: [boolean, number][] = [];
  const push = (on: boolean, len: number) => { if (len <= 1e-6) return; const l = seq[seq.length - 1]; if (l && l[0] === on) l[1] += len; else seq.push([on, len]); };
  let at = 0;
  for (const [a, b] of [...hidden, [stopAt, stopAt] as [number, number]]) {
    push(true, Math.min(a, stopAt) - at);
    const end = Math.min(b, stopAt);
    // Whole dashes only, starting with a gap so that the change is seen.
    for (let p = Math.max(at, Math.min(a, stopAt)), on = at === 0 && a === 0; p < end - 1e-9; on = !on) { const l = Math.min(DASH, end - p); push(on, l); p += l; }
    at = Math.max(at, end);
  }
  if (stopAt >= total && seq.length === 1 && seq[0]![0]) return undefined;
  push(false, total + 1 - stopAt);
  if (!seq[0]![0]) seq.unshift([true, 0]);
  return seq.map(s => Math.round(s[1] * 100) / 100).join(" ");
}

export function renderScene3D(model: Scene3DModel): string {
  validateScene3D(model);
  const c = pinhole(model.camera, model.width, model.height), S = (p: Vec3) => toScreen(c, p);
  const solids: Solid[] = [], regions: Region[] = [], strokes: Stroke3[] = [], late: SvgElement[] = [];
  const labels: LabelRequest[] = [], ink: InkSegment[] = [], blocks: Vec2[][] = [], shades = new Map<string, SvgElement>();
  const label = (t: string | undefined, at: Vec2, dir: Vec2, color: Color, size: number = TYPE.label, gap = 8) => {
    if (!t) return;
    // The preferred spot is just past the point in the given direction, whatever the text's width.
    const k = (v: number) => Math.max(-1, Math.min(1, v * 1.5)), s = labelMarkup(t), m = textSpan(s, size);
    labels.push({ text: s, size, color, anchor: "middle", x: at.x + dir.x * gap + k(dir.x) * m.w / 2, y: at.y + dir.y * gap + k(dir.y) * (m.above + m.below) / 2 + (m.above - m.below) / 2, at, clear: true });
  };
  const UP_RIGHT = { x: Math.SQRT1_2, y: -Math.SQRT1_2 };
  const visible = (p: Vec3) => depthOf(c, p) > c.near;

  const ax = model.axes;
  for (const [dir, color, name] of [[ax.x, "#c0392b", ax.labels.x], [ax.y, "#117a3a", ax.labels.y], [ax.z, "#1f4f8b", ax.labels.z]] as const) strokes.push({ from: ax.origin, to: add(ax.origin, scale(dir, ax.length)), color, width: LINE.body, arrow: true, label: name });

  // Solids first: lines and faces are both tested against all of them.
  const boxes: { solid: Extract<Solid, { kind: "box" }>; o: Object3D }[] = [], sheets: { pts: Vec3[]; n: Vec3; o: Object3D }[] = [];
  for (const o of model.objects) {
    if (o.kind === "box") { const s = o.size ?? { w: 1, h: 1, d: 1 }, solid = { kind: "box" as const, centre: o.position, axes: axesOf(o), half: [s.w / 2, s.h / 2, s.d / 2] as [number, number, number] }; solids.push(solid); boxes.push({ solid, o }); }
    else if (o.kind === "sphere") {
      const solid = { kind: "sphere" as const, centre: o.position, r: o.radius ?? 0.5 }, e = sphereOutline(c, solid.centre, solid.r);
      if (!e) continue;
      solids.push(solid);
      const cs = Math.cos(e.angle), sn = Math.sin(e.angle), at = (t: number): Vec2 => ({ x: e.cx + e.a * Math.cos(t) * cs - e.b * Math.sin(t) * sn, y: e.cy + e.a * Math.cos(t) * sn + e.b * Math.sin(t) * cs });
      const ring = Array.from({ length: 48 }, (_, k) => at(k * Math.PI / 24)), fill = o.color ?? FACE;
      regions.push({ paint: spherePaintable(c, solid, ring), draw: out => {
        let f = fill;
        if (canShade(fill)) { const id = shadeId("ball", fill); shades.set(id, shadeDef("ball", fill)); f = `url(#${id})`; }
        out.push(el("ellipse", { cx: e.cx, cy: e.cy, rx: e.a, ry: e.b, fill: f, stroke: EDGE, "stroke-width": LINE.body, ...(e.a - e.b > 0.01 ? { transform: `rotate(${e.angle * 180 / Math.PI} ${e.cx} ${e.cy})` } : {}) }));
      } });
      ring.forEach((p, k) => ink.push({ a: p, b: ring[(k + 1) % 48]!, hw: LINE.body / 2 })); blocks.push(ring);
      label(o.label, ring.reduce((p, q) => q.x - q.y > p.x - p.y ? q : p), UP_RIGHT, "#222");
    } else if (o.kind === "plane") {
      const s = o.size ?? { w: 1, h: 1, d: 0 }, [u, v, n] = axesOf(o), k = (a: number, b: number) => add(o.position, add(scale(u, a * s.w / 2), scale(v, b * s.h / 2)));
      sheets.push({ pts: [k(-1, -1), k(1, -1), k(1, 1), k(-1, 1)], n, o });
    }
  }
  /** Queue a flat face, cut along every sheet that passes through it and clipped at the camera. */
  const face = (pts: Vec3[], cuts: { n: Vec3; pts: Vec3[] }[], draw: (d: string) => SvgElement) => {
    let parts = [splitPolygon(pts, add(c.eye, scale(c.f, c.near)), c.f)[0]].filter(p => p.length);
    for (const s of cuts) parts = parts.flatMap(p => splitPolygon(p, s.pts[0]!, s.n).filter(q => q.length));
    for (const p of parts) { const q = p.map(S); regions.push({ paint: facePaintable(c, p), draw: out => { out.push(draw(q.map((r, i) => `${i ? "L" : "M"} ${r.x} ${r.y}`).join(" ") + " Z")); } }); }
  };
  for (const { solid, o } of boxes) {
    const V = Array.from({ length: 8 }, (_, k) => corner(solid, k)), fill = o.color ?? FACE, seen: Vec2[][] = [];
    for (let i = 0; i < 3; i++) for (const s of [0, 1]) {
      const n = scale(solid.axes[i]!, s ? 1 : -1), a = 1 << ((i + 1) % 3), b = 1 << ((i + 2) % 3), k0 = s << i, q = [k0, k0 | a, k0 | a | b, k0 | b].map(k => V[k]!);
      // A face is drawn when the eye is on its outer side.
      if (dot(sub(c.eye, q[0]!), n) <= 1e-12) continue;
      const tone = shadeFace(fill, n, c);
      face(q, sheets, d => el("path", { d, fill: tone, stroke: tone, "stroke-width": 0.6, "stroke-linejoin": "round" }));
      if (q.every(visible)) seen.push(q.map(S));
    }
    blocks.push(...seen);
    for (let k = 0; k < 8; k++) for (const bit of [1, 2, 4]) if (!(k & bit)) strokes.push({ from: V[k]!, to: V[k | bit]!, color: EDGE, width: LINE.body });
    const top = V.filter(visible).map(S).reduce<Vec2 | undefined>((p, q) => !p || q.y < p.y ? q : p, undefined);
    if (top) label(o.label, top, { x: 0, y: -1 }, "#222");
  }
  for (const s of sheets) {
    face(s.pts, [...sheets.filter(q => q !== s), ...boxes.flatMap(({ solid }) => [0, 1, 2].flatMap(i => [-1, 1].map(g => ({ n: solid.axes[i]!, pts: [add(solid.centre, scale(solid.axes[i]!, g * solid.half[i]!))] }))))], d => el("path", { d, fill: s.o.color ?? FACE, "fill-opacity": 0.5, stroke: "none" }));
    s.pts.forEach((p, i) => strokes.push({ from: p, to: s.pts[(i + 1) % 4]!, color: EDGE, width: LINE.secondary }));
    const q = s.pts.filter(visible).map(S); if (q.length) label(s.o.label, q.reduce((a, b) => b.x - b.y > a.x - a.y ? b : a), UP_RIGHT, "#222");
  }
  for (const o of model.objects) {
    if (o.kind === "arrow" || o.kind === "vector") strokes.push({ from: o.from ?? o.position, to: o.to ?? add(o.position, { x: 1, y: 0, z: 0 }), color: o.color ?? "#222", width: LINE.vector, arrow: true, label: o.label });
    else if (o.kind === "line") strokes.push({ from: o.from ?? o.position, to: o.to ?? o.position, color: o.color ?? "#222", width: LINE.body, label: o.label, mid: true });
    else if (o.kind === "trajectory") {
      const pts = o.points ?? [], color = o.color ?? "#7a3a11", seen = pts.filter(visible);
      // One path per visible or hidden run, so that dashes flow along the curve.
      let run: Vec2[] = [], hid = false;
      const flush = () => { if (run.length > 1) late.push(el("path", { d: run.map((p, i) => `${i ? "L" : "M"} ${p.x} ${p.y}`).join(" "), fill: "none", stroke: color, "stroke-width": LINE.body, "stroke-linecap": "round", "stroke-linejoin": "round", ...(hid ? { "stroke-dasharray": `${DASH} ${DASH}` } : {}) })); };
      const step = (a: Vec2, b: Vec2, h: boolean) => { const l = run[run.length - 1]; if (!l || h !== hid || Math.hypot(l.x - a.x, l.y - a.y) > 1e-6) { flush(); run = [a]; hid = h; } run.push(b); ink.push({ a, b, hw: LINE.body / 2 }); };
      for (let i = 1; i < pts.length; i++) { const q = clipNear(c, pts[i - 1]!, pts[i]!); if (!q) continue; const at = (t: number) => S(add(q[0], scale(sub(q[1], q[0]), t))); let t = 0; for (const [a, b] of [...hiddenSpans(solids, c.eye, q[0], q[1]), [1, 1] as [number, number]]) { if (a - t > 1e-9) step(at(t), at(a), false); if (b - a > 1e-9) step(at(a), at(b), true); t = b; } }
      flush();
      if (seen.length) label(o.label, S(seen[seen.length - 1]!), UP_RIGHT, color);
    } else if (o.kind === "point" && visible(o.position)) {
      const p = S(o.position), hid = hiddenSpans(solids, c.eye, o.position, add(o.position, { x: 1e-9, y: 0, z: 0 })).length > 0, color = o.color ?? "#222";
      late.push(el("circle", { cx: p.x, cy: p.y, r: 3, fill: hid ? "#fff" : color, stroke: color, "stroke-width": LINE.dimension })); ink.push({ a: p, b: p, hw: 3 }); label(o.label, p, UP_RIGHT, "#222");
    }
  }

  // Painting: filled regions back to front, then every line with its hidden stretch dashed.
  const out: SvgElement[] = [];
  for (const i of paintOrder(regions.map(r => r.paint))) regions[i]!.draw(out);
  const depth = (s: Stroke3) => (depthOf(c, s.from) + depthOf(c, s.to)) / 2;
  strokes.sort((p, q) => depth(q) - depth(p)).forEach((s, n) => {
    const seg = clipNear(c, s.from, s.to);
    if (!seg) return;
    const whole = seg[1] === s.to, a = S(seg[0]), b = S(seg[1]), L = Math.hypot(b.x - a.x, b.y - a.y);
    if (L < 0.01) return;
    const px = (t: number) => { const q = S(add(seg[0], scale(sub(seg[1], seg[0]), t))); return Math.hypot(q.x - a.x, q.y - a.y); };
    const hidden = hiddenSpans(solids, c.eye, seg[0], seg[1]).map(([p, q]) => [px(p), px(q)] as [number, number]).filter(([p, q]) => q - p > 0.75), all = hidden.length === 1 && hidden[0]![1] - hidden[0]![0] > L - 0.75;
    const width = all && !s.arrow ? LINE.dimension : s.width, attrs: Record<string, string | number> = { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: s.color, "stroke-width": width };
    const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
    let stop = L;
    if (s.arrow && whole && L > 3) {
      const h = arrowHead(L), hw = h.halfWidth, id = headId(s.color, n, L).replace("arr-", "arr3d-");
      late.unshift(el("defs", {}, [el("marker", { id, markerWidth: h.length, markerHeight: 2 * hw, refX: h.length, refY: hw, orient: "auto-start-reverse", markerUnits: "userSpaceOnUse" }, [el("path", { d: `M0,0 L${h.length},${hw} L0,${2 * hw} Z`, fill: s.color })])]));
      attrs["marker-end"] = `url(#${id})`; stop = L - h.length * 0.8;
      const back = { x: b.x - u.x * h.length, y: b.y - u.y * h.length }; blocks.push([b, { x: back.x - u.y * hw, y: back.y + u.x * hw }, { x: back.x + u.y * hw, y: back.y - u.x * hw }]);
    } else attrs["stroke-linecap"] = "round";
    const d = dashes(hidden, stop, L);
    if (d) { attrs["stroke-dasharray"] = d; delete attrs["stroke-linecap"]; }
    out.push(el("line", attrs)); ink.push({ a, b, hw: width / 2 });
    if (s.mid) label(s.label, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, { x: u.y, y: -u.x }, s.color); else label(s.label, b, u, s.color);
  });
  out.push(...late);
  for (const [l, color] of [...model.labels.map(q => [q, "#222"] as const), ...model.annotations.map(q => [q, "#555"] as const)]) if (visible(l.at)) label(l.text, S(l.at), UP_RIGHT, l.color ?? color, TYPE.label, 5);

  const scene = { width: model.width, height: model.height, title: model.title, trim: true };
  placeLabels(scene, { labels, strokes: ink, solids: blocks }, out);
  const T = model.title ? fitLine(labelMarkup(model.title), "title", model.width - 24) : undefined;
  const view = frameOf(inkExtent(out), model.width, model.height, T?.text, undefined, true, { title: T?.size ?? TYPE.title, caption: TYPE.caption });
  if (T) out.unshift(text(view.x + view.w / 2, view.titleY, T.text, "#222", T.size, "middle", "Inter, system-ui, sans-serif", "600"));
  if (shades.size) out.unshift(el("defs", {}, [...shades.values()]));
  return finishText(renderSvg(el("g", {}, out), { viewBox: `${view.x} ${view.y} ${view.w} ${view.h}`, width: view.w, height: view.h, background: model.background ?? "#fff" }));
}

export function scene3dArtifact(m: Scene3DModel, title = "3D scene"): ReturnType<typeof createArtifact<"scene-3d", Scene3DModel>> {
  const a = createArtifact({ kind: "scene-3d", title, model: m });
  return withRendering(a, "svg", { format: "svg", content: renderScene3D(m), contentType: "image/svg+xml" });
}
