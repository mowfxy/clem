# The evaluation every AI change must pass

`scripts/overhaul-eval` replays moments in front of today's code and a later branch's code, asks the live model several
times, and says in plain numbers whether anything is newly missed or newly false.

## What is in it

- **Made-up cases** (committed, `cases/*.ts`) and **the 30 scenarios of `scripts/bench-mind`**, imported, not copied.
- **Real cases**: moments of the owner's own history, rebuilt as the engine would have seen them (clock, plans, classes,
  chat, what had been told). They live only in the private folder and are given with `--cases <file.json>`. Never commit
  that file, a run's folder, `--texts` output, or a real case's name together with what it is about.

Groups: news (grades, posts, mail, attendance, moved classes and deadlines, duplicates, other groups' rows, mutes, quiet
hours, things known or done, Arabic), reminders and watches, briefings, the deadline reader, main-thread and Telegram
answers with their tools, folding, and memory (what is kept and not kept, corrections, recall when reworded or weeks old,
nothing irrelevant or outdated, nothing invented, forgetting, the same facts in the app, a subject's chat, Telegram and
the VPS).

Each label carries its evidence and a confidence. `low` cases are run and shown apart, never counted. `known` marks what
today's code gets wrong: those checks fail in the baseline, so a fix shows as better.

**Held out:** about a third of the cases have `set: "held"`. Nobody tunes a prompt against them or reads their answers.
`report --misses` gives their failures by number only. Use `--set dev` while working and the whole set for the gate.

## Commands

    E="node --experimental-strip-types --import ./vendor/kinetra/scripts/_register.mjs scripts/overhaul-eval/main.ts"

    $E run --out <dir> --cases <real.json> --runs 5 --jobs 4 --per-minute 120000     # live; the same line resumes
    $E run --out <dir> --cases <real.json> --tree <other worktree>                   # the same cases, another branch
    $E report <dir> --cases <real.json> --misses
    $E compare <before dir> <after dir> --cases <real.json>                          # the gate
    $E offline --out a.json --cases <real.json> [--tree <path>]                      # no model
    $E same a.json b.json

`run` exits 4 when the plan's usage limit is reached: nothing more is sent, and the same command goes on later. "Too many
requests" pauses every call and slows the pace. A call that fails is kept as failed and is never a pass; the next `run`
does it again. A folder belongs to one version of the app's code, one model and one level.

A source tree needs its tool guide built once (`node scripts/build-kinetra.mjs` there; git-ignored). `run` says so if it is
missing.

## A change that should change nothing

`offline` answers each request with a fixed reply and keeps a hash of every request. `same` on two trees must print
IDENTICAL (exit 0): then the model receives the same bytes and no live run is needed. The clock, ids and random numbers
are fixed, so the same tree always gives the same file. Only what these cases send is proven.

## The gate

`compare` looks at each check of each case, by its pass rate over the runs.

| Verdict | When | Exit |
| --- | --- | --- |
| FAIL | a check passes less often and chance explains it less than 1 time in 20 (Fisher's exact test), or quality falls by more than the baseline moves against itself | 1 |
| CANNOT TELL | a check passes less often, but there are fewer than 15 runs on either side; or baseline cases were not run | 3 |
| PASS | neither | 0 |

With 5 runs a side only a large drop is certain: 5 of 5 to 1 of 5, or 4 of 5 to none; 5 of 5 to 2 of 5 is not.
For the checks listed under CANNOT TELL, run those cases to 15 on **both** sides
(`--only <ids> --runs 15`) and compare again. With 15 or more, a drop under 20 points that the test does not call certain
counts as chance.

Among several hundred checks one can look "certain" by luck. `compare` says how often that happens when nothing changed
(worked out from how unsteady each check is in the baseline). A FAIL stands until its cases have been run again, on both
trees, into two new folders, and those compare clean: never by argument, and never by adding runs to the same folders
until the drop disappears. Read the answers before calling a fix done.

Quality is the mean over cases of the share of checks passed. A missed message also fails its facts, so missing something
never makes the average look better.

## Time and tokens

Every call keeps its tokens, its whole time (`ms`) and `first`, the moment the finished answer appears. The CLI's JSON
output gives answers whole, so **time to the first word is not measured here**; it needs the app's streaming path. Times
include starting the CLI and exclude waiting for the pace. Compare times only between runs with the same `--jobs`, on a
quiet PC.

## Limits

- The model is Codex CLI (gpt-5.6-luna, low, no saved session, read-only). The owner uses Gemini through Antigravity. This
  shows what a change does to the input and to one model's judgement; it does not prove the same for Gemini.
- The app window builds part of its request inside `src/App.tsx`, which cannot be run without a window. For typed messages
  the evaluation uses the same shared parts (features list, main-thread guide, playbooks, Now card, recall, memory,
  tools), not the opening paragraph or the reaction rules. A change inside `App.tsx` needs its own check.
- The engine has no portal behind it: GUC tools answer from the case's rows, and files cannot be opened.
- A real case holds what the copied tables show. Earlier versions of a plan that was changed later are not known. What
  Clem had learned about the owner is in the app's locked store and was not read; memory cases use notes and chats.
- Scoring is by patterns. A right answer in unforeseen words can fail: read a new failure before believing it, and correct
  the pattern (`expect` can change without new runs).

## The baseline (2026-12-25)

App code of `80671d0`, codex-cli 0.152.0, 5 runs of each of 245 cases, 2,239 calls, none failed. 239 cases count, 6 have
uncertain labels.

| | Cases | Quality | Lowest to highest run |
| --- | --- | --- | --- |
| Everything counted | 239 | 85.0% | 84.5% to 86.4% |
| Real | 123 | 78.5% | 78.1% to 81.4% |
| Made-up | 86 | 89.1% | 88.2% to 89.7% |
| Scenarios of `bench-mind` | 30 | 99.6% | 97.8% to 100% |

Over what Clem says by itself, adds or keeps: precision 76.3%, recall 85.4%. Against itself, in halves, quality moves up to
1.0 point and about 50 checks look lower. One pass is 448 calls, about 5.0 million input tokens (2.7 million cached) and
53,000 output tokens. A call takes 6.2 s in the middle and 8.7 s at the 90th percentile, with 4 to 6 jobs and other work
on the PC.

A baseline of 5 runs is enough to catch a large drop, not a small one: counting only the checks that are not held out, a
comparison with 5 new runs shows a certain drop about 38 times in 100 with nothing changed. Expect to confirm.

`scripts/overhaul-eval/baseline.json` holds all the numbers, without text, names or ids.
