// The switchable improvements to memory (core/memory-switches.ts): off, an AI is sent exactly what it was sent before;
// on, what each one adds. Everything here is made up.
import test from "node:test";
import assert from "node:assert/strict";
import { MEMORY_SWITCHES, memorySwitches } from "../../core/memory-switches.ts";
import { knownNow, learnJob, learnJobInto, learningPrompt, type LearnJob } from "../../desktop/memory-learn.ts";
import { KNOWN_CHARS, knownTopics, learnMemories, parseExtraction, PROFILE_SCOPE, type MemoryState } from "../../desktop/memory.ts";
import { isChosen, mergeTopicEdits, topicName } from "../../core/memory-topics.ts";
import { sentAfter } from "../../desktop/chat-sessions.ts";
import { turnPrompt } from "../../desktop/turn-prompt.ts";
import { cleanMemory, forgetWords, retrieveMemory } from "../../desktop/memory.ts";

const fact = (topic: string, note: string, more: object = {}) => ({ topic, note, kind: "fact", about: "user", ...more });
/** Memory holding these notes, each asked for by the person. */
export function remembering(notes: [topic: string, note: string, more?: object][], scope = PROFILE_SCOPE, from: MemoryState = { enabled: true, records: [] }) {
  return notes.reduce((s, [topic, note, more]) => learnMemories(s, parseExtraction(JSON.stringify({ memories: [fact(topic, note, more)] })), { scope, sourceId: "chat:a", explicit: true }), from);
}

test("every switch is off unless its variable is 1", () => {
  assert.deepEqual(memorySwitches({}), {});
  assert.deepEqual(memorySwitches(Object.fromEntries(Object.values(MEMORY_SWITCHES).map((k) => [k, "0"]))), {});
  assert.deepEqual(memorySwitches({ CLEM_MEMORY_KNOWN: "1" }), { known: true });
});

test("known: the learning AI sees a long topic's newest notes, and off, what it saw before", () => {
  const subjects = ["Algebra", "Biology", "Chemistry", "Drawing", "Economics", "French", "Geology", "History", "Italian", "Journalism", "Korean", "Latin"];
  const state = remembering(subjects.map((s, i) => ["Exams", `${s} final exam hall: building ${i + 1}`]));
  const job = learnJob({ id: "1", event: "1", scope: PROFILE_SCOPE, source: "chat:a", message: "My Latin final moved to building 3." })!;
  const off = learningPrompt(state, job), on = learningPrompt(state, job, { known: true });
  assert.doesNotMatch(off, /Latin final exam hall/, "the newest note is cut off today");
  assert.match(on, /Latin final exam hall: building 12/);
  assert.match(on, /Algebra final exam hall: building 1/);
  const before = state.records.map((m) => ({ topic: topicName(m.key), notes: m.text.slice(0, 300) }));
  assert.deepEqual(knownTopics(state, PROFILE_SCOPE), before);
  assert.ok(off.includes("Known topics (data): " + JSON.stringify(before) + "\n\nUser's latest"));
});

test("known: a very large memory keeps every topic and its newest notes within its size, and says what is not shown", () => {
  const words = "amber birch cedar delta ember fjord grove heath inlet jetty kelp lagoon maple north oasis pine quartz river slate tundra".split(" ");
  let state: MemoryState = { enabled: true, records: [] };
  for (let t = 0; t < 12; t++) state = remembering(words.map((w, i) => [`Area ${t} ${words[t]}`, `${w} ${words[(i + t + 3) % 20]} ${words[(i * 7 + t) % 20]} detail number ${t * 100 + i} kept`]), PROFILE_SCOPE, state);
  const all = knownTopics(state, PROFILE_SCOPE, true);
  assert.equal(all.length, state.records.length);
  assert.ok(all.reduce((n, t) => n + t.notes.length, 0) <= KNOWN_CHARS);
  for (const t of all) {
    const m = state.records.find((r) => topicName(r.key) === t.topic)!;
    assert.ok(t.notes && m.text.endsWith(t.notes), "the newest end of it");
    if (t.notes.length < m.text.length) assert.ok(t.olderNotesNotShown! > 0);
  }
});

test("actions: with everything off the AI's list of actions holds none of memory's", async () => {
  const { ACTIONS } = await import("../../desktop/kinetra-turn.ts");
  assert.deepEqual([...ACTIONS].filter((a) => a.startsWith("memory.")), []);
});

/** One message in a chat's kept session: what it is sent, and what it holds after. */
const message = (state: MemoryState, text: string, on: boolean) => turnPrompt({ messages: [{ role: "system", content: "RULES" }, { role: "user", content: text }], memories: retrieveMemory(state, PROFILE_SCOPE, text), memoryScope: PROFILE_SCOPE, blocks: [], rulesInSystem: true, ...(on ? { current: state.records } : {}) });

