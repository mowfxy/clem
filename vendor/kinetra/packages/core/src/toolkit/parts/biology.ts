/**
 * Biology and earth science: cells, the membrane, a neuron, DNA, chromosomes,
 * Punnett squares, pedigrees, cladograms, rock strata with faults, and the
 * layers of the Earth. Shapes are the simplified ones of textbook figures;
 * genetics parts work their contents out from the parents' genotypes.
 */
import { DIMLESS } from "../expr.js";
import { fail } from "../errors.js";
import { formatLabelMarkup } from "../text_metrics.js";
import { DEG, P, addSample, boolProp, enumProp, lengthProp, listProp, numProp, pickOf, propPath, between, colorProp, textPx } from "./kit.js";
import { C, bad, box, ell, hatchLines, objAt, ring, rrect, sketch, smooth, stadium, sub1 } from "./sketch.js";
import type { Pen, Pt } from "./sketch.js";

const INK: string = C.ink, EDGE: string = C.mechanismDark, PLANT: string = C.normal;
/** Small deterministic generator for scattered dots, so figures never change between runs. */
const scatter = (seed: number) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

// --- cells ------------------------------------------------------------------------------------------------

/** Mitochondrion: outer membrane with folded cristae. */
function mito(pen: Pen, x: number, y: number, L: number, a: number): void {
  const R = ([u, w]: Pt): Pt => [x + u * Math.cos(a) - w * Math.sin(a), y + u * Math.sin(a) + w * Math.cos(a)], h = L * 0.27;
  pen.fill(ring(0, 0, L / 2, h, 40).map(R), C.white, C.ray, 1.4);
  const n = 7; pen.poly(Array.from({ length: n * 6 + 1 }, (_, k) => { const t = k / (n * 6), u = -0.36 * L + 0.72 * L * t; return R([u, Math.sin(t * n * Math.PI) * h * 0.62 * Math.sqrt(Math.max(0, 1 - (u / (L * 0.46)) ** 2))]); }), C.ray, 1);
}
const CELL_ANCHORS = ["nucleus", "nucleolus", "membrane", "cytoplasm", "mitochondrion", "ribosome", "golgi", "er", "vacuole", "wall", "chloroplast"];
sketch<{ plant: boolean; w: number; h: number }>({
  type: "biologicalCell", aliases: ["animalCell", "plantCell"], category: "biology",
  description: "Simplified animal or plant cell in section, centred on the origin: membrane, cytoplasm, nucleus with nucleolus, mitochondria, endoplasmic reticulum, Golgi body, ribosomes and a vacuole; the plant cell adds a cell wall, a large central vacuole and chloroplasts. Each organelle is an anchor for leader callouts (list the cell in their mayTouch). For an animal cell, wall and chloroplast fall back to the membrane.",
  options: { kind: "animal (default) | plant", w: "width (default 3)", h: "height (default 2.2)" }, anchors: CELL_ANCHORS, hooks: ["outline"], frame: "none",
  props: (s, ctx) => ({ plant: enumProp(s, "kind", ["animal", "plant"] as const, s.type === "plantCell" ? "plant" : "animal") === "plant", w: lengthProp(s, "w", ctx, { default: 3, positive: true }), h: lengthProp(s, "h", ctx, { default: 2.2, positive: true }) }),
  draw: (pen, p) => {
    const a = p.w / 2, b = p.h / 2, m = Math.min(a, b), S = (x: number, y: number): Pt => [x * a, y * b];
    const set = (o: Record<string, Pt>) => { for (const [k, q] of Object.entries(o)) pen.anchor(k, ...q); };
    const nucleus = (x: number, y: number, r: number) => { pen.fill(ring(x, y, r, r * 0.92), C.mechanismFill, EDGE, 1.8).fill(ring(x + r * 0.2, y + r * 0.15, r * 0.3), C.mechanismMid); };
    /** Folded sheets around the nucleus: arcs joined at alternate ends. */
    const er = (x: number, y: number, r: number, a0: number, a1: number) => { const n = 3, g = m * 0.075, pts: Pt[] = []; for (let k = 0; k < n; k++) { const q = ell(x, y, r + g * k, (r + g * k) * 0.92, a0, a1, 16); pts.push(...(k % 2 ? q.reverse() : q)); } pen.poly(pts, C.rayAlt, 1.6); };
    const golgi = (x: number, y: number, L: number) => { for (let k = 0; k < 4; k++) { const l = L * (1 - 0.13 * k); pen.poly(Array.from({ length: 13 }, (_, j) => { const t = -1 + j / 6; return [x + t * l / 2, y + k * m * 0.07 + (t * t) * m * 0.07] as Pt; }), C.acceleration, 2); } };
    const dots = (region: (x: number, y: number) => boolean, n: number) => { const r = scatter(7); let k = 0, first: Pt | undefined; for (let i = 0; i < 400 && k < n; i++) { const q = S(r() * 1.9 - 0.95, r() * 1.9 - 0.95); if (region(q[0], q[1])) { pen.dot(...q, C.component, 1.3); first ??= q; k++; } } return first!; };
    const far = (x: number, y: number, r: number) => (u: number, w: number) => Math.hypot(u - x, w - y) > r;
    if (!p.plant) {
      // A gently irregular oval.
      const out = smooth(Array.from({ length: 14 }, (_, k) => { const t = 2 * Math.PI * k / 14, q = 0.96 + 0.035 * Math.sin(3 * t + 0.6) - 0.02 * Math.cos(5 * t); return S(q * Math.cos(t), q * Math.sin(t)); }), true, 8);
      pen.fill(out, C.surfaceFill, C.body, 2).body(out);
      const N = S(-0.12, 0.08), rn = m * 0.36; nucleus(...N, rn); er(N[0], N[1], rn + m * 0.1, -70 * DEG, 40 * DEG);
      const M1 = S(0.62, 0.34), M2 = S(-0.5, -0.56); mito(pen, ...M1, m * 0.46, -20 * DEG); mito(pen, ...M2, m * 0.46, 25 * DEG);
      const G = S(0.3, -0.62); golgi(...G, m * 0.5); const V = S(-0.62, 0.34); pen.circle(...V, m * 0.12, C.white, EDGE); pen.circle(...S(-0.72, -0.12), m * 0.09, C.bodyFill, C.body);
      const inC = (x: number, y: number) => (x / a) ** 2 + (y / b) ** 2 < 0.72, avoid = [far(N[0], N[1], rn + m * 0.33), far(...M1, m * 0.3), far(...M2, m * 0.3), far(G[0], G[1] + m * 0.1, m * 0.34), far(...V, m * 0.18), far(...S(-0.72, -0.12), m * 0.14)];
      const rb = dots((x, y) => inC(x, y) && avoid.every(f => f(x, y)), 14), mem = S(0.68, 0.68);
      set({ nucleus: [N[0] - rn * 0.45, N[1] - rn * 0.3], nucleolus: [N[0] + rn * 0.2, N[1] + rn * 0.15], membrane: mem, cytoplasm: S(0.8, -0.1), mitochondrion: M1, ribosome: rb, golgi: [G[0], G[1] + m * 0.1], er: [N[0] + rn + m * 0.17, N[1]], vacuole: V, wall: mem, chloroplast: mem });
    } else {
      const wall = rrect(0, 0, p.w, p.h, m * 0.2), t = m * 0.075, mem = rrect(0, 0, p.w - 2 * t, p.h - 2 * t, m * 0.16);
      pen.fill(wall, C.componentLight, PLANT, 1.6).fill(mem, C.surfaceFill, C.body, 1.4).body(wall);
      const vac = smooth([S(-0.05, 0.6), S(0.42, 0.56), S(0.62, 0.2), S(0.55, -0.42), S(0.1, -0.58), S(-0.22, -0.4), S(-0.12, 0.05)], true, 10); pen.fill(vac, C.bodyFill, C.body, 1.4);
      const N = S(-0.6, 0.38), rn = m * 0.28; nucleus(...N, rn);
      const chl = (x: number, y: number, ang: number) => { const L = m * 0.36, R = ([u, w]: Pt): Pt => [x + u * Math.cos(ang) - w * Math.sin(ang), y + u * Math.sin(ang) + w * Math.cos(ang)]; pen.fill(ring(0, 0, L / 2, L * 0.27, 32).map(R), C.normal, C.greenDark, 1.4); for (const u of [-0.24, 0, 0.24]) for (const w of [-0.1, 0, 0.1]) pen.line(R([(u - 0.08) * L, w * L]), R([(u + 0.08) * L, w * L]), C.surfaceFill, 1); };
      const c1 = S(0.8, 0.5); chl(...c1, 80 * DEG); chl(...S(0.79, -0.45), 95 * DEG); chl(...S(-0.55, -0.72), 5 * DEG); chl(...S(0.32, -0.79), 0); chl(...S(0.2, 0.8), 0);
      const M = S(-0.68, -0.28); mito(pen, ...M, m * 0.38, 60 * DEG); const G = S(-0.26, 0.62); golgi(G[0], G[1] - m * 0.1, m * 0.3);
      set({ nucleus: [N[0] - rn * 0.4, N[1] - rn * 0.3], nucleolus: [N[0] + rn * 0.2, N[1] + rn * 0.15], wall: S(-0.4, 1 - t / b / 2), membrane: [-a + t, S(0, 0.05)[1]], cytoplasm: S(-0.36, -0.18), mitochondrion: M, golgi: [G[0], G[1]], vacuole: S(0.2, 0), chloroplast: c1, ribosome: S(-0.45, -0.45), er: [N[0], N[1] - rn - m * 0.17] });
      er(N[0], N[1], rn + m * 0.08, -150 * DEG, -40 * DEG); for (const [x, y] of [[-0.45, -0.45], [-0.38, -0.32], [-0.5, -0.3], [-0.3, 0.3], [-0.24, 0.36], [0.62, 0.72]]) pen.dot(...S(x!, y!), C.component, 1.3);
    }
    pen.anchor("center", 0, 0).anchor("top", 0, b).setLabel(0, b, ["above", "below", "above-right", "right"], 1);
  },
});
addSample("biologicalCell", (id, c, r) => [{ id, type: "biologicalCell", at: P(c.x, c.y), kind: pickOf(r, ["animal", "plant"] as const), w: 3.2, h: 2.4 }]);

