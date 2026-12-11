// The Mail tab's live mailbox (core/guc/mailbox.ts, desktop/engine/mailbox.ts), and that using it changes nothing about
// how the sync notices mail or what the AI reads.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EWS_URL } from "../core/guc/ews.ts";
import { cleanMail, filesRequest, foldersRequest, mailLink, openRequest, pageRequest, readAllRequest, readSomeRequest, searchWords } from "../core/guc/mailbox.ts";
import { runGucTool } from "../desktop/engine/ai-tools.ts";
import { Engine } from "../desktop/engine/index.ts";
import { mailPictures } from "../desktop/mail-pictures.ts";
import { fakeGuc, fakeMailbox, host, noWait, site, type BoxMail } from "./guc-fake.ts";

const b64 = (s: string) => Buffer.from(s).toString("base64");
async function setup(inbox: BoxMail[], o: Parameters<typeof fakeMailbox>[1] = {}) {
  const pages = site(), ops: string[] = [], updates: string[] = [];
  pages[EWS_URL] = fakeMailbox(inbox, { ops, updates, ...o });
  const engine = await Engine.open("owner-box", host(), { http: fakeGuc(pages).http, sleep: noWait, memory: true, jobs: false });
  await engine.connect("student.name", "secret");
  ops.length = 0;
  return { engine, ops, updates, close: () => engine.close() };
}
const many = (n: number): BoxMail[] => Array.from({ length: n }, (_, i) => ({ id: "M" + i, subject: "Notice " + i, from: "Student Affairs", at: new Date(Date.UTC(2026, 8, 1) + i * 36e5).toISOString(), body: "Body " + i }));

