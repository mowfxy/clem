// Telegram (docs/DESKTOP.md "Telegram"): one Clem bot, through grammY, on the account Worker. The bot token
// (TELEGRAM_BOT_TOKEN) and the webhook secret (TELEGRAM_WEBHOOK_SECRET) are Worker secrets and never leave it.
// - POST /webhooks/telegram (Telegram, checked by its secret header): pairing codes, and what paired chats send, kept
//   sealed in telegram_inbox; anyone else is told politely that the bot only talks to paired Clem accounts.
// - /telegram/* (the person's Supabase sign-in): pair, unpair and status for the window; inbox, ack, send, typing and
//   file for their engine (desktop now, a VPS later), which answers with Clem's own agent.
import { Bot, InputFile } from "grammy";
import { CODE_TTL_MS, TG_FILE_LIMIT, TG_PHOTO_LIMIT, TG_TEXT_LIMIT, TRIES_PER_MINUTE, canIssue, codeHash, deepLink, keyboardOk, newCode, readCode } from "../core/telegram/pairing.ts";
import { HttpError, json, limit, readJson } from "./lib/http.js";
import { key as vaultKey, open, seal } from "./provider-vault.js";

export const NOT_PAIRED = "Hi! I only talk to paired Clem accounts. To pair this chat, open Clem and tap Connect Telegram (in your main thread or Settings → Channels → Telegram), then tap Start here.";
export const PAIRED = "Paired. This chat now talks to your Clem, and your updates can come here too. Send /unpair to stop.";
export const BAD_CODE = "That code didn't work. Codes work once and last 10 minutes; ask Clem for a new one.";
export const OFFLINE = "Got it. Your Clem isn't online right now, so I'll answer as soon as it's back.";
/** How long an engine may go without pulling before a message is answered with OFFLINE (at most once an hour). */
const OFFLINE_AFTER = 120_000, LEASE_MS = 120_000;
// D1's free plan allows 100k row writes a day, and an engine pulls around the clock: "seen" is written only when it is
// a minute old (well inside OFFLINE_AFTER) or an offline note needs clearing, and a token's last_used once an hour.
const SEEN_EVERY = 60_000, USED_EVERY = 3600_000;
/** How often a waiting pull looks at the inbox (a read of an index that is empty while nothing waits), and how often
 *  it checks "seen" meanwhile (well inside OFFLINE_AFTER with SEEN_EVERY). */
export const LOOK_MS = 1000, SEEN_CHECK = 20_000;
// Both are bookkeeping: a write D1 refuses (its daily limit) never stops the inbox or the engine's sign-in.
const seen = (env, userId) => env.DB.prepare("UPDATE telegram_links SET last_seen=?,offline_noted=0 WHERE user_id=? AND (last_seen<? OR offline_noted<>0)").bind(now(), userId, now() - SEEN_EVERY).run().catch((e) => console.error("Seen not recorded", e?.message));

/** Wrong pairing codes a minute, over every chat, before codes have to wait. */
const FAILED_PAIRS = "tgpair-failed", FAILS_PER_MINUTE = 40;

