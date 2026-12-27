// An email Clem wrote in a conversation, in a box the person edits in place (who it goes to, the subject, the text) and
// sends. What they change is saved with the message. Nothing is sent by the card being there; only their press on Send
// sends it, once.
import { Fragment, lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { FIELDS, MAX_PEOPLE, onlyOnce, type Field, type MailAttachment } from "../../core/guc/mail-files";
import type { EmailCard } from "../../core/guc/cards";
import type { CoursePerson, MailPerson } from "../../core/guc/people";
import type { EditOutcome } from "../../core/types";
import { useEmailFiles } from "./useEmailFiles";
import { MailAttachments, MailFiles, MailFileChip } from "./MailAttachments";
import { Icon } from "../Icons";
import type { Recipient } from "./draft";
import { addressOf, findTo, givenAddress, type Found } from "./mail-to";
import { gucAsk } from "./useGuc";
import "./guc.css";

const PeopleFields = lazy(() => import("./ToField").then((m) => ({ default: m.PeopleFields })));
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

/** The message a reply answers, looked up in the Inbox so the box says for sure what Send will do. */
type About = { from: string; subject: string; received: string };
function useAbout(id: string | null | undefined) {
  const [got, setGot] = useState<{ id: string; mail?: About | null; error?: string }>();
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!id) return;
    let gone = false;
    setGot(undefined);
    gucAsk<About | null>({ action: "gucMailAbout", id }).then((mail) => { if (!gone) setGot({ id, mail }); }, (e) => { if (!gone) setGot({ id, error: clean(e) || "Clem couldn’t check the email this answers." }); });
    return () => { gone = true; };
  }, [id, tries]);
  return { ...(id && got?.id === id ? got : {}), retry: () => setTries((n) => n + 1) };
}

const LABELS: Record<Field, string> = { to: "To", cc: "Cc", bcc: "Bcc" };
type Said = { said: string; field: Field };
/** Everyone the card names, each once. */
const named = (card: EmailCard): Said[] => { const who = onlyOnce({ to: card.to, cc: card.cc || [], bcc: card.bcc || [] }, (said) => givenAddress(said)?.email || said); return FIELDS.flatMap((field) => who[field].map((said) => ({ said, field }))); };
/** Back as the card writes them; an empty Cc or Bcc isn't written at all. */
const fields = (all: Said[]): Pick<EmailCard, Field> => { const of = (field: Field) => all.filter((t) => t.field === field).map((t) => t.said); return { to: of("to"), cc: of("cc").length ? of("cc") : undefined, bcc: of("bcc").length ? of("bcc") : undefined }; };
const start = ({ said, field }: Said): To => { const person = givenAddress(said); return { said, field, state: person ? "found" : "finding", person, choices: [] }; };
const written = (p: { name: string; email?: string }) => (!p.email || p.name === p.email ? p.email || p.name : `${p.name} <${p.email}>`);

/** The "To" line's chip for someone; its key is how the card names them. */
const chip = (t: To): Recipient => (t.person && t.state === "found" ? { key: t.said, name: t.person.name, email: t.person.email } : { key: t.said, name: t.said, missing: t.state !== "finding", ...(t.state === "choose" ? { note: "choose below" } : {}) });

