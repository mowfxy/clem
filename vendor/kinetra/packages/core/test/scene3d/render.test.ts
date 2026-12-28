/**
 * The 3D renderer against projection arithmetic written here from scratch: a
 * pinhole camera looking along -(4,3,6) from (4,3,6), so every number below
 * comes from this file and not from the code under test.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderScene3D } from "../../src/scene3d/render_svg.ts";
import type { Object3D, Scene3DModel, Vec3 } from "../../src/scene3d/types.ts";

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
type P = { x: number; y: number };
const W = 640, H = 480, EYE = [4, 3, 6] as const, D = Math.sqrt(61), F = 240 / Math.tan(Math.PI / 8);
// Forward f = -eye/D; right = f x (0,1,0) normalised = (6,0,-4)/sqrt(52); up = right x f.
const R = [6 / Math.sqrt(52), 0, -4 / Math.sqrt(52)], G = [-4 / D, -3 / D, -6 / D];
const U = [R[1]! * G[2]! - R[2]! * G[1]!, R[2]! * G[0]! - R[0]! * G[2]!, R[0]! * G[1]! - R[1]! * G[0]!];
const pin = (p: Vec3): P => { const q = [p.x - EYE[0], p.y - EYE[1], p.z - EYE[2]], d = (m: number[]) => q[0]! * m[0]! + q[1]! * m[1]! + q[2]! * m[2]!; return { x: W / 2 + F * d(R) / d(G), y: H / 2 - F * d(U) / d(G) }; };
const scene = (objects: Object3D[], extra: Partial<Scene3DModel> = {}): Scene3DModel => ({ camera: { position: v(4, 3, 6), target: v(0, 0, 0), up: v(0, 1, 0), fovDeg: 45, near: 0.1, far: 100 }, axes: { origin: v(0, 0, 0), x: v(1, 0, 0), y: v(0, 1, 0), z: v(0, 0, 1), labels: { x: "x", y: "y", z: "z" }, length: 1.8 }, objects, labels: [], annotations: [], width: W, height: H, title: "Test", ...extra });
const attrs = (tag: string) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1]!, m[2]!]));
const tags = (svg: string, name: string) => [...svg.matchAll(new RegExp(`<${name}\\b[^>]*>`, "g"))].map(m => attrs(m[0]));
interface Line { a: P; b: P; dash?: string; head: boolean; stroke: string }
const lines = (svg: string): Line[] => tags(svg, "line").map(t => ({ a: { x: +t.x1!, y: +t.y1! }, b: { x: +t.x2!, y: +t.y2! }, dash: t["stroke-dasharray"], head: !!t["marker-end"], stroke: t.stroke! }));
const near = (a: P, b: P, tol = 0.02) => Math.hypot(a.x - b.x, a.y - b.y) <= tol;
const find = (all: Line[], p: P, q: P) => all.find(l => (near(l.a, p) && near(l.b, q)) || (near(l.a, q) && near(l.b, p)));
const faces = (svg: string) => tags(svg.replace(/<defs>[\s\S]*?<\/defs>/g, ""), "path").filter(t => t.fill && t.fill !== "none").map(t => ({ fill: t.fill!, pts: [...t.d!.matchAll(/[ML] (\S+) (\S+)/g)].map(m => ({ x: +m[1]!, y: +m[2]! })) }));
const inside = (p: P, poly: P[]) => { let s = 0; for (let i = 0; i < poly.length; i++) { const a = poly[i]!, b = poly[(i + 1) % poly.length]!, k = Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)); if (k && s && k !== s) return false; s ||= k; } return true; };
const box = (id: string, c: Vec3, w: number, h: number, d: number, more: Partial<Object3D> = {}): Object3D => ({ id, kind: "box", position: c, size: { w, h, d }, ...more });
const corners = (c: Vec3, w: number, h: number, d: number) => Array.from({ length: 8 }, (_, k) => v(c.x + (k & 1 ? w : -w) / 2, c.y + (k & 2 ? h : -h) / 2, c.z + (k & 4 ? d : -d) / 2));
/** Dash array -> is the pen down at distance s along the line? */
const penDown = (l: Line, s: number) => { if (!l.dash) return true; const n = l.dash.split(" ").map(Number); let at = 0; for (let i = 0; ; i = (i + 1) % n.length) { at += n[i]!; if (s < at) return i % 2 === 0; } };

