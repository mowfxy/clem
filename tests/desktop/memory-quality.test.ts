// Memory keeps only what is worth sending with every request (desktop/memory.ts): what the student works through now, a
// weakness read from one question and a preference said twice never pile up, and what is sent stays bounded.
// The items below are what the extraction model really returned for these chats under the old rules.
import test from "node:test";
import assert from "node:assert/strict";
import {
  LEARNED_NOTES, MEMORY_BLOCK_CHARS, PROFILE_SCOPE, cleanMemory, dropPending, extractionInstructions, forgetChat, forgetWords, learnMemories, memoryLines, retrieveMemory, subjectLearning,
  type Learned, type Memory, type MemoryState,
} from "../../desktop/memory.ts";
import { notesOf, settle, topicKey, topicName, markFor } from "../../core/memory-topics.ts";

const empty = (): MemoryState => ({ enabled: true, records: [] });
const day = (n: number) => `2026-11-${String(n).padStart(2, "0")}T10:00:00.000Z`;
const learn = (s: MemoryState, items: Learned[], o: { scope?: string; chat: string; day: number; explicit?: boolean | "preferences" }) =>
  learnMemories(s, items, { scope: o.scope || "chat:main", sourceId: "chat:" + o.chat, explicit: o.explicit ?? false, now: day(o.day) });
const notes = (s: MemoryState) => s.records.filter((m) => !m.supersededBy).flatMap((m) => notesOf(m.text).map((n) => `${topicName(m.key)}: ${n}`));
const space = (topic: string, text: string, extra: Partial<Learned> = {}): Learned => ({ key: topicFor(topic), text, kind: "fact", about: "space", ...extra });
const user = (topic: string, text: string, extra: Partial<Learned> = {}): Learned => ({ key: topic, text, kind: "fact", about: "user", ...extra });
const topicFor = (t: string) => t;

test("“I'm on lecture 10” saves nothing, in a subject or about the person", () => {
  let s = empty();
  // A subject chat: the old subject pass filed it under "Studying"; the general pass under Studies or Current topic.
  s = learn(s, [space("Studying", "Lecture 10 slides", { until: "2026-12-01" })], { scope: "subject:calc", chat: "a", day: 1 });
  s = learn(s, [user("Studies", "learning lecture 10")], { scope: "subject:calc", chat: "a", day: 1 });
  s = learn(s, [user("Current topic", "lecture 10 of Calculus 2")], { chat: "b", day: 2 });
  s = learn(s, [space("Calc 2", "currently studying chapter 4")], { scope: "subject:calc", chat: "c", day: 3 });
  s = learn(s, [user("Studies", "asked about lecture 10 examples")], { chat: "d", day: 3 });
  s = learn(s, [user("Interests", "interested in recursion")], { chat: "d", day: 3 });
  assert.deepEqual(notes(s), []);
  // What is lasting still is kept beside it.
  s = learn(s, [user("Studies", "3rd-year engineering at GUC"), user("Studies", "working through lecture 10")], { chat: "e", day: 4 });
  assert.deepEqual(notes(s), ["Studies: 3rd-year engineering at GUC"]);
  // The person asking for it is their call: kept as they said it.
  s = learn(s, [user("Studies", "on lecture 10 of Calculus")], { chat: "f", day: 4, explicit: true });
  assert.ok(notes(s).includes("Studies: on lecture 10 of Calculus"));
});

