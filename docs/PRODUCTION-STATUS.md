# Production status

## Current release: Clem 0.4.5 for Windows

Update this section in the same pull request as each release (see [MAINTAINING.md](MAINTAINING.md#release-the-windows-installer)). It describes the version in `package.json` and `public/desktop-release.json`; anything older belongs in the history below.

| | |
|---|---|
| Version | **0.4.5**, released 30 December 2026 (commit `20c4a6b`) |
| Channel | Preview. Download at `/download/windows`, release files at [mowfxy/clem-releases](https://github.com/mowfxy/clem-releases/releases) |
| Installer | `Clem-Setup-0.4.5.exe`, 257.1 MB, SHA-256 `dd5438042119c517f35845771afd7c9a2a2dea3e0d6c4b930ec2efec3af175cc` |
| Signing | Clem signs the update feed. The installer has no Windows publisher signature and SmartScreen may warn. |
| Updates | Installed copies update themselves from the release's `latest.yml` (version, SHA-512 and Clem's own signature checked before installing) |

**Changes in 0.4.5**

- 3D graphs are drawn as solid surfaces coloured by height, with a floor grid, rounded axis numbers and hidden parts hidden, in the live view and in PDFs alike.
- Flat graphs and level curves have clearer lines, and a level curve that crosses itself no longer prints as broken dashes.
- Surfaces that run to infinity are cut cleanly at the edge instead of drawing spikes.
- The geometry comes from Kinetra's new graph module (mowfxy/kinetra `5672aa6`), used by both the live view and the still drawings.

**Release checks**

[mowfxy/clem PR 278](https://github.com/mowfxy/clem/pull/278) passed the Linux and Windows checks. All 1,366 unit tests passed locally, a real PDF and the live view (dark theme) were looked at, and the packaged app started in the smoke test. Of 649 desktop tests, one failed locally because Windows would not delete its temporary folder; it passed in CI. The JavaScript budget went from 1,977 to 1,983 KB in total. Not yet seen: the new graphs in an installed copy, drawn by a live AI.

**Account Worker:** deployed 25 December 2026 with 0.4.0 (`npm run db:admin` run first, for two indexes). All its secrets are set, `FILE_GATE_SECRET` included. `ENGINE_TOKEN_IDLE_DAYS`, `ENGINE_TOKEN_SCOPE` and `PROVIDER_FRESH_MINUTES` are off, and `cloudflare/cleanup-indexes.sql` has not been run.

**Checked on every change (CI, `.github/workflows/checks.yml`):** unit and integration tests, Electron main-process tests, desktop and server typechecks, the website build and the JavaScript budget (`scripts/check-performance-budget.mjs`), on Linux. Also the Windows app, packaged as a release packages it and started from `Clem.exe`, with the desktop bridge checked (`npm run desktop:smoke`).

**Not checked automatically:** the signed-in flows with real accounts (AI providers, Google, GUC, Telegram), the NSIS installer and uninstaller themselves, and updating from one release to the next on a real PC (`node scripts/verify/update-flow.mjs` covers the update check against a local feed).

## History

### 28 December 2026, version 0.4.4

- GUC works the cumulative GPA out again the night after a final grade. Until it does, Clem gives the GPA with that grade counted and says GUC's follows, reading the transcript every half hour.
- Refresh and Sync now always read this study year's transcript page, never end on what a background pulse was reading, and say when GUC wouldn't show the transcript.
- The upgraded Kinetra (mowfxy/kinetra `9590636`): 128 new drawing parts, transistors, op-amps and more in circuits, one text module for formulas, and every subject offered to the AI. Clem sees each figure it draws, corrects single parts, sends back faulty ones and compares copied circuits with their picture (PRs 274 and 275).

[mowfxy/clem PR 276](https://github.com/mowfxy/clem/pull/276) passed the Linux and Windows checks. All unit and desktop tests passed locally, the figure and grade planner browser checks passed, and the packaged app started in the smoke test. The GPA fix was checked with a stand-in portal; the worked-out GPA was checked against a real transcript before and after a new grade. Not yet seen: the refresh on the live portal, and a live AI copying a photographed circuit.

### 27 December 2026, version 0.4.3

- A drafted email can be a real reply in the same conversation (Exchange's `ReplyToItem`), with files. The card says "Reply to …" or "New email" before Send.
- A slow, queued or half-loaded transcript no longer holds back mail, marks or course pages, drops a known grade, or brings a viewed grade back as new.
- A teacher's short and long names are joined in more cases (an address that respells or joins names, one not read yet, a similar name teaching other groups).
- A subject's CMS tab is called GUC and shows only on a subject linked to a course; linking is done on the course's page in the hub.
- A finished task leaves Home's Today's plan after five seconds.

[mowfxy/clem PR 272](https://github.com/mowfxy/clem/pull/272) passed the Linux and Windows checks. All unit and desktop tests passed locally, the browser checks for the changed screens passed in both themes, and the packaged app started in the smoke test. Replies and the teacher list were checked with a stand-in Exchange and invented names, not with a real GUC account.

### 25 December 2026, version 0.4.2

- A Gemini answer whose stream Google breaks off partway is carried on in the same conversation, on the PC and the VPS. Google's bare error ("Request contains an invalid argument.") is no longer taken for the answer.
- Selecting text in a chat no longer restyles every message or draws the whole window again on each press.

[mowfxy/clem PR 270](https://github.com/mowfxy/clem/pull/270) passed the Linux and Windows checks. All 1,348 unit tests that ran (2 skipped) and 620 desktop tests passed locally, and the packaged app started in the smoke test. In a 60-message chat on a processor slowed four times, a double-click went from 3,776 to 27 ms of work and a drag from 1,957 to 48 ms (`scripts/verify/selection-smooth.mjs`). Carrying on after a cut-off was checked with the stand-in agent, not with a real break from Google.

### 25 December 2026, version 0.4.1

- A message waiting for Telegram (quiet hours, or Telegram out of reach) is dropped once the person has seen or answered it in the app. What they haven't seen is still sent, once.
- A teacher whose mark has all their names and whose schedule has only the first and last is listed once, with the address, and either name finds them. Names that could be someone else stay apart.

[mowfxy/clem PR 268](https://github.com/mowfxy/clem/pull/268) passed the Linux and Windows checks. All 1,345 unit tests and 620 desktop tests passed locally. Not checked with a real Telegram chat or GUC account.

### 25 December 2026, version 0.4.0

- News is told in the order it was written and survives a crash or a handover; a mark that isn't there is not a grade. The PC and the VPS share what each has judged. Migration 043 numbers GUC events.
- Jobs start when they are due instead of being looked for; the window and the account Worker do less when nothing changed.
- Mail lists a TA or doctor once, with the address, and has Cc and Bcc, which the AI can fill in.
- The AI is made ready while the person types. Claude usage comes only from what Claude Code reports.
- Every message waits on disk until it is learned from. Better recall is built and off by default (`CLEM_MEMORY_*`), like `CLEM_NEWS_FACTS`, `CLEM_MORNING_NEWS` and `CLEM_AI_SWITCHES`.

PR #266 passed the Linux and Windows checks, with the migrations and the job queue on real Postgres 16. All 1,335 unit tests and 620 desktop tests passed locally, and the packaged app started in the smoke test. The AI evaluation (docs/overhaul/EVALUATION.md) ran on GPT-5.6 Luna for the cases whose input changed; it was not run on Gemini or Claude. Not checked with real accounts. The JavaScript budget went from 655 to 660 KB for one lazy chunk and from 1,970 to 1,975 KB in total.

### 24 December 2026, version 0.3.98

**Changes in 0.3.98**

- Variable plans (`/variable-plan`): a subject's plan for the whole course that Clem makes from what the person answers, fits around their other plans, and updates itself when the course has news and once a day (one request for all plans due, at most 8 a day).
- Today's plan on Home holds planned work only; with no plan it shows a drawing of a week filling up and two links that start one in the main thread.
- A kept chat is sent each guide or note once, and again only when it changes.
- The main thread's playbooks are sent whole; they were cut at 7,200 characters, which also dropped the plan notes after them.

**Release checks**

PR #262 passed the Linux and Windows checks. All 1,146 unit tests and 530 desktop tests passed locally. Chromium checked variable plans from the question to skipping a quiz, plans, and Home with and without a plan, with sample data and scripted replies. The App chunk's size budget went from 650 to 655 KB. The packaged app started in the smoke test. Clem's signature on the feed was verified and the three GitHub asset hashes matched the local files. A variable plan made and updated by a live model with real GUC news, and the token savings in real use, are still to be confirmed.

### 23 December 2026, version 0.3.97

**Changes in 0.3.97**

- Files and their subjects: a CMS file named in a subject's chat is only that subject's; another course's is offered by id with its course, and every CMS file read says whose it is. Source chips open the file that was read, then this subject's, then another's. Attaching, looking at pages and sending tell same-named files apart. Any subject's files can still be opened.
- Typing redraws the message box only, and the frosted backdrop is drawn once instead of being blurred on every frame.
- Gemini restarts and retries when a conversation can't be opened (#259).

**Release checks**

PR #260 passed the Linux and Windows checks. All 1,133 unit tests and 522 desktop tests passed locally. New tests hold two subjects with files of the same name through reading, saving, searching, attaching and source chips. Chromium checked source chips, email attachments, chat files, the main thread, the message box and the backdrop with sample data; `pdf-reader.mjs` timed out, as it does on unmodified main. The packaged app started in the smoke test. Clem's signature on the feed was verified and the three GitHub asset hashes matched the local files. An answer from a live model with two same-named files, a signed-in copy and installation over an existing copy were not tested.

### 23 December 2026, version 0.3.96

**Changes in 0.3.96**

- Clem writes and saves the person's skills itself (`edit.skill`), and changes or deletes them, in chats and from Telegram. `/skill` is the one command; Settings → Skills → New skill opens the main thread.
- Due soon on Home shows only what comes from GUC; plan tasks stay in Today's plan.
- The installed app downloads the Transcribe speech model (1.66 GB) by itself after it starts, and carries on after a dropped download.
- Changes to files, folders, subjects and plans run when the AI writes a line before them or sends several at once.

**Release checks**

PR #256 passed the Linux and Windows checks. All 522 desktop tests passed locally, and every unit test; five that hit timeouts with everything running at once passed when run again on their own. Chromium checked `/skill` from typing to the saved skill in Settings, New skill from Home and the main thread, Home's panels, and Transcribe, with sample data and scripted replies. The packaged app started in the smoke test. Clem's signature on the feed was verified and the three GitHub asset hashes matched the local files. A skill written by a live model, the full speech model download in the installed app, a signed-in copy and installation over an existing copy were not tested.

### 23 December 2026, version 0.3.95

**Changes in 0.3.95**

- Transcribe: a microphone in the message box of the main thread, chats and projects. The words show live with a waveform; Stop keeps them in the box, Send or Enter sends them. Cohere Transcribe 2 runs on the PC, and its model (1.66 GB) downloads on the first press.
- A picture, a file or a marked area can be sent with nothing typed.
- From #251, #252 and #253: no reminders about coursework that is finished or removed, quiet hours worded when read, and final grades through evaluations (told when one opens, filled from the main thread, the grade read).

**Release checks**

PR #254 passed the Linux and Windows checks. All 1,123 unit tests and 520 desktop tests passed locally. Chromium checked Transcribe and pictures without words in the main thread, a chat and a project, with sample data. The packaged app took live sound from a pretend microphone, and the real model transcribed public recordings (word errors: 5.1% Arabic, 4.2% French, 3.3% English, 2.0% German, 10 clips each). Clem's signature on the feed was verified and the three GitHub asset hashes matched the local files. A real microphone and voice, a signed-in copy and installation over an existing copy were not tested.

### 23 December 2026, version 0.3.94

**Changes in 0.3.94**

- Evaluations without a comment are sent. Through the VPS worker they failed with "Cannot read properties of null (reading 'slice')" before anything was posted to GUC.
- Evaluations are a page of the GUC hub, between Transcript and Mail, and the closed transcript links to it. The ratings are as wide as the list, whose header says how many are left.
- The emoji picker opens above its button on a solid background, so the row under a message stays as it is and its words keep to one line.

**Release checks**

PR #249 passed the Linux and Windows checks. All 1,097 unit tests and 516 desktop tests passed locally before a last change to the list's header, which the pull request's checks cover. A test sends evaluations through the real worker endpoint, and Chromium checked the evaluations from filling to sending and the picker at four widths, in dark and light, with sample data. Clem's signature on the feed was verified and the three GitHub asset hashes matched the local files. GUC's live pages have not taken an evaluation from Clem yet, and a signed-in copy and installation over an existing copy were not tested.

### 23 December 2026, version 0.3.93

**Changes in 0.3.93**

- Home has a full-width "Today's plan" card: a column for each subject and project with work today, ticked off in place, late work after today's, and the next task of plans with nothing on. Today's plan tasks no longer show in Due soon too.
- Pressing a reply's quote goes to the quoted part of the answer, with nothing marked. It went to the top when the quote covered a list, a formula or several paragraphs. It also works in the main thread for answers not drawn yet.

**Release checks**

PR #247 passed the Linux and Windows checks. All 1,096 unit tests and 516 desktop tests passed locally, and Chromium checked the card in dark and light and the quotes over lists, formulas, repeated words and the main thread, all with sample data. Clem's signature on the feed was verified and the three GitHub asset hashes matched the local files. A signed-in copy and installation over an existing copy were not tested.

### 23 December 2026, version 0.3.92

**Changes in 0.3.92**

- GUC's course and staff evaluations are on the Transcript page: filled by one rating or by the AI from what the student says, changed by hand, and sent only on Send. Doctors and TAs show their role and course when the portal's schedule has them.
- Each study year on the transcript is stored once read, and the PC and VPS exchange their years. Grades, the GPA and the GPA with ifs stay while GUC keeps the transcript closed.

**Release checks**

PR #245 passed the Linux and Windows checks. All 1,095 unit tests passed locally, and Chromium checked the evaluations from filling to sending, courses and staff, over the real engine and a fake portal. Restoring past years was tried on a copy of a real local database, before the last changes to staff evaluations. The three GitHub asset hashes matched the local files. GUC's live evaluation pages (their layout comes from public tools), a real VPS and installation over an existing copy were not tested.

### 22 December 2026, version 0.3.91

**Changes in 0.3.91**

- An empty answer from GUC for a past study year no longer removes its grades from the transcript, or stops that year from being read again. Copies that lost them read every year again on the next sync, without new-grade messages.
- "With your ifs" is not shown when the portal has a GPA but the courses behind it are not read.

**Release checks**

PR #243 passed the Linux and Windows checks. All unit tests passed locally, and the new transcript tests fail on 0.3.90. The GPA from a real transcript's rows matched the portal's. Clem's signature on the feed was verified. The live portal, a real VPS and installation over an existing copy were not tested.

### 21 December 2026, version 0.3.90

**Changes in 0.3.90**

- Chats and the main thread reopen on the line they were left at. A key press or a streamed word redraws only the messages it changes.
- Projects have a Plan tab, and their coordinator and threads read files marked Source on every turn.
- Figures without a title are drawn, and a refused figure is not retried on every view.
- Files come from the VPS as raw bytes, and ones that fail are retried less and less often. A Drive that is not connected no longer delays each message.

**Release checks**

PR #241 passed the Linux and Windows checks. All unit and desktop tests passed locally, and Chromium checked reopening chats, project plans and project sources with scripted replies. The packaged app started from the release build. Clem's signature on the feed was verified, and the three GitHub asset hashes matched the local files. 27 of the browser checks in `scripts/verify` are out of date and fail the same way without these changes. A live model, a real VPS and installation over an existing copy were not tested.

### 21 December 2026, version 0.3.89

**Changes in 0.3.89**

- Circuit diagrams support adjustable resistors and marked terminals along a rail. A specified resistance sets the load for analysis.
- Clem asks the model to trace both rails of a reference circuit and preserve branch order and printed labels. The renderer checks label clearance and tries more space before moving a branch.

**Release checks**

PR #238 passed the Linux and Windows checks. All 1,069 Kinetra diagram, circuit and toolkit tests passed locally. The desktop worker reproduced both ladder fixtures, and Chromium pixel checks found no label overlaps in either rendering. The packaged updater rejected mismatched and unsigned downloads and accepted the signed test feed. All three GitHub asset hashes matched the local files. The circuit tests used structured inputs. Live model transcription and installation over an existing copy were not tested.

### 20 December 2026, version 0.3.88

**Changes in 0.3.88**

- The + button in both email editors opens the attachment menu. Upload files goes directly to the device picker.
- New email and replies in the mailbox are manual. The main thread can prepare an editable draft with saved files and CMS materials. Only the person can press Send.
- The person or the main-thread AI can rename outgoing copies without changing the originals. A missing file blocks sending until resolved or removed.

**Release checks**

PR #236 passed the Linux and Windows checks. Chromium exercised the two editors, attachment selection, a missing file, outgoing names and a simulated send. The packaged updater rejected mismatched and unsigned downloads and accepted the signed test feed. The three uploaded files matched local hashes. Live GUC email delivery, a live model session and installation over an existing copy were not exercised.

### 20 December 2026, version 0.3.87

**Changes in 0.3.87**

- Attach up to 10 files (10 MB total) to a GUC email or a draft in chat from the computer, saved files, GUC CMS or Google Drive.
- Desktop chat can inspect diagrams and scanned pages in CMS PDFs alongside extracted text.
- Expanded 3D models retain their camera and controls, including rotation, zoom, pan and parameter sliders.

Earlier updates fixed answer exports and PDF edits (0.3.86) and removed past items from Coming up (0.3.85).

**Release checks**

PR #234 passed the Linux and Windows checks. Chromium verified live 3D controls and slider persistence. Electron rendered a circuit diagram from a PDF. Mock tests covered mail attachments and CMS page selection. The packaged updater rejected mismatched and unsigned downloads and accepted the signed test feed. GitHub's three asset digests matched the local files. Live mailbox delivery, a live AI session and installation over an existing copy were not tested.

### Through 0.3.84

**Changes since 0.3.71:** the GPA is worked out the way GUC does it (English at half its hours, German by level) and the portal's own cumulative GPA is read, a posted mark always wins over a what-if in the grade planner, and the GPA box's send button stays visible while typing (0.3.84); every email Clem writes comes as a box the person edits and sends, with the instruction always given to the AI instead of behind a word in the message, the transcript takes the grades the person expects (said in words or following the grade planner) and shows that GPA beside the real one, the GUC side stays still while the page scrolls, and final grades show only on the transcript (0.3.83); the GUC page goes by subject with an overview, each subject's own grades and a transcript with letter grades and GPA, email can be written and sent from Clem (only when the person presses Send), up to five tabs stay open in the top bar, and memory and briefings are more accurate for fewer tokens (0.3.82); the Files page can select or clear all stored files, menus open in place instead of shifting sideways, Proactivity shows only what Clem did today, and the Long task button and card have hand-drawn line animations (0.3.81); Settings → Data & privacy can clear the main thread, with memory, routines, plans, subjects and other chats kept (0.3.80); an expanded figure is a smaller sheet under the title bar, clear of the window buttons, and opens only from its expand button, never from a click on the figure (0.3.79); `/send` on Telegram puts screenshots and any file into the message box of the thread open in Clem on the computer, then deletes them from the chat (0.3.78); GUC CMS videos play inside Clem from their Dacast stream (read with Clem's own GUC login), or in Dacast's own player when Dacast encrypts the stream; "View in GUC CMS" is now only the fallback (0.3.77); any figure in an answer expands into a zoomable view, text selection is one even band over code and formulas, and hovering messages no longer shifts the chat while scrolling (0.3.76); GUC CMS videos (encrypted by GUC) offer "View in GUC CMS", opening the video's course page in the browser (0.3.75); the Mail tab reads the live GUC mailbox (folders, search, messages as written, attachments, mark all as read) and unread replies get a pen line in the sidebar (0.3.74); fixes from a full review of the engine, study tools, documents, chat, interface, security and release steps (0.3.73); signed updates, memory quality, notifications and VPS sync, reply selection (0.3.72).

**Checked for 0.3.84:** all unit tests and CI; the GPA sums against a real portal's semester and cumulative GPAs; the transcript page and `grade-planner.mjs` in the browser fixture; the packaged app starts (CI). Not yet tried: reading the cumulative GPA from the live portal, the installed app. **Checked for 0.3.83:** all unit tests and CI; `scripts/verify/guc-overview.mjs` in the browser fixture, dark and light, and partly on a copy of a real account (dark only); `grade-planner.mjs`, `guc-hub.mjs` and `guc-mail.mjs`; the packaged app starts. Not yet tried: a live AI choosing the email box or setting the expected grades, sending through a real GUC mailbox, the installed app. **Checked for 0.3.82:** all unit tests and CI; `scripts/verify/guc-overview.mjs` (against a copy of a real account), `guc-hub.mjs`, `guc-mail.mjs`, `grade-planner.mjs`, `app-tabs.mjs`, `home-panels.mjs` and `chat-reactions.mjs` in the browser fixture; the memory benchmark in `docs/AI-BENCHMARKS.md`, on one model; the packaged app starts. Not yet tried: sending through a real GUC mailbox, a live AI drafting an email card, the installed app. **Checked for 0.3.81:** all unit tests and CI; `scripts/verify/files-manage.mjs`, `plan-thread.mjs` and `long-toggle.mjs` in the browser fixture, dark and light; every other browser check compared with 0.3.80, with no new failures; not yet tried in the installed app. **Checked for 0.3.80:** all unit tests and CI; `scripts/verify/clear-main-thread.mjs` in the browser fixture; not yet tried in the installed app or with a live VPS worker. **Checked for 0.3.79:** typechecks and CI; the popup rendered at 1440 × 860 in a test page using the real FigureViewer; not yet tried in the installed app. **Checked for 0.3.78:** all unit tests (Telegram's against a fake Bot API: albums in any order and at once, the computer offline, a window that can't take them), `scripts/verify/send-to-computer.mjs` (main thread, a subject's thread, Home); the account Worker is deployed with the new tables. Not yet tried from a real Telegram chat. **Checked for 0.3.77:** all unit tests; in a browser harness under the app's CSP, a public Dacast stream played through Clem's stream proxy and an encrypted one in Dacast's embed. Not yet tried on a live GUC video or in the installed app. **Checked for 0.3.76:** `scripts/verify/figure-expand.mjs` in both themes, `reply-selection.mjs` and `stay-put.mjs` in the browser fixture; not yet tried in the installed app. **Checked for 0.3.75:** typechecks and the GUC unit tests; the CMS link it builds was checked against a copy of a real account. The button itself was not tried in the installed app. **Checked for 0.3.74:** `scripts/verify/guc-mail.mjs` and `guc-hub.mjs` in both themes under the app's CSP, against a fake Exchange; not yet tried on the real GUC mailbox. **Checked by hand for 0.3.73:** the packaged app starts; it refuses a tampered and an unsigned update and accepts a signed one (`scripts/verify/update-flow.mjs`); 0.3.72 and 0.3.73 read the same deadlines, grades and reminders from a copy of a real account. 33 of the 74 checks run from `scripts/verify` fail the same way on 0.3.72 and 0.3.73, many because they type into a message box Home no longer has; they need updating.

The notes below were written as each preview shipped and are kept as they were. They describe the app at the time and may no longer be true; check the code or the current release above before relying on them.

### 20 September 2026

#### Implemented

- Electron Windows desktop with bundled React assets, sandboxed renderer, typed/validated IPC, native controls and folder dialog. The official Codex Windows CLI is bundled; no Vercel Sandbox or paid API fallback is used by desktop.
- Supabase authentication in the main process with Windows-protected persistence, PKCE browser sign-in, authenticator challenges and account-security handlers.
- Saved one-question onboarding: unique username, display name, optional memory, $2/month plan, Lemon Squeezy checkout preparation. Server-side verified owner exemptions bind to immutable user IDs.
- Cloudflare account Worker deployed using the existing D1 database. Additive schema applied without changing legacy workspace tables. Payments remain disabled pending the owner's Lemon Squeezy key/store/variant/webhook secret.
- Local Codex chat adapter, timeout/cancellation, bounded context, per-account provider homes, scoped folder retrieval and explicit local memory controls. Memory includes provenance, corrections, supersession, deletion and optional-vector retrieval; no automatic embeddings or accuracy marketing claim.
- Local PDF/DOCX/text extraction, Codex image input and basic paginated PDF replies. WhatsApp and Telegram removed at the owner's request.
- Marketing source directs users to desktop download/setup, with $2/month pricing. Browser workspace route now shows the desktop/account page.
- Existing Office paragraph/cell patch work preserved, with original-format export. PDF editing remains notes/annotation pages, not arbitrary element replacement.

#### Verified

- Final checks: 51 automated tests passed, frontend/server/desktop typechecks passed, and DOCX/PPTX/XLSX browser round-trip checks passed. Packaged desktop smoke passed again after dependency cleanup.
- Marketing deployed to https://clem.m4labs.xyz. The application archive contains 52 entries and no production node_modules tree; bundled main-process dependencies keep the archive approximately 7.5 MB.
- Baseline: 19 existing tests, frontend build and server typecheck passed before migration.
- Desktop policy tests cover identity/username races, owner verification, payment states, MAC validation, memory scope isolation/deletion, folders and IPC schemas.
- Actual packaged EXE launched under a temporary profile. Smoke verified local UI, no renderer Node access or auth storage, sign-in/signup navigation, reduced motion, local Kinetra calculations and rejected unsupported IPC.
- Windows Authenticode check reports **NotSigned**. The installer is an unsigned preview. No certificate or paid resource was purchased.
- Account Worker `/entitlement` rejects unauthenticated requests with HTTP 401.
- Initial JavaScript: approximately 71 KB gzip versus approximately 100 KB before migration; build evidence only, not field Core Web Vitals.
- Google Drive client ID, client secret and APP_URL are configured in Vercel Production from the local environment. The secret remains server-side. Desktop Drive browser consent, authenticated listing, Office-format imports, refresh and disconnect are implemented. Real-account Google authorization/import still requires verification. SMTP delivery still requires live verification.

#### Not yet verified / unfinished

- Full real-account desktop sign-in, delivered reset email, Google callback allowlist, Google linking and subscription inference require live end-to-end verification. Authenticated account testing has not been simulated as success.
- Lemon Squeezy real/test checkout, webhook delivery, customer portal/renewals and direct app return need configuration and verification. Owner asked to provide the key later.
- Grok Build official subscription protocol was investigated; desktop integration remains disabled pending secure credential behavior and inference verification.
- No paid embedding model or local semantic model installed. Memory suggestions are generated on request and require explicit confirmation. A large relevance/fidelity benchmark, folder file-operation review/undo, broad diagram types and full visual Office/PDF layout editing remain incomplete.
- Folder indexing applies ignore rules, skips symlinks/dotfiles/secret-like names and bounds work. Windows hidden attributes and stronger race-resistant file access remain hardening work.
- Current desktop requires an online entitlement check to open the workspace; offline read-only access remains unfinished.
- The source repository is private. Public unsigned preview installers are distributed through the separate mowafymxis/clem-releases repository; /download/windows is the direct installer route.

See [DESKTOP.md](DESKTOP.md) for setup, module responsibilities, provider sources and migration boundaries. Legacy web runtime remains for existing accounts and must be retired after account/data migration, not deleted prematurely.

#### Latest workflow, memory, documents and Drive changes

- Browser handoff reproduced in Chromium with `Origin: null` on HTTPS-to-loopback form navigation. Opaque origins require the random callback nonce in the POST body; foreign/missing origins stay rejected. The unrelated DevTools probe returns 404. The web and desktop builds must both be updated.
- Workflow checkpoints are awaited before starting dependent steps, isolated by account and plan, and invalidated when task definitions or supplied source context change. Resume is explicit; startup never spends provider tokens automatically. The checkpoint is stored in the existing local IndexedDB workspace, not the server.
- Memory controls support search, corrections, fact/preference selection, explicit space sharing, history, export and forgetting a space. Suggested memories are reviewed before saving; confirmed preferences apply without repeating their exact keywords. Retrieval remains lexical unless supplied vectors exist.
- Document revision now calls the desktop Codex bridge with the active scope. Office edits support undo/redo. Atomic local edit saves reject conflicting revisions. DOCX exports preserve headings, emphasis, lists, code and tables; slides paginate by wrapped lines. Source Office archives preserve untouched media and formula cells.
- Drive uses the existing server-held encrypted refresh token. Desktop access tokens stay in the main process; no Google secret is shipped to the renderer. Browser consent requires the same Clem identity as desktop. Google Docs, Sheets and Slides import as DOCX, XLSX and PPTX. Imported files are local copies; edits do not overwrite Drive originals.
- Drive retains the legacy account email-MFA policy: accounts with that additional browser-cookie challenge enabled are denied desktop Drive access until a scoped proof handoff is implemented. Supabase authenticator MFA is checked normally. This is an explicit remaining compatibility limitation, not an authentication bypass.
- Automated verification covers mocked Google consent/token exchange, wrong state, invalid bearer, disconnect and exports, plus actual browser loopback navigation, local checkpoint persistence, atomic document saves and desktop revision IPC. Real account sign-in/Google consent/provider inference are not claimed as verified by these fixtures.

#### Local-first storage and idle motion update

- Entire workspace cloud writes and file uploads removed from the desktop UI. Server legacy write endpoints are disabled by default. Existing cloud tables were not destructively removed; workspace/file/scope counts are all zero in the production D1 audit.
- Cloudflare essentials sync deployed on the existing database, with strict allowlists, bounded data, account isolation, atomic revision checks and non-destructive conflict detection. Skills and memory sync; chats, file bodies, project/subject records, edits and workflow checkpoints remain local.
- Project/subject memory accepts local file uploads and Drive copies. Source toggles control retrieval. Local text caches invalidate on edit revision; bounded excerpts preserve source labels and disclose incomplete coverage.
- Site-style illustration animation added to setup and project/subject/workflow empty states. Motion runs at idle, pauses outside the viewport/background, and honors reduced motion and quiet mode.
- Browser fixture verified actual project upload, IndexedDB file persistence, source inclusion in scoped desktop chat, and exclusion from cloud sync payloads. No paid model call was simulated as real inference.

Final verification: 51 automated tests, frontend/server/desktop typechecks, packaged Electron smoke, browser handoff, setup idle/reduced motion, Office round trips, structured export/checkpoint/atomic-save fixtures, desktop revision IPC and local project-source integration passed. Initial site JavaScript remains 71,237 bytes gzip (145,000-byte budget). Production https://clem.m4labs.xyz is updated; unauthenticated Drive returns 401 and legacy workspace/file uploads return 410. Installer rebuilt at `release/Clem-Setup-0.2.0-preview.1.exe`.

### September 24 preview 3: admin portal, support inbox and website

- **Admin portal (admin.m4labs.xyz):** overview metrics, people search with CSV export, person pages (plan, subscriptions, complimentary grants, suspension, staff notes, history), subscriptions, a two-pane support inbox with replies, internal notes, status/priority/assignee and saved replies, announcements, team roles and an append-only audit log. See [ADMIN.md](ADMIN.md). Covered by `tests/desktop/admin-worker.test.ts`. Not yet deployed: the schema, Worker and `admin.m4labs.xyz` domain need the owner's Cloudflare and Vercel credentials.
- **Desktop:** suspended and offline states now have their own screens instead of falling back to the subscribe step; chat errors explain suspensions. Staff replies and announcements arrive as notices above the account button and in Settings → Help & support, where people can reply. Ctrl K command palette, Ctrl N and Ctrl , shortcuts. Entry motion across views, messages and dialogs respects reduced motion and the quieter-workspace setting.
- **Fixes:** live usage polling no longer starts a Codex app-server process per account every second (reads are capped at one per 10 seconds per account, and polling pauses while the window is hidden); PPTX exports showed a replacement character instead of bullets and numbers; several UI strings contained a replacement character; conversation search results lacked React keys and an empty state.
- **Website:** new landing page with an animated product depiction, feature showcase, pricing and FAQ; a download page with automatic start, install steps, SmartScreen guidance, checksum and troubleshooting; a pricing page with a comparison. Initial JavaScript remains about 72 KB gzip.
- **Installer:** `npm run desktop:installer` now copies the finished EXE, SHA-256 and notes to `Installer/`. Packaging uses the installed Electron runtime (`node_modules/electron/dist`) because antivirus scanning blocked electron-builder's extraction rename on this machine. `Clem-Setup-0.2.0-preview.3.exe` passed the packaged smoke test; it is unsigned and not yet uploaded.

### September 24 preview 5: visuals for anything, checked answers, spaced review

- **Model-drawn visuals:** any connected model can answer with a `visual` block (plot, diagram or chart). Specs are schema-validated, every expression is compiled by a closed arithmetic parser (no `eval`, unknown names rejected) and drawn by the existing canvas/SVG pen with sliders, readouts, animation, step-through and PNG/SVG/PDF export. `/visual` uses a built-in model when one matches and asks the model otherwise. Drawn visuals join Visuals → Recent.
- **Checked numbers:** `check` blocks are recomputed locally; differences open automatically with the recomputed value. Verified arithmetic only — formula choice is still the model's responsibility, and the UI says so.
- **Second opinion and source check:** per-answer tools stream a review from another connected model, or return claim-by-claim support against the conversation's attached sources. Citations `[[file, p. N]]` open the stored file at the page.
- **Study:** FSRS-4.5 scheduling per card (stored in `StudySet.cards`, carried in subject ZIPs), due/new counts, Again/Hard/Good/Easy with interval previews and keyboard shortcuts, optional exam-date pacing, quiz answers counted as reviews, and repeatedly missed questions passed to subject chats.
- **Screen capture:** global Ctrl+Shift+Space and an in-app button open a sandboxed overlay (static page, two-call preload); the cropped PNG becomes an attachment and is sent to Codex as a temporary local image file deleted after the turn. Claude models refuse image turns with a clear message.
- **File changes:** `edit` blocks show a diff against the current file (read through a scoped IPC call). Apply writes atomically inside a linked folder for the same scope only — no absolute paths, `..`, dotfiles, secret-like names or unsupported types — and records before/after in the protected vault. Undo checks the file hash and refuses if the file changed since. Covered by `tests/desktop/folder-edits.test.ts`.
- **Offline reading:** the offline screen offers read-only access to the local workspace and rechecks the connection every 30 seconds.
- **Chat quality:** KaTeX math, hairline tables, code blocks with language and copy, quiet hover tools, and a Long Task card that matches the website (progress bar, ringed step checks, details on demand).
- **Website:** “See it move” now shows what someone typed and mixes built-in and drawn visuals; feature copy updated; the last section on inner pages no longer touches the footer.
- **Verification:** 41 unit tests (8 new) and 56 desktop tests (3 new) pass; typechecks pass; `verify-standout.mjs` drives streamed visuals, checks, citations, file apply/undo, second opinion, source check, capture attachment and offline reading in a browser fixture; existing UI verifications pass. Live model output quality for visual/check blocks has not been measured across providers; malformed blocks fall back to a readable error.
- **Not done:** code signing (requires purchasing a certificate), Claude image input, and PDF text-layer highlighting of the cited quote (citations open the page).

### September 24 preview 6: free

- Clem is free. The account Worker grants access to every signed-in, non-suspended account (`reason: "free"`; owner and complimentary reasons remain for records) and checkout answers "already have access". Deployed.
- Desktop setup is three steps (username, name, memory) with no plan step; accounts parked on the old plan step open straight into the workspace.
- Website copy, FAQ and terms now describe a free, open-source product with no donations or paid plan.
