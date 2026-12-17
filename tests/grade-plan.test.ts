// The grade planner (core/guc/grade-plan.ts), its engine storage (migration 037) and the AI's guc.planner.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPlan, changeItem, computePlan, letterOf, planText, readMark, sameAssessment, upToDate, upToDatePlans, type GradePlan, type HubPlan } from "../core/guc/grade-plan.ts";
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

/** Marks as the portal posts them for CSEN 701: coursework by name, and the midterm. */
const posted = (marks: Record<string, string>, midterm?: string) => ({
  work: { id: "w", course: "CSEN 701", code: "CSEN 701", entries: Object.entries(marks).map(([name, grade]) => ({ name, elements: [{ name, grade, professor: "" }] })) },
  ...(midterm ? { midterm: { id: "m", course: "CSEN 701", code: "CSEN 701", grade: midterm } } : {}),
});
const near = (a: number, b: number, d = 0.01) => assert.ok(Math.abs(a - b) < d, `${a} ≉ ${b}`);

test("highest possible, secured, and what each letter needs; a missed quiz is a zero that best-of can drop", () => {
  let p = plan([{ name: "Quizzes", weight: 20, count: 3, best: 2 }, { name: "Midterm", weight: 30 }, { name: "Final exam", weight: 50 }]);
  const portal = posted({ "Quiz 1": "8 / 10" }, "15 / 20");
  let r = computePlan(p, portal);
  near(r.max, 20 + 30 * 0.75 + 50);
  near(r.secured, 20 * 0.4 + 22.5);
  assert.equal(r.open.length, 3);
  assert.equal(r.withIfs, undefined, "no ifs yet");
  p = changeItem(p, "", "Quiz 2", { status: "missed" }, "you") as GradePlan;
  r = computePlan(p, portal);
  near(r.max, 90.5);
  // What if 10/10 on Quiz 3: only the final is left to solve for, and the true ceiling doesn't move.
  p = changeItem(p, "", "Quiz 3", { whatIf: 1 }, "you") as GradePlan;
  r = computePlan(p, portal);
  assert.deepEqual(r.open.map((o) => o.item), ["Final exam"]);
  near(r.max, 90.5);
  near(r.withIfs!.max, 90.5);
  assert.equal(r.withIfs!.whatIfs, 1);
  const a = r.needs.find((n) => n.letter === "A")!;
  // 18 + 22.5 + 50x ≥ 90 → x ≥ 0.99
  assert.ok(typeof a.need === "number" && Math.abs(a.need - 0.99) < 0.002, String(a.need));
  assert.equal(r.needs.find((n) => n.letter === "A+")!.need, "out of reach");
  assert.notEqual(r.needs.find((n) => n.letter === "C")!.need, "secured");
});

test("only the portal locks a mark in: a typed mark is a guess (an if) until the portal posts the real one", () => {
  let p = plan([{ name: "Quizzes", weight: 20, count: 2 }, { name: "Final exam", weight: 80 }]);
  p = changeItem(p, "", "Quiz 1", { score: 2, outOf: 10 }, "you") as GradePlan;
  let r = computePlan(p, posted({}));
  const q1 = r.parts[0].items[0];
  assert.equal(q1.state, "pending", "a guess is not a mark");
  assert.equal(q1.source, "typed");
  near(r.secured, 0, 1e-9);
  near(r.max, 100, 1e-9);
  near(r.withIfs!.max, 10 * 0.2 + 10 + 80);
  assert.equal(r.withIfs!.guesses, 1);
  assert.deepEqual(r.open.map((o) => o.item), ["Quiz 2", "Final exam"], "the guess is held, the rest is solved for");
  // The portal posts 9/10: that is the mark, whatever was guessed.
  r = computePlan(p, posted({ "Quiz 1": "9 / 10" }));
  assert.equal(r.parts[0].items[0].state, "graded");
  assert.equal(r.parts[0].items[0].score, 9);
  near(r.secured, 10 * 0.9);
  assert.equal(r.withIfs, undefined);
  // Every mark posted: the final total.
  assert.equal(computePlan(p, posted({ "Quiz 1": "9 / 10", "Quiz 2": "10 / 10", "Final exam": "50 / 100" })).final, 10 * 0.9 + 10 + 40);
});

