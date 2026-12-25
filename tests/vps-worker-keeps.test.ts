// The VPS worker over time (worker/index.ts): what waits for the PC survives a restart, and one heartbeat at a time.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startWorker } from "../worker/index.ts";
import { openPglite } from "../desktop/engine/db.ts";
import { seal, secretFile } from "../desktop/engine/vps/secrets.ts";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const start = async (dir: string, key: Uint8Array, backend: any, beat = 3_600_000, port = 20_000 + Math.floor(Math.random() * 20_000)) => {
  await mkdir(join(dir, "secrets"), { recursive: true });
  await writeFile(join(dir, "secrets", secretFile("rpc")), seal(key as Buffer, "rpc", "made-up-token"));
  return startWorker({ config: { owner: "keeps", accountService: "http://127.0.0.1:9" }, key,
  env: { CLEM_DATA: dir, CLEM_FILES: join(dir, "Files"), CLEM_PORT: String(port), CLEM_HOOK_PORT: "0", PATH: process.env.PATH }, migrations: "desktop/engine/migrations", backend, beat, complete: async () => "" } as any);
};

test("notices that wait for the PC are still there after the worker restarts, and are given once", async () => {
  const dir = await mkdtemp(join(tmpdir(), "clem-keeps-")), key = randomBytes(32), { backend } = await openPglite();
  const open = { ...backend, close: async () => {} }; // the same database for the next process
  const a = await start(dir, key, open);
  a.host.notify({ key: "k1", title: "PHYS 101", body: "The quiz moved." }); a.host.notify({ key: "k2", title: "PHYS 101", body: "A new sheet." });
  await a.stop();
  const b = await start(dir, key, open);
  assert.deepEqual(b.notices.map((n: any) => n.key), ["k1", "k2"]);
  b.notices.splice(0); await b.state!.set("notices", []); await b.stop();
  const c = await start(dir, key, open);
  assert.deepEqual(c.notices, []); await c.stop(); await backend.close();
});

test("a slow heartbeat is not overtaken by the next, and the lease goes on being renewed while a long answer is written", async () => {
  const dir = await mkdtemp(join(tmpdir(), "clem-keeps-")), { backend } = await openPglite();
  const w = await start(dir, randomBytes(32), backend, 100);
  let now = 0, most = 0, beats = 0; const runner = w.engine.runner.bind(w.engine);
  (w.engine as any).runner = async (run: boolean) => { beats++; most = Math.max(most, ++now); await wait(180); await runner(run); now--; };
  await wait(900); assert.equal(most, 1); assert.ok(beats >= 2);
  (w.engine as any).runner = async (run: boolean) => { beats++; return runner(run); };
  let release!: () => void; const drain = w.ws.ready.bind(w.ws); (w.ws as any).ready = () => new Promise((r) => { release = () => r(drain()); });
  await wait(300); beats = 0; await wait(600);
  assert.ok(beats >= 3, `${beats} beats while the work was still going`);
  (w.ws as any).ready = drain; release(); await w.stop();
});
