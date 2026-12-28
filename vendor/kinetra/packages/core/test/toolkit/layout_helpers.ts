/** Shared by the placement, layout, edit and router tests: a seeded RNG and an SVG reader that knows nothing about the engine. */
import type { ComposeModel, ElementSpec } from "../../src/toolkit/index.js";
import { rng } from "./parts_helpers.js";
export { rng };
export interface R4 { x0: number; y0: number; x1: number; y1: number }
const attrs = (tag: string) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1]!, m[2]!]));

/** Shapes read back from the SVG text, in document order, in view px. */
export function readSvg(svg: string) {
  const body = svg.replace(/<defs>[\s\S]*?<\/defs>/g, "").replace(/<marker[\s\S]*?<\/marker>/g, "");
  const all = (name: string) => [...body.matchAll(new RegExp(`<${name} ([^>]*?)/?>`, "g"))].map(m => attrs(m[1]!));
  const rects = all("rect").map(a => ({ x0: +(a.x ?? 0), y0: +(a.y ?? 0), x1: +(a.x ?? 0) + +a.width!, y1: +(a.y ?? 0) + +a.height!, stroke: a.stroke, fill: a.fill }));
  return {
    boxes: rects.filter(r => r.stroke && r.stroke !== "none"),
    lines: all("line").map(a => ({ x1: +a.x1!, y1: +a.y1!, x2: +a.x2!, y2: +a.y2! })),
    circles: [...all("ellipse").map(a => ({ cx: +a.cx!, cy: +a.cy!, r: +a.rx! })), ...all("circle").map(a => ({ cx: +a.cx!, cy: +a.cy!, r: +a.r! }))],
    polygons: all("polygon").map(a => a.points!.trim().split(/\s+/).map(p => p.split(",").map(Number) as [number, number])),
    texts: [...body.matchAll(/<text ([^>]*)>([\s\S]*?)<\/text>/g)].map(m => { const a = attrs(m[1]!); return { x: +a.x!, y: +a.y!, size: +(a["font-size"] ?? 12), anchor: a["text-anchor"] ?? "start", text: m[2]!.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&") }; }),
  };
}

/** Length of a segment inside a rectangle (sampled every quarter pixel). */
export function insideLength(l: { x1: number; y1: number; x2: number; y2: number }, r: R4): number {
  const L = Math.hypot(l.x2 - l.x1, l.y2 - l.y1), n = Math.max(1, Math.ceil(L * 4));
  let hits = 0;
  for (let k = 0; k <= n; k++) { const x = l.x1 + (l.x2 - l.x1) * k / n, y = l.y1 + (l.y2 - l.y1) * k / n; if (x > r.x0 && x < r.x1 && y > r.y0 && y < r.y1) hits++; }
  return hits * L / (n + 1);
}
export const overlap = (a: R4, b: R4): boolean => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/** A seeded block diagram: boxes in a jittered grid, connectors between random free ports. */
export const SIDES = { left: [-1, 0], right: [1, 0], top: [0, 1], bottom: [0, -1] } as const;
const W = 1.4, H = 0.9;
export function blockDiagram(seed: number, labels = false): { m: ComposeModel; links: { id: string; from: [string, keyof typeof SIDES]; to: [string, keyof typeof SIDES] }[] } {
  const r = rng(seed), els: ElementSpec[] = [], cols = 3 + Math.floor(r() * 2), rows = 2 + Math.floor(r() * 2);
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) if (r() > 0.15) els.push({ id: `b${i}_${j}`, type: "roundedBox", at: { x: 3 * i + 2 + Math.round((r() - 0.5) * 8) / 10, y: 2.4 * j + 2 + Math.round((r() - 0.5) * 4) / 10 }, w: W, h: H, text: `${i}${j}` });
  const ids = els.map(e => e.id), used = new Set<string>(), names = Object.keys(SIDES) as (keyof typeof SIDES)[], links: ReturnType<typeof blockDiagram>["links"] = [];
  for (let c = 0, n = 3 + Math.floor(r() * 4); c < n; c++) {
    const a = ids[Math.floor(r() * ids.length)]!, b = ids[Math.floor(r() * ids.length)]!, sa = names[Math.floor(r() * 4)]!, sb = names[Math.floor(r() * 4)]!;
    if (a === b || used.has(a + sa) || used.has(b + sb)) continue;
    used.add(a + sa); used.add(b + sb);
    links.push({ id: `c${c}`, from: [a, sa], to: [b, sb] });
    els.push({ id: `c${c}`, type: "connector", from: `${a}.${sa}`, to: `${b}.${sb}`, route: "orthogonal", ...(labels && r() < 0.5 ? { label: `x_${c}` } : {}) });
  }
  const w = 3 * cols + 1, h = 2.4 * rows + 2;
  return { m: { canvas: { width: w * 50, height: h * 50, world: { xMin: 0, xMax: w, yMin: 0, yMax: h } }, elements: els }, links };
}