test("a box shows its three near faces and all twelve edges, the three far edges dashed", () => {
  const c = v(0.4, 0.3, 0.2), svg = renderScene3D(scene([box("b", c, 1, 0.8, 1.2)])), V = corners(c, 1, 0.8, 1.2).map(pin), all = lines(svg);
  // Seen from (+,+,+), the faces x+, y+ and z+ are visible; the corner with all signs negative is the hidden one.
  const got = faces(svg);
  assert.equal(got.length, 3);
  for (const want of [[1, 3, 7, 5], [2, 3, 7, 6], [4, 5, 7, 6]]) assert.ok(got.some(f => f.pts.length === 4 && want.every(k => f.pts.some(p => near(p, V[k]!)))), `face ${want}`);
  assert.equal(new Set(got.map(f => f.fill)).size, 3, "three tones");
  for (let k = 0; k < 8; k++) for (const bit of [1, 2, 4]) if (!(k & bit)) {
    const l = find(all, V[k]!, V[k | bit]!);
    assert.ok(l, `edge ${k}-${k | bit}`);
    assert.equal(!!l.dash, k === 0, `edge ${k}-${k | bit} dashed only when hidden`);
  }
});

test("turned, off-axis and wide-angle boxes: faces chosen from the eye, not from the view direction", () => {
  // At x = 3 with the eye at x = 0 the box's inner (x-) side shows although its normal is square to the view.
  const cam = { position: v(0, 0, 5), target: v(0, 0, 0), up: v(0, 1, 0), fovDeg: 90, near: 0.1, far: 100 };
  const got = faces(renderScene3D(scene([box("b", v(3, 0, 0), 1, 1, 1)], { camera: cam })));
  // Pinhole by hand: F = 240; near face z = 0.5, depth 4.5; far face depth 5.5.
  const q = (x: number, y: number, z: number): P => ({ x: 320 + 240 * x / (5 - z), y: 240 - 240 * y / (5 - z) });
  assert.equal(got.length, 2);
  for (const want of [[q(2.5, 0.5, 0.5), q(3.5, 0.5, 0.5), q(3.5, -0.5, 0.5), q(2.5, -0.5, 0.5)], [q(2.5, 0.5, 0.5), q(2.5, 0.5, -0.5), q(2.5, -0.5, -0.5), q(2.5, -0.5, 0.5)]]) assert.ok(got.some(f => want.every(p => f.pts.some(r => near(r, p)))));
  // Rotated 45 degrees about y, a unit cube at the origin shows corners at x = +-sqrt(1/2).
  const t = faces(renderScene3D(scene([box("b", v(0, 0, 0), 1, 1, 1, { rotation: v(0, 45, 0) })], { camera: cam }))), xs = t.flatMap(f => f.pts.map(p => p.x));
  assert.equal(t.length, 2);
  assert.ok(Math.abs(Math.min(...xs) - (320 - 240 * Math.SQRT1_2 / 5)) < 0.02 && Math.abs(Math.max(...xs) - (320 + 240 * Math.SQRT1_2 / 5)) < 0.02);
});

test("a sphere is drawn at its true perspective outline", () => {
  for (const [c, r] of [[v(0.8, 0.6, 0.2), 0.4], [v(-1.5, 0.9, 1), 0.7], [v(0, 0, 0), 1]] as const) {
    const e = tags(renderScene3D(scene([{ id: "s", kind: "sphere", position: c, radius: r }])), "ellipse")[0]!, rot = +(/rotate\((\S+)/.exec(e.transform ?? "")?.[1] ?? 0) * Math.PI / 180;
    // The outline is where sight lines touch the sphere: a circle about the eye-centre line.
    const q = [c.x - EYE[0], c.y - EYE[1], c.z - EYE[2]], d2 = q.reduce((s, x) => s + x * x, 0), m = q.map(x => x * (1 - r * r / d2)), rho = r * Math.sqrt(1 - r * r / d2), d = Math.sqrt(d2), n = q.map(x => x / d);
    const s0 = [n[2]!, 0, -n[0]!], sl = Math.hypot(...s0), s1 = s0.map(x => x / sl), s2 = [n[1]! * s1[2]! - n[2]! * s1[1]!, n[2]! * s1[0]! - n[0]! * s1[2]!, n[0]! * s1[1]! - n[1]! * s1[0]!];
    for (let k = 0; k < 24; k++) {
      const a = k * Math.PI / 12, w = [0, 1, 2].map(i => EYE[i]! + m[i]! + rho * (Math.cos(a) * s1[i]! + Math.sin(a) * s2[i]!)), p = pin(v(w[0]!, w[1]!, w[2]!));
      const dx = p.x - +e.cx!, dy = p.y - +e.cy!, x = (dx * Math.cos(rot) + dy * Math.sin(rot)) / +e.rx!, y = (dy * Math.cos(rot) - dx * Math.sin(rot)) / +e.ry!;
      assert.ok(Math.abs(Math.hypot(x, y) - 1) < 0.002, `sphere ${r}, tangent ray ${k}: ${Math.hypot(x, y)}`);
    }
  }
});

test("axes and vectors run from the projected tail to the projected tip, arrowhead included", () => {
  const svg = renderScene3D(scene([{ id: "r", kind: "vector", position: v(0.2, 0.1, 0), to: v(1.3, 1.2, -0.4), label: "r" }])), heads = lines(svg).filter(l => l.head);
  assert.equal(heads.length, 4);
  for (const [a, b] of [[v(0, 0, 0), v(1.8, 0, 0)], [v(0, 0, 0), v(0, 1.8, 0)], [v(0, 0, 0), v(0, 0, 1.8)], [v(0.2, 0.1, 0), v(1.3, 1.2, -0.4)]]) assert.ok(heads.some(l => near(l.a, pin(a!)) && near(l.b, pin(b!))));
  // The marker's reference point is the point of its triangle, so the head ends on the tip.
  for (const m of svg.matchAll(/<marker[^>]*refX="([^"]+)"[^>]*><path d="M0,0 L([^,]+),/g)) assert.equal(m[1], m[2]);
});

