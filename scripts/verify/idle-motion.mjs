// The small things that never stop on Home (the sky's twinkle, the profile picture) cost a whole window frame each time
// they change. They change in the same frames, a held pose isn't drawn again, nothing is painted under the glass, and
// quiet mode, another page and a hidden window stop them. Usage: node scripts/verify/idle-motion.mjs [out-dir]
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { openFixture } from "./local-power-fixture.mjs";

const spy = `(()=>{window.__paints=[];const real=CanvasRenderingContext2D.prototype.clearRect;
  CanvasRenderingContext2D.prototype.clearRect=function(x,y,w,h){const c=this.canvas,sky=c.classList.contains("horizon-field"),face=!!c.closest(".sidebar .profile-character");
    if((sky&&w<100)||face)window.__paints.push({at:performance.now(),sky,x,y,w,h});return real.call(this,x,y,w,h);};})()`;
const out = process.argv[2], browser = await chromium.launch(), main = { id: "main-fixture", kind: "main", title: "Clem", titled: true, renamed: true, pinned: true, spaceId: null, updated: 1, messages: [] };
try {
  const { page, errors, close } = await openFixture(browser, { port: 5238, unfold: false, extraChats: [main], initScripts: [spy] });
  const watch = async (ms) => { await page.evaluate(() => { window.__paints = []; }); await page.waitForTimeout(ms); return page.evaluate(() => window.__paints); };
  try {
    await page.waitForTimeout(3500);
    if (out) { await mkdir(out, { recursive: true }); await page.screenshot({ path: out + "/home.png" }); }
    const paints = await watch(5000), groups = [];
    for (const p of paints) { const g = groups.at(-1); if (g && p.at - g.at < 12) g.sky ||= p.sky, g.face ||= !p.sky; else groups.push({ at: p.at, sky: p.sky, face: !p.sky }); }
    const sky = groups.filter((g) => g.sky).length / 5, face = groups.filter((g) => g.face).length / 5;
    console.log(`frames a second: ${(groups.length / 5).toFixed(1)} (sky ${sky.toFixed(1)}, picture ${face.toFixed(1)}); cells a twinkle: ${Math.round(paints.filter((p) => p.sky).length / (sky * 5))}`);
    assert.ok(sky > 5 && sky < 6.6, "the sky still twinkles six times a second");
    assert.ok(face > 4 && face < 10, "the picture still moves, and holds its poses");
    assert.ok(groups.length / 5 <= 12.2, "both change in the same frames");
    const glass = await page.evaluate(() => [...document.querySelectorAll(".sidebar,.sw,.composer")].map((e) => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; }));
    assert.ok(glass.length > 2);
    const r = 32, inside = paints.filter((p) => p.sky && glass.some(([a, b, c, d]) => p.x > a + r && p.y > b + r && p.x + p.w < c - r && p.y + p.h < d - r));
    assert.equal(inside.length, 0, "nothing is painted under the glass");
    assert.ok(paints.some((p) => p.sky && !glass.some(([a, b, c, d]) => p.x + p.w > a && p.y + p.h > b && p.x < c && p.y < d)), "and the open sky is");
    await page.evaluate(() => { document.documentElement.dataset.quiet = "true"; }); await page.waitForTimeout(200);
    assert.equal((await watch(1000)).length, 0, "quiet mode stops both");
    await page.evaluate(() => { document.documentElement.dataset.quiet = "false"; });
    assert.ok((await watch(1500)).some((p) => p.sky), "and they go on when it ends");
    await page.locator(".sidebar .nav-item", { hasText: "Clem" }).click(); await page.waitForTimeout(600);
    const thread = await watch(2000); assert.ok(!thread.some((p) => p.sky) && thread.some((p) => !p.sky), "in a chat only the picture moves");
    await page.locator(".sidebar .nav-item", { hasText: "Home" }).click(); await page.waitForTimeout(600);
    assert.ok((await watch(1500)).some((p) => p.sky), "back on Home the sky twinkles again");
    await page.evaluate(() => { Object.defineProperty(document, "hidden", { configurable: true, get: () => true }); document.dispatchEvent(new Event("visibilitychange")); });
    assert.equal((await watch(1000)).length, 0, "hidden, nothing is painted");
    assert.deepEqual(errors, []); console.log("PASS");
  } finally { await close(); }
} finally { await browser.close(); }