test("a posted mark wins over what was said before it: a what-if, a quiz thought missed; a bonus adds points, not full marks", () => {
  let p = plan([{ name: "Quizzes", weight: 40, count: 2 }, { name: "Final exam", weight: 60 }]);
  p = changeItem(p, "", "Quiz 1", { whatIf: 1 }, "you") as GradePlan;
  p = changeItem(p, "", "Quiz 2", { status: "missed" }, "you") as GradePlan;
  let r = computePlan(p, posted({ "Quiz 1": "4 / 10", "Quiz 2": "7 / 10" }));
  near(r.secured, 22, 1e-9);
  assert.equal(r.withIfs, undefined, "no if is left");
  assert.equal(r.parts[0].items[0].whatIf, undefined);
  near(computePlan(p, posted({ "Quiz 1": "4 / 10", "Quiz 2": "7 / 10" }), true).withIfs!.min, 34, 1e-9);
  assert.equal(computePlan(p, posted({})).parts[0].items[1].state, "missed", "still missed while nothing is posted");
  p = plan([{ name: "Discussion", weight: 100 }]);
  const work = { ...posted({ Discussion: "66 / 70" }) };
  work.work!.entries[0].elements.push({ name: "bonus", grade: "2 / 3.5", professor: "" });
  r = computePlan(p, work);
  near(r.final!, (68 / 70) * 100, 1e-6);
});

test("best 4 of 6 with five full marks: the sixth can't count, and needs are only on what can", () => {
  // MATH 301 as the person has it: quizzes best 2 of 3 (9/10, 11/15, missed), assignments best 4 of 6 (five 2/2),
  // midterm 51.4/100, final 45%.
  let p = plan([{ name: "Quizzes", weight: 10, count: 3, best: 2 }, { name: "Assignments", weight: 10, count: 6, best: 4 }, { name: "Midterm", weight: 35 }, { name: "Final exam", weight: 45 }]);
  p = changeItem(p, "", "Quiz 3", { status: "missed" }, "you") as GradePlan;
  const portal = posted({ "Quiz 1": "9 / 10", "Quiz 2": "11 / 15", "Assignment 1": "2 / 2", "Assignment 2": "2 / 2", "Assignment 3": "2 / 2", "Assignment 4": "2 / 2", "Assignment 5": "2 / 2", "Final exam": "/ 100" }, "51.4 / 100");
  const r = computePlan(p, portal);
  const sixth = r.parts[1].items[5];
  assert.equal(sixth.counts, false);
  assert.deepEqual(r.open.map((o) => o.item), ["Final exam"], "Assignment 6 needs nothing");
  assert.deepEqual(r.ignored.map((o) => o.item), ["Assignment 6"]);
  near(r.secured, 10 * ((0.9 + 11 / 15) / 2) + 10 + 35 * 0.514);
  const b = r.needs.find((n) => n.letter === "B")!;
  // 36.157 + 45x ≥ 78 → x ≥ 0.92985: shown 93%, never 92.9.
  assert.equal(b.need, 0.93);
  assert.ok(computePlan(p, portal).needs.every((n) => typeof n.need !== "number" || computeAt(p, portal, n.need) >= n.min - 1e-9), "getting what is shown always reaches the letter");
  // With two 1/2s among the five, the sixth can count again (only three full marks for best 4).
  const lower = computePlan(p, { ...portal, work: { ...portal.work, entries: portal.work.entries.map((e) => /Assignment [45]/.test(e.name) ? { ...e, elements: [{ ...e.elements[0], grade: "1 / 2" }] } : e) } });
  assert.equal(lower.parts[1].items[5].counts, true);
});
/** The total with the final at share x (what-if): checks a shown need really reaches its letter. */
function computeAt(p: GradePlan, portal: Parameters<typeof computePlan>[1], x: number) {
  return computePlan(changeItem(p, "", "Final exam", { whatIf: x }, "you") as GradePlan, portal).withIfs!.max;
}

