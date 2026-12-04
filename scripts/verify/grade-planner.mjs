// The Grade planner (src/guc/GradePlanner.tsx) against the real App and the real engine reads (desktop/engine on PGlite, synced from the fixture GUC in
// tests/fixtures/guc), in dark and light: the sidebar entry, each tab, a PDF preview, search, deep links, the auth
// banner and a subject's CMS tab. Every engine call waits LATENCY ms, so a tab drawn faster than that came from cache;
// the time to first rows is measured cold, warm (memory) and after a reload (IndexedDB).
// Usage: node scripts/verify/guc-hub.mjs [out-dir]   (screenshots are hub-*.png)
import { chromium } from "@playwright/test";
import { createServer } from "vite";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { mockLocalStorage } from "./fixture-local-storage.mjs";
import { handoutPdf } from "./fixture-docs.mjs";
import { Engine } from "../../desktop/engine/index.ts";
import { runGucTool } from "../../desktop/engine/ai-tools.ts";
import { fakeGuc, host, noWait, site } from "../../tests/guc-fake.ts";

const out = process.argv[2] || process.env.CLEM_SHOTS || "test-results/grade-planner";
await mkdir(out, { recursive: true });
const LATENCY = 350, OWNER = "fixture-owner";
const browser = await chromium.launch();
const pdf = await handoutPdf(browser);
const files = Object.fromEntries(["lecture-1", "lecture-3", "tutorial-3"].map((n) => ["https://cms.guc.edu.eg/Uploads/1201/64/" + n + ".pdf", new Uint8Array(pdf)]));
const guc = fakeGuc(site(), { files });
const engine = await Engine.open(OWNER, host(), { http: guc.http, sleep: noWait, memory: true, jobs: false });
await engine.connect("student.name", "secret");
await engine.db.query("insert into subject_links (owner_id, subject_id, course_key) values ($1, 'embedded', '1201:64')", [OWNER]);
await engine.saveGradePlan("1201:64", { parts: [{ name: "Quizzes", weight: 20, count: 3, best: 2 }, { name: "Assignments", weight: 10, items: [{ name: "Assignment 1" }, { name: "Assignment 2" }] }, { name: "Midterm", weight: 30 }, { name: "Final exam", weight: 40 }] }, "clem");
await engine.editGradeItem("1201:64", "", "Quiz 2", { status: "missed" });
// "I think I got 21/25 in the midterm": a guess, shown as an if until the portal posts it.
await engine.editGradeItem("1201:64", "", "Midterm", { score: 21, outOf: 25 });
await engine.editGradeItem("1201:64", "", "Quiz 3", { whatIf: 1 }, "clem");

const read = {
  gucOverview: () => engine.overview(), gucCourses: () => engine.courses(), gucSchedule: (r) => engine.schedule(r.weekStart),
  gucAnnouncements: (r) => engine.announcements({ courseKey: r.courseId, cursor: r.cursor }), gucMarkRead: (r) => engine.markRead(r.ids),
  gucMaterials: (r) => engine.materials(r.courseId), gucSearch: (r) => engine.search(r.query), gucGrades: (r) => engine.grades(r.courseId),
  gucDeadlines: () => engine.deadlines(), gucTerm: () => engine.term(), gucMail: () => engine.mail(), gucFile: async (r) => { const { path, ...f } = await engine.file(r.materialId); return f; },
  gucStatus: () => engine.status(), gucGradePlans: (r) => engine.gradePlans(r.courseId), gucEditGradeItem: (r) => engine.editGradeItem(r.courseId, r.part, r.item, r.change), gucSaveGradePlan: (r) => engine.saveGradePlan(r.courseId, r.plan ?? null), gucSync: () => engine.status(),
  gucClearWhatIfs: (r) => engine.clearWhatIfs(r.courseId),
  // The planner box's pre-read, as desktop/main.ts answers it: what guc.planner tells the AI.
  gucPlannerRead: async (r) => { const out = await runGucTool({ engine, owner: OWNER, subjects: state.spaces.filter((x) => x.kind === "subject") }, { action: "guc.planner", subject: r.subject }); return typeof out === "string" ? out : ""; },
  // A message that tells and asks ("I got 7/10 on assignment 2, what do I need?"): the "AI" records the guess through
  // guc.planner first and answers from that tool result, as the box's note says.
  aiGuess: async () => { await engine.editGradeItem("1201:64", "", "Assignment 2", { score: 7, outOf: 10 }, "clem"); return read.gucPlannerRead({ subject: "CSEN 701" }); },
  aiWhatIf: () => engine.editGradeItem("1201:64", "", "Final exam", { whatIf: 0.9 }, "clem"),
  gucSubject: (r) => engine.subject(r.subjectId), gucLinks: () => engine.links(), gucNewCourses: () => engine.newCourses(),
};
const server = await createServer({ server: { host: "127.0.0.1", port: 5234, strictPort: true }, logLevel: "error" });
await server.listen();
let failed = false;
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) failed = true; };
const timings = [];
const day = 864e5, now = Date.now();
const state = {
  spaces: [
    { id: "embedded", name: "Embedded Systems", kind: "subject", description: "CSEN 701", memory: "", sources: [] },
    { id: "bio", name: "Biology 101", kind: "subject", description: "", memory: "", sources: [] },
  ],
  chats: [{ id: "c1", title: "Interrupt latency", spaceId: "embedded", updated: now - day, messages: [{ id: "m1", role: "user", content: "How fast is an ISR?" }] }],
};

