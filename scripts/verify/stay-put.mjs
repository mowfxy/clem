// Clem never moves the person: a task continued after its limit, and a message sent before opening another chat, both run
// in their own chat while the window stays where it is. Also: the mark keeps still and one size, a long Files page draws
// a screenful at a time, and a problem notice stays long enough to be read.
// node scripts/verify/stay-put.mjs [screenshot folder]
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { openFixture, workspace } from "./local-power-fixture.mjs";

const out = process.argv[2] || "test-results/stay-put";
await mkdir(out, { recursive: true });
const now = Date.now();
const long = "A long answer about membranes. ".repeat(60);
const limited = { id: "c-limit", title: "Revision guide", spaceId: "bio", updated: now - 3600_000, messages: [{ id: "l1", role: "user", content: "Write the guide" }, { id: "l2", role: "assistant", content: "I'll start with the outline.", failed: true, limit: { at: now - 3 * 3600_000, resetsAt: now - 3600_000, auto: true } }] };
const files = Array.from({ length: 400 }, (_, i) => ({ id: "many-" + i, name: `Lecture ${i}.txt`, size: 10, type: "text/plain", created: now - i * 3600_000, spaceId: "bio" }));
const browser = await chromium.launch();
const { page, close, errors } = await openFixture(browser, { extraChats: [limited], replies: ["All chapters are written.", long, "Second answer."] });
const chats = () => page.evaluate(() => window.requests.filter((r) => r.action === "chat").length);
const openChat = (title) => page.locator("aside, nav").getByText(title, { exact: true }).first().click();
const box = page.locator(".composer textarea").first();
try {
  // 1. The limit has reset: the task goes on by itself, and Home stays on screen.
  await page.waitForFunction(() => window.requests.some((r) => r.action === "chat"), undefined, { timeout: 15000 });
  await page.waitForTimeout(2500);
  assert.ok(await page.locator(".greeting-row").isVisible(), "Home stays on screen");
  assert.equal(await chats(), 1);
  await openChat("Revision guide");
  await page.getByText("All chapters are written.").waitFor();
  console.log("ok   a task continued after its limit runs where it is");

  // 2. A message sent while Clem answers, then another chat opened: it goes where it was written.
  await openChat("Osmosis lab write-up");
  await box.fill("Tell me about membranes"); await box.press("Enter");
  await page.locator(".message-mark svg").last().waitFor();
  const mark = () => page.locator(".message-mark").last().evaluate((e) => ({ width: e.querySelector("svg").getBoundingClientRect().width, moves: e.getAnimations().length }));
  const thinking = await mark();
  await page.getByText("A long answer about membranes.").first().waitFor();
  await box.fill("And shorter please");
  await page.evaluate(() => { const b = document.querySelector(".composer textarea"); b.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); [...document.querySelectorAll("aside *, nav *")].filter((x) => x.textContent === "Krebs cycle in plain words").at(-1).click(); });
  await page.getByText("The Krebs cycle runs inside").waitFor();
  await box.fill("my own draft");
  await page.waitForTimeout(3500);
  assert.ok(await page.getByText("The Krebs cycle runs inside").isVisible(), "the chat they opened stays open");
  assert.equal(await box.inputValue(), "my own draft", "their draft is left alone");
  await page.screenshot({ path: out + "/stayed.png" });
  await openChat("Osmosis lab write-up");
  await page.getByText("Second answer.").waitFor();
  assert.equal(await page.locator(".message.user").filter({ hasText: "And shorter please" }).count(), 1, "sent once");
  assert.equal(await box.inputValue(), "", "the box it was written in keeps no copy");
  const done = await mark();
  assert.deepEqual([thinking.moves, done.moves], [0, 0], "the mark doesn't move");
  assert.equal(thinking.width, done.width, "the mark keeps its size");
  console.log("ok   a message goes to the chat it was written in; the mark keeps still");

  // 3. A problem is still there after a glance elsewhere, and announced by a region that was already on the page.
  assert.ok(await page.locator("[role=alert]").count() >= 1, "the region is there before any notice");
  const failing = (r) => r.request().method() === "PUT" ? r.fulfill({ status: 500, json: { error: "disk full" } }) : r.fallback();
  await page.route("**/api/local/state", failing);
  await box.fill("Are you there?"); await box.press("Enter");
  const notice = page.locator("[role=alert] .toast");
  await notice.waitFor(); await page.waitForTimeout(11_000);
  assert.ok(await notice.getByText(/could not be saved yet/).isVisible(), "a failed save is still said after 11 seconds");
  await page.screenshot({ path: out + "/notice.png" });
  await page.unroute("**/api/local/state", failing);
  await notice.waitFor({ state: "detached", timeout: 20_000 });
  console.log("ok   a failed save is said until one goes through, and is tried again by itself");
  assert.deepEqual(errors, []);
} finally { await close(); }

const many = await openFixture(browser, { port: 5199, extraState: { files: [...workspace.files, ...files] }, unfold: false });
try {
  await many.page.locator("aside, nav").getByText("Files", { exact: true }).first().click();
  const rows = many.page.locator(".fx-row, .fx-card");
  await rows.first().waitFor();
  const first = await rows.count();
  assert.ok(first <= 240, `a screenful, not all 400 (${first})`);
  for (let i = 0; i < 6; i++) { await rows.last().scrollIntoViewIfNeeded(); await many.page.waitForTimeout(250); }
  assert.ok(await rows.count() > first && await rows.count() >= 400, `the rest follow (${await rows.count()})`);
  assert.deepEqual(many.errors, []);
  console.log("ok   a long Files page draws as it is scrolled");
} finally { await many.close(); await browser.close(); }
console.log("stay-put: ok");
