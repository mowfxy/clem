// A reply's quote chip scrolls back to the answer it quoted; bookmarked messages are listed top-right and jump back.
// node scripts/verify/quote-bookmarks.mjs
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { openFixture } from "./local-power-fixture.mjs";

const long = "In a plane wave the fields oscillate together.\n\n" + Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of a long answer about waves.`).join("\n\n");
const browser = await chromium.launch();
const { page, close, errors } = await openFixture(browser, { replies: [long, "Second answer.", "Third answer."] });
const send = async (t) => { await page.getByLabel("Your message").fill(t); await page.getByLabel("Your message").press("Enter"); };
try {
  await send("Explain plane waves");
  await page.getByText("Line 40 of a long answer").waitFor();
  await send("More");
  await page.getByText("Second answer.").waitFor(); await page.waitForTimeout(400);

  // Quote from the first answer, then reply.
  const para = page.locator(".message.assistant .message-text p", { hasText: "fields oscillate together" }).first();
  await para.scrollIntoViewIfNeeded();
  await para.selectText();
  await page.mouse.up();
  await page.locator(".reply-pick").click();
  await send("wasnt it cos");
  await page.getByText("Third answer.").waitFor(); await page.waitForTimeout(400);
  const chip = page.locator(".message.user .message-pointers button.pointer-chip").last();
  await chip.waitFor();
  const first = page.locator(".message.assistant").first();
  assert.ok((await first.boundingBox()).y < 0, "the quoted answer is scrolled out of view before pressing");
  await chip.click();
  await page.waitForTimeout(900);
  assert.ok(await first.evaluate((e) => e.classList.contains("message-flash")), "quoted answer glows");
  const box = await first.locator("p", { hasText: "fields oscillate" }).boundingBox();
  assert.ok(box.y > 0 && box.y < (page.viewportSize()?.height ?? 800), "quoted words are on screen");
  assert.ok(await page.evaluate(() => CSS.highlights?.has("clem-quote")), "quoted words are marked");

  // Bookmark the second answer.
  assert.equal(await page.locator("nav.bookmarks").count(), 0, "no bookmarks rail yet");
  const second = page.locator(".message.assistant", { hasText: "Second answer." });
  await second.hover();
  await second.getByRole("button", { name: "Bookmark" }).click();
  await page.locator("nav.bookmarks").waitFor();
  assert.equal(await page.locator("nav.bookmarks .chapters-rail span").count(), 1, "one bar per bookmark");
  const rail = await page.locator("nav.bookmarks").boundingBox(), vw = page.viewportSize()?.width ?? 1280;
  assert.ok(rail.x > vw / 2, "rail sits on the right");
  await page.locator(".message.assistant").first().scrollIntoViewIfNeeded();
  await page.locator("nav.bookmarks .chapters-rail").click();
  await page.locator("nav.bookmarks .chapters-list button", { hasText: "Second answer" }).click();
  await page.waitForTimeout(900);
  assert.ok(await second.evaluate((e) => e.classList.contains("message-flash")), "bookmarked answer glows");
  await page.screenshot({ path: process.env.SHOT || "test-results/quote-bookmarks.png" });
  await second.hover();
  await second.getByRole("button", { name: "Remove bookmark" }).click();
  await page.waitForTimeout(200);
  assert.equal(await page.locator("nav.bookmarks").count(), 0, "rail leaves with the last bookmark");
  assert.equal(errors.length, 0, String(errors));
  console.log("quote-bookmarks: ok");
} finally { await close(); await browser.close(); }
