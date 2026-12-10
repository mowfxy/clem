// What makes Clem's GUC answers reliable (each case seen in the owner's real data, 2026-12-01): every read says how
// fresh it is, a stale copy is read again first, ranges the model words differently are understood, one name for the two
// parts of a course answers for both, no call hangs the turn, and a message GUC won't open now still says what it can.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { attendanceText, courseFamily, deadlinesText, deadlineWindow, freshnessLine, resolveSubject, sessionLabel, STALE_MS } from "../core/guc/ai-tools.ts";
import { cairo, type HubDeadline } from "../core/guc/hub.ts";
import { GUC_TOOL_LIMITS, runGucTool, type GucToolContext } from "../desktop/engine/ai-tools.ts";
import { GucError } from "../desktop/engine/errors.ts";
import { weekDate } from "../desktop/engine/guc-read.ts";
import { Engine } from "../desktop/engine/index.ts";
import type { Http } from "../desktop/engine/guc-client.ts";
import { fakeGuc, host, noWait, site } from "./guc-fake.ts";

// Tuesday 1 Dec 2026, 20:48 in Cairo (winter: +02:00).
const NOW = Date.parse("2026-12-01T18:48:00Z");
const at = (s: string) => Date.parse(s);
const COURSES = [
  { key: "45:70", code: "MATH 301", name: "Mathematics III", active: true },
  { key: "64:70", code: "DE 303", name: "Basic German 3", active: true },
  { key: "398:70", code: "PHYSP 301", name: "Physics III (P)", active: true },
  { key: "399:70", code: "PHYST 301", name: "Physics III (t)", active: true },
  { key: "20:70", code: "ELCT 301", name: "Electrical Circuits I", active: true },
];

test("deadline ranges: the words a model uses all mean a window of Cairo days", () => {
  const day = (r: string) => { const w = deadlineWindow(r, NOW) as { from: number; to: number }; return [new Date(w.from).toISOString(), new Date(w.to).toISOString()]; };
  assert.deepEqual(day("tomorrow"), ["2026-12-01T22:00:00.000Z", "2026-12-02T22:00:00.000Z"], "Wednesday, midnight to midnight in Cairo");
  assert.deepEqual(day("thursday"), ["2026-12-02T22:00:00.000Z", "2026-12-03T22:00:00.000Z"]);
  assert.deepEqual(day("this week"), [new Date(NOW).toISOString(), "2026-12-04T22:00:00.000Z"], "to the end of this Sat–Thu GUC week");
  assert.deepEqual(day("next week"), ["2026-12-04T22:00:00.000Z", "2026-12-11T22:00:00.000Z"], "the GUC week after, from Saturday");
  assert.deepEqual(day("2026-12-06"), ["2026-12-05T22:00:00.000Z", "2026-12-06T22:00:00.000Z"]);
  assert.deepEqual(day("2026-12-03..2026-12-06"), ["2026-12-02T22:00:00.000Z", "2026-12-06T22:00:00.000Z"]);
  assert.deepEqual(deadlineWindow("next 3 days", NOW), { from: NOW, to: NOW + 3 * 864e5 });
  assert.deepEqual(deadlineWindow("2 weeks", NOW), { from: NOW, to: NOW + 14 * 864e5 });
  assert.deepEqual(day("this month"), [new Date(NOW).toISOString(), "2026-12-31T22:00:00.000Z"]);
  assert.equal((deadlineWindow("overdue", NOW) as { to: number }).to, NOW);
  assert.ok("error" in deadlineWindow("2026-12-06..2026-12-01", NOW));
  assert.ok("error" in deadlineWindow("soonish", NOW));
  // Summer: Egypt is on +03:00, so "today" ends at 21:00 UTC, not 22:00.
  const july = Date.parse("2026-07-15T09:00:00Z");
  assert.equal(new Date((deadlineWindow("today", july) as { to: number }).to).toISOString(), "2026-07-15T21:00:00.000Z");
});

test("an empty range never reads as 'nothing at all': it names the range and the next item after it", () => {
  const list = [{ id: "q3", courseKey: "399:70", code: "PHYST 301", title: "Quiz 3", due: "2026-12-03T08:50:00Z", source: "announcement" }] as HubDeadline[];
  const out = deadlinesText(list, deadlineWindow("tomorrow", NOW) as { from: number; to: number }, NOW);
  assert.match(out, /^No deadlines between Wed 2 Dec, 00:00 and Wed 2 Dec, 23:59 in Coming up\. The next one after that: PHYST 301 Quiz 3 on Thu 3 Dec, 10:50/);
  assert.match(deadlinesText([], deadlineWindow("all", NOW) as { from: number; to: number }, NOW), /^No deadlines coming up in Coming up\.$/);
});

