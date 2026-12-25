// A workspace kept in the browser by an old version, opened by the desktop app for the first time: what goes to disk is
// already repaired (a project reply cut off when the app closed reads as stopped, an old "interrupted" line is gone from the
// answer's text), with its files, and it is what the app then uses. One that can't be read is not written over the disk.
import { chromium } from "@playwright/test";
import { createServer } from "vite";
import assert from "node:assert/strict";
import { mockLocalStorage } from "./fixture-local-storage.mjs";

const server = await createServer({ server: { host: "127.0.0.1", port: 5247, strictPort: true }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch();
try {
  const context = await browser.newContext();
  await context.route("**/fixture", (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html><title>store</title>" }));
  const old = await context.newPage();
  await old.goto("http://127.0.0.1:5247/fixture");
  await old.evaluate(async () => {
    const store = await import("/src/store.ts");
    const workspace = {
      ...store.emptyState, name: "Sam",
      spaces: [{ id: "launch", name: "Launch", kind: "project", description: "", memory: "", sources: [] }],
      files: [{ id: "brief", name: "Brief.txt", size: 5, type: "text/plain", created: 1, spaceId: null }],
      chats: [{ id: "c1", title: "Osmosis", spaceId: null, updated: 1, messages: [{ id: "u", role: "user", content: "Explain" }, { id: "a", role: "assistant", content: "Water moves.\n\n*Interrupted.*" }] }],
      rooms: [{ spaceId: "launch", messages: [{ id: "m1", from: "you", content: "Check it", at: 1 }], threads: [{ id: "t1", agent: "Researcher", title: "Facts", status: "working", created: 1, updated: 1, messages: [{ id: "b", from: "coordinator", content: "Check the facts", at: 1 }] }] }],
    };
    store.setStorageNamespace("good"); await store.saveState(workspace); await store.storeBlob("brief", new Blob(["brief"]));
    store.setStorageNamespace("broken"); await store.saveState({ ...workspace, skills: undefined });
  });
  const desktop = async (owner) => {
    const page = await context.newPage(), written = [];
    await page.addInitScript(() => { window.clemDesktop = { onAuth: () => () => {}, onChat: () => () => {}, onAttachment: () => () => {}, invoke: async () => ({}) }; });
    await mockLocalStorage(page);
    page.on("request", (r) => { if (r.method() === "PUT") written.push([new URL(r.url()).pathname.replace(/^.*\/api\/local\//, ""), r.postData()]); });
    await page.goto("http://127.0.0.1:5247/fixture");
    const used = await page.evaluate(async (owner) => { const store = await import("/src/store.ts"); store.setStorageNamespace(owner); try { return { first: await store.loadState(), again: await store.loadState(), brief: await (await store.getBlob("brief"))?.text() }; } catch (e) { return { error: e.message }; } }, owner);
    await page.close();
    return { used, written };
  };
  const { used, written } = await desktop("good");
  const disk = JSON.parse(written.find(([path]) => path === "state")[1]);
  assert.equal(disk.rooms[0].threads[0].status, "stopped", "nothing on disk is still working: " + JSON.stringify(disk.rooms));
  assert.equal(disk.chats[0].messages[1].content, "Water moves.");
  assert.deepEqual(used.first, disk, "the app uses what it wrote"); assert.deepEqual(used.again, disk, "and reads the same next time");
  assert.equal(used.brief, "brief");
  assert.deepEqual(written.map(([path]) => path), ["files/brief", "state"], "files first, so a move cut short is made again");
  const broken = await desktop("broken");
  assert.match(broken.used.error, /incomplete|Invalid/); assert.deepEqual(broken.written, []);
  console.log("PASS an old browser workspace is repaired before it goes to disk");
} finally {
  await browser.close();
  await server.close();
}
