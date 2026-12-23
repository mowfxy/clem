// What the person finished or removed stays so (owner, 2026-12-23): Clem reminded them of a submitted assignment at
// 07:30, in words written at midnight, and again from a plan's own copy of it; and three quizzes they had removed came
// back when a post repeated them.
import test from "node:test";
import assert from "node:assert/strict";
import { deadlinesText } from "../core/guc/ai-tools.ts";
import { applyCorrections, fingerprint, matches, settledText, type Correction } from "../core/guc/corrections.ts";
import type { GucDeadline } from "../core/guc/types.ts";
import { cairoAt } from "../core/proactivity/settings.ts";
import { Engine } from "../desktop/engine/index.ts";
import { runGucTool } from "../desktop/engine/ai-tools.ts";
import { host as fakeHost } from "./guc-fake.ts";

const OWNER = "fin-owner", T = cairoAt;
const A3: GucDeadline = { id: "a3", courseKey: "20:70", title: "Assignment 3", due: "2026-12-24T21:59:00.000Z", source: "announcement", kind: "assignment", timeKnown: false, ref: "post1" };

async function night(tasks: Record<string, unknown>[] = [], linked = true) {
  const clock = { t: T("2026-12-22", "20:00") }, h = fakeHost();
  const ws = { spaces: [{ id: "circuits", name: "Electric Circuits", kind: "subject", description: "", memory: "", sources: [] }],
    plans: [{ id: "p1", spaceId: "circuits", title: "Final plan", start: "2026-12-23", created: 1, updated: 1, rev: 1, tasks }], chats: [{ id: "main", kind: "main", messages: [] }], files: [], studySets: [], automations: [] };
  h.workspace = async () => ws;
  const engine = await Engine.open(OWNER, h, { memory: true, jobs: false, clock: () => clock.t, http: async () => { throw Error("No network in this test."); } });
  h.speaker = engine.organizer;
  const db = engine.db;
  h.store.set("guc-" + OWNER, { username: "test", password: "test" });
  await db.query("insert into guc_account (owner_id, username, last_sync) values ($1, 'test', '2027-01-01')", [OWNER]);
  await db.query("insert into guc_courses (owner_id, course_key, course_id, season_id, season, code, name, active) values ($1, '20:70', 20, 70, 'Winter 2026', 'ELCT 301', 'Electric Circuits I', true)", [OWNER]);
  if (linked) await db.query("insert into subject_links (owner_id, subject_id, course_key) values ($1, 'circuits', '20:70')", [OWNER]);
  await db.query("insert into guc_snapshots (owner_id, pages, data, seen, stats) values ($1, '{}', $2, '{}', '{}')", [OWNER, { deadlines: [A3] }]);
  await db.query("insert into guc_deadlines (owner_id, deadline_id, course_key, title, due, source, kind, time_known, source_ref) values ($1, 'a3', '20:70', 'Assignment 3', $2, 'announcement', 'assignment', false, 'post1')", [OWNER, A3.due]);
  await engine.organizer.setSettings({ level: "balanced", quiet: { on: true, from: "23:00", to: "07:30" } });
  const run = async (r: Record<string, unknown>) => { const out = await runGucTool({ engine, owner: OWNER, subjects: [], now: clock.t }, r); assert.equal(typeof out, "string", JSON.stringify(out)); return out; };
  return { engine, h, ws, clock, run, tick: async (day: string, hm: string) => { clock.t = T(day, hm); await engine.organizer.tick(); } };
}
const COPY = { id: "t1", title: "Assignment 3 deadline", due: "2026-12-24", kind: "milestone" };

