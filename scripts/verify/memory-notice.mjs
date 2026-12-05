// Checks memory's quiet saving and chat deletion against the real App with a scripted desktop bridge:
// a "memory" event after an answer shows no notice at all (Clem never pops up about what it remembered),
// memory that is off or not syncing is still said, and deleting a chat asks the desktop to forget what was
// only learned from it.
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
import { openFixture } from "./local-power-fixture.mjs";

const out = process.argv[2] || "test-results/memory-notice";
await mkdir(out, { recursive: true });
// Keep a handle on the App's chat listeners so the test can send what the main process would.
const capture = () => {
  let bridge;
  Object.defineProperty(window, "clemDesktop", {
    configurable: true,
    get: () => bridge,
    set(value) {
      const listen = value.onChat;
      window.__chatListeners = new Set();
      value.onChat = (fn) => { window.__chatListeners.add(fn); const stop = listen(fn); return () => { window.__chatListeners.delete(fn); stop(); }; };
      bridge = value;
    },
  });
};
const browser = await chromium.launch();
const fixture = await openFixture(browser, { initScripts: [capture] });
const { page, errors } = fixture;
let failed = false;
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) failed = true; };
try {
  const ids = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
  await page.evaluate((ids) => {
    for (const fn of window.__chatListeners) fn({ id: "run-1", type: "memory", text: "", memories: [
      { id: ids[0], text: "Studies: second-year biology", confirmed: false, notes: ["second-year biology"] },
      { id: ids[1], text: "Exams: midterm 20 October", confirmed: false, notes: ["midterm 20 October"] },
    ] });
  }, ids);
  // A kept memory ("remember that…") is quiet too.
  await page.evaluate(() => { for (const fn of window.__chatListeners) fn({ id: "run-2", type: "memory", text: "", memories: [{ id: "33333333-3333-4333-8333-333333333333", text: "Answer style: SI units", confirmed: true, notes: ["SI units"] }] }); });
  await page.waitForTimeout(1800);
  await page.screenshot({ path: `${out}/quiet.png` });
  const shown = await page.locator(".notice-card, [role=status], [role=alert]").filter({ hasText: /noted this|remember this|second-year biology|SI units/ }).count();
  check(shown === 0, "nothing pops up about what Clem remembered");
  check(!(await page.evaluate(() => window.requests.some((r) => r.action === "memoryForgetNotes"))), "and nothing is forgotten by itself");

  // Memory that is off is still said: what the person asked to keep wasn't kept.
  await page.evaluate(() => { for (const fn of window.__chatListeners) fn({ id: "run-3", type: "memory", off: true, text: "SI units", memories: [] }); });
  await page.locator(".notice-card", { hasText: "Memory is off" }).waitFor({ timeout: 5000 });
  check(true, "memory off notice");

  // A sync that keeps failing is said once, with a way to Memory.
  await page.evaluate(() => { for (const fn of window.__chatListeners) fn({ id: "memory-sync", type: "memorySync", error: "Saved locally. No answer." }); });
  await page.locator(".notice-card", { hasText: "Memory isn’t syncing" }).waitFor({ timeout: 5000 });
  check(true, "failed sync notice");

  // Deleting a chat forgets what was only learned from it.
  await page.getByRole("button", { name: "Chat options for Krebs cycle in plain words" }).click();
  await page.locator(".chat-options:popover-open").getByRole("menuitem", { name: "Delete" }).click();
  const modal = page.getByRole("dialog").filter({ hasText: "Delete conversation?" });
  await modal.waitFor({ timeout: 5000 });
  // This chat is in a subject, so the dialog speaks about the files that stay there (src/App.tsx); chats outside one say "Memory you kept stays."
  check(await modal.getByText("stay in this subject or project").isVisible(), "delete dialog explains what is kept");
  await page.screenshot({ path: `${out}/delete.png` });
  await modal.getByRole("button", { name: "Delete conversation" }).click();
  await page.waitForFunction(() => window.requests.some((r) => r.action === "memoryForgetChat"), null, { timeout: 5000 });
  const forgetChat = await page.evaluate(() => window.requests.find((r) => r.action === "memoryForgetChat"));
  check(JSON.stringify(forgetChat.chats) === '["c-krebs"]', "deleting the chat forgets its learned memory");
  check(!errors.length, "no page errors" + (errors.length ? ": " + errors.join("; ") : ""));
} catch (error) {
  console.log("FAIL " + error.message);
  await page.screenshot({ path: `${out}/failure.png` }).catch(() => {});
  failed = true;
} finally {
  await fixture.close();
  await browser.close();
}
process.exit(failed ? 1 : 0);