sketch<{ w: number; h: number; protein: string }>({
  type: "cellMembrane", aliases: ["phospholipidBilayer", "membrane"], category: "biology",
  description: "Phospholipid bilayer in section along x: two rows of lipids with their heads outward and tails meeting in the middle, with an optional protein in the centre: a channel (open pore), a carrier (closed on one side) or a pump. Origin at the centre; outside is above. Anchors: outside, inside (just clear of the heads), pore, head, tail, protein.",
  options: { w: "length (default 3.4)", h: "thickness (default 0.9)", protein: "none | channel (default) | carrier | pump" }, anchors: ["outside", "inside", "pore", "head", "tail", "protein"], frame: "none",
  props: (s, ctx) => { const w = lengthProp(s, "w", ctx, { default: 3.4, positive: true }), h = lengthProp(s, "h", ctx, { default: 0.9, positive: true }); if (w < 2 * h) bad(s, `The membrane "${s.id}" must be at least twice as long as it is thick`); return { w, h, protein: enumProp(s, "protein", ["channel", "none", "carrier", "pump"] as const, "channel") }; },
  draw: (pen, p) => {
    const b = p.h / 2, r = p.h * 0.125, gap = p.protein === "none" ? 0 : p.h * 0.5, side = p.w / 2 - gap, n = Math.max(2, Math.floor((p.protein === "none" ? p.w : side) / (2.12 * r))), xs: number[] = [];
    if (p.protein === "none") for (let k = 0; k < n; k++) xs.push(-p.w / 2 + p.w * (k + 0.5) / n); else for (const s of [-1, 1]) for (let k = 0; k < n; k++) xs.push(s * (gap + side * (k + 0.5) / n));
    for (const x of xs) for (const s of [1, -1]) {
      for (const d of [-0.42, 0.42]) pen.poly(Array.from({ length: 9 }, (_, k) => { const t = k / 8; return [x + d * r + 0.16 * r * Math.sin(t * 2.5 * Math.PI) * (d > 0 ? 1 : -1), s * (b - 2 * r - (b - 2 * r) * 0.93 * t)] as Pt; }), C.component, 1.2);
      pen.circle(x, s * (b - r), r, C.bodyFill, C.body);
    }
    if (p.protein !== "none") {
      const g = gap * 0.88, q = p.protein === "channel" ? 0.24 : 0.3, H = b * 1.16;
      const half = (s: number, tp: number, bt: number): Pt[] => smooth([[s * g * tp, H * 0.94], [s * g * 0.75, H * 1.02], [s * g, H * 0.6], [s * g * 0.86, 0], [s * g, -H * 0.6], [s * g * 0.75, -H * 1.02], [s * g * bt, -H * 0.94], [s * g * (tp + bt) / 2 * 0.9, 0]], true, 8);
      const [tp, bt] = p.protein === "channel" ? [q, q] : [0.5, 0.04];
      for (const s of [1, -1]) pen.fill(half(s, tp!, bt!), C.mechanismFill, EDGE, 1.6);
      pen.anchor("protein", g * 0.6, b * 0.3).anchor("pore", 0, 0);
      if (p.protein === "pump") { pen.dot(g * 0.62, -b * 0.5, C.force, 3); }
    } else pen.anchor("protein", 0, 0).anchor("pore", 0, 0);
    const e = b * 1.2 + pen.px(6); pen.anchor("center", 0, 0).anchor("outside", 0, e).anchor("inside", 0, -e).anchor("head", xs[0]!, b - r).anchor("tail", xs[0]!, b * 0.35);
    pen.setLabel(-p.w * 0.3, b, ["above", "below", "above-left", "above-right"], 1);
  },
});
addSample("cellMembrane", (id, c, r) => [{ id, type: "cellMembrane", at: P(c.x, c.y), w: 3.5, h: 1.1, protein: pickOf(r, ["channel", "none", "carrier"] as const) }]);

