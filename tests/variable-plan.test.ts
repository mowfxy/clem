// The variable plan (owner, 2026-12-24): a course's plan Clem makes from the person's answers and keeps up to date by
// itself. The AI decides everything; these check that it is asked when the course changes and not otherwise, gets the
// news in full, never loses any when a call fails, and that what it decides lands in the plan and can be undone.
import test from "node:test";
import assert from "node:assert/strict";
import { applyUpdate, dayLimit, loadText, mergeVariable, newPlan, planContext, readPlanBlock, undoUpdate, type PlanDraft, type SpacePlan } from "../core/plans.ts";
import { commitPlanBlock } from "../core/workspace/apply.ts";
import { applyEdit } from "../core/workspace-edit.ts";
import { clemSkillsFor, plansPlaybook, variablePlaybook } from "../core/clem-skills.ts";
import { readCommand } from "../core/commands.ts";
import { applyAction, undoAction } from "../core/proactivity/actions.ts";
import { snapshotOf } from "../core/proactivity/snapshot.ts";
import { cairoAt } from "../core/proactivity/settings.ts";
import { telegramPrompt } from "../core/telegram/thread.ts";
import { PLAN_REVIEW_GUIDE, readReviews, upcomingChange, variablePlanOpen, variablePlans } from "../core/variable-plan.ts";
import { Engine } from "../desktop/engine/index.ts";
import { host as fakeHost } from "./guc-fake.ts";

const SPACE = { id: "circuits", name: "Electric Circuits", kind: "subject" as const, description: "", memory: "", sources: [] };
const draft = (variable: unknown = { minutes: 60, days: ["sat", "Monday", 3], total: "2 hours", aim: "every lecture" }) => readPlanBlock(JSON.stringify({ action: "create", title: "Circuits", variable, tasks: [
  { id: "q3", title: "Quiz 3", due: "2026-12-30", kind: "milestone" }, { id: "a", title: "Review lecture 7", due: "2026-12-26", minutes: 45, for: "q3" },
  { id: "b", title: "Review lecture 8", due: "2026-12-27", minutes: "1h", for: "Quiz 3" }, { id: "c", title: "Lecture 9 notes", due: "2026-12-28" }] }))! as PlanDraft & { action: "create" };

test("a variable plan block: its settings are read as the model writes them, and stamped when saved", () => {
  const d = draft();
  assert.deepEqual(d.variable, { minutes: 60, days: [1, 3, 6], total: 120, aim: "every lecture" });
  assert.deepEqual(d.tasks.map((t) => t.minutes), [undefined, 45, 60, undefined]);
  const p = newPlan("circuits", d, 5000, "p");
  assert.equal(p.variable!.since, 5000);
  assert.equal(p.variable!.totalAt, 5000);
  assert.equal(newPlan("circuits", draft(false), 5000, "p").variable, undefined);
  assert.deepEqual(mergeVariable(p.variable, { days: null, notes: "slow reader" }, 9000), { minutes: 60, total: 120, aim: "every lecture", totalAt: 5000, since: 5000, notes: "slow reader" });
});

test("skipping a quiz takes its open work with it, by id or by name, and it is remembered; undo brings all of it back", () => {
  const p = newPlan("circuits", draft(), 1, "p");
  p.tasks[1].done = 7;
  for (const id of ["q3", "quiz 3"]) {
    const r = applyUpdate(p, { action: "update", summary: "Skipping quiz 3", changes: [{ op: "skip", id }] }, 2);
    assert.deepEqual(r.plan.tasks.map((t) => t.id), ["a", "c"], "what was already done stays, and so does other work");
    assert.deepEqual(r.plan.variable!.skipped, ["Quiz 3"]);
    const back = undoUpdate(r.plan, r.snapshot!)!;
    assert.deepEqual([back.tasks, back.variable], [p.tasks, p.variable]);
  }
});

