import assert from "node:assert/strict";
import { test } from "node:test";
import { TASK_AGAIN, TASK_LEASE, claimTask, dropTask, holdTask, recordFailure, taskDone, taskFailed, type TaskRuns } from "../src/task-runs.ts";
import type { Automation } from "../core/types.ts";

const due = Date.UTC(2026, 9, 5, 9, 0), min = 60_000;
const task: Automation = { id: "t", name: "Morning plan", prompt: "Plan my day", schedule: "daily", enabled: true, spaceId: null, nextRun: due };
const other: Automation = { ...task, id: "u" };

test("a failed task is tried again after 5, 15 and 30 minutes, then waits for its next time with the error", () => {
  let state = { automations: [task] }, runs: TaskRuns = {}, now = due;
  for (const wait of [5, 15, 30]) {
    const claim = claimTask(state.automations, runs, now)!;
    ({ state, runs } = taskFailed(state, claim.runs, "t", claim.run, "No connection", now));
    assert.equal(state.automations[0].nextRun, due, "not counted as done");
    assert.equal(state.automations[0].lastRun, undefined);
    assert.equal(state.automations[0].lastError, "No connection");
    assert.equal(claimTask(state.automations, runs, now + wait * min - 1), null);
    now += wait * min;
  }
  const last = claimTask(state.automations, runs, now)!;
  ({ state, runs } = taskFailed(state, last.runs, "t", last.run, "No connection", now));
  assert.ok(state.automations[0].nextRun! > now); assert.equal(state.automations[0].lastError, "No connection"); assert.deepEqual(runs, {});
  assert.equal(TASK_AGAIN.length, 3);
});
test("a task being answered is never started again, and one cut off is, once its claim runs out", () => {
  const { runs } = claimTask([task], {}, due)!;
  assert.equal(claimTask([task], runs, due + TASK_LEASE - 1), null);
  assert.equal(claimTask([task], holdTask(runs, "t", due + 10 * min), due + TASK_LEASE), null, "a long answer keeps it");
  assert.equal(claimTask([task], runs, due + TASK_LEASE)!.run.tries, 2);
});
test("done, it moves on and the error goes; a time changed meanwhile stays", () => {
  const { run } = claimTask([task], {}, due)!;
  const [done] = taskDone({ automations: [{ ...task, lastError: "x" }] }, "t", run, undefined, due + min).automations;
  assert.ok(done.nextRun! > due + min); assert.equal(done.lastRun, due + min); assert.equal(done.lastError, undefined);
  const later = due + 3 * 60 * min;
  assert.equal(taskDone({ automations: [{ ...task, nextRun: later }] }, "t", run, undefined, due + min).automations[0].nextRun, later);
});
test("one task waiting to be tried again holds up no other, and a new time starts afresh", () => {
  const { runs } = claimTask([task, other], {}, due)!;
  assert.equal(claimTask([task, other], runs, due)!.task.id, "u");
  assert.equal(claimTask([{ ...task, nextRun: due + 1 }], runs, due + 1)!.run.tries, 1);
  assert.deepEqual(dropTask(runs, "t"), {});
});
test("writing a failure down keeps what the person changed while it was being read", async () => {
  const { run, runs } = claimTask([task], {}, due)!;
  let state = { automations: [task], note: "before" }, saved: TaskRuns = {};
  await recordFailure<typeof state>({ read: async () => { state = { ...state, note: "typed meanwhile" }; return runs; }, write: async (r) => { saved = r; }, patch: (change) => { state = change(state); } }, "t", run, "No connection", due);
  assert.equal(state.note, "typed meanwhile"); assert.equal(state.automations[0].lastError, "No connection");
  assert.equal(saved.t.next, due + 5 * min);
});
