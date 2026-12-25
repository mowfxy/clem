// News reaches the person once, whatever happens in between (desktop/engine/organizer.ts): a crash before or after the
// AI spoke, no AI for a while, GUC data that could not be read, a laptop and a VPS taking turns. All data is made up.
import test from "node:test";
import assert from "node:assert/strict";
import { events as saveEvents } from "../desktop/engine/guc-sync.ts";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { Engine } from "../desktop/engine/index.ts";
import { Organizer } from "../desktop/engine/organizer.ts";
import { exportState, mergeState } from "../desktop/engine/organizer-sync.ts";
import { cairoAt } from "../core/proactivity/settings.ts";
import { host as fakeHost } from "./guc-fake.ts";

const OWNER = "news-owner", SUN = "2026-11-15", T = (day: string, hm: string) => cairoAt(day, hm);
const workspace = () => ({ spaces: [{ id: "phys", name: "Physics", kind: "subject", description: "", memory: "", sources: [] }], plans: [] as any[], chats: [{ id: "main", kind: "main", messages: [] as any[] }], files: [], studySets: [], automations: [] });
type Levels = (user: string) => string;
async function open(clock: { t: number }, reply: Levels = (user) => JSON.stringify({ levels: [...user.matchAll(/^(\d+)\. /gm)].map((m) => ({ i: +m[1], level: "notify", why: "News" })) })) {
  const h = Object.assign(fakeHost(), { calls: [] as { system: string; user: string }[] }), ws = workspace();
  h.workspace = async () => ws;
  h.complete = async (r) => { h.calls.push(r); return reply(r.user); };
  const engine = await Engine.open(OWNER, h, { memory: true, jobs: false, clock: () => clock.t });
  h.speaker = engine.organizer;
  return { engine, h, ws, o: engine.organizer };
}
/** The next process on the same database, after the first one died. */
const restarted = (engine: Engine, h: any, clock: { t: number }) => { const o = new Organizer({ db: engine.db, owner: OWNER, host: h, guc: (engine.organizer as any).guc, clock: () => clock.t }); h.speaker = o; return o; };
/** Closes the engine of a process that died mid-sweep: the sweep that never ends is not waited for. */
const closeDead = (engine: Engine) => { (engine.organizer as any).running = undefined; return engine.close(); };
let n = 0;
const event = (e: Engine, key: string, kind: string, title: string, detail: string, at?: string) => e.db.query("insert into guc_events (owner_id, event_key, kind, title, detail, created_at) values ($1, $2, $3, $4, $5, coalesce($6::timestamptz, date_trunc('second', now()) + $7 * interval '1 second'))", [OWNER, key, kind, title, detail, at ?? null, ++n]);
const POST = "Please read chapter 3 carefully and think about how it relates to the lecture.";
const said = async (o: Organizer) => (await o.inbox()).posts.map((p) => p.content);
const statusOf = async (e: Engine, key: string) => (await e.db.query<{ status: string }>("select status from organizer_actions where key = $1", [key]))[0]?.status;

test("a crash while the AI was writing loses nothing: the next process tells it, once", async () => {
  const clock = { t: T(SUN, "13:00") }, { engine, h, o } = await open(clock);
  try {
    await o.sweep("event");
    await event(engine, "ann:1", "new_announcement", "New announcement in PHYS 101", POST);
    const speak = h.speak; let asked!: () => void; const reached = new Promise<void>((r) => { asked = r; });
    h.speak = () => { asked(); return new Promise(() => {}); };
    void o.sweep("event"); await reached;
    h.speak = speak; clock.t += 10 * 60_000;
    const next = restarted(engine, h, clock);
    await next.tick();
    assert.equal((await said(next)).length, 1, "told by the tick, with nothing new to wake it");
    clock.t += 10 * 60_000; await next.tick(); await next.sweep("event");
    assert.equal((await said(next)).length, 1, "and only once");
    assert.equal(h.notices.length, 1);
  } finally { await closeDead(engine); }
});

