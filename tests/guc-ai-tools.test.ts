import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deadlineWindow, fileTextPage, GUC_GUIDE, gradesText, gucAction, gucNow, resolveSubject, scheduleDays, schemeFiles, schemePages } from "../core/guc/ai-tools.ts";
import { clemSkillsFor } from "../core/clem-skills.ts";
import { localNowCard, renderNow, withGuc } from "../core/main-thread/context.ts";
import { Engine } from "../desktop/engine/index.ts";
import { runGucTool, type GucToolContext } from "../desktop/engine/ai-tools.ts";
import { extractText, type TextCacheOptions } from "../desktop/engine/file-text.ts";
import { kinetraMcp } from "../desktop/kinetra-mcp.ts";
import { toolRequests } from "../desktop/kinetra-turn.ts";
import { fakeGuc, host, noWait, site } from "./guc-fake.ts";

const fixtureBytes = async (name: string) => new Uint8Array(await readFile(new URL(`./fixtures/guc/${name}`, import.meta.url)));
const U = (f: string) => "https://cms.guc.edu.eg/Uploads/1201/64/" + f;
// Sunday 8 Nov 2026, 10:00 in Cairo.
const NOW = Date.parse("2026-11-08T08:00:00Z");
const SUBJECTS = [{ id: "subj-emb", name: "Embedded", examDate: "2026-12-20" }, { id: "subj-mp", name: "Micro" }];

async function open(o: { owner?: string; text?: TextCacheOptions } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "clem-ai-")), owner = o.owner || "owner-a";
  const files = { [U("lecture-3.pdf")]: await fixtureBytes("lecture.pdf"), [U("lecture-1.pdf")]: await fixtureBytes("lecture.pdf"), [U("deck.pptx")]: await fixtureBytes("deck.pptx") };
  const guc = fakeGuc(site(), { files });
  const engine = await Engine.open(owner, host({ files: join(dir, "Files"), temp: join(dir, "temp") }), { http: guc.http, sleep: noWait, memory: true, jobs: false, text: o.text, clock: () => NOW });
  await engine.connect("student.name", "secret");
  await engine.link("subj-emb", "1201:64");
  await engine.link("subj-mp", "1202:64");
  await (engine as any).light;
  await engine.db.query("insert into guc_materials (owner_id, material_id, course_key, week, title, kind, url) values ($1, 'deck1', '1201:64', 'Week: 2026-11-07', 'Pipelines deck', 'Lecture slides', $2)", [owner, U("deck.pptx")]);
  await engine.db.query("delete from guc_deadlines where owner_id = $1", [owner]);
  await engine.db.query("insert into guc_deadlines (owner_id, deadline_id, course_key, title, due, source) values ($1, 'd1', '1201:64', 'Assignment 2 submission', '2026-11-10T21:59:00Z', 'announcement'), ($1, 'd2', '1202:64', 'Lab report', '2026-11-30T21:59:00Z', 'announcement'), ($1, 'd0', '1201:64', 'Quiz 0', '2026-11-01T10:00:00Z', 'announcement')", [owner]);
  const binaries = () => guc.log.filter((r) => r.binary).length;
  const ctx = (o: Partial<GucToolContext> = {}): GucToolContext => ({ engine, owner, subjects: SUBJECTS, now: NOW, ...o });
  const run = (request: Record<string, unknown>, o: Partial<GucToolContext> = {}) => runGucTool(ctx(o), request);
  return { engine, guc, dir, owner, run, binaries, close: async () => { await engine.close(); await rm(dir, { recursive: true, force: true }); } };
}

test("actions are namespaced, aliases read as the action they mean, and the text protocol accepts them", () => {
  assert.equal(gucAction("guc.schedule"), "guc.schedule");
  assert.equal(gucAction("guc.read_file"), "guc.read");
  assert.equal(gucAction("guc.update_subject_settings"), "guc.settings");
  assert.equal(gucAction("schedule"), null);
  assert.deepEqual(toolRequests('{"kinetra":{"action":"guc.deadlines","range":"7d"}}'), [{ action: "guc.deadlines", range: "7d" }]);
});

