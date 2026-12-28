/** editModel: every operation, its errors, and random moves checked against the resolved layout. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { compose, editModel } from "../../src/toolkit/index.js";
import type { ComposeModel, ElementSpec, ModelEdit, ToolkitIssue } from "../../src/toolkit/index.js";
import { close, model, ok, origin } from "./helpers.js";
import { rng } from "./layout_helpers.js";

const freeze = <T>(x: T): T => { if (x && typeof x === "object") { Object.values(x).forEach(freeze); Object.freeze(x); } return x; };
/** Edit a frozen model, so any write to the input throws. */
function edit(m: ComposeModel, ...edits: ModelEdit[]): ComposeModel { const r = editModel(freeze(m), edits); if (!r.ok) assert.fail(JSON.stringify(r.errors)); return r.model; }
function bad(m: ComposeModel, code: string, ...edits: unknown[]): ToolkitIssue { const r = editModel(freeze(m), edits as ModelEdit[]); assert.ok(!r.ok, "expected an error"); const e = (r as { errors: ToolkitIssue[] }).errors[0]!; assert.equal(e.code, code, JSON.stringify(e)); assert.ok(e.message && e.path !== ""); return e; }

const base = (): ComposeModel => model([
  { id: "A", type: "roundedBox", at: { x: -3, y: 0 }, w: 1.4, h: 0.8, text: "A" },
  { id: "B", type: "roundedBox", place: { rightOf: "A", gap: 1 }, w: 1.4, h: 0.8, text: "B" },
  { id: "C", type: "roundedBox", at: { x: "z1 + 1 m", y: "2" }, w: 1, h: 0.6, text: "C", label: { text: "old", position: "above" } },
  { id: "k", type: "connector", from: "A.right", to: "B.left" },
  { id: "s", type: "segment", from: { x: 0, y: -2 }, to: { x: 2, y: -2 } },
], { vars: { z1: "2 m" } });

test("move: raw coordinates, formulas and plain strings shift; attached parts follow", () => {
  const m = edit(base(), { op: "move", id: "A", dx: 0.5, dy: "-25 cm" });
  assert.deepEqual(m.elements[0]!.at, { x: -2.5, y: -0.25 });
  const before = ok(base()), after = ok(m);
  close(origin(after, "B").x - origin(before, "B").x, 0.5); close(origin(after, "B").y - origin(before, "B").y, -0.25);
  close(origin(after, "k").x - origin(before, "k").x, 0.5);
  const c = edit(edit(base(), { op: "move", id: "C", dx: 0.5, dy: 0.25 }), { op: "move", id: "C", dx: -0.75 });
  assert.deepEqual(c.elements[2]!.at, { x: "(z1 + 1 m) - 0.25 m", y: "(2) + 0.25" });
  close(origin(ok(c), "C").x, 2.75); close(origin(ok(c), "C").y, 2.25);
  assert.deepEqual(edit(base(), { op: "move", id: "C", dx: 0.5 }, { op: "move", id: "C", dx: -0.5 }).elements[2]!.at, { x: "z1 + 1 m", y: "2" });
  assert.deepEqual(edit(base(), { op: "move", id: "s", dy: 1 }).elements[4]!.to, { x: 2, y: -1 });
});

test("move to: a raw point, an anchor, or an offset from one", () => {
  assert.deepEqual(edit(base(), { op: "move", id: "A", to: { x: 1, y: 1 } }).elements[0]!.at, { x: 1, y: 1 });
  const m = edit(base(), { op: "move", id: "C", to: { ref: "B.top", dy: 1 } });
  const r = ok(m), b = origin(r, "B"); close(origin(r, "C").x, b.x); close(origin(r, "C").y, b.y + 1.4);
  const s = ok(edit(base(), { op: "move", id: "s", to: { x: -1, y: -3 } })); close(origin(s, "s").x, -1); close(origin(s, "s").y, -3);
  bad(base(), "E_UNKNOWN_REF", { op: "move", id: "C", to: "Q.top" });
  bad(base(), "E_CIRCULAR", { op: "move", id: "C", to: "C.top" });
});

