/**
 * Computing: arrays, linked lists, stacks and queues, binary trees and heaps,
 * graphs, hash tables, memory maps, bit fields, UML class boxes, sequence
 * diagrams, neural networks, and pipeline/Gantt charts. Indices count from 0.
 */
import { DIMLESS } from "../expr.js";
import { fail } from "../errors.js";
import { formatLabelMarkup } from "../text_metrics.js";
import { P, addSample, between, boolProp, colorProp, enumProp, lengthProp, listProp, numProp, pickOf, propPath, sizeProp, textProp, textPx } from "./kit.js";
import type { ElementSpec, PartContext } from "./kit.js";
import { C, bad, box, numList, objAt, ring, sketch, sub1 } from "./sketch.js";
import type { Pen, Pt } from "./sketch.js";

const INK: string = C.ink, EDGE: string = C.mechanismDark, MARK: string = C.bodyFill;

/** A list of cell texts: strings or numbers; null is an empty cell. */
const cells = (s: ElementSpec, key: string, o: { min?: number; max?: number; optional?: boolean } = {}): string[] => listProp<unknown>(s, key, { min: o.min ?? 1, max: o.max ?? 64, optional: o.optional }).map((x, k) => { if (x === null || x === "") return ""; if (typeof x !== "string" && typeof x !== "number") fail("E_SCHEMA", [s.id], `${key}[${k}] of "${s.id}" must be text, a number or null`, { path: propPath(s, `${key}[${k}]`) }); return formatLabelMarkup(String(x), [s.id]); });
const marks = (s: ElementSpec, ctx: PartContext, n: number, key = "highlight"): Set<number> => { const l = numList(s, key, ctx, { min: 0, max: 64, def: [], integer: true }); for (const k of l) if (k < 0 || k >= n) bad(s, `"${key}" of "${s.id}" names index ${k}, outside 0-${n - 1}`); return new Set(l); };
const node = (pen: Pen, x: number, y: number, r: number, t: string, on: boolean) => { pen.circle(x, y, r, on ? MARK : C.white, on ? C.body : INK); if (t) pen.fit(x, y, t, ring(x, y, r, r, 36), pen.toPx(r) < 14 ? 11 : 12); };

// --- linear structures ---------------------------------------------------------------------------------

sketch<{ items: string[]; w: number; h: number; index: boolean; on: Set<number>; ptr: [string, number][]; vertical: boolean; size: number }>({
  type: "array", aliases: ["arrayCells", "vectorCells"], category: "computing",
  description: "Array as a row of cells with their indices below, highlighted cells, and named pointers (i, j, low, mid …) as arrows onto cells from above. The origin is the centre of the row. cell(k) is the centre of cell k, cellTop(k) and cellBottom(k) its edges; boundary(k) is the gap line before cell k at the top.",
  options: { items: "cell contents: texts or numbers, null for empty", cell: "cell width (default 0.5)", h: "cell height (default 0.5)", indices: "show the indices (default true)", highlight: "indices of shaded cells", pointers: "{name: index, ...}, e.g. {\"i\": 0, \"j\": 4}", textSize: "11-13 (default 12)" },
  anchors: ["cell(k)", "cellTop(k)", "cellBottom(k)", "boundary(k)"], anchorArgs: { cell: "number", cellTop: "number", cellBottom: "number", boundary: "number" }, hooks: ["outline"], frame: "none",
  props: (s, ctx) => {
    const items = cells(s, "items"), p = s.pointers ?? {};
    if (typeof p !== "object" || Array.isArray(p)) fail("E_SCHEMA", [s.id], `"pointers" of "${s.id}" must be an object such as {"i": 0}`, { path: propPath(s, "pointers") });
    const ptr = Object.entries(p as Record<string, unknown>).map(([n, k]) => [formatLabelMarkup(n, [s.id]), numProp(sub1(s, `pointers.${n}`, k), `pointers.${n}`, ctx, { min: 0, max: items.length - 1, integer: true })] as [string, number]);
    return { items, w: lengthProp(s, "cell", ctx, { default: 0.5, positive: true }), h: lengthProp(s, "h", ctx, { default: 0.5, positive: true }), index: boolProp(s, "indices", true), on: marks(s, ctx, items.length), ptr, vertical: false, size: sizeProp(s, "textSize", 12) };
  },
  draw: (pen, p) => {
    const n = p.items.length, X = (k: number) => (k - (n - 1) / 2) * p.w, H = p.h / 2;
    p.items.forEach((t, k) => { const b = box(X(k), 0, p.w, p.h); pen.fill(b, p.on.has(k) ? MARK : C.white, EDGE, 1.4); if (t) pen.fit(X(k), 0, t, b, p.size); if (p.index) pen.text(X(k), -H, String(k), { dy: -10, color: C.constraint }); });
    // Pointers that share a cell share one arrow, with their names side by side.
    const by = new Map<number, string[]>(); for (const [nm, k] of p.ptr) by.set(k, [...(by.get(k) ?? []), nm]);
    const len = pen.px(18); for (const [k, nm] of by) { pen.arrow([[X(k), H + len], [X(k), H + pen.px(1)]], C.force, 1.4); pen.text(X(k), H + len, nm.join(", "), { dy: 10.5, color: C.force, size: p.size }); }
    pen.body(box(0, 0, n * p.w, p.h)).anchor("center", 0, 0).anchor("top", 0, H).anchor("bottom", 0, -H);
    const at = (dy: number) => (k: number) => Number.isInteger(k) && k >= 0 && k < n ? pen.at(X(k), dy) : undefined;
    pen.argAnchors.cell = at(0); pen.argAnchors.cellTop = at(H); pen.argAnchors.cellBottom = at(-H); pen.argAnchors.boundary = k => Number.isInteger(k) && k >= 0 && k <= n ? pen.at((k - n / 2) * p.w, H) : undefined;
    pen.refs.length = { value: n, dim: DIMLESS }; pen.setLabel(-n * p.w / 2, 0, ["left", "above", "below", "right"]);
  },
});
addSample("array", (id, c, r) => [{ id, type: "array", at: P(c.x, c.y), items: [2, 5, 8, 12, 16, 23], cell: 0.5, highlight: [pickOf(r, [1, 2, 3])], pointers: { lo: 0, hi: 5 } }]);

