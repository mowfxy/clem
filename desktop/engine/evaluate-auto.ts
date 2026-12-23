// Final grades and evaluations (owner, 2026-12-23): GUC opens a subject's evaluation when its final grade is out, one
// subject at a time, and holds the transcript until it is in. Clem looks for newly opened ones, asks the person how to
// fill them (or uses the choice they made for all of them), sends them, and reads the transcript for the grade. What is
// to be sent waits in the database (migrations/042_evaluations.sql) until GUC itself says it has it: GUC often answers
// with errors when grades come out, so every step waits and tries again, on the PC and on the VPS alike.
import { evalKey, rateAll, type EvalAnswers, type EvalChoice, type EvalFill, type EvalForm, type EvalHow, type EvalItem, type EvalKind, type EvalList } from "../../core/guc/evaluate.ts";
import { matchCourse } from "../../core/guc/match.ts";
import { cairo } from "../../core/guc/hub.ts";
import type { Db } from "./db.ts";
import { asGucError, GucError } from "./errors.ts";

export type EvalRow = EvalItem & { state: "unread" | "open" | "queued" | "sent"; how?: EvalHow; fill?: EvalFill; tries: number; next?: number; error?: string; tell: boolean; stuck: boolean; told?: number; sent?: number; graded?: number };
export type EvalDeps = {
  db: Db; owner: string; clock: () => number; sleep: (ms: number) => Promise<void>; log: (m: string) => void;
  list(): Promise<EvalList>;
  read(kind: EvalKind, id: string): Promise<EvalForm>;
  send(kind: EvalKind, id: string, answers: EvalAnswers, remark?: string): Promise<"sent" | "already">;
  /** The AI's answers from what the person said. */
  draft(forms: EvalForm[], say: string): Promise<Record<string, EvalFill>>;
  /** What they chose for every evaluation that opens. */
  choice(): Promise<EvalChoice | undefined>;
  /** The transcript read again now; false while GUC keeps it closed. */
  transcript(): Promise<boolean>;
  /** A course's final grade, once the transcript has it. `told`: it is news of its own already. */
  grade(name: string): Promise<{ mark: string; told: boolean } | undefined>;
  /** Written by the main thread's AI, in the app and on Telegram; null when no AI answered. */
  voice(key: string, brief: string, draft: string): Promise<number | null>;
};

/** Minutes between looks for newly opened ones; four times that at night, as GUC's other pages. */
export const LOOK_MIN = 15;
/** The wait before each new try of one GUC wouldn't take, in seconds, the last one from then on. */
export const RETRY_S = [10, 20, 40, 60, 120, 300, 600, 1200, 1800];
/** Tries after which the person is told, once, that GUC keeps refusing. Clem goes on trying. */
const STUCK = 9;
/** One sent this long ago is asked about anew, quietly: the same person can be there to evaluate again next term. */
const TERM_MS = 30 * 864e5, GRADE_MS = 21 * 864e5;
/** Staff opened per look: the first one of a term lists everyone. */
const STAFF_A_LOOK = 8;
const names = (rows: { name: string }[]) => rows.map((r) => r.name).join(", ");
const howText = (h: EvalHow) => (h.rating ? `"${h.rating}" on every statement` : `what they said: ${JSON.stringify(h.say)}`);

export class Evaluations {
  private d: EvalDeps;
  private looked = 0; private asked = 0;
  private looking?: Promise<void>; private draining?: Promise<void>; private ticking?: Promise<void>;
  private stopped = false; private wake = () => {};
  constructor(d: EvalDeps) { this.d = d; }
  /** The engine is closing, or another one takes over: what is being sent ends, and nothing new is started. */
  async stop() { this.stopped = true; this.wake(); await Promise.allSettled([this.looking, this.draining]); }
  /** This engine runs the jobs again. */
  start() { this.stopped = false; }
  /** The tick under way, for a closing engine to wait for before its database closes. */
  get busy() { return this.ticking; }

