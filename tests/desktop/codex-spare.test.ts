import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { Codex, SPARE_THREAD_MS } from "../../desktop/codex.ts";
import { ChatSessions } from "../../desktop/chat-sessions.ts";

// A stand-in `codex app-server`: `dies` makes it exit (as a crash would) when a turn starts, before writing anything.
function server(dies: boolean) {
  const p: any = new EventEmitter();
  p.stdout = new PassThrough(); p.stderr = new PassThrough(); p.stdin = new PassThrough();
  p.pid = undefined;
  p.kill = () => { p.emit("close", 0); return true; };
  const send = (message: object) => queueMicrotask(() => p.stdout.write(JSON.stringify(message) + "\n"));
  p.stdin.on("data", (data: Buffer) => {
    for (const line of data.toString().split("\n").filter(Boolean)) {
      const req = JSON.parse(line);
      if (req.method === "initialize") send({ id: req.id, result: {} });
      if (req.method === "thread/start") send({ id: req.id, result: { thread: { id: "t" } } });
      if (req.method === "turn/start") {
        if (dies) { queueMicrotask(() => p.emit("close", 1)); continue; }
        send({ id: req.id, result: { turn: { id: "u" } } });
        send({ method: "item/agentMessage/delta", params: { threadId: "t", itemId: "m", delta: "Hello." } });
        send({ method: "turn/completed", params: { threadId: "t", turn: { status: "completed" } } });
      }
    }
  });
  return p;
}

test("a warm Codex that died before the message said anything is replaced and the message goes on the new one", async () => {
  const codex: any = new Codex("fixture", "fixture", "fixture");
  codex.status = async () => true;
  let starts = 0;
  codex.start = async () => server(++starts === 1);
  const events: any[] = [];
  await codex.run("a", "Hi", (e: any) => events.push(e));
  assert.equal(starts, 2, "one fresh connection, started for the message");
  assert.equal(events.filter((e) => e.type === "delta").map((e) => e.text).join(""), "Hello.");
  codex.stop();
});

test("a warm Codex that dies on its own between messages is started again in the background", async () => {
  const codex: any = new Codex("fixture", "fixture", "fixture");
  codex.status = async () => true;
  const started: any[] = [];
  // Only the warm connection counts (it has settings); a model listing starts its own plain `app-server`.
  codex.start = async (args: string[]) => { const p = server(false); if (args.length > 1) started.push(p); return p; };
  await codex.connection();
  assert.equal(started.length, 1);
  started[0].emit("close", 1);
  await new Promise((done) => setTimeout(done, 1300));
  assert.equal(started.length, 2, "a new warm connection is ready for the next message");
  assert.ok(codex.server && !codex.server.dead);
  // One Clem closes itself (idle, quitting) is not started again.
  codex.stop();
  await new Promise((done) => setTimeout(done, 1300));
  assert.equal(started.length, 2);
});

/** A `codex app-server` that answers from `replies` (a function of the request, or nothing for an error) and records what it is asked. */
function appServer(replies: Record<string, (params: any) => any>, asked: { method: string; params: any }[] = []) {
  const p: any = new EventEmitter();
  p.stdout = new PassThrough(); p.stderr = new PassThrough(); p.stdin = new PassThrough();
  p.kill = () => { p.emit("close", 0); return true; };
  p.say = (message: object) => queueMicrotask(() => p.stdout.write(JSON.stringify(message) + "\n"));
  p.stdin.on("data", (data: Buffer) => {
    for (const line of data.toString().split("\n").filter(Boolean)) {
      const req = JSON.parse(line);
      if (!req.id) continue;
      asked.push({ method: req.method, params: req.params });
      const reply = req.method === "initialize" ? () => ({}) : replies[req.method];
      p.say(reply ? { id: req.id, result: reply(req.params) } : { id: req.id, error: { message: "no" } });
    }
  });
  return p;
}
const signedIn = () => ({ account: { type: "chatgpt" } });
const pages = (p: any) => ({ data: [{ model: p.cursor ? "b" : "a", displayName: "M" }, { model: "h", hidden: true }], nextCursor: p.cursor ? null : "more" });

