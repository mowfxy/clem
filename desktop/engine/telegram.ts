// Telegram's relay in the engine (docs/DESKTOP.md "Telegram"). Host-agnostic: the account service comes in through
// EngineHost.account (desktop: the signed-in person's Supabase token; a VPS: its own), answers through
// EngineHost.converse (the Telegram main thread, desktop/telegram-thread.ts: in the window, or on the VPS worker).
// Telegram is the main thread only: it manages the person's day and term, and questions and files are done in the app
// (core/telegram/thread.ts). Once paired, it says so in one plain message (TELEGRAM_INTRO), once. It pulls what the paired chat sent from the Worker's inbox, answers it (typing while it works), sends CMS files, and
// is the notifier's Telegram channel: what Clem says by itself arrives as plain messages with no buttons, and the
// person steers it in words. Taps on buttons of older messages still run through the same appliers. No electron here.
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { TG_FILE_LIMIT } from "../../core/telegram/pairing.ts";
import { cardsIn } from "../../core/guc/cards.ts";
import { plainMessage, replyMessages, type Button, type Tap, type TgMessage } from "../../core/telegram/render.ts";
import { TELEGRAM_INTRO } from "../../core/telegram/thread.ts";
import type { Db } from "./db.ts";
import type { EngineHost, TelegramTurn } from "./host.ts";
import type { Organizer } from "./organizer.ts";

/** Telegram is in early access: not signed up, signed up, or let in. */
export type TelegramAccess = "none" | "requested" | "approved";
export type TelegramStatus = { configured: boolean; bot?: string; access?: TelegramAccess; paired: { name: string; since: number; online?: boolean } | null };
export type InboxItem = { id: string; kind: "message" | "tap"; text?: string; data?: string; at: number };
/** What the relay needs from the engine besides the organizer: a subject's check, a CMS file's bytes, names. */
export type RelayEngine = {
  checkNow(subjectId: string): Promise<{ saved?: number } | null>;
  file(materialId: string): Promise<{ name: string; type: string; size: number; path: string }>;
};
/** How long a Telegram question may take before the person is told Clem couldn't answer. */
export const ANSWER_MS = 10 * 60_000;
const TYPING_MS = 4500, STATUS_MS = 60_000;
/** How long a failed send of an answer waits before its one retry. */
export let SEND_RETRY_MS = 3000;
/** Tests: no wait before the retry. */
export const setSendRetry = (ms: number) => { SEND_RETRY_MS = ms; };
/** How often someone not let in yet is looked up in the background: there is nothing to pull, so rarely. */
const WAITING_MS = 15 * 60_000;
/** Said when Clem stopped (an update, a restart) while answering a message. */
export const LOST = "Clem restarted while answering your last message. Send it again if you didn't get an answer.";
const errorText = (e: unknown) => String((e as Error)?.message || e);

export class TelegramRelay {
  private db: Db; private owner: string; private host: EngineHost; private organizer: Organizer; private engine: RelayEngine; private clock: () => number;
  private cached?: { at: number; value: TelegramStatus };
  private stopped = true;
  private loop?: Promise<void>;
  private abort?: AbortController;
  /** Names of subjects and projects for cards (the window's workspace). */
  private names = new Map<string, string>();
  constructor(o: { db: Db; owner: string; host: EngineHost; organizer: Organizer; engine: RelayEngine; clock?: () => number }) {
    this.db = o.db; this.owner = o.owner; this.host = o.host; this.organizer = o.organizer; this.engine = o.engine; this.clock = o.clock || Date.now;
  }
  get available() { return !!this.host.account; }

