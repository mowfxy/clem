// Checks Send to computer (/send on Telegram) against the real App: the files the desktop app hands over (`onDrop`)
// are attached in the open thread's message box beside what is already there, the typed text stays, and nothing is
// sent. With no thread on screen they go to the main thread's box.
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
import { openFixture } from "./local-power-fixture.mjs";

const out = process.argv[2] || "test-results/send-to-computer";
await mkdir(out, { recursive: true });
// The desktop bridge gains onDrop, as desktop/preload.cjs gives it; window.fireDrop plays the desktop app's part.
const bridgeDrop = () => {
  let bridge;
  const listeners = new Set();
  window.fireDrop = (files) => { for (const fn of listeners) fn({ files }); };
  Object.defineProperty(window, "clemDesktop", {
    configurable: true,
    get: () => bridge,
    set(value) { value.onDrop = (fn) => { listeners.add(fn); return () => listeners.delete(fn); }; bridge = value; },
  });
};
const browser = await chromium.launch();
const fixture = await openFixture(browser, { initScripts: [bridgeDrop] });
const { page, errors } = fixture;
let failed = false;
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) failed = true; };
/** Three screenshots, as Telegram's album would bring them. */
const drop = (names) => page.evaluate(async (names) => {
  const files = [];
  for (const [i, name] of names.entries()) {
    const canvas = document.createElement("canvas"); canvas.width = 40 + i; canvas.height = 30;
    const g = canvas.getContext("2d"); g.fillStyle = ["#c33", "#3c3", "#33c", "#cc3"][i % 4]; g.fillRect(0, 0, 40 + i, 30);
    const blob = await new Promise((done) => canvas.toBlob(done, "image/png"));
    files.push({ name, type: "image/png", bytes: new Uint8Array(await blob.arrayBuffer()) });
  }
  window.fireDrop(files);
}, names);
const chips = () => page.locator(".composer-files .cf-photo, .composer-files .cf-file");
try {
  const box = page.locator(".composer textarea");
  // The main thread.
  await page.locator(".sidebar a, .sidebar button", { hasText: /^Clem$/ }).first().click();
  await box.waitFor({ timeout: 15000 });
  await box.click();
  await box.fill("Here are the slides I mentioned");
  // A file already in the message (pasted earlier).
  await page.evaluate(() => {
    const data = new DataTransfer(); data.items.add(new File(["a,b\n1,2"], "Results.csv", { type: "text/csv" }));
    document.querySelector(".composer textarea").dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await page.locator(".composer-files .cf-file", { hasText: "Results.csv" }).waitFor({ timeout: 8000 });
  const sent = () => page.locator(".message.user").count();
  const sentBefore = await sent();
  await drop(["Photo 2026-12-14 10.20.31.png", "Photo 2026-12-14 10.20.32.png", "Photo 2026-12-14 10.20.33.png"]);
  await page.waitForFunction(() => document.querySelectorAll(".composer-files .cf-photo, .composer-files .cf-file").length >= 4, null, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(800);
  check((await chips().count()) === 4, "main thread: all three screenshots attached (" + (await chips().count()) + " in the box)");
  check(await page.locator(".composer-files .cf-file", { hasText: "Results.csv" }).isVisible(), "main thread: the file already in the message is still there");
  check((await box.inputValue()) === "Here are the slides I mentioned", "main thread: the typed text is untouched");
  check((await sent()) === sentBefore, "main thread: nothing was sent");
  await page.screenshot({ path: out + "/main-thread.png" });
  await drop(["Photo 2026-12-14 10.21.00.png"]);
  await page.waitForFunction(() => document.querySelectorAll(".composer-files .cf-photo, .composer-files .cf-file").length >= 5, null, { timeout: 8000 }).catch(() => {});
  check((await chips().count()) === 5, "main thread: a later batch adds to the message, replacing nothing");

  // A subject's thread: they go there, not to the main thread.
  await page.locator(".sidebar", { hasText: "Osmosis lab write-up" }).locator("text=Osmosis lab write-up").first().click();
  await page.waitForTimeout(800);
  const subjectBefore = await chips().count();
  await drop(["Photo 2026-12-14 10.23.00.png", "Photo 2026-12-14 10.23.01.png"]);
  await page.waitForFunction((n) => document.querySelectorAll(".composer-files .cf-photo, .composer-files .cf-file").length >= n + 2, subjectBefore, { timeout: 8000 }).catch(() => {});
  check((await chips().count()) === subjectBefore + 2, `subject thread: both screenshots attached there (${subjectBefore} → ${await chips().count()})`);
  check(/Osmosis/.test(await page.locator("body").innerText()), "subject thread: still on that thread");
  await page.screenshot({ path: out + "/subject-thread.png" });

  // Home (no thread on screen): the main thread's box. (Its five went when the subject's thread was opened: files on
  // the box stay with the chat they were added in, src/App.tsx shownFiles; its typed text is kept.)
  await page.locator(".sidebar a, .sidebar button", { hasText: /^Home$/ }).first().click();
  await page.waitForTimeout(800);
  await drop(["Photo 2026-12-14 10.22.00.png"]);
  await page.waitForFunction(() => document.querySelectorAll(".composer-files .cf-photo, .composer-files .cf-file").length >= 1, null, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(600);
  check((await chips().count()) === 1 && (await page.getByText("This is your thread with Clem").count()) > 0, "from Home, it lands in the main thread's box (" + (await chips().count()) + ")");
  check((await box.inputValue()) === "Here are the slides I mentioned", "the main thread's text is still there");
  check((await sent()) === 0 || (await sent()) === sentBefore, "nothing was sent anywhere");
  await page.screenshot({ path: out + "/from-home.png" });
  check(!errors.length, "no page errors" + (errors.length ? ": " + errors.join("; ") : ""));
} finally {
  await fixture.close();
  await browser.close();
}
process.exit(failed ? 1 : 0);
