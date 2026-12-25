// What the window hands the desktop engine for a chat message, and what it keeps: the whole chat each time, attached text
// and pictures with the message they came with, the saved chat afterwards, and nothing at all while offline.
import { chromium } from "playwright";
import { openFixture, saved } from "./local-power-fixture.mjs";

let failed = false;
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) failed = true; };
const browser = await chromium.launch();
const { page, close, errors } = await openFixture(browser, { port: 5283, replies: ["First answer.", "Second answer.", "Third answer.", "Fourth answer."] });
page.setDefaultTimeout(15000);
const box = page.getByLabel("Your message");
const chats = () => page.evaluate(() => window.requests.filter((r) => r.action === "chat" && !r.side && !r.plain));
const said = (r) => r.messages.filter((m) => m.role !== "system").map((m) => m.content).join("\n");
const ask = async (text, answer) => { await box.fill(text); await box.press("Enter"); await page.getByText(answer).waitFor(); await page.waitForTimeout(400); return (await chats()).at(-1); };
try {
  await page.getByRole("button", { name: "New chat in Biology 101" }).first().click({ force: true });
  await box.waitFor();
  const first = await ask("What is turgor pressure?", "First answer.");
  check(first.scope === "subject:bio" && !!first.chat && first.messages[0].role === "system", "a new chat: its subject, its id and Clem's instructions go along");
  check(said(first).includes("What is turgor pressure?"), "a new chat: the message goes as written");
  const second = await ask("And in roots?", "Second answer.");
  const text = said(second), order = ["What is turgor pressure?", "First answer.", "And in roots?"].map((t) => text.indexOf(t));
  check(second.chat === first.chat && order.every((at, i) => at >= 0 && (!i || at > order[i - 1])), "the next message: the whole chat goes, in order, under the same id");

  // A picture with something in it: a single dot is not worth a look.
  const png = Buffer.from(await page.evaluate(() => { const c = document.createElement("canvas"); c.width = 320; c.height = 200; const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, 320, 200); g.fillStyle = "#264"; g.arc(160, 100, 70, 0, 7); g.fill(); return c.toDataURL("image/png").split(",")[1]; }), "base64");
  const input = page.locator('input[type="file"][multiple]').first();
  await input.setInputFiles([{ name: "Root notes.txt", mimeType: "text/plain", buffer: Buffer.from("The marker sentence about root hairs.") }, { name: "cell.png", mimeType: "image/png", buffer: png }]);
  await page.locator(".composer").getByText("Root notes.txt").waitFor(); await page.waitForTimeout(800);
  const third = await ask("Use these two.", "Third answer.");
  check(JSON.stringify(third.messages).includes("The marker sentence about root hairs."), "an attached file: its text goes with the message");
  check(third.images?.length === 1 && third.images[0].data.length > 40, "an attached picture: it goes as a picture");

  // The app is told by its frame that the connection is gone (src/desktop/DesktopRoot.tsx passes `offline`).
  const offline = (off) => page.evaluate(async (off) => { const { default: React } = await import("/node_modules/.vite/deps/react.js"); const { default: App } = await import("/src/App.tsx"); window.__root.render(React.createElement(App, { offline: off })); }, off);
  await offline(true); await page.waitForTimeout(500);
  const before = (await chats()).length;
  await box.fill("Written without a connection."); await box.press("Enter"); await page.waitForTimeout(800);
  check((await chats()).length === before && await box.inputValue() === "Written without a connection.", "offline: nothing is sent and the words stay in the box");
  check(await page.locator(".toast").getByText(/offline/i).isVisible(), "offline: the person is told");
  check(await page.getByText("Third answer.").isVisible(), "offline: the chat stays readable");
  await offline(false); await page.waitForTimeout(500);
  check(await page.locator(".offline-banner").count() === 0, "online again: the banner is gone");
  await box.press("Enter"); await page.getByText("Fourth answer.").waitFor();
  check(said((await chats()).at(-1)).includes("Written without a connection."), "online again: the same words are sent");

  await saved(page);
  const kept = await page.evaluate(async (id) => { const s = await (await import("/src/store.ts")).loadState(); const c = s.chats.find((c) => c.id === id); return { said: c?.messages.map((m) => m.role + ": " + m.content), names: c?.messages.flatMap((m) => m.attachments || []).map((id) => s.files.find((f) => f.id === id)?.type) }; }, first.chat);
  check(JSON.stringify(kept.said) === JSON.stringify(["user: What is turgor pressure?", "assistant: First answer.", "user: And in roots?", "assistant: Second answer.", "user: Use these two.", "assistant: Third answer.", "user: Written without a connection.", "assistant: Fourth answer."]), "the saved chat holds every message once, in order");
  check(kept.names?.slice().sort().join() === "image/png,text/plain", "the saved chat keeps its two attachments");
  check(!errors.length, "no page errors " + errors.join(" | "));
} catch (e) { check(false, String(e.message).split("\n")[0]); }
finally { await close(); await browser.close(); }
process.exit(failed ? 1 : 0);
