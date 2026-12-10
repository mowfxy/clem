// The study, GUC and chat fixes of the December 2026 audit (audit-2026-12-09/study-guc.md, chat.md).
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCourseAttendance, reportOnly, warningLevel } from "../core/guc/parse.ts";
import { daysUntil, examPace, isDue, review } from "../core/srs.ts";
import { studyStanding } from "../core/study-standing.ts";
import { parseQuizlet } from "../core/flashcard-import.ts";
import { archiveSchema } from "../core/subject-archive.ts";
import { packSchema } from "../core/study-pack.ts";
import { storedStudySchema, studySchema } from "../core/study.ts";
import { draftPlan, parseLeadPlan } from "../core/orchestration.ts";
import { smallTalk } from "../core/chat-intent.ts";
import { parseModelJson } from "../core/model-json.ts";
import { cut, cutEnd, mendHalves } from "../core/text-cut.ts";
import { takeTitle } from "../core/chat-title.ts";
import { threadHistory } from "../core/coordinator.ts";
import { boundedConversation, SOURCE_PREFIX } from "../core/chat-context.ts";
import { matchSource } from "../core/citations.ts";
import { condenseConversation } from "../desktop/chat-condense.ts";
import { standingNote } from "../core/guc/subject-standing.ts";

const at = (s: string) => new Date(s).getTime(), DAY = 864e5;

test("an attendance warning stays on its own course", () => {
  const report = [{ code: "MATH 103", name: "Mathematics I", level: "Second warning", warning: 2 }, { code: "MATH 203", name: "Mathematics II", level: "", warning: 0 }];
  const course = (name: string, rows = report) => parseCourseAttendance("", { name, value: "1" }, rows);
  assert.equal(course("Winter 2026 - MATH 203 - Mathematics II").warning, 0);
  assert.equal(course("Winter 2026 - MATH 103 - Mathematics I").warning, 2);
  // Without codes, the whole name decides.
  const bare = [{ code: "", name: "Mathematics I", level: "First warning", warning: 1 }];
  assert.equal(course("Mathematics II", bare).warning, 0);
  assert.equal(course("Mathematics I", bare).warning, 1);
  // A row with no name isn't every course's: it is still told.
  assert.equal(reportOnly([{ code: "CSEN 401", name: "", level: "FA", warning: 3 }], [course("Winter 2026 - MATH 203 - Mathematics II")]).length, 1);
  assert.equal(reportOnly(report, [course("Winter 2026 - MATH 203 - Mathematics II")]).length, 1);
  assert.deepEqual(["First warning 3.5%", "Level 2", "3rd", "FA", "none"].map(warningLevel), [1, 2, 3, 3, 0]);
});

test("an exam is counted by the calendar, and cards come back at the start of their day", () => {
  assert.equal(daysUntil("2026-12-20", at("2026-12-20T08:00:00")), 0);
  assert.equal(daysUntil("2026-12-20", at("2026-12-18T08:00:00")), 2);
  assert.equal(daysUntil("2026-12-20", at("2026-12-18T23:59:00")), 2);
  assert.equal(daysUntil("20/12/2026"), undefined);
  assert.equal(examPace([], "20/12/2026").days, null);
  assert.match(studyStanding([], "2026-12-20", at("2026-12-20T08:00:00")) || "", /\(today\)/);
  const late = at("2026-12-10T23:00:00"), card = { ...review(undefined, 3, late), stability: 1, due: late + DAY };
  assert.equal(isDue(card, at("2026-12-10T23:30:00")), false);
  assert.equal(isDue(card, at("2026-12-11T08:00:00")), true, "the next morning, not 23:00");
  const again = review(undefined, 1, at("2026-12-10T10:00:00"));
  assert.equal(isDue(again, at("2026-12-10T10:01:00")), false, "a learning step keeps its minutes");
});

test("Quizlet sets: semicolons between cards, definitions of several lines", () => {
  assert.deepEqual(parseQuizlet("cat\tqitta;dog\tkalb;sun\tshams").cards.map((c) => c.answer), ["qitta", "kalb", "shams"]);
  assert.equal(parseQuizlet("cell\tthe unit; it lives").cards.length, 1, "a semicolon in one card's words");
  assert.deepEqual(parseQuizlet("cell\tthe unit of life\nand more text\natom\tsmall", "tab").cards.map((c) => c.answer), ["the unit of life\nand more text", "small"]);
});

test("a big imported deck can be archived and shared; what the AI writes stays short", () => {
  const items = Array.from({ length: 500 }, (_, i) => ({ question: "q" + i, answer: "a".repeat(5000) }));
  assert.equal(studySchema.safeParse({ title: "t", items }).success, false);
  assert.ok(storedStudySchema.safeParse({ title: "t", items }).success);
  assert.ok(packSchema.shape.sets.safeParse([{ title: "t", items, kind: "flashcards" }]).success);
  assert.ok((archiveSchema as any).shape.studySets.safeParse([{ id: "a", spaceId: "b", kind: "flashcards", created: 1, title: "t", items, attempts: [], cards: items.map(() => null) }]).success);
});

