/** Everything Kinetra can draw is on the lists the AI reads, and a circuit's parts stay where the AI puts them. */
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { composeGuide, kinetraCall, needsKinetra } from "../../desktop/kinetra-runtime.ts";
import { composeRecipes, recipesFor } from "../../desktop/kinetra-recipes.ts";
import { textProblems } from "../../desktop/figure-audit.ts";

before(async () => {
  mkdirSync("desktop-dist", { recursive: true });
  const tmp = `desktop-dist/kinetra-worker.${process.pid}.tmp`;
  await build({ entryPoints: ["desktop/kinetra-worker.ts"], outfile: tmp, bundle: true, platform: "node", format: "cjs" });
  try { renameSync(tmp, "desktop-dist/kinetra-worker.cjs"); } catch { rmSync(tmp, { force: true }); }
});

test("every part of the toolkit is on the list the AI asks for, and the guide names every subject", async () => {
  const listed: Record<string, string[]> = await kinetraCall({ module: "clem", fn: "composeParts", args: [] }), types = new Set(Object.values(listed).flat());
  // A part's entry in Kinetra's own reference starts with its name in code marks.
  const documented = [...readFileSync("vendor/kinetra/docs/toolkit/parts.md", "utf8").matchAll(/^###+ `([A-Za-z0-9]+)`/gm)].map((m) => m[1]);
  assert.ok(documented.length > 200, `${documented.length} parts documented`);
  assert.deepEqual(documented.filter((p) => !types.has(p)), []);
  for (const [subject, parts] of Object.entries(listed)) {
    assert.ok(parts.length, subject);
    assert.match(composeGuide, new RegExp(`or a category:[^)]*\\b${subject}\\b`), subject);
    if (subject !== "basic") assert.equal((await kinetraCall({ module: "clem", fn: "composeParts", args: [subject] })).parts.length, parts.length, subject);
  }
});

test("a request about any subject brings the tools and a worked figure, and everyday words do not", () => {
  for (const [ask, recipe] of [["set up a titration", "titration apparatus"], ["explain DNA base pairing", "DNA base pairing"], ["what is a normal fault?", "geological fault"], ["show the pedigree of a recessive trait", "pedigree chart"], ["how does the Daniell cell work", "Daniell cell"], ["Dijkstra on this network", "weighted graph (shortest path)"], ["double slit fringe spacing", "double-slit interference"], ["explain a binary search tree", "binary tree and its array"], ["Punnett square for AaBb", "Punnett square"]]) {
    assert.ok(needsKinetra(ask), ask);
    assert.ok(recipesFor(ask).recipes.some((r) => r.name === "composed: " + recipe), ask);
  }
  for (const ask of ["it was my fault", "a cell phone plan", "the hotel network is slow", "add this to my heap of chores"]) assert.ok(!needsKinetra(ask), ask);
});

test("every worked figure the AI is given draws, with no text problem", async () => {
  for (const r of composeRecipes) assert.deepEqual(textProblems(await kinetraCall(r.figure)), [], r.name);
});

type XY = [number, number];
const TWO = ["resistor", "capacitor", "inductor", "voltage-source", "current-source", "ac-source", "dependent-voltage-source", "dependent-current-source", "battery", "diode", "zener", "led", "switch", "fuse", "lamp", "ammeter", "voltmeter", "motor", "impedance", "thermistor"];
const placed = (netlist: any, edits?: object[]) => kinetraCall({ module: "diagram/circuit_schematic", fn: "renderCircuit", args: [{ ...netlist, elements: netlist.elements.map((e: any) => ({ label: e.id, ...e })) }], place: true, ...(edits ? { edits } : {}) } as any) as Promise<any>;
/** Where each part was drawn and what its two ends join, read by Kinetra from the drawing itself. */
const drawn = (readback: string) => new Map([...readback.matchAll(/^- (\S+?)(?: "[^\n]*?")?: ([A-Za-z -]+?)(?: \([^)]*\))? at \[(-?[\d.]+),(-?[\d.]+)\]([^\n]*)/gm)].map((m) => [m[1], { at: [+m[3], +m[4]] as XY, nodes: [...m[5].split(" | ")[0].matchAll(/on node ([^\s,;]+)/g)].map((n) => n[1]).sort() }]));
/** Fails unless every part with an "at" is drawn there (Kinetra may even out a few hundredths, never more), joined to the nodes it was given. */
const kept = (netlist: any, r: any, what: string) => {
  assert.ok(r.svg, `${what}: ${r.failed}`);
  const map = drawn(r.readback);
  for (const e of netlist.elements.filter((e: any) => e.id && e.at && e.from)) {
    const d = map.get(e.id); assert.ok(d, `${what}: ${e.id} is not in the drawing\n${r.readback}`);
    assert.ok(Math.hypot(d.at[0] - e.at[0], d.at[1] - e.at[1]) < 0.06, `${what}: ${e.id} asked at ${e.at}, drawn at ${d.at}`);
    assert.deepEqual(d.nodes, [e.from, e.to].sort(), `${what}: ${e.id}'s nodes`);
  }
};
const loop = (kind: string, x: number) => ({ layout: { a: [0, 0], b: [2 * x, 0], "0": [[0, 2.2], [2 * x, 2.2]] }, elements: [
  { id: "S", kind: "voltage-source", from: "0", to: "a", at: [0, 1.1], direction: "up" }, { id: "R", kind: "resistor", from: "a", to: "b", at: [x, 0], direction: "right" }, { id: "X", kind, from: "b", to: "0", at: [2 * x, 1.1], direction: "down" }] });

test("every kind of part is drawn exactly where the AI puts it, not where Kinetra would", async () => {
  for (const [i, kind] of TWO.entries()) { const c = loop(kind, 1 + (i % 5) * 0.13); kept(c, await placed(c), kind); }
});

test("whole circuits keep the arrangement they are given, whatever it is", async () => {
  let seed = 11; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let k = 0; k < 40; k++) {
    // Rows and columns at uneven distances, parts on most of the sides between them: a circuit as a page may print it.
    const line = (n: number) => { let at = 0; return Array.from({ length: n }, (_, i) => (at += i ? 1.5 + Math.round(rnd() * 10) / 10 : 0)); };
    const xs = line(2 + Math.floor(rnd() * 3)), ys = line(2 + Math.floor(rnd() * 2)), mid = (a: number, b: number) => Math.round((a + b) * 500) / 1000, name = (i: number, j: number) => `n${i}${j}`;
    const layout: Record<string, XY> = {}, elements: any[] = [], add = (a: XY, b: XY, i: number, j: number, p: number, q: number) => {
      const flip = rnd() < 0.5, down = p === i; layout[name(i, j)] = a; layout[name(p, q)] = b;
      elements.push({ id: `P${elements.length + 1}`, kind: TWO[Math.floor(rnd() * TWO.length)], from: flip ? name(p, q) : name(i, j), to: flip ? name(i, j) : name(p, q), at: [mid(a[0], b[0]), mid(a[1], b[1])], direction: down ? (flip ? "up" : "down") : flip ? "left" : "right" });
    };
    for (let i = 0; i < xs.length; i++) for (let j = 0; j < ys.length; j++) {
      if (i + 1 < xs.length && (j === 0 || rnd() < 0.8)) add([xs[i], ys[j]], [xs[i + 1], ys[j]], i, j, i + 1, j);
      if (j + 1 < ys.length && (i === 0 || rnd() < 0.8)) add([xs[i], ys[j]], [xs[i], ys[j + 1]], i, j, i, j + 1);
    }
    // Every second one is read off the page a little inexactly, as an AI does: the parts still stay where it said.
    if (k % 2) for (const e of elements) e.at = e.at.map((v: number) => Math.round((v + (rnd() - 0.5) * 0.16) * 100) / 100);
    const c = { layout, elements }; kept(c, await placed(c), `circuit ${k}`);
  }
});