test("one question about parametrization is not a weakness; the same struggle in a second session is", () => {
  const weak = space("Weak spots", "parametrization");
  let s = learn(empty(), [weak], { scope: "subject:calc", chat: "a", day: 1 });
  assert.deepEqual(notes(s), [], "one question saves nothing");
  // More of the same chat that day is still one session.
  s = learn(s, [space("Weak spots", "parametrization: sign of t")], { scope: "subject:calc", chat: "a", day: 1 });
  assert.deepEqual(notes(s), []);
  // A weakness phrased in another topic or about the person waits too.
  s = learn(s, [user("Studies", "weak in parametrization")], { scope: "subject:calc", chat: "a", day: 1 });
  s = learn(s, [space("Strong spots", "limits")], { scope: "subject:calc", chat: "a", day: 1 });
  assert.deepEqual(notes(s), []);
  assert.ok((s.pending || []).length >= 2, "noticed, not kept");
  // Nothing waiting is ever sent to the AI.
  assert.equal(memoryLines(retrieveMemory(s, "subject:calc", "parametrization", { now: Date.parse(day(1)) }), "subject:calc"), "");
  // Another chat, days later: the same concept goes wrong again. Now it is a pattern, kept once, learned from both chats.
  s = learn(s, [space("Weak spots", "parametrization: forgets to bound t")], { scope: "subject:calc", chat: "b", day: 5 });
  assert.deepEqual(notes(s), ["Weak spots: parametrization: forgets to bound t"]);
  const rec = s.records.find((m) => m.key === topicKey("Weak spots", false))!;
  assert.ok(rec.derivedFrom.some((d) => d.endsWith(":chat:a")) && rec.derivedFrom.some((d) => d.endsWith(":chat:b")));
  // Deleting one of the two chats leaves it (the other still shows it); a third mention adds nothing new.
  s = learn(s, [space("Weak spots", "parametrization: forgets to bound t")], { scope: "subject:calc", chat: "c", day: 9 });
  assert.equal(notes(s).length, 1);
  assert.equal(notes(forgetChat(s, "a")).length, 1);
});

test("the same preference said again, in other words, is kept once", () => {
  let s = empty();
  const said = ["short answers", "prefers short answers", "short replies", "Short answers."];
  said.forEach((text, i) => { s = learn(s, [{ key: i % 2 ? "Answer style" : "Style", text, kind: "preference", about: "user" }], { chat: "c" + i, day: 1 + i }); });
  assert.deepEqual(notes(s), ["Style: short answers"]);
  // Said as a standing instruction it is now kept, still once.
  s = learn(s, [{ key: "Answer style", text: "short answers", kind: "preference", about: "user" }], { chat: "c9", day: 9, explicit: "preferences" });
  assert.deepEqual(notes(s), ["Style: short answers"]);
  assert.equal(s.records[0].confirmed, true);
  // A wider note takes the narrower one's place; "no" and numbers keep notes apart.
  s = learn(s, [{ key: "Answer style", text: "short answers with one example", kind: "preference", about: "user" }], { chat: "d", day: 10 });
  assert.deepEqual(notes(s), ["Style: short answers with one example"]);
  s = learn(s, [{ key: "Answer style", text: "bullet points", kind: "preference", about: "user" }, { key: "Answer style", text: "no bullet points in code", kind: "preference", about: "user" }], { chat: "d", day: 10 });
  assert.equal(notes(s).filter((n) => /bullet/.test(n)).length, 2);
  let e = learn(empty(), [user("Exams", "DSA midterm: Oct 22"), user("Exams", "Networks midterm: Oct 25")], { chat: "x", day: 1 });
  assert.equal(notes(e).length, 2);
  e = learn(e, [user("Exams", "DSA midterm: Oct 29")], { chat: "y", day: 2 });
  assert.deepEqual(notes(e), ["Exams: Networks midterm: Oct 25", "Exams: DSA midterm: Oct 29"], "a moved date still replaces the old one");
});