test("nothing the Mail tab can send writes anything but the read mark", () => {
  const sent = [foldersRequest(), pageRequest({ folder: "inbox", query: "x" }), openRequest("A"), filesRequest(["A"]), readAllRequest("inbox"), readSomeRequest(["A", "B"])];
  for (const r of sent) assert.doesNotMatch(r.body + r.headers.SOAPAction, /DeleteItem|SendItem|MoveItem|CopyItem|CreateItem|EmptyFolder|SendAndSaveCopy|SendOnly/);
  assert.match(readAllRequest("inbox").headers.SOAPAction, /\/MarkAllItemsAsRead$/);
  assert.match(readAllRequest("inbox").body, /<m:ReadFlag>true<.*<m:SuppressReadReceipts>true</s);
  const some = readSomeRequest(["A", "B"]).body;
  assert.deepEqual([...new Set([...some.matchAll(/FieldURI FieldURI="([^"]+)"/g)].map((m) => m[1]))], ["message:IsRead"]);
  assert.match(some, /SuppressReadReceipts="true"/);
});

test("every message of the mailbox is listed, page by page, and searched on the server", async () => {
  const t = await setup(many(130), { folders: { sentitems: [{ id: "S1", subject: "My excuse", from: "Student Name", at: "2026-09-02T08:00:00Z", read: true }] } });
  try {
    const box = t.engine.mailbox;
    assert.deepEqual((await box.folders()).map((f) => [f.id, f.name, f.total]), [["inbox", "Inbox", 130], ["sentitems", "Sent", 1]], "mail folders only");
    const ids: string[] = [];
    for (let next: number | undefined = 0; next !== undefined;) { const p = await box.page({ folder: "inbox", offset: next }); ids.push(...p.items.map((m) => m.id)); next = p.next; }
    assert.equal(ids.length, 130); assert.equal(new Set(ids).size, 130); assert.equal(ids[0], "M129", "newest first");
    const found = await box.page({ folder: "inbox", query: "notice 77" });
    assert.deepEqual(found.items.map((m) => [m.subject, m.preview]), [["Notice 77", "Body 77"]], "older than the 60 the sync keeps");
    assert.deepEqual((await box.page({ folder: "sentitems" })).items.map((m) => m.subject), ["My excuse"]);
    assert.ok(!t.ops.some((op) => /Update|Mark/.test(op)), "looking marks nothing");
  } finally { await t.close(); }
  assert.equal(searchWords('quiz (2): "now"'), "quiz 2 now");
  assert.equal(searchWords("from:ahmed quiz"), "from:ahmed quiz");
});

test("a message opens as it was written, with its pictures and attachments", async () => {
  const pdf = b64("%PDF-1.4 hello"), png = b64("png");
  const t = await setup([{ id: "A1", subject: "Lab", from: "Dr. Salma", at: "2026-09-02T08:00:00Z", html: '<html><body><p>See <a href="https://cms.guc.edu.eg/x">the CMS</a></p><img src="cid:logo@1"></body></html>',
    files: [{ id: "F/1+a=", name: "Sheet 1.pdf", type: "application/pdf", data: pdf }, { id: "F2", name: "logo.png", type: "image/png", data: png, cid: "logo@1" }, { id: "F3", name: "Old thread", type: "", data: b64("Subject: x"), mail: true }] }]);
  try {
    const m = await t.engine.mailbox.open("A1");
    assert.match(m.html, /href="https:\/\/cms\.guc\.edu\.eg\/x"/);
    assert.ok(m.html.includes(`src="data:image/png;base64,${png}"`));
    assert.deepEqual(m.files.map((f) => f.name), ["Sheet 1.pdf", "Old thread.eml"], "the picture in the text isn't a file");
    assert.equal(m.opened, true); assert.equal(m.to[0], "Student Name <student.name@guc.edu.eg>");
    const f = await t.engine.mailbox.file("F/1+a=");
    assert.deepEqual([f.name, f.type, f.data], ["Sheet 1.pdf", "application/pdf", pdf]);
    assert.equal(Buffer.from((await t.engine.mailbox.file("F3")).data, "base64").toString(), "Subject: x");
    assert.equal((await t.engine.mailbox.open("A1")).opened, false, "read on Exchange now");
    await assert.rejects(t.engine.mailbox.open("gone"), /no longer/);
    // The hub's own count follows.
    assert.equal((await t.engine.overview()).counts.mail, 1);
    assert.equal(await t.engine.mailSeen(["A1"]), 1);
    assert.equal((await t.engine.overview()).counts.mail, 0);
  } finally { await t.close(); }
});

for (const old of [false, true]) test(`mark all as read${old ? " on a server without it" : ""}`, async () => {
  const inbox = many(120), t = await setup(inbox, { old });
  try {
    assert.equal((await t.engine.mailbox.page({ folder: "inbox" })).items[0].preview, old ? "" : "Body 119");
    await t.engine.mailbox.readAll("inbox");
    assert.ok(inbox.every((m) => m.read));
    await t.engine.mailSeen("inbox");
    assert.equal((await t.engine.overview()).counts.mail, 0);
    await t.engine.sync();
    assert.equal((await t.engine.overview()).counts.mail, 0);
  } finally { await t.close(); }
});

test("browsing, opening and marking all read leave the AI's mail exactly as it was", async () => {
  const run = async (browse: boolean) => {
    const inbox = many(80), t = await setup(inbox), reads: string[] = [];
    try {
      const use = async () => {
        if (!browse) return;
        const { items } = await t.engine.mailbox.page({ folder: "inbox" });
        await t.engine.mailbox.open(items[0].id); await t.engine.mailSeen([items[0].id]);
        await t.engine.mailbox.page({ folder: "inbox", query: "quiz" });
        await t.engine.mailbox.readAll("inbox"); await t.engine.mailSeen("inbox");
      };
      await use();
      // A quiz mail that arrives, and is even read in the Mail tab, before Clem's next check.
      inbox.push({ id: "Q1", subject: "CSEN 701 Quiz 2", from: "Dr. Salma", at: "2026-10-01T08:00:00Z", body: "CSEN 701 Quiz 2 is on 15/10/2026 at 10:00 in H14." });
      await use();
      await t.engine.sync();
      const events = await t.engine.db.query<{ kind: string; event_key: string; title: string; course_key: string }>("select kind, event_key, title, course_key from guc_events where kind = 'new_mail' order by event_key");
      const [snap] = await t.engine.db.query<{ data: { mail: Record<string, unknown>[] }; seen: { mailIds: string[] } }>("select data, seen from guc_snapshots order by id desc limit 1");
      reads.push(String(await runGucTool({ engine: t.engine, owner: "owner-box", subjects: [] }, { action: "guc.mail", limit: 60 })).replace(/ · unread/gi, ""));
      return { events, mail: snap.data.mail.map(({ read: _r, ...m }) => m), ids: snap.seen.mailIds, coming: (await t.engine.deadlines()).map(({ id, title, due }) => ({ id, title, due })) };
    } finally { await t.close(); }
  };
  const without = await run(false), withTab = await run(true);
  assert.ok(without.events.some((e) => /Quiz 2/.test(e.title) && e.course_key), "the quiz mail is news about its course");
  assert.ok(without.mail.some((m) => /15\/10\/2026/.test(String(m.text))), "and its text is kept for the date reader");
  assert.deepEqual(withTab, without);
});

test("a message's HTML keeps its look and loses everything that could act", () => {
  const { html, remote } = cleanMail(`<html><head><style>@import url(http://x.com/a.css);p.M{margin:0;background:url(https://x.com/b.png)}</style><base href="https://evil.com"><meta http-equiv="refresh" content="0;url=https://evil.com"></head>
    <body bgcolor="#eeeeee" onload="x()"><!--[if mso]>office<![endif]--><script>alert(1)</script><form action="https://evil.com"><input name="password"><p class="M" onclick="x()" style="color:red;background:url('https://x.com/c.png')">Hi https://guc.edu.eg/page.</p></form>
    <a href="javascript:alert(1)">bad</a><a href="http://www.guc.edu.eg/a?b=1&amp;c=2">good</a><a href="mailto:a@guc.edu.eg">mail</a><iframe src="https://evil.com"></iframe>
    <img src="https://x.com/banner.png" width="600"><img src="https://x.com/t.gif" width="1" height="1"><img src="file:///c:/x.png"><svg onload="x()"></svg></body></html>`);
  assert.doesNotMatch(html, /script|onclick|onload|javascript:|<form|<input|iframe|evil\.com|@import|url\(|office|<svg|file:|t\.gif/i);
  assert.match(html, /class="M"/); assert.match(html, /color:red/); assert.match(html, /bgcolor="#eeeeee"/); assert.match(html, /p\.M\{margin:0/);
  assert.match(html, /<a href="https:\/\/guc\.edu\.eg\/page"[^>]*>https:\/\/guc\.edu\.eg\/page<\/a>\./, "a written address becomes a link, its full stop left out");
  assert.match(html, /href="http:\/\/www\.guc\.edu\.eg\/a\?b=1&amp;c=2"/); assert.match(html, /href="mailto:a@guc\.edu\.eg"/);
  assert.equal(remote, 1); assert.match(html, /data-src="https:\/\/x\.com\/banner\.png"/); assert.doesNotMatch(html, / src="https/);
  assert.equal(cleanMail("<html><body> </body></html>").html, "");
  for (const bad of ["file:///c:/a.exe", "javascript:1", "https://user:pw@guc.edu.eg", "ms-settings:", "https://localhost/x", "nonsense"]) assert.equal(mailLink(bad), null, bad);
});

test("pictures on other sites come only from public https hosts, redirects included", async () => {
  const asked: string[] = [];
  const fetcher = (async (u: URL) => {
    asked.push(u.href);
    if (u.pathname === "/inside") return new Response(null, { status: 302, headers: { location: "https://192.168.1.1/a.png" } });
    if (u.pathname === "/page") return new Response("<html>", { headers: { "content-type": "text/html" } });
    return new Response("img", { headers: { "content-type": "image/png" } });
  }) as unknown as typeof fetch;
  const got = await mailPictures(["https://x.com/a.png", "http://x.com/b.png", "https://127.0.0.1/c.png", "https://x.com/inside", "https://x.com/page", "https://printer.local/d.png"], fetcher);
  assert.deepEqual(got, { "https://x.com/a.png": `data:image/png;base64,${b64("img")}` });
  assert.deepEqual(asked.sort(), ["https://x.com/a.png", "https://x.com/inside", "https://x.com/page"]);
});