test("a crash after the AI wrote and before Clem noted it: not written again, and still notified", async () => {
  const clock = { t: T(SUN, "13:00") }, { engine, h, o } = await open(clock);
  try {
    await o.sweep("event");
    await event(engine, "ann:1", "new_announcement", "New announcement in PHYS 101", POST);
    // The main thread has the message (its `own` is the briefing's key); the process dies before the answer is used.
    const thread = new Map<string, { id: string; text: string }[]>(), speak = h.speak; let wrote!: () => void; const reached = new Promise<void>((r) => { wrote = r; });
    (h as any).spoken = async (key: string) => thread.get(key) || [];
    h.speak = (own) => { thread.set(own.key, [{ id: "own-1", text: "Chapter 3 is the reading this week." }]); wrote(); return new Promise(() => {}); };
    void o.sweep("event"); await reached;
    let again = 0;
    h.speak = async (own) => { again++; return speak!.call(h, own); };
    clock.t += 10 * 60_000;
    const next = restarted(engine, h, clock);
    await next.tick(); clock.t += 10 * 60_000; await next.tick();
    assert.equal(again, 0, "the AI is not asked to say it a second time");
    assert.deepEqual(h.notices, ["Chapter 3 is the reading this week."], "the message it had written is notified, once");
    assert.equal(await statusOf(engine, "change:ann:1"), "said");
  } finally { await closeDead(engine); }
});

test("no AI for a while: the tick tells the news once one answers, the urgent first, and all of it", async () => {
  const clock = { t: T(SUN, "13:00") }, { engine, h, o } = await open(clock, (user) => JSON.stringify({ levels: [...user.matchAll(/^(\d+)\. .*$/gm)].map((m) => ({ i: +m[1], level: /number 1 /.test(m[0]) ? "urgent" : "notify", why: "News" })) }));
  try {
    await o.sweep("event");
    const speaker = h.speaker; h.speaker = undefined;
    for (let i = 1; i <= 9; i++) await event(engine, "ann:" + i, "new_announcement", "New announcement in PHYS 101", `Reading number ${i} of the term is on the shelf, look at it before we meet.`);
    await o.sweep("event");
    assert.equal((await said(o)).length, 0);
    h.speaker = speaker; h.briefs.length = 0;
    for (let i = 0; i < 4; i++) { clock.t += 3600_000; await o.tick(); }
    assert.match(h.briefs[0], /Reading number 1 /, "the urgent one is in the first briefing though it is the oldest");
    const all = h.briefs.join("\n");
    for (let i = 1; i <= 9; i++) assert.equal(await statusOf(engine, "change:ann:" + i), "said"), assert.ok(all.includes(`Reading number ${i} `));
    assert.equal(h.briefs.length, 2, "six, then the rest; nothing after that");
  } finally { await engine.close(); }
});

test("a quieter level still keeps news for the next thing Clem says: the tick does not tell it by itself", async () => {
  const clock = { t: T(SUN, "13:00") }, { engine, h, o } = await open(clock);
  try {
    await o.sweep("event"); await o.setSettings({ level: "quiet" });
    await event(engine, "ann:1", "new_announcement", "New announcement in PHYS 101", POST);
    await o.sweep("event"); await o.setSettings({ level: "balanced" });
    clock.t += 3600_000; await o.tick();
    assert.equal(h.briefs.length, 0);
    assert.equal(await statusOf(engine, "change:ann:1"), "held");
  } finally { await engine.close(); }
});

