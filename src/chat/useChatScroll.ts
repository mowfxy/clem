import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

/** How close to the end counts as "at the latest message", in pixels. */
const NEAR_END = 96;

/** The element the conversation scrolls in: the workspace on the desktop, the page in a browser. */
function scrollerOf(node: Element | null): HTMLElement | null {
  if (!node) return null;
  for (let el = node.parentElement; el; el = el.parentElement) {
    const overflow = getComputedStyle(el).overflowY;
    if (/(auto|scroll)/.test(overflow)) return el;
  }
  return (document.scrollingElement as HTMLElement | null) ?? null;
}

/**
 * Where the person left each chat: the message at the top of the view and how far into it, or the distance from the
 * end where that message is not in the page (an older page of the main thread). `end`: they were at the latest message.
 */
type Spot = { end: boolean; id?: string; offset?: number; fromEnd: number };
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
  writeTimer = window.setTimeout(() => { try { localStorage.setItem(SPOTS_KEY, JSON.stringify(Object.fromEntries(all))); } catch { /* full or blocked: kept for this run */ } }, 300);
}

function viewTop(el: HTMLElement) {
  return el === document.scrollingElement ? 0 : el.getBoundingClientRect().top;
}

/** The spot the view is at now: the first message whose bottom is below the top of the view. */
function spotNow(el: HTMLElement, list: HTMLElement): Spot {
  const fromEnd = Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight);
  if (fromEnd < NEAR_END) return { end: true, fromEnd: 0 };
  const top = viewTop(el);
  for (const node of list.querySelectorAll<HTMLElement>("[data-message-id]")) {
    const r = node.getBoundingClientRect();
    if (r.bottom > top + 1) return { end: false, id: node.dataset.messageId, offset: r.top - top, fromEnd };
  }
  return { end: false, fromEnd };
}

const quiet = () =>
  document.documentElement.dataset.quiet === "true" || matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Keeps a conversation where the person expects it: a chat opens where they left it (at its latest message if they
 * were there or never opened it), a sent message brings the
 * view to the end, and a streaming answer is followed while the person stays at the end. Scrolling up to read stops
 * the following until they come back down or press "Jump to latest" (`away` says when to offer it).
 */
export function useChatScroll(chatId: string | null, messageCount: number, lastQuestion: string | undefined) {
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
    const node = spot.id ? list.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(spot.id)}"]`) : null;
    if (node) el.scrollTop += node.getBoundingClientRect().top - viewTop(el) - (spot.offset ?? 0);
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
      // Anything but the hold moving the view (the person, a jump to a message) ends the hold.
      if (pin.current && Math.abs(el.scrollTop - pinnedAt.current) > 2) pin.current = null;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { const list = messages.current; if (open.current && list?.isConnected && list.querySelector("[data-message-id]")) keepSpot(open.current, spotNow(el, list)); });
      const up = el.scrollTop < lastTop.current - 1;
      lastTop.current = el.scrollTop;
      if (performance.now() < settling.current || pin.current) return;
      const end = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_END;
      if (!end && follow.current && !up) return;
      follow.current = end;
      setAway((was) => (was === !end ? was : !end));
    };
    // The person taking hold of the view (wheel, touch, keys, or grabbing the scrollbar) ends the hold.
    const release = () => { pin.current = null; };
    const press = (e: Event) => { release(); if ((e as PointerEvent).pointerType !== "touch") pressed.current = true; };
    const lift = () => {
      if (!pressed.current) return;
      pressed.current = false;
      if (follow.current && performance.now() >= settling.current) snap(el);
    };
    target.addEventListener("scroll", onScroll, { passive: true });
    for (const t of ["wheel", "touchstart", "keydown"]) el.addEventListener(t, release, { passive: true });
    el.addEventListener("pointerdown", press, { passive: true });
    addEventListener("pointerup", lift); addEventListener("pointercancel", lift); addEventListener("blur", lift);
    return () => {
      cancelAnimationFrame(frame); target.removeEventListener("scroll", onScroll);
      for (const t of ["wheel", "touchstart", "keydown"]) el.removeEventListener(t, release);
      el.removeEventListener("pointerdown", press);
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
    if (!spot || spot.end) {
      pin.current = null;
      follow.current = true;
      setAway(false);
      if (el) snap(el);
      return;
    }
    follow.current = false;
    setAway(true);
    pin.current = spot;
    hold();
    const done = window.setTimeout(() => { pin.current = null; }, 2500);
    return () => { clearTimeout(done); pin.current = null; };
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
