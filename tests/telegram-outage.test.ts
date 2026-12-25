// Telegram on the account Worker when the database or Telegram itself fails half-way: nothing a person sent is lost without
// a word, nothing runs twice, and a pairing is whole or not there at all. Made-up people; nothing leaves this PC.
import test from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error plain JavaScript worker module
import { handleTelegram, NOT_KEPT, TAP_AGAIN, unpair } from "../cloudflare/telegram.js";
import { call, fakeTelegram, hook, msg, tap, workerEnv, type WorkerEnv } from "./telegram-fake.ts";

const fresh = (chat: number, text: string) => { const m = msg(chat, text); m.message.date = Math.floor(Date.now() / 1000); return m; };
/** The statements matching `what` fail until the returned function is called. */
function outage(env: WorkerEnv, what: RegExp) {
  const prepare = env.DB.prepare.bind(env.DB);
  env.DB.prepare = ((sql: string) => {
    if (!what.test(sql)) return prepare(sql);
    const fail = async () => { throw Error("D1_ERROR: made-up outage"); };
    const st = { bind: () => st, all: fail, first: fail, run: fail };
    return st;
  }) as unknown as typeof env.DB.prepare;
  return () => { env.DB.prepare = prepare; };
}
async function paired() {
  const env = workerEnv(), tg = fakeTelegram(), p = await call(env, tg, "u1", "/telegram/pair", {});
  await hook(env, tg, msg(42, p.code)); await call(env, tg, "u1", "/telegram/inbox"); tg.calls.length = 0;
  return { env, tg };
}
const quiet = async <T>(work: () => Promise<T>) => { const log = console.error; console.error = () => {}; try { return await work(); } finally { console.error = log; } };

test("a message the database couldn't keep comes again and is answered once", () => quiet(async () => {
  for (const what of [/INSERT OR IGNORE INTO telegram_inbox/, /FROM telegram_links WHERE chat_id/]) {
    const { env, tg } = await paired(), m = fresh(42, "what's due?"), back = outage(env, what);
    assert.equal((await hook(env, tg, m)).status, 503, "Telegram is asked to send it again");
    back();
    assert.equal((await hook(env, tg, m)).status, 200);
    assert.equal((await hook(env, tg, m)).status, 200, "delivered twice");
    const { items } = await call(env, tg, "u1", "/telegram/inbox");
    assert.deepEqual(items.map((i: { text: string }) => i.text), ["what's due?"]);
  }
}));

test("once it is kept, nothing that fails afterwards brings it a second time", () => quiet(async () => {
  const { env, tg } = await paired();
  env.DB.db.exec("UPDATE telegram_links SET last_seen=1");
  outage(env, /SET offline_noted/);
  assert.equal((await hook(env, tg, fresh(42, "hello"))).status, 200);
  assert.equal(env.DB.db.prepare("SELECT count(*) AS n FROM telegram_inbox").get()!.n, 1);
}));

test("an outage that lasts, and a button in one, end in words instead of silence", () => quiet(async () => {
  const { env, tg } = await paired();
  outage(env, /telegram_links WHERE chat_id/);
  const old = fresh(42, "hello"); old.message.date -= 3600;
  assert.equal((await hook(env, tg, old)).status, 200, "not asked for again and again");
  assert.deepEqual(tg.said().map((b) => b.text), [NOT_KEPT]);
  assert.equal((await hook(env, tg, tap(42, "b:done"))).status, 200);
  assert.equal(tg.calls.filter((c) => c.method === "answerCallbackQuery").at(-1)!.body.text, TAP_AGAIN);
}));

test("pairing is whole or not at all: a failure half-way keeps the old chat and the code, and a code pairs one chat", () => quiet(async () => {
  const { env, tg } = await paired(), { code } = await call(env, tg, "u1", "/telegram/pair", {});
  const chat = () => env.DB.db.prepare("SELECT chat_id FROM telegram_links WHERE user_id='u1'").get()?.chat_id;
  const m = fresh(43, code), back = outage(env, /INSERT INTO telegram_links/);
  assert.equal((await hook(env, tg, m)).status, 503);
  assert.equal(chat(), 42);
  back();
  await hook(env, tg, m);
  assert.equal(chat(), 43);
  // Two chats sending one code in the same moment.
  const again = await call(env, tg, "u1", "/telegram/pair", {}); tg.calls.length = 0;
  await Promise.all([hook(env, tg, fresh(44, again.code)), hook(env, tg, fresh(45, again.code))]);
  assert.equal(tg.said().filter((b) => /^Paired/.test(b.text)).length, 1);
}));

test("unpairing that fails leaves the pairing as it was, never half of it", async () => {
  const { env, tg } = await paired();
  await hook(env, tg, fresh(42, "hello"));
  outage(env, /DELETE FROM telegram_pairings/);
  await assert.rejects(unpair(env, "u1"));
  assert.equal(env.DB.db.prepare("SELECT count(*) AS n FROM telegram_links").get()!.n, 1);
  assert.equal(env.DB.db.prepare("SELECT count(*) AS n FROM telegram_inbox").get()!.n, 1);
});

test("a file is 'gone' for the PC only when Telegram says so, not when Telegram is busy or out of reach", () => quiet(async () => {
  const { env, tg } = await paired(), m = fresh(42, "/send") as any;
  await hook(env, tg, m);
  const f = fresh(42, "") as any; f.message.document = { file_id: "f1", file_name: "a.pdf", file_size: 10 };
  await hook(env, tg, f);
  const { items } = await call(env, tg, "u1", "/telegram/drops");
  const file = (answer: () => Response) => handleTelegram(new Request("https://w/telegram/drops/file?id=" + items[0].id), env, { id: "u1" }, "/telegram/drops/file", { client: { fetch: async (url: string) => String(url).endsWith("/getFile") ? answer() : tg.client.fetch(url) } }) as Promise<Response>;
  const refuse = (code: number) => () => Response.json({ ok: false, error_code: code, description: "made up" }, { status: code });
  assert.equal((await file(refuse(400))).status, 410);
  assert.equal((await file(refuse(429))).status, 502);
  assert.equal((await file(refuse(500))).status, 502);
  assert.equal((await file(() => { throw Error("connection lost"); })).status, 502);
}));

test("Telegram not answering ends before the engine stops waiting", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { env } = await paired();
  let stopped = false;
  const fetch = (_url: string, init: { signal: AbortSignal }) => new Promise<Response>((_, no) => init.signal.addEventListener("abort", () => { stopped = true; no(Error("aborted")); }));
  const log = console.error; console.error = () => {};
  try {
    const sent = handleTelegram(new Request("https://w/telegram/send", { method: "POST", body: JSON.stringify({ html: "hi" }) }), env, { id: "u1" }, "/telegram/send", { client: { fetch } }) as Promise<Response>;
    for (let i = 0; i < 40 && !stopped; i++) { await new Promise((ok) => setImmediate(ok)); if (i > 10) t.mock.timers.tick(1000); }
    assert.ok(stopped, "within 20 seconds");
    assert.equal((await sent).status, 502);
  } finally { console.error = log; }
});
