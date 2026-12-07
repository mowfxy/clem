import test from "node:test";
import assert from "node:assert/strict";
import { onMainThread, reach, reaches, PRESENCE_TTL_MS } from "../core/presence.ts";
import { applyOps, applyPull, type WsBatch } from "../core/workspace/ops.ts";

test("presence: main thread in the focused window → app only; elsewhere → Telegram + toast; no desktop → Telegram only", () => {
  const now = 1_000_000;
  assert.equal(reach({ main: true, at: now - 1000 }, now), "app");
  assert.equal(reach({ main: false, at: now - 1000 }, now), "away");
  assert.equal(reach({ main: true, at: now - PRESENCE_TTL_MS - 1 }, now), "closed");
  assert.equal(reach(undefined, now), "closed");
  assert.deepEqual(["push", "telegram"].map((c) => reaches("app", c as "push")), [false, false]);
  assert.deepEqual(["push", "telegram"].map((c) => reaches("away", c as "push")), [true, true]);
  assert.deepEqual(["push", "telegram"].map((c) => reaches("closed", c as "push")), [false, true]);
  assert.equal(onMainThread({ focused: true, visible: true, view: "main" }), true);
  assert.equal(onMainThread({ focused: false, visible: true, view: "main" }), false, "another window focused");
  assert.equal(onMainThread({ focused: true, visible: true, minimized: true, view: "main" }), false);
  assert.equal(onMainThread({ focused: true, visible: true, view: "other" }), false, "another view");
  assert.equal(onMainThread({ focused: false, visible: false, view: "main" }), false, "tray");
});

test("sync: Telegram history from the VPS lands in order, once, and a briefing told on both sides shows once", () => {
  const main = { id: "main", kind: "main", title: "Clem", spaceId: null, updated: 100 };
  // The laptop said something at t=300 while the VPS (laptop off) had a Telegram exchange at t=200/210.
  const laptop = { chats: [{ ...main, messages: [{ id: "a", role: "user", content: "hi", at: 100 }, { id: "d", role: "user", content: "from the app", at: 300 }] }] };
  const batch: WsBatch = { id: "w1", last: 4, ops: [
    { seq: 1, at: 200, by: "worker", t: "msg", chat: main, message: { id: "b", role: "user", content: "exam is on the 3rd", at: 200, via: "telegram" } },
    { seq: 2, at: 210, by: "worker", t: "msg", chat: main, message: { id: "c", role: "assistant", content: "Noted.", at: 210 } },
    { seq: 3, at: 250, by: "worker", t: "msg", chat: main, message: { id: "own-x", role: "assistant", content: "Quiz 2 tomorrow.", at: 250, own: "reminders:k" } },
    { seq: 4, at: 210, by: "worker", t: "msg", chat: main, message: { id: "c", role: "assistant", content: "Noted.", at: 210 } },
  ] };
  const pulled = applyPull(laptop as any, batch);
  assert.deepEqual(pulled.chats[0].messages.map((m: any) => m.id), ["a", "b", "c", "own-x", "d"], "in the order said, no duplicates");
  assert.deepEqual(pulled.vpsSync, { id: "w1", seq: 4 });
  assert.equal(applyPull(pulled, batch), pulled, "pulling again changes nothing");
  // The same briefing told by the laptop under another id while apart: kept once.
  const again = applyOps(pulled, [{ at: 260, by: "desktop", t: "msg", chat: main, message: { id: "own-y", role: "assistant", content: "Quiz 2 tomorrow.", at: 251, own: "reminders:k" } }]);
  assert.equal(again.chats[0].messages.filter((m: any) => m.own === "reminders:k").length, 1);
});

test("sync: the memory note edited on both sides while apart keeps both edits", async () => {
  const { mergeNote, diffOps, mergePushed } = await import("../core/workspace/ops.ts");
  const base = "Name: Sam\nTarget GPA: 3.0\nPrefers short answers";
  const pc = "Name: Sam\nTarget GPA: 3.3\nPrefers short answers";      // changed the GPA on the PC
  const vps = "Name: Sam\nTarget GPA: 3.0\nPrefers short answers\nMorning person"; // added a line on Telegram
  const merged = mergeNote(pc, vps, base);
  assert.equal(merged, "Name: Sam\nTarget GPA: 3.3\nPrefers short answers\nMorning person");
  assert.equal(mergeNote(merged, vps, base), merged, "applying it again changes nothing");
  assert.equal(mergeNote(base, vps, base), vps, "only the other side changed: theirs");
  assert.equal(mergeNote(pc, vps), vps, "an older side without a base: as before");
  assert.equal(mergeNote("a\nb\nc", "a\nc", "a\nb\nc"), "a\nc", "a line removed there is removed");
  // Through the operations: the worker's edit carries its base, and the desktop's push keeps both.
  const ops = diffOps({ memory: base }, { memory: vps }, 10, "worker").map((o, i) => ({ ...o, seq: i + 1 }));
  assert.equal((ops[0] as any).base, base);
  assert.equal((mergePushed({ memory: pc } as any, { id: "w", ops, last: ops.length }) as any).memory, merged);
});