test("move: a part held by a relation reports which one", () => {
  const e = bad(base(), "E_CONTRADICTORY", { op: "move", id: "B", dx: 1 });
  assert.match(e.message, /place\[0\] \{"rightOf":"A","gap":1\}/); assert.deepEqual(e.elements, ["B", "A"]); assert.match(e.suggestion!, /Move "A"/); assert.equal(e.path, "edits[0]");
  assert.match(bad(base(), "E_CONTRADICTORY", { op: "move", id: "k", dx: 1 }).message, /"from" is attached to "A.right"/);
  const half = model([{ id: "a", type: "rect", w: 1, h: 1, at: { x: 0, y: 0 } }, { id: "b", type: "rect", w: 1, h: 1, place: [{ x: 2 }, { alignedWith: "a", axis: "y" }] }]);
  assert.deepEqual(edit(half, { op: "move", id: "b", dx: 1 }).elements[1]!.place, [{ x: 3 }, { alignedWith: "a", axis: "y" }]);
  assert.match(bad(half, "E_CONTRADICTORY", { op: "move", id: "b", dy: 1 }).message, /cannot move vertically: .*alignedWith/);
  const row = model([{ id: "a", type: "rect", w: 1, h: 1 }, { id: "r", type: "row", items: ["a"], at: { x: 0, y: 0 } }]);
  assert.match(bad(row, "E_CONTRADICTORY", { op: "move", id: "a", dx: 1 }).message, /row "r" places it/);
  close(origin(ok(edit(row, { op: "move", id: "r", dx: 1 })), "a").x, 1);
});

test("move: explicit offsets on relations and references are adjustable; groups and group items move", () => {
  const m = model([{ id: "a", type: "rect", w: 1, h: 1, at: { x: 0, y: 0 } }, { id: "b", type: "rect", w: 1, h: 1, place: { rightOf: "a", gap: 1, dx: 0, dy: 0 } }, { id: "c", type: "point", at: { ref: "a.top", dy: 1 } }]);
  const r = ok(edit(m, { op: "move", id: "b", dx: 0.5, dy: 1 }, { op: "move", id: "c", dx: 1 }));
  close(origin(r, "b").x, 2.5); close(origin(r, "b").y, 1); close(origin(r, "c").x, 1);
  const g = model([{ id: "a", type: "rect", w: 1, h: 1, at: { x: 0, y: 0 } }, { id: "b", type: "rect", w: 1, h: 1, at: { x: 2, y: 0 } }, { id: "g", type: "group", items: ["a", "b"] }]);
  const moved = edit(g, { op: "move", id: "g", dx: 1, dy: -1 }), p = ok(moved);
  close(origin(p, "a").x, 1); close(origin(p, "b").y, -1);
  const inner = ok(edit(moved, { op: "move", id: "b", to: { x: 4, y: 1 } })); // item coordinates are local; the group recentres
  close(origin(inner, "b").x - origin(inner, "a").x, 3); close(origin(inner, "b").y - origin(inner, "a").y, 2);
});

test("property: random moves shift exactly the moved part and what is attached to it", () => {
  for (let k = 0; k < 200; k++) {
    const r = rng(800 + k), n = 6, els: ElementSpec[] = [], root: number[] = [];
    for (let i = 0; i < n; i++) {
      const parent = i > 0 && r() < 0.5 ? Math.floor(r() * i) : -1, kind = Math.floor(r() * 4), x = Math.round(r() * 100) / 10, y = Math.round(r() * 100) / 10;
      root.push(parent < 0 ? i : root[parent]!);
      els.push({ id: `e${i}`, type: "rect", w: 1, h: 1, ...(parent >= 0 ? { place: [{ rightOf: `e${parent}`, gap: 1 }, { at: `e${parent}.top`, dy: 2 }, { attach: "left", to: `e${parent}.right` }, { below: `e${parent}`, gap: 0.3 }][kind] as ElementSpec["place"] } : kind === 0 ? { at: { x, y } } : kind === 1 ? { place: [{ x }, { y: `${y} m` }] } : kind === 2 ? { place: { at: { x: `${x}`, y }, anchor: "topLeft" } } : { place: { along: { from: { x, y }, angle: 30, distance: 2 } } }) });
    }
    const m: ComposeModel = { canvas: { width: 1000, height: 1000, world: { xMin: -20, xMax: 40, yMin: -20, yMax: 40 } }, elements: els };
    const target = root[Math.floor(r() * n)]!, dx = Math.round((r() - 0.5) * 400) / 100, dy = Math.round((r() - 0.5) * 400) / 100;
    const at = (q: ComposeModel) => new Map(compose(q).report.elements.map(e => [e.id, e.origin]));
    const a = at(m), viaDelta = at(edit(m, { op: "move", id: `e${target}`, dx, dy })), o = a.get(`e${target}`)!, viaTo = at(edit(m, { op: "move", id: `e${target}`, to: { x: o.x + dx, y: o.y + dy } }));
    for (let i = 0; i < n; i++) for (const b of [viaDelta, viaTo]) { const f = root[i] === target ? 1 : 0, p = a.get(`e${i}`)!, q = b.get(`e${i}`)!; close(q.x - p.x, f * dx, 1e-6); close(q.y - p.y, f * dy, 1e-6); }
  }
});