test("events no sweep looked at are picked up by the tick; none are skipped when many share one moment", async () => {
  const clock = { t: T(SUN, "13:00") }, { engine, h, o } = await open(clock);
  try {
    await o.sweep("event");
    const at = "2027-01-01 10:00:00.123456+00";
    await engine.db.query("insert into guc_events (owner_id, event_key, kind, title, detail, created_at) select $1, 'mat:' || lpad(i::text, 4, '0'), 'new_material', 'New in Physics: Sheet ' || i, 'pdf', $2::timestamptz from generate_series(1, 350) i", [OWNER, at]);
    await event(engine, "ann:last", "new_announcement", "New announcement in PHYS 101", POST, at);
    const pokes: string[] = []; (o as any).poke = async (r: string) => { pokes.push(r); };
    await o.tick();
    assert.equal(pokes.length, 1, "waiting events wake a sweep");
    const seen: number[] = [], events = (o as any).events.bind(o); (o as any).events = async (...a: unknown[]) => { const r = await events(...a); seen.push(r.changes.length); return r; };
    await o.sweep("event"); await o.close(); await o.close();
    assert.equal(seen.reduce((a, b) => a + b, 0), 351, "every event once: " + seen);
    await o.tick();
    assert.equal(pokes.length, 1, "nothing left");
    assert.ok(h.calls.length <= 2);
  } finally { await engine.close(); }
});

test("GUC data that could not be read stops the sweep: nothing is saved as seen, and the news comes with the next one", async () => {
  const clock = { t: T(SUN, "13:00") }, { engine, h, o } = await open(clock);
  try {
    await o.sweep("event");
    await event(engine, "ann:1", "new_announcement", "New announcement in PHYS 101", POST);
    const guc = (o as any).guc, state = () => engine.db.query("select kind, events_after::text, last_day from organizer_sweeps order by kind"), before = await state(), calls = h.calls.length;
    (o as any).guc = async () => { throw Error("database is busy"); };
    await assert.rejects(o.sweep("event"), /busy/);
    assert.deepEqual(await state(), before); assert.equal(h.calls.length, calls, "the AI is not asked with facts that are not there");
    await o.tick();
    (o as any).guc = guc;
    await o.sweep("event");
    assert.equal((await said(o)).length, 1);
  } finally { await engine.close(); }
});

test("a morning brief no AI could say is said later the same morning, once", async () => {
  const clock = { t: T(SUN, "08:00") }, { engine, h, ws, o } = await open(clock, () => '{"message":"Physics exam today, go well.","levels":[]}');
  try {
    (ws.spaces[0] as any).examDate = SUN;
    await o.setSettings({ level: "proactive", jobs: { morning: { on: true, time: "08:00" } } });
    const speaker = h.speaker; h.speaker = undefined;
    await o.sweep("morning");
    h.speaker = speaker; clock.t += 10 * 60_000;
    await o.tick(); clock.t += 10 * 60_000; await o.tick();
    assert.deepEqual(await said(o), ["Physics exam today, go well."]);
  } finally { await engine.close(); }
});

// ---------- A laptop and a VPS taking turns ----------
const mark = (key: string, title: string, detail: string) => [key, "new_grade", title, detail] as const;
test("marks the VPS told are not told again by a laptop that catches up later, whatever form their keys had then", async () => {
  const clock = { t: T(SUN, "13:00") }, vps = await open(clock), pc = await open(clock);
  try {
    await vps.o.sweep("event"); await pc.o.sweep("event");
    // Told on the VPS by an older version: one row a part, the mark in the key.
    await event(vps.engine, ...mark("cw:aa11:9 / 10", "New mark in TEST 101: Quiz 1", "Quiz 1 · Question1 · 9/10"));
    await event(vps.engine, ...mark("cw:bb22:4 / 5", "New mark in TEST 101: Lab", "Lab · Part A · 4/5"));
    await event(vps.engine, ...mark("cw:cc33:3 / 5", "New mark in TEST 101: Lab", "Lab · Part B · 3/5"));
    await vps.o.sweep("event");
    assert.ok(vps.h.notices.length > 0);
    await mergeState(pc.engine.db, OWNER, JSON.parse(JSON.stringify(await exportState(vps.engine.db, OWNER, clock.t))));
    // The laptop takes over with an old picture of GUC: the same marks are "new" to it, under today's keys.
    clock.t += 5 * 864e5;
    await event(pc.engine, ...mark("cw:aa99:f00d", "New mark in TEST 101: Quiz 1", "Quiz 1 · 9/10"));
    await event(pc.engine, ...mark("cw:bb99:beef", "New mark in TEST 101: Lab", "Lab · Part A 4/5, Part B 3/5"));
    await event(pc.engine, ...mark("cw:dd99:cafe", "New mark in TEST 101: Quiz 2", "Quiz 2 · 9/10"));
    await pc.o.sweep("event");
    assert.equal(pc.h.briefs.length, 1);
    assert.match(pc.h.briefs[0], /Quiz 2/); assert.doesNotMatch(pc.h.briefs[0], /Quiz 1|Lab/);
    // A mark that changed is news.
    await event(pc.engine, ...mark("cw:aa99:0002", "New mark in TEST 101: Quiz 1", "Quiz 1 · 10/10"));
    await pc.o.sweep("event");
    assert.match(pc.h.briefs[1], /Quiz 1/);
  } finally { await vps.engine.close(); await pc.engine.close(); }
});

