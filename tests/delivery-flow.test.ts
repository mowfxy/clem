// What reaches the person, and when: GUC news goes in, a main-thread message, a toast and a Telegram message come out
// These lock how it behaves today, whatever the code inside looks like.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cairoAt } from "../core/proactivity/settings.ts";
import { BEAT_MS, STALE_MS, desktopRunsOffline, step, type Lease } from "../core/vps/lease.ts";
import { Engine } from "../desktop/engine/index.ts";
import { exportState, mergeState } from "../desktop/engine/organizer-sync.ts";
import { host as fakeHost } from "./guc-fake.ts";

const SUN = "2026-11-15", MON = "2026-11-16", OWNER = "flow-owner", MIN = 60_000;
const POST = "Quiz 1 covers chapters 1 to 3.";

/** One Clem (the PC's or the VPS's) with a paired Telegram; `out` is everything that left it, in order. */
async function clem(clock: { t: number }) {
  const out: string[] = [], fail = { telegram: 0, toast: 0 };
  const h = fakeHost();
  h.workspace = async () => ({ spaces: [{ id: "phys", name: "Physics", kind: "subject" }], plans: [], chats: [{ id: "main", kind: "main", messages: [] }], files: [], studySets: [], automations: [] });
  h.complete = async () => '{"levels":[{"i":0,"level":"notify","why":"A quiz"}],"actions":[]}';
  h.notify = (n) => { if (fail.toast-- > 0) throw Error("no toast"); out.push("toast: " + n.body); };
  const engine = await Engine.open(OWNER, h, { memory: true, jobs: false, clock: () => clock.t }), o = engine.organizer;
  h.speaker = o;
  o.telegram = { available: true, paired: async () => true, status: async () => ({ configured: true }), deliver: async (n) => { if (fail.telegram-- > 0) throw Error("Telegram is down"); out.push("telegram: " + n.body); } };
  await o.setSettings({ level: "balanced" });
  await o.sweep("event"); // the first sweep only takes note of what is there
  const news = (key = "ann:1", text = POST) => engine.db.query("insert into guc_events (owner_id, event_key, kind, course_key, title, detail, created_at) values ($1, $2, 'new_announcement', null, 'New announcement in PHYS 101', $3, now() + interval '1 second' * (select count(*) from guc_events))", [OWNER, key, text]);
  const thread = async () => (await o.inbox()).posts.map((p) => p.content);
  /** What went out since the last call, sorted: the two channels have no promised order. */
  const went = () => out.splice(0).sort();
  return { engine, h, o, news, thread, went, fail };
}
const both = (text: string) => ["telegram: " + text, "toast: " + text];

test("news by where the person is and the hour: always in the thread; outside it only where they can see it, at night only once quiet hours end", async (t) => {
  const day = cairoAt(SUN, "13:00"), night = cairoAt(SUN, "01:00");
  const cases: [name: string, at: number, main: boolean | null, now: "both" | "telegram" | "none", morning: "both" | "telegram" | "none"][] = [
    ["day, reading the main thread", day, true, "none", "none"],
    ["day, Clem open elsewhere", day, false, "both", "none"],
    ["day, no Clem open", day, null, "telegram", "none"],
    ["night, reading the main thread", night, true, "none", "none"],
    ["night, no Clem open", night, null, "none", "telegram"],
    ["night, Clem open elsewhere then and in the morning", night, false, "none", "both"],
  ];
  for (const [name, at, main, now, morning] of cases) await t.test(name, async () => {
    const clock = { t: at }, c = await clem(clock);
    try {
      if (main !== null) c.o.present({ main });
      else { c.o.present({ main: false }); clock.t += 5 * MIN; }
      await c.news();
      assert.equal((await c.o.sweep("event")).posted, true);
      const [text, ...more] = await c.thread();
      assert.match(text, /chapters 1 to 3/); assert.deepEqual(more, []);
      const said = { both: both(text), telegram: ["telegram: " + text], none: [] as string[] };
      assert.deepEqual(c.went(), said[now]);
      clock.t = at === night ? cairoAt(SUN, "07:29") : at + 12 * MIN;
      if (main !== null) c.o.present({ main: false });
      await c.o.flush();
      assert.deepEqual(c.went(), [], "nothing before quiet hours end, nothing twice by day");
      clock.t = at === night ? cairoAt(SUN, "07:31") : at + 24 * MIN;
      if (main !== null) c.o.present({ main: false });
      await c.o.flush();
      assert.deepEqual(c.went(), said[morning]);
      await c.o.flush();
      assert.deepEqual(c.went(), []);
      assert.equal((await c.thread()).length, 1, "one message in the thread throughout");
    } finally { await c.engine.close(); }
  });
});

