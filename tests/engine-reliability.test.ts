// The engine keeps going when one piece fails: a crashed database is noticed whatever wraps its message, a file a size
// rule held back comes back when the limit is raised, a file that couldn't be stored doesn't stop the rest, settings
// tapped quickly do everything each tap asked, and alerts and reminders stay queued until they were really said.
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cairo } from "../core/guc/hub.ts";
import { cairoAt } from "../core/proactivity/settings.ts";
import { isAbort } from "../desktop/engine/db.ts";
import { Engine, SETTLE_MS } from "../desktop/engine/index.ts";
import { nextRing } from "../desktop/engine/organizer.ts";
import { fakeGuc, host, noWait, site } from "./guc-fake.ts";

const T = (day: string, hm: string) => cairoAt(day, hm);

// ---------- #10 The database's abort ----------
test("a PGlite abort is recognised bare and inside a RuntimeError message; other errors are not", () => {
  assert.equal(isAbort(new Error("Aborted(). Build with -sASSERTIONS for more info.")), true);
  assert.equal(isAbort(new Error("RuntimeError: Aborted(OOM)")), true);
  assert.equal(isAbort("Aborted(Assertion failed)"), true);
  assert.equal(isAbort(new Error('relation "t" does not exist')), false);
  assert.equal(isAbort(new Error("NotAborted(x)")), false, "only the word on its own");
});

// ---------- #11, #12 Saving CMS files ----------
const U = (f: string) => "https://cms.guc.edu.eg/Uploads/1201/64/" + f;
const bytes = (s: string) => new TextEncoder().encode("%PDF-1.4 " + s);

/** GUC that never says a size up front (HEAD refused), so a size rule can only judge a file after downloading it. */
async function open(files: Record<string, Uint8Array>) {
  const dir = await mkdtemp(join(tmpdir(), "clem-reliable-"));
  const guc = fakeGuc(site(), { etags: true, files });
  const http: typeof guc.http = (r, c) => r.method === "HEAD" ? Promise.resolve({ status: 405, headers: {}, body: "" }) : guc.http(r, c);
  const h = host({ files: join(dir, "Files") });
  const engine = await Engine.open("owner-r", h, { http, sleep: noWait, memory: true, jobs: false });
  await engine.connect("student.name", "secret");
  await engine.link("subj-1", "1201:64");
  await (engine as any).light;
  const downloads = (from: number) => guc.log.slice(from).filter((r) => r.binary).map((r) => r.url);
  return { engine, guc, downloads, close: async () => { await engine.close(); await rm(dir, { recursive: true, force: true }); } };
}

test("a file over the size limit is skipped while it still is, and saved once the limit is raised or removed", async () => {
  const t = await open({ [U("lecture-1.pdf")]: bytes("one"), [U("lecture-3.pdf")]: bytes("three"), [U("tutorial-3.pdf")]: new Uint8Array(2 * 1024 * 1024) });
  try {
    await t.engine.setSettings("subj-1", { save: { kinds: { slides: false, assignments: true, sheets: false, other: false }, maxMB: 1 } });
    let at = t.guc.log.length;
    assert.equal((await t.engine.check("subj-1", "rules"))?.saved, 0);
    assert.deepEqual(t.downloads(at), [U("tutorial-3.pdf")], "downloaded once to learn its size");
    const [seen] = await t.engine.db.query<{ size: string }>("select size from guc_too_big where owner_id = 'owner-r'");
    assert.equal(Number(seen.size), 2 * 1024 * 1024, "its size is kept");

    at = t.guc.log.length;
    assert.equal((await t.engine.check("subj-1", "rules"))?.saved, 0);
    assert.deepEqual(t.downloads(at), [], "still over 1 MB: not downloaded again");

    await t.engine.setSettings("subj-1", { save: { maxMB: 5 } });
    at = t.guc.log.length;
    assert.equal((await t.engine.check("subj-1", "rules"))?.saved, 1, "under the raised limit: saved");
    assert.deepEqual(t.downloads(at), [U("tutorial-3.pdf")]);
  } finally { await t.close(); }

  const u = await open({ [U("tutorial-3.pdf")]: new Uint8Array(2 * 1024 * 1024) });
  try {
    await u.engine.setSettings("subj-1", { save: { kinds: { slides: false, assignments: true, sheets: false, other: false }, maxMB: 1 } });
    await u.engine.check("subj-1", "rules");
    await u.engine.setSettings("subj-1", { save: { maxMB: null } });
    assert.equal((await u.engine.check("subj-1", "rules"))?.saved, 1, "no limit any more: saved");
  } finally { await u.close(); }
});

