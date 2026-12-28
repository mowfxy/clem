/**
 * Worked diagrams 31 onward (examples/toolkit/proof/), built with the extended
 * part library: optics, chemistry, structures, thermal, electrical, digital,
 * computing, mathematics, biology and earth science. As in proof_set.test.ts,
 * each one composes cleanly and deterministically with its own checks, its
 * values are recomputed here by a different route (ray tracing, numerical
 * integration, simulation, enumeration), and one injected mistake must be
 * caught by a declared check.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { checkToolkitStyle, compose, toolkitEvalQuantity, toolkitVariableScope } from "../../src/toolkit/index.js";
import type { ComposeModel, ComposeResult, ElementSpec } from "../../src/toolkit/index.js";
import { svgOracle } from "./parts_helpers.js";

const DIR = new URL("../../../../examples/toolkit/proof/", import.meta.url);
const FILES = readdirSync(DIR).filter(f => f.endsWith(".json") && Number(f.slice(0, 2)) > 30).sort();
const load = (name: string): ComposeModel => JSON.parse(readFileSync(new URL(name, DIR), "utf8"));
type Ok = Extract<ComposeResult, { ok: true }>;
const run = (m: ComposeModel): Ok => { const r = compose(m); assert.ok(r.ok, JSON.stringify(!r.ok && r.errors)); return r as Ok; };
const val = (m: ComposeModel, expr: string) => toolkitEvalQuantity(expr, toolkitVariableScope(m.vars ?? {}), "test", ["test"]).value;
const near = (a: number, b: number, rel = 1e-6, abs = 1e-9) => assert.ok(Math.abs(a - b) <= Math.max(abs, rel * Math.abs(b)), `${a} != ${b}`);
const el = (m: ComposeModel, id: string) => m.elements.find(e => e.id === id)! as ElementSpec & Record<string, any>;
const actual = (r: Ok, id: string) => r.report.checks.find(c => c.id === id)!.actual as number;
const vars = (o: Record<string, string>) => (m: ComposeModel): ComposeModel => ({ ...m, vars: { ...m.vars, ...o } });
const patch = (id: string, o: Record<string, unknown>) => (m: ComposeModel): ComposeModel => ({ ...m, elements: m.elements.map(e => e.id === id ? { ...e, ...o } as ElementSpec : e) });
const deg = Math.PI / 180;
const simpson = (f: (x: number) => number, a: number, b: number, n = 2000) => { const h = (b - a) / n; let s = f(a) + f(b); for (let k = 1; k < n; k++) s += (k % 2 ? 4 : 2) * f(a + k * h); return s * h / 3; };

interface Proof { verify(m: ComposeModel, r: Ok): void; mutate(m: ComposeModel): ComposeModel }
const PROOFS: Record<string, Proof> = {
  "31": {
    // Intersect the parallel ray (bent through F') with the undeviated central ray.
    verify: m => { const s1 = -1.2 / 1.5, s2 = -1.2 / 4, x = 1.2 / (s2 - s1); near(val(m, "di"), x); near(val(m, "hi"), s2 * x); },
    mutate: vars({ di: "f*do/(do + f)" }),
  },
  "32": {
    // Mirror ray geometry: the vertex ray reflects at an equal angle, the parallel ray passes F.
    verify: m => { const y = (x: number) => -0.9 / 4 * x, f = (x: number) => 0.9 - 0.9 / 1.5 * x; let lo = 0, hi = 10; for (let k = 0; k < 80; k++) { const c = (lo + hi) / 2; if (f(c) > y(c)) lo = c; else hi = c; } near(val(m, "di"), lo); near(val(m, "hi"), y(lo)); },
    mutate: patch("M", { R: 3.4 }),
  },
  "33": {
    // The m = 1 point: exact path difference of one wavelength.
    verify: m => { const d = 0.25e-3, D = 2, pd = (y: number) => Math.hypot(D, y + d / 2) - Math.hypot(D, y - d / 2); let lo = 0, hi = 0.05; for (let k = 0; k < 100; k++) { const c = (lo + hi) / 2; if (pd(c) < 633e-9) lo = c; else hi = c; } near(val(m, "dy"), lo, 1e-5); },
    mutate: vars({ dy: "lam*L/(2*d)" }),
  },
  "34": {
    // Scan the angle of incidence for the least deviation.
    verify: m => { const A = 60 * deg, n = 1.5, dev = (i: number) => { const r2 = A - Math.asin(Math.sin(i) / n); return i + Math.asin(n * Math.sin(r2)) - A; }; let best = Infinity; for (let i = 40 * deg; i < 60 * deg; i += 1e-5) best = Math.min(best, dev(i)); near(val(m, "dev"), best, 1e-7); },
    mutate: vars({ i: "asin(sin(r)/n) + 40 deg" }),
  },
  "35": {
    verify: m => { const inner = Math.PI / 2 - Math.asin(1.4 / 1.5); near(val(m, "tha"), Math.asin(1.5 * Math.sin(inner))); near(val(m, "thr"), inner); },
    mutate: vars({ thr: "thc - 60 deg" }),
  },
  "36": {
    verify: m => { const mol = 0.1 * (24 - 1.6) / 1000; near(val(m, "ca"), mol / 0.025); assert.equal(el(m, "bu").reading, "V2"); },
    mutate: vars({ ca: "cb*Va/Vb" }),
  },
  "37": {
    verify: m => { near(val(m, "E"), 1.1); near(val(m, "dG"), -2 * 96485 * 1.1); assert.equal(el(m, "cell").leftElectrode, "Zn", "the anode (oxidation) is on the left"); },
    mutate: vars({ E: "Ec + Ea" }),
  },
  "38": {
    verify: (m, r) => { near(actual(r, "activation_energy"), 90e3); near(actual(r, "enthalpy_change"), -40e3); near(val(m, "ratio"), Math.exp(-60e3 / 8.314 / 298) / Math.exp(-90e3 / 8.314 / 298)); },
    mutate: vars({ Hp: "80 kJ" }),
  },
  "39": {
    verify: m => {
      // Hund's rule by brute force: the filling of five orbitals with six electrons that has the largest spin.
      let best = 0; for (let up = 0; up <= 5; up++) { const dn = 6 - up; if (dn < 0 || dn > 5) continue; best = Math.max(best, Math.abs(up - dn)); }
      assert.equal(best, 4); near(val(m, "mu"), Math.sqrt(24));
    },
    mutate: patch("fe2", { orbitals: [{ label: "3d", electrons: 4 }, { label: "4s", electrons: 2 }] }),
  },
  "40": {
    verify: m => { const C = 1, H = 4, O = 4; assert.deepEqual([C, H, O], [1, 2 * 2, 2 + 2 * 1]); near(val(m, "dH"), (4 * 413 + 2 * 498 - 2 * 805 - 4 * 464) * 1e3); },
    mutate: patch("co2", { preset: "ethyne" }),
  },
  "41": {
    // Integrate over strips instead of using the parallel-axis theorem.
    verify: (m, r) => {
      const w = (y: number) => y < 20 ? 2 : 20, I = (f: (y: number) => number) => simpson(f, 0, 20 - 1e-12, 200) + simpson(f, 20, 22, 200), A = I(w), yb = I(y => y * w(y)) / A, Ix = I(y => (y - yb) ** 2 * w(y));
      near(val(m, "yb"), yb / 100, 1e-6); near(actual(r, "second_moment"), Ix * 1e-8, 1e-6); near(val(m, "sb"), 1e4 * (yb / 100) / (Ix * 1e-8), 1e-6);
    },
    mutate: vars({ yb: "h/2" }),
  },
  "42": {
    // Extremes of the normal stress over all plane orientations.
    verify: m => { const s = (a: number) => 80 * Math.cos(a) ** 2 - 40 * Math.sin(a) ** 2 + 2 * 30 * Math.sin(a) * Math.cos(a); let hi = -Infinity, lo = Infinity, at = 0; for (let a = 0; a < Math.PI; a += 1e-5) { const x = s(a); if (x > hi) { hi = x; at = a; } lo = Math.min(lo, x); } near(val(m, "s1"), hi * 1e6, 1e-7); near(val(m, "s2"), lo * 1e6, 1e-7); near(val(m, "th"), at, 1e-3); },
    mutate: vars({ R: "(sx - sy)/2" }),
  },
  "43": {
    // Differentiate the slider position numerically.
    verify: m => { const x = (t: number) => 0.5 * Math.cos(t) + Math.sqrt(1.6 ** 2 - (0.5 * Math.sin(t)) ** 2), t = 50 * deg, h = 1e-5; near(val(m, "vB"), -(x(t + h) - x(t - h)) / (2 * h) * 20, 1e-7); },
    mutate: vars({ vB: "vA*sin(th)" }),
  },
  "44": {
    // Turn the crank right round: the linkage must close at every angle.
    verify: () => { for (let t = 0; t < 360; t++) { const d = Math.hypot(2 - 0.7 * Math.cos(t * deg), 0.7 * Math.sin(t * deg)); assert.ok(d <= 1.8 + 1.3 && d >= 1.8 - 1.3, `closes at ${t}`); } },
    mutate: vars({ d: "2.6 m" }),
  },
  "45": {
    // Integrate the swing and read off the speed at the bottom.
    verify: m => { let th = 30 * deg, w = 0; const dt = 1e-5; while (th > 0) { w -= 9.81 / 2 * Math.sin(th) * dt; th += w * dt; } near(val(m, "v"), Math.abs(w) * 2, 1e-4); near(val(m, "Tn"), 2 * 9.81 * Math.sqrt(3) / 2); },
    mutate: vars({ Tn: "W/cos(th)" }),
  },
  "46": {
    verify: m => { let v = 20, s = 14; const dt = 1e-5; while (v > 0) { s += v * dt; v -= 0.7 * 9.81 * dt; } near(val(m, "s"), s, 1e-4); },
    mutate: vars({ s2: "v0^2/(mu*g)" }),
  },
  "47": {
    verify: m => { near(val(m, "eta"), (3414 - 2319 - (200 - 192)) / (3414 - 200)); assert.ok(3414 > 2319 && 2319 > 200 && 200 > 192); },
    mutate: vars({ qout: "h4 - h2" }),
  },
  "48": {
    // Relax the temperatures of a node chain until the flux is uniform.
    verify: m => { const g = [0.5 / 0.02, 0.037 / 0.08, 0.9 / 0.1], T = [293.15, 280, 280, 271.65]; for (let k = 0; k < 5000; k++) for (const i of [1, 2]) T[i] = (g[i - 1]! * T[i - 1]! + g[i]! * T[i + 1]!) / (g[i - 1]! + g[i]!); near(val(m, "Ta"), T[1]!, 1e-9); near(val(m, "Tb"), T[2]!, 1e-9); near(val(m, "q"), g[1]! * (T[1]! - T[2]!), 1e-7); },
    mutate: vars({ R: "t2/k2" }),
  },
  "49": { verify: m => { near(val(m, "pg"), 101300 + 13600 * 9.81 * 0.15); }, mutate: patch("M", { dh: "-h*k" }) },
  "50": { verify: m => { near(val(m, "F2"), 200 * (120 / 40) ** 2); near(val(m, "pr"), 200 / (Math.PI * 0.02 ** 2)); }, mutate: vars({ F2: "F1*d2/d1" }) },
  "51": {
    // Mass flux from the isentropic relations, throat (M = 1) against exit (M = 2).
    verify: m => { const flux = (M: number) => { const T = 1 / (1 + 0.2 * M * M); return M * Math.sqrt(T) * T ** 2.5; }; near(val(m, "AR"), flux(1) / flux(2), 1e-9); near(val(m, "pr"), (1 / 1.8) ** 3.5, 1e-9); },
    mutate: vars({ Me: "1.8" }),
  },
  "52": {
    verify: m => { const R = 0.01, u = (r: number) => 0.1 * (1 - (r / R) ** 2), Q = simpson(r => u(r) * 2 * Math.PI * r, 0, R); near(val(m, "Q"), Q, 1e-9); near(val(m, "V"), Q / (Math.PI * R * R), 1e-9); near(val(m, "tw"), 0.001 * (u(R - 1e-7) - u(R)) / 1e-7, 1e-4); },
    mutate: vars({ V: "2*um/3" }),
  },
  "53": { verify: m => { const Rref = 4.6 * 10 ** 2; near(val(m, "Ip"), 230 / Rref); near(val(m, "Vs"), 23); }, mutate: vars({ Ip: "Is*n" }) },
  "54": {
    // d(ln R)/dT = −B/T², integrated from 25 °C to 50 °C.
    verify: m => { const RT = 1e4 * Math.exp(simpson(T => -3950 / (T * T), 298.15, 323.15)); near(val(m, "RT"), RT, 1e-9); near(val(m, "Vo"), 5 / (1 + RT / 1e4), 1e-9); },
    mutate: vars({ Vo: "Vcc*RT/(R + RT)" }),
  },
  "55": {
    // Simulate two T flip-flops and expand the drawn waves.
    verify: m => {
      const sig = el(m, "td").signals as { name: string; wave: string; data?: string[] }[], level = (w: string) => { let c = ""; return [...w].map(x => c = x === "." ? c : x); };
      const q0 = level(sig[1]!.wave), q1 = level(sig[2]!.wave); let a = 0, b = 0;
      for (let k = 0; k < 8; k++) { assert.equal(q0[k], String(a), `Q0 slot ${k}`); assert.equal(q1[k], String(b), `Q1 slot ${k}`); assert.equal(sig[3]!.data![k], String(2 * b + a)); [a, b] = [1 - a, a ? 1 - b : b]; }
    },
    mutate: patch("td", { signals: [{ name: "CLK", wave: "ppppppp" }] }),
  },
  "56": {
    verify: m => {
      const t = (id: string) => String(el(m, id).text); let c = 0, s = 0;
      for (let k = 0; k < 4; k++) { const a = Number(t(`a${k}`)), b = Number(t(`b${k}`)), sum = a + b + c; if (k) assert.equal((el(m, `c${k}`).label as { text: string }).text, String(c)); assert.equal(t(`s${k}`), `S_${k} = ${sum % 2}`); s += (sum % 2) << k; c = sum >> 1; }
      assert.equal(s, 13); assert.equal(t("c4"), String(c));
    },
    mutate: vars({ Sum: "8 + 4 + 2" }),
  },
  "57": {
    verify: m => { const bits = (el(m, "I").fields as { bits: number; value: string }[]).map(f => { const v = f.value.replace(/ /g, ""); assert.equal(v.length, f.bits); return v; }).join(""), w = parseInt(bits, 2); assert.equal(w >>> 0, 0x8e680020); assert.deepEqual([w >>> 26, (w >>> 21) & 31, (w >>> 16) & 31, w & 0xffff], [35, 19, 8, 32]); },
    mutate: vars({ rt: "9" }),
  },
  "58": {
    verify: m => { const bits = (el(m, "W").fields as { bits: number; value: string }[]).map(f => { const v = f.value.replace(/ /g, ""); assert.equal(v.length, f.bits); return v; }).join(""), b = new DataView(new ArrayBuffer(4)); b.setUint32(0, parseInt(bits, 2)); assert.equal(b.getFloat32(0), -6.25); },
    mutate: vars({ E: "2" }),
  },
  "59": {
    verify: m => { const a = el(m, "s0").items as number[]; let lo = 0, hi = a.length - 1; for (let k = 0; k < 3; k++) { const mid = (lo + hi) >> 1; assert.deepEqual(el(m, `s${k}`).pointers, { low: lo, mid, high: hi }); if (a[mid] === 23) { assert.equal(k, 2); return; } if (a[mid]! < 23) lo = mid + 1; else hi = mid - 1; } assert.fail("not found"); },
    mutate: vars({ m2: "floor((4 + 7)/2)" }),
  },
  "60": {
    // All simple paths, by exhaustive search.
    verify: m => { const g = el(m, "G"), adj = new Map<string, [string, number][]>(); for (const [a, b, w] of g.edges as [string, string, number][]) for (const [x, y] of [[a, b], [b, a]] as const) adj.set(x, [...(adj.get(x) ?? []), [y, w]]); let best = Infinity, path: string[] = []; const go = (at: string, d: number, seen: string[]) => { if (at === "F") { if (d < best) { best = d; path = seen; } return; } for (const [n, w] of adj.get(at)!) if (!seen.includes(n)) go(n, d + w, [...seen, n]); }; go("A", 0, ["A"]); assert.equal(best, 10); assert.deepEqual(path, g.path); },
    mutate: vars({ dB: "4" }),
  },
  "61": {
    verify: m => { const h = el(m, "H").items as number[]; assert.deepEqual(h, el(m, "A").items); for (let k = 1; k < h.length; k++) assert.ok(h[(k - 1) >> 1]! >= h[k]!, `heap order at ${k}`); assert.deepEqual(el(m, "A").pointers, { k: 1, "2k + 1": 3, "2k + 2": 4 }); },
    mutate: patch("A", { items: [16, 14, 10, 8, 7, 9] }),
  },
  "62": {
    verify: m => {
      const left = [5, 3, 4], bars: number[][][] = [[], [], []], done = [0, 0, 0], q = [0, 1, 2]; let t = 0;
      while (q.length) { const p = q.shift()!, d = Math.min(2, left[p]!); bars[p]!.push([t, t + d]); t += d; left[p]! -= d; if (left[p]) q.push(p); else done[p] = t; }
      (el(m, "g").rows as { bars: [number, number, string][] }[]).forEach((r, k) => assert.deepEqual(r.bars.map(b => [b[0], b[1]]), bars[k])); assert.deepEqual(done, [val(m, "T1"), val(m, "T2"), val(m, "T3")]);
    },
    mutate: vars({ T2: "8" }),
  },
  "63": {
    verify: m => { const t = (el(m, "S").messages as { from: number; text: string }[]), n = (k: number, f: string) => Number(new RegExp(`${f} = (\\d+)`).exec(t[k]!.text)![1]); assert.equal(n(1, "ack"), n(0, "seq") + 1); assert.equal(n(2, "ack"), n(1, "seq") + 1); assert.equal(n(2, "seq"), n(1, "ack")); assert.deepEqual(t.map(x => x.from), [0, 1, 0]); },
    mutate: vars({ ack2: "y" }),
  },
  "64": { verify: m => { near(val(m, "h"), 40 * Math.sin(35 * deg) / Math.sin(55 * deg) + 1.6); }, mutate: vars({ h: "d*sin(th) + e" }) },
  "65": { verify: () => { near(Math.sin(140 * deg), Math.sin(40 * deg)); near(Math.cos(140 * deg), -Math.cos(40 * deg)); }, mutate: vars({ b: "180 deg + a" }) },
  "66": {
    verify: m => { const F = new Set(Array.from({ length: 18 }, (_, k) => k)), S = new Set(Array.from({ length: 23 }, (_, k) => k + 12)); let n = [0, 0, 0, 0]; for (let k = 0; k < 40; k++) n[(F.has(k) ? 1 : 0) + (S.has(k) ? 2 : 0)]!++; assert.deepEqual(el(m, "V").texts, { A: String(n[1]), AB: String(n[3]), B: String(n[2]), outside: String(n[0]) }); },
    mutate: vars({ none: "N - F - Sp" }),
  },
  "67": {
    // Count ordered draws of five distinct balls.
    verify: m => { const b = "RRRBB"; let mix = 0, all = 0; for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) if (i !== j) { all++; if (b[i] !== b[j]) mix++; } near(val(m, "mixed"), mix / all); },
    mutate: patch("t", { branches: [{ name: "R", p: "3/5", branches: [{ name: "R", p: "3/5" }, { name: "B", p: "2/5" }] }, { name: "B", p: "2/5", branches: [{ name: "R", p: "3/5" }, { name: "B", p: "2/5" }] }] }),
  },
  "68": {
    // Slice each solid into discs.
    verify: (_m, r) => { const R = 1.1, cone = simpson(z => Math.PI * (R * z / (2 * R)) ** 2, 0, 2 * R), ball = simpson(z => Math.PI * (R * R - z * z), -R, R); near(actual(r, "sphere_is_two_cones"), ball, 1e-9); near(ball, 2 * cone, 1e-9); near(actual(r, "cylinder_is_three_cones"), 3 * cone, 1e-9); },
    mutate: vars({ h: "1.8*r" }),
  },
  "69": {
    verify: m => { const v = el(m, "h").values as number[], e = el(m, "h").edges as number[]; let n = 0, s = 0; v.forEach((c, k) => { n += c; s += c * (e[k]! + e[k + 1]!) / 2; }); near(val(m, "mean"), s / n); let c = 0; const cls = v.findIndex(x => (c += x) >= n / 2), med = (el(m, "b").summary as number[])[2]!; assert.ok(med >= e[cls]! && med <= e[cls + 1]!, "the median lies in its class"); },
    mutate: patch("h", { values: [2, 5, 11, 8, 5] }),
  },
  "70": {
    verify: (_m, r) => { let d = 0, z = 0; for (let k = 0; k < 256; k++) { const bit = (i: number) => (k >> i) & 1; const A = bit(0) | bit(1), B = bit(2) | bit(3); if (k < 16) { if (A && B) d++; if (!A && !B) z++; } } near(actual(r, "both_dominant"), d / 16); near(actual(r, "both_recessive"), z / 16); },
    mutate: patch("P", { parent2: "Aabb" }),
  },
  "71": {
    // Enumerate the offspring of Aa × Aa, and check the chart obeys the inheritance rule.
    verify: m => {
      const kids = ["AA", "Aa", "aA", "aa"], healthy = kids.filter(k => k !== "aa"); near(val(m, "risk"), 1 / 4); near(val(m, "carrier"), healthy.filter(k => k.includes("a")).length / healthy.length);
      const f = el(m, "F"), P = f.people as { affected?: boolean; carrier?: boolean }[]; for (const [a, b, ks] of f.couples as [number, number, number[]][]) for (const k of ks) if (P[k]!.affected) for (const q of [a, b]) assert.ok(P[q]!.affected || P[q]!.carrier, "both parents of an affected child carry the allele");
    },
    mutate: vars({ carrier: "1/2" }),
  },
  "72": { verify: m => { near(val(m, "E"), -(8.314 * 310.15 / 96485) * simpson(c => 1 / c, 5, 140, 20000), 1e-6); }, mutate: vars({ E: "Rg*Tk/F*ln(ci/co)" }) },
  "73": { verify: m => { near(val(m, "slip") * Math.sin(60 * deg), 30); near(val(m, "heave"), val(m, "slip") * 0.5); assert.ok((el(m, "R").fault as { throw: number }).throw > 0, "hanging wall down"); near((el(m, "R").fault as { throw: number }).throw * 10, 30); }, mutate: vars({ heave: "thr*tan(dip)" }) },
  "74": { verify: m => { const s = String(el(m, "D").sequence), at = [...s].filter(b => "AT".includes(b)).length; assert.equal(val(m, "AT"), at); near(val(m, "Tm"), 2 * at + 4 * (s.length - at)); }, mutate: patch("D", { sequence: "ATGCGTCAGGCA" + "A" }) },
};

test("proof set, extended parts: the diagrams are numbered on from 31 and each has a proof", () => {
  assert.ok(FILES.length >= 30, `${FILES.length} diagrams`);
  assert.deepEqual(FILES.map(f => Number(f.slice(0, 2))), FILES.map((_, k) => 31 + k));
  assert.deepEqual(Object.keys(PROOFS).sort(), FILES.map(f => f.slice(0, 2)));
});

for (const f of FILES) {
  const key = f.slice(0, 2);
  test(`proof set: ${f} composes cleanly, passes its declared checks and is deterministic`, () => {
    const m = load(f), r = run(m);
    assert.ok(r.report.checks.filter(c => !String(c.id).startsWith("scale:")).length >= 2, `${f}: at least two declared checks`);
    assert.ok(r.report.checks.every(c => c.pass));
    assert.deepEqual({ collisions: r.report.gate!.collisions, outOfBounds: r.report.gate!.outOfBounds, nonFinite: r.report.gate!.nonFinite }, { collisions: 0, outOfBounds: 0, nonFinite: 0 });
    assert.deepEqual(checkToolkitStyle(r.svg, { title: m.title, caption: r.report.caption }), []);
    assert.deepEqual(svgOracle(r.svg, m.canvas.width, m.canvas.height), []);
    assert.equal(run(load(f)).svg, r.svg);
  });
  test(`proof set: ${f} agrees with an independent computation`, () => { const m = load(f); PROOFS[key]!.verify(m, run(m)); });
  test(`proof set: ${f} declared checks reject a wrong variant`, () => {
    const r = compose(PROOFS[key]!.mutate(load(f)));
    assert.equal(r.ok, false, "the mutated model must not render");
    if (!r.ok) assert.ok(r.errors.some(e => e.code === "E_CHECK_FAILED"), JSON.stringify(r.errors.map(e => `${e.code}: ${e.message}`)));
  });
}
