// What scripts/bench-mind.ts measures with a live model, kept here by what can be checked without one: what Clem reads
// when it speaks by itself, what it remembers on Telegram, and what a busy day's notes are written from.
import test from "node:test";
import assert from "node:assert/strict";
import { WATCH_GUIDE } from "../core/proactivity/watches.ts";
import { TELEGRAM_GUIDE } from "../core/telegram/guide.ts";
import { GUC_GUIDE } from "../core/guc/ai-tools.ts";
import { briefText, ownGuide, recentTurns, telegramGuide, telegramPrompt } from "../core/telegram/thread.ts";
import { foldPrompt, type FoldJob } from "../core/main-thread/fold.ts";
import { extractionInstructions, mayConcernUser, parseExtraction } from "../desktop/memory.ts";
import { ownTurn, telegramTurn, type ThreadDeps } from "../desktop/telegram-thread.ts";

const times = (text: string, part: string) => text.split(part).length - 1;
const NOW = Date.UTC(2026, 10, 15, 11);

function thread(messages: any[]) {
  let state: any = { spaces: [{ id: "math", name: "Math 301", kind: "subject", description: "", memory: "", sources: [] }], plans: [], files: [], studySets: [], automations: [], chats: [{ id: "main", kind: "main", title: "Clem", messages, updated: 1 }] };
  const sent: { system: string; user: string }[] = [];
  const deps = (answer: string): ThreadDeps<any> => ({
    ws: { state: () => state, change: (fn) => { state = fn(state); } },
    complete: async ({ system, user }) => { sent.push({ system, user }); return answer; },
    run: async () => ({}), clock: () => NOW,
  });
  return { sent, deps };
}

test("speaking by itself sends a short guide that still has every action a briefing needs", () => {
  const g = ownGuide();
  assert.ok(g.length < 8000, `${g.length} characters`);
  for (const action of ["guc.deadlines", "guc.announcements", "guc.mail", "guc.planner", "guc.correct", "guc.help", "clem.calendar", "clem.remind", "clem.unremind", "clem.study", "clem.undo", "edit.plan", "ws.subject"]) assert.ok(g.includes(action), action);
  assert.match(g, /NOTHING/);
});

test("Telegram's guide explains each thing once", () => {
  assert.ok(GUC_GUIDE.includes(WATCH_GUIDE) && GUC_GUIDE.includes(TELEGRAM_GUIDE), "the parts that were sent twice");
  const g = telegramGuide();
  assert.equal(times(g, WATCH_GUIDE), 1);
  assert.equal(times(g, TELEGRAM_GUIDE), 0);
  assert.match(g, /telegram\.sendFile/);
});

test("a briefing is sent without its drafts' second copy, and with everything else", async () => {
  const brief = "What it would tell them:\n- [notify] Quiz 1: 17/20.\n\nEach item in full (data):\n- new_grade: Quiz 1: 17/20\n\nTell them what matters.\nDrafts (JSON, facts only): [\"Quiz 1: 17/20.\"]";
  assert.equal(briefText(brief), brief.slice(0, brief.indexOf("\nDrafts (JSON")));
  assert.equal(briefText("No drafts here."), "No drafts here.");
  const t = thread([]);
  assert.equal((await ownTurn(t.deps("You got 17/20."), { key: "sweep:event:1", brief })).messages.length, 1);
  assert.match(t.sent[0].user, /Each item in full/);
  assert.doesNotMatch(t.sent[0].user, /Drafts \(JSON/);
});

test("Telegram recalls what was said before the recent conversation, with its day, and nothing when nothing is about it", async () => {
  const day = 86_400_000;
  const old = [{ id: "a", role: "user", content: "I lent Omar my calculator, he gives it back on Thursday", at: NOW - 9 * day }, { id: "b", role: "assistant", content: "Okay.", at: NOW - 9 * day }];
  const recent = Array.from({ length: 40 }, (_, i) => ({ id: "r" + i, role: i % 2 ? "assistant" : "user", content: i % 2 ? "Done." : "move the reading to the evening", at: NOW - day + i }));
  const t = thread([...old, ...recent]);
  await telegramTurn(t.deps("On Thursday."), "when do I get my calculator back?");
  assert.match(t.sent[0].user, /> \[Person, 2026-11-06\] I lent Omar my calculator/);
  assert.equal(times(t.sent[0].user, "I lent Omar my calculator"), 1);
  const other = thread([...old, ...recent]);
  await telegramTurn(other.deps("Hi."), "thanks!");
  assert.doesNotMatch(other.sent[0].user, /From earlier in this thread/);
});

test("the recent conversation: the person's words and the newest messages whole, Clem's older long answers shortened", () => {
  const long = "x".repeat(1200), messages = Array.from({ length: 20 }, (_, i) => ({ role: (i % 2 ? "assistant" : "user") as "user" | "assistant", content: i + long }));
  const turns = recentTurns(messages).split("\n\n");
  assert.equal(turns.length, 20);
  assert.ok(turns[0].endsWith("x") && turns[19].endsWith("x"));
  assert.ok(turns[1].endsWith("…") && turns[1].length < 520);
  assert.ok(telegramPrompt({ spaces: [], plans: [], history: messages, now: NOW, text: "hi" }).includes(turns[1]));
});

test("a busy day's notes are written from the whole day, its end included", () => {
  const job = { level: "day", texts: Array.from({ length: 120 }, (_, i) => (i % 2 ? "Clem: " + `answer ${i} ` + "y".repeat(1500) : `Person: message ${i} said this`)) } as unknown as FoldJob;
  const user = foldPrompt(job)[1].content;
  assert.ok(user.length < 25_500, `${user.length} characters`);
  for (let i = 0; i < 120; i += 2) assert.ok(user.includes(`Person: message ${i} said this`), `message ${i}`);
});

test("a note the AI kept is kept, even when its reply leaves out the kind", () => {
  const [note] = parseExtraction('{"memories":[{"topic":"Studies","note":"Mariam: circuits teaching assistant","about":"user"}]}');
  assert.deepEqual(note, { key: "Studies", text: "Mariam: circuits teaching assistant", kind: "fact", about: "user" });
  assert.equal(parseExtraction('{"memories":[{"topic":"Answer style","note":"no bullet points","kind":"preference","about":"user"}]}')[0].kind, "preference");
  assert.deepEqual(parseExtraction('{"memories":[{"topic":"Studies","note":"whose is it?"}]}'), [], "about whom still has to be said: a project's note must not become the person's");
});

test("a change someone else made, and going back to a language, reach the AI; plain requests still don't", () => {
  for (const tell of ["they moved me to tutorial T33 in math, not T29 anymore", "go back to English for all answers please, no more French"]) assert.ok(mayConcernUser(tell), tell);
  for (const ask of ["give me a hint only", "tell me what's due", "summarize lecture 3 for me", "can you move the reading to the evening", "show the open tasks"]) assert.ok(!mayConcernUser(ask), ask);
  assert.ok(extractionInstructions.length < 4600, "the memory guide stays short: it goes with every pass");
});