test("a manual plan becomes a variable one with its tasks kept as theirs, and back; replacing keeps the settings", () => {
  const manual = newPlan("circuits", { title: "Midterm", tasks: [{ id: "m", title: "Sheet 4", due: "2026-12-26" }] }, 1, "p");
  const on = applyUpdate(manual, readPlanBlock('{"action":"update","variable":{"minutes":60},"changes":[]}') as any, 2);
  assert.equal(on.applied, 1);
  assert.equal(on.plan.tasks[0].own, true);
  const off = applyUpdate(on.plan, readPlanBlock('{"action":"update","variable":false}') as any, 3).plan;
  assert.equal(off.variable, undefined);
  assert.equal(off.tasks.length, 1);
  const w = { spaces: [SPACE], plans: [on.plan] } as any;
  const again = (v: string) => commitPlanBlock(w, readPlanBlock(`{"action":"replace","title":"New"${v},"tasks":[{"title":"x"}]}`)!, "circuits", { now: 9, uid: () => "n" }).state.plans[0];
  assert.equal(again("").variable!.minutes, 60);
  assert.equal(again(',"variable":{"total":180}').variable!.minutes, 60);
  assert.equal(again(',"variable":false').variable, undefined);
});

test("the days are seen over every subject together, against the person's one daily limit", () => {
  const spaces = [SPACE, { ...SPACE, id: "math", name: "Math" }], c = newPlan("circuits", draft(), 1, "p");
  const m = newPlan("math", { title: "Math", tasks: [{ id: "x", title: "Chapter 5", due: "2026-12-27", minutes: 90 }] }, 1, "q");
  const text = loadText(spaces, [c, m], "2026-12-24");
  assert.match(text, /at most 2 h a day/);
  assert.match(text, /Sun 2026-12-27: Electric Circuits: Review lecture 8 ~60m; Math: Chapter 5 ~90m = ~2 h 30 min \(OVER their limit\)/);
  assert.equal(dayLimit([c, { variable: { total: 60, totalAt: 99 } }]), 60, "the newest number they said");
  assert.match(planContext(spaces, [c, m], null), /VARIABLE plan "Circuits"[\s\S]*goes by: about 1 h on this subject a study day; study days: Sat, Mon, Wed/);
  assert.doesNotMatch(planContext(spaces, [m], null), /WORK ALREADY PLANNED/, "ordinary plans cost nothing more");
});

test("said in any chat: edit.plan skips a quiz, changes the settings, and adds the person's own work", () => {
  const w = { spaces: [SPACE], files: [], plans: [newPlan("circuits", draft(), 1, "p")] } as any;
  const run = (args: object) => applyEdit(w, { action: "edit.plan", space: "Electric Circuits", ...args } as any, { now: 5, uid: () => "u" }) as any;
  const r = run({ changes: [{ op: "skip", task: "quiz 3" }], summary: "Skipping quiz 3" });
  assert.deepEqual(r.state.plans[0].tasks.map((t: any) => t.id), ["c"], JSON.stringify(r));
  assert.equal(r.state.plans[0].history.at(-1).summary, "Skipping quiz 3");
  assert.deepEqual(run({ changes: [{ op: "skip", task: "Quiz 9" }] }).state.plans[0].variable.skipped, ["Quiz 9"], "one not planned yet is never planned");
  assert.equal(run({ variable: { paused: true } }).state.plans[0].variable.paused, true);
  const added = run({ changes: [{ op: "add", title: "My summary", due: "2026-12-29", minutes: 30, for: "Quiz 3" }] }).state.plans[0].tasks.at(-1);
  assert.deepEqual([added.own, added.minutes, added.for], [true, 30, "q3"]);
  assert.ok(run({ changes: [] }).error);
});

test("/variable-plan brings its playbook, keeps it while the person answers, and lets go once the plan is made", () => {
  assert.equal(readCommand("/variable-plan circuits")!.command.id, "variable-plan");
  assert.equal(readCommand("/plan circuits")!.command.id, "plan");
  const asked = [{ role: "user", content: "/variable-plan circuits" }, { role: "assistant", content: "How long a day?" }, { role: "user", content: "2 hours, not Fridays" }];
  assert.equal(variablePlanOpen(asked), true);
  assert.equal(variablePlanOpen([...asked, { role: "assistant", content: "Done\n```plan\n{}\n```" }, { role: "user", content: "thanks" }]), false);
  assert.equal(variablePlanOpen([{ role: "user", content: "hi" }]), false);
  assert.ok(clemSkillsFor("2 hours, not Fridays", { variable: true }).some((s) => s.id === "variable-plan"));
  assert.ok(!clemSkillsFor("make a plan for my midterm").some((s) => s.id === "variable-plan"));
  const base = { spaces: [SPACE], plans: [], now: cairoAt("2026-12-24", "10:00"), history: [] } as any;
  assert.ok(telegramPrompt({ ...base, text: "/variable-plan circuits" }).includes(variablePlaybook()));
  assert.ok(!telegramPrompt({ ...base, text: "what's on today" }).includes(variablePlaybook()));
  assert.match(plansPlaybook(), /"op":"skip"/);
});

