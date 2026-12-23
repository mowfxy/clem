import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

/** How close to the end counts as "at the latest message", in pixels. */
const NEAR_END = 96;

/** The element the conversation scrolls in: the workspace on the desktop, the page in a browser. */
export function scrollerOf(node: Element | null): HTMLElement | null {
  if (!node) return null;
  for (let el = node.parentElement; el; el = el.parentElement) {
    const overflow = getComputedStyle(el).overflowY;
    if (/(auto|scroll)/.test(overflow)) return el;
  }
  return (document.scrollingElement as HTMLElement | null) ?? null;
}

/**
 * Where the person left each chat: the message at the top of the view, the block inside it their eyes were on (`path`,
 * child by child from the message, `at` from the top of the view), and how far into the message that was, for when the
 * block is gone. A figure above the block may draw at another height next time; the block still lands where it was.
 * `end`: they were at the latest message.
 */
export type Spot = { end: boolean; id?: string; offset?: number; path?: number[]; at?: number; fromEnd: number };
const SPOTS_KEY = "clem.chat-scroll";
const SPOTS_MAX = 300;
let spots: Map<string, Spot> | null = null;
let writeTimer = 0;
function readSpots(): Map<string, Spot> {
  if (spots) return spots;
  try { spots = new Map(Object.entries(JSON.parse(localStorage.getItem(SPOTS_KEY) || "{}") as Record<string, Spot>)); }
  catch { spots = new Map(); }
  return spots;
}
function keepSpot(chatId: string, spot: Spot) {
  const all = readSpots();
  all.delete(chatId);
  all.set(chatId, spot);
  while (all.size > SPOTS_MAX) all.delete(all.keys().next().value as string);
  clearTimeout(writeTimer);
  writeTimer = window.setTimeout(writeSpots, 300);
}
function writeSpots() {
  clearTimeout(writeTimer);
  writeTimer = 0;
  try { localStorage.setItem(SPOTS_KEY, JSON.stringify(Object.fromEntries(readSpots()))); } catch { /* full or blocked: kept for this run */ }
}
if (typeof window !== "undefined") window.addEventListener("pagehide", () => { if (writeTimer) writeSpots(); });

/** The message a chat will open on, so it is on the page from the first frame; none where it opens at its latest. */
export function opensOn(chatId: string | null | undefined): string | undefined {
  const spot = chatId ? readSpots().get(chatId) : undefined;
  return spot && !spot.end ? spot.id : undefined;
}

const JUMP = "clem:chat-jump";
/** Said before the app itself scrolls a chat to something, so the view is let go: not held, not pulled to the end. */
export function letGo() { window.dispatchEvent(new Event(JUMP)); }

function viewTop(el: HTMLElement) {
  return el === document.scrollingElement ? 0 : el.getBoundingClientRect().top;
}

/** Blocks read as one piece: the place is kept against the whole block, not something inside it. */
const WHOLE = /^(P|PRE|H[1-6]|LI|TR|BLOCKQUOTE|FIGURE|IFRAME|CANVAS|IMG|SVG|BUTTON)$/i;
/** The block of a message at the top of the view. */
function lineAt(message: HTMLElement, top: number): { path: number[]; at: number } {
  const path: number[] = [];
  let node: Element = message;
  while (path.length < 12 && !WHOLE.test(node.tagName) && node.getBoundingClientRect().top < top) {
    const next = [...node.children].findIndex((c) => { const r = c.getBoundingClientRect(); return r.height > 0 && r.bottom > top + 1; });
    if (next < 0) break;
    path.push(next);
    node = node.children[next];
  }
  return { path, at: node.getBoundingClientRect().top - top };
}
/** How far the view is from the saved spot, or null while its message is not on the page. */
function offBy(list: HTMLElement, spot: Spot, top: number): number | null {
  const message = spot.id ? list.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(spot.id)}"]`) : null;
  if (!message) return null;
  let node: Element | undefined = spot.path ? message : undefined;
  for (const i of spot.path ?? []) node = node?.children[i];
  return node ? node.getBoundingClientRect().top - top - (spot.at ?? 0) : message.getBoundingClientRect().top - top - (spot.offset ?? 0);
}

/** The spot the view is at now: the first message whose bottom is below the top of the view. */
function spotNow(el: HTMLElement, list: HTMLElement): Spot {
  const fromEnd = Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight);
  if (fromEnd < NEAR_END) return { end: true, fromEnd: 0 };
  const top = viewTop(el);
  // Messages run down the page in order, so the one at the top is found in a few looks however long the chat is.
  const all = list.querySelectorAll<HTMLElement>("[data-message-id]");
  let low = 0, high = all.length;
  while (low < high) { const mid = (low + high) >> 1; if (all[mid].getBoundingClientRect().bottom > top + 1) high = mid; else low = mid + 1; }
  const node = all[low];
  return node ? { end: false, id: node.dataset.messageId, offset: node.getBoundingClientRect().top - top, ...lineAt(node, top), fromEnd } : { end: false, fromEnd };
}

