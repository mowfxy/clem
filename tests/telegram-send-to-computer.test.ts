// Send to computer: /send on Telegram puts files in the thread open on the computer, then deletes them from the chat.
import test from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error plain JavaScript worker module
import { ALBUM_SETTLE_MS, LAPTOP_HINT, LAPTOP_OFFLINE, LAPTOP_TOO_BIG, PARK_MS, ARM_MS, fileOf, handleTelegram, purgeDrops, setCommands } from "../cloudflare/telegram.js";
import { TelegramDrops, type DropFile } from "../desktop/telegram-drops.ts";
import { account, call, fakeTelegram, hook, msg, workerEnv as ENV } from "./telegram-fake.ts";

let n = 5000;
const base = (chat: number) => ({ update_id: n++, message: { message_id: n, date: Math.floor(Date.now() / 1000), chat: { id: chat, type: "private" }, from: { id: chat, is_bot: false, first_name: "Sara" } } });
const photo = (chat: number, caption?: string) => { const u: any = base(chat); u.message.photo = [{ file_id: "small" + n, file_unique_id: "s", width: 90, height: 90, file_size: 900 }, { file_id: "big" + n, file_unique_id: "b", width: 1280, height: 960, file_size: 90_000 }]; if (caption) u.message.caption = caption; return u; };
const doc = (chat: number, name: string, size = 1000, caption?: string) => { const u: any = base(chat); u.message.document = { file_id: "doc" + n, file_unique_id: "d", file_name: name, mime_type: name.endsWith(".pdf") ? "application/pdf" : "application/zip", file_size: size }; if (caption) u.message.caption = caption; return u; };

async function paired() {
  const env = ENV(), tg = fakeTelegram();
  const p = await call(env, tg, "u1", "/telegram/pair", {});
  await hook(env, tg, msg(42, p.code));
  return { env, tg };
}
const texts = (tg: any) => tg.calls.filter((c: any) => c.method === "sendMessage").map((c: any) => c.body.text);
const deleted = (tg: any) => tg.calls.filter((c: any) => c.method === "deleteMessages").flatMap((c: any) => c.body.message_ids);
/** The PC's loop over the Worker's routes, with a window that takes what it is given. */
function laptop(env: any, tg: any, take = true) {
  const got: DropFile[][] = [];
  const d = new TelegramDrops({ fetch: account(env, tg, "u1") as any, signedIn: async () => true, deliver: async (files) => { if (take) got.push(files); return take; }, log: () => {} });
  return { d, got };
}

test("fileOf: documents keep their names, photos take the largest size, others get a dated name", () => {
  assert.equal(fileOf({ document: { file_id: "x", file_name: "notes.pdf", mime_type: "application/pdf", file_size: 5 } }).name, "notes.pdf");
  const p = fileOf({ photo: [{ file_id: "a", file_size: 10, width: 1, height: 1 }, { file_id: "b", file_size: 99, width: 9, height: 9 }] }, Date.UTC(2026, 11, 14, 10, 20, 33));
  assert.equal(p.fileId, "b");
  assert.equal(p.name, "Photo 2026-12-14 10.20.33.jpg");
  assert.equal(fileOf({ voice: { file_id: "v", mime_type: "audio/ogg" } }).name.endsWith(".ogg"), true);
  assert.equal(fileOf({ document: { file_id: "x", file_name: "a/b:c.zip" } }).name, "a_b_c.zip");
  assert.equal(fileOf({ text: "hi" }), null);
});

test("/send as a caption: the file reaches the PC's open thread, then its message and the command leave the chat", async () => {
  const { env, tg } = await paired();
  const { d, got } = laptop(env, tg);
  await d.pullOnce(0); // the PC has looked in: online, so no offline note
  await hook(env, tg, photo(42, "/send"));
  assert.deepEqual(texts(tg).filter((t: string) => t !== texts(tg)[0]), [], "nothing said in the chat");
  assert.equal(await d.pullOnce(0), 1);
  assert.equal(got.length, 1);
  assert.match(got[0][0].name, /^Photo .*\.jpg$/);
  assert.equal(new TextDecoder().decode(got[0][0].bytes), "bytes of big" + n, "the largest size, fetched through the Worker");
  assert.equal(deleted(tg).length, 1, "the photo's message is deleted for both sides");
  assert.equal((env.DB.db.prepare("SELECT count(*) c FROM telegram_drops").get() as any).c, 0);
  assert.equal(await d.pullOnce(0), 0, "taken once");
});

