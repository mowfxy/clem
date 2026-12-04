import test from "node:test";
import assert from "node:assert/strict";
import {
  PROFILE_SCOPE, UNMATCHED_PROFILE_NOTES, addMemory, extractionInstructions, learnMemories, mayConcernUser, memoryLines, retrieveMemory, type Learned, type MemoryState,
} from "../../desktop/memory.ts";
import { notesOf, sameSlot, topicName } from "../../core/memory-topics.ts";

const base: MemoryState = { enabled: true, records: [] };
const at = (day: number) => `2026-09-${String(day).padStart(2, "0")}T10:00:00.000Z`;
const learn = (state: MemoryState, items: Learned[], day: number, scope = "chat:main") => learnMemories(state, items, { scope, sourceId: "chat:" + day, explicit: false, now: at(day) });
const user = (key: string, text: string, extra: Partial<Learned> = {}): Learned => ({ key, text, kind: "fact", about: "user", ...extra });
const notesSent = (state: MemoryState, query: string, scope = "chat:main") => retrieveMemory(state, scope, query, { now: Date.parse(at(28)) }).flatMap((m) => notesOf(m.text));
const allNotes = (s: MemoryState) => s.records.filter((m) => !m.supersededBy).flatMap((m) => notesOf(m.text));

/** A student's memory after a few weeks of chatting: what a grade-planner user typically has. */
function student() {
  let s = base;
  s = learn(s, [user("Studies", "3rd-year computer science at GUC"), user("Studies", "tutorial group T14")], 1);
  s = learn(s, [user("Exams", "DSA midterm: Oct 22"), user("Exams", "Networks midterm: Oct 25"), user("Exams", "Physics final: Dec 20")], 2);
  s = learn(s, [user("Goals", "Target GPA: 3.3"), user("Goals", "internship at a fintech next summer")], 3);
  s = learn(s, [user("People", "Dr. Hana: CSEN 701 lecturer"), user("People", "Omar: study partner")], 4);
  s = learn(s, [user("Background", "lives in Cairo"), user("Background", "commutes 1h each way"), user("Background", "works part-time at a cafe"), user("Background", "plays football on Fridays"), user("Background", "native Arabic speaker"), user("Background", "has a younger brother"), user("Background", "uses a Windows laptop")], 5);
  s = learnMemories(s, [{ key: "Answer style", text: "short answers", kind: "preference", about: "user" }], { scope: "chat:main", sourceId: "chat:6", explicit: "preferences", now: at(6) });
  s = learn(s, [user("This semester", "CSEN 701 quiz 2: will miss")], 7);
  return s;
}

test("recall sends the notes that match the message, not whole topics", () => {
  const s = student();
  const sent = notesSent(s, "when is my DSA midterm?");
  assert.ok(sent.includes("DSA midterm: Oct 22"));
  assert.ok(!sent.includes("Physics final: Dec 20"), "an exam the message does not name stays out");
  assert.ok(!sent.includes("Networks midterm: Oct 25"), "a note sharing only a common word stays out");
  // This term's standing and how they want answers go with every message.
  assert.ok(sent.includes("CSEN 701 quiz 2: will miss"));
  assert.ok(sent.includes("short answers"));
});

test("a course code matches however it is written", () => {
  const s = student();
  for (const q of ["who teaches csen701?", "who teaches CSEN-701", "CSEN 701 lecturer?"]) assert.ok(notesSent(s, q).includes("Dr. Hana: CSEN 701 lecturer"), q);
});

