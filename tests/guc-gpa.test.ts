import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { clearGrades, cumulativeGpa, gpaHours, gpaText, gpaWithIfs, semesterGpa, semesterText, readExpected, readGpaBlock, standingOf } from "../core/guc/gpa.ts";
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
  const past = [{ name: "Maths", numeric: 2, hours: 10 }, { name: "Physics", numeric: null, hours: 5 }], a = standingOf({ grade: "A", hours: 10 }, undefined);
  assert.deepEqual(gpaWithIfs(past, [a, standingOf({ grade: "F" }, undefined), standingOf({ hours: 4 }, undefined)]), { average: 1.5, hours: 20, courses: 1 });
  assert.equal(gpaWithIfs(past, [a], 3)!.average, 2, "the portal's own GPA stands for the past when the rows don't give it");
  assert.equal(gpaWithIfs([], [a])!.average, 1, "a first semester");
  assert.equal(gpaWithIfs([], [a], 2.08), undefined, "the portal has a GPA but its courses aren't read: this term alone is not the cumulative one");
  assert.equal(gpaWithIfs(past, []), undefined);
});

const row = (name: string, semester: string, hours: number, numeric: number, letter = "") => ({ name, semester, hours, numeric, letter });
test("a GPA is worked out the way GUC does: half hours for English, 2n for German level n, two decimals", () => {
  assert.deepEqual([gpaHours({ name: "English for Academic Purposes (A1)", hours: 4 }), gpaHours({ name: "Scientific Methods (A1)", hours: 2 }), gpaHours({ name: "Basic German 1", hours: 4 }), gpaHours({ name: "Basic German III", hours: null }), gpaHours({ name: "Maths", hours: 8 }), gpaHours({ name: "Maths", hours: null })], [2, 1, 2, 6, 8, null]);
  const winter = [row("Maths", "Winter 2025", 8, 1), row("English for Academic Purposes (A1)", "Winter 2025", 4, 3), row("Basic German 1", "Winter 2025", 4, 2)];
  const s = semesterGpa(winter)!;
  assert.equal(s.hours, 12); assert.equal(s.average, 1.5);
  // A semester's GPA is cut, the cumulative one rounded.
  assert.deepEqual([1.5078, 2.3, 0.7, 1.13].map(semesterText), ["1.50", "2.30", "0.70", "1.13"]);
  assert.deepEqual([1.5078, 2.3, 0.7, 1.504].map(gpaText), ["1.51", "2.30", "0.70", "1.50"]);
});

test("the cumulative GPA: the latest German, an F replaced once passed, same name with other hours kept, FX left out", () => {
  const rows = [row("Basic German 1", "Winter 2025", 4, 3), row("Maths", "Winter 2025", 8, 5, "F"), row("Chemistry", "Winter 2025", 4, 2), row("Physics", "Winter 2025", 5, 5, "FX"),
    row("Basic German 2", "Spring 2026", 4, 1), row("Maths", "Summer 2026 Round 1", 8, 3), row("Chemistry", "Summer 2026 Round 1", 2, 1)];
  const a = cumulativeGpa(rows)!;
  assert.equal(a.hours, 4 + 4 + 8 + 2); assert.ok(Math.abs(a.average - (4 + 8 + 24 + 2) / 18) < 1e-9); assert.equal(a.exact, true);
  // The portal's number decides when it fits counting every German level.
  const every = (4 + 8 + 24 + 2 + 6) / 20, b = cumulativeGpa(rows, every)!;
  assert.equal(b.hours, 20); assert.equal(b.exact, true);
  assert.equal(cumulativeGpa(rows, 4)!.exact, false);
  // German 3 expected: it counts 6 hours without being told, and replaces German 2.
  const g = gpaWithIfs(rows, [{ ...standingOf({ grade: "A" }, undefined), name: "Basic German 3" }])!;
  assert.equal(g.hours, 14 + 6); assert.ok(Math.abs(g.average - (8 + 24 + 2 + 6) / 20) < 1e-9);
  // An F that is only an if replaces nothing but itself counts.
  assert.equal(gpaWithIfs(rows, [{ ...standingOf({ grade: "F", hours: 6 }, undefined), name: "Circuits" }])!.hours, 24);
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

test("only the main thread is instructed and equipped to draft GUC email", () => {
  assert.ok(GUC_GUIDE.includes(EMAIL_GUIDE));
  const app = readFileSync("src/App.tsx", "utf8").replace(/\r\n/g, "\n"), first = app.slice(app.indexOf("content: `You are Clem, an environment for thoughtful"));
  assert.match(first.slice(0, 2500), /\$\{desktop&&gucConnected\?\(chat.kind==="main"\?EMAIL_GUIDE/);
  assert.match(app, /email:desktop&&chat.kind==="main"\?key=>/);
  assert.doesNotMatch(readFileSync("src/guc/Compose.tsx", "utf8"), /gucMailDraft|Write it for me/);
});
