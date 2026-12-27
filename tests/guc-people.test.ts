// Who teaches the student (core/guc/people.ts), their addresses, and sending from the composer (core/guc/outbox.ts,
// desktop/engine/people.ts): one press is one email, a lost answer is never sent again, and nothing the AI has can send.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EWS_URL, mailId } from "../core/guc/ews.ts";
import { openRequest, parseOpen } from "../core/guc/mailbox.ts";
import { requestSchema } from "../desktop/contracts.ts";
import { mailName } from "../core/guc/mail-files.ts";
import { draftProblem, parseDirectory, sendRequest } from "../core/guc/outbox.ts";
import { teachersNamed } from "../src/guc/mail-to.ts";
import { coursePeople, eachOnce, parseProfile, parseStaffSlots, profileUrl, STAFF_URL, staffCourses, staffForm } from "../core/guc/people.ts";
import type { CoursePerson } from "../core/guc/people.ts";
import { samePerson } from "../core/guc/names.ts";
import type { GucSlot } from "../core/guc/types.ts";
import { findPeople, matchPeople } from "../src/guc/people-match.ts";
import { GucError } from "../desktop/engine/errors.ts";
import { GucClient, type HttpRequest } from "../desktop/engine/guc-client.ts";
import { Outbox, People } from "../desktop/engine/people.ts";
import { Mailbox } from "../desktop/engine/mailbox.ts";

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
test("outgoing filenames keep the file type and cannot be paths", () => {
  assert.equal(mailName("report.pdf", "Assignment 3"), "Assignment 3.pdf");
  assert.equal(mailName("report.pdf", "Review.final.pdf"), "Review.final.pdf");
  assert.equal(mailName("report.pdf", "../file.pdf"), null);
  assert.equal(mailName("report.pdf", "file.exe"), null);
  assert.equal(mailName("report.pdf", "file\u202egpj.pdf"), null);
});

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

test("the To field: a course brings its teachers, the student's own first; a name brings that person", () => {
  const all = coursePeople({ courses, options: staffCourses(page), taught: parseStaffSlots(table), slots }).people;
  const list = courses.map((c) => ({ ...c, name: c.code === "CSEN 301" ? "Data structures" : "Electrical Circuits I" }));
  const names = (q: string) => matchPeople(q, all, list).map((g) => g.people.map((p) => p.name));
  for (const q of ["csen301", "CSEN 301", "data str"]) assert.deepEqual(names(q), [["Dr. Galal Example", "Nader Fekry", "Someone Else"]], q);
  assert.deepEqual(names("fekr"), [["Nader Fekry"]]);
  assert.ok(!names("").flat().includes("Someone Else"), "nothing typed: only their own");
  assert.deepEqual(findPeople("circuits", all, list).map((p) => p.name), ["Tarek Sample"]);
});

const cp = (id: string, name: string, courseKey: string, o: Partial<CoursePerson> = {}): CoursePerson => ({ id, name, courseKey, code: courseKey, role: "TA", teaches: [], yours: false, ...o });
const brief = (list: CoursePerson[]) => list.map((p) => [p.id, p.courseKey, p.address ?? ""]);
test("a teacher listed twice is one person, the entry with the email, with what the other knew", () => {
  const twice = eachOnce([
    cp("1", "Nader Fekry Sample", "A", { teaches: ["Lab"], address: null }),
    cp("2", "Dr. NADER  Fekry Sample", "A", { role: "Lecturer", teaches: ["Lecture"], yours: true, address: "nader@guc.edu.eg" }),
    cp("1", "Nader Fekry Sample", "B", { address: null }),
  ]);
  assert.deepEqual(brief(twice), [["2", "A", "nader@guc.edu.eg"], ["2", "B", "nader@guc.edu.eg"]]);
  assert.deepEqual([twice[0].role, twice[0].yours, [...twice[0].teaches].sort()], ["Lecturer", true, ["Lab", "Lecture"]]);
  // Known from a mark alone, spelled with other marks and spaces, in another course too.
  for (const name of ["Tala El Sample", "Eng. tala el-sample", "Tala ElSample", "El-Sample, Tala", "Prof. Dr. Tálà El Sample"])
    assert.deepEqual(brief(eachOnce([cp("7", "Tala El-Sample", "A"), cp("", name, "A", { yours: true }), cp("", name, "B")])), [["7", "A", ""], ["7", "B", ""]], name);
  // No one of that name has an email: still once.
  assert.equal(eachOnce([cp("1", "Rana Test Sample", "A", { address: null }), cp("2", "Rana Test Sample", "A", { address: null })]).length, 1);
  assert.equal(eachOnce([cp("", "Rana Test Sample", "A"), cp("", "Rana Test Sample", "B")]).filter((p) => p.name === "Rana Test Sample").length, 2, "one row in each course");
  // The same address proves a shorter or Arabic spelling.
  assert.equal(eachOnce([cp("1", "Nader Fekry Sample", "A", { address: "n@guc.edu.eg" }), cp("", "Nader Sample", "A", { address: "n@guc.edu.eg" })]).length, 1);
  assert.equal(eachOnce([cp("1", "Nader Fekry", "A", { address: "n@guc.edu.eg" }), cp("2", "نادر فكري", "A", { address: "n@guc.edu.eg" })]).length, 1);
});

