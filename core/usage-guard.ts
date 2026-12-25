// A ceiling on the AI work Clem starts by itself, so a loop can never burn the person's plan (docs/AI-USAGE.md). The
// person's own chat messages are never refused here, and their Telegram messages only when a step loops (the same request
// again and again, or a redelivery storm); the rest is what runs without them (sweeps, briefings, side jobs, file names,
// the VPS worker's jobs). Pure and in memory: a
// restart starts fresh, which is fine, as every limit here is per minute or per hour.

/** Where a model call comes from. */
/** Where a model call comes from: a Telegram step, Clem's briefing (speaking by itself), an organizer sweep, GUC's
 *  deadline reader, a side job (memory notes, topic tidying, the term's rollover), naming the files the person drops in,
 *  condensing a long chat, a routine or scheduled job. */
export type UsageSource = "telegram" | "briefing" | "sweep" | "reader" | "side" | "naming" | "condense" | "job";
export type UsageLimits = {
  /** Calls started in any rolling minute, and in any rolling hour. */
  perMinute: number; perHour: number;
  /** Tokens (input, cache reads at a tenth, cache writes and output) in any rolling hour. */
  tokensPerHour: number;
  /** The same request (system and prompt byte for byte) more than this many times in `repeatMs` is a loop. */
  maxRepeats: number;
};
export const REPEAT_MS = 10 * 60_000;
const HOUR = 3600_000, MINUTE = 60_000;
/** Generous for real use (a busy Telegram evening is a few dozen steps), tight enough that a loop stops within minutes. */
export const LIMITS: Record<UsageSource, UsageLimits> = {
  // Telegram is the person's own messages: only loops are stopped (the same step sent again and again, or a relay
  // redelivering in a storm far past anyone's typing). No hourly or token cap ever refuses what they ask.
  telegram: { perMinute: 120, perHour: Infinity, tokensPerHour: Infinity, maxRepeats: 3 },
  briefing: { perMinute: 6, perHour: 30, tokensPerHour: 1_200_000, maxRepeats: 2 },
  sweep: { perMinute: 4, perHour: 20, tokensPerHour: 600_000, maxRepeats: 2 },
  // A first sync reads every course at once (desktop/engine/guc-sync.ts runs a few side by side), so it gets room.
  reader: { perMinute: 20, perHour: 200, tokensPerHour: 4_000_000, maxRepeats: 3 },
  side: { perMinute: 20, perHour: 200, tokensPerHour: 1_000_000, maxRepeats: 3 },
  // One name per file the person drops in: a folder of files at once is normal.
  naming: { perMinute: 120, perHour: 1000, tokensPerHour: 3_000_000, maxRepeats: 3 },
  condense: { perMinute: 6, perHour: 40, tokensPerHour: 1_500_000, maxRepeats: 2 },
  job: { perMinute: 4, perHour: 30, tokensPerHour: 1_000_000, maxRepeats: 3 },
};

/** A call the guard held back: what it was, and when it may run again (ms). */
export class UsageBlocked extends Error {
  readonly source: UsageSource; readonly why: "rate" | "tokens" | "repeat"; readonly retryAt: number;
  constructor(source: UsageSource, why: "rate" | "tokens" | "repeat", retryAt: number) {
    super(`Clem held back a ${source} AI call (${why === "repeat" ? "the same request kept repeating" : why === "tokens" ? "this hour's token budget for it is spent" : "too many calls in a row"}); it can run again after ${new Date(retryAt).toISOString()}.`);
    this.source = source; this.why = why; this.retryAt = retryAt;
  }
}

export type TokenCount = { input?: number; cacheRead?: number; cacheWrite?: number; output?: number };
/** What a call weighs against the budget: cache reads cost about a tenth of fresh input, so they count a tenth. */
export const weigh = (t: TokenCount) => Math.max(0, (t.input || 0) + (t.cacheWrite || 0) + (t.output || 0) + Math.ceil((t.cacheRead || 0) / 10));
/** Rough tokens for text a provider does not count for us: about four characters each. */
export const estimate = (...texts: (string | undefined)[]) => Math.ceil(texts.reduce((n, t) => n + (t?.length || 0), 0) / 4);
/** A short fingerprint of a request (FNV-1a, two seeds): enough to tell a repeat, no node imports so the window can use it. */
export function fingerprint(...parts: string[]) {
  const text = parts.join("\u0000");
  let a = 0x811c9dc5, b = 0x01000193 ^ text.length;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x5bd1e995); }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0") + text.length.toString(16);
}

type Entry = { at: number; key?: string };
type Spent = { at: number; tokens: number };

