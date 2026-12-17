import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { clearGrades, gpaWithIfs, readExpected, readGpaBlock, standingOf } from "../core/guc/gpa.ts";
import { buildPlan, computePlan, changeItem, type GradePlan, type HubPlan } from "../core/guc/grade-plan.ts";
import { EMAIL_GUIDE, GUC_GUIDE } from "../core/guc/ai-tools.ts";
import { gpaMessages, plannerReply } from "../src/guc/planner-ask.ts";

const course = { courseKey: "45:70", code: "MATH 301", name: "Mathematics III" };
const base = buildPlan({ parts: [{ name: "Quizzes", weight: 20, count: 2 }, { name: "Midterm", weight: 30 }, { name: "Final exam", weight: 50 }] }, course, null, "clem");
const view = (plan: GradePlan): HubPlan => ({ ...course, plan, result: computePlan(plan) });
const set = (plan: GradePlan, item: string, whatIf: number) => changeItem(plan, "", item, { whatIf }, "clem") as GradePlan;
const courses = [{ key: "45:70", code: "MATH 301" }, { key: "64:70", code: "DE 303" }, { key: "398:70", code: "PHYSP 301" }];

test("following the planner goes by the work so far, never the highest possible", () => {
  const plan = set(set(base, "Quiz 1", 0.6), "Midterm", 0.8), s = standingOf({ grade: "planner", hours: 8 }, view(plan));
  // Quizzes stay at 60%, the midterm at 80%, the final like both weighted: 72%.
  assert.equal(s.grade!.total!.toFixed(1), "72.0"); assert.equal(s.grade!.letter, "C+");
  assert.ok(s.planner!.max > 80 && s.planner!.open);
  assert.equal(standingOf({ grade: "planner", hours: 8 }, view(base)).grade, undefined, "nothing to go by yet");
  assert.equal(standingOf({ grade: "planner" }, undefined).grade, undefined);
  assert.equal(standingOf({ grade: "planner" }, view(set(plan, "Final exam", 1))).grade!.total!.toFixed(1), "86.0", "every if set: exactly what they say");
});

test("a grade the person says wins over the planner and needs no plan", () => {
  assert.deepEqual(standingOf({ grade: "A-", hours: 4 }, undefined).grade, { letter: "A-", points: 1.3, from: "you" });
});

test("the GPA with ifs adds only courses with a grade and hours to what is on the transcript", () => {
  const past = [{ numeric: 2, hours: 10 }, { numeric: null, hours: 5 }], a = standingOf({ grade: "A", hours: 10 }, undefined);
  assert.deepEqual(gpaWithIfs(past, [a, standingOf({ grade: "F" }, undefined), standingOf({ hours: 4 }, undefined)]), { average: 1.5, hours: 20, courses: 1 });
  assert.equal(gpaWithIfs(past, [a], 3)!.average, 2, "the portal's own GPA is used when it prints one");
  assert.equal(gpaWithIfs([], [a])!.average, 1, "a first semester");
  assert.equal(gpaWithIfs(past, []), undefined);
});

test("Clem's block sets, follows, clears, and skips what isn't a course of this term", () => {
  const said = 'Math goes to a B+.\n\n```gpa\n{"courses":{"MATH301":{"grade":"b+","hours":8},"DE 303":{"grade":"planner"},"PHYSP 301":{"grade":82},"CSEN 999":{"grade":"A"}}}\n```';
  const one = readGpaBlock(said, courses, { "64:70": { hours: 4 } });
  assert.deepEqual(one, { expected: { "45:70": { grade: "B+", hours: 8 }, "64:70": { hours: 4, grade: "planner" }, "398:70": { grade: "B+" } }, changed: 3 });
  assert.equal(plannerReply(said), "Math goes to a B+.", "the block isn't shown");
  assert.deepEqual(readGpaBlock('```gpa\n{"courses":{"DE 303":{"grade":null},"MATH 301":{"grade":"Z"}}}\n```', courses, one.expected).expected, { ...one.expected, "64:70": { hours: 4 } });
  assert.equal(readGpaBlock("```gpa\nnot json\n```", courses, one.expected).changed, 0);
  assert.deepEqual(clearGrades(one.expected), { "45:70": { hours: 8 }, "64:70": { hours: 4 } });
  assert.deepEqual(readExpected(JSON.stringify(one.expected)), one.expected);
  assert.deepEqual(readExpected("broken"), {});
});

test("the box sends the page's numbers with the message", () => {
  const m = gpaMessages("sync from my grade planner", [], "GPA so far: 1.80");
  assert.equal(m.at(-1)!.content, "sync from my grade planner"); assert.match(m[1].content, /GPA so far: 1\.80/);
});

test("the email box is in every conversation's standing instructions, not behind a word", () => {
  assert.ok(GUC_GUIDE.includes(EMAIL_GUIDE));
  const app = readFileSync("src/App.tsx", "utf8").replace(/\r\n/g, "\n"), first = app.slice(app.indexOf("content: `You are Clem, an environment for thoughtful"));
  assert.match(first.slice(0, 2500), /\$\{desktop&&gucConnected\?EMAIL_GUIDE/);
});