test("the name on a mark with all their names and the portal's short one are one person, who keeps the email", () => {
  for (const [short, long, address] of [["Nader Sample", "Nader Fekry Aly Mohamed Sample", "nader.ali-sample@guc.edu.eg"], ["Tala Example", "Tala Hassan Example", "tala.hassan-example@guc.edu.eg"], ["Rana Test", "Rana Mostafa Test", "rana.test@guc.edu.eg"]]) {
    const out = eachOnce([cp("1", short, "A", { yours: true, address }), cp("1", short, "B", { address }), cp("", long, "A", { yours: true, address: null })]);
    assert.deepEqual(out.map((p) => [p.id, p.name, p.courseKey, p.address, p.aka]), [["1", short, "A", address, [long]], ["1", short, "B", address, [long]]]);
    // The other way round, and under two portal ids that both teach the student's group.
    assert.equal(eachOnce([cp("1", long, "A", { yours: true, address }), cp("", short, "A", { yours: true })]).length, 1);
    assert.equal(eachOnce([cp("1", short, "A", { yours: true, address }), cp("2", long, "A", { yours: true, address: null })]).length, 1);
    // Typed or written by the AI either way, the email goes to that one address.
    assert.deepEqual([short, long, "Eng. " + long].map((n) => teachersNamed(n, out).map((p) => p.address)), [[address], [address], [address]]);
  }
});

test("a short name that could be someone else stays apart", () => {
  const n = (...list: CoursePerson[]) => eachOnce(list).length, short = (o = {}) => cp("1", "Nader Sample", "A", { yours: true, address: "nader.sample@guc.edu.eg", ...o });
  assert.equal(n(short(), cp("", "Nader Fekry Sample", "A"), cp("", "Nader Adel Sample", "A")), 3, "two people it could be");
  assert.equal(n(short(), cp("2", "Nader Aly Sample", "A", { address: "nader.aly@guc.edu.eg" }), cp("", "Nader Fekry Sample", "A")), 3, "one of them known");
  assert.equal(n(short({ address: "nader.adel-sample@guc.edu.eg" }), cp("", "Nader Fekry Sample", "A")), 2, "an address with another name in it");
  assert.equal(n(short(), cp("", "Nader Fekry Sample", "B")), 2, "no course in common");
  assert.equal(n(short(), cp("", "Nader Sample Fekry", "A")), 2, "another last name");
  assert.equal(n(short(), cp("2", "Nader Fekry Sample", "A", { address: "n.fekry@guc.edu.eg" })), 2, "two addresses");
  assert.equal(n(short(), cp("2", "Nader Fekry Sample", "A", { address: null })), 2, "two ids, and one doesn't teach their group");
  assert.equal(n(short({ address: undefined }), cp("", "Nader Fekry Sample", "A")), 2, "not looked up yet");
});

