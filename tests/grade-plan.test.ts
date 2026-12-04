// The grade planner (core/guc/grade-plan.ts), its engine storage (migration 037) and the AI's guc.planner.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPlan, changeItem, computePlan, letterOf, readMark, sameAssessment, type GradePlan } from "../core/guc/grade-plan.ts";
import { Engine } from "../desktop/engine/index.ts";
import { runGucTool } from "../desktop/engine/ai-tools.ts";
import { fakeGuc, host, noWait, site } from "./guc-fake.ts";

const COURSE = { courseKey: "1201:64", code: "CSEN 701", name: "Embedded Systems" };
const plan = (parts: Parameters<typeof buildPlan>[0]["parts"]) => buildPlan({ parts }, COURSE, null, "clem", "2026-11-01T00:00:00Z");

test("GUC's letters and marks as the portal writes them", () => {
  assert.equal(letterOf(94).letter, "A+");
  assert.equal(letterOf(93.9).letter, "A", "93.9 is an A: bands are not rounded up");
  assert.equal(letterOf(86).letter, "A-");
  assert.equal(letterOf(64.9).letter, "C-");
  assert.equal(letterOf(50).letter, "D");
  assert.equal(letterOf(49.9).letter, "F");
  assert.deepEqual(readMark("8 / 10"), { score: 8, outOf: 10 });
  assert.deepEqual(readMark("17/20"), { score: 17, outOf: 20 });
  assert.deepEqual(readMark("81.5"), { score: 81.5, outOf: 100 });
  assert.deepEqual(readMark("/ 10"), { outOf: 10 }, "not marked yet");
  assert.equal(readMark(""), null);
  assert.ok(sameAssessment("Quiz 1", "quiz #1"));
  assert.ok(!sameAssessment("Quiz 1", "Quiz 10"));
});

test("a plan from words: items named from a count, best-of kept, marks kept when the plan is described again", () => {
  const p = plan([{ name: "Quizzes", weight: 15, count: 3, best: 2 }, { name: "Midterm", weight: 25 }, { name: "Final exam", weight: 60 }]);
  assert.deepEqual(p.parts[0].items.map((i) => i.name), ["Quiz 1", "Quiz 2", "Quiz 3"]);
  assert.equal(p.parts[0].best, 2);
  assert.deepEqual(p.parts[1].items.map((i) => i.name), ["Midterm"]);
  const marked = changeItem(p, "quizzes", "Quiz 2", { status: "missed" }, "you") as GradePlan;
  const again = buildPlan({ parts: [{ name: "Quizzes", weight: 20, count: 3, best: 2 }, { name: "Midterm", weight: 20 }, { name: "Final exam", weight: 60 }] }, COURSE, marked, "clem");
  assert.equal(again.parts[0].items[1].status, "missed", "Quiz 2 stays missed");
  assert.equal(again.parts[0].weight, 20);
  assert.ok("error" in changeItem(p, "", "Quiz 9", { score: 1 }, "you"));
});

test("highest possible, secured, and what each letter needs; a missed quiz is a zero that best-of can drop", () => {
  let p = plan([{ name: "Quizzes", weight: 20, count: 3, best: 2 }, { name: "Midterm", weight: 30 }, { name: "Final exam", weight: 50 }]);
  p = changeItem(p, "", "Quiz 1", { score: 8, outOf: 10 }, "you") as GradePlan;
  p = changeItem(p, "", "Midterm", { score: 15, outOf: 20 }, "you") as GradePlan;
  let r = computePlan(p);
  assert.equal(Math.round(r.max * 10) / 10, 20 + 30 * 0.75 + 50, "Quiz 2 and 3 at full marks are the best two");
  assert.equal(Math.round(r.secured * 10) / 10, 20 * 0.4 + 22.5, "open work at zero: best 2 of (0.8, 0, 0)");
  assert.equal(r.open.length, 3);
  // Quiz 2 missed: best 2 of (0.8, 0, Quiz 3) — the zero is dropped when Quiz 3 is sat.
  p = changeItem(p, "", "Quiz 2", { status: "missed" }, "you") as GradePlan;
  r = computePlan(p);
  assert.equal(Math.round(r.max * 10) / 10, 90.5, "best 2 of (Quiz 1 0.8, Quiz 3 full): the missed zero is dropped");
  // Planned 10/10 on Quiz 3: only the final is left to solve for.
  p = changeItem(p, "", "Quiz 3", { whatIf: 1 }, "you") as GradePlan;
  r = computePlan(p);
  assert.deepEqual(r.open.map((o) => o.item), ["Final exam"]);
  const a = r.needs.find((n) => n.letter === "A")!;
  // 18 + 22.5 + 50x ≥ 90 → x ≥ 0.99
  assert.ok(typeof a.need === "number" && Math.abs(a.need - 0.99) < 0.002, String(a.need));
  assert.equal(r.needs.find((n) => n.letter === "A+")!.need, "out of reach");
  assert.equal(r.needs.find((n) => n.letter === "C")!.need === "secured" ? "secured" : "needs", "needs");
  assert.equal(r.needs.find((n) => n.letter === "D")!.need !== "out of reach", true);
});

