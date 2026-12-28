/** Relations measure nominal sizes, labels are centred on what they label, joints are drawn over their members. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { compose, TOOLKIT_PART_CATALOG } from "../../src/toolkit/index.js";
import type { ElementSpec } from "../../src/toolkit/index.js";
import { formatLabelMarkup, measureLabelWidth } from "../../src/toolkit/text_metrics.js";
import { close, model, ok, origin } from "./helpers.js";
import { readSvg } from "./layout_helpers.js";

test("relations: a chain of ten parts lands exactly where the arithmetic says, for every outlined kit part", () => {
  const kinds: [string, Record<string, unknown>, number, number][] = [["roundedBox", { w: 0.6, h: 0.5, text: "a" }, 0.6, 0.5], ["circleNode", { r: 0.3 }, 0.6, 0.6], ["state", { r: 0.3 }, 0.6, 0.6], ["rect", { w: 0.6, h: 0.5 }, 0.6, 0.5]];
  for (const [type, props, w, h] of kinds) for (const [rel, dx, dy] of [["rightOf", w + 0.4, 0], ["leftOf", -w - 0.4, 0], ["above", 0, h + 0.4], ["below", 0, -h - 0.4]] as const) {
    const els = Array.from({ length: 10 }, (_, k) => ({ id: `p${k}`, type, ...props, ...(k ? { place: { [rel]: `p${k - 1}`, gap: 0.4 } } : { at: { x: 0, y: 0 } }) })) as ElementSpec[];
    const r = ok({ canvas: { width: 1200, height: 1200, world: { xMin: -12, xMax: 12, yMin: -12, yMax: 12 } }, elements: els });
    for (let k = 0; k < 10; k++) { close(origin(r, `p${k}`).x, k * dx); close(origin(r, `p${k}`).y, k * dy); }
  }
});

test("relations: rings and start arrows do not shift a chain; row and column gaps are exact", () => {
  const p = ok({ canvas: { width: 900, height: 200, world: { xMin: 0, xMax: 18, yMin: 0, yMax: 4 } }, elements: Array.from({ length: 11 }, (_, k) => ({ id: `p${k}`, type: "roundedBox", w: 1, h: 0.6, ...(k ? { place: { rightOf: `p${k - 1}`, gap: 0.5 } } : { at: { x: 1, y: 1 } }) })) as ElementSpec[] });
  close(origin(p, "p10").x, 16, 1e-9);
  const s = ok(model([0, 1, 2, 3].map(k => ({ id: `s${k}`, type: "state", r: 0.4, accepting: k === 2, ...(k === 1 ? { initial: 90 } : {}), ...(k ? { place: { rightOf: `s${k - 1}`, gap: 1 } } : { at: { x: -3, y: 0 }, initial: 180 }) })) as ElementSpec[]));
  for (let k = 0; k < 4; k++) { close(origin(s, `s${k}`).x, -3 + 1.8 * k); close(origin(s, `s${k}`).y, 0); }
  for (const type of ["row", "column"]) {
    const ids = Array.from({ length: 6 }, (_, k) => `q${k}`), r = ok(model([...ids.map(id => ({ id, type: "roundedBox", w: 0.6, h: 0.6 })), { id: "L", type, items: ids, gap: 0.4, at: { x: 0, y: 0 } }]));
    for (let k = 1; k < 6; k++) { const a = origin(r, ids[k - 1]!), b = origin(r, ids[k]!); close(type === "row" ? b.x - a.x : a.y - b.y, 1); }
  }
});

test("relations: parts placed with no gap still collide, because collision shapes keep the stroke", () => {
  const r = compose(model([{ id: "a", type: "roundedBox", at: { x: 0, y: 0 }, w: 1, h: 1 }, { id: "b", type: "roundedBox", place: { rightOf: "a" }, w: 1, h: 1 }]));
  assert.ok(!r.ok && r.errors[0]!.code === "E_COLLISION");
});

test("labels: above, below and inside a part they are centred on it, whatever their length", () => {
  for (const type of ["block", "roundedBox"]) for (const position of ["above", "below", "center"] as const) for (const text of ["N", "F_N = mg cos θ", "illicit fill", "WWMM", "a^2 + b_{max}"]) {
    const r = ok(model([{ id: "b", type, at: { x: 0.3, y: 0 }, w: 2.4, h: 1, label: { text, position } }])), t = readSvg(r.svg).texts[0]!;
    close(t.x + measureLabelWidth(formatLabelMarkup(text), t.size) / 2, 315, 0.1);
  }
});

test("joints are painted over the members they touch, whatever the order in the model", () => {
  const hinge: ElementSpec = { id: "h", type: "hinge", at: { x: 0, y: 0 } }, pin: ElementSpec = { id: "s", type: "pinSupport", at: { x: -3, y: 0 } };
  const beams: ElementSpec[] = [{ id: "b1", type: "beam", from: { x: -3, y: 0 }, to: { x: 0, y: 0 }, mayTouch: ["h", "s", "b2"] }, { id: "b2", type: "beam", from: { x: 0, y: 0 }, to: { x: 3, y: 0 }, mayTouch: ["h"] }];
  const orders = [[hinge, pin, ...beams], [...beams, hinge, pin], [beams[0]!, hinge, beams[1]!, pin], [pin, beams[1]!, beams[0]!, hinge]];
  for (const els of orders) {
    const svg = ok(model(els)).svg, at = (re: RegExp) => { const all = [...svg.matchAll(re)].map(m => m.index!); assert.ok(all.length, String(re)); return all; };
    const circles = at(/<ellipse [^>]*>/g), bars = [...svg.matchAll(/<(polygon|rect) [^>]*stroke="#526873"[^>]*>/g)].map(m => m.index!);
    assert.equal(circles.length, 2);
    assert.ok(circles.every(c => bars.every(b => b < c)), "pins after every beam and support body");
  }
  // An arrow listed after the hinge stays on top of it.
  const svg = ok(model([hinge, ...beams, { id: "F", type: "force", from: { x: 0, y: 1 }, to: "h.center", mayTouch: ["h", "b1", "b2"] }].map(e => e.id === "b1" ? { ...e, mayTouch: ["h", "b2"] } : e) as ElementSpec[])).svg;
  assert.ok(svg.lastIndexOf("<ellipse") < svg.lastIndexOf("marker-end"));
});

test("drawing order only changes for joints", () => {
  assert.ok(TOOLKIT_PART_CATALOG.some(p => p.type === "hinge"));
  const els: ElementSpec[] = [{ id: "a", type: "block", at: { x: 0, y: 0 }, w: 2, h: 2, mayTouch: ["b"] }, { id: "b", type: "block", at: { x: 0.5, y: 0 }, w: 1, h: 1 }];
  const boxes = readSvg(ok(model(els)).svg).boxes;
  assert.ok(boxes[0]!.x1 - boxes[0]!.x0 > boxes[1]!.x1 - boxes[1]!.x0);
});
