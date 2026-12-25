# Overhaul benchmarks

`scripts/overhaul-bench/` measures Clem before and after the overhaul. The same files run on any checkout, given as `--tree <path>`, and change nothing in the app: no app file is edited and no test hook is needed. Each benchmark writes one JSON file to `--out` with the machine, Windows, Node and Electron versions, the commit, the command, every raw sample, and mean, p50, p95 and standard deviation.

## Rules it keeps

- It never starts, stops or reads the installed Clem or its profile. The app runs as Electron from `node_modules`, in a new profile and home folder that are deleted afterwards.
- All the workspace data is made up (`lib/workspace.mjs`), at the size of a heavy real workspace: 15 chats, a 400-message main thread, about 850 KB.
- The app and the VPS worker can reach only 127.0.0.1. Anything else is refused and counted (`lib/guard.cjs`).
- No AI is asked anything. The CLIs are replaced by stand-ins of ours (`lib/fake-agy.mjs`, `lib/fake-codex.mjs`). Google's, OpenAI's and other vendors' programs are never started, changed or read.
- The private engine copy and the ledger are read only from `--private`. Their results belong in the private folder too, never in this repository.

## Running a baseline

Close other programs and leave the PC alone, plugged in, with the display on. Use absolute paths. Run the commands one after another: they share ports 47811 to 47814 and would disturb each other's numbers.

```sh
T=<checkout>  P=<private folder>  O=<private folder>/bench/<name>
cd <this repository>/scripts/overhaul-bench
node build.mjs    --tree $T --out $O --official
node app.mjs      --tree $T --out $O --official --runs 3 --minutes 5 --settle 90
node renderer.mjs --tree $T --out $O --official --runs 5 --idle 60
node reply.mjs    --tree $T --out $O --official --runs 10 --path desktop
node reply.mjs    --tree $T --out $O --official --runs 10 --path telegram --label telegram
node engine.mjs   --tree $T --out $O --official --private $P --runs 10 --idle 0
node engine.mjs   --tree $T --out $O --official --private $P --runs 0 --idle 60 --idle-runs 2 --label idle
node account.mjs  --tree $T --out $O --official --runs 5 --hours none
node account.mjs  --tree $T --out $O --official --runs 0 --minutes 60 --label hours
node ai.mjs       --tree $T --out $O --official --private $P
node size.mjs     --tree $T --out $O --official
```

`--official` only marks the JSON, so trials cannot be taken for a baseline. `--label x` adds `-x` to the file name. `--background` keeps the app's window off the screen and never takes the focus, for trials beside other work; do not mix runs with and without it.

`build.mjs` must run first for `app`, `renderer`, `reply` and `account`. It builds the tree with its sign-in and account addresses pointed at stand-ins on this PC, so **its output must never be shipped**: build again for a release.

For a quick look at one thing: `app.mjs --runs 1 --states none` (only the scripted use), `--states home --no-use --minutes 1` (one idle state), `reply.mjs --runs 1 --path telegram`, `account.mjs --hours none`, `size.mjs --coverage none`.

## What each one measures

**1. `app.mjs`: the desktop app.** Time from starting the program to a usable home screen, for a new profile and for a later start. Then, per process (main, renderer, GPU, utility), CPU, private memory and context switches: idle on the home screen, on the main thread, minimised and hidden, and while a script opens chats, scrolls, types and streams an answer (average and busiest slice). IPC calls, page requests, network requests, messages to the window and programs started are counted per minute by name. CPU is in percent of **one** logical processor. `total` leaves out the stand-in CLIs. A run whose window was minimised or hidden from outside stops with an error instead of counting.

**2. `renderer.mjs`: the window's own work.** React commits and component renders, long tasks (over 50 ms), script, style and layout time, idle and in the same use. React reports to a counting hook (`lib/render-hook.js`), and Chromium's debugger is attached, so CPU here does not compare with benchmark 1.

**3. `engine.mjs`: the engine** on a copy of a real engine database, copied again for every run. Opening, the main queries (25 each), the organizer's tick and a sweep with nothing new, and statements in an idle stretch with the background jobs on, scaled to an hour. Requests to GUC fail inside the benchmark. A model request is counted and answered "nothing to do". A sync with no change is measured on made-up GUC pages by the tree's own `scripts/bench-guc-engine.ts`.

