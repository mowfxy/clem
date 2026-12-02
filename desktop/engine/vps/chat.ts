// A conversation kept with the model on the VPS worker (desktop/engine/vps/headless.ts, ./antigravity.ts), on its own so
// both can use it without importing each other.
// A Telegram answer takes several model steps, and the next Telegram message often follows the last: the rules (about
// 29k characters) and the context went to the model again on every step. A Chat keeps the model's own conversation open
// (Claude Code's process, Codex's thread, Gemini's session, the API's messages), so a step sends only its new results.
/** The conversation this request was to continue isn't there any more (the process ended, another AI took over): the
 *  caller sends the whole prompt again, on a new conversation. */
export class ChatLost extends Error {}
export class Chat {
  /** Set by the caller: this request continues the conversation (its `user` holds only what is new). */
  followUp = false;
  ended = false;
  /** The AI that holds it, what it keeps for it (a process, a thread, messages), and how it lets it go. */
  private owner?: object; private held?: unknown; private release?: () => void; private parker?: () => void;
  hold<T>(owner: object, held: T, release: () => void, park?: () => void) { this.end(); this.ended = false; this.owner = owner; this.held = held; this.release = release; this.parker = park; }
  /** What `owner` keeps for this conversation; ChatLost when it isn't the one holding it. */
  heldBy<T>(owner: object): T { if (this.ended || this.owner !== owner || this.held === undefined) throw new ChatLost("The conversation isn't on this AI any more."); return this.held as T; }
  /** Whether an AI keeps this conversation: one that doesn't (a model without conversations) gets every step whole. */
  get kept() { return !this.ended && this.owner !== undefined; }
  /** Between two Telegram messages: an AI short of memory lets it go now. */
  park() { this.parker?.(); }
  end() { const r = this.release; this.owner = this.held = this.release = this.parker = undefined; this.ended = true; try { r?.(); } catch { /* gone */ } }
}

