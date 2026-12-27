// A subject's grades and the transcript: what counts as a mark, which subject a final grade belongs to, what the AI reads
// about them, links that used to open the Grades page, and the email card's reading and addresses.
import { test } from "node:test";
import assert from "node:assert/strict";
import { gradesText, GUC_GUIDE } from "../core/guc/ai-tools.ts";
import { cardBlock, cardsIn, readCard, replaceCard } from "../core/guc/cards.ts";
import { diffSnapshots, type Seen } from "../core/guc/diff.ts";
import { findCourse, isMarked, parseHubRoute, routeCourse, type HubGrade } from "../core/guc/hub.ts";
import { gradeCourses } from "../core/guc/match.ts";
import { parseTranscriptGpa } from "../core/guc/parse.ts";
import type { GucSnapshot } from "../core/guc/types.ts";
import { turnText } from "../core/main-thread/context.ts";
import { cardMessage } from "../core/telegram/render.ts";
import { findTo, teachersNamed } from "../src/guc/mail-to.ts";
import type { CoursePerson } from "../core/guc/people.ts";

const course = (key: string, code: string, name: string, active = true, season = "Winter 2026") => ({ key, id: 1, seasonId: 70, season, code, name, active });
const courses = [course("45:70", "MATH 301", "Mathematics III"), course("398:70", "PHYSP 301", "Physics III (P)"), course("399:70", "PHYST 301", "Physics III (t)"), course("101:70", "CPS 402", "Communication & Presentation Skills (A2)")];
const work = (parts: [string, string, string][]) => [{ id: "w", code: "MATH 301", course: "Sem - MATH 301", entries: [...new Set(parts.map(([e]) => e))].map((name) => ({ name, elements: parts.filter(([e]) => e === name).map(([, n, grade]) => ({ name: n, grade, professor: "" })) })) }];
const snap = (o: Partial<GucSnapshot>): GucSnapshot => ({ courses, announcements: [], materials: [], slots: [], grades: [], deadlines: [], midterms: [], coursework: [], ...o });
const seen: Seen = { courses: courses.map((c) => c.key), grades: true, schedule: true, portal: true };

test("an assessment GUC only listed (\"/ 10\") is not a mark; its mark is told once, and again only if it changes", () => {
  assert.deepEqual(["/ 10", " / 15", "", undefined, "0 / 10", "8.5 / 10", "A", "63.7"].map(isMarked), [false, false, false, false, true, true, true, true]);
  const none = snap({ coursework: work([]) }), listed = snap({ coursework: work([["Quiz 2", "Question1", "/ 10"]]) }), marked = snap({ coursework: work([["Quiz 2", "Question1", "8 / 10"]]) });
  assert.deepEqual(diffSnapshots(none, listed, seen), [], "listed, not marked: no news");
  const [e, ...rest] = diffSnapshots(listed, marked, seen);
  assert.deepEqual([e.title, e.detail, e.courseKey, rest.length], ["New mark in MATH 301: Quiz 2", "Quiz 2 · 8 / 10", "45:70", 0]);
  assert.deepEqual(diffSnapshots(marked, marked, seen), []);
  assert.equal(diffSnapshots(marked, snap({ coursework: work([["Quiz 2", "Question1", "9 / 10"]]) }), seen).length, 1);
});

test("an assessment marked in parts is one piece of news", () => {
  const parts = diffSnapshots(snap({ coursework: work([["Quiz 1", "Q1", "/ 5"], ["Quiz 1", "Q2", "/ 5"]]) }), snap({ coursework: work([["Quiz 1", "Q1", "4 / 5"], ["Quiz 1", "Q2", "5 / 5"]]) }), seen);
  assert.deepEqual(parts.map((e) => e.detail), ["Quiz 1 · Q1 4 / 5, Q2 5 / 5"]);
});