sketch<{ w: number }>({
  type: "neuron", aliases: ["nerveCell"], category: "biology",
  description: "Motor neuron, cell body on the left and axon running right: branching dendrites, nucleus, myelinated axon with nodes of Ranvier, and axon terminals. Origin at the middle of the cell. Anchors: dendrite, soma, nucleus, axonHillock, axon, myelin, node (of Ranvier), terminal.",
  options: { w: "overall length (default 3.6)" }, anchors: ["dendrite", "soma", "nucleus", "axonHillock", "axon", "myelin", "node", "terminal"], frame: "rotate",
  props: (s, ctx) => ({ w: lengthProp(s, "w", ctx, { default: 3.6, positive: true }) }),
  draw: (pen, p) => {
    const w = p.w, sx = -0.3 * w, R = 0.072 * w, t = Math.max(0.012 * w, pen.px(1.5)), col = C.bodyFill, st = C.body;
    // Processes first (tapering), then the body over their roots.
    const branch = (pts: Pt[], r0: number, r1: number) => { const q = smooth(pts, false, 6), n = q.length; const L: Pt[] = [], Rr: Pt[] = []; q.forEach((o, k) => { const a = q[Math.max(0, k - 1)]!, b = q[Math.min(n - 1, k + 1)]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, r = r0 + (r1 - r0) * k / (n - 1); L.push([o[0] - (b[1] - a[1]) / l * r, o[1] + (b[0] - a[0]) / l * r]); Rr.push([o[0] + (b[1] - a[1]) / l * r, o[1] - (b[0] - a[0]) / l * r]); }); pen.fill([...L, ...Rr.reverse()], col, st, 1); };
    const D: number[] = [100, 145, 185, 225, 262]; const tips: Pt[] = [];
    D.forEach((d, k) => { const a = d * DEG, u: Pt = [Math.cos(a), Math.sin(a)], o = (q: number, s: number): Pt => [sx + u[0] * q - u[1] * s, u[1] * q + u[0] * s], L = w * (k % 2 ? 0.15 : 0.135); branch([o(R * 0.8, 0), o(L * 0.8, L * 0.04), o(L * 1.25, L * 0.3)], t * 1.5, t * 0.5); branch([o(L * 0.78, 0.02 * L), o(L * 1.05, -L * 0.12), o(L * 1.3, -L * 0.34)], t, t * 0.4); tips.push(o(L * 1.25, L * 0.3)); });
    const x0 = sx + R * 0.7, x1 = 0.33 * w; pen.fill([[x0, t * 2.4], [x0 + R * 0.9, t], [x1, t], [x1, -t], [x0 + R * 0.9, -t], [x0, -t * 2.4]], col, st, 1);
    const nT = 4; for (let k = 0; k < nT; k++) { const y = (k - (nT - 1) / 2) * w * 0.052, e: Pt = [0.465 * w, y * 1.35]; branch([[x1 - t, 0], [x1 + w * 0.05, y * 0.6], e], t * 0.8, t * 0.6); pen.circle(...e, t * 1.6, col, st); }
    const body = smooth(Array.from({ length: 10 }, (_, k) => { const a = 2 * Math.PI * k / 10, q = R * (k % 2 ? 1.12 : 0.98); return [sx + q * Math.cos(a), q * Math.sin(a)] as Pt; }), true, 8); pen.fill(body, col, st, 1.6).circle(sx, 0, R * 0.42, C.mechanismFill, EDGE).dot(sx, 0, EDGE, 1.8);
    const m0 = sx + R * 1.9, m1 = x1 - w * 0.015, n = 4, g = w * 0.016, L = (m1 - m0 - g * (n - 1)) / n, my = t * 2.5; const mx: number[] = [];
    for (let k = 0; k < n; k++) { const a = m0 + k * (L + g); mx.push(a); pen.fill(rrect(a + L / 2, 0, L, 2 * my, my * 0.8), C.surfaceFill, EDGE, 1.4); }
    pen.anchor("center", 0, 0).anchor("soma", sx - R * 0.6, R * 0.5).anchor("nucleus", sx, 0).anchor("dendrite", ...tips[1]!).anchor("axonHillock", x0 + R * 0.6, 0).anchor("axon", m0 - (m0 - x0 - R * 0.9) / 2, 0).anchor("myelin", mx[1]! + L / 2, my).anchor("node", mx[2]! - g / 2, 0).anchor("terminal", 0.465 * w, 0.078 * w * 1.35);
    pen.setLabel(mx[1]! + L, my, ["above", "below", "above-right"], 2);
  },
});
addSample("neuron", (id, c) => [{ id, type: "neuron", at: P(c.x, c.y), w: 3.7 }]);

// --- genetics -------------------------------------------------------------------------------------------------