test("excused: left out of its part; a part with nothing left gives its weight to the rest", () => {
  let p = plan([{ name: "Quizzes", weight: 20, count: 2 }, { name: "Final exam", weight: 80 }]);
  p = changeItem(p, "", "Quiz 1", { score: 5, outOf: 10 }, "you") as GradePlan;
  p = changeItem(p, "", "Quiz 2", { status: "excused" }, "you") as GradePlan;
  p = changeItem(p, "", "Final exam", { score: 100, outOf: 100 }, "you") as GradePlan;
  let r = computePlan(p);
  assert.equal(r.final, 20 * 0.5 + 80, "Quiz 1 carries the whole part");
  p = changeItem(p, "", "Quiz 1", { status: "excused" }, "you") as GradePlan;
  r = computePlan(p);
  assert.equal(r.final, 100, "no quiz counts: the final is the whole grade");
});

test("portal marks fill items by name, parts added up; a typed mark wins", () => {
  const p = plan([{ name: "Quizzes", weight: 10, count: 2 }, { name: "Assignments", weight: 10, items: [{ name: "Assignment 1" }] }, { name: "Midterm", weight: 30 }, { name: "Final exam", weight: 50 }]);
  const work = { id: "w", course: "CSEN 701", code: "CSEN 701", entries: [{ name: "Quiz 1", elements: [{ name: "Quiz 1", grade: "8 / 10", professor: "" }] }, { name: "Assignment 1", elements: [{ name: "Part A", grade: "4 / 5", professor: "" }, { name: "Part B", grade: "5 / 5", professor: "" }] }, { name: "Quiz 2", elements: [{ name: "Quiz 2", grade: "/ 10", professor: "" }] }] };
  const midterm = { id: "m", course: "CSEN 701", code: "CSEN 701", grade: "17/20" };
  const r = computePlan(p, { work, midterm });
  const items = r.parts.flatMap((x) => x.items);
  assert.deepEqual(items.map((i) => [i.name, i.state, i.score, i.outOf]), [["Quiz 1", "graded", 8, 10], ["Quiz 2", "pending", undefined, 10], ["Assignment 1", "graded", 9, 10], ["Midterm", "graded", 17, 20], ["Final exam", "pending", undefined, undefined]]);
  assert.deepEqual(r.unlinked, [], "every portal mark has its item");
  const extra = { ...work, entries: [...work.entries, { name: "Bonus sheet", elements: [{ name: "Bonus sheet", grade: "3 / 5", professor: "" }] }] };
  assert.deepEqual(computePlan(p, { work: extra, midterm }).unlinked, ["Bonus sheet (3 / 5)"], "a portal mark no item reads is listed for Clem");
  const typed = changeItem(p, "", "Quiz 1", { score: 10, outOf: 10 }, "you") as GradePlan;
  assert.equal(computePlan(typed, { work }).parts[0].items[0].score, 10);
});

