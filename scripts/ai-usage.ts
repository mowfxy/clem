// What Clem's AI calls weigh, in tokens (about four characters each), and what the usage guard (core/usage-guard.ts)
// lets a runaway loop spend in an hour. For the usage work's before/after numbers:
//   node --experimental-strip-types --import ./vendor/kinetra/scripts/_register.mjs scripts/ai-usage.ts
import { MAIN_THREAD_NOTE } from "../core/main-thread/guide.ts";
import { ownGuide, telegramGuide, telegramPrompt, type ThreadMessage } from "../core/telegram/thread.ts";
import { ORGANIZER_GUIDE } from "../core/proactivity/sweep.ts";
import { ROUTINE_SYSTEM } from "../core/proactivity/routines.ts";
import { foldPrompt } from "../core/main-thread/fold.ts";
import { systemPrompt } from "../desktop/prompt.ts";
import { extractionInstructions } from "../desktop/memory.ts";
import { LIMITS, UsageBlocked, UsageGuard, estimate, fingerprint, type UsageSource } from "../core/usage-guard.ts";

const t = (s: string) => estimate(s);
// A typical Telegram turn's context: 24 exchanges of ~250 characters, a short memory, four subjects with plans.
const now = Date.parse("2026-12-03T10:00:00Z");
const history: ThreadMessage[] = Array.from({ length: 48 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: (i % 2 ? "Done: I moved your Circuits revision to Thursday 6 pm." : "move my circuits revision to thursday evening please") + " ".repeat(200), at: now - (48 - i) * 600_000 }));
const spaces = ["Circuits", "Physics III", "Math 301", "Signals"].map((name, i) => ({ id: "s" + i, name, kind: "subject" as const, description: "CSEN 70" + i }));
const plans = spaces.map((s) => ({ id: "p" + s.id, spaceId: s.id, title: s.name + " plan", start: "2026-11-20", created: now, updated: now, rev: 1, tasks: Array.from({ length: 6 }, (_, k) => ({ id: s.id + k, title: "Read chapter " + (k + 1), due: "2026-12-0" + (4 + (k % 5)) })) }));
const tgPrompt = telegramPrompt({ spaces, plans: plans as any, memory: "Prefers short answers. Studies best in the evening.", history, now, text: "what's due this week?" });
const fold = foldPrompt({ level: "day", from: 0, to: 1, ids: [], texts: history.slice(0, 20).map((m) => m.content) });

const rows: [string, number, string][] = [
  ["Telegram step: guide (system, cached after the first step)", t(systemPrompt(telegramGuide())), "per step"],
  ["Telegram step: prompt (24 exchanges, Now card, plans, memory)", t(tgPrompt), "per step"],
  ["Briefing (Clem speaking by itself): guide", t(systemPrompt(ownGuide())), "per step"],
  ["Organizer sweep: guide", t(systemPrompt(ORGANIZER_GUIDE)), "per sweep"],
  ["Routine: guide", t(systemPrompt(ROUTINE_SYSTEM)), "per run"],
  ["Main thread in the app: guide (MAIN_THREAD_NOTE)", t(MAIN_THREAD_NOTE), "per message, cached"],
  ["Main-thread fold (day)", t(fold.map((m) => m.content).join("\n")), "per fold"],
  ["Memory extraction side job (before: also after every fold)", t(extractionInstructions) + 300, "per message"],
];
console.log("Per call (input tokens, ~4 chars each):");
for (const [what, n, when] of rows) console.log(`  ${String(n).padStart(6)}  ${what} — ${when}`);

// A loop that fires as fast as the model answers (one call every 5 s) for an hour, before and after the guard.
console.log("\nA runaway loop for one hour (a call every 5 s, each the same request), tokens spent:");
const perCall: Record<UsageSource, number> = { telegram: t(systemPrompt(telegramGuide())) + t(tgPrompt), briefing: t(systemPrompt(ownGuide())) + t(tgPrompt), sweep: t(systemPrompt(ORGANIZER_GUIDE)) + 1500, reader: 6000, side: t(extractionInstructions) + 300, naming: 900, condense: t(fold.map((m) => m.content).join("\n")), job: t(systemPrompt(ROUTINE_SYSTEM)) + 1000 };
for (const source of Object.keys(LIMITS) as UsageSource[]) {
  for (const same of [true, false]) {
    let clock = 0, ran = 0;
    const g = new UsageGuard(LIMITS, () => clock);
    for (let i = 0; i < 720; i++, clock += 5000) {
      try { g.begin(source, same ? fingerprint("loop") : fingerprint("loop", String(i))); g.spend(source, perCall[source]); ran++; } catch (e) { if (!(e instanceof UsageBlocked)) throw e; }
    }
    const before = 720 * perCall[source], after = ran * perCall[source];
    console.log(`  ${source.padEnd(9)} ${same ? "same request   " : "changing prompt"}  before ${String(before).padStart(9)}  after ${String(after).padStart(8)}  (${ran} of 720 calls, ${(before / Math.max(1, after)).toFixed(0)}× less)`);
  }
}
