// Telegram (docs/DESKTOP.md "Telegram"): one Clem bot, through grammY, on the account Worker. The bot token
// (TELEGRAM_BOT_TOKEN) and the webhook secret (TELEGRAM_WEBHOOK_SECRET) are Worker secrets and never leave it.
// - POST /webhooks/telegram (Telegram, checked by its secret header): pairing codes, and what paired chats send, kept
//   sealed in telegram_inbox; anyone else is told politely that the bot only talks to paired Clem accounts.
// - /telegram/* (the person's Supabase sign-in): pair, unpair and status for the window; inbox, ack, send, typing and
//   file for their engine (desktop now, a VPS later), which answers with Clem's own agent.
import { Bot, GrammyError, HttpError as TelegramUnreachable, InputFile } from "grammy";
import { CODE_TTL_MS, TG_FETCH_LIMIT, TG_FILE_LIMIT, TG_PHOTO_LIMIT, TG_TEXT_LIMIT, TRIES_PER_MINUTE, canIssue, codeHash, deepLink, keyboardOk, newCode, readCode } from "../core/telegram/pairing.ts";
import { HttpError, json, limit, readJson, readText } from "./lib/http.js";
import { key as vaultKey, open, seal } from "./provider-vault.js";

export const NOT_PAIRED = "Hi! I only talk to paired Clem accounts. To pair this chat, open Clem and tap Connect Telegram (in your main thread or Settings → Channels → Telegram), then tap Start here.";
export const PAIRED = "Paired. This chat now talks to your Clem, and your updates can come here too. Send /unpair to stop.";
export const BAD_CODE = "That code didn't work. Codes work once and last 10 minutes; ask Clem for a new one.";
export const OFFLINE = "Got it. Your Clem isn't online right now, so I'll answer as soon as it's back.";
/** How long an engine may go without pulling before a message is answered with OFFLINE (at most once an hour). */
const OFFLINE_AFTER = 120_000, LEASE_MS = 120_000;
// D1's free plan allows 100k row writes a day, and an engine pulls around the clock: "seen" is written only when it is
// this old (well inside OFFLINE_AFTER) or an offline note needs clearing, and a token's last_used once an hour.
const SEEN_EVERY = 75_000, USED_EVERY = 3600_000;
/** How often a waiting pull looks at the inbox (nothing read while nothing waits: `oldest` below), and how soon a "seen"
 *  D1 refused is tried again. The pull knows when "seen" was last written, so it writes exactly when that is due. */
export const LOOK_MS = 1000, SEEN_CHECK = 20_000;
// Both are bookkeeping: a write D1 refuses (its daily limit) never stops the inbox or the engine's sign-in.
const seen = (env, userId) => env.DB.prepare("UPDATE telegram_links SET last_seen=?,offline_noted=0 WHERE user_id=? AND (last_seen<=? OR offline_noted<>0)").bind(now(), userId, now() - SEEN_EVERY).run().catch((e) => console.error("Seen not recorded", e?.message));

/** Wrong pairing codes a minute, over every chat, before codes have to wait. */
const FAILED_PAIRS = "tgpair-failed", FAILS_PER_MINUTE = 40;

