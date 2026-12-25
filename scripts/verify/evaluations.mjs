// The hub's Evaluations page (src/guc/Evaluations.tsx) in the real App over the real engine and the fake portal
// (tests/guc-fake.ts fakeEvaluations), dark and light: the closed transcript keeps its grades and GPA, one rating and the
// AI fill everything, Send sends, and the transcript opens again.
// Usage: node scripts/verify/evaluations.mjs [out-dir]
import { chromium } from "@playwright/test";
import { createServer } from "vite";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { mockLocalStorage } from "./fixture-local-storage.mjs";
import { Engine } from "../../desktop/engine/index.ts";
import { urls } from "../../core/guc/parse.ts";
import { fakeEvaluations, fakeGuc, fixture, host, noWait, site } from "../../tests/guc-fake.ts";

const out = process.argv[2] || process.env.CLEM_SHOTS || "test-results/evaluations";
await mkdir(out, { recursive: true });
const OWNER = "fixture-owner", state = { spaces: [], chats: [] };
const server = await createServer({ server: { host: "127.0.0.1", port: 5241, strictPort: true }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch();
let failed = false;
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) failed = true; };
try {
  for (const theme of ["dark", "light"]) {
    const ev = fakeEvaluations(), gate = { closed: false }, refuse = { gucEvaluation: theme === "light" ? 3 : 0, gucEvaluationSend: 0 };
    const guc = fakeGuc({ ...site(), ...ev.pages, [urls.transcript]: (r) => (gate.closed ? ev.pages[urls.transcript](r) : fixture("transcript").replace("</form>", '<span id="x_cmGpaLbl">2.08</span></form>')) });
    const ai = async (r) => (/evaluations as a draft/.test(r.system) ? JSON.stringify({ items: [{ item: 1, answers: [1, 5, 4, 3, 3], remark: "The lectures were clear and well paced." }, { item: 2, answers: [3, 2, 3, 3, 4] }, { item: 3, answers: [2] }, { item: 4, answers: [2] }] }) : "{}");
    const engine = await Engine.open(OWNER, { ...host(), complete: ai }, { http: guc.http, sleep: noWait, memory: true, jobs: false });
    await engine.connect("student.name", "secret");
    for (let i = 0; i < 3; i++) await engine.sync();
    gate.closed = true;
    await engine.sync();
    const read = { gucOverview: () => engine.overview(), gucCourses: () => engine.courses(), gucGrades: (r) => engine.grades(r.courseId), gucTerm: () => engine.term(), gucGradePlans: (r) => engine.gradePlans(r.courseId), gucDeadlines: () => engine.deadlines(), gucStatus: () => engine.status(), gucSync: () => engine.status(), gucLinks: () => engine.links(), gucNewCourses: () => engine.newCourses(),
      gucEvaluations: () => engine.evaluations(), gucEvaluation: (r) => engine.evaluation(r.kind, r.id), gucEvaluationsFill: (r) => engine.fillEvaluations(r.items, r.say), gucEvaluationSend: (r) => engine.sendEvaluation(r.kind, r.id, r.answers, r.remark), gucTranscriptNow: () => engine.transcriptNow() };
    const context = await browser.newContext({ viewport: { width: 1360, height: 900 } }), page = await context.newPage(), errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.exposeFunction("__guc", async (json) => { const r = JSON.parse(json); await new Promise((d) => setTimeout(d, 60)); try { const f = read[r.action]; if (refuse[r.action] > 0) { refuse[r.action]--; throw Error("GUC isn't answering right now."); } return JSON.stringify({ ok: f ? (await f(r)) ?? null : null }); } catch (e) { return JSON.stringify({ error: e.message }); } });
    await page.addInitScript(({ theme, courses }) => {
      try { localStorage.setItem("clem-theme", theme); localStorage.setItem("clem-gpa-ifs:fixture-owner", JSON.stringify(courses)); } catch {}
      window.clemDesktop = { onAuth: () => () => {}, onChat: () => () => {}, onGuc: () => () => {}, invoke: async (r) => {
        if (r.action.startsWith("guc")) { const x = JSON.parse(await window.__guc(JSON.stringify(r))); if (x.error) throw Error(x.error); return x.ok; }
        if (r.action === "folders") return [];
        if (r.action === "memoryList") return { enabled: true, records: [] };
        if (r.action === "essentialSync") return { skills: r.skills, notes: r.notes };
        if (r.action === "providerAccounts") return { accounts: [], active: null, autoSwitch: false };
        return {};
      } };
    }, { theme, courses: { "1201:64": { grade: "A-", hours: 6 } } });
    await page.route("**/fixture", (r) => r.fulfill({ contentType: "text/html", body: '<!doctype html><div class="desktop-titlebar"></div><div class="desktop-content"><div id="root"></div></div><link rel="stylesheet" href="/src/type.css"><link rel="stylesheet" href="/src/style.css"><link rel="stylesheet" href="/src/revamp.css"><link rel="stylesheet" href="/src/production.css"><link rel="stylesheet" href="/src/popups.css"><link rel="stylesheet" href="/src/desktop/desktop.css">' }));
    await page.route("**/api/**", (r) => {
      const path = new URL(r.request().url()).pathname;
      if (path.includes("/api/local/")) return r.fallback();
      return r.fulfill({ json: path.endsWith("auth/session") ? { user: { id: OWNER, email: "sam@example.com" }, auth: true } : path.endsWith("models") ? [{ id: "codex", name: "Codex", connected: true }] : {} });
    });
    await mockLocalStorage(page);
    const boot = async (hash) => {
      await page.goto("http://127.0.0.1:5241/fixture");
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
    await boot("/app/guc/transcript");
    const row = page.locator(".ev-row"), states = () => page.locator(".ev-state").allInnerTexts();
    await page.locator(".gt-closed").waitFor({ timeout: 20000 });
    check(/2\.08/.test(await page.locator(".gt-total").first().innerText()), `${theme}: the GPA stays while GUC holds the transcript`);
    check(await page.locator(".gt-total.is-if").count() === 1, `${theme}: the new GPA with the ifs shows: ${(await page.locator(".gt-totals").innerText()).replace(/\s+/g, " ")}`);
    check(await page.locator(".gt-sem").count() >= 3, `${theme}: the earlier semesters stay (${await page.locator(".gt-sem").count()})`);
    check(await page.locator(".ev").count() === 0, `${theme}: the transcript itself has no evaluations`);
    await page.screenshot({ path: join(out, `transcript-${theme}.png`) });
    const nav = await page.locator(".gh-nav button:not(.gh-course) span:first-of-type").allInnerTexts();
    check(nav.slice(-3).join() === "Transcript,Evaluations,Mail", `${theme}: Evaluations sits between Transcript and Mail (${nav.join()})`);
    await page.locator(".gt-closed button").click();
    await page.locator(".ev-fill").waitFor({ timeout: 20000 });
    check(await page.locator('.gh-nav [aria-current="page"]').innerText() === "Evaluations" && (await page.locator(".gh-head h1").innerText()) === "Evaluations", `${theme}: the transcript's link opens it`);
    check(await page.locator(".ev h2").innerText().then((t) => t.replace(/\s+/g, " ")) === "Courses and staff 4 to do" && await page.evaluate(() => { const h = document.querySelector(".ev h2").getBoundingClientRect(), l = document.querySelector(".ev-list").getBoundingClientRect(); return h.bottom <= l.top && l.top - h.bottom < 12; }), `${theme}: the list's own header says how many are left`);
    await page.waitForFunction(() => { const s = [...document.querySelectorAll(".ev-state")]; return s.length === 4 && s.every((x) => x.textContent === "To do"); }, null, { timeout: 20000 }).catch(() => {});
    check(await row.count() === 4 && await page.locator(".ev-send .strong").isDisabled(), `${theme}: two courses, a doctor and a TA to do, nothing to send yet`);
    check(await page.evaluate(() => { const box = (s) => document.querySelector(s).getBoundingClientRect(), a = box(".ev .gh-seg"), b = box(".ev-list"), l = [...document.querySelectorAll(".ev .gh-seg button")].at(-1).getBoundingClientRect(); return Math.abs(a.left - b.left) < 1 && Math.abs(a.right - b.right) < 1 && a.right - l.right < 6; }), `${theme}: the ratings are as wide as the list below`);
    await page.screenshot({ path: join(out, `closed-${theme}.png`), fullPage: true });
    await page.locator(".ev .gh-seg button", { hasText: /^Agree$/ }).click();
    check((await states()).every((s) => s === "Ready"), `${theme}: one rating fills everything`);
    check(await page.locator('.ev .gh-seg [aria-pressed="true"]').innerText() === "Agree", `${theme}: the rating shows as chosen`);
    await page.locator(".ev .gp-ask input").fill("Math was great");
    await page.locator(".ev-ai").click();
    await page.locator(".ev .gp-reply").waitFor();
    check(/clear and well paced/.test(await row.first().innerText()) && ev.posts.length === 0, `${theme}: the AI's draft shows its comment and nothing is sent`);
    await row.first().click();
    check(await page.locator(".ev-form fieldset").count() === 5 && await page.locator(".ev-form input:checked").count() === 5, `${theme}: an opened one shows its answers`);
    await page.screenshot({ path: join(out, `filled-${theme}.png`), fullPage: true });
    await page.locator(".ev-form fieldset").first().locator("label").nth(2).click();
    if (theme === "light") { await page.setViewportSize({ width: 560, height: 900 }); await page.waitForTimeout(250); check(await page.evaluate(() => document.querySelector(".ev").scrollWidth <= document.querySelector(".ev").clientWidth + 1), "narrow: nothing runs out of the section"); await page.screenshot({ path: join(out, "narrow.png"), fullPage: true }); await page.setViewportSize({ width: 1360, height: 900 }); }
    // The courses first, one by one: GUC opens the transcript, and the staff stay in front of the student.
    const one = page.locator(".ev-form .lib-btn");
    await one.click();
    await page.waitForFunction(() => document.querySelectorAll(".ev-state.is-done").length === 1);
    // The doctor, with an answer changed by hand, is open again while the last course goes: the transcript opening leaves
    // that rating where it is.
    const answers = () => page.locator(".ev-form input:checked").evaluateAll((l) => l.map((i) => i.closest("label").innerText).join());
    await row.nth(2).click(); await page.locator(".ev-form fieldset").first().locator("label").nth(1).click();
    const rating = await answers(), who = await row.nth(2).innerText();
    await row.nth(1).click(); await one.click(); await row.nth(2).click();
    await page.getByText("Your transcript is open. 2 still to do.").waitFor({ timeout: 20000 });
    await page.waitForTimeout(600);
    check(!!rating && await page.locator(".ev-form").count() === 1 && await answers() === rating && await row.nth(2).getAttribute("aria-expanded") === "true" && await row.nth(2).innerText() === who, `${theme}: the staff rating being filled in stays open with its answers`);
    check((await states()).join() === "Done,Done,Ready,Ready", `${theme}: the doctor and the TA are still filled in`);
    await page.screenshot({ path: join(out, `staff-${theme}.png`), fullPage: true });
    // Light: GUC errs on the first ones, as it does with many at once; the page waits and sends them by itself.
    if (theme === "light") refuse.gucEvaluationSend = 2;
    await page.locator(".ev-send .strong").click();
    if (theme === "light") { await page.getByText("GUC didn't take 2. Trying again…").waitFor({ timeout: 10000 }); check(ev.posts.length === 2, "light: refused ones are waited for"); await page.screenshot({ path: join(out, "again-light.png"), fullPage: true }); }
    await page.waitForFunction(() => !document.querySelector(".ev-send"), null, { timeout: 20000 });
    check(ev.posts.length === 4 && Object.entries(ev.posts[0].form).find(([k]) => k.endsWith("ctl00$grade"))[1] === "3", `${theme}: all four sent, with the answer changed by hand`);
    await page.waitForTimeout(500);
    check(!(await engine.term()).evaluate && !/keeps your transcript closed/.test(await page.locator(".ev").innerText()), `${theme}: the transcript is open again`);
    await page.screenshot({ path: join(out, `sent-${theme}.png`), fullPage: true });
    await page.locator(".gh-nav button", { hasText: "Transcript" }).click();
    await page.locator(".gt-sem").first().waitFor();
    check(await page.locator(".gt-closed").count() === 0, `${theme}: the transcript no longer says it is closed`);
    check(!errors.length, `${theme}: no page errors ${errors.join("; ")}`);
    await context.close(); await engine.close();
  }
} finally { await browser.close(); await server.close(); }
process.exit(failed ? 1 : 0);
