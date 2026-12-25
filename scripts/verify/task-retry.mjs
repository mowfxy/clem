// A scheduled task the window runs: one that fails isn't counted as done and is tried again, and its answer is posted
// once. Usage: node scripts/verify/task-retry.mjs
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { openFixture, saved } from "./local-power-fixture.mjs";

// The first scheduled answer fails; the page's clock can be moved on (window.__skip, ms).
const script = `(()=>{const real=Date.now.bind(Date);window.__skip=0;Date.now=()=>real()+window.__skip;let bridge;window.__runs=0;
  Object.defineProperty(window,"clemDesktop",{configurable:true,get:()=>bridge,set:b=>{const inner=b.invoke;bridge={...b,invoke:async r=>{
    if(r.action==="vpsRunsJobs")return false;
    if(r.action==="chat"&&JSON.stringify(r.messages).includes("user-scheduled task")){window.__runs++;if(window.__runs===1)throw Error("No connection");}
    return inner(r);}};}});})()`;
const main = { id: "main-fixture", kind: "main", title: "Clem", titled: true, renamed: true, pinned: true, spaceId: null, updated: 1, messages: [] }, due = Date.now() - 1000;
const browser = await chromium.launch();
try {
  const { page, errors, close } = await openFixture(browser, { port: 5239, unfold: false, extraChats: [main], initScripts: [script], replies: ["Your plan for today.", "A second one."],
    extraState: { automations: [{ id: "t", name: "Morning plan", prompt: "Plan my day", schedule: "daily", enabled: true, spaceId: null, nextRun: due, model: "gpt-5.5" }] } });
  const state = async () => { await saved(page); return page.evaluate(async () => { const s = await (await import("/src/store.ts")).loadState(); return { task: s.automations[0], posted: s.chats.find((c) => c.kind === "main").messages.filter((m) => m.content.includes("Morning plan")).length }; }); };
  try {
    await page.waitForFunction(() => window.__runs === 1, null, { timeout: 20000 });
    let now = await state();
    assert.equal(now.task.nextRun, due, "a failed run isn't counted as done"); assert.match(now.task.lastError, /No connection/); assert.equal(now.posted, 0);
    await page.waitForTimeout(16000); assert.equal(await page.evaluate(() => window.__runs), 1, "not tried again at once");
    await page.evaluate(() => { window.__skip = 6 * 60_000; });
    await page.waitForFunction(() => window.__runs === 2, null, { timeout: 20000 }); await page.waitForTimeout(3000);
    now = await state();
    assert.ok(now.task.nextRun > due); assert.equal(now.task.lastError, undefined); assert.equal(now.posted, 1);
    await page.waitForTimeout(16000); assert.equal(await page.evaluate(() => window.__runs), 2, "never run twice"); assert.equal((await state()).posted, 1);
    assert.deepEqual(errors, []); console.log("PASS a failed scheduled task is tried again and posted once");
  } finally { await close(); }
} finally { await browser.close(); }
