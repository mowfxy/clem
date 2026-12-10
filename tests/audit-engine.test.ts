// The engine fixes of the December 2026 audit (audit-2026-12-09/engine.md): who runs Clem's jobs when the app starts or
// the VPS can't be reached, what moves with a switch, nothing answered or sent twice on Telegram, Cairo's clock.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openPglite, migrate } from "../desktop/engine/db.ts";
import { Engine } from "../desktop/engine/index.ts";
import { VpsManager } from "../desktop/engine/vps/manager.ts";
import { LOST, setSendRetry } from "../desktop/engine/telegram.ts";
import { exportState, mergeState } from "../desktop/engine/organizer-sync.ts";
import { whenOf } from "../core/proactivity/calendar.ts";
import { nextAutomationCairo } from "../core/automation-cairo.ts";
import { resumeWorkflow } from "../core/workflow-checkpoint.ts";
import { cairo } from "../core/guc/hub.ts";
import { host } from "./guc-fake.ts";
import { FakeLocal } from "./vps-fake.ts";
import { account, call, fakeTelegram, hook, msg, workerEnv } from "./telegram-fake.ts";

const MIN = 60_000, OWNER = "owner-1";

/** A laptop whose VPS can't be reached; `online`: what Clem's server says about the Telegram inbox. */
async function offline(online: () => boolean | undefined) {
  let now = 1_000_000;
  const { backend, db } = await openPglite();
  await migrate(backend, "desktop/engine/migrations");
  const t = { reading: false, held: false, hold(on: boolean) { t.held = on; t.reading = engine.isRunner && !on; }, start() { t.reading = !t.held; }, async status() { return { paired: online() === undefined ? null : { online: online() } }; } };
  const engine = { db, owner: OWNER, isRunner: false, async runner(on: boolean) { engine.isRunner = on; t.reading = on && !t.held; }, telegram: t, organizer: {}, links: async () => [] } as any;
  const kept = new Map<string, unknown>([["vps-" + OWNER, { config: { host: "h", port: 22, user: "u", auth: "key", fingerprint: "f" }, privateKey: "k", worker: { enabled: true, kind: "docker", key: "", rpc: "r".repeat(32), installedAt: 1 } }]]);
  const m = new VpsManager({ owner: OWNER, secrets: { get: async <T,>(k: string) => kept.get(k) as T, set: async (k, v) => { kept.set(k, v); }, delete: async (k) => { kept.delete(k); } }, local: new FakeLocal(), files: ".", engine: async () => engine as Engine, bundle: "", accountService: "", clock: () => now, connect: async () => { throw Error("connect ETIMEDOUT"); } });
  const beat = async (n = 1) => { for (let i = 0; i < n; i++) { await m.heartbeat(); now += MIN; } };
  return { engine, t, beat, close: async () => { await m.close(); await backend.close(); } };
}

test("a first beat that can't reach the VPS leaves the jobs there; ten minutes later this PC runs them", async () => {
  const d = await offline(() => false);
  try {
    await d.beat(); assert.equal(d.engine.isRunner, false, "the app just started: the connection may not be up yet");
    await d.beat(9); assert.equal(d.engine.isRunner, false);
    await d.beat(3); assert.equal(d.engine.isRunner, true, "a VPS that is really gone never leaves the person without Clem");
    assert.equal(d.t.reading, true, "Telegram too, since nothing else reads it");
  } finally { await d.close(); }
});

test("a VPS out of this PC's reach that still answers Telegram keeps Telegram; this PC takes it once it goes quiet", async () => {
  let there: boolean = true;
  const d = await offline(() => there);
  try {
    await d.beat(14);
    assert.equal(d.engine.isRunner, true, "the jobs run here, as before");
    assert.equal(d.t.held, true); assert.equal(d.t.reading, false, "but Telegram is answered by one of them");
    there = false;
    await d.beat(3); assert.equal(d.t.held, true, "a long answer pauses the VPS's reading: not gone yet");
    await d.beat(3); assert.equal(d.t.held, false); assert.equal(d.t.reading, true);
    // Now Clem's server sees this PC reading: that isn't the VPS.
    there = true;
    await d.beat(3); assert.equal(d.t.reading, true);
  } finally { await d.close(); }
});

