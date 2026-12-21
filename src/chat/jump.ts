// Jumping back to an earlier message in the open chat: from a reply's quote chip (to the answer it quoted) and from
// the bookmarks in the chat's top-right corner. The message scrolls into view and glows for a moment; a quote's own
// words are also marked, when they can be found in the rendered answer.

import { letGo } from "./useChatScroll";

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

/** The quote's words inside the answer, as a range over its text (null when maths or formatting splits them). */
function rangeOf(root: HTMLElement, text: string): Range | null {
  const needle = squash(text).slice(0, 200);
  if (needle.length < 2) return null;
  const nodes: Text[] = [], walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    // KaTeX keeps a hidden copy of each formula for screen readers; its text is not what the person selected.
    acceptNode: (n) => n.parentElement?.closest(".katex-mathml, annotation") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  for (let n = walk.nextNode(); n; n = walk.nextNode()) nodes.push(n as Text);
  // One string of the answer's visible text, with every run of spaces folded to one, and where each character came from.
  let flat = "";
  const from: { node: Text; at: number }[] = [];
  for (const node of nodes) for (let i = 0; i < node.data.length; i++) {
    const ch = /\s/.test(node.data[i]) ? " " : node.data[i];
    if (ch === " " && flat.endsWith(" ")) continue;
    flat += ch; from.push({ node, at: i });
  }
  const start = flat.indexOf(needle);
  if (start < 0) return null;
  const a = from[start], b = from[start + needle.length - 1];
  const range = document.createRange();
  range.setStart(a.node, a.at); range.setEnd(b.node, b.at + 1);
  return range;
}

let clearing: number | undefined;
/** Scrolls to a message and makes it glow; `text` also marks those words. False when it is not on the page. */
export function jumpTo(el: HTMLElement | null, text?: string): boolean {
  if (!el) return false;
  document.querySelectorAll(".message-flash").forEach((x) => x.classList.remove("message-flash"));
  void el.offsetWidth; // restart the glow when the same message is pressed twice
  el.classList.add("message-flash");
  const highlights = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
  const Highlight = (window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
  const body = el.querySelector<HTMLElement>(".message-text");
  const range = text && body ? rangeOf(body, text) : null;
  // A quote scrolls to its own words (the answer may be long); anything else to the message's start.
  const target = range?.startContainer.parentElement;
  letGo();
  (target || el).scrollIntoView({ behavior: quiet() ? "auto" : "smooth", block: target ? "center" : "start" });
  if (range && highlights && Highlight) highlights.set("clem-quote", new Highlight(range));
  clearTimeout(clearing);
  clearing = window.setTimeout(() => { el.classList.remove("message-flash"); highlights?.delete("clem-quote"); }, 2600);
  return true;
}
