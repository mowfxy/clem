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
