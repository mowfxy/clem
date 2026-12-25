// What Clem costs while nothing happens: a still window runs no script-driven or repainting animation, the Find colours
// exist only while Find is open, and a window hidden for half a minute lets go of its backdrop's canvases and draws them
// again when shown. (smooth.mjs prints how much the graphics card works; this says pass or fail.)
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { openFixture } from "./local-power-fixture.mjs";

const browser = await chromium.launch();
const { page, close, errors } = await openFixture(browser, { port: Number(process.env.CLEM_CHECK_PORT) || 5262 });
/** Animations running now. Only opacity and transform can run without the page being laid out or painted again. */
const running = () => page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").map((a) => {
  const changes = [...new Set((a.effect?.getKeyframes?.() || []).flatMap((k) => Object.keys(k)))].filter((k) => !["offset", "easing", "composite", "computedOffset"].includes(k));
  const el = a.effect?.target;
  return { name: a.animationName || a.transitionProperty || a.id, on: `${el?.tagName}.${el?.getAttribute?.("class") || ""}`, inSvg: !!el?.ownerSVGElement, changes };
}));
const highlights = () => page.evaluate(() => {
  const root = document.documentElement; let live = 0;
  const look = (rules) => { for (const r of rules) { if (r.selectorText?.includes("::highlight")) { if (root.matches(r.selectorText.split("::")[0].trim().split(" ")[0] || "*")) live++; } else if (r.cssRules) look(r.cssRules); } };
  for (const s of document.styleSheets) try { look(s.cssRules); } catch { /* another site's sheet */ }
  return live;
});
const canvases = () => page.evaluate(() => [...document.querySelectorAll(".horizon-field, .glass-pane canvas")].map((c) => c.width * c.height));
try {
  // BUG-330
  await page.mouse.move(5, 5);
  for (const where of ["Home", "a chat"]) {
    if (where === "a chat") await page.locator(".side-chat .history-title, .sidebar-history .history-title").first().evaluate((e) => e.closest("button, .history-item").click());
    // Entrances end by themselves (later on a busy PC); what is still going after ten seconds never does.
    let busy = [], quiet = 0;
    for (let i = 0; i < 40 && quiet < 4; i++) {
      await page.waitForTimeout(250);
      busy = (await running()).filter((a) => a.inSvg || a.changes.some((c) => c !== "opacity" && c !== "transform"));
      quiet = busy.length ? 0 : quiet + 1;
    }
    assert.ok(quiet >= 4, `${where}: something repaints a still window: ${JSON.stringify(busy)}`);
    assert.equal(await highlights(), 0, `${where}: highlight colours without Find`);
  }
  await page.keyboard.press("Control+f");
  await page.locator(".find-bar").waitFor();
  assert.ok(await highlights() >= 2, "Find has its colours while it is open");
  await page.keyboard.press("Escape");
  await page.locator(".find-bar").waitFor({ state: "detached" });
  assert.equal(await highlights(), 0, "and they go with it");

  // BUG-331
  const before = await canvases();
  assert.ok(before.length && before[0] > 0, "the backdrop is drawn: " + before);
  const hide = (hidden) => page.evaluate((hidden) => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => hidden ? "hidden" : "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
  await hide(true);
  await page.waitForTimeout(31_000);
  const left = await canvases();
  assert.ok(left.every((size) => size === 0), "hidden for half a minute, the backdrop's memory is let go: " + left);
  await hide(false);
  await page.waitForTimeout(800);
  assert.deepEqual(await canvases(), before, "shown again, they are back");
  assert.deepEqual(errors, []);
  console.log("Idle checks passed.");
} finally { await close(); await browser.close(); }
