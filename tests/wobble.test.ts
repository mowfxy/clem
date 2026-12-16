import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { THINKING_LOOP, loadingArrow, penWidth, pressLine, replyLine, stepLine, thinkingLine, threadLine } from "../core/wobble.ts";

const points = (d: string) => d.split(/[ML]/).filter(Boolean).map((p) => p.split(",").map(Number));

test("the thinking line stays one open line inside its box at every drawing", () => {
  for (let cel = 0; cel < THINKING_LOOP * 12; cel++) {
    const d = thinkingLine(cel / 12);
    assert.equal(d.match(/M/g)?.length, 1, "one stroke");
    for (const [x, y] of points(d)) assert.ok(x > -8 && x < 108 && y > -8 && y < 108, `in the box at ${cel / 12}s`);
  }
});

test("the thinking line loops without a jump", () => {
  const a = points(thinkingLine(0)), b = points(thinkingLine(THINKING_LOOP));
  a.forEach(([x, y], i) => assert.ok(Math.hypot(x - b[i][0], y - b[i][1]) < .2));
});

test("the reply line uncurls from a ring into a flat wave, inside its box", () => {
  const size = (d: string) => [0, 1].map((k) => { const v = points(d).map((p) => p[k]); return Math.max(...v) - Math.min(...v); });
  for (let i = 0; i <= 40; i++) for (const [x, y] of points(replyLine(i / 40))) assert.ok(x > -8 && x < 108 && y > -8 && y < 108, `in the box at ${i / 40}`);
  const [rw, rh] = size(replyLine(0)), [ww, wh] = size(replyLine(1));
  assert.ok(Math.abs(rw - rh) < 6, "starts round");
  assert.ok(ww > wh * 3, "ends flat");
});

test("the opening arrow is an arc and its head", () => {
  for (let cel = 0; cel < 24; cel++) assert.equal(loadingArrow(cel / 12).match(/M/g)?.length, 2);
});

test("the pen is about two pixels wide at chat size", () => {
  assert.ok(Math.abs(penWidth(26) / 100 * 26 - 2.2) < .1);
});

test("the opening screen in public/boot.js draws the same arrow", () => {
  const boot = readFileSync(new URL("../public/boot.js", import.meta.url), "utf8");
  const source = boot.slice(boot.indexOf("// arrow:start"), boot.indexOf("// arrow:end"));
  const arrow = new Function(source + "\nreturn arrow;")() as (seconds: number) => string;
  for (let cel = 0; cel < 36; cel++) assert.equal(arrow(cel / 12), loadingArrow(cel / 12), `at ${cel / 12}s`);
});

test("a step's line stays inside its mark from coil to tick, and ends as the same tick every time", () => {
  for (let i = 0; i < 80; i++) for (let k = 0; k <= 10; k++) {
    const d = stepLine(i / 10, 1, k / 10);
    assert.equal(d.match(/M/g)?.length, 1);
    for (const [x, y] of points(d)) assert.ok(Math.hypot(x, y) < 14, `at ${i / 10}s, ${k / 10} ticked: ${x},${y}`);
  }
  const end = points(stepLine(0, 1, 1));
  for (const t of [.7, 1.9, 5.3]) points(stepLine(t, 1, 1)).forEach(([x, y], i) => assert.ok(Math.hypot(x - end[i][0], y - end[i][1]) < .2));
});

test("the line between steps grows from the step above to the one below", () => {
  assert.ok(Math.abs(points(threadLine(20, 1, 2)).at(-1)![1] - 20) < .1);
  assert.ok(Math.abs(points(threadLine(20, .5, 2)).at(-1)![1] - 10) < .1);
});

test("the Long task button's line starts and ends as its icon, and sweeps the words in between", () => {
  const box = (d: string) => [0, 1].flatMap((k) => { const v = points(d).map((p) => p[k]); return [Math.min(...v), Math.max(...v)]; });
  // The icon's two boxes: 4,4 to 13,13 and 19,19 to 28,28 (src/Icons.tsx).
  for (const p of [0, 1]) box(pressLine(p, 46, 110).d).forEach((v, i) => assert.ok(Math.abs(v - [4, 28, 4, 28][i]) < .4, `${p}: ${v}`));
  assert.ok(pressLine(.51, 46, 110).tip > 46 + 95);
  // It never leaves the button: 32 px tall around a 16 px icon, so 16 units above and below the icon's box.
  for (let k = 0; k <= 100; k++) for (const [, y] of points(pressLine(k / 100, 46, 110).d)) assert.ok(y > -13 && y < 45, `at ${k / 100}: ${y}`);
});
