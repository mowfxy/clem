// The organizer's own state in two databases (docs/GUC-VPS-ENGINE.md "Organizer state on both sides"): the PC's
// engine and the VPS worker's. The lease picks one to run Clem's jobs, but the PC takes over when the worker has been
// out of reach for a while, and hands back when it is reached again. So that the side that takes over rings the same
// reminders and never says again what the other already said, the two exchange this state whenever they are connected:
// reminders, the "sent" markers of every notification (per channel), what Clem already said (organizer_actions that are
// done), and what the person asked for in words: mutes, watches, routines and preferences, with the day each brief last
// ran. Merges are commutative and idempotent, so the order of the exchange and repeats don't matter.
// News still held (no AI could tell it yet) and notifications still waiting go over too, so what one side could not say
// the side that takes over says; what either said is said on both. Not exchanged: actions still waiting for the window
// ('apply', 'confirm'), which only the runner's inbox offers, so they are never applied twice. No electron here.
import { JOB_KINDS } from "../../core/proactivity/settings.ts";
import type { Db } from "./db.ts";

export type ReminderRow = { id: string; text: string; at: string; space_id: string | null; repeat: string | null; source: string; fired_at: string | null; cancelled: boolean; created_at: string };
type MuteRow = { mute_key: string; mute: unknown; removed: boolean; updated_at: string; created_at: string };
type WatchRow = { id: string; watch: unknown; fired: number; last_fired: string | null; stopped: boolean; created_at: string };
type RoutineRow = { id: string; routine: unknown; secret: string | null; state: unknown; runs: number; last_run: string | null; last_result: string | null; stopped: boolean; updated_at: string; created_at: string };
/** An evaluation and where it stands (evaluate-auto.ts): what one side was asked to send, the side that takes over sends. */
type EvalRow = Record<(typeof EVAL_COLS)[number], unknown> & { item_key: string; state: string; updated_at: string };
const EVAL_COLS = ["item_key", "kind", "item_id", "name", "state", "how", "tries", "next_at", "tell", "stuck_told", "told_at", "sent_at", "graded_at", "updated_at"] as const;
/** The later parts are missing from a side that runs an older version. */
export type OrganizerState = { mutes?: MuteRow[]; watches?: WatchRow[]; routines?: RoutineRow[]; settings?: { settings: unknown; updated_at: string } | null; evaluations?: EvalRow[]; days?: { kind: string; last_day: string }[]; reminders: ReminderRow[]; sent: { event_key: string; channel: string; sent_at: string }[]; said: SaidRow[]; /** News not told yet. */ held?: SaidRow[]; /** Keys of GUC events this side's sweeps have read. */ read?: string[]; /** Notifications waiting for quiet hours or a retry. */ queue?: { event_key: string; channel: string; payload: unknown; due_at: string }[]; /** Changes told longer ago than STATE_DAYS, by key: an old picture of GUC here must not make them news. */ known?: string[] };
type SaidRow = { key: string; sweep: string; action: unknown; text: string; status: string; created_at: string };
/** How far back the state goes: older markers can no longer cause a repeat (keys carry their day or time). */
export const STATE_DAYS = 14;
/** How far back told changes go by key alone (a term), and how many. */
const KNOWN_DAYS = 200, KNOWN_MAX = 2000;
/** How far back the GUC events this side's sweeps have read go by key (its AI judged them, told or not), and how many. */
const READ_DAYS = 45, READ_MAX = 3000;
/** The other side's, kept in organizer_sweeps under this kind; and the event the first sweep here started after. */
export const THEIRS = "_theirs", FIRST = "_first";
/** A notification that waited longer than this is not carried over. */
const QUEUE_DAYS = 2;
const DONE = ["applied", "undone", "dismissed", "failed", "said", "skipped"];
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v == null ? null : new Date(String(v)).toISOString());

