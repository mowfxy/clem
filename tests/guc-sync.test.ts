import { test } from "node:test";
import assert from "node:assert/strict";
import * as cheerio from "cheerio";
import { ANNOUNCEMENT_VERSION, portalUrls, urls } from "../core/guc/parse.ts";
import { EWS_URL } from "../core/guc/ews.ts";
import { diffSnapshots } from "../core/guc/diff.ts";
import { emptySnapshot } from "../core/guc/types.ts";
import { Engine, STUCK_MS } from "../desktop/engine/index.ts";
import { GucError } from "../desktop/engine/errors.ts";
import { GucClient, login, type Http } from "../desktop/engine/guc-client.ts";
import { checkGrade, examSeats, fakeEws, fakeGuc, fixture, host, noWait, site } from "./guc-fake.ts";
/** The fixtures' posts date from mid-November 2026: tests read them on a fixed day before any of them is due. */
const FIXED = () => Date.UTC(2026, 10, 14, 10, 0);

test("connecting checks the password, keeps it encrypted, and the first sync is a quiet baseline", async () => {
  const pages = site(), guc = fakeGuc(pages), h = host();
  const engine = await Engine.open("owner-1", h, { http: guc.http, sleep: noWait, memory: true, jobs: false, clock: FIXED });
  h.speaker = engine.organizer;
  try {
    const progress: string[] = [];
    const status = await engine.connect("student.name", "secret", (p) => progress.push(p.label));
    assert.equal(status.connected, true);
    assert.equal(status.username, "student.name");
    assert.equal(status.courses, 4);
    assert.deepEqual(h.store.get("guc-owner-1"), { username: "student.name", password: "secret", domain: "" });
    assert.ok(progress.includes("Checking your courses… 3 of 3"), progress.join(" | "));
    // First sync: the active courses of the newest season are read for announcements, nothing is news yet.
    const courseRequests = guc.log.filter((r) => r.url.includes("CourseViewStn")).map((r) => r.url);
    assert.equal(courseRequests.length, 3);
    assert.equal((await engine.db.query("select * from guc_events")).length, 0);
    assert.equal((await engine.db.query("select * from guc_grades where owner_id = 'owner-1'")).length, 4);
    assert.equal((await engine.db.query("select * from guc_schedule_slots")).length, 5);
    assert.ok((await engine.db.query("select * from guc_deadlines")).length >= 2);
    assert.match(JSON.stringify(await engine.db.query("select * from guc_snapshots")), /^(?!.*secret)/, "the password is never in the database");
  } finally { await engine.close(); }
});

