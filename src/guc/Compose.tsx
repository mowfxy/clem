// New email and replies are manual. AI drafts live in the main thread.
import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MailAttachments, MailFiles } from "./MailAttachments";
import { Icon } from "../Icons";
import { MAX_PEOPLE } from "../../core/guc/mail-files";
import { addRecipient, closeDraft, everyone, discardDraft, hasText, sendDraft, setDraft, useDraft } from "./draft";
import { PeopleFields } from "./ToField";
import "./guc.css";
import "./hub.css";

export function Compose({ onToast }: { onToast: (message: string) => void }) {
  const d = useDraft();
  const [adding, setAdding] = useState(false);
  const body = useRef<HTMLTextAreaElement>(null);
  // The message grows with what is in it, up to what the window has room for (the rest scrolls).
  useLayoutEffect(() => { const el = body.current; if (!el) return; el.style.height = "auto"; el.style.height = el.scrollHeight + "px"; }, [d.body, d.open]);
  if (!d.open) return null;
  const all = everyone(d), finding = all.some((r) => !r.email && !r.missing), missing = all.find((r) => r.missing), many = all.length > MAX_PEOPLE;
  const ready = all.length > 0 && !many && !finding && !missing && !!d.body.trim() && !d.sending && !adding;
  const selection = { files: d.attachments, loading: adding, change: (attachments: typeof d.attachments) => setDraft({ attachments, error: "" }) };
  const close = closeDraft, keeps = "Close and keep the draft";
  return createPortal(<section className="gm" role="dialog" aria-label={d.reply ? "Reply" : "New email"} onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); close(); } }}>
    <header className="gm-head"><b>{d.reply ? "Reply" : "New email"}</b>
      <button type="button" className="gm-icon" aria-label={keeps} title={keeps} onClick={close}><Icon name="close" size={15} /></button>
    </header>
    <fieldset className="gm-fields" disabled={d.sending}>
      {d.reply && <p className="gm-kind"><Icon name="undo" size={14} /><span title={d.reply.subject}>To {d.reply.from}: <b>{d.reply.subject}</b></span><button type="button" onClick={() => setDraft({ reply: undefined })}>Make it a new email</button></p>}
      <PeopleFields people={d} onAdd={addRecipient} onChange={(field, list) => setDraft({ [field]: list, error: "" })} />
      <label className="gm-row"><span>Subject</span><input value={d.subject} maxLength={255} onChange={(e) => setDraft({ subject: e.target.value })} /></label>
      <textarea ref={body} className="gm-body" aria-label="Message" placeholder="Write your email" value={d.body} maxLength={20000} onChange={e => setDraft({ body: e.target.value })} />
      <MailFiles {...selection} />
    </fieldset>
    {(d.error || missing || many) && <p className="gm-error" role="alert">{d.error || (many ? `An email can go to ${MAX_PEOPLE} people at most.` : "") || `GUC lists no address for ${missing!.name}. Remove them, or type their address.`}</p>}
    <footer className="gm-foot">
      <button type="button" className="gm-btn strong" disabled={!ready} onClick={() => void sendDraft(onToast)}><Icon name="send" size={15} />{d.sending ? "Sending…" : "Send"}</button>
      <MailAttachments key={d.id} {...selection} disabled={d.sending} setLoading={setAdding} onError={error => setDraft({ error })} />
      <span />
      {hasText(d) && <button type="button" className="gm-icon" aria-label="Discard this email" title="Discard" disabled={d.sending} onClick={discardDraft}><Icon name="trash" size={16} /></button>}
    </footer>
  </section>, document.body);
}
