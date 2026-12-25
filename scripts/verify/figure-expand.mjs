// Reading an answer: scrolling a long chat never throws the view up, selecting text paints one even band (inline code
// included) with the Reply chip following the selection, and every figure opens in an expanded, zoomable view.
// Browser fixture (src/App.tsx with a scripted bridge); Kinetra figures drawn by the real worker (npm run build:desktop).
// node --experimental-strip-types scripts/verify/figure-expand.mjs [screenshot-dir] [--headed] [--light]   (DSF=2 for sharp screenshots)
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { openFixture } from "./local-power-fixture.mjs";
import { kinetraCall } from "../../desktop/kinetra-runtime.ts";

const headed = process.argv.includes("--headed");
const shots = process.argv.slice(2).find((a) => !a.startsWith("--")) || "test-results/figure-expand";
mkdirSync(shots, { recursive: true });
const now = Date.now(), min = 60e3;
const tree = "```kinetra\n" + JSON.stringify({ title: "Quiz 3 Version 2 example tree", caption: "Left subtree leaves (-30 + 32 = 2) equal right subtree leaves (1 + 1 = 2)", module: "clem", fn: "tree", args: [{ title: "", root: { label: "20", children: [{ label: "5", detail: "left", children: [{ label: "-30", detail: "leaf" }, { label: "15", children: [{ label: "32", detail: "left (leaf)" }] }] }, { label: "50", detail: "right", children: [{ label: "2", detail: "right", children: [{ label: "1", detail: "leaf" }, { label: "1", detail: "leaf" }] }] }] } }] }) + "\n```";
const visual = { kind: "diagram", title: "Recursion on a tree", nodes: [{ id: "root", label: "root" }, { id: "l", label: "sumLeaves(left)" }, { id: "r", label: "sumLeaves(right)" }], edges: [{ from: "root", to: "l", flow: true }, { from: "root", to: "r", flow: true }], steps: [{ title: "Split", text: "Each side is summed on its own.", focus: ["root", "l", "r"] }] };
const steps = `## The plan

1. Write \`sumLeaves(BTNode curr)\`:
   - \`curr == null\` → return \`0\`
   - Leaf (\`curr.left == null && curr.right == null\`) → return \`curr.data\`
   - Internal node → \`sumLeaves(curr.left) + sumLeaves(curr.right)\`
2. In \`checkSumLeaves()\`: check \`root == null\` first (to avoid a \`NullPointerException\` on \`root.left\`), then compare \`sumLeaves(root.left) == sumLeaves(root.right)\`.

${tree}

The figure shows why the example returns **true**: both sides add up to $2$, even though the right subtree is deeper.

\`\`\`java
int sumLeaves(BTNode curr) {
    if (curr == null) return 0;
    if (curr.left == null && curr.right == null) return curr.data;
    return sumLeaves(curr.left) + sumLeaves(curr.right);
}
\`\`\`

Each call does constant work, so the whole check runs in $O(n)$ for $n$ nodes.`;
const filler = (n) => Array.from({ length: n }, (_, i) => `Paragraph ${i + 1}: a binary tree's recursion visits every node once, so the running time grows with the number of nodes $n$, and the call stack grows with the height $h$ of the tree.`).join("\n\n");
const said = (id, role, content, at) => ({ id, role, content, at });
const extraChats = [{ id: "c-trees", title: "Quiz 3 trees", titled: true, renamed: true, spaceId: "bio", updated: now, messages: [
  said("t1", "user", "What does Quiz 3 ask?", now - 20 * min),
  said("t2", "assistant", filler(8), now - 20 * min),
  said("t3", "user", "Draw the recursion", now - 15 * min),
  said("t4", "assistant", "Here is how the call splits.\n\n```visual\n" + JSON.stringify(visual) + "\n```\n\n" + filler(5), now - 15 * min),
  said("t5", "user", "How do I solve version 2?", now - 9 * min),
  said("t6", "assistant", steps, now - 9 * min),
  said("t7", "user", "And the edge cases?", now - 8 * min),
  said("t8", "assistant", filler(10), now - 8 * min),
] }];
const kinetraBridge = () => {
  let bridge;
  Object.defineProperty(window, "clemDesktop", { configurable: true, get: () => bridge, set(value) {
    const invoke = value.invoke;
    value.invoke = async (r) => r.action === "kinetraFigure" ? { svg: await window.__kinetra(r.figure) } : invoke(r);
    bridge = value;
  } });
};

