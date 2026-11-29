// Telegram from the VPS reads like the PC's main thread (owner, 2026-11-29: "it's like the one on laptop is smth while
// on vps is smth else", "why does it always keep sending me files", "make sure that ai knows when to clean up files on
// the vps ... I don't want the space to be 100%"): the VPS's Gemini uses the main thread's model and thinking level; the
// conversation the model reads keeps the person's own words even after many of Clem's posts; a file is sent only when
// asked for; a reminder is said once even when two rings overlap; copies of CMS files leave the VPS when room is needed.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recentTurns, telegramGuide } from "../core/telegram/thread.ts";
import { TELEGRAM_GUIDE } from "../core/telegram/guide.ts";
import { VPS_ACTIONS, VPS_GUIDE } from "../core/vps/tools.ts";
import { cleanNeed } from "../core/vps/limit.ts";
import { chooseModel } from "../desktop/engine/vps/antigravity.ts";
import { clearCmsCopies } from "../desktop/engine/vps/cms-cache.ts";
import { migrate, openPglite } from "../desktop/engine/db.ts";
import { DeviceStore } from "../desktop/engine/storage.ts";
import { Engine } from "../desktop/engine/index.ts";
import { ownTurn } from "../desktop/telegram-thread.ts";
import { host as fakeHost } from "./guc-fake.ts";

const setup = { configOptions: [
  { id: "model", type: "select", currentValue: "gemini-3.8-flash", options: [{ value: "gemini-3.8-flash", name: "Flash" }, { value: "gemini-4-hydrogen", name: "Hydrogen" }] },
] };
const levels = { configOptions: [{ id: "thinking_level", type: "select", currentValue: "low", options: [{ value: "low", name: "Low" }, { value: "medium", name: "Medium" }, { value: "high", name: "High" }] }] };

test("the VPS's Gemini answers with the main thread's model and thinking level, never another provider's", async () => {
  const sent: { method: string; params: any }[] = [];
  const acp = { request: async (method: string, params: any) => { sent.push({ method, params }); return params.configId === "model" ? levels : {}; } };
  await chooseModel({ acp } as never, "s1", setup, "antigravity:gemini-4-hydrogen", "medium");
  assert.deepEqual(sent.map((s) => [s.params.configId, s.params.value]), [["model", "gemini-4-hydrogen"], ["thinking_level", "medium"]]);
  sent.length = 0;
  await chooseModel({ acp } as never, "s1", setup, "claude:opus", "high");
  await chooseModel({ acp } as never, "s1", setup, "antigravity:gemini-9-unlisted");
  await chooseModel({ acp } as never, "s1", setup, undefined);
  assert.deepEqual(sent, [], "another provider's model, one the plan doesn't offer, or none: the agent's default stays");
});

test("the conversation Telegram reads keeps the person's words even after many of Clem's own posts", () => {
  const msgs = [
    { role: "user" as const, content: "my physics quiz 2 was 8/10, what do I need on the final" },
    { role: "assistant" as const, content: "For Physics 3 you need 28/40 on the final." },
    ...Array.from({ length: 30 }, (_, i) => ({ role: "assistant" as const, content: `News ${i}`, own: "sweep:" + i })),
  ];
  const text = recentTurns(msgs);
  assert.match(text, /physics quiz 2 was 8\/10/);
  assert.match(text, /Physics 3 you need 28\/40/);
  assert.match(text, /Clem \(by itself\): News 29/);
  assert.doesNotMatch(text, /News 0\b/, "only Clem's latest posts");
});

test("a file goes to Telegram only when the person asks for the file itself", () => {
  for (const g of [telegramGuide(), TELEGRAM_GUIDE]) {
    assert.match(g, /only when (?:the person|they) asks? for the file itself/);
    assert.match(g, /asks for your answer, not the file/);
  }
  assert.match(telegramGuide(), /never a reason to send it/);
});

test("a reminder is said once when the reminder job and the tick ring it at the same time", async () => {
  const T = Date.parse("2026-11-25T18:00:00Z");
  const ws = { spaces: [], plans: [], chats: [{ id: "main", kind: "main", messages: [] }], files: [], studySets: [], automations: [] };
  const h = fakeHost();
  h.workspace = async () => ws;
  const e = await Engine.open("once-owner", h, { memory: true, jobs: false, clock: () => T });
  h.speaker = e.organizer;
  try {
    await e.organizer.remind({ text: "Circuits Quiz 2 tomorrow 4:30 pm H17", at: T - 1000, source: "person" });
    await Promise.all([e.organizer.ring(), e.organizer.ring(), e.organizer.ring()]);
    assert.equal(h.briefs.length, 1, "the AI was asked once");
    assert.equal((await e.organizer.inbox()).posts.length, 1, "said once");
    assert.equal(await e.organizer.ring(), 0, "and it is done");
  } finally { await e.close(); }
});