  async rows(): Promise<EvalRow[]> {
    const ms = (v: unknown) => (v ? new Date(v as string).getTime() : undefined);
    return (await this.d.db.query<Record<string, any>>("select * from guc_evaluations where owner_id = $1 order by kind, name, item_key", [this.d.owner])).map((r) => ({
      kind: r.kind, id: r.item_id, name: r.name, state: r.state, tries: r.tries, tell: r.tell, stuck: r.stuck_told,
      ...(r.how ? { how: r.how } : {}), ...(r.fill ? { fill: r.fill } : {}), ...(r.error ? { error: r.error } : {}), next: ms(r.next_at), told: ms(r.told_at), sent: ms(r.sent_at), graded: ms(r.graded_at) }));
  }
  private async set(key: string, p: Partial<{ state: EvalRow["state"]; how: EvalHow | null; fill: EvalFill | null; tries: number; next_at: Date | null; error: string | null; tell: boolean; stuck_told: boolean; told_at: Date; sent_at: Date; graded_at: Date }>) {
    const cols = Object.keys(p);
    await this.d.db.query(`update guc_evaluations set ${cols.map((c, i) => `${c} = $${i + 4}`).join(", ")}, updated_at = $3 where owner_id = $1 and item_key = $2`, [this.d.owner, key, new Date(this.d.clock()), ...Object.values(p)]);
  }
  /** GUC has it. `ours`: sent from Clem, so its grade is looked for. */
  async markSent(item: EvalItem, ours: boolean) {
    const now = new Date(this.d.clock());
    await this.d.db.query(`insert into guc_evaluations as e (owner_id, item_key, kind, item_id, name, state, sent_at, updated_at) values ($1, $2, $3, $4, $5, 'sent', $6, $7)
      on conflict (owner_id, item_key) do update set state = 'sent', sent_at = coalesce(e.sent_at, excluded.sent_at), error = null, next_at = null, fill = null, updated_at = excluded.updated_at`,
      [this.d.owner, evalKey(item), item.kind, item.id, item.name, ours ? now : null, now]);
    if (ours && item.kind === "course") this.asked = 0;
  }

  /** What GUC lists now, each new or unopened one opened to see whether it is out. A page or an item GUC doesn't answer
   *  for is asked again at the next look; nothing is taken for open before GUC shows its questions. */
  look(all = false): Promise<void> {
    this.looking ||= this.lookNow(all).finally(() => { this.looking = undefined; });
    return this.looking;
  }
  private async lookNow(all: boolean) {
    const { db, owner, clock } = this.d;
    await db.query("delete from guc_evaluations where owner_id = $1 and state = 'sent' and updated_at < $2", [owner, new Date(clock() - TERM_MS)]);
    // Set first: a sign-in GUC refuses is not tried at every pulse.
    this.looked = clock();
    const list = await this.d.list();
    // A page that didn't answer: again in a few minutes, not at the next look's time.
    if (list.missed.length === 2) this.looked = clock() - (LOOK_MIN - 4) * 60_000;
    const have = new Map((await this.rows()).map((r) => [evalKey(r), r]));
    for (const item of list.items) if (!have.has(evalKey(item))) await db.query("insert into guc_evaluations (owner_id, item_key, kind, item_id, name, updated_at) values ($1, $2, $3, $4, $5, $6) on conflict do nothing", [owner, evalKey(item), item.kind, item.id, item.name, new Date(clock())]);
    let staff = 0;
    for (const item of list.items) {
      if (this.stopped) return;
      const key = evalKey(item), state = have.get(key)?.state || "unread";
      // Asked for by the person: a course still open here may have been filled in on GUC's own page since.
      if (state !== "unread" && !(all && state === "open" && item.kind === "course")) continue;
      if (item.kind === "staff" && !all && ++staff > STAFF_A_LOOK) continue;
      // Only one nobody asked to send meanwhile: what is queued stays queued.
      try { const f = await this.d.read(item.kind, item.id); if (f.done) await this.markSent(item, false); else await db.query("update guc_evaluations set state = 'open', error = null, updated_at = $3 where owner_id = $1 and item_key = $2 and state = 'unread'", [owner, key, new Date(clock())]); }
      catch (e) { const g = asGucError(e); if (g.kind === "auth") throw g; await this.set(key, { error: g.message }); }
    }
  }

