// Clem's organizer in the engine (docs/MAIN-THREAD.md "Proactivity"): pg-boss sweeps (timed and after changes),
// deadline reminders, the attention filter, watches, the notifier and the log behind "What Clem did today".
// It never touches the workspace: what it decides is stored in organizer_actions and the window applies it
// (src/proactivity/pro.ts) from the inbox, as it does GUC's. The workspace it reads is a compact snapshot of the saved
// state.json (EngineHost.workspace); a VPS host is handed the same snapshot by the desktop. No electron here.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { cardBlock } from "../../core/guc/cards.ts";
import { addDays, cairo, noMark, type HubCourse, type HubDeadline } from "../../core/guc/hub.ts";
import { sameName } from "../../core/guc/deadline-ai.ts";
import { courseFamily, resolveSubject, scheduleDays } from "../../core/guc/ai-tools.ts";
import { PASSWORD_NOTICE, PASSWORD_REMINDER, PASSWORD_ROUTE, passwordChannels, passwordDue } from "../../core/guc/password.ts";
import type { GucNow } from "../../core/guc/ai-tools.ts";
import type { SubjectLink } from "../../core/guc/settings.ts";
import type { GucSlot } from "../../core/guc/types.ts";
import { localNowCard, withGuc } from "../../core/main-thread/context.ts";
import { actionKey, describe, needsConfirm, type ProAction, type Undo } from "../../core/proactivity/actions.ts";
import { muteFor, muteKey, muteText, slotChanges, type Change, type ChangeKind, type Mute } from "../../core/proactivity/attention.ts";
import { datedSlots, deadlineReminders, dueAt, timedItems, type Deadline } from "../../core/proactivity/rules.ts";
import { busyList, dayLabel, studySlots, whenOf } from "../../core/proactivity/calendar.ts";
import { agendaText, clemAction, findSpace, muteKinds, prefsText, readClemArgs, remindersText, settingsText, type ReminderRow } from "../../core/proactivity/tools.ts";
import { deadlineText, plainText, reminderText, type SayContext } from "../../core/proactivity/say.ts";
import { knownOf, knownText, type Known } from "../../core/proactivity/known.ts";
import { FIRST, THEIRS } from "./organizer-sync.ts";
import { beforeQuiet, cairoAt, delivery, inQuiet, jobCron, JOB_KINDS, mergePro, proPatch, OUTWARD, quietEnd, readPro, type Channel, type JobKind, type ProPatch, type ProSettings } from "../../core/proactivity/settings.ts";
import { snapshotOf, type Snapshot } from "../../core/proactivity/snapshot.ts";
import { grounded, planSweep, readReply, sweepMessages, type RatedChange, type SweepKind } from "../../core/proactivity/sweep.ts";
import { parseModelJson } from "../../core/model-json.ts";
import { live, parseWatch, type Watch } from "../../core/proactivity/watches.ts";
import { cronTooOften, describeTrigger, matchChange, pageText, readRoutineReply, ROUTINE_SYSTEM, routineInput, routineLive, type Routine, type RoutineChange, type RoutineInput, type Trigger } from "../../core/proactivity/routines.ts";
import { requestKey, sameText } from "../../core/main-thread/once.ts";
import { reach, reaches, type Presence } from "../../core/presence.ts";
import { newsNow, readReviews, reviewAsk, upcomingChange, upcomingSeen, variablePlans, type CourseNews, type ReviewPlan } from "../../core/variable-plan.ts";
import type { Db } from "./db.ts";
import type { EngineHost } from "./host.ts";
import type { Jobs } from "./jobs.ts";

/** What the organizer reads from GUC (empty while it isn't connected). */
/** `settled`: what the person finished or removed from Coming up. `courses`: to tell which course an unlinked subject is. */
export type GucFacts = { slots: GucSlot[]; deadlines: HubDeadline[]; settled?: { title: string; due: string; courseKey: string; how?: "done" | "removed" | "over" }[]; courses?: HubCourse[]; links: SubjectLink[]; now: GucNow | null };
export type Open = { route?: string; chat?: string; message?: string };
export type LogRow = { key: string; sweep: string; text: string; status: string; at: number; undo: boolean; type: string };
/** `revert`: Clem's own changes the person asked to undo in words (clem.undo), for the window to put back. */
export type ProInbox = { posts: { id: string; content: string; at: number }[]; apply: { key: string; action: ProAction }[]; revert: { key: string; undo: Undo }[] };

/** Event sweeps wait a minute for more changes, and run at most every 10 minutes. */
export const EVENT_DEBOUNCE_S = 60, EVENT_GAP_S = 600;
/** A thing the organizer model was already asked about is not asked about again for this long, unless something new
 *  comes with it: what it left alone (a proposal, an unfiled file, a post it judged silent) used to go back to it on
 *  every sweep, about every 10 minutes for hours. */
/** Events a sweep reads at once; what is left goes to the next, right after. */
const EVENTS_PAGE = 300;
export const ASKED_FOR_MS = 24 * 3600_000;
/** Variable plans (core/variable-plan.ts): the day's review comes after this Cairo time; at most this many requests a day
 *  for all of them together (one covers every plan that is due), and one that failed waits this long. What isn't sent
 *  waits and goes with the next one. */
const REVIEW_FROM = "05:00", REVIEWS_A_DAY = 8, REVIEW_RETRY_MS = 3600_000;
/** What a variable plan's review last saw: the course news by key, and what was coming up. */
type ReviewState = { seen?: string[]; up?: Record<string, string>; failed?: number; /** The AI's message about it, until it was told. */ say?: { key: string; text: string; spaceId: string; voice?: string } };
/** What a review did, for the sweep that ran it: the AI's own message about it, and what it changed. */
export type Reviewed = { key: string; spaceId: string; say?: string; summary?: string };
/** News held because no AI could tell it: this many in one briefing, the rest in the next. */
const HELD_AT_ONCE = 6;
/** A timed brief no AI could say is tried again on the next ticks, this many times in all on its day. */
const BRIEF_TRIES = 6;
/** A routine's run that wasn't said: tried again for a day; one a crash interrupted is taken up after its lease. */
const RUN_LEASE_MS = 15 * 60_000, RUN_GIVE_UP_MS = 864e5, RUNS_KEPT = 10;
/** One run of a routine that was not said yet: what set it off, and once it was thought, what it would say. */
type PendingRun = { id: string; event: { kind: string; [k: string]: unknown }; at: number; next: number; say?: string; important?: boolean; posted?: string };
/** What a held change keeps beside it. `voice`: the briefing it is in while that is written; `level`: kept back by the
 *  person's level, so it only goes along with something else Clem says. */
type HeldAction = { change?: Change; level?: RatedChange["level"]; say?: string; voice?: string; by?: "level" };
type BriefRetry = { day: string; tries: number; message?: string };
type HeldRow = { key: string; action: HeldAction };
/** The same news is the same briefing: its key comes from what it tells, never from the clock, so a retry after a crash
 *  is known to have been said. */
const voiceKeyOf = (kind: string, keys: string[], now: number, day?: string) => `sweep:${kind}:` + (keys.length || day ? createHash("sha256").update([day || "", ...[...keys].sort()].join("\n")).digest("hex").slice(0, 24) : String(now));
const ms = (t: Date | string | null | undefined) => (t ? new Date(t).getTime() : 0);
/** Channels that reach the person away from the window. */
export type Outward = Exclude<Channel, "app">;
/** What is worth telling away from the window goes wherever the person can be reached (Telegram once paired). */
const ASKED: Outward[] = [...OUTWARD];
/** The Telegram relay as the organizer sees it (desktop/engine/telegram.ts). */
export type TelegramChannel = { available: boolean; held?: boolean; paired(): Promise<boolean>; status(): Promise<{ configured: boolean }>; deliver(n: { title: string; body: string; cards?: string; open?: Open; key?: string }): Promise<void> };
const RECENT_UNDO_MS = 7 * 864e5;
/** A reminder left 'ringing' this long (Clem stopped mid-ring) is taken over by the next runner. */
const RING_LEASE_MS = 10 * 60_000;
/** A study session's reminder no AI could say is let go once it is this late. */
const RING_GIVE_UP_MS = 12 * 3600_000;
/** A repeating reminder's next time after `now`: the same Cairo wall-clock time one day (or week) on, so it stays at
 *  09:00 across a daylight-saving change instead of moving an hour. */
export function nextRing(at: number, repeat: "daily" | "weekly", now: number) {
  const c = cairo(at), step = repeat === "daily" ? 1 : 7, within = at % 60_000;
  // Long overdue (Clem was off for weeks): start near now rather than one step at a time.
  let k = Math.max(1, Math.floor((now - at) / (step * 864e5))), next = cairoAt(addDays(c.ymd, step * k), c.time) + within;
  while (next <= now) next = cairoAt(addDays(c.ymd, step * ++k), c.time) + within;
  return next;
}
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** How long the person looks at the main thread before what waits counts as seen: a glance doesn't, and a message the
 *  VPS said has reached this PC by then. The desktop says where they are every PRESENCE_EVERY_MS. */
const LOOKED_MS = 15_000;
export class Organizer {
  private db: Db; private owner: string; private host: EngineHost; private guc: () => Promise<GucFacts>; private clock: () => number;
  private jobs?: Jobs;
  /** Telegram, when the host can reach the account service (set by the engine). */
  telegram?: TelegramChannel;
  /** Where the person is (core/presence.ts), as the desktop last said: decides whether a main-thread message also goes
   *  to Telegram and a toast. Set by the desktop's main process, or by the desktop through the worker's RPC (the worker
   *  starts it as "closed"). Never set (tests, older hosts): every channel asked for, as before. */
  where?: Presence;
  /** The desktop says where the person is now (stamped with this engine's clock, so the two machines' clocks don't matter). */
  async present(p: { main?: unknown }) {
    const now = this.clock(), main = p?.main === true;
    this.looking = main ? (this.where && reach(this.where, now) === "app" && this.looking) || now : undefined;
    this.where = { main, at: now };
    // What waits for Telegram or a toast was in front of them all this while: told, as when it is said while they read.
    if (this.looking && now - this.looking >= LOOKED_MS) await this.dropSeen(now - LOOKED_MS).catch((e) => this.host.log("warn", "[organizer] seen messages: " + (e as Error).message));
  }
  /** Since when the person has been looking at the main thread without a break. */
  private looking?: number;
  /** The engine's corrections of what Clem synced (desktop/engine/corrections.ts), so "undo that" reaches them too. */
  corrections?: { recent(since: number): Promise<{ id: string; label: string; at: number }[]>; undo(id: string): Promise<unknown> };
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<unknown>;
  /** What the organizer model was asked about, by key (SweepPlan.asking), and when. */
  private asked = new Map<string, number>();
  constructor(o: { db: Db; owner: string; host: EngineHost; guc: () => Promise<GucFacts>; clock?: () => number }) {
    this.db = o.db; this.owner = o.owner; this.host = o.host; this.guc = o.guc; this.clock = o.clock || Date.now;
  }

  // ---------- Settings and jobs ----------
  async settings(): Promise<ProSettings> {
    const [row] = await this.db.query<{ settings: unknown }>("select settings from organizer_settings where owner_id = $1", [this.owner]);
    return readPro(row?.settings);
  }
  async setSettings(patch: ProPatch) {
    const next = mergePro(await this.settings(), proPatch.parse(patch));
    await this.db.query("insert into organizer_settings (owner_id, settings) values ($1, $2) on conflict (owner_id) do update set settings = excluded.settings, updated_at = now()", [this.owner, next]);
    if (patch.jobs) await this.reschedule(next);
    return next;
  }
  async start(jobs: Jobs) {
    this.jobs = jobs;
    await jobs.queue("organizer.sweep", async ({ kind }: { kind: SweepKind }) => { await this.sweep(kind); }, { retries: 1, delay: 120 });
    // Event sweeps have a queue of their own where one waits at a time: every change used to queue another, and they
    // ran back to back (twelve model calls in four minutes after one chat).
    await jobs.queue("organizer.event", async () => { await this.sweep("event"); }, { retries: 1, delay: 120, policy: "short" });
    await jobs.queue("organizer.tick", async () => { await this.tick(); }, { retries: 0 });
    // A reminder rings on its minute (each sends one of these when it is set); the tick catches any that slipped.
    await jobs.queue("organizer.remind", async () => { await this.ring(); }, { retries: 1, delay: 30 });
    await jobs.queue("organizer.routine", async ({ id }: { id: string }) => {
      // One that failed is noted and tried again by the tick (pendingRuns); the job's own retry would be a second run.
      await this.runRoutine(id, { kind: "schedule" }).catch((e) => this.host.log("warn", "[routine] " + (e as Error).message));
    }, { retries: 1, delay: 60 });
    await jobs.schedule("organizer.tick", "*/10 * * * *");
    await this.reschedule(await this.settings());
    await this.armRoutines().catch((e) => this.host.log("warn", "[organizer] routines: " + (e as Error).message));
    // Opened after the morning brief's time without one today (Clem was closed): it runs now, once.
    const t = setTimeout(() => void this.catchUp().catch((e) => this.host.log("warn", "[organizer] catch-up: " + (e as Error).message)), 20_000);
    t.unref?.();
  }
  /** The other machine's reminders, routines and settings were just merged in (organizer-sync.ts): the job runner here
   *  follows them. Nothing when this engine doesn't run the jobs (it reads them when it starts to). */
  async rearm() {
    if (!this.jobs) return;
    await this.reschedule(await this.settings());
    await this.armRoutines();
  }
  /** Clem was closed when a routine was due: the latest one missed today runs now, once. Opened at night, that is the
   *  evening prep, not a morning plan for a day that is over; the weekly review too, on its day. */
  async catchUp() {
    const s = await this.settings(), c = cairo(this.clock());
    const ran = async (kind: JobKind) => (await this.db.query<{ last_day: string }>("select last_day from organizer_sweeps where owner_id = $1 and kind = $2", [this.owner, kind]))[0]?.last_day === c.ymd;
    const due = (kind: JobKind) => s.jobs[kind].on && c.time >= s.jobs[kind].time && (s.jobs[kind].day === undefined || s.jobs[kind].day === c.weekday);
    const out: JobKind[] = [];
    const daily = (["evening", "morning"] as const).find(due);
    if (daily && !(await ran(daily)) && !(daily === "morning" && await ran("evening"))) { await this.sweep(daily); out.push(daily); }
    if (due("weekly") && !(await ran("weekly"))) { await this.sweep("weekly"); out.push("weekly"); }
    return out;
  }
  /** The timed jobs' pg-boss schedules (Cairo time), one key per job. */
  private async reschedule(s: ProSettings) {
    if (!this.jobs) return;
    const have = await this.jobs.schedules("organizer.sweep");
    for (const kind of JOB_KINDS) {
      const want = s.jobs[kind].on ? jobCron(s.jobs[kind]) : undefined, was = have.find((x: { key?: string }) => x.key === kind);
      if (was && was.cron !== want) await this.jobs.unschedule("organizer.sweep", kind);
      if (want && was?.cron !== want) await this.jobs.schedule("organizer.sweep", want, { kind }, kind);
    }
  }
  /** Something changed (a sync, a check, the plans, new files): one event sweep soon, never more than every 10 minutes. */
  async poke(reason: string) {
    const [row] = await this.db.query<{ last_at: Date | null }>("select last_at from organizer_sweeps where owner_id = $1 and kind = 'event'", [this.owner]);
    const wait = Math.max(EVENT_DEBOUNCE_S, Math.ceil((ms(row?.last_at) + EVENT_GAP_S * 1000 - this.clock()) / 1000));
    this.host.log("info", `[organizer] ${reason}: event sweep in ${wait}s`);
    if (this.jobs) { await this.jobs.send("organizer.event", {}, { singletonKey: "organizer-event", startAfter: wait }); return wait; }
    if (!this.timer) { this.timer = setTimeout(() => { this.timer = undefined; void this.sweep("event").catch(() => {}); }, wait * 1000); this.timer.unref?.(); }
    return wait;
  }
  close() { if (this.timer) clearTimeout(this.timer); return this.running; }
  /** Another engine runs the jobs now (core/vps/lease.ts): no queue, no pending event sweep here. */
  detach() { this.jobs = undefined; if (this.timer) { clearTimeout(this.timer); this.timer = undefined; } }

