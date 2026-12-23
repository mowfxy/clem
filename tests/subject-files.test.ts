// Subjects often have files of the same name (a formula sheet, Lecture 1). Clem always says whose a file is, never hands
// over another subject's as this one's, and can still open any of them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findCited, linkCitations, readCitation } from "../core/citations.ts";
import { attachText, exactFile, readFile, toldApart, type LibraryFile } from "../core/file-tools.ts";
import { Engine } from "../desktop/engine/index.ts";
import { runGucTool } from "../desktop/engine/ai-tools.ts";
import type { Finder } from "../src/files/finder.ts";
import { fakeGuc, host, noWait, site } from "./guc-fake.ts";

// The window's modules leave out ".ts", which its bundler adds.
registerHooks({ resolve: (name, context, next) => { try { return next(name, context); } catch (e) { if (!name.startsWith(".")) throw e; try { return next(name + ".ts", context); } catch { return next(name + ".tsx", context); } } } });
const { findTask } = await import("../src/files/finder.ts");

const NOW = Date.parse("2026-11-08T08:00:00Z");
const SUBJECTS = [{ id: "subj-emb", name: "Embedded" }, { id: "subj-mp", name: "Micro" }];

async function open() {
  const dir = await mkdtemp(join(tmpdir(), "clem-own-")), owner = "owner-a";
  const engine = await Engine.open(owner, host({ files: join(dir, "Files"), temp: join(dir, "temp") }), { http: fakeGuc(site(), { files: {} }).http, sleep: noWait, memory: true, jobs: false, clock: () => NOW });
  await engine.connect("student.name", "secret");
  await engine.link("subj-emb", "1201:64");
  await engine.link("subj-mp", "1202:64");
  await (engine as any).light;
  await engine.db.query("delete from guc_materials where owner_id = $1", [owner]);
  const add = (id: string, course: string, title: string, at = "2026-11-01") => engine.db.query("insert into guc_materials (owner_id, material_id, course_key, week, title, kind, url, first_seen) values ($1, $2, $3, 'Week: 2026-11-07', $4, 'Other', $5, $6)", [owner, id, course, title, `https://cms.guc.edu.eg/Uploads/x/${id}.pdf`, at]);
  // What a file says is not the point here: its text names its id.
  (engine as any).fileText = async (id: string) => ({ name: (await engine.db.query<{ title: string }>("select title from guc_materials where material_id = $1", [id]))[0].title + ".pdf", unit: "page", parts: ["text of " + id], stored: false, cached: false });
  const run = (request: Record<string, unknown>, scope?: string) => runGucTool({ engine, owner, subjects: SUBJECTS, now: NOW, scope }, request) as Promise<any>;
  return { add, run, close: async () => { await engine.close(); await rm(dir, { recursive: true, force: true }); } };
}