  /** Puts these in the queue, to be filled `how`. */
  private async queue(rows: EvalRow[], how: EvalHow, tell: boolean) {
    for (const r of rows) await this.set(evalKey(r), { state: "queued", how, fill: null, tries: 0, next_at: new Date(this.d.clock()), error: null, tell, stuck_told: false });
    this.wake();
  }
  /** Sends what is queued, courses first, one at a time. One GUC wouldn't take waits longer each time; three in a row
   *  is GUC itself, so everything waits. Ends when nothing is due within a minute; the next tick goes on. */
  drain(): Promise<void> {
    this.draining ||= this.drainNow().finally(() => { this.draining = undefined; });
    return this.draining;
  }
  private async drainNow() {
    const { clock, sleep } = this.d;
    let failed = 0;
    for (let waits = 0; !this.stopped && waits < 12;) {
      const queued = (await this.rows()).filter((r) => r.state === "queued"), due = queued.filter((r) => (r.next || 0) <= clock());
      if (!due.length) {
        const wait = Math.min(...queued.map((r) => r.next || 0)) - clock();
        if (!queued.length || wait > 60_000) return;
        waits++; await Promise.race([sleep(wait), new Promise<void>((r) => { this.wake = r; })]); continue;
      }
      const row = due.find((r) => r.fill || r.how?.rating) || due[0];
      try {
        if (!row.how) { await this.set(evalKey(row), { state: "open" }); continue; }
        if (!row.how.rating && !row.fill) { await this.draft(due.filter((r) => !r.fill && r.how?.say === row.how!.say), row.how.say || ""); continue; }
        // GUC's page is read first: one already in is never posted again (evaluate.ts), however its answer was lost.
        const form = row.how.rating ? await this.d.read(row.kind, row.id) : undefined;
        if (!form?.done) {
          const answers = form ? rateAll(form, row.how.rating!) : row.fill!.answers;
          if (!answers) { await this.set(evalKey(row), { state: "open", tell: false, error: `GUC's page doesn't offer "${row.how.rating}" for this one.` }); continue; }
          await this.d.send(row.kind, row.id, answers, row.fill?.remark);
        }
        await this.markSent(row, true);
        failed = 0;
      } catch (e) {
        const g = asGucError(e);
        await this.failed([row], g);
        if (g.kind === "auth") return;
        if (++failed >= 3) {
          failed = 0;
          await this.d.db.query("update guc_evaluations set next_at = greatest(next_at, $2) where owner_id = $1 and state = 'queued'", [this.d.owner, new Date(clock() + 30_000)]);
        }
      }
    }
  }
  private async failed(rows: EvalRow[], g: GucError) {
    for (const r of rows) {
      // Gone from GUC's list is no reason to go on. A refused password isn't this one's trouble.
      if (g.detail === "no such evaluation" && r.tries >= 3) { await this.set(evalKey(r), { state: "unread", how: null, tell: false, error: g.message }); continue; }
      const tries = r.tries + (g.kind === "auth" ? 0 : 1);
      await this.set(evalKey(r), { tries, error: g.message, next_at: new Date(this.d.clock() + (g.kind === "auth" ? 1800 : RETRY_S[Math.min(tries, RETRY_S.length) - 1]) * 1000), ...(g.detail === "unanswered" ? { fill: null } : {}) });
    }
  }
  /** The AI's answers for these, from one ask. */
  private async draft(rows: EvalRow[], say: string) {
    const forms: EvalForm[] = [], ready: EvalRow[] = [];
    for (const r of rows) {
      try { const f = await this.d.read(r.kind, r.id); if (f.done) await this.markSent(r, true); else { forms.push(f); ready.push(r); } }
      catch (e) { await this.failed([r], asGucError(e)); }
    }
    if (!forms.length) return;
    let got: Record<string, EvalFill> = {}, why = "The AI's answers couldn't be read.";
    try { got = await this.d.draft(forms, say); } catch (e) { why = (e as Error).message || why; }
    for (const [i, r] of ready.entries()) {
      const fill = got[evalKey(r)];
      if (fill && forms[i].questions.every((q) => fill.answers[q.name] !== undefined)) await this.set(evalKey(r), { fill });
      else await this.failed([r], new GucError("unavailable", "no answers", why));
    }
  }

