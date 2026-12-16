// Writing an email in the GUC hub: a sheet in the corner that stays while the person moves around the hub. "To" takes a
// course (its teachers, the student's own first), a name (a teacher, or anyone in the university's directory) or an
// address. The spark writes the email from what the person says; only their press of Send sends it.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { EMAIL_SHAPE, matchPeople, type PeopleGroup } from "./people-match";
import type { HubCourse } from "../../core/guc/hub";
import type { CoursePerson, HubPeople, MailPerson } from "../../core/guc/people";
import { Icon } from "../Icons";
import { addRecipient, closeDraft, discardDraft, hasText, sendDraft, setDraft, useDraft } from "./draft";
import { gucAsk, useGuc } from "./useGuc";
import "./guc.css";
import "./hub.css";

const clean = (e: unknown) => String((e as Error)?.message || e || "").replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, "");
/** Who teaches the student. The engine reads the portal for it at most once a day. */
export const usePeople = (on = true) => useGuc<HubPeople>(on ? { action: "gucPeople" } : null, { maxAge: 10 * 60_000 });
export const teaches = (p: CoursePerson) => [p.role === "Lecturer" ? "Lecturer" : p.teaches.filter((t) => t !== "Lecture").join(" and ") || "TA", p.yours ? "your group" : ""].filter(Boolean).join(" · ");

export function Compose({ onToast }: { onToast: (message: string) => void }) {
  const d = useDraft(), [ask, setAsk] = useState(""), [asking, setAsking] = useState(false), [writing, setWriting] = useState(false);
  const [before, setBefore] = useState<{ subject: string; body: string } | null>(null);
  const body = useRef<HTMLTextAreaElement>(null), askBox = useRef<HTMLTextAreaElement>(null), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // The message grows with what is in it, up to what the window has room for (the rest scrolls).
  useLayoutEffect(() => { const el = body.current; if (!el) return; el.style.height = "auto"; el.style.height = el.scrollHeight + "px"; }, [d.body, d.open, asking]);
  useEffect(() => { if (asking) askBox.current?.focus(); }, [asking]);
  if (!d.open) return null;
  const finding = d.to.some((r) => !r.email && !r.missing), missing = d.to.find((r) => r.missing);
  const ready = d.to.length > 0 && !finding && !missing && !!d.body.trim() && !d.sending && !writing;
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
  const close = closeDraft, keeps = d.card ? "Close and keep the changes" : "Close and keep the draft";
  return createPortal(<CurrentId id={d.id}><section className="gm" role="dialog" aria-label={d.card ? "Edit email" : "New email"} onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); if (asking) setAsking(false); else close(); } }}>
    <header className="gm-head"><b>{d.card ? "Edit email" : "New email"}</b>
      <button type="button" className="gm-icon" aria-label={keeps} title={keeps} onClick={close}><Icon name="close" size={15} /></button>
    </header>
    <fieldset className="gm-fields" disabled={d.sending}>
      <ToField />
      <label className="gm-row"><span>Subject</span><input value={d.subject} maxLength={255} onChange={(e) => setDraft({ subject: e.target.value })} /></label>
      <textarea ref={body} className={"gm-body" + (writing ? " is-writing" : "")} aria-label="Message" placeholder="Write your email" value={d.body} maxLength={20000} readOnly={writing} onChange={(e) => { setDraft({ body: e.target.value }); setBefore(null); }} />
      {asking && <div className="gm-ask">
        <textarea ref={askBox} rows={2} aria-label="What should the email say?" placeholder={d.body.trim() ? "What should change?" : "What should it say? Like: ask if I can join another tutorial this week"} value={ask} maxLength={4000} readOnly={writing} onChange={(e) => setAsk(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void write(); } }} />
        <button type="button" className="gm-btn" disabled={writing || ask.trim().length < 2} onClick={() => void write()}>{writing ? "Writing…" : "Write"}</button>
      </div>}
    </fieldset>
    {(d.error || missing) && <p className="gm-error" role="alert">{d.error || `GUC lists no address for ${missing!.name}. Remove them, or type their address.`}</p>}
    <footer className="gm-foot">
      <button type="button" className="gm-btn strong" disabled={!ready} onClick={() => void sendDraft(onToast)}><Icon name="send" size={15} />{d.sending ? "Sending…" : "Send"}</button>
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

