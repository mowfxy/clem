// Jumping back to an earlier message in the open chat: from a reply's quote chip (to the part of the answer it
// quoted, with nothing marked) and from the bookmarks in the chat's top-right corner (to the message, which glows).

import { letGo, scrollerOf } from "./useChatScroll";

const quiet = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.quiet === "true";
const squash = (s: string) => s.replace(/\s+/g, " ").trim();
const messageEl = (id: string) => document.querySelector<HTMLElement>(`.messages [data-message-id="${CSS.escape(id)}"]`);

/** The answer a quote came from: by its id, else (quotes sent before ids were kept) the answer that shows its words. */
export function findQuoted(id: string | undefined, text?: string): HTMLElement | null {
  const byId = id ? messageEl(id) : null;
  if (byId || !text) return byId;
  const needle = squash(text).slice(0, 80);
  if (!needle) return null;
  const answers = [...document.querySelectorAll<HTMLElement>(".messages .message.assistant")].reverse();
  return answers.find((a) => squash(a.querySelector<HTMLElement>(".message-text")?.innerText || "").includes(needle)) || null;
}

const LETTER = /[\p{L}\p{N}]/u;
const lettersOf = (s: string) => [...s].filter((c) => LETTER.test(c)).join("");
type Place = { node: Node; at: number };

/**
 * An answer's letters and digits in reading order, and where each one sits. A quote is not the page's text character
 * for character (src/chat/selection-quote.ts writes bullets, line breaks, table bars and each formula as its TeX), but
 * its letters are the same ones in the same order, so that is what the two are compared by. What a quote leaves out
 * (buttons, a code block's header) is left out here too.
 */
function lettersIn(root: HTMLElement): { text: string; from: Place[] } {
  let text = "";
  const from: Place[] = [];
  const add = (s: string, node: Node, each: boolean) => {
    let at = 0;
    for (const c of s) { if (LETTER.test(c)) { text += c; for (let i = 0; i < c.length; i++) from.push({ node, at: each ? at : -1 }); } at += c.length; }
  };
  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) { add((node as Text).data, node, true); return; }
    if (!(node instanceof HTMLElement || node instanceof SVGElement)) return;
    if (node.matches(".katex-display, .katex")) {
      const tex = node.getAttribute("data-tex") ?? node.querySelector("[data-tex]")?.getAttribute("data-tex") ?? node.querySelector(".katex-html")?.textContent ?? "";
      add(tex, node, false);
      return;
    }
    const style = getComputedStyle(node);
    if (style.display === "none" || style.userSelect === "none" || node.getAttribute("aria-hidden") === "true") return;
    node.childNodes.forEach(visit);
  };
  root.childNodes.forEach(visit);
  return { text, from };
}

/** Where in its answer a selection starts, counted in letters: tells apart words the answer says more than once. */
export function quotePlace(range: Range, answer: HTMLElement): number {
  const { from } = lettersIn(answer);
  let low = 0, high = from.length;
  while (low < high) {
    const mid = (low + high) >> 1, { node, at } = from[mid];
    const before = at < 0 ? range.comparePoint(node, 0) < 0 : range.comparePoint(node, at) < 0;
    if (before) low = mid + 1; else high = mid;
  }
  return low;
}

/** The quoted part of the answer: the match nearest `place`, or `place` itself when the words are no longer there. */
function quotedPart(root: HTMLElement, text: string, place?: number): Range | null {
  const { text: page, from } = lettersIn(root);
  if (!page) return null;
  const nearest = (needle: string) => {
    let best = -1;
    for (let i = page.indexOf(needle); i >= 0; i = page.indexOf(needle, i + 1)) {
      if (best < 0 || (place !== undefined && Math.abs(i - place) < Math.abs(best - place))) best = i;
      if (place === undefined) break;
    }
    return best;
  };
  const all = lettersOf(text);
  // The whole quote, then its opening words, then any one of its lines.
  const tries = [all, all.slice(0, 60), all.slice(0, 24), ...text.split("\n").map(lettersOf).filter((l) => l.length >= 8)].filter(Boolean);
  let start = -1, length = 1;
  for (const needle of tries) { start = nearest(needle); if (start >= 0) { length = needle.length; break; } }
  if (start < 0) { if (place === undefined) return null; start = Math.min(place, page.length - 1); }
  const a = from[start], b = from[Math.min(start + length, from.length) - 1];
  const range = document.createRange();
  if (a.at < 0) range.setStartBefore(a.node); else range.setStart(a.node, a.at);
  if (b.at < 0) range.setEndAfter(b.node); else range.setEnd(b.node, b.at + 1);
  return range;
}

/** Scrolls the chat to an answer's quoted part, and nothing else: no glow and no marks. False when the answer is not on
 *  the page. The part sits in the middle of the view, or starts near its top when it is taller than that. */
export function jumpToQuote(el: HTMLElement | null, text?: string, place?: number): boolean {
  if (!el) return false;
  const scroller = scrollerOf(el);
  let part: Range | null = null;
  for (const body of el.querySelectorAll<HTMLElement>(".message-text")) if ((part = quotedPart(body, text || "", place))) break;
  if (!part || !scroller) { letGo(); el.scrollIntoView({ behavior: quiet() ? "auto" : "smooth", block: "start" }); return true; }
  const range = part, page = scroller === document.scrollingElement;
  /** How far the view is from where the part should be. */
  const off = () => {
    const box = range.getBoundingClientRect(), top = page ? 0 : scroller.getBoundingClientRect().top, height = scroller.clientHeight;
    return box.top - top - Math.max(height * 0.2, (height - box.height) / 2);
  };
  letGo();
  scroller.scrollBy({ top: off(), behavior: quiet() ? "auto" : "smooth" });
  // Pictures, figures and rows that find their height on the way move the part: settle on it once the glide has stopped,
  // unless the person has taken hold of the view.
  let held = false, last = scroller.scrollTop, still = 0;
  const until = performance.now() + 3000, hands = ["wheel", "touchstart", "pointerdown", "keydown"];
  const hold = () => { held = true; };
  for (const t of hands) addEventListener(t, hold, { capture: true, passive: true });
  const done = () => { for (const t of hands) removeEventListener(t, hold, true); };
  const settle = () => {
    if (held || !range.startContainer.isConnected || performance.now() > until) { done(); return; }
    still = Math.abs(scroller.scrollTop - last) < 1 ? still + 1 : 0;
    last = scroller.scrollTop;
    if (still >= 8) {
      const by = off();
      if (Math.abs(by) > 24) { scroller.scrollBy({ top: by, behavior: "auto" }); if (Math.abs(scroller.scrollTop - last) < 1) { done(); return; } still = 0; }
    }
    requestAnimationFrame(settle);
  };
  requestAnimationFrame(settle);
  return true;
}

let clearing: number | undefined;
/** Scrolls to the start of a message and makes it glow. False when it is not on the page. */
export function jumpTo(el: HTMLElement | null): boolean {
  if (!el) return false;
  document.querySelectorAll(".message-flash").forEach((x) => x.classList.remove("message-flash"));
  void el.offsetWidth; // restart the glow when the same message is pressed twice
  el.classList.add("message-flash");
  letGo();
  el.scrollIntoView({ behavior: quiet() ? "auto" : "smooth", block: "start" });
  clearTimeout(clearing);
  clearing = window.setTimeout(() => el.classList.remove("message-flash"), 2600);
  return true;
}
