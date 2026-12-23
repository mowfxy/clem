// The portal's evaluations (core/guc/evaluate.ts, desktop/engine/evaluate.ts) and the transcript they hold closed: the
// grades read before stay, years lost come back, and nothing is sent twice or counted before GUC says so.
import assert from "node:assert/strict";
import test from "node:test";
import { cumulativeGpa, gpaWithIfs, standingOf } from "../core/guc/gpa.ts";
import { fillPrompt, fillRating, readFill, staffAbout, unanswered, type EvalForm } from "../core/guc/evaluate.ts";
import { STAFF_URL } from "../core/guc/people.ts";
import { evaluationsNeeded, urls } from "../core/guc/parse.ts";
import { Engine } from "../desktop/engine/index.ts";
import { callPath, serveWorker, WorkerClient } from "../desktop/engine/vps/rpc.ts";
import { VpsManager } from "../desktop/engine/vps/manager.ts";
import { fakeEvaluations, fakeGuc, fixture, host, noWait, site, type FakePage } from "./guc-fake.ts";

const FIXED = () => Date.parse("2026-12-23T10:00:00Z");
const news = async (e: Engine) => (await e.db.query("select 1 from guc_events where kind = 'new_grade'")).length;
/** An engine whose transcript was read while open; `close()` puts the evaluations in front of it. */
async function opened(owner: string, o: Parameters<typeof fakeEvaluations>[0] = {}, complete?: (r: { system: string; user: string }) => Promise<string>, username = "student.name") {
  const ev = fakeEvaluations(o), gate = { closed: false };
  const transcript: FakePage = (r) => (gate.closed ? (ev.pages[urls.transcript] as (r: any) => string)(r) : fixture("transcript"));
  const pages: Record<string, FakePage> = { ...site(), ...ev.pages, [urls.transcript]: transcript }, guc = fakeGuc(pages);
  const engine = await Engine.open(owner, { ...host(), ...(complete ? { complete } : {}) }, { http: guc.http, sleep: noWait, memory: true, jobs: false, clock: FIXED });
  await engine.connect(username, "secret");
  for (let i = 0; i < 4; i++) await engine.sync();
  return { engine, ev, guc, gate, pages };
}
const lose = async (e: Engine, kept = true) => {
  await e.db.query("update guc_snapshots set data = jsonb_set(data, '{grades}', '[]')");
  await e.db.query("delete from guc_grades");
  if (kept) await e.db.query("delete from guc_transcript_kept");
};

test("GUC's closed transcript is known by its words, and an open one never is", () => {
  const closed = (fakeEvaluations().pages[urls.transcript] as (r: any) => string)({});
  assert.match(evaluationsNeeded(closed)!, /^You have not evaluated the following Courses: Mathematics III/);
  assert.equal(evaluationsNeeded(fixture("transcript")), undefined);
  assert.equal(evaluationsNeeded('<script>var a = "You have not evaluated the following"</script><p>Transcript</p>'), undefined);
});

test("while the evaluations hold the transcript closed, every grade and the GPA stay, however often it is asked", async () => {
  const { engine, gate, guc } = await opened("ev-stay");
  try {
    const had = await engine.grades(), gpa = (await engine.term()).gpa;
    assert.equal(had.length, 4);
    gate.closed = true;
    for (let i = 0; i < 6; i++) await engine.sync();
    assert.deepEqual(await engine.grades(), had);
    assert.deepEqual((await engine.term()).gpa, gpa);
    assert.match((await engine.term()).evaluate!.said, /not evaluated the following/);
    const ifs = gpaWithIfs(had, [{ ...standingOf({ grade: "A", hours: 6 }, undefined), name: "Circuits" }], 2.08)!;
    assert.ok(ifs.hours > cumulativeGpa(had, 2.08)!.hours, "the new cumulative GPA counts the past and this term");
    // Closed is not a reason to ask GUC every two minutes.
    const n = guc.log.filter((l) => l.url === urls.transcript).length;
    await engine.pulse(); await engine.pulse();
    assert.equal(guc.log.filter((l) => l.url === urls.transcript).length, n);
    assert.equal(await news(engine), 0);
  } finally { await engine.close(); }
});

