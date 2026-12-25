// How long the window holds a message before handing it to the AI, in a made-up workspace of a real one's size: 32 files
// (10 PDFs), a subject linked to a Drive folder, a 400-message main thread, with GUC and Drive as slow as they are over
// a network. What was sent is written with it, so two versions of the app can be compared byte for byte.
// Usage: node scripts/verify/send-wait.mjs [out.json]   (CLEM_FAST=1: GUC and Drive answer at once, so nothing is left out
// for being late; two such files are compared with: node scripts/verify/send-wait.mjs a.json b.json --same)
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { openFixture } from "./local-power-fixture.mjs";
import { handoutPdf } from "./fixture-docs.mjs";

const [out, other, same] = process.argv.slice(2);
if (same === "--same") {
  const [a, b] = await Promise.all([out, other].map(async (p) => JSON.parse(await readFile(p, "utf8"))));
  assert.deepEqual(b.sent, a.sent); console.log("PASS the AI is sent the same, byte for byte:", Object.keys(a.sent).join(", ")); process.exit(0);
}
const T = Date.UTC(2026, 9, 5, 9, 0), browser = await chromium.launch(), pdf = Array.from(await handoutPdf(browser));
const words = "membrane osmosis potential gradient enzyme respiration mitochondria transport protein solution".split(" ");
const lecture = (n) => Array.from({ length: 700 }, (_, i) => words[(i * 7 + n * 3) % words.length] + (i % 12 === 11 ? ".\n" : "")).join(" ");
const files = Array.from({ length: 30 }, (_, n) => ({ id: "real-" + n, name: n < 8 ? `Lecture ${n + 1} slides.pdf` : `Notes week ${n - 7}.txt`, type: n < 8 ? "application/pdf" : "text/plain", size: n < 8 ? pdf.length : lecture(n).length, created: T - n * 36e5, spaceId: "bio", folderId: null }));
const thread = Array.from({ length: 400 }, (_, i) => ({ id: "mt-" + i, role: i % 2 ? "assistant" : "user", content: i % 2 ? `Plan ${i}. ${lecture(i).slice(0, 1800)}` : `What next in block ${i}?`, at: T - (400 - i) * 36e5 }));
const slow = `(()=>{window.__at={};const later=(ms,v)=>new Promise(r=>setTimeout(()=>r(v),${process.env.CLEM_FAST ? 0 : 1}*ms));
  const real=window.fetch.bind(window);window.fetch=async(u,o)=>{if(/\\/api\\/local\\/files\\/real-[0-7]$/.test(String(u?.url||u))&&(!o||!o.method||o.method==="GET"))await later(60);return real(u,o);};
  const ask=(r)=>({
    gucStatus:()=>({connected:true,syncing:false,courses:1,linked:1,counts:{courses:1,unread:0,materials:0,deadlines:1,grades:0}}),
    gucOverview:()=>({connected:true,syncing:false,counts:{courses:1,unread:0,materials:0,deadlines:1,grades:0}}),
    gucNow:()=>later(900,{schedule:[{time:"10:15",title:"Biology lecture",where:"H14"}],deadlines:[],unread:0}),
    gucSubject:()=>later(500,{course:{key:"c1",code:"BIO101",name:"Biology"},settings:{setup:{state:"done"},save:{slides:true,assignments:true,sheets:true,videos:false,links:true,other:true},check:{mode:"after_lectures",times:[]},drive:{enabled:false}},counts:{},recent:[]}),
    gucDeadlines:()=>later(900,[]),gucPlannerRead:()=>later(1400,"Grade plan: quizzes 20%, midterm 30%, final 50%. Aim 85%."),
    driveStatus:()=>({connected:true,checked:true}),
    driveFolder:()=>later(window.__listed?5:(window.__listed=1,1900),{items:Array.from({length:60},(_,i)=>({id:"drive-real-"+i,name:"Tutorial "+i+".pdf",mimeType:"application/pdf",size:1000+i})),hits:[],checked:1})})[r.action];
  let bridge;Object.defineProperty(window,"clemDesktop",{configurable:true,get:()=>bridge,set:b=>{const inner=b.invoke;bridge={...b,invoke:async r=>{
    if(r.action==="chat"&&!r.side)window.__at[r.id]=[Date.now(),r];const mine=ask(r);return mine?mine():inner(r);}};}});})()`;
