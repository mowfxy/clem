// Who teaches the student (core/guc/people.ts), their addresses, and sending from the composer (core/guc/outbox.ts,
// desktop/engine/people.ts): one press is one email, a lost answer is never sent again, and nothing the AI has can send.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EWS_URL } from "../core/guc/ews.ts";
import { mailDraftPrompt, parseMailDraft } from "../core/guc/mail-draft.ts";
import { draftProblem, parseDirectory, sendRequest } from "../core/guc/outbox.ts";
import { coursePeople, parseStaffSlots, profileUrl, STAFF_URL, staffCourses, staffForm } from "../core/guc/people.ts";
import { samePerson } from "../core/guc/names.ts";
import type { GucSlot } from "../core/guc/types.ts";
import { findPeople, matchPeople } from "../src/guc/people-match.ts";
import { GucError } from "../desktop/engine/errors.ts";
import { GucClient, type HttpRequest } from "../desktop/engine/guc-client.ts";
import { Outbox, People } from "../desktop/engine/people.ts";

const P = "ContentPlaceHolderright_ContentPlaceHoldercontent_";
const page = `<form><input type="hidden" name="__VIEWSTATE" value="vs+/="></form><script>var courses = [{ 'id': '20', 'value': 'ELCT 301: Electrical Circuits I' }, { 'id': '351', 'value': 'CSEN301: Data structures' }, {'id':'9','value':'CSEN 3010: Other'}]; var tas = [{ 'id': '7', 'value': 'X' }];</script>`;
const slot = (c: string, id: string, staff: string, group: string, loc: string) => `<div class="slot" data-course-id="${c}" data-staff-id="${id}"><dl><dt>Group</dt><dd>${group}</dd><dt>Location</dt><dd>${loc}</dd><dt>Staff</dt><dd>${staff}</dd></dl></div>`;
const table = `<table id="${P}schedule"><tr><th></th><th>1st</th><th>2nd</th></tr>
<tr><th>Sunday</th><td>${slot("351", "11", "Dr. Galal Example", "3MIET L2", "H15")}</td><td>${slot("351", "12", "Nader Fekry", "3MIET T14", "C4.101")}${slot("351", "13", "Someone Else", "3MIET T15", "C4.102")}</td></tr>
<tr><th>Monday</th><td></td><td>${slot("20", "21", "Tarek Sample", "3MIET P14", "C9.321")}</td></tr></table>`;
const s = (code: string, day: string, period: number, group: string, location: string): GucSlot => ({ id: code + day + period, day, period, start: "", end: "", code, name: code, type: "", group, location });
const slots = [s("CSEN 301", "Sunday", 1, "3MIET L002", "H15"), s("CSEN 301", "Sunday", 2, "3MIET T014", "C9.999"), s("ELCT 301", "Monday", 2, "3MIET P014", "C9.321")];
const courses = [{ key: "351:70", code: "CSEN 301" }, { key: "20:70", code: "ELCT 301" }];
const env = (op: string, code: string, inner = "") => `<s:Envelope xmlns:s="x" xmlns:m="m" xmlns:t="t"><s:Body><m:${op}Response><m:ResponseMessages><m:${op}ResponseMessage><m:ResponseCode>${code}</m:ResponseCode>${inner}</m:${op}ResponseMessage></m:ResponseMessages></m:${op}Response></s:Body></s:Envelope>`;
const entry = (name: string, email: string) => `<t:Resolution><t:Mailbox><t:Name>${name}</t:Name><t:EmailAddress>${email}</t:EmailAddress></t:Mailbox><t:Contact><t:JobTitle>TA</t:JobTitle></t:Contact></t:Resolution>`;

/** A client over `answer`, and every request it was sent. */
function client(answer: (r: HttpRequest) => string | Error) {
  const log: HttpRequest[] = [];
  const c = new GucClient({ username: "u", password: "p" }, async (r) => { log.push(r); const a = answer(r); if (a instanceof Error) throw a; return { status: 200, headers: {}, body: a }; }, async () => {});
  return { log, run: <T,>(work: (c: GucClient) => Promise<T>) => work(c) };
}