test("a year lost from the synced grades comes back from the kept copy on the next check, quietly, with the transcript closed", async () => {
  const { engine, gate } = await opened("ev-kept");
  try {
    const had = await engine.grades();
    gate.closed = true;
    await lose(engine, false);
    assert.equal((await engine.grades()).length, 0);
    await engine.sync();
    assert.deepEqual(await engine.grades(), had);
    await engine.sync();
    assert.equal((await engine.grades()).length, 4);
    assert.equal(await news(engine), 0);
  } finally { await engine.close(); }
});

test("a VPS that lost the past years gets them back from the PC's copy, closed transcript or not; another account's never", async () => {
  const pc = await opened("ev-pc"), vps = await opened("ev-vps"), other = await opened("ev-other", {}, undefined, "someone.else");
  try {
    const had = (await vps.engine.grades()).map((g) => g.name).sort();
    vps.gate.closed = true;
    await lose(vps.engine);
    await vps.engine.sync();
    assert.equal((await vps.engine.grades()).length, 0);
    const c = { call: (path: string, args: unknown[] = []) => callPath(vps.engine, path, JSON.parse(JSON.stringify(args))) as Promise<any> };
    await VpsManager.prototype.syncTranscript.call({} as any, { call: (p: string, a: unknown[] = []) => callPath(vps.engine, p, a) } as any, other.engine);
    assert.equal((await vps.engine.grades()).length, 0, "someone else's grades are not taken");
    await VpsManager.prototype.syncTranscript.call({} as any, c, pc.engine);
    assert.deepEqual((await vps.engine.grades()).map((g) => g.name).sort(), had);
    await vps.engine.sync();
    assert.deepEqual((await vps.engine.grades()).map((g) => g.name).sort(), had);
    assert.equal(await news(vps.engine), 0);
    // And the other way round.
    await lose(pc.engine);
    await VpsManager.prototype.syncTranscript.call({} as any, c, pc.engine);
    assert.equal((await pc.engine.grades()).length, 4);
  } finally { await Promise.all([pc, vps, other].map((x) => x.engine.close())); }
});

test("disconnecting GUC forgets the kept years too", async () => {
  const { engine } = await opened("ev-forget");
  try { assert.ok((await engine.keptTranscript()).length); await engine.disconnect(); assert.equal((await engine.keptTranscript()).length, 0); } finally { await engine.close(); }
});

test("the evaluations are listed and read; one rating fills the statements and leaves the student's own questions in the middle", async () => {
  const { engine } = await opened("ev-read");
  try {
    const list = await engine.evaluations();
    assert.deepEqual(list, { items: [{ kind: "course", id: "501", name: "Mathematics III" }, { kind: "course", id: "502", name: "Electrical Circuits I" }, { kind: "staff", id: "9001", name: "Dr. Galal Example" }, { kind: "staff", id: "9002", name: "Nader Fekry" }], missed: [] });
    const f = await engine.evaluation("course", "501");
    assert.equal(f.done, false); assert.equal(f.remark, true);
    assert.deepEqual(f.questions.map((q) => [q.kind, q.text]), [["agree", "The course was well organised."], ["agree", "The pace was too fast."], ["scale", "How often did you attend?"], ["scale", "How much did you study?"], ["scale", "How was the amount of work?"]]);
    assert.deepEqual(f.questions[0].options.map((o) => o.value), ["1", "2", "3", "6", "5", "4"], "GUC's own values, in the page's order");
    assert.deepEqual([f.questions[2].low, f.questions[2].high], ["Little", "A lot"]);
    const a = fillRating(f, 3, 6, { [f.questions[2].name]: "5" });
    assert.deepEqual(f.questions.map((q) => a[q.name]), ["6", "6", "5", "3", "3"]);
    assert.equal(unanswered(f, a).length, 0);
    assert.equal(unanswered(f, { ...a, [f.questions[0].name]: "9" }).length, 1, "a value the page doesn't have is no answer");
  } finally { await engine.close(); }
});