test("dashes start and stop where an independent ray cast says the line goes behind the solids", () => {
  const c = v(0.5, 0.5, 0.6), s = 0.9, sc = v(-0.7, 0.8, 0.8), r = 0.45;
  const svg = renderScene3D(scene([box("b", c, s, s, s), { id: "s", kind: "sphere", position: sc, radius: r }, { id: "l", kind: "line", position: v(0, 0, 0), from: v(-1.6, 0.6, -1), to: v(1.7, 0.9, -0.4), color: "#123456" }]));
  const hidden = (p: Vec3) => {
    for (let k = 1; k < 1500; k++) { const t = k / 1500, q = v(EYE[0] + (p.x - EYE[0]) * t, EYE[1] + (p.y - EYE[1]) * t, EYE[2] + (p.z - EYE[2]) * t); if (Math.max(Math.abs(q.x - c.x), Math.abs(q.y - c.y), Math.abs(q.z - c.z)) < s / 2 - 0.004 || Math.hypot(q.x - sc.x, q.y - sc.y, q.z - sc.z) < r - 0.004) return true; }
    return false;
  };
  let seen = 0, behind = 0;
  for (const [a, b, head] of [[v(-1.6, 0.6, -1), v(1.7, 0.9, -0.4), 0], [v(0, 0, 0), v(1.8, 0, 0), 16], [v(0, 0, 0), v(0, 1.8, 0), 16], [v(0, 0, 0), v(0, 0, 1.8), 16]] as const) {
    const l = find(lines(svg), pin(a), pin(b))!, A = pin(a), L = Math.hypot(pin(b).x - A.x, pin(b).y - A.y), st = Array.from({ length: 120 }, (_, k) => { const t = (k + 0.5) / 120, p = v(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t), q = pin(p); return { at: Math.hypot(q.x - A.x, q.y - A.y), hid: hidden(p) }; }).filter(q => q.at < L - head);
    st.forEach((q, k) => {
      if (st[k - 1]?.hid !== q.hid || st[k + 1]?.hid !== q.hid) return; // within a sample of the change
      if (!q.hid) { seen++; assert.ok(penDown(l, q.at), `visible at ${q.at}`); }
      else { behind++; assert.ok([0, 1, 2, 3, 4, 5, 6, 7, 8].some(e => !penDown(l, q.at + e - 4)), `hidden at ${q.at}`); }
    });
  }
  assert.ok(seen > 100 && behind > 60, `${seen} visible and ${behind} hidden samples`);
});

test("overlapping solids are painted in depth order, whatever order they are listed in", () => {
  const A = box("a", v(-0.3, 0.4, -0.6), 1, 1, 1, { color: "#ff0000" }), B = box("b", v(0.4, 0.3, 0.6), 0.8, 0.8, 0.8, { color: "#00ff00" }), hue = (f: string) => parseInt(f.slice(1, 3), 16) > parseInt(f.slice(3, 5), 16) ? "a" : "b";
  const cast = (c: Vec3, s: number, dir: number[]) => { let lo = 0, hi = Infinity; [c.x, c.y, c.z].forEach((m, i) => { const t = [m - s / 2, m + s / 2].map(e => (e - EYE[i]!) / dir[i]!).sort((x, y) => x - y); lo = Math.max(lo, t[0]!); hi = Math.min(hi, t[1]!); }); return hi > lo ? lo : Infinity; };
  for (const objects of [[A, B], [B, A]]) {
    const f = faces(renderScene3D(scene(objects))); let both = 0;
    for (let y = 130; y < 330; y += 7) for (let x = 230; x < 420; x += 7) {
      const X = (x - W / 2) / F, Y = (H / 2 - y) / F, dir = [0, 1, 2].map(i => G[i]! + X * R[i]! + Y * U[i]!), a = cast(A.position, 1, dir), b = cast(B.position, 0.8, dir);
      if (a === Infinity || b === Infinity) continue;
      both++;
      const top = f.filter(q => inside({ x, y }, q.pts)).pop();
      assert.ok(top); assert.equal(hue(top.fill), a < b ? "a" : "b", `at ${x},${y}`);
    }
    assert.ok(both > 20, `${both} points where they overlap`);
  }
});

