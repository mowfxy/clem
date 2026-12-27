// The AI's GUC tools, run for one owner (docs/GUC-VPS-ENGINE.md → AI tools): each kinetra "guc.*" request becomes
// owner-scoped engine reads, and the result is compact text with #/app/guc links to cite. The engine is per owner;
// a request is refused when the engine is not the signed-in owner's.
import { announcementsText, correctionsText, courseFamily, deadlinesText, deadlineWindow, fileTextPage, findItem, freshnessLine, GUC_ACTIONS, GUC_GUIDE, gradesText, attendanceText, gucAction, label, link, mailListText, mailText, materialsText, readArgs, resolveSubject, scheduleDays, scheduleText, schemeFiles, schemePages, searchText, since, STALE_MS, type GucAction, type MailLine, type Resolved, type ToolSubject } from "../../core/guc/ai-tools.ts";
import type { GucStatus } from "../../core/guc/types.ts";
import { applyCorrections, fingerprint, matches, ruleSentence, staleRule, type Correction, type RecordTarget, type Rule } from "../../core/guc/corrections.ts";
import { mailTextId } from "../../core/guc/deadline-ai.ts";
import { cairoInstant, nameOnly, whenText } from "../../core/guc/deadlines.ts";
import { cairo, type HubDeadline } from "../../core/guc/hub.ts";
import type { GucDeadline } from "../../core/guc/types.ts";
import { settingsUpdateCard } from "../../core/guc/cards.ts";
import { AI_RULES_FORMAT, describeSaveRules } from "../../core/guc/rules.ts";
import { describeChecks } from "../../core/guc/schedule-rules.ts";
import { ALL_SUBJECTS, settingsPatch, type SubjectView } from "../../core/guc/settings.ts";
import { updatePatch } from "../../core/guc/setup-flow.ts";
import { asGucError, GucError } from "./errors.ts";
import type { Engine } from "./index.ts";
import { changeItem, computePlan, planText, portalFor, readMark, sameAssessment, unlinkedMarks, type GradePlan, type ItemChange } from "../../core/guc/grade-plan.ts";

export type CmsPdf = { id: string; name: string; pages: number[] };
export type GucToolContext = {
  /** Only desktop chats can render page images. Keep the resolved id separate from untrusted document text. */
  pdf?: (pdf: CmsPdf) => void;
  engine: Engine;
  /** The signed-in owner the request is for: must be the engine's. */
  owner: string;
  /** The person's subjects (names, exam dates) from the window's state: the engine knows only their ids. */
  subjects: ToolSubject[];
  /** The chat's own subject, the default when a request names none. */
  scope?: string;
  now?: number;
  /** A setting changed: the window refreshes its cards. */
  changed?: () => void;
  /** The VPS worker, while it runs Clem's jobs: its database is the one the hub shows, so every guc.* request (reads,
   *  corrections, re-reads) runs there. A worker too old for it says "Not allowed" and the request runs here. */
  remote?: (request: Record<string, unknown>, ctx: { subjects: ToolSubject[]; scope?: string; now?: number; visual?: boolean }) => Promise<string | { error: string } | { text: string; pdf: CmsPdf }>;
  /** false: a stale copy is never read from GUC first (the VPS's fallback here, where the VPS is the one that reads GUC). */
  refresh?: false;
};

/** The reads: answered from what Clem synced, each headed with how fresh it is (core/guc/ai-tools.ts freshnessLine). */
const READS = new Set<GucAction>(["guc.schedule", "guc.deadlines", "guc.announcements", "guc.materials", "guc.grades", "guc.attendance", "guc.search", "guc.mail"]);
/** How long the GUC tools wait, in ms (tests shorten them). `fresh`: a read waits this long for GUC to be read again when
 *  Clem's copy is stale (STALE_MS), then answers from the copy, saying how old it is; the sync goes on either way.
 *  `resync`: guc.resync, guc.reread and guc.rebuild wait this long, then say GUC is still being read. `tool`: the most a
 *  slow request (a file or a message read from GUC now) may take, half that for the rest; the turn never hangs on GUC.
 *  `remoteRead`: the VPS's answer to a read; past it, the read is answered from this PC's copy, saying so. */
export const GUC_TOOL_LIMITS = { fresh: 20_000, resync: 60_000, tool: 120_000, remoteRead: 45_000 };
const SLOW: GucAction[] = ["guc.read", "guc.grading", "guc.save", "guc.resync", "guc.reread", "guc.rebuild", "guc.evaluate"];
class TimedOut extends Error { constructor() { super("timed out"); this.name = "TimedOut"; } }
/** `p`, or TimedOut after `ms` (p keeps running: a sync still finishes and is kept). */
export function within<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new TimedOut()), ms); (timer as { unref?: () => void }).unref?.(); })]).finally(() => clearTimeout(timer));
}

/** One guc.* request's result: text for the model, or { error }. */
export async function runGucTool(ctx: GucToolContext, request: Record<string, unknown>): Promise<string | { error: string }> {
  if (ctx.engine.owner !== ctx.owner) throw Error("GUC tools: the engine is not this owner's.");
  const action = gucAction(request.action);
  if (ctx.remote && action) {
    const read = READS.has(action);
    try {
      const out = await within(ctx.remote(request, { subjects: ctx.subjects, scope: ctx.scope, now: ctx.now, ...(ctx.pdf && action === "guc.read" ? { visual: true } : {}) }), read ? GUC_TOOL_LIMITS.remoteRead : GUC_TOOL_LIMITS.tool + 30_000);
      ctx.changed?.();
      if (typeof out === "object" && "pdf" in out) {
        ctx.pdf?.(out.pdf);
        return out.text;
      }
      return out;
    } catch (e) {
      const said = String((e as Error)?.message || "no answer");
      if (!/Not allowed|No such method/.test(said)) {
        // A read can still be answered from this PC's copy of GUC (its header says how old it is); a change can't.
        if (read && (await ctx.engine.status().catch(() => undefined))?.lastSync) {
          const local = await runGucTool({ ...ctx, remote: undefined, refresh: false }, request);
          return typeof local === "string" ? `[Your VPS ${e instanceof TimedOut ? "didn't answer in time" : "couldn't answer"}: this is from this PC's own copy of GUC.]\n${local}` : local;
        }
        return { error: e instanceof TimedOut ? "Your VPS didn't answer in time. Say so and offer to try again in a minute." : "Your VPS couldn't do that just now: " + said.slice(0, 200) };
      }
    }
  }
  if (!action) return { error: `Unknown GUC action "${String(request.action)}". The actions are ${GUC_ACTIONS.join(", ")}; {"action":"guc.help"} explains each.` };
  if (action === "guc.help") return GUC_GUIDE;
  const parsed = readArgs(action, request);
  if (!parsed.ok) return { error: parsed.error };
  const a = parsed.args as Record<string, any>, e = ctx.engine, now = ctx.now ?? Date.now();
  try {
    let status = await e.status();
    if (!status.connected) return { error: "GUC isn't connected. The person can connect it in Settings → Connectors → GUC." };
    if (READS.has(action) && ctx.refresh !== false) status = await freshen(e, status, now);
    const [links, courses] = await Promise.all([e.links(), e.courses()]);
    const course = resolveSubject(a.subject, { links, courses, subjects: ctx.subjects, scope: ctx.scope });
    let body: string | { error: string };
    if (course && "error" in course) {
      // "Physics" for Physics III (t) and (P): a read answers for each part rather than asking which.
      const family = READS.has(action) ? courseFamily(course.options) : null;
      if (!family) return { error: course.error };
      const parts: string[] = [];
      for (const c of family) { const r = await within(act(ctx, action, a, c, now), GUC_TOOL_LIMITS.tool / 2); if (typeof r === "string") parts.push(r); }
      if (!parts.length) return { error: course.error };
      body = `"${a.subject}" is ${family.length} GUC courses, ${family.map(label).join(" and ")}: each is below.\n\n${parts.join("\n\n")}`;
    } else {
      body = await within(act(ctx, action, a, course || undefined, now), SLOW.includes(action) ? GUC_TOOL_LIMITS.tool : GUC_TOOL_LIMITS.tool / 2);
    }
    if (typeof body !== "string" || !READS.has(action) || (action === "guc.mail" && a.id)) return body;
    // Mail's own miss is said by the mail list itself; the others go in the header.
    const missed = (status.stats?.missed || []).filter((m) => m !== "mail");
    return `${freshnessLine({ lastSync: status.lastSync, syncing: status.syncing, error: status.error, passwordNeeded: status.passwordNeeded, missed }, now)}\n${body}`;
  } catch (error) {
    if (error instanceof TimedOut) return { error: "GUC took too long to answer. Say so plainly and offer to try again; never guess what it would have said." };
    const g = asGucError(error);
    return { error: g.message || "GUC couldn't be read right now." };
  }
}