test("Clem opening starts one Codex: the warm connection lists the models, from OpenAI and not Codex's old copy", async () => {
  const home = await mkdtemp(join(tmpdir(), "clem-codex-"));
  await writeFile(join(home, "models_cache.json"), "old");
  const codex: any = new Codex("fixture", home, home);
  const started: string[][] = []; let cache = true;
  codex.start = async (args: string[]) => { started.push(args); cache = existsSync(join(home, "models_cache.json")); return appServer({ "account/read": signedIn, "model/list": pages }); };
  codex.warm();
  assert.deepEqual((await codex.models()).map((m: any) => m.id), ["a", "b"]);
  assert.equal(started.length, 1);
  assert.equal(cache, false, "the old copy went before it started");
  codex.stop();
});

test("a signed-out Codex lists nothing, and a warm one that cannot list leaves it to a Codex of its own", async () => {
  const out: any = new Codex("fixture", "fixture", "fixture");
  out.start = async () => appServer({ "account/read": () => ({ account: null }) });
  out.warm();
  assert.deepEqual(await out.models(), []);
  out.stop();
  const codex: any = new Codex("fixture", "fixture", "fixture"); let starts = 0;
  codex.status = async () => true;
  codex.start = async () => appServer(++starts === 1 ? {} : { "model/list": pages });
  codex.warm();
  assert.deepEqual((await codex.models()).map((m: any) => m.id), ["a", "b"]);
  assert.equal(starts, 2);
  codex.stop();
});

test("a new chat's first message goes on a thread opened ahead, opened and asked exactly as its own would be", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "clem-codex-"));
  const codex: any = new Codex("fixture", home, home), asked: { method: string; params: any }[] = [], store = new ChatSessions();
  let threads = 0, last: any;
  codex.start = async () => last = appServer({
    "account/read": signedIn, "model/list": () => ({ data: [{ model: "m", supportedReasoningEfforts: [] }] }), "thread/delete": () => ({}),
    "thread/start": () => ({ thread: { id: `00000000-0000-4000-8000-00000000000${++threads}` } }),
    "turn/start": (p) => {
      last.say({ method: "item/agentMessage/delta", params: { threadId: p.threadId, itemId: "i", delta: "Hello." } });
      last.say({ method: "turn/completed", params: { threadId: p.threadId, turn: { status: "completed" } } });
      return { turn: { id: "u" } };
    },
  }, asked);
  const of = (method: string) => asked.filter((a) => a.method === method).map((a) => a.params);
  const until = async (n: number) => { while (of("thread/start").length < n || codex.sparing) await new Promise((done) => setTimeout(done, 1)); };
  const ask = async (chat: string, id: string) => {
    let text = "";
    await codex.run(id, "Hi", (e: any) => { if (e.type === "delta") text += e.text; }, [], { model: "m" }, undefined, "the guide", async () => ({}), {}, undefined, { root: home, instructions: "rules" },
      { key: "u:" + chat, history: "", after: "after", prints: [], continuation: () => "Hi", store, account: "a" });
    assert.equal(text, "Hello.");
  };
  codex.prepare(true, true);
  await ask("one", "a");
  assert.equal(threads, 1, "nothing to go by before the first chat");
  codex.prepare(true, true); await until(2); codex.prepare(true, true); await new Promise((done) => setTimeout(done, 5));
  assert.equal(threads, 2, "one at a time");
  assert.equal(of("turn/start").length, 1, "and nothing is asked on it");
  await ask("two", "b");
  assert.equal(threads, 2);
  const same = (p: any) => JSON.stringify(p).replace(/127\.0\.0\.1:\d+/g, "HOST").replace(/[0-9a-f]{64}/g, "TOKEN").replace(/00000000-0000-4000-8000-\d{12}/g, "THREAD");
  assert.equal(same(of("thread/start")[1]), same(of("thread/start")[0]));
  assert.equal(same(of("turn/start")[1]), same(of("turn/start")[0]));
  assert.ok(JSON.stringify(of("turn/start")[1]).includes("the guide"));
  assert.equal(store.waiting("u:two")?.session, "00000000-0000-4000-8000-000000000002");

  // One nobody took is removed with its endpoint.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  codex.prepare(true, true); while (!codex.spare?.idle) await new Promise((done) => setImmediate(done));
  t.mock.timers.tick(SPARE_THREAD_MS + 1);
  t.mock.timers.reset();
  while (!of("thread/delete").length) await new Promise((done) => setTimeout(done, 1));
  assert.equal(codex.spare, null);
  assert.deepEqual(of("thread/delete"), [{ threadId: "00000000-0000-4000-8000-000000000003" }]);
  codex.stop();
});
