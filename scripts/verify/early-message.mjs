// A message sent in the seconds after Clem opens, before the AIs are listed, waits for them and is answered once, never
// twice, instead of being refused. What is typed meanwhile stays; Stop and "no AI at all" behave as they always did.
// Usage: node scripts/verify/early-message.mjs
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { openFixture, fixtureModels, saved } from "./local-power-fixture.mjs";

// The page's own request for the AIs is held: each one is answered by the next __answerModels(list).
const held = `(()=>{const real=window.fetch.bind(window),waiting=[];window.__asks=0;
  window.fetch=(u,o)=>{if(!String(u?.url||u).endsWith("/api/models"))return real(u,o);window.__asks++;
    if(window.__always)return Promise.resolve(Response.json(window.__always));return new Promise(ok=>waiting.push(l=>ok(Response.json(l))));};
  window.__answerModels=l=>{const f=waiting.shift();f?.(l);return !!f;};window.__waiting=()=>waiting.length;})()`;
const browser = await chromium.launch();
const main = { id: "main-fixture", kind: "main", title: "Clem", titled: true, renamed: true, pinned: true, spaceId: null, updated: 1, messages: [] };
async function run(name, act) {
  const fixture = await openFixture(browser, { port: 5236, unfold: false, extraChats: [main], initScripts: [held], replies: ["First answer.", "Second answer."] }), { page } = fixture;
  const chats = () => page.evaluate(() => window.requests.filter((r) => r.action === "chat" && !r.side));
  const kept = async () => { await saved(page); return page.evaluate(async () => { const { loadState } = await import("/src/store.ts"); return (await loadState()).chats.flatMap((c) => c.kind === "main" ? c.messages.map((m) => [m.role, m.content]) : []); }); };
  await page.locator(".sidebar .nav-item", { hasText: "Clem" }).click();
  const box = page.locator(".composer textarea");
  const say = async (text) => { await box.fill(text); await box.press("Enter"); };
  try { await act({ page, chats, kept, box, say }); assert.deepEqual(fixture.errors, []); console.log("ok   " + name); } finally { await fixture.close(); }
}
const words = (list, role) => list.filter(([r]) => r === role).map(([, t]) => t);
try {
  await run("it waits, then goes once, and what is typed meanwhile stays", async ({ page, chats, kept, box, say }) => {
    await say("Early question"); await page.getByText("Getting your AI ready").waitFor({ timeout: 4000 });
    await box.fill("still writing"); await page.waitForTimeout(500);
    assert.equal((await chats()).length, 0);
    await page.evaluate((m) => window.__answerModels(m), fixtureModels);
    await page.getByText("First answer.").waitFor({ timeout: 8000 }); await page.waitForTimeout(800);
    const sent = await chats(); assert.equal(sent.length, 1);
    assert.ok(sent[0].model, "with an AI chosen"); assert.equal(sent[0].messages.filter((m) => m.role === "user" && m.content.includes("Early question")).length, 1);
    assert.equal(await box.inputValue(), "still writing");
    const all = await kept(); assert.deepEqual(words(all, "user"), ["Early question"]); assert.deepEqual(words(all, "assistant"), ["First answer."]);
  });
  await run("an AI missing from the first list is asked for once more", async ({ page, chats, kept, say }) => {
    await say("Slow start"); await page.evaluate(() => window.__answerModels([]));
    await page.waitForFunction(() => window.__waiting() > 0, null, { timeout: 4000 }); assert.equal((await chats()).length, 0);
    await page.evaluate((m) => window.__answerModels(m), fixtureModels);
    await page.getByText("First answer.").waitFor({ timeout: 8000 });
    assert.equal((await chats()).length, 1); assert.deepEqual(words(await kept(), "user"), ["Slow start"]);
  });
  await run("stopped while it waits, it is never sent", async ({ page, chats, kept, say }) => {
    await say("Never mind"); await page.getByText("Getting your AI ready").waitFor({ timeout: 4000 });
    await page.getByRole("button", { name: /^Stop/ }).first().click();
    await page.evaluate((m) => window.__answerModels(m), fixtureModels); await page.waitForTimeout(1500);
    assert.equal((await chats()).length, 0); assert.deepEqual(await kept(), [["user", "Never mind"]]);
  });
  await run("a second message while the first waits: each is there once, one answer", async ({ page, chats, kept, say }) => {
    await say("One"); await page.getByText("Getting your AI ready").waitFor({ timeout: 4000 }); await say("Two"); await page.waitForTimeout(500);
    await page.evaluate((m) => { window.__always = m; window.__answerModels(m); }, fixtureModels);
    await page.getByText("First answer.").waitFor({ timeout: 8000 }); await page.waitForTimeout(800);
    assert.equal((await chats()).length, 1); assert.deepEqual(words(await kept(), "user"), ["One", "Two"]);
  });
  await run("with no AI connected it is refused as before", async ({ page, chats, kept, say }) => {
    await say("Anyone?"); await page.evaluate(() => { window.__always = []; window.__answerModels([]); });
    await page.getByText("Connect an AI in").waitFor({ timeout: 8000 });
    assert.equal((await chats()).length, 0); assert.deepEqual(words(await kept(), "user"), ["Anyone?"]);
    assert.equal(words(await kept(), "assistant").length, 1);
  });
} finally { await browser.close(); }