test("a review is applied to the plan as it is, and undone without losing what was done meanwhile", () => {
  const plan = newPlan("circuits", draft(), 1, "p"), w = { plans: [plan], files: [], spaces: [SPACE], memory: "", automations: [] } as any;
  const r = applyAction(w, { type: "plan_review", spaceId: "circuits", planId: "p", at: 9, summary: "Planned quiz 4", changes: [{ op: "add", id: "q4", title: "Quiz 4", kind: "milestone", due: "2027-01-05" }, { op: "add", id: "n", title: "Lecture 10", due: "2027-01-02", for: "q4" }, { op: "edit", id: "a", due: "2026-12-27" }, { op: "remove", id: "c" }] }, { now: 9 }) as any;
  const next: SpacePlan = r.state.plans[0];
  assert.deepEqual([next.tasks.length, next.variable!.reviewed, next.tasks.find((t) => t.id === "n")!.for], [5, 9, "q4"]);
  next.tasks.find((t) => t.id === "a")!.done = 10;
  const back: SpacePlan = undoAction(r.state as any, r.undo).plans![0];
  assert.deepEqual(back.tasks.map((t) => [t.id, t.due, !!t.done]), [["q3", "2026-12-30", false], ["a", "2026-12-26", true], ["b", "2026-12-27", false], ["c", "2026-12-28", false]]);
  assert.deepEqual(back.variable!.undone, ["Planned quiz 4"]);
});

test("the AI's answer: a day already over becomes today, nonsense is left out, and an unreadable one is no answer", () => {
  const snap = snapshotOf({ spaces: [SPACE], plans: [newPlan("circuits", draft(), 1, "p")] }), plans = variablePlans(snap);
  const read = (x: unknown) => readReviews(JSON.stringify(x), plans, "2026-12-24");
  const [r] = read({ plans: [{ plan: "p", summary: "s", changes: [{ op: "edit", id: "a", due: "2026-12-01" }, { op: "fly" }, { op: "skip", id: "q3" }] }] })!;
  assert.deepEqual(r.changes, [{ op: "edit", id: "a", due: "2026-12-24" }, { op: "remove", id: "q3" }, { op: "remove", id: "a" }]);
  assert.deepEqual(read({ plans: [] }), []);
  assert.equal(readReviews("Sorry, I can't", plans, "2026-12-24"), null);
  const was = { x: "2026-12-30T10:00:00Z|Quiz", y: "2026-12-01T10:00:00Z|Old" }, now = Date.parse("2026-12-24T00:00:00Z");
  assert.deepEqual(upcomingChange(was, {}, now), { changed: true, gone: ["Quiz"] });
  assert.equal(upcomingChange(was, { x: was.x }, now).changed, false, "a day that simply passed is not a change");
});