test("a part the AI moves goes there and nothing else moves; one with no room says so and is never put elsewhere", async () => {
  const c = loop("capacitor", 1.6), before = drawn((await placed(c)).readback);
  const moved = await placed(c, [{ op: "move", id: "X", to: [3.2, 1.4] }]), after = drawn(moved.readback);
  assert.deepEqual(after.get("X")!.at, [3.2, 1.4]);
  for (const id of ["S", "R"]) assert.deepEqual(after.get(id)!.at, before.get(id)!.at, id);
  assert.deepEqual(after.get("X")!.nodes, before.get("X")!.nodes, "still joined to the same nodes");
  // On top of another part: refused by name.
  await assert.rejects(placed(c, [{ op: "move", id: "X", to: [1.6, 0] }]), /\bX\b|\bR\b/);
});

test("transistors, op-amps and transformers stand where they are put", async () => {
  for (const [kind, terminals] of [["npn", { b: "p", c: "q", e: "r" }], ["pmos", { g: "p", s: "q", d: "r" }], ["opamp", { "-": "p", "+": "q", out: "r" }], ["transformer", { p1: "p", p2: "q", s1: "r", s2: "s" }]] as const) for (const at of [[3, 2], [2.35, 1.7]] as XY[]) {
    const ends = [...new Set(Object.values(terminals))].map((n, i) => ({ kind: "terminal", node: n, label: n, at: ({ npn: [[-1.2, 0], [0, -1.2], [0, 1.2]], pmos: [[-1.2, 0], [0, -1.2], [0, 1.2]], opamp: [[-1.4, -0.25], [-1.4, 0.25], [1.4, 0]], transformer: [[-1.3, -0.5], [-1.3, 0.5], [1.3, -0.5], [1.3, 0.5]] } as Record<string, XY[]>)[kind][i].map((d, k) => +(d + at[k]).toFixed(2)) }));
    const r = await placed({ earth: false, elements: [{ id: "Q", kind, terminals, at }, ...ends] }); assert.ok(r.svg, r.failed);
    assert.deepEqual(drawn(r.readback).get("Q")?.at, at, `${kind}\n${r.readback}`);
  }
});