  /** Runs every 2 minutes with the GUC pulse: looks when it is time, sends what waits, asks or tells the person, and
   *  reads the transcript while a grade is awaited. */
  tick(): Promise<void> {
    this.ticking ||= this.tickNow().finally(() => { this.ticking = undefined; });
    return this.ticking;
  }
  private async tickNow() {
    const { clock } = this.d, hour = Number(cairo(clock()).time.slice(0, 2)), night = hour >= 1 && hour < 7 ? 4 : 1;
    if (clock() - this.looked >= LOOK_MIN * night * 60_000 - 20_000) await this.look().catch((e) => { if (asGucError(e).kind === "auth") throw e; this.d.log("[guc] evaluations: " + asGucError(e).kind); });
    if (this.stopped) return;
    const choice = await this.d.choice();
    if (choice) {
      const fresh = (await this.rows()).filter((r) => r.state === "open" && !r.told && !r.how && (!choice.only || choice.only === r.kind));
      if (fresh.length) await this.queue(fresh, { ...(choice.rating ? { rating: choice.rating } : {}), ...(choice.say ? { say: choice.say } : {}) }, true);
    }
    await this.drain();
    if (this.stopped) return;
    await this.speak();
    await this.grades();
  }
  private async speak() {
    const rows = await this.rows(), now = this.d.clock(), c = cairo(now), head = `Now: ${c.ymd} ${c.time} (Cairo).`;
    const say = async (key: string, draft: string, lines: string[], keys: EvalRow[], p: Parameters<Evaluations["set"]>[1]) => {
      if (await this.d.voice(key + ":" + now, [head, ...lines].join("\n"), draft) !== null) for (const r of keys) await this.set(evalKey(r), p);
    };
    const open = rows.filter((r) => r.kind === "course" && r.state === "open" && !r.told);
    if (open.length) {
      const staff = rows.filter((r) => r.kind === "staff" && r.state === "open");
      await say("evaluation-open", `The evaluation of ${names(open)} is out, so the final grade probably is too. Should I fill it in, and how?`, [`GUC has just opened the evaluation of: ${names(open)}. GUC opens a subject's evaluation only once its final grade is out, so the final grade ${open.length === 1 ? "is" : "of each is"} probably out, and GUC shows it on the transcript once the evaluation is in.`,
        ...(staff.length ? [`Staff open to evaluate too: ${names(staff)}.`] : []),
        "Tell them this now, in one message; it is news even if it seems small. Say the grade is probably out, never what it is. Ask whether you should fill the evaluation in and send it, and how: one rating for everything (like strongly agree), or in their own words. They can also do it themselves on [the Evaluations page](#/app/guc/evaluations), or tell you to always fill them the same way as each opens. Do not send anything yourself now: GUC can't change an evaluation once it is in."],
      open, { told_at: new Date(now) });
    }
    // Told once all that was asked together is in, not one message each.
    const mine = rows.filter((r) => r.tell), sent = mine.filter((r) => r.state === "sent");
    if (sent.length && !mine.some((r) => r.state === "queued" && r.tries < STUCK)) {
      const courses = sent.filter((r) => r.kind === "course"), how = sent.find((r) => r.how)?.how;
      await say("evaluation-sent", `I sent the evaluation of ${names(sent)}.`, [`Clem has sent these evaluations to GUC${how ? `, filled with ${howText(how)}, as the person asked` : ""}: ${names(sent)}. GUC confirmed each one.`,
        ...(courses.length ? [`An evaluation opens when the subject's final grade is out: ${names(courses)} should show on the transcript soon. Clem is reading it and tells them the grade when it is there.`] : []),
        "Tell them in one short message what was sent and what comes next. Never say a grade that isn't given here."], sent, { tell: false, told_at: new Date(now) });
    }
    const stuck = rows.filter((r) => r.state === "queued" && r.tries >= STUCK && !r.stuck);
    if (stuck.length) await say("evaluation-stuck", `GUC isn't taking the evaluation of ${names(stuck)} yet. I keep trying.`, [`GUC keeps answering with errors for these evaluations, or hasn't opened them yet, so they are not in: ${names(stuck)}. Clem tries again every half hour by itself.`, "Tell them in one short message; nothing is needed from them, though they can also try on [the Evaluations page](#/app/guc/evaluations)."], stuck, { stuck_told: true });
  }
  /** The transcript, for the grades of what was sent: at once, every few minutes for an hour, then every half hour. */
  private async grades() {
    const { clock } = this.d, waiting = (await this.rows()).filter((r) => r.kind === "course" && r.sent && !r.graded && clock() - r.sent < GRADE_MS);
    if (!waiting.length) return;
    const pace = clock() - Math.max(...waiting.map((r) => r.sent!)) < 3600e3 ? 4 : 30;
    if (clock() - this.asked < pace * 60_000 - 20_000) return;
    this.asked = clock();
    if (!(await this.d.transcript())) return;
    const news: { row: EvalRow; mark: string }[] = [];
    for (const row of waiting) {
      const g = await this.d.grade(row.name);
      if (!g) continue;
      // The change itself is told as any new grade is; this one would be the second message about it.
      if (g.told) await this.set(evalKey(row), { graded_at: new Date(clock()) }); else news.push({ row, mark: g.mark });
    }
    if (news.length && await this.d.voice("final-grade:" + clock(), `The transcript now has the final grade of: ${news.map((n) => `${n.row.name}: ${n.mark}`).join("; ")}.\nTell them, in one message.`, `Your final grade is out: ${news.map((n) => `${n.row.name}, ${n.mark}`).join("; ")}.`) !== null)
      for (const n of news) await this.set(evalKey(n.row), { graded_at: new Date(clock()) });
  }