test("while Clem updates on the VPS, an older worker's answer is redrawn with this version's numbers", () => {
  // The MATH 301 plan from above, as a 0.3.63 worker sent it: no `ignored`, no `withIfs`, no `counts` on items.
  let p = plan([{ name: "Quizzes", weight: 10, count: 3, best: 2 }, { name: "Assignments", weight: 10, count: 6, best: 4 }, { name: "Midterm", weight: 35 }, { name: "Final exam", weight: 45 }]);
  p = changeItem(p, "", "Quiz 3", { status: "missed" }, "you") as GradePlan;
  p = changeItem(p, "", "Final exam", { whatIf: 0.8 }, "you") as GradePlan;
  const portal = posted({ "Quiz 1": "9 / 10", "Quiz 2": "11 / 15", "Assignment 1": "2 / 2", "Assignment 2": "2 / 2", "Assignment 3": "2 / 2", "Assignment 4": "2 / 2", "Assignment 5": "2 / 2", "Final exam": "/ 100" }, "51.4 / 100");
  const now = computePlan(p, portal);
  const { ignored: _i, withIfs: _w, ...old } = now;
  const oldView = { ...COURSE, plan: p, result: { ...old, parts: old.parts.map((x) => ({ ...x, items: x.items.map(({ counts: _c, ...i }) => i) })) } } as unknown as HubPlan;
  assert.throws(() => (oldView.result as any).ignored.length, TypeError, "what crashed the planner");
  const fixed = upToDate(oldView).result!;
  assert.deepEqual(fixed, now, "the same numbers as this version works out from the portal");
  assert.deepEqual(upToDate({ ...COURSE, plan: p, result: now }).result, now, "a current answer is unchanged");
  // Too broken to redraw: worked out from the plan alone, or nothing; never a crash.
  assert.equal(upToDate({ ...COURSE, plan: null, result: { parts: "?" } as any }).result, null);
  assert.equal(upToDate({ ...COURSE, plan: p, result: { parts: [{ weight: 10 }] } as any }).result!.parts.length, 4);
  assert.deepEqual(upToDatePlans(null), []);
  assert.deepEqual(upToDatePlans({ error: "No such method: gradePlans" }), [], "an old worker's refusal is no list");
  assert.deepEqual(upToDatePlans([null, { courseKey: "x", code: "X", name: "X", plan: null, result: null }]).map((v) => v.courseKey), ["x"]);
});

test("excused: left out of its part; a part with nothing left gives its weight to the rest", () => {
  let p = plan([{ name: "Quizzes", weight: 20, count: 2 }, { name: "Final exam", weight: 80 }]);
  p = changeItem(p, "", "Quiz 2", { status: "excused" }, "you") as GradePlan;
  const portal = posted({ "Quiz 1": "5 / 10", "Final exam": "100 / 100" });
  let r = computePlan(p, portal);
  assert.equal(r.final, 20 * 0.5 + 80, "Quiz 1 carries the whole part");
  p = changeItem(p, "", "Quiz 1", { status: "excused" }, "you") as GradePlan;
  r = computePlan(p, portal);
  assert.equal(r.final, 100, "no quiz counts: the final is the whole grade");
});

test("portal marks fill items by name, parts added up; a typed mark never overrides the portal", () => {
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
  assert.equal(computePlan(typed, { work }).parts[0].items[0].score, 8, "the portal's mark stands");
  // A guess on an unposted quiz takes the portal's full marks.
  const guess = computePlan(changeItem(p, "", "Quiz 2", { score: 6 }, "you") as GradePlan, { work }).parts[0].items[1];
  assert.deepEqual([guess.state, guess.score, guess.outOf, guess.source], ["pending", 6, 10, "typed"]);
});

