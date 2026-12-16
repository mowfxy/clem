import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "../Icons";

/** A small text-only pick list in Clem's menu style (src/popups.css): the trigger shows the current choice, the menu
 *  ticks it. Used where a native <select> would otherwise appear. */
export function PickMenu<T extends string>({ label, value, options, onChange, placeholder }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void; /** Shown on the trigger while `value` is none of the options (an action menu: "Move to…"). */ placeholder?: string }) {
  const id = useId(), menu = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null);
  // Inside a modal dialog (Settings) everything outside it is inert, so the menu goes in the dialog; else in the body.
  const [host, setHost] = useState<Element | null>(null);
  useLayoutEffect(() => setHost(button.current?.closest("dialog") || document.body), []);
  const current = options.find((o) => o.value === value) || (placeholder === undefined ? options[0] : { value, label: placeholder });
  /** Puts the menu where it belongs before it opens (a click handler runs before the popover shows). Its "toggle" event
   *  comes a frame late, so placing it there let the menu be seen in one spot and then jump to another. */
  const place = () => {
    const el = menu.current, rect = button.current?.getBoundingClientRect();
    if (!el || !rect) return;
    // Laid out unseen for a moment: as wide as its longest choice (up to a limit, then "…").
    el.style.visibility = "hidden"; el.style.display = "block";
    const width = el.offsetWidth, height = el.offsetHeight;
    el.style.visibility = el.style.display = "";
    // Lined up with the trigger's right edge and kept inside the window; above the trigger when there is no room below.
    el.style.left = `${Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))}px`;
    el.style.top = `${rect.bottom + 6 + height > window.innerHeight - 8 ? Math.max(8, rect.top - 6 - height) : rect.bottom + 6}px`;
  };
  return <>
    <button ref={button} type="button" className="pick-trigger" aria-label={`${label}: ${current.label}`} popoverTarget={id} onClick={place}>{current.label}<Icon name="down" size={13} /></button>
    {host && createPortal(<div id={id} ref={menu} popover="auto" role="menu" aria-label={label} className="chat-options history-filter-menu pick-menu">
      {options.map((o) => <button key={o.value} role="menuitemradio" aria-checked={o.value === value} onClick={() => { menu.current?.hidePopover(); onChange(o.value); }}>
        <span className="history-filter-check" aria-hidden="true">{o.value === value ? "✓" : ""}</span><span className="pick-label" title={o.label}>{o.label}</span>
      </button>)}
    </div>, host)}
  </>;
}