test("a file that can't be stored doesn't stop the ones after it, and is counted as a storage error, not a broken link", async () => {
  const t = await open({ [U("lecture-1.pdf")]: bytes("one"), [U("lecture-3.pdf")]: bytes("three"), [U("tutorial-3.pdf")]: bytes("tutorial") });
  try {
    await t.engine.setSettings("subj-1", { save: { kinds: { slides: true, assignments: true, sheets: false, other: false } } });
    const store = (t.engine as any).deviceStore, put = store.put.bind(store);
    let failures = 1;
    store.put = (...a: Parameters<typeof put>) => failures-- > 0 ? Promise.reject(new Error("ENOSPC: no space left on device")) : put(...a);
    const first = await t.engine.check("subj-1", "rules");
    assert.deepEqual([first?.saved, first?.failed], [2, 1], "the other two were stored");
    assert.match(String(first?.storeError), /ENOSPC/);
    assert.equal((await t.engine.subject("subj-1")).lastCheck?.error, "storage");

    const again = await t.engine.check("subj-1", "rules");
    assert.deepEqual([again?.saved, again?.failed], [1, 0], "tried again next check, and kept");
  } finally { await t.close(); }
});

// ---------- #13 Settings tapped quickly ----------
test("two quick settings changes run everything either asked for: a file check wins over a Drive copy", async () => {
  const engine = await Engine.open("owner-s", host(), { memory: true, jobs: false });
  const ran: string[] = [];
  (engine as any).check = async (id: string, trigger: string) => { ran.push(`check ${id} ${trigger}`); return null; };
  (engine as any).copyToDrive = async (id: string) => { ran.push(`copy ${id}`); };
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    (engine as any).settle("subj-1", true);   // new save rules
    (engine as any).settle("subj-1", false);  // then the Drive copy turned on
    mock.timers.tick(SETTLE_MS);
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(ran, ["check subj-1 rules"], "the file check the first tap asked for still runs (and copies to Drive)");

    (engine as any).settle("subj-2", false);
    mock.timers.tick(SETTLE_MS);
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(ran.slice(1), ["copy subj-2"], "a Drive change alone only copies");
  } finally { mock.timers.reset(); await engine.close(); }
});

// ---------- #14 Quiet hours ----------
const SUN = "2026-11-15";
const space = (id: string, name: string) => ({ id, name, kind: "subject" as const, description: "", memory: "", sources: [] });
async function organizer(clock: { t: number }) {
  const h = Object.assign(host(), { pushed: [] as string[], failNotify: 0 });
  h.workspace = async () => ({ spaces: [space("circ", "Circuits")], plans: [], chats: [{ id: "main", kind: "main", messages: [] }], files: [], studySets: [], automations: [] });
  h.notify = (n) => { if (h.failNotify-- > 0) throw new Error("notification service down"); h.pushed.push(n.body); };
  const e = await Engine.open("org-owner", h, { memory: true, jobs: false, clock: () => clock.t });
  return { e, o: e.organizer, h };
}
const queued = (e: Engine) => e.db.query<{ event_key: string }>("select event_key from notify_queue where owner_id = 'org-owner'");

test("a push held by quiet hours stays queued until it is really sent, and a failed flush is picked up again", async () => {
  const clock = { t: T(SUN, "01:00") }, { e, o, h } = await organizer(clock);
  try {
    assert.equal(await o.push("k1", "Lab moved", "Thursday 13:45", {}), "deferred");
    clock.t = T(SUN, "07:40");
    h.failNotify = 1;
    assert.equal(await o.flush(), 0, "the notification failed");
    assert.deepEqual((await queued(e)).map((r) => r.event_key), ["k1"], "still queued, not deleted before sending");
    assert.deepEqual(h.pushed, []);
    assert.equal(await o.flush(), 1, "the next flush sends it");
    assert.deepEqual(await queued(e), [], "gone once sent");
    assert.equal(await o.flush(), 0);
    assert.deepEqual(h.pushed, ["Thursday 13:45"], "once");
  } finally { await e.close(); }
});

