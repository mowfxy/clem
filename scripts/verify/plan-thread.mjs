// The Long Task card's pen line: winds on the running step, flicks into a tick, runs on, and rests when nothing runs.
// Usage: node scripts/verify/plan-thread.mjs [out-dir]
import { chromium } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { openFixture } from "./local-power-fixture.mjs";

const out = process.argv[2] || "test-results/plan-thread";
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
let failed = false;
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) failed = true; };
try {
  for (const theme of ["dark", "light"]) {
    const { page, close, errors } = await openFixture(browser, { port: 5264, deviceScaleFactor: 2, initScripts: [`try{localStorage.setItem("clem-theme",${JSON.stringify(theme)})}catch{}`], replies: [] });
    try {
      await page.evaluate(async (bg) => { (await import("/scripts/verify/plan-thread-gallery.tsx")).mount(bg); }, theme === "dark" ? "#171717" : "#f6f5f1");
      const card = page.locator(".plan-card"), marks = () => page.locator(".plan-thread g").evaluateAll((gs) => gs.map((g) => [...g.children].map((p) => p.getAttribute("d") || "")));
      const step = (s) => page.evaluate((s) => window.step(s), s), shot = (n) => card.screenshot({ path: `${out}/${n}-${theme}.png` });
      const moves = async () => { const a = JSON.stringify(await marks()); await page.waitForTimeout(250); return a !== JSON.stringify(await marks()); };
      await page.waitForTimeout(700);
      check((await marks()).every((m) => !m[0] && m[1] && !m[2]) && !(await moves()), `${theme}: before it runs, only still rings`);
      await shot("review");
      await step("r----"); await page.waitForTimeout(900);
      check(await moves(), `${theme}: the running step winds`);
      await step("cr---");
      for (const ms of [0, 120, 120, 120, 160, 200]) { await page.waitForTimeout(ms); await shot("turn-" + ms + "-" + Math.round(performance.now() % 1e5)); }
      await step("ccr--"); await page.waitForTimeout(2200);
      const m = await marks();
      check(m[1][0] && m[2][0] && m[2][2] && !m[3][0] && !m[3][2], `${theme}: the line reaches the running step and no further`);
      // The line sits on the steps' own marks, also once a step is opened above it.
      await page.locator(".plan-expand").first().click({ force: true }); await page.waitForTimeout(400);
      const off = await page.evaluate(() => { const c = [...document.querySelectorAll(".plan-check")], r = [...document.querySelectorAll(".plan-thread .mark")]; return Math.max(...[0, 1, 2].map((i) => { const a = c[i].getBoundingClientRect(), b = r[i].getBoundingClientRect(); return Math.hypot(a.x + a.width / 2 - b.x - b.width / 2, a.y + a.height / 2 - b.y - b.height / 2); })); });
      check(off < 3, `${theme}: every mark sits on its step with one opened (${off.toFixed(1)}px)`);
      await shot("open"); await page.locator(".plan-expand").first().click({ force: true });
      await page.evaluate(() => { document.documentElement.dataset.quiet = "true"; }); await page.waitForTimeout(100);
      check(!(await moves()), `${theme}: quiet mode holds it still`); await shot("quiet");
      await page.evaluate(() => { delete document.documentElement.dataset.quiet; }); await page.waitForTimeout(100);
      check(await moves(), `${theme}: and it goes on afterwards`);
      await step("ccx--"); await page.waitForTimeout(1400);
      check(!(await moves()), `${theme}: a stopped step rests`); await shot("stopped");
      // Steps finishing all at once still draw one after another and end at rest.
      await step("ccccc"); await page.waitForTimeout(6500);
      check((await marks()).every((x, i) => (!i || x[0]) && x[2]) && !(await moves()), `${theme}: finished, every step is ticked and still`); await shot("finished");
      check(await page.getByRole("progressbar", { name: "Task progress" }).getAttribute("aria-valuenow") === "5", `${theme}: progress is still read out`);
      check(!errors.length, `${theme}: no page errors ${errors.join("; ")}`);
    } finally { await close(); }
  }
} finally { await browser.close(); }
process.exit(failed ? 1 : 0);