test("a course's teachers are read from the portal's schedule, the student's own marked", () => {
  const options = staffCourses(page);
  assert.deepEqual(options.map((x) => x.id), ["20", "351", "9"]);
  const got = coursePeople({ courses, options, taught: parseStaffSlots(table), slots });
  assert.equal(got.complete, true);
  const csen = got.people.filter((p) => p.code === "CSEN 301");
  assert.deepEqual(csen.map((p) => [p.name, p.role, p.yours]), [["Dr. Galal Example", "Lecturer", true], ["Nader Fekry", "TA", true], ["Someone Else", "TA", false]]);
  assert.deepEqual(got.people.find((p) => p.code === "ELCT 301")?.teaches, ["Lab"]);
  assert.equal(staffForm(page, ["20", "351"]).match(/course%5B%5D=/g)?.length, 2);
  assert.match(staffForm(page, ["20"]), /__VIEWSTATE=vs%2B%2F%3D/);
});

test("without the portal's schedule, whoever marked their work stands in", async () => {
  const coursework = [{ id: "1", course: "", code: "CSEN 301", entries: [{ name: "Quiz 1", elements: [{ name: "Quiz 1", grade: "8 / 10", professor: "Nader Fekry Test" }, { name: "", grade: "", professor: "" }] }] }];
  const c = client(() => "<p>The page has been temporarily paused</p>"), people = new People(c.run);
  const got = await people.teaching({ courses, slots, coursework });
  assert.deepEqual([got.complete, got.people.map((p) => p.name)], [false, ["Nader Fekry Test"]]);
  await people.teaching({ courses, slots, coursework });
  assert.equal(c.log.length, 1, "a paused page isn't asked again at once");
});

test("the portal is read once a day however many ask", async () => {
  const c = client((r) => r.method === "POST" ? table : page), people = new People(c.run);
  const both = await Promise.all([people.teaching({ courses, slots }), people.teaching({ courses, slots })]);
  assert.equal(both[0].people.length, 4); assert.equal(c.log.length, 2);
  await people.teaching({ courses, slots }); assert.equal(c.log.length, 2);
});

test("an address is the portal's or the one sure match in the directory, never a guess", async () => {
  const c = client((r) => r.url === profileUrl("12") ? `<a id="${P}HyperLinkEmail" href="mailto:nader.fekry@guc.edu.eg">nader.fekry@guc.edu.eg</a>` : r.url === EWS_URL ? env("ResolveNames", "ErrorNameResolutionMultipleResults", entry("Mona Ali", "mona.ali@guc.edu.eg") + entry("Mona Ali", "mona.ali2@guc.edu.eg")) : "<p></p>");
  const people = new People(c.run);
  assert.equal((await people.address({ id: "12", name: "Nader Fekry" }))?.email, "nader.fekry@guc.edu.eg");
  assert.equal(await people.address({ id: "99", name: "Mona Ali" }), null);
  const found = [{ name: "Ziko Testy Sampleton", email: "a@guc.edu.eg" }, { name: "Ziko Other Person", email: "b@guc.edu.eg" }];
  assert.equal(samePerson("Ziko Testy Sampleton Magda Examply", found)?.email, "a@guc.edu.eg");
  assert.equal(samePerson("Ziko Testy", [{ name: "Ziko", email: "c@guc.edu.eg" }]), undefined);
  assert.deepEqual(parseDirectory(env("ResolveNames", "ErrorNameResolutionNoResults")), []);
});

const draft = { to: ["ta@guc.edu.eg"], subject: "Quiz <1> & 2", body: "Hello\n\nA < B & C\u0001" };
test("one press sends one email, with a copy in Sent", async () => {
  const c = client(() => env("CreateItem", "NoError")), out = new Outbox(c.run);
  await Promise.all([out.send("a", draft), out.send("a", draft)]);
  assert.equal(c.log.length, 1);
  assert.match(c.log[0].headers!.SOAPAction, /CreateItem$/);
  assert.match(c.log[0].body!, /SendAndSaveCopy.*sentitems.*Quiz &lt;1&gt; &amp; 2.*A &lt; B &amp; C<\/t:Body>/s);
});

