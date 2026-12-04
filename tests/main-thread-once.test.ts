// The main thread does each thing once (core/main-thread/once.ts, docs/MAIN-THREAD.md "Exactly once"): within a turn, a
// change asked twice runs once and a read is not re-run until something changes; a Telegram turn tried again after a
// failure does not redo what its first try did; the organizer keeps one reminder, watch or routine for the same ask, from
// any side; and Clem never posts the same message by itself twice in a day.
import test from "node:test";
import assert from "node:assert/strict";
import { alreadyDone, isReadRequest, onceEach, requestKey, sameText } from "../core/main-thread/once.ts";
import { ownTurn, telegramTurn, THREAD_FAILED } from "../desktop/telegram-thread.ts";
import { Engine } from "../desktop/engine/index.ts";
import { host as fakeHost } from "./guc-fake.ts";

const req = (o: object) => JSON.stringify({ kinetra: o });
const T0 = Date.parse("2026-11-15T08:00:00Z");
const mainOf = (s: any) => s.chats.find((c: any) => c.kind === "main");
const startState = (messages: any[] = []) => ({
  name: "Sam", memory: "", skills: [], visuals: [], automations: [], studySets: [], plans: [], files: [],
  spaces: [{ id: "math", name: "Math", kind: "subject" as const, description: "MATH 301", memory: "", sources: [] }],
  chats: [{ id: "main", kind: "main" as const, title: "Clem", spaceId: null, updated: 1, messages }],
});

// ---------- Pure ----------
test("requestKey and sameText: case, spacing, key order and edge punctuation don't make a request different", () => {
  assert.equal(sameText("  Explain   Lecture 3. "), "explain lecture 3");
  assert.equal(requestKey({ action: "clem.remind", text: "Submit sheet 3", at: "tomorrow 9am" }), requestKey({ at: "Tomorrow 9am", text: "submit  Sheet 3.", action: "clem.remind" }));
  assert.notEqual(requestKey({ action: "clem.remind", text: "Submit sheet 3", at: "9am" }), requestKey({ action: "clem.remind", text: "Submit sheet 4", at: "9am" }));
});

test("onceEach: a change asked twice runs once and says so; a read is reused until a change runs; a failure is forgotten", async () => {
  const ran: string[] = [];
  let fail = true;
  const run = onceEach(async (t: Record<string, any>) => {
    ran.push(t.action);
    if (t.action === "clem.undo" && fail) { fail = false; return { error: "busy" }; }
    return { ok: true, n: ran.length };
  });
  assert.deepEqual(await run({ action: "clem.remind", text: "x", at: "9am" }), { ok: true, n: 1 });
  assert.deepEqual(await run({ action: "clem.remind", text: "X", at: "9am" }), alreadyDone({ ok: true, n: 1 }), "not set twice");
  assert.deepEqual(await run({ action: "clem.reminders" }), { ok: true, n: 2 });
  assert.deepEqual(await run({ action: "clem.reminders" }), { ok: true, n: 2 }, "the same read, not run again");
  await run({ action: "clem.unremind", id: "r1" });
  assert.deepEqual(await run({ action: "clem.reminders" }), { ok: true, n: 4 }, "after a change, read fresh");
  assert.deepEqual(await run({ action: "clem.undo" }), { error: "busy" });
  assert.deepEqual(await run({ action: "clem.undo" }), { ok: true, n: 6 }, "a failed change is really tried again");
  assert.deepEqual(ran, ["clem.remind", "clem.reminders", "clem.unremind", "clem.reminders", "clem.undo", "clem.undo"]);
});

test("onceEach: identical requests sent side by side share one run", async () => {
  let runs = 0;
  const run = onceEach(async () => { runs++; await new Promise((r) => setTimeout(r, 10)); return { ok: true }; });
  const [a, b] = await Promise.all([run({ action: "telegram.sendFile", file: "Lecture 3" }), run({ action: "telegram.sendFile", file: "lecture 3" })]);
  assert.equal(runs, 1, "the file is sent once");
  assert.deepEqual(a, { ok: true });
  assert.deepEqual(b, alreadyDone({ ok: true }));
});

// ---------- Telegram ----------
test("a Telegram turn tried again after a failure does not redo what the first try did", async () => {
  let state: any = startState(), calls = 0;
  const ran: Record<string, unknown>[] = [];
  const complete = async ({ user }: { user: string }) => {
    calls++;
    if (!/Tool exchanges/.test(user)) return req({ action: "clem.remind", text: "Submit Sheet 3", at: "2026-11-16 09:00" });
    if (calls === 2) throw Error("connection dropped");
    return "I'll remind you tomorrow at 9:00.";
  };
  const deps = { ws: { state: () => state, change: (fn: any) => { state = fn(state); } }, complete, run: async (t: Record<string, unknown>) => { ran.push(t); return { ok: true, id: "r1" }; }, clock: () => T0 };
  assert.equal((await telegramTurn(deps, "remind me to submit Sheet 3 tomorrow at 9")).text, "I'll remind you tomorrow at 9:00.");
  assert.equal(calls, 4, "the turn was tried again");
  assert.equal(ran.length, 1, "the reminder was set once, not again by the retry");
  assert.deepEqual(mainOf(state).messages.map((m: any) => m.content), ["remind me to submit Sheet 3 tomorrow at 9", "I'll remind you tomorrow at 9:00."], "one question, one answer");
});

