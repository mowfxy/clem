// Memory of where the person stands this term (desktop/memory.ts): kept when said in passing, sent with every request,
// and folded into a few lines when GUC moves to a new term.
import { test } from "node:test";
import assert from "node:assert/strict";
import { learnMemories, memoryLines, mentionsSelf, parseRollover, PROFILE_SCOPE, profileMemoryText, retrieveMemory, rolloverSemester, semesterNotes, termStanding, type MemoryState } from "../desktop/memory.ts";
import { topicName } from "../core/memory-topics.ts";

const empty = (): MemoryState => ({ enabled: true, records: [] });
const NOW = "2026-11-08T10:00:00.000Z";

test("a quiz they'll miss, a mark they got, a group: worth a memory pass; a plain request is not", () => {
  for (const t of ["I'll miss quiz 2 in CSEN 701", "i will miss the midterm for physics", "I missed lab 3", "I won't be able to attend the quiz on Sunday", "I got 8/10 in quiz 1", "I'm excused from the final", "I dropped the math course", "I'm in tutorial T14", "quiz 2 I missed it", "هغيب الكويز التاني", "I'm missing quiz 2 tomorrow", "I'll be missing the quiz", "I was sick and missed quiz 2", "I can't come to the quiz", "I wasn't at the midterm", "I got 8 in quiz 1"])
    assert.ok(termStanding(t) && mentionsSelf(t), t);
  for (const t of ["what do I need in the final?", "summarise lecture 3", "make a study plan for quiz 2"])
    assert.ok(!termStanding(t), t);
});

test("'This semester' notes belong to the person whichever chat they came from, and end with the term", () => {
  const s = learnMemories(empty(), [{ key: "This semester", text: "CSEN 701 quiz 2: will miss", kind: "fact", about: "space" }], { scope: "subject:emb", sourceId: "chat:1", explicit: false, now: NOW });
  const rec = s.records.find((m) => topicName(m.key) === "This semester")!;
  assert.equal(rec.scope, PROFILE_SCOPE);
  assert.ok(rec.expiresAt && rec.expiresAt.startsWith("2027-04"), "about 150 days on: " + rec.expiresAt);
});

test("this term's notes go with every request, even one that doesn't name them", () => {
  let s = learnMemories(empty(), [{ key: "This semester", text: "CSEN 701 quiz 2: will miss", kind: "fact", about: "user" }], { scope: "chat:x", sourceId: "chat:1", explicit: false, now: NOW });
  // A crowd of other profile notes that would otherwise fill the profile share.
  s = learnMemories(s, Array.from({ length: 30 }, (_, i) => ({ key: "Background " + i, text: `fact number ${i} about hobbies and things ${"x".repeat(60)}`, kind: "fact" as const, about: "user" as const })), { scope: "chat:x", sourceId: "chat:1", explicit: true, now: NOW });
  const got = retrieveMemory(s, "chat:x", "what do I need in the final to get an A?", { now: Date.parse(NOW) });
  assert.ok(got.some((m) => /quiz 2: will miss/.test(m.text)), "the term's standing is sent");
  assert.match(memoryLines(got, "chat:x"), /This semester: (?:inferred: )?CSEN 701 quiz 2: will miss/);
  assert.match(profileMemoryText(s, Date.parse(NOW)), /quiz 2: will miss/, "the VPS agent gets it too");
});

test("a new term: last term's standing folds into a few kept lines; the rest of memory is untouched", () => {
  let s = learnMemories(empty(), [
    { key: "This semester", text: "CSEN 701 quiz 2: will miss", kind: "fact", about: "user" },
    { key: "This semester", text: "MATH 203: dropped, retake next year", kind: "fact", about: "user" },
    { key: "Studies", text: "3rd-year computer engineering", kind: "fact", about: "user" },
  ], { scope: "chat:x", sourceId: "chat:1", explicit: true, now: NOW });
  assert.equal(semesterNotes(s, Date.parse(NOW)).length, 2);
  assert.deepEqual(parseRollover('```json\n{"notes":["Winter 2026: dropped MATH 203, retake later"]}\n```'), ["Winter 2026: dropped MATH 203, retake later"]);
  assert.deepEqual(parseRollover("not json"), []);
  s = rolloverSemester(s, ["Winter 2026: dropped MATH 203, retake later"]);
  assert.equal(semesterNotes(s).length, 0, "this term's topic is gone");
  const topics = s.records.map((m) => topicName(m.key) + ": " + m.text);
  assert.ok(topics.some((t) => /^Past semesters: Winter 2026: dropped MATH 203/.test(t)), topics.join(" | "));
  assert.ok(topics.some((t) => /^Studies: 3rd-year/.test(t)));
  assert.ok(!topics.some((t) => /quiz 2/.test(t)));
});
