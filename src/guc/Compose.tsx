// Writing an email in the GUC hub: a sheet in the corner that stays while the person moves around the hub. "To" takes a
// course (its teachers, the student's own first), a name (a teacher, or anyone in the university's directory) or an
// address. The spark writes the email from what the person says; only their press of Send sends it.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MailAttachments, MailFiles } from "./MailAttachments";
import { Icon } from "../Icons";
import { addRecipient, closeDraft, discardDraft, hasText, sendDraft, setDraft, useDraft } from "./draft";
import { ToField } from "./ToField";
import { gucAsk } from "./useGuc";
import "./guc.css";
import "./hub.css";

const clean = (e: unknown) => String((e as Error)?.message || e || "").replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, "");
export function Compose({ onToast }: { onToast: (message: string) => void }) {
  const d = useDraft(), [ask, setAsk] = useState(""), [asking, setAsking] = useState(false), [writing, setWriting] = useState(false);
  const [adding, setAdding] = useState(false);
  const [before, setBefore] = useState<{ subject: string; body: string } | null>(null);
  const body = useRef<HTMLTextAreaElement>(null), askBox = useRef<HTMLTextAreaElement>(null), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // The message grows with what is in it, up to what the window has room for (the rest scrolls).
  useLayoutEffect(() => { const el = body.current; if (!el) return; el.style.height = "auto"; el.style.height = el.scrollHeight + "px"; }, [d.body, d.open, asking]);
  useEffect(() => { if (asking) askBox.current?.focus(); }, [asking]);
  if (!d.open) return null;
  const finding = d.to.some((r) => !r.email && !r.missing), missing = d.to.find((r) => r.missing);
  const ready = d.to.length > 0 && !finding && !missing && !!d.body.trim() && !d.sending && !writing && !adding;
  const selection = { files: d.attachments, loading: adding, change: (attachments: typeof d.attachments) => setDraft({ attachments, error: "" }) };
  const write = async () => {
    if (writing || ask.trim().length < 2) return;
    const was = { subject: d.subject, body: d.body }, id = d.id;
    setWriting(true); setDraft({ error: "" });
    try {
      const got = await gucAsk<{ subject: string; body: string }>({ action: "gucMailDraft", ask: ask.trim(), to: d.to.map((r) => r.name), subject: d.subject, body: d.body, about: d.to.map((r) => r.about && `${r.name}: ${r.about}`).filter(Boolean).join("; ").slice(0, 600) || undefined });
      if (!alive.current || currentId.current !== id) return;
      setDraft({ subject: got.subject || d.subject, body: got.body });
      setBefore(was); setAsk(""); setAsking(false); requestAnimationFrame(() => body.current?.focus());
    } catch (e) { if (alive.current) setDraft({ error: clean(e) || "Clem couldn't write it this time. Try again." }); }
    finally { if (alive.current) setWriting(false); }
  };
  const close = closeDraft, keeps = "Close and keep the draft";
  return createPortal(<CurrentId id={d.id}><section className="gm" role="dialog" aria-label="New email" onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); if (asking) setAsking(false); else close(); } }}>
    <header className="gm-head"><b>New email</b>
      <button type="button" className="gm-icon" aria-label={keeps} title={keeps} onClick={close}><Icon name="close" size={15} /></button>
    </header>
    <fieldset className="gm-fields" disabled={d.sending}>
      <ToField to={d.to} onAdd={addRecipient} onChange={(to) => setDraft({ to, error: "" })} />
      <label className="gm-row"><span>Subject</span><input value={d.subject} maxLength={255} onChange={(e) => setDraft({ subject: e.target.value })} /></label>
      <textarea ref={body} className={"gm-body" + (writing ? " is-writing" : "")} aria-label="Message" placeholder="Write your email" value={d.body} maxLength={20000} readOnly={writing} onChange={(e) => { setDraft({ body: e.target.value }); setBefore(null); }} />
      <MailFiles {...selection} />
      {asking && <div className="gm-ask">
        <textarea ref={askBox} rows={2} aria-label="What should the email say?" placeholder={d.body.trim() ? "What should change?" : "What should it say? Like: ask if I can join another tutorial this week"} value={ask} maxLength={4000} readOnly={writing} onChange={(e) => setAsk(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void write(); } }} />
        <button type="button" className="gm-btn" disabled={writing || ask.trim().length < 2} onClick={() => void write()}>{writing ? "Writing…" : "Write"}</button>
      </div>}
    </fieldset>
    {(d.error || missing) && <p className="gm-error" role="alert">{d.error || `GUC lists no address for ${missing!.name}. Remove them, or type their address.`}</p>}
    <footer className="gm-foot">
      <button type="button" className="gm-btn strong" disabled={!ready} onClick={() => void sendDraft(onToast)}><Icon name="send" size={15} />{d.sending ? "Sending…" : "Send"}</button>
      <MailAttachments key={d.id} {...selection} disabled={d.sending} setLoading={setAdding} onError={error => setDraft({ error })} />
      <button type="button" className={"gm-icon" + (asking ? " is-on" : "")} aria-label="Write it for me" title="Write it for me" aria-expanded={asking} disabled={d.sending || writing} onClick={() => setAsking(!asking)}><Icon name="spark" size={17} /></button>
      {before && <button type="button" className="gm-btn quiet" onClick={() => { setDraft(before); setBefore(null); }}><Icon name="undo" size={14} />Put mine back</button>}
      <span />
      {hasText(d) && <button type="button" className="gm-icon" aria-label="Discard this email" title="Discard" disabled={d.sending} onClick={() => { discardDraft(); setBefore(null); setAsk(""); setAsking(false); }}><Icon name="trash" size={16} /></button>}
    </footer>
  </section></CurrentId>, document.body);
}
/** Which email is on screen, so a draft that comes back after it was discarded or sent isn't put in the next one. */
const currentId = { current: "" };
function CurrentId({ id, children }: { id: string; children: React.ReactNode }) { currentId.current = id; useEffect(() => () => { currentId.current = ""; }, []); return children; }
