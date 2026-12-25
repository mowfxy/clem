// Selecting text in a long chat stays smooth: a press, a double-click on a word and a drag do only the browser's own
// work, not a restyle of every message or a render of the whole window. Measured as the page's own work (script, style,
// layout) per gesture on a slowed processor. Browser fixture; real mouse input, no model calls.
// Usage: node scripts/verify/selection-smooth.mjs [--json]
import { chromium } from "playwright";
import { openFixture } from "./local-power-fixture.mjs";

const now = Date.now(), min = 60e3;
const answer = (i) => `## Part ${i}: motion along a curve\n\n` + Array.from({ length: 6 }, (_, j) => `The velocity in step ${j} is the derivative of the position, so $v(t) = \\frac{dx}{dt}$ and the speed is $\\lVert v \\rVert$. Use \`speed(t)\` to check it, then compare the plainword with the graph.\n\n- First take $x = t^2$ and find $x' = 2t$\n- Then set \`t = ${j}\` and read the value\n`).join("\n") + `\n$$\\int_0^{${i}} v(t)\\,dt = x(${i}) - x(0)$$\n`;
const messages = Array.from({ length: 60 }, (_, i) => ({ id: "m" + i, role: i % 2 ? "assistant" : "user", content: i % 2 ? answer(i) : `Explain part ${i}, please.`, at: now - (60 - i) * min }));
const extraChats = [{ id: "c-long", title: "Long selection chat", titled: true, renamed: true, spaceId: "bio", updated: now, messages }];

const browser = await chromium.launch();
const { page, close, errors } = await openFixture(browser, { port: 5237, viewport: { width: 1280, height: 900 }, extraChats, replies: ["ok"] });
let failed = false;
const results = {};
try {
  await page.locator(".side-chat .history-title", { hasText: "Long selection chat" }).first().click();
  await page.locator(".message.assistant").last().waitFor(); await page.waitForTimeout(2500);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const read = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
  /** Plain words of the answers in view, one per gesture. */
  const words = await page.evaluate(() => [...document.querySelectorAll(".message.assistant p")].flatMap((p) => {
    const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT); const out = [];
    for (let t; (t = w.nextNode());) { const at = t.data.indexOf("plainword"); if (at < 0) continue; const r = document.createRange(); r.setStart(t, at); r.setEnd(t, at + 9); const b = r.getBoundingClientRect(); if (b.top > 120 && b.bottom < innerHeight - 220) out.push({ x: b.left + b.width / 2, y: b.top + b.height / 2 }); }
    return out;
  }));
  if (words.length < 2) throw Error("no words in view");
  const gesture = async (name, budget, run, times = 4) => {
    const spent = [];
    for (let i = 0; i < times; i++) {
      const w = words[i % words.length];
      await page.mouse.move(w.x, w.y); await page.waitForTimeout(350);
      const a = await read();
      await run(w);
      await page.waitForTimeout(250);
      const b = await read();
      spent.push({ total: (b.TaskDuration - a.TaskDuration) * 1e3, script: (b.ScriptDuration - a.ScriptDuration) * 1e3, style: (b.RecalcStyleDuration - a.RecalcStyleDuration) * 1e3, layout: (b.LayoutDuration - a.LayoutDuration) * 1e3 });
      if (!await page.evaluate(() => getSelection().toString().trim())) { failed = true; console.log("FAIL", name, "selected nothing"); }
      await page.evaluate(() => getSelection().removeAllRanges());
      await page.mouse.click(5, 450); await page.waitForTimeout(150);
    }
    const mid = (k) => spent.map((s) => s[k]).sort((x, y) => x - y)[spent.length >> 1];
    const work = mid("script") + mid("style") + mid("layout");
    results[name] = { work: +work.toFixed(1), script: +mid("script").toFixed(1), style: +mid("style").toFixed(1), layout: +mid("layout").toFixed(1), task: +mid("total").toFixed(1) };
    if (work > budget) failed = true;
    console.log(work > budget ? "FAIL" : "ok  ", name, `(budget ${budget} ms)`, JSON.stringify(results[name]));
  };
  await gesture("double-click a word", 60, (w) => page.mouse.dblclick(w.x, w.y));
  await gesture("drag across lines", 140, async (w) => { await page.mouse.down(); for (let i = 1; i <= 20; i++) await page.mouse.move(w.x + i * 4, w.y + i * 4); await page.mouse.up(); });
  if (errors.length) { failed = true; console.log("page errors", errors); }
} finally { await close(); await browser.close(); }
if (process.argv.includes("--json")) console.log(JSON.stringify(results));
process.exit(failed ? 1 : 0);
