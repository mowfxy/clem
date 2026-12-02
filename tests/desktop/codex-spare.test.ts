import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { Codex } from "../../desktop/codex.ts";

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
