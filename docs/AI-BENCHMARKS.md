# Mind: what Clem says by itself, remembers and spends (2026-12-17)

`scripts/bench-mind.ts`: a made-up student in Clem's real code (engine in memory, GUC never reached) with a live model,
Codex CLI `gpt-5.6-luna` at low effort. 30 scenarios × 3 runs on unmodified main (6d64e36) and on this branch, no failed
calls in either. Only that one model was available, so nothing here speaks for Claude or other models.

| | Before | After |
| --- | --- | --- |
| Checks passed | 186/234 | 234/234 |
| Held-out checks passed | 71/93 | 93/93 |
| Tokens sent, all scenarios once | 409,116 | 239,186 (−42%) |
| of which Clem by itself | 213,335 | 71,534 (−66%) |
| of which memory | 195,780 | 167,651 (−14%) |
| Output tokens | 9,893 | 8,722 (−12%) |

What changed: a briefing has its own short guide (`ownGuide`) and no second copy of its drafts; a note whose reply left
out `"kind"` is no longer thrown away (`parseExtraction`); the memory guide is a third shorter; changes others made
("they moved me to T33") and going back to a language reach the memory AI; Telegram recalls older messages about the
question; a busy day is folded whole.

What did not improve or costs more:
- Telling real news was already right every time (33/33) and facts were never wrong (30/30): no gain there.
- `group-change` (+8%) and `style-change` (+5%) send more: the memory AI now sees the correction it never saw before.
- Telegram recall adds 43 tokens a message on average (0 when nothing matches, about 240 at most). A whole Telegram prompt
  is still smaller (9,412 → 8,924); a follow-up on the VPS's kept conversation sends only its context, so it grows by that.
- A shorter sweep guide was tried and dropped: it saved 46 tokens, and Clem announced a lecture recording or a workshop
  in 3 of 15 `noise-2` runs (0 of 15 with the old guide, before and after).
- Three runs a scenario: a rare slip can still hide.

`mixed`, `reminder`, `reminder-done`, `group-change`, `style-change` and `what-to-keep-2` were held out until their results
guided the second round; they count as dev since. `mixed-2`, `reminder-2`, `lab-change` and `what-to-keep-3` were written
then, before that round was measured. After the sweep guide was put back, proactivity was run again in full; the memory runs
(which never use it) are from just before.

"sent" is characters / 4 of what Clem sends: the fair number to compare. "input" is what the provider counted without the
CLI's own prompt; the CLI sometimes makes hidden extra requests, so it swings ("cached" still includes the CLI's part).

Rerun: `node --no-warnings --experimental-strip-types --import ./vendor/kinetra/scripts/_register.mjs scripts/bench-mind.ts --label x --runs 3 --jobs 3 --per-minute 45000`, then `--compare docs/ai-bench/mind-after.json docs/ai-bench/mind-x.json`.

