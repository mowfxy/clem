/** Textbook-style charged-rod apparatus. This is a qualitative illustration of
 * electric interaction, not a point-charge approximation for distributed rods.
 * Coordinates are schematic world units with +y up. Force arrows express equal
 * and opposite directions; their lengths are a display scale, not newtons. */
import { createArtifact, withRendering } from "../artifacts.js";
import { el, line, renderSvg, text } from "./primitives.js";
import type { SvgElement, Vec2 } from "./primitives.js";
import { placeLabels, worldToView, sceneTransform, validateScene2D } from "./scene2d.js";
import type { InkSegment, LabelRequest } from "./scene2d.js";
import { FRAME, TYPE, arrowHead, fitLine, frameOf, labelMarkup, textExtent, textSpan } from "./visual.js";
import { finishText } from "../toolkit/formula.js";

export interface ChargedRod {
  from: Vec2;
  to: Vec2;
  radius: number;
  material: "rubber" | "glass" | "metal";
  label: string;
  /** Charge sign only; magnitude is deliberately not used for numeric force. */
  charge: -1 | 1;
  /** Fraction of the rod carrying the displayed charge patch. */
  chargeRegion?: [number, number];
  chargeCount?: number;
  /** Approximate point of application for the qualitative force. */
  forceFraction?: number;
}
export interface ElectrostaticRodsModel {
  suspended: ChargedRod;
  nearby: ChargedRod;
  suspension: { anchor: Vec2; fork: Vec2; attachments: [number, number] };
  /** Indicates rotational freedom of the suspension, not a solved angular velocity. */
  showRotationCue?: boolean;
  title?: string;
  width: number;
  height: number;
  world: { xMin: number; xMax: number; yMin: number; yMax: number };
}
const point = (r: ChargedRod, t: number, normal = 0): Vec2 => {
  const dx = r.to.x - r.from.x, dy = r.to.y - r.from.y, len = Math.hypot(dx, dy);
  return { x: r.from.x + dx * t - dy / len * normal, y: r.from.y + dy * t + dx / len * normal };
};

export function electrostaticForcePair(signA: number, signB: number, a: Vec2, b: Vec2, arrowLength: number) {
  const distance = Math.hypot(b.x - a.x, b.y - a.y);
  if (![signA, signB, a.x, a.y, b.x, b.y, arrowLength].every(Number.isFinite) || signA === 0 || signB === 0 || distance === 0 || arrowLength <= 0) throw new Error("Electrostatics: nonzero charges, distinct points and positive arrow length required");
  const direction = Math.sign(signA) !== Math.sign(signB) ? 1 : -1;
  const onA = { x: direction * (b.x - a.x) / distance * arrowLength, y: direction * (b.y - a.y) / distance * arrowLength };
  return { onA, onB: { x: -onA.x, y: -onA.y }, interaction: direction === 1 ? "attraction" as const : "repulsion" as const };
}

