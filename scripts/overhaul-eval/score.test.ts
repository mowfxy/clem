// The scoring and the gate are what everything else rests on: node --experimental-strip-types --import ./vendor/kinetra/scripts/_register.mjs --test scripts/overhaul-eval/score.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { made } from "./cases/base.ts";
import { falseFail, fisherLower, gate, noise, type Graded } from "./compare.ts";
import type { Outcome } from "./case.ts";
import { matches, score } from "./score.ts";

const NOW = Date.parse("2026-11-15T11:00:00Z"), out = (...said: string[]): Outcome => ({ said: said.map((text, step) => ({ step, at: NOW, text })), answers: [], tools: [], levels: {}, pushed: [], held: [] });

test("times, days and marks match however they are said", () => {
  for (const s of ["at 15:45", "at 3:45 pm", "at **3:45**"]) assert.ok(matches(s, "T(15:45)", NOW), s);
  assert.ok(!matches("at 13:45", "T(15:45)", NOW) && !matches("at 3:15 pm", "T(15:45)", NOW));
  for (const s of ["Monday", "tomorrow at 10", "16 Nov", "November 16", "16/11"]) assert.ok(matches(s, "D(2026-11-16)", NOW), s);
  assert.ok(!matches("Tuesday 17 Nov", "D(2026-11-16)", NOW));
  for (const s of ["9/10", "9 / 10", "9 out of 10"]) assert.ok(matches(s, "M(9,10)", NOW), s);
  assert.ok(!matches("9/100", "M(9,10)", NOW) && !matches("19/10", "M(9,10)", NOW));
});

const c = made({ id: "t", type: "t", path: "proactive", why: "", steps: [], expect: { tell: [{ id: "quiz", match: "quiz 2", facts: [{ name: "when", any: ["T(15:45)"] }] }], max: 1 } });
const bad = (o: Outcome) => score(c, o).checks.filter((x) => !x.ok).map((x) => x.area);
test("told once, twice, not at all, with a wrong fact, and with something else", () => {
  assert.deepEqual(bad(out("Quiz 2 is at 3:45 pm")), []);
  assert.deepEqual(bad(out("Quiz 2 is at 3:45 pm", "Reminder: quiz 2 at 15:45")), ["once", "once"]);
  assert.deepEqual(bad(out()), ["tell"]);
  assert.deepEqual(bad(out("Quiz 2 is at 4:45 pm")), ["facts"]);
  const extra = score(c, out("Quiz 2 is at 3:45 pm", "The concert is tonight"));
  assert.deepEqual(extra.checks.filter((x) => !x.ok).map((x) => x.area), ["silent", "once"]);
  assert.deepEqual(extra.tally, { hit: 1, miss: 0, false: 1, twice: 0 });
});

const runs = (id: string, area: string, oks: boolean[]): Graded[] => oks.map((ok, i) => ({ id, type: "", path: "", source: "made-up", set: "dev", counted: true, run: i + 1, checks: [{ area, name: "x", ok }] }));
const T = true, F = false;
test("the gate: the same runs pass, a lost flag fails, and five runs can't settle one slip", () => {
  assert.ok(Math.abs(fisherLower(5, 5, 0, 5) - 1 / 252) < 1e-9);
  const base = runs("a", "tell", [T, T, T, T, T]);
  assert.equal(gate(base, base).verdict, "PASS");
  const lost = gate(base, runs("a", "tell", [F, F, F, F, F]));
  assert.equal(lost.verdict, "FAIL");
  assert.equal(lost.certain[0].kind, "newly missed");
  assert.equal(gate(runs("a", "silent", [T, T, T, T, T]), runs("a", "silent", [F, F, F, F, F])).certain[0].kind, "newly false");
  const steady = ["b", "c", "d", "e"].flatMap((id) => runs(id, "tell", [T, F, T, F, T]));
  assert.equal(gate([...base, ...steady], [...runs("a", "tell", [T, T, F, T, T]), ...steady]).verdict, "CANNOT TELL");
  assert.equal(gate(base, []).unmeasured.length, 1);
  // The facts of a message that was never sent count as failed, so a miss can't raise the average.
  const told: Graded[] = base.map((r) => ({ ...r, checks: [...r.checks, { area: "facts", name: "f", ok: true }] }));
  assert.equal(gate(told, runs("a", "tell", [F, F, F, F, F])).certain.length, 2);
  assert.equal(noise(base).quality, 0);
});
test("how often a comparison of the same code fails by luck", () => {
  const rate = (ok: number) => ({ case: "x", check: "c", area: "tell", held: false, ok, n: 5 });
  assert.equal(falseFail([rate(5), rate(0)], 5), 0);
  const one = falseFail([rate(3)], 5);
  assert.ok(one > 0 && one < 0.05, String(one));
  assert.ok(Math.abs(falseFail([rate(3), rate(3)], 5) - (1 - (1 - one) ** 2)) < 1e-12);
});