test("two engines looking at the inbox at once never both get a message", async () => {
  const env = workerEnv(), tg = fakeTelegram();
  const { code } = await call(env, tg, "u1", "/telegram/pair", {});
  await hook(env, tg, msg(42, code));
  await hook(env, tg, msg(42, "hello"));
  // Both read the list before either takes anything.
  const db = env.DB, prepare = db.prepare.bind(db); let waiting = 0, go = () => {}; const both = new Promise<void>((r) => { go = r; });
  db.prepare = (sql: string) => { const st = prepare(sql); if (/^SELECT id,kind,sealed/.test(sql)) { const all = st.all.bind(st); st.all = async () => { const r = await all(); if (++waiting === 2) go(); if (waiting <= 2) await both; return r; }; } return st; };
  const got = await Promise.all([call(env, tg, "u1", "/telegram/inbox"), call(env, tg, "u1", "/telegram/inbox")]);
  assert.equal(got.flatMap((g: any) => g.items).length, 1);
});

test("the same send asked again is sent once, and a failed one can be tried again", async () => {
  const env = workerEnv(), tg = fakeTelegram();
  const { code } = await call(env, tg, "u1", "/telegram/pair", {});
  await hook(env, tg, msg(42, code));
  const before = tg.said().length;
  for (let i = 0; i < 2; i++) assert.equal((await call(env, tg, "u1", "/telegram/send", { html: "Hi", key: "abcdefgh-0" })).ok, true);
  assert.equal(tg.said().length, before + 1);
  const broken = { calls: [], said: () => [], client: { fetch: async () => { throw Error("down"); } } } as any;
  assert.ok((await call(env, broken, "u1", "/telegram/send", { html: "Later", key: "abcdefgh-1" })).error);
  assert.equal((await call(env, tg, "u1", "/telegram/send", { html: "Later", key: "abcdefgh-1" })).ok, true);
  assert.equal(tg.said().length, before + 2);
  // A server whose database hasn't the table yet sends as before.
  env.DB.db.exec("DROP TABLE telegram_sent");
  assert.equal((await call(env, tg, "u1", "/telegram/send", { html: "Old", key: "abcdefgh-2" })).ok, true);
});

async function paired(converse: (t: any) => Promise<{ text: string }>) {
  const env = workerEnv(), tg = fakeTelegram(), h = Object.assign(host(), { account: account(env, tg, OWNER), converse });
  h.workspace = async () => ({ spaces: [], plans: [], chats: [{ id: "main", kind: "main", messages: [] }], files: [], studySets: [], automations: [] });
  const engine = await Engine.open(OWNER, h, { memory: true, jobs: false });
  h.speaker = engine.organizer;
  const p = await engine.telegram.pair(); await hook(env, tg, msg(42, p.code)); await engine.telegram.status(true);
  return { env, tg, h, engine };
}

test("an answer in parts: the part that failed is sent again, not the ones that arrived", async () => {
  const { env, tg, h, engine } = await paired(async () => ({ text: ("word ".repeat(500) + "\n\n").repeat(3) }));
  setSendRetry(0);
  try {
    const base = h.account; let n = 0;
    h.account = async (path: string, init?: any) => (path === "/telegram/send" && ++n === 2 ? Response.json({ error: "x" }, { status: 502 }) : base(path, init));
    await hook(env, tg, msg(42, "a long one"));
    const before = tg.said().length;
    await engine.telegram.pullOnce();
    const parts = tg.said().length - before;
    assert.ok(parts >= 2); assert.equal(n, parts + 1, "one extra request: the failed part");
  } finally { setSendRetry(3000); await engine.close(); }
});

test("a message Clem was answering when it stopped isn't dropped in silence, nor done twice", async () => {
  let turns = 0;
  const { env, tg, engine } = await paired(async () => { turns++; return { text: "ok" }; });
  try {
    await hook(env, tg, msg(42, "remind me at 5"));
    const [row] = env.DB.db.prepare("SELECT id FROM telegram_inbox").all() as { id: string }[];
    await engine.db.query("insert into telegram_seen (owner_id, id, answered) values ($1, $2, false)", [OWNER, row.id]);
    await engine.telegram.pullOnce();
    assert.equal(turns, 0); assert.equal(tg.said().at(-1)?.text, LOST);
    assert.equal(await engine.telegram.pullOnce(), 0);
  } finally { await engine.close(); }
});

