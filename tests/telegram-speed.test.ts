// How fast a Telegram message is answered (docs/DESKTOP.md "Telegram"): the Worker's inbox looks often enough that a
// waiting engine gets a message within about a second, the reply is sent before housekeeping, and every turn logs
// where its time went in counts and milliseconds only, never what was said.
import test from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error plain JavaScript worker module
import { handleTelegram, LOOK_MS, SEEN_CHECK } from "../cloudflare/telegram.js";
import { Engine } from "../desktop/engine/index.ts";
import { marksLine, turnMarks, WorkerAgent } from "../desktop/engine/vps/agent.ts";
import { telegramTurn, type ThreadState } from "../desktop/telegram-thread.ts";
import type { WsState } from "../desktop/engine/vps/workspace.ts";
import { host as fakeHost } from "./guc-fake.ts";
import { account, call, fakeTelegram, hook, msg, workerEnv } from "./telegram-fake.ts";

test("inbox: a waiting pull looks every second and checks 'seen' far less often", async () => {
  assert.equal(LOOK_MS, 1000);
  assert.ok(SEEN_CHECK >= 10 * LOOK_MS && SEEN_CHECK < 60_000, "well inside the two minutes before 'offline'");
  const env = workerEnv(), tg = fakeTelegram();
  const p = await call(env, tg, "u1", "/telegram/pair", {});
  await hook(env, tg, msg(42, p.code));
  const naps: number[] = [];
  let seenChecks = 0;
  const prepare = env.DB.prepare.bind(env.DB);
  env.DB.prepare = ((sql: string) => { if (/SET last_seen=/.test(sql)) seenChecks++; return prepare(sql); }) as typeof env.DB.prepare;
  const started = Date.now();
  const r = await handleTelegram(new Request("https://w/telegram/inbox?wait=2"), env, { id: "u1" }, "/telegram/inbox", { client: tg.client, sleep: (ms: number) => { naps.push(ms); return new Promise((ok) => setTimeout(ok, ms)); } }).then((x: Response) => x.json());
  assert.deepEqual(r, { paired: true, items: [] });
  assert.ok(Date.now() - started >= 1900);
  assert.ok(naps.length >= 2 && naps.every((ms) => ms === LOOK_MS), "looks every second");
  assert.equal(seenChecks, 1, "'seen' once in a short pull, not on every look");
  // A message that arrives while the pull waits is handed over within about a second.
  const pull = handleTelegram(new Request("https://w/telegram/inbox?wait=10"), env, { id: "u1" }, "/telegram/inbox", { client: tg.client }).then((x: Response) => x.json());
  await new Promise((ok) => setTimeout(ok, 300));
  const at = Date.now();
  await hook(env, tg, msg(42, "what's due?"));
  const got = await pull;
  assert.equal(got.items.length, 1);
  assert.ok(Date.now() - at < LOOK_MS + 500, "picked up within a look");
});