test("a Telegram turn whose model asks for the same change twice runs it once", async () => {
  let state: any = startState(), ran = 0;
  const complete = async ({ user }: { user: string }) => {
    const steps = (user.match(/"request"/g) || []).length;
    if (steps === 0) return [req({ action: "clem.undo" }), req({ action: "clem.undo" })].join("\n");
    if (steps === 2) return req({ action: "clem.undo" });
    return "Undone.";
  };
  const deps = { ws: { state: () => state, change: (fn: any) => { state = fn(state); } }, complete, run: async () => { ran++; return { ok: true, undid: "moved Quiz 2" }; }, clock: () => T0 };
  assert.equal((await telegramTurn(deps, "undo that")).text, "Undone.");
  assert.equal(ran, 1, "one change undone, not three");
});

test("a failed Telegram turn is still told once", async () => {
  let state: any = startState();
  const deps = { ws: { state: () => state, change: (fn: any) => { state = fn(state); } }, complete: async () => { throw Error("down"); }, run: async () => ({}), clock: () => T0 };
  assert.equal((await telegramTurn(deps, "anything due?")).text, THREAD_FAILED);
  assert.deepEqual(mainOf(state).messages.map((m: any) => m.content), ["anything due?", THREAD_FAILED]);
});

// ---------- Clem by itself ----------
test("Clem never posts the same message by itself twice in a day, nor twice in one answer", async () => {
  const said = "Your Circuits quiz is Thursday 4:30 pm in H17.";
  let state: any = startState([{ id: "own-1", role: "assistant", content: said, at: T0 - 3_600_000, own: "sweep:event:1" }]);
  const deps = { ws: { state: () => state, change: (fn: any) => { state = fn(state); } }, complete: async () => [said, "Lab 3 moved to Monday.", "lab 3 moved to monday"].join("\n---\n"), run: async () => ({}), clock: () => T0 };
  const out = await ownTurn(deps, { key: "sweep:event:2", brief: "quiz and lab" });
  assert.deepEqual(out.messages.map((m) => m.text), ["Lab 3 moved to Monday."]);
  assert.deepEqual(mainOf(state).messages.map((m: any) => m.content), [said, "Lab 3 moved to Monday."]);
  // A day later the same words can be said again (something may have changed back).
  const later = { ...deps, clock: () => T0 + 25 * 3_600_000, complete: async () => said };
  assert.deepEqual((await ownTurn(later, { key: "sweep:event:3", brief: "quiz" })).messages.map((m) => m.text), [said]);
});

test("a reminder or routine the person asked for is said every time it rings, even in yesterday's words", async () => {
  const said = "Reminder: take your meds.";
  let state: any = startState([{ id: "own-1", role: "assistant", content: said, at: T0 - 23 * 3_600_000, own: "reminder:r1:2026-11-14T08:00:00.000Z" }]);
  const deps = { ws: { state: () => state, change: (fn: any) => { state = fn(state); } }, complete: async () => said, run: async () => ({}), clock: () => T0 };
  assert.deepEqual((await ownTurn(deps, { key: "reminder:r1:2026-11-15T08:00:00.000Z", brief: "meds" })).messages.map((m) => m.text), [said]);
  assert.deepEqual((await ownTurn(deps, { key: "routine:rt1:" + T0, brief: "weekly" })).messages.map((m) => m.text), [said]);
  assert.deepEqual((await ownTurn(deps, { key: "sweep:morning:" + T0, brief: "today" })).messages.map((m) => m.text), [said], "a timed brief too");
});

test("asked twice on purpose (undo two changes): the second is not run blind, and naming it runs it", async () => {
  const ran: unknown[] = [];
  const run = onceEach(async (t: Record<string, any>) => { ran.push(t); return { ok: true, undid: t.what || "the latest change" }; });
  await run({ action: "clem.undo" });
  const second = await run({ action: "clem.undo" }) as any;
  assert.match(second.already, /ask for the next one by what makes it different/);
  assert.deepEqual(await run({ action: "clem.undo", what: "Quiz 2 move" }), { ok: true, undid: "Quiz 2 move" });
  assert.equal(ran.length, 2);
});