  // ---------- The main thread's guc.evaluate ----------
  /** Lists what there is, or fills and sends what the person named. Answers within `ms`; what GUC hasn't taken by then
   *  goes on by itself and is told when it is in. */
  async run(a: { items?: string[]; all?: boolean; only?: EvalKind; rating?: string; say?: string }, ms = 45_000): Promise<string> {
    const how: EvalHow | undefined = a.say ? { say: a.rating ? `Rate every statement "${a.rating}", except where this says otherwise: ${a.say}` : a.say } : a.rating ? { rating: a.rating } : undefined;
    let trouble = "";
    // Listing is worth waiting for, not hanging on: an errorful GUC goes on being asked while this answers.
    await Promise.race([this.look(true).catch((e) => { trouble = asGucError(e).message; }), this.timer(ms * 0.6).then(() => { trouble ||= "GUC is slow to answer: this list may not be complete yet."; })]);
    const rows = (await this.rows()).filter((r) => !a.only || r.kind === a.only), todo = rows.filter((r) => r.state !== "sent");
    if (!how) return [...(trouble ? [trouble] : []), this.text(rows)].join("\n");
    let picked = todo;
    if (a.items?.length) {
      picked = [];
      for (const want of a.items) {
        const exact = rows.find((r) => evalKey(r) === want), m = exact ? undefined : matchCourse({ name: want }, rows.map((r) => ({ key: evalKey(r), code: "", name: r.name, row: r })));
        const r = exact || (m?.sure ? m.best!.item.row : undefined);
        if (!r) return `Nothing was sent: "${want}" isn't clearly one of these. Send guc.evaluate again with the ids meant in "items".\n${this.text(rows)}`;
        if (r.state !== "sent" && !picked.includes(r)) picked.push(r);
      }
    } else if (!a.all) return `Nothing was sent: name the ones meant in "items" (ids or names), or "all":true.\n${this.text(rows)}`;
    if (!picked.length) return `Nothing was sent: ${rows.length ? "GUC already has every one of those" : "GUC lists nothing to evaluate right now"}.${trouble ? " " + trouble : ""}`;
    await this.queue(picked, how, false);
    const keys = new Set(picked.map(evalKey));
    await Promise.race([this.drain().catch((e) => this.d.log("[guc] evaluations: " + asGucError(e).kind)), this.timer(ms * 0.8)]);
    const after = (await this.rows()).filter((r) => keys.has(evalKey(r))), sent = after.filter((r) => r.state === "sent"), left = after.filter((r) => r.state !== "sent");
    // Counted before it is told, so one taken in between isn't lost.
    for (const r of left) await this.d.db.query("update guc_evaluations set tell = true where owner_id = $1 and item_key = $2", [this.d.owner, evalKey(r)]);
    if (sent.some((r) => r.kind === "course")) void this.grades().catch((e) => this.d.log("[guc] final grade: " + asGucError(e).kind));
    return [
      sent.length ? `Sent and confirmed by GUC: ${names(sent)}.` : "None is in yet.",
      ...(left.length ? [`Not in yet: ${left.map((r) => r.name + (r.error ? ` (${r.error})` : "")).join(", ")}. Clem keeps trying by itself and tells them when they are in: don't send them again.`] : []),
      ...(sent.some((r) => r.kind === "course") ? ["Clem is reading the transcript for the final grade now, and tells them when it is there."] : []),
    ].join("\n");
  }
  private timer(ms: number) { return new Promise<void>((r) => { const t = setTimeout(r, ms); t.unref?.(); }); }
  private text(rows: EvalRow[]) {
    const said = { unread: "not open yet, or GUC didn't answer for it", open: "open, not filled in", queued: "being sent", sent: "done" };
    return rows.length ? rows.map((r) => `- ${r.name} (${r.kind}, id ${evalKey(r)}): ${said[r.state]}${r.state === "queued" && r.error ? `, last answer: ${r.error}` : ""}`).join("\n") : "GUC lists nothing to evaluate right now. A subject's evaluation opens when its final grade is out.";
  }
}