test("/send alone: files sent just before and just after go together; the command and the hint are deleted too", async () => {
  const { env, tg } = await paired();
  const { d, got } = laptop(env, tg);
  await d.pullOnce(0);
  await hook(env, tg, photo(42));
  await hook(env, tg, photo(42));
  assert.deepEqual(texts(tg).slice(1), [LAPTOP_HINT], "one hint for the batch, not one per photo");
  assert.equal(await d.pullOnce(0), 0, "not for the PC until /send");
  const cmd: any = base(42); cmd.message.text = "/send";
  await hook(env, tg, cmd);
  await hook(env, tg, doc(42, "lab.zip"));
  await hook(env, tg, doc(42, "sheet.pdf"));
  assert.equal(await d.pullOnce(0), 4);
  assert.equal(got.length, 1, "handed to the window together");
  assert.deepEqual(got[0].map((f) => f.name).slice(2), ["lab.zip", "sheet.pdf"]);
  assert.equal(got[0][3].type, "application/pdf");
  // 4 files + the command + the hint.
  assert.equal(new Set(deleted(tg)).size, 6);
  assert.equal(texts(tg).length, 2, "no reply to /send");
});

test("a file over 20 MB is refused in words; text messages still go to Clem as before", async () => {
  const { env, tg } = await paired();
  await hook(env, tg, doc(42, "huge.zip", 30 * 1024 * 1024, "/send"));
  assert.equal(texts(tg).at(-1), LAPTOP_TOO_BIG);
  await hook(env, tg, msg(42, "what's on today?"));
  const inbox = await call(env, tg, "u1", "/telegram/inbox", undefined, "?wait=0");
  assert.equal(inbox.items[0].text, "what's on today?");
  assert.equal((env.DB.db.prepare("SELECT count(*) c FROM telegram_drops").get() as any).c, 0);
});

test("the PC offline: one note, the files wait, and everything goes once it's back", async () => {
  const { env, tg } = await paired();
  await hook(env, tg, photo(42, "/send"));
  await hook(env, tg, photo(42));
  assert.deepEqual(texts(tg).slice(1), [LAPTOP_OFFLINE], "said once");
  const { d, got } = laptop(env, tg);
  assert.equal(await d.pullOnce(0), 2);
  assert.equal(got[0].length, 2);
  assert.equal(new Set(deleted(tg)).size, 3, "the two photos and the note");
});

test("the window can't take them: released and handed out again, never lost or deleted", async () => {
  const { env, tg } = await paired();
  await hook(env, tg, photo(42, "/send"));
  const closed = laptop(env, tg, false);
  (closed.d as any).nap = async () => {};
  assert.equal(await closed.d.pullOnce(0), 1);
  assert.equal(deleted(tg).length, 0);
  const open = laptop(env, tg);
  assert.equal(await open.d.pullOnce(0), 1);
  assert.equal(open.got.length, 1);
});

test("only the PC: a VPS's relay token can't take the files; unpaired and unset-up mean idle", async () => {
  const { env, tg } = await paired();
  await hook(env, tg, photo(42, "/send"));
  const r = await handleTelegram(new Request("https://w/telegram/drops?wait=0"), env, { id: "u1" }, "/telegram/drops", { client: tg.client, sleep: async () => {}, engine: true });
  assert.equal(r.status, 403);
  const other = new TelegramDrops({ fetch: account(env, tg, "u2") as any, signedIn: async () => true, deliver: async () => true });
  assert.equal(await other.pullOnce(0), "idle", "someone else's PC sees nothing");
  const bare = ENV({ TELEGRAM_BOT_TOKEN: "" });
  assert.equal(await new TelegramDrops({ fetch: account(bare, tg, "u1") as any, signedIn: async () => true, deliver: async () => true }).pullOnce(0), "idle");
});