test("guc.planner: set up from words, mark a quiz missed, what-if without saving; the window's edits share the store", async () => {
  const dir = await mkdtemp(join(tmpdir(), "clem-plan-")), owner = "owner-plan";
  const guc = fakeGuc(site());
  const engine = await Engine.open(owner, host({ files: join(dir, "Files"), temp: join(dir, "temp"), reader: true }), { http: guc.http, sleep: noWait, memory: true, jobs: false });
  try {
    await engine.connect("student.name", "secret");
    await engine.link("subj-emb", "1201:64");
    await (engine as any).light;
    const run = (r: Record<string, unknown>) => runGucTool({ engine, owner, subjects: [{ id: "subj-emb", name: "Embedded" }], now: Date.parse("2026-11-08T08:00:00Z") }, r);
    const none = await run({ action: "guc.planner", subject: "CSEN 701" }) as string;
    assert.match(none, /no grade plan yet/);
    const set = await run({ action: "guc.planner", subject: "CSEN 701", set: { parts: [{ name: "Quizzes", weight: 20, count: 3, best: 2 }, { name: "Midterm", weight: 30 }, { name: "Final exam", weight: 50 }], note: "best 2 of 3 quizzes" } }) as string;
    assert.match(set, /Saved how CSEN 701 is graded/);
    assert.match(set, /Highest possible/);
    assert.match(set, /#\/app\/guc\/planner\/1201%3A64/);
    const missed = await run({ action: "guc_grade_plan", subject: "CSEN 701", item: "Quiz 2", status: "missed" }) as string;
    assert.match(missed, /Quiz 2 missed/);
    const what = await run({ action: "guc.planner", subject: "CSEN 701", suppose: { "Quiz 3": "10/10" } }) as string;
    assert.match(what, /Supposing Quiz 3 = 10\/10 \(not saved\)/);
    assert.match(what, /Quiz 3 what-if 100%/);
    const after = (await engine.gradePlans("1201:64"))[0];
    assert.equal(after.plan!.parts[0].items[2].whatIf, undefined, "a supposition is not saved");
    // The planner's own edit, as the window sends it.
    const v = await engine.editGradeItem("1201:64", "quizzes", "quiz-3", { whatIf: 0.5 });
    assert.equal(v.plan!.parts[0].items[2].whatIf, 0.5);
    assert.equal((await engine.gradePlans()).length >= 1, true, "this term's courses");
    const bad = await run({ action: "guc.planner", subject: "CSEN 701", item: "Quiz 7", status: "missed" }) as { error: string };
    assert.match(bad.error, /No "Quiz 7"/);
    // Everything in the planner is the AI's too: a typed mark (full marks known), cleared again; every what-if cleared.
    await engine.editGradeItem("1201:64", "quizzes", "quiz-1", { score: 8, outOf: 10, status: "graded" });
    assert.match(await run({ action: "guc.planner", subject: "CSEN 701", item: "Quiz 1", score: 9 }) as string, /Quiz 1 9\/10/);
    assert.match(await run({ action: "guc.planner", subject: "CSEN 701", item: "Quiz 1", score: null }) as string, /Quiz 1 8\/10 \(portal\)/, "the portal mark is back");
    assert.match(await run({ action: "guc.planner", subject: "CSEN 701", clearWhatIfs: true }) as string, /Cleared 1 what-if/);
    // Plans follow the engine to the VPS worker and back.
    const raw = await engine.rawGradePlans();
    assert.equal(raw.length, 1);
    await engine.saveGradePlan("1201:64", null);
    assert.equal((await engine.gradePlans("1201:64"))[0].plan, null);
    await engine.putGradePlans(raw);
    assert.equal((await engine.gradePlans("1201:64"))[0].plan!.parts.length, 3);
    // The newer copy wins: an older one coming back doesn't undo an edit.
    await engine.editGradeItem("1201:64", "quizzes", "quiz-3", { whatIf: 0.7 });
    assert.equal(await engine.putGradePlans(raw.map((p) => ({ ...p, updatedAt: "2020-01-01T00:00:00Z" }))), 0);
    assert.equal((await engine.gradePlans("1201:64"))[0].plan!.parts[0].items[2].whatIf, 0.7);
  } finally { await engine.close(); await rm(dir, { recursive: true, force: true }); }
});