/** Clem's copy older than STALE_MS (or never synced): GUC is read again first, waiting at most GUC_TOOL_LIMITS.fresh. Not while
 *  the password is needed (that would hammer GUC into a lockout) or after GUC refused it: the header says why. */
async function freshen(e: Engine, status: GucStatus, now: number) {
  const old = !status.lastSync || now - status.lastSync > STALE_MS;
  if (!old || status.passwordNeeded || status.error?.kind === "auth") return status;
  const sync = e.sync();
  sync.catch(() => {});
  try { await within(sync, GUC_TOOL_LIMITS.fresh); } catch { /* still running, or failed: the header says so */ }
  return e.status();
}

/** One request against one course (or none). */
async function act(ctx: GucToolContext, action: GucAction, a: Record<string, any>, course: Resolved | undefined, now: number): Promise<string | { error: string }> {
  const e = ctx.engine;
  const need = async (): Promise<Resolved | { error: string }> => {
    if (course) return course;
    const links = await e.links();
    return { error: `${action} needs "subject" (a subject's name, @mention or course code).${links.length ? " Linked: " + links.map((l) => `${ctx.subjects.find((s) => s.id === l.subjectId)?.name || l.name} (${l.code})`).join(", ") + "." : ""}` };
  };
  switch (action) {
    case "guc.schedule": {
      const days = scheduleDays(a.range, now);
      if ("error" in days) return days;
      return scheduleText((await e.schedule(days.days[0])).slots, days.days, course);
    }
    case "guc.deadlines": {
      const w = deadlineWindow(a.range, now);
      if ("error" in w) return w;
      return deadlinesText(await e.deadlines(), w, now, course);
    }
    case "guc.announcements": {
      const from = since(a.since, now);
      if (Number.isNaN(from)) return { error: `"since" is a date (YYYY-MM-DD) or a number of days ("7d").` };
      const limit = a.limit ?? 15, items = [];
      let cursor: string | undefined, more = false;
      // Newest first, a page at a time, until the window or the limit ends it.
      for (let page = 0; page < 4; page++) {
        const p = await e.announcements({ courseKey: course?.courseKey, cursor });
        for (const x of p.items) if ((from === undefined || x.firstSeen >= from) && (!a.unread || !x.read)) items.push(x);
        cursor = p.next;
        if (!cursor || items.length >= limit || (from !== undefined && (p.items.at(-1)?.firstSeen ?? 0) < from)) { more = !!cursor && from === undefined; break; }
      }
      return announcementsText(items.slice(0, limit), { more: more || items.length > limit }, course);
    }
    case "guc.materials": {
      const c = await need();
      if ("error" in c) return c;
      return materialsText(await e.materials(c.courseKey), c);
    }
    case "guc.search": return searchText(await e.search(a.query, course?.courseKey), a.query, course);
    case "guc.grades": return gradesText(await e.grades(), course, await e.term(), await e.courses());
    case "guc.attendance": return attendanceText((await e.term()).attendance, course);
    case "guc.read": return readFile(ctx, a.file, a.from, course);
    case "guc.planner": return planner(ctx, a, course || undefined);
    case "guc.grading": {
      // Every linked course when none is named; it stops inside the tool limit so what was found still comes back.
      if (course) return grading(ctx, [course], GUC_TOOL_LIMITS.tool - 10_000);
      const [links, courses] = await Promise.all([e.links(), e.courses()]);
      return grading(ctx, links.length ? links.map((l) => ({ courseKey: l.courseKey, code: l.code, name: l.name, subjectId: l.subjectId, subjectName: ctx.subjects.find((x) => x.id === l.subjectId)?.name })) : courses.filter((c) => c.active).map((c) => ({ courseKey: c.key, code: c.code, name: c.name })), GUC_TOOL_LIMITS.tool - 10_000);
    }
    case "guc.mail": {
      // The AI reading a message for the person never marks it read; only their own open in the hub does.
      if (a.id) return openMail(e, a.id);
      const m = await e.mail();
      return mailListText(m.items, { limit: a.limit ?? 20, query: a.query, missed: m.missed });
    }
    case "guc.save": {
      const id = await findMaterial(ctx, a.file, course);
      if (!id) return { error: `No CMS file "${a.file}". List a subject's files with {"action":"guc.materials","subject":…}.` };
      if (typeof id === "object") return id;
      const r = await e.saveFile(id, a.drive !== undefined ? { drive: a.drive } : {});
      ctx.changed?.();
      return `${r.already ? "Already saved" : "Saved"} ${r.name} to their files${r.subjectId ? " (under its subject)" : ""}${r.drive ? `, and uploaded it to Google Drive → ${r.drive.folder}` : ""}. Say so in one short sentence.`;
    }
    case "guc.settings": return settings(ctx, a, a.everywhere ? "all" : await need());
    case "guc.evaluate": {
      const how = { ...(a.rating ? { rating: a.rating } : {}), ...(a.say ? { say: a.say } : {}), ...(a.only ? { only: a.only } : {}) }, said: string[] = [];
      if (a.always && !a.rating && !a.say) return { error: '"always":true needs "rating" and/or "say": how to fill each one that opens. Ask them.' };
      if (a.always !== undefined) {
        await e.organizer.setSettings({ evaluate: a.always ? how : null });
        said.push(a.always ? "Saved: from now on Clem fills and sends each evaluation that way as it opens, tells them, and reads the transcript for the grade." : "Saved: Clem asks them again before filling in an evaluation.");
      }
      const act = a.items?.length || a.all;
      if (act && !a.rating && !a.say) return { error: 'Say how to fill them: "rating" and/or "say". Ask the person when they didn\'t say.' };
      if (act || a.always === undefined) said.push(await e.evals.run(a));
      const c = (await e.organizer.settings()).evaluate;
      if (!act && a.always === undefined) said.push(c ? `New ones are filled by themselves as they open: ${[c.rating && `"${c.rating}"`, c.say && JSON.stringify(c.say)].filter(Boolean).join(", ")}${c.only ? ` (${c.only} only)` : ""}.` : "For new ones they are asked each time.");
      ctx.changed?.();
      return said.join("\n");
    }
    case "guc.correct": return correctItem(ctx, a, course, now);
    case "guc.learn": {
      const rule = toRule(a.rule);
      const c = await e.correct({ kind: "rule", ...(course && rule.type !== "max_age" ? { courseKey: course.courseKey } : {}), patch: { rule, text: a.text }, label: a.text });
      return `Learned${course ? ` for ${label(course)}` : ""}: ${c.label} Clem's deadline reader follows it from the next sync on${rule.type === "note" ? "" : ", and the code enforces it"}. Say so in one plain sentence.`;
    }
    case "guc.corrections": return correctionsText(await e.corrections(), course);
    case "guc.uncorrect": {
      const c = await e.uncorrect(a.id);
      return c ? `Lifted: ${c.label}. ${c.kind === "rule" ? "Clem no longer follows that rule." : "It is back as Clem read it."} Say so in one plain sentence.` : { error: "No correction in force has that id. guc.corrections lists them." };
    }
    case "guc.resync": {
      const r = await waitForGuc(e.resync(course?.courseKey));
      if (!r) return stillReading(course);
      return `Read GUC again${course ? ` for ${label(course)}` : ""}: ${r.events ? `${r.events} new thing${r.events === 1 ? "" : "s"} found` : "nothing new"}${r.missed.length ? `; couldn't read ${r.missed.join(", ")} this time` : ""}. Corrections still hold. Say so plainly.`;
    }
    case "guc.reread": return reread(ctx, a.message, course, need);
    case "guc.rebuild": {
      const c = await need();
      if ("error" in c) return c;
      const count = async () => (await e.deadlines()).filter((d) => d.courseKey === c.courseKey && !d.done && d.source !== "portal").length;
      const was = await count();
      if (!(await waitForGuc(e.rebuild(c.courseKey)))) return stillReading(c);
      const is = await count();
      return `Cleared what Clem had worked out for ${label(c)} and read it again from GUC: ${is} upcoming item${is === 1 ? "" : "s"} now (was ${was}). Their corrections still hold. Say so plainly.`;
    }
    case "guc.link": return relink(ctx, a.subject, a.course);
    case "guc.help": return GUC_GUIDE;
  }
}
/** A re-read of GUC, waited for at most GUC_TOOL_LIMITS.resync; undefined while it is still running (it goes on and is kept). */
async function waitForGuc<T>(p: Promise<T>): Promise<T | undefined> {
  p.catch(() => {});
  try { return await within(p, GUC_TOOL_LIMITS.resync); } catch (e) { if (e instanceof TimedOut) return undefined; throw e; }
}
const stillReading = (course?: Resolved) => `Clem is still reading GUC${course ? ` for ${label(course)}` : ""} (it can take a few minutes); what it finds shows in GUC and Coming up as soon as it is done. Say so plainly, and answer now only from what is already there.`;