test("ranges: schedule days in Cairo's Sat–Thu week, deadline windows", () => {
  assert.deepEqual(scheduleDays("today", NOW), { days: ["2026-11-08"] });
  assert.deepEqual(scheduleDays("week", NOW), { days: ["2026-11-07", "2026-11-08", "2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12"] });
  assert.deepEqual(scheduleDays("monday", NOW), { days: ["2026-11-09"] });
  assert.equal((scheduleDays("2026-11-01..2026-12-31", NOW) as { days: string[] }).days.length, 14, "capped at 14 days");
  assert.ok("error" in scheduleDays("someday", NOW));
  assert.deepEqual(deadlineWindow("7d", NOW), { from: NOW, to: NOW + 7 * 864e5 });
  assert.ok("error" in deadlineWindow("soon", NOW));
});

test("subjects resolve by id, @mention, name, code, course name and fuzzy words; the chat's subject is the default", () => {
  const links = [{ subjectId: "s1", courseKey: "1201:64", code: "CSEN 701", name: "Embedded Systems Architecture", season: "", linkedAt: 0 }];
  const courses = [{ key: "1201:64", code: "CSEN 701", name: "Embedded Systems Architecture", active: true }, { key: "1202:64", code: "CSEN 702", name: "Microprocessors", active: true }, { key: "1203:64", code: "DMET 901", name: "Computer Vision", active: true }];
  const d = { links, courses, subjects: [{ id: "s1", name: "Embedded" }] };
  const key = (r: unknown) => (r && typeof r === "object" && "courseKey" in r ? (r as { courseKey: string }).courseKey : r);
  assert.equal(key(resolveSubject("s1", d)), "1201:64");
  assert.equal(key(resolveSubject("@s1", d)), "1201:64");
  assert.equal(key(resolveSubject("embedded", d)), "1201:64");
  assert.equal(key(resolveSubject("csen702", d)), "1202:64");
  assert.equal(key(resolveSubject("computer vision", d)), "1203:64");
  assert.equal(key(resolveSubject("microprocesors", d)), "1202:64", "a small typo");
  assert.equal((resolveSubject("csen701", d) as { subjectId?: string }).subjectId, "s1", "a linked course carries its subject");
  assert.equal(key(resolveSubject(undefined, { ...d, scope: "s1" })), "1201:64");
  assert.equal(resolveSubject(undefined, d), null);
  assert.ok("error" in (resolveSubject("underwater basket weaving", d) as object));
});

