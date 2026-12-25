// Routines (core/proactivity/routines.ts, desktop/engine/organizer.ts) and the paced GUC pulse: what the AI builds from
// the person's words runs in their own engine, fires the moment a sync finds matching news, posts to their webhook,
// answers its own webhook only with its key, and watches pages from a baseline.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { Readable } from "node:stream";
import type { AddressInfo } from "node:net";
import { cronTooOften, matchChange, readRoutineReply, triggerSchema } from "../core/proactivity/routines.ts";
import { dueParts, PACE } from "../desktop/engine/guc-sync.ts";
import { Engine } from "../desktop/engine/index.ts";
import { serveHooks } from "../desktop/engine/hooks.ts";
import { checkGrade, fakeGuc, host as fakeHost, noWait, site } from "./guc-fake.ts";
import { portalUrls } from "../core/guc/parse.ts";

const space = (id: string, name: string, extra = {}) => ({ id, name, kind: "subject" as const, description: "", memory: "", sources: [], ...extra });
async function engine(o: { complete?: (r: { system: string; user: string }) => Promise<string>; http?: ReturnType<typeof fakeGuc>["http"] } = {}) {
  const h = Object.assign(fakeHost(), { pushed: [] as { title: string; body: string }[] });
  h.workspace = async () => ({ spaces: [space("emb", "Embedded", { description: "CSEN 701" })], plans: [], chats: [{ id: "main", kind: "main", messages: [] }], files: [], studySets: [], automations: [] });
  h.notify = (n) => { h.pushed.push({ title: n.title, body: n.body }); };
  if (o.complete) h.complete = o.complete;
  const e = await Engine.open("rt-owner", h, { memory: true, jobs: false, http: o.http, sleep: noWait });
  h.speaker = e.organizer;
  return { e, o: e.organizer, h };
}
/** A local server standing in for the person's own webhook (or a page they watch). */
async function local(respond: (body: string) => string = () => "ok") {
  const got: { path: string; body: string }[] = [];
  const server = createServer(async (req, res) => { let body = ""; for await (const c of req) body += c; got.push({ path: req.url || "", body }); res.end(respond(body)); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, got, close: () => server.close() };
}

test("routine checks: any trigger the person describes, never a schedule that is only noise", () => {
  assert.ok(triggerSchema.safeParse({ type: "schedule", cron: "30 21 * * 6" }).success);
  assert.equal(triggerSchema.safeParse({ type: "schedule", cron: "every day" }).success, false);
  assert.equal(cronTooOften("* * * * *"), true);
  assert.equal(cronTooOften("*/5 * * * *"), true);
  assert.equal(cronTooOften("0 8 * * 0"), false);
  assert.equal(triggerSchema.safeParse({ type: "page", url: "ftp://x.y/z" }).success, false);
  const t = triggerSchema.parse({ type: "change", kinds: ["new_grade"], subject: "Embedded" }) as Extract<ReturnType<typeof triggerSchema.parse>, { type: "change" }>;
  assert.equal(matchChange(t, { key: "a", kind: "new_grade", title: "Midterm grade out: CSEN 701", detail: "", subject: "Embedded" }), true);
  assert.equal(matchChange(t, { key: "b", kind: "new_announcement", title: "x", detail: "", subject: "Embedded" }), false);
  assert.deepEqual(readRoutineReply('{"say": null}'), { say: null, important: false });
  assert.deepEqual(readRoutineReply('ok {"say":"Quiz moved.","important":true}'), { say: "Quiz moved.", important: true });
});

test("the GUC pulse reads only what is due: mail and pages often, heavy pages rarely, slower at night", () => {
  const now = Date.UTC(2026, 10, 13, 10, 0);
  assert.deepEqual(dueParts(undefined, now, 12), ["mail", "pages", "catalog", "grades", "exams", "attendance", "courses", "schedule", "transcript"], "everything the first time");
  const just = Object.fromEntries(Object.keys(PACE).map((p) => [p, now - 4 * 60_000]));
  assert.deepEqual(dueParts(just, now, 12), ["mail"], "four minutes on, only mail");
  assert.deepEqual(dueParts(just, now, 3), [], "at night the same gap is not enough");
});

test("a change routine fires right after the sync that found a grade, tells the person and posts to their webhook", async () => {
  const hook = await local();
  const pages = site(), guc = fakeGuc(pages), asked: string[] = [];
  // The same model also reads course posts for deadlines (core/guc/deadline-ai.ts): only the routine's request is kept here.
  const { e, o } = await engine({ http: guc.http, complete: async (r) => {
    if (/^Today: .*\nCourse: /.test(r.user)) return JSON.stringify({ deadlines: [], cancel: [] });
    asked.push(r.user); return JSON.stringify({ say: "Your CSEN 701 midterm is out: 17/20.", important: true });
  } });
  try {
    await e.connect("student.name", "secret");
    await e.db.query("insert into subject_links (owner_id, subject_id, course_key) values ('rt-owner', 'emb', '1201:64')");
    const made = await o.tool({ action: "clem.routine", title: "Grades the moment they land", instructions: "Tell me the grade and how it compares.", trigger: { type: "change", kinds: ["new_grade"] }, post: hook.url + "/clem" }) as { ok: boolean; card?: string; runs: string };
    assert.equal(made.ok, true);
    assert.equal(made.card, undefined, "facts for the AI to confirm in a sentence, no card");
    pages[portalUrls.grades] = checkGrade({ mid701: "17/20" });
    await e.sync();
    // The run posts to the webhook first, then says it in the main thread: wait for the whole run, not the POST.
    for (let i = 0; i < 250 && !(await o.routines())[0]?.lastResult; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(hook.got.length, 1, "posted once");
    const body = JSON.parse(hook.got[0].body);
    assert.equal(body.event.kind, "change");
    assert.match(body.event.changes[0].title, /Midterm grade out: CSEN 701/);
    assert.equal(body.message, "Your CSEN 701 midterm is out: 17/20.");
    assert.match(asked[0], /Event:[\s\S]*Midterm grade out/, "the model saw the change as data");
    const posts = (await o.inbox()).posts.map((p) => p.content);
    assert.ok(posts.includes("Your CSEN 701 midterm is out: 17/20."), "said in the main thread as a plain message");
    const [row] = await o.routines();
    assert.equal(row.runs, 1);
    assert.match(String(row.lastResult), /told, posted/);
  } finally { hook.close(); await e.close(); }
});

test("a webhook routine answers only its own key, sent outside the URL; without a model it says what came in", async () => {
  const { e, o } = await engine();
  try {
    const made = await o.tool({ action: "clem.routine", title: "Gym booking", trigger: { type: "webhook" }, think: false }) as { webhook: string; key?: string; note: string };
    const url = new URL(made.webhook), id = url.pathname.split("/").pop()!;
    // The link carries no key, and the AI never sees it (it would stay in the chat): Settings copies it.
    assert.equal(url.search, "");
    assert.equal(made.key, undefined);
    assert.doesNotMatch(JSON.stringify(made), /whk_/);
    assert.match(made.note, /X-Clem-Key/);
    const [listed] = await o.routines() as { hook?: string; hookKey?: string; rekey?: true }[];
    assert.equal(listed.hook, made.webhook);
    const key = listed.hookKey!;
    assert.match(key, /^whk_[\w-]{32}$/);
    const server = await serveHooks({ port: 0, host: "127.0.0.1", target: async () => (i, k, p) => o.hook(i, k, p) });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      assert.equal((await fetch(`${base}/hook/${id}`, { method: "POST", headers: { "x-clem-key": "wrong" }, body: "{}" })).status, 404);
      // A key in the URL is refused even when it is right: URLs end up in logs.
      const inUrl = await fetch(`${base}/hook/${id}?key=${key}`, { method: "POST", body: "{}" });
      assert.equal(inUrl.status, 400);
      assert.match((await inUrl.json()).error, /X-Clem-Key header/);
      assert.equal((await fetch(`${base}/hook/${id}`, { method: "POST", headers: { "x-clem-key": key, "content-type": "application/json" }, body: JSON.stringify({ slot: "Sat 18:00" }) })).status, 202);
      assert.equal((await fetch(`${base}/elsewhere`, { method: "POST" })).status, 404, "nothing else is served");
      for (let i = 0; i < 50 && !(await o.inbox()).posts.length; i++) await new Promise((r) => setTimeout(r, 20));
      assert.match((await o.inbox()).posts[0].content, /Gym booking[\s\S]*Sat 18:00/);
      assert.equal((await fetch(`${base}/hook/${id}`, { method: "POST", headers: { authorization: "Bearer " + key }, body: "again" })).status, 429, "not twice within seconds");
    } finally { server.close(); }
    // A new key replaces the old one at once.
    const [rotated] = await o.rotateRoutineKey(id) as { hookKey?: string }[];
    assert.notEqual(rotated.hookKey, key);
    assert.equal((await o.hook(id, key, {})).status, 404, "the old key stopped working");
    await o.stopRoutine(id);
    assert.equal((await o.hook(id, rotated.hookKey!, {})).status, 404, "a stopped routine is gone");
  } finally { await e.close(); }
});

test("a key made when keys were part of the link no longer works, and the routine asks for a new one", async () => {
  const { e, o } = await engine();
  try {
    const made = await o.tool({ action: "clem.routine", title: "Old hook", trigger: { type: "webhook" }, think: false }) as { webhook: string };
    const id = new URL(made.webhook).pathname.split("/").pop()!;
    const legacy = "a".repeat(32);
    await e.db.query("update organizer_routines set secret = $2 where id = $1", [id, legacy]);
    const [listed] = await o.routines() as { hookKey?: string; rekey?: true }[];
    assert.equal(listed.hookKey, undefined, "an old key is never shown again");
    assert.equal(listed.rekey, true);
    assert.equal((await o.hook(id, legacy, {})).status, 404);
    const [fresh] = await o.rotateRoutineKey(id) as { hookKey?: string; rekey?: true }[];
    assert.equal(fresh.rekey, undefined);
    assert.equal((await o.hook(id, fresh.hookKey!, { ok: 1 })).status, 202);
  } finally { await e.close(); }
});

/** A call from another machine (203.0.113.9), handed to the hook server as Node would, with what a proxy may add. */
function remoteStatus(server: import("node:http").Server, proto: string | undefined) {
  return new Promise<number>((resolve) => {
    const req = Object.assign(Readable.from([Buffer.from("{}")]), { url: "/hook/rtabcdef", method: "POST", socket: { remoteAddress: "203.0.113.9" }, headers: { "x-clem-key": "k", ...(proto ? { "x-forwarded-proto": proto } : {}) } });
    let status = 0;
    const res = { writeHead: (s: number) => { status = s; return res; }, end: () => resolve(status) };
    server.emit("request", req, res);
  });
}
test("webhooks from other machines need HTTPS (a TLS proxy's X-Forwarded-Proto) when the server requires it", async () => {
  const calls: string[] = [];
  const server = await serveHooks({ port: 0, host: "127.0.0.1", requireHttps: true, target: async () => async (id) => { calls.push(id); return { status: 202 }; } });
  const port = (server.address() as AddressInfo).port;
  try {
    // This machine (where a proxy runs) is trusted as is.
    assert.equal((await fetch(`http://127.0.0.1:${port}/hook/rtabcdef`, { method: "POST", headers: { "x-clem-key": "k" }, body: "{}" })).status, 202);
    // Another address over plain HTTP is refused; marked HTTPS by the proxy, it is let through.
    assert.equal(await remoteStatus(server, undefined), 403);
    assert.equal(await remoteStatus(server, "http"), 403);
    assert.equal(await remoteStatus(server, "https"), 202);
    assert.deepEqual(calls, ["rtabcdef", "rtabcdef"]);
  } finally { server.close(); }
});

test("a page routine sets a baseline first and runs when the page's words change", async () => {
  let text = "<html><script>x=1</script><body>Registration opens soon</body></html>";
  const page = await local(() => text);
  const { e, o } = await engine();
  try {
    const made = await o.tool({ action: "clem.routine", title: "Registration", trigger: { type: "page", url: page.url + "/reg", every: 15 }, think: false }) as { ok: boolean };
    assert.equal(made.ok, true);
    await o.routinePages();
    assert.equal((await o.inbox()).posts.length, 0, "baseline only");
    text = "<html><script>x=2</script><body>Registration opens soon</body></html>";
    await e.db.query("update organizer_routines set state = state || '{\"at\":0}'::jsonb");
    await o.routinePages();
    assert.equal((await o.inbox()).posts.length, 0, "a script change is not a change");
    text = "<html><body>Registration is OPEN</body></html>";
    await e.db.query("update organizer_routines set state = state || '{\"at\":0}'::jsonb");
    await o.routinePages();
    assert.match((await o.inbox()).posts[0]?.content || "", /Registration[\s\S]*changed/);
  } finally { page.close(); await e.close(); }
});

test("bad routines are refused with a reason the AI can fix", async () => {
  const { e, o } = await engine();
  try {
    assert.match(String((await o.tool({ action: "clem.routine", title: "Spam", trigger: { type: "schedule", cron: "* * * * *" } }) as { error: string }).error), /15 minutes/);
    assert.match(String((await o.tool({ action: "clem.routine", title: "Nothing", trigger: { type: "webhook" }, tell: false }) as { error: string }).error), /tell|post/);
    assert.match(String((await o.tool({ action: "clem.routine", title: "Past", trigger: { type: "at", at: "2001-01-01T09:00" } }) as { error: string }).error), /future time/);
    assert.match(String((await o.tool({ action: "clem.routines" }) as { text: string }).text), /No routines yet/);
  } finally { await e.close(); }
});

test("with thousands of webhook callers, the one heard from longest ago is forgotten and an active one stays over its limit", async () => {
  const server = await serveHooks({ port: 0, host: "127.0.0.1", target: async () => async () => ({ status: 202 }) });
  // Requests handed to the server as if from many addresses: only the socket's address differs.
  const call = (address: string) => new Promise<number>((resolve) => {
    const req = Object.assign((async function* () { yield Buffer.from("{}"); })(), { url: "/hook/rt12345", method: "POST", headers: { "x-clem-key": "k", "content-type": "application/json" }, socket: { remoteAddress: address } });
    let status = 0;
    server.emit("request", req, { writeHead: (s: number) => { status = s; }, end: () => resolve(status) });
  });
  const many = async (from: number, count: number) => { for (let i = from; i < from + count; i++) await call(`10.${i >> 16}.${(i >> 8) & 255}.${i & 255}`); };
  try {
    await call("192.0.2.1");
    for (let i = 0; i < 30; i++) assert.equal(await call("192.0.2.9"), 202);
    assert.equal(await call("192.0.2.9"), 429);
    // Exactly full: nobody forgotten yet but the oldest on the next new caller.
    await many(0, 4999);
    assert.equal(await call("192.0.2.9"), 429, "still over its limit with the list full");
    // Going past the cap one by one never clears the callers heard from since.
    for (let i = 0; i < 29; i++) await call("192.0.2.77");
    await many(10_000, 200);
    assert.equal(await call("192.0.2.77"), 202, "its 30th in the minute");
    assert.equal(await call("192.0.2.77"), 429, "an active caller's count outlives the ones after it");
  } finally { server.close(); }
});
