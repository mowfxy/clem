// Checks reactions in chats against the real App (browser fixture, not the desktop window): a subject chat and the main
// thread show saved reactions under their messages; hovering a message shows the react button; one tap reacts, a
// second removes it; reactions are saved; the next request tells the AI about them; an AI reply that is only
// [[react: 🙏]] leaves no answer, just its reaction on the person's message.
// Usage: node scripts/verify/chat-reactions.mjs [out-dir]
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
import { openFixture, saved } from "./local-power-fixture.mjs";

const out = process.argv[2] || "test-results/chat-reactions";
await mkdir(out, { recursive: true });
const now = Date.now(), hour = 3600e3;
const said = (id, role, content, at, extra = {}) => ({ id, role, content, at, ...extra });
const extraChats = [
  { id: "c-surface", title: "Surface integrals", spaceId: "bio", updated: now - 30 * hour, messages: [
    said("si-1", "user", "How do I set up a surface integral over a sphere?", now - 31 * hour),
    said("si-2", "assistant", "Use spherical coordinates, with the radius fixed at the size of the sphere. The two angles then cover the whole surface: one runs from the top pole to the bottom, the other goes all the way around.\n\nThe small piece of area grows towards the equator and shrinks to nothing at the poles, which is why a sine of the first angle appears in it. Leave it out and the area comes out wrong.\n\nCheck yourself by integrating the number one: you should get four pi times the radius squared, the area of the sphere.", now - 30 * hour),
  ] },
  { id: "main-fixture", kind: "main", title: "Clem", titled: true, renamed: true, pinned: true, spaceId: null, updated: now - hour, messages: [
    said("mt-1", "assistant", "GUC posted a new announcement for Circuits: the lab moves to Thursday.", now - 5 * hour, { own: "news:guc-announcement", reactions: [{ emoji: "👎", by: "you", at: now - 4 * hour }] }),
    said("mt-2", "user", "What's due this week?", now - 3 * hour),
    said("mt-3", "assistant", "Two things: the Biology worksheet on Wednesday and the Circuits lab report on Friday.", now - 3 * hour, { reactions: [{ emoji: "👍", by: "you", at: now - 2 * hour }] }),
  ] },
];

