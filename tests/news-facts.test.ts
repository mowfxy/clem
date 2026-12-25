// The facts Clem's news rests on (desktop/engine/organizer.ts, core/proactivity/known.ts): no mark, no grade; what the
// other machine read is not news; and, behind a switch, what Clem told, what is over and what the person removed.
// Everything the person should hear is still told: each test has that side too. All data is made up.
import test from "node:test";
import assert from "node:assert/strict";
import { diffSnapshots } from "../core/guc/diff.ts";
import { emptySnapshot } from "../core/guc/types.ts";
import { Engine } from "../desktop/engine/index.ts";
import { exportState, mergeState } from "../desktop/engine/organizer-sync.ts";
import { knownOf, knownText } from "../core/proactivity/known.ts";
import { reminderBrief } from "../desktop/engine/organizer.ts";
import { cairoAt } from "../core/proactivity/settings.ts";
import { host as fakeHost } from "./guc-fake.ts";

const T = (day: string, hm: string) => cairoAt(day, hm), SUN = "2026-11-15";
async function open(clock: { t: number }, owner = "facts-owner", messages: any[] = []) {
  const h = Object.assign(fakeHost(), { calls: [] as { system: string; user: string }[] });
  h.workspace = async () => ({ spaces: [{ id: "phys", name: "Physics", kind: "subject", description: "", memory: "", sources: [] }], plans: [], chats: [{ id: "main", kind: "main", messages }], files: [], studySets: [], automations: [] });
  h.complete = async (r) => { h.calls.push(r); return JSON.stringify({ levels: [...r.user.matchAll(/^(\d+)\. /gm)].map((m) => ({ i: +m[1], level: "notify", why: "News" })) }); };
  const engine = await Engine.open(owner, h, { memory: true, jobs: false, clock: () => clock.t });
  h.speaker = engine.organizer;
  return { engine, h, o: engine.organizer };
}
const event = (e: Engine, owner: string, key: string, kind: string, title: string, detail: string) => e.db.query("insert into guc_events (owner_id, event_key, kind, title, detail) values ($1, $2, $3, $4, $5)", [owner, key, kind, title, detail]);

test("a column still waiting for its mark is no grade; a 0 is, and so is the mark when it comes", () => {
  const seen = { courses: [], grades: false, schedule: false, portal: true }, at = (work: string, mid: string) => ({ ...emptySnapshot(), midterms: [{ id: "m1", course: "Physics PHYS 101", code: "PHYS 101", grade: mid }], coursework: [{ id: "c1", course: "Physics PHYS 101", code: "PHYS 101", entries: [{ name: "Quiz 1", elements: [{ name: "Question1", grade: work, professor: "" }] }] }] });
  const keys = (a: any, b: any) => diffSnapshots(a, b, seen).map((e) => e.detail);
  assert.deepEqual(keys(at("", ""), at("/ 10", "/ 40")), []);
  assert.deepEqual(keys(at("", ""), at("-", "-")), []);
  assert.deepEqual(keys(at("/ 10", "/ 40"), at("0 / 10", "0")), ["Physics PHYS 101 · 0", "Quiz 1 · 0 / 10"]);
  assert.deepEqual(keys(at("/ 10", "/ 40"), at("7 / 10", "31.5")), ["Physics PHYS 101 · 31.5", "Quiz 1 · 7 / 10"]);
});

test("an empty mark column an older version wrote down is not told; the 0 and the mark that comes later are", async () => {
  const clock = { t: T(SUN, "13:00") }, { engine, h, o } = await open(clock);
  try {
    await o.sweep("event");
    await event(engine, "facts-owner", "cw:aa:/ 10", "new_grade", "New mark in PHYS 101: Quiz 1", "Quiz 1 · Question1 · / 10");
    await o.sweep("event"); await o.tick();
    assert.equal(h.calls.length, 0, "no AI is asked about a grade that isn't there"); assert.equal(h.notices.length, 0);
    await event(engine, "facts-owner", "cw:bb:0 / 5", "new_grade", "New mark in PHYS 101: Quiz 2", "Quiz 2 · Question1 · 0 / 5");
    await o.sweep("event"); assert.equal(h.notices.length, 1);
    await event(engine, "facts-owner", "cw:aa:7 / 10", "new_grade", "New mark in PHYS 101: Quiz 1", "Quiz 1 · Question1 · 7 / 10");
    await o.sweep("event"); assert.equal(h.notices.length, 2);
  } finally { await engine.close(); }
});