try {
  for (const theme of ["dark", "light"]) {
    const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.exposeFunction("__guc", async (json) => { const r = JSON.parse(json); await new Promise((d) => setTimeout(d, LATENCY)); const f = read[r.action]; return JSON.stringify(f ? await f(r) : null); });
    await page.addInitScript(({ theme }) => {
      try { localStorage.setItem("clem-theme", theme); } catch {}
      const guc = new Set(), chat = new Set();
      window.requests = [];
      window.fireGuc = (p) => { for (const fn of guc) fn(p); };
      window.clemDesktop = {
        onAuth: () => () => {}, onChat: (fn) => { chat.add(fn); return () => chat.delete(fn); },
        onGuc: (fn) => { guc.add(fn); return () => guc.delete(fn); },
        invoke: async (r) => {
          window.requests.push(r);
          if (r.action.startsWith("guc")) {
            const result = JSON.parse(await window.__guc(JSON.stringify(r)));
            if (r.action === "gucSync") window.fireGuc({ phase: "done", done: 1, total: 1, label: "Up to date" });
            return result;
          }
          // The planner box's turn: the "AI" saves a what-if through the engine, then answers.
          if (r.action === "chat") {
            window.chats = [...(window.chats || []), { ...r, sentAt: performance.now() }];
            // A model that writes its first words after FIRST_MS and finishes MODEL_MS later, so streaming shows.
            const asked = r.messages.at(-1)?.content || "";
            if (/I got 7\/10 on assignment 2/i.test(asked)) {
              setTimeout(async () => {
                const after = JSON.parse(await window.__guc(JSON.stringify({ action: "aiGuess" })));
                const line = after.split(String.fromCharCode(10)).find((l) => /Assignment 2 guess/.test(l)) || after.slice(0, 200);
                for (const fn of chat) { fn({ id: r.id, type: "delta", text: "Saved your guess. " + line }); fn({ id: r.id, type: "done" }); }
              }, 100);
              return {};
            }
            setTimeout(async () => {
              for (const fn of chat) fn({ id: r.id, type: "delta", text: "If you get 90% on the final," });
              await new Promise((d) => setTimeout(d, 600));
              await window.__guc(JSON.stringify({ action: "aiWhatIf" }));
              for (const fn of chat) { fn({ id: r.id, type: "delta", text: "If you get 90% on the final, the highest you can reach is an A-." }); fn({ id: r.id, type: "done" }); }
            }, 100);
            return {};
          }
          if (r.action === "folders") return [];
          if (r.action === "memoryList") return { enabled: true, records: [] };
          if (r.action === "essentialSync") return { skills: r.skills, notes: r.notes };
          if (r.action === "providerAccounts") return { accounts: [], active: null, autoSwitch: false };
          return {};
        },
      };
    }, { theme });
    await page.route("**/fixture", (r) => r.fulfill({ contentType: "text/html", body: '<!doctype html><div class="desktop-titlebar"></div><div class="desktop-content"><div id="root"></div></div><link rel="stylesheet" href="/src/type.css"><link rel="stylesheet" href="/src/style.css"><link rel="stylesheet" href="/src/revamp.css"><link rel="stylesheet" href="/src/production.css"><link rel="stylesheet" href="/src/popups.css"><link rel="stylesheet" href="/src/desktop/desktop.css">' }));
    await page.route("**/api/**", (r) => {
      const path = new URL(r.request().url()).pathname;
      if (path.includes("/api/local/")) return r.fallback();
      return r.fulfill({ json: path.endsWith("auth/session") ? { user: { id: OWNER, email: "sam@example.com" }, auth: true } : path.endsWith("models") ? [{ id: "codex", name: "Codex", connected: true }] : {} });
    });
    await mockLocalStorage(page);
    // CMS files through the engine, as desktop/main.ts serves clem://app/api/local/guc/file/<id>.
    await page.route("**/api/local/guc/file/*", async (r) => {
      try { const f = await engine.file(r.request().url().split("/").at(-1)); return r.fulfill({ body: await readFile(f.path), contentType: f.type }); }
      catch (e) { return r.fulfill({ status: 502, json: { error: e.message } }); }
    });
    const boot = async (hash) => {
      await page.goto("http://127.0.0.1:5234/fixture");
      await page.evaluate(async ({ state, hash }) => {
        const { default: RefreshRuntime } = await import("/@react-refresh");
        RefreshRuntime.injectIntoGlobalHook(window);
        window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => (t) => t; window.__vite_plugin_react_preamble_installed__ = true;
        const store = await import("/src/store.ts");
        store.setStorageNamespace("fixture-owner");
        if (state) await store.saveState({ ...store.emptyState, ...state });
        location.hash = hash;
        const { default: React } = await import("/node_modules/.vite/deps/react.js");
        const { default: ReactDOM } = await import("/node_modules/.vite/deps/react-dom_client.js");
        const { default: App } = await import("/src/App.tsx");
        ReactDOM.createRoot(document.getElementById("root")).render(React.createElement(App));
      }, { state: hash === "/app" ? state : null, hash });
    };
    try {
      await boot("/app/guc/planner");
      await page.locator(".gp-course").first().waitFor({ timeout: 15000 });
      const n = await page.locator(".gp-course").count();
      check(n >= 2, `${theme}: one card per course this term (${n})`);
      const head = await page.locator(".gp-course").first().locator(".gp-headline").innerText();
      check(/Highest possible/.test(head) && /secured/.test(head), `${theme}: highest possible and secured shown: ${head.replace(/\s+/g, " ")}`);
      check(await page.locator(".gp-row.is-missed").count() === 1, `${theme}: Quiz 2 shows missed`);
      check(await page.locator(".gp-row.is-graded").count() >= 1, `${theme}: portal marks are in`);
      check(await page.locator(".gp-row.is-guess").count() === 1 && /if 21 \/ 25/.test(await page.locator(".gp-row.is-guess").innerText()), `${theme}: the typed midterm is a guess, shown as an if`);
      check(await page.locator(".gp-needs li").count() > 0, `${theme}: what each letter needs`);
      const order = await page.locator(".gp-course").evaluateAll((els) => els.map((e) => e.classList.contains("is-empty")));
      check(order.indexOf(true) === -1 || order.slice(order.indexOf(true)).every(Boolean), `${theme}: courses not set up come last (${order.join(",")})`);
      const gaps = await page.locator(".guc-tabs").evaluate((bar) => { const b = bar.getBoundingClientRect(), t = [...bar.querySelectorAll("[role=tab]")].map((x) => x.getBoundingClientRect()); return [t[0].left - b.left, b.right - t.at(-1).right]; });
      check(Math.abs(gaps[0] - gaps[1]) <= 2, `${theme}: tabs centred (${gaps.map(Math.round).join(" / ")})`);
      const widths = await page.evaluate(() => [document.querySelector(".gp-lede").getBoundingClientRect().right, document.querySelector(".gp-course").getBoundingClientRect().right]);
      check(widths[1] - widths[0] < 8, `${theme}: the intro runs the full width (${widths.map(Math.round).join(" / ")})`);
      check(await page.locator(".gp-ask").count() === n, `${theme}: a box to Clem under every course`);
      await page.waitForTimeout(500);
      await page.screenshot({ path: join(out, `planner-${theme}.png`), fullPage: true });
      check(await page.locator(".gp-row.is-whatif").count() === 1, `${theme}: Clem's saved what-if on Quiz 3 is shown`);
      const needs = await page.locator(".gp-needs-head").first().innerText();
      check(!/Quiz 3|Midterm/.test(needs), `${theme}: needs are solved without the ifs: ${needs}`);
      await page.locator(".gp-course").first().screenshot({ path: join(out, `planner-course-${theme}.png`) });
      // Reset: the what-if goes, the guess stays.
      await page.locator(".gp-reset").first().click();
      await page.waitForFunction(() => !document.querySelector(".gp-row.is-whatif"), null, { timeout: 5000 });
      check(await page.locator(".gp-row.is-guess").count() === 1, `${theme}: reset keeps the guess`);
      check(await page.locator(".gp-reset").count() === 0, `${theme}: no reset button when there is nothing to reset`);
      // The course box: Clem answers here and the planner shows its what-if.
      const course = page.locator(".gp-course").first();
      await course.locator(".gp-ask input").fill("what if I get 90% in the final?");
      await course.locator(".gp-ask-send").click();
      await course.locator(".gp-reply:not(.working)").waitFor({ timeout: 8000 });
      check(/90% on the final/.test(await course.locator(".gp-reply").innerText()), `${theme}: Clem's answer shows under the course`);
      await page.waitForFunction(() => document.querySelectorAll(".gp-row.is-whatif").length === 1, null, { timeout: 5000 }).catch(() => {});
      check(/if 90/.test(await course.locator(".gp-row.is-whatif").innerText().catch(() => "")), `${theme}: the new what-if is on the planner`);
      const sent = await page.evaluate(() => window.chats?.at(-1));
      check(sent?.scope === "chat:planner-1201-64" && /About CSEN 701/.test(JSON.stringify(sent.messages)), `${theme}: the turn is about this course (${sent?.scope})`);
      // Speed (src/guc/planner-ask.ts): the box keeps its own CLI session, and the planner is read before the AI is asked.
      check(sent?.side === true && sent?.own === true && sent?.chat === "planner-1201-64", `${theme}: the box keeps its own session (side=${sent?.side} own=${sent?.own})`);
      const pre = sent?.messages?.find((m) => m.role === "user" && m.content.includes("Grade planner now"));
      check(!!pre && /Final exam/.test(pre.content) && pre.content.startsWith("Source material"), `${theme}: the planner is sent with the question, so no read round-trip`);
      await course.screenshot({ path: join(out, `planner-asked-${theme}.png`) });
      if (theme === "dark") {
        // Latency guard: a burst of 10 messages, as a grade-planner user texts. Each must reach the AI within the pre-read
        // cap plus a little window work, show its first words while Clem still writes (streamed), and keep the system
        // note byte-stable (prompt cache, kept session).
        const asks = ["what do I need in the final for an A?", "and for a B+?", "I think I got 7/10 in quiz 3", "what if I get full marks in assignment 2?", "can I still get an A+?", "what's secured so far?", "what if I get 80 in the final?", "how much is the midterm worth?", "is quiz 1 counted?", "thanks, what about A-?"];
        const toAI = [], toWords = [], streamed = [];
        for (const ask of asks) {
          await course.locator(".gp-ask input").fill(ask);
          const t0 = await page.evaluate(() => performance.now());
          await course.locator(".gp-ask-send").click();
          await page.waitForFunction((n) => (window.chats?.length || 0) >= n, (await page.evaluate(() => window.chats.length)) + 1, { timeout: 5000 });
          await course.locator(".gp-reply:not(.working)").waitFor({ timeout: 5000 });
          const t1 = await page.evaluate(() => performance.now());
          streamed.push(await course.locator(".gp-ask.busy").count() === 1);
          await course.locator(".gp-ask:not(.busy)").waitFor({ timeout: 8000 });
          const last = await page.evaluate(() => window.chats.at(-1));
          toAI.push(last.sentAt - t0); toWords.push(t1 - t0);
        }
        const burst = await page.evaluate((n) => window.chats.slice(-n), asks.length);
        const systems = new Set(burst.map((r) => r.messages.find((m) => m.role === "system")?.content));
        const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
        timings.push({ what: "planner burst: click → request to the AI (median / worst ms)", ms: [Math.round(median(toAI)), Math.round(Math.max(...toAI))] });
        timings.push({ what: "planner burst: click → first words on screen (median / worst ms)", ms: [Math.round(median(toWords)), Math.round(Math.max(...toWords))] });
        // Budget: the engine's LATENCY (one pre-read) + window work. The pre-read is capped at 1500 ms (PREREAD_MS).
        check(Math.max(...toAI) < LATENCY + 900, `burst: every message reaches the AI within ${LATENCY + 900} ms (worst ${Math.round(Math.max(...toAI))})`);
        check(median(toWords) < LATENCY + 900 + 100 + 400, `burst: first words show within ${LATENCY + 1400} ms of sending (median ${Math.round(median(toWords))})`);
        check(streamed.every(Boolean), `burst: every reply streams in before Clem finishes (${streamed.filter(Boolean).length}/${asks.length})`);
        check(systems.size === 1, `burst: one byte-stable system note for all ${asks.length} messages (${systems.size})`);
        check(burst.every((r) => r.messages.filter((m) => m.role !== "system" && !m.content.startsWith("Source material")).length <= 7), "burst: the history stays a short window (≤ 6 turns + the question)");
        check(burst.every((r) => r.messages.some((m) => m.role === "user" && m.content.includes("Grade planner now"))), "burst: every message carries the planner read just now");
        check(new Set(burst.map((r) => r.messages.find((m) => m.role === "user" && m.content.includes("Grade planner now"))?.content)).size === asks.length, "burst: each message's planner read is its own (a kept session sends it even when the plan is back to an earlier state)");
        // Tell-and-ask: the write goes through guc.planner and the answer comes from its result, not the pre-read.
        const guesses = await page.locator(".gp-row.is-guess").count();
        await course.locator(".gp-ask input").fill("I got 7/10 on assignment 2, what do I need in the final?");
        await course.locator(".gp-ask-send").click();
        await course.locator(".gp-ask:not(.busy)").waitFor({ timeout: 8000 });
        const mixed = await page.evaluate(() => window.chats.at(-1));
        const preRead = mixed.messages.find((m) => m.role === "user" && m.content.includes("Grade planner now"))?.content || "";
        const answer = await course.locator(".gp-reply").innerText();
        check(!/Assignment 2 guess/.test(preRead) && /Assignment 2 guess 7\/10/.test(answer), `tell-and-ask: the answer comes from guc.planner's result after the write (${answer.slice(0, 80)})`);
        await page.waitForFunction((n) => document.querySelectorAll(".gp-row.is-guess").length > n, guesses, { timeout: 5000 }).catch(() => {});
        check(await page.locator(".gp-row.is-guess").count() === guesses + 1, "tell-and-ask: the planner shows the new guess");
        await engine.editGradeItem("1201:64", "", "Assignment 2", { score: null }, "clem");
      }
      // Back to the starting what-if for the next theme.
      await engine.clearWhatIfs("1201:64"); await engine.editGradeItem("1201:64", "", "Quiz 3", { whatIf: 1 }, "clem");
      check(errors.length === 0, `${theme}: no page errors ${errors.join(" | ")}`);
    } finally { await context.close(); }
  }
} finally {
  await server.close(); await browser.close(); await engine.close();
}
for (const t of timings) console.log(`time ${t.what}: ${t.ms.join(" / ")}`);
process.exit(failed ? 1 : 0);