test("set, label, add, canvas, vars, model", () => {
  const m = edit(base(), { op: "set", id: "A", props: { w: 2, text: null } }, { op: "set", id: "B", props: { at: { x: 1, y: 1 } } }, { op: "label", id: "C", label: "new" },
    { op: "add", element: { id: "D", type: "point", at: { x: 0, y: 3 } }, after: "A" }, { op: "canvas", props: { width: 700, world: { xMax: 8 } } }, { op: "vars", props: { z1: "1 m", q: 3 } }, { op: "model", props: { title: "T" } });
  assert.deepEqual(m.elements.map(e => e.id), ["A", "D", "B", "C", "k", "s"]);
  assert.equal(m.elements[0]!.w, 2); assert.ok(!("text" in m.elements[0]!)); assert.ok(!("place" in m.elements[2]!));
  assert.deepEqual(m.elements[3]!.label, { text: "new", position: "above" });
  assert.deepEqual(m.canvas, { width: 700, height: 400, world: { xMin: -6, xMax: 8, yMin: -4, yMax: 4 } });
  assert.deepEqual(m.vars, { z1: "1 m", q: 3 }); assert.equal(m.title, "T");
  assert.ok(!("label" in edit(m, { op: "label", id: "C", label: null }).elements[3]!));
});

test("remove: mentions go, dependants are reported unless they go too", () => {
  assert.deepEqual(edit(base(), { op: "remove", id: "s" }).elements.map(e => e.id), ["A", "B", "C", "k"]);
  assert.match(bad(base(), "E_UNKNOWN_REF", { op: "remove", id: "B" }).message, /"k" is attached/);
  assert.deepEqual(edit(base(), { op: "remove", id: "B" }, { op: "remove", id: "k" }).elements.map(e => e.id), ["A", "C", "s"]);
  const m = model([{ id: "a", type: "rect", w: 1, h: 1, at: { x: 0, y: 0 }, mayTouch: ["F"] }, { id: "F", type: "arrow", from: { x: 0, y: 0 }, to: { x: 2, y: 0 } }], { checks: [{ id: "len", type: "equal", left: "F.length", right: "2 m" }] });
  assert.match(bad(m, "E_UNKNOWN_REF", { op: "remove", id: "F" }).message, /check "len"/);
  assert.ok(!("mayTouch" in edit(m, { op: "remove", id: "F" }, { op: "model", props: { checks: null } }).elements[0]!));
  bad(model([{ id: "a", type: "rect", w: 1, h: 1 }, { id: "r", type: "row", items: ["a"], at: { x: 0, y: 0 } }]), "E_SCHEMA", { op: "remove", id: "a" });
});

test("bad edits: precise errors, all of them, and no model", () => {
  bad(base(), "E_SCHEMA", { op: "shove", id: "A" });
  bad(base(), "E_SCHEMA", null);
  assert.match(bad(base(), "E_UNKNOWN_REF", { op: "move", id: "a", dx: 1 }).suggestion!, /"A"/);
  bad(base(), "E_SCHEMA", { op: "move", id: "A" });
  bad(base(), "E_SCHEMA", { op: "move", id: "A", dx: 1, to: { x: 0, y: 0 } });
  assert.match(bad(base(), "E_SCHEMA", { op: "set", id: "A", props: { x: 2 } }).suggestion!, /"op": "move"/);
  assert.match(bad(base(), "E_SCHEMA", { op: "set", id: "A", props: { widht: 2 } }).message, /widht/);
  bad(base(), "E_SCHEMA", { op: "set", id: "A", props: { id: "Z" } });
  bad(base(), "E_DUPLICATE_ID", { op: "add", element: { id: "A", type: "point" } });
  bad(base(), "E_UNKNOWN_PART", { op: "add", element: { id: "Z", type: "pont" } });
  bad(base(), "E_UNKNOWN_REF", { op: "add", element: { id: "Z", type: "point" }, after: "nope" });
  bad(base(), "E_UNIT_MISMATCH", { op: "move", id: "A", dx: "3 kg" });
  bad(base(), "E_SCHEMA", { op: "canvas", props: { colour: 1 } });
  const two = editModel(base(), [{ op: "remove", id: "x1" }, { op: "remove", id: "x2" }]);
  assert.ok(!two.ok && two.errors.length === 2);
  assert.ok(!editModel(null as never, []).ok); assert.ok(!editModel(base(), {} as never).ok);
});
