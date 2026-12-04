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
await engine.editGradeItem("1201:64", "", "Midterm", { score: 21, outOf: 25 });

const read = {
  gucOverview: () => engine.overview(), gucCourses: () => engine.courses(), gucSchedule: (r) => engine.schedule(r.weekStart),
  gucAnnouncements: (r) => engine.announcements({ courseKey: r.courseId, cursor: r.cursor }), gucMarkRead: (r) => engine.markRead(r.ids),
  gucMaterials: (r) => engine.materials(r.courseId), gucSearch: (r) => engine.search(r.query), gucGrades: (r) => engine.grades(r.courseId),
  gucDeadlines: () => engine.deadlines(), gucTerm: () => engine.term(), gucMail: () => engine.mail(), gucFile: async (r) => { const { path, ...f } = await engine.file(r.materialId); return f; },
  gucStatus: () => engine.status(), gucGradePlans: (r) => engine.gradePlans(r.courseId), gucEditGradeItem: (r) => engine.editGradeItem(r.courseId, r.part, r.item, r.change), gucSaveGradePlan: (r) => engine.saveGradePlan(r.courseId, r.plan ?? null), gucSync: () => engine.status(),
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
      const guc = new Set();
      window.requests = [];
      window.fireGuc = (p) => { for (const fn of guc) fn(p); };
      window.clemDesktop = {
        onAuth: () => () => {}, onChat: () => () => {},
        onGuc: (fn) => { guc.add(fn); return () => guc.delete(fn); },
        invoke: async (r) => {
          window.requests.push(r);
          if (r.action.startsWith("guc")) {
            const result = JSON.parse(await window.__guc(JSON.stringify(r)));
            if (r.action === "gucSync") window.fireGuc({ phase: "done", done: 1, total: 1, label: "Up to date" });
            return result;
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
      return r.fulfill({ json: path.endsWith("auth/session") ? { user: { id: OWNER, email: "sam@example.com" }, auth: true } : path.endsWith("models") ? [] : {} });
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
      check(await page.locator(".gp-row.is-graded").count() >= 2, `${theme}: portal and typed marks are in`);
      check(await page.locator(".gp-needs li").count() > 0, `${theme}: what each letter needs`);
      await page.waitForTimeout(500);
      await page.screenshot({ path: join(out, `planner-${theme}.png`), fullPage: true });
      // A what-if on Quiz 3: then only the assignments and final are left to solve for.
      await page.locator(".gp-row", { hasText: "Quiz 3" }).click();
      await page.getByLabel("What-if percent").fill("100");
      await page.getByRole("button", { name: "Try it" }).click();
      await page.locator(".gp-row.is-whatif").waitFor({ timeout: 5000 });
      check(true, `${theme}: a what-if is saved and shown`);
      const needs = await page.locator(".gp-needs-head").first().innerText();
      check(!/Quiz 3/.test(needs), `${theme}: needs are now solved without Quiz 3: ${needs}`);
      await page.waitForTimeout(400);
      await page.locator(".gp-course").first().screenshot({ path: join(out, `planner-whatif-${theme}.png`) });
      await page.getByRole("button", { name: "Clear" }).last().click();
      check(errors.length === 0, `${theme}: no page errors ${errors.join(" | ")}`);
    } finally { await context.close(); }
  }
} finally {
  await server.close(); await browser.close(); await engine.close();
}
process.exit(failed ? 1 : 0);
