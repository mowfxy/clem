// A chat opens exactly where the person left it: the same line at the top of the view, in a long chat, in an answer
// whose figures draw late, in the main thread (including far above its newest page), after quick switches between
// chats, and after a restart. Usage: node scripts/verify/chat-place.mjs [chats|main] (both when not said)
import { chromium } from "playwright";
import { openFixture } from "./local-power-fixture.mjs";

const part = process.argv[2];
const now = Date.now();
const para = (tag, n) => Array.from({ length: n }, (_, i) => `Line ${tag}.${i} explains one step in enough words that it wraps over the reading column at least once, as a real answer does when it is read slowly.`).join("\n\n");
const visual = (title) => "```visual\n" + JSON.stringify({ title, params: [{ id: "a", label: "Amplitude", min: 0, max: 2, value: 1 }], elements: [{ type: "curve", fn: "a*sin(x)", domain: [-6, 6] }] }) + "\n```";
const code = "```python\n" + Array.from({ length: 24 }, (_, i) => `value_${i} = compute(${i})`).join("\n") + "\n```";
const talk = (key, n, size) => Array.from({ length: n }, (_, i) => i % 2
  ? { id: `${key}-${i}`, role: "assistant", at: now - (n - i) * 6e5, content: `## Answer ${key}${i}\n\n${para(key + i, size(i))}\n\n${i % 6 === 1 ? visual("Wave " + i) : i % 6 === 3 ? code : ""}\n\n${para(key + i + "z", 4)}` }
  : { id: `${key}-${i}`, role: "user", at: now - (n - i) * 6e5, content: `Question ${key}${i} about waves?` });
const chat = (id, title, messages) => ({ id, title, titled: true, spaceId: "bio", updated: now, messages });
const extraChats = [
  chat("c-one", "First long chat", talk("one", 40, (i) => 4 + (i % 9))),
  chat("c-two", "Second long chat", talk("two", 24, () => 6)),
  { id: "main-fixture", kind: "main", title: "Clem", titled: true, renamed: true, pinned: true, spaceId: null, updated: now, messages: talk("mt", 160, (i) => 1 + (i % 7)) },
];

const browser = await chromium.launch();
const fx = await openFixture(browser, { port: Number(process.env.PORT) || 5263, extraChats });
const { page, errors } = fx;
page.setDefaultTimeout(8000);
console.log(`ready in ${Math.round(performance.now() / 1000)} s`);
let failed = 0, after;
const check = (ok, text) => { console.log(`${ok ? "ok  " : "FAIL"} ${text}`); if (!ok) failed++; };

/** The line of text at the top of the view, and how far from the top it is. */
const line = () => page.evaluate(() => {
  const w = document.querySelector(".workspace"), top = w.getBoundingClientRect().top + 90;
  for (const p of document.querySelectorAll(".messages p, .messages h2")) { const r = p.getBoundingClientRect(); if (r.height && r.bottom > top) return { text: p.textContent.slice(0, 24), at: Math.round(r.top - top) }; }
  return null;
});
const open = (title) => page.locator(".side-chat .history-title", { hasText: title }).first().click();
const openMain = () => page.locator(".sidebar .nav-item", { hasText: "Clem" }).first().click();
const wheel = async (dy, times) => { await page.mouse.move(800, 400); for (let i = 0; i < times; i++) { await page.mouse.wheel(0, dy); await page.waitForTimeout(40); } await page.waitForTimeout(500); };
const same = (a, b) => !!a && !!b && a.text === b.text && Math.abs(a.at - b.at) <= 3;
const show = (a, b) => `${JSON.stringify(a)} → ${JSON.stringify(b)}`;

try {
  if (part !== "main") {
  for (const [name, dy, times] of [["a little way up", -700, 3], ["the middle", -900, 12], ["near the start", -1800, 25]]) {
    await open("First long chat"); await page.waitForTimeout(700); await wheel(dy, times);
    const left = await line();
    await open("Second long chat"); await page.waitForTimeout(600);
    await open("First long chat"); await page.waitForTimeout(900);
    const soon = await line(); await page.waitForTimeout(2400); const later = await line();
    check(same(left, soon), `long chat, ${name}: back at the same line. ${show(left, soon)}`);
    check(same(left, later), `long chat, ${name}: it stays there. ${show(left, later)}`);
  }
  // Glancing at a chat without scrolling must not move its place.
  const kept = await line();
  for (let i = 0; i < 4; i++) { await open("Second long chat"); await page.waitForTimeout(30 + i * 45); await open("First long chat"); await page.waitForTimeout(30 + i * 45); }
  await page.waitForTimeout(900);
  after = await line();
  check(same(kept, after), `quick switches keep the place. ${show(kept, after)}`);

  }
  if (part !== "chats") for (const [name, times] of [["in the newest page", 5], ["far above the newest page", 30]]) {
    await openMain(); await page.waitForTimeout(700); await wheel(-1000, times);
    const left = await line();
    await open("Second long chat"); await page.waitForTimeout(600);
    await openMain(); await page.waitForTimeout(1000);
    const soon = await line(); await page.waitForTimeout(2200); const later = await line();
    check(same(left, soon), `main thread, ${name}: back at the same line. ${show(left, soon)}`);
    check(same(left, later), `main thread, ${name}: it stays there. ${show(left, later)}`);
  }

  if (part !== "main") {
  // Left at the end: opens at the end.
  await open("Second long chat"); await page.waitForTimeout(500); await wheel(3000, 12);
  await open("First long chat"); await page.waitForTimeout(400); await open("Second long chat"); await page.waitForTimeout(1500);
  const gap = await page.evaluate(() => { const w = document.querySelector(".workspace"); return w.scrollHeight - w.clientHeight - w.scrollTop; });
  check(gap < 4, `a chat left at its end opens at its end (${Math.round(gap)} px off)`);

  // A restart: the window's page is thrown away and mounted again.
  await open("First long chat"); await page.waitForTimeout(700); await wheel(-600, 4);
  const before = await line();
  await page.evaluate(async () => {
    const { default: React } = await import("/node_modules/.vite/deps/react.js");
    const { default: ReactDOM } = await import("/node_modules/.vite/deps/react-dom_client.js");
    const { default: App } = await import("/src/App.tsx");
    window.__root.unmount(); window.__root = ReactDOM.createRoot(document.getElementById("root")); window.__root.render(React.createElement(App, {}));
  });
  await page.waitForTimeout(1500);
  if (!await page.locator('.messages [data-message-id^="one-"]').count()) {
    const fold = page.getByRole("button", { name: "Show chats in Biology 101" }); if (await fold.count()) await fold.click();
    await open("First long chat");
  }
  await page.waitForTimeout(1200);
  after = await line();
  check(same(before, after), `after a restart. ${show(before, after)}`);
  }
  check(!errors.length, "no page errors " + errors.join("; "));
} finally { await fx.close(); await browser.close(); }
console.log(failed ? `chat-place: ${failed} failed` : "chat-place: ok");
process.exit(failed ? 1 : 0);