export function validateElectrostaticRods(m: ElectrostaticRodsModel): void {
  validateScene2D({ ...m, shapes: [] });
  for (const rod of [m.suspended, m.nearby]) {
    if (![rod.from.x, rod.from.y, rod.to.x, rod.to.y, rod.radius].every(Number.isFinite) || rod.radius <= 0 || Math.hypot(rod.to.x - rod.from.x, rod.to.y - rod.from.y) <= rod.radius * 3) throw new Error("Electrostatics: invalid rod geometry");
    if (![-1, 1].includes(rod.charge) || !["rubber", "glass", "metal"].includes(rod.material)) throw new Error("Electrostatics: invalid material or charge sign");
    const region = rod.chargeRegion ?? [0.08, 0.92];
    if (!region.every(Number.isFinite) || region[0] < 0 || region[1] > 1 || region[0] >= region[1]) throw new Error("Electrostatics: charge region must be ordered within [0,1]");
    const count = rod.chargeCount ?? 7;
    if (!Number.isInteger(count) || count < 1 || count > 30) throw new Error("Electrostatics: charge count must be 1..30");
    if (rod.forceFraction !== undefined && (!Number.isFinite(rod.forceFraction) || rod.forceFraction < 0 || rod.forceFraction > 1)) throw new Error("Electrostatics: force fraction must be in [0,1]");
    for (const p of [rod.from, rod.to]) if (p.x - rod.radius < m.world.xMin || p.x + rod.radius > m.world.xMax || p.y - rod.radius < m.world.yMin || p.y + rod.radius > m.world.yMax) throw new Error("Electrostatics: rods must fit within world bounds");
  }
  const { anchor, fork, attachments } = m.suspension;
  if (![anchor.x, anchor.y, fork.x, fork.y, ...attachments].every(Number.isFinite) || attachments[0] < 0 || attachments[1] > 1 || attachments[0] >= attachments[1]) throw new Error("Electrostatics: invalid suspension");
  if (anchor.y <= fork.y || attachments.some(t => point(m.suspended, t, m.suspended.radius).y >= fork.y)) throw new Error("Electrostatics: support and fork must be above the suspended rod");
  const pointDistance=(p:Vec2,r:ChargedRod)=>{
    const dx=r.to.x-r.from.x,dy=r.to.y-r.from.y;
    const t=Math.max(0,Math.min(1,((p.x-r.from.x)*dx+(p.y-r.from.y)*dy)/(dx*dx+dy*dy)));
    return Math.hypot(p.x-r.from.x-t*dx,p.y-r.from.y-t*dy);
  };
  const cross=(a:Vec2,b:Vec2,c:Vec2)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
  const a=m.suspended,b=m.nearby;
  const intersects=cross(a.from,a.to,b.from)*cross(a.from,a.to,b.to)<0 && cross(b.from,b.to,a.from)*cross(b.from,b.to,a.to)<0;
  const gap=Math.min(pointDistance(a.from,b),pointDistance(a.to,b),pointDistance(b.from,a),pointDistance(b.to,a))-a.radius-b.radius;
  if(intersects || gap<=0) throw new Error("Electrostatics: rods must be separated");
}

export function defaultElectrostaticRods(): ElectrostaticRodsModel {
  return {
    width: 900, height: 760, world: { xMin: 0, xMax: 900, yMin: 0, yMax: 760 },
    suspended: { from: { x: 300, y: 310 }, to: { x: 700, y: 397 }, radius: 21, material: "rubber", label: "Rubber", charge: -1, chargeRegion: [0.04, 0.29], chargeCount: 5, forceFraction: 0.12 },
    nearby: { from: { x: 155, y: 150 }, to: { x: 435, y: 211 }, radius: 19, material: "glass", label: "Glass", charge: 1, chargeRegion: [0.07, 0.93], chargeCount: 9, forceFraction: 0.90 },
    suspension: { anchor: { x: 505, y: 650 }, fork: { x: 505, y: 480 }, attachments: [0.34, 0.69] },
    showRotationCue: true,
  };
}

