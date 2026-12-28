/**
 * The connector router: random block diagrams whose connectors name only
 * their two ends. The rendered SVG is read back with a separate parser: no
 * line may run through a box, every run is level or plumb, each connector
 * starts and ends on its ports and square to them.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { compose, toolkitRouteOrthogonal } from "../../src/toolkit/index.js";
import type { ElementSpec } from "../../src/toolkit/index.js";
import { model, ok, err, close } from "./helpers.js";
import { svgOracle } from "./parts_helpers.js";
import { SIDES, blockDiagram, insideLength, readSvg } from "./layout_helpers.js";

test("router: random block diagrams route cleanly without an avoid list", () => {
  let clean = 0, crossings = 0;
  const N = 250;
  for (let k = 0; k < N; k++) {
    const { m, links } = blockDiagram(9000 + k), r = compose(m);
    assert.ok(r.ok, `case ${k}: ${JSON.stringify(!r.ok && r.errors.map(e => e.message))}`);
    clean++;
    const svg = readSvg(r.svg);
    for (const l of svg.lines) {
      assert.ok(Math.abs(l.x1 - l.x2) < 0.01 || Math.abs(l.y1 - l.y2) < 0.01, `case ${k}: slanted run ${JSON.stringify(l)}`);
      for (const b of svg.boxes) assert.ok(insideLength(l, { x0: b.x0 + 0.5, y0: b.y0 + 0.5, x1: b.x1 - 0.5, y1: b.y1 - 0.5 }) < 0.5, `case ${k}: a line runs through a box`);
    }
    for (const c of links) {
      const p = r.report.placement!.parts[c.id]!, path = p.path ?? [p.anchors.start!, p.anchors.end!];
      const port = ([id, s]: [string, keyof typeof SIDES]) => { const at = m.elements.find(e => e.id === id)!.at as { x: number; y: number }; return [at.x + SIDES[s][0] * 0.7, at.y + SIDES[s][1] * 0.45] as const; };
      const a = port(c.from), b = port(c.to), n = path.length;
      close(path[0]![0], a[0], 0.002); close(path[0]![1], a[1], 0.002); close(path[n - 1]![0], b[0], 0.002); close(path[n - 1]![1], b[1], 0.002);
      const out = (from: readonly number[], to: readonly number[], s: readonly [number, number]) => (to[0]! - from[0]!) * s[0] + (to[1]! - from[1]!) * s[1];
      assert.ok(out(path[0]!, path[1]!, SIDES[c.from[1]]) > 0.05, `case ${k}: ${c.id} leaves its port outwards`);
      assert.ok(out(path[n - 1]!, path[n - 2]!, SIDES[c.to[1]]) > 0.05, `case ${k}: ${c.id} arrives from outside`);
    }
    crossings += r.report.contacts.filter(c => /cross/.test(c.reason)).length;
  }
  // On the commit before the router was rewritten, 27% of these composed.
  assert.equal(clean, N);
  assert.ok(crossings < N, `${crossings} crossings`);
});

test("router: connectors with labels leave room for them", () => {
  let clean = 0;
  for (let k = 0; k < 120; k++) { const r = compose(blockDiagram(2000 + k, true).m); if (r.ok) { clean++; const c = blockDiagram(2000 + k, true).m.canvas; assert.deepEqual(svgOracle(r.svg, c.width, c.height), []); } else assert.ok(r.errors.every(e => e.code === "E_LABEL_UNPLACEABLE"), JSON.stringify(r.errors.map(e => e.message))); }
  assert.ok(clean >= 118, `${clean} of 120`);
});

test("router: equal models give equal routes, whatever the order of unrelated parts", () => {
  for (let k = 0; k < 25; k++) {
    const { m } = blockDiagram(400 + k), boxes = m.elements.filter(e => e.type !== "connector"), lines = m.elements.filter(e => e.type === "connector");
    const paths = (els: ElementSpec[]) => { const p = compose({ ...m, elements: els }).report.placement!.parts; return lines.map(l => p[l.id]?.path); };
    assert.deepEqual(paths([...boxes, ...lines]), paths([...lines, ...boxes.reverse()]));
  }
});

test("router: parallel connectors between two boxes keep even lanes and do not cross", () => {
  const els: ElementSpec[] = [
    { id: "L", type: "rect", at: { x: -4, y: 0.6 }, w: 1.4, h: 4.6 }, { id: "R", type: "rect", at: { x: 4, y: -0.8 }, w: 1.4, h: 4.6 },
    ...[0, 1, 2, 3].map(k => ({ id: `c${k}`, type: "connector", from: { ref: "L.right", dy: 1.2 - 0.3 * k }, to: { ref: "R.left", dy: 1.2 - 0.3 * k }, route: "orthogonal" }))];
  const r = ok(model(els)), xs = [0, 1, 2, 3].map(k => r.report.placement!.parts[`c${k}`]!.path![1]![0]).sort((a, b) => a - b);
  assert.equal(r.report.contacts.filter(c => /cross/.test(c.reason)).length, 0);
  const gaps = xs.slice(1).map((x, k) => x - xs[k]!);
  assert.ok(gaps.every(g => Math.abs(g - 0.24) < 0.005), `12 px lanes, got ${gaps}`);
});

test("router: fewest bends first, and a Z route turns in the middle of its channel", () => {
  const route = toolkitRouteOrthogonal({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 10, y: 3 }, { x: -1, y: 0 }, [{ x0: -1, y0: -1, x1: 0, y1: 1 }, { x0: 10, y0: 2, x1: 11, y1: 4 }], [], 0.5)!;
  assert.equal(route.length, 4);
  close(route[1]!.x, 5, 1e-9); close(route[2]!.x, 5, 1e-9);
  const corner = toolkitRouteOrthogonal({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 5, y: 5 }, { x: 0, y: -1 }, [], [], 0.5)!;
  assert.deepEqual(corner, [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }]);
});

test("router: goes around text, segments and the title; a frame around both ends is no obstacle", () => {
  const box = (id: string, x: number, y: number): ElementSpec => ({ id, type: "rect", at: { x, y }, w: 1.2, h: 0.8 });
  const c: ElementSpec = { id: "c", type: "connector", from: "A.right", to: "B.left", route: "orthogonal" };
  ok(model([c, box("A", -4, 0), box("B", 4, 0), { id: "t", type: "text", at: { x: 0, y: 0 }, text: "in the way" }]));
  ok(model([c, box("A", -4, 0), box("B", 4, 0), { id: "s", type: "segment", from: { x: 0, y: -1 }, to: { x: 0, y: 1 } }]));
  ok(model([c, box("A", -4, 0), box("B", 4, 0), { id: "frame", type: "rect", at: { x: 0, y: 0 }, w: 11, h: 5 }]));
  const top = ok(model([{ ...c, from: "A.top", to: "B.top" }, box("A", -4, 2.4), box("B", 4, 2.4)], { title: "A title" }));
  assert.ok(top.report.placement!.parts.c!.path!.every(p => p[1] < 3.6), "stays below the title");
});

test("connector via: corners a few pixels off are squared up, real slopes are kept", () => {
  const boxes: ElementSpec[] = [{ id: "A", type: "rect", at: { x: -3.013, y: 1 }, w: 1, h: 1 }, { id: "B", type: "rect", at: { x: 3, y: -2 }, w: 1, h: 1 }];
  const path = (via: { x: number; y: number }[]) => ok(model([...boxes, { id: "c", type: "connector", from: "A.bottom", to: "B.left", route: "orthogonal", via }])).report.placement!.parts.c!.path!;
  assert.deepEqual(path([{ x: -2.95, y: -2.04 }]), [[-3.013, 0.5], [-3.013, -2], [2.5, -2]]);
  assert.deepEqual(path([{ x: -2, y: -2 }])[1], [-2, -2]);
});

test("connector: a wall it is told to avoid but cannot pass is still an error", () => {
  err(model([{ id: "A", type: "roundedBox", at: { x: -2, y: 0 }, w: 1, h: 1 }, { id: "K", type: "roundedBox", at: { x: 2, y: 0 }, w: 3, h: 3, fill: "none" }, { id: "B", type: "roundedBox", at: { x: 2, y: 0 }, w: 1, h: 1 }, { id: "c", type: "connector", from: "A.right", to: "B.left", route: "orthogonal", avoid: ["K"] }]), "E_CONTRADICTORY");
});
