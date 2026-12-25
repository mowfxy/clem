// Clem speaking by itself through this PC's window (desktop/window-speak.ts): what the AI wrote reaches the person once,
// whether Clem stops right after or the wait runs out first. Made-up data.
import test from "node:test";
import assert from "node:assert/strict";
import { Engine } from "../desktop/engine/index.ts";
import { Organizer } from "../desktop/engine/organizer.ts";
import { ownTurn } from "../desktop/telegram-thread.ts";
import { windowSpeak, type Waits } from "../desktop/window-speak.ts";
import { cairoAt } from "../core/proactivity/settings.ts";
import { host as fakeHost } from "./guc-fake.ts";

const OWNER = "speak-owner", LIMIT = 10 * 60_000, SAID = "Physics posted a new chapter to read.";

/** The engine with this PC's window behind it: `reply` decides when the window's answer comes back (never: undefined). */
async function pc(clock: { t: number }, limit = LIMIT) {
  let state: any = { spaces: [], plans: [], files: [], studySets: [], memory: "", chats: [{ id: "main", kind: "main", messages: [] }] };
  const waits: Waits = new Map(), asks: string[] = [];
  const w = {
    asks, waits, thread: () => state.chats[0].messages as { id: string; content: string; own?: string }[],
    model: async () => SAID as string, answered: (id: string, text: string) => { const wait = waits.get(id); waits.delete(id); wait?.resolve({ text }); },
    turns: [] as Promise<unknown>[], free: Promise.resolve() as Promise<unknown>, // what the window answers first
  };
  const deps = { ws: { state: () => state, change: async (fn: any) => { state = fn(state); } }, clock: () => clock.t, run: async () => ({}), complete: async ({ user }: { user: string }) => { asks.push(user); return w.model(); } };
  const h = fakeHost() as any;
  h.workspace = async () => state;
  h.complete = async (r: { user: string }) => JSON.stringify({ levels: [...r.user.matchAll(/^(\d+)\. /gm)].map((m) => ({ i: +m[1], level: "notify", why: "News" })) });
  h.notify = (n: unknown) => h.notices.push(n);
  Object.assign(h, windowSpeak({ owner: OWNER, waits, closed: () => false, state: async () => state, limit, clock: () => clock.t,
    send: (turn: any) => { w.turns.push(w.free.then(() => ownTurn(deps as any, turn.own)).then((r) => w.answered(turn.id, JSON.stringify(r)), (e) => w.answered(turn.id, e.message))); } }));
  const engine = await Engine.open(OWNER, h, { memory: true, jobs: false, clock: () => clock.t });
  await engine.organizer.sweep("event");
  await engine.db.query("insert into guc_events (owner_id, event_key, kind, title, detail, created_at) values ($1, 'ann:1', 'new_announcement', 'New announcement in PHYS 101', 'Read chapter 3.', now() + interval '1 second')", [OWNER]);
  const restart = () => { const o = new Organizer({ db: engine.db, owner: OWNER, host: h, guc: (engine.organizer as any).guc, clock: () => clock.t }); return o; };
  return { w, h, engine, restart, close: () => { (engine.organizer as any).running = undefined; return engine.close(); } };
}
const until = async (done: () => boolean) => { for (let i = 0; i < 500 && !done(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(done()); };

test("Clem stops right after the AI wrote: the next start notifies that message, and nothing is written again", async () => {
  const clock = { t: cairoAt("2026-11-15", "13:00") }, p = await pc(clock);
  try {
    const answered = p.w.answered; p.w.answered = () => {}; // it never gets back: Clem stopped
    void p.engine.organizer.sweep("event");
    await until(() => p.w.thread().length === 1);
    assert.equal(p.h.notices.length, 0);
    clock.t += LIMIT; p.w.answered = answered;
    const next = p.restart();
    await next.tick(); await next.tick();
    assert.deepEqual(p.w.thread().map((m) => m.content), [SAID]);
    assert.equal(p.w.asks.length, 1, "the AI is asked once");
    assert.equal(p.h.notices.length, 1);
    assert.deepEqual(p.h.notices[0].open, { chat: "main", message: p.w.thread()[0].id });
  } finally { await p.close(); }
});

test("an answer that comes after the wait is over is not written, and the news is told once, by the next try", async () => {
  const clock = { t: cairoAt("2026-11-15", "13:00") }, p = await pc(clock, 40);
  try {
    let finish!: (text: string) => void, free!: () => void;
    p.w.free = new Promise<void>((done) => { free = done; }); // another message is being answered first
    p.w.model = () => new Promise((done) => { finish = done; });
    const sweep = p.engine.organizer.sweep("event");
    await until(() => p.w.turns.length === 1);
    free(); await until(() => !!finish);
    await sweep;
    assert.equal(p.h.notices.length, 0, "nobody answered in time");
    clock.t += 8 * 60_000; finish(SAID); await Promise.all(p.w.turns);
    assert.equal(p.w.thread().length, 0, "too late: whoever asked has moved on");
    p.w.model = async () => SAID;
    await p.engine.organizer.tick(); await p.engine.organizer.tick();
    assert.deepEqual(p.w.thread().map((m) => m.content), [SAID]);
    assert.equal(p.h.notices.length, 1);
  } finally { await p.close(); }
});

test("an answer written in time whose reply was lost is still notified when the wait ends", async () => {
  const waits: Waits = new Map(), state = { chats: [{ id: "main", kind: "main", messages: [] as any[] }] };
  const s = windowSpeak({ owner: OWNER, waits, closed: () => false, state: async () => state, limit: 20, send: (t: any) => { state.chats[0].messages.push({ id: "own-1", role: "assistant", content: SAID, own: t.own.key }); } });
  assert.deepEqual(await s.speak({ key: "sweep:event:1", brief: "news" }), { messages: [{ id: "own-1", text: SAID }] });
  assert.equal(waits.size, 0);
  assert.deepEqual(await s.spoken("sweep:event:2"), []);
});

test("a briefing still queued when the wait ends is never put to the AI", async () => {
  let asked = 0;
  const state: any = { spaces: [], plans: [], files: [], memory: "", chats: [{ id: "main", kind: "main", messages: [] }] };
  await assert.rejects(ownTurn({ ws: { state: () => state, change: () => {} }, clock: () => 100, run: async () => ({}), complete: async () => { asked++; return SAID; } } as any, { key: "k", brief: "b", until: 99 }), /too long/);
  assert.equal(asked, 0);
});
