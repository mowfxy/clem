// The composer's Long task button: pressing draws its line out and back, a press midway turns it round, and it rests as
// the plain icon. Usage: node scripts/verify/long-toggle.mjs [out-dir] [--film]
import { chromium } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { openFixture } from "./local-power-fixture.mjs";

const out = process.argv[2] || "test-results/long-toggle", film = process.argv.includes("--film");
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
let failed = false;
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) failed = true; };
try {
  for (const theme of ["dark", "light"]) {
    const { page, close, errors } = await openFixture(browser, { port: 5266, viewport: { width: 1300, height: 800 }, deviceScaleFactor: film ? 4 : 2, initScripts: [`try{localStorage.setItem("clem-theme",${JSON.stringify(theme)})}catch{}`], replies: [] });
    try {
      await page.evaluate(() => { location.hash = "/app/chat"; }); await page.waitForTimeout(500);
      await page.getByRole("button", { name: /^New chat/ }).first().click({ force: true });
      const button = page.getByRole("button", { name: "Long task", exact: true }); await button.waitFor(); await page.waitForTimeout(900);
      const look = () => button.evaluate((b) => ({ on: b.getAttribute("aria-pressed") === "true", drawing: b.classList.contains("drawing"), d: b.querySelector(".long-pen path").getAttribute("d"), words: Math.round(b.querySelector(".long-label").getBoundingClientRect().width), clip: b.querySelector(".long-label").style.clipPath }));
      const resting = (s, on) => s.on === on && !s.drawing && !s.d && (on ? !s.clip && s.words > 40 : s.words === 0 && /100%/.test(s.clip));
      if (film) {
        // Time is stepped by hand, CSS transitions included, so every frame is exact.
        const r = await button.boundingBox(), clip = { x: r.x - 60, y: r.y - 34, width: 240, height: 100 };
        await page.evaluate(() => { const real = performance.now.bind(performance), raf = requestAnimationFrame.bind(window); let t = real(); performance.now = () => t; window.requestAnimationFrame = (f) => raf(() => f(t)); window.adv = (ms) => { t += ms; for (const a of document.querySelector(".long-toggle").getAnimations({ subtree: true })) { a.pause(); a.currentTime = (a.held = (a.held || 0) + ms); } }; });
        for (let i = 0; i < 100; i++) {
          if (i === 10 || i === 65) await button.evaluate((b) => b.click());
          await page.evaluate(() => adv(1000 / 60 * 1.5)); await page.waitForTimeout(25);
          await page.screenshot({ clip, path: `${out}/${theme}-${String(i).padStart(3, "0")}.png` });
        }
        continue;
      }
      check(resting(await look(), false), `${theme}: off, it is the plain icon`);
      await button.click(); await page.waitForTimeout(300);
      const mid = await look(); check(mid.drawing && !!mid.d, `${theme}: pressed, the icon rolls out its line`);
      await page.waitForTimeout(1300); check(resting(await look(), true), `${theme}: on, it rests as the icon with its words`);
      await button.click(); await page.waitForTimeout(1200); check(resting(await look(), false), `${theme}: pressed again, back to the plain icon`);
      for (let i = 0; i < 7; i++) { await button.click(); await page.waitForTimeout(90); }
      await page.waitForTimeout(1400); check(resting(await look(), true), `${theme}: quick presses end on the last one`);
      await page.evaluate(() => { document.documentElement.dataset.quiet = "true"; });
      await button.click(); await page.waitForTimeout(60); check(!(await look()).drawing, `${theme}: quiet mode switches without the drawing`);
      check(!errors.length, `${theme}: no page errors ${errors.join("; ")}`);
    } finally { await close(); }
  }
} finally { await browser.close(); }
process.exit(failed ? 1 : 0);