test("onceEach: a list of files is read again after any change", async () => {
  let n = 0;
  const run = onceEach(async () => ({ n: ++n }));
  await run({ action: "ws.files" });
  assert.deepEqual(await run({ action: "ws.files" }), { n: 1 }, "the same read, nothing changed");
  run.changed(); // a file made by a tool outside it (desktop/main.ts: makeFile, PDF tools)
  assert.deepEqual(await run({ action: "ws.files" }), { n: 2 }, "read again after the change");
});

// ---------- The organizer ----------
test("engine: the same reminder, watch or routine asked again is the one already there", async () => {
  const h = fakeHost();
  h.workspace = async () => ({ spaces: [{ id: "circ", name: "Circuits", kind: "subject", description: "ELCT 201", memory: "", sources: [] }], plans: [], chats: [{ id: "main", kind: "main", messages: [] }], files: [], studySets: [], automations: [] });
  const e = await Engine.open("once-owner", h, { memory: true, jobs: false, clock: () => T0 });
  try {
    const o = e.organizer;
    const a = await o.tool({ action: "clem.remind", text: "Submit the lab report", at: "2026-11-15T23:30", subject: "circuits" }) as any;
    const b = await o.tool({ action: "clem.remind", text: "submit the lab report.", at: "2026-11-15T23:30", subject: "Circuits" }) as any;
    assert.equal(b.id, a.id, "the same reminder");
    assert.match(b.already, /already set/);
    assert.equal(a.already, undefined);
    assert.equal((await o.reminders()).length, 1, "rings once");
    const other = await o.tool({ action: "clem.remind", text: "Submit the lab report", at: "2026-11-16T09:00" }) as any;
    assert.notEqual(other.id, a.id, "another time is another reminder");

    const w1 = await o.tool({ action: "clem.watch", text: "tell me when the Circuits midterm room is posted" }) as any;
    const w2 = await o.tool({ action: "clem.watch", text: "Tell me when the Circuits midterm room is posted." }) as any;
    assert.equal(w2.id, w1.id);
    assert.match(w2.already, /already watching/);
    assert.equal((await o.watches()).filter((w) => w.live).length, 1);

    const routine = { action: "clem.routine", title: "Weekly check", trigger: { type: "schedule", cron: "0 9 * * 0" }, prompt: "What's coming up this week?", tell: true };
    const r1 = await o.tool(routine) as any;
    const r2 = await o.tool(routine) as any;
    assert.equal(r1.ok, true, JSON.stringify(r1));
    assert.equal(r2.id, r1.id);
    assert.match(r2.already, /already runs/);
    assert.equal((await o.routines()).filter((r) => !r.stopped).length, 1);
    // A one-time routine said in words: the time is read before it is compared, so the same ask is caught too.
    const once = { action: "clem.routine", title: "Check the room", trigger: { type: "at", at: "2026-11-16T09:00" }, prompt: "Is the Circuits room posted?", tell: true };
    const o1 = await o.tool(once) as any, o2 = await o.tool({ ...once, title: "check the room." }) as any;
    assert.equal(o1.ok, true, JSON.stringify(o1));
    assert.equal(o2.id, o1.id, "the same one-time routine");
    assert.equal((await o.routines()).filter((r) => !r.stopped).length, 2);
  } finally { await e.close(); }
});

test("onceEach: guc.planner that saves (a what-if, a missed quiz, a setup) is a change, so the planner is read fresh after it", async () => {
  let whatIf: number | null = null, runs = 0;
  const run = onceEach(async (t: Record<string, any>) => {
    runs++;
    if (t.item) whatIf = t.whatIf ?? null;
    return `Quiz 3 ${whatIf === null ? "open" : `what-if ${whatIf}%`}`;
  });
  assert.equal(await run({ action: "guc.planner", subject: "MATH 301" }), "Quiz 3 open");
  assert.equal(await run({ action: "guc.planner", subject: "MATH 301", item: "Quiz 3", whatIf: 100 }), "Quiz 3 what-if 100%");
  assert.equal(await run({ action: "guc.planner", subject: "MATH 301" }), "Quiz 3 what-if 100%", "the read after a save is not the stale one");
  await run({ action: "guc.planner", subject: "MATH 301", item: "Quiz 3", whatIf: null });
  assert.equal(await run({ action: "guc.planner", subject: "MATH 301", item: "Quiz 3", whatIf: 100 }), "Quiz 3 what-if 100%", "set, cleared, set again: the third really runs");
  assert.equal(whatIf, 100);
  const before = runs;
  await run({ action: "guc.planner", subject: "MATH 301", suppose: { "Final exam": 90 } });
  await run({ action: "guc.planner", subject: "MATH 301", suppose: { "Final exam": 90 } });
  assert.equal(runs, before + 1, "a suppose only reads: asked twice, worked out once");
  assert.ok(isReadRequest({ action: "guc.planner", subject: "x" }));
  assert.ok(!isReadRequest({ action: "guc.planner", subject: "x", clearWhatIfs: true }));
  assert.ok(!isReadRequest({ action: "guc.planner", subject: "x", set: { parts: [] } }));
});
