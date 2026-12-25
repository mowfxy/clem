// Selecting part of an answer and pressing Reply quotes exactly what was selected — across paragraphs, list items and
// KaTeX math — the chip is readable over text, and a bookmark's ✕ is not one stray click from losing the bookmark.
// Browser fixture (src/App.tsx with a scripted bridge); real mouse drags, no model calls.
// Usage: node scripts/verify/reply-selection.mjs [screenshot-dir]
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { openFixture } from "./local-power-fixture.mjs";

const shots = process.argv[2] || "test-results/reply-selection";
mkdirSync(shots, { recursive: true });
const now = Date.now(), min = 60e3;
const answer = `## Picking the interval for t

- **Circle or arc** $(\\cos t, \\sin t)$: $t$ is an angle in radians, so $t$ runs from the start angle to the end angle:
  - Full circle: $0 \\le t \\le 2\\pi$
  - Top half-circle: $0 \\le t \\le \\pi$
  - First-quadrant quarter-circle: $0 \\le t \\le \\frac{\\pi}{2}$
- **Curve like** $y = g(x)$ (where you set $x = t$): $t$ is just the $x$-coordinate, so $t$ runs from $x_{\\text{start}}$ to $x_{\\text{end}}$. For example, $y = x^2$ from $(-2, 4)$ to $(3, 9)$ has $-2 \\le t \\le 3$.

The rule of thumb: always plug your two endpoints of $t$ back into $\\mathbf{r}(t)$ — if the first gives your starting point and the last gives your ending point, your interval is right.

$$\\mathbf{r}(t) = \\langle \\cos t, \\sin t, t \\rangle$$

That closes the helix example.`;
const said = (id, role, content, at, extra = {}) => ({ id, role, content, at, ...extra });
const extraChats = [{ id: "c-helix", title: "Helix intervals", titled: true, renamed: true, spaceId: "bio", updated: now, messages: [
  said("h1", "user", "How do I pick the interval?", now - 9 * min),
  said("h2", "assistant", answer, now - 9 * min, { bookmark: true }),
  said("h3", "user", "And the helix?", now - 8 * min),
  said("h4", "assistant", "## Here is the interactive 3D helix view\n\nIt winds once per $2\\pi$.", now - 8 * min, { bookmark: true }),
] }];

