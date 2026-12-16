// The email being written in the GUC hub: one at a time, in this file's memory only, so it stays while the person looks
// around the hub or the rest of Clem and is gone when Clem closes. It goes out only from `sendDraft`, which only the
// composer's Send button calls. An email opened from a card in a conversation takes its place for now; what was being
// written comes back when that one is sent or discarded.
import { useSyncExternalStore } from "react";
import type { CoursePerson } from "../../core/guc/people";
import type { MailPerson } from "../../core/guc/people";
import { storageNamespace } from "../store";
import { gucAsk } from "./useGuc";

/** Someone the email goes to. `email` missing: being looked up, or not found (`missing`). */
export type Recipient = { key: string; name: string; email?: string; missing?: boolean; /** What they teach the student. */ about?: string };
export type Draft = { owner: string; open: boolean; id: string; to: Recipient[]; subject: string; body: string; sending: boolean; error: string; /** The card it was opened from, and what to do there when it is closed (keep the changes) or sent. */ card?: string; on?: CardDraft; under?: Draft };
export type CardDraft = { keep: (email: Draft) => void; sent: (email: Draft) => void };
const clean = (e: unknown) => String((e as Error)?.message || e || "").replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, "");
const fresh = (): Draft => ({ owner: storageNamespace(), open: false, id: crypto.randomUUID(), to: [], subject: "", body: "", sending: false, error: "" });

let draft: Draft | undefined;
const listeners = new Set<() => void>();
/** The draft of the person signed in; another account's is never shown. */
const read = () => { if (!draft || draft.owner !== storageNamespace()) draft = fresh(); return draft; };
export function setDraft(change: Partial<Draft>) { draft = { ...read(), ...change }; for (const fn of listeners) fn(); }
export const useDraft = () => useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, read);
export const hasText = (d: Draft) => !!(d.to.length || d.subject.trim() || d.body.trim());
export const discardDraft = () => { const had = read().under; draft = had ? { ...had, open: false } : fresh(); for (const fn of listeners) fn(); };

export const asRecipient = (p: CoursePerson | MailPerson): Recipient => "email" in p
  ? { key: p.email.toLowerCase(), name: p.name, email: p.email }
  : { key: p.id || p.name, name: p.name, about: [p.code, p.role, p.teaches.join(", ")].filter(Boolean).join(", ") };

/** Adds someone; a teacher known by name gets their address looked up, and is marked when GUC has none for them. */
export function addRecipient(p: CoursePerson | MailPerson) {
  const r = asRecipient(p), had = read().to;
  if (had.some((x) => x.key === r.key || (!!r.email && x.email?.toLowerCase() === r.email.toLowerCase()))) return;
  setDraft({ to: [...had, r], error: "" });
  if (r.email || "email" in p) return;
  const set = (change: Partial<Recipient>) => setDraft({ to: read().to.map((x) => (x.key === r.key ? { ...x, ...change } : x)) });
  gucAsk<MailPerson | null>({ action: "gucAddress", id: p.id, name: p.name }).then((found) => set(found ? { email: found.email } : { missing: true }), () => set({ missing: true }));
}
/** Opens the composer, with this person when one is given; what was being written stays. */
export function compose(p?: CoursePerson | MailPerson, subject?: string) {
  if (p) addRecipient(p);
  setDraft({ open: true, ...(subject && !read().subject ? { subject } : {}) });
}

/** Closes the composer. An email from a conversation goes back into its card as it now reads; another one waits as the draft. */
export function closeDraft() {
  const d = read();
  if (d.sending || (hasText(d) && !d.on)) return setDraft({ open: false });
  if (d.on && d.body.trim()) d.on.keep(d);
  discardDraft();
}

/** Opens an email Clem wrote in a conversation. One still open there is put back in its own card first. */
export function editDraft(card: string, email: Pick<Draft, "to" | "subject" | "body">, on: CardDraft) {
  if (read().sending) return;
  if (read().card === card) return setDraft({ open: true });
  if (read().card) closeDraft();
  const now = read();
  draft = { ...fresh(), ...email, open: true, card, on, under: hasText(now) ? now : undefined };
  for (const fn of listeners) fn();
}

export async function sendDraft(done: (message: string) => void) {
  const d = read();
  if (d.sending) return;
  setDraft({ sending: true, error: "" });
  try {
    await gucAsk({ action: "gucMailSend", id: d.id, to: d.to.map((r) => r.email!), subject: d.subject.trim(), body: d.body });
    discardDraft();
    if (d.on) d.on.sent(d);
    else done(d.to.length === 1 ? `Sent to ${d.to[0].name}.` : `Sent to ${d.to.length} people.`);
  } catch (e) {
    // A new id: pressing Send again is the person's own decision, after what the message says.
    setDraft({ sending: false, id: crypto.randomUUID(), open: true, error: clean(e) || "This wasn't sent. Try again." });
  }
}