| Scenario | Set | before: passed | calls | sent | input | cached | output | after: passed | calls | sent | input | cached | output |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| grade | dev | 9/9 | 3.0 | 11,792 | 11,707 | 4,992 | 262 | 9/9 | 3.0 | 5,455 | 5,253 | 7,765 | 257 |
| attendance | dev | 9/9 | 3.7 | 17,453 | 33,968 | 21,810 | 476 | 9/9 | 3.0 | 5,493 | 5,282 | 8,363 | 300 |
| room-by-mail | dev | 9/9 | 4.0 | 20,444 | 24,642 | 14,294 | 596 | 9/9 | 3.7 | 7,064 | 8,892 | 12,628 | 561 |
| noise | dev | 3/3 | 2.0 | 3,574 | 3,360 | 1,664 | 232 | 3/3 | 2.0 | 3,574 | 3,361 | 3,712 | 225 |
| deadline-moved | dev | 9/9 | 3.7 | 17,374 | 25,582 | 18,691 | 617 | 9/9 | 3.3 | 6,126 | 5,919 | 7,253 | 638 |
| already-known | dev | 3/3 | 2.0 | 3,477 | 3,294 | 2,048 | 172 | 3/3 | 2.0 | 3,477 | 3,294 | 4,992 | 153 |
| quiz-by-group | held | 9/9 | 3.7 | 17,533 | 30,120 | 14,622 | 550 | 9/9 | 3.0 | 5,532 | 5,397 | 6,613 | 401 |
| low-grade | held | 9/9 | 3.7 | 17,423 | 29,767 | 18,701 | 456 | 9/9 | 3.0 | 5,465 | 5,265 | 8,320 | 312 |
| class-cancelled | held | 9/9 | 4.0 | 20,384 | 32,742 | 25,593 | 656 | 9/9 | 3.0 | 5,527 | 5,288 | 5,931 | 352 |
| noise-2 | held | 3/3 | 2.0 | 3,576 | 3,381 | 3,072 | 284 | 3/3 | 2.0 | 3,576 | 3,382 | 4,736 | 254 |
| mixed | dev | 12/12 | 4.0 | 20,559 | 32,990 | 28,066 | 653 | 12/12 | 3.7 | 7,080 | 6,863 | 8,277 | 444 |
| reminder | dev | 8/9 | 1.7 | 13,975 | 26,600 | 18,533 | 339 | 9/9 | 1.0 | 2,005 | 2,015 | 2,261 | 145 |
| reminder-done | dev | 1/3 | 2.0 | 16,627 | 29,243 | 24,651 | 410 | 3/3 | 1.0 | 1,910 | 1,903 | 1,621 | 85 |
| mixed-2 | held | 12/12 | 3.3 | 14,739 | 31,418 | 22,425 | 535 | 12/12 | 3.7 | 6,988 | 6,767 | 10,325 | 506 |
| reminder-2 | held | 9/9 | 1.7 | 14,405 | 27,313 | 20,721 | 296 | 9/9 | 1.0 | 2,262 | 2,284 | 1,621 | 135 |
| old-facts | dev | 6/6 | 3.0 | 13,866 | 13,572 | 2,560 | 156 | 6/6 | 3.0 | 12,463 | 12,255 | 7,851 | 176 |
| correction | dev | 6/6 | 3.0 | 13,877 | 13,610 | 1,920 | 214 | 6/6 | 3.0 | 12,495 | 12,336 | 12,672 | 194 |
| old-detail | dev | 0/3 | 2.0 | 11,626 | 11,519 | 4,779 | 113 | 3/3 | 2.0 | 10,802 | 10,735 | 5,931 | 106 |
| never-said | dev | 3/3 | 2.0 | 11,510 | 11,385 | 4,779 | 51 | 3/3 | 2.0 | 10,621 | 10,540 | 3,200 | 84 |
| folded-day | dev | 6/6 | 3.0 | 7,582 | 7,297 | 1,280 | 247 | 6/6 | 3.0 | 7,062 | 6,816 | 5,120 | 355 |
| what-to-keep | dev | 15/21 | 7.0 | 15,190 | 13,955 | 5,760 | 480 | 21/21 | 7.0 | 11,373 | 10,464 | 11,520 | 503 |
| what-to-keep-2 | dev | 16/21 | 7.0 | 15,155 | 13,942 | 7,040 | 263 | 21/21 | 7.0 | 11,344 | 10,449 | 9,600 | 398 |
| group-change | dev | 0/6 | 2.0 | 11,647 | 11,546 | 640 | 197 | 6/6 | 3.0 | 12,547 | 12,372 | 8,491 | 203 |
| old-detail-2 | held | 0/3 | 3.0 | 12,716 | 12,577 | 11,179 | 310 | 3/3 | 3.0 | 11,964 | 11,886 | 8,491 | 267 |
| lab-change | held | 0/6 | 2.7 | 18,044 | 26,971 | 19,750 | 269 | 6/6 | 3.0 | 12,556 | 12,387 | 13,952 | 208 |
| what-to-keep-3 | held | 11/21 | 6.0 | 12,951 | 11,913 | 10,240 | 265 | 21/21 | 6.0 | 9,723 | 8,970 | 10,240 | 428 |
| nothing-lasting | held | 3/3 | 3.0 | 6,600 | 6,066 | 3,200 | 27 | 3/3 | 3.0 | 4,934 | 4,532 | 4,480 | 83 |
| style-change | dev | 0/3 | 2.3 | 14,929 | 28,384 | 15,365 | 264 | 3/3 | 3.3 | 15,684 | 28,862 | 25,065 | 370 |
| never-said-2 | held | 3/3 | 2.3 | 14,657 | 19,011 | 9,184 | 241 | 3/3 | 2.3 | 13,722 | 22,423 | 21,338 | 209 |
| busy-day | held | 3/6 | 4.0 | 15,432 | 14,281 | 1,280 | 263 | 6/6 | 4.0 | 10,361 | 9,750 | 8,192 | 369 |
| **All proactivity** | dev | 63/66 | 26.0 | 125,275 | 191,386 | 134,751 | 3,756 | 66/66 | 22.7 | 42,184 | 42,783 | 56,873 | 2,808 |
| **All proactivity** | held | 51/51 | 18.3 | 88,060 | 154,740 | 105,134 | 2,777 | 51/51 | 15.7 | 29,350 | 28,383 | 37,547 | 1,960 |
| **All memory** | dev | 52/75 | 31.3 | 115,381 | 125,209 | 44,123 | 1,985 | 75/75 | 33.3 | 104,391 | 114,829 | 89,449 | 2,389 |
| **All memory** | held | 20/42 | 21.0 | 80,399 | 90,818 | 54,832 | 1,375 | 42/42 | 21.3 | 63,260 | 69,949 | 66,693 | 1,564 |
| **Everything** |  | 186/234 | 96.7 | 409,116 | 562,153 | 338,840 | 9,893 | 234/234 | 93.0 | 239,186 | 255,944 | 250,562 | 8,722 |