sketch<{ items: string[]; w: number; h: number; gap: number; double: boolean; head?: string; nil: boolean; on: Set<number> }>({
  type: "linkedList", aliases: ["listNodes"], category: "computing",
  description: "Singly or doubly linked list: each node is a data cell and pointer cell(s), joined by arrows, with a head pointer and the terminating null drawn as a slash. Origin at the centre. node(k) is the centre of node k; nodeTop(k), nodeBottom(k) its edges; next(k) the pointer cell the outgoing arrow leaves from.",
  options: { items: "node contents", doubly: "previous pointers too (default false)", node: "node width (default 0.7; doubly 0.95)", h: "node height (default 0.42)", gap: "gap between nodes (default 0.4)", head: "name of the head pointer (default head; empty string for none)", highlight: "indices of shaded nodes" },
  anchors: ["node(k)", "nodeTop(k)", "nodeBottom(k)", "next(k)", "head"], anchorArgs: { node: "number", nodeTop: "number", nodeBottom: "number", next: "number" }, frame: "none",
  props: (s, ctx) => { const items = cells(s, "items", { max: 24 }), double = boolProp(s, "doubly"); return { items, double, w: lengthProp(s, "node", ctx, { default: double ? 0.95 : 0.7, positive: true }), h: lengthProp(s, "h", ctx, { default: 0.42, positive: true }), gap: lengthProp(s, "gap", ctx, { default: 0.4, positive: true }), head: s.head === "" ? undefined : textProp(s, "head", "head"), nil: true, on: marks(s, ctx, items.length) }; },
  draw: (pen, p) => {
    const n = p.items.length, step = p.w + p.gap, X = (k: number) => (k - (n - 1) / 2) * step, H = p.h / 2, a = p.w / 2, pw = p.w * (p.double ? 0.24 : 0.32), xn = a - pw / 2;
    if (pen.toPx(p.gap) < 14) bad({ id: "list" }, "The gap between list nodes is under 14 px on screen", "Increase gap.");
    p.items.forEach((t, k) => {
      const x = X(k), dl = x - a + (p.double ? pw : 0), dr = x + a - pw;
      pen.fill(box(x, 0, p.w, p.h), C.white).fill(box((dl + dr) / 2, 0, dr - dl, p.h), p.on.has(k) ? MARK : C.white).loop(box(x, 0, p.w, p.h), EDGE, 1.4).line([dr, -H], [dr, H], EDGE, 1.2);
      if (p.double) pen.line([dl, -H], [dl, H], EDGE, 1.2);
      if (t) pen.fit((dl + dr) / 2, 0, t, box((dl + dr) / 2, 0, dr - dl, p.h), 12);
      const y = p.double ? H * 0.42 : 0;
      if (k < n - 1) { pen.dot(x + xn, y, INK, 2.2).arrow([[x + xn, y], [X(k + 1) - a - pen.px(1), y]], INK, 1.4); } else pen.line([x + a - pw, -H], [x + a, H], EDGE, 1.2);
      if (p.double) { if (k > 0) pen.dot(x - xn, -y, INK, 2.2).arrow([[x - xn, -y], [X(k - 1) + a + pen.px(1), -y]], INK, 1.4); else pen.line([x - a, -H], [x - a + pw, H], EDGE, 1.2); }
    });
    const hx = X(0) - a * 0.35, L = pen.px(18);
    if (p.head) { pen.arrow([[hx, H + L], [hx, H + pen.px(1)]], C.force, 1.4).text(hx, H + L, p.head, { dy: 10.5, color: C.force, size: 12 }); }
    const at = (dx: number, dy: number) => (k: number) => Number.isInteger(k) && k >= 0 && k < n ? pen.at(X(k) + dx, dy) : undefined;
    pen.anchor("center", 0, 0).anchor("head", hx, H).anchor("top", 0, H).anchor("bottom", 0, -H); pen.argAnchors.node = at(0, 0); pen.argAnchors.nodeTop = at(0, H); pen.argAnchors.nodeBottom = at(0, -H); pen.argAnchors.next = at(xn, 0);
    pen.refs.length = { value: n, dim: DIMLESS }; pen.setLabel(0, -H, ["below", "below-right", "above"]);
  },
});
addSample("linkedList", (id, c, r) => { const d = r() < 0.5; return [{ id, type: "linkedList", at: P(c.x, c.y), items: ["A", "B", "C"], doubly: d, node: d ? 0.95 : 0.8, gap: d ? 0.35 : 0.42 }]; });

sketch<{ items: string[]; w: number; h: number; cap: number; ops: boolean; top: boolean; queue: boolean; on: Set<number> }>({
  type: "stack", aliases: ["stackCells"], category: "computing",
  description: "Stack drawn as an open-topped container, items listed bottom to top, with a top pointer and push/pop arrows. Origin at the bottom centre. cell(k) is the centre of item k (0 = bottom).",
  options: { items: "contents from bottom to top", capacity: "slots drawn (default number of items + 1)", w: "width (default 1)", h: "slot height (default 0.4)", operations: "draw the push and pop arrows (default true)", pointer: "draw the top pointer (default true)", highlight: "indices of shaded items" },
  anchors: ["cell(k)", "mouth"], anchorArgs: { cell: "number" }, frame: "none",
  props: (s, ctx) => { const items = cells(s, "items", { min: 0, max: 24 }); return { items, cap: numProp(s, "capacity", ctx, { default: items.length + 1, min: Math.max(1, items.length), max: 25, integer: true }), w: lengthProp(s, "w", ctx, { default: 1, positive: true }), h: lengthProp(s, "h", ctx, { default: 0.4, positive: true }), ops: boolProp(s, "operations", true), top: boolProp(s, "pointer", true), queue: false, on: marks(s, ctx, Math.max(1, items.length)) }; },
  draw: (pen, p) => {
    const a = p.w / 2, H = p.cap * p.h, n = p.items.length, u = pen.px(24);
    p.items.forEach((t, k) => { const b = box(0, (k + 0.5) * p.h, p.w, p.h); pen.fill(b, p.on.has(k) ? MARK : C.white, EDGE, 1.2); if (t) pen.fit(0, (k + 0.5) * p.h, t, b, pen.toPx(p.h) < 24 ? 11 : 12); });
    pen.poly([[-a, H], [-a, 0], [a, 0], [a, H]], EDGE, 2.5);
    if (p.top && n) { const y = (n - 0.5) * p.h; pen.arrow([[a + pen.px(24), y], [a + pen.px(3), y]], C.force, 1.4).text(a + pen.px(24), y, "top", { anchor: "start", dx: 4, color: C.force }); }
    if (p.ops) { const x = Math.min(a * 0.5, pen.px(20)); pen.arrow([[-x, H + u], [-x, H + pen.px(1)]], INK, 1.4).arrow([[x, H + pen.px(1)], [x, H + u]], INK, 1.4).text(-x, H + u, "push", { anchor: "end", dx: 6, dy: 10.5 }).text(x, H + u, "pop", { anchor: "start", dx: -5, dy: 10.5 }); }
    pen.anchor("mouth", 0, H).anchor("top", 0, H).anchor("bottom", 0, 0).anchor("center", 0, H / 2); pen.argAnchors.cell = k => Number.isInteger(k) && k >= 0 && k < p.cap ? pen.at(0, (k + 0.5) * p.h) : undefined;
    pen.refs.size = { value: n, dim: DIMLESS }; pen.setLabel(-a, H * 0.4, ["left", "above-left", "below-left"], 1);
  },
});
addSample("stack", (id, c, r) => [{ id, type: "stack", at: P(c.x, c.y - 1.1), items: ["3", "7", "x"].slice(0, pickOf(r, [2, 3])), capacity: 4, w: 1.1, h: 0.42 }]);

