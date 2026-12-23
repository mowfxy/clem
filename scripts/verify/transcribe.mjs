// Checks Transcribe in the message box with a pretend microphone: a press during Clem's own quiet download shows how far it is, the next records
// with the words and the waveform showing live, Stop leaves them at the caret unsent, Send sends them, Esc discards, a switch of chats keeps the words with their chat; and which boxes have it.
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
import { openFixture } from "./local-power-fixture.mjs";
import { openMainThread } from "./fixture-chat.mjs";

const out = process.argv[2] || "test-results/transcribe";
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
const space = { id: "proj", name: "Robot arm", kind: "project", description: "", memory: "", sources: [] };
const { page, errors, close } = await openFixture(browser, { extraSpaces: [space] });
let failed = false;
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) failed = true; };
const box = page.locator(".composer textarea"), mic = page.getByRole("button", { name: "Transcribe", exact: true }), stop = page.getByRole("button", { name: "Stop and transcribe" });
try {
  await page.evaluate(() => {
    const was = window.clemDesktop.invoke;
    window.speech = { phase: "downloading", quiet: true, got: 0, size: 100, heard: [], words: "explain osmosis" };
    window.clemDesktop.invoke = async (r) => {
      const s = window.speech;
      if (r.action === "speech") { if (r.op === "download") s.phase = "downloading"; if (r.op === "download") s.quiet = false; return { phase: s.phase, got: s.got, size: s.size, ...(s.quiet ? { quiet: true } : {}) }; }
      if (r.action === "speechText") { s.heard.push({ n: r.audio.length, peak: r.audio.reduce((m, v) => Math.max(m, Math.abs(v)), 0) }); await new Promise((ok) => setTimeout(ok, 400)); return { text: s.words }; }
      return was(r);
    };
  });
  await openMainThread(page);
  check(await mic.count() === 1, "the main thread's box has the microphone, with Clem's own download running quietly");
  await mic.click();
  await page.evaluate(() => { window.speech.got = 34; });
  await page.getByText("Speech model 34%").waitFor({ timeout: 5000 });
  check(true, "pressed before the model is here, it shows how far the download is");
  await page.locator(".composer").screenshot({ path: out + "/download.png" });
  await page.evaluate(() => { window.speech.phase = "ready"; });
  await mic.waitFor({ timeout: 5000 });
  await box.fill("Please  for my exam");
  await box.evaluate((el) => el.setSelectionRange(7, 7));
  await mic.click(); await stop.waitFor(); await page.waitForTimeout(1600);
  await page.locator(".live-words em", { hasText: "explain osmosis" }).waitFor({ timeout: 5000 });
  check((await page.locator(".live-words").textContent()) === "Please explain osmosis for my exam" && await box.inputValue() === "Please  for my exam", "the words show live, between what was written");
  check(!(await box.isVisible()) && await page.locator(".live-words em").evaluate((e) => getComputedStyle(e).fontStyle) === "italic", "in italics, in the box's place");
  const wave = await page.locator(".live-wave").evaluate((c) => { const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let ink = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) ink++; return { wide: c.clientWidth, ink }; });
  check(wave.wide > 400 && wave.ink > 200, `the waveform is drawn across the box (${JSON.stringify(wave)})`);
  await page.locator(".composer").screenshot({ path: out + "/recording.png" });
  const heardLive = await page.evaluate(() => window.speech.heard.length);
  check(heardLive >= 1, "read while speaking");
  await stop.click();
  await page.getByText("Writing it down").waitFor({ state: "attached" });
  await page.waitForFunction(() => document.querySelector(".composer textarea").value.includes("osmosis"));
  check(await box.inputValue() === "Please explain osmosis for my exam", "the words land at the caret, unsent: " + await box.inputValue());
  const heard = (await page.evaluate(() => window.speech.heard)).at(-1);
  check(heard.n > 16000 && heard.n < 16000 * 4 && heard.peak > 0.01, `16 kHz sound reached the model (${heard.n} samples, peak ${heard.peak.toFixed(2)})`);
  check(await box.isVisible(), "and the box is back");
  await mic.click(); await stop.waitFor(); await page.waitForTimeout(300); await page.keyboard.press("Escape"); await mic.waitFor();
  check(await box.inputValue() === "Please explain osmosis for my exam", "Esc throws the recording away");
  await page.evaluate(() => { window.speech.words = ""; });
  await mic.click(); await stop.waitFor(); await page.waitForTimeout(300); await stop.click();
  await page.getByText("No words were heard").waitFor({ timeout: 5000 });
  check(true, "silence says so");
  await page.evaluate(() => { window.speech.words = "said in the first chat"; });
  const chat = (name) => page.locator(".side-chat .history-title", { hasText: name }).first();
  await chat("Osmosis lab").click(); await page.waitForTimeout(500);
  check(await mic.count() === 1, "a normal chat's box has it");
  await page.screenshot({ path: out + "/chat.png" });
  await mic.click(); await stop.waitFor(); await page.waitForTimeout(400);
  await chat("Krebs").click(); await page.waitForTimeout(1500);
  check(await box.inputValue() === "", "words spoken in one chat stay out of another");
  await chat("Osmosis lab").click(); await page.waitForTimeout(500);
  check(await box.inputValue() === "said in the first chat", "they wait in the chat they were spoken in: " + JSON.stringify(await box.inputValue()));
  await box.fill(""); await mic.click(); await stop.waitFor(); await page.waitForTimeout(400);
  await page.getByRole("button", { name: "Files", exact: true }).first().click(); await page.waitForTimeout(1200);
  await chat("Osmosis lab").click(); await page.waitForTimeout(500);
  check(await box.inputValue() === "said in the first chat" && await mic.count() === 1, "leaving for another page mid-sentence keeps the words");
  await page.evaluate(() => { window.speech.words = "why did the potato gain mass"; });
  await box.fill("Tell me"); await mic.click(); await stop.waitFor(); await page.waitForTimeout(500); await page.getByRole("button", { name: "Send message" }).last().click();
  await page.locator("article", { hasText: "Tell me why did the potato gain mass" }).first().waitFor({ timeout: 8000 });
  check(await box.inputValue() === "", "Send while speaking sends what was written and said");
  await box.fill(""); await page.waitForTimeout(2500); await page.evaluate(() => { window.speech.words = "sent with the keyboard"; });
  await mic.click(); await stop.waitFor(); await page.waitForTimeout(500); await page.keyboard.press("Enter");
  await page.locator("article", { hasText: "sent with the keyboard" }).first().waitFor({ timeout: 8000 });
  check(true, "so does Enter");
  await page.waitForTimeout(2500);
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; dispatchEvent(new Event("clem-theme")); });
  await mic.click(); await stop.waitFor(); await page.waitForTimeout(2600);
  await page.locator(".composer").screenshot({ path: out + "/recording-dark.png" });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Robot arm", exact: true }).first().click();
  await page.locator(".pj-composer-form").waitFor({ timeout: 8000 });
  check(await mic.count() === 1, "a project's box has it");
  await page.evaluate(() => { window.speech.words = "build the gripper"; });
  await mic.click(); await stop.waitFor(); await page.waitForTimeout(400); await stop.click();
  await page.waitForFunction(() => document.querySelector(".pj-composer-form textarea").value === "build the gripper", null, { timeout: 5000 });
  check(true, "and the words land in it");
  await page.screenshot({ path: out + "/project.png" });
  await page.evaluate(() => { location.hash = "/app"; }); await page.getByRole("button", { name: "Home", exact: true }).first().click(); await page.waitForTimeout(800);
  for (const place of ["Files", "Subjects", "Visuals"]) { await page.getByRole("button", { name: place, exact: true }).first().click(); await page.waitForTimeout(600); check(await mic.count() === 0, `${place} has no microphone`); }
  check(!errors.length, "no page errors " + errors.join("; "));
} finally { await close(); await browser.close(); }
process.exit(failed ? 1 : 0);