const now = () => Date.now();
const secretOk = (a, b) => { if (!a || !b || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const configured = (env) => !!(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_WEBHOOK_SECRET && env.TELEGRAM_BOT_USERNAME);

/** How long Telegram gets to answer. Shorter than an engine waits for this Worker (20 s), so a reply that failed here is
 *  known to have failed before the engine sends it again; a file takes as long as its upload. */
const TELEGRAM_S = 15, UPLOAD_S = 150;
/** The bot, with what it needs known up front (no getMe call). `client` lets tests hand grammY a fake Telegram API. */
export function botFor(env, client, timeoutSeconds = TELEGRAM_S) {
  const id = Number(String(env.TELEGRAM_BOT_TOKEN).split(":")[0]) || 1;
  const botInfo = { id, is_bot: true, first_name: "Clem", username: env.TELEGRAM_BOT_USERNAME, can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false };
  return new Bot(env.TELEGRAM_BOT_TOKEN, { botInfo, client: { timeoutSeconds, ...client } });
}

const linkOfChat = (env, chatId) => env.DB.prepare("SELECT user_id,from_id,last_seen,offline_noted FROM telegram_links WHERE chat_id=?").bind(chatId).first();
const linkOf = (env, userId) => env.DB.prepare("SELECT chat_id,from_id,name,created_at,last_seen,offline_noted FROM telegram_links WHERE user_id=?").bind(userId).first();
/** Early access: "approved" (let in, or an owner), "requested" (signed up) or "none". Read for status and pairing only:
 *  the inbox, which engines pull all day, needs the pairing and nothing more. */
async function accessOf(env, userId) {
  const row = await env.DB.prepare("SELECT (SELECT 1 FROM desktop_owner_grants WHERE user_id=?) AS owner, (SELECT approved_at FROM telegram_access WHERE user_id=?) AS approved, (SELECT requested_at FROM telegram_access WHERE user_id=?) AS requested").bind(userId, userId, userId).first();
  return row?.owner || row?.approved ? "approved" : row?.requested ? "requested" : "none";
}
/** Up to `max` rows of `sql` (it has no ORDER BY or LIMIT of its own), first ones first by `order` (its SQL) and `compare` (the same in
 *  JavaScript). D1 counts one row read for a sort even when nothing matches, and a pull looks all day long: up to `max`
 *  rows are read unsorted and sorted here, and only more than that are sorted by D1. */
async function oldest(env, sql, order, compare, max, ...values) {
  const some = (await env.DB.prepare(sql + " LIMIT ?").bind(...values, max + 1).all()).results;
  if (some.length <= max) return some.sort(compare);
  return (await env.DB.prepare(`${sql} ORDER BY ${order} LIMIT ?`).bind(...values, max).all()).results;
}
const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const nameOf = (from) => (from?.username ? "@" + from.username : [from?.first_name, from?.last_name].filter(Boolean).join(" ")).slice(0, 80);

/** Keeps one thing a paired chat sent, once per Telegram update (a redelivered update changes nothing). */
async function keep(env, userId, id, kind, item) {
  await env.DB.prepare("INSERT OR IGNORE INTO telegram_inbox(user_id,id,kind,sealed,created_at) VALUES(?,?,?,?,?)").bind(userId, id, kind, await seal(env, userId, "tg-" + id, JSON.stringify(item)), now()).run();
}

// ---------- Send to computer (/send) ----------
/** How long /send keeps sending what comes next to the PC, and how long a file sent before it waits for one. */
export const ARM_MS = 3 * 60_000, PARK_MS = 3 * 60_000;
/** How often the PC's waiting pull looks for files (reads only; the PC's "seen" is written at most once a minute). */
const DROP_LOOK_MS = 2000;
/** An album arrives as one update per file, in any order, a moment apart: its files are handed out only once the album
 *  is this old, so the PC gets the whole album in one go. */
export const ALBUM_SETTLE_MS = 1500;
export const LAPTOP_TOO_BIG = "That file is over 20 MB, the most Telegram lets me pass on, so it can't go to your computer this way.";
export const LAPTOP_HINT = "Send /send and I'll put this in Clem on your computer.";
export const LAPTOP_OFFLINE = "Clem isn't open on your computer right now. It'll get these as soon as it is.";
const isLaptop = (s) => /^\/send(@\w+)?$/i.test(String(s || "").trim());
const extOf = (type, fallback) => ({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "video/mp4": "mp4", "video/quicktime": "mov", "audio/mpeg": "mp3", "audio/ogg": "ogg", "audio/mp4": "m4a", "application/pdf": "pdf" })[type] || fallback;
/** The file a message carries (the largest size of a photo), or null. */
export function fileOf(m, at = now()) {
  const stamp = new Date(at).toISOString().slice(0, 19).replace("T", " ").replace(/:/g, ".");
  const named = (f, kind, type, ext) => f && { fileId: f.file_id, size: f.file_size || 0, type: f.mime_type || type, name: String(f.file_name || `${kind} ${stamp}.${extOf(f.mime_type || type, ext)}`).replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 120) };
  if (m.document) return named(m.document, "File", "application/octet-stream", "bin");
  if (m.photo?.length) return named([...m.photo].sort((a, b) => (b.file_size || b.width * b.height) - (a.file_size || a.width * a.height))[0], "Photo", "image/jpeg", "jpg");
  if (m.video) return named(m.video, "Video", "video/mp4", "mp4");
  if (m.animation) return named(m.animation, "Animation", "video/mp4", "mp4");
  if (m.audio) return named(m.audio, "Audio", "audio/mpeg", "mp3");
  if (m.voice) return named(m.voice, "Voice note", "audio/ogg", "ogg");
  if (m.video_note) return named(m.video_note, "Video note", "video/mp4", "mp4");
  return null;
}
const laptopOf = async (env, userId) => (await env.DB.prepare("SELECT 1 AS known,armed_until,seen,cleanup,hinted,noted FROM telegram_laptops WHERE user_id=?").bind(userId).first()) || { known: false, armed_until: 0, seen: 0, cleanup: "[]", hinted: 0, noted: 0 };
const ensureLaptop = (env, userId) => env.DB.prepare("INSERT OR IGNORE INTO telegram_laptops(user_id) VALUES(?)").bind(userId).run();
/** Remembers a message to delete from the chat once the PC has the files. */
async function toClean(env, userId, ...ids) {
  const row = await laptopOf(env, userId);
  let list = []; try { list = JSON.parse(row.cleanup); } catch {}
  list = [...new Set([...list, ...ids.filter(Number.isInteger)])].slice(-200);
  await env.DB.prepare("UPDATE telegram_laptops SET cleanup=? WHERE user_id=?").bind(JSON.stringify(list), userId).run();
}
/** Telling the person their PC isn't looking (once an hour at most); the note goes with the rest when the files do. */
async function offlineNote(env, ctx, link) {
  const row = await laptopOf(env, link.user_id);
  if (now() - row.seen <= OFFLINE_AFTER || now() - row.noted < 3600_000) return;
  await env.DB.prepare("UPDATE telegram_laptops SET noted=? WHERE user_id=?").bind(now(), link.user_id).run();
  const sent = await ctx.reply(LAPTOP_OFFLINE).catch(() => null);
  if (sent) await toClean(env, link.user_id, sent.message_id);
}
/** /send: what was sent in the last few minutes goes to the PC, and so does what comes next for a few minutes. */
async function laptopCommand(env, ctx, link) {
  const t = now();
  await ensureLaptop(env, link.user_id);
  await env.DB.prepare("UPDATE telegram_drops SET claimed=1 WHERE user_id=? AND claimed=0 AND created_at>?").bind(link.user_id, t - PARK_MS).run();
  await env.DB.prepare("UPDATE telegram_laptops SET armed_until=?,hinted=0 WHERE user_id=?").bind(t + ARM_MS, link.user_id).run();
  await toClean(env, link.user_id, ctx.message.message_id);
  await offlineNote(env, ctx, link);
}
/** A file from the paired chat: to the PC if /send is on (or its caption says /send), else kept a few minutes. */
async function dropIn(env, ctx, link, file, captioned) {
  if (file.size > TG_FETCH_LIMIT) return void await ctx.reply(LAPTOP_TOO_BIG);
  const t = now();
  await ensureLaptop(env, link.user_id);
  const row = await laptopOf(env, link.user_id), armed = captioned || row.armed_until > t;
  const id = "d" + ctx.update.update_id, grp = String(ctx.message.media_group_id || "").slice(0, 64);
  await env.DB.prepare("INSERT OR IGNORE INTO telegram_drops(user_id,id,sealed,created_at,grp,claimed) VALUES(?,?,?,?,?,?)")
    .bind(link.user_id, id, await seal(env, link.user_id, "tgd-" + id, JSON.stringify({ ...file, messageId: ctx.message.message_id })), t, grp, armed ? 1 : 0).run();
  // An album's files come as separate updates, maybe at the same moment, and only one carries the caption. Each one,
  // once kept, claims its album if it is for the PC, or joins it if a file of it already is: whichever runs second sees
  // the other, so no file of an album is left behind.
  if (grp) {
    if (armed) await env.DB.prepare("UPDATE telegram_drops SET claimed=1 WHERE user_id=? AND grp=? AND claimed=0").bind(link.user_id, grp).run();
    else if (await env.DB.prepare("SELECT 1 FROM telegram_drops WHERE user_id=? AND grp=? AND claimed=1").bind(link.user_id, grp).first()) {
      await env.DB.prepare("UPDATE telegram_drops SET claimed=1 WHERE user_id=? AND id=?").bind(link.user_id, id).run();
      return;
    }
  }
  if (armed) {
    // An album is several messages, only one with the caption, in any order: the caption claims the ones before it and
    // keeps the PC getting the ones after it.
    if (captioned) await env.DB.prepare("UPDATE telegram_drops SET claimed=1 WHERE user_id=? AND claimed=0 AND created_at>?").bind(link.user_id, t - PARK_MS).run();
    await env.DB.prepare("UPDATE telegram_laptops SET armed_until=?,hinted=0 WHERE user_id=?").bind(t + ARM_MS, link.user_id).run();
    return offlineNote(env, ctx, link);
  }
  // Not for the PC (yet): one short note per batch, deleted with the files if /send follows.
  if (t - row.hinted < PARK_MS) return;
  await env.DB.prepare("UPDATE telegram_laptops SET hinted=? WHERE user_id=?").bind(t, link.user_id).run();
  const sent = await ctx.reply(LAPTOP_HINT).catch(() => null);
  if (sent) await toClean(env, link.user_id, sent.message_id);
}
/** Deletes messages from the chat (for both sides: Telegram lets a bot delete any message of a private chat for 48 hours). */
async function deleteFromChat(api, chatId, ids) {
  for (let i = 0; i < ids.length; i += 100) {
    const part = ids.slice(i, i + 100);
    await api.deleteMessages(chatId, part).catch(async () => { for (const m of part) await api.deleteMessage(chatId, m).catch(() => {}); });
  }
}

/** What the bot does with one update from Telegram. Exported for tests. */
export function wire(bot, env) {
  bot.on("message", async (ctx) => {
    if (ctx.chat.type !== "private") return;
    const chatId = ctx.chat.id, text = String(ctx.message.text || "").trim();
    const link = await linkOfChat(env, chatId);
    const code = readCode(text);
    if (code) {
      if (!(await limit(env, "tgpair:" + chatId, TRIES_PER_MINUTE))) return void await ctx.reply("Too many tries. Wait a minute, then send the code again.");
      // All chats together too: a code can't be guessed by spreading the tries over many Telegram accounts. Past this,
      // codes wait a minute, whoever sends them.
      const minute = Math.floor(now() / 60000);
      const failed = await env.DB.prepare("SELECT count FROM desktop_rate_limits WHERE key=? AND expires>=?").bind(FAILED_PAIRS, minute).first();
      if ((failed?.count || 0) >= FAILS_PER_MINUTE) return void await ctx.reply("Too many tries. Wait a minute, then send the code again.");
      const hash = await codeHash(code, env.TELEGRAM_WEBHOOK_SECRET), t = now();
      let row = await env.DB.prepare("SELECT user_id FROM telegram_pairings WHERE hash=? AND expires_at>?").bind(hash, t).first();
      // An engine already pulling stays "online" through a change of chat: its pull writes "seen" only when that is due.
      const before = row && await linkOf(env, row.user_id);
      if (row) {
        // All of it or none of it, each part only while the code still stands: a second message with the same code finds it
        // used, and a database that fails half-way leaves the old pairing and the code as they were.
        const still = "EXISTS(SELECT 1 FROM telegram_pairings WHERE hash=? AND expires_at>?)";
        const [, linked] = await env.DB.batch([
          env.DB.prepare(`DELETE FROM telegram_links WHERE (chat_id=? OR user_id=?) AND ${still}`).bind(chatId, row.user_id, hash, t),
          env.DB.prepare(`INSERT INTO telegram_links(user_id,chat_id,from_id,name,created_at,last_seen) SELECT ?,?,?,?,?,? WHERE ${still}`).bind(row.user_id, chatId, ctx.from.id, nameOf(ctx.from), t, before?.last_seen || 0, hash, t),
          env.DB.prepare("DELETE FROM telegram_pairings WHERE user_id=?").bind(row.user_id),
        ]);
        if (linked.meta?.changes === 0) row = null;
      }
      if (!row) { await limit(env, FAILED_PAIRS, FAILS_PER_MINUTE); return void await ctx.reply(BAD_CODE); }
      // The chat it was paired with is told, so a pairing the person didn't make is seen.
      if (before && before.chat_id !== chatId) await bot.api.sendMessage(before.chat_id, `Another Telegram chat${nameOf(ctx.from) ? ` (${nameOf(ctx.from)})` : ""} is now paired with your Clem, so it answers there. If that wasn't you, pair this chat again from Clem.`).catch(() => {});
      return void await ctx.reply(PAIRED);
    }
    if (!link || link.from_id !== ctx.from?.id) return void await ctx.reply(NOT_PAIRED);
    if (/^\/unpair(@\w+)?$/.test(text)) {
      await unpair(env, link.user_id);
      return void await ctx.reply("Unpaired. Pair again from Clem whenever you like.");
    }
    if (/^\/(start|help)(@\w+)?$/.test(text)) return void await ctx.reply("You're paired with Clem. Just write to me here, as in your main thread: what's on today, reminders, deadlines, your marks, \"send me lecture 3 slides\". To put screenshots or files in Clem on your computer, send them with /send.");
    if (isLaptop(text)) return void await laptopCommand(env, ctx, link);
    const file = fileOf(ctx.message, ctx.message.date * 1000);
    if (file) return void await dropIn(env, ctx, link, file, isLaptop(ctx.message.caption));
    if (!text) return void await ctx.reply("I can read text messages here for now. Send files to Clem on your PC.");
    await keep(env, link.user_id, "m" + ctx.update.update_id, "message", { text: text.slice(0, 4000), messageId: ctx.message.message_id, at: ctx.message.date * 1000 });
    if (now() - link.last_seen > OFFLINE_AFTER && now() - link.offline_noted > 3600_000) {
      // The message is kept by now: nothing after this may make Telegram bring it again.
      const noted = await env.DB.prepare("UPDATE telegram_links SET offline_noted=? WHERE user_id=?").bind(now(), link.user_id).run().catch(() => null);
      if (noted) await ctx.reply(OFFLINE);
    }
  });
  bot.on("callback_query:data", async (ctx) => {
    const chatId = ctx.callbackQuery.message?.chat.id, link = chatId ? await linkOfChat(env, chatId) : null;
    if (!link || link.from_id !== ctx.from.id || !/^b:[\w-]{1,40}$/.test(ctx.callbackQuery.data)) return void await ctx.answerCallbackQuery({ text: "This bot only talks to paired Clem accounts." });
    await keep(env, link.user_id, "t" + ctx.update.update_id, "tap", { data: ctx.callbackQuery.data, messageId: ctx.callbackQuery.message?.message_id, at: now() });
    await ctx.answerCallbackQuery({ text: now() - link.last_seen > OFFLINE_AFTER ? "Clem will do this as soon as it's back online." : "On it…" });
  });
  return bot;
}

/** How long after it was written a message that couldn't be kept is asked for again. */
const RETRY_MS = 10 * 60_000;
export const NOT_KEPT = "I couldn't take that in just now. Please send it again in a little while.";
export const TAP_AGAIN = "That didn't go through. Tap it again in a moment.";
/** POST /webhooks/telegram. 200 once the secret matches, except when the database failed on a message only just written:
 *  Telegram then sends it again (everything here is safe to do twice: rows are kept by update id). Past RETRY_MS, and for a
 *  button, the person is told instead, so nothing is lost without a word and nothing is resent forever. */
export async function telegramWebhook(request, env, client) {
  if (!configured(env)) return json({ error: "Not found" }, 404);
  if (!secretOk(request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "", env.TELEGRAM_WEBHOOK_SECRET)) return json({ error: "Forbidden" }, 403);
  let update;
  try { update = JSON.parse(await readText(request, 1_000_000)); } catch { return json({ ok: true }); }
  try { await wire(botFor(env, client), env).handleUpdate(update); }
  catch (error) {
    const cause = error?.error ?? error, api = botFor(env, client).api;
    console.error("Telegram update failed", cause?.message);
    // Telegram refusing or not answering: what the person sent is already dealt with.
    if (cause instanceof GrammyError || cause instanceof TelegramUnreachable) return json({ ok: true });
    if (update.callback_query) await api.answerCallbackQuery(update.callback_query.id, { text: TAP_AGAIN }).catch(() => {});
    else if (update.message?.chat?.type === "private") {
      if (now() - update.message.date * 1000 < RETRY_MS) return json({ error: "Not kept yet." }, 503);
      await api.sendMessage(update.message.chat.id, NOT_KEPT).catch(() => {});
    }
  }
  return json({ ok: true });
}

/** Ends a pairing: the link, what waits and any code. Staff use it too (admin.js). */
export async function unpair(env, userId) {
  const link = await linkOf(env, userId);
  await env.DB.batch(["telegram_links", "telegram_inbox", "telegram_pairings"].map((table) => env.DB.prepare(`DELETE FROM ${table} WHERE user_id=?`).bind(userId)));
  await env.DB.prepare("DELETE FROM telegram_drops WHERE user_id=?").bind(userId).run().catch(() => {});
  await env.DB.prepare("DELETE FROM telegram_laptops WHERE user_id=?").bind(userId).run().catch(() => {});
  return link;
}

/** Sends one message, falling back to plain text if Telegram can't read its HTML. */
async function sendText(api, chatId, html, buttons) {
  const markup = buttons?.length ? { reply_markup: { inline_keyboard: buttons.map((row) => row.map((k) => (k.url ? { text: k.text, url: k.url } : { text: k.text, callback_data: k.data }))) } } : {};
  try { return await api.sendMessage(chatId, html, { parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...markup }); }
  catch (error) {
    if (!/parse entities|can't parse/i.test(String(error?.description || error?.message))) throw error;
    return api.sendMessage(chatId, html.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&"), markup);
  }
}

/** /telegram/*, for a signed-in person. undefined: not a Telegram path. `o.client`, `o.sleep`: tests. */
export async function handleTelegram(request, env, user, path, o = {}) {
  if (path !== "/telegram" && !path.startsWith("/telegram/")) return undefined;
  try {
    if (!configured(env)) return path === "/telegram" ? json({ configured: false, paired: null }) : json({ error: "Telegram isn't set up on Clem's server yet." }, 503);
    const t = now();
    // ENGINE_TOKEN_SCOPE=relay (unset: off): a relay token carries messages, and only the person's own sign-in manages pairing.
    if (o.engine && env.ENGINE_TOKEN_SCOPE === "relay" && ["/telegram/pair", "/telegram/unpair", "/telegram/join"].includes(path)) return json({ error: "Do this from Clem on your PC." }, 403);
    if (path === "/telegram" && request.method === "GET") {
      const link = await linkOf(env, user.id);
      return json({ configured: true, bot: env.TELEGRAM_BOT_USERNAME, access: link ? "approved" : await accessOf(env, user.id), paired: link ? { name: link.name, since: link.created_at, online: t - link.last_seen < OFFLINE_AFTER } : null });
    }
    if (path === "/telegram/inbox" && request.method === "GET") {
      const paired = await linkOf(env, user.id);
      if (!paired) return json({ paired: false, items: [] });
      const wait = Math.min(50, Math.max(0, Number(new URL(request.url).searchParams.get("wait")) || 0)) * 1000;
      const sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
      for (let end = t + wait, seenDue = paired.offline_noted ? 0 : paired.last_seen + SEEN_EVERY; ;) {
        if (now() >= seenDue) seenDue = now() + ((await seen(env, user.id)) ? SEEN_EVERY : SEEN_CHECK);
        const results = await oldest(env, "SELECT id,kind,sealed,created_at FROM telegram_inbox WHERE user_id=? AND lease_until<?", "created_at,id", (a, b) => a.created_at - b.created_at || byId(a, b), 20, user.id, now());
        if (results.length || now() >= end) {
          const k = await vaultKey(env), items = [];
          for (const r of results) {
            // Taken by whoever gets there first: two engines looking at once (the PC and the VPS) never both have it.
            const took = await env.DB.prepare("UPDATE telegram_inbox SET lease_until=? WHERE user_id=? AND id=? AND lease_until<?").bind(now() + LEASE_MS, user.id, r.id, now()).run();
            if (took.meta?.changes === 0) continue;
            try { items.push({ id: r.id, kind: r.kind, at: r.created_at, ...JSON.parse(await open(k, user.id, "tg-" + r.id, r.sealed)) }); }
            catch { await env.DB.prepare("DELETE FROM telegram_inbox WHERE user_id=? AND id=?").bind(user.id, r.id).run(); }
          }
          // Everything seen was the other engine's: keep looking.
          if (items.length || now() >= end) return json({ paired: true, items });
        }
        await sleep(LOOK_MS);
      }
    }
    if (path.startsWith("/telegram/drops")) return await drops(request, env, user, path, o);
    if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
    if (path === "/telegram/join") {
      const access = await accessOf(env, user.id);
      if (access === "none") await env.DB.prepare("INSERT OR IGNORE INTO telegram_access(user_id,requested_at) VALUES(?,?)").bind(user.id, t).run();
      return json({ access: access === "none" ? "requested" : access });
    }
    if (path === "/telegram/pair") {
      const access = await accessOf(env, user.id);
      if (access !== "approved") return json({ error: access === "requested" ? "You're on the list for Telegram early access. You can connect once you're let in." : "Telegram is in early access. Update Clem, then sign up in Settings → Channels → Telegram.", access }, 403);
      // Codes asked for this hour (a counter beside the other rate limits; the hourly cron clears old ones).
      const bucket = "tgcodes:" + user.id + ":" + Math.floor(t / 3600_000);
      const asked = (await env.DB.prepare("SELECT count FROM desktop_rate_limits WHERE key=?").bind(bucket).first())?.count || 0;
      if (!canIssue(asked)) return json({ error: "That's a lot of codes. Try again in a little while." }, 429);
      await env.DB.prepare("INSERT INTO desktop_rate_limits(key,count,expires) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1").bind(bucket, Math.floor(t / 60000) + 60).run();
      await env.DB.prepare("DELETE FROM telegram_pairings WHERE user_id=? OR expires_at<?").bind(user.id, t).run();
      for (let i = 0; i < 5; i++) {
        const code = newCode(o.random), expires = t + CODE_TTL_MS;
        const r = await env.DB.prepare("INSERT OR IGNORE INTO telegram_pairings(hash,user_id,created_at,expires_at) VALUES(?,?,?,?)").bind(await codeHash(code, env.TELEGRAM_WEBHOOK_SECRET), user.id, t, expires).run();
        if (r.meta?.changes !== 0) return json({ code, link: deepLink(env.TELEGRAM_BOT_USERNAME, code), expires, bot: env.TELEGRAM_BOT_USERNAME });
      }
      return json({ error: "Couldn't make a code. Try again." }, 503);
    }
    if (path === "/telegram/unpair") {
      const link = await unpair(env, user.id);
      if (link) await botFor(env, o.client).api.sendMessage(link.chat_id, "Unpaired from Clem. Pair again from Clem whenever you like.").catch(() => {});
      return json({ ok: true });
    }
    const link = await linkOf(env, user.id);
    const inboxIds = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string" && /^[mt]\d{1,20}$/.test(x)).slice(0, 100) : []);
    if (path === "/telegram/ack") {
      const body = await readJson(request, 20_000);
      const ids = inboxIds(body.ids);
      for (const id of ids) await env.DB.prepare("DELETE FROM telegram_inbox WHERE user_id=? AND id=?").bind(user.id, id).run();
      return json({ ok: true, acked: ids.length });
    }
    // An engine that stops running Clem (the lease moved to the other side) gives back what it pulled and didn't
    // start, so the other side answers it at once instead of after the lease runs out.
    if (path === "/telegram/release") {
      const ids = inboxIds((await readJson(request, 20_000)).ids);
      for (const id of ids) await env.DB.prepare("UPDATE telegram_inbox SET lease_until=0 WHERE user_id=? AND id=?").bind(user.id, id).run();
      return json({ ok: true, released: ids.length });
    }
    if (!link) return json({ error: "Telegram isn't paired.", paired: false }, 409);
    const api = botFor(env, o.client).api;
    // "Typing…" while Clem answers; `hold` keeps the messages it is answering leased to this engine meanwhile, so the
    // other side (the PC or the VPS) never answers them too, and gets them back within LEASE_MS if this one stops.
    if (path === "/telegram/typing") {
      const hold = inboxIds((await readJson(request, 20_000).catch(() => ({}))).hold);
      for (const id of hold) await env.DB.prepare("UPDATE telegram_inbox SET lease_until=? WHERE user_id=? AND id=?").bind(now() + LEASE_MS, user.id, id).run();
      await api.sendChatAction(link.chat_id, "typing").catch(() => {});
      return json({ ok: true });
    }
    if (path === "/telegram/send") {
      const body = await readJson(request, 40_000);
      const html = String(body.html || "");
      if (!html.trim() || html.length > TG_TEXT_LIMIT) return json({ error: "Message is empty or too long." }, 400);
      if (body.buttons !== undefined && !keyboardOk(body.buttons)) return json({ error: "Invalid buttons." }, 400);
      // The same key again is the same message: its engine didn't hear that it was sent. Bookkeeping only, so a table
      // that isn't there yet or a write D1 refuses never stops a message.
      const key = typeof body.key === "string" && /^[\w-]{8,64}$/.test(body.key) ? body.key : "";
      const claim = key && await env.DB.prepare("INSERT OR IGNORE INTO telegram_sent(user_id,key,at) VALUES(?,?,?)").bind(user.id, key, t).run().catch(() => null);
      if (claim && claim.meta?.changes === 0) return json({ ok: true, again: true });
      let sent;
      try { sent = await sendText(api, link.chat_id, html, body.buttons); }
      catch (error) {
        if (claim) await env.DB.prepare("DELETE FROM telegram_sent WHERE user_id=? AND key=?").bind(user.id, key).run().catch(() => {});
        throw error;
      }
      return json({ ok: true, messageId: sent?.message_id });
    }
    if (path === "/telegram/file") {
      const size = Number(request.headers.get("Content-Length") || 0);
      if (size > TG_FILE_LIMIT + 64_000) return json({ error: "Telegram takes files up to 50 MB." }, 413);
      const form = await request.formData();
      const file = form.get("file"), caption = String(form.get("caption") || "").slice(0, 1000);
      if (!file || typeof file === "string") return json({ error: "No file." }, 400);
      if (file.size > TG_FILE_LIMIT) return json({ error: "Telegram takes files up to 50 MB." }, 413);
      const name = String(file.name || "file").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 120) || "file";
      const upload = botFor(env, o.client, UPLOAD_S).api, bytes = new Uint8Array(await file.arrayBuffer()), extra = caption ? { caption } : {};
      // A visual Clem drew (as=photo) shows inline as a photo; Telegram takes photos up to 10 MB and refuses some
      // shapes, so anything it won't take as a photo still arrives, as a file.
      if (String(form.get("as") || "") === "photo" && file.size <= TG_PHOTO_LIMIT) {
        const photo = await upload.sendPhoto(link.chat_id, new InputFile(bytes, name), extra).catch(() => null);
        if (photo) return json({ ok: true, messageId: photo.message_id });
      }
      const sent = await upload.sendDocument(link.chat_id, new InputFile(bytes, name), extra);
      return json({ ok: true, messageId: sent?.message_id });
    }
    return json({ error: "Not found" }, 404);
  } catch (error) {
    if (error instanceof HttpError) return json({ error: error.message }, error.status);
    console.error("Telegram request failed", error?.message);
    return json({ error: "Telegram is unavailable. Try again shortly." }, 502);
  }
}

/** /telegram/drops*: the files sent with /send, for Clem on the person's PC only (a VPS's relay token is refused:
 *  the files are for the screen the person sits at). GET drops?wait= (a long poll, leasing what it hands out), GET
 *  drops/file?id= (the bytes, fetched from Telegram here so the bot token never leaves), POST drops/ack (done: the
 *  messages are deleted from the chat) and POST drops/release (not taken: handed out again). */
async function drops(request, env, user, path, o) {
  if (o.engine) return json({ error: "Only Clem on your PC takes these." }, 403);
  const link = await linkOf(env, user.id);
  if (!link) return json({ paired: false, items: [] }, path === "/telegram/drops" ? 200 : 409);
  const dropIds = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string" && /^d\d{1,20}$/.test(x)).slice(0, 100) : []);
  if (path === "/telegram/drops" && request.method === "GET") {
    const wait = Math.min(50, Math.max(0, Number(new URL(request.url).searchParams.get("wait")) || 0)) * 1000;
    const sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    const laptop = await laptopOf(env, user.id);
    if (!laptop.known) await ensureLaptop(env, user.id);
    for (let end = now() + wait, seenDue = laptop.noted ? 0 : laptop.seen + SEEN_EVERY; ;) {
      if (now() >= seenDue) seenDue = now() + (await env.DB.prepare("UPDATE telegram_laptops SET seen=?,noted=0 WHERE user_id=? AND (seen<=? OR noted<>0)").bind(now(), user.id, now() - SEEN_EVERY).run().then(() => SEEN_EVERY, () => SEEN_CHECK));
      const results = await oldest(env, "SELECT id,sealed FROM telegram_drops WHERE user_id=? AND claimed=1 AND lease_until<? AND (grp='' OR grp NOT IN (SELECT grp FROM telegram_drops WHERE user_id=? AND grp<>'' AND created_at>?))", "length(id),id", (a, b) => a.id.length - b.id.length || byId(a, b), 50, user.id, now(), user.id, now() - ALBUM_SETTLE_MS);
      if (results.length || now() >= end) {
        const k = await vaultKey(env), items = [];
        for (const r of results) {
          const took = await env.DB.prepare("UPDATE telegram_drops SET lease_until=? WHERE user_id=? AND id=? AND lease_until<?").bind(now() + LEASE_MS, user.id, r.id, now()).run();
          if (took.meta?.changes === 0) continue;
          try { const f = JSON.parse(await open(k, user.id, "tgd-" + r.id, r.sealed)); items.push({ id: r.id, name: f.name, type: f.type, size: f.size }); }
          catch { await env.DB.prepare("DELETE FROM telegram_drops WHERE user_id=? AND id=?").bind(user.id, r.id).run(); }
        }
        if (items.length || now() >= end) return json({ paired: true, items });
      }
      await sleep(DROP_LOOK_MS);
    }
  }
  if (path === "/telegram/drops/file" && request.method === "GET") {
    const id = dropIds([new URL(request.url).searchParams.get("id")])[0];
    const row = id && await env.DB.prepare("SELECT sealed FROM telegram_drops WHERE user_id=? AND id=? AND claimed=1").bind(user.id, id).first();
    if (!row) return json({ error: "Gone." }, 410);
    const f = JSON.parse(await open(await vaultKey(env), user.id, "tgd-" + id, row.sealed));
    // "Gone" makes the PC forget the file and clear it from the chat, so only Telegram itself saying so counts; anything
    // else is a hiccup, and the PC tries again.
    const info = await botFor(env, o.client).api.getFile(f.fileId).catch((e) => { if (e instanceof GrammyError && (e.error_code === 400 || e.error_code === 404)) return null; throw e; });
    if (!info?.file_path) return json({ error: "Telegram no longer has this file." }, 410);
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), TELEGRAM_S * 1000);
    const r = await (o.client?.fetch || fetch)(`https://api.telegram.org/file/bot${env.TELEGRAM_BOT_TOKEN}/${info.file_path}`, { signal: stop.signal }).finally(() => clearTimeout(timer));
    if (!r.ok || !r.body) return json({ error: "Couldn't fetch the file from Telegram." }, 502);
    return new Response(r.body, { headers: { "Content-Type": "application/octet-stream", "Cache-Control": "no-store" } });
  }
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const ids = dropIds((await readJson(request, 20_000)).ids);
  if (path === "/telegram/drops/release") {
    for (const id of ids) await env.DB.prepare("UPDATE telegram_drops SET lease_until=0 WHERE user_id=? AND id=?").bind(user.id, id).run();
    return json({ ok: true, released: ids.length });
  }
  if (path === "/telegram/drops/ack") {
    // The PC has them: the files' messages and Clem's notes about them go from the chat, for both sides.
    const k = await vaultKey(env), gone = [];
    for (const id of ids) {
      const row = await env.DB.prepare("DELETE FROM telegram_drops WHERE user_id=? AND id=? RETURNING sealed").bind(user.id, id).first();
      if (row) try { gone.push(JSON.parse(await open(k, user.id, "tgd-" + id, row.sealed)).messageId); } catch {}
    }
    const laptop = await laptopOf(env, user.id);
    let cleanup = []; try { cleanup = JSON.parse(laptop.cleanup); } catch {}
    await env.DB.prepare("UPDATE telegram_laptops SET cleanup='[]' WHERE user_id=?").bind(user.id).run().catch(() => {});
    const all = [...new Set([...gone, ...cleanup].filter(Number.isInteger))];
    if (all.length) await deleteFromChat(botFor(env, o.client).api, link.chat_id, all);
    return json({ ok: true, acked: ids.length, deleted: all.length });
  }
  return json({ error: "Not found" }, 404);
}

