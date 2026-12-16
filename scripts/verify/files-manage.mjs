// The Files page's Select and Clear all, and every pick menu opening where it stays: its position is sampled on each
// frame from the click on, so a menu drawn in one place and then moved is caught. Earlier chats (in the Settings
// dialog) are checked the same way. Usage: node scripts/verify/files-manage.mjs [out-dir]
import { chromium } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { openFixture } from "./local-power-fixture.mjs";

const out = process.argv[2] || "test-results/files-manage";
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
let failed = false;
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) failed = true; };
const now = Date.now();
const spaces = [{ id: "dsa", name: "Data Structures and Algorithms", kind: "subject", description: "", memory: "", sources: ["f0", "f1"] }, { id: "m", name: "Math 301", kind: "subject", description: "", memory: "", sources: [] }];
const files = Array.from({ length: 150 }, (_, i) => ({ id: "f" + i, name: `Lecture ${i}.${i % 5 ? "pdf" : "png"}`, size: 1000 + i, type: i % 5 ? "application/pdf" : "image/png", created: now - i * 36e5, spaceId: i % 3 === 0 ? "dsa" : i % 3 === 1 ? "m" : null, ...(i === 0 ? { versions: [{ blob: "f0-old", at: now, summary: "x", size: 5 }] } : {}) }));
const chats = [{ id: "old", archived: "earlier", title: "Inclined Plane with Pulley", spaceId: null, updated: now, messages: [{ id: "u", role: "user", content: "Hi", attachments: ["f0"] }, { id: "a", role: "assistant", content: "Hello" }] }];

/** Clicks a trigger and returns every distinct place its menu was drawn in over the next frames. */
const places = (trigger) => trigger.evaluate((b) => new Promise((done) => {
  const seen = new Set(), menu = document.getElementById(b.getAttribute("popovertarget"));
  let n = 0;
  const look = () => { if (menu.matches(":popover-open")) { const r = menu.getBoundingClientRect(); seen.add([r.left, r.top, r.width].map(Math.round).join(",")); } };
  const frame = () => { look(); if (++n < 20) requestAnimationFrame(frame); else { const t = b.getBoundingClientRect(), m = menu.getBoundingClientRect(); done({ seen: [...seen], gap: Math.round(Math.abs(t.right - m.right)), inside: m.left >= 0 && m.right <= innerWidth && m.top >= 0 && m.bottom <= innerHeight }); } };
  b.click(); look(); requestAnimationFrame(frame);
}));