sketch<{ items: string[]; w: number; h: number; on: Set<number>; ops: boolean }>({
  type: "queue", aliases: ["fifo"], category: "computing",
  description: "Queue (FIFO) as an open tube: items leave at the front on the left (dequeue) and join at the rear on the right (enqueue). Origin at the centre. cell(k) is item k counted from the front.",
  options: { items: "contents from front to rear", cell: "slot width (default 0.5)", h: "height (default 0.5)", operations: "draw the dequeue and enqueue arrows (default true)", highlight: "indices of shaded items" },
  anchors: ["cell(k)", "front", "rear"], anchorArgs: { cell: "number" }, frame: "none",
  props: (s, ctx) => { const items = cells(s, "items", { max: 24 }); return { items, w: lengthProp(s, "cell", ctx, { default: 0.5, positive: true }), h: lengthProp(s, "h", ctx, { default: 0.5, positive: true }), ops: boolProp(s, "operations", true), on: marks(s, ctx, items.length) }; },
  draw: (pen, p) => {
    const n = p.items.length, a = n * p.w / 2, H = p.h / 2, L = pen.px(28), X = (k: number) => (k - (n - 1) / 2) * p.w, m = pen.px(5);
    p.items.forEach((t, k) => { const b = box(X(k), 0, p.w, p.h * 0.84); pen.fill(b, p.on.has(k) ? MARK : C.white, EDGE, 1.2); if (t) pen.fit(X(k), 0, t, b, 12); });
    for (const s of [1, -1]) pen.line([-a - m, s * H], [a + m, s * H], EDGE, 2.5);
    if (p.ops) pen.arrow([[-a - m, 0], [-a - L, 0]], INK, 1.4).arrow([[a + L, 0], [a + m, 0]], INK, 1.4).text(-a - L, H, "dequeue", { dy: 11, anchor: "start" }).text(a + L, H, "enqueue", { dy: 11, anchor: "end" });
    pen.text(X(0), -H, "front", { dy: -10, color: C.force }); if (n > 1) pen.text(X(n - 1), -H, "rear", { dy: -10, color: C.force });
    pen.anchor("center", 0, 0).anchor("front", -a, 0).anchor("rear", a, 0).anchor("top", 0, H).anchor("bottom", 0, -H); pen.argAnchors.cell = k => Number.isInteger(k) && k >= 0 && k < n ? pen.at(X(k), 0) : undefined;
    pen.refs.size = { value: n, dim: DIMLESS }; pen.setLabel(0, H, ["above", "below", "above-right"], 12);
  },
});
addSample("queue", (id, c, r) => [{ id, type: "queue", at: P(c.x, c.y), items: ["A", "B", "C", "D"], cell: 0.5, highlight: [pickOf(r, [0, 3])] }]);

// --- trees and graphs -------------------------------------------------------------------------------------

