// A reply's quote chip scrolls back to the answer it quoted and marks the words; bookmarked messages are listed in the
// chat's top-right corner and jump back. Browser fixture (src/App.tsx with a scripted bridge).
// Usage: node scripts/verify/quote-bookmarks.mjs [screenshot.png]
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { openFixture } from "./local-power-fixture.mjs";

const now = Date.now(), min = 60e3;
const long = "In a plane wave the fields oscillate together.\n\n" + Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of a long answer about waves.`).join("\n\n");
const said = (id, role, content, at, extra = {}) => ({ id, role, content, at, ...extra });
const extraChats = [{ id: "c-waves", title: "Plane waves", titled: true, renamed: true, spaceId: "bio", updated: now, messages: [
  said("w1", "user", "Explain plane waves", now - 9 * min),
  said("w2", "assistant", long, now - 9 * min),
  said("w3", "user", "More", now - 8 * min),
  said("w4", "assistant", "Second answer.", now - 8 * min),
  said("w5", "user", "wasnt it cos", now - 7 * min, { pointers: [{ file: "reply", text: "fields oscillate together", messageId: "w2" }] }),
  said("w6", "assistant", "Third answer.\n\n" + Array.from({ length: 30 }, (_, i) => `More ${i + 1}.`).join("\n\n"), now - 7 * min),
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
  assert.ok(await first.evaluate((e) => e.classList.contains("message-flash")), "quoted answer glows");
  const box = await first.locator("p", { hasText: "fields oscillate" }).boundingBox();
  assert.ok(box.y > 0 && box.y < 820, "quoted words are on screen");
  assert.ok(await page.evaluate(() => CSS.highlights?.has("clem-quote")), "quoted words are marked");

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
  assert.equal(errors.length, 0, String(errors));
  console.log("quote-bookmarks: ok");
} finally { await close(); await browser.close(); }
