import { useEffect, useRef, useState } from "react";
import { plainText } from "../../core/chat-title";
import type { Message } from "../../core/types";
import { Icon } from "../Icons";
import { jumpTo } from "./jump";
import "./chapters.css";

const anchor = (id: string) => document.querySelector<HTMLElement>(`.messages [data-message-id="${CSS.escape(id)}"]`);

/** The nearest scrolling ancestor, or null when the page itself scrolls. */
function scroller(from: HTMLElement | null) {
  for (let el = from?.parentElement; el; el = el.parentElement) {
    const { overflowY } = getComputedStyle(el);
    if ((overflowY === "auto" || overflowY === "scroll") && el.scrollHeight > el.clientHeight) return el;
  }
  return null;
}

/** A message's name in the list: its first heading or line, read as plain text. */
export function bookmarkName(m: Pick<Message, "content" | "role">) {
  const heading = /^#{1,4}\s+(.+)$/m.exec(m.content)?.[1];
  const line = plainText(heading || m.content).split(/\n/).map((l) => l.trim()).find(Boolean) || (m.role === "user" ? "Your message" : "Clem’s answer");
  return line.length > 70 ? line.slice(0, 68).trimEnd() + "…" : line;
}

/** The messages the person bookmarked, pinned to the chat's top-right corner: the chapters rail's twin on the other
 *  side. One bar per bookmark, the last one scrolled past lit; hovering or clicking lists them, and choosing one
 *  scrolls back to it. `reveal` renders the whole chat first when the message is not on the page yet. */
export function Bookmarks({ messages, reveal, onRemove }: { messages: Message[]; reveal: () => void; onRemove: (id: string) => void }) {
  const marks = messages.filter((m) => m.bookmark);
  const [current, setCurrent] = useState(-1);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLElement>(null);
  const closing = useRef<number | undefined>(undefined);
  const key = marks.map((m) => m.id).join(" ");

  useEffect(() => {
    if (!marks.length) return;
    const box = scroller(root.current);
    const update = () => {
      const line = (box ? box.getBoundingClientRect().top : 0) + 140;
      let at = -1;
      marks.forEach((m, i) => { const el = anchor(m.id); if (el && el.getBoundingClientRect().top <= line) at = i; });
      setCurrent(at);
    };
    update();
    const target: HTMLElement | Window = box ?? window;
    target.addEventListener("scroll", update, { passive: true });
    addEventListener("resize", update);
    return () => { target.removeEventListener("scroll", update); removeEventListener("resize", update); };
  }, [key]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    const onDown = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    addEventListener("keydown", onKey);
    addEventListener("pointerdown", onDown);
    return () => { removeEventListener("keydown", onKey); removeEventListener("pointerdown", onDown); };
  }, [open]);

  useEffect(() => () => clearTimeout(closing.current), []);

  if (!marks.length) return null;
  const go = (m: Message) => {
    setOpen(false);
    if (jumpTo(anchor(m.id))) return;
    reveal();
    // The rest of the chat renders on the next frames; try again once it is there.
    let tries = 0;
    const retry = () => { if (!jumpTo(anchor(m.id)) && ++tries < 20) setTimeout(retry, 50); };
    setTimeout(retry, 30);
  };
  const show = () => { clearTimeout(closing.current); setOpen(true); };
  const hide = () => { clearTimeout(closing.current); closing.current = window.setTimeout(() => setOpen(false), 180); };

  return (
    <div className="chapters-pin">
      <nav ref={root} className={`chapters bookmarks ${open ? "open" : ""}`} aria-label="Bookmarks" onMouseEnter={show} onMouseLeave={hide}>
        <button type="button" className="chapters-rail" aria-expanded={open} aria-label={`Bookmarks, ${marks.length}`} onClick={() => setOpen((o) => !o)}>
          {marks.map((m, i) => <span key={m.id} className={i === current ? "on" : ""} />)}
        </button>
        {open && (
          <ol className="chapters-list">
            {marks.map((m, i) => (
              <li key={m.id}>
                <button type="button" className={i === current ? "on" : ""} aria-current={i === current ? "true" : undefined} onClick={() => go(m)}>
                  <span className="chapters-dash" aria-hidden="true" />
                  <span className="chapters-name">{bookmarkName(m)}</span>
                </button>
                <button type="button" className="bookmarks-remove" aria-label={`Remove bookmark: ${bookmarkName(m)}`} onClick={() => onRemove(m.id)}><Icon name="close" size={12} /></button>
              </li>
            ))}
          </ol>
        )}
      </nav>
    </div>
  );
}