try {
  for (const theme of ["dark", "light"]) {
    const fx = await openFixture(browser, { port: 5263, viewport: { width: 1360, height: 900 }, initScripts: [`try{localStorage.setItem("clem-theme",${JSON.stringify(theme)})}catch{}`], extraSpaces: spaces, extraChats: chats, extraFiles: files, extraState: { files }, guc: async (r) => (r.action === "proRoutines" ? [{ id: "rt_abcd", title: "Form sent", stopped: false, hook: "http://127.0.0.1:1/h", hookKey: "k" }, { id: "rt_efgh", title: "Every Thursday", stopped: false }] : null) });
    const { page, errors } = fx;
    const gone = [];
    page.on("request", (r) => { if (r.method() === "DELETE") gone.push(decodeURIComponent(new URL(r.url()).pathname.split("/").pop())); });
    const count = () => page.evaluate(async () => { const s = await (await import("/src/store.ts")).loadState(); return { files: s.files.length, chats: s.chats.length, spaces: s.spaces.length, sets: s.studySets.length, sources: s.spaces.flatMap((x) => x.sources).filter((id) => !s.files.some((f) => f.id === id)).length }; });
    const stored = async (n) => { for (let i = 0; i < 80; i++) { if ((await count()).files === n) return true; await page.waitForTimeout(100); } return false; };
    try {
      await page.evaluate(() => { location.hash = "/app/files"; });
      await page.locator(".fx-row").first().waitFor();
      const before = await count(), total = before.files;
      await page.waitForTimeout(600);
      await page.screenshot({ path: `${out}/files-${theme}.png` });
      const yt = page.getByRole("button", { name: "Save from YouTube" });
      check(await yt.count() === 1 && !(await yt.innerText()).trim() && await yt.locator(".brand-youtube").count() === 1, `${theme}: Save from YouTube is the logo alone`);
      for (const [i, name] of ["Where", "Sort files"].entries()) {
        const r = await places(page.locator(".fx-pick .pick-trigger").nth(i));
        check(r.seen.length === 1 && r.gap <= 1 && r.inside, `${theme}: "${name}" opens where it stays (${r.seen.join(" → ")})`);
        if (!i) await page.screenshot({ path: `${out}/menu-${theme}.png` });
        await page.keyboard.press("Escape");
      }
      // A real press opens it, a second closes it, and choosing works.
      const where = page.locator(".fx-pick .pick-trigger").first(), openMenu = page.locator(".pick-menu:popover-open");
      await where.click(); check(await openMenu.count() === 1, `${theme}: a press opens the menu`);
      await where.click(); check(await openMenu.count() === 0, `${theme}: a second press closes it`);
      await where.click(); await openMenu.getByRole("menuitemradio", { name: "Math 301" }).click();
      check(/Math 301/.test(await where.innerText()), `${theme}: choosing filters`);

      // Select: only what is shown.
      await page.getByRole("button", { name: "Select files" }).click();
      await page.locator(".fx-row .fx-name").first().click();
      await page.locator(".fx-row .fx-tick").nth(1).click();
      check(/^2 selected/.test(await page.locator(".fx-picked").innerText()), `${theme}: a press on the name or the tick selects`);
      await page.screenshot({ path: `${out}/select-${theme}.png` });
      await page.getByRole("button", { name: "Delete", exact: true }).click();
      await page.locator(".app-confirm").waitFor();
      await page.getByRole("button", { name: "Cancel" }).last().click();
      check((await count()).files === total, `${theme}: cancelling keeps everything`);
      await page.getByRole("button", { name: "Delete", exact: true }).click();
      await page.locator(".app-confirm-ok").click();
      check(await stored(total - 2), `${theme}: the two selected files are deleted`);
      await page.getByRole("button", { name: "Select files" }).click();
      await page.getByRole("button", { name: "Select all" }).click();
      check(/^48 selected/.test(await page.locator(".fx-picked").innerText()), `${theme}: Select all takes only the files shown`);
      await page.getByRole("button", { name: "Cards" }).click();
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${out}/select-cards-${theme}.png` });
      await page.getByRole("button", { name: "List", exact: true }).click();
      await page.locator(".fx-picked").getByRole("button", { name: "Cancel" }).click();

      // Clear all: every file, whatever is filtered.
      await page.getByRole("button", { name: "Clear all files" }).click();
      await page.locator(".app-confirm").waitFor();
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${out}/clear-${theme}.png` });
      await page.locator(".app-confirm-ok").click();
      check(await stored(0), `${theme}: Clear all removes every file`);
      const after = await count();
      check(after.chats === before.chats && after.spaces === before.spaces && after.sets === before.sets && after.sources === before.sources, `${theme}: chats, subjects and study sets stay, and no source points at a deleted file`);
      for (let i = 0; i < 80 && !gone.includes("spec-f149"); i++) await page.waitForTimeout(100);
      check(files.every((f) => gone.includes(f.id)) && gone.includes("f0-old"), `${theme}: their bytes and earlier versions are deleted too (${gone.length} requests)`);
      await page.getByText("No files yet.").waitFor();
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${out}/empty-${theme}.png` });

      // The same menu inside the Settings dialog.
      await page.keyboard.press("Control+,");
      await page.locator(".st-nav button", { hasText: "Data & privacy" }).click();
      const move = page.locator(".earlier-actions .pick-trigger").first();
      await move.scrollIntoViewIfNeeded();
      await page.waitForTimeout(400);
      const r = await places(move);
      check(r.seen.length === 1 && r.gap <= 1 && r.inside, `${theme}: "Move to…" in Settings opens where it stays (${r.seen.join(" → ")})`);
      await page.screenshot({ path: `${out}/move-${theme}.png` });
      await page.keyboard.press("Escape");
      await page.locator(".st-nav button", { hasText: "Proactivity" }).click();
      await page.locator(".st-card-wrap", { hasText: "What Clem did today" }).waitFor();
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${out}/proactivity-${theme}.png` });
      const titles = await page.locator(".st-card-title").allInnerTexts();
      check(titles.length === 2, `${theme}: Proactivity shows the organizer and today only (${titles.join(" | ")})`);
      await page.locator(".st-nav button", { hasText: "Connectors" }).click();
      const hooks = page.locator(".st-card-wrap", { hasText: "Webhooks" });
      await hooks.waitFor();
      check(await hooks.getByRole("button", { name: "Copy key" }).count() === 1 && !/Every Thursday/.test(await hooks.innerText()), `${theme}: a webhook routine's key can still be copied, in Connectors`);
      check(!errors.length, `${theme}: no page errors ${errors.join("; ")}`);
    } catch (e) { check(false, `${theme}: ${e.message.split("\n").slice(0, 3).join(" ")}`); await page.screenshot({ path: `${out}/failure-${theme}.png` }).catch(() => {}); }
    finally { await fx.close(); }
  }
} finally { await browser.close(); }
console.log(failed ? "Files check failed." : "Files verified; screenshots in " + out);
process.exit(failed ? 1 : 0);