  // ---------- The account service ----------
  private async call<T = any>(path: string, body?: unknown, o: { form?: FormData; timeout?: number; signal?: AbortSignal } = {}): Promise<T> {
    if (!this.host.account) throw Error("Telegram needs Clem's account service.");
    const init = o.form ? { method: "POST", body: o.form } : body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
    const r = await this.host.account(path, init, o.signal, o.timeout ?? 20_000);
    const json = await r.json().catch(() => ({})) as any;
    if (!r.ok) { const e = Error(json.error || "Telegram is unavailable right now.") as Error & { status?: number; paired?: boolean }; e.status = r.status; e.paired = json.paired; throw e; }
    return json;
  }
  /** Pairing as the account last said (cached a minute; `fresh` asks now). */
  async status(fresh = false): Promise<TelegramStatus> {
    if (!this.host.account) return { configured: false, paired: null };
    if (!fresh && this.cached && this.clock() - this.cached.at < STATUS_MS) return this.cached.value;
    const value = await this.call<TelegramStatus>("/telegram");
    this.remember(value);
    return value;
  }
  private remember(value: TelegramStatus) {
    const was = this.cached?.value.paired;
    this.cached = { at: this.clock(), value };
    void (value.paired
      ? this.db.query("insert into telegram_link (owner_id, chat_id, name, checked_at) values ($1, 'paired', $2, now()) on conflict (owner_id) do update set name = excluded.name, checked_at = now()", [this.owner, value.paired.name])
      : this.db.query("delete from telegram_link where owner_id = $1", [this.owner])).catch(() => {});
    // Paired just now: the inbox is read at once.
    if (!was && value.paired) this.abort?.abort();
  }
  async paired() {
    try { return !!(await this.status()).paired; }
    catch { return (await this.db.query("select 1 from telegram_link where owner_id = $1", [this.owner])).length > 0; }
  }
  /** A new code (the window shows it with its countdown). */
  async pair() { const r = await this.call<{ code: string; link: string; expires: number; bot: string }>("/telegram/pair", {}); this.cached = undefined; return r; }
  /** Signs up for early access. */
  async join() { await this.call("/telegram/join", {}); return this.status(true); }
  async unpair() { await this.call("/telegram/unpair", {}); this.remember({ ...(this.cached?.value || { configured: true }), paired: null }); return this.status(true); }

  // ---------- What Telegram is for, told once ----------
  private introduced = false;
  /** Once per person ever (also to people paired before this was said): one plain message on what Telegram does, and
   *  the same words in the main thread. Not again when the other side (the PC or the VPS) has said it already. */
  async introduce() {
    if (this.introduced) return;
    const fresh = await this.db.query("insert into notifications_sent (owner_id, event_key, channel) values ($1, 'telegram-intro', 'telegram') on conflict do nothing returning 1", [this.owner]);
    this.introduced = true;
    if (!fresh.length) return;
    // Paired more than two days ago: it was said back then (a database repaired or a fresh VPS worker has no record of
    // it, and saying it again reads as a bot repeating itself).
    const since = (await this.status().catch(() => null))?.paired?.since;
    if (since && Date.now() - since > 2 * 864e5) return;
    const ws = await this.host.workspace?.().catch(() => null) as { chats?: { kind?: string; messages?: { content?: string }[] }[] } | null;
    if (ws?.chats?.find((c) => c.kind === "main")?.messages?.some((m) => m.content === TELEGRAM_INTRO)) return;
    try { await this.send([plainMessage(TELEGRAM_INTRO)]); }
    catch (e) { this.introduced = false; await this.db.query("delete from notifications_sent where owner_id = $1 and event_key = 'telegram-intro' and channel = 'telegram'", [this.owner]); throw e; }
    await this.organizer.announce(TELEGRAM_INTRO, "telegram-intro").catch(() => {});
  }