test("each tool answers from the fixture GUC in compact text with links to cite", async () => {
  const t = await open();
  try {
    const today = await t.run({ action: "guc.schedule", range: "today" }) as string;
    assert.match(today, /Sun 2026-11-08: .*CSEN 701 Tut.*CSEN 701 Lecture.*CSEN 702 Lab/);
    assert.match(today, /#\/app\/guc\/schedule/);
    const mine = await t.run({ action: "guc.schedule", range: "week", subject: "DMET 901" }) as string;
    assert.match(mine, /Mon 2026-11-09: .*DMET 901 Lecture/);
    assert.doesNotMatch(mine, /CSEN/);

    const due = await t.run({ action: "guc.deadlines" }) as string;
    assert.match(due, /CSEN 701: Assignment 2 submission · Tue 10 Nov, 23:59 \(Tue at 23:59\) #\/app\/guc\/deadlines\/d1/);
    assert.doesNotMatch(due, /Lab report/, "beyond 14 days");
    assert.doesNotMatch(due, /Quiz 0/, "past");
    assert.match(await t.run({ action: "guc.deadlines", range: "past" }) as string, /Quiz 0/);
    assert.match(await t.run({ action: "guc.deadlines", range: "month", subject: "Micro" }) as string, /^\[GUC synced [^\n]*\]\nDeadlines for Micro · CSEN 702[^]*Lab report/);

    const news = await t.run({ action: "guc.announcements", subject: "Embedded" }) as string;
    assert.match(news, /CSEN 701 .*unread.*#\/app\/guc\/announcements\//);
    assert.match((await t.run({ action: "guc.announcements", since: "last tuesday" }) as { error: string }).error, /"since"/);
    assert.match(await t.run({ action: "guc.announcements", since: "2099-01-01" }) as string, /No announcements/);

    const files = await t.run({ action: "guc.materials" }, { scope: "subj-emb" }) as string;
    assert.match(files, /^\[GUC synced [^\n]*\]\nEmbedded · CSEN 701 Embedded Systems Architecture: 4 files, 0 saved/);
    assert.match(files, /900301 · Lecture 3\.pdf .*#\/app\/guc\/cms\/1201%3A64\/900301/);
    assert.ok("error" in (await t.run({ action: "guc.materials" }) as object), "no subject and no chat subject");

    const found = await t.run({ action: "guc.search", query: "lecture 3", subject: "csen 702" }) as string;
    assert.match(found, /CSEN 702/);
    assert.doesNotMatch(found, /CSEN 701/);

    assert.match(await t.run({ action: "guc.grades" }) as string, /Spring 2026/);
    assert.match(await t.run({ action: "guc.help" }) as string, /guc\.read/);
    assert.ok("error" in (await t.run({ action: "guc.schedule", range: 5 }) as object), "arguments are checked");
  } finally { await t.close(); }
});

test("grades: this term's midterm and coursework marks come first, what isn't posted is said, one course or all; then the transcript", () => {
  const work = (code: string, entries: [string, [string, string][]][]) => ({ id: code, code, course: "Sem - " + code, entries: entries.map(([name, els]) => ({ name, elements: els.map(([n, grade]) => ({ name: n, grade, professor: "" })) })) });
  const term = { midterms: [{ id: "m", code: "CSEN 301", course: "x CSEN 301", grade: "63.7611" }], coursework: [
    work("CSEN 301", [["Lab Test 1", [["Question1", "9.5 / 10"]]], ["Quiz 1", [["Question1", "6.5 / 10"]]], ["Quiz 2", [["Question1", "/ 10"]]]]),
    work("CPS 402", [["Presentations", [["Bonus 2", "5 / 5"], ["presentation 1", "80 / 100"]]]]),
    work("DE 303", []),
  ] };
  const final = [{ id: "g", semester: "Summer 2026", code: "CSEN 202", name: "Intro", hours: 4, numeric: 1.3, letter: "A-", latest: true, fresh: false }];
  const csen = { courseKey: "351:70", code: "CSEN 301", name: "Data structures" };
  const one = gradesText(final, csen, term);
  assert.match(one, /- Midterm: 63\.76%\n- Lab Test 1: 9\.5 \/ 10\n- Quiz 1: 6\.5 \/ 10\n- Quiz 2: not posted yet \(out of 10\)\n- Final grade: not out yet$/);
  assert.doesNotMatch(one, /CPS 402|CSEN 202/);
  const all = gradesText(final, undefined, term);
  assert.match(all, /CPS 402:\n- Presentations: Bonus 2 5 \/ 5; presentation 1 80 \/ 100/);
  assert.match(all, /Final grades \(transcript\).*\n- Summer 2026 · CSEN 202/);
  assert.ok(all.indexOf("CSEN 301") < all.indexOf("CSEN 202"));
  assert.match(gradesText([], { ...csen, code: "DE 303" }, term), /^No grades/);
});

test("grading: the outline and first lecture are read first, and only pages that read like a scheme come back", () => {
  const f = (id: string, name: string, type = "pdf") => ({ id, courseKey: "c", week: "w", title: name, kind: "Lecture slides", name: `${name}.${type}`, type, firstSeen: 0, stored: false });
  const m = { courseKey: "c", weeks: [
    { week: "Week 3", items: [f("l3", "Lecture 3"), f("ol", "Course Outline")] },
    { week: "Week 1", items: [f("v1", "Intro video", "mp4"), f("l1", "Lecture 1"), f("t1", "Tutorial 1")] },
  ] };
  assert.deepEqual(schemeFiles(m).map((x) => x.id), ["ol", "l1", "t1"], "outline first, then the first lecture, then the oldest week; never a video");
  const pages = schemePages({ name: "Lecture 1.pdf", unit: "slide", parts: ["Welcome to Data Structures", "Grading: Quizzes 15%, Assignments 10%, Midterm 25%, Final exam 50%", "Big-O is 100% fun"] });
  assert.deepEqual(pages.map((p) => p.page), [2]);
  assert.match(pages[0].text, /Midterm 25%/);
  assert.deepEqual(schemePages({ name: "x", unit: "page", parts: ["no weights here"] }), []);
});

test("grading: one request reads every linked course, and says where it found nothing", async () => {
  const t = await open();
  try {
    const all = await t.run({ action: "guc.grading" }) as string;
    assert.match(all, /^How each course is graded/);
    assert.match(all, /Embedded/);
    assert.match(all, /Micro/);
    assert.match(all, /no (grading scheme in|outline or lecture files)/);
    const one = await t.run({ action: "guc_grading", subject: "Embedded" }) as string;
    assert.doesNotMatch(one, /Micro/);
  } finally { await t.close(); }
});

test("desktop CMS reads return the resolved PDF pages for rendering and keep text aligned with images", async () => {
  const t = await open();
  try {
    const calls: unknown[] = [];
    const pdf = (value: unknown) => { calls.push(value); };
    const text = await t.run({ action: "guc.read", file: "Lecture 3", subject: "Embedded", from: 2 }, { pdf });
    assert.match(String(text), /Timers and watchdogs/);
    assert.deepEqual(calls, [{ id: "900301", name: "Lecture 3.pdf", pages: [2, 3] }]);
    await t.engine.file("900301");
    assert.equal(t.binaries(), 1);
    await t.run({ action: "guc.read", file: "deck1" }, { pdf });
    assert.equal(calls.length, 1);
    const scan = { name: "scan.pdf", unit: "page" as const, parts: Array(11).fill("") };
    assert.equal(fileTextPage(scan, 1, undefined, 8).next, 9);
    assert.equal(fileTextPage(scan, 9, undefined, 8).next, undefined);
    await t.run({ action: "guc.read", file: "900301" }, { pdf, remote: async (_, ctx) => {
      assert.equal(ctx.visual, true);
      return { text: "scanned", pdf: { id: "900301", name: "scan.pdf", pages: [1] } };
    } });
    assert.equal(calls.length, 2);
  } finally { await t.close(); }
});

test("read_file: an unsaved file is read from CMS into memory only, cached, and the cache expires", async () => {
  let clock = 1_000;
  const t = await open({ text: { ttl: 60_000, perf: { now: () => clock } } });
  try {
    const first = await t.run({ action: "guc.read", file: "900301" }) as string;
    assert.match(first, /Lecture 3\.pdf · Week: .* · read from CMS \(not saved\) · 3 pages/);
    assert.match(first, /\[Lecture 3\.pdf, page 2\]\nPage 2\. Timers and watchdogs/);
    assert.equal(t.binaries(), 1);
    assert.equal((await t.engine.db.query("select * from file_objects")).length, 0, "not recorded as saved");
    assert.deepEqual(await readdir(join(t.dir, "Files")).catch(() => []), [], "nothing stored");
    assert.deepEqual(await readdir(join(t.dir, "temp")).catch(() => []), [], "no temp bytes left");

    assert.match(await t.run({ action: "guc.read", file: "Lecture 3", subject: "Embedded" }) as string, /page 1/);
    assert.equal(t.binaries(), 1, "the second read is a cache hit");
    clock += 61_000;
    await t.run({ action: "guc.read", file: "900301" });
    assert.equal(t.binaries(), 2, "after the TTL it is fetched again");

    assert.ok("error" in (await t.run({ action: "guc.read", file: "Lecture 3" }) as object), "ambiguous across courses: asks for the id");
    const deck = await t.run({ action: "guc.read", file: "deck1" }) as string;
    assert.match(deck, /2 slides[^]*\[Pipelines deck\.pptx, slide 2\]\nHazards and forwarding/);
  } finally { await t.close(); }
});

test("read_file: a saved file is read from its store without asking CMS", async () => {
  const t = await open();
  try {
    await t.engine.setSettings("subj-emb", { save: { kinds: { slides: true, assignments: false, sheets: false, other: false } } });
    await t.engine.check("subj-emb", "rules");
    const before = t.binaries();
    assert.match(await t.run({ action: "guc.read", file: "900101" }) as string, /· saved ·[^]*Embedded systems: interrupts/);
    assert.equal(t.binaries(), before, "no download");
  } finally { await t.close(); }
});

test("long files page with a cursor; text extraction from PDF and PowerPoint", async () => {
  const pdf = await extractText(await fixtureBytes("lecture.pdf"), "L.pdf");
  assert.deepEqual(pdf.parts, ["Page 1. Embedded systems: interrupts", "Page 2. Timers and watchdogs", "Page 3. Memory-mapped IO"]);
  const pptx = await extractText(await fixtureBytes("deck.pptx"), "D.pptx");
  assert.deepEqual([pptx.unit, pptx.parts], ["slide", ["Pipelining basics", "Hazards and forwarding"]]);
  const big = { name: "B.pdf", unit: "page" as const, parts: ["a".repeat(30), "b".repeat(30), "c".repeat(30)] };
  const p1 = fileTextPage(big, 1, 70);
  assert.deepEqual([p1.next, p1.total], [3, 3]);
  assert.match(p1.text, /\[B\.pdf, page 2\]/);
  assert.equal(fileTextPage(big, 3, 70).next, undefined);
  await assert.rejects(extractText(new Uint8Array([1, 2, 3]), "v.mp4"), /no text/);
});

test("update_subject_settings: words and structured rules go through the same converters and checks as cards", async () => {
  const t = await open();
  try {
    const out = await t.run({ action: "guc.settings", subject: "Embedded", saveText: "only PDFs from week 2", drive: { enabled: false } }) as string;
    assert.match(out, /^Updated Embedded · CSEN 701.*PDFs only · week 2 onwards/);
    const v = await t.engine.subject("subj-emb");
    assert.deepEqual([v.settings.save.types?.only, v.settings.save.weeks?.from], [["pdf"], 2]);
    assert.match(await t.run({ action: "guc.settings", checkText: "every day at 9pm" }, { scope: "subj-mp" }) as string, /^Updated Micro/);
    assert.equal((await t.engine.subject("subj-mp")).settings.check.mode, "custom");
    assert.match(await t.run({ action: "guc.settings", subject: "Embedded", rules: { kinds: { videos: true } } }) as string, /Updated/);
    assert.equal((await t.engine.subject("subj-emb")).settings.save.kinds.videos, true);
    // Invalid structured rules, unreadable words, a course without a subject, and nothing to change.
    assert.ok("error" in (await t.run({ action: "guc.settings", subject: "Embedded", rules: { weeks: { from: 9, to: 2 } } }) as object));
    assert.match((await t.run({ action: "guc.settings", subject: "Embedded", saveText: "the blue ones" }) as { error: string }).error, /couldn't read/);
    assert.match((await t.run({ action: "guc.settings", subject: "DMET 901", drive: { enabled: true } }) as { error: string }).error, /isn't linked/);
    assert.ok("error" in (await t.run({ action: "guc.settings", subject: "Embedded" }) as object));
  } finally { await t.close(); }
});

test("only the owner's data: another owner's rows never show, and a mismatched owner is refused", async () => {
  const t = await open();
  try {
    const other = "owner-b";
    await t.engine.db.query("insert into guc_materials (owner_id, material_id, course_key, week, title, kind, url) values ($1, 'secret1', '1201:64', 'Week: 2026-11-07', 'Secret Lecture', 'Lecture slides', $2)", [other, U("lecture-3.pdf")]);
    await t.engine.db.query("insert into guc_announcements (owner_id, announcement_id, course_key, scope, body) values ($1, 'secret-ann', '1201:64', 'course', 'Secret announcement for B')", [other]);
    await t.engine.db.query("insert into guc_deadlines (owner_id, deadline_id, course_key, title, due, source) values ($1, 'secret-d', '1201:64', 'Secret deadline', '2026-11-09T10:00:00Z', 'x')", [other]);
    await t.engine.db.query("insert into subject_links (owner_id, subject_id, course_key) values ($1, 'b-subject', '1203:64')", [other]);
    const all = [
      await t.run({ action: "guc.materials", subject: "Embedded" }), await t.run({ action: "guc.announcements" }), await t.run({ action: "guc.deadlines" }),
      await t.run({ action: "guc.search", query: "secret" }), await t.run({ action: "guc.read", file: "secret1" }), await t.run({ action: "guc.materials", subject: "b-subject" }),
    ].map((r) => JSON.stringify(r)).join("\n");
    // (The queries themselves are echoed back; the other owner's titles, news, deadline and course never are.)
    assert.doesNotMatch(all, /Secret Lecture|Secret announcement|Secret deadline/);
    assert.ok("error" in (await t.run({ action: "guc.materials", subject: "b-subject" }) as object), "another owner's subject link is not one");
    await assert.rejects(runGucTool({ engine: t.engine, owner: other, subjects: [] }, { action: "guc.schedule" }), /not this owner's/);
  } finally { await t.close(); }
});

test("the Now card gets today's classes, deadlines in 7 days and unread, cached until the data changes", async () => {
  const t = await open();
  try {
    const now = await t.engine.now(NOW);
    assert.deepEqual(now.schedule.map((s) => s.title), ["CSEN 701 Tutorial","CSEN 701 Lecture", "CSEN 702 Lab"]);
    assert.deepEqual(now.deadlines.map((d) => d.title), ["Assignment 2 submission"]);
    assert.ok(now.unread > 0);
    assert.equal(await t.engine.now(NOW), now, "cached");
    const ids = (await t.engine.announcements()).items.map((a) => a.id);
    await t.engine.markRead(ids);
    const after = await t.engine.now(NOW);
    assert.notEqual(after, now);
    assert.equal(after.unread, 0);
    const card = withGuc(localNowCard({ spaces: [], plans: [], today: "2026-11-08" }), after);
    assert.match(renderNow(card), /Schedule: 08:15 CSEN 701 Tutorial \(C7\.301\)/);
    assert.match(renderNow(card), /Deadlines \(7 days\): Assignment 2 submission .* · CSEN 701/);
    assert.deepEqual(gucNow({ slots: [], deadlines: [], unread: 0 }, NOW), { schedule: [], deadlines: [], unread: 0 });
  } finally { await t.close(); }
});

test("the GUC skill is offered only with GUC connected, for study questions or in a subject", () => {
  const has = (q: string, c: object) => clemSkillsFor(q, c).some((s) => s.id === "guc");
  assert.ok(has("what's due this week?", { guc: true }));
  assert.ok(has("explain this", { guc: true, subject: true }));
  assert.ok(!has("what's due this week?", {}));
  assert.ok(!has("write me a poem about cats", { guc: true }));
});

test("end to end: a CLI's kinetra tool call over MCP reaches the GUC tools", async () => {
  const t = await open();
  const endpoint = await kinetraMcp.open(async (request) => ({ result: await runGucTool({ engine: t.engine, owner: t.owner, subjects: SUBJECTS, scope: "subj-emb", now: NOW }, request), pictures: [] }));
  try {
    const res = await fetch(endpoint.url, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${endpoint.token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "kinetra", arguments: { action: "guc.materials" } } }) });
    const body = await res.json() as { result: { content: { text: string }[]; isError: boolean } };
    assert.equal(body.result.isError, false);
    assert.match(body.result.content[0].text, /CSEN 701[^]*Lecture 3\.pdf/);
  } finally { endpoint.close(); kinetraMcp.close(); await t.close(); }
});

test("save: a CMS file is saved only when asked (guc.save), once; reading never saves", async () => {
  const t = await open();
  try {
    await t.run({ action: "guc.read", file: "900301" });
    assert.equal((await t.engine.db.query("select * from file_objects")).length, 0, "guc.read saves nothing");
    const saved = await t.run({ action: "guc.save", file: "900301" }) as string;
    assert.match(saved, /^Saved Lecture 3\.pdf to their files \(under its subject\)/);
    const rows = await t.engine.db.query<{ subject_id: string }>("select subject_id from file_objects");
    assert.deepEqual(rows.map((r) => r.subject_id), ["subj-emb"], "only the file asked for, under the course's subject");
    const before = t.binaries();
    assert.match(await t.run({ action: "guc.save", file: "900301" }) as string, /^Already saved/);
    assert.equal(t.binaries(), before, "saved and unchanged: not downloaded again");
    assert.match(String((await t.run({ action: "guc.save", file: "deck1", drive: "Uni/CSEN 701" }) as { error: string }).error), /Google Drive isn't connected/, "Drive needs connecting; the file is still saved");
  } finally { await t.close(); }
});

test("mail: the Inbox lists with previews (the baseline too) and one message opens in full", async () => {
  const t = await open();
  try {
    const list = await t.run({ action: "guc.mail" }) as string;
    assert.match(list, /Student Affairs: Welcome back[^\n]*— Classes start Saturday\./);
    const id = /^- ([\w-]+) ·/m.exec(list)![1];
    const one = await t.run({ action: "guc.mail", id }) as string;
    assert.match(one, /^From: Student Affairs[^]*Subject: Welcome back[^]*\n\nClasses start Saturday\.$/);
    assert.ok("error" in (await t.run({ action: "guc.mail", id: "nope" }) as object));
  } finally { await t.close(); }
});

test("guc.settings everywhere: one answer covers every linked course and the ones linked later", async () => {
  const t = await open();
  try {
    const out = await t.run({ action: "guc.settings", everywhere: true, saveText: "everything" }) as string;
    assert.match(out, /^Updated all 2 linked courses, and every course linked later/, out);
    for (const id of ["subj-emb", "subj-mp"]) assert.equal((await t.engine.subject(id)).settings.save.kinds.videos, true, id);
    assert.equal((await t.engine.subject("subj-never-seen")).settings.save.kinds.videos, true, "a subject with no settings of its own starts from it");
    // One subject can still differ, and the rest keep the answer for all.
    await t.run({ action: "guc.settings", subject: "Embedded", save: { videos: false } });
    assert.equal((await t.engine.subject("subj-emb")).settings.save.kinds.videos, false);
    assert.equal((await t.engine.subject("subj-mp")).settings.save.kinds.videos, true);
    assert.equal((await t.engine.subject("subj-never-seen")).settings.save.kinds.videos, true);
    assert.match((await t.run({ action: "guc.settings", everywhere: true, checkText: "every day at 9pm" }) as { error: string }).error, /For every course/);
    assert.match((await t.run({ action: "guc.settings", everywhere: true, saveText: "the blue ones" }) as { error: string }).error, /couldn't read/);
  } finally { await t.close(); }
});

test("corrections as tools: names a model may guess, checked arguments, items found by id or words, links fixed and put back", async () => {
  assert.equal(gucAction("guc.remove_deadline"), "guc.correct");
  assert.equal(gucAction("guc.sync_now"), "guc.resync");
  assert.equal(gucAction("guc.undo_correction"), "guc.uncorrect");
  assert.ok(GUC_GUIDE.includes("guc.correct") && GUC_GUIDE.includes("guc.rebuild") && GUC_GUIDE.includes("can't be changed"));
  const t = await open({ owner: "owner-fix" });
  try {
    assert.match(String((await t.run({ action: "guc.correct", item: "Lab report", do: "explode" }) as { error: string }).error), /^guc\.correct: do /);
    assert.match(String((await t.run({ action: "guc.correct", item: "nothing like it", do: "remove" }) as { error: string }).error), /^Nothing in Coming up matches "nothing like it"/);
    // By its link, as guc.deadlines shows it.
    assert.match(String(await t.run({ action: "guc.correct", item: "#/app/guc/deadlines/d2", do: "remove", rule: { type: "ignore", message: true } })), /^Removed CSEN 702 Lab report .* from Coming up\./);
    assert.ok(!(await t.engine.deadlines()).some((d) => d.id === "d2"));
    assert.match(String(await t.run({ action: "guc.deadlines", range: "all" })), /Assignment 2 submission|No deadlines/);
    // A subject linked to the wrong course: unlinked in words, and "undo that" links it back.
    assert.match(String(await t.run({ action: "guc.link", subject: "Micro", course: "none" })), /^Unlinked Micro from CSEN 702/);
    assert.equal((await t.engine.links()).some((l) => l.subjectId === "subj-mp"), false);
    assert.equal(((await t.engine.organizer.tool({ action: "clem.undo", what: "micro" })) as { ok?: boolean }).ok, true);
    await (t.engine as any).light;
    assert.equal((await t.engine.links()).find((l) => l.subjectId === "subj-mp")?.courseKey, "1202:64");
  } finally { await t.close(); }
});

test("the GUC skill reaches how students really ask: standing, what-ifs, absences, rooms, mail, a course code", () => {
  const has = (q: string) => clemSkillsFor(q, { guc: true }).some((s) => s.id === "guc");
  for (const q of ["can I still pass Math?", "what if I get 10/10 in the next one", "how many absences do I have in physics", "where's my exam room and seat?",
    "any new email from the doctor?", "how am I doing in circuits", "MATH 301 standing", "what percentage do I need", "am I failing dsa", "show my planner"]) assert.ok(has(q), q);
  for (const q of ["write me a poem about cats", "translate this to french", "make a logo for my startup"]) assert.ok(!has(q), q);
});
