// A subject's own memory of the student (desktop/memory.ts SUBJECT_TOPICS): learned quietly from the exchange, sent whole
// with every message in that subject, kept out of other subjects, and the live course standing its chats carry
// (core/guc/subject-standing.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SUBJECT_EVERY, SUBJECT_TOPICS, TUTOR_HEADING, isLearnerTopic, learnMemories, memoryLines, parseExtraction, retrieveMemory, studySignal, subjectLearning, topicGuide, worthLearning,
  type MemoryState,
} from "../desktop/memory.ts";
import { topicKey, topicName, notesOf } from "../core/memory-topics.ts";
import { comingUp, standingNote, STANDING_DAYS } from "../core/guc/subject-standing.ts";
import type { HubDeadline } from "../core/guc/hub.ts";

const NOW = "2026-11-20T10:00:00.000Z";
const empty = (): MemoryState => ({ enabled: true, records: [] });
const inSubject = (id: string, now = NOW) => ({ scope: "subject:" + id, sourceId: "chat:" + id + "-1", explicit: false as const, now });
const topics = (s: MemoryState, scope: string) => Object.fromEntries(s.records.filter((m) => m.scope === scope && !m.supersededBy).map((m) => [topicName(m.key), notesOf(m.text)]));

/** Learned in two sessions (two chats): what a weak or strong spot needs before Clem keeps it. */
const twice = (s: MemoryState, items: Parameters<typeof learnMemories>[1], id: string, now = NOW) =>
  learnMemories(learnMemories(s, items, inSubject(id, now)), items, { ...inSubject(id, now), sourceId: "chat:" + id + "-2" });
/** A subject where the student has been studying for a while. */
function studied() {
  let s = twice(empty(), [
    { key: "Weak spots", text: "chain rule: forgets inner derivative", kind: "fact", about: "space" },
    { key: "Weak spots", text: "integration by parts: LIATE order", kind: "fact", about: "space" },
    { key: "Strong spots", text: "limits", kind: "fact", about: "space" },
    { key: "How to explain", text: "worked example first", kind: "preference", about: "space" },
    { key: "Exams", text: "Midterm: Nov 30, ch 1-4", kind: "fact", about: "space", until: "2026-11-30" },
    { key: "Taylor series", text: "radius of convergence covered in tutorial 7", kind: "fact", about: "space" },
  ], "calc");
  // Another subject, and something about the person everywhere.
  s = twice(s, [{ key: "Weak spots", text: "pointer arithmetic", kind: "fact", about: "space" }], "csen");
  s = learnMemories(s, [{ key: "Studies", text: "3rd-year engineering", kind: "fact", about: "user" }], inSubject("calc"));
  return s;
}

test("what the subject learns goes under its fixed topics, in that subject only", () => {
  const s = studied();
  const calc = topics(s, "subject:calc");
  assert.deepEqual(calc["Weak spots"], ["chain rule: forgets inner derivative", "integration by parts: LIATE order"]);
  assert.deepEqual(calc["Strong spots"], ["limits"]);
  assert.deepEqual(topics(s, "subject:csen")["Weak spots"], ["pointer arithmetic"]);
  assert.ok(!("Studies" in calc), "facts about the person stay the person's");
  assert.ok(SUBJECT_TOPICS.every((t) => isLearnerTopic(topicKey(t, false))));
  assert.ok(isLearnerTopic(topicKey("Weak spots (2)", false)), "a full topic's second part is still the same picture");
  assert.ok(!isLearnerTopic(topicKey("Taylor series", false)));
});

test("a weak spot the student now handles moves to the strong spots", () => {
  let s = studied();
  const handled = [{ key: "Strong spots", text: "chain rule", kind: "fact" as const, about: "space" as const, replaces: "chain rule: forgets inner derivative" }];
  s = learnMemories(s, handled, inSubject("calc", "2026-11-25T10:00:00.000Z"));
  let calc = topics(s, "subject:calc");
  assert.deepEqual(calc["Weak spots"], ["integration by parts: LIATE order"], "the weak spot goes at once");
  assert.deepEqual(calc["Strong spots"], ["limits"], "one right answer is not yet a strength");
  s = learnMemories(s, handled, { ...inSubject("calc", "2026-11-27T10:00:00.000Z"), sourceId: "chat:calc-9" });
  calc = topics(s, "subject:calc");
  assert.deepEqual(calc["Strong spots"], ["limits", "chain rule"], "seen in a second session, it is kept");
});

test("the subject's picture of the student goes whole with every message there, whatever is asked", () => {
  const s = studied();
  // Nothing in "quiz me" names a weak spot, an exam or the explaining style.
  const sent = retrieveMemory(s, "subject:calc", "can you quiz me?", { now: Date.parse(NOW) });
  const text = memoryLines(sent, "subject:calc");
  for (const note of ["chain rule: forgets inner derivative", "integration by parts: LIATE order", "limits", "worked example first", "Midterm: Nov 30, ch 1-4", "3rd-year engineering"])
    assert.ok(text.includes(note), note);
  const tutoring = text.indexOf(TUTOR_HEADING + ":\n");
  assert.ok(tutoring >= 0 && text.indexOf("\n- Weak spots:", tutoring) > tutoring, "under the tutoring heading");
  assert.match(TUTOR_HEADING, /weak spot.*short question/);
  assert.match(TUTOR_HEADING, /strong spots brief/);
  assert.match(TUTOR_HEADING, /next exam/);
  // Another subject's weak spots never come along.
  assert.ok(!text.includes("pointer arithmetic"));
  // A past exam no longer goes.
  const later = memoryLines(retrieveMemory(s, "subject:calc", "quiz me", { now: Date.parse("2026-12-02T10:00:00.000Z") }), "subject:calc");
  assert.ok(!later.includes("Midterm: Nov 30"));
  // Outside the subject (the main thread) none of it is sent.
  const main = memoryLines(retrieveMemory(s, "user:me", "quiz me on chain rule", { now: Date.parse(NOW) }), "user:me");
  assert.ok(!main.includes("forgets inner derivative") && main.includes("3rd-year engineering"));
});