/** One message's whole text, read from GUC now. When GUC can't be reached, what the last sync kept (sender, subject and
 *  the start of the text) is given instead, saying so, rather than nothing. */
async function openMail(e: Engine, id: string): Promise<string | { error: string }> {
  try { return mailText(await e.mailMessage(id, { markRead: false })); } catch (error) {
    const items = (await e.mail().catch(() => ({ items: [] as MailLine[] }))).items, kept = items.find((m) => m.id === id);
    if (!kept) {
      // Not in the Inbox Clem knows: the id is wrong (or GUC answered nothing at all, which is said as it is).
      if (items.length) return { error: `No GUC mail has the id "${id}". List the Inbox with {"action":"guc.mail"} and use an id from there.` };
      throw error;
    }
    return `[Couldn't open the whole message from GUC just now (${asGucError(error).message}); this is what the last sync kept: the start of the text only. Say so if the answer needs the rest.]\nFrom: ${kept.from}\nSubject: ${kept.subject}\nReceived: ${kept.received}${kept.attachments ? "\nHas attachments" : ""} ${link("mail")}\n\n${kept.preview || "(no preview)"}`;
  }
}

/** Whose each course's files are, for the AI: the course by its subject's name, and whether it is this chat's own subject.
 *  The parts GUC splits one course into (Physics III (t) and (P)) are the same subject. */
async function owners(ctx: GucToolContext) {
  const [links, courses] = await Promise.all([ctx.engine.links(), ctx.engine.courses()]);
  const d = { links, courses, subjects: ctx.subjects };
  const of = (key: string) => { const r = resolveSubject(key, d); return r && !("error" in r) ? r : undefined; };
  const own = resolveSubject(undefined, { ...d, scope: ctx.scope });
  const mine = own && !("error" in own) ? own : undefined;
  return {
    name: (key: string) => { const c = of(key); return c ? label(c) : "a course no longer listed"; },
    /** "" outside a linked subject's chat, where no course is this chat's own. */
    standing: (key: string) => {
      if (!mine) return "";
      const c = of(key);
      return key === mine.courseKey || (c && courseFamily([mine, c])) ? "this chat's subject" : `NOT this chat's subject, which is ${label(mine)}`;
    },
  };
}

/** The material a "file" names: its id (or guc_<id>), else a file name or title. A name is looked for in `course` when
 *  there is one: a file only another course has is never handed over as this one's, it is offered by id with its course. */
async function findMaterial(ctx: GucToolContext, file: string, course?: Resolved): Promise<string | { error: string } | undefined> {
  const e = ctx.engine, id = file.replace(/^(guc[_:])/, "");
  const [byId] = await e.db.query<{ material_id: string }>("select material_id from guc_materials where owner_id = $1 and material_id = $2", [e.owner, id]);
  if (byId) return byId.material_id;
  const name = file.toLowerCase().replace(/\.[a-z0-9]{1,5}$/, ""), key = course?.courseKey || "";
  // The exact title in this course, exact titles elsewhere, then partial ones, this course's first: none is cut off by the limit.
  const rows = await e.db.query<{ material_id: string; title: string; course_key: string }>("select material_id, title, course_key from guc_materials where owner_id = $1 and lower(title) like $2 order by (course_key = $3 and lower(title) = $4) desc, (lower(title) = $4) desc, (course_key = $3) desc, first_seen desc limit 8",
    [e.owner, "%" + name.replace(/[\\%_]/g, (c) => "\\" + c) + "%", key, name]);
  if (!rows.length) return undefined;
  const exact = rows.filter((r) => r.title.toLowerCase() === name), here = course ? rows.filter((r) => r.course_key === key) : rows;
  const one = course ? exact.find((r) => r.course_key === key) || (!exact.length && here.length === 1 ? here[0] : undefined) : exact.length === 1 ? exact[0] : rows.length === 1 ? rows[0] : undefined;
  if (one) return one.material_id;
  const whose = await owners(ctx), list = rows.map((r) => `${r.title} (id ${r.material_id}, from ${whose.name(r.course_key)})`).join("; ");
  return { error: course && !here.length ? `${label(course)} has no CMS file "${file}". Other courses do: ${list}. Open one by its id only if that course's file is what's wanted; it says nothing about ${label(course)}.` : `"${file}" could be ${list}: give the id.` };
}