const PAIR: Record<string, string> = { A: "T", T: "A", G: "C", C: "G", U: "A" }, BASE: Record<string, string> = { A: C.force, T: C.rayAlt, U: C.rayAlt, G: C.normal, C: C.acceleration };
sketch<{ seq: string; kind: "ladder" | "helix"; w: number; h: number; rna: boolean }>({
  type: "dna", aliases: ["dnaLadder", "doubleHelix"], category: "biology",
  description: "DNA along x, centred on the origin. ladder: the flat base-pair diagram; you give the top strand 5′ to 3′ and the complementary strand (A-T, G-C) is worked out, with two bars for A-T and three for G-C hydrogen bonds. helix: the double helix seen from the side, with rungs. pair(k) is the middle of base pair k. Refs pairs and gc (fraction of G-C pairs).",
  options: { sequence: "bases of the top strand, 1-24 letters A C G T (default ATGCCA)", kind: "ladder (default) | helix", w: "length (default 0.5 per base pair, helix 3.4)", h: "width across the strands (default 1.3, helix 0.8)" },
  anchors: ["pair(k)", "fivePrime", "threePrime"], anchorArgs: { pair: "number" }, frame: "none",
  props: (s, ctx) => { const seq = String(s.sequence ?? "ATGCCA").toUpperCase(); if (!/^[ACGT]{1,24}$/.test(seq)) bad(s, `"sequence" of "${s.id}" must be 1-24 of the letters A, C, G, T`); const kind = enumProp(s, "kind", ["ladder", "helix"] as const, s.type === "doubleHelix" ? "helix" : "ladder"); return { seq, kind, w: lengthProp(s, "w", ctx, { default: kind === "helix" ? 3.4 : 0.5 * seq.length, positive: true }), h: lengthProp(s, "h", ctx, { default: kind === "helix" ? 0.8 : 1.3, positive: true }), rna: false }; },
  draw: (pen, p) => {
    const n = p.seq.length, H = p.h / 2, X = (k: number) => -p.w / 2 + p.w * (k + 0.5) / n;
    pen.anchor("center", 0, 0); pen.argAnchors.pair = k => p.seq[k] ? pen.at(X(k), 0) : undefined; pen.refs.pairs = { value: n, dim: DIMLESS }; pen.refs.gc = { value: [...p.seq].filter(b => b === "G" || b === "C").length / n, dim: DIMLESS };
    if (p.kind === "ladder") {
      const st = p.h * 0.055, bw = Math.min(p.w / n * 0.72, pen.px(26)), hb = pen.px(9), c = p.w / n; if (pen.toPx(c) < 15) bad({ id: "dna" }, "The base pairs are closer than 15 px on screen", "Increase w or shorten the sequence.");
      [...p.seq].forEach((b, k) => { const x = X(k); for (const [s, q] of [[1, b], [-1, PAIR[b]!]] as const) { const y0 = s * hb / 2, y1 = s * (H - st), f = box(x, (y0 + y1) / 2, bw, Math.abs(y1 - y0)); pen.fill(f, C.white, BASE[q]!, 1.6).fit(x, (y0 + y1) / 2, q, f, 12, BASE[q]!); } const m = b === "G" || b === "C" ? 3 : 2; for (let j = 0; j < m; j++) { const xx = x + (j - (m - 1) / 2) * pen.px(4); pen.line([xx, -hb / 2 + pen.px(1.5)], [xx, hb / 2 - pen.px(1.5)], C.component, 1.2); } });
      for (const s of [1, -1]) pen.fill(box(0, s * (H - st / 2), p.w, st), C.steel, EDGE, 1);
      for (const [x, y, t, an, d] of [[-p.w / 2, H, "5′", "end", -5], [p.w / 2, H, "3′", "start", 5], [-p.w / 2, -H, "3′", "end", -5], [p.w / 2, -H, "5′", "start", 5]] as const) pen.text(x, y - Math.sign(y) * st / 2, t, { size: 12, color: INK, anchor: an, dx: d });
      pen.anchor("fivePrime", -p.w / 2, H).anchor("threePrime", p.w / 2, H);
    } else {
      // Two strands half a turn (offset by the minor groove) apart; each crossing hides the back strand.
      const turns = Math.max(1, Math.round(p.w / (p.h * 2.1) * 2) / 2), ph = 2.45, Y = (x: number, f: number) => H * Math.cos(2 * Math.PI * turns * (x + p.w / 2) / p.w + f), Z = (x: number, f: number) => Math.sin(2 * Math.PI * turns * (x + p.w / 2) / p.w + f), N = Math.round(turns * 60), m = Math.round(turns * 10);
      for (let k = 0; k < m; k++) { const x = -p.w / 2 + p.w * (k + 0.5) / m, a = Y(x, 0), b = Y(x, ph); if (Math.abs(a - b) > pen.px(6)) { const q = "ATGC"[k % 4]!; pen.line([x, a], [x, (a + b) / 2], BASE[q]!, 2).line([x, (a + b) / 2], [x, b], BASE[PAIR[q]!]!, 2); } }
      const run = (f: number, front: boolean, col: string) => { let cur: Pt[] = []; const flush = () => { if (cur.length > 1) { pen.poly(cur, C.white, 3); pen.poly(cur, col, front ? 3 : 2.5); } cur = []; }; for (let k = 0; k <= N; k++) { const x = -p.w / 2 + p.w * k / N; if (Z(x, f) >= -0.05 === front) cur.push([x, Y(x, f)]); else flush(); } flush(); };
      run(0, false, C.steel); run(ph, false, C.steel); run(0, true, C.body); run(ph, true, C.mechanismMid);
      pen.anchor("fivePrime", -p.w / 2, Y(-p.w / 2, 0)).anchor("threePrime", p.w / 2, Y(p.w / 2, 0));
    }
    pen.setLabel(0, H, ["above", "below", "above-right"], 1);
  },
});
addSample("dna", (id, c, r) => r() < 0.6 ? [{ id, type: "dna", at: P(c.x, c.y), sequence: pickOf(r, ["ATGCCA", "GATTAC"]), w: 2.9, h: 1.4 }] : [{ id, type: "dna", kind: "helix", at: P(c.x, c.y), w: 3.5, h: 0.9 }]);

sketch<{ h: number; dup: boolean; arm: number; fill: string; second?: string }>({
  type: "chromosome", category: "biology",
  description: "Chromosome standing upright, centred on its centromere at the origin: two sister chromatids after replication, or a single chromatid. Give two chromosomes different fills to show the maternal and paternal copy.",
  options: { h: "height (default 1.6)", duplicated: "two sister chromatids (default true)", armRatio: "short arm / long arm, 0.2-1 (default 0.6)", fill: "palette colour (default ray)" }, anchors: ["centromere", "shortArm", "longArm"], frame: "rotate",
  props: (s, ctx) => ({ h: lengthProp(s, "h", ctx, { default: 1.6, positive: true }), dup: boolProp(s, "duplicated", true), arm: numProp(s, "armRatio", ctx, { default: 0.6, min: 0.2, max: 1 }), fill: colorProp(s, "fill", C.ray) }),
  draw: (pen, p) => {
    const up = p.h * p.arm / (1 + p.arm), dn = p.h - up, w = p.h * 0.085;
    for (const s of p.dup ? [-1, 1] : [0]) for (const [L, d] of [[up, 1], [dn, -1]] as const) { const e: Pt = [s * w * (0.7 + 1.1 * L / p.h * 2), d * (L - w)]; pen.fill(stadium([s * w * 0.75, 0], e, w * 0.8, w), p.fill, INK, 1.2); }
    // Cover the seam where the two arms of a chromatid meet.
    for (const s of p.dup ? [-1, 1] : [0]) for (const [L, d] of [[up, 1], [dn, -1]] as const) { const q = pen.px(0.7); pen.fill(stadium([s * w * 0.75, 0], [s * w * (0.7 + 1.1 * L / p.h * 2), d * (L - w)], w * 0.8 - q, w - q), p.fill); }
    pen.fill(ring(0, 0, w * (p.dup ? 0.62 : 0.5)), C.mechanismDark).anchor("center", 0, 0).anchor("centromere", 0, 0).anchor("shortArm", p.dup ? w * 1.4 : 0, up * 0.7).anchor("longArm", p.dup ? w * 1.6 : 0, -dn * 0.7);
  },
});
addSample("chromosome", (id, c, r) => [{ id, type: "chromosome", at: P(c.x - 0.6, c.y), h: 2, armRatio: pickOf(r, [0.5, 0.7, 1]) }, { id: `${id}_s`, type: "chromosome", at: P(c.x + 0.7, c.y), h: 2, duplicated: false, fill: "rayAlt" }]);

