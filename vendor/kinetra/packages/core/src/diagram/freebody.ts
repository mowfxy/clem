/**
 * Free-body diagram. The canonical model is a structured physical scene:
 * a body, a coordinate frame, applied forces (vector with magnitude, direction,
 * application point), and a list of constraint normals / frictions. The
 * renderer derives vector components from the structured model.
 */

import { createArtifact, withRendering } from "../artifacts.js";
import { addShape, hatchShapes, headShape, newScene2D, renderScene2D, sceneTransform } from "./scene2d.js";
import { LINE, TYPE } from "./visual.js";
import type { Scene2DModel } from "./scene2d.js";
import type { Vec2, Color } from "./primitives.js";

export interface FBDModel {
  /** Position of the body (centroid) in world coordinates. */
  bodyPosition: Vec2;
  /** Size of the body (used for rendering a labeled box). */
  bodySize: { w: number; h: number };
  /** Body label. */
  bodyLabel?: string;
  /** Coordinate frame orientation in degrees. 0 means +x right, +y up. */
  frameAngleDeg: number;
  /** World units per unit force. Defaults to one common scale that fits. */
  forceScale?: number;
  showComponents?: boolean;
  bodyAngleDeg?: number;
  /** Forces in world coordinates. */
  forces: FBDForce[];
  /** Optional constraint normals (e.g., wall reaction). */
  constraints?: FBDConstraint[];
  /** Optional velocity vector. */
  velocity?: Vec2;
  /** Optional acceleration vector. */
  acceleration?: Vec2;
  /** Optional dimensions. */
  dimensions?: { from: Vec2; to: Vec2; label: string }[];
  /** Optional annotations. */
  annotations?: { at: Vec2; text: string }[];
  /** Frame labels. */
  frameLabels?: { x: string; y: string };
  /** World bounds for the view. */
  world: { xMin: number; xMax: number; yMin: number; yMax: number };
  /** Viewport size. */
  width: number; height: number;
}

export interface FBDForce {
  /** Application point (world coords). */
  point: Vec2;
  /** Vector components in world coordinates. */
  components: Vec2;
  /** Force magnitude (used for the label). */
  magnitude: number;
  /** Unit symbol. */
  unit: string;
  /** Label. Defaults to "F" + index. */
  label?: string;
  color?: Color;
}

export interface FBDConstraint {
  kind: "surface" | "wall-v" | "wall-h" | "string" | "spring";
  /** Reference point on the body where the constraint applies. */
  point: Vec2;
  /** Reference point outside the body. */
  externalPoint: Vec2;
  label?: string;
}

const DEG = Math.PI / 180;

export function validateFBD(m: FBDModel): void {
  if (![m.bodyPosition.x, m.bodyPosition.y, m.bodySize.w, m.bodySize.h, m.frameAngleDeg, m.bodyAngleDeg ?? 0].every(Number.isFinite)) throw new Error("FBD: body and frame must be finite");
  if (m.forceScale !== undefined && (!Number.isFinite(m.forceScale) || m.forceScale <= 0)) throw new Error("FBD: forceScale must be positive and finite");
  if (m.bodySize.w <= 0 || m.bodySize.h <= 0) throw new Error("FBD: body size must be positive");
  for (const f of m.forces) {
    if (![f.point.x, f.point.y, f.components.x, f.components.y, f.magnitude].every(Number.isFinite) || f.magnitude < 0) throw new Error("FBD: forces must be finite with nonnegative magnitude");
    if (Math.abs(magnitudeFromComponents(f.components) - f.magnitude) > 1e-6 * Math.max(1, f.magnitude)) {
      throw new Error(`FBD: force ${f.label ?? ""} magnitude ${f.magnitude} != components |${f.components.x}|${f.components.y}|`);
    }
  }
}

export function magnitudeFromComponents(v: Vec2): number {
  return Math.hypot(v.x, v.y);
}

export function componentsFromPolar(magnitude: number, angleDeg: number): Vec2 {
  return { x: magnitude * Math.cos(angleDeg * DEG), y: magnitude * Math.sin(angleDeg * DEG) };
}

export function angleFromComponents(v: Vec2): number {
  return (Math.atan2(v.y, v.x) / DEG + 360) % 360;
}