test("two people are never made one, and no one is given another's email", () => {
  const apart = (...list: CoursePerson[]) => { const out = eachOnce(list); assert.equal(out.length, list.length); assert.deepEqual(new Set(out.map((p) => `${p.id}|${p.name}|${p.address}`)), new Set(list.map((p) => `${p.id}|${p.name}|${p.address}`))); };
  apart(cp("1", "Mona Ali Test", "A", { address: "m1@guc.edu.eg" }), cp("2", "Mona Ali Test", "A", { address: "m2@guc.edu.eg" }));
  apart(cp("1", "Mona Ali Test", "A", { address: "m1@guc.edu.eg" }), cp("2", "Mona Ali Test", "A"));                    // not looked up yet
  apart(cp("1", "Mona Ali", "A", { address: "m1@guc.edu.eg" }), cp("2", "Mona Ali", "B", { address: null }));            // two names, no course in common
  apart(cp("1", "Mona Ali Test", "A", { address: "m1@guc.edu.eg" }), cp("", "Mona Ali", "A"));                          // part of a name
  apart(cp("1", "Mona Ali Test", "A"), cp("2", "Ali Mona Test", "A"));                                                    // the same names in another order
  apart(cp("1", "Mona Ali", "A", { address: "maths@guc.edu.eg" }), cp("2", "Tarek Sample", "A", { address: "maths@guc.edu.eg" })); // a shared mailbox
  apart(cp("1", "Mona Ali Test", "A", { address: "m1@guc.edu.eg" }), cp("2", "Mona Ali Test", "B", { address: "m2@guc.edu.eg" }), cp("", "Mona Ali Test", "C"));
  const near = eachOnce([cp("1", "Mona Ali Test", "A", { address: "m1@guc.edu.eg" }), cp("2", "Mona Ali Test", "B", { address: "m2@guc.edu.eg" }), cp("", "Mona Ali Test", "B", { yours: true })]);
  assert.deepEqual(brief(near), [["1", "A", "m1@guc.edu.eg"], ["2", "B", "m2@guc.edu.eg"]], "the one who teaches that course");
  assert.equal(samePerson("Mona Ali Test Sample", [{ name: "Mona Sample", email: "x@guc.edu.eg" }]), undefined);
  assert.equal(samePerson("Mona Ali Test Sample", [{ name: "Mona Test Ali", email: "x@guc.edu.eg" }]), undefined);
});

test("the engine looks up only names that could be one person, and marks teachers in the directory's answer", async () => {
  const both = table.replace("Someone Else", "Nader Fekry").replace('data-staff-id="13"', 'data-staff-id="14"');
  const mail = (e: string) => `<a id="${P}HyperLinkEmail" href="mailto:${e}">${e}</a>`;
  let down = false;
  const c = client((r) => r.url === profileUrl("12") ? "<p></p>" : r.url === profileUrl("14") ? (down ? Error("x") : mail("nader.fekry@guc.edu.eg")) : r.url === profileUrl("21") ? mail("t.sample@guc.edu.eg")
    : r.url === EWS_URL ? (down ? Error("x") : /Nader|nader/.test(r.body!) ? env("ResolveNames", "NoError", entry("Nader Fekry", "nader.fekry@guc.edu.eg")) : env("ResolveNames", "NoError", entry("Tarek Sample", "t.sample@guc.edu.eg") + entry("Tarek Sample", "other@student.guc.edu.eg")))
    : r.method === "POST" ? both : page);
  const people = new People(c.run), got = await people.staff({ courses, slots });
  const nader = got.people.filter((p) => p.name === "Nader Fekry");
  assert.deepEqual(nader.map((p) => [p.id, p.yours, p.address]), [["14", true, "nader.fekry@guc.edu.eg"]]);
  assert.ok(!c.log.some((r) => r.url === profileUrl("11") || r.url === profileUrl("21")), "no one else's page is read");
  const asked = c.log.length;
  await people.staff({ courses, slots }); assert.equal(c.log.length, asked, "and only once");
  assert.deepEqual((await people.search("tarek")).map((p) => [p.email, p.staff]), [["t.sample@guc.edu.eg", "21"], ["other@student.guc.edu.eg", undefined]]);
  // Pages and a directory that couldn't be read prove nothing: both stay.
  down = true;
  assert.equal((await new People(c.run).staff({ courses, slots })).people.filter((p) => p.name === "Nader Fekry").length, 2);
});