/** The bot's command menu (what Telegram lists when the person types "/"). */
export const COMMANDS = [
  { command: "send", description: "Put files in Clem on your computer" },
  { command: "help", description: "What I can do here" },
  { command: "unpair", description: "Stop Clem answering here" },
];
/** Keeps the command menu as COMMANDS says, with the bot token the Worker already holds. Hourly cron: one cheap call,
 *  so a change here is live within the hour of a deploy without anyone handling the token. */
export async function setCommands(env, client) {
  if (!configured(env)) return false;
  return botFor(env, client).api.setMyCommands(COMMANDS).then(() => true, (e) => { console.error("Telegram commands not set", e?.message); return false; });
}

/** Clears files nobody sent /send for (they stay in the chat) and ones the PC never took within a week. Hourly cron. */
export async function purgeDrops(env) {
  await env.DB.prepare("DELETE FROM telegram_drops WHERE (claimed=0 AND created_at<?) OR created_at<?").bind(now() - PARK_MS, now() - 7 * 864e5).run().catch(() => {});
}

// ---------- A VPS worker's relay token ----------
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha = async (s) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
/** POST /engine/token (a new token, shown once; replaces the old) and POST /engine/token/revoke, for a signed-in person. */
export async function handleEngineTokens(request, env, user, path) {
  if (path !== "/engine/token" && path !== "/engine/token/revoke") return undefined;
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (path === "/engine/token/revoke") { await env.DB.prepare("DELETE FROM engine_tokens WHERE user_id=?").bind(user.id).run(); return json({ ok: true }); }
  const id = crypto.randomUUID().replace(/-/g, ""), secret = hex(crypto.getRandomValues(new Uint8Array(32)));
  await env.DB.prepare("INSERT INTO engine_tokens(user_id,id,hash,created_at) VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET id=excluded.id,hash=excluded.hash,created_at=excluded.created_at,last_used=NULL").bind(user.id, id, await sha(secret), now()).run();
  return json({ token: id + "." + secret });
}
/** The account an `Authorization: Engine <id>.<secret>` header belongs to, or null. Only /telegram/* accepts it. */
export async function engineUser(env, token) {
  const [id, secret] = String(token || "").split(".");
  if (!/^[a-f0-9]{32}$/.test(id || "") || !/^[a-f0-9]{64}$/.test(secret || "")) return null;
  const row = await env.DB.prepare("SELECT user_id,hash,created_at,last_used FROM engine_tokens WHERE id=?").bind(id).first();
  if (!row || !secretOk(await sha(secret), row.hash)) return null;
  // ENGINE_TOKEN_IDLE_DAYS (unset: off): a token nothing has used for that long is over. A running worker uses its own daily.
  const idle = Number(env.ENGINE_TOKEN_IDLE_DAYS) * 864e5;
  if (idle > 0 && now() - (row.last_used || row.created_at) > idle) return null;
  if (!(row.last_used >= now() - USED_EVERY)) await env.DB.prepare("UPDATE engine_tokens SET last_used=? WHERE id=? AND (last_used IS NULL OR last_used<?)").bind(now(), id, now() - USED_EVERY).run().catch((e) => console.error("Token use not recorded", e?.message));
  return { id: row.user_id };
}