async function readFile(ctx: GucToolContext, file: string, from: number | undefined, course?: Resolved) {
  const id = await findMaterial(ctx, file, course);
  if (!id) return { error: `No CMS file "${file}". List a subject's files with {"action":"guc.materials","subject":…} or search with guc.search.` };
  if (typeof id === "object") return id;
  const [m] = await ctx.engine.db.query<{ course_key: string; week: string; url: string }>("select course_key, week, url from guc_materials where owner_id = $1 and material_id = $2", [ctx.engine.owner, id]);
  // Share the viewer's temporary copy with text extraction, even for a PDF read from CMS for the first time.
  if (ctx.pdf && /\.pdf(?:[?#]|$)/i.test(m.url)) await ctx.engine.file(id).catch(() => undefined);
  const t = await ctx.engine.fileText(id);
  const visual = ctx.pdf && t.unit === "page";
  const page = fileTextPage(t, from, undefined, visual ? 8 : Infinity);
  if (visual && page.total) {
    const start = Math.min(from || 1, page.total);
    const end = page.next || page.total + 1;
    ctx.pdf!({ id, name: t.name, pages: Array.from({ length: end - start }, (_, i) => start + i) });
  }
  const head = `${t.name} · ${m.week} · ${t.stored ? "saved" : "read from CMS (not saved)"} · ${page.total} ${t.unit}${page.total === 1 ? "" : "s"} ${link("cms", m.course_key, id)}`;
  const tail = page.next ? `\n\n[Continues at ${t.unit} ${page.next} of ${page.total}: {"action":"guc.read","file":"${id}","from":${page.next}}]` : "";
  const whose = await owners(ctx), standing = whose.standing(m.course_key);
  return `${head}\nThis file belongs to ${whose.name(m.course_key)}${standing ? ` (${standing})` : ""}.\n${page.text}${tail}`;
}

/** guc.grading: each course's grading scheme, from the pages of its outline or first lecture that read like one. All the
 *  courses in one request, a few files at a time, within one budget: a question about every course took a step per file
 *  and ran past Telegram's ten minutes. A file read once stays in memory (Engine.fileText), so asking again is quick. */
async function grading(ctx: GucToolContext, list: Resolved[], budget = 150_000) {
  if (!list.length) return { error: "No GUC courses are linked to their subjects yet." };
  const e = ctx.engine, until = Date.now() + budget;
  const timed = <T,>(p: Promise<T>) => Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(Error("timeout")), Math.max(1, until - Date.now())).unref?.())]);
  const one = async (c: Resolved) => {
    const files = schemeFiles(await e.materials(c.courseKey));
    if (!files.length) return `${label(c)}: no outline or lecture files on CMS yet.`;
    const tried: string[] = [];
    for (const f of files) {
      if (Date.now() >= until) return `${label(c)}: ran out of time before reading ${f.name}${tried.length ? ` (looked in ${tried.join(", ")})` : ""}. Asking again continues from where it stopped.`;
      try {
        const t = await timed(e.fileText(f.id));
        const pages = schemePages(t);
        if (pages.length) return `${label(c)}, from ${t.name} ${link("cms", c.courseKey, f.id)}:\n` + pages.map((p) => `[${t.unit} ${p.page}]\n${p.text}`).join("\n\n");
        tried.push(t.name);
      } catch (err) {
        tried.push(`${f.name} (couldn't be read${(err as Error)?.message === "timeout" ? " in time" : ""})`);
      }
    }
    return `${label(c)}: no grading scheme in ${tried.join(", ")}. Another file may have it (guc.materials, then guc.read).`;
  };
  // Three courses at a time: each is a CMS download and a text extraction.
  const out: string[] = new Array(list.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(3, list.length) }, async () => { while (next < list.length) { const i = next++; out[i] = await one(list[i]).catch((err) => `${label(list[i])}: couldn't be read (${String((err as Error)?.message || err).slice(0, 100)}).`); } }));
  return `How each course is graded, as its own files say (quote the weights as written; say plainly for a course where none was found):\n\n${out.join("\n\n---\n\n")}`;
}

/** guc.planner: read every course's grade plan (or one), set one up, change one assessment, or work out a "what if". */
async function planner(ctx: GucToolContext, a: Record<string, any>, course?: Resolved): Promise<string | { error: string }> {
  const e = ctx.engine;
  const writes = a.set || a.remove || a.item || a.clearWhatIfs;
  if ((writes || a.suppose) && !course) return { error: `guc.planner needs "subject" to ${a.suppose ? "work out a what-if" : "change a plan"}.` };
  let did = "";
  if (course && a.remove) { await e.saveGradePlan(course.courseKey, null, "clem"); ctx.changed?.(); return `Removed ${label(course)}'s grade plan. Tell the person in one sentence.`; }
  if (course && a.set) {
    const parts = a.set.parts as { weight: number }[], sum = parts.reduce((n, p) => n + p.weight, 0);
    await e.saveGradePlan(course.courseKey, a.set, "clem");
    did = `Saved how ${course.code} is graded${Math.abs(sum - 100) > 0.01 ? ` (weights add up to ${sum}%, not 100: ask the person what is missing)` : ""}.`;
  }
  if (course && a.item) {
    const change: ItemChange = { ...(a.status ? { status: a.status } : {}), ...(a.score === null ? { score: null } : a.score !== undefined ? { score: a.score, status: a.status ?? null, ...(a.whatIf === undefined ? { whatIf: null } : {}) } : {}), ...(a.outOf !== undefined ? { outOf: a.outOf } : {}), ...(a.whatIf !== undefined ? { whatIf: a.whatIf === null ? null : a.whatIf / 100 } : {}) };
    if (!Object.keys(change).length) return { error: 'guc.planner: with "item", send "status", "score" (with "outOf") or "whatIf".' };
    if (typeof a.score === "number" && a.outOf === undefined) {
      // A mark needs its full marks: the item's own, or the portal's ("/ 10"); never a guessed 100.
      const v = (await e.gradePlans(course.courseKey))[0];
      // Found the way the edit finds it ("quiz #3" is "Quiz 3"), in the part named when there is one.
      const parts = v?.result?.parts || [], inPart = a.part ? parts.filter((p) => p.id === a.part || sameAssessment(p.name, a.part)) : [];
      const known = (inPart.length ? inPart : parts).flatMap((p) => p.items).find((i) => i.id === a.item || sameAssessment(i.name, a.item))?.outOf;
      if (!known) return { error: `guc.planner: "${a.item}" has no full marks yet. Send "outOf" with "score" (8 out of 10: "score":8,"outOf":10).` };
      change.outOf = known;
    }
    try { await e.editGradeItem(course.courseKey, a.part || "", a.item, change, "clem"); }
    catch (err) { return { error: (err as Error).message } as { error: string }; }
    const now = (await e.gradePlans(course.courseKey))[0]?.result?.parts.flatMap((p) => p.items).find((i) => i.id === a.item || sameAssessment(i.name, a.item));
    did += typeof a.whatIf === "number" && now?.state === "graded" ? ` ${a.item} is already marked on the portal, so the real mark counts and this what-if changes nothing: use "suppose" to compare it.` : ` Updated ${a.item} in ${course.code}.`;
  }
  if (course && a.clearWhatIfs) {
    const n = await e.clearWhatIfs(course.courseKey, "clem");
    did += ` Cleared ${n} what-if${n === 1 ? "" : "s"} in ${course.code} (guesses kept).`;
  }
  if (writes) ctx.changed?.();
  const views = await e.gradePlans(course?.courseKey);
  if (!views.length) return { error: course ? `${label(course)} isn't one of this term's GUC courses.` : "No GUC courses this term yet." };
  const term = a.suppose || views.some((v) => !v.plan) ? await e.term() : undefined;
  const out = views.map((v) => {
    if (!v.plan || !v.result) {
      const seen = term ? unlinkedMarks(null, portalFor(v.code, term)) : [];
      return `${v.code} ${v.name}: no grade plan yet ${link("grades", v.courseKey)}. Set it up yourself without asking: from how the person described it, else from its outline (guc.grading), then send "set"; ask only what neither says (a missing weight, which quizzes count).${seen.length ? ` The portal already lists: ${seen.join("; ")}. Name the items so they match these, and the marks fill in by themselves.` : ""}`;
    }
    if (!a.suppose || !term) return planText(v.plan, v.result, link("grades", v.courseKey));
    let plan: GradePlan = v.plan;
    const unknown: string[] = [];
    for (const [name, value] of Object.entries(a.suppose as Record<string, number | string>)) {
      const m = typeof value === "string" ? readMark(value) : null;
      const share = typeof value === "number" ? value / 100 : m?.score !== undefined && m.outOf ? m.score / m.outOf : NaN;
      if (!Number.isFinite(share)) { unknown.push(name); continue; }
      const x = Math.max(0, Math.min(1, share));
      // A what-if wins over a guess and over a posted mark, so the same works for open and marked items.
      const next = changeItem(plan, "", name, { whatIf: x }, "clem");
      if ("error" in next) unknown.push(name); else plan = next;
    }
    // What-ifs saved on marks that are out since are no part of the scenario; only what was asked stands in for a real mark.
    const asked = new Set(Object.keys(a.suppose));
    const scenario = { ...plan, parts: plan.parts.map((p, pi) => ({ ...p, items: p.items.map((i, k) => { const posted = v.result!.parts[pi]?.items[k]?.state === "graded"; if (!posted || i.whatIf === undefined || [...asked].some((n) => i.id === n || sameAssessment(i.name, n))) return i; const { whatIf: _w, ...rest } = i; return rest; }) })) };
    const r = computePlan(scenario, portalFor(v.code, term), true);
    return `Supposing ${Object.entries(a.suppose).map(([k, x]) => `${k} = ${typeof x === "number" ? x + "%" : x}`).join(", ")} (not saved):\n` + planText(plan, r, link("grades", v.courseKey)) + (unknown.length ? `\nNot in the plan (left out): ${unknown.join(", ")}.` : "");
  });
  return (did ? did.trim() + " Tell the person what changed in a sentence.\n" : "") + out.join("\n\n");
}

