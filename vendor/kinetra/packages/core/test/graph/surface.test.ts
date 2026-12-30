import { test } from "node:test";
import assert from "node:assert/strict";
import { parseExpr } from "../../src/math/expression.js";
import { renderPlotSvg } from "../../src/graph/render_svg.js";
import { renderSurfaceSvg } from "../../src/graph/render_surface.js";
import { heightRamp, roundTicks, sampleSurface, surfaceHeights } from "../../src/graph/surface.js";

const both = (r: [number, number]): [[number, number], [number, number]] => [r, r];
const clean = (svg: string) => { assert.match(svg, /^<svg[^>]*>.*<\/svg>$/s); assert.doesNotMatch(svg, /NaN|Infinity|undefined/); return svg; };

test("a height surface is solid and coloured, with a curve behind it dashed", () => {
  const svg = clean(renderSurfaceSvg({ title: "Waves", surfaces: [{ z: parseExpr("sin(x)*cos(y)"), ranges: both([-3, 3]) }], xLabel: "x", points: [{ at: [0, 0, 0], label: "origin" }], curves: [{ x: parseExpr("t"), y: parseExpr("3"), z: parseExpr("0-2"), var: "t", range: [-3, 3] }] }));
  assert.ok((svg.match(/<path d="M[^"]*Z" fill="#/g) ?? []).length > 800, "the cells are filled");
  assert.ok(new Set(svg.match(/fill="#[0-9a-f]{6}"/g)).size > 100, "shaded, not one flat colour");
  assert.match(svg, /stroke="#c74440"[^>]*stroke-dasharray="4 5"/);
  assert.match(svg, />Waves</);
  assert.match(svg, />origin</);
});

test("a hemisphere ends on its rim, not in steps, and has no value outside it", () => {
  const pos = sampleSurface((x, y) => Math.sqrt(4 - x * x - y * y), [-3, 3], [-3, 3], 48);
  let rim = 0;
  for (let k = 0; k < pos.length; k += 3) if (Number.isFinite(pos[k + 2]!)) { const r = Math.hypot(pos[k]!, pos[k + 1]!); assert.ok(r < 2.001); if (r > 1.999) rim++; }
  assert.ok(rim > 40, `${rim} points on the rim`);
  assert.ok([...pos].some(Number.isNaN));
});

test("a pole does not decide the heights shown", () => {
  const [lo, hi] = surfaceHeights(sampleSurface((x, y) => 1 / (x * x + y * y), [-2, 2], [-2, 2], 48))!;
  assert.ok(lo > 0 && hi < 20, `${lo} to ${hi}`);
  // The same when the pole itself has no value, as Kinetra's evaluator says of a division by zero.
  const [, top] = surfaceHeights(sampleSurface((x, y) => x || y ? 1 / (x * x + y * y) : NaN, [-2, 2], [-2, 2], 48))!;
  assert.ok(top < 20, `up to ${top}`);
  clean(renderSurfaceSvg({ surfaces: [{ z: parseExpr("1/(x^2+y^2)"), ranges: both([-2, 2]) }] }));
});

test("the surface3d plot type draws graphs and parametric surfaces", () => {
  const plot = (x: string, y: string, z: string, xVar: string, yVar: string) => clean(renderPlotSvg({ id: "s", title: "S", type: "surface3d", xRange: [-2, 2], xAxis: { label: "x" }, yAxis: { label: "y" }, surface: { xExpr: parseExpr(x), yExpr: parseExpr(y), zExpr: parseExpr(z), xVar, yVar, xRange: [-2, 2], yRange: [-2, 2] } }));
  const height = plot("x", "y", "x*y", "x", "y");
  assert.ok((height.match(/<path/g) ?? []).length > 800);
  assert.equal(height.replace(/<text[^>]*>S<\/text>/, ""), renderSurfaceSvg({ title: "S", surfaces: [{ z: parseExpr("x*y"), ranges: both([-2, 2]) }], xLabel: "x", yLabel: "y" }, { width: undefined }).replace(/<text[^>]*>S<\/text>/, ""), "plain x and y make a height graph");
  assert.ok((plot("2*cos(a)", "2*sin(a)", "b", "a", "b").match(/<path/g) ?? []).length > 300);
});

test("an empty range or a surface with no values is refused, not drawn blank", () => {
  const z = parseExpr("sqrt(0-1-x^2)");
  assert.throws(() => renderSurfaceSvg({ surfaces: [{ z, ranges: both([-1, 1]) }] }), /no real values/);
  assert.throws(() => renderSurfaceSvg({ surfaces: [{ z, ranges: both([1, 1]) }] }), /min < max/);
  assert.throws(() => renderSurfaceSvg({ surfaces: [] }), /at least one/);
});

test("the height colours only get lighter, and ticks are round", () => {
  const light = heightRamp.map(h => { const [r, g, b] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; });
  assert.deepEqual([...light].sort((a, b) => a - b), light);
  assert.deepEqual(roundTicks(-3, 3), [-2, 0, 2]);
});
