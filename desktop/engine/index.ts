// Clem's background engine for one signed-in owner: its database, jobs and the GUC connector.
// Hosted in-process by desktop/main.ts; worker/ will host the same class headless.
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { gucNow, type FileText, type GucNow } from "../../core/guc/ai-tools.ts";
import { CMS_BUDGET, CMS_FILES, best, bestParts, clipText, score, termsOf } from "../../core/guc/source-check.ts";
import { cairo, endsAt, materialFile, semesterOrder, type HubFile, type HubOverview } from "../../core/guc/hub.ts";
import { TRANSCRIPT_VERSION, cmsVodId, urls } from "../../core/guc/parse.ts";
import { AUTH_RETRY_MS, PASSWORD_RECHECK_MS, PASSWORD_SAID } from "../../core/guc/password.ts";
import { active, cronLines } from "../../core/guc/schedule-rules.ts";
import { ALL_SUBJECTS, type InboxItem, type SettingsPatch, type SubjectView } from "../../core/guc/settings.ts";
import { noStats, saveFiles, saveOne, type SaveStats } from "./check.ts";
import { readMessage, type MailMessage } from "./guc-mail.ts";
import { Mailbox } from "./mailbox.ts";
import { Outbox, People } from "./people.ts";
import { mailId } from "../../core/guc/ews.ts";
import { mirror, type MirrorResult } from "./drive-mirror.ts";
import { DeviceStore, type FileStore } from "./storage.ts";
import { extractText, textCache, type TextCacheOptions } from "./file-text.ts";
import type { SyncResult } from "./guc-sync.ts";
import type { GucErrorKind, GucProgress, GucStatus, GucSyncStats } from "../../core/guc/types.ts";
import { migrate, openPglite, openPgliteRepairing, snapshotPglite, type Db } from "./db.ts";
import { GucError, asGucError } from "./errors.ts";
import { buildPlan, changeItem, planInput, type GradePlan, type ItemChange, type PlanInput } from "../../core/guc/grade-plan.ts";
import { evalKey, fillPrompt, readFill, staffAbout, type EvalAnswers, type EvalFill, type EvalForm, type EvalKind } from "../../core/guc/evaluate.ts";
import { listEvaluations, readEvaluation, sendEvaluation } from "./evaluate.ts";
import { Evaluations } from "./evaluate-auto.ts";
import { matchCourse } from "../../core/guc/match.ts";
import { normCode } from "../../core/guc/codes.ts";
import { GucClient, fetchFile, login, type Credentials, type Http } from "./guc-client.ts";
import * as read from "./guc-read.ts";
import * as subjects from "./subjects.ts";
import { addCorrection, dropItems, forgetRead, loadCorrections, putItem, storedItems, undoCorrection } from "./corrections.ts";
import type { Correction } from "../../core/guc/corrections.ts";
import type { GucDeadline } from "../../core/guc/types.ts";
import { BEHIND_MIN, dueParts, previousSnapshot, pulseState, syncGuc, type Part } from "./guc-sync.ts";
import { keptYears, mergeYears, type KeptYear } from "./transcript-kept.ts";
import type { EngineHost } from "./host.ts";
import { Jobs } from "./jobs.ts";
import { draftsLine, Organizer } from "./organizer.ts";
import { TelegramRelay } from "./telegram.ts";
import type { Backend } from "./db.ts";

const SNAPSHOT_FIRST_MS = 3 * 60_000, SNAPSHOT_EVERY_MS = 6 * 3_600_000;
const GUC_TABLES = ["guc_courses", "guc_schedule_slots", "guc_announcements", "guc_materials", "guc_grades", "guc_deadlines", "guc_snapshots", "guc_events", "subject_links", "guc_account", "guc_checks", "subject_drive", "guc_corrections", "guc_too_big", "guc_transcript_kept", "guc_evaluations"];
/** The GUC pulse: every 2 minutes it reads only the parts whose pace has come round (guc-sync.ts PACE): mail and
 *  course pages every few minutes, grades every 15, heavy pages rarely. Runs where the engine runs (this PC or the VPS). */
export const GUC_SYNC_CRON = "*/2 * * * *";
/** A sync still running after this long is treated as hung (a full first sync takes a few minutes at most). */
export const STUCK_MS = 20 * 60_000;
/** A settings change that saves or copies files waits this long for the next tap, so a few quick taps are one run. */
export const SETTLE_MS = 15_000;
export type CheckTrigger = "schedule" | "now" | "rules";
export type CheckOutcome = SaveStats & { trigger: CheckTrigger; pageChanged: boolean; uploaded: number; drive?: MirrorResult };

export class Engine {
  readonly owner: string;
  readonly db: Db;
  private backend: Backend;
  private deviceStore: FileStore;
  private runnerOn = false;
  private host: EngineHost;
  private jobs?: Jobs;
  private http?: Http;
  private sleep?: (ms: number) => Promise<void>;
  private clock: () => number;
  private running?: Promise<GucStatus>;
  private light?: Promise<GucStatus>;
  /** When the sync or light sync now running began (STUCK_MS). */
  private busySince = 0;
  private reader?: Promise<GucClient>;
  /** Its own GUC connection for opening files, so a file the person opens never waits behind background reads. */
  private viewer?: Promise<GucClient>;
  /** CMS files fetched for viewing: kept in a temp folder for this session only, never in the workspace. */
  private temp = new Map<string, Promise<HubFile & { path: string }>>();
  /** Where newly saved CMS files go: the VPS when the host says files live there (and it is reachable), else this PC. */
  get store(): FileStore { return this.host.fileStore?.() || this.deviceStore; }
  /** One check per subject at a time; a second waits for the first. */
  private checks = new Map<string, Promise<unknown>>();
  private settling = new Map<string, { timer: ReturnType<typeof setTimeout>; files: boolean }>();
  /** Text the AI read from CMS files (guc.read), kept briefly; this owner's only, since each owner has an engine. */
  private texts: ReturnType<typeof textCache>;
  private reading = new Map<string, Promise<FileText & { stored: boolean }>>();
  /** Bumped whenever GUC data changes (a sync, a check, marking read), so the Now card's cached rows are read again. */
  private version = 0;
  private nowCache?: { key: string; value: GucNow };
  /** Clem's organizer: sweeps, reminders, watches and notifications (docs/MAIN-THREAD.md "Proactivity"). */
  readonly organizer: Organizer;
  /** Telegram: the paired chat's messages answered, cards and files sent, the notifier's channel (docs/DESKTOP.md). */
  readonly telegram: TelegramRelay;
  /** Evaluations as they open, sent the way the person said, and the final grades behind them (evaluate-auto.ts). */
  readonly evals: Evaluations;

  private constructor(owner: string, host: EngineHost, backend: Backend, db: Db, o: { http?: Http; sleep?: (ms: number) => Promise<void>; store?: FileStore; text?: TextCacheOptions; clock?: () => number }) {
    this.owner = owner; this.host = host; this.backend = backend; this.db = db; this.http = o.http; this.sleep = o.sleep; this.texts = textCache(o.text); this.clock = o.clock || Date.now;
    this.organizer = new Organizer({ db, owner, host, clock: o.clock, guc: () => this.gucFacts() });
    this.telegram = new TelegramRelay({ db, owner, host, organizer: this.organizer, clock: o.clock, engine: { checkNow: (id) => this.check(id, "now"), file: (id) => this.file(id) } });
    if (host.account) this.organizer.telegram = this.telegram;
    // "Undo that" (clem.undo) also lifts the person's latest correction of what Clem synced (docs/GUC-VPS-ENGINE.md).
    this.organizer.corrections = { recent: (since) => loadCorrections(this.db, this.owner, since), undo: (id) => this.uncorrect(id) };
    this.evals = new Evaluations({ db, owner, clock: this.clock, sleep: (ms) => this.wait(ms), log: (m) => host.log("warn", m),
      list: () => this.withReader((c) => listEvaluations(c)), read: (kind, id) => this.withReader((c) => readEvaluation(c, kind, id)), send: (kind, id, answers, remark) => this.withReader((c) => sendEvaluation(c, kind, id, answers, remark)),
      draft: (forms, say) => this.draftEvaluations(forms, say), choice: async () => (await this.organizer.settings()).evaluate, transcript: () => this.transcriptNow(), grade: (name) => this.finalGrade(name), voice: (key, brief, draft) => this.organizer.voice(key, brief + "\n" + draftsLine([draft])) });
    this.deviceStore = o.store || new DeviceStore(host.paths.files || (host.paths.data ? join(host.paths.data, "..", "Files") : join(tmpdir(), "clem-guc-files", owner)));
  }

  /** `memory` keeps the database in memory (tests); `jobs: false` runs no background jobs (see `runner`); `backend`:
   *  the worker's Postgres (or any opened database) instead of this owner's PGlite folder. */
  static async open(owner: string, host: EngineHost, o: { http?: Http; sleep?: (ms: number) => Promise<void>; memory?: boolean; jobs?: boolean; store?: FileStore; text?: TextCacheOptions; clock?: () => number; backend?: Backend } = {}) {
    if (!/^[\w-]{1,100}$/.test(owner)) throw Error("Invalid account");
    if (!o.memory && !o.backend) await mkdir(host.paths.data, { recursive: true });
    const opened: { backend: Backend; repaired?: "snapshot" | "fresh" } | undefined = o.backend ? undefined : o.memory ? await openPglite() : await openPgliteRepairing(host.paths.data, (m) => host.log("warn", m));
    const backend = o.backend || opened!.backend;
    await migrate(backend, host.paths.migrations);
    const engine = new Engine(owner, host, backend, backend.db, o);
    // Started again empty: GUC stays connected (the password is still in the vault) and fills in quietly, as a first sync.
    if (opened?.repaired === "fresh") await engine.reconnect();
    if (o.jobs !== false) await engine.runner(true);
    if (opened && !o.memory) engine.keepSnapshots();
    return engine;
  }