test("guc.planner: set up from words, mark a quiz missed, what-if without saving; the window's edits share the store", async () => {
  const dir = await mkdtemp(join(tmpdir(), "clem-plan-")), owner = "owner-plan";
  const guc = fakeGuc(site());
  const engine = await Engine.open(owner, host({ files: join(dir, "Files"), temp: join(dir, "temp") }), { http: guc.http, sleep: noWait, memory: true, jobs: false });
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
    assert.match(set, /#\/app\/guc\/grades\/1201%3A64/);
    const missed = await run({ action: "guc_grade_plan", subject: "CSEN 701", item: "Quiz 2", status: "missed" }) as string;
    assert.match(missed, /Quiz 2 missed/);
    const what = await run({ action: "guc.planner", subject: "CSEN 701", suppose: { "Quiz 3": "10/10" } }) as string;
    assert.match(what, /Supposing Quiz 3 = 10\/10 \(not saved\)/);
    assert.match(what, /Quiz 3 open · what-if 100%/);
    const after = (await engine.gradePlans("1201:64"))[0];
    assert.equal(after.plan!.parts[0].items[2].whatIf, undefined, "a supposition is not saved");
    // The planner's own edit, as the window sends it.
    const v = await engine.editGradeItem("1201:64", "quizzes", "quiz-3", { whatIf: 0.5 });
    assert.equal(v.plan!.parts[0].items[2].whatIf, 0.5);
    assert.equal((await engine.gradePlans()).length >= 1, true, "this term's courses");
    const bad = await run({ action: "guc.planner", subject: "CSEN 701", item: "Quiz 7", status: "missed" }) as { error: string };
    assert.match(bad.error, /No "Quiz 7"/);
    // "I think I got 9/10" on a posted quiz: the portal's mark stands.
    assert.match(await run({ action: "guc.planner", subject: "CSEN 701", item: "Quiz 1", score: 9 }) as string, /Quiz 1 8\/10 \(portal\)/);
    // A guess on open work is an if; a what-if on another item; the reset clears the what-if and keeps the guess.
    await engine.saveGradePlan("1201:64", { parts: [{ name: "Quizzes", weight: 20, count: 4, best: 2 }, { name: "Midterm", weight: 30 }, { name: "Final exam", weight: 50 }] }, "clem");
    assert.match(await run({ action: "guc.planner", subject: "CSEN 701", item: "Quiz 4", score: 2, outOf: 10 }) as string, /Quiz 4 guess 2\/10/);
    await run({ action: "guc.planner", subject: "CSEN 701", item: "Final exam", whatIf: 100 });
    const cleared = await run({ action: "guc.planner", subject: "CSEN 701", clearWhatIfs: true }) as string;
    assert.match(cleared, /Cleared 2 what-ifs/, "Quiz 3's earlier what-if and the final's");
    assert.match(cleared, /Quiz 4 guess 2\/10/, "the guess stays");
    assert.equal(await engine.clearWhatIfs("1201:64"), 0, "nothing left to clear");
    assert.match(await run({ action: "guc.planner", subject: "CSEN 701", item: "Quiz 4", score: null }) as string, /Quiz 4 open/);
    // Plans follow the engine to the VPS worker and back.
    const raw = await engine.rawGradePlans();
    assert.equal(raw.length, 1);
    await engine.saveGradePlan("1201:64", null);
    assert.equal((await engine.gradePlans("1201:64"))[0].plan, null);
    await engine.putGradePlans(raw);
    assert.equal((await engine.gradePlans("1201:64"))[0].plan!.parts.length, 3);
    assert.equal((await engine.gradePlans("1201:64"))[0].plan!.parts[0].items.length, 4);
    // The newer copy wins: an older one coming back doesn't undo an edit.
    await engine.editGradeItem("1201:64", "quizzes", "quiz-3", { whatIf: 0.7 });
    assert.equal(await engine.putGradePlans(raw.map((p) => ({ ...p, updatedAt: "2020-01-01T00:00:00Z" }))), 0);
    assert.equal((await engine.gradePlans("1201:64"))[0].plan!.parts[0].items[2].whatIf, 0.7);
  } finally { await engine.close(); await rm(dir, { recursive: true, force: true }); }
});

