// A message that waited (quiet hours, Telegram out of reach) is sent late only when the person has not seen it in Clem
// meanwhile (desktop/engine/organizer.ts flush). 2026-12-25: five messages read on the PC the day before, and one already
// answered, all came on Telegram at 07:30, after an update moved what waited from the PC to the VPS. All data is made up.
import test from "node:test";
import assert from "node:assert/strict";
import { Engine } from "../desktop/engine/index.ts";
import { exportState, mergeState } from "../desktop/engine/organizer-sync.ts";
import { cairoAt } from "../core/proactivity/settings.ts";
import { host as fakeHost } from "./guc-fake.ts";

const OWNER = "late-owner", T = (day: string, hm: string) => cairoAt(day, hm), ASKED = ["push", "telegram"] as const;
/** One main thread both machines see, as the sync keeps it; each has its own database and its own way to Telegram. */
const thread = () => ({ spaces: [], plans: [], chats: [{ id: "main", kind: "main", messages: [] as any[] }], files: [], studySets: [], automations: [] });
async function machine(clock: { t: number }, ws: ReturnType<typeof thread>) {
  const h = Object.assign(fakeHost(), { toasts: [] as string[] }), tg = { up: true, held: false, got: [] as string[] };
  h.workspace = async () => ws; h.notify = (n: any) => { h.toasts.push(n.body); };
  const engine = await Engine.open(OWNER, h, { memory: true, jobs: false, clock: () => clock.t }), o = engine.organizer;
  o.telegram = { get held() { return tg.held; }, paired: async () => true, deliver: async (m: any) => { if (!tg.up) throw Error("fetch failed"); tg.got.push(m.body); } } as any;
  o.present({ main: false });
  const say = async (id: string, text: string) => { ws.chats[0].messages.push({ id, role: "assistant", content: text, at: clock.t, own: id }); return o.push(id, "Clem", text, { chat: "main", message: id }, undefined, { channels: [...ASKED] }); };
  const waits = async () => (await engine.db.query<{ k: string }>("select event_key || ' ' || channel as k from notify_queue order by 1")).map((r) => r.k);
  return { engine, h, o, tg, say, waits };
}
const wrote = (ws: ReturnType<typeof thread>, at: number, text: string, via?: "telegram") => ws.chats[0].messages.push({ id: "u" + at, role: "user", content: text, at, ...(via ? { via } : {}) });
/** The person looks at the main thread for `s` seconds: the desktop says so every 20. */
async function look(clock: { t: number }, o: { present(p: { main: boolean }): unknown }, s: number) { for (let i = 0; i <= s; i += 20) { await o.present({ main: true }); if (i + 20 <= s) clock.t += 20_000; } clock.t += 5_000; await o.present({ main: false }); }
const handOver = async (from: Engine, to: Engine, t: number) => mergeState(to.db, OWNER, await exportState(from.db, OWNER, t));

test("25 December: what Telegram missed on the PC and was read there does not come from the VPS the next morning", async () => {
  const clock = { t: T("2026-12-24", "16:57") }, ws = thread(), pc = await machine(clock, ws), vps = await machine(clock, ws);
  try {
    pc.tg.up = false;
    for (const i of [1, 2, 3, 4, 5]) await pc.say("news" + i, "News " + i);
    assert.equal(pc.h.toasts.length, 5); assert.equal((await pc.waits()).length, 5, "Telegram was out of reach: they wait");
    clock.t += 5 * 60_000; await look(clock, pc.o, 40);
    clock.t = T("2026-12-25", "06:20"); await handOver(pc.engine, vps.engine, clock.t);
    clock.t = T("2026-12-25", "07:31"); vps.o.where = { main: false, at: 0 }; await vps.o.flush();
    assert.deepEqual(vps.tg.got, []);
  } finally { await vps.engine.close(); await pc.engine.close(); }
});

test("25 December: a question held by quiet hours and answered in the app is not asked again on Telegram", async () => {
  const clock = { t: T("2026-12-25", "04:49") }, ws = thread(), vps = await machine(clock, ws);
  try {
    vps.o.where = { main: false, at: 0 }; await vps.say("dad", "Did you talk to your dad?");
    assert.deepEqual(await vps.waits(), ["dad telegram"]);
    clock.t = T("2026-12-25", "06:23"); wrote(ws, clock.t, "yup, done");
    clock.t = T("2026-12-25", "07:31"); vps.o.where = { main: false, at: 0 }; await vps.o.flush();
    assert.deepEqual(vps.tg.got, []); assert.deepEqual(await vps.waits(), []);
  } finally { await vps.engine.close(); }
});