const row = (name: string, semester = "Winter 2026", letter = "B+"): HubGrade => ({ id: name + semester, semester, code: "", name, hours: 8, numeric: 1.7, letter, latest: true, fresh: false });
test("a transcript row has no code: it is its subject's by name, in its own semester", () => {
  assert.deepEqual(gradeCourses(row("Mathematics III"), courses).map((c) => c.key), ["45:70"]);
  assert.deepEqual(gradeCourses(row("Physics III"), courses).map((c) => c.code), ["PHYSP 301", "PHYST 301"], "one grade for both parts");
  assert.deepEqual(gradeCourses(row("Physics III (t)"), courses).map((c) => c.code), ["PHYST 301"]);
  assert.deepEqual(gradeCourses(row("Communication and Presentation Skills"), courses).map((c) => c.code), ["CPS 402"]);
  assert.deepEqual(gradeCourses(row("Mathematics III", "Winter 2025"), courses), [], "another semester's is another course");
  assert.deepEqual(gradeCourses(row("Mathematics I"), courses), []);
  const g = { id: "g", semester: "Winter 2026", code: "", name: "Mathematics III", hours: 8, numeric: 1.7, letter: "B+" };
  assert.equal(diffSnapshots(snap({}), snap({ grades: [g] }), seen)[0].courseKey, "45:70", "its news reaches the subject");
});