// The planner as the person saw it (MATH 301, 2026-12-05): best 2 of 3 quizzes with one missed, best 4 of 6 assignments
// with five full marks, the midterm posted, the final open. What the AI reads must carry the planner's own numbers, so
// it never averages a best-of part itself.
test("MATH 301 as shown: the AI's text has each part's best-of average, the ceiling, the floor and every need", () => {
  const C = { courseKey: "1301:12", code: "MATH 301", name: "Mathematics III" };
  const p = buildPlan({ parts: [
    { name: "Quizzes", weight: 10, best: 2, items: [{ name: "Quiz 1" }, { name: "Quiz 2" }, { name: "Quiz 3", status: "missed" }] },
    { name: "Assignments", weight: 10, best: 4, count: 6 },
    { name: "Midterm", weight: 35 }, { name: "Final exam", weight: 45 }] }, C, null, "clem", "2026-12-01T00:00:00Z");
  const el = (name: string, grade: string) => ({ name, elements: [{ name, grade, professor: "" }] });
  const work = { id: "w", course: "MATH 301", code: "MATH 301", entries: [el("Quiz 1", "9 / 10"), el("Quiz 2", "11 / 15"), ...[1, 2, 3, 4, 5].map((n) => el(`Assignment ${n}`, "2 / 2"))] };
  const r = computePlan(p, { work, midterm: { id: "m", course: "MATH 301", code: "MATH 301", grade: "51.4/100" } });
  assert.equal(Math.round(r.max * 10) / 10, 81.2);
  assert.equal(Math.round(r.secured * 10) / 10, 36.2);
  assert.deepEqual(r.ignored.map((i) => i.item), ["Assignment 6"]);
  assert.deepEqual(r.open.map((i) => i.item), ["Final exam"]);
  const need = Object.fromEntries(r.needs.map((n) => [n.letter, n.need]));
  assert.equal(need.B, 0.93);
  assert.equal(need["B+"], "out of reach");
  assert.equal(need["D+"], 0.419);
  const text = planText(p, r, "#/app/guc/planner/1301%3A12");
  assert.match(text, /Quizzes 10% \(best 2 of 3\), 81\.7% so far \(best 2 of what is marked\) = 8\.2 of its 10 points, final: Quiz 1 9\/10 \(portal\); Quiz 2 11\/15 \(portal\); Quiz 3 missed/);
  assert.match(text, /Assignments 10% \(best 4 of 6\), 100% so far \(best 4 of what is marked\) = 10 of its 10 points, final:/);
  assert.match(text, /Midterm 35%, 51\.4% so far = 18 of its 35 points, final: Midterm 51\.4\/100 \(portal\)/);
  assert.match(text, /Highest possible: 81\.2 \(B\)\. Secured: 36\.2/);
  assert.match(text, /B \(78\+\): needs 93% on Final exam/);
  assert.match(text, /Can't count whatever they get .*Assignment 6/);
  assert.doesNotMatch(text, /Final exam [^\n]*so far/, "an open part has no average");
});

test("guc.planner: a guess finds its item however it is spelled (\"quiz #2\"), in the part named; no plan means set it up, not ask", async () => {
  const dir = await mkdtemp(join(tmpdir(), "clem-plan-")), owner = "owner-plan-2";
  const guc = fakeGuc(site());
  const engine = await Engine.open(owner, host({ files: join(dir, "Files"), temp: join(dir, "temp") }), { http: guc.http, sleep: noWait, memory: true, jobs: false });
  try {
    await engine.connect("student.name", "secret");
    await engine.link("subj-emb", "1201:64");
    await (engine as any).light;
    const run = (r: Record<string, unknown>) => runGucTool({ engine, owner, subjects: [{ id: "subj-emb", name: "Embedded" }], now: Date.parse("2026-11-08T08:00:00Z") }, r);
    const none = await run({ action: "guc.planner", subject: "CSEN 701" }) as string;
    assert.match(none, /Set it up yourself without asking/);
    assert.doesNotMatch(none, /Ask how it's graded/);
    await run({ action: "guc.planner", subject: "CSEN 701", set: { parts: [{ name: "Quizzes", weight: 20, items: [{ name: "Quiz 1", outOf: 10 }, { name: "Quiz 2", outOf: 10 }] }, { name: "Final exam", weight: 80 }] } });
    const guess = await run({ action: "guc.planner", subject: "CSEN 701", part: "quizzes", item: "quiz #2", score: 7 });
    assert.equal(typeof guess, "string", JSON.stringify(guess));
    assert.match(guess as string, /Quiz 2 guess 7\/10 \(their estimate, not posted\)/);
  } finally { await engine.close(); await rm(dir, { recursive: true, force: true }); }
});