const T = cairoAt, OWNER = "var-owner";
async function open(variable: object = {}) {
  const clock = { t: T("2026-12-24", "10:00") }, h = fakeHost(), calls: { system: string; user: string }[] = [], reviews = () => calls.filter((c) => c.system === PLAN_REVIEW_GUIDE);
  const plan = { ...newPlan("circuits", draft(), clock.t, "p1") };
  Object.assign(plan.variable!, variable);
  const ws: any = { spaces: [SPACE], plans: [plan], chats: [{ id: "main", kind: "main", messages: [] }], files: [], studySets: [], automations: [], memory: "" };
  const answer = { text: '{"plans":[]}' as string | Error };
  h.workspace = async () => ws;
  h.complete = async (r) => { calls.push(r); if (r.system !== PLAN_REVIEW_GUIDE) return "{}"; if (answer.text instanceof Error) throw answer.text; return answer.text; };
  const engine = await Engine.open(OWNER, h, { memory: true, jobs: false, clock: () => clock.t, http: async () => { throw Error("No network in this test."); } });
  h.speaker = engine.organizer;
  const db = engine.db;
  h.store.set("guc-" + OWNER, { username: "test", password: "test" });
  await db.query("insert into guc_account (owner_id, username, last_sync) values ($1, 'test', '2027-01-01')", [OWNER]);
  await db.query("insert into guc_courses (owner_id, course_key, course_id, season_id, season, code, name, active) values ($1, '20:70', 20, 70, 'Winter 2026', 'ELCT 301', 'Electric Circuits I', true)", [OWNER]);
  await db.query("insert into subject_links (owner_id, subject_id, course_key) values ($1, 'circuits', '20:70')", [OWNER]);
  await db.query("insert into guc_snapshots (owner_id, pages, data, seen, stats) values ($1, '{}', '{}', '{}', '{}')", [OWNER]);
  const event = (key: string, kind: string, detail: string, course = "20:70") => db.query("insert into guc_events (owner_id, event_key, kind, course_key, title, detail, created_at) values ($1, $2, $3, $4, $5, $6, $7)", [OWNER, key, kind, course, kind, detail, new Date(clock.t)]);
  const post = async (id: string, body: string) => { await db.query("insert into guc_announcements (owner_id, announcement_id, course_key, scope, body, first_seen) values ($1, $2, '20:70', 'course', $3, $4)", [OWNER, id, body, new Date(clock.t)]); await event("ann:" + id, "new_announcement", body.slice(0, 40)); };
  const quiz = (id: string, title: string, due: string) => db.query("insert into guc_deadlines (owner_id, deadline_id, course_key, title, due, source, kind) values ($1, $2, '20:70', $3, $4, 'announcement', 'quiz')", [OWNER, id, title, new Date(due)]);
  const drain = async () => { const inbox = await engine.organizer.inbox(); const results = inbox.apply.map((a) => { const r = applyAction(ws, a.action, { now: clock.t }) as any; if (!r.error) Object.assign(ws, r.state); return { key: a.key, ok: !r.error, undo: r.undo }; }); for (const r of inbox.revert) Object.assign(ws, undoAction(ws, r.undo, clock.t)); await engine.organizer.ack({ results, reverted: inbox.revert.map((r) => r.key), posts: inbox.posts.map((p) => p.id) }); return inbox; };
  await engine.organizer.sweep("event");
  return { engine, h, ws, clock, reviews, answer, event, post, quiz, drain, sweep: (m = 11) => { clock.t += m * 60_000; return engine.organizer.sweep("event"); }, close: () => engine.close() };
}
const PLANNED = JSON.stringify({ plans: [{ plan: "p1", summary: "Planned quiz 4", say: "Circuits quiz 4 is on Jan 5 and covers lectures 9 and 10; I put a review on Jan 3.", changes: [{ op: "add", id: "q4", title: "Quiz 4", kind: "milestone", due: "2027-01-05" }, { op: "add", id: "r4", title: "Review lectures 9 and 10", due: "2027-01-03", minutes: 60, for: "q4" }] }] });

test("a quiz is announced: the AI reads the whole post once, its plan is applied, told once, and undone in words", async () => {
  const n = await open();
  try {
    assert.equal(n.reviews().length, 0, "a plan just made is not looked at again");
    const body = "Dear all, " + "details ".repeat(60) + "Quiz 4 covers lectures 9 and 10.";
    n.answer.text = PLANNED;
    n.clock.t += 60_000;
    await n.post("x1", body); await n.quiz("d4", "Quiz 4", "2027-01-05T10:00:00Z");
    await n.sweep();
    assert.equal(n.reviews().length, 1);
    assert.match(n.reviews()[0].user, /covers lectures 9 and 10/, "the post in full, not the event's preview");
    assert.match(n.reviews()[0].user, /Coming up in the course:\n- Quiz 4 \(quiz\): 2027-01-05/);
    await n.sweep();
    assert.equal(n.reviews().length, 1, "waiting to be applied: not asked again");
    const inbox = await n.drain();
    assert.ok(n.ws.plans[0].tasks.some((t: any) => t.id === "r4" && t.for === "q4"));
    const told = [...n.h.briefs, ...inbox.posts.map((p) => p.content)].filter((x) => x.includes("I put a review on Jan 3"));
    assert.equal(told.length, 1, "told once");
    for (let i = 0; i < 4; i++) await n.sweep();
    assert.equal(n.reviews().length, 1, "nothing new in the course: no more calls");
    assert.ok(((await n.engine.organizer.undoByText("quiz 4")) as any).ok);
    await n.drain();
    assert.ok(!n.ws.plans[0].tasks.some((t: any) => t.id === "r4"));
    assert.deepEqual(n.ws.plans[0].variable.undone, ["Planned quiz 4"]);
  } finally { await n.close(); }
});