  /** One side request on the main thread's model (the organizer's model and reasoning), or null without a model. */
  async complete(system: string, user: string, source?: import("../../core/usage-guard.ts").UsageSource): Promise<string | null> {
    if (!this.host.complete) return null;
    const snap = await this.workspace();
    return this.host.complete({ system, user, model: snap.organizer?.model, reasoning: snap.organizer?.reasoning, ...(source ? { source } : {}) });
  }

  /** Only an ask with something in it the model hasn't seen in the last day is made; the rest is the rules' (as
   *  without a model). An ask with no keys is always made. */
  private worthAsking(keys?: string[]) {
    if (!keys?.length) return true;
    const now = this.clock();
    for (const [k, at] of this.asked) if (now - at > ASKED_FOR_MS) this.asked.delete(k);
    return keys.some((k) => !this.asked.has(k));
  }
  private noteAsked(keys?: string[]) {
    const now = this.clock();
    for (const k of keys || []) this.asked.set(k, now);
    while (this.asked.size > 2000) this.asked.delete(this.asked.keys().next().value!);
  }

  // ---------- A sweep ----------
  private async workspace(): Promise<Snapshot> { return snapshotOf(await this.host.workspace?.().catch(() => null), this.clock()); }
  /** The workspace and GUC as they are, or an error: what is decided or said by itself never rests on facts that could
   *  not be read (an empty answer reads as "nothing due", "every class gone"). */
  private async facts(): Promise<[Snapshot, GucFacts]> {
    const [w, g] = await Promise.all([this.host.workspace?.(), this.guc()]);
    return [snapshotOf(w ?? null, this.clock()), g];
  }
  private async done() { return new Set((await this.db.query<{ key: string }>("select key from organizer_actions where owner_id = $1", [this.owner])).map((r) => r.key)); }
  private async mutes(): Promise<Mute[]> { return (await this.db.query<{ mute: Mute }>("select mute from organizer_mutes where owner_id = $1 and not removed", [this.owner])).map((r) => r.mute); }
  /** GUC events since the last sweep, as changes with their subject. Only what is still true and not yet said gets
   *  through: a deadline is one change however often it moved between sweeps, and only at the date it has now; a mail
   *  that repeats a CMS announcement (GUC mails those out too) is dropped for the announcement, whichever came first;
   *  a mail for every student is marked so (it is never told). New-term courses are not news for the thread. They come
   *  in the order they were written, a page at a time; a page takes every event of its last moment, so none is skipped. */
  private async events(after: string | null, links: SubjectLink[], deadlines: HubDeadline[] = []) {
    const page = await this.db.query<{ event_key: string; kind: ChangeKind; course_key: string | null; title: string; detail: string; at: string }>(
      `select event_key, kind, course_key, title, detail, created_at::text as at from guc_events where owner_id = $1 and created_at > $2::timestamptz
        and created_at <= coalesce((select created_at from guc_events where owner_id = $1 and created_at > $2::timestamptz order by created_at offset $3 limit 1), 'infinity') order by created_at, seq`, [this.owner, after || new Date(0).toISOString(), EVENTS_PAGE - 1]);
    // Told already, here or on the other machine (organizer-sync.ts): not news again.
    const told = await this.toldBefore(page), rows = page.filter((r) => !told.has(r.event_key) && !noMark(r));
    const subject = new Map(links.map((l) => [l.courseKey, l.subjectId])), code = new Map(links.map((l) => [l.courseKey, l.code]));
    const due = new Map(deadlines.map((d) => [d.id, dueAt(d.due)])), now = this.clock();
    const dlId = (key: string) => key.split(":")[1] || "";
    // How close it is comes from the deadline as it stands now (older events carried the date at the end of their detail).
    const soon = (key: string, detail: string) => { const m = /(\d{4}-\d{2}-\d{2}[T\d:.Z+-]*)\s*$/.exec(detail), t = due.get(dlId(key)) ?? (m ? dueAt(m[1]) : 0); return !!t && t > now && t - now < 48 * 3600e3; };
    const lastOf = new Map(rows.filter((r) => r.kind.startsWith("deadline")).map((r) => [dlId(r.event_key), r.event_key]));
    const stale = (r: (typeof rows)[number]) => {
      if (!r.kind.startsWith("deadline")) return false;
      const id = dlId(r.event_key), t = due.get(id);
      if (lastOf.get(id) !== r.event_key) return true;
      // Gone from GUC since, or already past: not news any more. (Without GUC's list there is nothing to check against.)
      if (!t) return due.size > 0;
      if (t <= now) return true;
      const moved = r.kind === "deadline_changed" ? Date.parse(r.event_key.slice(("dl:" + id + ":").length)) : NaN;
      return Number.isFinite(moved) && Math.abs(moved - t) >= 60_000;
    };
    // The same words as an announcement: the letters and digits of its first lines.
    const gist = (s: string) => s.toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]+/g, "").slice(0, 60);
    const courseMail = rows.filter((r) => r.kind === "new_mail" && r.course_key);
    const posted = courseMail.length ? (await this.db.query<{ course_key: string; body: string }>("select course_key, body from guc_announcements where owner_id = $1 and course_key = any($2::text[])", [this.owner, [...new Set(courseMail.map((r) => r.course_key))]])).map((a) => ({ course: a.course_key, gist: gist(a.body) })) : [];
    const anns = rows.some((r) => r.kind === "new_announcement");
    const mailed = anns ? (await this.db.query<{ action: { change?: Change } }>("select action from organizer_actions where owner_id = $1 and key like 'change:mail:%' and created_at > $2", [this.owner, new Date(now - 3 * 864e5)])).flatMap((a) => (a.action?.change ? [gist(a.action.change.detail)] : [])).filter((g) => g.length >= 24) : [];
    const alike = (a: string, b: string) => a.length >= 24 && b.length >= 24 && (a.includes(b.slice(0, 40)) || b.includes(a.slice(0, 40)));
    const repeat = (r: (typeof rows)[number]) => {
      if (r.kind === "new_mail" && r.course_key) return posted.some((p) => p.course === r.course_key && alike(p.gist, gist(r.detail)));
      if (r.kind === "new_announcement") return mailed.some((m) => alike(m, gist(r.detail)));
      return false;
    };
    const changes: Change[] = rows.filter((r) => r.kind !== "schedule_changed" && (r.kind as string) !== "new_course" && !stale(r) && !repeat(r)).map((r) => {
      let materialId: string | undefined, detail = r.detail;
      if (r.kind === "new_material") materialId = r.event_key.replace(/^mat:/, "");
      if (r.kind === "file_saved") { try { const d = JSON.parse(r.detail); materialId = String(d.id); detail = d.week || ""; } catch { /* old row */ } }
      return { key: r.event_key, kind: r.kind, title: r.title, detail, ...(r.course_key && subject.get(r.course_key) ? { subjectId: subject.get(r.course_key) } : {}), ...(r.course_key && code.get(r.course_key) ? { code: code.get(r.course_key) } : {}), ...(materialId ? { materialId } : {}), ...(r.kind.startsWith("deadline") && soon(r.event_key, r.detail) ? { soon: true } : {}), ...(r.kind === "new_mail" && r.event_key.startsWith("mail:all:") ? { everyone: true as const } : r.kind === "new_mail" && !r.course_key ? { mine: true as const } : {}) };
    });
    return { changes, last: page.at(-1)?.at, more: page.length >= EVENTS_PAGE };
  }
  /** Which of these events were told (or kept to be told) before, or read by the other machine's sweeps, whose AI judged
   *  them (what it could not tell came over as held): the same key, or for a coursework mark the same marks
   *  of the same assessment. Marks had other keys until 2026-12-17 (one a part, the mark in it), and a machine that reads
   *  them late gives them today's key. A mark that changed is not the same. */
  private async toldBefore(rows: { event_key: string; title: string; detail: string }[]) {
    if (!rows.length) return new Set<string>();
    const [theirs] = await this.db.query<{ snapshot: { keys?: string[] } | null }>("select snapshot from organizer_sweeps where owner_id = $1 and kind = $2", [this.owner, THEIRS]);
    const read = new Set(theirs?.snapshot?.keys || []);
    const told = new Set((await this.db.query<{ key: string }>("select key from organizer_actions where owner_id = $1 and key = any($2::text[])", [this.owner, rows.map((r) => "change:" + r.event_key)])).map((r) => r.key.slice("change:".length)));
    for (const r of rows) if (read.has(r.event_key)) told.add(r.event_key);
    const marks = rows.filter((r) => r.event_key.startsWith("cw:") && !told.has(r.event_key));
    if (!marks.length) return told;
    const before = (await this.db.query<{ change: Change | null }>("select action->'change' as change from organizer_actions where owner_id = $1 and key like 'change:cw:%' and action->'change'->>'title' = any($2::text[])", [this.owner, marks.map((r) => r.title)])).flatMap((r) => (r.change ? [r.change] : []));
    // "Lab · Part A · 4/5" (then) and "Lab · Part A 4/5, Part B 3/5" (now) both read as "Part A 4/5"; a part alone in its
    // assessment is not named now.
    const parts = (c: { title: string; detail: string }) => { const entry = c.title.replace(/^New mark in [^:]*: /, "") + " · "; return (c.detail.startsWith(entry) ? c.detail.slice(entry.length) : c.detail).split(", ").map((x) => x.replace(/ · /g, " ").trim()); };
    for (const r of marks) {
      const had = before.filter((c) => c.title === r.title).flatMap(parts), now = parts(r);
      if (had.length && now.every((p) => had.includes(p) || (now.length === 1 && had.some((h) => h.endsWith(" " + p))))) told.add(r.event_key);
    }
    return told;
  }
  /** Coming up's open items and the plans' open milestones, each thing once: a milestone for something Coming up holds
   *  (the same day and name in that subject) is that item, and what is finished or removed on either side is over on both
   *  (owner, 2026-12-23: a submitted assignment was reminded again from the plan's own copy of it). */
  /** Which GUC courses a subject is: its link, or by its name when none is saved ("Electric Circuits" is Electrical
   *  Circuits I; "Physics 3" is both Physics III courses). A subject that could be several others is none. */
  private coursesOf(g: GucFacts, snap: Snapshot, id: string): string[] {
    const linked = g.links.filter((l) => l.subjectId === id).map((l) => l.courseKey), name = snap.spaces.find((x) => x.id === id)?.name;
    if (linked.length || !name) return linked;
    const r = resolveSubject(name, { links: [], courses: (g.courses || []).filter((c) => c.active), subjects: [] });
    return !r ? [] : "error" in r ? (courseFamily(r.options) || []).map((c) => c.courseKey) : [r.courseKey];
  }
  private deadlines(g: GucFacts, snap: Snapshot): Deadline[] {
    const subject = new Map(g.links.map((l) => [l.courseKey, l.subjectId]));
    const marks = snap.plans.flatMap((p) => p.tasks.filter((t) => t.milestone && t.due).map((t) => ({ spaceId: p.spaceId, t })));
    const coursesOf = new Map([...new Set(marks.map((m) => m.spaceId))].map((id): [string, string[]] => [id, this.coursesOf(g, snap, id)]));
    const same = (m: (typeof marks)[number], d: { title: string; due: string; courseKey: string }) => !!coursesOf.get(m.spaceId)?.includes(d.courseKey) && cairo(Date.parse(d.due)).ymd === m.t.due && sameName(d.title, m.t.title);
    const held = [...g.deadlines, ...(g.settled || [])];
    // A sitting whose time GUC didn't give is a day, not 23:59; what is already done is never reminded.
    return [...g.deadlines.filter((d) => !d.done && !marks.some((m) => m.t.done && same(m, d))).map((d) => ({ id: d.id, title: d.title, due: d.timeKnown === false ? cairo(Date.parse(d.due)).ymd : d.due, code: d.code, ...(d.kind ? { kind: d.kind } : {}), ...(d.place ? { place: d.place } : {}), ...(d.either ? { either: d.either } : {}), ...(subject.get(d.courseKey) ? { spaceId: subject.get(d.courseKey) } : {}) })),
      ...marks.filter((m) => !m.t.done && !held.some((d) => same(m, d))).map(({ spaceId, t }) => ({ id: `plan-${spaceId}-${t.id}`, title: t.title, due: t.time ? new Date(cairoAt(t.due!, t.time)).toISOString() : t.due!, spaceId }))];
  }

  /** One sweep: the snapshot and GUC's changes since the last one → the rules (and, only when they need it, one short
   *  organizer call) → actions recorded → one card, pushes by importance. Nothing changed: nothing at all. */
  sweep(kind: SweepKind) {
    const job = (this.running || Promise.resolve()).catch(() => {}).then(() => this.runSweep(kind));
    this.running = job;
    // More events than one sweep reads: the next one goes on from there now.
    void job.then(() => { if (this.more) { this.more = false; void this.sweep("event").catch((e) => this.host.log("warn", "[organizer] sweep: " + (e as Error).message)); } }, () => {});
    return job;
  }
  private more = false;
  private async runSweep(kind: SweepKind) {
    const started = this.clock(), s = await this.settings();
    if (kind !== "event" && !s.jobs[kind].on) return { changed: false, called: false, actions: 0, posted: false };
    // Facts that can't be read stop the sweep here, with nothing saved: it is tried again (the job's retry, the tick).
    const [[snap, g], done, mutes] = await Promise.all([this.facts(), this.done(), this.mutes()]);
    const [state] = await this.db.query<{ snapshot: Snapshot | null; slots: GucSlot[] | null; at: string | null }>("select snapshot, slots, events_after::text as at from organizer_sweeps where owner_id = $1 and kind = '_state'", [this.owner]);
    const [last] = await this.db.query<{ last_day: string | null; snapshot: { retry?: BriefRetry } | null }>("select last_day, snapshot from organizer_sweeps where owner_id = $1 and kind = $2", [this.owner, kind]);
    // The very first sweep only sets the baseline: what GUC already held is not news.
    const ev = state ? await this.events(state.at, g.links, g.deadlines)
      : { changes: [] as Change[], more: false, last: (await this.db.query<{ at: string }>("select created_at::text as at from guc_events where owner_id = $1 order by created_at desc limit 1", [this.owner]))[0]?.at };
    // A slot names its course by code once sync resolves it ("MATH 301"), by name before ("Mathematics III").
    const flatCode = (x?: string) => (x || "").toUpperCase().replace(/\s+/g, "");
    const subjectOfCode = (code: string, name?: string) => g.links.find((l) => (!!l.code && flatCode(l.code) === flatCode(code)) || (!!l.name && [code, name].some((x) => x && x.toLowerCase().trim() === l.name.toLowerCase().trim())))?.subjectId;
    const slotCh = state?.slots && g.slots.length ? slotChanges(state.slots, g.slots, started, subjectOfCode) : [];
    const today = cairo(started).ymd;
    const facts = { now: started, snap, prev: state?.snapshot || undefined, slots: datedSlots(g.slots, today, 8), deadlines: this.deadlines(g, snap), events: [...ev.changes, ...slotCh],
      // A class by its course code when the slot only names the course: read through the subject links.
      classes: g.slots.map((x) => ({ code: /^[A-Z]{2,5} ?\d{3}/.test(x.code) ? x.code : g.links.find((l) => l.name && [x.code, x.name].some((n) => n?.toLowerCase().trim() === l.name.toLowerCase().trim()))?.code || x.code, type: x.type, group: x.group, day: x.day, start: x.start, end: x.end, location: x.location })) };
    const watches = await this.watchRows();
    const nowCard = withGuc({ ...localNowCard({ spaces: snap.spaces, plans: snap.plans.map((p) => ({ spaceId: p.spaceId, tasks: p.tasks.map((t) => ({ title: t.title, due: t.due, done: t.done ? 1 : undefined, kind: t.milestone ? "milestone" as const : "task" as const })) })), today }) }, g.now);
    // The rules only propose changes to the plan and files; the organizer model takes them or not. Without a model that
    // answers, nothing proposed is taken (owner, 2026-11-27: no automated function overrides the AI).
    const known = ev.changes.length ? await this.known(ev.changes, g) : undefined;
    let plan = planSweep(kind, facts, { known, done, lastDay: last?.last_day || undefined, now: nowCard, mutes, watches, voice: s.level !== "quiet" });
    let called = false;
    if (plan.ask && this.host.complete && this.worthAsking(plan.asking)) {
      try {
        const reply = await this.host.complete({ ...plan.ask, model: snap.organizer?.model, reasoning: snap.organizer?.reasoning }); called = true; plan = readReply(reply, plan, snap, done);
        this.noteAsked(plan.asking);
      }
      catch (e) { this.host.log("warn", "[organizer] model: " + (e as Error).message); }
    }
    const today_ = kind !== "event" ? today : undefined, retry = last?.snapshot?.retry?.day === today ? last.snapshot.retry : undefined;
    // A brief tried again is the one the model wrote the first time.
    if (retry?.message && !plan.message) plan.message = retry.message;
    // What this sweep saw, so the next one sees only what changes after it, and what it found, kept until it was told:
    // both or neither, so a crash or an AI that doesn't answer never loses news and never brings it twice.
    const kept = await this.db.tx(async (t) => {
      await t.query(`insert into organizer_sweeps (owner_id, kind, snapshot, slots, events_after, last_at) values ($1, '_state', $2, $3, $4::timestamptz, now())
        on conflict (owner_id, kind) do update set snapshot = excluded.snapshot, slots = case when jsonb_array_length(excluded.slots) > 0 then excluded.slots else organizer_sweeps.slots end, events_after = coalesce(excluded.events_after, organizer_sweeps.events_after), last_at = now()`,
        [this.owner, snap, JSON.stringify(g.slots), ev.last ?? null]);
      // Where judging news began here (organizer-sync.ts `read`): the event before the first one a sweep looks at.
      await t.query("insert into organizer_sweeps (owner_id, kind, events_after) values ($1, $2, $3::timestamptz) on conflict do nothing", [this.owner, FIRST, (state && state.at) ?? ev.last ?? new Date(0).toISOString()]);
      const kept = plan.changed ? await this.keepNews(t, kind, plan, s, snap, facts.deadlines, today_) : undefined;
      // A timed brief counts as given once it was (below); until then the tick gives it again.
      const open = !!today_ && !!kept?.wanted, tries = (retry?.tries || 0) + 1;
      await t.query("insert into organizer_sweeps (owner_id, kind, last_day, last_at, snapshot) values ($1, $2, $3, now(), $4) on conflict (owner_id, kind) do update set last_day = coalesce(excluded.last_day, organizer_sweeps.last_day), last_at = now(), snapshot = excluded.snapshot",
        [this.owner, kind, open && tries < BRIEF_TRIES ? null : today, open && tries < BRIEF_TRIES ? { retry: { day: today, tries, ...(plan.message ? { message: plan.message } : {}) } } : null]);
      return kept;
    });
    this.more = ev.more;
    // The variable plans whose course changed (or whose day's check is due) are brought up to date first, so what Clem
    // tells about a quiz and what it planned for it is one message.
    const reviews = await this.reviewPlans(snap, g).catch((e): Reviewed[] => { this.host.log("warn", "[organizer] plans: " + (e as Error).message); return []; });
    let posted = false;
    if (kept || reviews.some((r) => r.say)) {
      const news = kept || await this.db.tx((t) => this.keepNews(t, kind, plan, s, snap, facts.deadlines, today_)), told = await this.deliverSweep(kind, news, s, snap, reviews);
      posted = told.posted;
      if (today_ && told.spoken) await this.db.query("update organizer_sweeps set last_day = $3, snapshot = null where owner_id = $1 and kind = $2", [this.owner, kind, today]);
    }
    await this.db.query("insert into organizer_runs (owner_id, kind, changed, model, actions, ms) values ($1, $2, $3, $4, $5, $6)", [this.owner, kind, plan.changed, called, plan.actions.length, this.clock() - started]);
    await this.db.query("delete from organizer_runs where owner_id = $1 and id not in (select id from organizer_runs where owner_id = $1 order by id desc limit 300)", [this.owner]);
    return { changed: plan.changed, called, actions: plan.actions.length, posted };
  }

  // ---------- Variable plans (core/variable-plan.ts) ----------
  /** Brings the variable plans that are due up to date with one AI request for all of them: a plan is due when something
   *  happened in its course (a post, a mail, a mark, a quiz added, moved, finished or taken off), and once a day. The AI
   *  gets everything since its last look in full, nothing picked out for it; it counts as seen only once the AI has
   *  answered. Its changes wait for the window (or the VPS worker) like any other, undone in words. */
  private async reviewPlans(snap: Snapshot, g: GucFacts, o: { daily?: boolean } = {}): Promise<Reviewed[]> {
    const plans = variablePlans(snap);
    if (!plans.length || !this.host.complete) return [];
    const now = this.clock(), c = cairo(now), out: (ReviewPlan & { state: ReviewState; rowKeys: string[]; last?: Date })[] = [];
    const rows = await this.db.query<{ kind: string; last_day: string | null; events_after: Date | null; snapshot: ReviewState | { day?: string; n?: number } | null }>("select kind, last_day, events_after, snapshot from organizer_sweeps where owner_id = $1 and (kind = 'plans' or kind like 'plan:%')", [this.owner]);
    const spent = rows.find((r) => r.kind === "plans")?.snapshot as { day?: string; n?: number } | undefined, used = spent?.day === c.ymd ? spent.n || 0 : 0;
    if (used >= REVIEWS_A_DAY) return [];
    // One whose last changes are still waiting to be applied is looked at after that, as it then is.
    const waiting = new Set((await this.db.query<{ id: string }>("select action->>'planId' as id from organizer_actions where owner_id = $1 and status in ('apply', 'revert') and action->>'type' = 'plan_review'", [this.owner])).map((r) => r.id));
    // GUC not read just now (starting, signed out): nothing is taken as gone.
    const known = !!g.now || g.deadlines.length > 0;
    for (const plan of plans) {
      if (waiting.has(plan.id)) continue;
      const row = rows.find((r) => r.kind === "plan:" + plan.id), state = (row?.snapshot || {}) as ReviewState;
      if (state.failed && now - state.failed < REVIEW_RETRY_MS) continue;
      const courses = this.coursesOf(g, snap, plan.spaceId), since = plan.variable.since || 0;
      // Made just now, it was made from what GUC had then. Without a record of the last look (another computer took over),
      // the news from around Clem's last change is shown again rather than missed.
      const from = row?.events_after ? Math.max(since, ms(row.events_after) - 864e5) : Math.max(since, (plan.variable.reviewed || 0) - 2 * 864e5);
      const got = courses.length ? await this.db.query<{ event_key: string; kind: string; title: string; detail: string; created_at: Date; body: string | null }>(
        `select e.event_key, e.kind, e.title, e.detail, e.created_at, a.body from guc_events e left join guc_announcements a on a.owner_id = e.owner_id and e.event_key = 'ann:' || a.announcement_id
         where e.owner_id = $1 and e.course_key = any($2::text[]) and e.created_at > $3 order by e.created_at limit 400`, [this.owner, courses, new Date(from)]) : [];
      const seen = new Set(state.seen || []), news = got.filter((e) => !seen.has(e.event_key)).slice(0, 40)
        .map((e): CourseNews => ({ key: e.event_key, kind: e.kind, title: e.title, detail: e.kind === "file_saved" ? "" : e.body || e.detail, at: ms(e.created_at) }));
      const mine = <T extends { courseKey: string }>(xs: T[]) => xs.filter((d) => courses.includes(d.courseKey));
      const upcoming = mine(g.deadlines).filter((d) => Date.parse(d.due) > now), up = upcomingSeen(upcoming, now), moved = known ? upcomingChange(state.up, up, now) : { changed: false, gone: [] };
      const lastDay = row?.last_day || cairo(since || now).ymd, daily = c.time >= REVIEW_FROM && lastDay < c.ymd;
      // A course that is over (nothing open, ahead or new) has nothing to look at.
      const alive = news.length > 0 || moved.changed || upcoming.length > 0 || plan.tasks.some((t) => !t.done && !t.milestone);
      if (!(alive && (daily || (!o.daily && (moved.changed || news.some((n) => newsNow(n.kind))))))) { if (!row && known) await this.saveReview(plan.id, { state: { seen: [], up }, day: lastDay }); continue; }
      const keys = new Set(news.map((n) => n.key));
      const [posts, materials] = courses.length ? await Promise.all([
        this.db.query<{ announcement_id: string; body: string; first_seen: Date }>("select announcement_id, body, first_seen from guc_announcements where owner_id = $1 and course_key = any($2::text[]) order by first_seen desc limit 12", [this.owner, courses]),
        this.db.query<{ material_id: string; week: string; title: string; kind: string }>("select material_id, week, title, kind from guc_materials where owner_id = $1 and course_key = any($2::text[]) order by first_seen desc limit 120", [this.owner, courses])]) : [[], []];
      out.push({ plan, news, upcoming, gone: moved.gone, settled: mine(g.settled || []).slice(-15),
        posts: posts.filter((p) => !keys.has("ann:" + p.announcement_id)).slice(0, 6).map((p) => ({ body: p.body, at: ms(p.first_seen) })),
        materials: materials.reverse().map((m) => ({ week: m.week, title: m.title, kind: m.kind, ...(keys.has("mat:" + m.material_id) ? { fresh: true } : {}) })),
        // Kept: the keys of the last day's news, which the next look reads again (a sync may land out of order).
        state: { seen: [...got.filter((e) => seen.has(e.event_key) || keys.has(e.event_key)).map((e) => e.event_key)].slice(-400), up: known ? up : state.up }, rowKeys: [...keys], last: got.filter((e) => keys.has(e.event_key)).at(-1)?.created_at });
    }
    if (!out.length) return [];
    const today = c.ymd, ask = reviewAsk({ now, plans: out, snap, classes: datedSlots(g.slots, today, 14) });
    await this.db.query("insert into organizer_sweeps (owner_id, kind, snapshot, last_at) values ($1, 'plans', $2, now()) on conflict (owner_id, kind) do update set snapshot = excluded.snapshot, last_at = now()", [this.owner, { day: today, n: used + 1 }]);
    let reviews: ReturnType<typeof readReviews> = null;
    try { reviews = readReviews(await this.host.complete({ ...ask, model: snap.organizer?.model, reasoning: snap.organizer?.reasoning, source: "sweep" }), out.map((x) => x.plan), today); if (!reviews) this.host.log("warn", "[organizer] plan review: unreadable answer"); }
    catch (e) { this.host.log("warn", "[organizer] plan review: " + (e as Error).message); }
    // No answer: nothing counts as seen, and the same news goes to the AI again.
    if (!reviews) { for (const x of out) await this.saveReview(x.plan.id, { failed: now }); return []; }
    const done: Reviewed[] = [];
    for (const r of reviews) {
      const action: ProAction = { type: "plan_review", spaceId: r.plan.spaceId, planId: r.plan.id, at: now, summary: r.summary, changes: r.changes }, key = actionKey(action);
      const changed = r.changes.length > 0 && await this.record(key, "plan", action, describe(action, (id) => snap.spaces.find((s) => s.id === id)?.name), "apply");
      done.push({ key, spaceId: r.plan.spaceId, ...(r.say ? { say: r.say } : {}), ...(changed ? { summary: r.summary } : {}) });
    }
    // Seen, and its message kept with it until it was told (dropReviews).
    for (const x of out) { const d = done.find((r) => r.say && reviews!.some((v) => v.plan.id === x.plan.id && r.key === actionKey({ type: "plan_review", spaceId: v.plan.spaceId, planId: v.plan.id, at: now, summary: v.summary, changes: v.changes } as ProAction)));
      await this.saveReview(x.plan.id, { state: { ...x.state, ...(d ? { say: { key: d.key, text: d.say!, spaceId: d.spaceId } } : {}) }, after: x.last, day: c.time >= REVIEW_FROM ? today : undefined }); }
    if (done.some((d) => d.summary)) this.host.changed?.();
    return done;
  }
  private async saveReview(planId: string, o: { state?: ReviewState; after?: Date; day?: string; failed?: number }) {
    await this.db.query(`insert into organizer_sweeps (owner_id, kind, snapshot, events_after, last_day, last_at) values ($1, $2, $3, $4, $5, now())
      on conflict (owner_id, kind) do update set snapshot = case when $6 then coalesce(organizer_sweeps.snapshot, '{}'::jsonb) || excluded.snapshot else excluded.snapshot end,
        events_after = coalesce(excluded.events_after, organizer_sweeps.events_after), last_day = coalesce(excluded.last_day, organizer_sweeps.last_day), last_at = now()`,
      [this.owner, "plan:" + planId, o.failed ? { failed: o.failed } : o.state || {}, o.after || null, o.day || null, !!o.failed]);
  }
  /** The day's check, from the tick: only when a plan's is due. What it has to say is the AI's own words already, so it
   *  is posted as it is rather than paying a second AI to say it. */
  private async dailyPlans() {
    await this.leftReviews();
    if (cairo(this.clock()).time < REVIEW_FROM) return;
    if (!variablePlans(await this.workspace()).length) return;
    const [snap, g] = await this.facts();
    await this.sayReviews(await this.reviewPlans(snap, g, { daily: true }), await this.settings());
  }
  /** Messages of plan reviews a crash left untold: said now, unless the briefing they were in was. */
  private async leftReviews() {
    const rows = await this.db.query<{ say: NonNullable<ReviewState["say"]> }>("select snapshot->'say' as say from organizer_sweeps where owner_id = $1 and kind like 'plan:%' and jsonb_typeof(snapshot->'say') = 'object'", [this.owner]);
    if (!rows.length) return;
    const left: Reviewed[] = [];
    for (const { say } of rows) if (!say.voice || !(await this.wasSaid(say.voice))) left.push({ key: say.key, spaceId: say.spaceId, say: say.text });
    await this.sayReviews(left, await this.settings());
  }
  private async dropReviews() { await this.db.query("update organizer_sweeps set snapshot = snapshot - 'say' where owner_id = $1 and kind like 'plan:%' and snapshot ? 'say'", [this.owner]); }
  private async sayReviews(reviews: Reviewed[], s: ProSettings) {
    let said = 0;
    if (delivery(s, { news: true, urgent: false }).post) for (const r of reviews) if (r.say) {
      const id = await this.post(r.say, "said:" + r.key);
      if (!id) continue;
      await this.push("said:" + r.key, "Clem", r.say, { chat: (await this.workspace()).mainId || "main", message: id }, s, { channels: ASKED });
      said++;
    }
    await this.dropReviews();
    return said;
  }

  /** A sweep said as plain messages, one per thing (core/proactivity/sweep.ts sweepMessages): each its own post, its own
   *  notification and Telegram message. Nothing waits on a tap: what Clem did is applied by the window (undone in
   *  words, clem.undo), and what it asks is a question the person answers in the thread. */
  /** What a sweep found, written down in the transaction that moves the sweep's position on: changes to apply, and each
   *  thing to tell as 'held' until an AI told it. Returns what the briefing needs. */
  private async keepNews(t: Db, kind: SweepKind, plan: ReturnType<typeof planSweep>, s: ProSettings, snap: Snapshot, deadlines: Deadline[], day?: string) {
    const name = (id?: string) => snap.spaces.find((x) => x.id === id)?.name, now = this.clock();
    const fresh = async (key: string) => !(await t.query("select 1 from organizer_actions where owner_id = $1 and key = $2", [this.owner, key])).length;
    // Actions: changes wait for the window to apply them. Notes are recorded as said only once an AI has said them
    // (below): without one they are not lost, and the next sweep brings them again.
    const taken: ProAction[] = [];
    for (const a of plan.actions) {
      if (a.type === "note") { if (await fresh(actionKey(a))) taken.push(a); continue; }
      if (await this.record(actionKey(a), kind, a, describe(a, name), needsConfirm(a) ? "confirm" : "apply", undefined, t)) taken.push(a);
    }
    for (const h of plan.hits) await t.query("update organizer_watches set fired = fired + 1, last_fired = now() where owner_id = $1 and id = $2", [this.owner, h.watch.id]);
    // Attention: urgent and notify are said (urgent pushed now), digest is named in passing, silent nothing.
    const said: RatedChange[] = [];
    for (const r of plan.rated.filter((r) => r.level === "urgent" || r.level === "notify")) if (await fresh("change:" + r.change.key)) said.push(r);
    // What the person asked to hear is told (once) whatever its level, in Clem's words when it has them.
    const hitKeys = new Set(plan.hits.map((h) => h.change.key)), asked: RatedChange[] = [];
    for (const h of plan.hits) if (!said.some((r) => r.change.key === h.change.key) && await fresh("change:" + h.change.key)) { const r = plan.rated.find((x) => x.change.key === h.change.key); asked.push({ change: h.change, level: "urgent", why: "You asked.", ...(r?.say ? { say: r.say } : {}) }); }
    const urgent = said.some((r) => r.level === "urgent") || plan.hits.length > 0 || taken.some((a) => needsConfirm(a) || (a.type === "note" && a.kind === "clash"));
    // News is news whichever sweep found it: a timed sweep that carries some speaks as an event sweep would.
    // A note (a follow-up, a clash, a question) is worth a message too: it waits for one otherwise.
    const news = said.length + asked.length > 0 || taken.some((a) => a.type === "note");
    const say = delivery(s, kind === "event" ? { news, urgent } : { job: kind as JobKind, news, urgent });
    // News a quieter level kept back (worth knowing, not worth a message then) is told with the next thing Clem says,
    // for a week; then it is only in the log.
    const heldRows = say.post ? await this.heldRows(t) : [];
    const told = [...asked, ...said];
    const held = heldRows.flatMap((r) => (told.some((x) => x.change.key === r.action.change?.key) ? [] : heldChange(r)));
    const x: SayContext = { now, name, deadlines };
    const also = plan.rated.filter((r) => r.level === "digest" && !hitKeys.has(r.change.key)).map((r) => r.change);
    const msgs = sweepMessages(kind, { told: [...told, ...held], asked: hitKeys, also, message: plan.message, brief: plan.brief, actions: taken }, x);
    const wanted = msgs.length > 0 && say.post && !(kind === "event" && !urgent && !taken.some((a) => a.type === "note") && this.morning(s));
    const notes = taken.filter((a) => a.type === "note");
    const key = voiceKeyOf(kind, [...[...told, ...held].map((r) => r.change.key), ...notes.map(actionKey)], now, day);
    const textOf = new Map(msgs.flatMap((m) => m.tells.map((k) => [k, m.text] as const)));
    for (const [n, r] of told.entries()) { const text = textOf.get(r.change.key) || r.say || plainText(r.change, x); await this.record("change:" + r.change.key, kind, { type: "note", kind: "info", text: text.slice(0, 300) }, text, "held", { n, change: r.change, level: r.level, ...(r.say ? { say: r.say } : {}), ...(wanted ? { voice: key } : say.post ? {} : { by: "level" }) }, t); }
    if (wanted && heldRows.length) await t.query("update organizer_actions set action = action || jsonb_build_object('voice', $3::text) where owner_id = $1 and key = any($2::text[]) and status = 'held'", [this.owner, heldRows.map((r) => r.key), key]);
    return { key, msgs, told, held, heldRows, notes, wanted, x, now, name };
  }
  /** News waiting to be told, for a week, the urgent first: what one briefing takes, in the order it happened. A row in
   *  a briefing being written, or left by a crash in one, is the tick's (tellHeld). */
  private async heldRows(t: Db): Promise<HeldRow[]> {
    const rows = await t.query<HeldRow>("select key, action from organizer_actions where owner_id = $1 and status = 'held' and created_at > $2 and not (action ? 'voice') order by (action->>'level' = 'urgent') desc nulls last, created_at desc, (action->>'n')::int desc nulls last, key desc limit $3", [this.owner, new Date(this.clock() - 7 * 864e5), HELD_AT_ONCE]);
    const order = await t.query<{ key: string }>("select key from organizer_actions where owner_id = $1 and key = any($2::text[]) order by created_at, (action->>'n')::int nulls first, key", [this.owner, rows.map((r) => r.key)]);
    return order.map((o) => rows.find((r) => r.key === o.key)!);
  }
  /** The briefing a sweep's news goes in. `spoken`: an AI answered (or nothing was to be said). */
  private async deliverSweep(kind: SweepKind, n: Awaited<ReturnType<Organizer["keepNews"]>>, s: ProSettings, snap: Snapshot, reviews: Reviewed[] = []) {
    // Nothing goes to the person as a template (owner, 2026-11-21: "sent to AI and AI does the action itself"): what
    // this sweep would say, with each change in full, is a briefing for the main thread's AI, which writes the messages
    // (or none), and fixes or does what the news calls for first. Without an AI that answers, nothing is said: the news
    // stays held and goes with the next briefing. Quiet speaks only for what is urgent (delivery above).
    if (n.wanted && reviews.some((r) => r.say)) await this.db.query("update organizer_sweeps set snapshot = jsonb_set(snapshot, '{say,voice}', to_jsonb($2::text)) where owner_id = $1 and kind like 'plan:%' and jsonb_typeof(snapshot->'say') = 'object'", [this.owner, n.key]);
    const spoken = n.wanted ? await this.voice(n.key, sweepBrief(kind, n.now, n.msgs, [...n.told, ...n.held], n.x, reviews.map((r) => ({ ...r, space: n.name(r.spaceId) })), await this.known([...n.told, ...n.held].map((r) => r.change))), s) : null;
    // A review's message is part of the briefing, so a quiz and what was planned for it are told together. With nothing
    // else to tell (or no AI to tell it), it goes out as the AI already wrote it.
    const own = spoken === null ? await this.sayReviews(reviews, s) : 0;
    if (spoken !== null) {
      if (reviews.length) await this.dropReviews();
      for (const a of n.notes) await this.record(actionKey(a), kind, a, describe(a, n.name), "said");
    }
    if (n.wanted) await this.settleHeld([...n.told.map((r) => "change:" + r.change.key), ...n.heldRows.map((r) => r.key)], spoken !== null);
    return { posted: !!spoken || own > 0, spoken: spoken !== null };
  }
  /** Held news after its briefing: said, or free for the next one. */
  private async settleHeld(keys: string[], said: boolean) {
    if (!keys.length) return;
    await this.db.query(said ? "update organizer_actions set status = 'said', updated_at = now() where owner_id = $1 and key = any($2::text[]) and status = 'held'"
      : "update organizer_actions set action = action - 'voice' where owner_id = $1 and key = any($2::text[]) and status = 'held'", [this.owner, keys.map((k) => k.slice(0, 300))]);
  }
  /** Was this briefing answered before a crash or restart? Its record, or its messages in the main thread. */
  private async wasSaid(key: string) {
    return (await this.db.query("select 1 from organizer_actions where owner_id = $1 and key = $2", [this.owner, `said:${key}`.slice(0, 300)])).length > 0 || !!(await this.host.spoken?.(key).catch(() => []))?.length;
  }
  /** The `morningNews` switch (off by default): news that can wait is held until quiet hours end; the tick tells it. */
  private morning(s: ProSettings) { const now = this.clock(); return !!this.host.switches?.morningNews && inQuiet(s, now) && !(this.where && reach(this.where, now) === "app"); }
  private heldFails = 0; private heldNext = 0;
  /** News still held because no AI could tell it (or a crash came first), from the tick: told now rather than when
   *  something else happens. What the person's level kept back stays for the next thing Clem says, and so does what a
   *  version before this one held (no `n`): it could note news as held after the AI had already posted it. */
  private async tellHeld() {
    const now = this.clock();
    if (now < this.heldNext) return;
    const left = await this.db.query<HeldRow>("select key, action from organizer_actions where owner_id = $1 and status = 'held' and created_at > $2 and action ? 'voice' order by created_at, (action->>'n')::int nulls first, key", [this.owner, new Date(now - 7 * 864e5)]);
    const waiting = await this.db.query<{ urgent: boolean }>("select action->>'level' = 'urgent' as urgent from organizer_actions where owner_id = $1 and status = 'held' and created_at > $2 and action ? 'change' and action ? 'n' and not (action ? 'voice') and action->>'by' is null", [this.owner, new Date(now - 7 * 864e5)]);
    if (!left.length && !waiting.length) return;
    const s = await this.settings();
    // Left in a briefing by a crash: the same briefing again under its own key, so one already answered isn't written twice.
    for (const voice of new Set(left.map((r) => r.action.voice!))) if (await this.tellRows(left.filter((r) => r.action.voice === voice), s, voice) === null) return;
    if (waiting.length && !(this.morning(s) && !waiting.some((r) => r.urgent)) && delivery(s, { news: true, urgent: waiting.some((r) => r.urgent) }).post) {
      const rows = await this.heldRows(this.db);
      await this.tellRows(rows, s, voiceKeyOf("event", rows.map((r) => r.action.change?.key || r.key), now));
    }
  }
  private async tellRows(rows: HeldRow[], s: ProSettings, key: string) {
    const now = this.clock(), [snap, g] = await this.facts(), name = (id?: string) => snap.spaces.find((x) => x.id === id)?.name;
    const x: SayContext = { now, name, deadlines: this.deadlines(g, snap) }, held = rows.flatMap(heldChange), keys = rows.map((r) => r.key);
    if (!held.length) return this.settleHeld(keys, true).then(() => 0);
    const msgs = sweepMessages("event", { told: held, asked: new Set(), also: [], brief: [], actions: [] }, x);
    await this.db.query("update organizer_actions set action = action || jsonb_build_object('voice', $3::text) where owner_id = $1 and key = any($2::text[]) and status = 'held'", [this.owner, keys, key]);
    const spoken = await this.voice(key, sweepBrief("event", now, msgs, held, x, [], await this.known(held.map((r) => r.change), g)), s);
    await this.settleHeld(keys, spoken !== null);
    // No AI: asked again a little later each time, up to an hour.
    this.heldFails = spoken === null ? this.heldFails + 1 : 0;
    this.heldNext = spoken === null ? now + Math.min(3600_000, 600_000 * 2 ** (this.heldFails - 1)) - 30_000 : 0;
    return spoken;
  }
  /** Timed briefs of today no AI could say yet, and news no sweep has read (a poke that was lost, a sweep that stopped). */
  private async catchLeft() {
    const today = cairo(this.clock()).ymd;
    const briefs = await this.db.query<{ kind: JobKind }>("select kind from organizer_sweeps where owner_id = $1 and kind = any($2::text[]) and snapshot->'retry'->>'day' = $3", [this.owner, JOB_KINDS, today]);
    for (const b of briefs) await this.sweep(b.kind).catch((e) => this.host.log("warn", `[organizer] ${b.kind}: ` + (e as Error).message));
    const waiting = await this.db.query("select 1 from organizer_sweeps w where w.owner_id = $1 and w.kind = '_state' and exists (select 1 from guc_events e where e.owner_id = $1 and e.created_at > coalesce(w.events_after, to_timestamp(0)))", [this.owner]);
    if (waiting.length) await this.poke("news waiting");
  }
  /** A briefing for the main thread's AI (EngineHost.speak): it writes what to tell the person, each message its own
   *  post in the main thread, and every message is notified on the desktop and Telegram. The number of messages (0: it
   *  judged nothing worth saying), or null when no AI could answer (the caller keeps the briefing for later). */
  async voice(key: string, brief: string, s?: ProSettings, o: { loud?: boolean } = {}): Promise<number | null> {
    if (!this.host.speak) { this.host.log("warn", "[organizer] no AI to speak with: kept for later"); return null; }
    s ||= await this.settings();
    const now = this.clock(), held = !o.loud && inQuiet(s, now) && !(this.where && reach(this.where, now) === "app");
    // Answered already, and Clem stopped before it noted that: what it wrote is only notified, not written again.
    if ((await this.db.query("select 1 from organizer_actions where owner_id = $1 and key = $2", [this.owner, `said:${key}`.slice(0, 300)])).length) return 0;
    let said: { id: string; text: string }[] = (await this.host.spoken?.(key).catch(() => [])) || [];
    if (!said.length) try { said = (await this.host.speak({ key, brief: held ? heldNote(quietEnd(s, now)) + "\n" + brief : brief })).messages; }
    catch (e) { this.host.log("warn", "[organizer] the AI couldn't speak: " + (e as Error).message); return null; }
    const main = (await this.workspace()).mainId || "main";
    for (const [i, m] of said.entries()) await this.push(`${key}:${i}`, "Clem", m.text, { chat: main, message: m.id }, s, { channels: ASKED, loud: o.loud });
    const line = said.map((m) => m.text).join(" / ") || "Nothing worth saying.";
    await this.record(`said:${key}`, "voice", { type: "note", kind: "info", text: line.slice(0, 300) }, line, "said");
    this.host.changed?.();
    return said.length;
  }
  /** Records an action once (by key); false when it was already there. */
  private async record(key: string, sweep: string, action: ProAction, text: string, status: string, extra?: object, db: Db = this.db) {
    const rows = await db.query("insert into organizer_actions (owner_id, key, sweep, action, text, status, created_at) values ($1, $2, $3, $4, $5, $6, $7) on conflict do nothing returning 1",
      [this.owner, key.slice(0, 300), sweep, { ...action, ...(extra || {}) }, text.slice(0, 300), status, new Date(this.clock())]);
    return rows.length > 0;
  }
  /** A card from elsewhere in the engine (the VPS mover's "done"): posted once per key in the main thread. */
  announce(content: string, key: string) { return this.post(content, key); }
  /** A main-thread message for the window to pick up (once per key, channel 'app'). */
  private async post(content: string, key: string) {
    const fresh = await this.db.query("insert into notifications_sent (owner_id, event_key, channel) values ($1, $2, 'app') on conflict do nothing returning 1", [this.owner, key]);
    if (!fresh.length) return undefined;
    const id = "pro-" + randomUUID();
    await this.db.query("insert into organizer_posts (owner_id, id, content) values ($1, $2, $3)", [this.owner, id, content]);
    this.host.changed?.();
    return id;
  }

  // ---------- Notifications ----------
  /** A notification on each of `channels` (default: the desktop), once per key and channel ever
   *  (notifications_sent). In quiet hours it waits (notify_queue) and goes when they end. Telegram goes only while it is
   *  paired, with the cards when there are any; one that fails waits ten minutes and is tried again. */
  async push(key: string, title: string, body: string, open: Open, s?: ProSettings, o: { channels?: Outward[]; cards?: string; loud?: boolean } = {}) {
    s ||= await this.settings();
    const got: string[] = [];
    for (const ch of o.channels || ["push"]) got.push(await this.pushOn(ch, key, title, body, open, s, o.cards, o.loud));
    return got.includes("sent") ? "sent" : got.includes("deferred") ? "deferred" : got.includes("sent-before") ? "sent-before" : got.includes("seen") ? "seen" : "off";
  }
  /** `loud`: a reminder the person set for that time rings through quiet hours. */
  private async pushOn(ch: Outward, key: string, title: string, body: string, open: Open, s: ProSettings, cards?: string, loud?: boolean) {
    const now = this.clock();
    // A main-thread message (one that opens a chat): only in the app while the person is reading the main thread; with
    // Clem open elsewhere, Telegram and a toast; with no desktop open, Telegram only (core/presence.ts). Seen in the app
    // counts as told, so it isn't sent later either.
    if (open.chat && this.where) {
      const r = reach(this.where, now);
      if (r === "app") { await this.db.query("insert into notifications_sent (owner_id, event_key, channel) values ($1, $2, $3) on conflict do nothing", [this.owner, key, ch]); return "seen"; }
      if (!reaches(r, ch)) return "off";
    }
    // The VPS is out of this PC's reach but still talks on Telegram: it says things there, this PC here.
    if (ch === "telegram" && this.telegram?.held) return "off";
    if (ch === "telegram" && !(await this.telegram?.paired().catch(() => false))) return "off";
    if ((await this.db.query("select 1 from notifications_sent where owner_id = $1 and event_key = $2 and channel = $3", [this.owner, key, ch])).length) return "sent-before";
    // Held (again): a row already queued moves to its new time, so a failed retry from flush is not dropped.
    const later = (at: number) => this.db.query("insert into notify_queue (owner_id, event_key, channel, payload, due_at) values ($1, $2, $3, $4, $5) on conflict (owner_id, event_key, channel) do update set due_at = excluded.due_at, payload = excluded.payload || jsonb_build_object('at', coalesce(notify_queue.payload->'at', excluded.payload->'at'))", [this.owner, key, ch, { title, body, open, at: now, ...(cards ? { cards } : {}) }, new Date(at)]);
    if (inQuiet(s, now) && !loud) { await later(quietEnd(s, now)); return "deferred"; }
    const fresh = await this.db.query("insert into notifications_sent (owner_id, event_key, channel) values ($1, $2, $3) on conflict do nothing returning 1", [this.owner, key, ch]);
    if (!fresh.length) return "sent-before";
    if (ch === "push") {
      // Not shown: not marked sent, so a held one stays queued and the next flush tries it again.
      try { this.host.notify({ key, title: title.slice(0, 120), body: body.slice(0, 240), open }); }
      catch (e) { await this.db.query("delete from notifications_sent where owner_id = $1 and event_key = $2 and channel = 'push'", [this.owner, key]); throw e; }
      return "sent";
    }
    try { await this.telegram!.deliver({ title, body, cards, open, key }); return "sent"; }
    catch (e) {
      this.host.log("warn", "[organizer] telegram: " + (e as Error).message);
      await this.db.query("delete from notifications_sent where owner_id = $1 and event_key = $2 and channel = 'telegram'", [this.owner, key]);
      await later(now + 600_000);
      return "deferred";
    }
  }

  // ---------- Telegram ----------
  /** The first time: nothing is assumed and nothing is asked. A new person starts with no timed routines (no morning
   *  plan they never asked for), only news about their own courses and deadline reminders. Clem posts no hello and no
   *  questions: routines (clem.routine) and preferences (clem.prefs) come from what the person says in chat, when they
   *  say it, or from Settings. True when the quiet defaults were saved now. */
  async quietStart() {
    const [saved] = await this.db.query("select 1 from organizer_settings where owner_id = $1", [this.owner]);
    if (saved) return false;
    // Balanced: news that matters and deadline reminders are said; routine uploads wait as one line under the next card.
    await this.setSettings({ level: "balanced", jobs: { morning: { on: false }, midday: { on: false }, evening: { on: false }, weekly: { on: false } } });
    // Nothing the person chose: what they set on their other machine (the PC or the VPS) always counts over it.
    await this.db.query("update organizer_settings set updated_at = to_timestamp(0) where owner_id = $1", [this.owner]);
    return true;
  }
  /** The Telegram pair card in the main thread. The engine posts it only when the person asks (Settings → Pair in
   *  chat); it never appears by itself. Never twice for the same reason. */
  async offerTelegram(why: "first" | "channel" | "asked") {
    const t = this.telegram;
    if (!t?.available || (why !== "asked" && await t.paired())) return null;
    if (why === "first" && !(await t.status().catch(() => null))?.configured) return null;
    return this.post(cardBlock({ type: "telegram_pair" }), why === "asked" ? `telegram-pair:asked:${this.clock()}` : `telegram-pair:${why}`);
  }
  /** Every 10 minutes: deadline reminders (48h and 3h before, by default), then what quiet hours held back. */
  async tick() {
    const s = await this.settings(), now = this.clock();
    await this.ring().catch((e) => this.host.log("warn", "[organizer] reminders: " + (e as Error).message));
    {
      // After any sweep that is running, never beside it.
      const job = (this.running || Promise.resolve()).catch(() => {}).then(async () => {
        await this.tellHeld().catch((e) => this.host.log("warn", "[organizer] held news: " + (e as Error).message));
        await this.dailyPlans();
      }).catch((e) => this.host.log("warn", "[organizer] plans: " + (e as Error).message));
      this.running = job;
      await job;
    }
    await this.catchLeft().catch((e) => this.host.log("warn", "[organizer] waiting news: " + (e as Error).message));
    // Without GUC's list nothing is known to be due: said on a later tick, not guessed now.
    const read = await this.facts().catch((e) => { this.host.log("warn", "[organizer] deadline reminders wait: " + (e as Error).message); return null; });
    if (read) {
      const [snap, g] = read;
      const name = (id?: string) => snap.spaces.find((x) => x.id === id)?.name;
      const due = deadlineReminders(this.deadlines(g, snap), now, s.deadlineHours, beforeQuiet(s, now));
      const said: (typeof due[number] & { text: string })[] = [];
      // In quiet hours a reminder that can wait is not written yet: one written at midnight and sent at 07:30 told the
      // person to do what they had finished in between (owner, 2026-12-23). It is written when quiet hours end, from what
      // is true then. Written now all the same: when they are reading the main thread, or it would be over by then.
      const asleep = inQuiet(s, now) && !(this.where && reach(this.where, now) === "app"), morning = quietEnd(s, now);
      for (const r of due) {
        if ((await this.db.query("select 1 from organizer_actions where owner_id = $1 and key = $2", [this.owner, r.key])).length) continue;
        // Just told as news (a deadline that appeared already inside the window): the 48-hour reminder would only repeat it.
        if (r.hours > 3 && (await this.db.query("select 1 from organizer_actions where owner_id = $1 and (key = $2 or key like $3) and created_at > $4 limit 1", [this.owner, "change:dl:" + r.deadline.id, "change:dl:" + r.deadline.id.replace(/[\\%_]/g, "\\$&") + ":%", new Date(now - 12 * 3600e3)])).length) {
          await this.record(r.key, "reminder", { type: "note", kind: "info", text: `${r.deadline.title}: told as news, not reminded again` }, `Skipped a repeat reminder for ${r.deadline.title}`.slice(0, 300), "skipped");
          continue;
        }
        if (asleep && now + r.left > morning) continue;
        said.push({ ...r, text: deadlineText(r.deadline, now, name, asleep ? {} : { left: r.left }) });
      }
      // The AI tells them (owner, 2026-11-16 and 2026-11-21): what is coming up goes to it as a briefing with the item as
      // Coming up holds it, and it checks, corrects and says it in its own words, or says nothing when it already told
      // them. Recorded once it has; without an AI it is tried again on the next tick while the reminder is still due.
      if (said.length && delivery(s, { news: true, urgent: said.some((r) => r.hours <= 3) }).post) {
        const spoken = await this.voice(remindersKey(said.map((r) => r.key)), reminderBrief(now, said, await this.routineContext().catch(() => ""), await this.reminderFacts(g, said.map((r) => dueAt(r.deadline.due)))), s);
        if (spoken !== null) for (const r of said) await this.record(r.key, "reminder", { type: "note", kind: "info", text: r.text.slice(0, 300) }, r.text, "said");
      } else for (const r of said) await this.record(r.key, "reminder", { type: "note", kind: "info", text: r.text.slice(0, 300) }, r.text, "skipped");
    }
    await this.gucPassword().catch((e) => this.host.log("warn", "[organizer] guc password: " + (e as Error).message));
    await this.routinePages().catch((e) => this.host.log("warn", "[organizer] page routines: " + (e as Error).message));
    await this.pendingRuns().catch((e) => this.host.log("warn", "[organizer] routines: " + (e as Error).message));
    // A one-time routine whose moment passed while Clem was closed runs now.
    for (const r of (await this.routines()).filter((x) => x.live && !x.lastRun && x.trigger.type === "at" && Date.parse((x.trigger as { at: string }).at) <= now)) await this.runRoutine(r.id, { kind: "schedule" }).catch(() => {});
    return this.flush();
  }
  /** GUC stopped accepting the password (docs/GUC-VPS-ENGINE.md "Password expiry"): on the day it failed, the card in
   *  the main thread and an urgent notice on every channel the person turned on, once (guc-auth:<that day>); after that
   *  at most one gentle reminder a day, never in quiet hours. Called when it fails and on every tick. */
  async gucPassword() {
    const [row] = await this.db.query<{ since: Date | null }>("select password_needed as since from guc_account where owner_id = $1", [this.owner]);
    const s = await this.settings(), due = passwordDue(ms(row?.since) || null, this.clock(), s);
    if (!due) return null;
    const card = cardBlock({ type: "guc_password" }), said = due.kind === "notice" ? PASSWORD_NOTICE : PASSWORD_REMINDER;
    if (due.kind === "notice") await this.post(card, due.key);
    await this.push(due.key, said.title, said.body, { route: "#" + PASSWORD_ROUTE }, s, { channels: passwordChannels(s), cards: card });
    return due.kind;
  }
  /** Drops the waiting main-thread messages the person has seen in Clem, and notes them as told, which the other machine
   *  hears too (organizer-sync.ts `sent`). Seen: said by `until`, with the main thread in front of them since, or
   *  before something they wrote there in the app. Words from Telegram don't count: it is what Telegram missed. */
  private async dropSeen(until = 0) {
    const rows = await this.db.query<{ event_key: string; channel: Outward; payload: { open?: Open; at?: number }; due_at: Date }>("select event_key, channel, payload, due_at from notify_queue where owner_id = $1 and payload->'open'->>'chat' is not null", [this.owner]);
    if (!rows.length) return;
    const w = await this.host.workspace?.().catch(() => null) as { chats?: { id: string; messages?: { id?: string; role?: string; at?: number; via?: string }[] }[] } | null | undefined;
    for (const r of rows) {
      const messages = w?.chats?.find((c) => c.id === r.payload.open!.chat)?.messages || [];
      // One an older version left has no time: it was said before it was due.
      const at = Number(messages.find((m) => m.id && m.id === r.payload.open!.message)?.at || r.payload.at) || +new Date(r.due_at);
      if (at > until && !messages.some((m) => m.role === "user" && !m.via && Number(m.at) > at)) continue;
      await this.db.tx(async (t) => {
        await t.query("insert into notifications_sent (owner_id, event_key, channel, sent_at) values ($1, $2, $3, $4) on conflict do nothing", [this.owner, r.event_key, r.channel, new Date(this.clock())]);
        await t.query("delete from notify_queue where owner_id = $1 and event_key = $2 and channel = $3", [this.owner, r.event_key, r.channel]);
      });
    }
  }
  /** Sends what quiet hours held back, once each, but not what the person has seen in Clem meanwhile (dropSeen). A row leaves the queue only once its push went (or was sent before,
   *  or its channel is off): one that failed waits for its next time, and one a crash or restart interrupted is still
   *  there for the next flush. */
  async flush() {
    const s = await this.settings();
    if (inQuiet(s, this.clock())) return 0;
    await this.dropSeen().catch((e) => this.host.log("warn", "[organizer] seen messages: " + (e as Error).message));
    const rows = await this.db.query<{ event_key: string; channel: Outward; payload: { title: string; body: string; open: Open; cards?: string }; due_at: Date }>("select event_key, channel, payload, due_at from notify_queue where owner_id = $1 and due_at <= $2 order by due_at", [this.owner, new Date(this.clock())]);
    let sent = 0;
    for (const r of rows) {
      let got: string;
      try { got = await this.push(r.event_key, r.payload.title, r.payload.body, r.payload.open, s, { channels: [r.channel], cards: r.payload.cards }); }
      catch (e) { this.host.log("warn", "[organizer] held push: " + (e as Error).message); continue; }
      if (got === "sent") sent++;
      // Deferred again: pushOn moved its due_at on, so this row (the same due_at) is no longer the one to drop.
      if (got !== "deferred") await this.db.query("delete from notify_queue where owner_id = $1 and event_key = $2 and channel = $3 and due_at = $4", [this.owner, r.event_key, r.channel, r.due_at]);
    }
    return sent;
  }

  // ---------- The window ----------
  /** Posts for the main thread, actions to apply and changes to put back, until acknowledged. */
  async inbox(): Promise<ProInbox> {
    const posts = await this.db.query<{ id: string; content: string; created_at: Date }>("select id, content, created_at from organizer_posts where owner_id = $1 and delivered_at is null order by created_at limit 50", [this.owner]);
    const apply = await this.db.query<{ key: string; action: ProAction }>("select key, action from organizer_actions where owner_id = $1 and status = 'apply' order by created_at limit 100", [this.owner]);
    const revert = await this.db.query<{ key: string; undo: Undo }>("select key, undo from organizer_actions where owner_id = $1 and status = 'revert' order by updated_at limit 50", [this.owner]);
    return { posts: posts.map((p) => ({ id: p.id, content: p.content, at: ms(p.created_at) })), apply: apply.map((a) => ({ key: a.key, action: a.action })), revert: revert.map((r) => ({ key: r.key, undo: r.undo })) };
  }
  async ack(o: { posts?: string[]; results?: { key: string; ok: boolean; undo?: Undo | null; error?: string }[]; reverted?: string[] }) {
    for (const id of o.posts || []) await this.db.query("update organizer_posts set delivered_at = now() where owner_id = $1 and id = $2", [this.owner, id]);
    for (const r of o.results || []) await this.db.query("update organizer_actions set status = $3, undo = $4, error = $5, updated_at = now() where owner_id = $1 and key = $2 and status = 'apply'", [this.owner, r.key, r.ok ? "applied" : "failed", r.undo ?? null, r.error?.slice(0, 200) ?? null]);
    for (const key of o.reverted || []) await this.db.query("update organizer_actions set status = 'undone', updated_at = now() where owner_id = $1 and key = $2 and status = 'revert'", [this.owner, key]);
    await this.db.query("delete from organizer_posts where owner_id = $1 and delivered_at < now() - interval '7 days'", [this.owner]);
  }
  /** "What Clem did today": everything since Cairo midnight (or `since`), newest first. */
  async log(since?: number): Promise<LogRow[]> {
    const from = since ?? cairoAt(cairo(this.clock()).ymd);
    const rows = await this.db.query<{ key: string; sweep: string; text: string; status: string; created_at: Date; undo: unknown; action: ProAction }>("select key, sweep, text, status, created_at, undo, action from organizer_actions where owner_id = $1 and created_at >= $2 and status <> 'skipped' order by created_at desc limit 200", [this.owner, new Date(from)]);
    return rows.map((r) => ({ key: r.key, sweep: r.sweep, text: r.text, status: r.status, at: ms(r.created_at), undo: r.status === "applied" && !!r.undo, type: r.action?.type || "note" }));
  }
  async statuses(keys: string[]) {
    const rows = await this.db.query<{ key: string; status: string; undo: unknown }>("select key, status, undo from organizer_actions where owner_id = $1 and key = any($2::text[])", [this.owner, keys]);
    return Object.fromEntries(rows.map((r) => [r.key, r.status === "applied" && !r.undo ? "done" : r.status]));
  }
  /** Undo: the window puts back what the returned record says. Only an applied action can be undone, once. */
  async undo(key: string) {
    const [row] = await this.db.query<{ undo: Undo }>("update organizer_actions set status = 'undone', updated_at = now() where owner_id = $1 and key = $2 and status = 'applied' and undo is not null returning undo", [this.owner, key]);
    return row?.undo || null;
  }
  /** One tap on an offer: the window applies it now and acknowledges like any other. */
  async confirm(key: string) {
    const [row] = await this.db.query<{ action: ProAction }>("update organizer_actions set status = 'apply', updated_at = now() where owner_id = $1 and key = $2 and status = 'confirm' returning action", [this.owner, key]);
    return row ? { key, action: row.action } : null;
  }
  async dismiss(key: string) { await this.db.query("update organizer_actions set status = 'dismissed', updated_at = now() where owner_id = $1 and key = $2 and status = 'confirm'", [this.owner, key]); }
  /** "Undo that", said in words (clem.undo): Clem's own latest change of the last week (or the one `what` names best)
   *  is put back through the same path as applying it: marked `revert` here, undone by the window when it next pulls
   *  (src/proactivity/pro.ts), then `undone`. One not applied yet is simply dropped. */
  async undoByText(what?: string) {
    const since = this.clock() - RECENT_UNDO_MS;
    const actions = await this.db.query<{ key: string; text: string; status: string; updated_at: Date }>(
      "select key, text, status, updated_at from organizer_actions where owner_id = $1 and created_at > $2 and ((status = 'applied' and undo is not null) or status = 'apply') order by updated_at desc, created_at desc limit 40", [this.owner, new Date(since)]);
    // The person's corrections of what Clem synced (guc.correct, guc.learn, guc.link) are undone the same way.
    const fixes = this.corrections ? await this.corrections.recent(since).catch(() => []) : [];
    const rows = [...actions.map((r) => ({ key: r.key, text: r.text, at: ms(r.updated_at), fix: undefined as string | undefined })), ...fixes.map((f) => ({ key: f.id, text: f.label, at: f.at, fix: f.id }))].sort((a, b) => b.at - a.at);
    if (!rows.length) return { error: "Clem hasn't changed anything in the last week that can be undone." };
    const words = norm(what || "").split(" ").filter((w) => w.length > 2), score = (t: string) => words.filter((w) => norm(t).includes(w)).length;
    const pick = words.length ? rows.map((r) => ({ r, n: score(r.text) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n || b.r.at - a.r.at)[0]?.r : rows[0];
    if (!pick) return { error: `Nothing Clem did lately matches "${what}". Recent changes:\n` + rows.slice(0, 6).map((r) => "- " + r.text).join("\n") };
    if (pick.fix) {
      const c = await this.corrections!.undo(pick.fix);
      if (!c) return { error: "That was already undone." };
      return { ok: true, undone: pick.text, note: "Their correction is lifted: the item is back as Clem read it." };
    }
    const [row] = await this.db.query<{ status: string }>("update organizer_actions set status = case when status = 'apply' then 'dismissed' else 'revert' end, updated_at = now() where owner_id = $1 and key = $2 and status in ('apply', 'applied') returning status", [this.owner, pick.key]);
    if (!row) return { error: "That was already undone." };
    this.host.changed?.();
    return { ok: true, undone: pick.text, ...(row.status === "dismissed" ? { note: "It hadn't been applied yet, so it simply won't be." } : {}) };
  }
  /** A mute from the person's words (clem.mute): kinds of news, optionally in one subject and with some words. */
  async muteBy(o: { kinds: ChangeKind[]; subjectId?: string; words?: string[] }) {
    const made: Mute[] = [];
    for (const kind of o.kinds) {
      const m: Mute = { kind, ...(o.subjectId ? { subjectId: o.subjectId } : {}), ...(o.words?.length ? { words: o.words } : {}) };
      await this.db.query("insert into organizer_mutes (owner_id, mute_key, mute) values ($1, $2, $3) on conflict (owner_id, mute_key) do update set removed = false, updated_at = now()", [this.owner, muteKey(m), m]);
      made.push(m);
    }
    return made;
  }
  /** What an old message's Mute button did: the change behind it becomes a mute (its kind, in its subject). */
  async mute(key: string) {
    const [row] = await this.db.query<{ action: { change?: Change } }>("select action from organizer_actions where owner_id = $1 and key = $2", [this.owner, key]);
    if (!row?.action?.change) return null;
    const m = muteFor(row.action.change);
    await this.db.query("insert into organizer_mutes (owner_id, mute_key, mute) values ($1, $2, $3) on conflict (owner_id, mute_key) do update set removed = false, updated_at = now()", [this.owner, muteKey(m), m]);
    return m;
  }
  async unmute(key: string) { await this.db.query("update organizer_mutes set removed = true, updated_at = now() where owner_id = $1 and mute_key = $2", [this.owner, key]); }
  async mutesList() { return (await this.db.query<{ mute_key: string; mute: Mute }>("select mute_key, mute from organizer_mutes where owner_id = $1 and not removed order by created_at", [this.owner])).map((r) => ({ key: r.mute_key, ...r.mute })); }

  // ---------- Reminders and study time (docs/MAIN-THREAD.md) ----------
  /** A reminder at `at`. It rings in the main thread and, for the person's own, on the desktop and Telegram. */
  async remind(o: { text: string; at: number; spaceId?: string; repeat?: "daily" | "weekly"; source?: "person" | "study" }) {
    // The same reminder asked again (a retried turn, the same message from the app and Telegram) is the one already set:
    // two rows rang twice.
    const same = (await this.db.query<{ id: string; text: string }>("select id, text from organizer_reminders where owner_id = $1 and not cancelled and fired_at is null and at = $2 and coalesce(space_id, '') = $3 and coalesce(repeat, '') = $4",
      [this.owner, new Date(o.at), o.spaceId ?? "", o.repeat ?? ""])).find((r) => sameText(r.text) === sameText(o.text.slice(0, 300)));
    if (same) return { id: same.id, text: same.text, at: o.at, already: true as const, ...(o.repeat ? { repeat: o.repeat } : {}), ...(o.spaceId ? { spaceId: o.spaceId } : {}) };
    const id = "r" + randomUUID().replace(/-/g, "").slice(0, 16);
    await this.db.query("insert into organizer_reminders (owner_id, id, text, at, space_id, repeat, source) values ($1, $2, $3, $4, $5, $6, $7)",
      [this.owner, id, o.text.slice(0, 300), new Date(o.at), o.spaceId ?? null, o.repeat ?? null, o.source || "person"]);
    await this.jobs?.send("organizer.remind", {}, { startAfter: Math.max(1, Math.ceil((o.at - this.clock()) / 1000)) }).catch(() => null);
    return { id, text: o.text.slice(0, 300), at: o.at, ...(o.repeat ? { repeat: o.repeat } : {}), ...(o.spaceId ? { spaceId: o.spaceId } : {}) };
  }
  /** Upcoming reminders, soonest first. */
  async reminders(): Promise<(ReminderRow & { spaceId?: string })[]> {
    const rows = await this.db.query<{ id: string; text: string; at: Date; space_id: string | null; repeat: "daily" | "weekly" | null; source: string }>(
      "select id, text, at, space_id, repeat, source from organizer_reminders where owner_id = $1 and not cancelled and fired_at is null order by at limit 100", [this.owner]);
    return rows.map((r) => ({ id: r.id, text: r.text, at: ms(r.at), source: r.source, ...(r.repeat ? { repeat: r.repeat } : {}), ...(r.space_id ? { spaceId: r.space_id } : {}) }));
  }
  async cancelReminder(id: string) {
    const rows = await this.db.query("update organizer_reminders set cancelled = true where owner_id = $1 and id = $2 and not cancelled and fired_at is null returning 1", [this.owner, id]);
    return { ok: rows.length > 0 };
  }
  /** Rings every reminder whose time has come: "Reminder: …" in the main thread and, once per time, a notification. A
   *  repeating one moves on to its next time; the rest are done. One rung hours late (Clem was off) is posted, not pushed.
   *  A reminder moves on only once it was said: one that failed (no AI for a study session, an error) stays due and is
   *  rung again. */
  async ring() {
    const now = this.clock();
    const due = await this.db.query<{ id: string; text: string; at: Date; space_id: string | null; repeat: "daily" | "weekly" | null; source: string }>(
      "select id, text, at, space_id, repeat, source from organizer_reminders where owner_id = $1 and not cancelled and fired_at is null and at <= $2 order by at limit 20", [this.owner, new Date(now)]);
    if (!due.length) return 0;
    const s = await this.settings(), snap = await this.workspace();
    let rung = 0;
    for (const r of due) {
      const at = ms(r.at), key = `reminder:${r.id}:${new Date(at).toISOString()}`;
      // Claimed before the AI speaks: the reminder job and the ten-minute tick both ring, and while the AI wrote the
      // first one (seconds) the other picked up the same row and said it again. Whoever claims it says it; the other
      // leaves it to them. The claim reads 'ringing' until the reminder was said, then 'said'.
      const claim = await this.claimRing(key, r.text);
      if (claim === "busy") continue;
      if (claim === "mine") {
        let said: boolean;
        try { said = await this.sayReminder(r, at, key, s, snap.mainId || "main"); }
        catch (e) { this.host.log("warn", "[organizer] reminder: " + (e as Error).message); said = false; }
        // A study session's reminder no AI could say for half a day is let go, as it was before: it has passed.
        const stale = !said && r.source !== "person" && now - at > RING_GIVE_UP_MS;
        if (!said && !stale) { await this.db.query("delete from organizer_actions where owner_id = $1 and key = $2 and status = 'ringing'", [this.owner, key]); continue; }
        await this.db.query("update organizer_actions set status = $3, updated_at = $4 where owner_id = $1 and key = $2 and status = 'ringing'", [this.owner, key, said ? "said" : "skipped", new Date(this.clock())]);
      }
      rung++;
      if (r.repeat) {
        const next = nextRing(at, r.repeat, now);
        await this.db.query("update organizer_reminders set at = $3 where owner_id = $1 and id = $2 and at = $4", [this.owner, r.id, new Date(next), r.at]);
        await this.jobs?.send("organizer.remind", {}, { startAfter: Math.max(1, Math.ceil((next - now) / 1000)) }).catch(() => null);
      } else await this.db.query("update organizer_reminders set fired_at = now() where owner_id = $1 and id = $2", [this.owner, r.id]);
    }
    return rung;
  }
  /** "mine": this runner rings it (a new claim, or one left 'ringing' by a crash, taken over); "done": said before,
   *  only to be moved on; "busy": another runner is saying it now. */
  private async claimRing(key: string, text: string): Promise<"mine" | "done" | "busy"> {
    const now = new Date(this.clock()), line = "Reminded you: " + text;
    const fresh = await this.db.query("insert into organizer_actions (owner_id, key, sweep, action, text, status, created_at, updated_at) values ($1, $2, 'reminder', $3, $4, 'ringing', $5, $5) on conflict do nothing returning 1",
      [this.owner, key.slice(0, 300), { type: "note", kind: "info", text: line.slice(0, 300) }, line.slice(0, 300), now]);
    if (fresh.length) return "mine";
    const taken = await this.db.query("update organizer_actions set updated_at = $3 where owner_id = $1 and key = $2 and status = 'ringing' and updated_at < $4 returning 1", [this.owner, key.slice(0, 300), now, new Date(this.clock() - RING_LEASE_MS)]);
    if (taken.length) return "mine";
    const [row] = await this.db.query<{ status: string }>("select status from organizer_actions where owner_id = $1 and key = $2", [this.owner, key.slice(0, 300)]);
    return row?.status === "ringing" ? "busy" : "done";
  }
  /** Says one reminder: the AI in its own words (their own words are the fact); only when no AI answers is a reminder
   *  they set said as they wrote it, so something they asked for never stays silent. True once it was said. */
  private async sayReminder(r: { text: string; source: string }, at: number, key: string, s: ProSettings, main: string) {
    // Said by the AI before a crash or restart cut this ring short: not said twice.
    if ((await this.db.query("select 1 from organizer_actions where owner_id = $1 and key = $2", [this.owner, `said:${key}`])).length) return true;
    const late = this.clock() - at > 30 * 60_000;
    const spoken = await this.voice(key, `A reminder ${r.source === "person" ? "the person set" : "Clem set for a study session"} is due now (${cairo(at).ymd} ${cairo(at).time} Cairo${late ? ", rung late because Clem was off" : ""}): "${r.text}". Remind them in your own words, in one message, with anything from their day that makes it useful. Say it even if it seems small: they asked for it.\n${draftsLine([reminderText(r.text)])}`, s, { loud: r.source === "person" && !late });
    if (spoken !== null) return true;
    if (r.source !== "person") return false;
    const text = reminderText(r.text);
    const postId = await this.post(text, key);
    if (postId) await this.push(key, "Clem", text, { chat: main, message: postId }, s, { channels: ASKED, loud: true });
    return true;
  }
  /** Study sessions for a subject or project before `until`: only where the person's preferences allow and nothing else
   *  is (classes, timed plan items), added to its plan (with Undo). `minutes`: the length the person asked for (50 when
   *  they didn't). No reminders: the person asks for those (clem.remind). */
  async planStudy(o: { spaceId: string; sessions: number; minutes?: number; until: string; title?: string }) {
    const s = await this.settings(), now = this.clock(), today = cairo(now).ymd, last = addDays(o.until, -1);
    const [snap, g] = await Promise.all([this.workspace(), this.guc().catch(() => null)]);
    if (!g) return { error: "The GUC timetable couldn't be read just now. Try again in a minute." };
    const space = snap.spaces.find((x) => x.id === o.spaceId);
    if (!space) return { error: "That subject or project isn't in Clem." };
    if (last < today) return { error: `${o.until} is today or already past: there's no day left before it.` };
    const n = Math.min(90, Math.round((Date.parse(last + "T00:00:00Z") - Date.parse(today + "T00:00:00Z")) / 864e5) + 1);
    const timed = timedItems(snap), busy = busyList({ slots: datedSlots(g.slots, today, n), timed });
    const picks = studySlots(s.study, busy, { now, until: last, count: o.sessions, minutes: o.minutes });
    const title = `Study: ${o.title || space.name}`.slice(0, 160), lines: { text: string; time: string; key: string; space: string }[] = [];
    for (const p of picks) {
      const a: ProAction = { type: "plan_task", spaceId: space.id, title, due: p.day, time: p.time, notes: `${p.minutes}-minute study session` };
      const key = `study:${space.id}:${p.day}:${p.time}`;
      if (!(await this.record(key, "study", a, describe(a, () => space.name), "apply"))) continue;
      lines.push({ text: `${dayLabel(p.day)} · ${title} (${p.minutes} min)`.slice(0, 300), time: p.time, key, space: space.name.slice(0, 120) });
    }
    if (lines.length) this.host.changed?.();
    return { picks, lines, space: space.name, short: picks.length < o.sessions };
  }

  /** The AI's clem.* tools (core/proactivity/tools.ts). `scope`: the chat's own subject or project. Answers are facts in
   *  short text; the AI says them back in a sentence (nothing Clem says has a card or a button any more). */
  async tool(request: Record<string, unknown>, o: { scope?: string } = {}) {
    const action = clemAction(request?.action);
    if (!action) return { error: "Unknown clem action." };
    const read = readClemArgs(action, request);
    if (!read.ok) return { error: read.error };
    const args = read.args as Record<string, any>, now = this.clock(), today = cairo(now).ymd;
    const snap = await this.workspace(), spaces = snap.spaces;
    const nameOf = (id?: string) => spaces.find((x) => x.id === id)?.name;
    const spaceArg = (arg?: string) => (arg ? findSpace(arg, spaces) : spaces.find((x) => x.id === o.scope));
    const at = (t: number) => `${dayLabel(cairo(t).ymd)} ${cairo(t).time} Cairo time`;
    if (action === "clem.calendar") {
      const r = scheduleDays(args.range, now);
      if ("error" in r) return { error: r.error };
      const [g, s] = await Promise.all([this.guc().catch(() => null), this.settings()]);
      if (!g) return { error: "The GUC timetable couldn't be read just now. Try again in a minute." };
      return { text: agendaText({ days: r.days, slots: datedSlots(g.slots, r.days[0], r.days.length), timed: timedItems(snap), prefs: s.study, now }) };
    }
    if (action === "clem.remind") {
      const t = whenOf(args.at, now);
      if (t === null) return { error: `"${args.at}" isn't a time Clem can read, or it has passed. Give an ISO time (2026-11-14T09:00) or words like "tomorrow 9am".` };
      const when = t - (args.before || 0) * 60_000;
      if (when <= now) return { error: "That reminder would ring in the past. Pick a later time or a shorter \"before\"." };
      const space = spaceArg(args.subject);
      const r = await this.remind({ text: args.text, at: when, spaceId: space?.id, repeat: args.repeat });
      return { ok: true, ...("already" in r ? { already: "This reminder was already set; nothing new was added. Say it's set, once." } : {}), id: r.id, text: r.text, rings: at(when), ...(args.repeat ? { repeats: args.repeat === "daily" ? "every day" : "every week" } : {}), ...(space ? { subject: space.name } : {}) };
    }
    if (action === "clem.reminders") return { text: remindersText((await this.reminders()).map((r) => ({ ...r, ...(nameOf(r.spaceId) ? { space: nameOf(r.spaceId) } : {}) }))) };
    if (action === "clem.unremind") return (await this.cancelReminder(args.id)).ok ? { ok: true } : { error: "No upcoming reminder has that id." };
    if (action === "clem.prefs") return { ok: true, text: settingsText(await this.setSettings(args as ProPatch)) };
    if (action === "clem.routine") {
      const made = await this.addRoutine(args as RoutineInput);
      if ("error" in made) return { error: made.error };
      const r = made.routine;
      return { ok: true, ...("already" in made ? { already: "This routine already runs; nothing new was added." } : {}), id: r.id, title: r.title, runs: describeTrigger(r.trigger), does: [r.tell ? (r.think ? "Clem decides what to tell them" : "tells them") : "", r.post ? "posts to their webhook" : ""].filter(Boolean).join(" and "), ...(made.hook ? { webhook: made.hook, note: "Give them this URL. Other apps POST JSON or text to it with the routine's key in an X-Clem-Key header (never in the URL). The key is not in this chat: they copy it from Settings → Connectors → Webhooks (Copy key), where New key replaces it." + (/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(made.hook) ? " This address works only on this computer; apps on the internet need the VPS with HTTPS." : "") } : {}) };
    }
    if (action === "clem.routines") {
      const list = (await this.routines()).filter((r) => !r.stopped);
      return { text: list.length ? list.map((r) => `- ${r.id}: ${r.title} · ${describeTrigger(r.trigger)}${r.post ? " · posts to " + new URL(r.post).host : ""} · ran ${r.runs}×${r.lastResult ? " (last: " + r.lastResult + ")" : ""}${r.live ? "" : " · finished"}`).join("\n") : "No routines yet." };
    }
    if (action === "clem.unroutine") { await this.stopRoutine(args.id); return { ok: true }; }
    if (action === "clem.run_routine") return this.runRoutine(args.id, { kind: "manual" });
    if (action === "clem.watch") {
      const w = await this.watch(args.text, spaces, { repeat: args.repeat === true, channel: args.push === false ? "app" : "push" });
      return { ok: true, ...("already" in w ? { already: "Clem was already watching for this; nothing new was added." } : {}), id: w.id, watching: w.text, ...(w.subjectId ? { subject: nameOf(w.subjectId) } : {}), ...(w.until ? { until: w.until } : {}), tells: w.repeat ? "every time" : "once" };
    }
    if (action === "clem.unwatch") {
      const was = (await this.watches()).find((w) => w.id === args.id);
      if (!was) return { error: "No watch has that id. clem.watches lists them." };
      await this.stopWatch(args.id);
      return { ok: true, stopped: was.text };
    }
    if (action === "clem.watches") {
      const list = (await this.watches()).filter((w) => w.live);
      return { text: list.length ? list.map((w) => `- ${w.id}: ${w.text}${w.until ? ` (until ${w.until})` : ""}${w.repeat ? " · every time" : ""}`).join("\n") : "Not watching for anything." };
    }
    if (action === "clem.mute") {
      const kinds = muteKinds(args.kind);
      if (!kinds) return { error: `"${args.kind}" isn't a kind of news. Use files, announcements, mail, grades, deadlines, timetable or exams.` };
      const space = args.subject ? findSpace(args.subject, spaces) : undefined;
      if (args.subject && !space) return { error: `No subject or project matches "${args.subject}".` };
      const words = (Array.isArray(args.words) ? args.words : args.words ? [args.words] : []).map((w: string) => w.toLowerCase());
      const made = await this.muteBy({ kinds, subjectId: space?.id, words });
      return { ok: true, muted: muteText(made[0], nameOf), ids: made.map(muteKey) };
    }
    if (action === "clem.mutes") { const list = await this.mutesList(); return { text: list.length ? list.map((m) => `- ${m.key}: ${muteText(m, nameOf)}`).join("\n") : "Nothing is muted." }; }
    if (action === "clem.unmute") {
      const m = (await this.mutesList()).find((x) => x.key === args.id);
      if (!m) return { error: "No mute has that id. clem.mutes lists them." };
      await this.unmute(m.key);
      return { ok: true, unmuted: muteText(m, nameOf) };
    }
    if (action === "clem.undo") return this.undoByText(args.what);
    // clem.study
    const space = spaceArg(args.subject);
    if (!space) return { error: args.subject ? `No subject or project matches "${args.subject}".` : "Say which subject or project to study (\"subject\")." };
    if (args.until <= today) return { error: `${args.until} is today or already past.` };
    const r = await this.planStudy({ spaceId: space.id, sessions: args.sessions, minutes: args.minutes, until: args.until, title: args.title });
    if ("error" in r) return { error: r.error };
    if (!r.lines.length) return { error: "No free time fits before then within their study preferences (or those sessions are already planned). Suggest fewer or shorter sessions, a later date, or changing the days and hours they study.", prefs: prefsText((await this.settings()).study) };
    return { ok: true, planned: r.lines.map((l) => `${l.text} at ${l.time}`), ...(r.short ? { note: `Only ${r.lines.length} of ${args.sessions} fit within their preferences.` } : {}), undo: "If they want one back out, clem.undo with its day." };
  }

  // ---------- Routines (core/proactivity/routines.ts) ----------
  /** Routines the person asked for, with how often they ran. */
  async routines() {
    const rows = await this.db.query<{ routine: Routine; runs: number; last_run: Date | null; last_result: string | null; stopped: boolean; secret: string | null }>(
      "select routine, runs, last_run, last_result, stopped, secret from organizer_routines where owner_id = $1 order by created_at desc limit 200", [this.owner]);
    return rows.map((r) => ({ ...r.routine, runs: r.runs, lastRun: ms(r.last_run) || undefined, lastResult: r.last_result || undefined, stopped: r.stopped, live: routineLive(r.routine, r, this.clock()), ...this.hookOf(r.routine.id, r.secret) }));
  }
  /** The webhook's address and, apart from it, its key (sent in an X-Clem-Key header). A key made before keys left the
   *  URL may sit in other apps' settings and logs: it no longer works, and the routine asks for a new one (`rekey`). */
  private hookOf(id: string, secret: string | null): HookInfo {
    if (!secret) return {};
    const hook = `${(this.host.hookBase?.() || "http://127.0.0.1:7718").replace(/\/+$/, "")}/hook/${id}`;
    return currentHookKey(secret) ? { hook, hookKey: secret } : { hook, rekey: true };
  }
  /** A new key for a webhook routine; the old one stops working at once. */
  async rotateRoutineKey(id: string) {
    const secret = newHookKey();
    await this.db.query("update organizer_routines set secret = $3, updated_at = now() where owner_id = $1 and id = $2 and secret is not null and not stopped", [this.owner, id, secret]);
    return this.routines();
  }
  /** A routine from the AI's clem.routine: checked, saved, and its schedule set. */
  async addRoutine(input: RoutineInput) {
    const parsed = routineInput.safeParse(input);
    if (!parsed.success) { const i = parsed.error.issues[0]; return { error: `clem.routine: ${i.path.join(".") || "routine"} ${i.message.toLowerCase()}.` }; }
    const r: Routine = { id: "rt" + randomUUID().replace(/-/g, "").slice(0, 14), ...parsed.data };
    if (r.trigger.type === "schedule" && cronTooOften(r.trigger.cron)) return { error: "That schedule runs more often than every 15 minutes. Use a \"change\" trigger to hear about GUC news the moment it lands, or a slower schedule." };
    if (r.trigger.type === "at") { const at = whenOf(r.trigger.at, this.clock()); if (at === null) return { error: `"${r.trigger.at}" isn't a future time Clem can read.` }; r.trigger = { type: "at", at: new Date(at).toISOString() }; }
    if (!r.tell && !r.post) return { error: "A routine must tell the person (\"tell\": true) or post somewhere (\"post\")." };
    // The same routine asked again is the one already running, not a second that would say everything twice.
    const { id: _id, ...asked } = r;
    const twin = (await this.routines()).find((x) => !x.stopped && x.live && requestKey(routineOf(x)) === requestKey(asked));
    if (twin) return { routine: { id: twin.id, ...routineOf(twin) } as Routine, already: true as const, ...(twin.hook ? { hook: twin.hook, ...(twin.hookKey ? { hookKey: twin.hookKey } : {}) } : {}) };
    // Telling them about GUC changes is what Clem does by itself, judged and in its own words: a routine would repeat it.
    if (r.trigger.type === "change" && !r.post) return { error: "Clem already reads every GUC change and tells the person what matters in its own words, so this routine would only repeat it. Don't make one: say you're on it, and use clem.watch for something specific they want to hear about." };
    const [{ n }] = await this.db.query<{ n: number }>("select count(*)::int as n from organizer_routines where owner_id = $1 and not stopped", [this.owner]);
    if (n >= 50) return { error: "There are already 50 routines running. Stop some first (clem.routines lists them)." };
    const secret = r.trigger.type === "webhook" ? newHookKey() : null;
    await this.db.query("insert into organizer_routines (owner_id, id, routine, secret) values ($1, $2, $3, $4)", [this.owner, r.id, r, secret]);
    await this.armRoutine(r);
    return { routine: r, ...this.hookOf(r.id, secret) };
  }
  async stopRoutine(id: string) {
    await this.db.query("update organizer_routines set stopped = true where owner_id = $1 and id = $2", [this.owner, id]);
    await this.jobs?.unschedule("organizer.routine", id).catch(() => {});
    return this.routines();
  }
  /** Its schedule in the job runner (Cairo time), or its one time. Change, webhook and page routines need none. */
  private async armRoutine(r: Routine) {
    if (!this.jobs) return;
    if (r.trigger.type === "schedule") await this.jobs.schedule("organizer.routine", r.trigger.cron, { id: r.id }, r.id);
    if (r.trigger.type === "at") await this.jobs.send("organizer.routine", { id: r.id }, { startAfter: Math.max(1, Math.ceil((Date.parse(r.trigger.at) - this.clock()) / 1000)) });
  }
  private async armRoutines() {
    // Routines made to "tell me when GUC changes" (before Clem refused them) only repeat Clem's own news: stopped once.
    await this.db.query("update organizer_routines set stopped = true, last_result = 'stopped: Clem tells this news itself' where owner_id = $1 and not stopped and routine->'trigger'->>'type' = 'change' and coalesce(routine->>'post', '') = ''", [this.owner]);
    const live = (await this.routines()).filter((r) => r.live);
    const have = new Set(((await this.jobs?.schedules("organizer.routine").catch(() => [])) || []).map((x: { key?: string }) => x.key));
    for (const r of live) if (r.trigger.type === "schedule" && !have.has(r.id)) await this.armRoutine(r);
    for (const key of have) if (key && !live.some((r) => r.id === key && r.trigger.type === "schedule")) await this.jobs?.unschedule("organizer.routine", key).catch(() => {});
  }
  private async routineRow(id: string) {
    const [row] = await this.db.query<{ routine: Routine; secret: string | null; state: { hash?: string } | null; runs: number; last_run: Date | null; stopped: boolean }>(
      "select routine, secret, state, runs, last_run, stopped from organizer_routines where owner_id = $1 and id = $2", [this.owner, id]);
    return row;
  }
  /** GUC changes a sync just found: every `change` routine they match fires now, once per batch. */
  async routineChanges(changes: RoutineChange[]) {
    if (!changes.length) return 0;
    const spaces = (await this.workspace().catch(() => null))?.spaces || [];
    changes = changes.map((c) => ({ ...c, ...(c.subjectId && spaces.find((x) => x.id === c.subjectId) ? { subject: spaces.find((x) => x.id === c.subjectId)!.name } : {}) }));
    const rows = await this.db.query<{ routine: Routine; runs: number; stopped: boolean }>("select routine, runs, stopped from organizer_routines where owner_id = $1 and not stopped and routine->'trigger'->>'type' = 'change'", [this.owner]);
    let fired = 0;
    for (const r of rows) {
      if (!routineLive(r.routine, r, this.clock())) continue;
      const hit = changes.filter((c) => matchChange(r.routine.trigger as Extract<Trigger, { type: "change" }>, c));
      if (!hit.length) continue;
      await this.runRoutine(r.routine.id, { kind: "change", changes: hit.slice(0, 20) }).catch((e) => this.host.log("warn", "[routine] " + (e as Error).message));
      fired++;
    }
    return fired;
  }
  /** A call to a routine's webhook. The key must match; at most one run every 10 seconds. */
  async hook(id: string, key: string, payload: unknown) {
    const row = await this.routineRow(id);
    if (!row?.secret || row.stopped || !currentHookKey(row.secret) || !safeEqual(row.secret, key || "")) return { status: 404 as const };
    if (row.last_run && this.clock() - ms(row.last_run) < 10_000) return { status: 429 as const };
    void this.runRoutine(id, { kind: "webhook", payload }).catch((e) => this.host.log("warn", "[routine] hook: " + (e as Error).message));
    return { status: 202 as const };
  }
  /** Page routines whose time has come (the tick): read the page, and run when its words changed. The first read is a
   *  baseline. */
  async routinePages() {
    const rows = await this.db.query<{ routine: Routine; state: { hash?: string } | null; last_run: Date | null; runs: number; stopped: boolean }>(
      "select routine, state, last_run, runs, stopped from organizer_routines where owner_id = $1 and not stopped and routine->'trigger'->>'type' = 'page'", [this.owner]);
    for (const r of rows) {
      const t = r.routine.trigger as Extract<Trigger, { type: "page" }>;
      if (!routineLive(r.routine, r, this.clock())) continue;
      const checked = (r.state as { at?: number } | null)?.at || 0;
      if (this.clock() - checked < t.every * 60_000 - 30_000) continue;
      try {
        const res = await fetch(t.url, { redirect: "follow", signal: AbortSignal.timeout(20_000), headers: { "user-agent": "Clem-Routine/1.0" } });
        const text = pageText((await res.text()).slice(0, 2_000_000)), hash = createHash("sha256").update(text).digest("hex");
        const was = r.state?.hash;
        // The page's new words are noted together with the run they set off, so a crash in between can't lose it. (What it
        // said last is dropped with the old page, as it always was.)
        const pending = (r.state as { pending?: PendingRun[] } | null)?.pending, now = this.clock();
        const run: PendingRun | null = was && was !== hash ? { id: randomUUID(), event: { kind: "page", url: t.url, text: text.slice(0, 6000) }, at: now, next: now + RUN_LEASE_MS } : null;
        await this.db.query("update organizer_routines set state = $3, last_run = coalesce($4, last_run) where owner_id = $1 and id = $2", [this.owner, r.routine.id, { hash, at: now, ...(pending?.length || run ? { pending: [...(pending || []), ...(run ? [run] : [])].slice(-RUNS_KEPT) } : {}) }, run ? new Date(now) : null]);
        if (run) await this.carryRun(r.routine.id, run);
      } catch (e) { this.host.log("warn", `[routine] page ${r.routine.id}: ${(e as Error).message}`); await this.db.query("update organizer_routines set state = coalesce(state, '{}'::jsonb) || $3 where owner_id = $1 and id = $2", [this.owner, r.routine.id, { at: this.clock() }]); }
    }
  }
  /** Runs a routine: the model decides what to say (when `think`), it is said in the main thread and pushed when it
   *  matters, and posted to the person's own URL when it has one. */
  /** What the routine's model would be asked for this run, so a run asked for in the app's chat is thought by the
   *  laptop's own AI even while the VPS worker keeps the routines (desktop/main.ts); null when it doesn't think. */
  async routinePrompt(id: string, event: { kind: string; [k: string]: unknown } = { kind: "manual" }): Promise<{ system: string; user: string } | null> {
    const row = await this.routineRow(id);
    if (!row || row.stopped || !row.routine.tell || !row.routine.think) return null;
    const r = row.routine, now = this.clock(), context = await this.routineContext().catch(() => "");
    // What it said last run, so it says nothing rather than the same thing again.
    const last = row.state as { said?: string; saidAt?: number } | null, at = cairo(last?.saidAt || now);
    return { system: ROUTINE_SYSTEM, user: `Routine: ${r.title}\nIts instructions: ${r.instructions || "Tell the person what happened, briefly."}\nTriggered: ${describeTrigger(r.trigger)}\nNow: ${cairo(now).ymd} ${cairo(now).time} (Cairo)\n\nEvent:\n${JSON.stringify(event).slice(0, 8000)}\n\nContext:\n${context}${last?.said ? `\n\nLast time you told them (${at.ymd} ${at.time}): ${last.said}` : ""}` };
  }
  /** `reply`: the model's answer written elsewhere (the laptop's AI for a run asked in the app), used instead of asking here.
   *  The run is noted first and dropped once it is over, so one no AI could say (or a crash cut short) is tried again
   *  with what it found (pendingRuns); it counts as run once it was said, or had nothing to say. */
  async runRoutine(id: string, event: { kind: string; [k: string]: unknown } = { kind: "manual" }, o: { reply?: string } = {}) {
    const row = await this.routineRow(id);
    if (!row || row.stopped) return { error: "No running routine has that id." };
    const now = this.clock(), run: PendingRun = { id: randomUUID(), event, at: now, next: now + RUN_LEASE_MS };
    await this.notePending(id, run);
    return this.carryRun(id, run, o);
  }
  /** Notes a run that starts. */
  private async notePending(id: string, run: PendingRun) {
    await this.db.query(`update organizer_routines set last_run = $3, state = coalesce(state, '{}'::jsonb) || jsonb_build_object('pending', (select coalesce(jsonb_agg(x order by n), '[]'::jsonb) from (select x, n from jsonb_array_elements(coalesce(state->'pending', '[]'::jsonb)) with ordinality as p(x, n) order by n desc limit ${RUNS_KEPT - 1}) kept) || jsonb_build_array($4::jsonb)) where owner_id = $1 and id = $2`,
      [this.owner, id, new Date(run.at), run]);
  }
  /** The run as it now stands, or over (null). */
  private async setPending(id: string, run: PendingRun, to: PendingRun | null) {
    await this.db.query("update organizer_routines set state = jsonb_set(state, '{pending}', (select coalesce(jsonb_agg(case when x->>'id' = $3 then $4::jsonb else x end order by n), '[]'::jsonb) from jsonb_array_elements(coalesce(state->'pending', '[]'::jsonb)) with ordinality as p(x, n) where $4::jsonb is not null or x->>'id' <> $3)) where owner_id = $1 and id = $2 and jsonb_typeof(state->'pending') = 'array'", [this.owner, id, run.id, to]);
  }
  /** Runs not said yet whose time has come again (the tick). */
  private async pendingRuns() {
    const now = this.clock();
    const rows = await this.db.query<{ id: string; run: PendingRun }>("select r.id, x as run from organizer_routines r, jsonb_array_elements(case when jsonb_typeof(r.state->'pending') = 'array' then r.state->'pending' else '[]'::jsonb end) x where r.owner_id = $1 and not r.stopped", [this.owner]);
    for (const { id, run } of rows) {
      if (now - run.at > RUN_GIVE_UP_MS) { await this.setPending(id, run, null); await this.db.query("update organizer_routines set runs = runs + 1, last_result = 'no AI could say it' where owner_id = $1 and id = $2", [this.owner, id]); continue; }
      if (run.next > now) continue;
      const again = { ...run, next: now + RUN_LEASE_MS };
      await this.setPending(id, run, again);
      await this.carryRun(id, again).catch((e) => this.host.log("warn", "[routine] " + (e as Error).message));
    }
  }
  private async carryRun(id: string, run: PendingRun, o: { reply?: string } = {}) {
    const row = await this.routineRow(id);
    if (!row || row.stopped) return { error: "No running routine has that id." };
    const r = row.routine, event = run.event, now = run.at, s = await this.settings();
    let say: string | null = run.say ?? null, important = !!run.important, posted = run.posted ?? "";
    // Thought (and its webhook called) once: a run tried again only has to be said.
    if (run.posted === undefined) {
      if (r.tell) {
        if (r.think && typeof o.reply === "string") ({ say, important } = readRoutineReply(o.reply));
        else if (r.think && this.host.complete) {
          const prompt = (await this.routinePrompt(id, event))!;
          try { ({ say, important } = readRoutineReply(await this.host.complete(prompt))); }
          catch (e) { this.host.log("warn", "[routine] model: " + (e as Error).message); say = plainRoutine(r, event); }
        } else say = plainRoutine(r, event);
      }
      // The same words as last time say nothing new (a schedule routine without a model repeats itself): not sent again.
      const before = (row.state as { said?: string } | null)?.said;
      if (say && before && say.trim() === before.trim()) say = null;
      // Noted before the call goes out: a crash during it never sends it twice.
      run = { ...run, ...(say ? { say, important } : {}), posted: r.post ? "post sent" : "" };
      await this.setPending(id, run, run);
      if (r.post) {
        try {
          const res = await fetch(r.post, { method: "POST", headers: { "content-type": "application/json", "user-agent": "Clem-Routine/1.0" }, body: JSON.stringify({ routine: { id: r.id, title: r.title }, at: new Date(now).toISOString(), event, ...(say ? { message: say } : {}) }), signal: AbortSignal.timeout(10_000) });
          posted = res.ok ? "posted" : "post failed: http " + res.status;
        } catch (e) { posted = "post failed: " + (e as Error).message.slice(0, 80); }
        run.posted = posted;
      }
    }
    const draft = say;
    if (say) {
      // A plain message like anything else Clem says by itself: no title over it, no markdown.
      say = say.replace(/\*\*|__|`/g, "").replace(/^\s*[-*•]\s+/gm, "").trim();
      // Said by the AI from what the routine found (a draft and its event), never posted as it is.
      const spoken = await this.voice(`routine:${id}:${now}`, `The person's routine "${r.title}" ran (${describeTrigger(r.trigger)}). Its instructions: ${r.instructions || "tell them what happened, briefly"}.\nWhat it found (a draft, facts only)${important ? ", marked important" : ""}:\n${say}\n\nEvent (data):\n${JSON.stringify(event).slice(0, 6000)}\n${draftsLine([say])}`, s, { loud: r.loud });
      if (spoken === null) {
        const wait = Math.min(3600_000, Math.max(600_000, this.clock() - run.at)) - 30_000;
        await this.setPending(id, run, { ...run, next: this.clock() + wait });
        const result = ["not said yet: no AI answered", posted].filter(Boolean).join(", ");
        await this.db.query("update organizer_routines set last_result = $3 where owner_id = $1 and id = $2", [this.owner, id, result.slice(0, 200)]);
        return { ok: true, result };
      }
      if (!spoken) say = null;
    }
    const result = [say ? "told" : r.tell ? "nothing worth saying" : "", posted].filter(Boolean).join(", ") || "ran";
    await this.db.tx(async (t) => {
      await t.query("update organizer_routines set runs = runs + 1, last_run = greatest(last_run, $3), last_result = $4, state = coalesce(state, '{}'::jsonb) || $5::jsonb where owner_id = $1 and id = $2", [this.owner, id, new Date(this.clock()), result.slice(0, 200), draft ? { said: draft.slice(0, 1500), saidAt: now } : {}]);
      await this.record(`routine:${id}:${now}`, "routine", { type: "note", kind: "info", text: `${r.title}: ${result}`.slice(0, 300) }, `${r.title}: ${result}`, "said", undefined, t);
    });
    await this.setPending(id, run, null);
    return { ok: true, result, ...(say ? { said: say } : {}) };
  }
  /** What a routine's model sees besides its event: today's and tomorrow's agenda, upcoming deadlines, reminders. */
  /** The `newsFacts` switch (off by default). The facts are extra: what can't be read is left out, never guessed. */
  private get newsFacts() { return this.host.switches?.newsFacts ?? process.env.CLEM_NEWS_FACTS === "1"; }
  private async known(changes: Change[], g?: GucFacts): Promise<Known | undefined> {
    if (!this.newsFacts || !changes.length) return undefined;
    try {
      const [w, f, [account], [state]] = await Promise.all([this.host.workspace?.(), g || this.guc(), this.db.query<{ username: string }>("select username from guc_account where owner_id = $1", [this.owner]),
        this.db.query<{ last_at: Date | null }>("select last_at from organizer_sweeps where owner_id = $1 and kind = '_state'", [this.owner])]);
      const main = ((w as { chats?: { kind?: string; messages?: [] }[] } | null)?.chats || []).find((c) => c.kind === "main");
      return knownOf({ now: this.clock(), changes, messages: main?.messages || [], settled: this.settled(f), username: account?.username, lastAt: ms(state?.last_at) || undefined });
    } catch (e) { this.host.log("warn", "[organizer] known facts: " + (e as Error).message); return undefined; }
  }
  private settled(g: GucFacts) { return (g.settled || []).map((d) => ({ ...d, code: g.courses?.find((c) => c.key === d.courseKey)?.code })); }
  /** For a reminder: what they finished or removed, and the reminders they set themselves around the same time. */
  private async reminderFacts(g: GucFacts, dues: number[]) {
    if (!this.newsFacts) return "";
    const now = this.clock(), at = (t: number) => `${cairo(t).ymd} ${cairo(t).time}`;
    const rows = await this.db.query<{ text: string; at: Date; fired_at: Date | null }>("select text, at, fired_at from organizer_reminders where owner_id = $1 and source = 'person' and not cancelled and at > $2 and at < $3 order by at limit 12", [this.owner, new Date(now - 24 * 3600e3), new Date(Math.max(now, ...dues) + 3600e3)]).catch(() => []);
    const settled = knownText({ told: [], settled: knownOf({ now, changes: [], messages: [], settled: this.settled(g) }).settled, notes: new Map() });
    return [settled, rows.length ? "Reminders they set themselves (each is said at its own time):\n" + rows.map((r) => `- ${at(ms(r.at))}: "${r.text.slice(0, 200)}"${r.fired_at ? " (said already)" : ""}`).join("\n") : ""].filter(Boolean).join("\n\n");
  }
  private async routineContext() {
    const now = this.clock(), today = cairo(now).ymd;
    const [[snap, g], s, reminders] = await Promise.all([this.facts(), this.settings(), this.reminders()]);
    const agenda = agendaText({ days: [today, addDays(today, 1)], slots: datedSlots(g.slots, today, 2), timed: timedItems(snap), prefs: s.study, now });
    const due = this.deadlines(g, snap).filter((d) => dueAt(d.due) > now && dueAt(d.due) - now < 14 * 864e5).slice(0, 15).map((d) => `- ${d.title} · due ${d.due}`).join("\n");
    return [agenda, due ? "Deadlines (next 2 weeks):\n" + due : "No deadlines in the next 2 weeks.", remindersText(reminders.slice(0, 10))].join("\n\n").slice(0, 6000);
  }

  // ---------- Watches ----------
  private async watchRows() {
    return (await this.db.query<{ watch: Watch; fired: number; stopped: boolean }>("select watch, fired, stopped from organizer_watches where owner_id = $1 and not stopped", [this.owner])).map((r) => ({ watch: r.watch, fired: r.fired, stopped: r.stopped }));
  }
  /** A watch from the person's words (the AI's clem.watch, or a card). */
  async watch(text: string, spaces: { id: string; name: string; code?: string }[], o: { repeat?: boolean; channel?: "app" | "push" } = {}) {
    // Already watching for the same words: that watch, not a second one that would tell the same news twice.
    const same = (await this.watches()).find((x) => x.live && sameText(x.text) === sameText(text) && !!x.repeat === !!o.repeat);
    if (same) return { ...same, already: true as const };
    const w = parseWatch(text, spaces, this.clock(), "w" + randomUUID().replace(/-/g, "").slice(0, 16));
    const watch: Watch = { ...w, ...(o.repeat ? { repeat: true } : {}), ...(o.channel ? { channel: o.channel } : {}) };
    await this.db.query("insert into organizer_watches (owner_id, id, watch) values ($1, $2, $3)", [this.owner, watch.id, watch]);
    return watch;
  }
  async watches() {
    const rows = await this.db.query<{ watch: Watch; fired: number; stopped: boolean; last_fired: Date | null }>("select watch, fired, stopped, last_fired from organizer_watches where owner_id = $1 order by created_at desc limit 100", [this.owner]);
    return rows.map((r) => ({ ...r.watch, fired: r.fired, stopped: r.stopped, live: live(r.watch, r, this.clock()), lastFired: ms(r.last_fired) || undefined }));
  }
  async stopWatch(id: string) { await this.db.query("update organizer_watches set stopped = true where owner_id = $1 and id = $2", [this.owner, id]); return this.watches(); }
}

/** A routine's message without the model: its news, plainly. */
function plainRoutine(r: Routine, event: { kind: string; [k: string]: unknown }) {
  if (event.kind === "change") return ((event.changes as RoutineChange[]) || []).map((c) => plainText({ ...c, kind: c.kind as ChangeKind }, { now: Date.now(), name: () => c.subject })).join("\n").slice(0, 1500);
  // Said plainly, under the routine's own name, since no model put it in words.
  if (event.kind === "page") return `${r.title}: ${event.url} changed.`;
  const p = event.payload, said = p && typeof p === "object" ? Object.entries(p as Record<string, unknown>).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`).join(", ") : p ? String(p) : "";
  if (event.kind === "webhook") return `${r.title}: ${said ? said.slice(0, 600) : "it was called."}`;
  return r.instructions || r.title;
}
/** A webhook routine's address and key (or, for a key made when keys were part of the address, that it needs a new one). */
type HookInfo = { hook?: string; hookKey?: string; rekey?: true };
/** Webhook keys made since keys left the URL carry this mark; older ones were shown inside the URL. */
const HOOK_KEY_MARK = "whk_";
const newHookKey = () => HOOK_KEY_MARK + randomBytes(24).toString("base64url");
const currentHookKey = (secret: string) => secret.startsWith(HOOK_KEY_MARK);
const safeEqual = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

/** A held row as the change it is, or none. */
const heldChange = (r: HeldRow): RatedChange[] => (r.action?.change && !noMark(r.action.change) ? [{ change: r.action.change, level: r.action.level || "notify", why: "Kept for later.", held: true, ...(r.action.say ? { say: r.action.say } : {}) }] : []);
/** A briefing of reminders by what it reminds of. A long list is hashed: cut short, two different ones were the same. */
const remindersKey = (keys: string[]) => { const all = keys.join("|"); return "reminders:" + (all.length <= 200 ? all : createHash("sha256").update(all).digest("hex").slice(0, 32)); };

/** A sweep's briefing for the AI (Organizer.voice): what it would say, as drafts, and every item it is about in full,
 *  so the AI reads the post itself (their group's row, the room, what it covers) and writes its own messages. */
export function sweepBrief(kind: SweepKind, now: number, msgs: { text: string; level: string }[], told: RatedChange[], x: SayContext, reviews: { say?: string; summary?: string; space?: string }[] = [], known?: Known) {
  const c = cairo(now), what = kind === "event" ? "a check after something changed" : `the ${kind} run`;
  const out = [`Now: ${c.ymd} ${c.time} (Cairo). Clem's background engine just did ${what}.`, "", "What it would tell them (drafts: facts to go by, not words to copy; most urgent first):", ...msgs.map((m) => `- [${m.level}] ${m.text}`)];
  if (told.length) out.push("", "Each item in full (data):", ...told.map((r) => `- ${r.change.kind}${r.level === "urgent" ? " (urgent)" : ""}${r.held ? " (held from earlier)" : ""}: ${plainText(r.change, x)}${known?.notes.get(r.change.key) ? ` (known: ${known.notes.get(r.change.key)})` : ""}\n  ${String(r.change.detail || "").replace(/\s+/g, " ").slice(0, 1500)}`));
  if (reviews.length) out.push("", "Their variable plans, already brought up to date from this same news (don't plan it again; tell what is said here together with the news it belongs to):", ...reviews.map((r) => `- ${r.space || "A plan"}: ${[r.summary && `changed: ${r.summary}`, r.say && `to tell them: ${r.say}`].filter(Boolean).join(". ")}`));
  if (told.length && knownText(known, { told: false })) out.push("", "What Clem already knows (facts; you decide what still matters to them):", knownText(known, { told: false }));
  out.push("", "Tell them what matters to them, one message per thing (a timed brief is one message). If something here shows Coming up or their plan is wrong, fix it first.");
  return out.join("\n").slice(0, 17_000) + "\n" + draftsLine(msgs.map((m) => m.text));
}
/** Deadline reminders as a briefing: each item as Coming up holds it (with its id, so the AI can correct it), and the
 *  person's next days. */
export function reminderBrief(now: number, due: { text: string; deadline: { id: string; place?: string; covers?: string; note?: string } }[], context: string, facts = "") {
  const c = cairo(now);
  return [`Now: ${c.ymd} ${c.time} (Cairo).`, "Coming up soon, as Clem's Coming up list holds it (check with guc.deadlines; if the conversation shows it is wrong, fix it with guc.correct and tell them the right one):",
    ...due.map((r) => `- ${r.text}${r.deadline.place ? ` Place: ${r.deadline.place}.` : ""}${r.deadline.covers ? ` Covers: ${r.deadline.covers}.` : ""}${r.deadline.note ? ` Note: ${r.deadline.note}.` : ""} (Coming up id ${r.deadline.id})`),
    "If the conversation shows they already finished one, or don't want it, settle it quietly (guc.correct done or remove, and its task in their plan) and say nothing about it.",
    "Remind them of what still matters, in your own words: one message per item unless two belong together.", context ? "\nTheir next days:\n" + context : "", facts ? "\nWhat Clem already knows (facts; you decide what still needs saying):\n" + facts : "", draftsLine(due.map((r) => r.text))].filter(Boolean).join("\n");
}
/** Said first in a briefing written in quiet hours: its messages are read when those end, so "in 3 hours", true at 5:00,
 *  would be wrong at 7:00 (owner, 2026-12-23). */
export const heldNote = (at: number) => `Quiet hours: they get what you write now at about ${cairo(at).ymd} ${cairo(at).time} (Cairo), not before. Word it for that moment: give times by the clock ("at 8:00 am today", with today and tomorrow counted from then), never as time left from now, and say so if something will be over by then.`;
/** The drafts a briefing carries, last and machine-readable: facts for the AI, never sent as they are. */
export const draftsLine = (drafts: string[]) => "Drafts (JSON, facts only): " + JSON.stringify(drafts);

/** A routine as the person asked for it: without its id and what running it recorded (runs, last result, its hook). */
function routineOf(r: Record<string, unknown>) {
  const { id: _id, runs: _r, lastRun: _l, lastResult: _lr, stopped: _s, live: _lv, hook: _h, hookKey: _k, rekey: _rk, ...rest } = r;
  return rest;
}