const quiet = () =>
  document.documentElement.dataset.quiet === "true" || matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Keeps a conversation where the person expects it: a chat opens where they left it (at its latest message if they
 * were there or never opened it), a sent message brings the
 * view to the end, and a streaming answer is followed while the person stays at the end. Scrolling up to read stops
 * the following until they come back down or press "Jump to latest" (`away` says when to offer it).
 * `has`: whether a message is still in the chat; one trimmed away since leaves nothing to go back to.
 */
export function useChatScroll(chatId: string | null, messageCount: number, lastQuestion: string | undefined, has?: (id: string) => boolean) {
  const messages = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  // Until this time a smooth scroll to the end is under way: its in-between positions are not the person scrolling up.
  const settling = useRef(0);
  const [away, setAway] = useState(false);
  // Where the view was at the last scroll. While following, the end getting further away without the view having moved
  // up is content arriving (older messages filling in as a chat opens), not the person leaving the end.
  const lastTop = useRef(0);
  const snap = (el: HTMLElement) => { el.scrollTop = el.scrollHeight; lastTop.current = el.scrollTop; };
  // While a reopened chat settles (pictures, visuals and code laying out), the view is held on the saved message.
  const pin = useRef<Spot | null>(null);
  const pinnedAt = useRef(0);
  // While a mouse button is held in the chat (selecting text, dragging the scrollbar) a streaming answer is not
  // followed: moving the text under the pointer stretched the selection and fought the drag. It catches up on release.
  const pressed = useRef(false);
  // When the person last did something that can scroll. The view moving up without it is the list correcting its row
  // heights or content above changing size, and must not stop the following (the chat would then open mid-way).
  const touched = useRef(0);
  const hasRef = useRef(has);
  hasRef.current = has;

  const toEnd = useCallback((smooth = false) => {
    const el = scrollerOf(messages.current);
    if (!el) return;
    pin.current = null;
    follow.current = true;
    setAway(false);
    const glide = smooth && !quiet();
    settling.current = glide ? performance.now() + 1500 : 0;
    el.scrollTo({ top: el.scrollHeight, behavior: glide ? "smooth" : "auto" });
    if (!glide) return;
    // The glide aims at the end as it was when it started; content that grew meanwhile (a streaming answer) is caught
    // up with when it comes to rest (or after a moment, where scrollend is not supported).
    const target: HTMLElement | Window = el === document.scrollingElement ? window : el;
    let done = false;
    const finish = () => { done = true; target.removeEventListener("scrollend", land); for (const t of ["wheel", "touchmove", "keydown"]) el.removeEventListener(t, takeOver); };
    const land = () => {
      if (done) return;
      finish();
      settling.current = 0;
      follow.current = true;
      setAway(false);
      snap(el);
    };
    // The person scrolling during the glide takes over: it stops where they leave it, without a snap at the end.
    const takeOver = () => { if (done) return; finish(); settling.current = 0; el.scrollTo({ top: el.scrollTop }); };
    target.addEventListener("scrollend", land, { once: true });
    for (const t of ["wheel", "touchmove", "keydown"]) el.addEventListener(t, takeOver, { passive: true });
    setTimeout(land, 1500);
  }, []);

  // The chat on screen, for saving where the person is (a listener from the chat before may still fire once).
  const open = useRef(chatId);
  const hold = useCallback(() => {
    const spot = pin.current, list = messages.current, el = scrollerOf(list);
    if (!spot || !list || !el) return;
    const off = offBy(list, spot, viewTop(el));
    if (off !== null) { if (Math.abs(off) >= 1) el.scrollTop += off; }
    else el.scrollTop = el.scrollHeight - el.clientHeight - spot.fromEnd;
    pinnedAt.current = el.scrollTop;
  }, []);

  // Watching the scroller: whether the person is at the end decides whether the answer is followed, and where they
  // are is kept for the next time the chat opens.
  useEffect(() => {
    const el = scrollerOf(messages.current);
    if (!el) return;
    const target: HTMLElement | Window = el === document.scrollingElement ? window : el;
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      // Only where the person is gets saved: not the in-between positions of a chat still opening on its saved place,
      // and not a followed chat's end moving away for a moment as content arrives.
      frame = requestAnimationFrame(() => {
        const list = messages.current;
        if (pin.current || !open.current || !list?.isConnected || !list.querySelector("[data-message-id]")) return;
        keepSpot(open.current, follow.current ? { end: true, fromEnd: 0 } : spotNow(el, list));
      });
      const up = el.scrollTop < lastTop.current - 1 && (pressed.current || performance.now() - touched.current < 1500);
      lastTop.current = el.scrollTop;
      if (performance.now() < settling.current || pin.current) return;
      const end = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_END;
      if (!end && follow.current && !up) return;
      follow.current = end;
      setAway((was) => (was === !end ? was : !end));
    };
    // The person taking hold of the view (wheel, touch, keys, or grabbing the scrollbar) ends the hold.
    const release = () => { pin.current = null; touched.current = performance.now(); };
    // Keys count wherever they are pressed (Page up in the message box scrolls the chat too).
    const key = () => { touched.current = performance.now(); };
    const jump = () => { release(); follow.current = false; };
    const press = (e: Event) => { release(); if ((e as PointerEvent).pointerType !== "touch") pressed.current = true; };
    const lift = () => {
      if (!pressed.current) return;
      pressed.current = false;
      touched.current = performance.now();
      if (follow.current && performance.now() >= settling.current) snap(el);
    };
    target.addEventListener("scroll", onScroll, { passive: true });
    for (const t of ["wheel", "touchstart", "keydown"]) el.addEventListener(t, release, { passive: true });
    el.addEventListener("pointerdown", press, { passive: true });
    el.addEventListener("touchmove", release, { passive: true });
    addEventListener("keydown", key, true); addEventListener(JUMP, jump);
    addEventListener("pointerup", lift); addEventListener("pointercancel", lift); addEventListener("blur", lift);
    return () => {
      cancelAnimationFrame(frame); target.removeEventListener("scroll", onScroll);
      for (const t of ["wheel", "touchstart", "keydown"]) el.removeEventListener(t, release);
      el.removeEventListener("pointerdown", press);
      el.removeEventListener("touchmove", release);
      removeEventListener("keydown", key, true); removeEventListener(JUMP, jump);
      removeEventListener("pointerup", lift); removeEventListener("pointercancel", lift); removeEventListener("blur", lift);
    };
  }, [chatId, messageCount > 0]);

  // Growing content (a streamed answer, a picture that loads, a visual that draws) stays in view while followed, and a
  // reopened chat stays on the message the person was reading while it settles.
  useEffect(() => {
    const list = messages.current;
    if (!list || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (pin.current) { hold(); return; }
      if (!follow.current || pressed.current) return;
      const el = scrollerOf(list);
      if (!el) return;
      // During a glide to the end the glide carries on; the end it aims for is caught up with when it finishes.
      if (performance.now() >= settling.current) snap(el);
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, [chatId, messageCount > 0, hold]);

  // A chat opens where the person left it: on the message they were reading, or at the latest message if they were
  // there (or have never opened it).
  useLayoutEffect(() => {
    open.current = chatId;
    const spot = chatId ? readSpots().get(chatId) : undefined;
    const el = scrollerOf(messages.current);
    if (!spot || spot.end || (spot.id && hasRef.current && !hasRef.current(spot.id))) {
      pin.current = null;
      settling.current = 0;
      follow.current = true;
      setAway(false);
      if (el) snap(el);
      return;
    }
    follow.current = false;
    setAway(true);
    pin.current = spot;
    settling.current = 0;
    hold();
    // Each frame while it settles: the entry animation and rows finding their height move the line without the list
    // itself changing size.
    let frame = 0;
    const until = performance.now() + 2500;
    const keep = () => { if (!pin.current) return; if (performance.now() > until) { pin.current = null; return; } hold(); frame = requestAnimationFrame(keep); };
    frame = requestAnimationFrame(keep);
    return () => { cancelAnimationFrame(frame); pin.current = null; };
  }, [chatId, hold]);

  // Messages that arrive after the chat opened (a chat still loading) are placed by the hold too.
  useLayoutEffect(() => { if (pin.current) hold(); }, [messageCount > 0, hold]);

  // The person's own message (a new one, a retry or an edit) always brings the view down to it.
  const seen = useRef({ chatId, lastQuestion });
  useEffect(() => {
    const before = seen.current;
    seen.current = { chatId, lastQuestion };
    if (before.chatId === chatId && lastQuestion && lastQuestion !== before.lastQuestion) toEnd(true);
  }, [chatId, lastQuestion, toEnd]);

  return { messages, away, toEnd };
}