test("the AI reads a subject's final grade by name, what isn't out, and the GPA GUC prints", () => {
  const hub = courses.map((c) => ({ ...c, unread: 0, materials: 0 })), math = { courseKey: "45:70", code: "MATH 301", name: "Mathematics III" }, term = { midterms: [{ id: "m", code: "MATH 301", course: "x", grade: "51.4436", fresh: true }], coursework: work([["Quiz 2", "Question1", "/ 10"]]) };
  const one = gradesText([row("Mathematics III"), row("Maths", "Winter 2025", "A-")], math, term, hub);
  assert.match(one, /#\/app\/guc\/grades\/MATH301:\nMATH 301:\n- Midterm: 51\.44% · new\n- Quiz 2: not posted yet \(out of 10\)/);
  assert.match(one, /Mathematics III: B\+ \(1\.7\)/);
  assert.doesNotMatch(one, /Maths|GPA/);
  const all = gradesText([row("Mathematics III"), row("Maths", "Winter 2025", "A-")], undefined, term, hub);
  assert.match(all, /Not out yet: PHYSP 301, PHYST 301, CPS 402\nGPA worked out from these grades: 1\.70 over 16 counted hours/);
  assert.match(gradesText([row("Maths")], undefined, { ...term, gpa: { semesters: {}, cumulative: 2.14 } }, hub), /GPA on the transcript: 2\.14$/);
});

test("the overall GPA is read from its own field, whatever the label says", () => {
  assert.deepEqual(parseTranscriptGpa(`<span>CGPA</span><span id="ContentPlaceHolderright_ContentPlaceHoldercontent_cmGpaLbl"> 1.5078 </span>`), { semesters: {}, cumulative: 1.5078 });
  assert.deepEqual(parseTranscriptGpa(`<span id="x_cmGpaLbl">0.00</span>`), { semesters: {} }, "a year without grades prints none");
});

test("the GPA is read only where the page prints one", () => {
  assert.deepEqual(parseTranscriptGpa(`<table><tr><td><strong>Winter 2025</strong></td></tr><tr><td>Semester GPA</td><td>1.65</td><td>16</td></tr></table><h4>Cumulative GPA: 1.92</h4>`), { semesters: { "Winter 2025": 1.65 }, cumulative: 1.92 });
  assert.deepEqual(parseTranscriptGpa(`<table><tr><td><strong>Winter 2026</strong></td></tr><tr><td>Semester GPA</td><td></td><td>16</td></tr></table>`), { semesters: {} }, "the hours are not a GPA");
});

test("links to the old Grades, planner and attendance pages open the subject", () => {
  const at = (path: string) => routeCourse(parseHubRoute("/app/guc/" + path)!);
  assert.deepEqual([at("grades"), at("planner/45%3A70"), at("attendance/MATH301")], [{ key: undefined, view: "grades" }, { key: "45:70", view: "grades" }, { key: "MATH301", view: "attendance" }]);
  const list = [{ ...course("45:60", "MATH 301", "Old", false), subjectId: undefined }, { ...courses[0], subjectId: "s1" }];
  for (const id of ["45:70", "MATH301", "math 301", "s1"]) assert.equal(findCourse(list, id)?.key, "45:70", id);
  assert.equal(findCourse(list, "45:60")?.key, "45:60");
  assert.equal(findCourse(list, "nope"), undefined);
});

test("an email card is read as the AI writes it, line breaks and all, and is remembered in words", () => {
  const card = readCard('{"type":"email","to":"Nader Fekry; a@guc.edu.eg","subject":" Quiz 2 ","body":"Hello,\n\nCan we meet?\nMohamed"}');
  assert.deepEqual(card, { type: "email", to: ["Nader Fekry", "a@guc.edu.eg"], subject: "Quiz 2", body: "Hello,\n\nCan we meet?\nMohamed" });
  assert.deepEqual(cardsIn("Here it is.\n\n" + cardBlock(card!)), [card]);
  assert.equal(readCard('{"type":"email","to":[],"subject":"x","body":" "}'), null, "nothing to send");
  assert.match(turnText("Here.\n" + cardBlock(card!)), /New email you drafted \(not a reply\)[^]*To Nader Fekry, a@guc\.edu\.eg\. Subject: Quiz 2\nHello,/);
  assert.match(GUC_GUIDE, /"type":"email"/);
  assert.match(GUC_GUIDE, /never say it was sent/);
});

test("a drafted reply names the mail it answers, and Clem reads it back as a reply", () => {
  const card = readCard('{"type":"email","reply":" abc123 ","to":"a@guc.edu.eg","subject":"Re: Quiz 2","body":"Thank you."}')!;
  assert.equal((card as { reply?: string }).reply, "abc123");
  assert.match(turnText(cardBlock(card)), /Reply you drafted \(in the conversation of mail abc123\)/);
  for (const none of ['""', "null"]) assert.ok(!(readCard(`{"type":"email","reply":${none},"to":"A","subject":"x","body":"y"}`) as { reply?: string }).reply);
  assert.match(GUC_GUIDE, /"reply":"<mail id>"/);
});

test("main thread drafts remember only attachment references and outgoing names", () => {
  const attachments = [{ source: "saved", id: "notes", name: "Review.pdf" }, { source: "cms", id: "900301" }];
  const draft = { type: "email", to: [], subject: "Files", body: "Attached.", attachments };
  const card = readCard(JSON.stringify(draft));
  assert.deepEqual(card, draft);
  assert.match(turnText(cardBlock(card!)), /Review.pdf.*900301/);
  for (const bad of [{ source: "cms", id: "../local" }, { source: "saved", id: "notes", data: "bytes" }, { source: "url", id: "test" }])
    assert.equal(readCard(JSON.stringify({ ...draft, attachments: [bad] })), null);
  assert.match(GUC_GUIDE, /savedOnly/);
});

test("an email changed in the composer is changed in its own card and nowhere else", () => {
  const a = { type: "email" as const, to: ["A"], subject: "one", body: "first" }, b = { ...a, subject: "two", body: "Costs $& and $1" };
  const content = `Two drafts.\n\n${cardBlock(a)}\n\nAnd:\n\n${cardBlock(a)}\n\nDone.`, next = replaceCard(content, 1, b);
  assert.deepEqual(cardsIn(next), [a, b]);
  assert.ok(next.startsWith("Two drafts.") && next.endsWith("Done."));
  assert.equal(replaceCard(content, 5, b), content);
});

test("who an email goes to: GUC's address for the one person it can be, a choice between two, never a guess", async () => {
  const p = (id: string, name: string, code: string, role: "Lecturer" | "TA", yours: boolean): CoursePerson => ({ id, name, courseKey: code, code, role, teaches: [], yours });
  const people = [p("1", "Galal Example", "CSEN 301", "Lecturer", true), p("2", "Nader Fekry Test Sample", "CSEN 301", "TA", true), p("3", "Someone Else", "CSEN 301", "TA", false), p("4", "Tala Example", "PHYSP 301", "TA", true), p("5", "Rana Example", "PHYSP 301", "TA", true)];
  assert.deepEqual(["CSEN 301 TA", "my CSEN301 lecturer", "Dr. Galal", "PHYSP 301 TAs", "Nader Sample", "Nobody"].map((t) => teachersNamed(t, people).map((x) => x.id)), [["2"], ["1"], ["1"], ["4", "5"], ["2"], []]);
  const asked: string[] = [];
  const ask = (async (r: { action: string; id?: string; query?: string; name?: string }) => {
    asked.push(r.action);
    if (r.action === "gucPeople") return { people, complete: true };
    if (r.action === "gucAddress") return r.id === "2" ? { name: r.name, email: "nader@guc.edu.eg" } : null;
    return r.query === "Sara Ali" ? [{ name: "Sara Ali", email: "sara@guc.edu.eg" }] : r.query === "Ahmed" ? [{ name: "Ahmed A", email: "a@guc.edu.eg" }, { name: "Ahmed B", email: "b@guc.edu.eg" }] : [];
  }) as never;
  assert.equal((await findTo("CSEN 301 TA", ask)).person?.email, "nader@guc.edu.eg");
  assert.equal((await findTo("Sara Ali", ask)).person?.email, "sara@guc.edu.eg");
  assert.deepEqual((await findTo("Ahmed", ask)).choices.length, 2);
  assert.deepEqual(await findTo("MATH 301 TA", ask), { choices: [] });
  assert.ok(!asked.includes("gucMailSend"));
  asked.length = 0;
  assert.deepEqual(await findTo("Sara <x@y.edu>", ask), { person: { name: "Sara", email: "x@y.edu" }, choices: [] });
  assert.deepEqual(asked, [], "an address given is used as it is");
});

test("an email card keeps Cc and Bcc, and one saved before them reads and saves the same", () => {
  const old = { type: "email" as const, to: ["Nader Fekry"], subject: "Quiz", body: "Hello" };
  assert.equal(cardBlock(readCard(JSON.stringify(old))!), "```clem-card\n" + JSON.stringify(old) + "\n```");
  const card = readCard(JSON.stringify({ ...old, cc: "CSEN 301 TA; a@guc.edu.eg", bcc: ["Tala Example"] }));
  assert.deepEqual(card, { ...old, cc: ["CSEN 301 TA", "a@guc.edu.eg"], bcc: ["Tala Example"] });
  assert.deepEqual(cardsIn("Here.\n" + cardBlock(card!)), [card]);
  assert.ok(readCard(JSON.stringify({ ...old, cc: null, bcc: [] })), "an empty one doesn't lose the email");
  // The AI reads back what it drafted: the same words as before for an email without them.
  assert.equal(turnText(cardBlock(old)), "[New email you drafted (not a reply), shown with a Send button only they can press; you can't see whether they did. To Nader Fekry. Subject: Quiz\nHello]");
  assert.match(turnText(cardBlock(card!)), /To Nader Fekry\. Cc CSEN 301 TA, a@guc\.edu\.eg\. Bcc Tala Example\. Subject: Quiz\nHello/);
  assert.match(GUC_GUIDE, /"cc" and "bcc"/);
  const shown = cardMessage(card!)!.html;
  assert.match(shown, /To Nader Fekry\nCc CSEN 301 TA, a@guc\.edu\.eg\nBcc Tala Example/);
  assert.doesNotMatch(cardMessage(old)!.html, /Cc|Bcc/);
});