test("a topic the message names goes whole; one that matches nothing sends only its newest notes", () => {
  const s = student();
  const exams = notesSent(s, "list my exams");
  assert.ok(["DSA midterm: Oct 22", "Networks midterm: Oct 25", "Physics final: Dec 20"].every((n) => exams.includes(n)));
  const background = notesSent(s, "explain recursion").filter((n) => allNotes(s).includes(n) && /Cairo|commutes|cafe|football|Arabic|brother|Windows/.test(n));
  assert.equal(background.length, 7, "who the person is (Background, Studies, Work, Language) goes whole");
  const goals = notesSent(s, "explain recursion").filter((n) => /GPA|internship|Hana|Omar/.test(n));
  assert.ok(goals.length <= 2 * UNMATCHED_PROFILE_NOTES);
  let many = s;
  for (let i = 0; i < 9; i++) many = learn(many, [user("Hobbies", `hobby number ${i}`)], 10 + i);
  const hobbies = notesSent(many, "explain recursion").filter((n) => /hobby number/.test(n));
  assert.ok(hobbies.length <= UNMATCHED_PROFILE_NOTES, `at most ${UNMATCHED_PROFILE_NOTES} unmatched notes, got ${hobbies.length}`);
  assert.ok(hobbies.includes("hobby number 8"), "the newest notes are the ones kept");
});

test("targeted recall sends far less than the whole memory", () => {
  let s = student();
  // A long-time user: 60 more facts across topics.
  for (let i = 0; i < 60; i++) s = learn(s, [user(["Studies", "Background", "Goals", "Projects"][i % 4], `fact number ${i} about thing${i}`)], 8 + (i % 20));
  const whole = allNotes(s).join("; ").length;
  const asked = memoryLines(retrieveMemory(s, "chat:main", "what do I need in the DSA final to pass?", { now: Date.parse(at(28)) }), "chat:main");
  assert.ok(asked.length < whole, `targeted ${asked.length} chars vs ${whole} stored`);
  assert.ok(asked.length <= 3600);
  assert.match(asked, /DSA midterm: Oct 22/);
  assert.match(asked, /CSEN 701 quiz 2: will miss/);
});

test("a new value replaces the old one even when the AI did not say what it replaces", () => {
  let s = student();
  s = learn(s, [user("Exams", "DSA midterm: Oct 29")], 10);
  assert.ok(allNotes(s).includes("DSA midterm: Oct 29"));
  assert.ok(!allNotes(s).includes("DSA midterm: Oct 22"), "the moved date is gone");
  assert.ok(allNotes(s).includes("Networks midterm: Oct 25"), "other exams stay");
  s = learn(s, [user("This semester", "CSEN 701 quiz 2: got 8/10")], 11);
  assert.deepEqual(allNotes(s).filter((n) => /quiz 2/.test(n)), ["CSEN 701 quiz 2: got 8/10"]);
  s = learn(s, [user("Goals", "Target GPA: 3.5")], 12);
  assert.deepEqual(allNotes(s).filter((n) => /GPA/.test(n)), ["Target GPA: 3.5"]);
  // Without a colon: the same words with another date.
  let t = learn(base, [user("Exams", "thesis defence Oct 22")], 1);
  t = learn(t, [user("Exams", "thesis defence Nov 3")], 2);
  assert.deepEqual(allNotes(t), ["thesis defence Nov 3"]);
  // What the person types in Memory updates the same way.
  t = addMemory(t, { scope: PROFILE_SCOPE, text: "Exams: thesis defence Nov 10", kind: "fact", sharedWith: [], source: "Typed in Memory" }, at(3));
  assert.deepEqual(allNotes(t), ["thesis defence Nov 10"]);
});