test("an email is read however the page or the directory writes it", () => {
  const link = (text: string, href: string) => parseProfile(`<a id="${P}HyperLinkEmail" href="${href}">${text}</a>`);
  assert.equal(link("Email me", "mailto:Nader.Fekry%40guc.edu.eg?subject=Hi"), "nader.fekry@guc.edu.eg");
  assert.equal(link("nader.fekry@guc.edu.eg; n@x.com", "#"), "nader.fekry@guc.edu.eg");
  assert.equal(link("\u200bnader.fekry@guc.edu.eg&nbsp;", ""), "nader.fekry@guc.edu.eg");
  assert.equal(link("Not given", "mailto:"), undefined);
  const inner = `<t:Resolution><t:Mailbox><t:Name>Tala Test</t:Name><t:EmailAddress>/o=GUC/cn=tala</t:EmailAddress><t:RoutingType>EX</t:RoutingType></t:Mailbox><t:Contact><t:EmailAddresses><t:Entry Key="EmailAddress1">smtp:old@guc.edu.eg</t:Entry><t:Entry Key="EmailAddress2">SMTP:tala.test@guc.edu.eg</t:Entry></t:EmailAddresses></t:Contact></t:Resolution>`;
  assert.deepEqual(parseDirectory(env("ResolveNames", "NoError", inner)), [{ name: "Tala Test", email: "tala.test@guc.edu.eg" }]);
});

test("the lists show a teacher of two courses once, naming both", () => {
  const all = [cp("1", "Nader Fekry", "A"), cp("1", "Nader Fekry", "B", { yours: true }), cp("2", "Nader Fekry", "A", { address: "other@guc.edu.eg" })], list = [{ key: "A", code: "A", name: "Alpha" }, { key: "B", code: "B", name: "Beta" }];
  assert.deepEqual(matchPeople("nader", all, list).map((g) => [g.label, g.people.map((p) => [(p as CoursePerson).id, (p as { also?: string[] }).also])]), [["A Alpha", [["2", undefined]]], ["B Beta", [["1", ["A"]]]]]);
  assert.deepEqual(findPeople("nader", all, list).map((p) => [p.id, p.courseKey, p.also]), [["1", "B", ["A"]], ["2", "A", undefined]]);
});

const many = (n: number, at = "x") => Array.from({ length: n }, (_, i) => `${at}${i}@guc.edu.eg`);
test("Cc and Bcc go out in their own places, and Bcc is written nowhere else", async () => {
  const c = client(() => env("CreateItem", "NoError"));
  await new Outbox(c.run).send("cc", { ...draft, cc: ["lead@guc.edu.eg"], bcc: ["hidden@guc.edu.eg"] });
  const xml = c.log[0].body!, box = (e: string) => `<t:Mailbox><t:EmailAddress>${e}</t:EmailAddress></t:Mailbox>`;
  assert.ok(xml.includes(`<t:ToRecipients>${box("ta@guc.edu.eg")}</t:ToRecipients><t:CcRecipients>${box("lead@guc.edu.eg")}</t:CcRecipients><t:BccRecipients>${box("hidden@guc.edu.eg")}</t:BccRecipients></t:Message>`));
  assert.equal(JSON.stringify(c.log[0]).split("hidden@guc.edu.eg").length, 2, "only there");
  assert.doesNotMatch(sendRequest(draft).body, /CcRecipients|BccRecipients/);
  assert.equal(sendRequest({ ...draft, cc: [], bcc: [] }).body, sendRequest(draft).body);
});

test("one address is on an email once, and the limit counts all three fields", () => {
  const xml = sendRequest({ ...draft, to: ["a@guc.edu.eg", "A@guc.edu.eg"], cc: ["A@GUC.edu.eg", "b@guc.edu.eg"], bcc: ["b@guc.edu.eg", "c@guc.edu.eg"] }).body;
  assert.deepEqual([...xml.matchAll(/EmailAddress>([^<]+)</g)].map((m) => m[1]), ["a@guc.edu.eg", "b@guc.edu.eg", "c@guc.edu.eg"]);
  assert.equal(draftProblem({ ...draft, to: many(10), cc: many(5, "y"), bcc: many(5, "z") }), undefined);
  assert.match(draftProblem({ ...draft, to: many(10), cc: many(5, "y"), bcc: many(6, "z") })!, /20 people/);
  assert.equal(draftProblem({ ...draft, to: [], bcc: ["c@guc.edu.eg"] }), undefined);
  const wrong = draftProblem({ ...draft, bcc: ["secret person"] })!;
  assert.match(wrong, /Bcc/); assert.doesNotMatch(wrong, /secret/, "an error can be logged");
});

