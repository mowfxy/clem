import { memo, useEffect, useLayoutEffect, useState } from "react";
import { Icon } from "../Icons";
import { quotePlace } from "./jump";
import { answerOf, answerRange, quoteText, selectionEnd } from "./selection-quote";

export type ReplySelection = { text: string; messageId?: string; place?: number };

/** The Reply chip beside text selected in an answer. It keeps its own state: held by the app, every press and release of
 *  the mouse drew the whole window again, which made selecting text feel slow. */
export const ReplyPick = memo(function ReplyPick({ tab, onReply }: { tab: string; onReply: (pick: ReplySelection) => void }) {
  const [pick, setPick] = useState<(ReplySelection & { x: number; y: number }) | null>(null);
  useLayoutEffect(() => setPick(null), [tab]);
  useEffect(() => {
    let dragging = false, frame = 0;
    // The quote of the selection last read, kept so following a scroll only moves the chip and never re-reads the page.
    let last: { start: Node; startAt: number; end: Node; endAt: number; kept: Range; text: string; messageId?: string; place?: number } | null = null;
    /** The chip for the selection as it is now: beside where the drag ended, off the text the pointer is on (below the
     *  last line, or above the first when the drag went upward), kept clear of the title bar, the chat box and the
     *  window's edges. None when nothing in an answer is selected, or the selection's end is scrolled out of view. */
    const place = () => {
      const sel = window.getSelection();
      const range = sel && sel.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0) : null;
      if (!sel || !range) { last = null; return null; }
      if (!last || last.start !== range.startContainer || last.startAt !== range.startOffset || last.end !== range.endContainer || last.endAt !== range.endOffset) {
        const answer = answerOf(range);
        if (!answer) { last = null; return null; }
        const kept = answerRange(range, answer);
        last = { start: range.startContainer, startAt: range.startOffset, end: range.endContainer, endAt: range.endOffset, kept, text: quoteText(kept), place: quotePlace(kept, answer), messageId: answer.closest("[data-message-id]")?.getAttribute("data-message-id") || undefined };
      }
      if (!last.text) return null;
      const { box, backward } = selectionEnd(sel, last.kept);
      const top = Math.max(document.querySelector(".workspace-top")?.getBoundingClientRect().bottom ?? 0, 0) + 6;
      const bottom = Math.min(innerHeight, document.querySelector(".chat-composer")?.getBoundingClientRect().top ?? innerHeight) - 6;
      if (box.bottom < top || box.top > bottom) return null;
      const y = backward ? box.top - 40 : box.bottom + 8;
      return { text: last.text.slice(0, 8000), messageId: last.messageId, place: last.place, x: Math.min(innerWidth - 96, Math.max(8, (backward ? box.left : box.right) - 40)), y: Math.min(bottom - 32, Math.max(top, y)) };
    };
    // Read once the drag is over (mouse up, or a key that changes the selection), never while it is under way: the chip
    // appearing mid-drag would sit under the pointer. The quote is read from the page (src/chat/selection-quote.ts),
    // not Selection.toString(), which tripled every formula and lost the line breaks.
    const read = () => setTimeout(() => { if (!dragging) setPick(place()); }, 0);
    const down = (e: MouseEvent) => { if (e.button === 0 && !(e.target as Element | null)?.closest?.(".reply-pick")) { dragging = true; setPick(null); } };
    const up = () => { dragging = false; read(); };
    // Scrolling carries the chip along with the selection (it used to vanish), and brings it back when the selection
    // scrolls into view again.
    const follow = () => {
      if (dragging || !last) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setPick(place()));
    };
    document.addEventListener("mousedown", down, true); document.addEventListener("mouseup", up); document.addEventListener("keyup", read); window.addEventListener("scroll", follow, true);
    return () => { cancelAnimationFrame(frame); document.removeEventListener("mousedown", down, true); document.removeEventListener("mouseup", up); document.removeEventListener("keyup", read); window.removeEventListener("scroll", follow, true); };
  }, []);
  if (!pick) return null;
  return <button type="button" className="reply-pick" style={{ left: pick.x, top: pick.y }} onMouseDown={(e) => e.preventDefault()} onClick={() => { onReply(pick); window.getSelection()?.removeAllRanges(); setPick(null); }}><Icon name="chat" size={14} />Reply</button>;
});