  // ---------- The inbox ----------
  /** The VPS, out of this PC's reach, still answers Telegram (vps/manager.ts): this PC runs Clem's jobs meanwhile but
   *  neither reads the inbox nor sends there. Let go, it starts at once if this engine wanted to. */
  held = false; private wanted = false;
  hold(on: boolean) {
    if (on === this.held) return;
    this.held = on;
    if (on) { const was = this.wanted || !this.stopped; void this.stop(); this.wanted = was; }
    else if (this.wanted) this.start();
  }
  /** Whether this engine reads the inbox now. */
  get reading() { return !this.stopped; }
  start() {
    this.wanted = true;
    if (this.held) return;
    if (!this.host.account || !this.stopped) return;
    this.stopped = false; this.leaving = false;
    // A loop a stop is still waiting on (it finishes the answer under way) ends there: a start meanwhile begins its own
    // loop after it, never beside it, so the inbox is never pulled twice at once.
    const gen = ++this.generation, before = this.loop;
    this.loop = (async () => {
      await before?.catch(() => {});
      let backoff = 15_000;
      while (!this.stopped && gen === this.generation) {
        try {
          // The pairing as last read (within a minute): the inbox itself says when it is gone, so asking before every pull
          // only cost Clem's server another request.
          const s = await this.status();
          if (!s.paired) { await this.nap(s.access && s.access !== "approved" ? WAITING_MS : 60_000); continue; }
          await this.pullOnce(50);
          backoff = 15_000;
        } catch (e) {
          if ((e as { paired?: boolean }).paired === false) this.cached = undefined;
          else this.host.log("warn", "[telegram] " + errorText(e));
          await this.nap(backoff); backoff = Math.min(backoff * 2, 120_000);
        }
      }
    })();
  }
  /** Stops pulling. A message being answered is finished; what was pulled and not started goes back at once
   *  (/telegram/release), so the other side (the PC or the VPS, whichever runs Clem now) answers it, never both. */
  async stop() { this.wanted = false; this.stopped = true; this.leaving = true; this.abort?.abort(); await this.loop?.catch(() => {}); }
  /** Pulled and not yet acknowledged: kept leased to this engine while it answers (the typing call holds them). */
  private holding = new Set<string>();
  private leaving = false;
  /** Which start the running loop belongs to: an older loop stops at its next turn. */
  private generation = 0;
  private nap(ms: number) {
    this.abort = new AbortController();
    const signal = this.abort.signal;
    return new Promise<void>((resolve) => { const t = setTimeout(resolve, ms); t.unref?.(); signal.addEventListener("abort", () => { clearTimeout(t); resolve(); }); });
  }
  /** One pull: everything waiting is handled in order (each once, ever), each acknowledged as soon as it's answered. */
  async pullOnce(wait = 0) {
    this.abort = new AbortController();
    const { items, paired } = await this.call<{ items: InboxItem[]; paired: boolean }>(`/telegram/inbox?wait=${wait}`, undefined, { timeout: (wait + 15) * 1000, signal: this.abort.signal });
    if (!paired) { this.cached = undefined; return 0; }
    for (const i of items) this.holding.add(i.id);
    try {
      for (let n = 0; n < items.length; n++) {
        const item = items[n];
        if (this.leaving) { await this.call("/telegram/release", { ids: items.slice(n).map((i) => i.id) }).catch(() => {}); break; }
        const fresh = await this.db.query("insert into telegram_seen (owner_id, id, answered) values ($1, $2, false) on conflict do nothing returning 1", [this.owner, item.id]);
        // Started before and never finished: Clem stopped while answering it. It is not done twice (it may have set or
        // sent something), and never dropped in silence.
        const lost = !fresh.length && (await this.db.query("select 1 from telegram_seen where owner_id = $1 and id = $2 and not answered", [this.owner, item.id])).length > 0;
        if (fresh.length || lost) {
          await (lost ? this.say(LOST) : this.handle(item)).catch((e) => this.host.log("warn", "[telegram] " + errorText(e)));
          await this.db.query("update telegram_seen set answered = true where owner_id = $1 and id = $2", [this.owner, item.id]);
        }
        await this.call("/telegram/ack", { ids: [item.id] }).catch((e) => this.host.log("warn", "[telegram] ack: " + errorText(e)));
        this.holding.delete(item.id);
      }
    } finally { for (const i of items) this.holding.delete(i.id); }
    await this.db.query("delete from telegram_seen where owner_id = $1 and seen_at < now() - interval '14 days'", [this.owner]);
    return items.length;
  }
  private async handle(item: InboxItem) {
    if (item.kind === "tap") {
      const token = /^b:([\w-]{1,40})$/.exec(item.data || "")?.[1];
      const [row] = token ? await this.db.query<{ tap: Tap }>("select tap from telegram_buttons where owner_id = $1 and token = $2", [this.owner, token]) : [];
      if (!row) return this.say("That button is from an older message. Ask me again and I'll do it.");
      return this.tap(item.id, row.tap);
    }
    if (item.text) return this.answer({ id: item.id, text: item.text }, item.at);
  }
  /** Clem's answer to a message (or a tap that needs the agent), with "typing…" shown until it comes. */
  private async answer(turn: TelegramTurn, sentAt?: number) {
    if (!this.host.converse) return this.say("Clem can't answer here right now. Open Clem on your PC and try again.");
    let done = false, wake = () => {}, text = "", failed = "";
    const began = Date.now();
    const typing = (async () => { while (!done) { await this.call("/telegram/typing", { hold: [...this.holding] }).catch(() => {}); if (!done) await new Promise<void>((r) => { wake = r; const t = setTimeout(r, TYPING_MS); t.unref?.(); }); } })();
    try {
      text = (await Promise.race([this.host.converse(turn), new Promise<never>((_, no) => { const t = setTimeout(() => no(Error("timeout")), ANSWER_MS); t.unref?.(); })])).text || "Done.";
    } catch (e) {
      this.host.log("warn", "[telegram] answer: " + errorText(e));
      failed = errorText(e) === "timeout" ? "This is taking longer than it should. You'll find the answer in Clem's main thread." : "Clem couldn't answer that just now. Try again in a moment.";
    } finally { done = true; wake(); await typing; }
    if (failed) return this.say(failed);
    const answered = Date.now();
    // The answer is in the main thread already: a message of it that fails to send is tried once more (send below).
    await this.post(text, { retry: true });
    // Where the time went, in milliseconds only: waiting in the inbox (from when Clem's server got it), the answer, the send.
    const sent = Date.now();
    this.host.log("info", `[telegram] replied in ${sent - (sentAt && sentAt <= began ? sentAt : began)} ms: inbox ${sentAt && sentAt <= began ? began - sentAt : "?"} ms, answer ${answered - began} ms, send ${sent - answered} ms`);
  }
  /** A tap on an older message's button: the organizer's own buttons run here; Undo and Do it go to the main thread
   *  (the window or the worker, the same appliers as its buttons); Summarize and Make flashcards are declined there. */
  private async tap(id: string, tap: Tap) {
    const o = this.organizer;
    switch (tap.t) {
      case "dismiss": await o.dismiss(tap.key); this.host.changed?.(); return this.say("Skipped.");
      case "mute": await o.mute(tap.key); this.host.changed?.(); return this.say("Got it. I won't tell you about this kind of thing.");
      case "stop": await o.stopWatch(tap.id); this.host.changed?.(); return this.say("Stopped watching.");
      case "check": {
        const r = await this.engine.checkNow(tap.subjectId).catch((e) => { throw Error(errorText(e)); });
        return this.say(r?.saved ? `Checked. Saved ${r.saved} new file${r.saved === 1 ? "" : "s"}.` : "Checked. Nothing new.");
      }
      case "send": return void await this.sendFile(tap.fileId);
      case "open": this.host.open?.({ route: tap.route, chat: tap.chat, message: tap.message }); return this.say(this.host.open ? "Opened in Clem on your PC." : "Open Clem on your PC to see it.");
      default: return this.answer({ id, tap });
    }
  }

