import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { diffIndex, relevant, FolderWatcher, type FolderEvent } from "../../desktop/folder-watch.ts";
import type { IndexedFile } from "../../desktop/folders.ts";

const file = (path: string, hash: string): IndexedFile => ({ path, hash, mtime: 0, size: 1, text: "" });

test("index diff reports content changes, not touches", () => {
  const delta = diffIndex([file("a.md", "1"), file("b.md", "2"), file("gone.md", "3")], [file("a.md", "1"), file("b.md", "9"), file("new.md", "4")]);
  assert.deepEqual(delta, { added: ["new.md"], changed: ["b.md"], removed: ["gone.md"] });
  assert.ok(relevant("notes/week1.md") && relevant("notes"));
  assert.ok(!relevant("node_modules/x.js") && !relevant(".git/HEAD") && !relevant("photo.png") && !relevant("secrets.txt"));
});

test("watcher debounces, reports outside changes and absorbs Clem's own edits", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let disk = [file("a.md", "1")];
  const emitted: FolderEvent[] = [];
  const fake = new EventEmitter() as EventEmitter & { close(): void };
  let listener: (event: string, name: string | null) => void = () => {};
  fake.close = () => {};
  const watcher = new FolderWatcher(async () => disk, (e) => emitted.push(e), (_p, l) => { listener = l; return fake as never; });
  watcher.sync([{ id: "f", scope: "subject:bio", path: "C:/Notes/Bio" }]);
  await Promise.resolve();
  disk = [file("a.md", "2"), file("b.md", "3")];
  listener("change", "a.md"); listener("change", "b.md"); listener("change", "image.png");
  t.mock.timers.tick(1500);
  await watcher.check("f");
  assert.equal(emitted.length, 1);
  assert.deepEqual(emitted[0], { folderId: "f", scope: "subject:bio", folder: "Bio", added: ["b.md"], changed: ["a.md"], removed: [] });
  disk = [file("a.md", "5"), file("b.md", "3")];
  watcher.absorb("f");
  await watcher.check("f");
  assert.equal(emitted.length, 1, "Clem's own write is not announced");
  watcher.sync([]);
  assert.deepEqual(watcher.watching(), []);
});

test("a request's own walk keeps a quiet folder settled, and a failed first read is adopted silently", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  let disk = [file("a.md", "1")], fail = true;
  const emitted: FolderEvent[] = [];
  const fake = new EventEmitter() as EventEmitter & { close(): void };
  fake.close = () => {};
  const watcher = new FolderWatcher(async () => { if (fail) throw Error("unreadable"); return disk; }, (e) => emitted.push(e), () => fake as never);
  watcher.sync([{ id: "f", scope: "subject:bio", path: "C:/Bio" }]);
  await new Promise((r) => setImmediate(r));
  assert.equal(watcher.settled("f", "C:/Bio"), undefined);
  fail = false;
  await watcher.check("f");
  assert.equal(emitted.length, 0, "files are not all reported as added after a failed first read");
  assert.deepEqual(watcher.settled("f", "C:/Bio"), disk);
  t.mock.timers.tick(11 * 60_000);
  assert.equal(watcher.settled("f", "C:/Bio"), undefined);
  watcher.refresh("f", "C:/Bio", disk);
  assert.deepEqual(watcher.settled("f", "C:/Bio"), disk, "an unchanged walk keeps the index settled");
  disk = [file("a.md", "2")];
  watcher.refresh("f", "C:/Bio", disk);
  assert.equal(watcher.settled("f", "C:/Bio"), undefined, "a changed walk waits for the watcher's check");
  t.mock.timers.tick(1500);
  await watcher.check("f");
  assert.equal(emitted.length, 1);
  assert.deepEqual(emitted[0].changed, ["a.md"]);
  watcher.stop();
});

test("stopping while the first read is still running leaves nothing watched, read again or reported", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const emitted: FolderEvent[] = [], open = new Set<object>();
  let finish: (files: IndexedFile[]) => void = () => {}, reads = 0, touched: (event: string, name: string | null) => void = () => {};
  const watcher = new FolderWatcher(
    () => { reads++; return new Promise((resolve) => { finish = resolve; }); },
    (e) => emitted.push(e),
    (_p, listener) => { const one = Object.assign(new EventEmitter(), { close() { open.delete(one); } }); open.add(one); touched = listener; return one as never; },
  );
  const folder = { id: "f", scope: "subject:bio", path: "C:/Bio" };
  const later = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); await new Promise((r) => setImmediate(r)); };
  watcher.sync([folder]);
  touched("change", "a.md"); // a change waits to be read as well
  watcher.stop(); // sign-out
  finish([file("a.md", "1")]);
  await later();
  t.mock.timers.tick(60_000);
  await later();
  assert.equal(open.size, 0, "a file watcher is still open");
  assert.equal(reads, 1, "the folder is read again after sign-out");
  // A late event from the closed watcher, or a read asked for just before, starts nothing either.
  touched("change", "a.md"); watcher.absorb("f"); await watcher.check("f");
  t.mock.timers.tick(60_000);
  await later();
  assert.deepEqual([reads, emitted.length, watcher.watching().length], [1, 0, 0]);
  // Signing in again watches it afresh.
  watcher.sync([folder]);
  assert.deepEqual([open.size, reads], [1, 2]);
  watcher.stop();
  assert.equal(open.size, 0);
});