/** One guard per owner (or one for the VPS worker). `limits` and `now` are for tests. */
export class UsageGuard {
  private calls = new Map<UsageSource, Entry[]>();
  private spent = new Map<UsageSource, Spent[]>();
  private blocked = new Map<UsageSource, number>();
  /** What calls still running are expected to use: without it, several started together all fit a budget only one of them does. */
  private inFlight = new Map<UsageSource, Set<Spent>>();
  private limits: Record<UsageSource, UsageLimits>; private now: () => number; private log?: (m: string) => void;
  constructor(limits: Record<UsageSource, UsageLimits> = LIMITS, now: () => number = Date.now, log?: (m: string) => void) { this.limits = limits; this.now = now; this.log = log; }

  /** Before a call: throws UsageBlocked when it would go over a limit; otherwise counts it. `key` is the request's
   *  fingerprint, for loops; leave it out for calls whose requests always differ. `expected`: the tokens it is known to
   *  need (its input), held against the hour's budget until the function returned here is called, whether it worked or not. */
  begin(source: UsageSource, key?: string, expected = 0): () => void {
    const t = this.now(), lim = this.limits[source];
    const calls = (this.calls.get(source) || []).filter((c) => t - c.at < HOUR);
    const spent = (this.spent.get(source) || []).filter((s) => t - s.at < HOUR);
    this.calls.set(source, calls); this.spent.set(source, spent);
    const refuse = (why: UsageBlocked["why"], retryAt: number) => {
      const error = new UsageBlocked(source, why, retryAt);
      // Logged once per stretch, not for every refused call.
      if ((this.blocked.get(source) || 0) < t) this.log?.(`[usage] ${error.message}`);
      this.blocked.set(source, retryAt);
      throw error;
    };
    if (key) {
      const same = calls.filter((c) => c.key === key && t - c.at < REPEAT_MS);
      if (same.length >= lim.maxRepeats) refuse("repeat", same[0].at + REPEAT_MS);
    }
    const minute = calls.filter((c) => t - c.at < MINUTE);
    if (minute.length >= lim.perMinute) refuse("rate", minute[0].at + MINUTE);
    if (calls.length >= lim.perHour) refuse("rate", calls[0].at + HOUR);
    // A call that never came back stops counting after the hour, like everything else here.
    const running = new Set([...(this.inFlight.get(source) || [])].filter((r) => t - r.at < HOUR));
    this.inFlight.set(source, running);
    const reserved = [...running].reduce((n, r) => n + r.tokens, 0);
    let total = spent.reduce((n, s) => n + s.tokens, 0);
    if (total + reserved >= lim.tokensPerHour) {
      // Held back only by calls still running: they are done soon, and use less or more than expected.
      if (total < lim.tokensPerHour) refuse("tokens", t + MINUTE);
      // Free once enough of the hour's oldest spending has aged out.
      let i = 0;
      while (i < spent.length && total >= lim.tokensPerHour) total -= spent[i++].tokens;
      refuse("tokens", spent[Math.max(0, i - 1)].at + HOUR);
    }
    calls.push({ at: t, ...(key ? { key } : {}) });
    if (!(expected > 0)) return () => {};
    const held = { at: t, tokens: expected };
    running.add(held);
    return () => { this.inFlight.get(source)?.delete(held); };
  }
  /** After a call: what it used (as the provider counted it, or `estimate`d). */
  spend(source: UsageSource, tokens: number) {
    if (!(tokens > 0)) return;
    const list = this.spent.get(source) || [];
    list.push({ at: this.now(), tokens });
    this.spent.set(source, list);
  }
  /** Runs `call` under the guard: counted before, its tokens after (`count` reads them from the result, else estimated
   *  from `input` and the text it returned). */
  async run<T>(source: UsageSource, input: string, call: () => Promise<T>, { key, count }: { key?: string; count?: (result: T) => number | undefined } = {}): Promise<T> {
    const done = this.begin(source, key, estimate(input));
    try {
      const result = await call();
      this.spend(source, count?.(result) ?? estimate(input, typeof result === "string" ? result : ""));
      return result;
    } finally { done(); }
  }
  /** Calls and tokens of the last hour per source, for the log and the tests. */
  snapshot() {
    const t = this.now(), out: Partial<Record<UsageSource, { calls: number; tokens: number }>> = {};
    for (const source of Object.keys(this.limits) as UsageSource[]) {
      const calls = (this.calls.get(source) || []).filter((c) => t - c.at < HOUR).length;
      const tokens = (this.spent.get(source) || []).filter((s) => t - s.at < HOUR).reduce((n, s) => n + s.tokens, 0);
      if (calls || tokens) out[source] = { calls, tokens };
    }
    return out;
  }
}
