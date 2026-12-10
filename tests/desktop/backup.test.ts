import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { backupDue, expired, extractBackup, isEmptyWorkspace, previewBackup, readHeader, safeEntryName } from "../../desktop/backup.ts";
import { BackupService, readEditsScript, writeEditsScript, type DriveBackups, type EditStore } from "../../desktop/backup-service.ts";

const OWNER = "owner-1";
const workspace = {
  name: "Sam", memory: "", quiet: false, skills: [], visuals: [],
  spaces: [{ id: "bio", name: "Biology 101", kind: "subject", memory: "", sources: ["f1"], folders: [{ id: "w", name: "Worksheets", parentId: null, created: 1 }] }],
  files: [{ id: "f1", name: "Notes.pdf", size: 5, type: "application/pdf", created: 1, spaceId: "bio", folderId: "w" }, { id: "f2", name: "Lab.docx", size: 3, type: "application/octet-stream", created: 2, spaceId: "bio" }],
  chats: [{ id: "c1", title: "Osmosis", spaceId: "bio", updated: 3, messages: [{ id: "m1", role: "user", content: "Why?" }, { id: "m2", role: "assistant", content: "Because." }] }],
  studySets: [{ id: "s1", spaceId: "bio", kind: "flashcards", title: "Cells", created: 1, attempts: [{ at: 5, correct: 1, total: 2 }], items: [{ question: "ATP?", answer: "Mitochondria" }, { question: "Proteins?", answer: "Ribosomes" }],
    cards: [{ due: 1_800_000_000_000, stability: 4.2, difficulty: 5.1, reps: 3, lapses: 1, last: 1_700_000_000_000 }, null] }],
  automations: [{ id: "a1", name: "Weekly recap", prompt: "Recap the week", schedule: "weekly", enabled: true, spaceId: "bio" }],
};
const edits: [string, unknown][] = [["clem-document-f2", { revision: 2, content: { text: "edited" } }], [`clem-workflow:${OWNER}:plan1`, { signature: "x", tasks: [], updatedAt: 1 }]];

/**
 * The window's IndexedDB ("keyval-store"), shared by every account on the PC, as far as the backup scripts use it: the
 * real scripts run against it. A transaction's writes land together when it completes, or not at all when it fails.
 */
function fakeWindow(entries: Map<string, unknown>) {
  const state = { entries, failWrite: false as false | string };
  const request = <T,>(fn: () => T) => { const r: any = {}; queueMicrotask(() => { try { r.result = fn(); r.onsuccess?.(); } catch (e) { r.error = e; r.onerror?.(); } }); return r; };
  const db = {
    close() {},
    transaction(_name: string, mode: string) {
      const staged = new Map(state.entries), tx: any = {};
      const store = {
        getAllKeys: () => request(() => [...staged.keys()]),
        getAll: () => request(() => [...staged.values()]),
        delete: (k: string) => { if (mode !== "readwrite") throw Error("readonly"); staged.delete(k); },
        put: (v: unknown, k: string) => { if (mode !== "readwrite") throw Error("readonly"); staged.set(k, structuredClone(v)); },
      };
      tx.objectStore = () => store;
      setTimeout(() => {
        if (mode === "readwrite" && state.failWrite) { tx.error = Error(state.failWrite); tx.onerror?.(); return; }
        if (mode === "readwrite") { state.entries.clear(); for (const [k, v] of staged) state.entries.set(k, v); }
        tx.oncomplete?.();
      }, 1);
      return tx;
    },
  };
  const indexedDB = { open: () => request(() => db) };
  const run = (script: string) => new Function("indexedDB", "return " + script)(indexedDB) as Promise<any>;
  const store: EditStore = {
    read: async (owner, files) => JSON.parse(await run(readEditsScript(owner, files))),
    write: async (owner, list, files) => { await run(writeEditsScript(owner, list, files)); },
  };
  return { state, store };
}

