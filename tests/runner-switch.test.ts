// The engine's runner switch and the Telegram inbox loop under a stop that is still finishing when a start comes (the
// VPS heartbeat hands jobs to the worker while disableWorker or forget hands them back).
import test from "node:test";
import assert from "node:assert/strict";
import { Engine } from "../desktop/engine/index.ts";
import { TelegramRelay } from "../desktop/engine/telegram.ts";
import type { EngineHost } from "../desktop/engine/host.ts";
import { host } from "./guc-fake.ts";

test("runner: an on that comes while an off is still stopping leaves jobs running, not stopped", async () => {
  const engine = await Engine.open("switch-owner", host(), { memory: true, jobs: false });
  try {
    await engine.runner(true);
    await Promise.all([engine.runner(false), engine.runner(true)]);
    assert.equal(engine.isRunner, true);
    assert.ok((engine as unknown as { jobs?: unknown }).jobs, "the jobs of the last switch are running");
    await Promise.all([engine.runner(true), engine.runner(false)]);
    assert.equal(engine.isRunner, false);
    assert.equal((engine as unknown as { jobs?: unknown }).jobs, undefined);
  } finally { await engine.close(); }
});

test("telegram: a start while a stop is finishing never runs two inbox loops at once", async () => {
  let pulling = 0, most = 0, pulls = 0;
  const account: NonNullable<EngineHost["account"]> = async (path, _init, signal) => {
    if (path === "/telegram") return Response.json({ configured: true, access: "approved", paired: { name: "Test", since: Date.now() } });
    if (path.startsWith("/telegram/inbox")) {
      pulling++; pulls++; most = Math.max(most, pulling);
      await new Promise<void>((r) => { const t = setTimeout(r, 20); signal?.addEventListener("abort", () => { clearTimeout(t); r(); }); });
      pulling--;
      return Response.json({ items: [], paired: true });
    }
    return Response.json({});
  };
  const relay = new TelegramRelay({ db: { query: async () => [] } as any, owner: "o", host: { ...host(), account } as EngineHost, organizer: {} as any, engine: {} as any });
  relay.start();
  await new Promise((r) => setTimeout(r, 30));
  const stopping = relay.stop();
  relay.start();
  await stopping;
  const before = pulls;
  await new Promise((r) => setTimeout(r, 120));
  assert.ok(pulls > before, "the new loop pulls");
  assert.equal(most, 1, "one pull at a time");
  await relay.stop();
  const after = pulls;
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(pulls, after, "stopped means no loop is left pulling");
});
