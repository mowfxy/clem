// The Grade planner box's notes (src/guc/planner-changes.ts): what a turn changed, one note per part, each one undone on
// its own; and the reset pop-up's what-ifs by part.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPlan, changeItem, computePlan, type GradePlan, type HubPlan } from "../core/guc/grade-plan.ts";
import { clearEdits, noteLine, stillTrue, turnChanges, undoEdits, whatIfNotes } from "../src/guc/planner-changes.ts";
import { requestSchema } from "../desktop/contracts.ts";

const course = { courseKey: "1201:64", code: "ELCT 301", name: "Circuits" };
const base = buildPlan({ parts: [
  { name: "Quizzes", weight: 10, count: 3 },
  { name: "Assignments", weight: 10, count: 3 },
  { name: "Labs", weight: 15, items: [{ name: "Lab 8", outOf: 15 }, { name: "Lab 9", outOf: 15 }] },
  { name: "Final exam", weight: 65 },
] }, course, null, "clem", "2026-12-05T00:00:00Z");
const edit = (p: GradePlan, item: string, change: Parameters<typeof changeItem>[3]) => { const n = changeItem(p, "", item, change, "clem"); if ("error" in n) throw Error(n.error); return n; };
const view = (plan: GradePlan): HubPlan => ({ ...course, plan, result: computePlan(plan) });

test("a turn across parts gives one note per part, items sharing a mark, no grades", () => {
  let after = edit(base, "Quiz 2", { status: "missed" });
  after = edit(after, "Quiz 3", { whatIf: 1 });
  for (const i of ["Assignment 2", "Assignment 3", "Lab 8", "Lab 9", "Final exam"]) after = edit(after, i, { whatIf: 1 });
  const notes = turnChanges(base, view(after));
  assert.deepEqual(notes.map((n) => n.name), ["Quizzes", "Assignments", "Labs", "Final exam"]);
  assert.deepEqual(noteLine(notes[0]), [{ names: "Quiz 2", mark: "missed" }, { names: "Quiz 3", mark: "if 100%" }]);
  assert.deepEqual(noteLine(notes[1]), [{ names: "Assignment 2, Assignment 3", mark: "if 100%" }]);
  assert.deepEqual(noteLine(notes[2]), [{ names: "Lab 8, Lab 9", mark: "if 15 / 15" }]);
  assert.deepEqual(noteLine(notes[3]), [{ names: "", mark: "if 100%" }], "a one-assessment part is named once");
});

test("undoing one note puts only its items back as they were", () => {
  let before = edit(base, "Quiz 1", { score: 7, outOf: 10 });
  let after = edit(before, "Quiz 1", { whatIf: 1 });
  after = edit(after, "Quiz 2", { status: "missed" });
  after = edit(after, "Assignment 1", { whatIf: 0.5 });
  const [quizzes, assignments] = turnChanges(before, view(after));
  let undone = after;
  for (const e of undoEdits(quizzes)) undone = edit(undone, e.item, e.change);
  const items = undone.parts.flatMap((p) => p.items);
  assert.deepEqual(items.find((i) => i.name === "Quiz 1"), before.parts[0].items[0], "the guess is back, the what-if gone");
  assert.equal(items.find((i) => i.name === "Quiz 2")!.status, undefined);
  assert.equal(items.find((i) => i.name === "Assignment 1")!.whatIf, 0.5, "the other part is untouched");
  assert.deepEqual(stillTrue([quizzes, assignments], undone).map((n) => n.name), ["Assignments"], "the undone note goes, the other stays");
  before = undone;
});

test("the reset pop-up lists what-ifs by part and clears one part on its own", () => {
  let p = edit(base, "Quiz 1", { score: 7, outOf: 10 });
  for (const i of ["Quiz 3", "Lab 8"]) p = edit(p, i, { whatIf: 1 });
  const rows = whatIfNotes(view(p));
  assert.deepEqual(rows.map((n) => n.name), ["Quizzes", "Labs"], "a guess isn't a what-if");
  for (const e of clearEdits(rows[0])) p = edit(p, e.item, e.change);
  assert.deepEqual(whatIfNotes(view(p)).map((n) => n.name), ["Labs"]);
  assert.equal(p.parts[0].items[0].score, 7, "guesses stay");
});

test("a plan set up in the turn gives no notes (the answer shows instead)", () => {
  assert.deepEqual(turnChanges(null, view(base)), []);
  assert.deepEqual(turnChanges(base, view(base)), []);
});

test("the box's take-backs pass the request check", () => {
  assert.ok(requestSchema.safeParse({ action: "gucEditGradeItems", courseId: "1201:64", edits: [{ part: "quizzes", item: "quiz-3", change: { whatIf: null, status: null } }] }).success);
  assert.ok(!requestSchema.safeParse({ action: "gucEditGradeItems", courseId: "1201:64", edits: [{ part: "quizzes", item: "quiz-3", change: { note: "x" } }] }).success);
});