const browser = await chromium.launch({ headless: !headed });
const { page, close, errors } = await openFixture(browser, { port: 5237, viewport: { width: 1280, height: 860 }, deviceScaleFactor: Number(process.env.DSF || 1), extraChats, replies: ["ok"], initScripts: [kinetraBridge] });
await page.exposeFunction("__kinetra", async (json) => { const f = JSON.parse(json); return kinetraCall({ action: "call", module: f.module, fn: f.fn, args: f.args }); });
let failed = false;
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) failed = true; };
try {
  await page.emulateMedia({ colorScheme: process.argv.includes("--light") ? "light" : "dark" });
  await page.locator(".side-chat .history-title", { hasText: "Quiz 3 trees" }).first().click();
  await page.locator(".kinetra-figure .visual-figure svg").waitFor({ timeout: 30000 });
  await page.waitForTimeout(1200);
  if (headed) { console.log("Preview open. Close the window to finish."); await page.waitForEvent("close", { timeout: 0 }); process.exit(0); }

  // 1. Scrolling: wheel down and up through the whole chat; the view only ever moves the way the wheel goes.
  const scroller = () => page.evaluate(() => { for (let el = document.querySelector(".messages")?.parentElement; el; el = el.parentElement) if (/(auto|scroll)/.test(getComputedStyle(el).overflowY)) return el.scrollTop; return document.scrollingElement.scrollTop; });
  await page.mouse.move(640, 430);
  await page.evaluate(() => { for (let el = document.querySelector(".messages")?.parentElement; el; el = el.parentElement) if (/(auto|scroll)/.test(getComputedStyle(el).overflowY)) { el.scrollTop = 0; return; } });
  await page.waitForTimeout(300);
  let backwards = 0, last = await scroller();
  for (let i = 0; i < 40; i++) { await page.mouse.wheel(0, 180); await page.waitForTimeout(40); const at = await scroller(); if (at < last - 2) backwards++; last = at; }
  for (let i = 0; i < 40; i++) { await page.mouse.wheel(0, -180); await page.waitForTimeout(40); const at = await scroller(); if (at > last + 2) backwards++; last = at; }
  check(backwards === 0, `scrolling never jumps against the wheel (${backwards} jumps)`);

  // 2. Selecting a list item with inline code: one band per line, the code's band as tall as the text's.
  const item = page.locator(".message.assistant li", { hasText: "In checkSumLeaves()" }).first();
  await item.scrollIntoViewIfNeeded();
  await item.evaluate((e) => e.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(300);
  const ends = await item.evaluate((li) => {
    const w = document.createTreeWalker(li, NodeFilter.SHOW_TEXT); let t, first, lastT; while ((t = w.nextNode())) if (t.textContent.trim()) { first ??= t; lastT = t; }
    const a = document.createRange(); a.setStart(first, 0); a.setEnd(first, 1); const b = document.createRange(); b.setStart(lastT, lastT.length - 1); b.setEnd(lastT, lastT.length);
    const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
    return { a: { x: ra.left + 1, y: ra.top + ra.height / 2 }, b: { x: rb.right - 1, y: rb.top + rb.height / 2 } };
  });
  const before = await scroller();
  await page.mouse.move(ends.a.x, ends.a.y); await page.mouse.down();
  for (let i = 1; i <= 20; i++) await page.mouse.move(ends.a.x + (ends.b.x - ends.a.x) * i / 20, ends.a.y + (ends.b.y - ends.a.y) * i / 20);
  await page.mouse.up(); await page.waitForTimeout(300);
  check(Math.abs(await scroller() - before) < 2, "selecting does not move the view");
  const bands = await item.evaluate((li) => {
    const code = [...li.querySelectorAll("code")].filter((c) => getSelection().containsNode(c, true));
    const marked = code.filter((c) => c.hasAttribute("data-selected")).length;
    return { code: code.length, marked };
  });
  check(bands.code > 0 && bands.marked === bands.code, `selected inline code is painted as one band (${bands.marked}/${bands.code})`);
  await page.locator(".reply-pick").waitFor();
  await page.screenshot({ path: `${shots}/1-selection.png`, clip: { x: 260, y: 200, width: 1020, height: 420 } });
  // The chip follows the selection when the chat scrolls, rather than vanishing.
  const chipY = await page.locator(".reply-pick").evaluate((e) => e.getBoundingClientRect().top);
  await page.mouse.wheel(0, 120); await page.waitForTimeout(300);
  const chipAfter = await page.locator(".reply-pick").evaluate((e) => e.getBoundingClientRect().top).catch(() => null);
  check(chipAfter !== null && Math.abs(chipY - 120 - chipAfter) < 6, "the Reply chip moves with the selection when scrolling");
  await page.mouse.click(1200, 120); await page.waitForTimeout(200);

  // 3. Figures: an expand button on hover, an expanded view that zooms and pans, Escape closes.
  const card = page.locator(".kinetra-figure").first();
  await card.scrollIntoViewIfNeeded(); await card.evaluate((e) => e.scrollIntoView({ block: "center" })); await page.waitForTimeout(300);
  await card.locator(".visual-stage").hover(); await page.waitForTimeout(250);
  const expand = card.getByRole("button", { name: "Expand figure" });
  check(await expand.isVisible(), "the Kinetra figure shows Expand on hover");
  await page.screenshot({ path: `${shots}/2-hover.png` });
  // Only the button expands it: a click on the figure itself opens nothing.
  const viewer = page.getByRole("dialog", { name: /Quiz 3 Version 2 example tree/ });
  await card.locator(".visual-stage svg").first().click(); await page.waitForTimeout(400);
  check(await page.locator(".fv-stage").count() === 0, "a click on the figure opens nothing");
  await card.locator(".visual-stage").hover();
  await expand.click();
  await viewer.waitFor(); await page.waitForTimeout(400);
  // The window's own buttons stay in reach: the sheet starts where the title bar ends.
  const edges = await page.evaluate(() => ({ bar: document.querySelector(".desktop-titlebar").getBoundingClientRect().bottom, sheet: document.querySelector(".fv-stage").closest("dialog,[role=dialog]").getBoundingClientRect().top }));
  check(edges.bar > 0 && edges.sheet >= edges.bar - 0.5, `the sheet starts below the title bar (${edges.sheet} >= ${edges.bar})`);
  check(await viewer.locator("svg").count() > 0, "the expanded view shows the figure");
  await page.screenshot({ path: `${shots}/3-expanded.png` });
  await viewer.getByRole("button", { name: "Zoom in" }).click(); await viewer.getByRole("button", { name: "Zoom in" }).click(); await page.waitForTimeout(300);
  const zoom = await viewer.locator(".fv-zoom-level").innerText();
  check(parseInt(zoom) > 100, `zoom in works (${zoom})`);
  const stage = await viewer.locator(".fv-stage").boundingBox();
  await page.mouse.move(stage.x + stage.width / 2, stage.y + stage.height / 2); await page.mouse.down(); await page.mouse.move(stage.x + stage.width / 2 - 200, stage.y + stage.height / 2 - 80, { steps: 8 }); await page.mouse.up();
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${shots}/4-zoomed.png` });
  await page.keyboard.press("Escape"); await page.waitForTimeout(300);
  check(await viewer.count() === 0, "Escape closes the expanded view");

  const spec = page.locator(".spec-visual").first();
  await spec.evaluate((e) => e.scrollIntoView({ block: "center" })); await page.waitForTimeout(300);
  await spec.locator(".visual-stage").hover(); await page.waitForTimeout(250);
  await spec.getByRole("button", { name: "Expand figure" }).click();
  const second = page.getByRole("dialog", { name: /Recursion on a tree/ });
  await second.waitFor(); await page.waitForTimeout(400);
  check(await second.locator("svg").count() > 0, "a model-drawn visual expands too");
  await page.screenshot({ path: `${shots}/5-visual-expanded.png` });
  await second.getByRole("button", { name: "Close" }).click(); await page.waitForTimeout(300);
  check(await second.count() === 0, "Close closes it");
  check(errors.length === 0, `no page errors ${errors.join(" | ")}`);
} catch (e) {
  failed = true; console.error(e);
  await page.screenshot({ path: `${shots}/error.png` }).catch(() => {});
} finally {
  await close(); await browser.close();
}
process.exit(failed ? 1 : 0);