const wait = {}, sent = {};
try {
  const extraChats = [{ id: "main-fixture", kind: "main", title: "Clem", titled: true, renamed: true, pinned: true, spaceId: null, updated: T, messages: thread },
    { id: "long", title: "Revision", titled: true, spaceId: "bio", updated: T, messages: thread.slice(0, 80).map((m) => ({ ...m, id: "s" + m.id })) }];
  const { page, errors, close } = await openFixture(browser, { port: 5237, extraChats, initScripts: [slow], replies: Array(12).fill("Answer.") });
  try {
    await page.evaluate(async ({ files, pdf, texts }) => {
      const { storeBlob, loadState, saveState } = await import("/src/store.ts");
      for (const [i, f] of files.entries()) await storeBlob(f.id, new Blob([i < 8 ? new Uint8Array(pdf) : texts[i]], { type: f.type }));
      const s = await loadState(); s.files.push(...files);
      Object.assign(s.spaces.find((x) => x.id === "bio"), { drive: { folderId: "drive-folder-real", folderName: "Biology (Drive)", saveBack: false } });
      window.__root.unmount(); await saveState(s);
      const { default: React } = await import("/node_modules/.vite/deps/react.js"), { default: DOM } = await import("/node_modules/.vite/deps/react-dom_client.js"), { default: App } = await import("/src/App.tsx");
      location.hash = "/app"; window.__root = DOM.createRoot(document.getElementById("root")); window.__root.render(React.createElement(App, {}));
    }, { files, pdf, texts: files.map((_, n) => lecture(n)) });
    await page.locator(".greeting-row").waitFor(); await page.waitForTimeout(1500);
    const box = page.locator(".composer textarea");
    // A person's pace: a chat opened, a moment to read, then about four seconds of typing.
    const say = async (name, text) => {
      const had = await page.evaluate(() => Object.keys(window.__at).length);
      await box.click(); await box.pressSequentially(text, { delay: 60 }); await box.press("Enter");
      await page.waitForFunction((n) => Object.keys(window.__at).length > n, had, { timeout: 60000 });
      const [, r] = await page.evaluate(() => Object.values(window.__at).at(-1));
      wait[name] = r.queuedMs;
      // The clock and made-up ids are the run's own; everything else must be the same from one version to the next.
      const { id, queuedMs, ...rest } = r;
      sent[name] = JSON.parse(JSON.stringify(rest).replace(/\b\d{1,2}:\d{2}(?::\d{2})?(?: ?[AP]M)?\b/gi, "<time>").replace(/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f-]{22}/g, "<id>").replace(/\d+ (?:seconds?|minutes?) ago|just now/g, "<ago>"));
      await page.waitForTimeout(2500);
    };
    await page.locator(".sidebar .nav-item", { hasText: "Clem" }).click(); await page.waitForTimeout(1000);
    await say("main, first", "What should I focus on this week, and in what order should I do it?");
    await say("main, next", "And which of those would you leave for the weekend if I am short of time?");
    await page.locator(".sidebar").getByText("Revision", { exact: true }).click(); await page.waitForTimeout(1000);
    await say("subject, first", "Explain how the potato gained mass, using the notes for week three please.");
    await say("subject, next", "Now compare that with what the slides of the second lecture say about it.");
    assert.deepEqual(errors, []);
  } finally { await close(); }
} finally { await browser.close(); }
for (const [name, ms] of Object.entries(wait)) console.log(`${name.padEnd(16)} ${ms} ms`);
if (out) await writeFile(out, JSON.stringify({ wait, sent }, null, 1));