// ---------- #15, #16 Reminders ----------
const claims = (e: Engine) => e.db.query<{ key: string; status: string }>("select key, status from organizer_actions where owner_id = 'org-owner' and sweep = 'reminder' order by key");
const reminder = async (e: Engine, id: string) => (await e.db.query<{ at: Date; fired_at: Date | null }>("select at, fired_at from organizer_reminders where owner_id = 'org-owner' and id = $1", [id]))[0];

test("a reminder is marked said only after it was said: one no AI could say stays due and rings once one can", async () => {
  const clock = { t: T(SUN, "16:00") }, { e, o, h } = await organizer(clock);
  try {
    const r = await o.remind({ text: "Study: Circuits", at: T(SUN, "16:00"), source: "study" });
    assert.equal(await o.ring(), 0, "no AI to say it: not rung");
    assert.equal((await reminder(e, r.id)).fired_at, null, "still due");
    assert.deepEqual(await claims(e), [], "no claim left behind");

    h.speaker = o;
    clock.t = T(SUN, "16:10");
    assert.equal(await o.ring(), 1);
    assert.ok((await reminder(e, r.id)).fired_at, "done once said");
    assert.deepEqual((await claims(e)).map((c) => c.status), ["said"]);
    assert.equal(await o.ring(), 0);
  } finally { await e.close(); }
});

test("a reminder left ringing by a crash is taken over after a while; one being rung now is left to its ringer", async () => {
  const clock = { t: T(SUN, "16:00") }, { e, o, h } = await organizer(clock);
  try {
    const r = await o.remind({ text: "Call the lab", at: T(SUN, "16:00") });
    const key = `reminder:${r.id}:${new Date(T(SUN, "16:00")).toISOString()}`;
    await e.db.query("insert into organizer_actions (owner_id, key, sweep, action, text, status, created_at, updated_at) values ('org-owner', $1, 'reminder', '{}', 'x', 'ringing', $2, $2)", [key, new Date(clock.t)]);
    assert.equal(await o.ring(), 0, "someone else is ringing it");
    assert.equal((await reminder(e, r.id)).fired_at, null);
    assert.deepEqual(h.pushed, []);

    clock.t = T(SUN, "16:20");
    assert.equal(await o.ring(), 1, "their claim went stale: rung now");
    assert.deepEqual(h.pushed, ["Reminder: Call the lab."]);
    assert.deepEqual((await claims(e)).map((c) => c.status), ["said"]);
    assert.ok((await reminder(e, r.id)).fired_at);
  } finally { await e.close(); }
});

test("a repeating reminder keeps its Cairo time across daylight saving", async () => {
  // Egypt's summer time ends the night of Thursday 29 October 2026 and starts the night before Friday 24 April 2026.
  const day = (t: number) => `${cairo(t).ymd} ${cairo(t).time}`;
  assert.equal(day(nextRing(T("2026-10-29", "10:00"), "daily", T("2026-10-29", "10:00"))), "2026-10-30 10:00");
  assert.equal(nextRing(T("2026-10-29", "10:00"), "daily", T("2026-10-29", "10:00")) - T("2026-10-29", "10:00"), 25 * 3600e3, "a 25-hour day");
  assert.equal(day(nextRing(T("2026-04-20", "08:30"), "weekly", T("2026-04-20", "08:30"))), "2026-04-27 08:30");
  assert.equal(day(nextRing(T("2026-04-20", "08:30"), "daily", T("2026-06-01", "12:00"))), "2026-06-02 08:30", "long overdue: the next one after now");
  assert.equal(day(nextRing(T("2026-04-20", "08:30") + 15_000, "daily", T("2026-04-20", "08:30") + 15_000) - 15_000), "2026-04-21 08:30");

  const clock = { t: T("2026-10-29", "10:00") }, { e, o } = await organizer(clock);
  try {
    const r = await o.remind({ text: "Flashcards", at: T("2026-10-29", "10:00"), repeat: "daily" });
    assert.equal(await o.ring(), 1);
    assert.equal(day((await reminder(e, r.id)).at.getTime()), "2026-10-30 10:00", "still 10:00 after the clocks went back");
  } finally { await e.close(); }
});
