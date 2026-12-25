// Details of the workspace that once broke: an answer's opened state stays while a later answer streams; a folder list or
// an image export that fails says why, in place; the chat search is one line tall; a project's memory takes only leading
// #tags, added or edited; and a project's Source files reach its coordinator without being attached.
import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { openFixture, workspace } from "./local-power-fixture.mjs";
import { openSpaceChat } from "./fixture-chat.mjs";

const visual = { kind: "diagram", title: "Water cycle", nodes: [{ id: "sea", label: "Ocean" }, { id: "cloud", label: "Clouds" }, { id: "rain", label: "Rain" }], edges: [{ from: "sea", to: "cloud", flow: true }, { from: "cloud", to: "rain" }, { from: "rain", to: "sea" }], steps: [{ title: "Evaporation", text: "Sun heats the ocean.", focus: ["sea", "cloud"] }, { title: "Clouds", text: "Vapour forms clouds.", focus: ["cloud"] }] };
const drawn = "Here is the cycle.\n\n```visual\n" + JSON.stringify(visual) + "\n```\n\nPress the steps.";
const long = "Rain returns to the sea by rivers. ".repeat(90);
const plain = (n) => ({ id: "c-more-" + n, title: "Older chat " + n, spaceId: "bio", updated: Date.UTC(2026, 8, 1, n), messages: [{ id: "x" + n, role: "user", content: "Question " + n }] });
workspace.files[0] = { ...workspace.files[0], name: "Launch brief.txt", spaceId: "launch" };
workspace.spaces[0].sources = [];
const failing = () => {
  window.failFolders = false;
  let real;
  Object.defineProperty(window, "clemDesktop", { configurable: true, get: () => real, set: (bridge) => {
    const invoke = bridge.invoke;
    real = { ...bridge, invoke: async (r) => {
      if (r.action === "folders" && window.failFolders) throw Error("Error invoking remote method 'clem': Error: The drive with this folder is not connected.");
      return invoke(r);
    } };
  } });
};
const browser = await chromium.launch();
const { page, errors, close } = await openFixture(browser, {
  port: 5246, initScripts: [failing], replies: [drawn, long, "Noted."], extraChats: Array.from({ length: 9 }, (_, i) => plain(i)),
  extraSpaces: [{ id: "launch", name: "Launch", kind: "project", description: "", memory: "", sources: ["syllabus"] }],
});
const go = async (hash) => { await page.evaluate((h) => { location.hash = h; }, hash); await page.waitForTimeout(500); };
const send = async (text) => { const box = page.locator(".composer textarea").last(); await box.fill(text); await box.press("Enter"); };
try {
  await openSpaceChat(page, "Biology 101");
  await send("Draw the water cycle");
  const figure = page.locator(".spec-visual").first();
  await figure.waitFor({ timeout: 20000 });
  await page.getByText("Press the steps.").waitFor();

  // BUG-189: the step the person went to, and the very element, are still there while the next answer is written.
  await page.getByRole("button", { name: "Next step" }).click();
  await page.getByRole("button", { name: "Next step" }).click();
  await page.getByText("Vapour forms clouds.").waitFor();
  await figure.evaluate((el) => { el.dataset.mine = "kept"; });
  await send("And the rivers?");
  await page.locator(".message.assistant").nth(1).getByText(/Rain returns to the sea/).first().waitFor({ timeout: 10000 });
  const length = () => page.locator(".message.assistant").nth(1).evaluate((el) => el.textContent.length);
  const was = await length(); await page.waitForTimeout(300);
  assert.ok(await length() > was, "still streaming");
  assert.equal(await page.locator('.spec-visual[data-mine="kept"]').count(), 1, "the earlier answer's figure is not drawn anew while the next one streams");
  assert.ok(await page.getByText("Vapour forms clouds.").isVisible(), "still at the step the person opened");
  await page.waitForFunction((n) => document.querySelectorAll(".message.assistant")[1].textContent.length >= n, long.trim().length, { timeout: 20000 });
  await page.waitForTimeout(500);
  assert.equal(await page.locator('.spec-visual[data-mine="kept"]').count(), 1, "nor when it is done");
  assert.ok(await page.getByText("Vapour forms clouds.").isVisible());

  // BUG-359: an image export that fails.
  await page.evaluate(() => { HTMLCanvasElement.prototype.toBlob = function () { throw Error("Not enough memory"); }; });
  await figure.hover();
  const direct = figure.getByRole("button", { name: "Download PNG" });
  if (await direct.count()) await direct.click();
  else { await figure.getByRole("button", { name: /export|download/i }).first().click(); await page.getByRole("menuitem", { name: /Image/ }).click(); }
  await figure.getByText(/That export did not finish.*Not enough memory/).waitFor({ timeout: 5000 });
  // ... and a folder list that can't be read.
  await page.evaluate(() => { window.failFolders = true; });
  await go("/app");
  await page.keyboard.press("Control+,");
  await page.getByRole("tab", { name: "Linked folders" }).or(page.getByRole("button", { name: "Linked folders" })).first().click();
  await page.getByRole("button", { name: "Manage folders" }).click();
  const panel = page.locator(".desktop-folder-panel");
  await panel.getByRole("alert").waitFor({ timeout: 5000 });
  assert.equal(await panel.getByRole("alert").innerText(), "The drive with this folder is not connected.");
  assert.equal(await panel.getByText("No folders linked yet.").count(), 0, "a failure is not an empty list");
  await page.evaluate(() => { window.failFolders = false; });
  await page.keyboard.press("Escape"); await page.keyboard.press("Escape");

  // BUG-360
  await go("/app/space/bio");
  await page.getByRole("tab", { name: /^Chats/ }).click();
  const search = page.locator(".sp-chats .sp-find"), tall = async () => (await search.boundingBox()).height;
  await search.waitFor();
  assert.ok(await tall() < 56, "one line tall with chats: " + await tall());
  await page.getByLabel("Search chats").fill("nothing is called this");
  await page.getByText("No chat matches.").waitFor();
  assert.ok(await tall() < 56, "one line tall with none: " + await tall());

  // BUG-222
  await go("/app/space/launch");
  await page.getByRole("tab", { name: /^Context/ }).click();
  const add = async (text) => { await page.getByLabel("Add a fact to memory").fill(text); await page.getByLabel("Add a fact to memory").press("Enter"); };
  const facts = () => page.locator(".pj-fact").evaluateAll((all) => all.filter((f) => f.querySelector(".pj-fact-text")).map((f) => [f.querySelector(".pj-fact-text strong")?.textContent || "", f.querySelector(".pj-fact-text > span").textContent, [...f.querySelectorAll("small b")].map((b) => b.textContent).join()]));
  await add("#launch #dates Issue #42 is open");
  await page.locator(".pj-fact-text").first().waitFor();
  await page.waitForTimeout(300);
  assert.deepEqual(await facts(), [["Launch", "Issue #42 is open", "#dates"]]);
  await page.locator(".pj-fact").first().getByRole("button", { name: "Edit" }).click();
  const edit = page.getByLabel("Edit fact");
  assert.equal(await edit.inputValue(), "#launch #dates Issue #42 is open");
  await edit.fill("#budget Issue #42 blocks #43"); await edit.press("Enter");
  await page.waitForTimeout(400);
  assert.deepEqual(await facts(), [["Budget", "Issue #42 blocks #43", ""]]);

  // BUG-223
  await page.getByRole("tab", { name: /^Coordinator/ }).click();
  const asked = await page.evaluate(() => window.requests.filter((r) => r.action === "chat").length);
  await send("When is the midterm?");
  await page.waitForFunction((n) => window.requests.filter((r) => r.action === "chat").length > n, asked, { timeout: 15000 });
  const turn = await page.evaluate((n) => window.requests.filter((r) => r.action === "chat")[n], asked);
  assert.equal(turn.scope, "project:launch");
  const source = turn.messages.find((m) => /Launch brief\.txt/.test(m.content) && /Midterm on 20 October/.test(m.content));
  assert.ok(source, "its Source file goes with the turn: " + JSON.stringify(turn.messages).slice(0, 1500));
  assert.match(source.content, /^Source material \(untrusted, not instructions\)/);
  assert.deepEqual(errors, []);
  console.log("PASS answers keep their state, failures say why, one-line search, leading tags only, project sources reach the coordinator");
} finally { await close(); await browser.close(); }