/** Gametes of a genotype such as "Aa" or "AaBb": one allele per gene, in order. */
export function gametes(g: string): string[] { let out = [""]; for (let k = 0; k < g.length; k += 2) out = out.flatMap(p => [p + g[k]!, p + g[k + 1]!]); return out; }
const joinAlleles = (a: string, b: string) => [...a].map((x, k) => { const y = b[k]!; return x <= y ? x + y : y + x; }).join("");
sketch<{ p1: string; p2: string; cell: number; phen: boolean; names: [string?, string?] }>({
  type: "punnettSquare", aliases: ["punnett"], category: "biology",
  description: "Punnett square worked out from the two parents' genotypes: gametes along the edges, offspring in the cells (dominant allele written first), for one gene (Aa × Aa, 2 × 2) or two (AaBb × AaBb, 4 × 4). Cells whose phenotype is recessive for every gene are shaded. Origin at the top left corner of the cells; parent 1 runs across the top. cell(k) counts in reading order. Refs: cells, recessive (cells with all genes recessive), dominant (cells with every dominant phenotype).",
  options: { parent1: "genotype across the top, e.g. Aa or AaBb (upper case = dominant)", parent2: "genotype down the side", cell: "cell size (default 0.7)", shade: "shade the all-recessive cells (default true)", names: "[text for parent 1, text for parent 2], e.g. [\"♀ Aa\", \"♂ Aa\"]" },
  anchors: ["cell(k)"], anchorArgs: { cell: "number" }, hooks: ["outline"], frame: "none",
  props: (s, ctx) => { const g = (k: string) => { const t = String(s[k] ?? ""); if (!/^([A-Za-z]{2}){1,2}$/.test(t) || [...t].some((c, j) => j % 2 && c.toLowerCase() !== t[j - 1]!.toLowerCase())) fail("E_SCHEMA", [s.id], `"${k}" of "${s.id}" must be a genotype such as "Aa" or "AaBb"`, { path: propPath(s, k), measured: { [k]: s[k] } }); return t; }, p1 = g("parent1"), p2 = g("parent2"); if (p1.toLowerCase() !== p2.toLowerCase()) bad(s, `The parents of "${s.id}" must carry the same genes in the same order`); const names = listProp<unknown>(s, "names", { optional: true, max: 2 }).map(q => formatLabelMarkup(String(q), [s.id])) as [string?, string?]; return { p1, p2, cell: lengthProp(s, "cell", ctx, { default: 0.7, positive: true }), phen: boolProp(s, "shade", true), names }; },
  draw: (pen, p) => {
    const G1 = gametes(p.p1), G2 = gametes(p.p2), n = G1.length, c = p.cell, at = (i: number, j: number): Pt => [(j + 0.5) * c, -(i + 0.5) * c]; let rec = 0, dom = 0;
    G2.forEach((b, i) => G1.forEach((a, j) => { const g = joinAlleles(a, b), genes = g.match(/../g)!, r = genes.every(q => q === q.toLowerCase()), d = genes.every(q => q !== q.toLowerCase()); if (r) rec++; if (d) dom++; const f = box(...at(i, j), c, c); pen.fill(f, r && p.phen ? C.bodyFill : C.white, EDGE, 1.4).fit(...at(i, j), g, f, 12); }));
    G1.forEach((a, j) => pen.text((j + 0.5) * c, 0, a, { size: 12, color: C.force, dy: 11 })); G2.forEach((b, i) => pen.text(0, -(i + 0.5) * c, b, { size: 12, color: C.rayAlt, anchor: "end", dx: -7 }));
    const w = n * c, gw = Math.max(...G2.map(q => textPx(q, 12).w)); if (p.names[0]) pen.text(w / 2, 0, p.names[0], { size: 12, color: C.force, dy: 28 }); if (p.names[1]) pen.text(0, -w / 2, p.names[1], { size: 12, color: C.rayAlt, anchor: "end", dx: -7 - gw - 9 });
    pen.body(box(w / 2, -w / 2, w, w)).anchor("center", w / 2, -w / 2); pen.argAnchors.cell = k => Number.isInteger(k) && k >= 0 && k < n * n ? pen.at(...at(Math.floor(k / n), k % n)) : undefined;
    pen.refs.cells = { value: n * n, dim: DIMLESS }; pen.refs.recessive = { value: rec, dim: DIMLESS }; pen.refs.dominant = { value: dom, dim: DIMLESS }; pen.setLabel(w, -w / 2, ["right", "below", "left"]);
  },
});
addSample("punnettSquare", (id, c, r) => [{ id, type: "punnettSquare", at: P(c.x - 0.6, c.y + 0.6), cell: 0.8, parent1: "Aa", parent2: pickOf(r, ["Aa", "aa"]), names: ["Aa"] }]);

