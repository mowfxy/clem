// Checks the usage-limit notice against the real App with a scripted desktop bridge: an answer stopped by the plan's
// limit shows the notice (no file card), auto-continue can be turned on, and "Try now" sends the continuation. Neither
// it nor a message's Retry takes what is in the message box, and a temporary chat continued in a new one stays temporary.
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
import { openFixture, saved } from "./local-power-fixture.mjs";
import { openMainThread } from "./fixture-chat.mjs";

const out = process.argv[2] || "test-results/limit-notice";
await mkdir(out, { recursive: true });
// The first chat request writes a little, then ends the way the main process ends one the plan refused.
const limited = () => {
  let bridge;
  Object.defineProperty(window, "clemDesktop", {
    configurable: true,
    get: () => bridge,
    set(value) {
      const listeners = new Set(), listen = value.onChat, invoke = value.invoke;
      value.onChat = (fn) => { listeners.add(fn); const stop = listen(fn); return () => { listeners.delete(fn); stop(); }; };
      let first = true;
      value.invoke = async (r) => {
        if (r.action !== "chat" || !first) return invoke(r);
        first = false;
        window.requests.push(r);
        setTimeout(() => { for (const fn of listeners) fn({ id: r.id, type: "delta", text: "I'll start with the outline, then write each chapter into the PDF." }); }, 300);
        setTimeout(() => { for (const fn of listeners) fn({ id: r.id, type: "error", error: "Claude subscription usage is unavailable right now.", limit: { resetsAt: Date.now() + 2 * 3600_000 } }); }, 700);
        return { started: true };
      };
      bridge = value;
    },
  });
};
const browser = await chromium.launch();
const fixture = await openFixture(browser, { initScripts: [limited], replies: ["All chapters are written.", "Written again.", "Tell me more.", "The brief: finish the third exercise."] });
const { page, errors } = fixture;
let failed = false;
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) failed = true; };
try {
  await openMainThread(page);
  await page.locator(".composer textarea").fill("Write the full revision guide as a PDF");
  await page.locator(".composer textarea").press("Enter");
  const notice = page.locator(".limit-notice");
  await notice.waitFor({ timeout: 8000 });
  check(await notice.getByText("usage limit reached").isVisible(), "notice says the limit was reached");
  check(/files it was working on were not sent/.test(await notice.innerText()), "notice says the files were held back");
  check(await page.locator(".message.assistant .document-card, .message.assistant .file-card").count() === 0, "no file card on the stopped answer");
  check(!(await page.locator(".closed-note").count()), "no 'closed unexpectedly' note");
  check(await notice.getByText("Continue this task when the limit resets?").isVisible(), "notice asks whether to continue at the reset");
  await notice.getByRole("button", { name: /^Continue (at|tomorrow)/ }).click();
  await notice.getByText("Clem will continue").waitFor();
  check(true, "auto-continue turned on shows when it continues");
  await page.screenshot({ path: out + "/notice.png" });
  // BUG-186: words and a file wait in the box while "Try now", then Retry, send something else.
  const box = page.locator(".composer textarea");
  await box.fill("half a thought");
  await page.locator('input[type="file"][multiple]').setInputFiles({ name: "mitosis notes.txt", mimeType: "text/plain", buffer: Buffer.from("Notes on mitosis") });
  await page.locator(".composer").getByText("mitosis notes.txt").first().waitFor({ timeout: 8000 });
  const kept = async (what) => {
    const last = await page.evaluate(() => JSON.stringify(window.requests.filter((r) => r.action === "chat").at(-1)));
    check(await box.inputValue() === "half a thought" && await page.locator(".composer").getByText("mitosis notes.txt").count() > 0, what + " leaves the words and the file in the box");
    check(!/half a thought|mitosis/.test(last), what + " doesn't send them");
  };
  await notice.getByRole("button", { name: "Try now" }).click();
  await page.getByText("All chapters are written.").waitFor({ timeout: 8000 });
  const sent = await page.evaluate(() => window.requests.filter((r) => r.action === "chat").map((r) => r.messages.at(-1)?.content || ""));
  check(sent.length === 2 && /Continue the task from where you stopped/.test(sent[1]), "Try now sends the continuation in the same chat");
  check(await page.getByText("Continued below.").isVisible(), "notice marks the task as continued");
  await page.screenshot({ path: out + "/continued.png" });
  await kept("Try now");
  const mine = page.locator(".message.user").filter({ hasText: "Write the full revision guide" }).first();
  await mine.hover();
  await mine.getByRole("button", { name: "Retry" }).click();
  await page.getByText("Written again.").waitFor({ timeout: 8000 });
  await kept("Retry");

  // BUG-188: /handoff in a temporary chat opens the next chat, which is temporary too: neither is ever saved.
  await page.keyboard.press("Control+Shift+N");
  await box.fill("A private question");
  await box.press("Enter");
  await page.getByText("Tell me more.").waitFor({ timeout: 8000 });
  await box.fill("/handoff do the third exercise");
  await box.press("Enter");
  await page.locator(".top-title", { hasText: /^Continued: / }).waitFor({ timeout: 8000 });
  await page.getByText("The brief: finish the third exercise.").waitFor();
  await saved(page);
  const stored = await page.evaluate(async () => JSON.stringify(await (await fetch("/api/local/state")).json()));
  check(/All chapters|Written again/.test(stored), "ordinary chats are saved");
  check(!/A private question|The brief: finish|Continued: /.test(stored), "a temporary chat and the one it continues in are not saved");
  check(!errors.length, "no page errors" + (errors.length ? ": " + errors.join("; ") : ""));
} finally {
  await fixture.close();
  await browser.close();
}
process.exit(failed ? 1 : 0);
