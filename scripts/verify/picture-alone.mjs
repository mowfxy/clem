// Checks that a picture can be sent with no words, in the main thread, a chat and a project: Send opens up with nothing
// typed, the AI gets the picture and is told there were no words, and Retry and a reply after it still work.
//   node scripts/verify/picture-alone.mjs        (screenshots in test-results/picture-alone)
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { openFixture } from "./local-power-fixture.mjs";
import { openMainThread, openSpaceChat } from "./fixture-chat.mjs";

const out = "test-results/picture-alone"; mkdirSync(out, { recursive: true });
let bad = 0;
const check = (ok, what) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) bad++; };
const browser = await chromium.launch();
const space = { id: "proj", name: "Robot arm", kind: "project", description: "", memory: "", sources: [] };
const { page, errors, close } = await openFixture(browser, { port: 5206, viewport: { width: 1100, height: 760 }, extraSpaces: [space], replies: Array(12).fill("Step 2 has a sign error.") });
// Every picture differs: Clem knows a file it already has by its contents.
const png = async (name) => Buffer.from((await page.evaluate((name) => { const c = document.createElement("canvas"); c.width = 640; c.height = 360; const g = c.getContext("2d"); g.fillStyle = "#fffdf5"; g.fillRect(0, 0, 640, 360); g.fillStyle = "#223"; g.font = "34px Segoe Print, cursive"; g.fillText("2x + 6 = 14", 60, 100); g.fillText("2x = 20", 60, 170); g.fillText("x = 10", 60, 240); g.fillText(name, 60, 310); return c.toDataURL("image/png"); }, name)).split(",")[1], "base64");
page.setDefaultTimeout(8000);
const send = page.getByRole("button", { name: "Send message" }), box = page.getByLabel("Your message");
const chats = () => page.evaluate(() => window.requests.filter((r) => r.action === "chat" && !r.side).map((r) => ({ said: r.messages.filter((m) => m.role === "user").map((m) => m.content), images: (r.images || []).map((i) => i.name) })));
const all = () => page.evaluate(() => window.requests.filter((r) => r.action === "chat").length);
const attach = async (name) => { await page.locator('input[type="file"][multiple]').first().setInputFiles({ name, mimeType: "image/png", buffer: await png(name) }); await page.locator(".composer img").first().waitFor({ timeout: 6000 }); };
const answered = (n) => page.waitForFunction((n) => window.requests.filter((r) => r.action === "chat" && !r.side).length >= n, n, { timeout: 12000 });
const inPlace = async (where, name) => {
  const before = (await chats()).length;
  check(await send.isDisabled(), `${where}: nothing to send yet`);
  await attach(name);
  check(await send.isEnabled(), `${where}: Send opens up with only a picture`);
  await box.press("Enter"); await answered(before + 1);
  const r = (await chats()).at(-1);
  check(r.images.includes(name), `${where}: the AI gets the picture (${r.images})`);
  check(r.said.some((t) => t.includes("Sent with no words")), `${where}: and is told there were no words`);
  await page.getByText("Step 2 has a sign error.").last().waitFor(); await page.waitForTimeout(700);
  check(!(await page.locator(".messages").innerText()).includes("Sent with no words"), `${where}: which the thread never shows`);
  check(await page.locator(".message.user").last().evaluate((m) => !m.querySelector(".message-text") && !!m.querySelector("img,.file-slip,button")), `${where}: the picture stands alone, no empty bubble`);
  await page.screenshot({ path: `${out}/${where.replace(/\W+/g, "-")}.png` });
};
try {
  await openMainThread(page);
  await inPlace("main thread", "solving.png");
  await box.fill("and now?"); await box.press("Enter"); let n = (await chats()).length; await page.waitForTimeout(1500);
  check((await chats()).at(-1).said.join("\n").includes("solving.png"), "main thread: the next message still knows which picture came before");
  await openSpaceChat(page, "Biology 101");
  await inPlace("subject chat", "homework.png");
  const user = page.locator(".message.user").last(); await user.hover();
  check(await user.getByRole("button", { name: "Copy message" }).count() === 0, "no Copy where there are no words");
  n = (await chats()).length; await user.getByRole("button", { name: "Retry" }).click({ force: true }); await answered(n + 1);
  check((await chats()).at(-1).images.includes("homework.png"), "Retry sends the picture again");
  await page.waitForTimeout(1200);
  check(await page.locator(".message.user").count() === 1, "in place of the first");
  // While Clem is answering, a picture alone interrupts, as words do.
  await page.evaluate(() => { const was = window.clemDesktop.invoke; window.__slow = true; window.clemDesktop.invoke = (r) => { if (r.action === "chat" && window.__slow) { window.__slow = false; window.requests.push(r); return Promise.resolve({ started: true }); } return was(r); }; });
  await box.fill("think long"); await box.press("Enter"); await page.getByRole("button", { name: "Stop response" }).waitFor();
  await attach("newer.png"); n = (await chats()).length;
  await page.getByRole("button", { name: "Interrupt and send" }).click(); await answered(n + 1);
  check((await chats()).at(-1).images.includes("newer.png"), "a picture alone interrupts an answer");
  await page.getByRole("button", { name: "Stop response" }).waitFor({ state: "detached" });
  check(await page.locator(".messages").getByText("Step 2 has a sign error.").count() >= 1, "and is answered");
  await page.getByRole("button", { name: "Robot arm", exact: true }).first().click();
  await page.locator(".pj-composer-form").waitFor(); n = await all();
  await page.locator(".pj-composer-form input[type=file]").setInputFiles({ name: "arm.png", mimeType: "image/png", buffer: await png("arm.png") });
  await page.waitForTimeout(600); await page.locator(".pj-composer-form .send-button").click(); await page.getByText("Step 2 has a sign error.").first().waitFor();
  const p = await page.evaluate((n) => { const r = window.requests.filter((r) => r.action === "chat")[n]; return { said: r.messages.map((m) => m.content), images: (r.images || []).map((i) => i.name) }; }, n);
  check(p.images.includes("arm.png") && p.said.join().includes("arm.png"), "project: a picture alone reaches the coordinator");
  await page.waitForTimeout(800); await page.screenshot({ path: out + "/project.png" });
  check(!errors.length, "no page errors " + errors.slice(0, 2).join(" | "));
} catch (e) { bad++; console.log("FAIL", e.message.slice(0, 700)); await page.screenshot({ path: out + "/failed.png" }); }
finally { await close(); await browser.close(); }
process.exit(bad ? 1 : 0);