test("different things that only look alike both stay", () => {
  assert.equal(sameSlot("Quiz 1: 8/10", "Quiz 2: 9/10"), false);
  assert.equal(sameSlot("Physics 3 Oct 25", "Physics 4 Oct 25"), false);
  assert.equal(sameSlot("Goal: internship", "Goal: GPA 3.5"), false, "a one-word label is too broad to replace by");
  assert.equal(sameSlot("lab Oct 3", "lab Oct 10"), false, "one word left is too little to know it is the same lab");
  assert.equal(sameSlot("DSA midterm Oct 22", "DSA midterm Oct 22"), false);
  assert.equal(sameSlot("DSA midterm: Oct 22", "DSA midterm: Oct 25"), true);
  // Labels that can hold two values at once keep both.
  assert.equal(sameSlot("Study partner: Omar", "Study partner: Ali"), false);
  assert.equal(sameSlot("Office hours: Sun 2pm", "Office hours: Tue 4pm"), false);
  assert.equal(sameSlot("Group project: X", "Group project: Y"), false);
  assert.equal(sameSlot("office hours Sunday", "office hours Tuesday"), false, "a weekday is not a date");
  let partners = learn(base, [user("People", "Study partner: Omar")], 1);
  partners = learn(partners, [user("People", "Study partner: Ali")], 2);
  assert.deepEqual(allNotes(partners), ["Study partner: Omar", "Study partner: Ali"]);
  let s = learn(base, [user("This semester", "CSEN 701 quiz 1: got 7/10")], 1);
  s = learn(s, [user("This semester", "CSEN 701 quiz 2: got 9/10")], 2);
  assert.equal(allNotes(s).length, 2);
  // Two dates said in one message are two notes.
  const both = learn(base, [user("Exams", "thesis defence Oct 22"), user("Exams", "thesis defence Oct 25")], 1);
  assert.equal(allNotes(both).length, 2);
});

test("memory survives a restart: what is saved is plain data, read back the same", () => {
  const s = student();
  const reloaded = JSON.parse(JSON.stringify(s)) as MemoryState;
  assert.deepEqual(notesSent(reloaded, "DSA midterm"), notesSent(s, "DSA midterm"));
});

test("no false recall: a project's facts stay out of other places; an unrelated message brings only each topic's newest notes", () => {
  let s = student();
  s = learn(s, [{ key: "Launch date", text: "launch: Dec 3", kind: "fact", about: "space" }], 9, "project:app");
  assert.ok(!notesSent(s, "when is the launch?").includes("launch: Dec 3"), "the main thread does not see a project's own memory");
  assert.ok(notesSent(s, "when is the launch?", "project:app").includes("launch: Dec 3"));
  for (let i = 0; i < 8; i++) s = learn(s, [user("Exams", `course${i} oral exam: room ${i}`)], 10 + i);
  const sent = notesSent(s, "what is the capital of France?");
  assert.ok(!sent.includes("DSA midterm: Oct 22"), "an older exam the message does not name stays out");
});

test("the memory pass skips questions and requests, and still runs for what tells Clem something", () => {
  for (const ask of ["what do I need in the final?", "when is my exam?", "show my grades", "can you open my notes", "how many absences do I have left?", "explain entropy with an example", "ok thanks", "Help me plan my week.", "Can I still pass DSA, given my marks?"])
    assert.equal(mayConcernUser(ask), false, ask);
  for (const tell of ["I'm 3rd year now", "my exam moved to Friday", "forget that I'm vegetarian", "what do I need if I missed quiz 2?", "the DSA midterm was moved to Oct 29", "Dr. Hana teaches CSEN 701", "actually it's on the 25th", "I prefer short answers", "remember: my TA is Omar", "my midterm went badly. what now?", "can you save this to the project memory?", "from now on answer in Arabic", "أنا في سنة تالتة", "I'm a 3rd-year CS student at GUC, can you help me with DSA?", "My exam is on the 22nd, what should I revise?"])
    assert.equal(mayConcernUser(tell), true, tell);
});

test("the extraction asks for people, targets, decisions and values that can change", () => {
  assert.match(extractionInstructions, /Target GPA/);
  assert.match(extractionInstructions, /Dr\. Hana: CSEN 701 lecturer/);
  assert.match(extractionInstructions, /decisions about their studies/);
  assert.match(extractionInstructions, /"what: value"/);
});

test("a matching topic too big for what is left still sends its newest notes", () => {
  let s = base;
  for (let i = 0; i < 30; i++) s = learn(s, [user("Exams", `exam ${i} room B${i} seat ${i * 3} midterm`)], 1 + (i % 25));
  const sent = retrieveMemory(s, "chat:main", "midterm room", { budget: 300, now: Date.parse(at(28)) });
  assert.ok(sent.length >= 1);
  assert.ok(sent.every((m) => topicName(m.key).startsWith("Exams")));
  assert.ok(sent.reduce((n, m) => n + m.text.length, 0) <= 300);
});