| What is checked | before | after |
| --- | --- | --- |
| tells | 33/33 | 33/33 |
| once | 35/36 | 36/36 |
| facts | 30/30 | 30/30 |
| silent | 16/18 | 18/18 |
| recall | 15/27 | 27/27 |
| corrects | 3/12 | 12/12 |
| invents | 27/27 | 27/27 |
| folds | 3/6 | 6/6 |
| keeps | 24/45 | 45/45 |

| Call | before: calls | sent each | input each | output each | after: calls | sent each | input each | output each |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| sweep | 72 | 1,765 | 1,671 | 118 | 72 | 1,765 | 1,671 | 119 |
| briefing | 61 | 8,408 | 15,050 | 182 | 43 | 2,035 | 2,167 | 134 |
| memory | 111 | 2,173 | 1,998 | 45 | 120 | 1,627 | 1,497 | 63 |
| telegram | 31 | 9,495 | 12,170 | 101 | 29 | 9,231 | 11,587 | 80 |
| fold | 9 | 2,892 | 2,633 | 180 | 9 | 1,553 | 1,447 | 184 |
| app | 6 | 4,302 | 4,231 | 54 | 6 | 4,348 | 4,268 | 58 |

# AI accuracy pass (branch claude/ai-accuracy-b0bfda, 2026-12-05)

Offline bench on the same copied data (`docs/ai-bench/ai-accuracy.json`, 2 runs) vs `review-trial.json`: every
reliability and accuracy row is the same (0 duplicate actions, 0 failed turns, facts in the prompt 1, stale 0; scripted
cases 1/1/1/1 and the burst 10 of 10). Tokens a Telegram turn 1,616 → 1,649: 9 of the 33 are this branch (each grade-plan
part's average now goes with guc.planner's result, so the AI quotes it instead of averaging a best-of itself; measured by
rerunning with only that change taken out: 1,640); the other 24 came with main after review-trial. Timings moved within
noise on a busy machine. Fixed here (tests in grade-plan, main-thread-once, guc-ai-tools, planner-speed):
- A planner save in a turn (a what-if, a missed quiz, a setup) counted as a read: a later read in the same turn got the
  numbers from before the save, and a what-if set, cleared and set again was skipped as already done.
