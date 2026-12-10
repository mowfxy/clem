// Regressions from the December 2026 audit: the window's cache, commands, replies under /api/, and the account Worker.
import test from "node:test";
import assert from "node:assert/strict";
import { readCommand } from "../core/commands.ts";
import { guardedReply } from "../desktop/csp.ts";
import { Swr } from "../src/guc/swr.ts";
// @ts-expect-error plain JavaScript worker module
import { PAIRED, BAD_CODE } from "../cloudflare/telegram.js";
// @ts-expect-error plain JavaScript worker module
import { handleUsage } from "../cloudflare/usage.js";
import { call, fakeTelegram, hook, msg, workerEnv } from "./telegram-fake.ts";

test("a fetch that began before an edit never undoes it, and what is new still arrives", async () => {
  const swr = new Swr(), answers: ((v: string[]) => void)[] = [];
  const fetcher = () => new Promise<string[]>((r) => answers.push(r));
  const first = swr.revalidate("k", fetcher);
  swr.mutate<string[]>("k", () => ["read"]);
  answers[0](["unread"]);
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(swr.get("k")?.data, ["read"], "the old answer is not shown");
  assert.equal(answers.length, 2, "it is read again");
  answers[1](["read", "new"]);
  assert.deepEqual(await first, ["read", "new"]);
  assert.deepEqual(swr.get("k")?.data, ["read", "new"]);
  assert.equal(swr.get("k")?.loading, false);
  void swr.revalidate("k"); await new Promise((r) => setTimeout(r, 1));
  assert.equal(answers.length, 3, "later fetches still run");
});

test("a command inside quoted code is not a command", () => {
  assert.equal(readCommand("why does `cat /compact` fail?"), null);
  assert.equal(readCommand("```\n /compact now\n```\nwhat is this"), null);
  assert.equal(readCommand("`x` then /compact keep names")?.rest, "`x` then keep names");
});

test("the person's files are served as data: never a script, never a page", () => {
  const js = guardedReply(new Request("clem://app/api/drive/live/abc"), new Response("alert(1)", { headers: { "Content-Type": "text/javascript" } }));
  assert.equal(js.headers.get("Content-Type"), "text/plain");
  assert.equal(js.headers.get("X-Content-Type-Options"), "nosniff");
  assert.match(js.headers.get("Content-Security-Policy")!, /sandbox/);
  assert.equal(guardedReply(new Request("clem://app/api/drive/thumb/abc"), new Response("x", { headers: { "Content-Type": "image/png" } })).headers.get("Content-Type"), "image/png");
  assert.equal(guardedReply(new Request("clem://app/assets/a.js"), new Response("", { headers: { "Content-Type": "text/javascript" } })).headers.get("Content-Type"), "text/javascript");
});

const said = (tg: any) => tg.calls.filter((c: any) => c.method === "sendMessage").map((c: any) => ({ to: c.body.chat_id, text: c.body.text }));

test("pairing codes can't be guessed from many chats, and the chat that was paired is told of a new one", async () => {
  const env = workerEnv(), tg = fakeTelegram();
  await hook(env, tg, msg(42, "/start " + (await call(env, tg, "u1", "/telegram/pair", {})).code));
  await hook(env, tg, msg(43, "/start " + (await call(env, tg, "u1", "/telegram/pair", {})).code));
  assert.equal(said(tg).at(-1)!.text, PAIRED);
  assert.ok(said(tg).some((m: any) => Number(m.to) === 42 && /Another Telegram chat/.test(m.text)));
  const open = (await call(env, tg, "u1", "/telegram/pair", {})).code as string;
  const wrong = open === "000001" ? "000002" : "000001";
  for (let chat = 1000; chat < 1040; chat++) await hook(env, tg, msg(chat, wrong));
  assert.equal(said(tg).at(-1)!.text, BAD_CODE);
  await hook(env, tg, msg(2000, open));
  assert.match(said(tg).at(-1)!.text, /Too many tries/);
  env.DB.db.prepare("DELETE FROM desktop_rate_limits").run();
  await hook(env, tg, msg(2000, open));
  assert.equal(said(tg).at(-1)!.text, PAIRED, "the code still works once the minute has passed");
});

test("usage reports are limited per account, per PC count, and write nothing when nothing changed", async () => {
  const env = workerEnv() as any; env.DB.batch ??= async (all: { run(): Promise<unknown> }[]) => { for (const s of all) await s.run(); };
  const day = new Date().toISOString().slice(0, 10);
  env.DB.db.exec("CREATE TABLE IF NOT EXISTS desktop_usage(user_id TEXT,day TEXT,device TEXT DEFAULT '',provider TEXT,model TEXT,reasoning TEXT DEFAULT '',turns INTEGER,images INTEGER,PRIMARY KEY(user_id,day,device,provider,model,reasoning));CREATE TABLE IF NOT EXISTS desktop_usage_hours(user_id TEXT,day TEXT,device TEXT DEFAULT '',hours TEXT,PRIMARY KEY(user_id,day,device));");
  const send = async (device: string, turns = 1) => (await handleUsage(new Request("https://x/usage", { method: "POST", body: JSON.stringify({ device, days: [{ day, rows: [{ provider: "claude", model: "opus", reasoning: "", turns, images: 0 }] }] }) }), env, { id: "u1" }, "/usage")).status;
  const devices = () => (env.DB.db.prepare("SELECT COUNT(DISTINCT device) n FROM desktop_usage").get() as { n: number }).n;
  for (let i = 0; i < 12; i++) assert.equal(await send("device-number-" + i), 200);
  assert.equal(devices(), 8);
  assert.equal(await send("device-number-0", 5), 200);
  assert.equal(await send("device-number-0", 3), 200);
  assert.equal((env.DB.db.prepare("SELECT MAX(turns) n FROM desktop_usage").get() as { n: number }).n, 5);
  for (let i = 0; i < 6; i++) await send("device-number-0");
  assert.equal(await send("device-number-0"), 429);
});