sketch<{ items: string[]; r: number; dx: number; dy: number; on: Set<number>; index: boolean }>({
  type: "binaryTree", aliases: ["heap", "bst", "treeNodes"], category: "computing",
  description: "Binary tree (search tree, heap, expression tree) from its level-order array: the children of index k are 2k+1 and 2k+2, null leaves a gap. Nodes are spaced so subtrees never overlap. The origin is the centre of the root. node(k) is the centre of the node at array index k, for connectors, pointers and labels. Refs: nodes, height (edges on the longest path).",
  options: { items: "level-order contents, e.g. [8, 3, 10, 1, 6, null, 14]", r: "node radius (default 0.22)", spacing: "horizontal distance between neighbouring leaves on the lowest level (default 2.6 r)", levelGap: "vertical distance between levels (default 3.2 r)", highlight: "array indices of shaded nodes", indices: "show array indices beside the nodes (default false)" },
  anchors: ["node(k)"], anchorArgs: { node: "number" }, frame: "none",
  props: (s, ctx) => { const items = cells(s, "items", { max: 63 }), r = lengthProp(s, "r", ctx, { default: 0.22, positive: true }); items.forEach((t, k) => { if (t && k && !items[(k - 1) >> 1]) bad(s, `Node ${k} ("${t}") of "${s.id}" has no parent: index ${(k - 1) >> 1} is empty`); }); if (!items[0]) bad(s, `"${s.id}" needs a root (items[0])`); return { items, r, dx: lengthProp(s, "spacing", ctx, { default: 2.6 * r, positive: true }), dy: lengthProp(s, "levelGap", ctx, { default: 3.2 * r, positive: true }), on: marks(s, ctx, items.length), index: boolProp(s, "indices") }; },
  draw: (pen, p) => {
    const last = p.items.reduce((m, t, k) => t ? k : m, 0), D = Math.floor(Math.log2(last + 1));
    if (p.dx < 2.1 * p.r || p.dy < 2.3 * p.r) bad({ id: "tree" }, "The nodes of the tree would touch", "Increase spacing or levelGap, or reduce r.");
    const lv = (k: number) => Math.floor(Math.log2(k + 1)), at = (k: number): Pt => { const d = lv(k), j = k + 1 - 2 ** d, w = p.dx * 2 ** (D - d); return [(j - (2 ** d - 1) / 2) * w, -d * p.dy]; };
    p.items.forEach((t, k) => { if (!t || !k) return; const a = at((k - 1) >> 1), b = at(k), L = Math.hypot(b[0] - a[0], b[1] - a[1]), u: Pt = [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; pen.line([a[0] + u[0] * p.r, a[1] + u[1] * p.r], [b[0] - u[0] * p.r, b[1] - u[1] * p.r], EDGE, 1.4); });
    p.items.forEach((t, k) => { if (!t) return; node(pen, ...at(k), p.r, t, p.on.has(k)); });
    if (p.index) p.items.forEach((t, k) => { if (t) pen.place(String(k), [35, 145, 0, 180, 60].map(d => ({ x: at(k)[0] + p.r * Math.cos(d * Math.PI / 180), y: at(k)[1] + p.r * Math.sin(d * Math.PI / 180), dx: 7 * Math.cos(d * Math.PI / 180) + Math.sign(Math.cos(d * Math.PI / 180)) * 3, dy: 7 * Math.sin(d * Math.PI / 180) })), { color: C.constraint }); });
    pen.argAnchors.node = k => p.items[k] ? pen.at(...at(k)) : undefined; pen.anchor("center", 0, -D * p.dy / 2).anchor("top", 0, p.r);
    pen.refs.nodes = { value: p.items.filter(Boolean).length, dim: DIMLESS }; pen.refs.height = { value: D, dim: DIMLESS }; pen.setLabel(0, p.r, ["above", "above-right", "above-left", "right", "left"]);
  },
});
addSample("binaryTree", (id, c, r) => [{ id, type: "binaryTree", at: P(c.x, c.y + 0.75), r: 0.26, spacing: 0.7, levelGap: 0.8, items: pickOf(r, [[8, 3, 10, 1, 6, null, 14], [16, 14, 10, 8, 7, 9, 3]]), highlight: [pickOf(r, [1, 4])] }]);

interface GEdge { a: number; b: number; w?: string }
sketch<{ names: string[]; pos: Pt[]; edges: GEdge[]; r: number; directed: boolean; on: Set<number>; path: Set<string> }>({
  type: "networkGraph", aliases: ["graphNodes", "weightedGraph"], category: "computing",
  description: "Graph of named nodes and edges, optionally directed and weighted (weights sit beside the middle of their edge). Without positions the nodes stand on a circle, the first on top, clockwise. Highlight a path by listing its nodes. Origin at the centre. node(k) is the centre of node k and edge(k) the middle of edge k; nodes are named in the order given.",
  options: { nodes: "[\"A\", \"B\", ...] or [{name: \"A\", x: 0, y: 1}, ...]", edges: "[[\"A\", \"B\", 4], [\"B\", \"C\"], ...] with an optional weight", directed: "arrowheads on the second node (default false)", size: "circle radius when positions are not given (default 1.1)", r: "node radius (default 0.2)", path: "node names of a highlighted path, e.g. [\"A\", \"C\", \"D\"]" },
  anchors: ["node(k)", "edge(k)"], anchorArgs: { node: "number", edge: "number" }, frame: "none",
  props: (s, ctx) => {
    const raw = listProp<unknown>(s, "nodes", { min: 1, max: 26 }), size = lengthProp(s, "size", ctx, { default: 1.1, positive: true }), n = raw.length;
    const names: string[] = [], pos: Pt[] = [];
    raw.forEach((q, k) => { if (typeof q === "string" || typeof q === "number") { names.push(String(q)); const a = Math.PI / 2 - 2 * Math.PI * k / n; pos.push(n === 1 ? [0, 0] : [size * Math.cos(a), size * Math.sin(a)]); } else { const o = objAt(s, `nodes[${k}]`, q, ["name", "x", "y"]), L = (d: string) => lengthProp(sub1(s, `nodes[${k}].${d}`, o[d]), `nodes[${k}].${d}`, ctx); names.push(String(o.name ?? "")); pos.push([L("x"), L("y")]); } });
    if (new Set(names).size !== n) bad(s, `The node names of "${s.id}" must be different`);
    const idx = (x: unknown, where: string) => { const k = names.indexOf(String(x)); if (k < 0) fail("E_UNKNOWN_REF", [s.id], `${where} of "${s.id}" names unknown node "${String(x)}"`, { path: propPath(s, where), suggestion: `Nodes: ${names.join(", ")}.` }); return k; };
    const edges = listProp<unknown>(s, "edges", { max: 80, optional: true }).map((q, k) => { if (!Array.isArray(q) || q.length < 2 || q.length > 3) fail("E_SCHEMA", [s.id], `edges[${k}] of "${s.id}" must be [from, to] or [from, to, weight]`, { path: propPath(s, `edges[${k}]`) }); const e = q as unknown[]; const a = idx(e[0], `edges[${k}]`), b = idx(e[1], `edges[${k}]`); if (a === b) bad(s, `edges[${k}] of "${s.id}" joins a node to itself; use the state and selfLoop parts for loops`); return { a, b, w: e[2] === undefined ? undefined : formatLabelMarkup(String(e[2]), [s.id]) }; });
    const path = listProp<unknown>(s, "path", { optional: true, max: 26 }).map((q, k) => idx(q, `path[${k}]`)), ps = new Set<string>();
    path.slice(1).forEach((b, k) => { const a = path[k]!, dir = boolProp(s, "directed"); if (!edges.some(e => (e.a === a && e.b === b) || (!dir && e.a === b && e.b === a))) bad(s, `The path of "${s.id}" uses ${names[a]}-${names[b]}, which is not an edge`); ps.add(`${a},${b}`); if (!dir) ps.add(`${b},${a}`); });
    return { names: names.map(q => formatLabelMarkup(q, [s.id])), pos, edges, r: lengthProp(s, "r", ctx, { default: 0.2, positive: true }), directed: boolProp(s, "directed"), on: new Set(path), path: ps };
  },
  draw: (pen, p) => {
    const mids: Pt[] = [];
    p.edges.forEach(e => {
      const a = p.pos[e.a]!, b = p.pos[e.b]!, L = Math.hypot(b[0] - a[0], b[1] - a[1]), u: Pt = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], hot = p.path.has(`${e.a},${e.b}`), col = hot ? C.force : EDGE, w = hot ? 2.5 : 1.4;
      if (L < 2.4 * p.r) bad({ id: "graph" }, `Nodes ${p.names[e.a]} and ${p.names[e.b]} are too close`, "Spread the nodes or reduce r.");
      // Two opposite directed edges run side by side.
      const twin = p.directed && p.edges.some(q => q.a === e.b && q.b === e.a), off = twin ? Math.min(p.r * 0.45, pen.px(5)) : 0, n: Pt = [-u[1] * off, u[0] * off], g = Math.sqrt(p.r * p.r - off * off);
      const s: Pt = [a[0] + u[0] * g + n[0], a[1] + u[1] * g + n[1]], t: Pt = [b[0] - u[0] * (g + (p.directed ? pen.px(1) : 0)) + n[0], b[1] - u[1] * (g + (p.directed ? pen.px(1) : 0)) + n[1]];
      p.directed ? pen.arrow([s, t], col, w) : pen.line(s, t, col, w);
      mids.push([(s[0] + t[0]) / 2, (s[1] + t[1]) / 2]);
    });
    p.pos.forEach((q, k) => node(pen, ...q, p.r, p.names[k]!, p.on.has(k)));
    p.edges.forEach((e, k) => {
      if (!e.w) return;
      const a = p.pos[e.a]!, b = p.pos[e.b]!, th = Math.atan2(b[1] - a[1], b[0] - a[0]), t = textPx(e.w, 11), spots = [];
      for (const f of [0.5, 0.4, 0.6, 0.32, 0.68]) for (const s of [1, -1]) { const d = 3.5 + t.w / 2 * Math.abs(Math.sin(th)) + t.h / 2 * Math.abs(Math.cos(th)); spots.push({ x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f, dx: -s * Math.sin(th) * d, dy: s * Math.cos(th) * d }); }
      pen.place(e.w, spots, { color: INK }); void k;
    });
    pen.argAnchors.node = k => p.pos[k] ? pen.w(p.pos[k]!) : undefined; pen.argAnchors.edge = k => mids[k] ? pen.w(mids[k]!) : undefined;
    pen.refs.nodes = { value: p.names.length, dim: DIMLESS }; pen.refs.edges = { value: p.edges.length, dim: DIMLESS };
  },
});
addSample("networkGraph", (id, c, r) => [{ id, type: "networkGraph", at: P(c.x, c.y - 0.05), size: 1.1, r: 0.24, directed: r() < 0.5, nodes: ["A", "B", "C", "D", "E"], edges: [["A", "B", 4], ["B", "C", 2], ["C", "D", 7], ["D", "E", 3], ["E", "A", 1], ["A", "C", 5]], path: ["A", "B", "C"] }]);

sketch<{ size: number; b: string[][]; cw: number; ch: number }>({
  type: "hashTable", aliases: ["hashBuckets"], category: "computing",
  description: "Hash table with separate chaining: a column of numbered buckets, each followed by the chain of its keys. Origin at the top left corner of the bucket column. bucket(k) is the centre of bucket k.",
  options: { buckets: "one list of keys per bucket, e.g. [[21], [], [2, 9], [10]]", cell: "cell width (default 0.55)", h: "row height (default 0.42)" },
  anchors: ["bucket(k)"], anchorArgs: { bucket: "number" }, frame: "none",
  props: (s, ctx) => { const b = listProp<unknown>(s, "buckets", { min: 1, max: 24 }).map((q, k) => cells(sub1(s, `buckets[${k}]`, q), `buckets[${k}]`, { min: 0, max: 12 })); return { size: b.length, b, cw: lengthProp(s, "cell", ctx, { default: 0.55, positive: true }), ch: lengthProp(s, "h", ctx, { default: 0.42, positive: true }) }; },
  draw: (pen, p) => {
    const Y = (k: number) => -(k + 0.5) * p.ch, g = Math.max(pen.px(18), p.cw * 0.45), h = p.ch * 0.8;
    p.b.forEach((q, k) => {
      const b = box(p.cw * 0.4, Y(k), p.cw * 0.8, p.ch); pen.fill(b, C.surfaceFill, EDGE, 1.4).fit(p.cw * 0.4, Y(k), String(k), b, 11, C.text);
      let x = p.cw * 0.8; q.forEach(t => { const c = box(x + g + p.cw / 2, Y(k), p.cw, h); pen.fill(c, C.white, EDGE, 1.2).arrow([[x, Y(k)], [x + g - pen.px(1), Y(k)]], INK, 1.2).fit(x + g + p.cw / 2, Y(k), t, c, 11); x += g + p.cw; });
    });
    pen.argAnchors.bucket = k => p.b[k] ? pen.at(p.cw * 0.4, Y(k)) : undefined;
    const n = p.b.reduce((a, q) => a + q.length, 0); pen.refs.keys = { value: n, dim: DIMLESS }; pen.refs.loadFactor = { value: n / p.b.length, dim: DIMLESS };
    pen.setLabel(p.cw * 0.4, 0, ["above", "above-right", "left"]);
  },
});
addSample("hashTable", (id, c, r) => [{ id, type: "hashTable", at: P(c.x - 1.3, c.y + 1.05), h: 0.52, cell: 0.6, buckets: [["21"], [], ["2", "9"], [pickOf(r, ["10", "24"])]] }]);

