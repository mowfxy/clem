// The admin portal's floating parts, on its own made-up preview data (src/admin/demo.ts): the account panel lies over the
// window, and the email page's people search opens over the page without moving it. Nothing leaves this computer.
import { chromium } from "playwright";
import { createServer } from "vite";
import { mkdir } from "node:fs/promises";

const out = "test-results/admin-popups", port = 5282;
await mkdir(out, { recursive: true });
let failed = false;
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) failed = true; };
const server = await createServer({ server: { host: "127.0.0.1", port, strictPort: true }, logLevel: "error", optimizeDeps: { entries: ["src/main.tsx"] } });
await server.listen();
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 700 } });
  page.setDefaultTimeout(20000);
  await page.route((url) => url.hostname !== "127.0.0.1", (r) => r.abort());
  await page.goto(`http://127.0.0.1:${port}/?demo#/admin/accounts`);
  // BUG-068: the panel and the shade behind it are fixed to the window, also with the page scrolled.
  await page.locator(".adm-main").getByText("Ava Laurent").first().waitFor();
  await page.waitForTimeout(700); // the page's entrance has run
  await page.locator(".adm-main").getByText("Ava Laurent").first().click();
  const panel = page.getByRole("complementary", { name: "Account details" });
  await panel.waitFor(); await page.waitForTimeout(600);
  const at = await page.evaluate(() => { const box = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map(Math.round); }; return { panel: box(".adm-drawer"), shade: box(".adm-scrim:has(+ .adm-drawer)"), win: [0, 0, innerWidth, innerHeight] }; });
  check(at.shade.join() === at.win.join(), `account panel: its shade covers the window (${at.shade} of ${at.win})`);
  check(at.panel[1] <= 16 && at.win[2] - at.panel[2] <= 16 && at.win[3] - at.panel[3] <= 16 && at.panel[3] - at.panel[1] >= 660, `account panel: it stands the height of the window at its right edge (${at.panel})`);
  await page.screenshot({ path: `${out}/account.png` });
  await panel.getByRole("button", { name: "Close" }).click(); await panel.waitFor({ state: "detached" });

  // BUG-326: results float over the form, which keeps its height; the magnifier sits in the box.
  await page.goto(`http://127.0.0.1:${port}/?demo#/admin/emails/new`);
  const search = page.getByLabel("Find a person");
  await search.waitFor(); await page.waitForTimeout(700);
  const form = () => page.locator(".adm-compose-form").evaluate((e) => ({ height: Math.round(e.getBoundingClientRect().height), next: Math.round(e.querySelector(".adm-mail-picker").parentElement.getBoundingClientRect().height) }));
  const before = await form();
  await search.fill("a");
  await page.locator(".adm-mail-results .adm-person").nth(1).waitFor(); await page.waitForTimeout(300);
  const after = await form();
  check(before.height === after.height && before.next === after.next, `people search: the form keeps its height (${before.height}, ${after.height})`);
  const spot = await page.evaluate(() => {
    const list = document.querySelector(".adm-mail-results"), r = list.getBoundingClientRect(), box = document.querySelector(".adm-mail-picker .adm-search"), b = box.getBoundingClientRect(), i = box.querySelector("svg").getBoundingClientRect(), t = box.querySelector("input").getBoundingClientRect();
    return { over: [0.1, 0.5, 0.9].every((n) => list.contains(document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height, innerHeight - r.top) * n))), below: r.top >= b.bottom, icon: i.top >= b.top && i.bottom <= b.bottom && i.right <= t.left + 1 };
  });
  check(spot.over && spot.below, "people search: results open under the box, over the page");
  check(spot.icon, "people search: the magnifier is inside the box, before the text");
  await page.screenshot({ path: `${out}/search.png` });
} catch (e) { check(false, String(e.message).split("\n")[0]); for (const p of browser.contexts().flatMap((c) => c.pages())) await p.screenshot({ path: `${out}/failure.png` }).catch(() => {}); }
finally { await browser.close(); await server.close(); }
process.exit(failed ? 1 : 0);
