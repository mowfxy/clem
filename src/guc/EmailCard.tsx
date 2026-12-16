// An email Clem wrote in a conversation: who it goes to, the subject and the whole text, with Send. Nothing is sent by the
// card being there; only the person's press sends it, once. Edit opens the same email in the composer.
import { useEffect, useState, useSyncExternalStore } from "react";
import type { EmailCard } from "../../core/guc/cards";
import type { CoursePerson, MailPerson } from "../../core/guc/people";
import type { EditOutcome } from "../../core/types";
import { Icon } from "../Icons";
import { editDraft, useDraft, type Draft } from "./draft";
import { addressOf, findTo, givenAddress, type Found } from "./mail-to";
import { gucAsk } from "./useGuc";
import "./guc.css";

export type EmailActions = { /** The message and block this card is, so it has one state wherever it is drawn. */ id: string; outcome?: EditOutcome; /** Saves what became of it with the message, and what it now says when that changed. */ mark: (outcome: EditOutcome | undefined, card?: EmailCard) => void; toast: (message: string) => void };
const clean = (e: unknown) => String((e as Error)?.message || e || "").replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, "");
const UNSURE = "Clem closed before GUC answered. Look in your Sent folder before you send it again.";

// What is being sent now, kept outside the card: a card that is drawn again mid-send stays "Sending…" and can't send twice.
const sending = new Set<string>(), listeners = new Set<() => void>();
const set = (id: string, on: boolean) => { if (on) sending.add(id); else sending.delete(id); for (const fn of listeners) fn(); };
const useSending = (id: string) => useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => sending.has(id));
// Each name is looked up once while Clem is open; one that failed is asked again next time.
const lookups = new Map<string, Promise<Found>>();
const lookup = (text: string) => { const k = text.trim().toLowerCase(), had = lookups.get(k); if (had) return had; const p = findTo(text, gucAsk); lookups.set(k, p); p.then((f) => { if (!f.person && !f.choices.length) lookups.delete(k); }, () => lookups.delete(k)); return p; };

const start = (said: string): To => { const person = givenAddress(said); return { said, state: person ? "found" : "finding", person, choices: [] }; };
const written = (p: { name: string; email?: string }) => (!p.email || p.name === p.email ? p.email || p.name : `${p.name} <${p.email}>`);

type To = { said: string; state: "finding" | "found" | "choose" | "none"; person?: MailPerson; choices: (CoursePerson | MailPerson)[] };
export function EmailCardView({ card, actions }: { card: EmailCard; actions?: EmailActions }) {
  const id = actions?.id || "", editing = useDraft().card === id && !!id, busy = useSending(id), out = actions?.outcome, sent = out?.status === "applied";
  const [to, setTo] = useState<To[]>(() => card.to.map(start)), [problem, setProblem] = useState("");
  const put = (said: string, change: Partial<To>) => setTo((all) => all.map((t) => (t.said === said ? { ...t, ...change } : t)));
  const names = card.to.join("\n");
  useEffect(() => {
    if (sent) return;
    let gone = false;
    setTo(card.to.map(start));
    for (const said of card.to) if (!givenAddress(said)) lookup(said).then((f) => { if (!gone) put(said, f.person ? { state: "found", person: f.person } : { state: f.choices.length ? "choose" : "none", choices: f.choices }); }, (e) => { if (!gone) { put(said, { state: "none" }); setProblem(clean(e)); } });
    return () => { gone = true; };
  }, [names, sent]);
  const pick = (said: string, p: CoursePerson | MailPerson) => {
    put(said, { state: "finding" });
    addressOf(p, gucAsk).then((found) => { if (found) lookups.set(said.trim().toLowerCase(), Promise.resolve({ person: found, choices: [] })); put(said, found ? { state: "found", person: found } : { state: "none" }); }, () => put(said, { state: "none" }));
  };
  const people = to.flatMap((t) => (t.person && t.state === "found" ? [t.person] : [])), ready = !!actions && to.length > 0 && people.length === to.length && !!card.body.trim() && !busy && !editing;
  const now = (p: { name: string; email?: string }[], d: { subject: string; body: string }): EmailCard => ({ type: "email", to: p.map(written), subject: d.subject.trim(), body: d.body.trim() });
  const done = (list: { name: string; email?: string }[], d: { subject: string; body: string }) => { actions!.mark({ status: "applied" }, now(list, d)); actions!.toast(list.length === 1 ? `Sent to ${list[0].name}.` : `Sent to ${list.length} people.`); };
  const send = async () => {
    if (!ready || sending.has(id)) return;
    set(id, true); setProblem("");
    // Saved before it goes, so a card whose answer never came back doesn't look unsent after a restart.
    actions!.mark({ status: "failed", error: UNSURE });
    try { await gucAsk({ action: "gucMailSend", id: crypto.randomUUID(), to: people.map((p) => p.email), subject: card.subject.trim(), body: card.body }); done(people, card); }
    catch (e) { actions!.mark({ status: "failed", error: clean(e) || "This wasn't sent. Try again." }); }
    finally { set(id, false); }
  };
  const edit = () => editDraft(id, { to: to.map((t) => t.person && t.state === "found" ? { key: t.person.email.toLowerCase(), name: t.person.name, email: t.person.email } : { key: t.said, name: t.said, missing: true }), subject: card.subject, body: card.body }, { keep: (d: Draft) => actions!.mark(undefined, now(d.to, d)), sent: (d: Draft) => done(d.to, d) });
  const error = busy || sent ? "" : out?.status === "failed" ? out.error : problem;
  return <div className="edit-proposal clem-card email-card" aria-busy={busy || undefined} aria-label={`Email: ${card.subject || "no subject"}`} role="group">
    <header><Icon name={sent ? "check" : "mail"} size={16} /><div><strong>{sent ? "Email sent" : "Email draft"}</strong></div></header>
    <dl>
      <dt>To</dt><dd>{to.length ? to.map((t) => <div key={t.said} className={"email-to is-" + t.state}>
        <span><b>{t.person && t.state === "found" ? t.person.name : t.said}</b>{t.state === "found" ? t.person!.email !== t.person!.name && <small>{t.person!.email}</small> : <small>{t.state === "finding" ? "finding address…" : t.state === "choose" ? "who do you mean?" : "no address found. Add it in Edit"}</small>}</span>
        {t.state === "choose" && <span className="email-pick">{t.choices.map((p, i) => <button key={i} type="button" onClick={() => pick(t.said, p)} title={"email" in p ? p.email : undefined}>{p.name}</button>)}</span>}
      </div>) : <small>No one yet. Add someone in Edit</small>}</dd>
      <dt>Subject</dt><dd>{card.subject || <small>None</small>}</dd>
    </dl>
    <p className="email-body">{card.body}</p>
    {!sent && actions && <footer>{error && <p className="email-error" role="alert">{error}</p>}<button type="button" disabled={busy || editing} onClick={edit}>Edit</button><button type="button" className="primary" disabled={!ready} onClick={() => void send()}><Icon name="send" size={14} />{busy ? "Sending…" : "Send"}</button></footer>}
  </div>;
}