test("user-selected attachments are escaped and retain their binary content in one Exchange request", async () => {
  const c = client(() => env("CreateItem", "NoError"));
  const file = { name: "A & B.pdf", type: "application/pdf", data: new Uint8Array([0, 255, 123]) };
  await new Outbox(c.run).send("files", { ...draft, attachments: [file, { ...file, name: "other.bin", type: "" }] });
  assert.equal(c.log.length, 1);
  const xml = c.log[0].body!;
  assert.match(xml, /<\/t:Body><t:Attachments>.*A &amp; B.pdf.*application\/pdf.*<t:Content>AP97<\/t:Content>.*other.bin.*application\/octet-stream.*<\/t:Attachments><t:ToRecipients>/s);
  assert.throws(() => sendRequest({ ...draft, attachments: [{ ...file, name: "../secret" }] }), /file name/);
  assert.throws(() => sendRequest({ ...draft, attachments: Array(11).fill(file) }), /10 files/);
  assert.throws(() => sendRequest({ ...draft, attachments: [file, { ...file, data: new Uint8Array(10_000_000) }] }), /10 MB/);
});

test("a lost answer is never sent again, and says to look in Sent", async () => {
  const c = client(() => Object.assign(Error("reset"), { code: "ECONNRESET" })), out = new Outbox(c.run);
  await assert.rejects(out.send("a", draft), /Look in your Sent folder/);
  assert.equal(c.log.length, 1);
  const off = client(() => Object.assign(Error("x"), { code: "ENOTFOUND" }));
  await assert.rejects(new Outbox(off.run).send("b", draft), /wasn't sent/);
  const refused = client(() => env("CreateItem", "ErrorInvalidRecipients"));
  await assert.rejects(new Outbox(refused.run).send("c", draft), (e: GucError) => /addresses/.test(e.message));
});

test("a draft that can't go is stopped before GUC is asked", () => {
  assert.match(draftProblem({ ...draft, to: [] })!, /Add someone/);
  assert.match(draftProblem({ ...draft, to: ["Nader Fekry"] })!, /isn't an email/);
  assert.match(draftProblem({ ...draft, to: ["a@guc.edu.eg\nBcc: x@y.com"] })!, /isn't an email/);
  assert.throws(() => sendRequest({ ...draft, body: " " }));
});

test("nothing the AI can call sends an email", () => {
  const read = (p: string) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
  for (const p of ["core/guc/ai-tools.ts", "desktop/engine/ai-tools.ts", "desktop/engine/thread-tools.ts", "core/vps/tools.ts", "desktop/engine/vps/rpc.ts", "desktop/kinetra-runtime.ts"])
    assert.doesNotMatch(read(p), /outbox|gucMailSend|CreateItem/i, p);
});

test("a written draft is read back, and prose instead of one is refused", () => {
  assert.deepEqual(parseMailDraft('```json\n{"subject":"Quiz 2","body":"Dear Nader,\\n\\nHi"}\n```'), { subject: "Quiz 2", body: "Dear Nader,\n\nHi" });
  assert.equal(parseMailDraft("Sure, here you go"), null);
  assert.ok(mailDraftPrompt({ ask: "ask for my mark", to: ["Nader"], subject: "", body: "" }).length < 2200);
});

test("the To field: a course brings its teachers, the student's own first; a name brings that person", () => {
  const all = coursePeople({ courses, options: staffCourses(page), taught: parseStaffSlots(table), slots }).people;
  const list = courses.map((c) => ({ ...c, name: c.code === "CSEN 301" ? "Data structures" : "Electrical Circuits I" }));
  const names = (q: string) => matchPeople(q, all, list).map((g) => g.people.map((p) => p.name));
  for (const q of ["csen301", "CSEN 301", "data str"]) assert.deepEqual(names(q), [["Dr. Galal Example", "Nader Fekry", "Someone Else"]], q);
  assert.deepEqual(names("fekr"), [["Nader Fekry"]]);
  assert.ok(!names("").flat().includes("Someone Else"), "nothing typed: only their own");
  assert.deepEqual(findPeople("circuits", all, list).map((p) => p.name), ["Tarek Sample"]);
});
