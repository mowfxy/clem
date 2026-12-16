import type { CSSProperties, ReactNode } from "react";
import { Icon } from "../Icons";
import { MAX_TABS } from "./tabs";
import "./tabs.css";

export type ShownTab = { id: string; name: string; mark: ReactNode; /** Clem is answering in it. */ working?: boolean; /** An answer landed there while the person was elsewhere. */ unseen?: boolean };

/** The open tabs, in the top bar. The bar drags the window everywhere but on its buttons (src/compact.css). */
export function TabStrip({ tabs, active, onShow, onClose, onNew }: { tabs: ShownTab[]; active: string; onShow: (id: string) => void; onClose: (id: string) => void; onNew: () => void }) {
  const full = tabs.length >= MAX_TABS;
  return <nav className="tabs" aria-label="Open tabs">
    <ul style={{ "--n": tabs.length } as CSSProperties}>
      {tabs.map((t) => {
        const on = t.id === active, state = t.working ? "Clem is answering" : t.unseen ? "New answer" : undefined;
        return <li key={t.id} className={`tab${on ? " on" : ""}${t.working ? " is-working" : t.unseen ? " is-unseen" : ""}`}
          // The middle button closes a tab, as in a browser; its press would start autoscroll.
          onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }} onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); onClose(t.id); } }}>
          <button type="button" className="tab-open" title={t.name} aria-label={t.name} aria-description={state} aria-current={on ? "page" : undefined} onClick={() => onShow(t.id)}>
            <span className="tab-mark" aria-hidden="true">{t.mark}</span>
            <span className={`tab-name${on ? " top-title" : ""}`}>{t.name}</span>
          </button>
          <button type="button" className="tab-close" aria-label={`Close ${t.name}`} title="Close tab (Ctrl W)" onClick={() => onClose(t.id)}><Icon name="close" size={12} /></button>
        </li>;
      })}
    </ul>
    <button type="button" className="tab-new" aria-disabled={full} aria-label={full ? `New tab. ${MAX_TABS} tabs are open, the most there can be.` : "New tab"} title={full ? `${MAX_TABS} tabs is the most. Close one to open another.` : "New tab (Ctrl T)"} onClick={() => { if (!full) onNew(); }}><Icon name="plus" size={15} /></button>
    <span className="tab-count" title={`${tabs.length} of ${MAX_TABS} tabs open`}><span aria-hidden="true">{tabs.length}/{MAX_TABS}</span><span className="tab-count-said">{tabs.length} of {MAX_TABS} tabs open</span></span>
  </nav>;
}