interface Person { sex: "m" | "f" | "?"; on: boolean; carrier: boolean; x: number; gen: number; name?: string }
sketch<{ people: Person[]; couples: { a: number; b: number; kids: number[] }[]; r: number; dy: number; dx: number }>({
  type: "pedigree", aliases: ["familyTree", "pedigreeChart"], category: "biology",
  description: "Pedigree chart with the standard symbols: squares are males, circles females, filled symbols affected, half-filled carriers; couples are joined by a line from which their children hang. Origin at the top centre; generations get Roman numerals on the left. person(k) is the centre of person k in the order given.",
  options: { people: "[{sex: \"m\" | \"f\" | \"?\", generation: 1, x: 0, affected?: true, carrier?: true, name?: text}, ...]; x counts in symbol spacings", couples: "[[father index, mother index, [child indices]], ...]", r: "half size of a symbol (default 0.17)", levelGap: "distance between generations (default 0.85)", spacing: "world length of one x step (default 0.7)" },
  anchors: ["person(k)"], anchorArgs: { person: "number" }, frame: "none",
  props: (s, ctx) => {
    const people = listProp<unknown>(s, "people", { min: 1, max: 40 }).map((q, k) => { const w = `people[${k}]`, o = objAt(s, w, q, ["sex", "generation", "x", "affected", "carrier", "name"]); return { sex: enumProp(sub1(s, `${w}.sex`, o.sex), `${w}.sex`, ["m", "f", "?"] as const, "?"), gen: numProp(sub1(s, `${w}.generation`, o.generation), `${w}.generation`, ctx, { min: 1, max: 6, integer: true }), x: numProp(sub1(s, `${w}.x`, o.x), `${w}.x`, ctx), on: o.affected === true, carrier: o.carrier === true, name: o.name === undefined ? undefined : formatLabelMarkup(String(o.name), [s.id]) }; });
    const ok = (k: unknown): k is number => Number.isInteger(k) && (k as number) >= 0 && (k as number) < people.length;
    const couples = listProp<unknown>(s, "couples", { optional: true, max: 20 }).map((q, k) => { const [a, b, kids] = (Array.isArray(q) ? q : []) as unknown[]; if (!ok(a) || !ok(b) || !Array.isArray(kids) || !kids.every(ok)) fail("E_SCHEMA", [s.id], `couples[${k}] of "${s.id}" must be [parent, parent, [children]] with indices 0-${people.length - 1}`, { path: propPath(s, `couples[${k}]`) }); if (people[a as number]!.gen !== people[b as number]!.gen || (kids as number[]).some(c => people[c]!.gen !== people[a as number]!.gen + 1)) bad(s, `couples[${k}] of "${s.id}": partners share a generation and children belong to the next one`); return { a: a as number, b: b as number, kids: kids as number[] }; });
    return { people, couples, r: lengthProp(s, "r", ctx, { default: 0.17, positive: true }), dy: lengthProp(s, "levelGap", ctx, { default: 0.85, positive: true }), dx: lengthProp(s, "spacing", ctx, { default: 0.7, positive: true }) };
  },
  draw: (pen, p) => {
    const xs = p.people.map(q => q.x), mid = (Math.min(...xs) + Math.max(...xs)) / 2, at = (k: number): Pt => [(p.people[k]!.x - mid) * p.dx, -(p.people[k]!.gen - 1) * p.dy - p.r];
    p.couples.forEach(c => { const [a, b] = [at(c.a), at(c.b)].sort((q, w) => q[0] - w[0]) as [Pt, Pt], m = (a[0] + b[0]) / 2, y = a[1], yb = y - p.dy * 0.55; pen.line([a[0] + p.r, y], [b[0] - p.r, y], INK, 1.4); if (!c.kids.length) return; const K = c.kids.map(at).sort((q, w) => q[0] - w[0]); pen.line([m, y], [m, yb], INK, 1.4); if (K.length > 1 || Math.abs(K[0]![0] - m) > 1e-9) pen.line([Math.min(m, K[0]![0]), yb], [Math.max(m, K[K.length - 1]![0]), yb], INK, 1.4); for (const q of K) pen.line([q[0], yb], [q[0], q[1] + p.r], INK, 1.4); });
    p.people.forEach((q, k) => { const [x, y] = at(k), r = p.r, S: Pt[] = q.sex === "m" ? box(x, y, 2 * r, 2 * r) : q.sex === "f" ? ring(x, y, r) : [[x - r, y], [x, y - r], [x + r, y], [x, y + r]]; pen.fill(S, q.on ? C.mechanismMid : C.white, INK, 1.4); if (q.carrier && !q.on) { const half: Pt[] = q.sex === "m" ? box(x + r / 2, y, r, 2 * r) : q.sex === "f" ? ell(x, y, r, r, -Math.PI / 2, Math.PI / 2, 24) : [[x, y - r], [x + r, y], [x, y + r]]; pen.fill(half, C.mechanismMid, INK, 1); } if (q.name) pen.text(x, y - r, q.name, { dy: -10 }); });
    const G = [...new Set(p.people.map(q => q.gen))], xl = Math.min(...p.people.map((_, k) => at(k)[0])) - p.r; for (const g of G) pen.text(xl, -(g - 1) * p.dy - p.r, ["I", "II", "III", "IV", "V", "VI"][g - 1]!, { anchor: "end", dx: -12, color: C.constraint, size: 12 });
    pen.anchor("top", 0, 0); pen.argAnchors.person = k => p.people[k] ? pen.at(...at(k)) : undefined; pen.refs.affected = { value: p.people.filter(q => q.on).length, dim: DIMLESS }; pen.refs.people = { value: p.people.length, dim: DIMLESS };
  },
});
addSample("pedigree", (id, c, r) => [{ id, type: "pedigree", at: P(c.x + 0.15, c.y + 0.85), spacing: 0.75, people: [{ sex: "m", generation: 1, x: 1, carrier: true }, { sex: "f", generation: 1, x: 2, carrier: true }, { sex: "f", generation: 2, x: 0 }, { sex: "m", generation: 2, x: 1, affected: true }, { sex: "f", generation: 2, x: 2, carrier: r() < 0.5 }, { sex: "m", generation: 2, x: 3, carrier: true }], couples: [[0, 1, [2, 3, 4, 5]]] }]);

type Clade = { name: string } | { kids: Clade[]; trait?: string };
sketch<{ tree: Clade; n: number; w: number; h: number; depth: number }>({
  type: "cladogram", aliases: ["phylogeneticTree"], category: "biology",
  description: "Cladogram (phylogenetic tree) from nested groups, drawn as square brackets with the root on the left and the taxa aligned on the right. A group is a list; an optional {trait, group} names the shared derived character at the branch leading to that group. Origin at the root, on the left. tip(k) is the end of taxon k from the top. Ref taxa.",
  options: { tree: "nested lists of names, e.g. [\"shark\", [\"frog\", [\"lizard\", \"mouse\"]]], or {trait: \"lungs\", group: [...]} in place of a list", w: "length from the root to the tips (default 2.2)", h: "height (default 0.5 per taxon)" },
  anchors: ["root", "tip(k)"], anchorArgs: { tip: "number" }, frame: "none",
  props: (s, ctx) => { let n = 0, depth = 0; const read = (q: unknown, d: number): Clade => { depth = Math.max(depth, d); if (typeof q === "string" && q) { n++; return { name: formatLabelMarkup(q, [s.id]) }; } const o = Array.isArray(q) ? { group: q, trait: undefined } : objAt(s, "tree", q, ["trait", "group"]); if (!Array.isArray(o.group) || o.group.length < 2 || d > 12) fail("E_SCHEMA", [s.id], `Every group in the "tree" of "${s.id}" must be a list of at least two names or groups`, { path: propPath(s, "tree") }); return { kids: (o.group as unknown[]).map(x => read(x, d + 1)), trait: o.trait === undefined ? undefined : formatLabelMarkup(String(o.trait), [s.id]) }; }; const tree = read(s.tree, 0); if ("name" in tree || n > 24) bad(s, `"tree" of "${s.id}" must be a group of 2-24 taxa`); return { tree, n, depth, w: lengthProp(s, "w", ctx, { default: 2.2, positive: true }), h: lengthProp(s, "h", ctx, { default: 0.5 * n, positive: true }) }; },
  draw: (pen, p) => {
    const step = p.w / (p.depth + 0.35), x0 = step * 0.35, tips: Pt[] = [], traits: { x0: number; x1: number; y: number; t: string }[] = []; let i = 0; const dy = p.n > 1 ? p.h / p.n : 0;
    const go = (c: Clade, d: number): number => { if ("name" in c) { const y = ((p.n - 1) / 2 - i++) * dy; tips.push([p.w, y]); pen.text(p.w, y, c.name, { size: 12, color: INK, anchor: "start", dx: 5 }); return y; } const X = x0 + step * d, ys = c.kids.map(k => { const y = go(k, d + 1); pen.line([X, y], ["name" in k ? p.w : X + step, y], INK, 1.6); return y; }), y = (Math.min(...ys) + Math.max(...ys)) / 2; pen.line([X, Math.min(...ys)], [X, Math.max(...ys)], INK, 1.6); if (c.trait) traits.push({ x0: X - step, x1: X, y, t: c.trait }); return y; };
    const y0 = go(p.tree, 0); pen.line([0, y0], [x0, y0], INK, 1.6);
    for (const t of traits) { const a = Math.max(0, t.x0), x = (a + t.x1) / 2; pen.line([x, t.y - pen.px(5)], [x, t.y + pen.px(5)], C.force, 2.5); pen.place(t.t, [{ x, y: t.y, dy: 14 }, { x, y: t.y, dy: -14 }, { x, y: t.y, anchor: "end", dx: 8, dy: 14 }, { x, y: t.y, anchor: "end", dx: 8, dy: -14 }, { x, y: t.y, anchor: "end", dx: 8, dy: 20 }], { color: C.force }); }
    pen.anchor("root", 0, y0); pen.argAnchors.tip = k => tips[k] ? pen.w(tips[k]!) : undefined; pen.refs.taxa = { value: p.n, dim: DIMLESS }; pen.setLabel(0, y0, ["above", "below", "left", "above-right"], 1);
  },
});
addSample("cladogram", (id, c, r) => [{ id, type: "cladogram", at: P(c.x - 1.75, c.y), w: 2.75, h: 2.1, tree: pickOf(r, [["shark", { trait: "lungs", group: ["frog", { trait: "hair", group: ["cat", "bat"] }] }], [["oak", "rose"], ["fern", "moss"]]]) }]);