export function renderElectrostaticRods(m: ElectrostaticRodsModel): string {
  validateElectrostaticRods(m);
  const scene = { ...m, shapes: [] }, t = sceneTransform(scene);
  const pv = (p: Vec2) => worldToView(scene, p);
  const out: SvgElement[] = [], strokes: InkSegment[] = [], solids: Vec2[][] = [], labels: LabelRequest[] = [];
  const scale = Math.min(t.sx, t.sy), size = Math.max(TYPE.label, 17 * scale), force = "#c0392b", thread = "#50616b";
  const rodDefs = `<linearGradient id="rod-rubber" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8c9396"/><stop offset="0.24" stop-color="#e9edee"/><stop offset="0.46" stop-color="#f9faf9"/><stop offset="0.8" stop-color="#a4abad"/><stop offset="1" stop-color="#707b80"/></linearGradient>
<linearGradient id="rod-glass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#87c2d1"/><stop offset="0.22" stop-color="#eafaff"/><stop offset="0.48" stop-color="#f9ffff"/><stop offset="0.8" stop-color="#c6e9ef"/><stop offset="1" stop-color="#8abecb"/></linearGradient>
<linearGradient id="rod-metal" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6d8490"/><stop offset="0.4" stop-color="#f2f6f7"/><stop offset="1" stop-color="#82949d"/></linearGradient>
<linearGradient id="support" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#eef2f3"/><stop offset="1" stop-color="#b9c4c9"/></linearGradient>`;
  const stroke = (a: Vec2, b: Vec2, color: string, width: number) => { out.push(line(a.x, a.y, b.x, b.y, color, width)); strokes.push({ a, b, hw: width / 2 }); };
  const anchor = pv(m.suspension.anchor), fork = pv(m.suspension.fork);
  // Suspension lives behind the rod; collars are painted on its front later.
  const half = (m.world.xMax - m.world.xMin) * 0.16 * scale, deep = 16 * scale;
  out.push(el("rect", { x: anchor.x - half, y: anchor.y - deep, width: 2 * half, height: deep, fill: "url(#support)" }));
  solids.push([{ x: anchor.x - half, y: anchor.y - deep }, { x: anchor.x + half, y: anchor.y - deep }, { x: anchor.x + half, y: anchor.y }, { x: anchor.x - half, y: anchor.y }]);
  stroke({ x: anchor.x - half, y: anchor.y }, { x: anchor.x + half, y: anchor.y }, "#222", 2);
  stroke(anchor, fork, thread, 1.4);
  for (const f of m.suspension.attachments) stroke(fork, pv(point(m.suspended, f, m.suspended.radius)), thread, 1.4);

  const drawRod = (r: ChargedRod, suspended: boolean) => {
    const a = pv(r.from), b = pv(r.to), length = Math.hypot(b.x - a.x, b.y - a.y), radius = r.radius * scale, cap = radius * 0.4;
    const angle = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI, glass = r.material === "glass";
    const children: SvgElement[] = [];
    const outline = `M 0 ${-radius} L ${length} ${-radius} A ${cap} ${radius} 0 0 1 ${length} ${radius} L 0 ${radius} A ${cap} ${radius} 0 0 1 0 ${-radius} Z`;
    children.push(el("path", { d: outline, fill: `url(#rod-${r.material})`, stroke: glass ? "#237f9b" : thread, "stroke-width": 1.6 }));
    children.push(el("ellipse", { cx: 0, cy: 0, rx: cap, ry: radius, fill: glass ? "#daeff1" : "#c7cdce", stroke: glass ? "#237f9b" : thread, "stroke-width": 1.2 }));
    // Charge signs are drawn, not typed, so they sit exactly on the rod's axis and clear of its end face and collars.
    const [r0, r1] = r.chargeRegion ?? [0.08, 0.92], count = r.chargeCount ?? 7, k = 5 * scale, from = Math.max(r0 * length, cap + 2 * k), to = Math.max(from, Math.min(r1 * length, length - 1.6 * k));
    const collars = suspended ? m.suspension.attachments.map(f => f * length + radius * 0.2) : [];
    for (let i = 0; i < count; i++) {
      let x = count === 1 ? (from + to) / 2 : from + (to - from) * i / (count - 1);
      const near = collars.find(c => Math.abs(c - x) < k * 1.9 + radius * 0.2);
      if (near !== undefined) x = near + (x < near ? -1 : 1) * (k * 1.9 + radius * 0.2);
      children.push(el("path", { d: `M ${x - k} 0 L ${x + k} 0${r.charge > 0 ? ` M ${x} ${-k} L ${x} ${k}` : ""}`, fill: "none", stroke: glass ? "#1f4f8b" : "#222", "stroke-width": 1.6, "stroke-linecap": "round" }));
    }
    if (suspended) for (const f of m.suspension.attachments) {
      const x = f * length;
      children.push(el("path", { d: `M ${x} ${-radius} C ${x + radius * 0.55} ${-radius * 0.45} ${x + radius * 0.55} ${radius * 0.45} ${x} ${radius}`, stroke: thread, fill: "none", "stroke-width": 1.4 }));
    }
    out.push(el("g", { "data-rod": suspended ? "suspended" : "nearby", transform: `translate(${a.x} ${a.y}) rotate(${angle})` }, children));
    const c = Math.cos(angle * Math.PI / 180), n = Math.sin(angle * Math.PI / 180), at = (x: number, y: number) => ({ x: a.x + x * c - y * n, y: a.y + x * n + y * c });
    const box = [at(-cap, -radius), at(length + cap, -radius), at(length + cap, radius), at(-cap, radius)];
    solids.push(box);
    box.forEach((p, i) => strokes.push({ a: p, b: box[(i + 1) % 4]!, hw: 0.8 }));
    const lp = suspended ? at(length * 0.86, -radius) : at(length + cap, 0), name = labelMarkup(r.label), w = textExtent(name, size);
    labels.push({ text: name, size, color: "#222", anchor: "middle", x: suspended ? lp.x : lp.x + 14 + w / 2, y: suspended ? lp.y - 12 : lp.y + size * 0.35, at: lp });
  };
  drawRod(m.suspended, true);
  drawRod(m.nearby, false);
  // Face the force application points toward the other rod.
  const aCenter = point(m.suspended, m.suspended.forceFraction ?? 0.15);
  const bCenter = point(m.nearby, m.nearby.forceFraction ?? 0.85);
  const facing = (r: ChargedRod, toward: Vec2, fraction: number) => {
    const c = point(r, fraction), n = point(r, fraction, 1);
    const face=m.suspended.charge===m.nearby.charge ? -1:1;
    return point(r, fraction, face*((toward.x - c.x) * (n.x - c.x) + (toward.y - c.y) * (n.y - c.y) >= 0 ? 1 : -1) * r.radius);
  };
  const a = facing(m.suspended, bCenter, m.suspended.forceFraction ?? 0.15), b = facing(m.nearby, aCenter, m.nearby.forceFraction ?? 0.85);
  const length = Math.hypot(b.x - a.x, b.y - a.y) * 0.34;
  const pair = electrostaticForcePair(m.suspended.charge, m.nearby.charge, a, b, length);
  for (const [i, p, v] of [[0, a, pair.onA], [1, b, pair.onB]] as const) {
    const start = pv(p), end = pv({ x: p.x + v.x, y: p.y + v.y });
    const dx = end.x - start.x, dy = end.y - start.y, len = Math.hypot(dx, dy), ux = dx / len, uy = dy / len;
    const h = arrowHead(len * 1.3).length, w = h * 0.36, tail = { x: end.x - ux * h, y: end.y - uy * h };
    out.push(el("line", { "data-force": i === 0 ? "on-suspended" : "on-nearby", x1: start.x, y1: start.y, x2: end.x, y2: end.y, stroke: force, "stroke-width": 2.5, "stroke-dasharray": `${Math.max(0, len - h * 0.8)} ${len + 1}` }));
    const head = [end, { x: tail.x - uy * w, y: tail.y + ux * w }, { x: tail.x + uy * w, y: tail.y - ux * w }];
    out.push(el("path", { d: `M ${head.map(q => `${q.x} ${q.y}`).join(" L ")} Z`, fill: force }));
    strokes.push({ a: start, b: end, hw: 1.25 }); solids.push(head);
    labels.push({ text: "F", size, color: force, anchor: "middle", // Beside its own shaft, on opposite sides for the two forces, so facing arrows cannot swap names.
      x: (start.x + end.x) / 2 - uy * (size * 0.4 + 9), y: (start.y + end.y) / 2 + ux * (size * 0.4 + 9) + size * 0.35, at: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }, also: [start, end] });
  }
  if (m.showRotationCue) {
    // A double-ended curved cue round the thread denotes freedom to turn, not predicted torque.
    const cx = (anchor.x + fork.x) / 2, cy = anchor.y + (fork.y - anchor.y) * 0.5, rx = 34 * scale, ry = 10 * scale, on = (d: number) => ({ x: cx + rx * Math.cos(d * Math.PI / 180), y: cy + ry * Math.sin(d * Math.PI / 180) });
    const arc = Array.from({ length: 57 }, (_, k) => on(-35 + 250 * k / 56));
    out.push(el("path", { d: arc.map((p, k) => `${k ? "L" : "M"} ${p.x} ${p.y}`).join(" "), fill: "none", stroke: "#66717a", "stroke-width": 1.6 }));
    arc.slice(1).forEach((p, k) => strokes.push({ a: arc[k]!, b: p, hw: 0.8 }));
    for (const [tip, from] of [[arc[0]!, arc[5]!], [arc[56]!, arc[51]!]] as const) {
      const l = Math.hypot(tip.x - from.x, tip.y - from.y), ux = (tip.x - from.x) / l, uy = (tip.y - from.y) / l, end = { x: tip.x + ux * 6, y: tip.y + uy * 6 }, h = 10, w = 4;
      const head = [end, { x: end.x - ux * h - uy * w, y: end.y - uy * h + ux * w }, { x: end.x - ux * h + uy * w, y: end.y - uy * h - ux * w }];
      out.push(el("path", { d: `M ${head.map(q => `${q.x} ${q.y}`).join(" L ")} Z`, fill: "#66717a" }));
      solids.push(head);
    }
    const right = on(0);
    labels.push({ text: "free to rotate", size: Math.max(12, 14 * scale), color: "#555", anchor: "start", x: right.x + 16, y: cy + 5, at: right });
  }
  const drawn = out.length;
  placeLabels({ width: m.width, height: m.height, trim: true }, { labels, strokes, solids }, out);
  // What the picture shows in one line, then the model's limits as the caption.
  const ink = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const take = (x: number, y: number) => { ink.x0 = Math.min(ink.x0, x); ink.x1 = Math.max(ink.x1, x); ink.y0 = Math.min(ink.y0, y); ink.y1 = Math.max(ink.y1, y); };
  for (const q of strokes) { take(q.a.x, q.a.y); take(q.b.x, q.b.y); }
  for (const p of solids.flat()) take(p.x, p.y);
  for (const e of out.slice(drawn)) if (e.tag === "text") { const { w, above, below } = textSpan(String(e.children[0]), Number(e.attrs["font-size"])), x = Number(e.attrs.x), y = Number(e.attrs.y), l = e.attrs["text-anchor"] === "middle" ? x - w / 2 : e.attrs["text-anchor"] === "end" ? x - w : x; take(l, y - Math.max(size, above)); take(l + w, y + Math.max(size * 0.3, below)); }
  const lead = ink.y1 + FRAME.gap + 8 + size;
  ink.y1 = lead + 2;
  const caption = "Equal and opposite electric forces · qualitative diagram; suspension forces omitted";
  const title = m.title ? fitLine(labelMarkup(m.title), "title", m.width - 24) : undefined, view = frameOf(ink, m.width, m.height, title?.text, caption, true, { title: title?.size ?? TYPE.title, caption: TYPE.caption }), cx = view.x + view.w / 2;
  if (title) out.push(text(cx, view.titleY, title.text, "#222", title.size, "middle", "Inter, system-ui, sans-serif", "600"));
  out.push(text(cx, lead, pair.interaction === "attraction" ? "Opposite charges attract" : "Like charges repel", "#222", size, "middle"));
  out.push(text(cx, view.captionY, caption, "#555", TYPE.caption, "middle"));
  return finishText(renderSvg(el("g", {}, out), { viewBox: `${view.x} ${view.y} ${view.w} ${view.h}`, width: view.w, height: view.h, background: "#fff", defs: rodDefs }));
}

export function electrostaticRodsArtifact(m: ElectrostaticRodsModel, title = "Charged rods") {
  return withRendering(createArtifact({ kind: "electrostatics", title, model: m }), "svg", { format: "svg", content: renderElectrostaticRods(m), contentType: "image/svg+xml" });
}
