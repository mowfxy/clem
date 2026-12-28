/**
 * Drawing order. Elements are painted in resolution order, except joints: a
 * hinge, support, junction or take-off point is painted after the members it
 * touches, wherever the model lists it, so a beam never covers its pin.
 * Arrows, text and other annotations keep their place.
 */
import { bodyDistance } from "./gate.js";
import type { Body } from "./gate.js";
import { boxesNear } from "./geometry.js";
import type { Resolved } from "./resolver.js";

const JOINTS = new Set(["hinge", "junction", "takeoff", "pinSupport", "rollerSupport"]);
/** Supports carry a pin, so a hinge at the same point goes on top of them. */
const rank = (type: string) => type === "pinSupport" || type === "rollerSupport" ? 1 : 2;
const ANNOTATIONS = new Set(["arrow", "text", "textBlock", "leader", "dimension", "angleArc", "arc", "currentArrow", "moment", "pointLoad", "distributedLoad", "curvedArrow", "doubleArrow", "brace", "legend", "table", "point", "triad", "phasor"]);

export function drawOrder(res: Resolved, bodies: Body[]): string[] {
  const type = (id: string) => res.defs.get(id)!.type, order = [...res.order], byId = new Map(bodies.filter(b => b.kind === "element").map(b => [b.owner, b]));
  const joints = order.filter(id => JOINTS.has(type(id))).sort((a, b) => rank(type(a)) - rank(type(b)));
  for (const j of joints) {
    const body = byId.get(j);
    if (!body) continue;
    const over = order.filter(id => {
      if (id === j || ANNOTATIONS.has(type(id)) || JOINTS.has(type(id)) && rank(type(id)) >= rank(type(j))) return false;
      const o = byId.get(id);
      return !!o && boxesNear(o.box, body.box, 0.5) && bodyDistance(o, body) < 0.5;
    });
    const last = Math.max(-1, ...over.map(id => order.indexOf(id))), at = order.indexOf(j);
    if (last > at) { order.splice(at, 1); order.splice(last, 0, j); }
  }
  return order;
}