test("sending: the page's own fields go with the answers, GUC is asked if it took it, and the transcript opens after the last", async () => {
  const { engine, ev, gate } = await opened("ev-send");
  try {
    gate.closed = true;
    await engine.sync();
    assert.ok((await engine.term()).evaluate);
    for (const id of ["501", "502"]) {
      const f = await engine.evaluation("course", id);
      assert.equal(await engine.sendEvaluation("course", id, fillRating(f, 1, 6), id === "501" ? "Clear lectures." : undefined), "sent");
    }
    assert.deepEqual(ev.posts.map((p) => p.key), ["course:501", "course:502"]);
    const sent = Object.entries(ev.posts[0].form);
    assert.equal(sent.find(([k]) => k.endsWith("rmrk"))![1], "Clear lectures.");
    assert.equal(sent.filter(([k]) => k.endsWith("$grade")).every(([, v]) => v === "2"), true);
    assert.equal((await engine.evaluation("course", "501")).done, true);
    assert.equal(await engine.transcriptNow(), true);
    assert.equal((await engine.term()).evaluate, undefined);
    for (let i = 0; i < 3; i++) await engine.pulse();
    assert.equal((await engine.grades()).length, 4);
    assert.equal(await news(engine), 0, "the years read again are no news");
  } finally { await engine.close(); }
});

test("sending through the VPS with no comment: the one left out is not a null there, and GUC takes it", async () => {
  const { engine, ev } = await opened("ev-vps");
  const token = "t".repeat(32), args: unknown[][] = [];
  const server = await serveWorker({ token, port: 0, handlers: { call: (path, a) => { args.push(a); return callPath(engine, path, a); }, workspace: async () => {}, lease: async () => ({}) as never, health: async () => ({}), notices: () => [] } });
  try {
    const c = new WorkerClient(`http://127.0.0.1:${(server.address() as { port: number }).port}`, token);
    for (const [kind, id] of [["course", "501"], ["staff", "9001"]] as const) {
      const f = await c.call<EvalForm>("evaluation", [kind, id]);
      assert.equal(await c.call("sendEvaluation", [kind, id, fillRating(f, 1, 6), undefined]), "sent");
      assert.equal(args.at(-1)!.length, 3);
    }
    // A Clem not updated yet still sends the null.
    const f = await engine.evaluation("course", "502");
    assert.equal(await callPath(engine, "sendEvaluation", ["course", "502", fillRating(f, 1, 6), null]), "sent");
    assert.deepEqual(ev.posts.map((p) => [p.key, Object.entries(p.form).find(([k]) => k.endsWith("rmrk"))![1]]), [["course:501", ""], ["staff:9001", ""], ["course:502", ""]]);
  } finally { server.closeAllConnections(); server.close(); await engine.close(); }
});