test("a full sync reads every current course's page (files listed, none downloaded), skips unchanged pages and turns changes into events", async () => {
  const pages = site(), guc = fakeGuc(pages, { etags: true }), h = host();
  const engine = await Engine.open("owner-2", h, { http: guc.http, sleep: noWait, memory: true, jobs: false, clock: FIXED });
  h.speaker = engine.organizer;
  try {
    await engine.connect("student.name", "secret");
    await engine.db.query("insert into subject_links (owner_id, subject_id, course_key) values ('owner-2', 'subject-a', '1201:64')");
    guc.log.length = 0;
    let status = await engine.sync();
    // CheckGrade and attendance are read every time (each course's part only shows after a postback); mail is one FindItem.
    assert.deepEqual([...new Set(guc.log.map((r) => r.url))], [urls.home, urls.schedule, portalUrls.grades, portalUrls.exams, portalUrls.attendance, urls.transcript, EWS_URL, urls.course(1201, 64), urls.course(1202, 64), urls.course(1203, 64)], "every current course, linked or not");
    assert.ok(!guc.log.some((r) => /\/Uploads\//.test(r.url)), "reading a course page never downloads its files");
    assert.equal(guc.log.filter((r) => r.url === portalUrls.grades && r.method === "POST").length, 2, "one postback per course");
    assert.equal(guc.log.filter((r) => r.url === portalUrls.attendance && r.method === "POST").length, 2, "one attendance postback per course");
    // The transcript's landing page holds no grades (a year is posted back each time), so it is not asked conditionally.
    assert.ok(guc.log.filter((r) => r.method === "GET" && r.url !== portalUrls.grades && r.url !== portalUrls.attendance && r.url !== urls.transcript).every((r) => r.conditional), "every other page is asked for conditionally");
    assert.equal(status.stats!.requests, 15, "with the transcript's older year posted back once");
    assert.equal(status.stats!.skipped, 10);
    assert.equal(status.stats!.changed, 0);
    assert.equal(status.stats!.missed, undefined, "every part was read");
    // The empty older year is asked for twice more before it counts as before the student started.
    await engine.sync(); await engine.sync();

    pages[urls.course(1201, 64)] = fixture("cms-course")
      .replace("</div>\n    </div>\n  </div>\n  <div class=\"weeksdata\">", `<p>Project milestone 2 deadline is 3 December 2026.</p></div>\n    </div>\n  </div>\n  <div class="weeksdata">`)
      .replace("<strong>Content:</strong>", '<strong>Content:</strong><div class="card mb-4"><div class="card-body"><div><strong>0 - Lecture 4 (Lecture slides)</strong></div><div><div><a id="download" download="L4" href="/Uploads/1201/64/lecture-4.pdf">Download</a><input type="button" id="900401" data-contentid="900401" /></div></div></div></div>')
      .replace("20 November 2026", "22 November 2026");
    pages[urls.transcript] = fixture("transcript").replace("<td>CSEN603</td><td>Software Engineering</td><td></td><td></td>", "<td>CSEN603</td><td>Software Engineering</td><td>1.70</td><td>B+</td>");
    pages[urls.schedule] = fixture("schedule").replace("C6.204", "C6.205");
    pages[urls.course(1202, 64)] += "<!-- changed, but not linked -->";
    pages[portalUrls.grades] = checkGrade({ mid701: "17/20", quiz701: "9 / 10" });
    pages[portalUrls.exams] = examSeats("C7.208");
    pages[EWS_URL] = fakeEws([{ id: "AAMk1", subject: "Welcome back", from: "Student Affairs", at: "2026-09-01T08:00:00Z" }, { id: "AAMk2", subject: "Midterm hall change", from: "Exams Office", at: "2026-11-12T09:00:00Z", body: "Your CSEN 701 midterm moved to H14." }]);
    guc.log.length = 0;
    status = await engine.sync();
    assert.equal(guc.log.filter((r) => r.url.includes("CourseViewStn")).length, 3);
    const kinds = (await engine.db.query<{ kind: string }>("select kind from guc_events order by kind")).map((e) => e.kind);
    // The edited post (its date moved, a milestone paragraph added under it) is one announcement, not one per paragraph.
    assert.deepEqual(kinds, ["deadline_added", "deadline_changed", "exam_posted", "new_announcement", "new_grade", "new_grade", "new_grade", "new_mail", "new_material", "schedule_changed"], kinds.join());
    assert.equal(status.stats!.events, 10);
    const mail = await engine.db.query<{ title: string; detail: string }>("select title, detail from guc_events where kind = 'new_mail'");
    assert.match(mail[0].title, /Exams Office: Midterm hall change/);
    assert.match(mail[0].detail, /moved to H14/, "a 300-character preview of the new message only");
    assert.doesNotMatch(JSON.stringify(await engine.db.query("select data, seen from guc_snapshots")), /AAMk/, "EWS ids are kept only as hashes");

    // The same changes seen again are not news twice.
    guc.log.length = 0;
    status = await engine.sync();
    assert.equal(status.stats!.events, 0);
    assert.equal((await engine.db.query("select * from guc_events")).length, 10);
    assert.equal((await engine.db.query("select * from guc_snapshots")).length, 5, "the latest snapshots are kept, older ones pruned at 5");

    // New grades stay new until the person looks at Grades, then stop being new, also after the next sync.
    assert.ok((await engine.term()).midterms.some((m) => m.fresh), "the new midterm mark is new");
    assert.ok((await engine.grades()).some((g) => g.fresh), "the new transcript grade is new");
    const quiz = async () => (await engine.term()).coursework.flatMap((w) => w.entries).filter((e) => e.fresh).map((e) => e.name);
    assert.deepEqual(await quiz(), ["Quiz 1"], "so is the coursework mark, on its assessment");
    // Looking at one subject, or at the transcript, leaves what is new elsewhere.
    assert.equal(await engine.markGradesSeen({ courseKey: "1202:64" }), 0);
    assert.equal(await engine.markGradesSeen({ transcript: true }), 1);
    assert.ok(!(await engine.grades()).some((g) => g.fresh) && (await quiz()).length === 1, "only the final grade was seen");
    assert.deepEqual((await engine.term()).gpa, { semesters: { "Winter 2025": 1.65, "Spring 2026": 0.7 } }, "GUC's own GPAs, as its transcript prints them");
    assert.ok(await engine.markGradesSeen() > 0);
    assert.ok(!(await engine.term()).midterms.some((m) => m.fresh), "seen: the midterm is no longer new");
    assert.deepEqual(await quiz(), [], "seen: the coursework mark is no longer new");
    assert.equal(await engine.markGradesSeen(), 0, "nothing left to mark");
    await engine.sync();
    assert.ok(!(await engine.term()).midterms.some((m) => m.fresh), "a sync keeps them seen");
  } finally { await engine.close(); }
});

test("a content hash skips pages that come back identical without an ETag", async () => {
  const pages = site(), guc = fakeGuc(pages), h = host();
  const engine = await Engine.open("owner-3", h, { http: guc.http, sleep: noWait, memory: true, jobs: false });
  h.speaker = engine.organizer;
  try {
    await engine.connect("student.name", "secret");
    // Only the view state changes between loads.
    pages[urls.home] = (pages[urls.home] as string).replace("FAKEVIEWSTATE", "OTHERVIEWSTATE");
    const status = await engine.sync();
    assert.equal(status.stats!.changed, 0);
    assert.equal(status.stats!.skipped, 10, "CheckGrade and attendance are read every time but its grades are the same; every current course's page is unchanged");
  } finally { await engine.close(); }
});

test("logins are retried as GUC\\username, and failures are typed and told once", async () => {
  const guc = fakeGuc(site(), { domain: "GUC" });
  const client = await login("student.name", "secret", urls.home, guc.http, noWait);
  assert.equal(client.domain, "GUC");
  assert.deepEqual(guc.log.map((r) => r.domain), ["", "GUC"]);
  await assert.rejects(login("student.name", "wrong", urls.home, guc.http, noWait), (e: GucError) => e.kind === "auth" && !/wrong/.test(e.message));

  const offline: Http = async () => { throw Object.assign(Error("getaddrinfo ENOTFOUND cms.guc.edu.eg"), { code: "ENOTFOUND" }); };
  const c = new GucClient({ username: "a", password: "b" }, offline, noWait);
  await assert.rejects(c.page(urls.home), (e: GucError) => e.kind === "offline");
  assert.equal(c.requests, 3, "network errors are retried with backoff");
  const down: Http = async () => ({ status: 503, headers: {}, body: "Service Unavailable" });
  await assert.rejects(new GucClient({ username: "a", password: "b" }, down, noWait).page(urls.home), (e: GucError) => e.kind === "unavailable");
  const loginPage: Http = async () => ({ status: 200, headers: {}, body: '<form><input type="password"></form>' });
  await assert.rejects(new GucClient({ username: "a", password: "b" }, loginPage, noWait).page(urls.home), (e: GucError) => e.kind === "auth");
  const portalClosed: Http = async (r) => r.url.includes("Transcript") ? { status: 302, headers: { location: "/student_ext/Main/MessagePage.aspx?message=Page+will+be+available+from+1+Dec" }, body: "" } : { status: 200, headers: {}, body: "Page will be available from 1 Dec" };
  assert.equal((await new GucClient({ username: "a", password: "b" }, portalClosed, noWait).page(urls.transcript)).unavailable, true);

  const pages = site(), h = host(), flaky = fakeGuc(pages);
  const engine = await Engine.open("owner-4", h, { http: flaky.http, sleep: noWait, memory: true, jobs: false });
  h.speaker = engine.organizer;
  try {
    await engine.connect("student.name", "secret");
    pages[urls.home] = "<html><body>Something new</body></html>";
    await assert.rejects(engine.sync(), (e: GucError) => e.kind === "site_changed");
    await assert.rejects(engine.sync(), (e: GucError) => e.kind === "site_changed");
    assert.equal(h.notices.length, 1, "one notice, not one per failed sync");
    assert.equal((await engine.status()).error?.kind, "site_changed");
    pages[urls.home] = fixture("cms-home");
    assert.equal((await engine.sync()).error, undefined);
    const status = await engine.disconnect();
    assert.equal(status.connected, false);
    assert.equal(h.store.has("guc-owner-4"), false);
    assert.equal((await engine.db.query("select * from guc_courses")).length, 0);
  } finally { await engine.close(); }
});

test("reconnecting after a disconnect is a quiet baseline: no events, and the organizer's next sweep says nothing", async () => {
  const pages = site(), guc = fakeGuc(pages), h = Object.assign(host(), { calls: 0 });
  h.workspace = async () => ({ spaces: [], plans: [], chats: [{ id: "main", kind: "main", messages: [] }], files: [], studySets: [], automations: [] });
  h.complete = async () => { h.calls++; return '{"levels":[],"actions":[]}'; };
  const engine = await Engine.open("owner-re", h, { http: guc.http, sleep: noWait, memory: true, jobs: false });
  h.speaker = engine.organizer;
  try {
    await engine.connect("student.name", "secret");
    await engine.sync();
    await engine.organizer.sweep("event");
    await engine.disconnect();
    // While disconnected, GUC moves on: a new post, a new file, a new grade and a room change.
    pages[urls.course(1201, 64)] = fixture("cms-course")
      .replace("</div>\n    </div>\n  </div>\n  <div class=\"weeksdata\">", `<p>Project milestone 2 deadline is 3 December 2026.</p></div>\n    </div>\n  </div>\n  <div class="weeksdata">`)
      .replace("<strong>Content:</strong>", '<strong>Content:</strong><div class="card mb-4"><div class="card-body"><div><strong>0 - Lecture 4 (Lecture slides)</strong></div><div><div><a id="download" download="L4" href="/Uploads/1201/64/lecture-4.pdf">Download</a><input type="button" id="900401" data-contentid="900401" /></div></div></div></div>');
    pages[urls.transcript] = fixture("transcript").replace("<td>CSEN603</td><td>Software Engineering</td><td></td><td></td>", "<td>CSEN603</td><td>Software Engineering</td><td>1.70</td><td>B+</td>");
    pages[urls.schedule] = fixture("schedule").replace("C6.204", "C6.205");
    await engine.connect("student.name", "secret");
    await engine.sync();
    assert.equal((await engine.db.query("select * from guc_events")).length, 0, "nothing already on GUC is news after a reconnect");
    assert.deepEqual(await engine.organizer.sweep("event"), { changed: false, called: false, actions: 0, posted: false }, "the first sweep after it says nothing");
    assert.equal((await engine.organizer.inbox()).posts.length, 0, "nothing in the main thread");
    assert.equal(h.notices.length, 0);
    // From there on, news is news again: the next room change is told.
    pages[urls.schedule] = fixture("schedule").replace("C6.204", "C6.206");
    await engine.sync();
    await engine.organizer.sweep("event");
    assert.ok((await engine.organizer.inbox()).posts.some((p) => p.content.includes("C6.206")), "a later change is told");
  } finally { await engine.close(); }
});

test("the diff only reports courses, grades and schedules it has seen before", () => {
  const prev = emptySnapshot(), next = emptySnapshot();
  next.materials.push({ id: "1", courseKey: "1:1", week: "w", title: "t", kind: "File", url: "" });
  next.grades.push({ id: "g", semester: "s", code: "C", name: "n", hours: 6, numeric: 1, letter: "A" });
  assert.equal(diffSnapshots(prev, next, { courses: [], grades: false, schedule: false }).length, 0);
  assert.deepEqual(diffSnapshots(prev, next, { courses: ["1:1"], grades: true, schedule: false }).map((e) => e.key), ["mat:1", "grade:g:A"]);
});

test("with a model, the AI reads each course's posts once, with the schedule, and keeps the deadlines it names", async () => {
  const pages = site(), guc = fakeGuc(pages, { etags: true }), h = host(), asked: string[] = [];
  h.complete = async ({ user }) => { asked.push(user); return JSON.stringify({ deadlines: /Course: CSEN 701/.test(user) ? [{ title: "Quiz 2", due: "2099-01-01 10:00" }, { title: "Assignment 5", due: new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10) + " 15:30", timeKnown: true, quote: "Assignment 5 is due next week." }] : [], cancel: [] }); };
  const engine = await Engine.open("owner-ai", h, { http: guc.http, sleep: noWait, memory: true, jobs: false });
  h.speaker = engine.organizer;
  try {
    await engine.connect("student.name", "secret");
    assert.ok(asked.length >= 1 && asked.length <= 3, "one request per course with posts to read");
    assert.ok(asked.every((u) => /GUC weeks \(Saturday to Thursday\)/.test(u) && /The student's classes in this course each week/.test(u)));
    const rows = await engine.db.query<{ title: string; note: string | null }>("select title, note from guc_deadlines where owner_id = 'owner-ai'");
    assert.deepEqual(rows.map((r) => r.title), ["Assignment 5"], "named by the AI; an implausible date is dropped");
    assert.equal(rows[0].note, "Assignment 5 is due next week.");
    const before = asked.length;
    await engine.sync();
    assert.equal(asked.length, before, "nothing new on CMS: the AI isn't asked again");
  } finally { await engine.close(); }
});

// ---------- Whole announcements through the engine ----------
const box = (id: string) => cheerio.load(fixture("cms-announcements"))("#" + id).html() || "";
/** The fixture course page with its announcement box replaced. */
const withBox = (html: string) => fixture("cms-course").replace(/(<div id="ContentPlaceHolderright_ContentPlaceHoldercontent_desc">)[\s\S]*?(\n {6}<\/div>)/, `$1${html}$2`);

test("a post that gains a table row is one Updated announcement; posts keep their page order through the database", async () => {
  const pages = site(), guc = fakeGuc(pages), h = host();
  pages[urls.course(1201, 64)] = withBox(box("math"));
  const engine = await Engine.open("owner-ann", h, { http: guc.http, sleep: noWait, memory: true, jobs: false });
  h.speaker = engine.organizer;
  try {
    await engine.connect("student.name", "secret");
    const first = await engine.announcements({ courseKey: "1201:64" });
    assert.deepEqual(first.items.map((a) => a.text.slice(0, 12)), ["The Fourth i", "Quiz 2 will ", "Office hours", "Quiz 1 will "], "page order, though all were first seen together");
    assert.match(first.items[1].text, /\nMonday 16\.11 · 3:45 P\.M\. · T29 - T30 · D1\.003\n/);
    await engine.markAllRead();

    pages[urls.course(1201, 64)] = withBox(box("math").replace("</tbody>", "<tr><td>Tuesday 17.11</td><td>4:30 P.M.</td><td>T43 - T44</td><td>Exam Hall 2</td></tr></tbody>"));
    await engine.sync();
    const events = await engine.db.query<{ title: string; detail: string }>("select title, detail from guc_events where kind = 'new_announcement'");
    assert.deepEqual(events.map((e) => e.title), ["Updated announcement in CSEN 701"], "one event, not one per row");
    assert.match(events[0].detail, /^Tuesday 17\.11 · 4:30 P\.M\. · T43 - T44 · Exam Hall 2\nQuiz 2 will be held/);
    const after = await engine.announcements({ courseKey: "1201:64" });
    assert.equal(after.items.length, 4);
    assert.deepEqual(after.items.filter((a) => !a.read).map((a) => a.text.slice(0, 12)), ["Quiz 2 will "], "the changed post is unread again; the rest stay read");
  } finally { await engine.close(); }
});

test("the new announcement reader takes over silently: whole posts, read state and first-seen carried over, no events", async () => {
  const pages = site(), guc = fakeGuc(pages), h = host();
  pages[urls.course(1201, 64)] = withBox(box("math"));
  const engine = await Engine.open("owner-switch", h, { http: guc.http, sleep: noWait, memory: true, jobs: false, clock: FIXED });
  h.speaker = engine.organizer;
  try {
    await engine.connect("student.name", "secret");
    // What an older reader left: one row per paragraph or table cell, all read, seen over the past weeks, and the
    // snapshot it wrote (its fragments, no announcement reader version, no deadlines read from whole posts).
    const posts = await engine.db.query<{ course_key: string; scope: string; week: string | null; body: string }>("select course_key, scope, week, body from guc_announcements where owner_id = 'owner-switch'");
    const fragments = posts.flatMap((p) => p.body.split(/\n| · /).map((t) => t.trim()).filter(Boolean).map((text) => ({ ...p, text })));
    const unique = [...new Map(fragments.map((f) => [f.course_key + "|" + f.scope + "|" + f.text, f])).values()];
    await engine.db.query("delete from guc_announcements where owner_id = 'owner-switch'");
    for (const [i, f] of unique.entries()) await engine.db.query("insert into guc_announcements (owner_id, announcement_id, course_key, scope, week, body, first_seen, read_at) values ('owner-switch', $1, $2, $3, $4, $5, $6, $7)",
      ["old" + i, f.course_key, f.scope, f.week, f.text, new Date(Date.parse("2026-10-01T08:00:00Z") + i * 60_000), f.text === "T29 - T30" ? null : new Date("2026-10-20T08:00:00Z")]);
    const [snap] = await engine.db.query<{ id: number; data: any; seen: any }>("select id, data, seen from guc_snapshots where owner_id = 'owner-switch' order by id desc limit 1");
    const { announcements: _v, ...oldSeen } = snap.seen;
    await engine.db.query("update guc_snapshots set data = $2, seen = $3 where id = $1", [snap.id, { ...snap.data, deadlines: [], announcements: unique.map((f, i) => ({ id: "old" + i, courseKey: f.course_key, scope: f.scope, ...(f.week ? { week: f.week } : {}), text: f.text })) }, oldSeen]);
    await engine.db.query("delete from guc_deadlines where owner_id = 'owner-switch'");

    const before = (await engine.db.query("select * from guc_events")).length;
    await engine.sync();
    const kinds = (await engine.db.query<{ kind: string }>("select kind from guc_events")).slice(before).map((e) => e.kind);
    assert.deepEqual(kinds.filter((k) => /announcement|deadline/.test(k)), [], "no announcement and no deadline is news because of the switch");
    const rows = await engine.db.query<{ course_key: string; body: string; read_at: Date | null; first_seen: Date }>("select course_key, body, read_at, first_seen from guc_announcements where owner_id = 'owner-switch' order by course_key, position");
    assert.equal(rows.length, posts.length, "whole posts again, not fragments");
    assert.ok(rows.filter((r) => r.course_key !== "1201:64").every((r) => r.read_at), "a course with nothing unread: every post read");
    const mine = rows.filter((r) => r.course_key === "1201:64");
    assert.deepEqual(mine.map((r) => [r.body.slice(0, 12), !!r.read_at]), [["The Fourth i", true], ["Quiz 2 will ", false], ["Office hours", true], ["Quiz 1 will ", true]], "only the post holding the unread fragment is unread");
    const quiz = unique.findIndex((f) => f.course_key === "1201:64" && f.text.startsWith("Quiz 2 will"));
    assert.equal(new Date(mine[1].first_seen).toISOString(), new Date(Date.parse("2026-10-01T08:00:00Z") + quiz * 60_000).toISOString(), "first seen when its earliest fragment was");
    assert.equal((await engine.overview()).counts.unread, 1);
    assert.ok((await engine.deadlines()).length > 0, "the deadline reader still read the posts");
    const [latest] = await engine.db.query<{ seen: any }>("select seen from guc_snapshots where owner_id = 'owner-switch' order by id desc limit 1");
    assert.equal(latest.seen.announcements.v, ANNOUNCEMENT_VERSION);

    // From now on the reader is the same: a new post is news again.
    pages[urls.course(1201, 64)] = withBox(box("math") + "<hr><p>Lab 4 is cancelled this week.</p>");
    await engine.sync();
    assert.deepEqual((await engine.db.query<{ title: string; detail: string }>("select title, detail from guc_events where kind = 'new_announcement'")).map((e) => [e.title, e.detail]), [["New announcement in CSEN 701", "Lab 4 is cancelled this week."]]);
  } finally { await engine.close(); }
});

test("a sync that hangs doesn't stop GUC being read: after STUCK_MS the next pulse goes on (the VPS, Nov 17-21)", async () => {
  let now = Date.now(); // when a part was last read is kept in real time
  const pages = site(), guc = fakeGuc(pages), logs: string[] = [], h = { ...host(), log: (_l: string, m: string) => { logs.push(m); } };
  const engine = await Engine.open("owner-stuck", h, { http: guc.http, sleep: noWait, memory: true, jobs: false, clock: () => now });
  try {
    await engine.connect("student.name", "secret");
    const e = engine as unknown as { running?: Promise<unknown>; busySince: number };
    e.running = new Promise(() => {}); e.busySince = now; // a run that never finishes
    now += 10 * 60_000;
    assert.equal(await engine.pulse(), null, "a run going for 10 minutes is left alone");
    now += STUCK_MS;
    const done = await engine.pulse();
    assert.ok(done, "past STUCK_MS the pulse reads GUC again");
    assert.ok(logs.some((l) => /a sync has been running for \d+ min/.test(l)), logs.join("\n"));
  } finally { await engine.close(); }
});

/** The transcript, whose 2025-2026 year comes back without its grades while `blank` says so. The page opens on 2026-2027. */
function pastYears() {
  const state = { blank: false }, full = fixture("transcript"), select = full.slice(full.indexOf("<select"), full.indexOf("</select>") + 9);
  const empty = (year: string) => `<html><body>Transcript${select.replace(' selected="selected"', "").replace("</select>", '<option value="2026">2026-2027</option></select>').replace(`value="${year}"`, `value="${year}" selected="selected"`)}</body></html>`;
  const page = (r: { form?: Record<string, string> }) => (Object.values(r.form || {}).includes("2025") ? (state.blank ? empty("2025") : full) : empty("2026"));
  return { state, page };
}
test("a past year that comes back empty keeps its grades, and nothing is news when it reads right again", async () => {
  const { state, page } = pastYears(), guc = fakeGuc({ ...site(), [urls.transcript]: page });
  const engine = await Engine.open("owner-blank", host(), { http: guc.http, sleep: noWait, memory: true, jobs: false, clock: FIXED });
  try {
    await engine.connect("student.name", "secret");
    for (let i = 0; i < 5; i++) await engine.sync();
    const had = (await engine.grades()).map((g) => g.name).sort();
    assert.equal(had.length, 4);
    state.blank = true;
    for (let i = 0; i < 6; i++) { await engine.sync(); assert.equal((await engine.grades()).length, 4, "still there"); }
    state.blank = false;
    for (let i = 0; i < 3; i++) await engine.sync();
    assert.deepEqual((await engine.grades()).map((g) => g.name).sort(), had);
    assert.equal((await engine.db.query("select 1 from guc_events where kind = 'new_grade'")).length, 0);
  } finally { await engine.close(); }
});
test("past grades an older version lost come back on the next pulse, quietly; a wrong first year is found out too", async () => {
  const { state, page } = pastYears(), guc = fakeGuc({ ...site(), [urls.transcript]: page });
  const engine = await Engine.open("owner-lost", host(), { http: guc.http, sleep: noWait, memory: true, jobs: false, clock: FIXED });
  const events = async () => (await engine.db.query("select 1 from guc_events where kind = 'new_grade'")).length;
  try {
    await engine.connect("student.name", "secret");
    // As 0.3.84-0.3.90 left it: 2025-2026 taken for a year before the start, its grades gone.
    const lost = { at: { "2025-2026": 1, "2026-2027": 2 }, end: "2025-2026", read: { v: 2, years: ["2025-2026", "2026-2027"] } };
    await engine.db.query("update guc_snapshots set data = jsonb_set(data, '{grades}', '[]'), seen = jsonb_set(seen, '{transcript}', $1::jsonb)", [lost]);
    await engine.db.query("delete from guc_grades"); await engine.db.query("delete from guc_transcript_kept");
    await engine.pulse();
    assert.equal((await engine.grades()).length, 4);
    assert.equal(await events(), 0);
    // This version, after GUC sent it empty often enough to be believed: last year is still looked at, and comes back.
    await engine.db.query("update guc_snapshots set data = jsonb_set(data, '{grades}', '[]'), seen = jsonb_set(seen, '{transcript}', '{\"at\":{}}')");
    await engine.db.query("delete from guc_grades"); await engine.db.query("delete from guc_transcript_kept");
    state.blank = true;
    for (let i = 0; i < 5; i++) await engine.sync();
    assert.equal((await engine.grades()).length, 0);
    state.blank = false;
    // Once a day, by the pulse: a refresh reads this year.
    await engine.db.query("update guc_snapshots set seen = jsonb_set(jsonb_set(seen, '{transcript,at,2025-2026}', '1'), '{lastRead,transcript}', '0')");
    await engine.pulse();
    assert.equal((await engine.grades()).length, 4);
    assert.equal(await events(), 0);
  } finally { await engine.close(); }
});

test("after an update that reads more of the transcript, the next pulse reads the years already read again", async () => {
  const guc = fakeGuc(site()), engine = await Engine.open("owner-reread", host(), { http: guc.http, sleep: noWait, memory: true, jobs: false, clock: FIXED });
  try {
    await engine.connect("student.name", "secret");
    await engine.sync(); await engine.sync();
    const had = (await engine.term()).gpa;
    assert.ok(had, "the GPAs were read");
    await engine.db.query(`update guc_snapshots set data = data - 'gpa', seen = seen #- '{transcript,read}'`);
    for (let i = 0; i < 4; i++) await engine.pulse();
    assert.deepEqual((await engine.term()).gpa, had);
    guc.log.length = 0; await engine.pulse();
    assert.ok(!guc.log.some((r) => r.url === urls.transcript), "then back to its own pace");
  } finally { await engine.close(); }
});

/** GUC with some of its pages held: a request `held` answers yes to waits until `release`. */
function slowGuc(pages = site()) {
  const guc = fakeGuc(pages), waiting: (() => void)[] = [], state = { held: (_: Parameters<Http>[0]) => false };
  const http: Http = async (r, c) => { if (state.held(r)) await new Promise<void>((go) => waiting.push(go)); return guc.http(r, c); };
  return { http, log: guc.log, state, waiting, release: () => { state.held = () => false; for (const go of waiting.splice(0)) go(); } };
}
const until = async (done: () => boolean) => { for (let i = 0; i < 400 && !done(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(done(), "waited too long"); };

for (const from of ["sync", "pulse"] as const) test(`a ${from} given up as stuck that ends late leaves its replacement running: no third one starts beside it`, async () => {
  let now = Date.now(); // when a part was last read is kept in real time
  const guc = slowGuc(), engine = await Engine.open("owner-late-" + from, host(), { http: guc.http, sleep: noWait, memory: true, jobs: false, clock: () => now });
  try {
    await engine.connect("student.name", "secret");
    const home = (r: { url: string }) => r.url === urls.home;
    guc.state.held = home;
    now += 6 * 3600e3;
    const first = engine[from]();
    await until(() => guc.waiting.length === 1);
    now += STUCK_MS + 60_000;
    const second = engine.pulse();
    await until(() => guc.waiting.length === 2);
    // The stuck one gets its answer at last, while the second still waits for its own.
    guc.state.held = () => false; guc.waiting.shift()!(); await first;
    guc.state.held = home;
    const asked = guc.log.length;
    now += 6 * 60_000;
    const pulsed = await Promise.race([engine.pulse(), new Promise((r) => setTimeout(() => r("a third one started"), 500))]);
    assert.equal(pulsed, null, "a pulse leaves the running one alone");
    const joined = engine.sync();
    assert.equal(joined, engine.sync(), "asking for a sync joins the one that runs");
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(guc.waiting.length, 1); assert.equal(guc.log.length, asked, "nothing else is asked of GUC meanwhile");
    guc.release();
    assert.ok(await second); await joined;
    assert.equal((await engine.status()).syncing, false);
    now += 6 * 3600e3;
    assert.ok(await engine.pulse(), "and the next pulse reads GUC as usual");
  } finally { guc.release(); await engine.close(); }
});

test("after one course is read by itself, the next pulse reads GUC as usual", async () => {
  let now = Date.now(); // when a part was last read is kept in real time
  const guc = fakeGuc(site()), engine = await Engine.open("owner-light", host(), { http: guc.http, sleep: noWait, memory: true, jobs: false, clock: () => now });
  try {
    await engine.connect("student.name", "secret");
    now += 6 * 3600e3;
    await engine.syncCourse("1201:64");
    now += 60_000;
    assert.ok(await engine.pulse(), "the course's own read is over, so nothing holds the pulse back");
  } finally { await engine.close(); }
});

/** What a later sync has to bring in although one part of GUC fails: a moved class, a new post, a new mail and a mark. */
async function besides(owner: string, failing: (r: Parameters<Http>[0]) => ReturnType<typeof answer> | undefined) {
  const pages = site(), guc = fakeGuc(pages);
  let on = false;
  const http: Http = async (r, c) => (on && failing(r)) || guc.http(r, c);
  const engine = await Engine.open(owner, host(), { http, sleep: noWait, memory: true, jobs: false, clock: FIXED });
  await engine.connect("student.name", "secret");
  const slots = async () => (await engine.db.query<{ room: string }>("select * from guc_schedule_slots")).map((s) => JSON.stringify(s)).join();
  const before = { courses: (await engine.db.query("select 1 from guc_courses")).length, grades: (await engine.db.query("select 1 from guc_grades")).length, exams: (await engine.overview()).counts.exams };
  const schedule = fixture("schedule"), room = /\b[A-Z]\d\.\d{2,3}\b/.exec(schedule)![0];
  pages[urls.schedule] = schedule.replaceAll(room, "Z9.999");
  pages[urls.course(1202, 64)] = (pages[urls.course(1202, 64)] as string).replace("Lectures start in week 1", "Lectures moved to Sunday");
  pages[EWS_URL] = fakeEws([{ id: "AAMk1", subject: "Welcome back", from: "Student Affairs", at: "2026-09-01T08:00:00Z", body: "Classes start Saturday." }, { id: "AAMk2", subject: "Library hours", from: "Library", at: "2026-11-13T08:00:00Z", body: "Open late." }]);
  on = true;
  const status = await engine.sync().catch((e) => ({ failed: String(e) }) as never);
  return { engine, status: status as Awaited<ReturnType<Engine["sync"]>> & { failed?: string }, before, saved: { slots: await slots(), mail: (await engine.overview()).counts.mail } };
}
const answer = (status: number, body = "") => ({ status, headers: {}, body });
async function restSaved(r: Awaited<ReturnType<typeof besides>>, missed: string[] | "told" | undefined) {
  try {
    if (missed === "told") assert.match(r.status.failed!, /course list|site_changed|changed/i, "the person is still told about the course list");
    else { assert.equal(r.status.failed, undefined); assert.deepEqual(r.status.stats?.missed, missed); }
    assert.match(r.saved.slots, /Z9\.999/, "the moved class is saved");
    assert.equal(r.saved.mail, 2, "the new mail is saved");
    assert.ok((await r.engine.db.query("select 1 from guc_announcements where body like '%moved to Sunday%'")).length > 0, "the other course is read");
    assert.deepEqual({ courses: (await r.engine.db.query("select 1 from guc_courses")).length, grades: (await r.engine.db.query("select 1 from guc_grades")).length, exams: (await r.engine.overview()).counts.exams }, r.before, "what was read before stays");
  } finally { await r.engine.close(); }
}
test("a course list Clem can't read, a grade request that fails, or a course page that fails leaves the rest of GUC read and saved", async () => {
  await restSaved(await besides("owner-list", (r) => (r.url === urls.home ? answer(200, "<html><body><h1>A page nobody expected</h1></body></html>") : undefined)), "told");
  await restSaved(await besides("owner-marks", (r) => (r.url === portalUrls.grades && r.method === "POST" ? answer(500) : undefined)), ["grades"]);
  await restSaved(await besides("owner-page", (r) => (r.url === urls.course(1203, 64) ? answer(500) : undefined)), undefined);
});
test("a CMS home page that answers with an error leaves the rest of GUC read and saved", async () => {
  await restSaved(await besides("owner-home", (r) => (r.url === urls.home ? answer(500) : undefined)), ["courses"]);
});

test("requests that start together share one connection to GUC, also when it is refused: never more than two at once", async () => {
  const guc = fakeGuc(site()); let live = 0, most = 0, refuse = 0; const clients = new Set<unknown>();
  const http: Http = async (r, c) => { live++; most = Math.max(most, live); await new Promise((ok) => setTimeout(ok, 5)); live--; if (refuse > 0) { refuse--; return answer(401); } return guc.http(r, c); };
  const engine = await Engine.open("owner-together", host(), { http, sleep: noWait, memory: true, jobs: false, clock: FIXED });
  try {
    await engine.connect("student.name", "secret");
    const e = engine as any, ask = (kind: string) => e[kind]((client: GucClient) => { clients.add(client); return client.page(urls.schedule); });
    for (const kind of ["withReader", "withViewer"]) {
      clients.clear(); most = 0;
      await Promise.all(Array.from({ length: 6 }, () => ask(kind)));
      assert.deepEqual([clients.size, most], [1, 2], kind);
      clients.clear(); most = 0; refuse = 2;
      await Promise.all(Array.from({ length: 6 }, () => ask(kind)));
      assert.equal(clients.size, 2, kind + ": the refused client and one new one");
    }
    // A sign-in that failed isn't kept.
    const secrets = e.host.secrets, get = secrets.get;
    e.reader = undefined; secrets.get = async () => undefined;
    await assert.rejects(ask("withReader")); secrets.get = get;
    await ask("withReader");
  } finally { await engine.close(); }
});

test("a transcript that times out, drops the line, refuses the sign-in or has no address leaves everything else read and saved", async () => {
  const dies = (code: string) => (r: Parameters<Http>[0]) => { if (r.url === urls.transcript) throw Object.assign(Error(code), { code }); return undefined; };
  for (const code of ["ETIMEDOUT", "ECONNRESET", "ENOTFOUND"]) await restSaved(await besides("owner-tr-" + code, dies(code)), ["transcript"]);
  await restSaved(await besides("owner-tr-401", (r) => (r.url === urls.transcript ? answer(401) : undefined)), ["transcript"]);
  await restSaved(await besides("owner-tr-500", (r) => (r.url === urls.transcript ? answer(500) : undefined)), ["transcript"]);
});

test("no connection to GUC at all still stops the sync and is said", async () => {
  const gone = await besides("owner-gone", (r) => { throw Object.assign(Error(r.url), { code: "ENOTFOUND" }); });
  try { assert.match(gone.status.failed!, /couldn't reach GUC/); } finally { await gone.engine.close(); }
});

test("a pulse saves the mail, marks and pages before it waits for the transcript", async () => {
  let now = Date.now();
  const pages = site(), guc = slowGuc(pages), engine = await Engine.open("owner-queue", host(), { http: guc.http, sleep: noWait, memory: true, jobs: false, clock: () => now });
  try {
    await engine.connect("student.name", "secret");
    now += 7 * 3600e3;
    pages[portalUrls.grades] = checkGrade({ quiz701: "9 / 10" });
    pages[EWS_URL] = fakeEws([{ id: "AAMk1", subject: "Welcome back", from: "Student Affairs", at: "2026-09-01T08:00:00Z" }, { id: "AAMk2", subject: "Library hours", from: "Library", at: "2026-11-13T08:00:00Z" }]);
    guc.state.held = (r) => r.url === urls.transcript;
    const pulse = engine.pulse();
    await until(() => guc.waiting.length === 1);
    assert.equal((await engine.mail()).items.length, 2, "the mail is here while the transcript still waits");
    assert.ok((await engine.term()).coursework.some((w) => w.entries.some((e) => e.fresh)), "and so is the new mark");
    // Looked at while the transcript is still loading: seen for good.
    assert.ok(await engine.markGradesSeen() > 0);
    guc.release(); await pulse;
    assert.ok(!(await engine.term()).coursework.some((w) => w.entries.some((e) => e.fresh)), "a sync that ends later doesn't make it new again");
  } finally { guc.release(); await engine.close(); }
});

test("a grade looked at during a slow sync stays seen, and a half-loaded transcript neither loses a grade nor tells it again", async () => {
  const pages = site(), guc = slowGuc(pages), engine = await Engine.open("owner-half", host(), { http: guc.http, sleep: noWait, memory: true, jobs: false, clock: FIXED });
  const told = async () => (await engine.db.query("select 1 from guc_events where kind = 'new_grade'")).length;
  const fresh = async () => (await engine.grades()).filter((g) => g.fresh).length;
  const row = "<td>CSEN603</td><td>Software Engineering</td><td></td><td></td>", out = fixture("transcript").replace(row, row.replace("<td></td><td></td>", "<td>1.70</td><td>B+</td>"));
  const settle = async () => { for (let i = 0; i < 3; i++) await engine.sync(); };
  try {
    await engine.connect("student.name", "secret"); await settle();
    // First only its number, then its letter too: one piece of news.
    pages[urls.transcript] = fixture("transcript").replace(row, row.replace("<td></td><td></td>", "<td>1.70</td><td></td>"));
    await settle(); assert.deepEqual([await told(), await fresh()], [1, 1]);
    guc.state.held = (r) => r.url.includes("CourseViewStn");
    const running = engine.sync();
    await until(() => guc.waiting.length > 0);
    assert.equal(await engine.markGradesSeen({ transcript: true }), 1);
    guc.release(); await running;
    assert.equal(await fresh(), 0, "seen while the sync ran");
    pages[urls.transcript] = out;
    await settle(); assert.deepEqual([await told(), await fresh()], [1, 0], "its letter isn't a second grade");
    const had = await engine.grades();
    // Half loaded: the mark blank, then the row gone.
    for (const half of [fixture("transcript"), out.replace(new RegExp("<tr>\\s*" + "<td>CSEN603</td>[\\s\\S]*?</tr>"), "")]) {
      assert.notEqual(half, out);
      pages[urls.transcript] = half; await settle();
      assert.deepEqual(await engine.grades(), had);
    }
    pages[urls.transcript] = out; await settle();
    assert.deepEqual([await told(), await fresh()], [1, 0]);
  } finally { guc.release(); await engine.close(); }
});
