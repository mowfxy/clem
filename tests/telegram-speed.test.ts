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
