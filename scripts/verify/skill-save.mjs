// /skill in a chat: one command, no form, the skill the AI wrote is saved and listed in Settings → Skills.
// The AI's reply is scripted; the window's own editor (core/workspace-edit.ts edit.skill) does the saving.
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
import { openFixture } from "./local-power-fixture.mjs";
import { openMainThread } from "./fixture-chat.mjs";

const out = process.argv[2] || "test-results/skill-save";
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const args = { action: "edit.skill", name: "Grade essays", description: "When I send an essay", steps: ["Read it against the rubric", "Quote the three weakest passages", "Give a mark and one next step"] };
const { page, errors, close } = await openFixture(browser, { port: 5261, replies: [{ op: "edit", args, say: "Saved Grade essays." }] });
page.setDefaultTimeout(10_000);
let failed = false;
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) failed = true; };
try {
  await openMainThread(page);
  const box = page.locator(".composer textarea");
  await box.click(); await box.pressSequentially("/skill");
  await page.waitForTimeout(300);
  await page.screenshot({ path: out + "/menu.png" });
  check(!(await page.getByText("Skill creator").count()), "no second skill command");
  await box.pressSequentially(" grade my essays"); await page.keyboard.press("Enter");
  await page.getByText("Saved Grade essays.").first().waitFor({ timeout: 15000 });
  check(!(await page.locator("[role=dialog]").count()), "no form opens");
  const sent = await page.evaluate(() => JSON.stringify(window.requests.filter((r) => r.action === "chat")));
  check(sent.includes("save it now with edit.skill"), "the AI is told to save it itself");
  check(!sent.includes("cannot save, change or delete a skill"), "and no longer told it can't");
  const result = await page.evaluate(() => JSON.stringify(window.toolResults));
  check(/Saved the skill Grade essays \(3 steps\)/.test(result), "the result says what was saved: " + result);
  await page.screenshot({ path: out + "/chat.png" });
  await page.evaluate(() => { location.hash = "/app/skills"; });
  await page.locator(".st-skill", { hasText: "Grade essays" }).waitFor({ timeout: 8000 });
  check((await page.locator(".st-skill", { hasText: "Grade essays" }).textContent()).includes("3 steps"), "it is in Settings → Skills");
  await page.screenshot({ path: out + "/settings.png" });
  // New skill, from the main thread and from Home: the main thread, /skill in its box, the caret ready.
  await page.keyboard.press("Escape"); await page.locator(".st-dialog").waitFor({ state: "hidden" });
  for (const from of ["main thread", "Home"]) {
    await page.evaluate(() => { location.hash = "/app"; });
    if (from === "Home") { await page.locator(".nav-item", { hasText: "Home" }).first().click(); await page.locator(".study-home").waitFor(); }
    else { await openMainThread(page); await box.fill(""); }
    await page.evaluate(() => { location.hash = "/app/skills"; });
    await page.getByRole("button", { name: "New skill" }).click();
    await page.locator(".chat-view.main-thread").waitFor({ timeout: 5000 }); await page.waitForTimeout(400);
    check(await box.inputValue() === "/skill " && !(await page.locator(".study-home").count()), `New skill from ${from} opens the main thread with /skill ready: ` + JSON.stringify(await box.inputValue()));
    await page.keyboard.type("x"); check(await box.inputValue() === "/skill x", "and the caret is in the box");
    if (from === "main thread") await page.screenshot({ path: out + "/new-skill.png" });
    await box.fill("");
  }
  check(!errors.length, "no page errors " + errors.join("; "));
} catch (e) { check(false, e.message); await page.screenshot({ path: out + "/failed.png" }); }
finally { await close(); await browser.close(); }
process.exit(failed ? 1 : 0);