test("news told more than two weeks ago stays told on the other machine too", async () => {
  const clock = { t: T(SUN, "13:00") }, vps = await open(clock), pc = await open(clock);
  try {
    await vps.o.sweep("event"); await pc.o.sweep("event");
    await event(vps.engine, "att:x:1", "attendance_warning", "Attendance warning: TEST 101", "Warning 1");
    await vps.o.sweep("event");
    clock.t += 30 * 864e5;
    await mergeState(pc.engine.db, OWNER, await exportState(vps.engine.db, OWNER, clock.t));
    await event(pc.engine, "att:x:1", "attendance_warning", "Attendance warning: TEST 101", "Warning 1");
    await pc.o.sweep("event");
    assert.equal(pc.h.briefs.length, 0);
  } finally { await vps.engine.close(); await pc.engine.close(); }
});

test("a handover carries news still held and notifications still waiting; what the other side said is not said here", async () => {
  const clock = { t: T(SUN, "13:00") }, pc = await open(clock), vps = await open(clock);
  try {
    await vps.o.sweep("event"); await pc.o.sweep("event");
    pc.h.speaker = undefined;
    await event(pc.engine, "ann:1", "new_announcement", "New announcement in PHYS 101", POST);
    await pc.o.sweep("event");
    await pc.engine.db.query("insert into notify_queue (owner_id, event_key, channel, payload, due_at) values ($1, 'k1', 'push', $2, $3)", [OWNER, { title: "Clem", body: "Waiting line", open: {} }, new Date(clock.t)]);
    await mergeState(vps.engine.db, OWNER, await exportState(pc.engine.db, OWNER, clock.t));
    clock.t += 10 * 60_000; await vps.o.tick();
    assert.equal(vps.h.briefs.length, 1, "told by the side that took over");
    assert.ok(vps.h.notices.includes("Waiting line"));
    await mergeState(pc.engine.db, OWNER, await exportState(vps.engine.db, OWNER, clock.t));
    pc.h.speaker = pc.o; clock.t += 3600_000; await pc.o.tick();
    assert.deepEqual(await said(pc.o), []); assert.deepEqual(pc.h.notices, []);
    // An older version sends neither field.
    const { held: _h, queue: _q, known: _k, ...old } = await exportState(pc.engine.db, OWNER, clock.t) as any;
    await mergeState(vps.engine.db, OWNER, old);
  } finally { await vps.engine.close(); await pc.engine.close(); }
});