**4. `account.mjs`: the account worker** in Cloudflare's local runtime with a local D1 holding 300 made-up accounts, so a query without an index shows in its rows read. Per route: statements, rows read and written. Then what one idle laptop (home screen open, Telegram paired) and one VPS worker ask for in an hour.

**5. `ai.mjs`: AI usage**, from the ledger and the `[clem timing]` log lines: calls, failures, fresh, cached and output tokens, cache hit rate and times, per day, source and model. It also runs the tree's `bench-usage.ts` and `ai-usage.ts` twice, to show they give the same counts, and `bench-ai.ts` offline. Cost is worked out only with `--prices <file>`, which must name its source, and is an estimate: the plans Clem uses are not billed per token.

**6. `size.mjs`: size and code.** Bundles, chunks, installer (from `public/desktop-release.json`), lines by area, largest files, tests and coverage. Duplicated code comes from the file's own detector: at least 60 equal tokens in a row, comments and spacing left out. Coverage is Node's own and covers only files that some test loads.

**7. `reply.mjs`: how long a reply takes.** The stand-in agent always waits the same: 3000 ms to start, 1000 ms to open a session, 100 ms per setting, 1000 ms to the first word, 800 ms to the first word after a tool. Whatever is left is time Clem adds, reported as `clem.*`.

| Stage | From | To |
| --- | --- | --- |
| 1 | Send pressed (Enter reaches the page) | request sent to the agent |
| 1a | of it, the agent starting or opening its session | |
| 1b | Send pressed | the main process has the message |
| 1c | the main process has the message | context and prompt ready |
| 1d | prompt ready | request sent |
| 2 | request sent | first model text (tool steps included) |
| 2b | tool called | Clem's result given back |
| 3 | first model text | first text painted |
| 4 | last model text | final text painted |

Cases: `cold` (the first message, the moment the window accepts one), a subject chat and the main thread with a new session, a kept session, and a kept session with one tool call. `telegram.*` goes from Telegram's webhook through the account worker and the VPS worker to the message sent back. Its stages 3 and 4 are one, since Telegram gets the whole answer at once. The real answers' times, by model, kind of session and tool calls, are in `ai.json` under `latency` and `timing`.

## Limits

- **Wakeups:** Electron always reports 0 on Windows, so context switches per second are used instead. They come from the same Windows call as CPU time (`NtQuerySystemInformation`, `lib/sampler.ps1`).
- **Energy:** not measured. It needs an administrator trace or a power meter.
- **Clocks:** the stages of a reply compare the clocks of several processes, which were up to about 10 ms apart in trials. A stage of a few milliseconds, or slightly below zero, means "none".
- **Cloudflare's billed CPU:** not measured. `localRuntimeCpuMs` is the whole local runtime with its D1 stand-in, about 5 to 8 ms a request, and only compares two runs here. The runtime's profiler did not give usable numbers for work this short. Rows are what local D1 reports.
- **The real VPS:** not measured. The worker runs on this PC on PGlite, not PostgreSQL in Docker, without network distance or the server's speed.
- **Live AI speed, and a sync on real GUC pages:** never run. The first is visible only in the ledger, the second only on made-up pages.
- **The CLIs' own CPU and memory:** not measured, as they are not started.
- **Google Drive:** shown as not connected, so its background work is not in the numbers.
- **The engine's idle hour** includes failed GUC attempts, because the saved account counts as signed in. Its jobs run every 10 minutes at most, so a stretch under 20 minutes misses some.
- **A busy PC:** CPU and long tasks rise with other work (opening chats took 78% of one processor on a quiet PC and 124% beside a 23% load). Compare runs only when `machine.loadPercentBefore` and `restOfMachinePercent` are low and alike, and only on the same PC.
- **Tests in a worktree:** two tests need `node_modules` in the checkout itself and fail in a worktree without one: "the worker bundle builds…" and "electron-updater still checks downloads…".