/** A backup kept in a folder always says where it is. */
type Saved = Awaited<ReturnType<BackupService["backupNow"]>> & { path: string };
async function setup(shared?: Map<string, unknown>) {
  const root = await mkdtemp(join(tmpdir(), "clem-backup-test-"));
  const account = join(root, "Accounts", OWNER);
  await mkdir(join(account, "Files"), { recursive: true });
  await writeFile(join(account, "workspace.json"), JSON.stringify(workspace));
  await writeFile(join(account, "Files", "f1.blob"), Buffer.from("%PDF1"));
  // A file bigger than one encrypted chunk, so the body spans several.
  const big = Buffer.alloc(2_600_000);
  for (let i = 0; i < big.length; i++) big[i] = (i * 7919) % 251;
  await writeFile(join(account, "Files", "f2.blob"), big);
  const store = new Map<string, unknown>();
  const window = fakeWindow(shared || new Map(edits));
  const idb = window.state;
  let reloads = 0;
  const drive = new Map<string, { name: string; bytes: Buffer; trashed?: boolean }>();
  const fakeDrive: DriveBackups = {
    connected: async () => true,
    backupFolder: async () => "folder-clem-backups",
    backupFiles: async () => [...drive].filter(([, f]) => !f.trashed).map(([id, f]) => ({ id, name: f.name, size: f.bytes.length, at: 0 })),
    uploadFile: async (_folder, name, path) => { const id = "drive-file-" + drive.size.toString().padStart(4, "0"); drive.set(id, { name, bytes: await readFile(path) }); return { id }; },
    downloadFile: async (id, path) => writeFile(path, drive.get(id)!.bytes),
    trash: async (id) => { drive.get(id)!.trashed = true; },
  };
  const service = new BackupService({
    vault: { read: async (k, f) => (store.has(k) ? structuredClone(store.get(k)) : f) as any, write: async (k, v) => { store.set(k, structuredClone(v)); } },
    root, temp: join(root, "temp"), app: "0.0.0-test", drive: fakeDrive,
    edits: window.store,
    reload: () => { reloads++; },
  });
  return { root, account, service, idb, drive, state: () => ({ held: service.restoring, reloads }), big };
}
const read = async (account: string) => ({ workspace: JSON.parse(await readFile(join(account, "workspace.json"), "utf8")), f1: await readFile(join(account, "Files", "f1.blob")), f2: await readFile(join(account, "Files", "f2.blob")) });

