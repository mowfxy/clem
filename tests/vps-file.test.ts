// A CMS file comes from the worker as its own bytes, a worker not refreshed yet still answers the old way, and a reply
// cut off on the way is an error, never an empty answer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serveWorker, WorkerClient } from "../desktop/engine/vps/rpc.ts";

const at = (s: Server) => `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
const bytes = Uint8Array.from({ length: 300_000 }, (_, i) => i % 251);
const about = { id: "m1", name: "Vorlesung – Übung 5.pdf", type: "application/pdf", size: bytes.length, stored: true };
const base = { health: async () => ({}), workspace: async () => {}, lease: async () => ({}), notices: () => [] } as any;

test("a file is sent as it is, and what went wrong is said", async () => {
  const dir = await mkdtemp(join(tmpdir(), "clem-file-")), path = join(dir, "f.pdf"); await writeFile(path, bytes);
  const asked: string[] = [];
  const s = await serveWorker({ token: "t", port: 0, handlers: { ...base, call: async (p: string) => { asked.push(p); }, file: async (id: string) => { if (id !== "m1") throw Error("This file is no longer on the CMS."); return { ...about, path }; } } });
  try {
    const { bytes: got, ...rest } = await new WorkerClient(at(s), "t").file("m1");
    assert.deepEqual(rest, about, "its place on the worker is not sent");
    assert.deepEqual(Buffer.from(got), Buffer.from(bytes));
    assert.deepEqual(asked, []);
    await assert.rejects(new WorkerClient(at(s), "t").file("gone"), /no longer on the CMS/);
    await assert.rejects(new WorkerClient(at(s), "wrong").file("m1"), /Not allowed/);
  } finally { s.close(); s.closeAllConnections(); await rm(dir, { recursive: true, force: true }); }
});

test("a worker from before still answers", async () => {
  const s = await serveWorker({ token: "t", port: 0, handlers: { ...base, call: async (p: string, [id]: any[]) => { assert.equal(p, "fileBytes"); return { ...about, id, data: Buffer.from(bytes).toString("base64") }; } } });
  try { assert.deepEqual(Buffer.from((await new WorkerClient(at(s), "t").file("m1")).bytes), Buffer.from(bytes)); }
  finally { s.close(); s.closeAllConnections(); }
});

test("a reply cut off on the way is not an empty answer", async () => {
  const s = createServer((_q, r) => { r.writeHead(200, { "content-type": "application/json", "content-length": 500 }); r.write('{"result":'); setTimeout(() => r.destroy(), 20); });
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
  try { await assert.rejects(new WorkerClient(at(s), "t").call("status"), (e: any) => e.unreachable === true); }
  finally { s.close(); s.closeAllConnections(); }
});
