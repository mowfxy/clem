// Looking things up in memory (core/memory-search.ts): Arabic, mixed text, other wordings and misspellings, where and when
// each result is from, and what must not be found. Everything here is made up.
import test from "node:test";
import assert from "node:assert/strict";
import { memoryDocs, plain, searchDocs, searchMemory, type SearchRecord, type SearchWorkspace } from "../core/memory-search.ts";

const at = Date.parse("2026-12-20T10:00:00Z");
const record = (id: string, scope: string, topic: string, notes: string[], more: Partial<SearchRecord> = {}): SearchRecord => ({
  id, scope, key: "topic:" + topic, text: notes.join("; "), kind: "fact", confirmed: true, confidence: 1, derivedFrom: [], sharedWith: [], updatedAt: "2026-12-01T10:00:00Z", ...more });
const records = [
  record("r1", "user:me", "This semester", ["Optics tutorial group: T-07", "Algebra quiz 2: will miss"]),
  record("r2", "user:me", "Background", ["allergic to peanuts", "plays the cello", "أخته اسمها سلمى", "locker number 12"]),
  record("r3", "user:me", "Exams", ["Algebra midterm: Oct 22", "Optics midterm: Oct 25", "امتحان الفيزياء يوم 14 يناير"]),
  record("r4", "subject:opt", "Weak spots", ["thin lens: sign convention mixed up"]),
  record("r5", "subject:alg", "Weak spots", ["integration by parts: forgets the minus"]),
  record("r6", "chat:x", "Essay", ["the essay is about lighthouses"]),
  record("r7", "user:me", "Work", ["المشرف بتاع المشروع دكتور هاني"]),
];
const workspace: SearchWorkspace = {
  memory: "- I live in Heliopolis\n- My advisor is Dr. Nour", spaces: [{ id: "opt", name: "Optics", kind: "subject", memory: "Professor wants SI units" }, { id: "alg", name: "Algebra", kind: "subject" }],
  chats: [
    { id: "main", kind: "main", messages: [
      { id: "d1", role: "assistant", content: "They decided to drop the drama club because rehearsals clash with labs.", digest: { level: "week", from: Date.parse("2026-11-08T10:00:00Z") } },
      { id: "m1", role: "user", content: "my flight to Aswan is at 6 am on the 28th", at: Date.parse("2026-12-10T10:00:00Z") },
      { id: "m2", role: "assistant", content: "Your flight looks early, set two alarms.", at: Date.parse("2026-12-10T10:01:00Z") },
      { id: "m3", role: "user", content: "when is my flight?", at },
    ] },
    { id: "c1", title: "Lens problems", spaceId: "opt", summary: "Worked through two-lens systems.", updated: at },
    { id: "c2", title: "Secret", spaceId: "alg", temporary: true, summary: "temporary flight talk" },
  ],
};
const docs = (scope = "user:me") => memoryDocs({ records, workspace, scope, skip: "when is my flight?", now: at });
const top = (...queries: string[]) => searchDocs(docs(), queries)[0]?.text;

test("it finds a note by other words, a misspelling, and Arabic with or without its small letters", () => {
  assert.equal(top("which tutorial group am I in"), "Optics tutorial group: T-07");
  assert.equal(top("tutrial grup"), "Optics tutorial group: T-07");
  assert.equal(top("peanut allergy", "food I can't eat"), "allergic to peanuts");
  assert.equal(top("إمتحان فيزياء"), "امتحان الفيزياء يوم 14 يناير");
  assert.equal(top("الإمتحانات بتاعة الفيزيا"), "امتحان الفيزياء يوم 14 يناير");
  assert.equal(top("مشرف مشروعي"), "المشرف بتاع المشروع دكتور هاني");
  assert.equal(top("اسم اخت سلمي"), "أخته اسمها سلمى");
  assert.equal(top("drama club"), "They decided to drop the drama club because rehearsals clash with labs.");
  assert.equal(top("advisor name"), "My advisor is Dr. Nour");
  assert.equal(plain("الأُولى ٢٢"), "الاولي 22");
});

test("each result says where it is from and when, and what they said ranks over what Clem said", () => {
  const [mine, clem] = searchDocs(docs(), ["flight"]);
  assert.deepEqual(mine, { text: "my flight to Aswan is at 6 am on the 28th", where: "they said it in the main chat", date: "2026-12-10" });
  assert.match(clem.where, /^Clem said/);
  const [digest] = searchDocs(docs(), ["drama club"]);
  assert.equal(digest.date, "2026-11-08");
  const [note] = searchDocs(docs(), ["cello"]);
  assert.match(note.where, /^memory, about the person: they told Clem to keep it/);
  assert.equal(note.topic, "Background");
});

test("numbers match exactly, and words that are nowhere find nothing", () => {
  assert.equal(top("Oct 25 midterm"), "Optics midterm: Oct 25");
  assert.deepEqual(searchDocs(docs(), ["favourite football team"]), []);
  assert.deepEqual(searchDocs(docs(), ["blood type"]), []);
  const none = searchMemory(docs(), { queries: ["blood type"] }) as any;
  assert.deepEqual(none.results, []);
  assert.ok(none.topics.includes("Background"), "the AI can still open a topic by its name");
});

test("a subject finds what is about the person and its own, never another subject's; the main thread finds every subject's", () => {
  const texts = (scope: string) => docs(scope).map((d) => d.text).join(" | ");
  assert.match(texts("subject:opt"), /thin lens.*|T-07/);
  assert.match(texts("subject:opt"), /SI units/);
  assert.doesNotMatch(texts("subject:opt"), /integration by parts|lighthouses/);
  assert.match(texts("user:me"), /integration by parts/);
  assert.match(texts("chat:x"), /lighthouses/, "a chat finds its own notes too");
  assert.match(texts("chat:x"), /integration by parts/);
  assert.doesNotMatch(texts("user:me"), /lighthouses|temporary flight/);
});

test("a topic opens whole by its name, and a past or replaced note is not there", () => {
  const all = searchMemory(docs(), { topic: "exams" }) as any;
  assert.equal(all.results.length, 3);
  const old = [record("r8", "user:me", "Trips", ["trip to Luxor"], { expiresAt: "2026-12-01T00:00:00Z" }), record("r9", "user:me", "Trips", ["trip to Siwa"], { supersededBy: "r8" })];
  assert.deepEqual(memoryDocs({ records: old, scope: "user:me", now: at }), []);
  assert.ok("error" in searchMemory(docs(), {}));
});
