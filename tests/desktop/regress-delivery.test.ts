// What reaches the person's files and what is taken away again: files made by an answer a usage limit cut off, old
// versions of a file, and the processes an AI's server leaves behind. The first two run the real app start (app/boot.ts).
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { build } from "esbuild";
import { AppServer } from "../../desktop/app-server.ts";
import { startApp, type App } from "./app/boot.ts";

let app: App;
before(async () => { app = await startApp({ signedIn: true, claude: [
  { when: "Make two tables", write: { "first.csv": "a,b\n1,2\n" }, limit: true },
  { when: "Carry on", write: { "second.csv": "c,d\n3,4\n" }, text: "Both tables are ready." },
] }); });
after(() => app?.close());

/** One message in a chat, and every event of its answer up to its end. */
async function say(messages: { role: string; content: string }[]) {
  const id = crypto.randomUUID();
  await app.ask({ action: "chat", id, scope: "chat:c1", chat: "c1", model: "claude:sonnet", messages });
  return app.until((id: string) => {
    const events = (globalThis as any).electron.log.sent.filter((s: any) => s.channel === "clem:chat" && s.args[0].id === id).map((s: any) => s.args[0]);
    return events.some((e: any) => e.type === "done" || e.type === "error") && events;
  }, id) as Promise<any[]>;
}
const files = (events: any[]) => events.filter((e) => e.type === "artifact").map((e) => e.file.name).sort();

test("BUG-116: files of an answer a usage limit stopped are held, and arrive with the answer that finishes the task", async () => {
  const ask = { role: "user", content: "Make two tables as CSV files." };
  const stopped = await say([ask]);
  assert.ok(stopped.at(-1).limit, "it ended on the limit: " + JSON.stringify(stopped.at(-1)));
  assert.deepEqual(files(stopped), [], "a half-finished set is not handed over");
  const finished = await say([ask, { role: "assistant", content: "Stopped." }, { role: "user", content: "Carry on." }]);
  assert.equal(finished.at(-1).type, "done");
  assert.deepEqual(files(finished), ["first.csv", "second.csv"]);
});

test("BUG-237: the 21st version of a file removes the oldest one's bytes from disk, and only that one's", async () => {
  // The window's own store (src/store.ts), talking to this app.
  const real = globalThis.fetch;
  (globalThis as any).window = { clemDesktop: {} };
  const memory = "const m = new Map(); export const get = async (k) => m.get(k), set = async (k, v) => { m.set(k, v); }, del = async (k) => { m.delete(k); };";
  const out = await build({ entryPoints: ["src/store.ts"], bundle: true, write: false, format: "esm", platform: "node", logLevel: "silent",
    plugins: [{ name: "browser-store", setup(b) { b.onResolve({ filter: /^idb-keyval$/ }, () => ({ path: "idb", namespace: "memory" })); b.onLoad({ filter: /.*/, namespace: "memory" }, () => ({ contents: memory })); } }] });
  globalThis.fetch = (async (url: string, init: any = {}) => app.fetch(url, { method: init.method, body: init.body && await new Response(init.body).text() })) as typeof fetch;
  try {
    const store = await import("data:text/javascript;base64," + Buffer.from(out.outputFiles[0].text).toString("base64"));
    store.setStorageNamespace(app.owner);
    let versions: any[] = [];
    for (let i = 1; i <= 21; i++) {
      await store.storeBlob("v" + i, new Blob(["version " + i]));
      await store.storeBlob("spec-v" + i, new Blob(["source " + i]));
      versions = store.addVersion(versions, { blob: "v" + i, at: i });
    }
    assert.deepEqual(versions.map((v) => v.blob), Array.from({ length: 20 }, (_, i) => "v" + (21 - i)));
    for (let i = 0; i < 100 && (await store.getBlob("spec-v1") || await store.getBlob("v1")); i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(await store.getBlob("v1"), undefined);
    assert.equal(await store.getBlob("spec-v1"), undefined);
    for (const id of ["v2", "spec-v2", "v21"]) assert.ok(await store.getBlob(id), id + " stays for Undo");
    assert.equal(await (await store.getBlob("v2")).text(), "version 2");
  } finally { globalThis.fetch = real; delete (globalThis as any).window; }
});

test("BUG-157: closing an AI's server ends the processes it started too", { skip: process.platform !== "win32" && "Windows only" }, async () => {
  // A server that starts a process of its own, as Codex does (one Windows doesn't end with it), and tells its number.
  const server = `const { spawn } = require("child_process"), c = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore", detached: true, windowsHide: true });
    require("readline").createInterface({ input: process.stdin }).on("line", (l) => { const m = JSON.parse(l); if (m.id !== undefined) console.log(JSON.stringify({ id: m.id, result: { helper: c.pid } })); });`;
  const child = spawn(process.execPath, ["-e", server], { stdio: "pipe", windowsHide: true }), connection = new AppServer(child);
  const { helper } = await connection.request<{ helper: number }>("anything", {});
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  assert.ok(alive(helper) && alive(child.pid!));
  try {
    connection.close();
    for (let i = 0; i < 200 && (alive(helper) || alive(child.pid!)); i++) await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual([alive(child.pid!), alive(helper)], [false, false]);
  } finally { for (const pid of [helper, child.pid!]) try { process.kill(pid); } catch { /* gone */ } }
});