test("what was not seen still comes, once: nobody looked, a glance too short, only words on Telegram, words before it", async () => {
  const clock = { t: T("2026-12-24", "16:00") }, ws = thread(), pc = await machine(clock, ws), vps = await machine(clock, ws);
  try {
    wrote(ws, clock.t - 60_000, "before it"); pc.tg.up = false; await pc.say("exam", "Your exam moved to 9:00");
    clock.t += 60_000; await look(clock, pc.o, 0);
    clock.t += 60_000; wrote(ws, clock.t, "hey", "telegram");
    await handOver(pc.engine, vps.engine, clock.t);
    clock.t += 15 * 60_000; vps.o.where = { main: false, at: 0 }; await vps.o.flush(); await vps.o.flush();
    assert.deepEqual(vps.tg.got, ["Your exam moved to 9:00"]);
    await handOver(vps.engine, pc.engine, clock.t); pc.tg.up = true; await pc.o.flush();
    assert.deepEqual(pc.tg.got, [], "and not a second time from the PC");
  } finally { await vps.engine.close(); await pc.engine.close(); }
});

test("seen on the PC while the VPS holds it: the VPS drops it, whichever hears first", async () => {
  const clock = { t: T("2026-12-25", "02:00") }, ws = thread(), pc = await machine(clock, ws), vps = await machine(clock, ws);
  try {
    vps.o.where = { main: false, at: 0 }; await vps.say("a", "A at night"); await handOver(vps.engine, pc.engine, clock.t);
    clock.t = T("2026-12-25", "05:00"); await look(clock, pc.o, 40);
    assert.deepEqual(await pc.waits(), []);
    await handOver(pc.engine, vps.engine, clock.t); assert.deepEqual(await vps.waits(), []);
    clock.t += 60_000; await vps.say("b", "B at night"); clock.t += 60_000; await look(clock, vps.o, 40);
    assert.deepEqual(await vps.waits(), [], "told by the desktop itself");
    clock.t = T("2026-12-25", "07:31"); await vps.o.flush(); await pc.o.flush();
    assert.deepEqual([...vps.tg.got, ...pc.tg.got, ...pc.h.toasts], []);
  } finally { await vps.engine.close(); await pc.engine.close(); }
});

test("a message that came while they were looking elsewhere waits on; a notice that is not in the main thread is untouched", async () => {
  const clock = { t: T("2026-12-25", "02:00") }, ws = thread(), pc = await machine(clock, ws);
  try {
    await pc.o.push("pw", "Clem", "Your GUC password expires", { route: "#/x" }, undefined, { channels: ["push"] });
    clock.t += 60_000; await look(clock, pc.o, 60); wrote(ws, clock.t, "hello"); clock.t += 60_000; await pc.say("later", "Came after");
    assert.deepEqual(await pc.waits(), ["later push", "later telegram", "pw push"]);
    clock.t = T("2026-12-25", "07:31"); await pc.o.present({ main: false }); await pc.o.flush();
    assert.deepEqual(pc.tg.got, ["Came after"]); assert.deepEqual(pc.h.toasts.sort(), ["Came after", "Your GUC password expires"]);
  } finally { await pc.engine.close(); }
});

test("one left by an older version, with no time of its own and no longer in the thread, goes by when it was due", async () => {
  const clock = { t: T("2026-12-25", "09:00") }, ws = thread(), pc = await machine(clock, ws);
  try {
    const old = (key: string, due: number) => pc.engine.db.query("insert into notify_queue (owner_id, event_key, channel, payload, due_at) values ($1, $2, 'telegram', $3, $4)", [OWNER, key, { title: "Clem", body: key, open: { chat: "main", message: "gone" } }, new Date(due)]);
    await old("tenth", T("2026-12-10", "07:30")); await old("today", T("2026-12-25", "08:50"));
    wrote(ws, T("2026-12-20", "12:00"), "hi"); await pc.o.flush();
    assert.deepEqual(pc.tg.got, ["today"]); assert.deepEqual(await pc.waits(), []);
  } finally { await pc.engine.close(); }
});

test("one that comes while they are already looking counts once it has been in front of them", async () => {
  const clock = { t: T("2026-12-25", "02:00") }, ws = thread(), vps = await machine(clock, ws);
  try {
    await vps.o.present({ main: true }); vps.o.where = { main: false, at: 0 }; await vps.say("n", "News");
    await vps.o.present({ main: true }); assert.equal((await vps.waits()).length, 1, "not yet");
    clock.t += 20_000; await vps.o.present({ main: true });
    assert.deepEqual(await vps.waits(), []);
  } finally { await vps.engine.close(); }
});

test("a send that keeps failing keeps the time it was said, so being seen later still counts", async () => {
  const clock = { t: T("2026-12-25", "12:00") }, ws = thread(), pc = await machine(clock, ws);
  try {
    pc.tg.up = false; await pc.say("n", "News"); ws.chats[0].messages.length = 0;
    clock.t += 5 * 60_000; wrote(ws, clock.t, "ok thanks");
    for (let i = 0; i < 2; i++) { clock.t += 11 * 60_000; await pc.o.present({ main: false }); await pc.o.flush(); }
    pc.tg.up = true; clock.t += 11 * 60_000; await pc.o.present({ main: false }); await pc.o.flush();
    assert.deepEqual(pc.tg.got, []); assert.deepEqual(await pc.waits(), []);
  } finally { await pc.engine.close(); }
});