const now = () => Date.now();
const secretOk = (a, b) => { if (!a || !b || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const configured = (env) => !!(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_WEBHOOK_SECRET && env.TELEGRAM_BOT_USERNAME);

/** The bot, with what it needs known up front (no getMe call). `client` lets tests hand grammY a fake Telegram API. */
export function botFor(env, client) {
  const id = Number(String(env.TELEGRAM_BOT_TOKEN).split(":")[0]) || 1;
  const botInfo = { id, is_bot: true, first_name: "Clem", username: env.TELEGRAM_BOT_USERNAME, can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false };
  return new Bot(env.TELEGRAM_BOT_TOKEN, { botInfo, client });
}

const linkOfChat = (env, chatId) => env.DB.prepare("SELECT user_id,from_id,last_seen,offline_noted FROM telegram_links WHERE chat_id=?").bind(chatId).first();
const linkOf = (env, userId) => env.DB.prepare("SELECT chat_id,from_id,name,created_at,last_seen FROM telegram_links WHERE user_id=?").bind(userId).first();
/** Early access: "approved" (let in, or an owner), "requested" (signed up) or "none". Read for status and pairing only:
 *  the inbox, which engines pull all day, needs the pairing and nothing more. */
async function accessOf(env, userId) {
  const row = await env.DB.prepare("SELECT (SELECT 1 FROM desktop_owner_grants WHERE user_id=?) AS owner, (SELECT approved_at FROM telegram_access WHERE user_id=?) AS approved, (SELECT requested_at FROM telegram_access WHERE user_id=?) AS requested").bind(userId, userId, userId).first();
  return row?.owner || row?.approved ? "approved" : row?.requested ? "requested" : "none";
}
const nameOf = (from) => (from?.username ? "@" + from.username : [from?.first_name, from?.last_name].filter(Boolean).join(" ")).slice(0, 80);

/** Keeps one thing a paired chat sent, once per Telegram update (a redelivered update changes nothing). */
async function keep(env, userId, id, kind, item) {
  await env.DB.prepare("INSERT OR IGNORE INTO telegram_inbox(user_id,id,kind,sealed,created_at) VALUES(?,?,?,?,?)").bind(userId, id, kind, await seal(env, userId, "tg-" + id, JSON.stringify(item)), now()).run();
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
      // Single use: the code is deleted as it is read, so a second message with it finds nothing.
      const row = await env.DB.prepare("DELETE FROM telegram_pairings WHERE hash=? AND expires_at>? RETURNING user_id").bind(await codeHash(code, env.TELEGRAM_WEBHOOK_SECRET), now()).first();
      if (!row) { await limit(env, FAILED_PAIRS, FAILS_PER_MINUTE); return void await ctx.reply(BAD_CODE); }
      const before = await linkOf(env, row.user_id);
      await env.DB.prepare("DELETE FROM telegram_links WHERE chat_id=? OR user_id=?").bind(chatId, row.user_id).run();
      await env.DB.prepare("INSERT INTO telegram_links(user_id,chat_id,from_id,name,created_at) VALUES(?,?,?,?,?)").bind(row.user_id, chatId, ctx.from.id, nameOf(ctx.from), now()).run();
      await env.DB.prepare("DELETE FROM telegram_pairings WHERE user_id=?").bind(row.user_id).run();
      // The chat it was paired with is told, so a pairing the person didn't make is seen.
      if (before && before.chat_id !== chatId) await bot.api.sendMessage(before.chat_id, `Another Telegram chat${nameOf(ctx.from) ? ` (${nameOf(ctx.from)})` : ""} is now paired with your Clem, so it answers there. If that wasn't you, pair this chat again from Clem.`).catch(() => {});
      return void await ctx.reply(PAIRED);
    }
    if (!link || link.from_id !== ctx.from?.id) return void await ctx.reply(NOT_PAIRED);
    if (/^\/unpair(@\w+)?$/.test(text)) {
      await unpair(env, link.user_id);
      return void await ctx.reply("Unpaired. Pair again from Clem whenever you like.");
    }
    if (/^\/(start|help)(@\w+)?$/.test(text)) return void await ctx.reply("You're paired with Clem. Just write to me here, as in your main thread: what's on today, reminders, deadlines, your marks, \"send me lecture 3 slides\".");
    if (!text) return void await ctx.reply("I can read text messages here for now. Send files to Clem on your PC.");
    await keep(env, link.user_id, "m" + ctx.update.update_id, "message", { text: text.slice(0, 4000), messageId: ctx.message.message_id, at: ctx.message.date * 1000 });
    if (now() - link.last_seen > OFFLINE_AFTER && now() - link.offline_noted > 3600_000) {
      await env.DB.prepare("UPDATE telegram_links SET offline_noted=? WHERE user_id=?").bind(now(), link.user_id).run();
      await ctx.reply(OFFLINE);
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

/** POST /webhooks/telegram. Always 200 once the secret matches, so Telegram doesn't resend a failed update forever. */
export async function telegramWebhook(request, env, client) {
  if (!configured(env)) return json({ error: "Not found" }, 404);
  if (!secretOk(request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "", env.TELEGRAM_WEBHOOK_SECRET)) return json({ error: "Forbidden" }, 403);
  const raw = await request.text();
  if (raw.length > 1_000_000) return json({ ok: true });
  let update;
  try { update = JSON.parse(raw); } catch { return json({ ok: true }); }
  try { await wire(botFor(env, client), env).handleUpdate(update); }
  catch (error) { console.error("Telegram update failed", error?.message); }
  return json({ ok: true });
}

/** Ends a pairing: the link, what waits and any code. Staff use it too (admin.js). */
export async function unpair(env, userId) {
  const link = await linkOf(env, userId);
  await env.DB.prepare("DELETE FROM telegram_links WHERE user_id=?").bind(userId).run();
  await env.DB.prepare("DELETE FROM telegram_inbox WHERE user_id=?").bind(userId).run();
  await env.DB.prepare("DELETE FROM telegram_pairings WHERE user_id=?").bind(userId).run();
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
    if (path === "/telegram" && request.method === "GET") {
      const link = await linkOf(env, user.id);
      return json({ configured: true, bot: env.TELEGRAM_BOT_USERNAME, access: link ? "approved" : await accessOf(env, user.id), paired: link ? { name: link.name, since: link.created_at, online: t - link.last_seen < OFFLINE_AFTER } : null });
    }
    if (path === "/telegram/inbox" && request.method === "GET") {
      if (!(await linkOf(env, user.id))) return json({ paired: false, items: [] });
      const wait = Math.min(50, Math.max(0, Number(new URL(request.url).searchParams.get("wait")) || 0)) * 1000;
      const sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
      for (const end = t + wait, seenAt = { t: -Infinity }; ;) {
        // Checked every SEEN_CHECK of a pull (one can last 50 s), written at most once a minute (SEEN_EVERY): the inbox
        // itself is looked at every LOOK_MS, so a message waits about half a second for its engine, not one and a half.
        if (now() - seenAt.t >= SEEN_CHECK) { seenAt.t = now(); await seen(env, user.id); }
        const { results } = await env.DB.prepare("SELECT id,kind,sealed,created_at FROM telegram_inbox WHERE user_id=? AND lease_until<? ORDER BY created_at,id LIMIT 20").bind(user.id, now()).all();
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
      const bytes = new Uint8Array(await file.arrayBuffer()), extra = caption ? { caption } : {};
      // A visual Clem drew (as=photo) shows inline as a photo; Telegram takes photos up to 10 MB and refuses some
      // shapes, so anything it won't take as a photo still arrives, as a file.
      if (String(form.get("as") || "") === "photo" && file.size <= TG_PHOTO_LIMIT) {
        const photo = await api.sendPhoto(link.chat_id, new InputFile(bytes, name), extra).catch(() => null);
        if (photo) return json({ ok: true, messageId: photo.message_id });
      }
      const sent = await api.sendDocument(link.chat_id, new InputFile(bytes, name), extra);
      return json({ ok: true, messageId: sent?.message_id });
    }
    return json({ error: "Not found" }, 404);
  } catch (error) {
    if (error instanceof HttpError) return json({ error: error.message }, error.status);
    console.error("Telegram request failed", error?.message);
    return json({ error: "Telegram is unavailable. Try again shortly." }, 502);
  }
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
  const row = await env.DB.prepare("SELECT user_id,hash FROM engine_tokens WHERE id=?").bind(id).first();
  if (!row || !secretOk(await sha(secret), row.hash)) return null;
  await env.DB.prepare("UPDATE engine_tokens SET last_used=? WHERE id=? AND (last_used IS NULL OR last_used<?)").bind(now(), id, now() - USED_EVERY).run().catch((e) => console.error("Token use not recorded", e?.message));
  return { id: row.user_id };
}