function ToField() {
  const d = useDraft(), id = useId(), [q, setQ] = useState(""), [on, setOn] = useState(false), [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null);
  const people = usePeople(), courses = useGuc<HubCourse[]>({ action: "gucCourses" }).data || [];
  const [found, setFound] = useState<{ q: string; people: MailPerson[] }>({ q: "", people: [] });
  const typed = q.trim();
  useEffect(() => { if (!d.to.length) input.current?.focus(); }, []);
  // The university's directory, once the person pauses.
  useEffect(() => {
    if (typed.length < 3 || EMAIL_SHAPE.test(typed)) return;
    let gone = false;
    const t = setTimeout(() => void gucAsk<MailPerson[]>({ action: "gucDirectory", query: typed }).then((p) => { if (!gone) setFound({ q: typed, people: p }); }, () => { if (!gone) setFound({ q: typed, people: [] }); }), 350);
    return () => { gone = true; clearTimeout(t); };
  }, [typed]);
  const groups = useMemo(() => {
    const out: PeopleGroup[] = matchPeople(typed, people.data?.people || [], courses);
    const known = new Set(out.flatMap((g) => g.people.map((p) => p.name.toLowerCase())));
    const others = found.q && typed.toLowerCase().startsWith(found.q.toLowerCase()) ? found.people.filter((p) => !known.has(p.name.toLowerCase())).slice(0, 8) : [];
    if (others.length) out.push({ label: "University directory", people: others });
    if (EMAIL_SHAPE.test(typed)) out.unshift({ label: "", people: [{ name: typed, email: typed }] });
    const taken = new Set(d.to.map((r) => r.key));
    return out.map((g) => ({ ...g, people: g.people.filter((p) => !taken.has("email" in p ? p.email.toLowerCase() : p.id || p.name)) })).filter((g) => g.people.length);
  }, [typed, people.data, courses, found, d.to]);
  const flat = groups.flatMap((g) => g.people), sel = Math.min(at, flat.length - 1);
  useEffect(() => setAt(0), [typed]);
  useEffect(() => { list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" }); }, [sel]);
  const pick = (p: CoursePerson | MailPerson) => { addRecipient(p); setQ(""); input.current?.focus(); setOn(false); };
  const key = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setOn(true); if (flat.length) setAt((sel + (e.key === "ArrowDown" ? 1 : -1) + flat.length) % flat.length); }
    else if ((e.key === "Enter" || (e.key === "Tab" && typed) || ((e.key === "," || e.key === ";") && EMAIL_SHAPE.test(typed))) && on && flat[sel]) { e.preventDefault(); pick(flat[sel]); }
    else if (e.key === "Enter") e.preventDefault();
    else if (e.key === "Backspace" && !q && d.to.length) setDraft({ to: d.to.slice(0, -1), error: "" });
    else if (e.key === "Escape" && on && (typed || flat.length)) { e.preventDefault(); e.stopPropagation(); if (q) setQ(""); setOn(false); }
  };
  const looking = typed.length >= 3 && !EMAIL_SHAPE.test(typed) && found.q !== typed;
  let n = -1;
  return <div className="gm-row gm-to" onMouseDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); input.current?.focus(); } }}>
    <span id={id + "l"}>To</span>
    <div className="gm-people">
      {d.to.map((r) => <span key={r.key} className={"gm-chip" + (r.missing ? " is-missing" : r.email ? "" : " is-finding")} title={r.email || undefined}>
        <span><b>{r.name}</b>{r.email !== r.name && <small>{r.email || (r.missing ? "no address found" : "finding address…")}</small>}</span>
        <button type="button" aria-label={`Remove ${r.name}`} onClick={() => setDraft({ to: d.to.filter((x) => x.key !== r.key), error: "" })}><Icon name="close" size={11} /></button>
      </span>)}
      <input ref={input} role="combobox" aria-labelledby={id + "l"} aria-expanded={on && flat.length > 0} aria-controls={id} aria-activedescendant={on && flat[sel] ? `${id}-${sel}` : undefined} autoComplete="off" spellCheck={false}
        placeholder={d.to.length ? "" : "A course, a name or an address"} value={q} onChange={(e) => { setQ(e.target.value); setOn(true); }} onFocus={() => setOn(true)} onClick={() => setOn(true)} onBlur={() => setOn(false)} onKeyDown={key} />
    </div>
    {on && (flat.length > 0 || typed.length > 1 || (!people.data && !people.error)) && <div className="gm-menu" id={id} role="listbox" aria-label="People" ref={list} onMouseDown={(e) => e.preventDefault()}>
      {groups.map((g) => <div key={g.label || "typed"} role="group" aria-label={g.label || "Address"}>
        {g.label && <p>{g.label}</p>}
        {g.people.map((p) => { const i = ++n; return <button key={("email" in p ? p.email : p.id + p.name) + i} id={`${id}-${i}`} type="button" role="option" aria-selected={i === sel} tabIndex={-1} onMouseMove={() => setAt(i)} onClick={() => pick(p)}>
          <b>{p.name}</b><small>{"email" in p ? (p.email === p.name ? "Use this address" : p.title ? `${p.title} · ${p.email}` : p.email) : teaches(p)}</small>
        </button>; })}
      </div>)}
      {!flat.length && <p className="gm-none" role="status">{looking || !people.data && !people.error ? "Looking…" : `No one found for “${typed}”. Type their full address to use it.`}</p>}
    </div>}
  </div>;
}
