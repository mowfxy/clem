# AI usage: where tokens go, and the guard

Decided 2026-12-04 (ai-usage work): Clem's AI use must never explode, whatever loops or retries happen.

## Where Clem calls a model
| Path | How | Source (guard) |
|---|---|---|
| The person's chats and the app's main thread | `desktop/main.ts` `answerWith`, kept CLI sessions (`desktop/chat-sessions.ts`) | not guarded: the person's own message |
| Telegram in the window | `desktop/telegram-thread.ts` → `tgComplete` → `engineHost.complete` | `telegram` |
| Clem speaking by itself (briefings) | `ownTurn` → `tgComplete` (`source: "briefing"`) | `briefing` |
| Organizer sweeps | `desktop/engine/organizer.ts` → `host.complete` (`ORGANIZER_GUIDE`) | `sweep` |
| Variable plans' reviews (one for all plans due, at most 8 a day) | `Organizer.reviewPlans` → `host.complete` (`PLAN_REVIEW_GUIDE`) | `sweep` |
| GUC deadline reader | `desktop/engine/guc-sync.ts` → `host.complete` | `reader` |
| Routines | `ROUTINE_SYSTEM` → `host.complete` | `job` |
| Deadline reminders' wording | `REMINDER_SYSTEM` → `host.complete` | `reader` (anything not a sweep or routine) |
| Side jobs (memory notes, topic tidying, term rollover) | `quickAsk` (Haiku / the lightest model) | `side` |
| Naming the files the person drops in | `quickAsk` | `naming` (a folder at once is normal: 120 a minute) |
| Condensing a long chat | `desktop/chat-condense.ts` via `quickAsk` | `condense` |
| Main-thread folding | `src/main-thread/useFolding.ts` → chat request `fold-…` | `condense` |
| VPS worker (Telegram, briefings, sweeps, reader, scheduled tasks) | `worker/index.ts` → `guardedComplete` (`desktop/engine/vps/headless.ts`) | by its rules (`sourceOf`) |

## The guard (`core/usage-guard.ts`)
One per owner in the desktop app, one in the VPS worker, in memory. Before each call it checks, per source:
- **calls per minute and per hour**;
- **tokens per hour** (provider counts where known, else about four characters a token; cache reads count a tenth);
- **repeats**: the same request byte for byte more than a few times in 10 minutes is a loop.

**Telegram is the person's own messages**: only its loop guards apply (the same step repeated, or more than 120 steps in a minute, a redelivery storm); no hourly or token cap ever refuses it.

A held-back call throws `UsageBlocked` and fails like any failed answer: sweeps go on by rules, a briefing is kept for
later, Telegram says it couldn't answer, a fold waits for the next change. It is logged once per stretch
(`[usage] …`). The limits (`LIMITS`) leave room for real use (tested: a busy Telegram evening, a day of sweeps) and stop
a loop within minutes. The person's own chat messages are never refused.

Folds are no longer read for memory (they were: every fold also ran the memory-extraction side job on its prompt).

## Measuring
- `scripts/ai-usage.ts` prints each call's input size and what a runaway loop spends in an hour with and without the
  guard.
- The answer ledger (`answers.jsonl`, `scripts/answer-ledger.mjs`) now tags every entry with its `source` (absent: the
  person's own message) and records side jobs too, with estimated tokens.