// ---------- Routines ----------
test("a routine counts as run once it was said: no AI, it is tried again with what it found; its webhook is called once", async () => {
  const clock = { t: T(SUN, "13:00") }, { engine, h, o } = await open(clock, () => '{"say":"Your lab opens at 3.","important":true}');
  let hits = 0; const web = createServer((_q, r) => { hits++; r.end("ok"); }); await new Promise<void>((r) => web.listen(0, "127.0.0.1", r));
  try {
    const made: any = await o.addRoutine({ title: "Lab", trigger: { type: "at", at: new Date(clock.t + 60_000).toISOString() }, instructions: "Say when the lab opens", tell: true, think: true } as any);
    assert.ok(made.routine, JSON.stringify(made));
    const id = made.routine.id;
    await engine.db.query("update organizer_routines set routine = routine || $2 where id = $1", [id, { post: `http://127.0.0.1:${(web.address() as any).port}/` }]);
    const speaker = h.speaker; h.speaker = undefined; clock.t += 120_000;
    await o.runRoutine(id, { kind: "schedule" });
    const runs = async () => (await o.routines()).find((r) => r.id === id)!.runs;
    assert.equal(await runs(), 0, "not said: not counted");
    h.speaker = speaker; const calls = h.calls.length;
    for (let i = 0; i < 3; i++) { clock.t += 20 * 60_000; await o.tick(); }
    assert.equal(await runs(), 1); assert.equal(hits, 1);
    assert.equal(h.calls.length, calls, "the routine's own model is not asked again");
    assert.deepEqual(await said(o), ["Your lab opens at 3."]);
  } finally { web.close(); await engine.close(); }
});

// ---------- What the AI receives ----------
/** Every prompt and briefing of a day with made-up news, a failed briefing and a brief. The hash is what Clem 0.3.99
 *  (commit 8df949b) sent for the same news: the AI must get the same bytes. */
test("the sweep's and the briefing's text are byte for byte what they were for the same news", async () => {
  const clock = { t: T(SUN, "07:00") }, { engine, h, ws, o } = await open(clock);
  try {
    await o.setSettings({ level: "proactive", jobs: { morning: { on: true, time: "08:00" }, evening: { on: true, time: "20:00" } } });
    ws.plans.push({ spaceId: "phys", tasks: [{ id: "t1", title: "Read the notes", due: SUN, time: "17:00" }] });
    await o.sweep("event");
    clock.t = T(SUN, "08:00"); await o.sweep("morning");
    await event(engine, "ann:1", "new_announcement", "New announcement in PHYS 101", POST);
    await event(engine, "mail:1", "new_mail", "Email from A Tutor: Extra tutorial", "There is an extra tutorial on Thursday in room B2, bring your sheet.");
    await event(engine, "grade:1:A", "new_grade", "Grade out: PHYS 101", "Physics · A (Winter 2026)");
    await event(engine, "mat:1", "new_material", "New in Physics: Sheet 4", "pdf · Week 6");
    clock.t = T(SUN, "10:00"); await o.sweep("event");
    const speaker = h.speaker; h.speaker = undefined;
    for (let i = 2; i < 6; i++) await event(engine, "ann:" + i, "new_announcement", "New announcement in PHYS 101", `Part ${i}: please go over section ${i} of the book and bring one question about it.`);
    clock.t = T(SUN, "12:00"); await o.sweep("event");
    h.speaker = speaker;
    await event(engine, "ann:9", "new_announcement", "New announcement in PHYS 101", "The tutorial of Tuesday is cancelled and will be made up later in the term.");
    clock.t = T(SUN, "13:00"); await o.sweep("event");
    await engine.db.query("insert into guc_deadlines (owner_id, deadline_id, course_key, title, due, source) values ($1, 'd1', 'c1', 'Sheet 5', $2, 'announcement')", [OWNER, new Date(T("2026-11-16", "10:00")).toISOString()]);
    clock.t = T(SUN, "15:00"); await o.tick();
    clock.t = T(SUN, "20:00"); await o.sweep("evening");
    const sent = JSON.stringify([h.calls.map((c) => [c.system, c.user]), h.briefs]), hash = createHash("sha256").update(sent).digest("hex");
    if (process.env.SHOW_HASH) console.log("HASH", hash, h.calls.length, h.briefs.length);
    assert.equal(hash, "e4884e225d8e254094e249fc2e02a86fa07f84360a5ab20d348cb2152b384bd6");
  } finally { await engine.close(); }
});