test("the window's request carries Cc and Bcc, and one without them still works", () => {
  const ask = { action: "gucMailSend", id: "3f0e8a52-6a0f-4c53-9f3e-3b1f0c1b2a11", ...draft, body: "Hello" };
  assert.deepEqual(requestSchema.parse(ask), ask);
  const full = { ...ask, cc: ["b@guc.edu.eg"], bcc: ["c@guc.edu.eg"] };
  assert.deepEqual(requestSchema.parse(full), full);
  assert.equal(requestSchema.safeParse({ ...ask, bcc: ["not an address"] }).success, false);
  const main = readFileSync(new URL("../desktop/main.ts", import.meta.url), "utf8");
  assert.match(main, /outbox\.send\(request\.id, \{[^}]*to: request\.to, cc: request\.cc, bcc: request\.bcc,/);
});

test("the person's own sent copy shows who was in Bcc; mail from others has none", () => {
  const box = (tag: string, e: string) => `<t:${tag}><t:Mailbox><t:Name>${e}</t:Name><t:EmailAddress>${e}</t:EmailAddress></t:Mailbox></t:${tag}>`;
  const open = (more: string) => parseOpen(env("GetItem", "NoError", `<m:Items><t:Message><t:ItemId Id="1"/><t:Subject>Hi</t:Subject><t:Body BodyType="Text">x</t:Body>${box("ToRecipients", "a@guc.edu.eg")}${more}</t:Message></m:Items>`));
  assert.deepEqual(open(box("BccRecipients", "c@guc.edu.eg")).bcc, ["c@guc.edu.eg"]);
  assert.ok(!("bcc" in open("")));
  assert.match(openRequest("1").body, /message:BccRecipients/);
});

test("the short portal name and the long name on the student's own mark are one person, whatever is known of the address", () => {
  const long = "Nader Fekry Nour Eldin Sample", mark = cp("", long, "A", { yours: true });
  const one = (...list: CoursePerson[]) => { const out = eachOnce(list).filter((p) => p.id === "1" || !p.id); assert.deepEqual(out.map((p) => [p.id, p.aka]), [["1", [long]]]); };
  // Their address may join and spell the names its own way, not have been read yet, or not exist.
  for (const address of ["nader.nooreldin@guc.edu.eg", "nader.noureldeen-sample@guc.edu.eg", "nadersample@guc.edu.eg", "nader.sample@guc.edu.eg", null, undefined])
    one(cp("1", "Nader Sample", "A", { yours: true, address }), { ...mark, address: null });
  // Someone of a like name who teaches only other groups isn't in the way.
  one(cp("1", "Nader Sample", "A", { yours: true, address: "nader.sample@guc.edu.eg" }), mark, cp("2", "Nader Adel Sample", "A", { address: "nader.adel@guc.edu.eg" }));
  // One who also teaches the student's group is, and so is another name in the address.
  assert.equal(eachOnce([cp("1", "Nader Sample", "A", { yours: true }), mark, cp("2", "Nader Adel Sample", "A", { yours: true })]).length, 3);
  assert.equal(eachOnce([cp("1", "Nader Sample", "A", { yours: true, address: "nader.adel-sample@guc.edu.eg" }), mark]).length, 2);
  assert.equal(eachOnce([cp("1", "Nader Sample", "A", { address: undefined }), mark]).length, 2, "not a teacher of their group, and not looked up");
});

const found = (id: string) => `<m:RootFolder IncludesLastItemInRange="true"><t:Items><t:Message><t:ItemId Id="${id}" ChangeKey="old"/><t:Subject>Quiz 2</t:Subject><t:DateTimeReceived>2026-12-20T08:00:00Z</t:DateTimeReceived><t:From><t:Mailbox><t:Name>Nader Fekry</t:Name><t:EmailAddress>ta@guc.edu.eg</t:EmailAddress></t:Mailbox></t:From></t:Message></t:Items></m:RootFolder>`;
const op = (r: HttpRequest) => /\/(\w+)$/.exec(r.headers!.SOAPAction)![1];
/** Exchange with one message in the Inbox; `fail` breaks one of its operations. */
const exchange = (fail?: { op: string; with: string | Error }) => client((r) => {
  const o = op(r);
  if (fail?.op === o) return fail.with;
  return o === "FindItem" ? env(o, "NoError", found("AAMk1")) : o === "GetItem" ? env(o, "NoError", `<m:Items><t:Message><t:ItemId Id="AAMk1" ChangeKey="now"/></t:Message></m:Items>`)
    : o === "CreateAttachment" ? env(o, "NoError", `<m:Attachments><t:FileAttachment><t:AttachmentId Id="f" RootItemId="D1" RootItemChangeKey="k2"/></t:FileAttachment></m:Attachments>`)
    : o === "CreateItem" ? env(o, "NoError", `<m:Items><t:Message><t:ItemId Id="D1" ChangeKey="k1"/></t:Message></m:Items>`) : env(o, "NoError");
});
const reply = { ...draft, reply: { mail: mailId("AAMk1") } }, pdf = { name: "a.pdf", type: "application/pdf", data: new Uint8Array([1]) };

test("a reply goes out in the conversation of the mail it answers, once", async () => {
  const c = exchange(), out = new Outbox(c.run);
  await Promise.all([out.send("a", reply), out.send("a", reply)]);
  assert.deepEqual(c.log.map(op), ["FindItem", "GetItem", "CreateItem"]);
  assert.match(c.log[2].body!, /SendAndSaveCopy.*<t:ReplyToItem><t:Subject>.*<t:ToRecipients>.*ta@guc.*<\/t:ToRecipients><t:ReferenceItemId Id="AAMk1" ChangeKey="now"\/><t:NewBodyContent BodyType="Text">Hello/s);
  // From an open message its own id is known, so the Inbox isn't searched.
  const open = exchange(); await new Outbox(open.run).send("b", { ...draft, reply: { item: "AAMk1" } });
  assert.deepEqual(open.log.map(op), ["GetItem", "CreateItem"]);
});

test("a reply with files is saved, given its files, then sent, and only the last step sends", async () => {
  const c = exchange(); await new Outbox(c.run).send("a", { ...reply, attachments: [pdf] });
  assert.deepEqual(c.log.map(op), ["FindItem", "GetItem", "CreateItem", "CreateAttachment", "SendItem"]);
  assert.match(c.log[2].body!, /MessageDisposition="SaveOnly"/); assert.match(c.log[3].body!, /ParentItemId Id="D1" ChangeKey="k1".*a\.pdf/s); assert.match(c.log[4].body!, /ItemId Id="D1" ChangeKey="k2"/);
  // The files are refused: nothing went, and Clem's own draft is put away.
  const bad = exchange({ op: "CreateAttachment", with: env("CreateAttachment", "ErrorAttachmentSizeLimitExceeded") });
  await assert.rejects(new Outbox(bad.run).send("a", { ...reply, attachments: [pdf] }), /wasn't sent/);
  assert.equal(op(bad.log.at(-1)!), "DeleteItem"); assert.match(bad.log.at(-1)!.body!, /MoveToDeletedItems.*Id="D1"/s);
  // The send's own answer is lost: it may have gone, so nothing is tried again or removed.
  const lost = exchange({ op: "SendItem", with: Object.assign(Error("reset"), { code: "ECONNRESET" }) });
  await assert.rejects(new Outbox(lost.run).send("a", { ...reply, attachments: [pdf] }), /Look in your Sent folder/);
  assert.equal(lost.log.filter((r) => op(r) === "SendItem").length, 1); assert.ok(!lost.log.some((r) => op(r) === "DeleteItem"));
});

test("a reply to a mail that is gone is never sent as something else", async () => {
  const c = exchange(), box = new Mailbox(c.run);
  await assert.rejects(new Outbox(c.run).send("a", { ...draft, reply: { mail: "nope" } }), /nothing was sent/);
  assert.ok(!c.log.some((r) => op(r) === "CreateItem"));
  const gone = exchange({ op: "GetItem", with: env("GetItem", "ErrorItemNotFound") });
  await assert.rejects(new Outbox(gone.run).send("a", reply), /nothing was sent/);
  // The card asks which mail it is before Send.
  assert.deepEqual(await box.about(mailId("AAMk1")), { from: "Nader Fekry <ta@guc.edu.eg>", subject: "Quiz 2", received: "2026-12-20T08:00:00Z" });
  assert.equal(await box.about("nope"), null);
  const ask = { action: "gucMailSend", id: "3f0e8a52-6a0f-4c53-9f3e-3b1f0c1b2a11", ...reply, body: "Hello" };
  assert.deepEqual(requestSchema.parse(ask), ask);
  assert.match(readFileSync(new URL("../desktop/main.ts", import.meta.url), "utf8"), /outbox\.send\(request\.id, \{ reply: request\.reply,/);
});