/** guc.settings: the same converters and checks as a settings_update block (core/guc/setup-flow.ts updatePatch) and the
 *  same engine call a card makes. */
async function settings(ctx: GucToolContext, a: Record<string, any>, c: Resolved | { error: string } | "all") {
  if (c === "all") return settingsEverywhere(ctx, a);
  if ("error" in c) return c;
  if (!c.subjectId) return { error: `${label(c)} isn't linked to a subject; link it with guc.link, or from the course's page in GUC, first.` };
  const { subject: _s, ...fields } = a;
  const card = settingsUpdateCard.safeParse({ type: "settings_update", ...fields });
  if (!card.success) return { error: `guc.settings: ${card.error.issues[0].path.join(".")} ${card.error.issues[0].message.toLowerCase()}.` };
  const v: SubjectView = await ctx.engine.subject(c.subjectId);
  const exam = ctx.subjects.find((s) => s.id === c.subjectId)?.examDate?.slice(0, 10);
  const patch = updatePatch(card.data, { save: v.settings.save, suggested: v.suggested.mode === "after_lectures" ? v.suggested.times : [], slots: v.slots, code: v.course?.code, exam: exam || undefined });
  const unread = [card.data.saveText && !patch.save ? `what to save ("${card.data.saveText}"): send "rules" as ${AI_RULES_FORMAT}` : "", card.data.checkText && !patch.check ? `when to check ("${card.data.checkText}"): send "check" as {"mode":"custom","times":[{"day":0-6 (0 is Sunday),"time":"HH:MM"}]}, or ask the person (an exam date, for example)` : ""].filter(Boolean);
  if (!Object.keys(patch).length) return { error: unread.length ? `Clem couldn't read ${unread.join("; and ")}.` : "Nothing to change: give saveText, checkText, rules, save, check or drive." };
  const checked = settingsPatch.safeParse(patch);
  if (!checked.success) return { error: `That setting isn't valid: ${checked.error.issues[0].path.join(".")} ${checked.error.issues[0].message.toLowerCase()}.` };
  const after = await ctx.engine.setSettings(c.subjectId, checked.data);
  ctx.changed?.();
  const s = after.settings;
  return `Updated ${label(c)}: saves ${describeSaveRules(s.save)}; checks ${describeChecks(s.check)} (Cairo); Drive copy ${s.drive.enabled ? "on" : "off"}.${unread.length ? ` Not changed (couldn't read): ${unread.join("; ")}.` : ""} Tell the person in one sentence.`;
}

/** guc.settings with "everywhere": what to keep and the Drive copy, for every linked subject and those linked later. */
async function settingsEverywhere(ctx: GucToolContext, a: Record<string, any>) {
  const { subject: _s, everywhere: _e, ...fields } = a;
  const card = settingsUpdateCard.safeParse({ type: "settings_update", ...fields });
  if (!card.success) return { error: `guc.settings: ${card.error.issues[0].path.join(".")} ${card.error.issues[0].message.toLowerCase()}.` };
  const was: SubjectView = await ctx.engine.subject(ALL_SUBJECTS);
  const { save, drive } = updatePatch(card.data, { save: was.settings.save });
  if (card.data.saveText && !save) return { error: `Clem couldn't read what to save ("${card.data.saveText}"): send "rules" as ${AI_RULES_FORMAT}.` };
  const checked = settingsPatch.safeParse({ ...(save ? { save } : {}), ...(drive ? { drive } : {}) });
  if (!checked.success || !Object.keys(checked.data).length) return { error: "For every course, Clem can change what it saves (saveText, rules or save) and the Drive copy (drive). When to check is per subject." };
  const after: SubjectView = await ctx.engine.setSettings(ALL_SUBJECTS, checked.data);
  ctx.changed?.();
  const n = (await ctx.engine.links()).length;
  return `Updated all ${n} linked course${n === 1 ? "" : "s"}, and every course linked later: saves ${describeSaveRules(after.settings.save)}; Drive copy ${after.settings.drive.enabled ? "on" : "off"}. Tell the person in one sentence.`;
}

const PAIR_CARD = '```clem-card\n{"type":"telegram_pair"}\n```';
/** telegram.pair (the pair card for the reply) and telegram.sendFile (a CMS file to the paired chat, through the same
 *  file fetch as guc.read). */
export async function runTelegramTool(ctx: GucToolContext, request: Record<string, unknown>): Promise<string | { error: string }> {
  if (ctx.engine.owner !== ctx.owner) throw Error("Telegram tools: the engine is not this owner's.");
  const t = ctx.engine.telegram;
  if (!t.available) return { error: "Telegram isn't available in this Clem." };
  try {
    if (request.action === "telegram.pair") {
      const { paired, access } = await t.status(true);
      if (!paired && access === "requested") return `Telegram is in early access and they have signed up: they can connect once they're let in. Say so in one sentence:\n${PAIR_CARD}`;
      if (!paired && access === "none") return `Telegram is in early access. Say so in one sentence and put this card in your reply: it lets them sign up.\n${PAIR_CARD}`;
      return paired ? `Telegram is already paired as ${paired.name}. Say so; the card lets them unpair:\n${PAIR_CARD}` : `Put this card in your reply: it shows the link and the code, and says Connected once they send it.\n${PAIR_CARD}`;
    }
    if (request.action !== "telegram.sendFile") return { error: "Unknown Telegram action." };
    const file = typeof request.file === "string" ? request.file.trim().slice(0, 300) : "";
    if (!file) return { error: 'telegram.sendFile needs "file" (a CMS file id or name).' };
    if (!(await t.paired())) return { error: 'Telegram isn\'t paired. Offer {"action":"telegram.pair"} so they can pair it.' };
    const [links, courses] = await Promise.all([ctx.engine.links(), ctx.engine.courses()]);
    const course = resolveSubject(typeof request.subject === "string" ? request.subject : undefined, { links, courses, subjects: ctx.subjects, scope: ctx.scope });
    if (course && "error" in course) return course;
    const id = await findMaterial(ctx, file, course || undefined);
    if (!id) return { error: `No CMS file "${file}". List a subject's files with {"action":"guc.materials","subject":…}.` };
    if (typeof id === "object") return id;
    const r = await t.sendFile(id);
    return r.sent ? `Sent ${r.name} to their Telegram. Say so in one short sentence.` : `${r.name} is ${Math.round(r.size / 1048576)} MB, over Telegram's 50 MB, so it wasn't sent: it's in Clem under GUC → CMS. Say so in one plain sentence.`;
  } catch (error) {
    return { error: (error instanceof GucError ? error.message : (error as Error)?.message) || "Telegram couldn't be reached right now." };
  }
}

// ---------- Corrections (docs/GUC-VPS-ENGINE.md → Corrections) ----------
const said = (d: Pick<HubDeadline, "code" | "title">) => `${d.code ? d.code + " " : ""}${d.title}`;
/** A rule as stored, from the model's: `message` keys an "ignore" to the message the item was read from. */
function toRule(r: { type: string; days?: number; from?: string; words?: string[]; message?: boolean } | undefined, item?: Pick<GucDeadline, "ref">): Rule {
  if (r?.type === "max_age") return { type: "max_age", days: r.days || 14 };
  if (r?.type === "ignore") return { type: "ignore", ...(r.from ? { from: r.from } : {}), ...(r.words?.length ? { words: r.words } : {}), ...(r.message && item?.ref ? { ref: item.ref } : {}) };
  return { type: "note" };
}
/** guc.correct "add": an item the person told Clem about that no post gave it (a quiz posted as a picture, one told in
 *  class). It is theirs: kept through every sync (core/guc/corrections.ts "add") until they remove it or a post brings
 *  the same item. */
async function addItem(ctx: GucToolContext, a: Record<string, any>, course: Resolved | undefined, list: HubDeadline[]): Promise<string | { error: string }> {
  if (!course) return { error: 'guc.correct add: say which course: "subject".' };
  if (!a.date) return { error: 'guc.correct add: give "date" (YYYY-MM-DD), and "time" (HH:MM) when known.' };
  const title = nameOnly(String(a.title || a.item).trim()).slice(0, 80);
  const at = a.time ? /^(\d{1,2}):(\d{2})$/.exec(a.time) : null;
  const due = new Date(cairoInstant(+a.date.slice(0, 4), +a.date.slice(5, 7), +a.date.slice(8, 10), at ? +at[1] : 23, at ? +at[2] : 59)).toISOString();
  const kind = a.kind || (/quiz/i.test(title) ? "quiz" : /exam|midterm|final/i.test(title) ? "exam" : /assignment|sheet|homework/i.test(title) ? "assignment" : "other");
  const item: GucDeadline = { id: "you-" + fingerprintId(course.courseKey + "|" + title.toLowerCase()), courseKey: course.courseKey, title, due, source: "you", kind, timeKnown: !!at, ...(a.place ? { place: a.place } : {}), ...(a.note ? { note: a.note } : {}) };
  // Already there under the same quiz/assignment: that one is corrected instead, so Coming up never holds it twice.
  const same = list.find((d) => d.courseKey === course.courseKey && fingerprint(d) === fingerprint(item));
  if (same) return correctItem(ctx, { ...a, do: "edit", item: same.id, title: undefined }, course, Date.now());
  const done = await ctx.engine.correct({ kind: "add", itemId: item.id, fingerprint: fingerprint(item), courseKey: course.courseKey, patch: { item }, label: `Added ${course.code ? course.code + " " : ""}${title} (${whenText(due, !!at)}${a.place ? ", " + a.place : ""}) to Coming up` }, { put: item });
  return `${done.label}. It holds through every sync. Tell them in one plain sentence ("undo that" takes it out).`;
}
const fingerprintId = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(16).padStart(8, "0"); };
/** guc.correct: one item removed, edited, marked done, annotated or brought back, and what it taught kept as a rule. */
async function correctItem(ctx: GucToolContext, a: Record<string, any>, course: Resolved | undefined, now: number): Promise<string | { error: string }> {
  if (a.what === "grade" || a.what === "class" || a.what === "announcement" || a.what === "midterm") return correctRecord(ctx, a, a.what, course);
  const e = ctx.engine, list = await e.deadlines();
  if (a.do === "restore") return restore(ctx, a.item, list, course);
  if (a.do === "add") return addItem(ctx, a, course, list);
  const found = findItem(list, a.item, course);
  if ("error" in found) return a.do === "edit" && a.date ? { error: found.error + ` If it isn't in Coming up at all, add it: the same request with "do":"add".` } : found;
  // An exam seat is the portal's own record: an edit changes Clem's copy (what it shows and reminds from), not the portal.
  const portal = found.source === "portal" || found.id.startsWith("exam-");
  const stored = portal ? undefined : (await e.trackedItems()).find((d) => d.id === found.id);
  const base: GucDeadline = stored || { id: found.id, courseKey: found.courseKey, title: found.title, due: found.due, source: found.source, ...(found.kind ? { kind: found.kind } : {}) };
  const common = { itemId: found.id, ...(stored?.ref ? { sourceRef: stored.ref } : {}), ...(portal ? {} : { fingerprint: fingerprint(base) }), ...(found.courseKey ? { courseKey: found.courseKey } : {}), ...(stored ? { before: stored } : {}) };
  const when = whenText(found.due, found.timeKnown !== false);
  let done: Correction;
  if (a.do === "remove") {
    // One of two copies of the same thing removed: the other one stays.
    const copy = !portal && list.some((d) => d.id !== found.id && d.courseKey === found.courseKey && fingerprint(d) === fingerprint(base));
    done = await e.correct({ ...common, kind: "hide", patch: { ...(a.why ? { why: a.why } : {}), ...(copy ? { copy: true } : {}) }, label: `Removed ${said(found)} (${when}) from Coming up` }, portal ? {} : { drop: found.id });
  } else if (a.do === "done") done = await e.correct({ ...common, kind: "done", patch: {}, label: `Marked ${said(found)} (${when}) done` });
  else if (a.do === "note") {
    if (!a.note) return { error: 'guc.correct note: give "note" (their words).' };
    done = await e.correct({ ...common, kind: "note", patch: { note: a.note }, label: `Added a note to ${said(found)}: "${a.note}"` });
  } else {
    if (!a.title && !a.date && a.time === undefined && a.place === undefined) return { error: "guc.correct edit: give title, date, time or place." };
    // A name without the course code: Coming up shows the course beside it.
    if (a.title) a = { ...a, title: nameOnly(a.title) };
    const c = cairo(Date.parse(base.due)), timed = base.timeKnown !== false && c.time !== "23:59";
    const day = a.date || c.ymd, time = a.time === "" ? undefined : a.time || (timed ? c.time : undefined);
    const dueMoved = !!a.date || a.time !== undefined;
    const at = time ? /^(\d{1,2}):(\d{2})$/.exec(time)! : null;
    const due = new Date(cairoInstant(+day.slice(0, 4), +day.slice(5, 7), +day.slice(8, 10), at ? +at[1] : 23, at ? +at[2] : 59)).toISOString();
    const patch = { ...(a.title ? { title: a.title } : {}), ...(dueMoved ? { due, timeKnown: !!at } : {}), ...(a.place !== undefined ? { place: a.place } : {}) };
    const changes = [a.title ? `now "${a.title}"` : "", dueMoved ? `now ${whenText(due, !!at)}` : "", a.place !== undefined ? (a.place ? `in ${a.place}` : "no place") : ""].filter(Boolean).join(", ");
    const draft: Correction = { id: "draft", kind: "edit", at: now, label: "", ...common, patch };
    const after = stored ? applyCorrections([stored], [draft], { now })[0] : undefined;
    done = await e.correct({ ...common, kind: "edit", patch, label: `Changed ${said(found)} (was ${when}): ${changes}` }, after ? { put: after } : {});
  }
  // What it taught: the rule the model named, else the stale-mail rule when that was the mistake, else its sentence.
  const rule = a.rule ? toRule(a.rule, stored) : a.do === "remove" && stored ? staleRule(stored, now) : undefined;
  let learned = "";
  if (rule || a.learn) {
    const r = rule || { type: "note" as const }, text = a.learn || ruleSentence(r), scope = r.type !== "max_age" ? found.courseKey || undefined : undefined;
    // The same rule twice is kept once.
    const known = (await e.corrections()).some((c) => c.kind === "rule" && c.courseKey === scope && JSON.stringify(c.patch.rule) === JSON.stringify(r) && (r.type !== "note" || c.label === text));
    if (!known) await e.correct({ kind: "rule", ...(r.type !== "max_age" && found.courseKey ? { courseKey: found.courseKey } : {}), patch: { rule: r, text }, label: text });
    learned = ` Clem learned: ${text}`;
  }
  return `${done.label}${portal && a.do === "edit" ? " in Clem's copy (the portal's own record is unchanged; Clem shows and reminds from this)" : ""}. It holds through every sync.${learned} Tell them what you changed in one plain sentence ("undo that" brings it back).`;
}