test("inbox and drops: a pull that waits while nothing comes sorts nothing, and writes 'seen' only when it is due", async () => {
  const env = workerEnv(), tg = fakeTelegram();
  const p = await call(env, tg, "u1", "/telegram/pair", {});
  await hook(env, tg, msg(42, p.code));
  const pull = (path: string) => call(env, tg, "u1", path);
  await pull("/telegram/inbox"); await pull("/telegram/drops"); // "seen" is fresh from here on
  const ran: string[] = [], prepare = env.DB.prepare.bind(env.DB);
  env.DB.prepare = ((sql: string) => { ran.push(sql); return prepare(sql); }) as typeof env.DB.prepare;
  const realNow = Date.now; let ahead = 0; Date.now = () => realNow() + ahead;
  // Every look is a second (or two) of a made-up clock.
  const wait = (path: string) => handleTelegram(new Request("https://w" + path + "?wait=50"), env, { id: "u1" }, path, { client: tg.client, sleep: async (ms: number) => { ahead += ms; } }).then((r: Response) => r.json());
  const sorts = (sql: string) => env.DB.db.prepare("EXPLAIN QUERY PLAN " + sql).all(...Array((sql.match(/\?/g) || []).length).fill(1)).some((r) => /ORDER BY/.test(String(r.detail)));
  try {
    assert.deepEqual(await wait("/telegram/inbox"), { paired: true, items: [] });
    assert.ok(ran.filter((s) => /FROM telegram_inbox/.test(s)).length >= 50, "it still looks every second");
    assert.deepEqual(await wait("/telegram/drops"), { paired: true, items: [] });
    assert.ok(ran.filter((s) => /FROM telegram_drops/.test(s)).length >= 25, "it still looks every two seconds");
    assert.deepEqual(ran.filter((s) => /^SELECT/.test(s) && sorts(s)), [], "a sort costs a row read on every look");
    assert.ok(ran.filter((s) => /SET last_seen=/.test(s)).length <= 1 && ran.filter((s) => /laptops SET seen=/.test(s)).length <= 1);
    assert.equal(ran.filter((s) => /^INSERT/.test(s)).length, 0);
    // Paired with another chat while the engine pulls: it is still online there.
    const again = await call(env, tg, "u1", "/telegram/pair", {});
    await hook(env, tg, msg(43, again.code)); tg.calls.length = 0;
    await hook(env, tg, msg(43, "hello"));
    assert.equal(tg.said().length, 0, "no 'your Clem isn't online' note");
    env.DB.db.exec("DELETE FROM telegram_inbox");
    // Pulled back to back for ten minutes, the engine is never taken for offline.
    for (let i = 0; i < 12; i++) {
      await wait("/telegram/inbox"); await wait("/telegram/drops");
      const link = env.DB.db.prepare("SELECT last_seen FROM telegram_links").get()!, laptop = env.DB.db.prepare("SELECT seen FROM telegram_laptops").get()!;
      assert.ok(Date.now() - Number(link.last_seen) < 120_000 && Date.now() - Number(laptop.seen) < 120_000);
    }
  } finally { Date.now = realNow; }
});

test("inbox and drops: many waiting at once are handed out oldest first, as many as one pull takes", async () => {
  const env = workerEnv(), tg = fakeTelegram();
  const p = await call(env, tg, "u1", "/telegram/pair", {});
  await hook(env, tg, msg(42, p.code));
  await hook(env, tg, msg(42, "/send"));
  for (let i = 0; i < 24; i++) await hook(env, tg, msg(42, "message " + i));
  for (let i = 0; i < 53; i++) { const m = msg(42, "") as any; m.message.document = { file_id: "f" + i, file_name: `${i}.pdf`, file_size: 10 }; await hook(env, tg, m); }
  // The rows are stored by id as text, not in the order they came: mixed lengths show the difference.
  env.DB.db.exec("UPDATE telegram_inbox SET created_at=created_at-1000*CAST(substr(id,2) AS INTEGER)");
  const texts = (r: any) => r.items.map((x: any) => x.text), names = (r: any) => r.items.map((x: any) => x.name);
  const newest = Array.from({ length: 24 }, (_, i) => "message " + (23 - i));
  assert.deepEqual(texts(await call(env, tg, "u1", "/telegram/inbox")), newest.slice(0, 20));
  assert.deepEqual(texts(await call(env, tg, "u1", "/telegram/inbox")), newest.slice(20));
  const files = Array.from({ length: 53 }, (_, i) => i + ".pdf");
  assert.deepEqual(names(await call(env, tg, "u1", "/telegram/drops")), files.slice(0, 50));
  assert.deepEqual(names(await call(env, tg, "u1", "/telegram/drops")), files.slice(50));
});