  /** A last good copy of the database beside its folder: a few minutes after opening, then every six hours. A damaged
   *  folder starts again from it (openPgliteRepairing). */
  private keepSnapshots() {
    const pg = this.backend.pglite, dir = this.host.paths.data;
    if (!pg) return;
    const take = () => { if (this.closing || this.backend.broken) return; this.snapshotting = snapshotPglite(pg, dir).then(() => {}, (e) => this.host.log("warn", "[engine] snapshot: " + (e as Error).message)).finally(() => { this.snapshotting = undefined; }); };
    const first = setTimeout(take, SNAPSHOT_FIRST_MS); first.unref?.();
    this.snapshots = setInterval(take, SNAPSHOT_EVERY_MS); this.snapshots.unref?.();
    this.firstSnapshot = first;
  }
  private snapshots?: ReturnType<typeof setInterval>;
  private firstSnapshot?: ReturnType<typeof setTimeout>;
  private snapshotting?: Promise<void>;
  private closing = false;
  /** The database is unusable (PGlite crashed): the host drops this engine and opens it again. */
  get broken() { return !!this.backend.broken; }

  /** After the database started again empty: the saved GUC account is connected again and synced as a first sync (no
   *  "new" notices for what was already there). */
  private async reconnect() {
    const credentials = await this.credentials().catch(() => undefined);
    if (!credentials) return;
    await this.db.query("insert into guc_account (owner_id, username) values ($1, $2) on conflict (owner_id) do nothing", [this.owner, credentials.username]);
    const later = setTimeout(() => void this.sync(undefined, true).catch(() => {}), 5_000); later.unref?.();
  }

  /** Whether this engine runs Clem's jobs (sync, checks, sweeps, the Telegram inbox). Exactly one engine does
   *  (core/vps/lease.ts): the desktop stops when the VPS worker holds the lease and starts again when it goes quiet. */
  runner(on: boolean): Promise<void> {
    // One switch at a time: a stop still waiting on the Telegram loop and pg-boss must not run on after a start that
    // came meanwhile (the heartbeat's off and disableWorker's on), or it stops the new jobs and leaves none running.
    const next = this.switching.catch(() => {}).then(() => this.switchRunner(on));
    this.switching = next;
    return next;
  }
  private switching: Promise<void> = Promise.resolve();
  private async switchRunner(on: boolean) {
    if (on === this.runnerOn || this.closing) return;
    this.runnerOn = on;
    if (on) { this.evals.start(); return this.startJobs(); }
    await this.evals.stop();
    this.organizer.detach();
    await this.telegram.stop();
    await this.jobs?.stop().catch(() => {});
    this.jobs = undefined;
    if (this.rechecking) { clearInterval(this.rechecking); this.rechecking = undefined; }
    // The first password recheck and the quiet start are this runner's too: not run once another engine took over.
    for (const t of this.startTimers) clearTimeout(t);
    this.startTimers = [];
  }
  private startTimers: ReturnType<typeof setTimeout>[] = [];
  get isRunner() { return this.runnerOn; }

  private async startJobs() {
    this.jobs = new Jobs(this.backend, (m) => this.host.log("warn", m));
    await this.jobs.start();
    await this.jobs.queue("guc.sync", async () => {
      if (!(await this.credentials()) || await this.paused()) return;
      // A wrong password is not retried: it needs the person, and they have been told once.
      try { await this.pulse(); } catch (e) { if (!(e instanceof GucError && e.kind === "auth")) throw e; }
      // On its own: sending a term's evaluations through GUC's errors takes minutes, and the next pulse doesn't wait.
      finally { void this.evals.tick().catch((e) => this.host.log("warn", "[guc] evaluations: " + asGucError(e).kind)); }
    }, { retries: 0 });
    // A subject's own checks (its schedule rules): a light sync of its course.
    await this.jobs.queue("guc.check", async ({ subjectId }: { subjectId: string }) => {
      if (!(await this.credentials()) || await this.paused()) return;
      try { await this.check(subjectId, "schedule"); } catch (e) { if (!(e instanceof GucError && (e.kind === "auth" || e.detail === "not linked"))) throw e; }
    }, { retries: 2, delay: 120 });
    if (await this.credentials() && !(await this.paused())) await this.jobs.schedule("guc.sync", GUC_SYNC_CRON);
    await this.organizer.start(this.jobs);
    this.telegram.start();
    // First run: the quiet defaults are saved, and nothing is posted (no hello, no questions, no Telegram card).
    // A password GUC seemed to refuse is asked about again, quietly: at start, then every six hours (recheckPassword).
    const again = () => void this.recheckPassword().catch((e) => this.host.log("warn", "[guc] password recheck: " + asGucError(e).kind));
    const first = setTimeout(again, 25_000); first.unref?.();
    this.rechecking = setInterval(again, PASSWORD_RECHECK_MS); this.rechecking.unref?.();
    const setup = setTimeout(() => void this.organizer.quietStart().catch(() => {}), 15_000);
    setup.unref?.();
    this.startTimers = [first, setup];
  }
  /** What the organizer reads from GUC: this week's classes, deadlines, links and the Now card (all local rows; empty
   *  once GUC is disconnected). */
  private async gucFacts() {
    const [slots, list, links, now, courses] = await Promise.all([read.schedule(this.db, this.owner, cairo(this.clock()).ymd).then((s) => s.slots), read.deadlines(this.db, this.owner, this.clock()), this.links(), this.now(), this.courses()]);
    // Coming up as the hub shows it (exam seats included, as kind "exam" with their hall and seat), but nothing done:
    // what is over is never handed to the organizer. What the person finished or removed goes apart (`settled`), so a
    // copy of it in a plan isn't reminded of either.
    const settled = [...list.filter((d) => d.done), ...(await this.corrections()).flatMap((c) => (c.kind === "hide" && !c.patch?.target && !c.patch?.copy && c.before ? [{ ...(c.before as GucDeadline), how: "removed" as const }] : []))]
      .map((d) => ({ title: d.title, due: d.due, courseKey: d.courseKey, how: "how" in d ? d.how : endsAt(d) <= this.clock() ? "over" as const : "done" as const }));
    return { slots, deadlines: list.filter((d) => !d.done), settled, courses, links, now };
  }

  /** A request on one of the two clients kept between requests: `reader` (a message or a file read now) or `viewer` (a
   *  file opened to look at it, on its own connection). Requests that start together share one client, so its limit of
   *  two at once per host holds. GUC can refuse one NTLM exchange of a live client (a dropped connection reads as 401) or
   *  the client may hold a password since changed: one refusal is tried again on a new client before it counts. */
  private async withClient<T>(name: "reader" | "viewer", run: (client: GucClient) => Promise<T>): Promise<T> {
    const open = () => this[name] ||= this.signIn().then((c) => new GucClient(c, this.http, this.sleep));
    const mine = open();
    // Dropped only if it is still the one that failed: the next request may have a new one already.
    const drop = () => { if (this[name] === mine) this[name] = undefined; };
    const client = await mine.catch((e) => { drop(); throw e; });
    try { return await run(client); } catch (e) {
      if (!(e instanceof GucError && e.kind === "auth")) throw e;
      drop();
      return run(await open());
    }
  }
  private withViewer<T>(run: (viewer: GucClient) => Promise<T>) { return this.withClient("viewer", run); }
  private withReader<T>(run: (reader: GucClient) => Promise<T>) { return this.withClient("reader", run); }
  private key() { return "guc-" + this.owner; }
  private credentials() { return this.host.secrets.get<Credentials>(this.key()); }
  /** The credentials for a request to GUC; none while the password is needed, so nothing hammers GUC into a lockout. */
  private async signIn() {
    const credentials = await this.credentials();
    if (!credentials) throw new GucError("auth", "not connected");
    if (await this.paused()) throw new GucError("auth", "password needed", PASSWORD_SAID);
    return credentials;
  }