  // ---------- Sending ----------
  private async token(tap: Tap) {
    const token = randomBytes(9).toString("base64url");
    await this.db.query("insert into telegram_buttons (owner_id, token, tap) values ($1, $2, $3)", [this.owner, token, tap]);
    return token;
  }
  /** `retry`: a message that fails is tried once more, on its own, so what already arrived is never sent again. `key`
   *  names what is sent (one per message): the same key again is the same message, so a send that timed out after
   *  Telegram had it isn't repeated (cloudflare/telegram.js; a server without it ignores the key). */
  async send(messages: TgMessage[], o: { retry?: boolean; key?: string } = {}) {
    // Old buttons are cleared beside the send, never before it: the person waits for the message, not for this.
    if (messages.length) void this.db.query("delete from telegram_buttons where owner_id = $1 and created_at < now() - interval '30 days'", [this.owner]).catch(() => {});
    const base = o.key ? createHash("sha256").update(o.key).digest("hex").slice(0, 32) : randomBytes(16).toString("hex");
    for (const [i, m] of messages.entries()) {
      const buttons = await Promise.all(m.buttons.slice(0, 12).map((row) => Promise.all(row.slice(0, 4).map(async (b: Button) => ({ text: b.text.slice(0, 64), data: "b:" + await this.token(b.tap) })))));
      const body = { html: m.html, ...(buttons.length ? { buttons } : {}), key: `${base}-${i}` };
      try { await this.call("/telegram/send", body); }
      catch (e) {
        if (!o.retry) throw e;
        this.host.log("warn", "[telegram] send: " + errorText(e) + "; trying again");
        await new Promise<void>((r) => { const t = setTimeout(r, SEND_RETRY_MS); t.unref?.(); });
        await this.call("/telegram/send", body);
      }
    }
  }
  say(text: string) { return this.send([{ html: text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"), buttons: [] }]); }
  /** Names for cards, from the workspace the host sees. */
  private async context() {
    const ws = await this.host.workspace?.().catch(() => null) as { spaces?: { id: string; name: string }[] } | null;
    for (const s of ws?.spaces || []) this.names.set(s.id, s.name);
    return this.names;
  }
  /** Clem's answer (Markdown with clem-cards): its text, then each card (organizer cards as text, without buttons). */
  async reply(content: string, o: { retry?: boolean; key?: string } = {}) {
    const names = await this.context();
    await this.send(replyMessages(content, { name: (id) => (id ? names.get(id) : undefined) }), o);
  }
  /** The notifier's Telegram channel. What Clem says by itself is a plain message, as in the app: its words, no
   *  buttons (the person answers in words). Only the password notice, a security flow, keeps its card. */
  async deliver(n: { title: string; body: string; cards?: string; open?: { route?: string; chat?: string; message?: string }; key?: string }) {
    if (n.cards && cardsIn(n.cards).some((c) => c.type === "guc_password")) return this.reply(n.cards, { key: n.key });
    return this.send([plainMessage(n.title === "Clem" || !n.title ? n.body : `${n.title}: ${n.body}`)], { key: n.key });
  }
  /** An answer as Telegram messages: its text (split at paragraphs when long), cards as text. Telegram makes no files. */
  async post(text: string, o: { retry?: boolean } = {}) { await this.reply(text, o); }
  private async upload(name: string, type: string, bytes: Uint8Array, caption?: string) {
    const form = new FormData();
    form.set("file", new Blob([new Uint8Array(bytes)], { type: type || "application/octet-stream" }), name);
    if (caption) form.set("caption", caption);
    await this.call("/telegram/file", undefined, { form, timeout: 180_000 });
  }
  /** A CMS file to the paired chat (the AI's telegram.sendFile, or Send me the file). Telegram takes 50 MB; a bigger
   *  file isn't sent and the AI says so in its own answer (no second message, no button). */
  async sendFile(materialId: string): Promise<{ sent: boolean; name: string; size: number; reason?: string }> {
    if (!(await this.paired())) throw Error("Telegram isn't paired. The person can pair it from their main thread or Settings → Channels → Telegram.");
    const f = await this.engine.file(materialId);
    if (f.size > TG_FILE_LIMIT) return { sent: false, name: f.name, size: f.size, reason: `${Math.round(f.size / 1048576)} MB, more than Telegram's 50 MB, so it can't be sent here: it's in Clem's GUC → CMS. Say so in one plain sentence.` };
    await this.upload(f.name, f.type, new Uint8Array(await readFile(f.path)), f.name);
    return { sent: true, name: f.name, size: f.size };
  }
  /** One of the person's own files in Clem to the paired chat (telegram.sendFile by its name). Over 50 MB it stays. */
  async sendBytes(name: string, type: string, bytes: Uint8Array): Promise<{ sent: boolean; name: string; size: number }> {
    if (!(await this.paired())) throw Error("Telegram isn't paired. The person can pair it from their main thread or Settings → Channels → Telegram.");
    if (bytes.byteLength > TG_FILE_LIMIT) return { sent: false, name, size: bytes.byteLength };
    await this.upload(name, type, bytes, name);
    return { sent: true, name, size: bytes.byteLength };
  }
}