test("quiet hours: the AI is told when its words will be read, only while they are held; a reminder the person set rings anyway", async () => {
  const clock = { t: cairoAt(SUN, "23:00") }, c = await clem(clock);
  try {
    c.o.present({ main: false });
    await c.news();
    await c.o.sweep("event");
    assert.match(c.h.briefs.at(-1)!, /Quiet hours: .*2026-11-16 07:30/, "23:00 is already quiet");
    assert.deepEqual(c.went(), []);
    await c.o.remind({ text: "Take the bus card", at: cairoAt(MON, "02:00") });
    clock.t = cairoAt(MON, "02:00"); c.o.present({ main: false });
    assert.equal(await c.o.ring(), 1);
    assert.doesNotMatch(c.h.briefs.at(-1)!, /Quiet hours:/);
    const rang = c.went();
    assert.equal(rang.length, 2); for (const m of rang) assert.match(m, /bus card/);
    clock.t = cairoAt(MON, "07:30"); c.o.present({ main: false });
    assert.equal(await c.o.flush(), 2, "07:30 is no longer quiet");
    assert.equal(c.went().some((m) => /bus card/.test(m)), false);
    await c.news("ann:2", "Bring a calculator to the tutorial.");
    await c.o.sweep("event");
    assert.doesNotMatch(c.h.briefs.at(-1)!, /Quiet hours:/);
    assert.equal(c.went().length, 2);
  } finally { await c.engine.close(); }
});

test("quiet hours the person moved or turned off are the ones kept", async () => {
  const clock = { t: cairoAt(SUN, "14:00") }, c = await clem(clock);
  const push = (key: string) => { c.o.present({ main: false }); return c.o.push(key, "Clem", key, { chat: "main" }, undefined, { channels: ["push", "telegram"] }); };
  try {
    await c.o.setSettings({ quiet: { on: true, from: "13:00", to: "15:00" } });
    assert.equal(await push("an afternoon nap"), "deferred");
    clock.t = cairoAt(SUN, "15:00"); c.o.present({ main: false });
    await c.o.flush();
    assert.deepEqual(c.went(), both("an afternoon nap"));
    clock.t = cairoAt(MON, "01:00");
    assert.equal(await push("night is no longer quiet"), "sent");
    clock.t = cairoAt(MON, "14:00");
    await c.o.setSettings({ quiet: { on: false, from: "13:00", to: "15:00" } });
    assert.equal(await push("quiet hours off"), "sent");
  } finally { await c.engine.close(); }
});

test("once per key and channel: the same news swept again says nothing, and a channel that failed is tried again alone", async () => {
  const clock = { t: cairoAt(SUN, "13:00") }, c = await clem(clock);
  try {
    c.o.present({ main: false });
    await c.news();
    c.fail.telegram = 1;
    await c.o.sweep("event");
    const [text] = await c.thread();
    assert.deepEqual(c.went(), ["toast: " + text], "Telegram was down");
    // The position lost (a crash, an older copy of the database): the same event is read again.
    await c.engine.db.query("update organizer_sweeps set events_after = null where owner_id = $1", [OWNER]);
    clock.t += MIN; c.o.present({ main: false });
    await c.o.sweep("event");
    clock.t += MIN; c.o.present({ main: false });
    await c.o.sweep("midday");
    clock.t += 7 * MIN; c.o.present({ main: false });
    await c.o.flush();
    assert.deepEqual(c.went(), [], "not yet, and not a second time");
    clock.t += 2 * MIN; c.o.present({ main: false });
    await c.o.flush();
    assert.deepEqual(c.went(), ["telegram: " + text], "ten minutes later, Telegram only");
    await c.o.flush();
    assert.deepEqual(c.went(), []); assert.equal((await c.thread()).length, 1);
    // A held toast Windows would not show stays held.
    clock.t = cairoAt(MON, "01:00"); c.o.present({ main: false });
    await c.o.push("k", "Clem", "Held toast", { chat: "main" });
    clock.t = cairoAt(MON, "07:31"); c.o.present({ main: false }); c.fail.toast = 1;
    assert.equal(await c.o.flush(), 0); assert.equal(await c.o.flush(), 1); assert.equal(await c.o.flush(), 0);
    assert.deepEqual(c.went(), ["toast: Held toast"]);
  } finally { await c.engine.close(); }
});