  // ---------- Password expiry (docs/GUC-VPS-ENGINE.md "Password expiry", core/guc/password.ts) ----------
  /** When GUC first stopped accepting the password, while it still doesn't. */
  async paused(): Promise<number | null> {
    const [row] = await this.db.query<{ at: Date | null }>("select password_needed as at from guc_account where owner_id = $1", [this.owner]);
    return row?.at ? new Date(row.at).getTime() : null;
  }
  /** Whether GUC still takes the password, asked of the home page after the retry's wait. Unreachable counts as yes:
   *  only a refusal is a reason to ask the person. */
  private async passwordWorks(credentials: Credentials) {
    await (this.sleep || ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))))(AUTH_RETRY_MS);
    return new GucClient(credentials, this.http, this.sleep).page(urls.home).then(() => true, (e) => asGucError(e).kind !== "auth");
  }
  /** The retry failed too: mark `password_needed`, pause every GUC job (no data or settings change), tell the person once. */
  private async passwordFailed() {
    await this.db.query("update guc_account set password_needed = coalesce(password_needed, $2), last_error = $3 where owner_id = $1", [this.owner, new Date(this.clock()), { kind: "auth", message: PASSWORD_SAID }]);
    await this.jobs?.unschedule("guc.sync").catch(() => {});
    for (const s of await this.jobs?.schedules("guc.check").catch(() => []) || []) await this.jobs?.unschedule("guc.check", s.key).catch(() => {});
    this.version++;
    this.host.changed?.();
    await this.organizer.gucPassword().catch((e) => this.host.log("warn", "[guc] password notice: " + (e as Error).message));
  }
  /** Settings → Connectors → GUC → New password: checked with GUC, kept in the Vault, the flag cleared, the jobs back,
   *  then a catch-up check (a sync, then each linked subject's save rules). A wrong one changes nothing. */
  async updatePassword(password: string, progress?: (p: GucProgress) => void) {
    const was = await this.credentials();
    if (!was) throw Error("Connect GUC first.");
    progress?.({ phase: "login", done: 0, total: 1, label: "Checking with GUC…" });
    const client = await login(was.domain ? `${was.domain}\\${was.username}` : was.username, password, urls.home, this.http, this.sleep).catch((e) => {
      throw e instanceof GucError && e.kind === "auth" ? new GucError("auth", e.detail, "GUC didn't accept that password. Check it and try again.") : e;
    });
    await this.host.secrets.set(this.key(), { username: client.username, password, domain: client.domain } satisfies Credentials);
    await this.resume(client, progress);
    return this.status();
  }
  /** GUC takes the password: the flag cleared, the jobs back from the settings as they are now, then a catch-up. */
  private async resume(client?: GucClient, progress?: (p: GucProgress) => void) {
    await this.db.query("update guc_account set password_needed = null, last_error = null where owner_id = $1", [this.owner]);
    await this.db.query("delete from notify_queue where owner_id = $1 and event_key like 'guc-auth%'", [this.owner]);
    this.reader = undefined; this.viewer = undefined;
    await this.jobs?.schedule("guc.sync", GUC_SYNC_CRON);
    const linked = await this.links();
    for (const l of linked) await this.reschedule(l.subjectId);
    this.version++;
    this.host.changed?.();
    this.catchUp = this.sync(progress, false, client).then(async () => { for (const l of linked) await this.check(l.subjectId, "rules").catch(() => null); }, () => {}).finally(() => { this.catchUp = undefined; });
  }
  /** While the password is flagged: one quiet request to the CMS home page with the saved password. If GUC takes it
   *  (the flag was a false alarm, or the uni's hiccup passed), everything resumes without the person doing anything.
   *  One request every six hours can't lock an account. Only a page GUC really served counts; anything else waits. */
  async recheckPassword() {
    const credentials = await this.credentials();
    if (!credentials || !(await this.paused())) return false;
    const works = await new GucClient(credentials, this.http, this.sleep).page(urls.home).then(() => true, () => false);
    if (!works) return false;
    this.host.log("info", "[guc] the saved password works: checks resumed");
    await this.resume();
    return true;
  }
  private rechecking?: ReturnType<typeof setInterval>;
  /** The catch-up after a new password (tests wait for it). */
  catchUp?: Promise<void>;

  async status(): Promise<GucStatus> {
    const [account] = await this.db.query<{ username: string; last_sync: Date | null; last_error: { kind: GucErrorKind; message: string } | null; stats: GucSyncStats | null }>(
      "select username, last_sync, last_error, stats from guc_account where owner_id = $1", [this.owner]);
    const connected = !!account && !!(await this.credentials());
    const [{ n: courses }] = await this.db.query<{ n: number }>("select count(*)::int as n from guc_courses where owner_id = $1 and active", [this.owner]);
    const [{ n: linked }] = await this.db.query<{ n: number }>("select count(*)::int as n from subject_links where owner_id = $1", [this.owner]);
    const passwordNeeded = connected && !!(await this.paused());
    return { connected, username: connected ? account.username : undefined, syncing: !!this.running, lastSync: account?.last_sync ? new Date(account.last_sync).getTime() : undefined, courses, linked, stats: account?.stats || undefined, error: connected ? account.last_error || undefined : undefined, ...(passwordNeeded ? { passwordNeeded } : {}) };
  }

  /** Checks the username and password with GUC, keeps them encrypted, then runs the first sync. */
  async connect(username: string, password: string, progress?: (p: GucProgress) => void) {
    progress?.({ phase: "login", done: 0, total: 1, label: "Signing in to GUC…" });
    const client = await login(username, password, urls.home, this.http, this.sleep);
    await this.host.secrets.set(this.key(), { username: client.username, password, domain: client.domain } satisfies Credentials);
    await this.db.query("insert into guc_account (owner_id, username) values ($1, $2) on conflict (owner_id) do update set username = excluded.username, connected_at = now(), last_error = null", [this.owner, client.username]);
    await this.jobs?.schedule("guc.sync", GUC_SYNC_CRON);
    return this.sync(progress, true, client).catch(() => this.status());
  }

  /** The full sync under way, if any, and the one waiting for a pulse to end. */
  private whole?: Promise<GucStatus>; private queued?: Promise<GucStatus>;
  /** One sync at a time; a second call while one runs waits for it. Light syncs of one course queue behind it. A pulse
   *  reads only some of GUC, so it is waited out and everything read after it: "refresh" never ends on what a pulse read. */
  sync(progress?: (p: GucProgress) => void, initial = false, client?: GucClient): Promise<GucStatus> {
    if (this.running && this.running !== this.whole) {
      const after: Promise<GucStatus> = this.queued ||= Promise.allSettled([this.running]).then(() => { if (this.queued === after) this.queued = undefined; if (this.closing) return this.status(); return this.sync(progress, initial, client); });
      return after;
    }
    if (!this.running) this.busySince = this.clock();
    if (!this.running) {
      // Cleared only if it is still this run: one given up as stuck (pulse) must not clear the run that replaced it.
      const job: Promise<GucStatus> = (this.light || Promise.resolve()).catch(() => {}).then(() => this.run(progress, initial, client)).finally(() => { if (this.running === job) this.running = undefined; if (this.whole === job) this.whole = undefined; });
      this.running = this.whole = job;
    }
    return this.running;
  }
  /** A light sync of one course (just linked, "Check now", its scheduled check): its page only. */
  syncCourse(courseKey: string, progress?: (p: GucProgress) => void, client?: GucClient, out?: { result?: SyncResult }) {
    if (!this.running && !this.light) this.busySince = this.clock();
    // Cleared before the caller hears of it, and only if it is still this read (as `sync`).
    const job: Promise<GucStatus> = Promise.allSettled([this.running, this.light]).then(() => this.run(progress, false, client, courseKey, out)).finally(() => { if (this.light === job) this.light = undefined; });
    this.light = job;
    return job;
  }
  /** The deadline reader: the main thread's model reads new course posts (core/guc/deadline-ai.ts). */
  private get deadlineReader() { return this.host.complete ? (ask: { system: string; user: string }) => this.organizer.complete(ask.system, ask.user) : undefined; }
  /** Tests: a portal part's limit (PART_MS). */
  private partMs?: number;
  /** One pulse: the parts of GUC that are due, nothing when none is or a sync is already running. */
  async pulse() {
    // A run that never finished (a request that hung past every timeout) doesn't stop GUC being read for days: past
    // STUCK_MS the next pulse goes ahead and says so in the log.
    if ((this.running || this.light) && this.clock() - this.busySince > STUCK_MS) {
      this.host.log("warn", `[guc] a sync has been running for ${Math.round((this.clock() - this.busySince) / 60_000)} min: going on without it`);
      this.running = undefined; this.light = undefined; this.whole = undefined; this.queued = undefined;
    }
    if (this.running || this.light) return null;
    this.busySince = this.clock();
    const seen = await pulseState(this.db, this.owner), now = this.clock();
    const parts = dueParts(seen.lastRead, now, Number(cairo(now).time.slice(0, 2)));
    // This version reads more of the transcript than the one that read it last: now, not when its turn comes.
    if (!parts.includes("transcript") && seen.grades && !seen.evaluate && seen.transcript?.read?.v !== TRANSCRIPT_VERSION) parts.push("transcript");
    // GUC's GPA doesn't count the newest grade yet, or the person asked and GUC wouldn't show it: not in six hours.
    if (!parts.includes("transcript") && !seen.evaluate && (seen.transcriptAsked || (seen.gpaBehind && now - (seen.lastRead?.transcript || 0) >= BEHIND_MIN * 60_000 - 20_000))) parts.push("transcript");
    if (!parts.length) return null;
    // The transcript goes by itself, after the rest is saved: when grades come out GUC's queue can hold it for minutes, and
    // the mail, the marks and the course pages don't wait for it.
    const rest = parts.filter((p) => p !== "transcript"), apart = rest.length > 0 && rest.length < parts.length;
    const first: { result?: SyncResult } = {};
    const job: Promise<GucStatus> = this.run(undefined, false, undefined, undefined, first, apart ? rest : parts)
      .then((done) => (apart && this.running === job && !this.closing ? this.run(undefined, false, undefined, undefined, { missed: first.result?.missed }, ["transcript"]) : done)).finally(() => { if (this.running === job) this.running = undefined; });
    this.running = job;
    return job;
  }

  private async run(progress: ((p: GucProgress) => void) | undefined, initial: boolean, client?: GucClient, only?: string, out?: { result?: SyncResult; /** Parts missed just before, by the first half of a pulse. */ missed?: string[] }, parts?: Part[]) {
    const credentials = await this.credentials();
    if (!credentials) throw Error("Connect GUC first.");
    if (await this.paused()) throw new GucError("auth", "password needed", PASSWORD_SAID);
    client ||= new GucClient(credentials, this.http, this.sleep);
    try {
      // A refused sign-in is the password only when the CMS home page refuses it too, asked once after a short wait.
      // When the home page takes it, the sync is tried once more; a page that still refuses is that page's trouble
      // (the portal or one course), never a reason to ask the person for a new password.
      const result = await syncGuc({ db: this.db, owner: this.owner, client, initial, only, progress, parts, reader: this.deadlineReader, rules: !!this.host.ruleReader, partMs: this.partMs, now: new Date(this.clock()) }).catch(async (e) => {
        if (asGucError(e).kind !== "auth") throw e;
        if (!(await this.passwordWorks(credentials))) throw e;
        return syncGuc({ db: this.db, owner: this.owner, client: new GucClient(credentials, this.http, this.sleep), initial, only, progress, parts, reader: this.deadlineReader, rules: !!this.host.ruleReader, partMs: this.partMs, now: new Date(this.clock()) }).catch((again) => {
          throw asGucError(again).kind === "auth" ? new GucError("unavailable", "sign-in refused past the home page: " + (asGucError(again).detail || "")) : again;
        });
      });
      if (out) out.result = result;
      this.version++;
      // PGlite has no autovacuum: fresh row counts after a sync that rewrote rows, so the planner keeps using the indexes.
      if (result.changed) await this.db.query("analyze guc_materials, guc_announcements, guc_events, file_objects").catch(() => {});
      const { eventList, warnings, ...stats } = result;
      if (out?.missed?.length) stats.missed = [...new Set([...out.missed, ...(stats.missed || [])])];
      if (warnings.length) this.host.log("warn", "[guc] skipped: " + warnings.join(", "));
      if (!only) await this.db.query("update guc_account set last_sync = now(), last_error = null, stats = $2 where owner_id = $1", [this.owner, stats]);
      await this.db.query("delete from notifications_sent where owner_id = $1 and event_key like 'guc-error:%'", [this.owner]);
      this.host.log("info", `[guc] synced: ${stats.requests} requests, ${stats.skipped} unchanged, ${stats.events} new, ${stats.ms} ms`);
      if (stats.events) void this.organizer.poke("sync").catch((e) => this.host.log("warn", "[organizer] sweep not queued (the next tick does it): " + (e as Error).message));
      // Routines waiting for exactly this kind of news run now, not at the next sweep.
      if (eventList.length) void this.links().then((links) => {
        const of = new Map(links.map((l) => [l.courseKey, l]));
        return this.organizer.routineChanges(eventList.map((e) => ({ key: e.key, kind: e.kind, title: e.title, detail: e.detail, ...(e.courseKey && of.get(e.courseKey) ? { subjectId: of.get(e.courseKey)!.subjectId, code: of.get(e.courseKey)!.code } : {}) })));
      }).catch((e) => this.host.log("warn", "[routine] changes: " + (e as Error).message));
      // New files on a linked course are saved as soon as a sync sees them, not at the next scheduled check.
      const fresh = new Set(eventList.filter((e) => e.kind === "new_material" && e.courseKey).map((e) => e.courseKey!));
      if (fresh.size && !only) void this.links().then((links) => Promise.all(links.filter((l) => fresh.has(l.courseKey)).map((l) => this.check(l.subjectId, "rules").catch((e) => this.host.log("warn", "[guc] save on change failed: " + asGucError(e).kind)))));
      return this.status();
    } catch (e) {
      const error = asGucError(e);
      this.host.log("warn", `[guc] sync failed: ${error.kind}${error.detail ? " (" + error.detail + ")" : ""}`);
      if (error.kind === "auth") { await this.passwordFailed(); throw new GucError("auth", error.detail, PASSWORD_SAID); }
      await this.db.query("update guc_account set last_error = $2 where owner_id = $1", [this.owner, { kind: error.kind, message: error.message }]);
      // One notice per kind of failure until a sync works again.
      const fresh = await this.db.query("insert into notifications_sent (owner_id, event_key, channel) values ($1, $2, 'desktop') on conflict do nothing returning 1", [this.owner, "guc-error:" + error.kind]);
      if (fresh.length) this.host.notify({ key: "guc-error", title: "GUC", body: error.message });
      throw error;
    }
  }

  // ---------- The GUC hub's reads (src/guc/GucHub.tsx) ----------
  async overview(): Promise<HubOverview> {
    const [status, counts, term, mail, coming] = await Promise.all([this.status(), read.counts(this.db, this.owner), read.term(this.db, this.owner), read.mail(this.db, this.owner), read.deadlines(this.db, this.owner, this.clock())]);
    const today = cairo(this.clock()).ymd, missed = status.stats?.missed;
    // Coming up's badge: what is still ahead, exam seats included.
    counts.deadlines = coming.filter((d) => !d.done).length;
    return { connected: status.connected, syncing: status.syncing, username: status.username, lastSync: status.lastSync, error: status.error, ...(status.passwordNeeded ? { passwordNeeded: true } : {}), ...(missed?.length ? { missed } : {}),
      counts: { ...counts, exams: term.exams.filter((e) => !/^\d{4}-\d{2}-\d{2}/.test(e.date) || e.date >= today).length, mail: mail.items.filter((m) => !m.read).length } };
  }
  courses() { return read.courses(this.db, this.owner); }
  schedule(weekStart: string) { return read.schedule(this.db, this.owner, weekStart); }
  announcements(o: { courseKey?: string; cursor?: string } = {}) { return read.announcements(this.db, this.owner, o); }
  markRead(ids: string[]) { this.version++; return read.markRead(this.db, this.owner, ids); }
  markAllRead(courseKey?: string) { this.version++; return read.markAllRead(this.db, this.owner, courseKey); }
  /** A course's grades, or the transcript, were looked at: the new ones stop showing as new (read.markGradesSeen). */
  async markGradesSeen(of?: { courseKey?: string; transcript?: boolean }) { const n = await read.markGradesSeen(this.db, this.owner, of); if (n) this.version++; return n; }
  materials(courseKey: string) { return read.materials(this.db, this.owner, courseKey); }
  search(query: string, first?: string) { return read.search(this.db, this.owner, query, undefined, first); }
  grades(courseKey?: string) { return read.grades(this.db, this.owner, courseKey); }
  deadlines() { return read.deadlines(this.db, this.owner, this.clock()); }
  /** This term from the portal: midterms, coursework and exam seats (the latest sync's snapshot). */
  term() { return read.term(this.db, this.owner); }
  // ---------- The grade planner (core/guc/grade-plan.ts) ----------
  /** This term's courses with their grade plans, worked out against the portal's marks; `courseKey`: one course. */
  gradePlans(courseKey?: string) { return read.gradePlans(this.db, this.owner, courseKey); }
  /** How a course is graded, from the AI's guc.grading or the planner: marks already typed for items still there stay.
   *  `null` removes the plan. */
  async saveGradePlan(courseKey: string, input: PlanInput | null, by: GradePlan["by"] = "you") {
    if (input === null) { await read.setGradePlan(this.db, this.owner, courseKey, null); this.version++; return null; }
    const [c] = await this.db.query<{ code: string; name: string }>("select code, name from guc_courses where owner_id = $1 and course_key = $2", [this.owner, courseKey]);
    if (!c) throw new GucError("unavailable", "no such course", "That course isn't in your GUC courses.");
    const was = await read.getGradePlan(this.db, this.owner, courseKey);
    const plan = buildPlan(planInput.parse(input), { courseKey, code: normCode(c.code) || c.code, name: c.name }, was, by, new Date(this.clock()).toISOString());
    await read.setGradePlan(this.db, this.owner, courseKey, plan);
    this.version++;
    return (await read.gradePlans(this.db, this.owner, courseKey))[0];
  }
  /** Every stored plan as it is, and the same put back: how plans follow the engine to the VPS worker and back. */
  async rawGradePlans() { return (await this.db.query<{ plan: GradePlan }>("select plan from guc_grade_plans where owner_id = $1", [this.owner])).map((r) => r.plan); }
  async putGradePlans(plans: GradePlan[]) {
    // The newer copy of each course wins, so a handover never rolls back an edit made on the other side.
    let put = 0;
    for (const p of plans) {
      const have = await read.getGradePlan(this.db, this.owner, p.courseKey).catch(() => null);
      if (have && Date.parse(have.updatedAt) > Date.parse(p.updatedAt)) continue;
      if (await read.setGradePlan(this.db, this.owner, p.courseKey, p).then(() => true, () => false)) put++;
    }
    if (put) this.version++;
    return put;
  }
  // ---------- Evaluations (desktop/engine/evaluate.ts) ----------
  private wait(ms: number) { return (this.sleep || ((n: number) => new Promise<void>((r) => setTimeout(r, n))))(ms); }
  /** GUC's evaluation pages answer the first few requests with errors when many are sent at once or grades have just come
   *  out: waited out and tried again, for up to about half a minute. Not what trying again can't change. */
  private async patient<T>(run: () => Promise<T>): Promise<T> {
    const began = Date.now();
    for (const ms of [2_000, 5_000, 10_000]) {
      try { return await run(); } catch (e) {
        const g = asGucError(e);
        if (g.kind === "auth" || g.detail === "unanswered" || g.detail === "no such evaluation" || Date.now() - began > 30_000) throw e;
        await this.wait(ms);
      }
    }
    return run();
  }
  /** What the portal lists to evaluate; `evaluation` opens one (its questions, or that it is done). */
  async evaluations() {
    const listed = async () => { const l = await this.withReader((c) => listEvaluations(c)); if (!l.missed.length) return l; await this.wait(3_000); return this.withReader((c) => listEvaluations(c)); };
    const [list, about] = await Promise.all([listed(), this.staffAbout()]);
    return { ...list, items: list.items.map((i) => { const what = i.kind === "staff" ? about(i.name) : undefined; return what ? { ...i, about: what } : i; }) };
  }
  /** What a member of staff teaches the student; nothing when the portal's schedule doesn't answer soon. */
  private async staffAbout(): Promise<(name: string) => string | undefined> {
    const people = (async () => {
      const courses = (await this.courses()).filter((c) => c.active), [week, term] = await Promise.all([read.schedule(this.db, this.owner, cairo(this.clock()).ymd), this.term()]);
      const got = await this.people.teaching({ courses: courses.map(({ key, code }) => ({ key, code })), slots: week.slots, coursework: term.coursework });
      return (name: string) => staffAbout(name, got.people, (key) => courses.find((c) => c.key === key)?.name || "");
    })().catch(() => () => undefined);
    let timer: NodeJS.Timeout | undefined;
    try { return await Promise.race([people, new Promise<() => undefined>((done) => { timer = setTimeout(() => done(() => undefined), 12_000); })]); } finally { clearTimeout(timer); }
  }
  async evaluation(kind: EvalKind, id: string) {
    const form = await this.patient(() => this.withReader((c) => readEvaluation(c, kind, id)));
    this.evalForms.set(evalKey(form), form);
    return form;
  }
  private evalForms = new Map<string, EvalForm>();
  /** The AI's draft of these evaluations from what the student said (core/guc/evaluate.ts): nothing is sent. */
  async fillEvaluations(keys: string[], say: string): Promise<Record<string, EvalFill>> {
    if (!this.host.complete) throw Error("Connect an AI in Settings first.");
    const forms: EvalForm[] = [];
    for (const k of keys) { const at = k.indexOf(":"), f = this.evalForms.get(k) || await this.evaluation(k.slice(0, at) as EvalKind, k.slice(at + 1)); if (!f.done) forms.push(f); }
    if (!forms.length) return {};
    return this.draftEvaluations(forms, say);
  }
  private async draftEvaluations(forms: EvalForm[], say: string): Promise<Record<string, EvalFill>> {
    if (!this.host.complete) throw Error("Connect an AI in Settings first.");
    const [{ attendance }, about] = await Promise.all([this.term(), this.staffAbout()]);
    const { system, user } = fillPrompt(forms.map((f) => (f.kind === "staff" ? { ...f, about: about(f.name) } : f)), say, attendance.filter((a) => a.total).map((a) => `${a.code || a.course}: ${a.total - a.absent} of ${a.total} sessions attended`).join("\n"));
    const out = readFill(await this.organizer.complete(system, user, "side") || "{}", forms);
    if (!Object.keys(out).length) throw Error("The AI's answer couldn't be read. Try again.");
    return out;
  }
  /** Sends one evaluation, at the student's press of Send. */
  async sendEvaluation(kind: EvalKind, id: string, answers: EvalAnswers, remark?: string) {
    const key = evalKey({ kind, id }), out = await this.patient(() => this.withReader((c) => sendEvaluation(c, kind, id, answers, remark)));
    // Its final grade is looked for as for the ones Clem sends.
    const name = this.evalForms.get(key)?.name;
    if (name) await this.evals.markSent({ kind, id, name }, true);
    this.evalForms.delete(key);
    return out;
  }
  /** The final grade the transcript has for the course an evaluation names, this term's only. `told`: a sync saw it
   *  appear, so it is told as a new grade already. */
  private async finalGrade(name: string): Promise<{ mark: string; told: boolean } | undefined> {
    const active = (await this.courses()).filter((c) => c.active), term = Math.max(...active.map((c) => semesterOrder(c.season)));
    const rows = (await this.grades()).filter((g) => semesterOrder(g.semester) === term && (g.letter || g.numeric !== null));
    const m = matchCourse({ name }, rows.map((g) => ({ key: g.id, code: g.code, name: g.name, g })));
    if (!m.sure) return undefined;
    const g = m.best!.item.g;
    const [event] = await this.db.query("select 1 from guc_events where owner_id = $1 and starts_with(event_key, $2) limit 1", [this.owner, `grade:${g.id}:`]);
    return { mark: [g.letter, g.numeric].filter((x) => x !== "" && x !== null).join(", "), told: !!event };
  }
  /** Reads the transcript again now, whatever its turn (the evaluations were just sent); true when it is open. The pulses
   *  go on from here: the rest of its years, or this one again when GUC asks to wait. */
  async transcriptNow() {
    await Promise.allSettled([this.running, this.light]);
    await this.db.query("update guc_snapshots set seen = seen #- '{lastRead,transcript}' where owner_id = $1 and id = (select max(id) from guc_snapshots where owner_id = $1)", [this.owner]);
    if (!this.running) {
      this.busySince = this.clock();
      const job: Promise<GucStatus> = this.run(undefined, false, undefined, undefined, undefined, ["transcript"]).finally(() => { if (this.running === job) this.running = undefined; });
      this.running = job;
    }
    await this.running;
    return !(await this.term()).evaluate;
  }
  /** The transcript's years kept for good, and the other side's taken in (transcript-kept.ts): a year one side lost comes
   *  back from the other. */
  keptTranscript() { return keptYears(this.db, this.owner); }
  async putTranscript(years: KeptYear[]) {
    const back = await mergeYears(this.db, this.owner, years);
    if (back) { this.version++; this.host.changed?.(); }
    return back;
  }
  /** One item's mark, status or what-if (the planner's own edits, and guc.grading "set"). */
  async editGradeItem(courseKey: string, part: string, item: string, change: ItemChange, by: GradePlan["by"] = "you") {
    const was = await read.getGradePlan(this.db, this.owner, courseKey);
    if (!was) throw new GucError("unavailable", "no plan", "This course has no grade plan yet.");
    const next = changeItem(was, part, item, change, by, new Date(this.clock()).toISOString());
    if ("error" in next) throw new GucError("unavailable", "bad item", next.error);
    await read.setGradePlan(this.db, this.owner, courseKey, next);
    this.version++;
    return (await read.gradePlans(this.db, this.owner, courseKey))[0];
  }
  /** The planner's reset: every what-if in the course goes; guesses ("I think I got 2/10") and posted marks stay. */
  async clearWhatIfs(courseKey: string, by: GradePlan["by"] = "you") {
    const was = await read.getGradePlan(this.db, this.owner, courseKey);
    const n = was ? was.parts.reduce((k, p) => k + p.items.filter((i) => i.whatIf !== undefined).length, 0) : 0;
    if (!was || !n) return 0;
    const next: GradePlan = { ...was, by, updatedAt: new Date(this.clock()).toISOString(), parts: was.parts.map((p) => ({ ...p, items: p.items.map(({ whatIf: _w, ...i }) => i) })) };
    await read.setGradePlan(this.db, this.owner, courseKey, next);
    this.version++;
    return n;
  }
  /** The newest GUC Inbox messages (read-only). */
  mail() { return read.mail(this.db, this.owner); }
  /** One message's whole text, read from GUC now (never stored): the hub's open message and the AI's guc.mail. The
   *  hub's open (the `gucMailMessage` request, which passes only the id) marks it read, on Exchange and here at once, so
   *  it shows read even if GUC refuses; the AI passes `{ markRead: false }` and leaves it as it was. */
  async mailMessage(id: string, o: { markRead?: boolean } = { markRead: true }): Promise<MailMessage> {
    const { marked: _m, ...message } = await this.withReader((reader) => readMessage(reader, id, { markRead: o.markRead === true }));
    if (o.markRead === true) { await read.markMailOpened(this.db, this.owner, id); this.version++; }
    return message;
  }

  /** The Mail tab's live mailbox (desktop/engine/mailbox.ts), on the viewer's own connection so browsing never waits on
   *  the AI's reads or the sync. Always from this PC, and nothing it reads is stored. */
  readonly mailbox = new Mailbox((work) => this.withViewer(work));
  /** Who teaches the student and their addresses, and the one thing that sends an email (desktop/engine/people.ts): on the
   *  viewer's connection, from this PC. Nothing the AI can call reaches `outbox`. */
  readonly people = new People((work) => this.withViewer(work));
  readonly outbox = new Outbox((work) => this.withViewer(work));
  /** Messages the person read in the Mail tab (Exchange ids, or the whole Inbox): the sync's own list shows them read
   *  too, so the unread counts agree at once. Only the read mark changes. */
  async mailSeen(opened: string[] | "inbox") {
    const ids = opened === "inbox" ? undefined : new Set(opened.map(mailId));
    const unread = (await this.mail()).items.filter((m) => !m.read && (!ids || ids.has(m.id)));
    for (const m of unread) await read.markMailOpened(this.db, this.owner, m.id);
    if (unread.length) this.version++;
    return unread.length;
  }

  /** One CMS file the person asked for (guc.save), saved to their files under the course's linked subject, and, when
   *  `drive` names a folder path ("Uni/ELCT 301"), copied there in Google Drive too. Nothing is saved without a request:
   *  the AI's guc.read only ever reads a file into memory. */
  async saveFile(materialId: string, o: { drive?: string } = {}) {
    const [m] = await this.db.query<{ course_key: string }>("select course_key from guc_materials where owner_id = $1 and material_id = $2", [this.owner, materialId]);
    if (!m) throw new GucError("unavailable", "no such file", "This file is no longer on the CMS.");
    const link = (await this.links()).find((l) => l.courseKey === m.course_key);
    const credentials = await this.signIn(), client = new GucClient(credentials, this.http, this.sleep);
    const r = await saveOne({ db: this.db, owner: this.owner, subjectId: link?.subjectId ?? null, materialId, client: () => client, store: this.store });
    if (r.saved) { this.version++; this.host.changed?.(); }
    let drive: { folder: string; id: string } | undefined;
    if (o.drive !== undefined) {
      const d = this.host.drive;
      if (!d || !(await d.connected().catch(() => false))) throw new GucError("unavailable", "drive not connected", `Saved ${r.name}, but Google Drive isn't connected. Connect it in Settings → Connectors → Google Drive.`);
      const parts = o.drive.split(/[\\/]+/).map((p) => p.replace(/[:*?"<>|\x00-\x1f]+/g, " ").trim()).filter(Boolean).slice(0, 8);
      let folder = "root";
      for (const p of parts) folder = await d.folder(folder, p.slice(0, 120));
      const f = await this.file(materialId);
      drive = { folder: parts.join("/") || "My Drive", id: (await d.upload(folder, f.name, f.path, f.type)).id };
    }
    return { ...r, subjectId: link?.subjectId, drive };
  }

  // ---------- Corrections (docs/GUC-VPS-ENGINE.md → Corrections; desktop/engine/corrections.ts) ----------
  private lastFix = 0;
  /** The person's corrections in force, oldest first. */
  corrections() { return loadCorrections(this.db, this.owner); }
  /** The tracked items as stored, with the text each was read from (corrections key on it). */
  trackedItems() { return storedItems(this.db, this.owner); }
  /** Records a correction and applies it where the item lives now: `put` writes the item as corrected, `drop` removes
   *  it. Coming up, the Now card and the organizer see it at once; the next sync keeps it. */
  async correct(c: Omit<Correction, "id" | "at">, apply: { put?: GucDeadline; drop?: string } = {}) {
    // One after another, even on a clock that stands still (tests): "undo that" lifts the latest.
    this.lastFix = Math.max(this.clock(), this.lastFix + 1);
    const made = await addCorrection(this.db, this.owner, c, this.lastFix);
    if (apply.put) await putItem(this.db, this.owner, apply.put);
    if (apply.drop) await dropItems(this.db, this.owner, { id: apply.drop });
    this.touch();
    return made;
  }
  /** Undoes one correction: the item is put back as it was (a link change is linked back). Null when none has that id. */
  async uncorrect(id: string) {
    const c = await undoCorrection(this.db, this.owner, id);
    if (c?.kind === "link") {
      const { subjectId, from } = c.patch as { subjectId: string; from?: string };
      if (from) await this.link(subjectId, from); else await this.unlink(subjectId);
    }
    if (c) this.touch();
    return c;
  }
  /** Something the person sees changed outside a sync: the Now card is read again and the window refreshes. */
  private touch() { this.version++; this.host.changed?.(); }
  /** Reads GUC now, all of it or one course (its page, and its mail's deadlines). The result in counts. */
  async resync(courseKey?: string) {
    if (!courseKey) { const s = await this.sync(); return { events: s.stats?.events ?? 0, missed: s.stats?.missed || [] }; }
    const out: { result?: SyncResult } = {};
    await this.syncCourse(courseKey, undefined, undefined, out);
    return { events: out.result?.events ?? 0, missed: out.result?.missed || [] };
  }
  /** Reads a course's posts and mail again for dates (all of them, or only `textIds`), quietly: nothing found is told
   *  as news. What the person corrected still holds. */
  async reread(courseKey: string, textIds?: string[]) {
    await forgetRead(this.db, this.owner, courseKey, textIds);
    return this.resync(courseKey);
  }
  /** Clears what Clem worked out for one course (its Coming up items and what was read) and reads it again from GUC. */
  async rebuild(courseKey: string) {
    await dropItems(this.db, this.owner, { courseKey });
    await forgetRead(this.db, this.owner, courseKey);
    this.touch();
    return this.resync(courseKey);
  }

  // ---------- Subjects and their courses (core/guc/setup-flow.ts, src/guc/setup.ts) ----------
  links() { return subjects.links(this.db, this.owner); }
  subject(subjectId: string) { const v = this.host.vps?.(); return subjects.view(this.db, this.owner, subjectId, { vps: !!v, vpsFiles: !!v?.files }); }
  /** Links a course and reads it now (a light sync in the background); its checks follow its settings. */
  async link(subjectId: string, courseKey: string, progress?: (p: GucProgress) => void) {
    const { movedFrom } = await subjects.link(this.db, this.owner, subjectId, courseKey);
    if (movedFrom) await this.reschedule(movedFrom);
    await this.reschedule(subjectId);
    void this.syncCourse(courseKey, progress).catch((e) => this.host.log("warn", "[guc] light sync failed: " + asGucError(e).kind));
    return this.subject(subjectId);
  }
  async unlink(subjectId: string) { await subjects.unlink(this.db, this.owner, subjectId); await this.reschedule(subjectId); return this.subject(subjectId); }
  /** Changes settings. New save rules save what they now keep, and turning the Drive copy on (or a new folder) copies
   *  what is saved, once the taps settle; neither reads CMS pages again. */
  async setSettings(subjectId: string, patch: SettingsPatch): Promise<SubjectView> {
    // For every course: kept as what new subjects start from, and applied to each linked subject now.
    if (subjectId === ALL_SUBJECTS) {
      const all: SettingsPatch = { ...(patch.save ? { save: patch.save } : {}), ...(patch.drive ? { drive: { enabled: !!patch.drive.enabled } } : {}) };
      await subjects.saveSettings(this.db, this.owner, ALL_SUBJECTS, all);
      for (const l of await this.links()) await this.setSettings(l.subjectId, all);
      return this.subject(ALL_SUBJECTS);
    }
    const before = await subjects.settings(this.db, this.owner, subjectId);
    const after = await subjects.saveSettings(this.db, this.owner, subjectId, patch);
    if (patch.check) await this.reschedule(subjectId);
    const midSetup = !!after.setup && !after.setup.finished && !after.setup.done.save;
    const files = !!patch.save && !midSetup || (!!patch.setup?.done.save && !before.setup?.done.save);
    const copy = after.drive.enabled && (!before.drive.enabled || after.drive.folderId !== before.drive.folderId);
    if (files || copy) this.settle(subjectId, files);
    return this.subject(subjectId);
  }
  /** Waits for the taps to settle, then runs what every change in the burst asked for: a file check if any of them
   *  wanted one (it copies to Drive too), else the Drive copy. Only the timer restarts; the work asked for adds up. */
  private settle(subjectId: string, files: boolean) {
    const was = this.settling.get(subjectId);
    if (was) clearTimeout(was.timer);
    const want = { files: files || !!was?.files };
    const timer = setTimeout(() => {
      this.settling.delete(subjectId);
      void (want.files ? this.check(subjectId, "rules") : this.copyToDrive(subjectId)).then(() => this.host.changed?.(), (e) => this.host.log("warn", "[guc] settings run failed: " + asGucError(e).kind));
    }, SETTLE_MS);
    timer.unref?.();
    this.settling.set(subjectId, { timer, ...want });
  }
  /** Reads the subject's course now ("Check now") and saves what its rules keep, then its fresh view. */
  async checkNow(subjectId: string, progress?: (p: GucProgress) => void) {
    await this.check(subjectId, "now", progress);
    return this.subject(subjectId);
  }
  /** One check of a subject: its course page (only when it changed, by ETag or hash), then the files its rules keep
   *  that aren't saved yet, then the Drive copy. "rules" skips the page. A scheduled check outside its date range does
   *  nothing. Each check is a guc_checks row. */
  check(subjectId: string, trigger: CheckTrigger, progress?: (p: GucProgress) => void): Promise<CheckOutcome | null> {
    const job = (this.checks.get(subjectId) || Promise.resolve()).catch(() => {}).then(() => this.runCheck(subjectId, trigger, progress));
    this.checks.set(subjectId, job);
    void job.finally(() => { if (this.checks.get(subjectId) === job) this.checks.delete(subjectId); }).catch(() => {});
    return job;
  }
  private async runCheck(subjectId: string, trigger: CheckTrigger, progress?: (p: GucProgress) => void): Promise<CheckOutcome | null> {
    const started = Date.now(), v = await this.subject(subjectId);
    if (!v.course) throw new GucError("unavailable", "not linked", "Link a CMS course first.");
    if (trigger === "schedule" && !active(v.settings.check, started)) return null;
    const credentials = await this.signIn();
    const client = new GucClient(credentials, this.http, this.sleep), out: { result?: SyncResult } = {};
    let stats = noStats(), drive: MirrorResult | undefined, error: string | undefined;
    try {
      if (trigger !== "rules") await this.syncCourse(v.course.key, progress, client, out);
      stats = await saveFiles({ db: this.db, owner: this.owner, subjectId, courseKey: v.course.key, rules: v.settings.save, client: () => client, store: this.store });
      if (v.settings.drive.enabled && (stats.saved || trigger !== "schedule" || (await this.subject(subjectId)).drive.waiting)) drive = await this.copyToDrive(subjectId, v);
    } catch (e) {
      const err = asGucError(e);
      error = err.kind;
      // The course page's own sign-in failure was already retried (run). A file that answered with a sign-in page is
      // checked against the home page first: only a password GUC really refuses pauses the checks.
      if (err.kind === "auth" && !(await this.paused()) && !(await this.passwordWorks(credentials))) await this.passwordFailed();
      throw e;
    }
    finally {
      await this.db.query("insert into guc_checks (owner_id, subject_id, trigger, page_changed, requests, bytes, saved, skipped, deduped, uploaded, ms, error) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)",
        [this.owner, subjectId, trigger, !!out.result?.changed, client.requests, stats.bytes, stats.saved, stats.skipped, stats.deduped, drive?.uploaded || 0, Date.now() - started, error ?? drive?.error ?? (stats.failed ? "storage" : null)]);
      await this.db.query("delete from guc_checks where owner_id = $1 and subject_id = $2 and id not in (select id from guc_checks where owner_id = $1 and subject_id = $2 order by id desc limit 200)", [this.owner, subjectId]);
    }
    this.version++;
    if (stats.saved > 10) await this.db.query("analyze file_objects").catch(() => {});
    this.host.log("info", `[guc] check ${trigger}: ${client.requests} requests, ${stats.bytes} bytes, ${stats.saved} saved, ${stats.deduped} deduped, ${Date.now() - started} ms`);
    if (stats.failed) this.host.log("warn", `[guc] check ${trigger}: ${stats.failed} file(s) downloaded but not stored: ${stats.storeError}`);
    if (stats.saved || out.result?.events) { this.host.changed?.(); void this.organizer.poke("check").catch(() => {}); }
    return { ...stats, requests: client.requests, ms: Date.now() - started, trigger, pageChanged: !!out.result?.changed, uploaded: drive?.uploaded || 0, drive };
  }
  /** Copies the subject's saved files Drive doesn't have yet (docs: Drive copy). */
  async copyToDrive(subjectId: string, view?: SubjectView) {
    const v = view || await this.subject(subjectId), d = v.settings.drive;
    return mirror({ db: this.db, owner: this.owner, subjectId, drive: this.host.drive, course: v.course ? `${v.course.code} ${v.course.name}`.trim() : "Subject", folderId: d.folderId || undefined, folderName: d.folderName });
  }
  /** Files saved and news found for linked subjects that the window hasn't shown yet (its Files and Setup chats). */
  inbox(): Promise<InboxItem[]> { return subjects.inbox(this.db, this.owner); }
  ackInbox(keys: string[]) { return subjects.ackInbox(this.db, this.owner, keys); }
  async forgetSubject(subjectId: string) { await subjects.forget(this.db, this.owner, subjectId); await this.reschedule(subjectId); }
  newCourses() { return subjects.newCourses(this.db, this.owner); }
  ackNewCourses(keys: string[]) { return subjects.ackNewCourses(this.db, this.owner, keys); }
  /** Reconciles a subject's pg-boss schedules ("guc.check", key "<subject>/<line>") with its check rules: only lines
   *  that changed are added or removed; none once unlinked or off. */
  private async reschedule(subjectId: string) {
    if (!this.jobs) return { added: 0, removed: 0 };
    const v = await this.subject(subjectId), paused = !!(await this.paused());
    const want = new Map((v.course && !paused ? cronLines(v.settings.check) : []).map((l) => [subjectId + "/" + l.key, l.cron]));
    const have = (await this.jobs.schedules("guc.check")).filter((s) => s.key?.startsWith(subjectId + "/"));
    let added = 0, removed = 0;
    for (const s of have) if (want.get(s.key) !== s.cron) { await this.jobs.unschedule("guc.check", s.key); removed++; }
    for (const [key, cron] of want) if (!have.some((s) => s.key === key && s.cron === cron)) { await this.jobs.schedule("guc.check", cron, { subjectId }, key); added++; }
    return { added, removed };
  }

  /** The main thread's Now card from GUC: today's classes, deadlines in the next 7 days and unread news. Cached until
   *  the data changes (sync, check, marking read) or the Cairo hour turns. */
  async now(t = this.clock()): Promise<GucNow> {
    const c = cairo(t), key = `${this.version}:${c.ymd}:${c.time.slice(0, 2)}`;
    if (this.nowCache?.key === key) return this.nowCache.value;
    const [slots, deadlines, counts, term] = await Promise.all([read.schedule(this.db, this.owner, c.ymd).then((s) => s.slots), read.deadlines(this.db, this.owner, t), read.counts(this.db, this.owner), read.term(this.db, this.owner).catch(() => null)]);
    const value = gucNow({ slots, deadlines, unread: counts.unread, attendance: term?.attendance }, t);
    this.nowCache = { key, value };
    return value;
  }

  /** Where a saved CMS file's bytes are, in whichever store holds them: this PC now; a VPS or Drive store plugs in by
   *  its location. A copy in a store this host can't reach reads as not saved (fetched from CMS instead). */
  private stores(): Partial<Record<"device" | "vps" | "drive", FileStore>> { return { device: this.deviceStore, ...(this.host.fileStores?.() || {}) }; }
  private async savedBytes(materialId: string) {
    const rows = await this.db.query<{ location: "device" | "vps" | "drive"; path: string }>("select location, path from file_objects where owner_id = $1 and file_id = $2", [this.owner, "guc:" + materialId]);
    for (const r of rows) {
      const store = this.stores()[r.location];
      if (store && await store.has(r.path)) return store.read(r.path);
    }
    return undefined;
  }
  /** A CMS file's text for the AI (guc.read), whether or not it is saved: the saved copy, else the bytes fetched now
   *  into memory only (never written, never recorded as saved), extracted, then dropped. The text stays in a small
   *  LRU for TEXT_TTL_MS, so reading on costs no second download. */
  /** CMS excerpts for a source check (core/guc/source-check.ts): the course of the chat's linked subject, else the one
   *  course whose files and announcements match the answer best; its matching announcements and Coming up items; and the
   *  best-matching pages of at most CMS_FILES of its files, saved copies first. Never more files than that, so one
   *  check costs at most two downloads. "" when nothing on the CMS matches. */
  async sourceExcerpts(answer: string, subjectId?: string): Promise<string> {
    const t = termsOf(answer);
    if (!t.words.length && !t.numbered.length) return "";
    const courses = await this.db.query<{ course_key: string; code: string; name: string }>("select course_key, code, name from guc_courses where owner_id = $1 and active", [this.owner]);
    const materials = await this.db.query<{ material_id: string; course_key: string; week: string; title: string; kind: string; url: string; stored: boolean }>(`select m.material_id, m.course_key, m.week, m.title, m.kind, m.url,
        exists (select 1 from file_objects f where f.owner_id = m.owner_id and f.file_id = 'guc:' || m.material_id) as stored
      from guc_materials m where m.owner_id = $1`, [this.owner]);
    const notes = await this.db.query<{ course_key: string; week: string | null; body: string }>("select course_key, week, body from guc_announcements where owner_id = $1 order by first_seen desc limit 400", [this.owner]);
    const linked = subjectId ? (await this.links()).find((l) => l.subjectId === subjectId)?.courseKey : undefined;
    let courseKey = linked;
    if (!courseKey) {
      // No linked subject (the main thread, a project): the active course the answer matches most.
      const pool = courses.map((c) => ({ c, s: score(c.code + " " + c.name, t) * 3 + materials.filter((m) => m.course_key === c.course_key).reduce((n, m) => n + score(m.title + " " + m.week, t), 0) + notes.filter((a) => a.course_key === c.course_key).reduce((n, a) => n + Math.min(score(a.body, t), 6), 0) }));
      courseKey = pool.sort((a, b) => b.s - a.s).find((p) => p.s > 0)?.c.course_key;
    }
    if (!courseKey) return "";
    const course = courses.find((c) => c.course_key === courseKey), code = course?.code || "CMS";
    const out: string[] = [];
    let left = CMS_BUDGET;
    const add = (s: string) => { if (s && s.length <= left) { out.push(s); left -= s.length; } };
    for (const a of best(notes.filter((n) => n.course_key === courseKey), (n) => n.body, t, 5, 2)) add(`[CMS announcement · ${code}${a.week ? " · " + a.week : ""}]\n${clipText(a.body, 900)}`);
    const due = (await read.deadlines(this.db, this.owner, this.clock())).filter((d) => d.courseKey === courseKey);
    const dueLines = best(due, (d) => [d.title, d.kind, d.covers, d.note, d.place].filter(Boolean).join(" "), t, 6).map((d) => `- ${d.title} · ${d.due}${d.place ? " · " + d.place : ""}${d.covers ? " · covers " + d.covers : ""}${d.note ? " · " + d.note : ""}`);
    if (dueLines.length) add(`[CMS Coming up · ${code}]\n${dueLines.join("\n")}`);
    // Files by title only; saved copies (no download) win ties.
    const files = materials.filter((m) => m.course_key === courseKey).map((m) => ({ m, s: score(m.title + " " + m.week + " " + m.kind, t) + (m.stored ? 0.5 : 0) })).filter((r) => r.s >= 1.5).sort((a, b) => b.s - a.s).slice(0, CMS_FILES);
    for (const { m } of files) {
      const text = await Promise.race([this.fileText(m.material_id), new Promise<null>((r) => setTimeout(() => r(null), 25_000))]).catch(() => null);
      if (!text) continue;
      const body = bestParts(text.parts, t, Math.min(6_000, left - 200), text.unit);
      if (body) add(`[CMS file · ${code} · ${text.name} · ${m.week}]\n${body}`);
    }
    return out.join("\n\n");
  }

  async fileText(materialId: string): Promise<FileText & { stored: boolean; cached: boolean }> {
    const [m] = await this.db.query<{ title: string; url: string; stored: boolean }>("select title, url, exists (select 1 from file_objects f where f.owner_id = $1 and f.file_id = 'guc:' || $2 and f.location <> 'cms') as stored from guc_materials where owner_id = $1 and material_id = $2", [this.owner, materialId]);
    if (!m?.url) throw new GucError("unavailable", "no such file", "This file is no longer on the CMS.");
    const key = materialId + "\n" + m.url, hit = this.texts.get(key);
    if (hit) return { ...hit, stored: m.stored, cached: true };
    let job = this.reading.get(key);
    if (!job) {
      job = (async () => {
        const { name, type } = materialFile(m.url, m.title);
        let bytes = await this.savedBytes(materialId);
        const stored = !!bytes;
        if (!bytes) {
          // The viewer's temp copy when it has one, else straight from CMS into memory.
          const viewing = this.temp.get(materialId);
          const temp = viewing && await viewing.then((f) => readFile(f.path), () => undefined);
          if (temp) bytes = new Uint8Array(temp);
          else {
            bytes = (await this.withReader((reader) => fetchFile(reader, m.url))).bytes;
          }
        }
        const text = await extractText(bytes, name, type);
        this.texts.set(key, text);
        return { ...text, stored };
      })().finally(() => this.reading.delete(key));
      this.reading.set(key, job);
    }
    return { ...(await job), cached: false };
  }

  private tempDir() { return this.host.paths.temp || join(tmpdir(), "clem-guc", this.owner); }
  /** A CMS file to view: the saved copy when there is one, else fetched now into a temp folder (once per file per session).
   *  What save rules keep is saved by checks (desktop/engine/check.ts); anything else is only ever a temp copy. */
  async file(materialId: string): Promise<HubFile & { path: string }> {
    const [m] = await this.db.query<{ title: string; url: string }>("select title, url from guc_materials where owner_id = $1 and material_id = $2", [this.owner, materialId]);
    if (!m?.url) throw new GucError("unavailable", "no such file", "This file is no longer on the CMS.");
    const { name, type } = materialFile(m.url, m.title);
    const [saved] = await this.db.query<{ path: string; size: string; location: "device" | "vps" | "drive" }>("select path, size, location from file_objects where owner_id = $1 and file_id = $2", [this.owner, "guc:" + materialId]);
    if (saved?.location === "device" && await stat(saved.path).then(() => true, () => false)) return { id: materialId, name, type, size: Number(saved.size), stored: true, path: saved.path };
    // Fetched once per file per session (a hover warms it, the click then waits on the same fetch), and the temp copy
    // is reused while it is still on disk.
    const held = this.temp.get(materialId);
    if (held) {
      const ready = await held.then((f) => stat(f.path).then(() => f, () => null), () => null);
      if (ready) return ready;
      if (this.temp.get(materialId) === held) this.temp.delete(materialId);
    }
    let job = this.temp.get(materialId);
    if (!job) {
      job = (async () => {
        const path = join(this.tempDir(), materialId.replace(/[^\w-]/g, "_") + extname(name));
        // Saved on the VPS: its checked bytes into this session's temp folder (the viewer reads a path).
        const elsewhere = saved && saved.location !== "device" && this.stores()[saved.location];
        const kept = elsewhere ? await elsewhere.read(saved.path).catch(() => null) : null;
        if (kept) {
          await mkdir(this.tempDir(), { recursive: true });
          await writeFile(path, kept);
          return { id: materialId, name, type, size: kept.length, stored: true, path };
        }
        const file = await this.withViewer((viewer) => fetchFile(viewer, m.url));
        await mkdir(this.tempDir(), { recursive: true });
        await writeFile(path, file.bytes);
        return { id: materialId, name, type: type === "application/octet-stream" && file.type ? file.type : type, size: file.bytes.length, stored: false, path };
      })();
      this.temp.set(materialId, job);
      const mine = job;
      mine.catch(() => { if (this.temp.get(materialId) === mine) this.temp.delete(materialId); });
    }
    return job;
  }
  /** The CMS course page with this material's card in view (CMS videos are encrypted, so they play only there). */
  async cmsPage(materialId: string): Promise<string> {
    const [m] = await this.db.query<{ course_key: string }>("select course_key from guc_materials where owner_id = $1 and material_id = $2", [this.owner, materialId]);
    const [id, sid] = (m?.course_key || "").split(":").map(Number);
    return id && sid ? `${urls.course(id, sid)}#content${encodeURIComponent(materialId)}` : urls.home;
  }
  /** The Dacast content id of a CMS video, read now from its course page with Clem's own GUC login. The desktop turns it
   *  into a stream itself (desktop/cms-video.ts): Dacast's stream links are asked for from the PC that plays them. */
  async cmsVideo(materialId: string): Promise<{ contentId: string }> {
    const [m] = await this.db.query<{ course_key: string }>("select course_key from guc_materials where owner_id = $1 and material_id = $2", [this.owner, materialId]);
    const [id, sid] = (m?.course_key || "").split(":").map(Number);
    if (!id || !sid) throw new GucError("unavailable", "no such video", "This video is no longer on the CMS.");
    const page = await this.withViewer((viewer) => viewer.page(urls.course(id, sid)));
    const contentId = page.body ? cmsVodId(page.body, materialId) : undefined;
    if (!contentId) throw new GucError("unavailable", "no vod button", "This video has no player on the CMS.");
    return { contentId };
  }
  /** A CMS file's bytes as base64 (the desktop reads a worker's files this way through the tunnel). */
  async fileBytes(materialId: string) {
    const { path, ...f } = await this.file(materialId);
    return { ...f, data: (await readFile(path)).toString("base64") };
  }
  /** Copies fetched from the CMS to view or send (never saved) are removed once older than `maxAge`: a long-running
   *  worker would otherwise keep every file it ever sent to Telegram (docs/GUC-VPS-ENGINE.md "Cleaning up the VPS"). */
  async pruneTemp(maxAge = 60 * 60_000) {
    const dir = this.tempDir(), now = Date.now();
    const names = await readdir(dir).catch(() => [] as string[]);
    let bytes = 0;
    for (const name of names) {
      const path = join(dir, name), st = await stat(path).catch(() => null);
      if (!st?.isFile() || now - st.mtimeMs < maxAge) continue;
      await rm(path, { force: true }).catch(() => {});
      bytes += st.size;
      for (const [id, job] of this.temp) void job.then((f) => { if (f.path === path) this.temp.delete(id); }, () => {});
    }
    return bytes;
  }
  private async dropTemp() { this.temp.clear(); this.texts.clear(); this.reader = undefined; this.viewer = undefined; await rm(this.tempDir(), { recursive: true, force: true }).catch(() => {}); }

  /** Forgets the password and every GUC row of this owner. */
  async disconnect() {
    await Promise.allSettled([this.running, this.light]);
    await this.dropTemp();
    this.version++;
    await this.host.secrets.delete(this.key());
    await this.jobs?.unschedule("guc.sync").catch(() => {});
    for (const s of await this.jobs?.schedules("guc.check").catch(() => []) || []) await this.jobs?.unschedule("guc.check", s.key).catch(() => {});
    await this.db.tx(async (t) => {
      for (const table of GUC_TABLES) await t.query(`delete from ${table} where owner_id = $1`, [this.owner]);
      await t.query("delete from notifications_sent where owner_id = $1 and event_key like 'guc-%'", [this.owner]);
      // The organizer's copy of the timetable goes too, so a reconnect is a quiet baseline: a class that moved while
      // GUC was disconnected is not told as news on the first sweep after it.
      await t.query("update organizer_sweeps set slots = null where owner_id = $1 and kind = '_state'", [this.owner]);
    });
    return this.status();
  }

  async close() {
    this.closing = true;
    // A runner switch under way finishes first, so nothing it starts outlives the close.
    await this.switching.catch(() => {});
    for (const t of this.startTimers) clearTimeout(t);
    if (this.snapshots) clearInterval(this.snapshots);
    if (this.firstSnapshot) clearTimeout(this.firstSnapshot);
    if (this.rechecking) clearInterval(this.rechecking);
    await this.catchUp;
    await this.evals.stop();
    await this.organizer.close()?.catch(() => {});
    await this.telegram.stop();
    for (const { timer } of this.settling.values()) clearTimeout(timer);
    this.settling.clear();
    await Promise.allSettled([this.evals.busy, this.running, this.light, ...this.checks.values()]);
    await this.jobs?.stop().catch(() => {});
    await this.dropTemp();
    await this.snapshotting;
    // A crashed PGlite only lets go of its files (Backend.close); there's nothing left to flush.
    await this.backend.close();
  }
}
