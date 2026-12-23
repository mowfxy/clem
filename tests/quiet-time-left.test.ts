// What quiet hours hold is worded for when it is read (owner, 2026-12-23): at 5:00 Clem wrote "your exam is in 3 hours"
// and sent it after 7:00, when it was in 1.
import test from "node:test";
import assert from "node:assert/strict";
import { cairoAt as T } from "../core/proactivity/settings.ts";
import { Engine } from "../desktop/engine/index.ts";
import { host as fakeHost } from "./guc-fake.ts";

async function night(due: string, time: string) {
  const clock = { t: T("2026-12-28", "20:00") }, h = fakeHost();
  h.workspace = async () => ({ spaces: [{ id: "phys", name: "Physics 3", kind: "subject", description: "", memory: "", sources: [] }],
    plans: [{ id: "p1", spaceId: "phys", title: "Plan", start: "2026-12-20", created: 1, updated: 1, rev: 1, tasks: [{ id: "x", title: "Physics 3 Final Exam", due, time, kind: "milestone" }] }],
    chats: [{ id: "main", kind: "main", messages: [] }], files: [], studySets: [], automations: [] });
  const engine = await Engine.open("quiet-owner", h, { memory: true, jobs: false, clock: () => clock.t, http: async () => { throw Error("No network in this test."); } });
  h.speaker = engine.organizer;
  await engine.organizer.setSettings({ level: "balanced", quiet: { on: true, from: "00:00", to: "07:00" } });
  // The reminders written at one time, as their drafts.
  const tick = async (day: string, hm: string) => { clock.t = T(day, hm); const n = h.briefs.length; await engine.organizer.tick(); return h.briefs.slice(n).map((b) => String(JSON.parse(/Drafts \(JSON, facts only\): (.*)$/.exec(b)![1]))); };
  return { engine, h, clock, tick };
}

test("an exam at 8:00, quiet until 7:00: nothing is written at 5:00, and at 7:00 it is in 1 hour", async () => {
  const n = await night("2026-12-29", "08:00");
  try {
    assert.match((await n.tick("2026-12-28", "20:00"))[0], /tomorrow at 8:00 am/, "the 48-hour one, the evening before");
    for (const hm of ["23:30", "23:50"]) assert.deepEqual(await n.tick("2026-12-28", hm), [], "not over by 7:00: nothing early");
    for (const hm of ["00:10", "05:00", "05:10", "06:50"]) assert.deepEqual(await n.tick("2026-12-29", hm), [], hm);
    assert.match((await n.tick("2026-12-29", "07:00"))[0], /in 1 hour, at 8:00 am/);
    assert.doesNotMatch(n.h.briefs.at(-1)!, /Quiet hours/);
    assert.equal(n.h.notices.length, 2, "sent right then");
    assert.deepEqual(await n.tick("2026-12-29", "07:10"), []);
  } finally { await n.engine.close(); }
});

test("over before quiet hours end: its last reminder comes just before they start, once, and not after it", async () => {
  const n = await night("2026-12-29", "06:00");
  try {
    await n.tick("2026-12-28", "20:00");
    assert.deepEqual(await n.tick("2026-12-28", "22:50"), []);
    assert.match((await n.tick("2026-12-28", "23:10"))[0], /tomorrow at 6:00 am/);
    const told = n.h.notices.length;
    for (const [d, hm] of [["28", "23:50"], ["29", "03:00"], ["29", "05:00"], ["29", "07:00"]]) assert.deepEqual(await n.tick("2026-12-" + d, hm), [], hm);
    assert.equal(n.h.notices.length, told, "nothing arrives once it has passed");
  } finally { await n.engine.close(); }
});

test("anything else the AI writes in quiet hours is told when it will be read; outside them, or when it rings at once, not", async () => {
  const n = await night("2027-02-01", "08:00");
  try {
    const say = async (hm: string, o = {}) => { n.clock.t = T("2026-12-29", hm); await n.engine.organizer.voice("k" + hm + JSON.stringify(o), "Now: " + hm + "\nDrafts (JSON, facts only): [\"The quiz is in 3 hours.\"]", undefined, o); return n.h.briefs.at(-1)!; };
    assert.match(await say("05:00"), /^Quiet hours: they get what you write now at about 2026-12-29 07:00 .*by the clock/);
    assert.equal(n.h.notices.length, 0, "held");
    assert.match(await say("05:01", { loud: true }), /^Now: 05:01/);
    assert.match(await say("07:00"), /^Now: 07:00/);
  } finally { await n.engine.close(); }
});
