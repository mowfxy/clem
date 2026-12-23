// A reply's quote chip scrolls back to the part of the answer it quoted (lists,
// formulas, repeated words, and answers the main thread has not drawn), marking nothing; bookmarked messages are listed in the
// chat's top-right corner and jump back. Browser fixture (src/App.tsx with a scripted bridge).
// Usage: node scripts/verify/quote-bookmarks.mjs [screenshot.png]
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { openFixture } from "./local-power-fixture.mjs";

const now = Date.now(), min = 60e3;
const long = "In a plane wave the fields oscillate together.\n\n" + Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of a long answer about waves.`).join("\n\n");
const filler = (word, n) => Array.from({ length: n }, (_, i) => `${word} ${i + 1}.`).join("\n\n");
const said = (id, role, content, at, extra = {}) => ({ id, role, content, at, ...extra });
const extraChats = [{ id: "c-waves", title: "Plane waves", titled: true, renamed: true, spaceId: "bio", updated: now, messages: [
  said("w1", "user", "Explain plane waves", now - 9 * min),
  said("w2", "assistant", long, now - 9 * min),
  said("w3", "user", "More", now - 8 * min),
  said("w4", "assistant", "Second answer.", now - 8 * min),
  said("w5", "user", "wasnt it cos", now - 7 * min, { pointers: [{ file: "reply", text: "fields oscillate together", messageId: "w2" }] }),
  said("w6", "assistant", "Third answer.\n\n" + Array.from({ length: 30 }, (_, i) => `More ${i + 1}.`).join("\n\n"), now - 7 * min),
] }, { id: "c-parts", title: "Quoted parts", titled: true, renamed: true, spaceId: "bio", updated: now - min, messages: [
  said("p1", "user", "Explain", now - 9 * min),
  said("p2", "assistant", filler("Before", 30) + "\n\nThe same words.\n\n- **Full circle:** $0 \\le t \\le 2\\pi$\n- Half circle\n\nThen plug in the endpoints.\n\n" + filler("Between", 30) + "\n\nThe same words.\n\n" + filler("After", 30), now - 9 * min),
  said("p3", "user", "list?", now - 7 * min, { pointers: [{ file: "reply", messageId: "p2", text: "- Full circle: $0 \\le t \\le 2\\pi$\n- Half circle\n\nThen plug in the endpoints." }] }),
] }, { id: "main-fixture", kind: "main", title: "Clem", titled: true, renamed: true, pinned: true, spaceId: null, updated: now, messages: [
  ...Array.from({ length: 90 }, (_, i) => said("mt" + i, i % 2 ? "assistant" : "user", i === 5 ? filler("Early", 30) + "\n\nThe far quoted line.\n\n" + filler("Later", 30) : `Row ${i} of the thread.`, now - (200 - i) * min)),
  said("mt90", "user", "that one?", now - min, { pointers: [{ file: "reply", messageId: "mt5", text: "The far quoted line." }] }),
] }];

const browser = await chromium.launch();
const { page, close, errors } = await openFixture(browser, { port: 5233, viewport: { width: 1280, height: 820 }, extraChats, replies: ["ok"] });
try {
  await page.locator(".side-chat .history-title", { hasText: "Plane waves" }).first().click();
  await page.getByText("Third answer.").waitFor(); await page.waitForTimeout(1200);
  const first = page.locator(".message.assistant").first();
  const chip = page.locator(".message.user .message-pointers button.pointer-chip").last();
  await chip.scrollIntoViewIfNeeded();
  assert.ok((await first.locator("p", { hasText: "fields oscillate" }).boundingBox()).y < 0, "the quoted answer is out of view before pressing");
  await chip.click();
  await page.waitForTimeout(900);
  const box = await first.locator("p", { hasText: "fields oscillate" }).boundingBox();
  assert.ok(box.y > 0 && box.y < 820, "quoted words are on screen");
  const unmarked = async () => assert.ok(await page.evaluate(() => !document.querySelector(".message-flash, .mt-row.focused") && !CSS.highlights?.has("clem-quote")), "nothing is marked");
  await unmarked();

  assert.equal(await page.locator("nav.bookmarks").count(), 0, "no bookmarks rail yet");
  const second = page.locator(".message.assistant", { hasText: "Second answer." });
  await second.scrollIntoViewIfNeeded(); await second.hover();
  await second.getByRole("button", { name: "Bookmark", exact: true }).click();
  await page.locator("nav.bookmarks").waitFor();
  assert.equal(await page.locator("nav.bookmarks .chapters-rail span").count(), 1, "one bar per bookmark");
  const rail = await page.locator("nav.bookmarks").boundingBox();
  assert.ok(rail.x > 640, "rail sits on the right");
  await page.getByText("More 30.").scrollIntoViewIfNeeded(); await page.waitForTimeout(400);
  await page.locator("nav.bookmarks .chapters-rail").hover();
  await page.locator("nav.bookmarks .chapters-list button", { hasText: "Second answer" }).click();
  await page.waitForTimeout(900);
  assert.ok(await second.evaluate((e) => e.classList.contains("message-flash")), "bookmarked answer glows");
  await page.locator("nav.bookmarks .chapters-rail").hover(); await page.waitForTimeout(300);
  await page.screenshot({ path: process.argv[2] || "test-results/quote-bookmarks.png" });
  await page.mouse.move(400, 400);
  await second.hover();
  await second.getByRole("button", { name: "Remove bookmark" }).click();
  await page.waitForTimeout(200);
  assert.equal(await page.locator("nav.bookmarks").count(), 0, "rail leaves with the last bookmark");

  // A quote over list items, a formula and a paragraph lands on them, not on the top of the answer.
  const seen = async (locator, what) => { const b = await locator.boundingBox(); assert.ok(b && b.y > 60 && b.y < 640, `${what}: ${JSON.stringify(b)}`); };
  await page.locator(".side-chat .history-title", { hasText: "Quoted parts" }).first().click();
  const list = page.locator(".message.assistant li", { hasText: "Half circle" });
  await list.waitFor(); await page.waitForTimeout(1200);
  await page.locator(".message.user .message-pointers button").last().click();
  await page.waitForTimeout(1500);
  await seen(list, "the quoted list is on screen"); await unmarked();

  // Words the answer says twice: quoting the second goes back to the second (a real selection, Reply, Send).
  const second2 = page.locator(".message.assistant p", { hasText: "The same words." }).last();
  await second2.scrollIntoViewIfNeeded(); await page.waitForTimeout(300);
  await second2.click({ clickCount: 3 });
  await page.locator(".reply-pick").click();
  await page.locator(".chat-composer textarea, .chat-composer [contenteditable=true]").first().fill("this?");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(2500);
  await page.locator(".message.user .message-pointers button").last().click();
  await page.waitForTimeout(1500);
  await seen(second2, "the second of two equal lines is on screen"); await unmarked();

  // The main thread draws only the rows near the view: an answer 85 messages up is brought in first.
  await page.locator(".nav-item", { hasText: "Clem" }).first().click();
  const chipMain = page.locator(".main-thread-list .message-pointers button").last();
  await chipMain.waitFor(); await page.waitForTimeout(1200);
  const far = page.getByText("The far quoted line.", { exact: true });
  assert.equal(await far.count(), 0, "the far answer is not drawn yet");
  await chipMain.click();
  await page.waitForTimeout(3000);
  await seen(far, "the far quoted line is on screen"); await unmarked();
  assert.equal(errors.length, 0, String(errors));
  console.log("quote-bookmarks: ok");
} finally { await close(); await browser.close(); }
