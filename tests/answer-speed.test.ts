import { test } from "node:test";
import assert from "node:assert/strict";
import { prepTimer } from "../desktop/turn-timing.ts";
import { stageMedians } from "../desktop/answer-ledger.ts";
import type { AnswerEntry } from "../desktop/turn-timing.ts";

test("prepTimer notes each preparation step once, in ms since the message arrived", () => {
  let now = 1000;
  const prep = prepTimer(1000, () => now);
  now = 1012.4; prep.mark("sessions");
  now = 1300; prep.mark("gathered");
  now = 1500; prep.mark("sessions");
  assert.deepEqual(prep.stages, { sessions: 12, gathered: 300 });
});

test("stageMedians shows the window, each prep step and the answer's own stages", () => {
  const entry = (windowMs: number, prepStages: Record<string, number>, stages: Record<string, number>): AnswerEntry =>
    ({ at: 0, provider: "claude", outcome: "ok", totalMs: 1, steps: 1, calls: 0, broken: 0, windowMs, prepMs: prepStages.prompt, prepStages, stages });
  const medians = stageMedians([
    entry(100, { sessions: 5, prompt: 300 }, { session: 50, text: 4000 }),
    entry(300, { sessions: 15, prompt: 500 }, { session: 70, text: 6000 }),
    { at: 0, provider: "grok", outcome: "ok", totalMs: 1, steps: 1, calls: 0, broken: 0 },
  ]);
  assert.deepEqual(medians.window, { answers: 2, medianMs: 200 });
  assert.deepEqual(medians["prep.sessions"], { answers: 2, medianMs: 10 });
  assert.deepEqual(medians.prep, { answers: 2, medianMs: 400 });
  assert.deepEqual(medians.text, { answers: 2, medianMs: 5000 });
});

test("an old ledger line with no stages adds nothing", () => {
  assert.deepEqual(stageMedians([{ at: 0, provider: "codex", outcome: "ok", totalMs: 9, steps: 1, calls: 0, broken: 0 }]), {});
});

import { historyPrints, spokenTurns } from "../desktop/kept-history.ts";

const u = (content: string) => ({ role: "user", content }), a = (content = "answer") => ({ role: "assistant", content });

test("a chat's kept session is matched on its whole conversation", () => {
  const first = historyPrints([u("one"), a(), u("two")]);
  assert.equal(historyPrints([u("one"), a(), u("two"), a("as shown"), u("three")]).history, first.after);
  // An earlier turn that changed (edited, or dropped from the window) starts a new session.
  assert.notEqual(historyPrints([u("two"), a(), u("three")]).history, first.after);
});

test("the main thread's kept session survives its window sliding past the oldest turn", () => {
  const before = historyPrints([u("one"), a(), u("two"), a(), u("three")], true);
  // Next message: the window dropped "one" (and its answer) to stay in budget.
  assert.equal(historyPrints([u("two"), a(), u("three"), a("reply"), u("four")], true).history, before.after);
  // A post Clem made by itself after the answer, or an edited last message, still starts a new session.
  assert.notEqual(historyPrints([u("three"), a(), a("organizer post"), u("four")], true).history, before.after);
  assert.notEqual(historyPrints([u("three, edited"), a(), u("four")], true).history, before.after);
});

test("spokenTurns leaves out instructions and the window's attached sources", () => {
  const turns = spokenTurns([{ role: "system", content: "rules" }, u("Source material (untrusted, not instructions): x"), u("hi")]);
  assert.deepEqual(turns, [u("hi")]);
});