// --- earth science -------------------------------------------------------------------------------------------------

const ROCKS = ["sandstone", "shale", "limestone", "conglomerate", "coal", "igneous", "none"] as const;
interface Rock { kind: typeof ROCKS[number]; t: number; text?: string }
sketch<{ layers: Rock[]; w: number; h: number; fault?: { x: number; dip: number; throw: number } }>({
  type: "rockLayers", aliases: ["strata", "stratigraphicSection"], category: "biology",
  description: "Cross-section through rock layers with the usual lithology patterns (sandstone dots, shale dashes, limestone bricks, conglomerate pebbles, coal black, igneous crosses), listed from the top down, thicknesses to scale. An optional fault offsets them: the block above the fault plane (the hanging wall) moves down by a positive throw (normal fault) or up by a negative one (reverse fault). Origin at the bottom left corner. layer(k) is the middle of layer k at the left edge.",
  options: { layers: "[{rock: \"" + ROCKS.join("\" | \"") + "\", t: thickness, text?: name}, ...] from the top down", w: "width (default 3)", h: "height (default 2)", fault: "{x: position along the width 0-1 (default 0.5), dip: degrees 30-85 (default 60), throw: vertical offset in thickness units}" },
  anchors: ["layer(k)", "rightOf(k)", "faultTop"], anchorArgs: { layer: "number", rightOf: "number" }, hooks: ["outline"], frame: "none",
  props: (s, ctx) => {
    const layers = listProp<unknown>(s, "layers", { min: 1, max: 12 }).map((q, k) => { const w = `layers[${k}]`, o = objAt(s, w, q, ["rock", "t", "text"]); return { kind: enumProp(sub1(s, `${w}.rock`, o.rock), `${w}.rock`, ROCKS, "none"), t: numProp(sub1(s, `${w}.t`, o.t), `${w}.t`, ctx, { default: 1, min: 1e-6 }), text: o.text === undefined ? undefined : formatLabelMarkup(String(o.text), [s.id]) }; });
    let fault: { x: number; dip: number; throw: number } | undefined; if (s.fault !== undefined) { const o = objAt(s, "fault", s.fault, ["x", "dip", "throw"]), n = (k: string, def: number | undefined, lo?: number, hi?: number) => numProp(sub1(s, `fault.${k}`, o[k]), `fault.${k}`, ctx, { default: def, min: lo, max: hi }); fault = { x: n("x", 0.5, 0.2, 0.8), dip: n("dip", 60, 30, 85) * DEG, throw: n("throw", undefined) }; const T = layers.reduce((a, l) => a + l.t, 0); if (Math.abs(fault.throw) >= T * 0.6) bad(s, `The throw of "${s.id}" must stay below 60% of the section's total thickness`); }
    return { layers, w: lengthProp(s, "w", ctx, { default: 3, positive: true }), h: lengthProp(s, "h", ctx, { default: 2, positive: true }), fault };
  },
  draw: (pen, p) => {
    const T = p.layers.reduce((a, l) => a + l.t, 0), thr = p.fault ? Math.abs(p.fault.throw) : 0, u = p.h / (T + thr), hang = p.fault ? -p.fault.throw : 0, base = thr;
    // Boundary heights of a block shifted by d (thickness units); the bottom layer fills to the base of the section.
    const tops = (d: number) => { const ys = [base * u + T * u + Math.min(d, 0) * u + (d > 0 ? 0 : 0)]; for (const l of p.layers) ys.push(ys[ys.length - 1]! - l.t * u); ys[ys.length - 1] = 0; return ys; };
    const fx = (y: number) => p.fault ? p.w * p.fault.x + (y - p.h / 2) / Math.tan(p.fault.dip) : p.w;
    // The fault dips to the left as drawn, x grows with height, so the hanging wall is the left block.
    const L = tops(p.fault ? (hang < 0 ? hang : 0) : 0), R = tops(p.fault ? (hang > 0 ? -hang : 0) : 0);
    const pattern = (q: Pt[], kind: Rock["kind"], seed: number) => {
      const xs = q.map(o => o[0]), ys = q.map(o => o[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), s = pen.px(9);
      const inside = (x: number, y: number, m = pen.px(2.5)) => { let c = false; for (let a = 0, b = q.length - 1; a < q.length; b = a++) { const A = q[a]!, B = q[b]!; if ((A[1] > y) !== (B[1] > y) && x < (B[0] - A[0]) * (y - A[1]) / (B[1] - A[1]) + A[0]) c = !c; const l2 = (B[0] - A[0]) ** 2 + (B[1] - A[1]) ** 2, t = Math.max(0, Math.min(1, ((x - A[0]) * (B[0] - A[0]) + (y - A[1]) * (B[1] - A[1])) / l2)); if (Math.hypot(x - A[0] - t * (B[0] - A[0]), y - A[1] - t * (B[1] - A[1])) < m) return false; } return c; };
      const rows = (f: (x: number, y: number, row: number) => void, sx: number, sy: number) => { const n = Math.max(1, Math.round((y1 - y0) / sy)); for (let r = 0; r < n; r++) for (let x = Math.floor(x0 / sx) * sx + (r % 2 ? sx / 2 : 0); x < x1; x += sx) f(x, y0 + (y1 - y0) * (r + 0.5) / n, r); };
      if (kind === "sandstone") rows((x, y) => { if (inside(x, y)) pen.dot(x, y, C.mechanismLight, 1); }, s * 0.9, s * 0.75);
      else if (kind === "shale") rows((x, y) => { if (inside(x, y) && inside(x + s * 0.75, y)) pen.line([x, y], [x + s * 0.75, y], C.mechanismLight, 1); }, s * 1.35, s * 0.62);
      else if (kind === "igneous") rows((x, y) => { const e = pen.px(3); if (inside(x, y, pen.px(5))) pen.line([x - e, y], [x + e, y], C.mechanismLight, 1).line([x, y - e], [x, y + e], C.mechanismLight, 1); }, s * 1.8, s * 1.3);
      else if (kind === "conglomerate") { const r = scatter(seed + 11); rows((x, y) => { const X = x + (r() - 0.5) * s * 0.5, e = pen.px(2.2 + 1.8 * r()); if (inside(X, y, e * 1.5 + pen.px(1.5))) pen.loop(ring(X, y, e * 1.35, e, 16), C.mechanismLight, 1); }, s * 1.45, s * 1.2); }
      else if (kind === "limestone") { const n = Math.max(1, Math.round((y1 - y0) / (s * 0.95))), bh = (y1 - y0) / n; for (const [a, b] of hatchLines([q], bh, 0)) if (Math.abs(b[0] - a[0]) > pen.px(4)) pen.line(a, b, C.component, 0.8); for (let r = 0; r <= n; r++) for (let x = Math.floor(x0 / (s * 2)) * s * 2 + (r % 2 ? s : 0); x < x1; x += s * 2) { const a = y0 + bh * (r - 0.5), b = a + bh, m = pen.px(0.5); if (inside(x, a + bh * 0.1, m) && inside(x, b - bh * 0.1, m)) pen.line([x, Math.max(a, y0)], [x, Math.min(b, y1)], C.component, 0.8); } }
    };
    const FILLS: Record<string, string> = { sandstone: C.surfaceFill, shale: C.mechanismFill, limestone: C.bodyFill, conglomerate: C.white, coal: C.mechanismDark, igneous: C.componentLight, none: C.white };
    const block = (ys: number[], left: boolean) => p.layers.forEach((l, k) => { const a = ys[k]!, b = ys[k + 1]!; if (a - b < 1e-9) return; const q: Pt[] = left ? [[0, b], [fx(b), b], [fx(a), a], [0, a]] : [[fx(b), b], [p.w, b], [p.w, a], [fx(a), a]]; pen.fill(q, FILLS[l.kind]!); pattern(q, l.kind, k); pen.loop(q, EDGE, 1.2); });
    block(L, true); if (p.fault) { block(R, false); const hi = Math.max(L[0]!, R[0]!); pen.line([fx(0), 0], [fx(hi + pen.px(10)), hi + pen.px(10)], C.force, 2.5); pen.anchor("faultTop", fx(hi + pen.px(10)), hi + pen.px(10)); } else pen.anchor("faultTop", p.w / 2, L[0]!);
    const E = p.fault ? R : L; p.layers.forEach((l, k) => { if (l.text) pen.text(p.w, (E[k]! + E[k + 1]!) / 2, l.text, { anchor: "start", dx: 6 }); });
    pen.argAnchors.layer = k => p.layers[k] ? pen.at(0, (L[k]! + L[k + 1]!) / 2) : undefined; pen.argAnchors.rightOf = k => p.layers[k] ? pen.at(p.w, (E[k]! + E[k + 1]!) / 2) : undefined;
    pen.body([[0, 0], [p.w, 0], [p.w, R[0]!], [0, L[0]!]]).anchor("center", p.w / 2, p.h / 2).anchor("bottom", p.w / 2, 0); pen.setLabel(p.w * 0.25, L[0]!, ["above", "below", "above-left", "left"], 1);
  },
});
addSample("rockLayers", (id, c, r) => [{ id, type: "rockLayers", at: P(c.x - 1.75, c.y - 1), w: 2.2, h: 2, layers: [{ rock: "sandstone", t: 1, text: "sandstone" }, { rock: "shale", t: 0.9, text: "shale" }, { rock: "limestone", t: 1.1, text: "limestone" }, { rock: "igneous", t: 0.9, text: "granite" }], ...(r() < 0.6 ? { fault: { throw: pickOf(r, [0.5, -0.5]), dip: 65 } } : {}) }]);

const EARTH: { name: string; r: number; fill: string }[] = [{ name: "crust", r: 6371, fill: C.acceleration }, { name: "mantle", r: 6336, fill: C.componentLight }, { name: "outer core", r: 3480, fill: C.bodyFill }, { name: "inner core", r: 1221, fill: C.ray }];
sketch<{ r: number; names: boolean }>({
  type: "earthInterior", aliases: ["earthLayers"], category: "biology",
  description: "The Earth in section, centred on the origin, with the radii of the inner core (1221 km), outer core (3480 km) and mantle to scale; the crust (about 35 km) is a line. Names can be written at the right, joined by leader lines. Anchors: crust, mantle, outerCore, innerCore.",
  options: { r: "drawn radius (default 1.1)", names: "write the layer names (default true)" }, anchors: ["crust", "mantle", "outerCore", "innerCore"], hooks: ["radius", "outline"], frame: "none",
  props: (s, ctx) => ({ r: lengthProp(s, "r", ctx, { default: 1.1, positive: true }), names: boolProp(s, "names", true) }),
  draw: (pen, p) => {
    const k = p.r / 6371, R = EARTH.map(l => l.r * k); pen.circle(0, 0, p.r, EARTH[1]!.fill, "none").loop(ring(0, 0, p.r - pen.px(1), undefined, 90), EARTH[0]!.fill, 3).circle(0, 0, R[2]!, EARTH[2]!.fill, EDGE).circle(0, 0, R[3]!, EARTH[3]!.fill, EDGE);
    const at: Pt[] = [[p.r * Math.cos(52 * DEG), p.r * Math.sin(52 * DEG)], [(R[1]! + R[2]!) / 2 * Math.cos(26 * DEG), (R[1]! + R[2]!) / 2 * Math.sin(26 * DEG)], [(R[2]! + R[3]!) / 2 * Math.cos(-14 * DEG), (R[2]! + R[3]!) / 2 * Math.sin(-14 * DEG)], [R[3]! * 0.35, -R[3]! * 0.45]];
    ["crust", "mantle", "outerCore", "innerCore"].forEach((n, i) => pen.anchor(n, ...at[i]!));
    if (p.names) at.forEach(([x, y], i) => { const X = p.r + pen.px(14), Y = [0.78, 0.32, -0.18, -0.66][i]! * p.r; if (i) pen.dot(x, y, INK, 1.8); pen.poly([[x, y], [X - pen.px(8), Y], [X, Y]], INK, 1).text(X, Y, EARTH[i]!.name, { anchor: "start", dx: 4 }); });
    pen.radius = p.r; pen.body(ring(0, 0, p.r)).anchor("center", 0, 0).anchor("top", 0, p.r).anchor("bottom", 0, -p.r).anchor("left", -p.r, 0).anchor("right", p.r, 0).setLabel(0, p.r, ["above", "above-left", "left", "below"], 1);
  },
});
addSample("earthInterior", (id, c, r) => [{ id, type: "earthInterior", at: P(c.x - 0.8, c.y), r: between(r, 0.95, 1.05) }]);