test("a failed or unreadable answer loses nothing: the same news goes again later, not at once", async () => {
  const n = await open();
  try {
    n.clock.t += 60_000;
    await n.post("x1", "Quiz 4 covers lectures 9 and 10.");
    for (const bad of [Error("offline"), "Sorry"]) {
      const before = n.reviews().length;
      n.answer.text = bad as string;
      await n.sweep(61);
      assert.equal(n.reviews().length, before + 1);
      await n.sweep();
      assert.equal(n.reviews().length, before + 1, "waits before it tries again");
    }
    n.answer.text = PLANNED;
    await n.sweep(61);
    assert.match(n.reviews().at(-1)!.user, /covers lectures 9 and 10/);
    assert.equal((await n.drain()).apply.length, 1);
  } finally { await n.close(); }
});

test("usage: files wait for the day's one check, other courses and paused plans cost nothing, and a day has a ceiling", async () => {
  const n = await open();
  try {
    n.clock.t += 60_000;
    await n.event("mat:m1", "new_material", "Lecture 10");
    await n.event("ann:other", "new_announcement", "Another course", "99:1");
    await n.sweep(); await n.engine.organizer.tick();
    assert.equal(n.reviews().length, 0);
    n.clock.t = T("2026-12-25", "04:00"); await n.engine.organizer.tick();
    assert.equal(n.reviews().length, 0);
    for (const hm of ["05:10", "05:20", "14:00", "22:00"]) { n.clock.t = T("2026-12-25", hm); await n.engine.organizer.tick(); }
    assert.equal(n.reviews().length, 1, "one check a day");
    assert.match(n.reviews()[0].user, /\[new material, 2026-12-24\]/);
    n.clock.t = T("2026-12-26", "06:00");
    for (let i = 0; i < 12; i++) { await n.post("p" + i, "News " + i); await n.sweep(); }
    assert.equal(n.reviews().length, 9, "at most eight that day");
    n.clock.t = T("2026-12-27", "06:00"); await n.engine.organizer.tick();
    for (const i of [8, 9, 10, 11]) assert.match(n.reviews().at(-1)!.user, new RegExp(`News ${i}\\b`), "what waited is all there the next day");
    n.ws.plans[0].variable.paused = true;
    await n.post("late", "More"); await n.sweep();
    n.clock.t = T("2026-12-28", "06:00"); await n.engine.organizer.tick();
    assert.equal(n.reviews().length, 10);
  } finally { await n.close(); }
});

test("a quiz they take off Coming up is a reason to look; one whose day passed is not", async () => {
  const n = await open();
  try {
    n.clock.t += 60_000;
    await n.quiz("d3", "Quiz 3", "2026-12-30T10:00:00Z"); await n.quiz("d2", "Quiz 2", "2026-12-24T12:00:00Z");
    await n.sweep();
    assert.equal(n.reviews().length, 1, "a quiz appeared");
    n.clock.t = T("2026-12-24", "20:00"); await n.sweep();
    assert.equal(n.reviews().length, 1);
    await n.engine.db.query("delete from guc_deadlines where deadline_id = 'd3'");
    await n.sweep();
    assert.equal(n.reviews().length, 2);
    assert.match(n.reviews()[1].user, /No longer coming up \(finished, removed or cancelled\): Quiz 3/);
  } finally { await n.close(); }
});