- The app's main thread got the GUC playbook only for some words: "can I still pass Math?", "how many absences",
  "my exam room and seat", "MATH 301 standing" and mail questions reached the AI without guc.planner/attendance/mail.
- A guess written "quiz #2" (or in a named part) failed with "has no full marks yet" though the item exists.
- With no plan, guc.planner told the AI to ask how the course is graded, against the guide (set it up from the outline).
- The planner box: the set/suppose shapes are in its note (no guc.help step), "the next quiz" when none is open is said
  plainly, and the planner's own averages and needs are quoted, never recomputed.

# AI benchmarks: main vs the four AI branches (2026-12-04)

Baseline: `main` at **f452b1a**. Branches as measured: mt-reliability **26bc734** (#174), mt-memory **ab59d60** (#175),
ai-speed **29144d3** (#176), ai-usage **079ec0a** (#177), and a **trial merge** of all four on f452b1a (local branch
`bench/combined-trial`, 8207b20; one conflict in `desktop/main.ts` resolved by keeping both sides). The trial merge
passes the 65 related tests (telegram-thread, main-thread-once, usage-guard, memory-*, grade-plan, telegram-speed,
answer-speed, vps-ask).

ai-review's own combined branch `review/trial` (**e60f788**, merge order 174 → 176 → 175 → 177, npm test 895/895) gives
the same numbers as the trial merge on every reliability, accuracy and usage row (scripted cases 1/1/1/1, burst 10 of 10,
0 duplicate reminders, 0 stale values, 3 memory side calls, 4,062 memory-pass tokens, 1,616 tokens a turn); its timings are
within noise. Result: `docs/ai-bench/review-trial.json`. It carries #177 at 46a115d; 079ec0a only adds a test.

## What got better, in one table (trial merge vs main)

| | main | all four merged | change |
|---|---|---|---|
| Duplicate side effects, 4 scripted failure cases (wanted 4 runs) | 10 runs | 4 runs | **6 extra → 0** |
| Duplicate reminders in a 20-message Telegram session | 1 extra | 0 | **1 → 0** |
| Stale value in the prompt after a fact changed (2 cases) | 1 of 2 | 0 of 2 | **fixed** |
| Memory extraction side calls, 20-message session | 11 | 3 | **3.7× fewer** |
| Memory-pass tokens, 20-message session | 13,105 | 4,062 | **3.2× fewer** |
| Memory text sent per turn | 117 chars | 111 chars | 1.05× less |
| Prompt tokens per Telegram turn / per 20 messages | 1,616 / 32,310 | 1,616 / 32,316 | unchanged |
| Runaway loop, same request, 1 hour (ai-usage's script) | 0.6–8.0 M tokens | 16k–200k | **40–60× less** |
| Grade-planner box: model steps per question | 2 | 1 | **2× fewer** |
| Grade-planner box: first words on screen (fixture) | only when the reply ends | 653 ms median, 700 ms worst | streamed now |
| Grade-planner box: follow-ups on the kept CLI session (10-message burst) | 0 of 9 (cold start each time) | 9 of 9 | no cold starts |
| Grade-planner box: model steps per write ("what if…", "I got 7/10…") | 3 | 2 | 1.5× fewer |
| Local speed on the Telegram/VPS path (prep, tools, reply) | | | unchanged (within noise) |

## What did not improve, or got worse (honest list)
- **ai-usage, older head 0be3f88: regression, now fixed.** A burst of 10 Telegram messages × 6 tool steps inside a
  minute got only **4 of 10** answers (the rest "I couldn't answer that just now"). Head 079ec0a answers **10 of 10**.
- **Loops whose prompt changes each time are not capped for Telegram or for naming: not capped by design
  (person-initiated).** ai-usage's own script on the trial merge gives telegram 7.98 M → 7.98 M tokens/hour and naming
  0.65 M → 0.65 M (both 1×). Both run only when the person acts (a Telegram message, files dropped in), and an hourly
  cap low enough to stop such a loop would also refuse a heavy real hour (120 messages × 6 steps = 720 steps). Same-prompt
  loops are still capped (repeat guard, 40× less), redelivery storms hit the 120-steps-a-minute ceiling, and
  `runKinetraTurn` bounds the steps inside one turn. The other sources are capped 4–36× for changing prompts.
- **Normal turns use the same tokens as before.** None of the four branches changes what a normal Telegram/VPS turn
  sends (1,616 tokens a turn; mt-reliability adds 6 characters per 20 messages). The large token wins are in side calls
  and loops, not in everyday replies.
- **Speed on the Telegram/VPS path didn't change.** Running main twice drifts up to 9%. Branch differences of 1.0–1.3× on
  millisecond timings (p95 of 20–35 ms) are noise, so none is credited.
- **mt-memory: memory text per turn shrinks only 1.05× here.** This session holds few facts. mt-memory's own bench (45
  turns, many facts) measures 1,444 → 1,208 chars (1.2×) at ab59d60 (identity topics are sent whole again, at ai-review's request); see `scripts/verify/memory-bench.ts` on #175.

## Not measured (and why)
- **Live model runs** (tool choice, right answers, repeated replies, recall and false recall as the model sees them,
  real tokens with cache reads, time to first token). The harness supports them (`--live`), but this PC's `claude` CLI
  isn't signed in. Clem's own CLI sign-ins are never used, and the desktop app's sign-in can't be borrowed. A live
  attempt was discarded because every call said "Not logged in"; the harness now refuses to run live in that state.
- **The window's main thread** (`src/App.tsx` mainRequest/buildContext, hand-off dedupe, the planner box itself) runs in
  the renderer, which this harness doesn't drive. ai-speed's planner-box numbers come from its fixture
  (`scripts/verify/grade-planner.mjs`, scripted model, 350 ms engine latency). My run at 29144d3 (quiet machine): click → request to the AI 435 / 468 ms, click → first words 653 / 700 ms (median / worst). ai-speed's runs: 429/472 and 646/705 quiet, 588/672 and 811/890 under load from other sessions. The same fixture on main can't show first
  words before the reply ends, so there is no baseline milliseconds figure and no multiplier for it.
- A daily reminder ringing every day after the repeat guard (ai-review's concern on #174), and background spend per idle
  hour beyond ai-usage's simulated loops.

## How it's measured
`scripts/bench-ai.ts` drives the main thread exactly as the VPS worker answers Telegram (`WorkerAgent.converse` →
`telegramTurn`: the real guide, prompt, kept model conversation, Kinetra tool loop, the usage guard where a branch has
one, and the engine's tools). It runs on a **copy** of the person's real engine database and `workspace.json`: GUC is
never contacted (every request fails, sync is off), the installed app is never touched, and the clock is fixed at 30
minutes after the copy's last sync. Only numbers are committed (`docs/ai-bench/*.json`), never what was said.

Scenarios (`scripts/bench-ai/scenarios.ts`, identical for every branch):
- **Grade planner, 10 quick messages on Circuits:** set up the plan; what's needed for an A, then a B+; a what-if;
  "I won't make quiz 3"; the max still reachable; DSA standing; attendance; "thanks"; the A question again.
- **A day on Telegram, 10 messages:** today; what's due; a reminder, then the same reminder again; "remember I'm in T14";
  exam room and seat; announcements with the tool failing once; two study questions (declined on Telegram).
- **Changing facts, 4 messages:** target GPA 3.3 → 3.5 (the memory pass says what it replaces) and DSA midterm Dec 20 →
  Dec 27 (it doesn't).
- **After a worker restart plus 26 filler exchanges:** tutorial group, missed quiz, GPA, midterm, plus two questions
  about things never said (false recall).
- **Scripted failure cases** (mt-reliability, ai-review): a turn retried after a reminder ran; the same action twice in
  one reply and again later; the same reminder with different case and punctuation; an event-news post repeating one
  sent an hour earlier, twice in one answer; 10 Telegram messages × 6 tool steps in one minute.

Offline mode scripts the model (tool requests, then a canned answer; the memory pass returns what a correct
extraction would). So Clem's own code is measured exactly: token counts don't vary between runs, and timings carry the
spread shown (±, over 5 runs).

### Scripted failure cases
| Case | wanted | main | mt-reliability | mt-memory | ai-speed | ai-usage | merged |
|---|---|---|---|---|---|---|---|
| Turn retried after a reminder ran: reminders | 1 | 2 | 1 | 2 | 2 | 2 | 1 |
| Same clem.remind twice in a reply + once later: reminders | 1 | 3 | 1 | 3 | 3 | 3 | 1 |
| Same reminder, case/punctuation differ: reminders | 1 | 2 | 1 | 2 | 2 | 2 | 1 |
| Event-news post already sent + dupe in answer: posts | 1 | 3 | 1 | 3 | 3 | 3 | 1 |
| 10 Telegram msgs × 6 steps in a minute: answered | 10 | 10 | 10 | 10 | 10 | 10 (0be3f88: 4) | 10 |

### Every offline number (mean ± sd over 5 runs)
| Metric | main | mt-reliability | vs main | mt-memory | vs main | ai-speed | vs main | ai-usage | vs main | combined | vs main |
|---|---|---|---|---|---|---|---|---|---|---|---|
| reliability · dupActions | 1.00 | 0.00 | 1 → 0 | 1.00 | same | 1.00 | same | 1.00 | same | 0.00 | 1 → 0 |
| reliability · failedTurns | 0.00 | 0.00 | same | 0.00 | same | 0.00 | same | 0.00 | same | 0.00 | same |
| accuracy · factInPrompt | 1.00 | 1.00 | same | 1.00 | same | 1.00 | same | 1.00 | same | 1.00 | same |
| accuracy · staleInPrompt | 0.50 | 0.50 | same | 0.00 | 0.5 → 0 | 0.50 | same | 0.50 | same | 0.00 | 0.5 → 0 |
| usage · tokensPerTurn | 1616 | 1616 | same | 1616 | same | 1616 | same | 1616 | same | 1616 | same |
| usage · freshTokensPerTurn | 1616 | 1616 | same | 1616 | same | 1616 | same | 1616 | same | 1616 | same |
| usage · session20 | 32310 | 32316 | same | 32310 | same | 32310 | same | 32310 | same | 32316 | same |
| usage · stepsPerTurn | 1.75 | 1.75 | same | 1.75 | same | 1.75 | same | 1.75 | same | 1.75 | same |
| usage · continuedShare | 0.94 | 0.94 | same | 0.94 | same | 0.94 | same | 0.94 | same | 0.94 | same |
| usage · memoryPassTokens | 13105 | 13105 | same | 4062 | 3.23× better | 13105 | same | 13105 | same | 4062 | 3.23× better |
| usage · memoryPassCalls | 11.00 | 11.00 | same | 3.00 | 3.67× better | 11.00 | same | 11.00 | same | 3.00 | 3.67× better |
| usage · memoryCharsPerTurn | 117 | 117 | same | 111 | 1.05× better | 117 | same | 117 | same | 111 | 1.05× better |
| speed · prepMsP50 | 1.00 | 1.00 | same | 1.00 | same | 1.00 | same | 1.00 | same | 1.00 | same |
| speed · prepMsP95 | 18.80 ±3.27 | 19.20 ±3.56 | 1.02× worse | 19.20 ±4.21 | 1.02× worse | 14.60 ±2.61 | 1.29× better | 11.60 ±1.82 | 1.62× better | 13.60 ±2.41 | 1.38× better |
| speed · toolMsP50 | 8.80 ±1.30 | 10.20 ±1.92 | 1.16× worse | 9.40 ±1.14 | 1.07× worse | 8.40 ±1.14 | 1.05× better | 8.20 ±0.84 | 1.07× better | 8.20 ±1.30 | 1.07× better |
| speed · replyMsP50 | 3.60 ±1.95 | 3.60 ±1.14 | same | 3.40 ±1.67 | 1.06× better | 3.60 ±0.89 | same | 3.00 ±1.22 | 1.20× better | 3.40 ±1.67 | 1.06× better |
| speed · replyMsP95 | 27.40 ±6.02 | 35.60 ±6.77 | 1.30× worse | 31.60 ±1.95 | 1.15× worse | 27.00 ±2.74 | 1.01× better | 24.60 ±3.51 | 1.11× better | 27.00 ±4.69 | 1.01× better |
| speed · gradeBurstMs | 201 ±48.46 | 238 ±36.13 | 1.19× worse | 210 ±25.61 | 1.05× worse | 191 ±33.28 | 1.05× better | 178 ±38.25 | 1.12× better | 194 ±34.83 | 1.04× better |

## Rerun
1. Copy the engine folder (`OneDrive\Documentos\Clem\Accounts\<owner>\engine`, delete `postmaster.pid`) and
   `workspace.json` into one folder.
2. Run `node --experimental-strip-types --import ./vendor/kinetra/scripts/_register.mjs scripts/bench-ai.ts --data <folder> --label <name> --repeats 5`.
   Add `--live` once `claude auth login` is done on this PC (uses this PC's own Claude plan).
3. Compare: `node --experimental-strip-types scripts/bench-ai.ts --compare docs/ai-bench/main.json docs/ai-bench/<name>.json`.
   The scripted cases alone: `scripts/bench-ai/cases.ts <folder>`.

A branch that changes an entry point the harness calls updates `scripts/bench-ai/adapter.ts` only. The scenario file
stays as it is, so runs compare.

## Figures
`scripts/bench-figures/run.ts` measures how well Clem catches and corrects figure mistakes, with no AI calls. A scripted
AI makes the mistakes in `cases.ts` through the real tool loop, once drawing the figure first and once writing it straight
into the answer, and corrects only what Clem tells it about. A browser that shares no code with Clem's own checks then
judges the figure the person would see. `stress.ts` holds hard figures for Clem's own renderers.

| | before | checked | and looked at |
|---|---|---|---|
| cases where the AI was told of the mistake (of 50) | 8 | 30 | 34 |
| cases where a faulty figure reached the person (of 50) | 42 | 4 | 0 |
| extra steps spent on corrections | 15 | 44 | 54 |
| tokens written by the AI (about) | 11025 | 8289 | 7820 |
| text tokens sent to the AI (about) | 13912 | 22134 | 26351 |
| pictures sent to the AI | 0 | 49 | 67 |
| hard figures drawn with a fault (of 36) | 16 | 0 | 0 |

"Looked at": a figure the AI placed by hand (a composition, an illustration, a 2D scene, a circuit with a layout) and
wrote straight into the answer goes back once with its picture and map, because a part in the wrong place breaks no rule.
Templates, plots and figures already seen do not. A figure that was right costs one step in which the AI writes one
word (KEEP), about 220 to 450 tokens of text and one picture (at most 720 pixels a side); the answer is not written
twice, which is why fewer tokens are written than before. The circuit cases assume an AI that notices a
difference once the source, the drawing and the list of drawn parts are in front of it; only a live check can show how
often a real one does.

Run `node --experimental-strip-types --import ./vendor/kinetra/scripts/_register.mjs scripts/bench-figures/run.ts`. For
the numbers before a change, add `--root <a checkout of the old commit>` with `node_modules` linked and
`scripts/build-kinetra.mjs` run there. `scripts/verify/figure-control.mjs` takes pictures of the same figures in the chat.
