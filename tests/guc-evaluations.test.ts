// The portal's evaluations (core/guc/evaluate.ts, desktop/engine/evaluate.ts) and the transcript they hold closed: the
// grades read before stay, years lost come back, and nothing is sent twice or counted before GUC says so.
import assert from "node:assert/strict";
import test from "node:test";
import { cumulativeGpa, gpaWithIfs, standingOf } from "../core/guc/gpa.ts";
import { fillPrompt, fillRating, readFill, unanswered, type EvalForm } from "../core/guc/evaluate.ts";
import { evaluationsNeeded, urls } from "../core/guc/parse.ts";
import { Engine } from "../desktop/engine/index.ts";
import { callPath } from "../desktop/engine/vps/rpc.ts";
import { VpsManager } from "../desktop/engine/vps/manager.ts";
import { fakeEvaluations, fakeGuc, fixture, host, noWait, site, type FakePage } from "./guc-fake.ts";

const FIXED = () => Date.parse("2026-12-23T10:00:00Z");
const news = async (e: Engine) => (await e.db.query("select 1 from guc_events where kind = 'new_grade'")).length;
/** An engine whose transcript was read while open; `close()` puts the evaluations in front of it. */
async function opened(owner: string, o: Parameters<typeof fakeEvaluations>[0] = {}, complete?: (r: { system: string; user: string }) => Promise<string>, username = "student.name") {
  const ev = fakeEvaluations(o), gate = { closed: false };
  const transcript: FakePage = (r) => (gate.closed ? (ev.pages[urls.transcript] as (r: any) => string)(r) : fixture("transcript"));
  const guc = fakeGuc({ ...site(), ...ev.pages, [urls.transcript]: transcript });
  const engine = await Engine.open(owner, { ...host(), ...(complete ? { complete } : {}) }, { http: guc.http, sleep: noWait, memory: true, jobs: false, clock: FIXED });
  await engine.connect(username, "secret");
  for (let i = 0; i < 4; i++) await engine.sync();
  return { engine, ev, guc, gate };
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
    assert.deepEqual(list, { items: [{ kind: "course", id: "501", name: "Mathematics III" }, { kind: "course", id: "502", name: "Electrical Circuits I" }, { kind: "staff", id: "9001", name: "Dr. Mona Said" }], missed: [] });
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
    assert.equal(presses() - before, 3, "opened, posted once, asked again");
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
    assert.match(asked.user, /3\. Staff: Dr\. Mona Said \(questions B\)/);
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