test("submitted in the night: no reminder at 07:30, and none from a plan made after it with its own copy", async () => {
  const n = await night();
  try {
    await n.tick("2026-12-23", "00:00");
    assert.equal(n.h.briefs.length, 0, "nothing is written in quiet hours to be sent, out of date, when they end");
    n.clock.t = T("2026-12-23", "02:22");
    assert.match(String(await n.run({ action: "guc.correct", item: "Assignment 3", subject: "ELCT 301", do: "done" })), /^Marked ELCT 301 Assignment 3/);
    assert.match(String(await n.run({ action: "guc.deadlines", range: "all" })), /Assignment 3 .* · done \(they already finished it/, "the AI making a plan sees it is finished");
    n.ws.plans[0].tasks = [COPY];
    for (const hm of ["07:00", "07:30", "12:00", "21:00"]) await n.tick("2026-12-23", hm);
    await n.tick("2026-12-24", "21:00");
    assert.deepEqual([n.h.briefs, n.h.notices], [[], []], "nothing at all about it");
  } finally { await n.engine.close(); }
});

test("not finished: one reminder when quiet hours end, for Coming up's item, not a second for the plan's copy", async () => {
  const n = await night([COPY]);
  try {
    await n.tick("2026-12-23", "00:00");
    assert.equal(n.h.briefs.length, 0);
    await n.tick("2026-12-23", "07:30");
    await n.tick("2026-12-23", "07:40");
    assert.equal(n.h.briefs.length, 1);
    assert.match(n.h.briefs[0], /Coming up id a3\)/);
    assert.doesNotMatch(n.h.briefs[0], /plan-circuits/);
    assert.equal(n.h.notices.length, 1, "told once, at once");
  } finally { await n.engine.close(); }
});

test("a subject with no saved course link is told by its name, as the AI's tools do", async () => {
  const n = await night([COPY, { ...COPY, id: "t6", title: "Lab report" }], false);
  try {
    await n.run({ action: "guc.correct", item: "Assignment 3", subject: "ELCT 301", do: "done" });
    n.ws.spaces.push({ ...n.ws.spaces[0], id: "math", name: "Math 301" });
    n.ws.plans.push({ ...n.ws.plans[0], id: "p2", spaceId: "math", tasks: [{ ...COPY, id: "t4" }] });
    await n.tick("2026-12-23", "08:00");
    assert.equal(n.h.briefs.length, 1);
    assert.doesNotMatch(n.h.briefs[0], /plan-circuits-t1\)/);
    for (const id of ["plan-circuits-t6", "plan-math-t4"]) assert.ok(n.h.briefs[0].includes(id), id);
  } finally { await n.engine.close(); }
});

test("removed from Coming up, or ticked in the plan: the other side's copy is quiet too; undone, it is reminded again", async () => {
  const n = await night([COPY]);
  try {
    await n.run({ action: "guc.correct", item: "Assignment 3", subject: "ELCT 301", do: "remove" });
    await n.tick("2026-12-23", "08:00");
    assert.equal(n.h.briefs.length, 0, "removed: the plan's copy is quiet");
    await n.engine.organizer.tool({ action: "clem.undo" });
    n.ws.plans[0].tasks = [{ ...COPY, done: 1 }];
    await n.tick("2026-12-23", "08:10");
    assert.equal(n.h.briefs.length, 0, "ticked in the plan: Coming up's is quiet");
    n.ws.plans[0].tasks = [];
    await n.tick("2026-12-23", "08:20");
    assert.equal(n.h.briefs.length, 1);
  } finally { await n.engine.close(); }
});

test("other milestones are still reminded: another day, another name, another subject", async () => {
  const n = await night([{ ...COPY, id: "t2", title: "Lab report" }, { ...COPY, id: "t3", due: "2026-12-23" }]);
  try {
    await n.run({ action: "guc.correct", item: "Assignment 3", subject: "ELCT 301", do: "done" });
    n.ws.plans.push({ ...n.ws.plans[0], id: "p2", spaceId: "math", tasks: [{ ...COPY, id: "t4" }] });
    await n.tick("2026-12-23", "08:00");
    const said = n.h.briefs.join("\n");
    for (const id of ["plan-circuits-t2", "plan-circuits-t3", "plan-math-t4"]) assert.ok(said.includes(id), id);
  } finally { await n.engine.close(); }
});

