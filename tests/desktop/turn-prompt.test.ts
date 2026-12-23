import { test } from "node:test";
import assert from "node:assert/strict";
import { clipParts, joinParts, partMessages, partOf } from "../../core/message-parts.ts";
import { workspaceNote, workspaceParts } from "../../desktop/ai-workspace.ts";
import { sentAfter } from "../../desktop/chat-sessions.ts";
import { renderBlocks, type Block } from "../../desktop/context-blocks.ts";
import { requestSchema } from "../../desktop/contracts.ts";
import { kinetraExtraBlocks } from "../../desktop/kinetra-runtime.ts";
import { recipeText } from "../../desktop/kinetra-recipes.ts";
import { turnPrompt } from "../../desktop/turn-prompt.ts";
import { chats, runChat } from "../../scripts/bench-usage.ts";

const ask = (content: string) => ({ role: "user", content });
const turn = (parts: Record<string, string>, blocks: Block[] = [], extra: { role: string; content: string }[] = []) =>
  turnPrompt({ messages: [{ role: "system", content: "RULES" }, ...partMessages(Object.entries(parts).map(([part, text]) => ({ part, text })), true), ...extra, ask("hi")], blocks, rulesInSystem: true });

test("a new session reads the same prompt, byte for byte, whether its guides go as one text or in parts", () => {
  for (const chat of chats) {
    const one = runChat(chat, false), parts = runChat(chat, true);
    for (const [i, row] of one.rows.entries()) assert.equal(parts.rows[i].fresh, row.fresh, `${chat.name}, message ${i + 1}`);
    assert.ok(parts.sent < one.sent, chat.name);
  }
});

test("over a chat, everything a message needs has been sent word for word, each version once", () => {
  for (const chat of chats) {
    let session = "";
    for (const row of runChat(chat, true).rows) {
      session += row.prompt + "\n";
      // Every line of what a new session would be sent is in what this one has (the conversation it wrote itself aside).
      for (const line of row.fresh.replace(/<clem-conversation>[\s\S]*?<\/clem-conversation>/, "").split("\n")) assert.ok(session.includes(line), `${chat.name}: ${line.slice(0, 80)}`);
    }
  }
});

test("only the part that changed goes again, and the ones that still apply are named", () => {
  const first = turn({ GUC: "GUC GUIDE", title: "NO TITLE" }), sent = sentAfter([], first.prints);
  assert.match(first.fresh, /GUC GUIDE\n\nNO TITLE/);
  const second = turn({ GUC: "GUC GUIDE", title: "TITLED" }), next = second.continuation(sent);
  assert.ok(next.includes("TITLED") && !next.includes("GUC GUIDE"));
  assert.match(next, /unchanged since you got them earlier in this conversation: GUC\./);
  // Nothing changed: the message alone.
  assert.equal(second.continuation(sentAfter(sent, second.prints)), "<clem-request>\nhi\n</clem-request>");
  // Back to an earlier version: it is sent again, as the last one received is another.
  assert.ok(first.continuation(sentAfter(sent, second.prints)).includes("NO TITLE"));
  // A guide this message doesn't need, then one that does: it is named, not repeated.
  const without = turn({ title: "TITLED" }), after = sentAfter(sentAfter(sent, second.prints), without.prints), again = second.continuation(after);
  assert.ok(!again.includes("GUC GUIDE") && again.includes("earlier in this conversation: GUC; title."));
  // A compacted session holds none of it any more: everything goes again.
  assert.match(second.continuation(new Set()), /GUC GUIDE\n\nTITLED/);
});

test("a kept session is told once when a file or folder is no longer there", () => {
  const open = turn({ "the file open beside the chat": "a.pdf is open" }, [{ part: "linked folders", text: "Notes: C:/n" }]);
  let sent = sentAfter([], open.prints);
  const closed = turn({}), said = closed.continuation(sent);
  assert.match(said, /No longer the case: the file open beside the chat; linked folders\./);
  sent = sentAfter(sent, closed.prints);
  assert.equal(closed.continuation(sent), "<clem-request>\nhi\n</clem-request>");
  assert.ok(open.continuation(sent).includes("a.pdf is open") && open.continuation(sent).includes("Notes: C:/n"));
});

test("a brief of the older turns goes to a new or compacted session, not to one that has them", () => {
  const brief = [{ role: "system", content: "Conversation brief (9 earlier turns)" }], sent = sentAfter([], turn({ a: "A" }).prints);
  const t = turn({ a: "A" }, [], brief);
  assert.ok(t.fresh.includes("Conversation brief"));
  assert.ok(!t.continuation(sent).includes("Conversation brief"));
  assert.ok(t.continuation(new Set()).includes("Conversation brief"));
});

test("figure recipes and the folder note split without changing what they say", () => {
  const all = kinetraExtraBlocks("Draw this", false, { pictures: true });
  assert.ok(renderBlocks(all).includes(recipeText()));
  assert.equal(renderBlocks([...all.slice(0, 1), { part: "x", text: "GUIDE" }]).split("KINETRA FIGURE RECIPES").length, 2);
  const args = ["C:/w", ["Subjects/A/1.pdf", "Subjects/A/2.pdf"], ["Subjects/A/1.pdf"], { here: "Subjects/A", lane: "c" }] as const;
  const note = workspaceParts(args[0], [...args[1]], [...args[2]], args[3]);
  assert.equal(workspaceNote(args[0], [...args[1]], [...args[2]], args[3]), joinParts(note));
  assert.equal(new Set(note.map((p) => p.part)).size, note.length);
});

test("parts are cut where their joined text would be", () => {
  const parts = [...partOf("a", "x".repeat(50)), ...partOf("b", "y".repeat(50)), ...partOf("none", " ")];
  const clip = (t: string, max: number) => (t.length <= max ? t : t.slice(0, Math.max(0, max - 1)) + "…");
  assert.equal(parts.length, 2);
  for (const max of [0, 10, 49, 53, 60, 101, 102, 200]) assert.equal(joinParts(clipParts(parts, max, clip)), clip(joinParts(parts), max).trimEnd(), String(max));
});

test("the request keeps each part's name on its way to the AI", () => {
  const parsed = requestSchema.parse({ action: "chat", id: "11111111-1111-4111-8111-111111111111", scope: "user:me", messages: [...partMessages(partOf("GUC", "G"), true), ask("hi")] }) as { messages: { part?: string }[] };
  assert.equal(parsed.messages[0].part, "GUC");
  assert.deepEqual(partMessages([...partOf("a", "A"), ...partOf("b", "B")], false), [{ role: "system", content: "A\n\nB" }]);
});