test("cron: files nobody sent /send for are forgotten (they stay in the chat); unpair clears everything", async () => {
  const { env, tg } = await paired();
  await hook(env, tg, photo(42));
  env.DB.db.prepare("UPDATE telegram_drops SET created_at=created_at-?").run(PARK_MS + 1000);
  await purgeDrops(env);
  assert.equal((env.DB.db.prepare("SELECT count(*) c FROM telegram_drops").get() as any).c, 0);
  assert.equal(deleted(tg).length, 0);
  await hook(env, tg, photo(42, "/send"));
  await call(env, tg, "u1", "/telegram/unpair", {});
  assert.equal((env.DB.db.prepare("SELECT count(*) c FROM telegram_drops").get() as any).c, 0);
  assert.equal((env.DB.db.prepare("SELECT count(*) c FROM telegram_laptops").get() as any).c, 0);
  assert.ok(ARM_MS >= 60_000);
});

/** Several screenshots in one message: Telegram's album, one update per file, the caption on one of them. */
const album = (chat: number, count: number, group: string, captionAt = 0) => Array.from({ length: count }, (_, i) => { const u = photo(chat, i === captionAt ? "/send" : undefined); u.message.media_group_id = group; return u; });
/** As if the album came in a moment ago (ALBUM_SETTLE_MS) rather than just now. */
const settle = (env: any) => env.DB.db.prepare("UPDATE telegram_drops SET created_at=created_at-?").run(ALBUM_SETTLE_MS + 100);

test("several screenshots in one message: all of them arrive, together and in order, whichever carries the caption", async () => {
  for (const captionAt of [0, 2, 4]) {
    const { env, tg } = await paired();
    const { d, got } = laptop(env, tg);
    await d.pullOnce(0);
    const updates = album(42, 5, "g" + captionAt, captionAt);
    for (const u of updates) await hook(env, tg, u);
    assert.equal(await d.pullOnce(0), 0, "held a moment, so the album isn't split");
    settle(env);
    assert.equal(await d.pullOnce(0), 5, `caption on file ${captionAt + 1}`);
    assert.equal(got.length, 1, "one hand-over");
    assert.deepEqual(got[0].map((f) => new TextDecoder().decode(f.bytes)), updates.map((u) => "bytes of " + u.message.photo[1].file_id), "in the order sent");
    for (const u of updates) assert.ok(deleted(tg).includes(u.message.message_id));
    assert.equal((env.DB.db.prepare("SELECT count(*) c FROM telegram_drops").get() as any).c, 0);
  }
});

test("an album delivered all at once (Telegram's webhook runs updates side by side) loses no file", async () => {
  for (let round = 0; round < 5; round++) {
    const { env, tg } = await paired();
    const { d, got } = laptop(env, tg);
    await d.pullOnce(0);
    await Promise.all(album(42, 8, "p" + round, round % 8).map((u) => hook(env, tg, u)));
    settle(env);
    assert.equal(await d.pullOnce(0), 8);
    assert.equal(got[0].length, 8);
  }
});

test("more than 10 screenshots (two albums, one caption) and an album with no caption", async () => {
  const { env, tg } = await paired();
  const { d, got } = laptop(env, tg);
  await d.pullOnce(0);
  for (const u of [...album(42, 10, "a1", 0), ...album(42, 3, "a2", -1)]) await hook(env, tg, u);
  settle(env);
  assert.equal(await d.pullOnce(0), 13, "the second album follows the first one's /send");
  assert.equal(got[0].length, 13);
  // Past the few minutes /send lasts, an album with no /send stays in the chat; one note for it, not one per file.
  env.DB.db.prepare("UPDATE telegram_laptops SET armed_until=0,hinted=0").run();
  const before = texts(tg).length;
  for (const u of album(42, 4, "a3", -1)) await hook(env, tg, u);
  settle(env);
  assert.equal(await d.pullOnce(0), 0);
  assert.equal(texts(tg).length - before, 1);
});

test("the bot's command menu lists /send, set by the Worker with its own token", async () => {
  const env = ENV(), tg = fakeTelegram();
  assert.equal(await setCommands(env, tg.client), true);
  const call = tg.calls.find((c: any) => c.method === "setMyCommands")!;
  assert.deepEqual(call.body.commands.map((c: any) => c.command), ["send", "help", "unpair"]);
  assert.equal(await setCommands(ENV({ TELEGRAM_BOT_TOKEN: "" }), tg.client), false, "nothing to do until Telegram is set up");
});