// --- memory and data layout ----------------------------------------------------------------------------------

sketch<{ rows: { text: string; size: number; fill: string }[]; addr: string[]; w: number; h: number; growth: boolean }>({
  type: "memoryMap", aliases: ["memoryLayout", "addressSpace", "stackFrame"], category: "computing",
  description: "Memory layout as a column of regions, highest address at the top: process address spaces, stack frames, linker maps. Region heights follow `size`; `addresses` label the boundary lines on the left. Origin at the bottom left corner. region(k) is the centre of region k counted from the top.",
  options: { regions: "[{text: \"stack\", size?: 1, fill?: colour}, ...] or texts, from the top down", addresses: "texts for the boundaries from the top down (regions + 1 entries, null to skip)", w: "width (default 1.6)", h: "total height (default 2.4)" },
  anchors: ["region(k)", "boundary(k)", "rightOf(k)"], anchorArgs: { region: "number", boundary: "number", rightOf: "number" }, hooks: ["outline"], frame: "none",
  props: (s, ctx) => {
    const rows = listProp<unknown>(s, "regions", { min: 1, max: 24 }).map((q, k) => { if (typeof q === "string") return { text: formatLabelMarkup(q, [s.id]), size: 1, fill: C.white as string }; const o = objAt(s, `regions[${k}]`, q, ["text", "size", "fill"]); return { text: o.text === undefined || o.text === "" ? "" : formatLabelMarkup(String(o.text), [s.id]), size: numProp(sub1(s, `regions[${k}].size`, o.size), `regions[${k}].size`, ctx, { default: 1, min: 0.05 }), fill: colorProp(sub1(s, `regions[${k}].fill`, o.fill), `regions[${k}].fill`, C.white) }; });
    const addr = s.addresses === undefined ? [] : cells(s, "addresses", { max: rows.length + 1 }); return { rows, addr, w: lengthProp(s, "w", ctx, { default: 1.6, positive: true }), h: lengthProp(s, "h", ctx, { default: 2.4, positive: true }), growth: false };
  },
  draw: (pen, p) => {
    const tot = p.rows.reduce((a, r) => a + r.size, 0), ys = [p.h]; for (const r of p.rows) ys.push(ys[ys.length - 1]! - p.h * r.size / tot);
    p.rows.forEach((r, k) => { const b = box(p.w / 2, (ys[k]! + ys[k + 1]!) / 2, p.w, ys[k]! - ys[k + 1]!); pen.fill(b, r.fill, EDGE, 1.4); if (r.text) pen.fit(p.w / 2, (ys[k]! + ys[k + 1]!) / 2, r.text, b, 11); });
    p.addr.forEach((t, k) => { if (!t) return; pen.line([-pen.px(5), ys[k]!], [0, ys[k]!], EDGE, 1).text(0, ys[k]!, t, { anchor: "end", dx: -8 }); });
    const f = (x: number) => (k: number) => p.rows[k] ? pen.at(x, (ys[k]! + ys[k + 1]!) / 2) : undefined;
    pen.body(box(p.w / 2, p.h / 2, p.w, p.h)).anchor("center", p.w / 2, p.h / 2).anchor("bottom", p.w / 2, 0).anchor("top", p.w / 2, p.h).anchor("left", 0, p.h / 2).anchor("right", p.w, p.h / 2); pen.argAnchors.region = f(p.w / 2); pen.argAnchors.rightOf = f(p.w); pen.argAnchors.boundary = k => ys[k] === undefined ? undefined : pen.at(0, ys[k]!);
    pen.setLabel(p.w / 2, p.h, ["above", "below", "above-right", "right"], p.addr[0] ? 4 : 0);
  },
});
addSample("memoryMap", (id, c, r) => [{ id, type: "memoryMap", at: P(c.x - 0.5, c.y - 1.1), w: 1.7, h: 2.2, regions: [{ text: "stack" }, { text: "", size: 1.2, fill: "surfaceFill" }, { text: "heap" }, { text: "data" }, { text: "text", fill: pickOf(r, ["bodyFill", "white"]) }], addresses: ["0xFFFF", null, null, null, null, "0x0000"] }]);

sketch<{ f: { bits: number; name: string; value?: string }[]; w: number; h: number; tot: number; nums: boolean }>({
  type: "bitField", aliases: ["instructionFormat", "wordFormat"], category: "computing",
  description: "Word layout as a row of bit fields, most significant on the left: instruction formats, IEEE 754 numbers, packet headers, status registers. Field widths are proportional to their bits, bit numbers mark the field ends above, and an optional value row shows the contents. Origin at the centre. field(k) is the centre of field k from the left. Ref bits.",
  options: { fields: "[{name: \"opcode\", bits: 6, value?: \"100011\"}, ...] from the most significant", w: "overall width (default 3.4)", h: "row height (default 0.45)", numbers: "show the bit numbers (default true)" },
  anchors: ["field(k)", "fieldBottom(k)"], anchorArgs: { field: "number", fieldBottom: "number" }, hooks: ["outline"], frame: "none",
  props: (s, ctx) => { const f = listProp<unknown>(s, "fields", { min: 1, max: 32 }).map((q, k) => { const o = objAt(s, `fields[${k}]`, q, ["name", "bits", "value"]); return { name: o.name === undefined || o.name === "" ? "" : formatLabelMarkup(String(o.name), [s.id]), bits: numProp(sub1(s, `fields[${k}].bits`, o.bits), `fields[${k}].bits`, ctx, { min: 1, max: 1024, integer: true }), value: o.value === undefined ? undefined : formatLabelMarkup(String(o.value), [s.id]) }; }); return { f, w: lengthProp(s, "w", ctx, { default: 3.4, positive: true }), h: lengthProp(s, "h", ctx, { default: 0.45, positive: true }), tot: f.reduce((a, q) => a + q.bits, 0), nums: boolProp(s, "numbers", true) }; },
  draw: (pen, p) => {
    const vals = p.f.some(q => q.value), H = p.h * (vals ? 2 : 1), xs = [-p.w / 2]; for (const q of p.f) xs.push(xs[xs.length - 1]! + p.w * q.bits / p.tot);
    let hi = p.tot - 1;
    p.f.forEach((q, k) => {
      const a = xs[k]!, b = xs[k + 1]!, m = (a + b) / 2, row = (y: number) => box(m, y, b - a, p.h);
      pen.fill(row(H / 2 - p.h / 2), C.surfaceFill, EDGE, 1.4); if (q.name) pen.fit(m, H / 2 - p.h / 2, q.name, row(H / 2 - p.h / 2), 11);
      if (vals) { pen.fill(row(H / 2 - 1.5 * p.h), C.white, EDGE, 1.4); if (q.value) pen.fit(m, H / 2 - 1.5 * p.h, q.value, row(H / 2 - 1.5 * p.h), 11); }
      if (p.nums) { const lo = hi - q.bits + 1, wide = pen.toPx(b - a) > textPx(String(hi), 11).w + textPx(String(lo), 11).w + 8; if (q.bits > 1 && wide) pen.text(a, H / 2, String(hi), { anchor: "start", dx: 2, dy: 10.5, color: C.constraint }).text(b, H / 2, String(lo), { anchor: "end", dx: -2, dy: 10.5, color: C.constraint }); else pen.text(m, H / 2, q.bits > 1 && pen.toPx(b - a) > textPx(`${hi}–${lo}`, 11).w + 2 ? `${hi}–${lo}` : String(hi), { dy: 10.5, color: C.constraint }); }
      hi -= q.bits;
    });
    pen.body(box(0, 0, p.w, H)).anchor("center", 0, 0); pen.argAnchors.field = k => p.f[k] ? pen.at((xs[k]! + xs[k + 1]!) / 2, H / 2 - p.h / 2) : undefined; pen.argAnchors.fieldBottom = k => p.f[k] ? pen.at((xs[k]! + xs[k + 1]!) / 2, -H / 2) : undefined;
    pen.refs.bits = { value: p.tot, dim: DIMLESS }; pen.setLabel(0, -H / 2, ["below", "below-right", "above", "right"]);
  },
});
addSample("bitField", (id, c, r) => [{ id, type: "bitField", at: P(c.x, c.y), w: 3.6, h: 0.5, fields: pickOf(r, [[{ name: "S", bits: 3, value: "1" }, { name: "exp", bits: 8, value: "129" }, { name: "fraction", bits: 14, value: "0.25" }], [{ name: "op", bits: 7 }, { name: "rs", bits: 5 }, { name: "rt", bits: 5 }, { name: "immediate", bits: 15 }]]) }]);