type To = Said & { state: "finding" | "found" | "choose" | "none"; person?: MailPerson; choices: (CoursePerson | MailPerson)[] };
export function EmailCardView({ card, actions }: { card: EmailCard; actions?: EmailActions }) {
  const id = actions?.id || "", busy = useSending(id), out = actions?.outcome, sent = out?.status === "applied", editable = !!actions && !sent;
  const [adding, setAdding] = useState(false);
  const [attachments, setAttachments] = useState<MailAttachment[]>([]);
  const refs = editable ? card.attachments || [] : [];
  const linked = useEmailFiles(refs);
  const about = useAbout(editable ? card.reply : undefined), replying = !card.reply || !!about.mail;
  const allFiles = [...linked.files, ...attachments];
  const [to, setTo] = useState<To[]>(() => named(card).map(start)), [problem, setProblem] = useState("");
  const put = (said: string, change: Partial<To>) => setTo((all) => all.map((t) => (t.said === said ? { ...t, ...change } : t)));
  const who = named(card), names = JSON.stringify(who);
  useEffect(() => {
    if (sent) return;
    let gone = false;
    setTo((had) => who.map((w) => { const t = had.find((t) => t.said === w.said && t.state === "found"); return t ? { ...t, field: w.field } : start(w); }));
    for (const { said } of who) if (!givenAddress(said)) lookup(said).then((f) => { if (!gone) put(said, f.person ? { state: "found", person: f.person } : { state: f.choices.length ? "choose" : "none", choices: f.choices }); }, (e) => { if (!gone) { put(said, { state: "none" }); setProblem(clean(e)); } });
    return () => { gone = true; };
  }, [names, sent]);

  // What is being typed, until the card it is saved to says the same.
  const [typed, setTyped] = useState<{ subject: string; body: string } | null>(null), text = typed || card;
  const latest = useRef({ card, actions, typed, sent, to }); latest.current = { card, actions, typed, sent, to };
  /** Saves the email as it now reads with its message; one with no text yet waits (a card always has some). */
  const save = (change: Partial<EmailCard> = {}) => {
    const now = latest.current, next: EmailCard = { ...now.card, ...(now.typed || {}), ...change };
    next.subject = next.subject.trim(); next.body = next.body.trim() || now.card.body;
    if (!now.actions || now.sent || sending.has(now.actions.id) || JSON.stringify(next) === JSON.stringify(now.card)) return;
    now.actions.mark(undefined, next);
  };
  useEffect(() => { if (!typed) return; const t = setTimeout(save, 600); return () => clearTimeout(t); }, [typed]);
  useEffect(() => () => save(), []);
  const write = (change: Partial<{ subject: string; body: string }>) => setTyped({ subject: text.subject, body: text.body, ...change });

  const remember = (said: string, find: Promise<MailPerson | null>) => lookups.set(said.trim().toLowerCase(), find.then((person) => ({ ...(person ? { person } : {}), choices: [] })));
  const add = (picked: CoursePerson | MailPerson, field: Field) => {
    const p = "email" in picked || !picked.address ? picked : { name: picked.name, email: picked.address };
    const said = "email" in p ? written(p) : p.name;
    const same = (t: To) => t.said === said || ("email" in p && t.person?.email.toLowerCase() === p.email.toLowerCase());
    if (to.some((t) => t.field === field && same(t))) return;
    if (!("email" in p)) {
      const find = addressOf(p, gucAsk);
      remember(said, find);
      // Once the address is known, the same person under another name is taken out: they are where they were put last.
      find.then((f) => { const all = f ? latest.current.to : [], left = all.filter((t) => t.said === said || t.person?.email.toLowerCase() !== f!.email.toLowerCase()); if (left.length < all.length) save(fields(left)); }, () => undefined);
    }
    setProblem(""); save(fields([...to.filter((t) => !same(t)), { said, field }]));
  };
  const pick = (said: string, p: CoursePerson | MailPerson) => {
    put(said, { state: "finding" });
    addressOf(p, gucAsk).then((found) => { if (found) remember(said, Promise.resolve(found)); put(said, found ? { state: "found", person: found } : { state: "none" }); }, () => put(said, { state: "none" }));
  };
  const found = to.flatMap((t) => (t.person && t.state === "found" ? [{ field: t.field, person: t.person }] : [])), many = to.length > MAX_PEOPLE, ready = !!actions && to.length > 0 && !many && found.length === to.length && !!text.body.trim() && !busy && !adding && linked.ready && replying;
  const at = (field: Field) => found.filter((t) => t.field === field).map((t) => t.person);
  const send = async () => {
    if (!ready || sending.has(id)) return;
    // Two names can turn out to be one address: it gets one email, in the first field it was in.
    const goes = onlyOnce({ to: at("to"), cc: at("cc"), bcc: at("bcc") }, (p) => p.email), people = FIELDS.flatMap((f) => goes[f]);
    const mails = { to: goes.to.map((p) => p.email), ...(goes.cc.length ? { cc: goes.cc.map((p) => p.email) } : {}), ...(goes.bcc.length ? { bcc: goes.bcc.map((p) => p.email) } : {}) };
    const email: EmailCard = { ...card, attachments: refs.map((r,i) => ({ ...r, name: linked.files[i].name })), ...fields(FIELDS.flatMap((field) => goes[field].map((p) => ({ said: written(p), field })))), subject: text.subject.trim(), body: text.body.trim() };
    set(id, true); setProblem("");
    // Saved before it goes, so a card whose answer never came back doesn't look unsent after a restart.
    actions!.mark({ status: "failed", error: UNSURE }, email);
    try {
      await gucAsk({ action: "gucMailSend", id: crypto.randomUUID(), ...(card.reply ? { reply: { mail: card.reply } } : {}), attachments: allFiles, ...mails, subject: email.subject, body: email.body });
      setAttachments([]); actions!.mark({ status: "applied" }, email); actions!.toast(people.length === 1 ? `Sent to ${people[0].name}.` : `Sent to ${people.length} people.`);
    } catch (e) { actions!.mark({ status: "failed", error: clean(e) || "This wasn't sent. Try again." }); }
    finally { set(id, false); }
  };
  const chips = (field: Field) => to.filter((t) => t.field === field).map(chip);
  const asking = to.filter((t) => t.state === "choose"), none = to.find((t) => t.state === "none");
  const error = busy || sent ? "" : out?.status === "failed" ? out.error : problem || (many ? `An email can go to ${MAX_PEOPLE} people at most.` : "") || (none ? `GUC lists no address for ${none.said}. Remove them, or type their address.` : "");
  if (!editable) return <div className="edit-proposal clem-card email-card" aria-label={`Email: ${card.subject || "no subject"}`} role="group">
    <header><Icon name={sent ? "check" : "mail"} size={16} /><div><strong>{card.reply ? (sent ? "Reply sent" : "Reply draft") : sent ? "Email sent" : "Email draft"}</strong></div></header>
    <dl>
      {FIELDS.map((field) => { const list = who.filter((w) => w.field === field); return (field === "to" || list.length > 0) && <Fragment key={field}><dt>{LABELS[field]}</dt><dd>{list.map(({ said }) => { const p = givenAddress(said); return <span key={said}><b>{p?.name || said}</b>{p && p.name !== p.email && <small>{p.email}</small>}</span>; })}</dd></Fragment>; })}
      <dt>Subject</dt><dd>{card.subject || <small>None</small>}</dd>
    {sent && !!card.attachments?.length && <><dt>Files</dt><dd>{card.attachments.map(f => f.name || f.id).join(", ")}</dd></>}
    </dl>
    <p className="email-body">{card.body}</p>
  </div>;
  return <div className="edit-proposal clem-card email-card is-open" aria-busy={busy || undefined} aria-label={`Email: ${text.subject || "no subject"}`} role="group">
    <fieldset disabled={busy}>
      <div className="email-kind"><Icon name={card.reply ? "undo" : "mail"} size={14} />
        {!card.reply ? <span>New email</span> : about.mail ? <span title={about.mail.subject}>Reply to {about.mail.from.replace(/\s*<[^>]+>$/, "")}: <b>{about.mail.subject}</b></span>
          : about.mail === null ? <span>The email this answers isn’t in your Inbox any more.</span> : about.error ? <span>{about.error}</span> : <span>Reply. Finding the email it answers…</span>}
        {about.error && <button type="button" onClick={about.retry}>Try again</button>}
        {card.reply && <button type="button" onClick={() => save({ reply: undefined })}>Make it a new email</button>}
      </div>
      <Suspense fallback={FIELDS.map((field) => { const list = to.filter((t) => t.field === field); return (field === "to" || list.length > 0) && <div key={field} className="email-row"><span>{LABELS[field]}</span><b>{list.map((t) => chip(t).name).join(", ")}</b></div>; })}>
        <PeopleFields people={{ to: chips("to"), cc: chips("cc"), bcc: chips("bcc") }} onAdd={add} onChange={(field, left) => { setProblem(""); save(fields(to.filter((t) => t.field !== field || left.some((r) => r.key === t.said)))); }} autoFocus={false} />
      </Suspense>
      {asking.map((t) => <div key={t.said} className="email-pick"><span>Which {t.said}?</span>{t.choices.map((p, i) => <button key={i} type="button" onClick={() => pick(t.said, p)} title={"email" in p ? p.email : undefined}>{p.name}<small>{"email" in p ? p.email : `${p.code} ${p.role}`}</small></button>)}</div>)}
      <label className="email-row"><span>Subject</span><input value={text.subject} maxLength={255} onChange={(e) => write({ subject: e.target.value })} onBlur={() => save()} /></label>
      <textarea className="email-text" aria-label="Message" value={text.body} maxLength={20000} onChange={(e) => write({ body: e.target.value })} onBlur={() => save()} />
      {refs.length > 0 && <div className="mail-files" aria-label="Draft attachments">
        {refs.map((ref, i) => {
          const result = linked.results[i], file = result && "file" in result ? result.file : null;
          const source = ref.source === "cms" ? "GUC CMS" : "Saved file";
          const remove = () => save({ attachments: refs.filter((_, index) => i !== index) });
          const rename = (name: string) => save({ attachments: refs.map((r, index) => i === index ? { ...r, name } : r) });
          if (file) return <div key={ref.source + ref.id}>
            <MailFileChip file={file} source={source} disabled={adding} remove={remove} rename={rename} />
            {"invalid" in result && result.invalid && <button type="button" onClick={() => rename(file.name)}>Invalid name. Use original</button>}
          </div>;
          const label = source + " " + ref.id;
          return <button type="button" key={i} disabled={adding} title={"Remove " + label} aria-label={"Remove " + label} onClick={remove}>
            <span>{label}</span><small>{result && "error" in result ? result.error : "Loading…"}</small>
            <Icon name="close" size={13} />
          </button>;
        })}
        {linked.results.some(r => "error" in r) && <button type="button" onClick={linked.retry}>Retry</button>}
      </div>}
      <MailFiles files={attachments} change={setAttachments} loading={adding} />
    </fieldset>
    <footer>
      <MailAttachments files={allFiles} change={files => { setAttachments(files.slice(linked.files.length)); setProblem(""); }} disabled={busy || !linked.ready} loading={adding} setLoading={setAdding} onError={setProblem} />
      {error && <p className="email-error" role="alert">{error}</p>}
      <button type="button" className="primary" disabled={!ready} onClick={() => void send()}><Icon name="send" size={14} />{busy ? "Sending…" : "Send"}</button>
    </footer>
  </div>;
}