const browser = await chromium.launch();
let failed = false;
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) failed = true; };
const fixture = await openFixture(browser, { port: 5232, viewport: { width: 1280, height: 820 }, extraChats, replies: ["[[react: 🙏]]"] });
const { page, errors } = fixture;
try {
  // The picker over a long answer, by width and theme: above its button, solid, and the row under it as it was.
  await page.locator(".side-chat .history-title", { hasText: "Surface integrals" }).click();
  const long = page.locator(".message.assistant").first();
  for (const width of [1280, 1000, 820, 700]) {
    await page.setViewportSize({ width, height: 820 });
    await long.hover();
    await page.waitForTimeout(250);
    const row = () => long.locator(".message-tools>*").evaluateAll((l) => l.map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width].map(Math.round).join(); }).join(" "));
    const before = await row();
    await long.locator(".cr-add").click();
    check(await row() === before, `${width}px: opening the picker moves nothing in the row`);
    const words = await long.locator(".message-tools>button>span").evaluateAll((l) => l.filter((s) => s.getClientRects().length > 1).length);
    check(!words, `${width}px: every word stays on one line`);
    for (const theme of ["light", "dark"]) {
      const was = await page.evaluate((t) => { const d = document.documentElement.dataset, w = d.theme || ""; d.theme = t; return w; }, theme);
      await page.waitForTimeout(250);
      const at = await long.evaluate((m) => { const r = (s) => m.querySelector(s).getBoundingClientRect(), pick = m.querySelector(".cr-pick"), p = r(".cr-pick"), b = r(".cr-add"), t = m.querySelector(".message-time"); return { above: p.bottom <= b.top, seen: [0.05, 0.5, 0.95].every((x) => document.elementFromPoint(p.left + p.width * x, p.top + p.height / 2)?.closest(".cr-pick")), solid: /^rgb\(/.test(getComputedStyle(pick).backgroundColor), time: !!t && getComputedStyle(t).opacity === "1" }; });
      check(Object.values(at).every(Boolean), `${width}px ${theme}: above its button, on top, solid, and the time shows ${JSON.stringify(at)}`);
      await page.screenshot({ path: `${out}/picker-${theme}-${width}.png` });
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, was);
    }
    await page.keyboard.press("Escape");
  }
  await page.setViewportSize({ width: 1280, height: 820 });

  // A subject chat: hover the answer, react, see the chip, tap again to remove.
  await page.locator(".side-chat .history-title", { hasText: "Osmosis lab write-up" }).click();
  const answer = page.locator(".message.assistant").first();
  await answer.hover();
  await page.waitForTimeout(300);
  check(await answer.locator(".cr-add").isVisible(), "hovering an answer shows the react button");
  await answer.locator(".cr-add").click();
  check(await page.locator(".cr-pick").isVisible(), "the picker opens");
  await page.screenshot({ path: `${out}/subject-picker.png` });
  await page.locator(".cr-pick button", { hasText: "👍" }).click();
  check(await answer.locator(".cr-chip.mine", { hasText: "👍" }).isVisible(), "one tap reacts");
  await saved(page);
  const stored = await page.evaluate(async () => (await (await fetch("/api/local/state", { headers: { "X-Clem-Owner": "fixture-owner" } })).json()).chats.find((c) => c.id === "c-osmosis").messages.find((m) => m.role === "assistant").reactions);
  check(stored?.[0]?.emoji === "👍" && stored[0].by === "you", "the reaction is saved with the message");
  await page.mouse.move(5, 5);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/subject-reacted.png` });

  // The person reacts to their own message too.
  const question = page.locator(".message.user").first();
  await question.hover(); await question.locator(".cr-add").click();
  await page.waitForTimeout(300);
  check(await question.evaluate((m) => { const p = m.querySelector(".cr-pick").getBoundingClientRect(), b = m.querySelector(".cr-add").getBoundingClientRect(); return p.bottom <= b.top && p.right <= b.right + 1 && !!document.elementFromPoint(p.left + 8, p.top + p.height / 2)?.closest(".cr-pick"); }), "on your own message it opens above too, inside the column");
  await page.screenshot({ path: `${out}/own-picker.png` });
  await page.locator(".cr-pick button", { hasText: "🤔" }).click();
  check(await question.locator(".cr-chip", { hasText: "🤔" }).isVisible(), "the person can react to their own message");

  // Sending: the AI is told about the reactions, and its reaction-only reply lands on the person's message.
  await page.locator(".composer textarea").fill("ok thanks");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(2500);
  const req = await page.evaluate(() => window.requests.filter((r) => r.action === "chat").at(-1));
  const text = (req?.messages || []).map((m) => m.content).join("\n");
  check(/reactions, newest first[\s\S]*👍 on your answer/.test(text), "the request carries the person's reactions as feedback");
  check(/\[\[react: emoji\]\]/.test(text), "the AI is told it may react instead of replying");
  const last = page.locator(".message").last();
  check(await last.evaluate((el) => el.classList.contains("user")), "a reaction-only reply leaves no empty answer");
  check(await last.locator(".cr-chip", { hasText: "🙏" }).isVisible(), "the AI's reaction shows on the person's message");
  await page.mouse.move(5, 5); await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/subject-ai-reaction.png` });

  // Tap again to remove.
  await answer.locator(".cr-chip.mine", { hasText: "👍" }).click();
  check(await answer.locator(".cr-chip", { hasText: "👍" }).count() === 0, "a second tap removes the reaction");

  // The main thread: saved reactions (including on Clem's own post) show after a reload.
  await page.locator(".nav-item", { hasText: "Clem" }).click();
  await page.locator(".chat-view.main-thread").waitFor({ timeout: 3000 });
  await page.waitForTimeout(500);
  check(await page.locator(".main-thread-list .cr-chip", { hasText: "👎" }).isVisible(), "a reaction on Clem's own post shows in the main thread");
  check(await page.locator(".main-thread-list .cr-chip", { hasText: "👍" }).isVisible(), "a reaction on an answer shows in the main thread");
  await page.screenshot({ path: `${out}/main-thread.png` });
  check(!errors.length, `no page errors (${errors.join(" | ")})`);
} finally { await fixture.close(); await browser.close(); }
process.exit(failed ? 1 : 0);