export async function exportState(db: Db, owner: string, now = Date.now()): Promise<OrganizerState> {
  const since = new Date(now - STATE_DAYS * 864e5);
  const reminders = await db.query<Record<string, unknown>>(
    "select id, text, at, space_id, repeat, source, fired_at, cancelled, created_at from organizer_reminders where owner_id = $1 and (fired_at is null or fired_at > $2 or at > $2) order by created_at limit 1000", [owner, since]);
  const sent = await db.query<Record<string, unknown>>("select event_key, channel, sent_at from notifications_sent where owner_id = $1 and sent_at > $2 order by sent_at desc limit 3000", [owner, since]);
  const said = await db.query<Record<string, unknown>>("select key, sweep, action, text, status, created_at from organizer_actions where owner_id = $1 and status = any($2::text[]) and created_at > $3 order by created_at desc limit 3000", [owner, DONE, since]);
  const held = await db.query<Record<string, unknown>>("select key, sweep, action - 'voice' as action, text, status, created_at from organizer_actions where owner_id = $1 and status = 'held' and created_at > $2 order by created_at desc limit 200", [owner, since]);
  const queue = await db.query<Record<string, unknown>>("select event_key, channel, payload, due_at from notify_queue where owner_id = $1 and due_at > $2 order by due_at limit 200", [owner, new Date(now - QUEUE_DAYS * 864e5)]);
  const known = await db.query<{ key: string }>("select key from organizer_actions where owner_id = $1 and key like 'change:%' and status = any($2::text[]) and created_at <= $3 and created_at > $4 order by created_at desc limit $5", [owner, DONE, since, new Date(now - KNOWN_DAYS * 864e5), KNOWN_MAX]);
  // What stood there before this side's first sweep was never judged here, so it isn't said to have been. A database
  // from before that was noted says nothing until it is (runSweep notes it), rather than too much.
  const read = await db.query<{ key: string }>(`select e.event_key as key from guc_events e, organizer_sweeps s, organizer_sweeps f where e.owner_id = $1 and s.owner_id = $1 and s.kind = '_state' and f.owner_id = $1 and f.kind = '${FIRST}'
    and e.created_at > f.events_after and e.created_at > $2 and e.event_key not like 'mail:all:%' and e.created_at <= s.events_after order by e.created_at desc limit $3`, [owner, new Date(now - READ_DAYS * 864e5), READ_MAX]);
  const mutes = await db.query<Record<string, unknown>>("select mute_key, mute, removed, updated_at, created_at from organizer_mutes where owner_id = $1 order by created_at limit 500", [owner]);
  const watches = await db.query<Record<string, unknown>>("select id, watch, fired, last_fired, stopped, created_at from organizer_watches where owner_id = $1 order by created_at desc limit 500", [owner]);
  const routines = await db.query<Record<string, unknown>>("select id, routine, secret, state - 'pending' as state, runs, last_run, last_result, stopped, updated_at, created_at from organizer_routines where owner_id = $1 order by created_at desc limit 500", [owner]);
  const [settings] = await db.query<Record<string, unknown>>("select settings, updated_at from organizer_settings where owner_id = $1", [owner]);
  const days = await db.query<{ kind: string; last_day: string }>("select kind, last_day from organizer_sweeps where owner_id = $1 and kind = any($2::text[]) and last_day is not null", [owner, JOB_KINDS]);
  const evals = await db.query<Record<string, unknown>>(`select ${EVAL_COLS.join(", ")} from guc_evaluations where owner_id = $1 limit 300`, [owner]);
  return {
    evaluations: evals.map((r) => ({ ...r, ...Object.fromEntries(EVAL_COLS.filter((c) => c.endsWith("_at")).map((c) => [c, iso(r[c])])) }) as EvalRow),
    mutes: mutes.map((r) => ({ mute_key: String(r.mute_key), mute: r.mute, removed: !!r.removed, updated_at: iso(r.updated_at)!, created_at: iso(r.created_at)! })),
    watches: watches.map((r) => ({ id: String(r.id), watch: r.watch, fired: Number(r.fired), last_fired: iso(r.last_fired), stopped: !!r.stopped, created_at: iso(r.created_at)! })),
    routines: routines.map((r) => ({ id: String(r.id), routine: r.routine, secret: (r.secret as string) ?? null, state: r.state ?? null, runs: Number(r.runs), last_run: iso(r.last_run), last_result: (r.last_result as string) ?? null, stopped: !!r.stopped, updated_at: iso(r.updated_at)!, created_at: iso(r.created_at)! })),
    settings: settings ? { settings: settings.settings, updated_at: iso(settings.updated_at)! } : null,
    days,
    reminders: reminders.map((r) => ({ id: String(r.id), text: String(r.text), at: iso(r.at)!, space_id: (r.space_id as string) ?? null, repeat: (r.repeat as string) ?? null, source: String(r.source), fired_at: iso(r.fired_at), cancelled: !!r.cancelled, created_at: iso(r.created_at)! })),
    sent: sent.map((r) => ({ event_key: String(r.event_key), channel: String(r.channel), sent_at: iso(r.sent_at)! })),
    said: said.map(saidRow), held: held.map(saidRow), known: known.map((r) => r.key), read: read.map((r) => r.key),
    queue: queue.map((r) => ({ event_key: String(r.event_key), channel: String(r.channel), payload: r.payload, due_at: iso(r.due_at)! })),
  };
}

