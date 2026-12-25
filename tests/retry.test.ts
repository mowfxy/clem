import { test } from "node:test";
import assert from "node:assert/strict";
import { resumable, steadily } from "../desktop/retry.ts";
import { runKinetraTurn, Transient } from "../desktop/kinetra-turn.ts";

test("a step whose service failed for a moment is tried again, and any other failure ends it", async () => {
  let runs = 0, again = 0; const said: string[] = [];
  const o = { cancelled: () => false, waiting: (e: Transient) => said.push(e.message), again: () => { again++; }, waits: [1, 1, 1] };
  assert.equal(await steadily(async () => { if (++runs < 3) throw new Transient("busy"); return "done"; }, o), "done");
  assert.deepEqual([runs, again, said], [3, 2, ["busy", "busy"]]);
  runs = 0;
  await assert.rejects(steadily(async () => { runs++; throw new Transient("busy"); }, o), /busy/);
  assert.equal(runs, 4);
  runs = 0;
  await assert.rejects(steadily(async () => { runs++; throw Error("signed out"); }, o), /signed out/);
  assert.equal(runs, 1);
});

test("Stop while waiting for the next try ends the answer at once, and nothing runs again", async () => {
  let stopped = false, runs = 0;
  const began = Date.now();
  setTimeout(() => { stopped = true; }, 50);
  await assert.rejects(steadily(async () => { runs++; throw new Transient("busy"); }, { cancelled: () => stopped, waiting: () => {}, again: () => assert.fail("tried again"), waits: [5_000] }), /busy/);
  assert.equal(runs, 1);
  assert.ok(Date.now() - began < 1_000, `it took ${Date.now() - began} ms`);
});

test("a service that fails after the step changed something goes on with what was done, and does nothing twice", async () => {
  let changes = 0; const inputs: string[] = [];
  const answer = await runKinetraTurn<unknown>("Remind me to call", "", (input, _followUp, _looked, call) => resumable(async () => {
    inputs.push(input);
    if (inputs.length > 1) return "Done, I'll remind you.";
    await call({ action: "clem.remind", text: "call" });
    throw new Transient("busy");
  }, () => changes), async () => { changes++; return { set: "r1" }; }, () => false, { stateful: true });
  assert.equal(answer, "Done, I'll remind you.");
  assert.equal(changes, 1);
  assert.ok(!inputs[0].includes("r1") && inputs[1].includes('{"set":"r1"}'), "it is told what already ran");
  // Before anything changed, it is the same step to try again.
  await assert.rejects(resumable(async () => { throw new Transient("busy"); }, () => changes), Transient);
});
