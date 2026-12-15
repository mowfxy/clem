// Checks Settings → Data & privacy → Main thread → Clear against the real App: it asks first, empties the thread, and
// leaves memory, routines, subjects and their chats as they were, in what is saved too.
// Usage: node scripts/verify/clear-main-thread.mjs [out-dir]
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
import { openFixture, saved } from "./local-power-fixture.mjs";

const out = process.argv[2] || "test-results/clear-main-thread";
await mkdir(out, { recursive: true });
const now = Date.now();
const extraState = { memory: "Prefers worked examples.", automations: [{ id: "a1", name: "Sunday review", prompt: "Review my week", schedule: "FREQ=WEEKLY;BYDAY=SU", enabled: false, spaceId: null }] };
const main = { id: "main-fixture", kind: "main", title: "Clem", titled: true, renamed: true, pinned: true, spaceId: null, updated: now, messages: Array.from({ length: 12 }, (_, i) => ({ id: "mt-" + i, role: i % 2 ? "assistant" : "user", content: `Message ${i}`, at: now - (12 - i) * 60e3 })) };
const browser = await chromium.launch();
let failed = false;
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) failed = true; };
const fixture = await openFixture(browser, { unfold: false, port: 5233, viewport: { width: 1360, height: 860 }, extraChats: [main], extraState });
const { page, errors } = fixture;
const stored = async () => { await saved(page); return page.evaluate(() => fetch("/api/local/state").then((r) => r.json())); };
try {
  await page.waitForTimeout(800);
  const before = await stored();
  await page.keyboard.press("Control+,");
  await page.locator(".st-nav button", { hasText: "Data & privacy" }).click();
  const button = page.locator(".st-row", { hasText: "Main thread" }).getByRole("button", { name: "Clear", exact: true });
  await button.waitFor();
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${out}/settings.png` });
  await button.click();
  await page.getByText("Clear main thread?").waitFor();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/confirm.png` });
  await page.getByRole("button", { name: "Cancel" }).last().click();
  check(await button.isEnabled(), "Cancel keeps the thread");
  await button.click();
  await page.getByRole("button", { name: "Clear main thread" }).click();
  await page.getByText("Main thread cleared.").waitFor();
  check(await button.isDisabled(), "nothing left to clear");
  await page.waitForTimeout(1500);
  const after = await stored(), mains = after.chats.filter((c) => c.kind === "main");
  check(mains.length === 1 && mains[0].id === main.id && !mains[0].messages.length, "the saved main thread is empty, same thread");
  const same = (k) => JSON.stringify(after[k]) === JSON.stringify(before[k]);
  for (const k of ["memory", "automations", "spaces", "files", "studySets"]) check(same(k), `${k} unchanged`);
  check(after.memory === "Prefers worked examples." && after.automations.length === 1, "memory and the routine are really there");
  check(JSON.stringify(after.chats.filter((c) => c.kind !== "main")) === JSON.stringify(before.chats.filter((c) => c.kind !== "main")), "other chats unchanged");
  await page.reload();
  await page.waitForTimeout(1500);
  check(!(await stored()).chats.find((c) => c.kind === "main").messages.length, "still empty after a reload");
  check(!errors.length, "no page errors " + errors.join("; "));
} finally { await fixture.close(); await browser.close(); }
process.exit(failed ? 1 : 0);