test("a briefing asked for twice at once is written and sent once", async () => {
  let calls = 0;
  const state = { spaces: [], plans: [], chats: [{ id: "main", kind: "main", messages: [] as any[] }], files: [], studySets: [], automations: [] };
  const d = {
    ws: { state: () => state as never, change: (fn: (s: never) => never) => { Object.assign(state, fn(state as never)); } },
    complete: async () => { calls++; await new Promise((r) => setTimeout(r, 30)); return "Your Circuits quiz is tomorrow at 4:30 pm in H17."; },
    run: async () => ({}),
  };
  const [a, b] = await Promise.all([ownTurn(d as never, { key: "reminder:r1", brief: "quiz" }), ownTurn(d as never, { key: "reminder:r1", brief: "quiz" })]);
  assert.equal(calls, 1);
  assert.equal(a.messages.length + b.messages.length, 1);
  assert.equal(state.chats[0].messages.length, 1);
});

test("cleaning up the VPS: copies of CMS files go (oldest first, as much as needed), never the person's own files' bytes", async () => {
  const { backend, db } = await openPglite();
  const files = await mkdtemp(join(tmpdir(), "clem-cms-")), owner = "o1";
  try {
    await migrate(backend, "desktop/engine/migrations");
    const store = new DeviceStore(files, { location: "vps", sub: "" });
    const put = async (id: string, sha: string, size: number, daysAgo: number, onCms = true) => {
      const path = join(files, sha + ".pdf");
      await writeFile(path, Buffer.alloc(size));
      await writeFile(join(files, "guc_" + id + ".blob"), Buffer.alloc(size));
      if (onCms) await db.query("insert into guc_materials (owner_id, material_id, course_key, week, title, kind, url) values ($1, $2, 'c', 'w1', $3, 'lecture', $4)", [owner, id, "Lecture " + id, "https://cms.guc.edu.eg/" + id]);
      await db.query("insert into file_objects (owner_id, file_id, location, path, sha256, size, material_id, name, url, saved_at) values ($1, $2, 'vps', $3, $4, $5, $6, $7, $8, now() - ($9 || ' days')::interval)", [owner, "guc:" + id, path, sha, size, id, "Lecture " + id + ".pdf", "https://cms.guc.edu.eg/" + id, String(daysAgo)]);
    };
    const sha = (c: string) => c.repeat(64);
    await put("m1", sha("a"), 1000, 30);
    await put("m2", sha("b"), 1000, 20);
    await put("m3", sha("c"), 1000, 10);
    await put("m4", sha("d"), 1000, 40); // the person's own file uses the same bytes
    await put("m5", sha("e"), 1000, 50, false); // no longer on the CMS: kept
    let freed = 0;
    const c = await clearCmsCopies({ db, owner, store, files, inUse: async () => new Set([sha("d")]), freed: (b) => { freed += b; }, need: 1500 });
    assert.equal(c.files, 2, "as much as needed, oldest first");
    assert.equal(freed, 2000);
    const rows = await db.query<{ file_id: string; location: string }>("select file_id, location from file_objects where owner_id = $1 order by file_id", [owner]);
    assert.deepEqual(rows.map((r) => r.location), ["cms", "cms", "vps", "vps", "vps"]);
    const left = await readdir(files);
    assert.ok(!left.includes(sha("a") + ".pdf") && !left.includes("guc_m1.blob"), "its bytes and the Files link both go");
    assert.ok(left.includes(sha("d") + ".pdf") && left.includes(sha("e") + ".pdf"));
    const all = await clearCmsCopies({ db, owner, store, files, inUse: async () => new Set([sha("d")]), olderThanDays: 5 });
    assert.equal(all.files, 1, "the rest that is on the CMS and not in use");
    // A check doesn't download a cleared one again: its row still has the same link.
    const [r] = await db.query<{ url: string }>("select url from file_objects where owner_id = $1 and file_id = 'guc:m1'", [owner]);
    assert.equal(r.url, "https://cms.guc.edu.eg/m1");
  } finally { await backend.close(); await rm(files, { recursive: true, force: true }); }
});

test("when the worker cleans up by itself, and that the AI knows it can", () => {
  const GB = 1024 ** 3;
  assert.equal(cleanNeed({ total: 100 * GB, free: 30 * GB }), 0, "70% full: nothing");
  assert.equal(cleanNeed({ total: 100 * GB, free: 20 * GB }), 15 * GB, "80% full: back to 65%");
  assert.ok((VPS_ACTIONS as readonly string[]).includes("vps.cleanup"));
  assert.match(VPS_GUIDE, /vps\.cleanup/);
  assert.match(VPS_GUIDE, /over 75% full/);
});

test("copies fetched only to view or send are pruned after an hour", async () => {
  const temp = await mkdtemp(join(tmpdir(), "clem-temp-"));
  const h = fakeHost({ temp });
  const e = await Engine.open("temp-owner", h, { memory: true, jobs: false });
  try {
    await mkdir(temp, { recursive: true });
    await writeFile(join(temp, "old.pdf"), Buffer.alloc(500));
    const { utimes } = await import("node:fs/promises");
    const old = new Date(Date.now() - 2 * 3_600_000);
    await utimes(join(temp, "old.pdf"), old, old);
    await writeFile(join(temp, "new.pdf"), Buffer.alloc(100));
    assert.equal(await e.pruneTemp(), 500);
    assert.deepEqual(await readdir(temp), ["new.pdf"]);
  } finally { await e.close(); await rm(temp, { recursive: true, force: true }); }
});
