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
- `scripts/bench-usage.ts` runs scripted chats through the real guides and prompt code, with no model call, and prints what
  Clem sends with each message, before and after the change below (`--turns` for every message).

## What a message sends on a kept session (2026-12-24)
The ledger (546 of the person's own answers, 125 background calls, 21 October to 23 December, nearly all Gemini; the VPS's Telegram
answers are not in it) says where tokens go:

| Source | calls | fresh input | cached input | output |
|---|---|---|---|---|
| Own chats, first message of a session | 311 | 11,325,404 | 46,228,438 | 2,197,564 |
| Own chats, follow-ups on a kept session | 235 | 10,568,742 | 38,157,118 | 776,667 |
| Memory and other side jobs (estimated) | 81 | 205,227 | 0 | 1,002 |
| Condensing and folding | 21 | 137,743 | 15,053 | 118,416 |
| Briefings | 3 | 59,831 | 31,787 | 7,887 |
| Deadline reader | 6 | 42,962 | 0 | 10,902 |
| Sweeps | 4 | 26,922 | 0 | 11,119 |
| File names (estimated) | 10 | 5,900 | 0 | 74 |

The person's own chats are 98% of fresh input, so background work was left as it is. Since 14 December, 16 of 109 follow-ups
used no tool and read nothing from the cache: the chat had been idle and Gemini's cache had gone, so the whole session was read
again (1.93 M of those follow-ups' 5.17 M fresh tokens). Whatever Clem adds to a session is therefore paid for again and again.

Clem was adding too much: every guide, playbook, memory, title rule and note went as one text, sent again whole when any of it
changed. In a subject chat that was about 5k tokens on most messages, 4k of it the same GUC playbook. Now each is a named part
(`core/message-parts.ts`, `desktop/context-blocks.ts`) with its own fingerprint, and `desktop/turn-prompt.ts` sends a part once per
session and again only when it changes. Parts that apply but are not repeated are named in one line; a file or folder that is
gone is said to be gone, once. A new session's prompt is byte for byte what it was, and a compacted one gets everything again.

`scripts/bench-usage.ts`, characters / 4, before → after:

| Chat | messages | new input, whole chat | each later message | session at the end | read in all |
|---|---|---|---|---|---|
| Subject chat, studying | 12 | 64,605 → 23,697 (−63%) | 5,060 → 1,341 (−73%) | 70,605 → 29,697 (−58%) | 450,866 → 237,745 (−47%) |
| Subject chat, making files | 8 | 40,859 → 20,356 (−50%) | 3,548 → 619 (−83%) | 44,859 → 24,356 (−46%) | 239,855 → 151,492 (−37%) |
| General chat | 6 | 5,371 → 4,965 (−8%) | 275 → 194 (−29%) | 8,371 → 7,965 (−5%) | 34,798 → 34,221 (−2%) |
| Main thread | 8 | 26,487 → 22,580 (−15%) | 2,464 → 1,906 (−23%) | 30,487 → 26,580 (−13%) | 178,674 → 167,159 (−6%) |

This counts what Clem sends and a 500-token answer, not files the AI opens or its tool results, so a real chat saves a smaller
share; the ledger will show it. The number of calls does not change. No live model has been run on it: tests show a session
has been sent every line a new one would be, not that every model uses an earlier guide as well as a repeated one.

**The main thread's playbooks are whole** (2026-12-24). They shared a 7,200-character cap with the plan notes, so GUC's guide
lost more than half and whatever followed it (the plans, which subject a message is about, the open file) was dropped. Now
`buildContext` takes them as `guides`, never cut; only the notes keep the cap, and neither takes more of the conversation's room
than before. What the main thread's standing guide already says word for word (files and plans, the email box, watches, Telegram)
is not said again (`SkillContext.main`). The first GUC message of a session is ~1,700 tokens longer, later ones shorter:
the whole scripted chat went from 22,580 to 21,335.

Left alone, because the effect on answers is not shown to be neutral:
- **Gemini sessions after a break.** Starting a new, shorter session (or ending one below 180k) would avoid the largest re-reads,
  but loses the files and results the AI had read. Keeping the cache warm with calls would spend on chats nobody returns to.
- **The GUC playbook in every subject chat** (4k tokens, now once a session), and the size of any guide.
- **Memory, recall, sweeps, briefings, the deadline reader**: 2% of fresh input, and their benches are good as they are.
- **Telegram answered by the window** sends its whole prompt at each tool step; the VPS keeps one conversation.
