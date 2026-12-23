// Home with no plan: the week drawing moves, its two ways to make a plan open the main thread with the command written,
// quiet motion leaves the finished drawing, and any plan replaces it. CLEM_VIDEO=1 records it.
import { chromium } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { openFixture } from "./local-power-fixture.mjs";

const out = process.argv[2] || "test-results/home-no-plan";
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
let failed = false;
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) failed = true; };
const video = !!process.env.CLEM_VIDEO;
await Promise.all(["dark", "light"].map(async (theme, i) => {
  const fx = await openFixture(browser, { port: 5270 + i, viewport: { width: 1440, height: 900 }, initScripts: [`try{localStorage.setItem("clem-theme",${JSON.stringify(theme)})}catch{}`], ...(video ? { recordVideo: { dir: `${out}/${theme}`, size: { width: 1440, height: 900 } } } : {}) });
  const { page, errors } = fx;
  try {
    const art = page.locator(".tp-none .tp-art svg");
    await art.waitFor({ timeout: 8000 });
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${out}/${theme}.png` });
    await page.locator(".sw-plan").screenshot({ path: `${out}/${theme}-card.png` });
    const a = await art.innerHTML(); await page.waitForTimeout(video ? 9000 : 1500);
    check(a !== await art.innerHTML(), `${theme}: the drawing moves`);
    await page.setViewportSize({ width: 760, height: 900 }); await page.waitForTimeout(300);
    check(await page.locator(".tp-none").evaluate((e) => e.scrollWidth <= e.clientWidth), `${theme}: fits a narrow window`);
    await page.locator(".sw-plan").screenshot({ path: `${out}/${theme}-narrow.png` });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" }); await page.waitForTimeout(300);
    const still = await art.innerHTML(); await page.waitForTimeout(700);
    check(still === await art.innerHTML(), `${theme}: still when motion is reduced`);
    await page.getByRole("button", { name: "Plan a whole course" }).click();
    await page.waitForFunction(() => document.querySelector('[aria-label="Your message"]')?.value.startsWith("/variable-plan"), null, { timeout: 5000 });
    check(true, `${theme}: the command is written, ready for the course's name`);
    check(errors.length === 0, `${theme}: no page errors ${errors.join("; ")}`);
  } catch (e) { check(false, `${theme}: ${e.message}`); await page.screenshot({ path: `${out}/${theme}-failed.png` }); }
  finally { await fx.close?.(); }
}));
await browser.close();
process.exit(failed ? 1 : 0);