test("quiet hours: something over before they end is still said then, and so is one while they read the main thread", async () => {
  const early = await night([{ id: "t5", title: "Bus to the exam", due: "2026-12-23", time: "06:30", kind: "milestone" }]);
  try {
    await early.tick("2026-12-23", "04:00");
    assert.equal(early.h.briefs.length, 1);
    assert.match(early.h.briefs[0], /Bus to the exam/);
    assert.doesNotMatch(early.h.briefs[0], /Coming up id a3/, "the one that can wait does");
    early.engine.organizer.present({ main: true });
    await early.engine.organizer.tick();
    assert.match(early.h.briefs[1], /Coming up id a3/, "awake and reading: said now, in the app");
  } finally { await early.engine.close(); }
});

const now = T("2026-12-21", "17:00");
const Q3: GucDeadline = { id: "q3", courseKey: "45:70", title: "Compensation Quiz 3", due: "2026-12-22T11:15:00.000Z", source: "announcement", kind: "quiz", timeKnown: true, ref: "post1" };
const fix = (kind: "hide" | "done", patch = {}): Correction => ({ id: "f", kind, at: now - 1, label: "Removed MATH 301 Compensation Quiz 3 (Tuesday 22 Dec at 13:15) from Coming up", itemId: Q3.id, sourceRef: "post1", fingerprint: fingerprint(Q3), courseKey: "45:70", patch, before: Q3 });

test("a new post repeating a removed or finished item changes nothing; one that moves it is news", () => {
  const again = { ...Q3, id: "new", ref: "post2" };
  assert.deepEqual(applyCorrections([again], [fix("hide")], { now }), []);
  assert.equal((applyCorrections([again], [fix("done")], { now, hub: true })[0] as { done?: boolean }).done, true);
  assert.equal(applyCorrections([{ ...again, due: "2026-12-23T11:15:00.000Z" }], [fix("hide")], { now }).length, 1, "moved: shown");
  assert.equal(applyCorrections([{ ...again, title: "Quiz 4" }], [fix("hide")], { now }).length, 1, "another quiz: shown");
  assert.equal(matches(fix("hide", { copy: true }), again), false, "one of two copies removed: the other stays");
  assert.equal(matches({ ...fix("hide"), before: undefined }, again), false);
});

test("the deadline reader is told what was removed or finished and is still ahead", () => {
  const said = settledText([fix("hide")], "45:70", now);
  assert.equal(said.length, 1);
  assert.match(said[0], /^Removed MATH 301 Compensation Quiz 3 .* leave it out\. Return it only if a post moves it/);
  assert.deepEqual(settledText([fix("hide")], "20:70", now), []);
  assert.deepEqual(settledText([fix("hide")], "45:70", now + 3 * 864e5), []);
});

test("one of two copies removed: the other one stays in Coming up", async () => {
  const n = await night();
  try {
    await n.engine.db.query("insert into guc_deadlines (owner_id, deadline_id, course_key, title, due, source, kind, time_known, source_ref) values ($1, 'a3b', '20:70', 'Assignment #3', $2, 'mail', 'assignment', false, 'mail1')", [OWNER, A3.due]);
    await n.run({ action: "guc.correct", item: "a3", do: "remove" });
    assert.deepEqual((await n.engine.deadlines()).map((d) => d.id), ["a3b"]);
  } finally { await n.engine.close(); }
});

test("a past deadline still reads as done, an open one as open", () => {
  const d = { ...A3, code: "ELCT 301" }, w = { from: 0, to: Infinity };
  assert.doesNotMatch(deadlinesText([d], w, now), /done/);
  assert.match(deadlinesText([d], w, Date.parse(A3.due) + 1), /· done /);
});