test("changes: a kept session is told once what a topic holds now, never the words that are gone", () => {
  let state = remembering([["Exams", "Algebra midterm: Oct 22"], ["Hobbies", "plays the cello"], ["Hobbies", "rowing club"], ["Studies", "physics student"]]);
  const first = message(state, "help me plan", true);
  let sent = sentAfter([], first.prints);
  state = remembering([["Exams", "Algebra midterm: Oct 25", { replaces: "Algebra midterm: Oct 22" }]], PROFILE_SCOPE, forgetWords(state, PROFILE_SCOPE, ["plays the cello"]).state);
  const second = message(state, "help me plan more", true), told = second.continuation(sent);
  assert.match(told, /- Exams: now only Algebra midterm: Oct 25/);
  assert.match(told, /- Hobbies: now only rowing club/);
  assert.doesNotMatch(told, /cello|Oct 22|- Studies/);
  sent = sentAfter(sent, second.prints);
  assert.doesNotMatch(message(state, "help me plan more", true).continuation(sent), /Memory changed/, "told once");
  // Back to a value it held before, which today is not even sent again.
  state = remembering([["Exams", "Algebra midterm: Oct 22", { replaces: "Algebra midterm: Oct 25" }]], PROFILE_SCOPE, state);
  assert.match(message(state, "help me plan more", true).continuation(sent), /- Exams: now only Algebra midterm: Oct 22/);
  // A whole topic gone.
  state = forgetWords(state, PROFILE_SCOPE, ["rowing club"]).state;
  assert.match(message(state, "help me plan more", true).continuation(sent), /- Hobbies: nothing any more/);
});

test("changes: a new note is no correction, a new session is sent the same as before, and off nothing differs", () => {
  let state = remembering([["Exams", "Algebra midterm: Oct 22"]]);
  const sent = sentAfter([], message(state, "hi", true).prints), sentOff = sentAfter([], message(state, "hi", false).prints);
  state = remembering([["Exams", "Biology midterm: Nov 3"]], PROFILE_SCOPE, state);
  const on = message(state, "hi", true), off = message(state, "hi", false);
  assert.equal(on.fresh, off.fresh);
  assert.equal(on.continuation(sent), off.continuation(sentOff));
  assert.ok(![...sentOff].some((p) => p.startsWith("context:memory of ")));
  // Switched off with a session that still has the fingerprints: it goes on as before.
  assert.equal(off.continuation(sent), off.continuation(sentOff));
});

const learned = (state: MemoryState, id: string, day: string, memories: object[], on = true, source = "chat:" + id) => {
  const at = Date.parse(day + "T10:00:00Z"), job: LearnJob = { ...learnJob({ id, event: id, scope: "subject:math", source, message: "anything", every: on, turn: 4 })!, at, known: knownNow(state, "subject:math") };
  return learnJobInto(state, job, JSON.stringify({ memories }), [], new Date(at).toISOString(), on ? { learnAll: true } : {});
};
const all = (s: MemoryState) => s.records.map((r) => r.text).join(" | ");

test("learnAll: every message reaches the learning AI, long ones by both ends; off, the same ones as before", () => {
  const job = (message: string, every: boolean) => learnJob({ id: "1", event: "1", scope: PROFILE_SCOPE, source: "chat:a", message, every });
  for (const m of ["explain entropy", "التكييف بيوجع راسي في المكتبة", "Group T-07, by the way", "x".repeat(9000) + " and I use a wheelchair"]) assert.ok(job(m, true), m.slice(0, 40));
  assert.match(job("x".repeat(9000) + " and I use a wheelchair", true)!.message, /wheelchair$/);
  assert.ok(job("x".repeat(9000) + " and I use a wheelchair", true)!.message.length <= 4000);
  assert.equal(job("explain entropy", false), undefined);
  assert.equal(job("   ", true), undefined);
});

test("learnAll: what the AI keeps stays kept, also after the switch is off again; today a word list drops it", () => {
  const passing = { topic: "Studies", note: "working on chapter 3 for the national olympiad", kind: "fact", about: "user" };
  assert.equal(all(learned({ enabled: true, records: [] }, "a", "2026-12-01", [passing], false)), "", "dropped by its words today");
  const on = learned({ enabled: true, records: [] }, "a", "2026-12-01", [passing]);
  assert.match(all(on), /national olympiad/);
  assert.equal(cleanMemory(on), on, "the cleaning before each sync leaves it");
  assert.ok(on.records[0].derivedFrom.every((d) => /^[\w:-]{1,120}$/.test(d)), "within the sync format");
  // Two devices added to the same topic: the AI's choice travels with its note.
  const [r] = on.records, other = { ...r, text: "physics student", derivedFrom: [] }, merged = mergeTopicEdits(undefined, other, r)!;
  assert.ok(isChosen("working on chapter 3 for the national olympiad", merged.derivedFrom));
  // Forgotten, nothing of it is left behind.
  assert.deepEqual(forgetWords(on, PROFILE_SCOPE, ["working on chapter 3 for the national olympiad"]).state.records, []);
});

test("learnAll: a weakness seen once waits, is shown to the AI again, and is kept when the AI says so", () => {
  const weak = { topic: "Weak spots", note: "chain rule: forgets inner derivative", kind: "fact", about: "space" };
  let state = learned({ enabled: true, records: [] }, "a", "2026-12-01", [{ ...weak, once: true }]);
  assert.equal(all(state), "");
  const job = learnJob({ id: "b", event: "b", scope: "subject:math", source: "chat:b", message: "wrong again?", every: true })!;
  assert.match(learningPrompt(state, job, { learnAll: true }), /Noticed once \(data\): \[\{"topic":"Weak spots","note":"chain rule: forgets inner derivative","seen":\["2026-12-01 in another chat"\]\}\]/);
  assert.doesNotMatch(learningPrompt(state, job), /Noticed once/);
  // Said once more to wait: it still waits, whatever the day. Kept: it is in memory and waits no more.
  state = learned(state, "b", "2026-12-03", [{ ...weak, once: true }]);
  assert.equal(all(state), "");
  state = learned(state, "c", "2026-12-05", [weak]);
  assert.match(all(state), /chain rule/);
  assert.equal(state.pending, undefined);
  assert.equal(cleanMemory(state), state);
});