test("freshness: when GUC was read, and what is old, failed or missing, before every read", () => {
  assert.equal(freshnessLine({ lastSync: NOW - 23 * 60_000 }, NOW), "[GUC synced 23 min ago (Tue 2026-12-01 20:25 Cairo).]");
  assert.match(freshnessLine({}, NOW), /first sync hasn't finished, so this may be incomplete/);
  const old = freshnessLine({ lastSync: NOW - 2 * 864e5, error: { kind: "offline", message: "Clem couldn't reach GUC." }, missed: ["grades", "CSEN 301"], syncing: true }, NOW);
  assert.match(old, /^\[GUC synced 2 days ago/);
  assert.match(old, /the latest try failed \(Clem couldn't reach GUC\.\)/);
  assert.match(old, /couldn't read grades, CSEN 301's page, so that part may be older/);
  assert.match(old, /a sync is running now/);
  assert.match(old, /Tell them how old this is when it matters\.\]$/);
  assert.match(freshnessLine({ lastSync: NOW - 60_000, passwordNeeded: true, error: { kind: "auth", message: "x" } }, NOW), /stopped accepting their password/);
  assert.ok(!/failed/.test(freshnessLine({ lastSync: NOW - 60_000, passwordNeeded: true, error: { kind: "auth", message: "x" } }, NOW)), "the password says it, once");
});

test("course names: 'Physics 3' is the two Physics III parts, never Mathematics III or Basic German 3", () => {
  const d = { links: [], courses: COURSES, subjects: [] };
  const physics3 = resolveSubject("Physics 3", d) as { error: string; options: { code: string }[] };
  assert.deepEqual(physics3.options.map((o) => o.code).sort(), ["PHYSP 301", "PHYST 301"]);
  assert.deepEqual(courseFamily(physics3.options as never)?.map((o) => o.code).sort(), ["PHYSP 301", "PHYST 301"], "one course in two parts: answered for both");
  assert.deepEqual(courseFamily((resolveSubject("physics", d) as unknown as { options: never[] }).options)?.length, 2);
  assert.equal((resolveSubject("Physics III (t)", d) as { code: string }).code, "PHYST 301", "a part named exactly is that part");
  assert.equal((resolveSubject("math", d) as { code: string }).code, "MATH 301");
  assert.equal(courseFamily([{ courseKey: "a", code: "MATH 301", name: "Mathematics III" }, { courseKey: "b", code: "DE 303", name: "Basic German 3" }]), null, "different courses still ask which");
  assert.match((resolveSubject("chemistry", d) as { error: string }).error, /This term's courses: MATH 301 Mathematics III, DE 303 Basic German 3/);
});

test("attendance reads as a person says it: the warning level, and each absent session as a day", () => {
  assert.equal(sessionLabel("W26 - DE 303 - Basic German 3 - 3 MET II 3G T010 Tutorial @2026.10.15 - Regular - Slot3 - 2h"), "Tutorial Thu 2026-10-15, slot 3");
  assert.equal(sessionLabel("W26 - ELCT 301 - Electrical Circuits I - 3MIET P014 Practical @2026.9.21 - Regular - Slot2 - 2h"), "Practical Mon 2026-09-21, slot 2");
  assert.equal(sessionLabel("something else"), "something else");
  const out = attendanceText([{ id: "a", course: "Winter 2026 - ELCT 301 - Electrical Circuits I", code: "ELCT 301", level: "3", warning: 3, absent: 1, total: 20,
    sessions: [{ status: "absent", session: "W26 - ELCT 301 - Electrical Circuits I - 3MIET P014 Practical @2026.11.30 - Regular - Slot2 - 2h" }, { status: "attended", session: "x" }] }]);
  assert.match(out, /ELCT 301 Electrical Circuits I: warning level 3 \(the last warning: one more absence can bar the exam\) · absent 1 of 20 sessions\n  absent: Practical Mon 2026-11-30, slot 2$/);
});

test("CMS weeks sort by date even when the CMS writes 2026-11-2 for 2 November", () => {
  assert.equal(weekDate("Week: 2026-11-2"), "2026-11-02");
  assert.equal(weekDate("Week: 2026-11-23"), "2026-11-23");
  assert.ok(weekDate("Week: 2026-12-1")! > weekDate("Week: 2026-11-23")! && weekDate("Week: 2026-11-23")! > weekDate("Week: 2026-11-2")!);
  assert.equal(weekDate("General"), undefined);
});

// ---------- The runner, on an engine stand-in ----------
type Status = { connected: boolean; syncing: boolean; lastSync?: number; error?: { kind: "offline" | "auth"; message: string }; passwordNeeded?: boolean; stats?: { missed?: string[] } };
/** An engine with the real data's shape: Physics III in two parts, a quiz on Thursday, one mail GUC won't open now. */
function fake(o: { status?: Status | (() => Promise<Status>) } & Record<string, unknown> = {}) {
  const { status = { connected: true, syncing: false, lastSync: NOW - 5 * 60_000 }, ...rest } = o;
  return {
    owner: "u1",
    status: typeof status === "function" ? status : async () => status,
    async links() { return []; }, async courses() { return COURSES; },
    async deadlines() { return [{ id: "q3", courseKey: "399:70", code: "PHYST 301", title: "Quiz 3", due: "2026-12-03T08:50:00Z", source: "announcement" }]; },
    async term() { return { midterms: [{ id: "m1", code: "PHYST 301", course: "Physics III (t)", grade: "92.5926" }], coursework: [{ id: "c1", code: "PHYSP 301", course: "Physics III (P)", entries: [{ name: "Ohms Law", elements: [{ name: "Ohms Law", grade: "19.5 / 20" }] }] }], exams: [], attendance: [] }; },
    async grades() { return []; },
    async mail() { return { items: [{ id: "m1", from: "Student Affairs <sa@guc.edu.eg>", subject: "Welcome back", received: "2026-12-01T09:00:00Z", preview: "Classes start Saturday.", attachments: false, read: false }], missed: false }; },
    async mailMessage() { throw new GucError("offline", "ENOTFOUND"); },
    ...rest,
  };
}
const run = (engine: unknown, request: Record<string, unknown>, o: Partial<GucToolContext> = {}) => runGucTool({ engine: engine as never, owner: "u1", subjects: [], now: NOW, ...o }, request);

test("every read starts with how fresh GUC is; a change doesn't", async () => {
  const e = fake({ status: { connected: true, syncing: false, lastSync: NOW - 5 * 60_000, stats: { missed: ["grades"] } } });
  const out = String(await run(e, { action: "guc.deadlines", range: "all" }));
  assert.match(out, /^\[GUC synced 5 min ago \(Tue 2026-12-01 20:43 Cairo\); the last sync couldn't read grades, so that part may be older\.\]\nDeadlines:\n- PHYST 301: Quiz 3/);
  assert.ok(!/^\[GUC/.test(String(await run(e, { action: "guc.help" }))));
});

test("a stale copy is read from GUC first; a sync that doesn't finish in time still answers, saying how old", async () => {
  let synced = 0, live: Partial<Status> = {};
  const status: Status = { connected: true, syncing: false, lastSync: NOW - STALE_MS - 60_000 };
  const e = fake({ status: (async () => ({ ...status, ...live })), sync: async () => { synced++; live = { lastSync: NOW - 1000 }; return {}; } });
  assert.match(String(await run(e, { action: "guc.grades", subject: "PHYST 301" })), /^\[GUC synced just now[^\n]*\]\nThis term's marks for PHYST 301/);
  assert.equal(synced, 1, "read again before answering");
  // GUC hangs: the read waits only so long, then answers from the copy and says it is old.
  const was = GUC_TOOL_LIMITS.fresh;
  GUC_TOOL_LIMITS.fresh = 30;
  try {
    const slow = fake({ status: (async () => ({ ...status, syncing: true })), sync: () => new Promise(() => {}) });
    const t0 = Date.now(), out = String(await run(slow, { action: "guc.grades", subject: "PHYST 301" }));
    assert.ok(Date.now() - t0 < 2000);
    assert.match(out, /^\[GUC synced 3 h ago[^\n]*a sync is running now\. Tell them how old this is when it matters\.\]\nThis term's marks/);
  } finally { GUC_TOOL_LIMITS.fresh = was; }
  // While the password is needed GUC isn't asked again (that would lock the account): the header says why.
  let asked = 0;
  const locked = fake({ status: (async () => ({ ...status, passwordNeeded: true })), sync: async () => { asked++; } });
  assert.match(String(await run(locked, { action: "guc.grades", subject: "PHYST 301" })), /stopped accepting their password/);
  assert.equal(asked, 0);
});

test("'physics' answers for both Physics III parts instead of asking which", async () => {
  const out = String(await run(fake(), { action: "guc.grades", subject: "physics" }));
  assert.match(out, /"physics" is 2 GUC courses, PHYSP 301 Physics III \(P\) and PHYST 301 Physics III \(t\): each is below\./);
  assert.match(out, /PHYSP 301:\n- Ohms Law: 19\.5 \/ 20/);
  assert.match(out, /PHYST 301:\n- Midterm: 92\.59%/);
  assert.equal(out.match(/\[GUC synced/g)?.length, 1, "one header");
  // A change still asks which: Clem never edits two courses on a guess.
  assert.match(JSON.stringify(await run(fake(), { action: "guc.correct", subject: "physics", item: "Quiz 3", do: "done" })), /could be .*say which/);
});

test("a message GUC won't open now: what the last sync kept, said as such; a wrong id says so", async () => {
  const out = String(await run(fake(), { action: "guc.mail", id: "m1" }));
  assert.match(out, /^\[Couldn't open the whole message from GUC just now \(Clem couldn't reach GUC/);
  assert.match(out, /From: Student Affairs <sa@guc\.edu\.eg>\nSubject: Welcome back[^]*\n\nClasses start Saturday\.$/);
  assert.match(JSON.stringify(await run(fake(), { action: "guc.mail", id: "nope" })), /No GUC mail has the id \\"nope\\"/);
});

test("nothing hangs the turn: a re-read past its wait says it is still reading; a stuck request says GUC took too long", async () => {
  const was = { ...GUC_TOOL_LIMITS };
  Object.assign(GUC_TOOL_LIMITS, { resync: 30, tool: 60 });
  try {
    const e = fake({ resync: () => new Promise(() => {}), mailMessage: () => new Promise(() => {}) });
    assert.match(String(await run(e, { action: "guc.resync" })), /^Clem is still reading GUC \(it can take a few minutes\)/);
    assert.match(JSON.stringify(await run(e, { action: "guc.mail", id: "m1" })), /GUC took too long to answer/);
  } finally { Object.assign(GUC_TOOL_LIMITS, was); }
});

test("the VPS not answering a read: answered from this PC's copy, saying so; a change is never done here instead", async () => {
  const was = GUC_TOOL_LIMITS.remoteRead;
  GUC_TOOL_LIMITS.remoteRead = 30;
  try {
    const remote = () => new Promise<never>(() => {});
    const out = String(await run(fake(), { action: "guc.deadlines", range: "all" }, { remote }));
    assert.match(out, /^\[Your VPS didn't answer in time: this is from this PC's own copy of GUC\.\]\n\[GUC synced 5 min ago/);
    const down = await run(fake(), { action: "guc.deadlines", range: "all" }, { remote: async () => { throw Error("socket hang up"); } });
    assert.match(String(down), /^\[Your VPS couldn't answer: this is from this PC's own copy/);
    // The PC's copy stale: not read from GUC here (the VPS is the one that reads GUC).
    let synced = 0;
    await run(fake({ status: (async () => ({ connected: true, syncing: false, lastSync: NOW - 2 * 864e5 })), sync: async () => { synced++; } }), { action: "guc.deadlines" }, { remote: async () => { throw Error("socket hang up"); } });
    assert.equal(synced, 0);
    assert.deepEqual(await run(fake(), { action: "guc.correct", item: "Quiz 3", do: "done" }, { remote: async () => { throw Error("socket hang up"); } }), { error: "Your VPS couldn't do that just now: socket hang up" });
  } finally { GUC_TOOL_LIMITS.remoteRead = was; }
});

test("a file GUC refuses once (a dropped NTLM exchange) is read on a new client, not failed", async () => {
  const dir = await mkdtemp(join(tmpdir(), "clem-rel-")), url = "https://cms.guc.edu.eg/Uploads/1201/64/lecture-3.pdf";
  const guc = fakeGuc(site(), { files: { [url]: new Uint8Array(await readFile(new URL("./fixtures/guc/lecture.pdf", import.meta.url))) } });
  let refused = 0;
  const http: Http = async (r, c) => (r.binary && refused++ === 0 ? { status: 401, headers: {}, body: "" } : guc.http(r, c));
  const engine = await Engine.open("owner-r", host({ files: join(dir, "Files"), temp: join(dir, "temp") }), { http, sleep: noWait, memory: true, jobs: false, clock: () => NOW });
  try {
    await engine.connect("student.name", "secret");
    await engine.db.query("insert into guc_materials (owner_id, material_id, course_key, week, title, kind, url) values ($1, 'f1', '1201:64', 'Week: 2026-11-07', 'Lecture 3', 'Lecture slides', $2) on conflict do nothing", ["owner-r", url]);
    const t = await engine.fileText("f1");
    assert.ok(t.parts.length > 0);
    assert.equal(refused, 2, "refused once, then read");
  } finally { await engine.close(); await rm(dir, { recursive: true, force: true }); }
});

test("Cairo time is what the header shows", () => assert.equal(cairo(NOW - 23 * 60_000).time, "20:25"));
