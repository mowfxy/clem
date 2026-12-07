// The organizer's own state in two databases (docs/GUC-VPS-ENGINE.md "Organizer state on both sides"): the PC's
// engine and the VPS worker's. The lease picks one to run Clem's jobs, but the PC takes over when the worker has been
// out of reach for a while, and hands back when it is reached again. So that the side that takes over rings the same
// reminders and never says again what the other already said, the two exchange this state whenever they are connected:
// reminders, the "sent" markers of every notification (per channel), and what Clem already said (organizer_actions that
// are done). Merges are commutative and idempotent, so the order of the exchange and repeats don't matter.
// Not exchanged: actions still waiting for the window ('apply', 'confirm', 'held'), which only the runner's inbox
// offers, so they are never applied twice. No electron here.
import type { Db } from "./db.ts";

export type ReminderRow = { id: string; text: string; at: string; space_id: string | null; repeat: string | null; source: string; fired_at: string | null; cancelled: boolean; created_at: string };
export type OrganizerState = { reminders: ReminderRow[]; sent: { event_key: string; channel: string; sent_at: string }[]; said: { key: string; sweep: string; action: unknown; text: string; status: string; created_at: string }[] };
/** How far back the state goes: older markers can no longer cause a repeat (keys carry their day or time). */
export const STATE_DAYS = 14;
const DONE = ["applied", "undone", "dismissed", "failed", "said", "skipped"];
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v == null ? null : new Date(String(v)).toISOString());

export async function exportState(db: Db, owner: string, now = Date.now()): Promise<OrganizerState> {
  const since = new Date(now - STATE_DAYS * 864e5);
  const reminders = await db.query<Record<string, unknown>>(
    "select id, text, at, space_id, repeat, source, fired_at, cancelled, created_at from organizer_reminders where owner_id = $1 and (fired_at is null or fired_at > $2 or at > $2) order by created_at limit 1000", [owner, since]);
  const sent = await db.query<Record<string, unknown>>("select event_key, channel, sent_at from notifications_sent where owner_id = $1 and sent_at > $2 order by sent_at desc limit 3000", [owner, since]);
  const said = await db.query<Record<string, unknown>>("select key, sweep, action, text, status, created_at from organizer_actions where owner_id = $1 and status = any($2::text[]) and created_at > $3 order by created_at desc limit 3000", [owner, DONE, since]);
  return {
    reminders: reminders.map((r) => ({ id: String(r.id), text: String(r.text), at: iso(r.at)!, space_id: (r.space_id as string) ?? null, repeat: (r.repeat as string) ?? null, source: String(r.source), fired_at: iso(r.fired_at), cancelled: !!r.cancelled, created_at: iso(r.created_at)! })),
    sent: sent.map((r) => ({ event_key: String(r.event_key), channel: String(r.channel), sent_at: iso(r.sent_at)! })),
    said: said.map((r) => ({ key: String(r.key), sweep: String(r.sweep), action: r.action, text: String(r.text), status: String(r.status), created_at: iso(r.created_at)! })),
  };
}

/** Two copies of one reminder: cancelled on either side stays cancelled; a repeating one that moved on to a later time on
 *  one side keeps that time; at the same time, rung on either side counts as rung. */
export function mergeReminder(a: ReminderRow, b: ReminderRow): ReminderRow {
  const ta = Date.parse(a.at), tb = Date.parse(b.at);
  const base = ta === tb ? { ...a, fired_at: a.fired_at || b.fired_at } : ta > tb ? a : b;
  return { ...base, cancelled: a.cancelled || b.cancelled };
}

/** The other side's state, merged into this database. Returns how many rows changed here. */
export async function mergeState(db: Db, owner: string, theirs: Partial<OrganizerState> | null | undefined): Promise<number> {
  if (!theirs || typeof theirs !== "object") return 0;
  let changed = 0;
  for (const r of (Array.isArray(theirs.reminders) ? theirs.reminders : []).slice(0, 1000)) {
    if (!r || typeof r.id !== "string" || !Number.isFinite(Date.parse(r.at))) continue;
    const [mine] = await db.query<Record<string, unknown>>("select id, text, at, space_id, repeat, source, fired_at, cancelled, created_at from organizer_reminders where owner_id = $1 and id = $2", [owner, r.id]);
    if (!mine) {
      await db.query("insert into organizer_reminders (owner_id, id, text, at, space_id, repeat, source, fired_at, cancelled, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) on conflict do nothing",
        [owner, r.id, String(r.text).slice(0, 2000), new Date(r.at), r.space_id ?? null, r.repeat === "daily" || r.repeat === "weekly" ? r.repeat : null, ["person", "study", "calendar"].includes(r.source) ? r.source : "person", r.fired_at ? new Date(r.fired_at) : null, !!r.cancelled, new Date(r.created_at || r.at)]);
      changed++; continue;
    }
    const here: ReminderRow = { id: String(mine.id), text: String(mine.text), at: iso(mine.at)!, space_id: (mine.space_id as string) ?? null, repeat: (mine.repeat as string) ?? null, source: String(mine.source), fired_at: iso(mine.fired_at), cancelled: !!mine.cancelled, created_at: iso(mine.created_at)! };
    const m = mergeReminder(here, { ...r, fired_at: r.fired_at ? iso(r.fired_at) : null, at: iso(r.at)! });
    if (m.at === here.at && m.fired_at === here.fired_at && m.cancelled === here.cancelled && m.text === here.text) continue;
    await db.query("update organizer_reminders set text = $3, at = $4, fired_at = $5, cancelled = $6 where owner_id = $1 and id = $2", [owner, r.id, m.text, new Date(m.at), m.fired_at ? new Date(m.fired_at) : null, m.cancelled]);
    changed++;
  }
  for (const s of (Array.isArray(theirs.sent) ? theirs.sent : []).slice(0, 3000)) {
    if (!s || typeof s.event_key !== "string" || typeof s.channel !== "string") continue;
    const rows = await db.query("insert into notifications_sent (owner_id, event_key, channel, sent_at) values ($1, $2, $3, $4) on conflict do nothing returning 1", [owner, s.event_key, s.channel, new Date(s.sent_at || Date.now())]);
    if (rows.length) {
      changed++;
      // Sent over there already: not sent again here when quiet hours end.
      await db.query("delete from notify_queue where owner_id = $1 and event_key = $2 and channel = $3", [owner, s.event_key, s.channel]);
    }
  }
  for (const a of (Array.isArray(theirs.said) ? theirs.said : []).slice(0, 3000)) {
    if (!a || typeof a.key !== "string" || !DONE.includes(a.status)) continue;
    const rows = await db.query("insert into organizer_actions (owner_id, key, sweep, action, text, status, created_at) values ($1, $2, $3, $4, $5, $6, $7) on conflict do nothing returning 1",
      [owner, a.key.slice(0, 300), String(a.sweep || "sync"), a.action ?? {}, String(a.text || "").slice(0, 300), a.status, new Date(a.created_at || Date.now())]);
    changed += rows.length;
  }
  return changed;
}