test("a laptop back after two weeks asks no AI about what the server's sweeps read; what the server never read is told", async () => {
  const clock = { t: T(SUN, "13:00") }, vps = await open(clock), pc = await open(clock);
  const kinds: [string, string, string, string][] = [["ann:1", "new_announcement", "New announcement in PHYS 101", "Office hours are on Sunday at ten, room B2, as every week this term."], ["mail:1", "new_mail", "Email from Dr. A: PHYS 101 sheets", "The sheets of this week are the same as in the book, chapter 4."], ["mat:1", "new_material", "New in Physics PHYS 101: Sheet 4", "Exercise"], ["exam:1:a", "exam_posted", "Exam seat posted: PHYS 101", "Final · Sunday 10 - January - 2027 9:00:00 AM–11:00:00 AM · H1, seat A1"], ["dl:1", "deadline_added", "PHYS 101 Sheet: due Thursday", "Physics."]];
  try {
    await event(vps.engine, "facts-owner", "ann:0", "new_announcement", "New announcement in PHYS 101", "There before the server first looked: it never judged this one.");
    await vps.o.sweep("event"); await pc.o.sweep("event");
    // The server's AI finds none of it worth telling.
    vps.h.complete = async (r) => JSON.stringify({ levels: [...r.user.matchAll(/^(\d+)\. /gm)].map((m) => ({ i: +m[1], level: "silent", why: "Known" })) });
    for (const k of kinds) await event(vps.engine, "facts-owner", ...k);
    await vps.o.sweep("event");
    clock.t += 14 * 864e5;
    const state = await exportState(vps.engine.db, "facts-owner", clock.t);
    assert.ok(state.read!.includes("mat:1") && !state.read!.includes("ann:0"), JSON.stringify(state.read));
    await mergeState(pc.engine.db, "facts-owner", state);
    for (const k of kinds) await event(pc.engine, "facts-owner", ...k);
    await pc.o.sweep("event");
    assert.equal(pc.h.calls.length, 0);
    await event(pc.engine, "facts-owner", "ann:0", "new_announcement", "New announcement in PHYS 101", "There before the server first looked: it never judged this one.");
    await event(pc.engine, "facts-owner", "ann:2", "new_announcement", "New announcement in PHYS 101", "The lecture on Monday moves to H9 at noon, for everyone.");
    await pc.o.sweep("event");
    assert.match(pc.h.calls[0].user, /never judged this one/); assert.match(pc.h.calls[0].user, /moves to H9/);
    const { read: _r, ...old } = state; await mergeState(pc.engine.db, "facts-owner", old);
  } finally { await vps.engine.close(); await pc.engine.close(); }
});

test("news the server read but could not tell comes over as held, and is told here", async () => {
  const clock = { t: T(SUN, "13:00") }, vps = await open(clock), pc = await open(clock), k = ["ann:1", "new_announcement", "New announcement in PHYS 101", "The quiz moves to Monday at noon in H9, for everyone."] as const;
  try {
    await vps.o.sweep("event"); await pc.o.sweep("event");
    vps.h.speaker = undefined; await event(vps.engine, "facts-owner", ...k); await vps.o.sweep("event");
    await mergeState(pc.engine.db, "facts-owner", await exportState(vps.engine.db, "facts-owner", clock.t));
    await event(pc.engine, "facts-owner", ...k); clock.t += 10 * 60_000;
    await pc.o.sweep("event"); await pc.o.tick();
    assert.equal(pc.h.notices.length, 1);
  } finally { await vps.engine.close(); await pc.engine.close(); }
});