test("a switch between the PC and the VPS takes mutes, watches, routines, preferences and the day's briefs along", async () => {
  const open = async () => { const h = host(); h.workspace = async () => ({ spaces: [], plans: [], chats: [{ id: "main", kind: "main", messages: [] }], files: [], studySets: [], automations: [] }); return Engine.open(OWNER, h, { memory: true, jobs: false }); };
  const vps = await open(), pc = await open();
  const exchange = async () => { const a = await exportState(vps.db, OWNER), b = await exportState(pc.db, OWNER); await mergeState(pc.db, OWNER, a); await mergeState(vps.db, OWNER, b); };
  try {
    await pc.organizer.quietStart();
    await vps.organizer.setSettings({ quiet: { on: true, from: "22:00", to: "08:00" }, jobs: { morning: { on: true, time: "07:30" } } } as any);
    await vps.organizer.muteBy({ kinds: ["new_material"], subjectId: "math" });
    const r = await vps.organizer.addRoutine({ title: "News", trigger: { type: "schedule", cron: "0 8 * * *" }, instructions: "x", tell: true, think: true } as any) as any;
    assert.ok(r.routine, JSON.stringify(r));
    await vps.db.query("insert into organizer_sweeps (owner_id, kind, last_day) values ($1, 'morning', '2026-12-10')", [OWNER]);
    await exchange();
    assert.equal((await pc.organizer.settings()).jobs.morning.time, "07:30", "over the defaults nobody chose");
    assert.equal((await pc.organizer.mutesList()).length, 1);
    assert.equal((await pc.organizer.routines()).length, 1);
    assert.equal((await pc.db.query<{ last_day: string }>("select last_day from organizer_sweeps where kind = 'morning'"))[0].last_day, "2026-12-10");
    // Lifted and stopped on the PC: the VPS follows, and neither comes back.
    await pc.organizer.unmute((await pc.organizer.mutesList())[0].key);
    await pc.organizer.stopRoutine(r.routine.id);
    await exchange(); await exchange();
    for (const e of [vps, pc]) { assert.equal((await e.organizer.mutesList()).length, 0); assert.equal((await e.organizer.routines())[0].stopped, true); }
    assert.equal(await mergeState(pc.db, OWNER, await exportState(vps.db, OWNER)), 0, "merging again changes nothing");
    // Muted again later: a mute like any other. An older version's state, without these parts, still merges.
    await vps.organizer.muteBy({ kinds: ["new_material"], subjectId: "math" }); await exchange();
    assert.equal((await pc.organizer.mutesList()).length, 1);
    assert.equal(await mergeState(pc.db, OWNER, { reminders: [], sent: [], said: [] }), 0);
  } finally { await vps.close(); await pc.close(); }
});

test("a reminder in words rings at that time in Cairo, summer and winter", () => {
  const at = (s: string, now: string) => { const t = whenOf(s, Date.parse(now)); return t === null ? null : `${cairo(t).ymd} ${cairo(t).time}`; };
  assert.equal(at("tomorrow at 9am", "2026-07-10T10:00:00Z"), "2026-07-11 09:00");
  assert.equal(at("Sunday 4pm", "2026-07-10T10:00:00Z"), "2026-07-12 16:00");
  assert.equal(at("in 2 hours", "2026-07-10T10:00:00Z"), "2026-07-10 15:00");
  assert.equal(at("in 2 days", "2026-07-10T10:00:00Z"), "2026-07-12 09:00");
  assert.equal(at("tomorrow at 9am", "2026-01-10T10:00:00Z"), "2026-01-11 09:00");
  assert.equal(at("in 2 hours", "2026-01-10T10:00:00Z"), "2026-01-10 14:00");
  // Said the day before the clocks go forward (24 April 2026), for after it.
  assert.equal(at("in 3 days at 8am", "2026-04-22T10:00:00Z"), "2026-04-25 08:00");
  // Just after midnight in Cairo it is still yesterday in UTC.
  assert.equal(at("tomorrow at 9am", "2026-07-09T21:30:00Z"), "2026-07-11 09:00");
});

test("a routine on the VPS keeps its time in Cairo when the clocks change", () => {
  let t = Date.parse("2026-04-20T06:00:00Z");
  for (let i = 0; i < 10; i++) { assert.equal(cairo(t).time, "08:00"); t = nextAutomationCairo("daily", t, t); }
  assert.equal(cairo(t).ymd, "2026-04-30");
  const w = nextAutomationCairo("weekly", Date.parse("2026-04-20T06:00:00Z"), Date.parse("2026-06-03T00:00:00Z"));
  assert.deepEqual([cairo(w).ymd, cairo(w).time], ["2026-06-08", "08:00"]);
});

test("finished steps are kept whatever order the plan lists them in", () => {
  const t = (id: string, dependsOn: string[]) => ({ id, title: id, instructions: "", dependsOn, status: "pending" }) as any;
  const plan = { goal: "g", tasks: [t("b", ["a"]), t("a", []), t("c", ["x"])] } as any;
  const saved = { signature: "s", updatedAt: 1, tasks: plan.tasks.map((x: any) => ({ ...x, status: "complete", result: "done " + x.id })) };
  assert.deepEqual(resumeWorkflow(plan, "s", saved).tasks.map((x) => x.status), ["complete", "complete", "pending"]);
});