/** guc.correct on the portal's own records (owner, 2026-11-15): a grade, a class, an announcement or a midterm hidden,
 *  edited or annotated in Clem's copy (core/guc/corrections.ts applyRecordCorrections). The portal keeps its record. */
async function correctRecord(ctx: GucToolContext, a: Record<string, any>, target: RecordTarget, course: Resolved | undefined) {
  const e = ctx.engine, raw = await recordsOf(e, target, course);
  const words = String(a.item).toLowerCase().replace(/[^a-z0-9: ]+/g, " ").split(/\s+/).filter((w) => w.length > 1);
  const text = (r: Rec) => r.label.toLowerCase();
  const fixes = (await e.corrections()).filter((c) => c.patch?.target === target);
  if (a.do === "restore") {
    const mine = fixes.filter((c) => c.itemId === a.item || (words.length > 0 && words.every((w) => c.label.toLowerCase().includes(w))));
    if (!mine.length) return { error: `No change to a ${target} matching "${a.item}" is in force. guc.corrections lists them.` };
    for (const c of [...mine].reverse()) await e.uncorrect(c.id);
    return `Brought back: ${mine.map((c) => c.label).join("; ")} is undone; Clem shows the portal's record again. Say so in one plain sentence.`;
  }
  let hits = raw.filter((r) => r.id === a.item);
  if (!hits.length) hits = raw.filter((r) => words.every((w) => text(r).includes(w)));
  if (target === "class" && a.day) hits = hits.filter((r) => r.label.toLowerCase().includes(String(a.day).toLowerCase().slice(0, 3)));
  if (!hits.length) return { error: `No ${target} matches "${a.item}"${a.day ? ` on ${a.day}` : ""}. ${raw.slice(0, 12).map((r) => `${r.id}: ${r.label}`).join("; ") || "There are none."}` };
  if (hits.length > 1 && !(target === "grade" && a.do !== "edit")) {
    if (hits.length > 6 || a.do === "edit") return { error: `"${a.item}" matches ${hits.length}: ${hits.slice(0, 8).map((r) => `${r.id}: ${r.label}`).join("; ")}. Send the one meant ("item": its id).` };
  }
  const changed: string[] = [];
  for (const r of target === "grade" && a.do !== "edit" ? hits : hits.slice(0, 1)) {
    const common = { itemId: r.id, ...(r.courseKey ? { courseKey: r.courseKey } : {}) };
    if (a.do === "remove") changed.push((await e.correct({ ...common, kind: "hide", patch: { target, ...(a.why ? { why: a.why } : {}) }, label: `Hid ${r.label} in Clem's copy` })).label);
    else if (a.do === "note") {
      if (!a.note) return { error: 'guc.correct note: give "note" (their words).' };
      changed.push((await e.correct({ ...common, kind: "note", patch: { target, note: a.note }, label: `Added a note to ${r.label}: "${a.note}"` })).label);
    } else if (a.do === "done") {
      if (target !== "announcement") return { error: '"done" is for an announcement (read); remove, edit or note the others.' };
      changed.push((await e.correct({ ...common, kind: "done", patch: { target }, label: `Marked ${r.label} read` })).label);
    } else {
      const set = target === "grade" ? (a.grade ? (/^\d+(\.\d+)?$/.test(a.grade) ? { numeric: Number(a.grade) } : { letter: a.grade }) : {})
        : target === "midterm" ? (a.grade ? { grade: a.grade } : {})
        : target === "class" ? { ...(a.day ? { day: a.day } : {}), ...(a.start ? { start: a.start } : {}), ...(a.end ? { end: a.end } : {}), ...(a.place !== undefined ? { location: a.place } : {}), ...(a.title ? { name: a.title } : {}) }
        : a.note ? { text: a.note } : {};
      if (!Object.keys(set).length) return { error: `guc.correct edit of a ${target}: give ${target === "grade" || target === "midterm" ? '"grade"' : target === "class" ? '"day", "start", "end" or "place"' : '"note" (the new text)'}.` };
      const was = Object.keys(set).map((k) => `${k} ${String(r.values[k] ?? "none")}`).join(", ");
      changed.push((await e.correct({ ...common, kind: "edit", patch: { target, set }, label: `Changed ${r.label} in Clem's copy to ${Object.values(set).join(", ")} (the portal says ${was})` })).label);
    }
  }
  return `${changed.join("; ")}. The portal's own record is unchanged; Clem shows, plans around and reminds from its copy, and this holds through every sync. Tell them what you changed in one plain sentence ("undo that" brings it back).`;
}
type Rec = { id: string; label: string; courseKey?: string; values: Record<string, unknown> };
/** The records as the portal has them (before the person's changes: those are matched by id). */
async function recordsOf(e: Engine, target: RecordTarget, course?: Resolved): Promise<Rec[]> {
  const code = course ? (await e.db.query<{ code: string }>("select code from guc_courses where owner_id = $1 and course_key = $2", [e.owner, course.courseKey]))[0]?.code?.replace(/\s+/g, "").toLowerCase() : undefined;
  const mine = (c: string) => !code || c.replace(/\s+/g, "").toLowerCase() === code;
  if (target === "grade") {
    const rows = await e.db.query<{ grade_id: string; semester: string; code: string; name: string; numeric_grade: number | null; letter: string }>("select grade_id, semester, code, name, numeric_grade, letter from guc_grades where owner_id = $1", [e.owner]);
    return rows.filter((r) => mine(r.code)).map((r) => ({ id: r.grade_id, label: `your ${r.code} ${r.name} grade (${r.semester})`, values: { letter: r.letter, numeric: r.numeric_grade } }));
  }
  if (target === "class") {
    const rows = await e.db.query<{ slot_id: string; day: string; starts: string; ends: string; code: string; name: string; kind: string; location: string }>("select slot_id, day, starts, ends, code, name, kind, location from guc_schedule_slots where owner_id = $1", [e.owner]);
    return rows.filter((r) => mine(r.code)).map((r) => ({ id: r.slot_id, label: `${r.code} ${r.kind} on ${r.day} ${r.starts}–${r.ends}${r.location ? " in " + r.location : ""}`, values: { day: r.day, start: r.starts, end: r.ends, location: r.location, name: r.name } }));
  }
  if (target === "announcement") {
    const rows = await e.db.query<{ announcement_id: string; course_key: string; body: string }>(`select announcement_id, course_key, body from guc_announcements where owner_id = $1${course ? " and course_key = $2" : ""} order by first_seen desc limit 200`, course ? [e.owner, course.courseKey] : [e.owner]);
    return rows.map((r) => ({ id: r.announcement_id, courseKey: r.course_key, label: `the announcement "${r.body.replace(/\s+/g, " ").slice(0, 60)}"`, values: { text: r.body } }));
  }
  const [row] = await e.db.query<{ data: { midterms?: { id: string; code: string; course: string; grade: string }[] } }>("select data from guc_snapshots where owner_id = $1 order by id desc limit 1", [e.owner]);
  return (row?.data.midterms || []).filter((m) => mine(m.code)).map((m) => ({ id: m.id, label: `your ${m.code} midterm grade`, values: { grade: m.grade } }));
}
/** "Bring it back": the corrections in force on an item (listed or removed) are lifted, newest first. */
async function restore(ctx: GucToolContext, item: string, list: HubDeadline[], course?: Resolved) {
  const e = ctx.engine, fixes = (await e.corrections()).filter((c) => c.kind !== "rule" && c.kind !== "link" && (!course || c.courseKey === course.courseKey));
  const found = findItem(list, item, course);
  let mine = "error" in found ? [] : fixes.filter((c) => matches(c, found));
  if (!mine.length) {
    // A removed item isn't in Coming up: find it by its correction (its id, or the words of what it was).
    const words = item.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w.length > 1);
    const hit = [...fixes].reverse().find((c) => c.itemId === item || (words.length > 0 && words.every((w) => c.label.toLowerCase().includes(w))));
    mine = hit ? fixes.filter((c) => c.itemId === hit.itemId) : [];
  }
  if (!mine.length) return { error: `No correction of "${item}" is in force. guc.corrections lists them.` };
  for (const c of [...mine].reverse()) await e.uncorrect(c.id);
  return `Brought back: ${mine.map((c) => c.label).join("; ")} is undone, and it shows as Clem read it. Say so in one plain sentence.`;
}
/** guc.reread: a course's texts (or one message) read again for dates, quietly. */
async function reread(ctx: GucToolContext, message: string | undefined, course: Resolved | undefined, need: () => Promise<Resolved | { error: string }>) {
  const e = ctx.engine;
  let courseKey = course?.courseKey, ids: string[] | undefined, note = "";
  if (message) {
    const [post] = await e.db.query<{ course_key: string }>("select course_key from guc_announcements where owner_id = $1 and announcement_id = $2", [e.owner, message]);
    const mail = post ? undefined : (await e.mail()).items.find((m) => m.id === message);
    if (!post && !mail) return { error: `No mail or announcement has the id "${message}". guc.mail and guc.announcements list them.` };
    if (post) { courseKey ||= post.course_key; ids = [message]; }
    else {
      ids = [mailTextId(mail!.id)];
      if (Date.parse(mail!.received) < (ctx.now ?? Date.now()) - 21 * 864e5) note = ` That mail is from ${mail!.received.slice(0, 10)}, over three weeks old, so Clem takes no dates from it.`;
    }
  }
  if (!courseKey) { const c = await need(); if ("error" in c) return c; courseKey = c.courseKey; }
  const name = course ? label(course) : (await e.courses()).find((c) => c.key === courseKey)?.code || "that course";
  const count = async () => (await e.deadlines()).filter((d) => d.courseKey === courseKey && !d.done && d.source !== "portal").length;
  const was = await count();
  if (!(await waitForGuc(e.reread(courseKey, ids)))) return stillReading(course);
  const is = await count();
  return `Read ${message ? "that message" : `${name}'s posts and mail`} again for dates: ${name} has ${is} upcoming item${is === 1 ? "" : "s"} (was ${was}).${note} Corrections still hold. Say so plainly.`;
}
/** guc.link: which GUC course a subject is linked to, fixed (or unlinked); "undo that" links it back. */
async function relink(ctx: GucToolContext, subjectArg: string, courseArg: string) {
  const e = ctx.engine, [links, courses] = await Promise.all([e.links(), e.courses()]);
  const s = subjectArg.trim().replace(/^@/, "").toLowerCase();
  const subject = ctx.subjects.find((x) => x.id === subjectArg) || ctx.subjects.find((x) => x.name.toLowerCase() === s) || ctx.subjects.find((x) => x.name.toLowerCase().includes(s));
  if (!subject) return { error: `No subject matches "${subjectArg}".` };
  const was = links.find((l) => l.subjectId === subject.id);
  if (/^(none|no course|unlink)$/i.test(courseArg.trim())) {
    if (!was) return `${subject.name} isn't linked to a GUC course. Say so.`;
    await e.unlink(subject.id);
    await e.correct({ kind: "link", courseKey: was.courseKey, patch: { subjectId: subject.id, from: was.courseKey }, label: `Unlinked ${subject.name} from ${was.code}` });
    return `Unlinked ${subject.name} from ${was.code}. Say so in one plain sentence.`;
  }
  const c = resolveSubject(courseArg, { links: [], courses, subjects: [] });
  if (!c || "error" in c) return c || { error: `No GUC course matches "${courseArg}".` };
  if (was?.courseKey === c.courseKey) return `${subject.name} is already linked to ${c.code}. Say so.`;
  await e.link(subject.id, c.courseKey);
  await e.correct({ kind: "link", courseKey: c.courseKey, patch: { subjectId: subject.id, ...(was ? { from: was.courseKey } : {}), to: c.courseKey }, label: `Linked ${subject.name} to ${c.code}${was ? ` (was ${was.code})` : ""}` });
  return `Linked ${subject.name} to ${c.code} ${c.name}${was ? ` instead of ${was.code}` : ""}; Clem reads it now. Say so in one plain sentence.`;
}