const saidRow = (r: Record<string, unknown>): SaidRow => ({ key: String(r.key), sweep: String(r.sweep), action: r.action, text: String(r.text), status: String(r.status), created_at: iso(r.created_at)! });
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
  // Each list in one statement: most of it is here already on every exchange, and only what is new is written.
  const sent = list(theirs.sent, 3000).filter((x) => typeof x.event_key === "string" && typeof x.channel === "string");
  if (sent.length) {
    changed += (await db.query("insert into notifications_sent (owner_id, event_key, channel, sent_at) select $1, * from unnest($2::text[], $3::text[], $4::timestamptz[]) on conflict do nothing returning 1", [owner, sent.map((x) => x.event_key), sent.map((x) => x.channel), sent.map((x) => when(x.sent_at) || new Date())])).length;
    // Sent over there already: not sent again here when quiet hours end.
    await db.query("delete from notify_queue q using unnest($2::text[], $3::text[]) as s(event_key, channel) where q.owner_id = $1 and q.event_key = s.event_key and q.channel = s.channel", [owner, sent.map((x) => x.event_key), sent.map((x) => x.channel)]);
  }
  const rows = (xs: SaidRow[] | undefined, max: number, status: string[]) => [...new Map(list(xs, max).filter((x) => typeof x.key === "string" && status.includes(x.status)).map((x) => [x.key.slice(0, 300), { key: x.key.slice(0, 300), sweep: String(x.sweep || "sync"), action: x.action ?? {}, text: String(x.text || "").slice(0, 300), status: x.status, created_at: (when(x.created_at) || new Date()).toISOString() }])).values()];
  const put = "insert into organizer_actions as o (owner_id, key, sweep, action, text, status, created_at) select $1, x.key, x.sweep, x.action, x.text, x.status, x.created_at from jsonb_to_recordset($2::jsonb) as x(key text, sweep text, action jsonb, text text, status text, created_at timestamptz)";
  // Told over there: news held here to be told is told.
  const said = rows(theirs.said, 3000, DONE);
  if (said.length) changed += (await db.query(put + " on conflict (owner_id, key) do update set status = excluded.status, updated_at = now() where o.status = 'held' returning 1", [owner, JSON.stringify(said)])).length;
  const known = (Array.isArray(theirs.known) ? theirs.known.slice(0, KNOWN_MAX) : []).filter((k) => typeof k === "string" && k.startsWith("change:"));
  if (known.length) changed += (await db.query("insert into organizer_actions (owner_id, key, sweep, action, text, status, created_at) select $1, k, 'sync', '{}'::jsonb, 'Told on the other machine', 'skipped', now() - interval '15 days' from unnest($2::text[]) k on conflict do nothing returning 1", [owner, [...new Set(known.map((k) => k.slice(0, 300)))]])).length;
  const read = (Array.isArray(theirs.read) ? theirs.read.slice(0, READ_MAX) : []).filter((k) => typeof k === "string").map((k) => k.slice(0, 300));
  if (read.length) await db.query(`insert into organizer_sweeps as o (owner_id, kind, snapshot, last_at) values ($1, '${THEIRS}', $2, now()) on conflict (owner_id, kind) do update set snapshot = excluded.snapshot, last_at = now() where o.snapshot is distinct from excluded.snapshot`, [owner, { keys: read }]);
  const held = rows(theirs.held, 200, ["held"]);
  if (held.length) changed += (await db.query(put + " on conflict do nothing returning 1", [owner, JSON.stringify(held)])).length;
  for (const q of list(theirs.queue, 200)) {
    if (typeof q.event_key !== "string" || !["push", "telegram"].includes(q.channel) || !q.payload || typeof q.payload !== "object" || !when(q.due_at)) continue;
    changed += (await db.query("insert into notify_queue (owner_id, event_key, channel, payload, due_at) select $1, $2, $3, $4, $5 where not exists (select 1 from notifications_sent where owner_id = $1 and event_key = $2 and channel = $3) on conflict do nothing returning 1", [owner, q.event_key, q.channel, q.payload, when(q.due_at)])).length;
  }
  return changed + await mergeAsked(db, owner, theirs);
}

