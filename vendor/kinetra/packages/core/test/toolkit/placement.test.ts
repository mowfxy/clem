/**
 * report.placement against the rendered SVG, read back with a separate
 * parser: boxes, circles, connector ends, label boxes and free areas must be
 * where the map says they are.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { compose, TOOLKIT_PART_CATALOG } from "../../src/toolkit/index.js";
import type { ComposeModel, ElementSpec, Placement } from "../../src/toolkit/index.js";
import { model, ok, close } from "./helpers.js";
import { cellModel } from "./parts_helpers.js";
import { blockDiagram, insideLength, overlap, readSvg, rng } from "./layout_helpers.js";

const DIRS = ["proof/", "", "parts/"].map(d => new URL(`../../../../examples/toolkit/${d}`, import.meta.url));
const EXAMPLES = DIRS.flatMap(d => readdirSync(d).filter(f => f.endsWith(".json")).map(f => [f, JSON.parse(readFileSync(new URL(f, d), "utf8")) as ComposeModel] as const));

function consistent(p: Placement, name: string) {
  const { width, height, pxPerWorldUnit: s, world } = p.canvas;
  const cx = (world.xMin + world.xMax) / 2, cy = (world.yMin + world.yMax) / 2, near = (a: number, b: number, why: string) => assert.ok(Math.abs(a - b) <= 0.13, `${name} ${why}: ${a} vs ${b}`);
  for (const [id, part] of Object.entries(p.parts)) {
    near(part.px.x0, width / 2 + (part.box.x0 - cx) * s, id); near(part.px.x1, width / 2 + (part.box.x1 - cx) * s, id);
    near(part.px.y0, height / 2 - (part.box.y1 - cy) * s, id); near(part.px.y1, height / 2 - (part.box.y0 - cy) * s, id);
    assert.ok(part.box.x1 >= part.box.x0 && part.box.y1 >= part.box.y0, `${name} ${id}`);
  }
}

test("placement: boxes, circles, lines and anchors match the SVG on random models", () => {
  for (let k = 0; k < 120; k++) {
    const r = rng(31000 + k), els: ElementSpec[] = [], at = (i: number) => ({ x: (i % 4) * 3 + 1 + r(), y: Math.floor(i / 4) * 2.4 + 1 + r() * 0.8 });
    for (let i = 0; i < 9; i++) els.push(r() < 0.5 ? { id: `e${i}`, type: "rect", at: at(i), w: 0.5 + r(), h: 0.4 + r() * 0.6, label: "L_1" } : r() < 0.5 ? { id: `e${i}`, type: "circle", at: at(i), r: 0.3 + r() * 0.3 } : { id: `e${i}`, type: "segment", from: at(i), to: { ref: "e0.center", dx: 0, dy: 0 }, mayTouch: Array.from({ length: 9 }, (_, j) => `e${j}`) });
    if (els[0]!.type === "segment") els[0] = { id: "e0", type: "point", at: at(0) };
    const all = els.filter(e => e.type !== "segment").slice(0, 9), m: ComposeModel = { canvas: { width: 700, height: 480, world: { xMin: 0, xMax: 13, yMin: 0, yMax: 8.5 } }, elements: all };
    const res = ok(m), p = res.report.placement!, svg = readSvg(res.svg);
    consistent(p, `case ${k}`);
    const rects = all.filter(e => e.type === "rect"), circles = all.filter(e => e.type === "circle");
    rects.forEach((e, i) => { const q = p.parts[e.id]!.px, b = svg.boxes[i]!; for (const c of ["x0", "y0", "x1", "y1"] as const) close(q[c], b[c], 0.06); });
    circles.forEach((e, i) => { const q = p.parts[e.id]!.px, c = svg.circles.filter(o => o.r > 3.01)[i]!; close((q.x0 + q.x1) / 2, c.cx, 0.06); close((q.x1 - q.x0) / 2, c.r, 0.06); close((q.y0 + q.y1) / 2, c.cy, 0.06); });
    for (const e of all) { const o = p.parts[e.id]!.anchors.center!, a = e.at as { x: number; y: number }; close(o[0], a.x, 0.002); close(o[1], a.y, 0.002); }
    assert.equal(p.labels.length, rects.length);
    p.labels.forEach(l => assert.ok(svg.texts.some(t => t.x >= l.px.x0 - 0.1 && t.x <= l.px.x1 && t.y > l.px.y0 && t.y < l.px.y1), `case ${k}: label of ${l.of}`));
  }
});

test("placement: free areas hold nothing the SVG draws, on examples and fuzz models", () => {
  const models: (readonly [string, ComposeModel])[] = [...EXAMPLES, ...Array.from({ length: 60 }, (_, k) => [`fuzz ${k}`, blockDiagram(77 + k, true).m] as const)];
  let areas = 0;
  for (const [name, m] of models) {
    const r = compose(m);
    assert.ok(r.ok, name);
    if (!r.ok) continue;
    const p = r.report.placement!, svg = readSvg(r.svg), s = p.canvas.pxPerWorldUnit, w = p.canvas.world;
    consistent(p, name);
    assert.ok(p.free.length <= 5);
    const px = p.free.map(f => ({ x0: p.canvas.width / 2 + (f.x0 - (w.xMin + w.xMax) / 2) * s, x1: p.canvas.width / 2 + (f.x1 - (w.xMin + w.xMax) / 2) * s, y0: p.canvas.height / 2 - (f.y1 - (w.yMin + w.yMax) / 2) * s, y1: p.canvas.height / 2 - (f.y0 - (w.yMin + w.yMax) / 2) * s }));
    px.forEach((f, i) => {
      areas++;
      assert.ok(f.x0 >= -0.2 && f.y0 >= -0.2 && f.x1 <= p.canvas.width + 0.2 && f.y1 <= p.canvas.height + 0.2, `${name}: free area on the canvas`);
      const core = { x0: f.x0 + 0.3, y0: f.y0 + 0.3, x1: f.x1 - 0.3, y1: f.y1 - 0.3 };
      if (i) assert.ok((p.free[i]!.x1 - p.free[i]!.x0) * (p.free[i]!.y1 - p.free[i]!.y0) <= (p.free[i - 1]!.x1 - p.free[i - 1]!.x0) * (p.free[i - 1]!.y1 - p.free[i - 1]!.y0) * 1.001, `${name}: biggest first`);
      for (const q of px.slice(0, i)) assert.ok(!overlap(core, q), `${name}: free areas are separate`);
      for (const l of svg.lines) if (!/stroke="#eee"/.test(r.svg)) assert.equal(insideLength(l, core), 0, `${name}: line in a free area`);
      for (const c of svg.circles) if (c.r < 40) assert.ok(!(c.cx > core.x0 && c.cx < core.x1 && c.cy > core.y0 && c.cy < core.y1), `${name}: circle in a free area`);
      // The title and caption follow the drawing's frame, so their fixed strips are what must stay free of parts.
      const lines = (t: { size: number; text: string }) => (m.title !== undefined && t.size >= 14) || (r.report.caption !== undefined && t.text.trim() === r.report.caption);
      if (m.title !== undefined) assert.ok(core.y0 >= 17 || core.x1 < p.canvas.width / 2 - 20 || core.x0 > p.canvas.width / 2 + 20, `${name}: free area over the title's strip`);
      for (const t of svg.texts.filter(t => !lines(t))) assert.ok(!(t.x > core.x0 && t.x < core.x1 && t.y > core.y0 && t.y < core.y1), `${name}: text "${t.text}" in a free area`);
    });
  }
  assert.ok(areas > 200);
});

test("placement: every part of the library gets a box that holds its drawing", () => {
  for (const { type } of TOOLKIT_PART_CATALOG) {
    const r = compose(cellModel(type, 1, 60));
    assert.ok(r.ok, type);
    const p = r.report.placement!;
    consistent(p, type);
    assert.ok(p.parts.p, type);
    const all = Object.values(p.parts).map(q => q.px).reduce((a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) }));
    const svg = readSvg(r.ok ? r.svg : "");
    for (const l of svg.lines) assert.ok(Math.min(l.x1, l.x2) >= all.x0 - 0.1 && Math.max(l.x1, l.x2) <= all.x1 + 0.1 && Math.min(l.y1, l.y2) >= all.y0 - 0.1 && Math.max(l.y1, l.y2) <= all.y1 + 0.1, `${type}: line outside the box`);
    for (const g of svg.polygons) for (const [x, y] of g) assert.ok(x >= all.x0 - 0.1 && x <= all.x1 + 0.1 && y >= all.y0 - 0.1 && y <= all.y1 + 0.1, `${type}: polygon outside the box`);
  }
});

test("placement: failures after resolving carry the full map, failures while resolving the parts so far", () => {
  const a: ElementSpec = { id: "a", type: "rect", at: { x: 0, y: 0 }, w: 1, h: 1 }, b: ElementSpec = { id: "b", type: "rect", at: { x: 0.5, y: 0 }, w: 1, h: 1 };
  const hit = compose(model([a, b]));
  assert.ok(!hit.ok && hit.errors[0]!.code === "E_COLLISION");
  assert.deepEqual(Object.keys(hit.report.placement!.parts), ["a", "b"]);
  assert.ok(hit.report.placement!.free.length > 0);
  const check = compose(model([a], { checks: [{ type: "equal", left: 1, right: 2 }] }));
  assert.ok(!check.ok && check.report.placement!.parts.a);
  const label = compose(model([{ ...a, label: { text: "x", position: "right" } }, { id: "c", type: "rect", at: { x: 1.2, y: 0 }, w: 1, h: 1 }]));
  assert.ok(!label.ok && label.report.placement!.parts.c);
  const half = compose(model([a, { id: "z", type: "rect", w: 1, h: 1 }]));
  assert.ok(!half.ok && half.errors[0]!.code === "E_UNDERCONSTRAINED");
  assert.deepEqual(Object.keys(half.report.placement!.parts), ["a"]);
  assert.equal(compose({} as ComposeModel).report.placement, undefined);
});

test("placement: decorations are left out of `body`, leaders are marked, numbers stay short", () => {
  const r = ok(model([{ id: "s", type: "state", at: { x: 0, y: 0 }, r: 0.5, initial: 180 }]));
  const p = r.report.placement!.parts.s!;
  assert.deepEqual(p.body, { x0: -0.5, y0: -0.5, x1: 0.5, y1: 0.5 });
  assert.ok(p.box.x0 < -1 && p.box.x1 === 0.5);
  assert.ok(!/\d\.\d{5,}/.test(JSON.stringify(ok(EXAMPLES[0]![1]).report.placement)), "no long decimals");
  const forced = ok(model([{ id: "p", type: "point", at: { x: 0, y: 0 }, label: { text: "far", candidates: ["right"] } }, { id: "w", type: "rect", at: { x: 0.8, y: 0 }, w: 1, h: 0.6 }]));
  assert.deepEqual(forced.report.placement!.labels.map(l => [l.of, l.position, l.leader]), [["p", "leader", true]]);
});

test("no-overlap promise: a dense random model composes exactly when its boxes are clear of each other", () => {
  let good = 0, bad = 0;
  for (let k = 0; k < 400; k++) {
    const r = rng(64000 + k), n = 2 + Math.floor(r() * 4), B = Array.from({ length: n }, () => ({ x: 1 + r() * 8, y: 1 + r() * 6, w: 0.6 + r() * 1.4, h: 0.5 + r() }));
    const m: ComposeModel = { canvas: { width: 500, height: 400, world: { xMin: 0, xMax: 10, yMin: 0, yMax: 8 } }, elements: B.map((b, i) => ({ id: `b${i}`, type: "block", at: { x: b.x, y: b.y }, w: b.w, h: b.h })) };
    // Judged here from the raw numbers: outlines are 1.6 px wide and need 0.5 px between them.
    let clear = Infinity, edge = Infinity;
    B.forEach((a, i) => {
      edge = Math.min(edge, a.x - a.w / 2, 10 - a.x - a.w / 2, a.y - a.h / 2, 8 - a.y - a.h / 2);
      B.slice(0, i).forEach(b => { const dx = Math.abs(a.x - b.x) - (a.w + b.w) / 2, dy = Math.abs(a.y - b.y) - (a.h + b.h) / 2; clear = Math.min(clear, dx > 0 && dy > 0 ? Math.hypot(dx, dy) : Math.max(dx, dy)); });
    });
    const px = clear * 50;
    if (Math.abs(px - 2.1) < 0.1 || edge * 50 < 0.9) continue;
    const res = compose(m);
    assert.equal(res.ok, px > 2.1, `case ${k}: clearance ${px} px, ${JSON.stringify(!res.ok && res.errors.map(e => e.message))}`);
    if (res.ok) { good++; const b = readSvg(res.svg).boxes; for (let i = 0; i < b.length; i++) for (let j = 0; j < i; j++) assert.ok(!overlap(b[i]!, b[j]!)); } else { bad++; assert.ok(Object.keys(res.report.placement!.parts).length === n); }
  }
  assert.ok(good > 80 && bad > 80, `${good} clear, ${bad} overlapping`);
});