test("a file named in a subject's chat is that subject's; another course's is offered by id, never handed over", async () => {
  const t = await open();
  try {
    await t.add("mp1", "1202:64", "Formula sheet", "2026-11-05");
    const none = await t.run({ action: "guc.read", file: "Formula sheet.pdf" }, "subj-emb");
    assert.match(none.error, /Embedded.* has no CMS file "Formula sheet\.pdf"/);
    assert.match(none.error, /id mp1, from Micro/);
    assert.match((await t.run({ action: "guc.save", file: "Formula sheet" }, "subj-emb")).error, /has no CMS file/, "nor saved as this one's");

    const other = await t.run({ action: "guc.read", file: "mp1" }, "subj-emb");
    assert.match(other, /belongs to Micro .*\(NOT this chat's subject, which is Embedded[^]*text of mp1/, "still opens by id, and says whose it is");

    await t.add("emb1", "1201:64", "Formula sheet");
    const own = await t.run({ action: "guc.read", file: "Formula sheet" }, "subj-emb");
    assert.match(own, /belongs to Embedded .*\(this chat's subject\)[^]*text of emb1/);
    assert.match(await t.run({ action: "guc.read", file: "Formula sheet", subject: "Micro" }, "subj-emb"), /text of mp1/, "a named subject is used");

    const anywhere = await t.run({ action: "guc.read", file: "Formula sheet" });
    assert.match(anywhere.error, /id mp1, from Micro.*id emb1, from Embedded/, "outside a subject the two are told apart");
    assert.doesNotMatch(await t.run({ action: "guc.read", file: "emb1" }), /this chat's subject/);
  } finally { await t.close(); }
});

test("many files of like names elsewhere never hide this subject's", async () => {
  const t = await open();
  try {
    await t.add("emb1", "1201:64", "Formula sheet", "2026-09-01");
    for (let i = 0; i < 12; i++) await t.add("e" + i, "1201:64", `Quiz ${i} formula sheet`, "2026-11-06");
    for (let i = 0; i < 45; i++) await t.add("m" + i, "1202:64", `Formula sheet part ${i}`, "2026-11-07");
    assert.match(await t.run({ action: "guc.read", file: "Formula sheet" }, "subj-emb"), /text of emb1/);
    const found = await t.run({ action: "guc.search", query: "formula sheet" }, "subj-emb");
    assert.match(found, /in Embedded[^]*file emb1/);
    assert.doesNotMatch(found, /CSEN 702/, "only this subject's when it has some");
    assert.match(await t.run({ action: "guc.search", query: "part 44" }, "subj-emb"), /Nothing on CMS matches "part 44" in Embedded[^]*id m44/);
  } finally { await t.close(); }
});

test("a source chip opens the file that was read: by its id, then this subject's, then another's", async () => {
  const cite = (md: string) => readCitation(/\((source:[^)]*)\)/.exec(linkCitations(md))![1])!;
  assert.deepEqual(cite("[[Formula sheet.pdf, p. 2]](#/app/guc/cms/399%3A70/mp1)"), { name: "Formula sheet.pdf", page: 2, cms: "mp1" });
  assert.deepEqual(cite("[[Formula sheet.pdf]](https://example.com/app)"), { name: "Formula sheet.pdf", page: undefined });
  const mine = { id: "a", name: "Formula sheet.pdf" }, theirs = { id: "b", name: "Formula sheet.pdf" };
  const hits = [{ ...theirs, id: "mp1", courseKey: "2" }, { ...mine, id: "emb1", courseKey: "1" }], cms = async () => ({ hits, courseKey: "1" });
  const c = { name: "Formula sheet.pdf" };
  assert.deepEqual(await findCited(c, { own: [mine], all: [theirs, mine], cms }), { file: mine });
  assert.deepEqual(await findCited(c, { own: [], all: [theirs], cms }), { hit: hits[1] }, "this course's CMS file before another subject's saved one");
  assert.deepEqual(await findCited({ ...c, cms: "mp1" }, { own: [mine], all: [theirs, mine], cms }), { hit: hits[0] }, "the file that was read");
  assert.deepEqual(await findCited({ ...c, cms: "mp1" }, { own: [mine], all: [mine, { ...theirs, id: "guc_mp1" }], cms }), { file: { ...theirs, id: "guc_mp1" } }, "its saved copy");
  assert.deepEqual(await findCited(c, { own: [], all: [theirs], cms: async () => { throw Error("offline"); } }), { file: theirs });
  assert.equal(await findCited(c, { own: [], all: [] }), undefined);
});

test("attaching by name takes this subject's file, asks when it can't tell, and never loses one to its namesake", async () => {
  const file = (id: string, spaceId: string) => ({ id, name: "Formula sheet.pdf", type: "application/pdf", size: 1, created: 0, spaceId });
  const finder = (here?: string): Finder => ({ files: () => [file("b", "mp"), file("a", "emb")], spaces: () => [{ id: "emb", name: "Embedded", kind: "subject" }, { id: "mp", name: "Micro", kind: "subject" }] as any, here, text: async (f) => "text of " + f.id, opened: [], found: new Map() });
  const attach = (here: string | undefined, name: string) => findTask(finder(here), "attach", { file: name }) as Promise<{ data: any }>;
  assert.deepEqual([(await attach("emb", "formula sheet.pdf")).data.id, (await attach("emb", "formula sheet.pdf")).data.where], ["a", 'subject "Embedded" (this conversation\'s)']);
  assert.equal((await attach("emb", "b")).data.where, 'subject "Micro"', "another subject's, by id");
  await assert.rejects(attach(undefined, "Formula sheet.pdf"), /more than one place: b in subject "Micro"; a in subject "Embedded"/);

  const library: LibraryFile[] = [{ name: "Formula sheet.pdf", text: "text of a" }];
  assert.equal(attachText(library, "Formula sheet.pdf", "text of a"), "Formula sheet.pdf");
  assert.equal(attachText(library, "Formula sheet.pdf", "text of b"), "Formula sheet.pdf (2)");
  assert.equal(attachText(library, "Formula sheet.pdf", "text of b"), "Formula sheet.pdf (2)", "attached twice is one file");
  assert.match(JSON.stringify(readFile(library, { file: "Formula sheet.pdf (2)" })), /text of b/);
  assert.equal(library.length, 2);

  const both = [file("a", "emb"), file("b", "mp")];
  assert.equal(exactFile(both, "Formula sheet.pdf")?.id, "a");
  assert.equal(exactFile(both, "formula sheet.pdf (2)")?.id, "b", "its pages are the second file's, not the first's");
  assert.equal(toldApart(both, [{ id: "emb", name: "Embedded" }]), "Formula sheet.pdf (id a, in Embedded); Formula sheet.pdf (id b, in no subject)");
});