const list = <T,>(v: T[] | undefined, max: number) => (Array.isArray(v) ? v.slice(0, max) : []).filter((x) => x && typeof x === "object");
const when = (v: unknown) => (v && Number.isFinite(Date.parse(String(v))) ? new Date(String(v)) : null);
/** What the person asked for. A mute and the preferences: the later change counts (a lifted mute stays lifted). A
 *  watch or routine stopped on either side is stopped; a routine that ran later there keeps what it said and saw. */
async function mergeAsked(db: Db, owner: string, theirs: Partial<OrganizerState>): Promise<number> {
  let changed = 0;
  for (const m of list(theirs.mutes, 500)) {
    if (typeof m.mute_key !== "string" || !m.mute) continue;
    changed += (await db.query(`insert into organizer_mutes as o (owner_id, mute_key, mute, removed, updated_at, created_at) values ($1, $2, $3, $4, $5, $6)
      on conflict (owner_id, mute_key) do update set removed = excluded.removed, updated_at = excluded.updated_at where excluded.updated_at > o.updated_at returning 1`,
      [owner, m.mute_key, m.mute, !!m.removed, when(m.updated_at) || new Date(0), when(m.created_at) || new Date()])).length;
  }
  for (const w of list(theirs.watches, 500)) {
    if (typeof w.id !== "string" || !w.watch) continue;
    changed += (await db.query(`insert into organizer_watches as o (owner_id, id, watch, fired, last_fired, stopped, created_at) values ($1, $2, $3, $4, $5, $6, $7)
      on conflict (owner_id, id) do update set fired = greatest(o.fired, excluded.fired), last_fired = greatest(o.last_fired, excluded.last_fired), stopped = o.stopped or excluded.stopped
      where (excluded.stopped and not o.stopped) or excluded.fired > o.fired or (excluded.last_fired is not null and (o.last_fired is null or excluded.last_fired > o.last_fired)) returning 1`,
      [owner, w.id, w.watch, Number(w.fired) || 0, when(w.last_fired), !!w.stopped, when(w.created_at) || new Date()])).length;
  }
  for (const r of list(theirs.routines, 500)) {
    if (typeof r.id !== "string" || !r.routine) continue;
    changed += (await db.query(`insert into organizer_routines as o (owner_id, id, routine, secret, state, runs, last_run, last_result, stopped, updated_at, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
      on conflict (owner_id, id) do update set runs = greatest(o.runs, excluded.runs), stopped = o.stopped or excluded.stopped,
        secret = case when excluded.updated_at > o.updated_at then excluded.secret else o.secret end, updated_at = greatest(o.updated_at, excluded.updated_at),
        state = case when o.last_run is null or excluded.last_run > o.last_run then coalesce(excluded.state || case when o.state ? 'pending' then jsonb_build_object('pending', o.state->'pending') else '{}'::jsonb end, o.state) else o.state end,
        last_result = case when o.last_run is null or excluded.last_run > o.last_run then excluded.last_result else o.last_result end, last_run = greatest(o.last_run, excluded.last_run)
      where (excluded.stopped and not o.stopped) or excluded.runs > o.runs or excluded.updated_at > o.updated_at or (excluded.last_run is not null and (o.last_run is null or excluded.last_run > o.last_run)) returning 1`,
      [owner, r.id, r.routine, r.secret ?? null, r.state ?? null, Number(r.runs) || 0, when(r.last_run), r.last_result ?? null, !!r.stopped, when(r.updated_at) || new Date(0), when(r.created_at) || new Date()])).length;
  }
  const s = theirs.settings;
  if (s?.settings && typeof s.settings === "object" && when(s.updated_at))
    changed += (await db.query(`insert into organizer_settings as o (owner_id, settings, updated_at) values ($1, $2, $3)
      on conflict (owner_id) do update set settings = excluded.settings, updated_at = excluded.updated_at where excluded.updated_at > o.updated_at returning 1`, [owner, s.settings, when(s.updated_at)])).length;
  // The later word on an evaluation counts, but one GUC has stays in, and what was told on either side is told.
  for (const e of list(theirs.evaluations, 300)) {
    if (typeof e.item_key !== "string" || !["unread", "open", "queued", "sent"].includes(e.state) || !["course", "staff"].includes(String(e.kind)) || !when(e.updated_at)) continue;
    changed += (await db.query(`insert into guc_evaluations as o (owner_id, ${EVAL_COLS.join(", ")}) values ($1, ${EVAL_COLS.map((_, i) => "$" + (i + 2)).join(", ")})
      on conflict (owner_id, item_key) do update set ${["state", "how", "tries", "next_at", "tell", "stuck_told", "updated_at"].map((c) => `${c} = excluded.${c}`).join(", ")}, fill = null,
        told_at = coalesce(o.told_at, excluded.told_at), sent_at = coalesce(o.sent_at, excluded.sent_at), graded_at = coalesce(o.graded_at, excluded.graded_at)
      where (excluded.updated_at > o.updated_at and not (o.state = 'sent' and excluded.state <> 'sent')) or (excluded.state = 'sent' and o.state <> 'sent') returning 1`,
      [owner, ...EVAL_COLS.map((c) => (c.endsWith("_at") ? when(e[c]) : c === "tell" || c === "stuck_told" ? !!e[c] : c === "tries" ? Number(e[c]) || 0 : e[c] ?? null))])).length;
  }
  // A brief the other side gave today isn't given again here.
  for (const d of list(theirs.days, 10)) {
    if (!(JOB_KINDS as readonly string[]).includes(d.kind) || !/^\d{4}-\d{2}-\d{2}$/.test(d.last_day)) continue;
    changed += (await db.query(`insert into organizer_sweeps as o (owner_id, kind, last_day) values ($1, $2, $3)
      on conflict (owner_id, kind) do update set last_day = excluded.last_day where o.last_day is null or excluded.last_day > o.last_day returning 1`, [owner, d.kind, d.last_day])).length;
  }
  return changed;
}
