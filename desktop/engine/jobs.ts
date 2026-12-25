// Background jobs: pg-boss on the engine's own PGlite (proven in step 1; see docs/GUC-VPS-ENGINE.md → Jobs).
// Jobs, retries and schedules live in the owner's database, so they survive a restart.
import type { PGlite } from "@electric-sql/pglite";
import { PgBoss, fromPglite } from "pg-boss";
import type { Backend } from "./db.ts";

export const TIMEZONE = "Africa/Cairo";
/** How often each queue is looked at for work. Everything that makes a job ready also wakes its queue at once (Postgres
 *  tells when one is added, a timer when one's time comes), so this is only for a wake-up that got lost. */
const POLL_S = 60;
/** The longest a timer waits before it looks again (a machine that slept, a clock that moved). */
const TIMER_MS = 3600_000;
/** pg-boss's own queue, between a schedule's minute and its job. */
const SEND_IT = "__pgboss__send-it";
/** `flowIntervalSeconds`: job flows are not used here; their check ran, and wrote, every 5 seconds. */
const OPTIONS = { schema: "pgboss", supervise: true, useListenNotify: true, flowIntervalSeconds: 3600 } as const;
export type JobHandler = (data: any) => Promise<void>;

export class Jobs {
  private boss: PgBoss;
  private log: (message: string) => void;
  private db?: Backend["db"]; private pg?: PGlite;
  private workers = new Map<string, string>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private stopped = false;
  /** On the desktop's PGlite, or on Postgres (the worker) by connection string. */
  constructor(pg: PGlite | Backend, log: (message: string) => void = () => {}) {
    this.log = log;
    const b = pg as Backend;
    this.boss = b.connectionString ? new PgBoss({ connectionString: b.connectionString, ...OPTIONS })
      : new PgBoss({ db: fromPglite(b.pglite || (pg as PGlite)), backend: "pglite", ...OPTIONS });
    this.db = b.connectionString ? b.db : undefined; this.pg = b.connectionString ? undefined : b.pglite || (pg as PGlite);
    this.boss.on("error", (e: Error) => this.log("[jobs] " + e.message));
  }
  async start() {
    await this.boss.start();
    // Its worker looks every 5 seconds otherwise, all day, for a job that comes every other minute.
    await this.boss.updateQueue(SEND_IT, { notify: true }).catch((e: Error) => this.log("[jobs] " + e.message));
  }
  stop() { this.stopped = true; for (const t of this.timers.values()) clearTimeout(t); this.timers.clear(); return this.boss.stop({ graceful: true, timeout: 5000, close: false }); }
  /** A queue whose failed jobs retry up to `retries` times, with exponential backoff from `delay` seconds. `policy`
   *  "short": at most one job waits in it per singleton key, so sending again while one waits adds nothing (pg-boss
   *  ignores `singletonKey` on a standard queue: every send was another job). */
  async queue(name: string, handler: JobHandler, o: { retries?: number; delay?: number; poll?: number; policy?: "standard" | "short" } = {}) {
    const options = { retryLimit: o.retries ?? 3, retryDelay: o.delay ?? 60, retryBackoff: true, notify: true };
    await this.boss.createQueue(name, { ...options, ...(o.policy ? { policy: o.policy } : {}) });
    // A queue from an earlier version keeps its settings when it is "created" again.
    await this.boss.updateQueue(name, { notify: true });
    const poll = o.poll ?? 15;
    this.workers.set(name, await this.boss.work(name, { pollingIntervalSeconds: poll, notifyPollingIntervalSeconds: Math.max(poll, o.poll ? poll : POLL_S) }, async ([job]) => {
      try { await handler(job.data); }
      // Its retry has a time of its own, written once this returns.
      catch (e) { const t = setTimeout(() => void this.arm(name), 1000); t.unref?.(); throw e; }
      // Another job may have been waiting behind this one: looked for at once, not at the next poll.
      finally { this.boss.notifyWorker(this.workers.get(name) || ""); }
    }));
    await this.arm(name);
  }
  async send(name: string, data: object = {}, o: { singletonKey?: string; startAfter?: number } = {}) {
    const id = await this.boss.send(name, data, o);
    if (o.startAfter) await this.arm(name);
    return id;
  }
  /** Wakes a queue when the next job waiting for its time is due (a job set for later, a retry). */
  private async arm(name: string) {
    if (this.stopped) return;
    const sql = "select (extract(epoch from min(start_after) - now()) * 1000)::float8 as ms from pgboss.job where name = $1 and state in ('created', 'retry') and start_after > now()";
    const ms = await (this.db ? this.db.query<{ ms: number | null }>(sql, [name]) : this.pg!.query<{ ms: number | null }>(sql, [name]).then((r) => r.rows)).then((r) => r[0]?.ms ?? null, (e: Error) => { this.log("[jobs] " + e.message); return null; });
    clearTimeout(this.timers.get(name)); this.timers.delete(name);
    if (ms === null || this.stopped) return;
    const t = setTimeout(() => { if (ms <= TIMER_MS) this.boss.notifyWorker(this.workers.get(name) || ""); void this.arm(name); }, Math.min(TIMER_MS, Math.ceil(ms) + 20));
    t.unref?.(); this.timers.set(name, t);
  }
  /** `key` keeps several schedules on one queue (a subject's checks: "guc.check", "<subject>/1015"). */
  schedule(name: string, cron: string, data: object = {}, key?: string) { return this.boss.schedule(name, cron, data, { tz: TIMEZONE, ...(key ? { key } : {}) }); }
  unschedule(name: string, key?: string) { return this.boss.unschedule(name, key); }
  job(name: string, id: string) { return this.boss.getJobById(name, id); }
  schedules(name?: string) { return this.boss.getSchedules(name); }
}
