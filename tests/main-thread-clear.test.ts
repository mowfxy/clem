import test from "node:test";
import assert from "node:assert/strict";
import { clearMainThread, foldStillThere } from "../core/main-thread/clear.ts";
import { withMainThread } from "../core/main-thread/migrate.ts";
import { leanState, mergePushed } from "../core/workspace/ops.ts";
import type { Chat, StoredFile } from "../core/types.ts";

const file = (id: string, extra: Partial<StoredFile> = {}): StoredFile => ({ id, name: id + ".pdf", size: 10, type: "application/pdf", created: 1, spaceId: null, chatId: "main", ...extra });
function workspace() {
  const main: Chat = { id: "main", kind: "main", title: "Clem", pinned: true, spaceId: null, updated: 5, summary: "Old talk", model: "claude:opus", messages: [
    { id: "d", role: "assistant", content: "Folded.", at: 1, compact: true, digest: { level: "day", from: 0, to: 1 } },
    { id: "m1", role: "user", content: "Solve this", at: 2, attachments: ["own", "shared", "subject", "library"] },
    { id: "m2", role: "assistant", content: "Done", at: 3 },
  ] };
  const other: Chat = { id: "c2", title: "Circuits", spaceId: "s1", updated: 4, messages: [{ id: "o1", role: "user", content: "Hi", at: 4, attachments: ["shared"] }] };
  return {
    chats: [main, other], files: [file("own"), file("shared"), file("subject", { spaceId: "s1" }), file("library", { folderId: "f1" })],
    spaces: [{ id: "s1", name: "Circuits", memory: "Likes diagrams", sources: ["subject"] }], plans: [{ spaceId: "s1", tasks: [] }],
    studySets: [{ id: "q1", spaceId: "s1", chatId: "main" }], visuals: [{ id: "v1", chatId: "main", title: "Circuit", created: 1 }],
    automations: [{ id: "a1", name: "Morning plan", prompt: "Plan", schedule: "daily", enabled: true, spaceId: null }],
    memory: "Engineering student", organizer: { level: "normal" }, migrations: ["main-thread-1"],
  };
}

test("clearing the main thread empties only the thread and the files nothing else uses", () => {
  const before = workspace(), copy = structuredClone(before);
  const { state, files } = clearMainThread(before, 99);
  assert.deepEqual(before, copy, "the workspace it was given is not changed");
  assert.deepEqual(state.chats[0], { id: "main", kind: "main", title: "Clem", pinned: true, spaceId: null, model: "claude:opus", messages: [], updated: 99 });
  assert.deepEqual(files.map((f) => f.id), ["own"]);
  assert.deepEqual(state.files.map((f) => f.id), ["shared", "subject", "library"]);
  const rest = ({ chats: _c, files: _f, ...r }: ReturnType<typeof workspace>) => r;
  assert.deepEqual(rest(state), rest(copy), "memory, routines, plans, subjects, sets and visuals stay");
  assert.deepEqual(state.chats[1], copy.chats[1]);
  assert.equal(withMainThread(state), state, "still the one main thread");
});

test("a cleared thread stays cleared on the VPS, and what it did since still arrives", () => {
  const state = { ...clearMainThread(workspace(), 99).state, vpsSync: { id: "w", seq: 1 } };
  const op = (seq: number, id: string) => ({ seq, at: 100, by: "worker" as const, t: "msg" as const, chat: { id: "main", kind: "main" }, message: { id, role: "assistant", content: id, at: 100 } });
  const copy = mergePushed(leanState(state) as Record<string, any>, { id: "w", ops: [op(1, "m2"), op(2, "new")], last: 2 });
  assert.deepEqual(copy.chats.find((c: Chat) => c.kind === "main").messages.map((m: { id: string }) => m.id), ["new"]);
  assert.equal(copy.memory, "Engineering student");
  assert.equal(copy.automations.length, 1);
});

test("a summary being written while the thread is cleared is not put back", () => {
  const before = workspace(), job = { ids: ["m1", "m2"] };
  assert.equal(foldStillThere(before.chats[0].messages, job), true);
  assert.equal(foldStillThere(clearMainThread(before).state.chats[0].messages, job), false);
});