test("what is sent with a request stays bounded however much is learned", () => {
  let s = empty();
  // A long-time user: hundreds of things noticed across months, many spaces, plus what they kept.
  for (let i = 0; i < 300; i++) s = learn(s, [user(["Background", "Goals", "Work", "Projects", "Hobbies"][i % 5], `detail ${i} about thing${i} and more words here`)], { chat: "p" + i, day: 1 + (i % 28) });
  for (let i = 0; i < 120; i++) s = learn(s, [space(["Entropy", "Ch 3 integrals", "Exam format"][i % 3], `course fact ${i} about item${i}`)], { scope: "subject:phys", chat: "q" + i, day: 1 + (i % 28) });
  for (let i = 0; i < 30; i++) s = learn(s, [{ key: "Answer style", text: `style rule ${i} with words`, kind: "preference", about: "user" }], { chat: "k" + i, day: 1, explicit: true });
  const learned = (scope: string) => s.records.filter((m) => m.scope === scope && !m.confirmed).reduce((n, m) => n + notesOf(m.text).length, 0);
  assert.ok(learned(PROFILE_SCOPE) <= LEARNED_NOTES.profile, String(learned(PROFILE_SCOPE)));
  assert.ok(learned("subject:phys") <= LEARNED_NOTES.space, String(learned("subject:phys")));
  for (const [scope, q] of [["subject:phys", "explain entropy again"], [PROFILE_SCOPE, ""], ["chat:main", "thing12 thing40 detail 299 style rule"], ["subject:phys", "course fact item3 item6 item9"]]) {
    const block = memoryLines(retrieveMemory(s, scope, q, { now: Date.parse(day(28)) }), scope);
    assert.ok(block.length > 0 && block.length <= MEMORY_BLOCK_CHARS, `${scope} “${q}”: ${block.length} chars`);
  }
  // Even handed everything at once, the block the model reads never passes the cap, and whole lines only.
  const all = s.records.filter((m) => !m.supersededBy) as Omit<Memory, "embedding">[];
  const block = memoryLines(all, "subject:phys");
  assert.ok(block.length <= MEMORY_BLOCK_CHARS, String(block.length));
  assert.ok(block.split("\n").every((l) => l.endsWith(":") || l.startsWith("- ") || /\):$/.test(l)));
});

/** A topic as memory saved before these rules holds it: notes learned from one chat each, or kept. */
function legacy(scope: string, topic: string, items: { note: string; from?: string[] }[], at = day(1), preference = false): Memory {
  const marks = items.flatMap((i) => (i.from || []).map((f) => markFor(i.note, undefined, f)!));
  return settle<Memory>({ id: crypto.randomUUID(), scope, key: topicKey(topic, preference), text: "", kind: "fact", confirmed: false, confidence: 0.7, source: { id: "chat:x", locator: "Learned from your message in a chat", at }, createdAt: at, updatedAt: at, derivedFrom: [], sharedWith: [] }, items.map((i) => i.note), marks);
}

test("the cleanup on upgrade prunes junk and keeps what is useful", () => {
  const before: MemoryState = { enabled: true, records: [
    legacy("subject:calc", "Studying", [{ note: "Lecture 10 slides", from: ["chat:a"] }, { note: "Sheet 3", from: ["chat:b"] }]),
    legacy("subject:calc", "Weak spots", [{ note: "parametrization", from: ["chat:a"] }, { note: "chain rule: forgets inner derivative", from: ["chat:a", "chat:b"] }, { note: "KVL: sign convention", from: [] }]),
    legacy(PROFILE_SCOPE, "Studies", [{ note: "3rd-year engineering", from: ["chat:a"] }, { note: "learning lecture 10", from: ["chat:a"] }, { note: "interested in recursion", from: ["chat:c"] }]),
    legacy(PROFILE_SCOPE, "Answer style", [{ note: "short answers", from: [] }], day(1), true),
    legacy(PROFILE_SCOPE, "Style", [{ note: "prefers short replies", from: ["chat:d"] }], day(2), true),
    legacy(PROFILE_SCOPE, "This semester", [{ note: "CSEN 701 quiz 2: will miss", from: ["chat:e"] }]),
    // Kept by the person: never touched, whatever it says.
    legacy("subject:phys", "Studying", [{ note: "Lecture 4 slides", from: [] }]),
  ] };
  const after = cleanMemory(before, day(20));
  assert.deepEqual(notes(after).sort(), [
    "Answer style: short answers",
    "Studies: 3rd-year engineering",
    "Studying: Lecture 4 slides",
    "This semester: CSEN 701 quiz 2: will miss",
    "Weak spots: KVL: sign convention",
    "Weak spots: chain rule: forgets inner derivative",
  ]);
  // The weakness seen once waits; one more session brings it back.
  assert.deepEqual(after.pending?.map((p) => p.note), ["parametrization"]);
  const back = learn(after, [space("Weak spots", "parametrization")], { scope: "subject:calc", chat: "z", day: 21 });
  assert.ok(notes(back).includes("Weak spots: parametrization"));
  // Running again changes nothing.
  assert.equal(cleanMemory(after, day(21)), after);
  assert.equal(cleanMemory(empty()).records.length, 0);
});

