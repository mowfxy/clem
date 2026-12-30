import { test } from "node:test";
import assert from "node:assert/strict";
import { printVisualSvg, visualBlocks, visualCaption } from "../core/visual-print.ts";
import { palette } from "../core/visual-spec.ts";
import { figureRecipes } from "../core/figure-recipes.ts";
import { documentBlocks } from "../core/document-blocks.ts";

const visuals = {
  plot: { kind: "plot", title: "Parabola", params: [{ key: "a", label: "a", min: 0, max: 2, value: 1 }], x: { min: -2, max: 2 }, y: { min: -1, max: 4 }, layers: [{ type: "function", expr: "a*x^2", label: "y = ax²" }] },
  chart: { kind: "chart", title: "Sales", chart: { type: "bar", labels: ["Q1", "Q2"], series: [{ name: "2026", values: [3, 5] }] } },
  diagram: { kind: "diagram", title: "Flow", nodes: [{ id: "a", label: "Start" }, { id: "b", label: "End" }], edges: [{ from: "a", to: "b" }], steps: [{ title: "First", focus: ["a"] }] },
  figure: { kind: "figure", title: "Apparatus", caption: "A textbook figure", ...figureRecipes[0].figure },
  "3d": { kind: "3d", title: "Saddle", x: { min: -2, max: 2 }, y: { min: -2, max: 2 }, z: { min: -4, max: 4 }, objects: [{ type: "surface", expr: "x^2 - y^2" }] },
};

test("every kind of chat visual prints on white paper in ink, never in the app's dark palette", () => {
  for (const [kind, spec] of Object.entries(visuals)) {
    const svg = printVisualSvg(spec);
    assert.match(svg, /^<svg[\s\S]*<\/svg>$/, kind);
    assert.match(svg, /fill="#ffffff"/i, kind);
    for (const dark of [palette.bg, palette.ink, palette.panel]) assert.ok(!svg.toLowerCase().includes(dark), `${kind} still uses ${dark}`);
  }
  // A chart prints fully grown, not as the first frame of its animation (bars of zero height).
  const bars = printVisualSvg(visuals.chart).match(/<path d="[^"]+Z" fill="#2d70b3"/g) || [];
  assert.equal(bars.length, 2);
  // One curve needs no key on paper; two colours print their key in the corner.
  assert.doesNotMatch(printVisualSvg(visuals.plot), /y = ax²/);
  const two = printVisualSvg({ ...visuals.plot, layers: [...visuals.plot.layers, { type: "function", expr: "x", label: "y = x" }] });
  assert.match(two, /y = ax²/);
  assert.match(two, /y = x</);
  assert.throws(() => printVisualSvg({ kind: "chart", title: "x" }), /needs labels and series/);
});

test("visual blocks are found in Markdown with their captions; unreadable ones are skipped", () => {
  const md = "Intro\n```visual\n" + JSON.stringify(visuals.chart) + "\n```\nMiddle\n```visual\n{not json\n```\nEnd";
  const found = visualBlocks(md);
  assert.equal(found.length, 1);
  assert.equal(found[0].spec.title, "Sales");
  assert.equal(md.slice(found[0].start, found[0].end).startsWith("```visual"), true);
  assert.equal(visualCaption({ title: "T", caption: "C" }), "C");
  assert.equal(visualCaption({ title: "T" }), "T");
  // Word and PowerPoint exports see a visual block as a figure, never as JSON code.
  const blocks = documentBlocks(md);
  assert.deepEqual(blocks.map((b) => b.kind), ["paragraph", "visual", "paragraph", "paragraph"]);
});

test('a diagram edge that would run through another node bows around it instead of hiding behind it', async () => {
  const { routeEdges } = await import('../core/visual-spec.ts');
  const box = (x: number) => ({ x, y: 220, w: 100, h: 42, r: 40, lines: [''], shape: 'box' as const });
  const layout = new Map([['sea', box(100)], ['cloud', box(400)], ['rain', box(700)]]);
  const [forward, , back] = routeEdges(layout, [{ from: 'sea', to: 'cloud' }, { from: 'cloud', to: 'rain' }, { from: 'rain', to: 'sea' }]);
  assert.equal(forward.points.length, 2, 'a clear edge stays straight');
  assert.ok(back.points.length > 2, 'the back edge is curved');
  const apex = back.at(0.5);
  assert.ok(Math.abs(apex[1] - 220) > 40, 'its middle clears the row of nodes: ' + apex);
  for (const [x, y] of back.points.slice(1, -1)) assert.ok(!(Math.abs(x - 400) < 56 && Math.abs(y - 220) < 27), 'it never passes through the middle node');
  // Two edges between the same nodes in opposite directions part to either side.
  const twins = routeEdges(new Map([['a', box(100)], ['b', box(400)]]), [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }]);
  assert.ok(Math.sign(twins[0].at(0.5)[1] - 220) === -Math.sign(twins[1].at(0.5)[1] - 220));
});

test('a level curve in many pieces is drawn whole: no piece’s background edge lies over another piece', () => {
  // The lines of x² − y² = 0 pass exactly through grid points, so they come out in many short pieces.
  const svg = printVisualSvg({ kind: 'plot', title: 'Level curves', x: { min: -3, max: 3 }, y: { min: -3, max: 3 }, equal: true, layers: [{ type: 'implicit', expr: 'x^2 - y^2' }] });
  const widths = [...svg.matchAll(/<path [^>]*stroke-width="(6\.2|2\.6)"/g)].map(m => m[1]);
  assert.ok(widths.includes('2.6') && widths.includes('6.2'));
  assert.ok(widths.lastIndexOf('6.2') < widths.indexOf('2.6'), 'every edge comes before every line');
});