test("relay: each reply logs its time (inbox, answer, send) in milliseconds, never the words", async () => {
  const env = workerEnv(), tg = fakeTelegram(), lines: string[] = [];
  const h = Object.assign(fakeHost(), { account: account(env, tg, "owner-1"), converse: async () => { await new Promise((ok) => setTimeout(ok, 30)); return { text: "Sheet 3 is due tomorrow." }; } });
  h.log = (_level: string, m: string) => { lines.push(m); };
  h.workspace = async () => ({ spaces: [], plans: [], chats: [{ id: "main", kind: "main", messages: [] }], files: [], studySets: [], automations: [] });
  const engine = await Engine.open("owner-1", h, { memory: true, jobs: false });
  try {
    const p = await engine.telegram.pair(); await hook(env, tg, msg(42, p.code)); await engine.telegram.status(true);
    await hook(env, tg, msg(42, "secret question about sheet 3"));
    assert.equal(await engine.telegram.pullOnce(), 1);
    const line = lines.find((l) => l.startsWith("[telegram] replied in"));
    assert.ok(line, lines.join("\n"));
    assert.match(line!, /^\[telegram\] replied in \d+ ms: inbox (\d+|\?) ms, answer \d+ ms, send \d+ ms$/);
    assert.ok(Number(/answer (\d+) ms/.exec(line!)![1]) >= 25);
    assert.ok(!/sheet|secret|due/i.test(line!), "no words of the message or the answer");
  } finally { await engine.close(); }
});

test("a turn's time is counted: before the model, each model step, actions, and prompt sizes", () => {
  const m = turnMarks(1000);
  Object.assign(m, { prep: 40, steps: 2, model: 3000, tools: 1, toolMs: 200, system: 29_400, first: 6_200, sent: 72_000 });
  assert.equal(marksLine(m, 4500), "[telegram] turn 3500 ms: prep 40 ms, 2 model steps (0 continued) 3000 ms, 1 action 200 ms, rest 260 ms; prompt 29k+6k chars, 72k sent in all");
});

test("the VPS agent logs one timing line per Telegram turn, and the turn reads what it needs while the message is saved", async () => {
  let state: WsState = { spaces: [{ id: "math", name: "Math", kind: "subject", description: "", memory: "", sources: [] }], files: [], plans: [], studySets: [], automations: [], memory: "", chats: [{ id: "main", kind: "main", title: "Clem", spaceId: null, updated: 1, messages: [] }] } as unknown as WsState;
  const order: string[] = [], info: string[] = [];
  let release = () => {};
  const ws = {
    state: async () => state,
    // The person's message is saved slowly: what the prompt needs is read meanwhile.
    change: async (fn: (s: WsState) => WsState) => { if (!order.includes("save")) { order.push("save"); await new Promise<void>((ok) => { release = ok; setTimeout(ok, 200); }); order.push("saved"); } state = fn(state); },
  };
  const engine = { now: async () => { order.push("guc"); return null; }, organizer: {} };
  const agent = new WorkerAgent({ owner: "o", complete: async ({ user }) => { order.push("model"); return /\[From Telegram\] hi/.test(user) ? "Hi! Nothing is due today." : "?"; }, engine: () => engine as never, ws: ws as never, files: "", learned: async () => { order.push("learned"); return ""; }, info: (m) => info.push(m) });
  return agent.converse({ id: "m1", text: "hi" }).then((r) => {
    release();
    assert.equal(r.text, "Hi! Nothing is due today.");
    assert.ok(order.indexOf("guc") < order.indexOf("saved") && order.indexOf("learned") < order.indexOf("saved"), "read while saving: " + order.join(","));
    assert.ok(order.indexOf("model") > order.indexOf("saved"), "the model runs once the message is saved");
    assert.equal(info.length, 1);
    assert.match(info[0], /^\[telegram\] turn \d+ ms: prep \d+ ms, 1 model step \(0 continued\) \d+ ms, 0 actions 0 ms, rest \d+ ms; prompt \d+k\+\d+k chars, \d+k sent in all$/);
    assert.ok(!/hi|Nothing/i.test(info[0].replace(/chars|in all/g, "")), "no words");
    const s = state as ThreadState;
    assert.deepEqual(s.chats[0].messages.map((x) => x.role), ["user", "assistant"]);
  });
});

test("telegramTurn: the window's side works the same with a synchronous workspace", async () => {
  let state: ThreadState = { spaces: [], files: [], plans: [], studySets: [], automations: [], chats: [{ id: "main", kind: "main", title: "Clem", spaceId: null, updated: 1, messages: [] }] } as unknown as ThreadState;
  const r = await telegramTurn({ ws: { state: () => state, change: (fn) => { state = fn(state); } }, complete: async () => "Done for today.", run: async () => ({}) }, "anything left?");
  assert.equal(r.text, "Done for today.");
  assert.equal(state.chats[0].messages.length, 2);
});