test("the morning switch: off, night news is written at once and pushed in the morning; on, it is written in the morning", async () => {
  for (const on of [false, true]) {
    const clock = { t: T(SUN, "02:00") }, { engine, h, o } = await open(clock); (h as any).switches = { morningNews: on };
    let asked = 0; const speak = h.speak!; h.speak = (own) => { asked++; return speak.call(h, own); };
    try {
      await o.sweep("event");
      await event(engine, "ann:1", "new_announcement", "New announcement in PHYS 101", POST);
      await o.sweep("event"); clock.t += 10 * 60_000; await o.tick();
      assert.equal(asked, on ? 0 : 1, "at night");
      clock.t = T(SUN, "09:00"); await o.tick(); clock.t += 10 * 60_000; await o.tick();
      assert.equal(asked, 1); assert.equal((await said(o)).length, 1);
    } finally { await engine.close(); }
  }
});

// Keys that sort neither as written nor backwards: an order taken from them shows at once.
const batch = (n: number) => Array.from({ length: n }, (_, i) => ({ key: `ann:${(i * 7919 % 9973).toString(16).padStart(4, "0")}`, kind: "new_announcement" as const, title: "New announcement in PHYS 101", detail: `Notice number ${i + 1}: ${"room and time are in the table below, item " + (i + 1)}.` }));
const numbers = (text: string) => [...text.matchAll(/Notice number (\d+)/g)].map((m) => +m[1]);

test("the AI is given one sync's news in the order it was written, the first twelve of a large batch", async () => {
  const clock = { t: T(SUN, "13:00") }, { engine, h, o } = await open(clock);
  try {
    await o.sweep("event");
    await saveEvents(engine.db, OWNER, batch(40) as any);
    // A row written again is stored elsewhere: the order is not the one Postgres happens to store.
    await engine.db.query("update guc_events set title = title where detail like 'Notice number 2:%'");
    await o.sweep("event");
    assert.deepEqual([...new Set(numbers(h.calls[0].user))], Array.from({ length: 12 }, (_, i) => i + 1));
  } finally { await engine.close(); }
});

test("news still held is told in the order it came, on this machine and after a handover", async () => {
  const clock = { t: T(SUN, "13:00") }, a = await open(clock), b = await open(clock);
  try {
    await a.o.sweep("event"); await b.o.sweep("event");
    a.h.speaker = undefined;
    await saveEvents(a.engine.db, OWNER, batch(6) as any);
    await a.o.sweep("event");
    await mergeState(b.engine.db, OWNER, await exportState(a.engine.db, OWNER, clock.t));
    a.h.speaker = a.o; clock.t += 3600_000;
    for (const x of [a, b]) { await x.o.tick(); assert.deepEqual([...new Set(numbers(x.h.briefs.at(-1)!))], [1, 2, 3, 4, 5, 6]); }
  } finally { await a.engine.close(); await b.engine.close(); }
});

test("news an older version left held is not told again by the tick; it goes with the next briefing, where the AI sees it", async () => {
  const clock = { t: T(SUN, "13:00") }, { engine, h, o } = await open(clock);
  try {
    await o.sweep("event");
    await engine.db.query("insert into organizer_actions (owner_id, key, sweep, action, text, status, created_at) values ($1, 'change:ann:old', 'event', $2, 'x', 'held', $3)", [OWNER, { type: "note", kind: "info", text: "x", level: "notify", change: { key: "ann:old", kind: "new_announcement", title: "New announcement in PHYS 101", detail: "The old notice about chairs." } }, new Date(clock.t - 3600_000)]);
    await o.tick(); assert.equal(h.briefs.length, 0);
    await event(engine, "ann:1", "new_announcement", "New announcement in PHYS 101", POST);
    await o.sweep("event");
    assert.match(h.briefs[0], /old notice about chairs/);
  } finally { await engine.close(); }
});