test("a big picture still fits the budget, newest notes first", () => {
  const notes = Array.from({ length: 40 }, (_, i) => ({ key: "Weak spots", text: `concept ${i}: mixes up step ${i}`, kind: "fact" as const, about: "space" as const, kept: true }));
  const s = learnMemories(empty(), notes, inSubject("big"));
  const sent = retrieveMemory(s, "subject:big", "hello", { budget: 600, now: Date.parse(NOW) });
  const size = sent.reduce((n, m) => n + m.text.length, 0);
  assert.ok(size > 0 && size <= 600, String(size));
  assert.ok(sent.some((m) => m.text.includes("concept 39")), "the newest weak spots are kept");
});

test("in a subject, how the student is doing is worth a memory pass; elsewhere it is not", () => {
  for (const t of ["I don't get why the inner derivative is there", "is this right? x = 4", "this is confusing", "ok that makes sense now", "can you give me an example", "I'm going through lecture 5", "مش فاهم الجزء ده"])
    assert.ok(studySignal(t) && worthLearning(t, "subject:calc"), t);
  assert.ok(!worthLearning("can you give me an example", "project:site"), "outside a subject only the usual gate applies");
  assert.ok(!worthLearning("explain entropy", "chat:x"));
  // A plain request in a subject still updates the picture every few messages.
  assert.ok(!worthLearning("explain entropy", "subject:calc", 1));
  assert.ok(worthLearning("explain entropy", "subject:calc", SUBJECT_EVERY));
  assert.ok(!worthLearning("explain entropy", "chat:x", SUBJECT_EVERY));
});

test("the subject pass asks for the tutor's picture and reads the answer the model gives", () => {
  assert.match(topicGuide("subject:calc"), /"Weak spots", "Strong spots", "How to explain", "Exams"/);
  for (const t of SUBJECT_TOPICS) assert.ok(subjectLearning.includes(`"${t}"`), t);
  assert.match(subjectLearning, /Never note marks or grades/);
  assert.match(subjectLearning, /never because they asked about it or asked for an explanation once/);
  assert.match(subjectLearning, /Never note what they are working through now/);
  assert.ok(!SUBJECT_TOPICS.includes("Studying" as never), "what they study now is not a topic");
  const got = parseExtraction(JSON.stringify({ memories: [
    { topic: "Weak spots", note: "KVL: sign convention mixed up", kind: "fact", about: "space" },
    { topic: "How to explain", note: "intuition before formulas", kind: "preference", about: "space" },
  ] }));
  assert.deepEqual(got.map((m) => [m.key, m.kind, m.about]), [["Weak spots", "fact", "space"], ["How to explain", "preference", "space"]]);
});

const deadline = (over: Partial<HubDeadline>): HubDeadline => ({ id: "d", courseKey: "k", code: "MATH 201", title: "Quiz 3", due: "2026-11-23T08:00:00.000Z", source: "portal", ...over });

test("a linked subject's chat carries what is coming up and its grade plan", () => {
  const now = Date.parse(NOW);
  const list = [
    deadline({ id: "a", title: "Midterm", kind: "exam", due: "2026-11-30T09:00:00.000Z", covers: "ch 1-4", place: "Exam hall 3" }),
    deadline({ id: "b", title: "Quiz 3", kind: "quiz", due: "2026-11-23T08:00:00.000Z" }),
    deadline({ id: "c", title: "Old quiz", due: "2026-11-10T08:00:00.000Z" }),
    deadline({ id: "d", title: "Done sheet", due: "2026-11-25T08:00:00.000Z", done: true }),
    deadline({ id: "e", title: "Other course", code: "CSEN 701", due: "2026-11-24T08:00:00.000Z" }),
    deadline({ id: "f", title: "Far away", due: new Date(now + (STANDING_DAYS + 5) * 86_400_000).toISOString() }),
  ];
  assert.deepEqual(comingUp(list, "math201", now).map((d) => d.id), ["b", "a"]);
  const plan = "MATH 201 Calculus — grade plan (#/app/guc/planner/k)\n- Quizzes 20%: Quiz 1 8/10 (portal); Quiz 2 open\nHighest possible: 92 (A). Secured: 21 (posted marks only).";
  const note = standingNote({ code: "MATH 201", deadlines: list, planner: plan, now });
  assert.match(note, /^Where the student stands in MATH 201 right now/);
  assert.match(note, /- Quiz 3 \(quiz\): Mon, Nov 23, in 3 days/);
  assert.match(note, /- Midterm \(exam\): Mon, Nov 30, in 10 days, covers ch 1-4, Exam hall 3/);
  assert.ok(!/Old quiz|Done sheet|Other course|Far away/.test(note));
  assert.ok(note.includes("Grade plan:\n" + plan));
  assert.match(note, /never recite it unasked/);
  // No plan yet and nothing coming: nothing is sent.
  assert.equal(standingNote({ code: "MATH 201", deadlines: [], planner: "MATH 201 Calculus: no grade plan yet (#/x). Set it up yourself…", now }), "");
  assert.match(standingNote({ code: "MATH 201", deadlines: [], planner: plan, now }), /Coming up: nothing in the next 45 days/);
});