const browser = await chromium.launch();
const { page, close, errors } = await openFixture(browser, { port: 5236, viewport: { width: 1280, height: 900 }, extraChats, replies: ["ok"] });
try {
  await page.locator(".side-chat .history-title", { hasText: "Helix intervals" }).first().click();
  await page.getByText("That closes the helix example.").waitFor(); await page.waitForTimeout(800);
  const msg = page.locator(".message.assistant").first();
  await msg.locator("li", { hasText: "Full circle" }).last().scrollIntoViewIfNeeded();

  /** Drag with the real mouse from the start of one element's text to the end of another's, as a person does. */
  async function drag(from, to, { steps = 24 } = {}) {
    const a = await page.evaluate(([sel, txt]) => { const el = [...document.querySelectorAll(sel)].findLast((e) => e.textContent.includes(txt)); const r = document.createRange(); const t = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode(); r.setStart(t, 0); r.setEnd(t, 1); const b = r.getBoundingClientRect(); return { x: b.left + 1, y: b.top + b.height / 2 }; }, from);
    const b = await page.evaluate(([sel, txt]) => { const el = [...document.querySelectorAll(sel)].findLast((e) => e.textContent.includes(txt)); const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let t, last; while ((t = w.nextNode())) if (t.textContent.trim()) last = t; const r = document.createRange(); r.setStart(last, last.length - 1); r.setEnd(last, last.length); const b = r.getBoundingClientRect(); return { x: b.right - 1, y: b.top + b.height / 2 }; }, to);
    await page.mouse.move(a.x, a.y); await page.mouse.down();
    // Watch the selection while dragging: it must never be dropped or collapse mid-drag.
    let dropped = 0;
    for (let i = 1; i <= steps; i++) {
      await page.mouse.move(a.x + (b.x - a.x) * i / steps, a.y + (b.y - a.y) * i / steps);
      if (i > 2 && await page.evaluate(() => getSelection().isCollapsed)) dropped++;
    }
    await page.mouse.up();
    await page.waitForTimeout(250);
    return { dropped, selected: await page.evaluate(() => getSelection().toString()) };
  }
  async function reply() {
    const chip = page.locator(".reply-pick");
    await chip.waitFor();
    await chip.click();
    await page.waitForTimeout(150);
    const all = await page.evaluate(() => [...document.querySelectorAll(".pointer-chips .pointer-chip")].map((c) => c.getAttribute("aria-description")));
    return all.at(-1) || "";
  }

  // 1. From the first nested bullet to the end of the paragraph after the list: lists + inline math + paragraph.
  const one = await drag([".message.assistant li", "Full circle"], [".message.assistant p", "The rule of thumb"]);
  assert.equal(one.dropped, 0, "the selection holds the whole drag");
  const chipStyle = async () => page.locator(".reply-pick").evaluate((e) => { const s = getComputedStyle(e); return { theme: document.documentElement.dataset.theme, bg: s.backgroundColor, filter: s.backdropFilter }; });
  const chipProblems = [];
  for (const scheme of ["dark", "light"]) {
    await page.emulateMedia({ colorScheme: scheme }); await page.waitForTimeout(600);
    const s = await chipStyle();
    console.log("chip", s);
    const alpha = /rgba\([^)]*,\s*([\d.]+)\)/.exec(s.bg)?.[1] ?? "1";
    if (Number(alpha) < 0.8) chipProblems.push(`${scheme}: background ${s.bg} lets the text show through`);
    if (s.filter === "none") chipProblems.push(`${scheme}: no backdrop blur`);
    await page.screenshot({ path: `${shots}/1-selected-${scheme}.png` });
  }
  await page.emulateMedia({ colorScheme: "dark" }); await page.waitForTimeout(150);
  const q1 = await reply();
  console.log("quote 1:\n" + q1);
  for (const want of ["Full circle", "0 \\le t \\le 2\\pi", "Top half-circle", "First-quadrant quarter-circle", "\\frac{\\pi}{2}", "Curve like", "y = g(x)", "-2 \\le t \\le 3", "The rule of thumb", "your interval is right"]) assert.ok(q1.includes(want), `quote keeps “${want}”`);
  assert.ok(!/2π.*2\\pi|π2π/.test(q1), "math is not doubled (MathML + HTML)");
  assert.ok(q1.split("\n").length >= 5, "list items stay on their own lines");
  assert.deepEqual(chipProblems, [], "the Reply chip is readable glass in both themes");

  // 2. Starting and ending inside display math and the paragraph after it.
  await page.evaluate(() => getSelection().removeAllRanges());
  const two = await drag([".message.assistant p", "The rule of thumb"], [".message.assistant p", "That closes"]);
  assert.equal(two.dropped, 0);
  const q2 = await reply();
  console.log("quote 2:\n" + q2);
  assert.ok(q2.includes("\\mathbf{r}(t) = \\langle \\cos t, \\sin t, t \\rangle"), "display math quoted as its TeX");
  assert.ok(q2.includes("That closes the helix example"), "the paragraph after display math is kept");

  // 2b. Dragging on past the answer's end (over its tools, the gap and the next question) stays in the answer: the
  // highlight used to leap over the whole next question and answer.
  await page.evaluate(() => getSelection().removeAllRanges());
  const from = await page.locator(".message.assistant p", { hasText: "The rule of thumb" }).boundingBox();
  const next = await page.locator(".message.user", { hasText: "And the helix?" }).boundingBox();
  await page.mouse.move(from.x + 200, from.y + 10); await page.mouse.down();
  for (let i = 1; i <= 30; i++) await page.mouse.move(from.x + 200, from.y + 10 + (next.y + next.height / 2 - from.y - 10) * i / 30);
  const spill = await page.evaluate(() => ({ text: getSelection().toString(), lit: [...document.querySelectorAll(".katex[data-selected]")].map((k) => k.closest(".message")?.textContent?.slice(0, 20)) }));
  await page.mouse.up(); await page.waitForTimeout(200);
  assert.ok(!spill.text.includes("And the helix") && !spill.text.includes("winds once"), "the selection stays in the answer: " + JSON.stringify(spill.text.slice(-60)));
  assert.ok(spill.lit.every((t) => t?.startsWith("Picking")), "only the answer's own formulas light up");
  assert.ok(!(await reply()).includes("helix?"), "nor does the quote");

  // 2c. No painted frame shows the highlight in another message, dragging down past the answer or up past it, and a
  // triple-click on the answer's last paragraph stays in it.
  await page.evaluate(() => { window.__out = 0; window.__on = true; const home = [...document.querySelectorAll(".message.assistant .message-text")].find((e) => e.textContent.includes("Picking the interval")); const look = () => { const s = getSelection(); if (s.rangeCount && !s.isCollapsed) { const r = document.createRange(); r.selectNodeContents(home); if (r.comparePoint(s.focusNode, s.focusOffset)) window.__out++; } if (window.__on) requestAnimationFrame(() => setTimeout(look, 0)); }; look(); });
  const start = await page.locator(".message.assistant p", { hasText: "The rule of thumb" }).boundingBox();
  for (const dy of [420, -700]) {
    await page.evaluate(() => getSelection().removeAllRanges());
    await page.mouse.move(start.x + 200, start.y + 10); await page.mouse.down();
    for (let i = 1; i <= 40; i++) { await page.mouse.move(start.x + 200, Math.max(60, Math.min(780, start.y + 10 + dy * i / 40))); await page.waitForTimeout(8); }
    await page.mouse.up(); await page.waitForTimeout(100);
  }
  const lastLine = await page.locator(".message.assistant p", { hasText: "That closes" }).boundingBox();
  await page.evaluate(() => getSelection().removeAllRanges());
  await page.mouse.click(lastLine.x + 30, lastLine.y + lastLine.height / 2, { clickCount: 3 }); await page.waitForTimeout(150);
  const triple = await page.evaluate(() => { window.__on = false; return { text: getSelection().toString().trim(), out: window.__out }; });
  assert.equal(triple.text, "That closes the helix example.", "a triple-click takes the paragraph");
  assert.equal(triple.out, 0, "no frame shows the highlight outside the answer");

  // 3. A selection that starts in the middle of a word keeps exactly that part.
  await page.evaluate(() => getSelection().removeAllRanges());
  await page.evaluate(() => { const p = [...document.querySelectorAll(".message.assistant p")].find((e) => e.textContent.includes("That closes")); const t = p.firstChild; const r = document.createRange(); r.setStart(t, 5); r.setEnd(t, 13); getSelection().addRange(r); document.dispatchEvent(new MouseEvent("mouseup")); });
  await page.waitForTimeout(100);
  assert.equal(await reply(), "closes t", "a partial selection is quoted exactly");

  // 4. Bookmarks: the ✕ is hidden until its row is hovered, cannot be hit while hidden, and removing can be undone.
  await page.evaluate(() => getSelection().removeAllRanges());
  await page.locator("nav.bookmarks .chapters-rail").hover();
  const row = page.locator("nav.bookmarks .chapters-list li").first();
  await row.waitFor();
  const x = row.locator(".bookmarks-remove");
  await page.waitForTimeout(250);
  const idle = await page.evaluate(() => [...document.querySelectorAll("nav.bookmarks li:not(:hover) .bookmarks-remove")].map((e) => getComputedStyle(e).pointerEvents + "/" + getComputedStyle(e).opacity));
  assert.ok(idle.length >= 1 && idle.every((v) => v === "none/0"), "a ✕ is invisible and cannot be clicked until its row is hovered: " + idle);
  await row.hover(); await page.waitForTimeout(200);
  await page.screenshot({ path: `${shots}/2-bookmarks-hover.png` });
  const rowBox = await row.boundingBox(), xBox = await x.boundingBox();
  assert.ok(xBox.width <= 22, "the ✕ is small");
  await x.click();
  await page.waitForTimeout(150);
  await page.screenshot({ path: `${shots}/3-bookmark-removed.png` });
  assert.equal(await page.locator("nav.bookmarks .chapters-list li").count(), 2, "the row stays, offering undo");
  await page.locator("nav.bookmarks .bookmarks-undo").click();
  await page.waitForTimeout(150);
  assert.equal(await page.locator("nav.bookmarks .bookmarks-undo").count(), 0, "undo brings the row back");
  console.log("row", rowBox, "x", xBox);
  // Removing for real: ✕, then let the undo window pass.
  await row.hover(); await page.waitForTimeout(200); await x.click();
  await page.waitForTimeout(5200);
  await page.locator("nav.bookmarks .chapters-rail").hover(); await page.waitForTimeout(200);
  assert.equal(await page.locator("nav.bookmarks .chapters-rail span").count(), 1, "the bookmark is gone after the undo window");
  assert.equal(errors.length, 0, String(errors));
  console.log("reply-selection: ok");
} finally { await close(); await browser.close(); }
