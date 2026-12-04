// Workspace ops (core/workspace-ops.ts): what the VPS worker changes while the desktop is off, applied by the window on
// its latest state when it opens, and by the worker on its mirror. Intents, never diffs: hand edits made since are kept.
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyOp, applyOps, workspaceOp, type OpWorkspace, type WorkspaceOp } from "../core/workspace-ops.ts";
import { newPlan } from "../core/plans.ts";

const NOW = Date.UTC(2026, 10, 15, 10);
let n = 0;
const uid = () => "id" + ++n;
function ws(): OpWorkspace {
  return {
    chats: [{ id: "main", kind: "main", title: "Clem", spaceId: null, messages: [], updated: 0 }],
    spaces: [{ id: "math", name: "Math", kind: "subject", description: "", memory: "", sources: [] }],
    files: [], studySets: [], plans: [], memory: "", automations: [],
  };
}
const plan = (code: object) => "```plan\n" + JSON.stringify(code) + "\n```";
const block = (o: object) => JSON.stringify(o);

test("a Telegram turn lands in the main thread once, in order", () => {
  const op: WorkspaceOp = { type: "chat_turn", messages: [{ id: "u1", role: "user", content: "make flashcards", via: "telegram", at: NOW }, { id: "a1", role: "assistant", content: "Done.", at: NOW + 1 }] };
  const once = applyOp(ws(), op, { now: NOW }).state;
  const twice = applyOp(once, op, { now: NOW }).state;
  assert.deepEqual(twice.chats[0].messages.map((m) => m.id), ["u1", "a1"]);
  assert.equal(twice.chats[0].messages[0].via, "telegram");
});

test("a study set joins its subject; a subject deleted meanwhile is said, not crashed on", () => {
  const set = { id: "s1", spaceId: "math", kind: "flashcards" as const, title: "Limits", items: [{ question: "lim x→0 sin x / x", answer: "1" }] };
  const r = applyOp(ws(), { type: "study_set", set }, { now: NOW });
  assert.equal(r.state.studySets.length, 1);
  assert.equal(r.state.studySets[0].created, NOW);
  const gone = applyOp({ ...ws(), spaces: [] }, { type: "study_set", set }, { now: NOW });
  assert.equal(gone.state.studySets.length, 0);
  assert.match(gone.note!, /subject is gone/);
});

test("a plan for Thursday: made when the subject has none, added to when one was made by hand meanwhile", () => {
  const code = block({ action: "create", space: "Math", title: "Math study plan", tasks: [{ title: "Review limits", due: "2026-11-19" }] });
  const made = applyOp(ws(), { type: "plan_block", code, here: null }, { now: NOW, uid });
  assert.equal(made.state.plans!.length, 1);
  assert.deepEqual(made.state.plans![0].tasks.map((t) => [t.title, t.due]), [["Review limits", "2026-11-19"]]);
  // The person made a plan in the app before the window pulled the op: theirs stays, the task joins it.
  const theirs = { ...ws(), plans: [newPlan("math", { title: "My plan", tasks: [{ id: "t1", title: "Homework 3" }] }, NOW, "p1")] };
  const joined = applyOp(theirs, { type: "plan_block", code, here: null }, { now: NOW, uid }).state.plans!;
  assert.equal(joined.length, 1);
  assert.equal(joined[0].title, "My plan");
  assert.deepEqual(joined[0].tasks.map((t) => t.title), ["Homework 3", "Review limits"]);
});

test("a plan update to a task deleted by hand is skipped and said; replace and delete wait for the person", () => {
  const base = { ...ws(), plans: [newPlan("math", { title: "Plan", tasks: [{ id: "t1", title: "A" }, { id: "t2", title: "B" }] }, NOW, "p1")] };
  const code = block({ action: "update", space: "Math", summary: "moved", changes: [{ op: "done", id: "t1" }, { op: "remove", id: "t9" }] });
  const withMsg = applyOp(base, { type: "chat_turn", messages: [{ id: "a1", role: "assistant", content: plan({}) }] }).state;
  const r = applyOp(withMsg, { type: "plan_block", code, here: null, messageId: "a1", key: "0" }, { now: NOW, uid });
  assert.ok(r.state.plans![0].tasks.find((t) => t.id === "t1")!.done);
  const edit = r.state.chats[0].messages[0].edits!["0"];
  assert.equal(edit.status, "applied");
  assert.match(edit.error!, /1 change skipped/);
  // Pulled again after a lost ack: not applied twice.
  const again = applyOp(r.state, { type: "plan_block", code: block({ action: "update", space: "Math", summary: "x", changes: [{ op: "add", task: { title: "C" } }] }), here: null, messageId: "a1", key: "0" }, { now: NOW, uid });
  assert.equal(again.state.plans![0].tasks.length, 2);
  const replace = applyOp(base, { type: "plan_block", code: block({ action: "replace", space: "Math", title: "New", tasks: [{ title: "X" }] }), here: null }, { now: NOW, uid });
  assert.equal(replace.state.plans![0].title, "Plan");
  assert.equal(replace.note, undefined);
});

test("spaces are not made twice; files made on the VPS ask the window to note where their bytes are", () => {
  const space = { type: "space" as const, space: { id: "x", name: "math", kind: "subject" as const } };
  assert.equal(applyOp(ws(), space).state.spaces.length, 1);
  const hash = "a".repeat(64);
  const r = applyOp(ws(), { type: "file_add", file: { id: "f1", name: "Math notes.docx", type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 10, spaceId: "math", made: true }, hash, ext: "docx" }, { now: NOW });
  assert.equal(r.state.files[0].spaceId, "math");
  assert.deepEqual(r.vpsFile, { id: "f1", hash, ext: "docx", size: 10 });
});

test("work that needs the PC is asked in the main thread when the window opens; organizer actions use their applier", () => {
  const r = applyOps(ws(), [
    { type: "make_later", prompt: "Make the PDF summary of my Math notes.", spaceId: "math" },
    { type: "pro", action: { type: "memory", text: "Prefers short flashcards" } },
    { type: "pro", action: { type: "plan_task", spaceId: "gone", title: "X" } },
  ]);
  assert.deepEqual(r.asks, [{ prompt: "Make the PDF summary of my Math notes.", spaceId: "math" }]);
  assert.equal(r.state.memory, "Prefers short flashcards");
  assert.equal(r.notes.length, 1);
});

test("ops from the wire are checked", () => {
  assert.equal(workspaceOp.safeParse({ type: "file_add", file: { id: "f", name: "x", type: "", size: 1, spaceId: null }, hash: "nothex", ext: "pdf" }).success, false);
  assert.equal(workspaceOp.safeParse({ type: "delete_everything" }).success, false);
});