// --- UML ---------------------------------------------------------------------------------------------------------

sketch<{ name: string; st?: string; attrs: string[]; ops: string[]; w?: number }>({
  type: "umlClass", aliases: ["classBox"], category: "computing",
  description: "UML class box with name, attribute and operation compartments; the width follows the longest line. Origin at the centre. Join boxes with a connector between their sides,.",
  options: { name: "class name", stereotype: "line above the name, e.g. interface (written in guillemets)", attributes: "[\"- balance: double\", ...]", operations: "[\"+ deposit(x: double)\", ...]", w: "minimum width (default: fits the text)" },
  hooks: ["outline"], frame: "none",
  props: (s, ctx) => ({ name: textProp(s, "name") ?? fail("E_SCHEMA", [s.id], `"${s.id}" needs a "name"`, { path: propPath(s, "name") }), st: textProp(s, "stereotype"), attrs: s.attributes === undefined ? [] : cells(s, "attributes", { min: 0, max: 24 }), ops: s.operations === undefined ? [] : cells(s, "operations", { min: 0, max: 24 }), w: s.w === undefined ? undefined : lengthProp(s, "w", ctx, { positive: true }) }),
  draw: (pen, p) => {
    const L = 16, pad = 8, all = [...p.attrs, ...p.ops], st = p.st ? `«${p.st}»` : undefined, wpx = Math.max(textPx(p.name, 12).w, st ? textPx(st, 11).w : 0, ...all.map(t => textPx(t, 11).w)) + 2 * pad, W = Math.max(pen.px(wpx), p.w ?? 0);
    const hn = (st ? 2 : 1) * L + 8, ha = Math.max(p.attrs.length * L, 4) + 6, ho = Math.max(p.ops.length * L, 4) + 6, H = pen.px(hn + ha + ho), b = box(0, 0, W, H), y = (px: number) => H / 2 - pen.px(px);
    pen.fill(b, C.white).fill(box(0, H / 2 - pen.px(hn) / 2, W, pen.px(hn)), C.surfaceFill).loop(b, EDGE, 1.4).line([-W / 2, y(hn)], [W / 2, y(hn)], EDGE, 1).line([-W / 2, y(hn + ha)], [W / 2, y(hn + ha)], EDGE, 1).body(b);
    if (st) pen.text(0, y(4 + L / 2), st);
    pen.text(0, y(4 + L * (st ? 1.5 : 0.5)), p.name, { size: 12, color: INK });
    p.attrs.forEach((t, k) => pen.text(-W / 2, y(hn + 3 + L * (k + 0.5)), t, { anchor: "start", dx: pad })); p.ops.forEach((t, k) => pen.text(-W / 2, y(hn + ha + 3 + L * (k + 0.5)), t, { anchor: "start", dx: pad }));
    pen.anchor("center", 0, 0); pen.setLabel(0, H / 2, ["above", "right", "below", "left"]);
  },
});
addSample("umlClass", (id, c, r) => [{ id, type: "umlClass", at: P(c.x, c.y), name: pickOf(r, ["Account", "Shape"]), ...(r() < 0.4 ? { stereotype: "abstract" } : {}), attributes: ["- id: int", "- total: double"], operations: ["+ add(x: double)", "+ total(): double"] }]);