test("an evaluation is posted once: not again when it is done, not when the answer is lost, and never said to be sent when GUC took nothing", async () => {
  const { engine, ev, guc } = await opened("ev-once");
  const presses = () => guc.log.filter((l) => l.method === "POST" && /EvaluateCourse/.test(l.url)).length;
  try {
    const f = await engine.evaluation("course", "501"), a = fillRating(f, 0, 6);
    await assert.rejects(engine.sendEvaluation("course", "501", {}), /still need an answer/);
    assert.equal(ev.posts.length, 0);
    ev.state.drop = true;
    const before = presses();
    await assert.rejects(engine.sendEvaluation("course", "501", a), /didn't record/);
    assert.equal(presses() - before, 12, "each of the four tries: opened, posted once, and tried again only when GUC, asked, still had it open");
    ev.state.drop = false; ev.state.lose = true;
    assert.equal(await engine.sendEvaluation("course", "501", a), "sent", "GUC has it though its answer was lost");
    ev.state.lose = false;
    assert.equal(await engine.sendEvaluation("course", "501", a), "already");
    assert.equal(ev.posts.length, 1);
    await assert.rejects(engine.sendEvaluation("course", "777", a), /doesn't list/);
  } finally { await engine.close(); }
});

test("the AI drafts every open evaluation from what the student said; what it gets wrong is left open; nothing is sent", async () => {
  let asked = { system: "", user: "" };
  const { engine, ev } = await opened("ev-ai", {}, async (r) => { if (!/evaluations as a draft/.test(r.system)) return "{}"; asked = r; return '```json\n{"items":[{"item":1,"answers":[1,5,4,3,3],"remark":" Great lectures. "},{"item":2,"answers":[2,9,3,3,3]},{"item":9,"answers":[1]}]}\n```'; });
  try {
    const out = await engine.fillEvaluations(["course:501", "course:502", "staff:9001"], "Math was great");
    assert.match(asked.user, /The student said: "Math was great"/);
    assert.match(asked.user, /3\. Staff: Dr\. Galal Example \(questions B\)/);
    assert.equal(asked.user.split("The pace was too fast.").length, 2, "the courses' questions are written once");
    assert.match(asked.user, /sessions attended/);
    const f = await engine.evaluation("course", "501"), g = await engine.evaluation("course", "502");
    assert.deepEqual(f.questions.map((q) => out["course:501"].answers[q.name]), ["1", "5", "4", "3", "3"]);
    assert.equal(out["course:501"].remark, "Great lectures.");
    assert.equal(unanswered(g, out["course:502"].answers).length, 1);
    assert.equal(out["staff:9001"], undefined);
    assert.equal(ev.posts.length, 0);
  } finally { await engine.close(); }
  const form: EvalForm = { kind: "staff", id: "1", name: "A", done: false, remark: false, questions: [] };
  assert.deepEqual(readFill('{"items":[{"item":1,"answers":[],"remark":"x"}]}', [form]), { "staff:1": { answers: {} } });
  assert.match(fillPrompt([form], "").user, /\(nothing\)/);
});

test("doctors and TAs are listed once each with what they teach, rated by the AI as such, and sent like a course", async () => {
  let asked = "";
  const { engine, ev, pages } = await opened("ev-staff", {}, async (r) => { if (!/evaluations as a draft/.test(r.system)) return "{}"; asked = r.user; return '{"items":[{"item":1,"answers":[1]},{"item":2,"answers":[5],"remark":"Hard to follow."}]}'; });
  try {
    const course = (await engine.courses()).find((c) => c.active)!;
    const slot = (id: string, staff: string, group: string) => `<div class="slot" data-course-id="20" data-staff-id="${id}"><dl><dt>Group</dt><dd>${group}</dd><dt>Location</dt><dd>X1</dd><dt>Staff</dt><dd>${staff}</dd></dl></div>`;
    pages[STAFF_URL] = (r) => r.method === "POST" ? `<table id="ContentPlaceHolderright_ContentPlaceHoldercontent_schedule"><tr><th></th><th>1st</th></tr><tr><th>Sunday</th><td>${slot("1", "Galal Example", "L1")}${slot("2", "Nader  Fekry", "T1")}</td></tr></table>` : `<form></form><script>var courses = [{ 'id': '20', 'value': '${course.code}: ${course.name}' }];</script>`;
    const staff = (await engine.evaluations()).items.filter((i) => i.kind === "staff");
    assert.deepEqual(staff.map((i) => [i.name, i.about]), [["Dr. Galal Example", `Lecturer, ${course.name}`], ["Nader Fekry", `TA, ${course.name}`]]);
    const out = await engine.fillEvaluations(staff.map((i) => "staff:" + i.id), "the TA was hard to follow");
    assert.ok(asked.includes(`2. Staff: Nader Fekry [TA, ${course.name}]`));
    for (const i of staff) {
      const f = await engine.evaluation("staff", i.id), fill = out["staff:" + i.id];
      assert.deepEqual(f.questions.map((q) => [q.kind, q.text]), [["agree", "Explains clearly."]], "staff have no questions about the student");
      assert.equal(await engine.sendEvaluation("staff", i.id, fill.answers, fill.remark), "sent");
      assert.equal((await engine.evaluation("staff", i.id)).done, true);
    }
    assert.deepEqual(ev.posts.map((p) => [p.key, Object.entries(p.form).find(([k]) => k.endsWith("$grade"))![1]]), [["staff:9001", "1"], ["staff:9002", "5"]]);
    assert.equal(Object.entries(ev.posts[1].form).find(([k]) => k.endsWith("rmrk"))![1], "Hard to follow.");
  } finally { await engine.close(); }
  const p = (name: string, role: string, courseKey: string, yours: boolean) => ({ name, role, courseKey, yours });
  assert.equal(staffAbout("Dr. A B", [p("A B", "TA", "x", false), p("A B", "Lecturer", "y", true)], (k) => k), "Lecturer, y", "the student's own class comes first");
  assert.equal(staffAbout("A C", [p("A B", "TA", "x", true)], (k) => k), undefined);
});
