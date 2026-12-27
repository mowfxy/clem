// The email being written in the GUC hub: one at a time, in this file's memory only, so it stays while the person looks
// around the hub or the rest of Clem and is gone when Clem closes. It goes out only from `sendDraft`, which only the
// composer's Send button calls. An email in a conversation is edited in its own card (EmailCard.tsx).
import { FIELDS, type Field, type MailAttachment } from "../../core/guc/mail-files";
import { useSyncExternalStore } from "react";
import type { CoursePerson } from "../../core/guc/people";
import type { MailPerson } from "../../core/guc/people";
import { storageNamespace } from "../store";
import { gucAsk } from "./useGuc";

/** Someone the email goes to. `email` missing: being looked up, or not found (`missing`). */
export type Recipient = { key: string; name: string; email?: string; missing?: boolean; /** Said instead of "no address found". */ note?: string; /** What they teach the student. */ about?: string };
export type Draft = { attachments: MailAttachment[]; owner: string; open: boolean; id: string; to: Recipient[]; cc: Recipient[]; bcc: Recipient[]; subject: string; body: string; sending: boolean; error: string; /** The open message this answers; absent for a new email. */ reply?: { item: string; from: string; subject: string } };
const clean = (e: unknown) => String((e as Error)?.message || e || "").replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, "");
const fresh = (): Draft => ({ attachments: [], owner: storageNamespace(), open: false, id: crypto.randomUUID(), to: [], cc: [], bcc: [], subject: "", body: "", sending: false, error: "" });

let draft: Draft | undefined;
const listeners = new Set<() => void>();
/** The draft of the person signed in; another account's is never shown. */
const read = () => { if (!draft || draft.owner !== storageNamespace()) draft = fresh(); return draft; };
export function setDraft(change: Partial<Draft>) { draft = { ...read(), ...change }; for (const fn of listeners) fn(); }
export const useDraft = () => useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, read);
/** Everyone the draft goes to, in whichever field. */
export const everyone = (d: Pick<Draft, Field>) => [...d.to, ...d.cc, ...d.bcc];
export const hasText = (d: Draft) => !!(d.attachments.length || everyone(d).length || d.subject.trim() || d.body.trim());
export const discardDraft = () => { draft = fresh(); for (const fn of listeners) fn(); };

export const asRecipient = (p: CoursePerson | MailPerson): Recipient => "email" in p
  ? { key: p.email.toLowerCase(), name: p.name, email: p.email }
  : { key: p.id || p.name, name: p.name, ...(p.address ? { email: p.address } : {}), about: [p.code, p.role, p.teaches.join(", ")].filter(Boolean).join(", ") };

/** Adds someone to a field, out of any other they were in; a teacher known by name gets their address looked up, and is marked when GUC has none for them. */
export function addRecipient(p: CoursePerson | MailPerson, field: Field = "to") {
  const r = asRecipient(p), d = read(), same = (x: Recipient) => x.key === r.key || (!!r.email && x.email?.toLowerCase() === r.email.toLowerCase());
  if (d[field].some(same)) return;
  const change: Partial<Draft> = { error: "" };
  for (const f of FIELDS) change[f] = f === field ? [...d[f], r] : d[f].filter((x) => !same(x));
  setDraft(change);
  if (r.email || "email" in p) return;
  const set = (change: Partial<Recipient>) => {
    // Someone already there by that address is this person: they stay where they were put last.
    const now = read(), next = (list: Recipient[]) => list.filter((x) => x.key === r.key || !change.email || x.email?.toLowerCase() !== change.email.toLowerCase()).map((x) => (x.key === r.key ? { ...x, ...change } : x));
    setDraft({ to: next(now.to), cc: next(now.cc), bcc: next(now.bcc) });
  };
  gucAsk<MailPerson | null>({ action: "gucAddress", id: p.id, name: p.name }).then((found) => set(found ? { email: found.email } : { missing: true }), () => set({ missing: true }));
}
/** Opens the composer, with this person when one is given; what was being written stays. */
export function compose(p?: CoursePerson | MailPerson, subject?: string, reply?: Draft["reply"]) {
  // An answer to one message never takes over an email already being written to someone else.
  if (reply && !hasText(read())) setDraft({ reply });
  if (p) addRecipient(p);
  setDraft({ open: true, ...(subject && !read().subject ? { subject } : {}) });
}

/** Closes the composer; what is written in it waits as the draft. */
export function closeDraft() { if (read().sending || hasText(read())) setDraft({ open: false }); else discardDraft(); }

const addresses = (d: Draft) => { const of = (f: Field) => d[f].map((r) => r.email!); return { to: of("to"), ...(d.cc.length ? { cc: of("cc") } : {}), ...(d.bcc.length ? { bcc: of("bcc") } : {}) }; };
export async function sendDraft(done: (message: string) => void) {
  const d = read();
  if (d.sending) return;
  setDraft({ sending: true, error: "" });
  try {
    await gucAsk({ action: "gucMailSend", id: d.id, ...(d.reply ? { reply: { item: d.reply.item } } : {}), attachments: d.attachments, ...addresses(d), subject: d.subject.trim(), body: d.body });
    discardDraft();
    const all = everyone(d);
    done(all.length === 1 ? `Sent to ${all[0].name}.` : `Sent to ${all.length} people.`);
  } catch (e) {
    // A new id: pressing Send again is the person's own decision, after what the message says.
    setDraft({ sending: false, id: crypto.randomUUID(), open: true, error: clean(e) || "This wasn't sent. Try again." });
  }
}