const CHANGES = [
  { key: "exam:old", kind: "exam_posted", title: "Exam seat posted: PHYS 101", detail: "Normal · Sunday 18 - October - 2026 12:15:00 PM–12:55:00 PM · H1, seat A1" },
  { key: "exam:next", kind: "exam_posted", title: "Exam seat posted: PHYS 101", detail: "Final · Sunday 10 - January - 2027 9:00:00 AM–11:00:00 AM · H1, seat A2" },
  { key: "exam:today", kind: "exam_posted", title: "Exam seat posted: PHYS 101", detail: "Normal · Sunday 15 - November - 2026 12:30:00 PM–1:30:00 PM · H1, seat A3" },
  { key: "mail:me", kind: "new_mail", title: "Email from Sam Example: Lab swap", detail: "Can I swap labs?" },
  { key: "mail:other", kind: "new_mail", title: "Email from Sam Other: Lab swap", detail: "Yes, come on Monday." },
] as any[];

test("the facts: an exam that is over, a mail from their own name, what was told, finished and removed; nothing else is marked", () => {
  const now = T(SUN, "13:00"), k = knownOf({ now, changes: CHANGES, username: "sam.example", lastAt: now - 14 * 864e5,
    messages: [{ role: "assistant", own: "sweep:1", content: "Quiz 2 moved to [Monday](x).", at: now - 864e5 }, { role: "assistant", content: "An answer, not news", at: now - 864e5 }, { role: "user", content: "ok", at: now }],
    settled: [{ title: "Quiz 1", due: new Date(now + 864e5).toISOString(), code: "PHYS 101", how: "removed" }, { title: "Sheet 3", due: new Date(now + 864e5).toISOString(), how: "done" }] });
  assert.deepEqual([...k.notes.keys()], ["exam:old", "mail:me"], "an exam still running, one to come and someone else's mail carry no note");
  const text = knownText(k);
  for (const x of [/PHYS 101 Quiz 1 .*they removed it/, /Sheet 3 .*: done/, /Quiz 2 moved to Monday\./, /14 days ago/]) assert.match(text, x);
  assert.doesNotMatch(text, /An answer, not news/);
  assert.equal(knownOf({ now, changes: CHANGES, messages: [], settled: [] }).notes.has("mail:me"), false, "no sign-in name, no claim");
});

test("the switch gives the AI the facts beside the news, and what it finds worth telling is told all the same; off, nothing is added", async () => {
  const clock = { t: T(SUN, "13:00") }, told = [{ id: "m1", role: "assistant", own: "sweep:1", content: "Quiz 2 moved to Monday.", at: clock.t - 864e5 }];
  for (const on of [false, true]) {
    const { engine, h, o } = await open(clock, "facts-owner", told);
    try {
      if (on) h.switches = { newsFacts: true };
      await engine.db.query("insert into guc_account (owner_id, username) values ('facts-owner', 'sam.example')");
      await o.sweep("event");
      for (const c of CHANGES) await event(engine, "facts-owner", c.key, c.kind, c.title, c.detail);
      await o.sweep("event");
      const asked = h.calls[0].user;
      assert.equal(/What Clem already knows/.test(asked), on); assert.equal(/it is over/.test(asked), on); assert.equal(/wrote and sent it themselves/.test(asked), on); assert.equal(/Quiz 2 moved to Monday/.test(asked), on);
      const rows = await engine.db.query("select key from organizer_actions where owner_id = 'facts-owner' and key like 'change:%'");
      assert.equal(rows.length, CHANGES.length, "every item the AI rated is kept and told, noted or not");
    } finally { await engine.close(); }
  }
});

test("a reminder briefing carries the facts only when there are some", () => {
  const due = [{ text: "Quiz 3 in 3 hours.", deadline: { id: "d1" } }], base = reminderBrief(0, due, "Today: nothing");
  assert.equal(reminderBrief(0, due, "Today: nothing", ""), base);
  assert.match(reminderBrief(0, due, "Today: nothing", "Reminders they set themselves"), /What Clem already knows[^]*Reminders they set themselves/);
});