test("a plane through a box is split, so the box covers its middle and it covers the box's foot", () => {
  const svg = renderScene3D(scene([{ id: "p", kind: "plane", position: v(0, 0.4, 0), rotation: v(90, 0, 0), size: { w: 2.2, h: 2.2, d: 0 }, color: "#ffee00" }, box("b", v(0, 0.4, 0), 0.9, 1.2, 0.9, { color: "#3366cc" })]));
  const f = faces(svg), last = (p: P) => f.filter(q => inside(p, q.pts)).pop()!.fill, blue = (c: string) => c !== "#ffee00";
  // Front of the box above the cut, the open sheet in front of the box, and the box below the sheet.
  assert.ok(blue(last(pin(v(0.1, 0.8, 0.45)))));
  assert.ok(!blue(last(pin(v(0, 0.4, 0.9)))));
  assert.ok(!blue(last(pin(v(0, 0.2, 0.45)))), "the sheet, translucent, lies over the lower part");
});

test("labels stay clear of lines and arrowheads, inside the figure, which is trimmed to its ink", () => {
  for (const objects of [[{ id: "s", kind: "sphere", position: v(0.8, 0.6, 0.2), radius: 0.4, label: "ball" }, { id: "r", kind: "vector", position: v(0, 0, 0), to: v(1.3, 1.2, -0.4), label: "r" }], [box("b", v(0.4, 0.3, 0.2), 1, 0.8, 1.2, { label: "crate" })]] as Object3D[][]) {
    const svg = renderScene3D(scene(objects)), [vx, vy, vw, vh] = /viewBox="([^"]+)"/.exec(svg)![1]!.split(" ").map(Number) as [number, number, number, number], all = lines(svg);
    const texts = [...svg.matchAll(/<text([^>]*)>([\s\S]*?)<\/text>/g)].map(m => ({ t: attrs(m[1]!), s: m[2]!.replace(/<[^>]+>/g, "").trim() })).filter(q => q.s !== "Test");
    assert.deepEqual(texts.map(q => q.s).sort(), ["x", "y", "z", ...objects.map(o => o.label!)].sort());
    for (const { t, s } of texts) {
      const size = +t["font-size"]!, w = size * 0.5 * s.length, x = +t.x! - (t["text-anchor"] === "middle" ? w / 2 : t["text-anchor"] === "end" ? w : 0), y = +t.y!;
      assert.ok(x > vx && x + w < vx + vw && y < vy + vh && y - size > vy, `${s} inside the figure`);
      for (const l of all) for (let k = 0; k <= 200; k++) { const p = { x: l.a.x + (l.b.x - l.a.x) * k / 200, y: l.a.y + (l.b.y - l.a.y) * k / 200 }; assert.ok(!(p.x > x && p.x < x + w && p.y > y - size * 0.7 && p.y < y), `${s} is crossed by a line`); }
      for (const l of all.filter(q => q.head)) assert.ok(Math.hypot(Math.max(x - l.b.x, 0, l.b.x - x - w), Math.max(y - size * 0.7 - l.b.y, 0, l.b.y - y)) > 2, `${s} touches an arrowhead`);
    }
    const xs = [...all.flatMap(l => [l.a.x, l.b.x])], ys = all.flatMap(l => [l.a.y, l.b.y]);
    assert.ok((Math.max(...xs) - Math.min(...xs)) / vw > 0.7 && (Math.max(...ys) - Math.min(...ys)) / vh > 0.6, "the drawing fills its frame");
  }
});

test("geometry behind the camera is left out, and rendering is repeatable", () => {
  const m = scene([{ id: "l", kind: "line", position: v(0, 0, 0), from: v(0, 0, 0), to: v(8, 6, 12) }, { id: "s", kind: "sphere", position: v(6, 4.5, 9), radius: 0.5, label: "gone" }, box("b", v(4, 3, 6), 1, 1, 1)]), svg = renderScene3D(m);
  assert.doesNotMatch(svg, /NaN|Infinity|<ellipse|gone/);
  assert.equal(svg, renderScene3D(m));
});