sketch<{ who: string[]; msg: { from: number; to: number; text?: string; kind: "sync" | "async" | "return" }[]; gap: number; step: number; act: [number, number, number][] }>({
  type: "sequenceDiagram", aliases: ["lifelines", "messageSequence"], category: "computing",
  description: "UML sequence diagram: participants across the top with dashed lifelines, and messages down the page in the order given (sync: solid with a filled head, async: solid with an open head, return: dashed with an open head). A message from a participant to itself loops back. `activations` draws bars. The origin is the top centre of the header row. lifeline(k) is the bottom of lifeline k, message(k) the middle of message k.",
  options: { participants: "[\"Client\", \"Server\", ...]", messages: "[{from: 0 or name, to: 1 or name, text: \"GET /\", kind: \"sync\"}, ...]", gap: "distance between lifelines (default 1.6)", step: "distance between messages (default 0.45)", activations: "[[participant, first message, last message], ...]" },
  anchors: ["lifeline(k)", "message(k)"], anchorArgs: { lifeline: "number", message: "number" }, frame: "none", labels: false,
  props: (s, ctx) => {
    const raw = listProp<unknown>(s, "participants", { min: 2, max: 12 }).map(String), who = raw.map(t => formatLabelMarkup(t, [s.id]));
    const idx = (x: unknown, where: string) => { const k = typeof x === "number" ? x : raw.indexOf(String(x)); if (!Number.isInteger(k) || k < 0 || k >= raw.length) fail("E_UNKNOWN_REF", [s.id], `${where} of "${s.id}" names unknown participant ${JSON.stringify(x)}`, { path: propPath(s, where), suggestion: `Participants: ${raw.join(", ")}.` }); return k; };
    const msg = listProp<unknown>(s, "messages", { min: 1, max: 40 }).map((q, k) => { const o = objAt(s, `messages[${k}]`, q, ["from", "to", "text", "kind"]); return { from: idx(o.from, `messages[${k}].from`), to: idx(o.to, `messages[${k}].to`), text: o.text === undefined || o.text === "" ? undefined : formatLabelMarkup(String(o.text), [s.id]), kind: enumProp(sub1(s, `messages[${k}].kind`, o.kind), `messages[${k}].kind`, ["sync", "async", "return"] as const, "sync") }; });
    const act = listProp<unknown>(s, "activations", { optional: true, max: 24 }).map((q, k) => { if (!Array.isArray(q) || q.length !== 3) fail("E_SCHEMA", [s.id], `activations[${k}] of "${s.id}" must be [participant, first message, last message]`, { path: propPath(s, `activations[${k}]`) }); const [a, b, c] = q as unknown[]; if (![b, c].every(x => Number.isInteger(x) && (x as number) >= 0 && (x as number) < msg.length) || (c as number) < (b as number)) bad(s, `activations[${k}] of "${s.id}" must name messages 0-${msg.length - 1} in order`); return [idx(a, `activations[${k}]`), b, c] as [number, number, number]; });
    return { who, msg, gap: lengthProp(s, "gap", ctx, { default: 1.6, positive: true }), step: lengthProp(s, "step", ctx, { default: 0.45, positive: true }), act };
  },
  draw: (pen, p) => {
    const n = p.who.length, X = (k: number) => (k - (n - 1) / 2) * p.gap, hh = pen.px(24), ys: number[] = []; let y = -hh - p.step;
    p.msg.forEach(m => { ys.push(y); y -= m.from === m.to ? p.step * 1.6 : p.step; });
    const end = y + p.step * 0.3, aw = pen.px(4.5), wOf = (k: number, i: number) => p.act.some(([w, a, b]) => w === k && i >= a && i <= b) ? aw : 0;
    if (pen.toPx(p.step) < 20) bad({ id: "sequence" }, "Messages are closer than 20 px on screen", "Increase step.");
    p.who.forEach((t, k) => { const w = Math.max(pen.px(textPx(t, 12).w + 14), pen.px(40)); if (w > p.gap * 0.96) bad({ id: "sequence" }, `Participant "${t}" is wider than the gap between lifelines`, "Increase gap or shorten the name."); const b = box(X(k), -hh / 2, w, hh); pen.fill(b, C.surfaceFill, EDGE, 1.4).fit(X(k), -hh / 2, t, b, 12);
      // The lifeline is broken where an activation bar covers it.
      let from = -hh; const bars = p.act.filter(q => q[0] === k).sort((a, c) => a[1] - c[1]); for (const [, a, c] of bars) { const t0 = ys[a]! + pen.px(4), t1 = ys[c]! - (p.msg[c]!.from === p.msg[c]!.to ? p.step * 0.6 : 0) - pen.px(4); if (from > t0) pen.line([X(k), from], [X(k), t0], C.component, 1, true); pen.fill(box(X(k), (t0 + t1) / 2, 2 * aw, t0 - t1), C.bodyFill, C.body, 1); from = t1; } pen.line([X(k), from], [X(k), end], C.component, 1, true); });
    p.msg.forEach((m, i) => {
      const yy = ys[i]!, d = Math.sign(m.to - m.from) || 1, a: Pt = [X(m.from) + d * wOf(m.from, i), yy], dash = m.kind === "return", self = m.from === m.to;
      const b: Pt = self ? [a[0], yy - p.step * 0.6] : [X(m.to) - d * wOf(m.to, i) - d * pen.px(1), yy], path: Pt[] = self ? [a, [a[0] + Math.min(p.gap * 0.3, pen.px(30)), yy], [a[0] + Math.min(p.gap * 0.3, pen.px(30)), b[1]], [b[0] + pen.px(1), b[1]]] : [a, b];
      if (m.kind === "sync") pen.arrow(path, INK, 1.4); else { for (let k = 1; k < path.length; k++) pen.line(path[k - 1]!, path[k]!, INK, 1.4, dash); const t = path[path.length - 1]!, s = self ? 1 : -d; pen.poly([[t[0] + s * pen.px(7), t[1] + pen.px(4)], t, [t[0] + s * pen.px(7), t[1] - pen.px(4)]], INK, 1.4); }
      if (m.text) { if (self) pen.text(path[1]![0], (yy + b[1]) / 2, m.text, { anchor: "start", dx: 5 }); else { if (Math.abs(m.to - m.from) === 1 && textPx(m.text, 11).w > pen.toPx(p.gap) - 14) bad({ id: "sequence" }, `Message "${m.text}" is longer than its arrow`, "Increase gap or shorten the text."); pen.text(Math.abs(m.to - m.from) % 2 ? (X(m.from) + X(m.to)) / 2 : (X(m.from) + X(m.from + d)) / 2, yy, m.text, { dy: 10.5 }); } }
    });
    pen.anchor("top", 0, 0).anchor("bottom", 0, end).anchor("center", 0, end / 2); pen.argAnchors.lifeline = k => p.who[k] ? pen.at(X(k), end) : undefined; pen.argAnchors.message = k => p.msg[k] ? pen.at((X(p.msg[k]!.from) + X(p.msg[k]!.to)) / 2, ys[k]!) : undefined;
    pen.refs.messages = { value: p.msg.length, dim: DIMLESS };
  },
});
addSample("sequenceDiagram", (id, c, r) => [{ id, type: "sequenceDiagram", at: P(c.x, c.y + 1.25), gap: 1.9, step: 0.47, participants: ["Client", "Server"], messages: [{ from: 0, to: 1, text: "SYN" }, { from: 1, to: 0, text: "SYN+ACK", kind: "return" }, { from: 0, to: 1, text: "ACK", kind: pickOf(r, ["sync", "async"]) }], activations: [[1, 0, 1]] }]);

// --- neural network and schedules -------------------------------------------------------------------------------------

sketch<{ L: number[]; w: number; h: number; r: number; names: string[] }>({
  type: "neuralNetwork", aliases: ["multilayerPerceptron", "mlp"], category: "computing",
  description: "Fully connected feed-forward network: one column of neurons per layer, every neuron joined to all of the next layer. Origin at the centre. neuron anchors: input(k) and output(k) count from the top; layer(k) is the top of layer k. Ref weights = number of connections.",
  options: { layers: "neurons per layer, e.g. [3, 4, 2]", names: "text below each layer, e.g. [\"input\", \"hidden\", \"output\"]", w: "width between the first and last layer (default 2.6)", h: "height of the tallest layer (default 1.8)", r: "neuron radius (default 0.14)" },
  anchors: ["input(k)", "output(k)", "layer(k)"], anchorArgs: { input: "number", output: "number", layer: "number" }, frame: "none",
  props: (s, ctx) => { const L = numList(s, "layers", ctx, { min: 2, max: 8, lo: 1, hi: 12, integer: true }); return { L, w: lengthProp(s, "w", ctx, { default: 2.6, positive: true }), h: lengthProp(s, "h", ctx, { default: 1.8, positive: true }), r: lengthProp(s, "r", ctx, { default: 0.14, positive: true }), names: s.names === undefined ? [] : cells(s, "names", { max: L.length }) }; },
  draw: (pen, p) => {
    const m = Math.max(...p.L), gap = m > 1 ? (p.h - 2 * p.r) / (m - 1) : 0, X = (j: number) => -p.w / 2 + p.w * j / (p.L.length - 1), Y = (j: number, k: number) => ((p.L[j]! - 1) / 2 - k) * gap;
    if (m > 1 && gap < 2.15 * p.r) bad({ id: "network" }, "The neurons of the tallest layer would touch", "Increase h or reduce r.");
    let n = 0;
    for (let j = 1; j < p.L.length; j++) for (let a = 0; a < p.L[j - 1]!; a++) for (let b = 0; b < p.L[j]!; b++) { const P0: Pt = [X(j - 1), Y(j - 1, a)], P1: Pt = [X(j), Y(j, b)], l = Math.hypot(P1[0] - P0[0], P1[1] - P0[1]), u: Pt = [(P1[0] - P0[0]) / l, (P1[1] - P0[1]) / l]; n++; pen.line([P0[0] + u[0] * p.r, P0[1] + u[1] * p.r], [P1[0] - u[0] * p.r, P1[1] - u[1] * p.r], C.component, 0.8); }
    p.L.forEach((c, j) => { for (let k = 0; k < c; k++) pen.circle(X(j), Y(j, k), p.r, j === 0 ? C.surfaceFill : j === p.L.length - 1 ? C.mechanismFill : C.bodyFill, j === 0 || j === p.L.length - 1 ? EDGE : C.body); if (p.names[j]) pen.text(X(j), -p.h / 2, p.names[j]!, { dy: -11 }); });
    const J = p.L.length - 1; pen.argAnchors.input = k => Number.isInteger(k) && k >= 0 && k < p.L[0]! ? pen.at(X(0) - p.r, Y(0, k)) : undefined; pen.argAnchors.output = k => Number.isInteger(k) && k >= 0 && k < p.L[J]! ? pen.at(X(J) + p.r, Y(J, k)) : undefined; pen.argAnchors.layer = k => p.L[k] ? pen.at(X(k), Y(k, 0) + p.r) : undefined;
    pen.anchor("center", 0, 0); pen.refs.weights = { value: n, dim: DIMLESS }; pen.refs.neurons = { value: p.L.reduce((a, b) => a + b, 0), dim: DIMLESS };
  },
});
addSample("neuralNetwork", (id, c, r) => [{ id, type: "neuralNetwork", at: P(c.x, c.y + 0.15), layers: pickOf(r, [[3, 4, 2], [2, 3, 3, 1]]), h: 1.8, w: 2.5, names: ["input"] }]);

