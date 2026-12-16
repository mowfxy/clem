// Tabs in the top bar (src/tabs): up to five, each with its own page, chat, scroll, unsent words and files; an answer
// streaming in one lands in its own chat while another is on screen; nothing is open twice; and no tab asks an AI.
// Usage: node scripts/verify/app-tabs.mjs [out-dir]
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import { openFixture } from "./local-power-fixture.mjs";

const out = process.argv[2] || process.env.CLEM_SHOTS || "test-results/app-tabs";
await mkdir(out, { recursive: true });
const turns = (word) => Array.from({ length: 12 }, (_, i) => [
  { id: word + "u" + i, role: "user", content: `${word} question ${i}?` },
  { id: word + "a" + i, role: "assistant", content: (`${word} answer ${i}. `).repeat(60) },
]).flat();
const now = Date.now();
const LONG = "How the sodium potassium pump keeps a resting potential, in far more words than a tab has room for";
const reply = "First streamed answer. " + "Mitochondria make ATP. ".repeat(160) + "THE-END-ONE";
const browser = await chromium.launch();
const { page, close, errors } = await openFixture(browser, {
  port: 5193, replies: [reply, "Second answer. THE-END-TWO"],
  extraChats: [
    { id: "c-a", title: "Alpha chat", spaceId: "bio", updated: now, messages: turns("alpha") },
    { id: "c-b", title: "Beta chat", spaceId: "bio", updated: now - 1, messages: turns("beta") },
    { id: "c-long", title: LONG, spaceId: "bio", updated: now - 2, messages: turns("gamma") },
  ],
  extraSpaces: [{ id: "proj", name: "Robot arm", kind: "project", description: "", memory: "", sources: [], folders: [] }],
});
const tab = (name) => page.locator(".tabs .tab").filter({ has: page.locator(".tab-name", { hasText: name }) });
const names = () => page.locator(".tabs .tab-name").allTextContents();
const on = () => page.locator(".tabs .tab.on .tab-name").textContent();
const count = () => page.locator(".tab-count > span").first().textContent();
const row = (name) => page.locator(".sidebar-history .history-item").filter({ has: page.locator(".history-title", { hasText: name }) });
const box = page.locator('.chat-view').getByLabel("Your message");
const settle = (ms = 350) => page.waitForTimeout(ms);
const top = () => page.evaluate(() => document.querySelector(".workspace").scrollTop);
const asked = () => page.evaluate(() => window.requests.filter((r) => ["chat", "prepare"].includes(r.action)).length);
const step = (what) => console.log("ok   " + what);
try {
  assert.deepEqual(await names(), ["Home"]);
  assert.equal(await count(), "1/5");
  await page.screenshot({ path: join(out, "one-tab.png") });

  // Two chats in two tabs: scroll, unsent words and files each stay with their own.
  await row("Alpha chat").click(); await settle();
  assert.deepEqual(await names(), ["Alpha chat"], "the tab on screen follows");
  await page.mouse.move(850, 400); await page.mouse.wheel(0, -1500); await settle(500);
  const alphaTop = await top();
  await box.fill("half a thought for alpha");
  await page.evaluate(() => { const d = new DataTransfer(); d.items.add(new File(["alpha notes"], "alpha notes.txt", { type: "text/plain" })); window.dispatchEvent(new ClipboardEvent("paste", { clipboardData: d })); });
  await page.locator(".composer").getByText("alpha notes.txt").first().waitFor();
  const before = await asked();
  await page.locator(".tab-new").click(); await settle();
  assert.deepEqual(await names(), ["Alpha chat", "Home"]);
  assert.equal(await count(), "2/5");
  assert.equal(await top(), 0, "a new tab starts at its top");
  await row("Beta chat").click(); await settle();
  assert.deepEqual(await names(), ["Alpha chat", "Beta chat"]);
  assert.equal(await box.inputValue(), "");
  assert.equal(await page.locator(".composer").getByText("alpha notes.txt").count(), 0, "a file never shows on another tab's box");
  await box.fill("and one for beta");
  await tab("Alpha chat").locator(".tab-open").click(); await settle();
  assert.equal(await box.inputValue(), "half a thought for alpha");
  await page.locator(".composer").getByText("alpha notes.txt").first().waitFor({ timeout: 2000 });
  assert.ok(Math.abs(await top() - alphaTop) < 40, `scroll kept: ${alphaTop} then ${await top()}`);
  await page.keyboard.press("Control+Tab"); await settle();
  assert.equal(await box.inputValue(), "and one for beta");
  step("two chats keep their own scroll, words and files");

  // A chat already open is gone to.
  await row("Alpha chat").click(); await settle();
  assert.equal(await on(), "Alpha chat");
  assert.deepEqual(await names(), ["Alpha chat", "Beta chat"]);
  step("a chat open in a tab is never opened twice");

  // Pages: GUC, a project with words in its own box, Files with a search.
  await page.keyboard.press("Control+t"); await settle();
  await page.evaluate(() => { location.hash = "/app/space/proj"; }); await settle(900);
  const projectBox = page.locator(".pj-composer textarea").first();
  await projectBox.fill("unsent in the project");
  await page.keyboard.press("Control+t"); await settle();
  await page.evaluate(() => { location.hash = "/app/guc"; }); await settle(900);
  assert.deepEqual(await names(), ["Alpha chat", "Beta chat", "Robot arm", "GUC"]);
  assert.equal(await projectBox.isVisible(), false);
  await page.keyboard.press("Control+t"); await settle();
  assert.equal(await count(), "5/5");
  assert.equal(await page.locator(".tab-new").getAttribute("aria-disabled"), "true");
  const widths = await page.locator(".tabs .tab").evaluateAll((all) => all.map((t) => t.getBoundingClientRect().width));
  assert.ok(Math.min(...widths) > 110, "five names can be read in an ordinary window: " + widths);
  await page.screenshot({ path: join(out, "five-tabs.png") });
  await page.locator(".tab-new").click({ force: true }); await settle();
  assert.equal((await names()).length, 5);
  await page.keyboard.press("Control+t");
  await page.getByText("5 tabs are open. Close one to open another.").waitFor();
  step("five is the most, and it says so");
  await tab("Robot arm").locator(".tab-open").click(); await settle();
  assert.equal(await projectBox.inputValue(), "unsent in the project");
  step("a page keeps what was typed in it");

  // New chats keep their own words too.
  await tab("Robot arm").locator(".tab-close").click(); await settle();
  await page.evaluate(() => { location.hash = "/app"; }); await settle();
  assert.equal(await asked(), before, "opening, switching and closing tabs asked no AI");
  step("no AI request or preparation from tabs");

  // An answer streams in one tab while another is on screen, and the other sends its own.
  await tab("Beta chat").locator(".tab-open").click(); await settle();
  await box.fill("stream this one"); await box.press("Enter"); await settle(900);
  await tab("Alpha chat").locator(".tab-open").click(); await settle();
  assert.equal(await tab("Beta chat").evaluate((el) => el.classList.contains("is-working")), true);
  await page.screenshot({ path: join(out, "answering-elsewhere.png") });
  assert.equal(await page.getByText("First streamed answer.").count(), 0);
  await box.press("Enter");
  await page.getByText("THE-END-TWO").waitFor({ timeout: 15000 });
  assert.equal(await page.getByText("THE-END-ONE").count(), 0, "answers never mix");
  await page.waitForFunction(() => [...document.querySelectorAll(".tabs .tab")].some((t) => t.classList.contains("is-unseen") && /Beta/.test(t.textContent)), null, { timeout: 20000 });
  await tab("Beta chat").locator(".tab-open").click(); await settle();
  assert.equal(await page.getByText("THE-END-ONE").count(), 1);
  assert.equal(await page.getByText("THE-END-TWO").count(), 0);
  assert.equal(await page.locator(".tabs .is-unseen").count(), 0);
  step("answers carry on and land in their own chats");

  // Rename and delete show in the tabs.
  await row("Alpha chat").dblclick();
  await page.getByLabel("New name for Alpha chat").fill("Renamed chat");
  await page.keyboard.press("Enter"); await settle();
  assert.ok((await names()).includes("Renamed chat"));
  await tab("GUC").locator(".tab-open").click().catch(() => {}); await settle();
  await page.getByRole("button", { name: "Chat options for Renamed chat" }).click({ force: true });
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Delete conversation" }).click(); await settle(500);
  assert.ok(!(await names()).includes("Renamed chat"), "a deleted chat's tab closes");
  step("renames and deletions show in the tabs");

  // A chat from its menu in a new tab; long titles and a narrow window.
  await page.getByRole("button", { name: "Chat options for " + LONG }).click({ force: true });
  await page.getByRole("menuitem", { name: "Open in new tab" }).click(); await settle();
  await page.evaluate(() => document.activeElement?.blur());
  while ((await names()).length < 5) { await page.keyboard.press("Control+t"); await settle(); }
  await tab("How the sodium").locator(".tab-open").click(); await settle();
  for (const width of [1440, 1000, 800, 700]) {
    await page.setViewportSize({ width, height: 700 }); await settle(500);
    const fit = await page.evaluate(() => {
      const bar = document.querySelector(".workspace-top").getBoundingClientRect(), r = (s) => document.querySelector(s).getBoundingClientRect();
      const tabs = [...document.querySelectorAll(".tabs .tab")].map((t) => t.getBoundingClientRect()), count = r(".tab-count");
      const drag = getComputedStyle(document.querySelector(".workspace-top")).getPropertyValue("app-region") || getComputedStyle(document.querySelector(".workspace-top")).webkitAppRegion;
      return { bar: [bar.left, bar.right], last: count.right, min: Math.min(...tabs.map((t) => t.width)), overlap: tabs.some((t, i) => i && t.left < tabs[i - 1].right - 0.5), window: innerWidth, drag, onWidth: r(".tab.on").width };
    });
    assert.ok(fit.last <= fit.bar[1] + 0.5 && fit.window - fit.bar[1] >= 150, `at ${width} the tabs stay clear of the window buttons: ${JSON.stringify(fit)}`);
    assert.ok(!fit.overlap && fit.min >= 29 && fit.onWidth >= 70, `at ${width}: ${JSON.stringify(fit)}`);
    await page.screenshot({ path: join(out, `width-${width}.png`) });
  }
  step("long titles and narrow windows hold up");
  await page.setViewportSize({ width: 1440, height: 900 });

  // Closing every tab leaves Home.
  for (let i = 0; i < 5; i++) { await page.keyboard.press("Control+w"); await settle(250); }
  assert.deepEqual(await names(), ["Home"]);
  assert.equal(await page.locator(".greeting-row").isVisible(), true);
  step("closing the last tab leaves Home");

  // Two new chats in a subject, words in each.
  await page.getByRole("button", { name: /New chat in Biology/ }).first().click({ force: true }); await settle();
  await box.fill("first new chat");
  await page.keyboard.press("Control+t"); await settle();
  await page.getByRole("button", { name: /New chat in Biology/ }).first().click({ force: true }); await settle();
  assert.equal(await box.inputValue(), "", "a second new chat starts clean");
  await box.fill("second new chat");
  await page.keyboard.press("Control+Tab"); await settle();
  assert.equal(await box.inputValue(), "first new chat");
  await page.keyboard.press("Control+Tab"); await settle();
  assert.equal(await box.inputValue(), "second new chat");
  step("two new chats keep their own words");
  assert.deepEqual(errors, []);
  console.log("Tab checks passed.");
} catch (e) { await page.screenshot({ path: join(out, "failed.png") }); console.log("tabs:", await names(), "errors:", errors); throw e; } finally {
  await close();
  await browser.close();
}