test("the cleanup reads one concept noted in several chats as a pattern, and clears older versions' plans and requests", () => {
  const before: MemoryState = { enabled: true, records: [
    // Saved by 0.3.67+ in two chats, in other words each time: a pattern, kept once with its newest wording.
    legacy("subject:calc", "Weak spots", [{ note: "parametrization", from: ["chat:a"] }, { note: "parametrization: forgets the radius", from: ["chat:g"] }]),
    // Shapes older versions saved: plans, one-off requests, hedged guesses.
    legacy(PROFILE_SCOPE, "Plans", [{ note: "study plan: calc Mon-Wed, quiz Thu", from: ["chat:f"] }]),
    legacy(PROFILE_SCOPE, "Studies", [{ note: "wants a study plan for this week", from: ["chat:f"] }, { note: "seems interested in graph theory", from: ["chat:k"] }, { note: "is probably studying chapter 5", from: ["chat:k"] }, { note: "2nd-year CS", from: ["chat:k"] }]),
    // An answer preference that starts with "wants" is not a request: it stays.
    legacy(PROFILE_SCOPE, "Answer style", [{ note: "wants a worked example first", from: ["chat:m"] }], day(1), true),
  ] };
  const after = cleanMemory(before, day(20));
  assert.deepEqual(notes(after).sort(), ["Answer style: wants a worked example first", "Studies: 2nd-year CS", "Weak spots: parametrization: forgets the radius"]);
  assert.equal(after.pending, undefined, "nothing left waiting: the pattern was already shown twice");
  // Learned from both chats now, so a second run keeps it, and deleting one chat does not take it.
  assert.equal(cleanMemory(after, day(21)), after);
  assert.ok(notes(forgetChat(after, "a")).includes("Weak spots: parametrization: forgets the radius"));
});

test("what waits to be seen again goes with its chat, when forgotten, and when memory is cleared", () => {
  let s = learn(empty(), [space("Weak spots", "parametrization")], { scope: "subject:calc", chat: "a", day: 1 });
  s = learn(s, [space("Weak spots", "eigenvalues")], { scope: "subject:calc", chat: "b", day: 1 });
  assert.equal(s.pending?.length, 2);
  assert.deepEqual((forgetChat(s, "a") as MemoryState).pending?.map((p) => p.note), ["eigenvalues"]);
  const asked = forgetWords(s, "subject:calc", ["parametrization"]);
  assert.deepEqual(asked.removed, ["parametrization"]);
  assert.deepEqual(asked.state.pending?.map((p) => p.note), ["eigenvalues"]);
  assert.equal((dropPending(s) as MemoryState).pending, undefined);
  assert.equal((dropPending(s, { scope: "subject:calc" }) as MemoryState).pending, undefined);
  assert.equal((dropPending(s, { scope: "subject:other" }) as MemoryState).pending?.length, 2);
  // Gone after 60 days without a second session.
  const later = learn(s, [space("Weak spots", "limits")], { scope: "subject:calc", chat: "c", day: 1 });
  const months = learnMemories(later, [space("Weak spots", "limits")], { scope: "subject:calc", sourceId: "chat:d", explicit: false, now: "2027-02-15T10:00:00.000Z" });
  assert.deepEqual(notes(months), [], "the first time is too long ago to count");
  assert.deepEqual(months.pending?.map((p) => [p.note, p.seen.length]), [["limits", 1]]);
});

test("the instructions say what is never worth keeping", () => {
  assert.match(extractionInstructions, /"learning lecture 10"/);
  assert.match(extractionInstructions, /one question or one attempt is not evidence of a weakness, a strength or an interest/);
  assert.match(extractionInstructions, /already syncs from the university portal/);
  assert.match(extractionInstructions, /restates the chat/);
  assert.match(extractionInstructions, /even in other words, add nothing/);
  assert.match(subjectLearning, /one question is not a weakness/);
  assert.match(subjectLearning, /two separate sessions/);
});