sketch<{ rows: { name: string; bars: { s: number; e: number; t?: string; c: string }[] }[]; w: number; rh: number; T: number; tick: number; unit?: string }>({
  type: "ganttChart", aliases: ["scheduleChart", "pipelineChart"], category: "computing",
  description: "Schedule on a time axis: one row per task, process, core or instruction, with bars from start to end and text inside. Use it for CPU scheduling, project plans and pipeline diagrams. The origin is the bottom left corner of the chart; time runs right from 0. time(t) is a point on the axis, barEnd(k) the right end of row k's last bar.",
  options: { rows: "[{name: \"P1\", bars: [[0, 3, \"run\"], [5, 7]]}, ...] from the top; a bar is [start, end, text?, colour?]", w: "width of the time axis (default 3)", rowHeight: "default 0.42", end: "end of the time axis (default the last bar)", tick: "tick step (default 1)", unit: "axis name, e.g. t / ms" },
  anchors: ["time(t)", "barEnd(k)"], anchorArgs: { time: "number", barEnd: "number" }, frame: "none", labels: false,
  props: (s, ctx) => {
    const num = (x: unknown, w: string) => numProp(sub1(s, w, x), w, ctx, { min: 0 });
    const rows = listProp<unknown>(s, "rows", { min: 1, max: 24 }).map((q, k) => { const o = objAt(s, `rows[${k}]`, q, ["name", "bars"]); if (!Array.isArray(o.bars)) fail("E_SCHEMA", [s.id], `rows[${k}].bars of "${s.id}" must be a list`, { path: propPath(s, `rows[${k}].bars`) }); const bars = (o.bars as unknown[]).map((b, j) => { if (!Array.isArray(b) || b.length < 2 || b.length > 4) fail("E_SCHEMA", [s.id], `rows[${k}].bars[${j}] of "${s.id}" must be [start, end, text?, colour?]`, { path: propPath(s, `rows[${k}].bars[${j}]`) }); const [a, e, t, c] = b as unknown[], w = `rows[${k}].bars[${j}]`; return { s: num(a, w), e: num(e, w), t: t === undefined || t === "" || t === null ? undefined : formatLabelMarkup(String(t), [s.id]), c: colorProp(sub1(s, w, c), w, MARK) }; }).sort((a, b) => a.s - b.s); bars.forEach((b, j) => { if (b.e <= b.s) bad(s, `A bar of row ${k} of "${s.id}" ends before it starts`); if (j && b.s < bars[j - 1]!.e - 1e-9) bad(s, `Bars of row ${k} of "${s.id}" overlap at time ${b.s}`); }); return { name: formatLabelMarkup(String(o.name ?? ""), [s.id]), bars }; });
    const last = Math.max(...rows.flatMap(r => r.bars.map(b => b.e))), T = numProp(s, "end", ctx, { default: last }); if (T < last) bad(s, `"end" of "${s.id}" is before its last bar`); const tick = numProp(s, "tick", ctx, { default: 1 }); if (!(tick > 0) || T / tick > 60) bad(s, `"tick" of "${s.id}" gives too many ticks`);
    return { rows, w: lengthProp(s, "w", ctx, { default: 3, positive: true }), rh: lengthProp(s, "rowHeight", ctx, { default: 0.42, positive: true }), T, tick, unit: textProp(s, "unit") };
  },
  draw: (pen, p) => {
    const X = (t: number) => p.w * t / p.T, n = p.rows.length, H = n * p.rh, Y = (k: number) => H - (k + 0.5) * p.rh;
    pen.line([0, 0], [p.w, 0], C.axis, 1).line([0, 0], [0, H], C.axis, 1);
    const step = Math.max(1, Math.ceil((textPx(String(p.T), 11).w + 3) / pen.toPx(X(p.tick))));
    for (let k = 0; k * p.tick <= p.T + 1e-9; k++) { const t = k * p.tick; pen.line([X(t), 0], [X(t), -pen.px(4)], C.axis, 1); if (k % step === 0) pen.text(X(t), 0, String(Number(t.toFixed(6))), { dy: -13 }); }
    if (p.unit) pen.text(p.w / 2, 0, p.unit, { dy: -28 });
    p.rows.forEach((r, k) => { if (r.name) pen.text(0, Y(k), r.name, { anchor: "end", dx: -6, color: INK }); for (const b of r.bars) { const q = box((X(b.s) + X(b.e)) / 2, Y(k), X(b.e) - X(b.s), p.rh * 0.8); pen.fill(q, b.c, EDGE, 1.2); if (b.t) pen.fit((X(b.s) + X(b.e)) / 2, Y(k), b.t, q, 11); } });
    pen.argAnchors.time = t => t >= 0 && t <= p.T ? pen.at(X(t), 0) : undefined; pen.argAnchors.barEnd = k => p.rows[k]?.bars.length ? pen.at(X(p.rows[k]!.bars[p.rows[k]!.bars.length - 1]!.e), Y(k)) : undefined;
    pen.anchor("center", p.w / 2, H / 2).anchor("bottom", p.w / 2, 0).anchor("top", p.w / 2, H); pen.refs.end = { value: Math.max(...p.rows.flatMap(r => r.bars.map(b => b.e))), dim: DIMLESS };
  },
});
addSample("ganttChart", (id, c, r) => [{ id, type: "ganttChart", at: P(c.x - 1.3, c.y - 0.6), w: 2.8, rowHeight: 0.48, rows: [{ name: "P1", bars: [[0, 3, "run"], [5, 7]] }, { name: "P2", bars: [[3, 5, "run"]] }, { name: "P3", bars: [[7, between(r, 8, 9)]] }], end: 9, unit: "t / ms" }]);

