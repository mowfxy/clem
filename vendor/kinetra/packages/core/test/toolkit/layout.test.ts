/** Rows, columns, grids and groups; relation offsets; body measurements; canvas anchors. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { compose } from "../../src/toolkit/index.js";
import type { ComposeModel, ElementSpec } from "../../src/toolkit/index.js";
import { close, err, model, ok, origin } from "./helpers.js";
import { overlap, readSvg, rng } from "./layout_helpers.js";

const rect = (id: string, w = 1, h = 0.6, extra: Partial<ElementSpec> = {}): ElementSpec => ({ id, type: "rect", w, h, ...extra });
const at = (x: number, y: number) => ({ x, y });

test("row: equal gaps from the body, centred on its position", () => {
  const r = ok(model([{ id: "a", type: "state", r: 0.4, initial: 180 }, { id: "b", type: "state", r: 0.6, accepting: true }, rect("c", 1.4), { id: "row", type: "row", items: ["a", "b", "c"], gap: 0.8, at: at(1, 0.5) }]));
  const p = r.report.placement!.parts, B = (id: string) => p[id]!.body ?? p[id]!.box;
  close(B("b").x0 - B("a").x1, 0.8, 0.002); close(B("c").x0 - B("b").x1, 0.8, 0.002);
  close((B("a").x0 + B("c").x1) / 2, 1, 0.002);
  for (const id of ["a", "b", "c"]) close((B(id).y0 + B(id).y1) / 2, 0.5, 0.002);
  assert.deepEqual(p.row!.items, ["a", "b", "c"]);
});

test("row and column: pitch, span and align", () => {
  const xs = (extra: Partial<ElementSpec>, type = "row") => { const r = ok(model([rect("a", 1, 0.4), rect("b", 2, 0.8), rect("c", 0.6, 1.2), { id: "k", type, items: ["a", "b", "c"], at: at(0, 0), ...extra }])); return ["a", "b", "c"].map(i => origin(r, i)); };
  const p = xs({ pitch: 2 }); close(p[1]!.x - p[0]!.x, 2); close(p[2]!.x - p[1]!.x, 2);
  const s = xs({ span: 8 }); close(s[0]!.x - 0.5, -4); close(s[2]!.x + 0.3, 4); close(s[1]!.x - 1 - s[0]!.x - 0.5, s[2]!.x - 0.3 - s[1]!.x - 1);
  const t = xs({ align: "top" }).map((o, i) => o.y + [0.2, 0.4, 0.6][i]!); close(t[0]!, t[1]!); close(t[1]!, t[2]!);
  const c = xs({ gap: 0.5, align: "left" }, "column"); assert.ok(c[0]!.y > c[1]!.y && c[1]!.y > c[2]!.y, "top to bottom"); close(c[0]!.x - 0.5, c[1]!.x - 1); close(c[0]!.y - 0.2 - (c[1]!.y + 0.4), 0.5);
  err(model([rect("a", 2), rect("b", 2), { id: "k", type: "row", items: ["a", "b"], pitch: 1, at: at(0, 0) }]), "E_INVALID_VALUE");
  err(model([rect("a", 2), rect("b", 2), { id: "k", type: "row", items: ["a", "b"], span: 3, at: at(0, 0) }]), "E_INVALID_VALUE");
  err(model([rect("a"), rect("b"), { id: "k", type: "row", items: ["a", "b"], span: 3, gap: 1, at: at(0, 0) }]), "E_SCHEMA");
});

test("random rows, columns and grids: gaps are equal, items are aligned and never overlap (read from the SVG)", () => {
  for (let k = 0; k < 150; k++) {
    const r = rng(5000 + k), n = 2 + Math.floor(r() * 6), type = ["row", "column", "gridLayout"][k % 3]!, gap = 0.2 + Math.round(r() * 8) / 10, cols = 2 + Math.floor(r() * 2);
    const els = Array.from({ length: n }, (_, i) => rect(`i${i}`, 0.4 + Math.round(r() * 10) / 10, 0.4 + Math.round(r() * 6) / 10));
    const m: ComposeModel = { canvas: { width: 900, height: 900, world: { xMin: 0, xMax: 18, yMin: 0, yMax: 18 } }, elements: [{ id: "L", type, items: els.map(e => e.id), gap, ...(type === "gridLayout" ? { columns: cols } : {}), at: "canvas.center" }, ...els] };
    const boxes = readSvg(ok(m).svg).boxes;
    assert.equal(boxes.length, n);
    for (let a = 0; a < n; a++) for (let b = 0; b < a; b++) assert.ok(!overlap(boxes[a]!, boxes[b]!), `case ${k}`);
    if (type === "row") boxes.slice(1).forEach((b, i) => { close(b.x0 - boxes[i]!.x1, gap * 50, 0.05); close(b.y0 + b.y1, boxes[i]!.y0 + boxes[i]!.y1, 0.05); });
    if (type === "column") boxes.slice(1).forEach((b, i) => { close(b.y0 - boxes[i]!.y1, gap * 50, 0.05); close(b.x0 + b.x1, boxes[i]!.x0 + boxes[i]!.x1, 0.05); });
    if (type === "gridLayout") boxes.forEach((b, i) => { if (i >= cols) close(b.x0 + b.x1, boxes[i - cols]!.x0 + boxes[i - cols]!.x1, 0.05); if (i % cols) close(b.y0 + b.y1, boxes[i - 1]!.y0 + boxes[i - 1]!.y1, 0.05); });
    const all = { x0: Math.min(...boxes.map(b => b.x0)), x1: Math.max(...boxes.map(b => b.x1)) };
    if (type !== "gridLayout") close((all.x0 + all.x1) / 2, 450, 0.05);
  }
});

test("grid: empty cells, uniform cells, separate gaps", () => {
  const r = ok(model([rect("a", 1), rect("b", 2), rect("c", 1), { id: "g", type: "gridLayout", columns: 2, items: ["a", null, "b", "c"], columnGap: 1, rowGap: 0.5, uniform: true, at: at(0, 0) }]));
  close(origin(r, "a").x, origin(r, "b").x); close(origin(r, "c").x - origin(r, "b").x, 3); close(origin(r, "a").y - origin(r, "b").y, 1.1);
  err(model([rect("a"), { id: "g", type: "gridLayout", items: ["a"], at: at(0, 0) }]), "E_SCHEMA");
});

test("group: moves its items as one piece, whatever is attached follows", () => {
  const parts: ElementSpec[] = [rect("a", 2, 1, { at: at(0, 0) }), { ...rect("b"), place: { rightOf: "a", gap: 0.5 } }, { id: "s", type: "segment", from: at(-1, -1), to: { ref: "b.bottom", dy: -0.7 } }];
  const plain = ok(model(parts)), moved = ok(model([...parts, { id: "g", type: "group", items: ["a", "b", "s"], at: at(1.5, 2) }, { id: "n", type: "point", at: "a.top", mayTouch: ["a"] }]));
  const box = moved.report.placement!.parts.g!.box;
  close((box.x0 + box.x1) / 2, 1.5, 0.002); close((box.y0 + box.y1) / 2, 2, 0.002);
  const d = { x: origin(moved, "a").x - origin(plain, "a").x, y: origin(moved, "a").y - origin(plain, "a").y };
  for (const id of ["b", "s"]) { close(origin(moved, id).x - origin(plain, id).x, d.x); close(origin(moved, id).y - origin(plain, id).y, d.y); }
  close(origin(moved, "n").x, origin(moved, "a").x); close(origin(moved, "n").y, origin(moved, "a").y + 0.5);
  const still = ok(model([...parts, { id: "g", type: "group", items: ["a", "b", "s"] }]));
  assert.deepEqual(origin(still, "b"), origin(plain, "b"));
});

test("containers nest: a column of rows and groups", () => {
  const r = ok(model([rect("a"), rect("b"), rect("c"), rect("d", 1, 0.6, { at: at(40, 40) }), rect("e", 1, 0.6, { at: at(41.5, 40) }), { id: "r1", type: "row", items: ["a", "b", "c"], gap: 0.4 }, { id: "g", type: "group", items: ["d", "e"] }, { id: "all", type: "column", items: ["r1", "g"], gap: 0.5, at: "canvas.center" }]));
  close(origin(r, "b").x, 0); close((origin(r, "d").x + origin(r, "e").x) / 2, 0); close(origin(r, "e").x - origin(r, "d").x, 1.5);
  close(origin(r, "a").y - origin(r, "d").y, 1.1);
});

test("containers: precise errors", () => {
  const L = (items: unknown, extra: Partial<ElementSpec> = {}): ElementSpec => ({ id: "k", type: "row", items, at: at(0, 0), ...extra });
  assert.match(err(model([rect("a"), L(["a", "zz"])]), "E_UNKNOWN_REF").message, /zz/);
  assert.match(err(model([rect("a", 1, 1, { at: at(0, 0) }), L(["a"])]), "E_CONTRADICTORY").suggestion!, /Remove "at"/);
  err(model([rect("a"), L(["a"]), { id: "k2", type: "row", items: ["a"], at: at(0, 1) }]), "E_CONTRADICTORY");
  err(model([rect("a"), L(["a", "a"])]), "E_CONTRADICTORY");
  err(model([{ id: "s", type: "segment", from: at(0, 0), to: at(1, 0) }, L(["s"])]), "E_SCHEMA");
  err(model([rect("a"), L(["a"], { at: "a.top" })]), "E_CIRCULAR");
  err(model([rect("a"), L([])]), "E_SCHEMA");
  err(model([rect("a"), L(["a"], { align: "left" })]), "E_SCHEMA");
  err(model([rect("a"), { id: "k", type: "row", items: ["a"] }]), "E_UNDERCONSTRAINED");
  const g = (items: string[]): ElementSpec => ({ id: "g", type: "group", items, at: at(0, 0) });
  assert.match(err(model([rect("a", 1, 1, { at: at(0, 0) }), rect("b", 1, 1, { place: { rightOf: "a" } }), g(["b"])]), "E_CONTRADICTORY").message, /attached to "a"/);
  err(model([rect("a", 1, 1, { at: "g.top" }), g(["a"])]), "E_CIRCULAR");
  err(model([rect("a", 1, 1, { at: "canvas.center" }), g(["a"])]), "E_CONTRADICTORY");
});

test("relation offsets: dx and dy shift the result of a relation", () => {
  const r = ok(model([rect("a", 2, 1, { at: at(-2, 0) }), rect("b", 1, 1, { place: { rightOf: "a", gap: 0.5, dy: "20 cm" } }), rect("c", 1, 0.5, { place: { attach: "bottom", to: "a.top", dx: 0.3, dy: 0.1 } }), rect("d", 0.4, 0.4, { place: [{ x: 3, dx: 0.5 }, { alignedWith: "a", axis: "y", dy: -1.5 }] }), rect("e", 0.3, 0.3, { place: { along: { from: at(3, 1), angle: 0 }, dy: 1 }, prefer: "right" })].slice(0, 4)));
  close(origin(r, "b").x, 0, 1e-9); close(origin(r, "b").y, 0.2); close(origin(r, "c").x, -1.7); close(origin(r, "c").y, 0.85); close(origin(r, "d").x, 3.5); close(origin(r, "d").y, -1.5);
  err(model([{ id: "a", type: "circle", at: at(0, 0), r: 1 }, { id: "b", type: "circle", r: 0.5, place: [{ tangentTo: "a", dx: 1 }, { y: 0 }], prefer: "right" }]), "E_SCHEMA");
});

test("measure: decorations never shift the default spacing; box counts everything drawn", () => {
  const states = (measure?: string): ElementSpec[] => [{ id: "a", type: "state", at: at(-3, 0), r: 0.5 }, { id: "b", type: "state", r: 0.5, initial: 180, place: { rightOf: "a", gap: 1, align: "none", ...(measure ? { measure } : {}) } as ElementSpec["place"] }].map(e => e.id === "b" ? { ...e, place: [e.place as object, { y: 0 }] as ElementSpec["place"] } : e) as ElementSpec[];
  close(origin(ok(model(states("body"))), "b").x, -1, 1e-9);
  close(origin(ok(model(states())), "b").x, -1, 1e-9);
  assert.ok(origin(ok(model(states("box"))), "b").x > -0.6, "the start arrow counts");
  const ax = (id: string, extra: Partial<ElementSpec>): ElementSpec => ({ id, type: "axes", w: 3, h: 2, x: { min: 0, max: 5, ticks: 5 }, y: { min: 0, max: 1, ticks: 2, label: "y" }, ...extra });
  ok(model([ax("p", { at: at(-4.5, -1) }), ax("q", { place: { rightOf: "p", gap: 0.1 } })])); // tick labels keep their room
  ok(model([ax("p", {}), ax("q", {}), { id: "r", type: "row", items: ["p", "q"], gap: 0.1, at: at(0, 0) }]));
  err(model(states("ink")), "E_SCHEMA");
});

test("canvas anchors name points of the drawing area; an element called canvas keeps its meaning", () => {
  const r = ok(model([{ id: "p", type: "point", at: "canvas.center" }, rect("t", 1, 1, { place: { attach: "topLeft", to: { ref: "canvas.topLeft", dx: 0.2, dy: -0.2 } } })]));
  close(origin(r, "p").x, 0); close(origin(r, "p").y, 0); close(origin(r, "t").x, -5.3); close(origin(r, "t").y, 3.3);
  close(origin(ok(model([rect("canvas", 1, 1, { at: at(2, 1) }), { id: "p", type: "point", at: "canvas.right", mayTouch: ["canvas"] }])), "p").x, 2.5);
  err(model([{ id: "p", type: "point", at: "canvas.middle" }]), "E_UNKNOWN_ANCHOR");
  err(model([rect("a", 1, 1, { place: { rightOf: "canvas" } })]), "E_SCHEMA");
  assert.ok(compose(model([{ id: "p", type: "point", at: at(0, 0) }, { id: "c", type: "connector", from: "canvas.left", to: "p" }])).report.placement);
});
