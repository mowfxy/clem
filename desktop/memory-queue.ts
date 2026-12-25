// Messages waiting to be learned from (desktop/memory-learn.ts). Each is on disk before the AI is asked, and leaves only
// once memory holds what it taught, so a failed call, a quit or a crash never loses one and none is learned twice. They
// are taken in the order they were said: a later message may correct an earlier one.
import { UsageBlocked } from "../core/usage-guard.ts";
import type { LearnJob } from "./memory-learn.ts";

const MINUTE = 60_000;
/** How long to wait after the first, second, … failure; the last one repeats. */
const WAITS = [MINUTE, 5 * MINUTE, 20 * MINUTE, 60 * MINUTE, 3 * 60 * MINUTE, 6 * 60 * MINUTE];
/** A message that failed this often while the one after it was learned fails because of itself: it is let go. */
const HOPELESS = 5;
/** Nothing waits longer than this. */
export const LEARN_DAYS = 14;
/** A new message means the person's AI has just answered, so a waiting one is tried at once, but not more often than this. */
const SOON = 30_000;
const LIMIT = 400;

export type LearnQueueDeps = {
  read(owner: string): Promise<LearnJob[]>;
  write(owner: string, jobs: LearnJob[]): Promise<unknown>;
  /** Asks the AI. Throws when the call failed or its answer cannot be used; nothing when memory has this message already. */
  ask(owner: string, job: LearnJob): Promise<string | undefined>;
  /** Puts the answer into memory and gives the notes (their hashes) this message added. `waiting`: what is still on the list. */
  apply(owner: string, job: LearnJob, raw: string | undefined, waiting: string[]): Promise<string[]>;
  log?(m: string): void;
  now?(): number;
  /** Wakes the queue later; returns how to cancel that. */
  later?(run: () => void, ms: number): () => void;
};

export class LearnQueue {
  private d: LearnQueueDeps;
  private locks = new Map<string, Promise<unknown>>();
  private running = new Map<string, Promise<void>>();
  private woken = new Map<string, () => void>();
  private again = new Set<string>();
  private stopped = false;
  constructor(d: LearnQueueDeps) { this.d = d; }
  private now() { return (this.d.now || Date.now)(); }
  /** One change to an owner's list at a time. */
  private edit<T>(owner: string, change: (jobs: LearnJob[]) => { jobs: LearnJob[]; result: T }): Promise<T> {
    const next = (this.locks.get(owner) || Promise.resolve()).catch(() => {}).then(async () => {
      const before = await this.d.read(owner), { jobs, result } = change(before);
      if (jobs !== before) await this.d.write(owner, jobs);
      return result;
    });
    this.locks.set(owner, next.catch(() => {}));
    return next;
  }
  list(owner: string) { return this.edit(owner, (jobs) => ({ jobs, result: jobs })); }
  /** Puts a message on the list (once per id) and starts on it. Resolves when it is safely on disk. */
  async add(owner: string, ...fresh: LearnJob[]) {
    const now = this.now();
    await this.edit(owner, (jobs) => {
      const add = fresh.filter((f) => !jobs.some((j) => j.id === f.id));
      if (!add.length) return { jobs, result: 0 };
      const tried = jobs.map((j) => (j.next > now && j.tries && now - lastTry(j) > SOON ? { ...j, next: now } : j));
      return { jobs: [...tried, ...add].slice(-LIMIT), result: add.length };
    });
    if (this.running.has(owner)) this.again.add(owner);
    void this.run(owner);
  }
  /** Messages whose chat or space is gone, or all of them when memory is turned off. */
  drop(owner: string, gone: (job: LearnJob) => boolean) {
    return this.edit(owner, (jobs) => { const kept = jobs.filter((j) => !gone(j)); return { jobs: kept.length === jobs.length ? jobs : kept, result: jobs.length - kept.length }; });
  }
  /** The person asked to forget these words: an older message still waiting never brings them back. */
  forget(owner: string, words: string[]) {
    return this.edit(owner, (jobs) => (words.length && jobs.length ? { jobs: jobs.map((j) => ({ ...j, forgot: [...new Set([...(j.forgot || []), ...words])].slice(-60) })), result: undefined } : { jobs, result: undefined }));
  }
  /** Works through the list until it is empty or the first message has to wait. */
  run(owner: string): Promise<void> {
    const going = this.running.get(owner);
    if (going) return going;
    this.woken.get(owner)?.();
    this.woken.delete(owner);
    const job = this.work(owner).catch((e) => this.d.log?.("[memory] learning: " + (e as Error).message)).finally(() => {
      this.running.delete(owner);
      // One added in the moment between its last look and now.
      if (this.again.delete(owner) && !this.stopped) void this.run(owner);
    });
    this.running.set(owner, job);
    return job;
  }
  stop() { this.stopped = true; for (const cancel of this.woken.values()) cancel(); this.woken.clear(); }
  private async work(owner: string): Promise<void> {
    for (;;) {
      if (this.stopped) return;
      const now = this.now();
      const jobs = await this.edit(owner, (all) => { const live = all.filter((j) => now - j.at < LEARN_DAYS * 86_400_000); return { jobs: live.length === all.length ? all : live, result: live }; });
      const first = jobs[0];
      if (!first) return;
      if (first.next > now) {
        this.wake(owner, first.next - now);
        return;
      }
      if (await this.one(owner, first)) continue;
      // The first failed again. When the next one is learned, the AI is fine and the first is what it cannot answer.
      const second = jobs[1];
      if (second && first.tries + 1 >= HOPELESS && await this.one(owner, second)) {
        this.d.log?.(`[memory] a message was let go after ${first.tries + 1} failed tries`);
        await this.drop(owner, (j) => j.id === first.id);
      }
    }
  }
  private wake(owner: string, ms: number) {
    this.woken.get(owner)?.();
    const later = this.d.later || ((run, wait) => { const t = setTimeout(run, wait); (t as { unref?: () => void }).unref?.(); return () => clearTimeout(t); });
    this.woken.set(owner, later(() => void this.run(owner), Math.min(ms, 6 * 60 * MINUTE)));
  }
  private async one(owner: string, job: LearnJob) {
    try {
      const raw = await this.d.ask(owner, job);
      // Its chat may have been deleted, or something in it forgotten, while the AI was reading.
      const jobs = await this.list(owner), latest = jobs.find((j) => j.id === job.id);
      const notes = latest ? await this.d.apply(owner, latest, raw, jobs.map((j) => j.id)) : [];
      // The messages after this one were said knowing it, so they may correct what it taught.
      await this.edit(owner, (all) => ({ jobs: all.filter((j) => j.id !== job.id).map((j) => (notes.length ? { ...j, known: [...new Set([...j.known, ...notes])] } : j)), result: undefined }));
      return true;
    } catch (error) {
      const now = this.now(), wait = WAITS[Math.min(job.tries, WAITS.length - 1)];
      const next = error instanceof UsageBlocked ? Math.max(now + MINUTE, error.retryAt) : now + wait;
      this.d.log?.(`[memory] learning failed, tried again later: ${(error as Error).message}`);
      await this.edit(owner, (jobs) => ({ jobs: jobs.map((j) => (j.id === job.id ? { ...j, tries: j.tries + (error instanceof UsageBlocked ? 0 : 1), next } : j)), result: undefined }));
      return false;
    }
  }
}
/** When a waiting message was last tried, from how long it was told to wait. */
const lastTry = (j: LearnJob) => j.next - WAITS[Math.min(Math.max(j.tries - 1, 0), WAITS.length - 1)];