test("hand-over: news the VPS told is not told by the PC, and what both held for the morning goes out from one of them", async () => {
  const clock = { t: cairoAt(SUN, "13:00") }, vps = await clem(clock), pc = await clem(clock);
  const swap = async () => {
    const [a, b] = [await exportState(vps.engine.db, OWNER, clock.t), await exportState(pc.engine.db, OWNER, clock.t)];
    await mergeState(pc.engine.db, OWNER, a); await mergeState(vps.engine.db, OWNER, b);
  };
  try {
    // Both sides read the same GUC; the VPS runs the jobs and says it.
    vps.o.present({ main: false }); clock.t += 5 * MIN; // no desktop has spoken to the VPS lately: Telegram only
    await vps.news(); await pc.news();
    await vps.o.sweep("event");
    assert.equal(vps.went().length, 1);
    await swap();
    // The VPS dies and the PC takes over: the same event is new to its own sweep.
    clock.t += 11 * MIN; pc.o.present({ main: false });
    await pc.o.sweep("event");
    assert.deepEqual(pc.went(), []); assert.deepEqual(await pc.thread(), []);
    // The same message held at night on both sides (a hand-over in the night).
    clock.t = cairoAt(MON, "01:00");
    for (const c of [vps, pc]) { c.o.present({ main: false }); assert.equal(await c.o.push("sweep:night:0", "Clem", "Held at night", { chat: "main" }, undefined, { channels: ["telegram"] }), "deferred"); }
    clock.t = cairoAt(MON, "07:31");
    for (const c of [vps, pc]) c.o.present({ main: false });
    assert.equal(await vps.o.flush(), 1);
    await swap();
    assert.equal(await pc.o.flush(), 0);
    assert.deepEqual([vps.went(), pc.went()], [["telegram: Held at night"], []]);
  } finally { await vps.engine.close(); await pc.engine.close(); }
});

test("hand-over: while the VPS still answers on Telegram, the PC running the jobs shows toasts and leaves Telegram to it", async () => {
  const clock = { t: cairoAt(SUN, "13:00") }, c = await clem(clock);
  try {
    c.o.telegram!.held = true; c.o.present({ main: false });
    await c.news(); await c.o.sweep("event");
    const [text] = await c.thread();
    assert.deepEqual(c.went(), ["toast: " + text]);
    c.o.telegram!.held = false; clock.t += 15 * MIN; c.o.present({ main: false });
    await c.o.flush();
    assert.deepEqual(c.went(), [], "not said late once Telegram is this PC's again");
  } finally { await c.engine.close(); }
});

test("lease: whichever side starts, stops or restarts, never do both run, and the jobs are never without a runner for more than the wait", () => {
  // Every pattern of the two being up or down over 6 stretches of 13 minutes, one beat a minute each, on one database.
  for (let mask = 0; mask < 4 ** 6; mask++) {
    let lease: Lease | null = null, idle = 0, t = 1_700_000_000_000;
    let runs = { worker: false, desktop: false };
    for (let m = 0; m < 6 * 13; m++) {
      const up = (mask >> (2 * Math.floor(m / 13))) & 3;
      for (const [who, bit] of [["worker", 1], ["desktop", 2]] as const) {
        t += BEAT_MS / 2;
        if (up & bit) { const r = step(lease, who, t); lease = r.lease; runs = { ...runs, [who]: r.run }; } else runs = { ...runs, [who]: false };
        assert.ok(!(runs.worker && runs.desktop), `both run: pattern ${mask}, minute ${m}`);
      }
      idle = up && !runs.worker && !runs.desktop ? idle + 1 : 0;
      assert.ok(idle <= STALE_MS / BEAT_MS + 1, `nobody runs for ${idle} minutes: pattern ${mask}, minute ${m}`);
    }
  }
  // Out of the worker's reach, the PC waits the same ten minutes, to the moment.
  assert.equal(desktopRunsOffline(1_000, 1_000 + STALE_MS), false);
  assert.equal(desktopRunsOffline(1_000, 1_001 + STALE_MS), true);
});