export function buildSceneFromFBD(m: FBDModel): Scene2DModel {
  validateFBD(m);
  const maxForce = Math.max(1, ...m.forces.map(f => f.magnitude));
  let fittedScale = Math.min(m.world.xMax-m.world.xMin, m.world.yMax-m.world.yMin)*0.27/maxForce;
  for (const f of m.forces) for (const [p,v,min,max] of [[f.point.x,f.components.x,m.world.xMin,m.world.xMax],[f.point.y,f.components.y,m.world.yMin,m.world.yMax]]) {
    if (v !== 0) fittedScale = Math.min(fittedScale, Math.max(0, (v > 0 ? max-p:p-min)*0.8/Math.abs(v)));
  }
  if (fittedScale <= 0) throw new Error("FBD: force application points must lie inside world bounds");
  const forceScale=m.forceScale ?? fittedScale;
  const s = newScene2D({ width: m.width, height: m.height, world: m.world, trim: true });
  const px = 1 / sceneTransform(s).sx;
  s.caption = "Force arrows share one scale; components refer to the displayed frame";
  // Body box
  if (m.bodyAngleDeg) {
    const a=m.bodyAngleDeg*DEG;
    addShape(s,{kind:"polygon",points:[[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,y])=>({x:m.bodyPosition.x+x*m.bodySize.w/2*Math.cos(a)-y*m.bodySize.h/2*Math.sin(a),y:m.bodyPosition.y+x*m.bodySize.w/2*Math.sin(a)+y*m.bodySize.h/2*Math.cos(a)})),fill:"#cfe4ff",stroke:"#1f4f8b",shade:"down"});
  } else addShape(s, { kind: "rect", origin: { x: m.bodyPosition.x - m.bodySize.w / 2, y: m.bodyPosition.y - m.bodySize.h / 2 }, size: m.bodySize, fill: "#cfe4ff", stroke: "#1f4f8b", shade: "down" });
  if (m.bodyLabel) {
    // Named just below its lowest edge; the placer moves it round the body when a force leaves there.
    const a = (m.bodyAngleDeg ?? 0) * DEG, reach = Math.abs(Math.sin(a)) * m.bodySize.w / 2 + Math.abs(Math.cos(a)) * m.bodySize.h / 2;
    addShape(s, { kind: "label", at: { x: m.bodyPosition.x, y: m.bodyPosition.y - reach }, text: m.bodyLabel, color: "#1f4f8b", anchor: "middle", offset: { dx: 0, dy: 20 } });
  }
  // Coordinate frame at body center
  const ax = m.frameAngleDeg;
  // Frame arrow radius: extend outside the body but stay within world bounds.
  // Use min(bodySize*0.6, quarter-world-span) so very large bodies still fit.
  const xSpan = m.world.xMax - m.world.xMin;
  const ySpan = m.world.yMax - m.world.yMin;
  const maxR = Math.min(xSpan, ySpan) * 0.35;
  const r = Math.min(Math.max(m.bodySize.w, m.bodySize.h) * 0.6 + 4, maxR);
  // Reference axes are thinner than any force, and start beyond a force that lies along them.
  for (const [deg, name] of [[ax, m.frameLabels?.x ?? "x"], [ax + 90, m.frameLabels?.y ?? "y"]] as const) {
    const u = { x: Math.cos(deg * DEG), y: Math.sin(deg * DEG) };
    let from = 0;
    for (const f of m.forces) {
      const p = { x: f.point.x - m.bodyPosition.x, y: f.point.y - m.bodyPosition.y }, v = { x: f.components.x * forceScale, y: f.components.y * forceScale }, len = Math.hypot(v.x, v.y);
      if (len < px || Math.abs(p.x * u.y - p.y * u.x) > 3 * px || Math.abs(v.x * u.y - v.y * u.x) > 3 * px) continue;
      from = Math.max(from, p.x * u.x + p.y * u.y, (p.x + v.x) * u.x + (p.y + v.y) * u.y);
    }
    if (from > 0) from += 4 * px;
    const to = Math.max(r, from + 30 * px);
    addShape(s, { kind: "vector", at: { x: m.bodyPosition.x + from * u.x, y: m.bodyPosition.y + from * u.y }, v: { x: (to - from) * u.x, y: (to - from) * u.y }, label: name, color: "#66717a", dashed: true, width: LINE.secondary });
  }
  // Forces
  m.forces.forEach((f, i) => {
    const v={x:f.components.x*forceScale,y:f.components.y*forceScale};
    if (m.showComponents) {
      const a=m.frameAngleDeg*DEG, projection=v.x*Math.cos(a)+v.y*Math.sin(a);
      const corner={x:f.point.x+projection*Math.cos(a),y:f.point.y+projection*Math.sin(a)};
      addShape(s,{kind:"segment",from:f.point,to:corner,color:"#888",dashed:true,width:LINE.construction});
      addShape(s,{kind:"segment",from:corner,to:{x:f.point.x+v.x,y:f.point.y+v.y},color:"#888",dashed:true,width:LINE.construction});
    }
    addShape(s, { kind: "vector", at: f.point, v, label: (f.label ?? `F${i + 1}`) + ` = ${Number(f.magnitude.toFixed(2))} ${f.unit}`, color: f.color ?? "#c0392b" });
  });
  // The point each force acts at.
  for (const p of new Map(m.forces.map(f => [`${f.point.x},${f.point.y}`, f.point])).values()) addShape(s, { kind: "circle", center: p, r: 2.6 * px, fill: "#222", stroke: "none" });
  // Constraints
  for (const c of m.constraints ?? []) {
    addShape(s, { kind: "segment", from: c.point, to: c.externalPoint, color: "#666", width: c.kind === "surface" ? LINE.body : LINE.secondary, dashed: c.kind !== "surface" });
    if (c.kind === "surface") {
      const dx = c.externalPoint.x - c.point.x, dy = c.externalPoint.y - c.point.y, len = Math.hypot(dx, dy);
      // Hatched on the side facing away from the body.
      const n = { x: -dy / (len || 1), y: dx / (len || 1) }, away = (c.point.x - m.bodyPosition.x) * n.x + (c.point.y - m.bodyPosition.y) * n.y < 0 ? -1 : 1;
      if (len > 0) for (const h of hatchShapes(s, c.point, c.externalPoint, { x: n.x * away, y: n.y * away })) addShape(s, h);
    }
    if (c.label) addShape(s, { kind: "label", at: { x: (c.point.x + c.externalPoint.x) / 2, y: (c.point.y + c.externalPoint.y) / 2 }, text: c.label, color: "#444", anchor: "middle" });
  }
  if (m.velocity) addShape(s, { kind: "vector", at: m.bodyPosition, v: m.velocity, label: "v", color: "#117a3a" });
  if (m.acceleration) addShape(s, { kind: "vector", at: m.bodyPosition, v: m.acceleration, label: "a", color: "#7a3a11" });
  for (const d of m.dimensions ?? []) {
    const v = { x: d.to.x - d.from.x, y: d.to.y - d.from.y }, len = Math.hypot(v.x, v.y);
    addShape(s, { kind: "segment", from: d.from, to: d.to, color: "#444", width: LINE.dimension });
    if (len > 24 * px) {
      const n = { x: -v.y / len * 6 * px, y: v.x / len * 6 * px };
      for (const [p, k] of [[d.from, -1], [d.to, 1]] as const) {
        addShape(s, headShape(s, p, { x: v.x * k, y: v.y * k }, "#444", 9));
        addShape(s, { kind: "segment", from: { x: p.x - n.x, y: p.y - n.y }, to: { x: p.x + n.x, y: p.y + n.y }, color: "#444", width: LINE.dimension });
      }
    }
    addShape(s, { kind: "label", at: { x: (d.from.x + d.to.x) / 2, y: (d.from.y + d.to.y) / 2 }, offset: { dx: 0, dy: -8 }, text: d.label, color: "#444", anchor: "middle" });
  }
  for (const a of m.annotations ?? []) {
    addShape(s, { kind: "label", at: a.at, text: a.text, color: "#333", size: TYPE.label, anchor: "middle" });
  }
  return s;
}

export function renderFBD(m: FBDModel): string {
  validateFBD(m);
  return renderScene2D(buildSceneFromFBD(m));
}

export function fbdArtifact(m: FBDModel, title = "Free-body diagram"): ReturnType<typeof createArtifact<"free-body", FBDModel>> {
  const a = createArtifact({ kind: "free-body", title, model: m });
  return withRendering(a, "svg", { format: "svg", content: renderFBD(m), contentType: "image/svg+xml" });
}