test("a quiz in two hours is today", () => {
  const d = (due: string) => ({ id: "1", title: "Quiz 2", code: "MATH 301", courseKey: "k", due, kind: "quiz" }) as any;
  const now = Date.parse("2026-12-09T10:00:00Z");
  assert.match(standingNote({ code: "MATH 301", deadlines: [d("2026-12-09T12:00:00Z")], now }), /today, in 2 hours/);
  assert.match(standingNote({ code: "MATH 301", deadlines: [d("2026-12-10T11:00:00Z")], now }), /tomorrow/);
});

test("a plan's last step reads every step before it, and a lead's loose JSON still makes a plan", () => {
  assert.deepEqual(draftPlan("g", "m").tasks.at(-1)!.dependsOn, ["step-1", "step-2", "step-3", "step-4"]);
  const models = [{ id: "m", connected: true, context: 1, tools: [], specialties: [] }] as any;
  const t = (title: string, dependsOn?: unknown) => ({ title, instructions: "Use \\frac{a}{b}", output: "o", ...(dependsOn ? { dependsOn } : {}) });
  const raw = "Here is the plan:\n```json\n" + JSON.stringify({ tasks: [t("a"), t("b", ["1"]), t("c", ["step 2", "step-9"]), t("d", ["step-3"])] }) + "\n```";
  assert.deepEqual(parseLeadPlan(raw, "g", "m", models).tasks.map((x) => x.dependsOn), [[], ["step-1"], ["step-2"], ["step-1", "step-2", "step-3"]]);
});

test("\"again\" asks for work; a thank-you doesn't", () => {
  for (const s of ["again", "again!", "great, again"]) assert.equal(smallTalk(s), false, s);
  for (const s of ["hello again", "thanks again", "hey you", "thank you too", "how are you"]) assert.equal(smallTalk(s), true, s);
});

test("a new line before a word isn't a Greek letter; a Greek letter in a formula is", () => {
  assert.equal(parseModelJson('{"t":"Step 1\\nu = 5"}').t, "Step 1\nu = 5");
  assert.equal(parseModelJson('{"t":"so $\\nu = 5$ and\\nexists"}').t, "so $\\nu = 5$ and\nexists");
  assert.equal(parseModelJson('{"t":"\\nu_0 is it"}').t, "\\nu_0 is it");
  assert.deepEqual(parseModelJson('Here: {"a":1}. Note {x}'), { a: 1 });
});

test("no cut leaves half an emoji", () => {
  const text = "😀a".repeat(400);
  for (let n = 0; n < 50; n++) for (const s of [cut(text, n), cutEnd(text, n)]) { assert.ok((s as any).isWellFormed()); assert.ok(s.length <= n); }
  assert.ok((mendHalves(text.slice(1)) as any).isWellFormed());
  assert.ok((takeTitle("x <!--chapter: " + "abc" + "😀".repeat(30) + "-->").chapter as any).isWellFormed());
});

test("a subagent always keeps its task", () => {
  const m = (from: string, content: string) => ({ id: content.slice(0, 5), from, content, at: 1 });
  const thread = { id: "t", agent: "Writer", title: "x", status: "working", messages: [m("coordinator", "THE TASK"), ...Array.from({ length: 6 }, (_, i) => m(i % 2 ? "coordinator" : "Writer", i + "x".repeat(9000)))] } as any;
  const turns = threadHistory(thread);
  assert.equal(turns[0].content, "THE TASK");
  assert.ok(turns.reduce((n, t) => n + t.content.length, 0) <= 24_000);
  assert.match(turns.at(-1)!.content, /^5x/);
});

test("files too large for a request don't get the person's question refused", () => {
  const out = boundedConversation([{ role: "system", content: "s".repeat(9000) }, { role: "user", content: "what is this?" }, { role: "user", content: SOURCE_PREFIX + "\n" + "f".repeat(50_000) }], 10_500);
  assert.equal(out.at(-1)!.content, "what is this?");
  assert.match(out.find((m) => m.content.startsWith(SOURCE_PREFIX))!.content, /did not fit/);
});

test("a citation opens the file it names", () => {
  const f = (name: string) => ({ name });
  assert.equal(matchSource([f("notes.docx"), f("notes.pptx")], "notes.pdf"), undefined);
  assert.equal(matchSource([f("notes.pptx"), f("notes.docx")], "notes.doc")?.name, "notes.docx");
  assert.equal(matchSource([f("Lecture 3.pptx")], "Lecture 3.pdf")?.name, "Lecture 3.pptx", "the one file it can be");
});

test("a temporary chat never writes a summary it can't keep", async () => {
  const messages = Array.from({ length: 40 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: i + " " + "word ".repeat(400) }));
  const io = { defer: true, ask: async () => "brief", load: async () => undefined, save: async () => {} };
  assert.ok((await condenseConversation(messages, 30_000, io)).later);
  assert.equal((await condenseConversation(messages, 30_000, { ...io, temporary: true })).later, undefined);
});