test("a backup restores the whole workspace after the profile is wiped: chats, files, folders, cards with their review state, routines and edits", async () => {
  const { root, account, service, idb, state, big } = await setup();
  try {
    const target = join(root, "OneDrive", "Clem backups");
    await assert.rejects(service.backupNow(OWNER), /Choose where/);
    await assert.rejects(service.configure(OWNER, { passphrase: "short" }), /at least 8/);
    await assert.rejects(service.configure(OWNER, { destination: { kind: "folder", path: join(account, "Files") } }), /outside/);
    await service.configure(OWNER, { destination: { kind: "folder", path: target }, passphrase: "correct horse battery", schedule: "daily", keep: 3 });
    const made = await service.backupNow(OWNER) as Saved;
    assert.equal(made.summary.chats, 1);
    assert.equal(made.summary.cards, 2);
    assert.equal(made.summary.reviewed, 1);
    assert.equal(made.summary.edits, 2);
    assert.ok((await service.status(OWNER)).last?.at);
    // Nothing readable in the file without the passphrase: not a chat's words, not a file's bytes.
    const raw = await readFile(made.path);
    assert.equal(raw.includes(Buffer.from("Osmosis")), false);
    assert.equal(raw.includes(Buffer.from("%PDF1")), false);
    assert.equal((await readHeader(made.path)).header.kind, "manual");

    // The PC dies: a fresh profile has nothing.
    await rm(join(root, "Accounts"), { recursive: true, force: true });
    idb.entries.clear();
    const [item] = await service.list(OWNER);
    assert.equal(item.source, "folder");
    const preview = await service.preview(OWNER, item as any, "correct horse battery");
    assert.equal(preview.summary.files, 2);
    assert.equal(preview.current.empty, true);
    await assert.rejects(service.preview(OWNER, item as any, "wrong passphrase!"), /passphrase/);

    // An empty workspace is restored without asking.
    const done = await service.restore(OWNER, item as any, "correct horse battery", false);
    assert.equal("restored" in done && done.restored, true);
    const back = await read(account);
    assert.deepEqual(back.workspace, workspace);
    assert.deepEqual(back.f1, Buffer.from("%PDF1"));
    assert.ok(back.f2.equals(big));
    assert.deepEqual([...idb.entries], edits);
    assert.equal(state().reloads, 1);
    assert.equal(state().held, true, "saving waits until the window has reloaded the restored workspace");
    service.reloaded();
    assert.equal(state().held, false);
    assert.equal((await readdir(join(root, "Accounts"))).length, 1, "no staging or replaced folders are left behind");
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("restoring over work asks first, keeps a copy of it, and a wrong or damaged backup changes nothing", async () => {
  const { root, account, service } = await setup();
  try {
    const target = join(root, "Backups elsewhere");
    await service.configure(OWNER, { destination: { kind: "folder", path: target }, passphrase: "correct horse battery" });
    const made = await service.backupNow(OWNER) as Saved;
    const changed = { ...workspace, chats: [...workspace.chats, { id: "c2", title: "Newer chat", spaceId: null, updated: 9, messages: [] }] };
    await writeFile(join(account, "workspace.json"), JSON.stringify(changed));
    const item = { source: "folder" as const, path: made.path };

    const asked = await service.restore(OWNER, item, undefined, false);
    assert.equal("confirm" in asked && asked.confirm, true);
    assert.equal((asked as any).current.chats, 2);
    assert.equal(JSON.parse(await readFile(join(account, "workspace.json"), "utf8")).chats.length, 2, "nothing changes before the person confirms");

    // A changed byte in the body: refused before the workspace is touched.
    const broken = join(target, "Clem backup 2020-01-01 0000.clembackup");
    const bytes = await readFile(made.path);
    bytes[bytes.length - 40] ^= 1;
    await writeFile(broken, bytes);
    await assert.rejects(service.restore(OWNER, { source: "folder", path: broken }, undefined, true), /damaged|passphrase/);
    // Cut short.
    await writeFile(broken, (await readFile(made.path)).subarray(0, 4000));
    await assert.rejects(service.restore(OWNER, { source: "folder", path: broken }, undefined, true), /damaged|incomplete|passphrase/);
    assert.equal(JSON.parse(await readFile(join(account, "workspace.json"), "utf8")).chats.length, 2);
    assert.deepEqual(await readdir(join(root, "Accounts")), [OWNER]);
    // Only folders the person chose are read.
    await copyFile(made.path, join(root, "Clem backup 2020-01-01 0000.clembackup"));
    await assert.rejects(service.preview(OWNER, { source: "folder", path: join(root, "Clem backup 2020-01-01 0000.clembackup") }), /Pick that folder/);

    const done = await service.restore(OWNER, item, undefined, true);
    assert.ok("safety" in done && done.safety);
    assert.deepEqual(JSON.parse(await readFile(join(account, "workspace.json"), "utf8")), workspace);
    service.reloaded();
    // The copy made before restoring holds the newer chat, and can itself be restored.
    const safety = (await service.list(OWNER)).find((b) => b.name.startsWith("Clem before restore"))!;
    assert.equal((await service.preview(OWNER, safety as any)).summary.chats, 2);
    const dir = join(root, "check");
    await extractBackup((safety as any).path, "correct horse battery", dir);
    assert.equal(JSON.parse(await readFile(join(dir, "account", "workspace.json"), "utf8")).chats[1].title, "Newer chat");
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("backups to Google Drive upload, list, restore and keep only the newest", async () => {
  const { root, account, service, drive } = await setup();
  try {
    await service.configure(OWNER, { destination: { kind: "drive" }, passphrase: "correct horse battery", keep: 2 });
    for (let i = 0; i < 3; i++) await service.backupNow(OWNER);
    assert.equal([...drive.values()].filter((f) => !f.trashed).length, 2);
    assert.equal([...drive.values()].filter((f) => f.trashed).length, 1, "old backups go to Drive's trash, not deleted for good");
    const items = await service.list(OWNER);
    assert.equal(items.length, 2);
    await rm(join(root, "Accounts"), { recursive: true, force: true });
    await service.restore(OWNER, items[0] as any, undefined, false);
    assert.deepEqual((await read(account)).workspace, workspace);
    assert.equal((await readdir(join(root, "temp"))).filter((n) => n.startsWith("upload-")).length, 0, "the upload copy is removed");
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("a local folder keeps the newest backups; the schedule and entry names", async () => {
  const { root, service } = await setup();
  try {
    const target = join(root, "Dropbox");
    await service.configure(OWNER, { destination: { kind: "folder", path: target }, passphrase: "correct horse battery", keep: 2 });
    for (let i = 0; i < 3; i++) await service.backupNow(OWNER);
    assert.equal((await readdir(target)).length, 2);
    const { summary } = await previewBackup(join(target, (await readdir(target))[0]), "correct horse battery");
    assert.equal(summary.automations, 1);
  } finally { await rm(root, { recursive: true, force: true }); }
  const day = 86_400_000, now = Date.UTC(2026, 9, 23, 9);
  assert.equal(backupDue("off", undefined, now), false);
  assert.equal(backupDue("daily", undefined, now), true);
  assert.equal(backupDue("daily", { at: now - day + 2 * 3_600_000 }, now), false);
  assert.equal(backupDue("daily", { at: now - day + 1_800_000 }, now), true, "an hour early still counts, so a PC opened each morning backs up daily");
  assert.equal(backupDue("weekly", { at: now - 3 * day }, now), false);
  assert.equal(backupDue("weekly", { at: now - 7 * day }, now), true);
  assert.equal(backupDue("daily", { at: now - 3 * day, tried: now - 600_000 }, now), false, "a failed try waits an hour");
  assert.deepEqual(expired([{ name: "Clem backup 2026-01-01 0000.clembackup", at: 1 }, { name: "Clem backup 2026-01-02 0000.clembackup", at: 2 }, { name: "Clem before restore 2026-01-01 0000.clembackup", at: 3 }], 1).map((x) => x.at), [1]);
  for (const bad of ["../x", "a/../b", "C:/x", "a\\b", "", "a//b", "con."]) assert.equal(safeEntryName(bad), false, bad);
  assert.equal(safeEntryName("account/Files/abc.blob"), true);
});

test("a restore uses the backup that was previewed, and nothing else", async () => {
  const { root, account, service } = await setup();
  try {
    const target = join(root, "Backups");
    await service.configure(OWNER, { destination: { kind: "folder", path: target }, passphrase: "correct horse battery" });
    const made = await service.backupNow(OWNER) as Saved;
    await writeFile(join(account, "workspace.json"), JSON.stringify({ ...workspace, chats: [] }));
    const item = { source: "folder" as const, path: made.path };
    // The window previewed a different backup (made at another time) than the one now asked for.
    await assert.rejects(service.restore(OWNER, item, undefined, true, made.summary.createdAt - 60_000), /isn't the backup you looked at/);
    assert.equal(JSON.parse(await readFile(join(account, "workspace.json"), "utf8")).chats.length, 0, "nothing was replaced");
    assert.equal(service.restoring, false);
    const done = await service.restore(OWNER, item, undefined, true, made.summary.createdAt);
    assert.equal("restored" in done && done.restored, true);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("a workspace with only skills, visuals, plans or memory is not empty: restoring over it asks and copies it first", async () => {
  const blank = { name: "Thinker", memory: "", quiet: false, chats: [], spaces: [], files: [], skills: [], visuals: [], automations: [], studySets: [], plans: [] };
  assert.equal(isEmptyWorkspace(null), true);
  assert.equal(isEmptyWorkspace(blank), true);
  assert.equal(isEmptyWorkspace({ ...blank, skills: [{ id: "s" }] }), false);
  assert.equal(isEmptyWorkspace({ ...blank, visuals: [{ id: "v" }] }), false);
  assert.equal(isEmptyWorkspace({ ...blank, plans: [{ id: "p" }] }), false);
  assert.equal(isEmptyWorkspace({ ...blank, somethingNewer: [1] }), false, "a list a newer Clem adds counts too");
  assert.equal(isEmptyWorkspace({ ...blank, memory: "Likes biology" }), false);
  assert.equal(isEmptyWorkspace("not a workspace"), false, "when unsure, it is not called empty");

  const { root, account, service } = await setup();
  try {
    await service.configure(OWNER, { destination: { kind: "folder", path: join(root, "Backups") }, passphrase: "correct horse battery" });
    const made = await service.backupNow(OWNER) as Saved;
    const item = { source: "folder" as const, path: made.path };
    const onlySkills = { ...blank, skills: [{ id: "sk1", name: "Cite sources" }], visuals: [{ id: "v1", title: "Cell" }] };
    await writeFile(join(account, "workspace.json"), JSON.stringify(onlySkills));
    const asked = await service.restore(OWNER, item, undefined, false);
    assert.equal("confirm" in asked && asked.confirm, true, "skills and visuals are asked about");
    assert.equal((asked as any).current.skills, 1);
    const done = await service.restore(OWNER, item, undefined, true);
    assert.ok("safety" in done && done.safety, "and copied before they are replaced");
    service.reloaded();
    const check = join(root, "check");
    await extractBackup(done.safety!, "correct horse battery", check);
    assert.deepEqual(JSON.parse(await readFile(join(check, "account", "workspace.json"), "utf8")).skills, onlySkills.skills);

    // A workspace file that doesn't read: treated as something, asked about and copied as it is.
    await writeFile(join(account, "workspace.json"), "{ half a fil");
    const unsure = await service.preview(OWNER, item);
    assert.equal(unsure.current.empty, false);
    assert.equal((unsure.current as any).unreadable, true);
    assert.equal("fileIds" in unsure.current, false);
    assert.equal("confirm" in (await service.restore(OWNER, item, undefined, false)), true);
    const again = await service.restore(OWNER, item, undefined, true);
    service.reloaded();
    const check2 = join(root, "check2");
    await extractBackup((again as any).safety, "correct horse battery", check2);
    assert.equal(await readFile(join(check2, "account", "workspace.json"), "utf8"), "{ half a fil");

    // No workspace file, but files of its own in the folder: not empty either.
    await rm(join(account, "workspace.json"));
    assert.equal((await service.preview(OWNER, item)).current.empty, false);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("two accounts on one PC: each backs up and restores only its own document edits", async () => {
  const OTHER = "owner-2";
  // One IndexedDB for the whole Windows profile, holding both accounts' edits; owner-2's workspace has file g1.
  const shared = new Map<string, unknown>([
    ...edits,
    ["clem-document-g1", { revision: 4, content: { text: "owner-2's essay" } }],
    [`clem-workflow:${OTHER}:plan9`, { signature: "y", tasks: [], updatedAt: 2 }],
    [`clem-source:${OTHER}:g1`, { text: "cached" }],
    ["clem-ocr:k:1", "page text"],
  ]);
  const { root, account, service } = await setup(shared);
  try {
    const otherAccount = join(root, "Accounts", OTHER);
    await mkdir(otherAccount, { recursive: true });
    await writeFile(join(otherAccount, "workspace.json"), JSON.stringify({ ...workspace, files: [{ id: "g1", name: "Essay.docx", size: 1, type: "x", created: 1 }] }));
    await service.configure(OWNER, { destination: { kind: "folder", path: join(root, "Backups") }, passphrase: "correct horse battery" });
    const made = await service.backupNow(OWNER) as Saved;
    assert.equal(made.summary.edits, 2, "owner-1's backup holds its own edit and checkpoint, not owner-2's");
    const dir = join(root, "look");
    await extractBackup(made.path, "correct horse battery", dir);
    const held = JSON.parse(await readFile(join(dir, "indexeddb.json"), "utf8")).entries.map(([k]: [string]) => k).sort();
    assert.deepEqual(held, ["clem-document-f2", `clem-workflow:${OWNER}:plan1`]);

    // owner-1 edits a document, then restores: its edit goes back to the backup's, owner-2's are untouched.
    shared.set("clem-document-f2", { revision: 9, content: { text: "newer" } });
    shared.set("clem-document-f1", { revision: 1, content: { text: "f1 edit made after the backup" } });
    await service.restore(OWNER, { source: "folder", path: made.path }, undefined, true);
    service.reloaded();
    assert.deepEqual(shared.get("clem-document-f2"), { revision: 2, content: { text: "edited" } });
    assert.equal(shared.has("clem-document-f1"), false, "this account's edits not in the backup are cleared");
    assert.deepEqual(shared.get("clem-document-g1"), { revision: 4, content: { text: "owner-2's essay" } });
    assert.ok(shared.has(`clem-workflow:${OTHER}:plan9`));
    assert.ok(shared.has(`clem-source:${OTHER}:g1`));
    assert.ok(shared.has("clem-ocr:k:1"));

    // A backup made before edits were kept per account held every account's documents. Restoring it as owner-1 puts
    // back only the documents of the workspace it restores, and never owner-2's.
    const vault = new Map<string, unknown>([["backup-pass-" + OWNER, "correct horse battery"]]);
    const legacy = new BackupService({
      vault: { read: async (k, f) => (vault.has(k) ? vault.get(k) : f) as any, write: async (k, v) => { vault.set(k, v); } },
      root, temp: join(root, "temp2"), app: "0.3.70", drive: {} as DriveBackups,
      edits: { read: async () => [...shared], write: async () => {} },
      reload: () => {},
    });
    shared.set("clem-document-g1", { revision: 5, content: { text: "owner-2 at backup time" } });
    await legacy.configure(OWNER, { destination: { kind: "folder", path: join(root, "Old") } });
    const old = await legacy.backupNow(OWNER) as Saved;
    shared.set("clem-document-g1", { revision: 6, content: { text: "owner-2 now" } });
    service.allowFolder(join(root, "Old"));
    await service.restore(OWNER, { source: "folder", path: old.path }, undefined, true);
    service.reloaded();
    assert.deepEqual(shared.get("clem-document-g1"), { revision: 6, content: { text: "owner-2 now" } }, "owner-2's edit is not rolled back by owner-1's old backup");
    assert.deepEqual(shared.get("clem-document-f2"), { revision: 2, content: { text: "edited" } });
    assert.deepEqual(JSON.parse(await readFile(join(account, "workspace.json"), "utf8")), workspace);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("a restore whose document edits fail is undone, says so, and can be tried again", async () => {
  const { root, account, service, idb, state } = await setup();
  try {
    await service.configure(OWNER, { destination: { kind: "folder", path: join(root, "Backups") }, passphrase: "correct horse battery" });
    const made = await service.backupNow(OWNER) as Saved;
    const changed = { ...workspace, chats: [...workspace.chats, { id: "c2", title: "Newer chat", spaceId: null, updated: 9, messages: [] }] };
    await writeFile(join(account, "workspace.json"), JSON.stringify(changed));
    idb.entries.set("clem-document-f2", { revision: 7, content: { text: "newer edit" } });
    const before = new Map(idb.entries);
    const item = { source: "folder" as const, path: made.path };

    idb.failWrite = "QuotaExceededError";
    await assert.rejects(service.restore(OWNER, item, undefined, true), /didn't finish.*QuotaExceededError.*put back as it was.*Try again/);
    assert.deepEqual(JSON.parse(await readFile(join(account, "workspace.json"), "utf8")), changed, "the old workspace is back");
    assert.deepEqual(idb.entries, before, "and so are its edits");
    assert.equal(state().held, false, "saving is allowed again");
    assert.equal(state().reloads, 0, "a failed restore doesn't reload as if it worked");
    assert.deepEqual(await readdir(join(root, "Accounts")), [OWNER], "no staging or replaced folders are left behind");
    assert.equal((await service.status(OWNER)).running, false);

    idb.failWrite = false;
    const done = await service.restore(OWNER, item, undefined, true);
    assert.equal("restored" in done && done.restored, true);
    assert.deepEqual(JSON.parse(await readFile(join(account, "workspace.json"), "utf8")), workspace);
    assert.deepEqual(idb.entries.get("clem-document-f2"), { revision: 2, content: { text: "edited" } });
    assert.equal(state().reloads, 1);
    assert.deepEqual(await readdir(join(root, "Accounts")), [OWNER]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("a restore that can't read the window's edits changes nothing", async () => {
  const { root, account, service, idb } = await setup();
  try {
    await service.configure(OWNER, { destination: { kind: "folder", path: join(root, "Backups") }, passphrase: "correct horse battery" });
    const made = await service.backupNow(OWNER) as Saved;
    await writeFile(join(account, "workspace.json"), JSON.stringify({ ...workspace, chats: [] }));
    (service as any).edits = { read: async () => { throw Error("Open Clem and try again."); }, write: async () => { throw Error("unreachable"); } };
    await assert.rejects(service.restore(OWNER, { source: "folder", path: made.path }, undefined, true), /Nothing was restored/);
    assert.equal(JSON.parse(await readFile(join(account, "workspace.json"), "utf8")).chats.length, 0);
    assert.equal(service.restoring, false);
    assert.ok(idb.entries.size);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("status says a scheduled backup is running only while it runs", async () => {
  const { root, service } = await setup();
  try {
    await service.configure(OWNER, { destination: { kind: "folder", path: join(root, "Backups") }, passphrase: "correct horse battery", schedule: "daily" });
    const tick = service.tick(OWNER);
    await new Promise((r) => setTimeout(r, 5));
    assert.equal((await service.status(OWNER)).running, true, "the settings page sees it start");
    await tick;
    const after = await service.status(OWNER);
    assert.equal(after.running, false, "and sees it finish, so \"Backing up…\" ends");
    assert.ok(after.last?.at);
  } finally { await rm(root, { recursive: true, force: true }); }
});
