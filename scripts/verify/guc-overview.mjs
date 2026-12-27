// The GUC hub's overview, transcript, subject pages and composer against the real App, dark and light,
// wide and narrow. With CLEM_GUC_SNAPSHOT (a copy of an engine's engine-snapshot.tar.gz) it draws that person's own
// data; keep those screenshots on their PC. Nothing here reaches GUC or sends anything.
// Usage: node scripts/verify/guc-overview.mjs [out-dir]   (screenshots are <page>-*.png)
import { chromium } from "@playwright/test";
import { createServer } from "vite";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { mockLocalStorage } from "./fixture-local-storage.mjs";
import { EWS_URL } from "../../core/guc/ews.ts";
import { weekStart } from "../../core/guc/hub.ts";
import { openPglite } from "../../desktop/engine/db.ts";
import { Engine } from "../../desktop/engine/index.ts";
import { fakeGuc, fakeMailbox, host, noWait, site } from "../../tests/guc-fake.ts";

const out = process.argv[2] || process.env.CLEM_SHOTS || "test-results/guc-overview", snapshot = process.env.CLEM_GUC_SNAPSHOT;
await mkdir(out, { recursive: true });
const pages = site(), at = (h) => new Date(Date.now() - h * 36e5).toISOString();
pages[EWS_URL] = fakeMailbox([{ id: "A", subject: "Room change for tomorrow's tutorial", from: "Omar Adel", at: at(3), body: "The tutorial moves to C7.203 tomorrow." }, { id: "B", subject: "Library opening hours", from: "GUC Library", at: at(30), body: "The library closes at 18:00 this week.", read: true }]);
const http = fakeGuc(pages).http;
let OWNER = "fixture-owner", engine;
if (snapshot) {
  const opened = await openPglite(undefined, await readFile(snapshot));
  OWNER = (await opened.db.query("select owner_id from guc_account limit 1"))[0].owner_id;
  engine = await Engine.open(OWNER, host(), { backend: opened.backend, http, sleep: noWait, jobs: false });
} else {
  engine = await Engine.open(OWNER, host(), { http, sleep: noWait, memory: true, jobs: false });
  await engine.connect("student.name", "secret");
}
// Staff as the composer gets them when the portal's list can't be read: the names on the marks. Addresses are made up.
const people = async () => { const [cs, week, term] = [await engine.courses(), await engine.schedule(weekStart(Date.now())), await engine.term()]; return engine.people.teaching({ courses: cs.filter((c) => c.active).map(({ key, code }) => ({ key, code })), slots: week.slots, coursework: term.coursework }); };
// This term's plans: a mark or two each, so the transcript's box has something to follow. Invented, on this copy only.
const term = (await engine.courses()).filter((c) => c.active);
for (const [i, c] of term.slice(0, 3).entries()) {
  await engine.saveGradePlan(c.key, { parts: [{ name: "Quizzes", weight: 20, count: 2 }, { name: "Midterm", weight: 30 }, { name: "Final exam", weight: 50 }] }, "clem");
  await engine.editGradeItem(c.key, "", "Quiz 1", { whatIf: [0.8, 0.9, 0.7][i] }, "clem"); await engine.editGradeItem(c.key, "", "Midterm", { whatIf: [0.78, 0.86, 0.74][i] }, "clem");
}
// What the "AI" answers in the transcript's box: follow the planner, with hours for every subject; then one changed freely.
const gpaBlock = (courses) => "\n\n```gpa\n" + JSON.stringify({ courses }) + "\n```";
const gpaSync = "Synced the three subjects in your planner. The hours come from the same courses last year; tell me if one is off." + gpaBlock(Object.fromEntries(term.slice(0, 3).map((c, i) => [c.code, { grade: "planner", hours: [4, 5, 6][i] }])));
const gpaChange = `Set ${term[3].code} to an A-. I don't know its credit hours; how many is it?` + gpaBlock({ [term[3].code]: { grade: "A-" } });
const sent = []; let failNext = false;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const read = {
  gucOverview: async () => ({ ...(await engine.overview()), connected: true }), // a copied database has no sign-in
  gucCourses: () => engine.courses(), gucSchedule: (r) => engine.schedule(r.weekStart), gucAnnouncements: (r) => engine.announcements({ courseKey: r.courseId, cursor: r.cursor }),
  gucMaterials: (r) => engine.materials(r.courseId), gucSearch: (r) => engine.search(r.query), gucGrades: (r) => engine.grades(r.courseId), gucGradePlans: (r) => engine.gradePlans(r.courseId), gucDeadlines: () => engine.deadlines(), gucTerm: () => engine.term(),
  gucMailFolders: () => [{ id: "inbox", name: "Inbox", unread: 1 }], gucMailPage: () => ({ items: [{ id: "A", subject: "Room change for tomorrow's tutorial", from: "Omar Adel <omar.adel@example.com>", to: "", received: at(3), preview: "The tutorial moves to C7.203 tomorrow.", read: false, attachments: false }] }),
  gucMailOpen: () => ({ id: "A", subject: "Room change", from: "Omar Adel <omar.adel@example.com>", to: ["You"], cc: [], received: at(3), html: "<p>The tutorial moves to C7.203 tomorrow.</p>", files: [], remote: 0, opened: false }),
  gucStatus: () => engine.status(), gucSync: async () => { await wait(400); return engine.status(); }, gucSubject: (r) => engine.subject(r.subjectId), gucLinks: () => [], gucNewCourses: () => [],
  gucPeople: people, gucDirectory: async (r) => { await wait(300); return /nour/i.test(r.query) ? [{ name: "Nour Example", email: "nour.example@example.com", title: "Teaching Assistant" }] : []; },
  gucAddress: async (r) => { await wait(500); return { name: r.name, email: r.name.toLowerCase().replace(/[^a-z ]/g, "").trim().split(" ").slice(0, 2).join(".") + "@example.com" }; },
  gucMailAbout: async (r) => { await wait(300); return r.id === "abc123" ? { from: "Omar Adel <omar.adel@example.com>", subject: "Room change for tomorrow's tutorial", received: at(3) } : null; },
  gucMailSend: async (r) => { await wait(300); if (failNext) { failNext = false; throw Error("GUC didn't confirm that this was sent. Look in your Sent folder before you send it again."); } sent.push(r); return { ok: true }; },
  gucMarkRead: () => ({}), gucMarkAllRead: () => ({}), gucGradesSeen: () => ({}),
};
const PORT = 5236, server = await createServer({ server: { host: "127.0.0.1", port: PORT, strictPort: true, fs: { strict: false } }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch();
let failed = false;
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) failed = true; };
const subjects = (await engine.courses()).filter((c) => c.active).slice(0, 2).map((c, i) => ({ id: "s" + i, name: c.name, kind: "subject", description: c.code, memory: "", sources: [] }));

const block = (card) => "```clem-card\n" + JSON.stringify({ type: "email", ...card }) + "\n```";
const someone = (await people()).people.find((p) => p.yours)?.name || "Nour Example";
const chats = [{ id: "main-fixture", kind: "main", title: "Clem", titled: true, renamed: true, pinned: true, spaceId: null, updated: Date.now() - 36e5, messages: [
  { id: "u1", role: "user", content: "write to the library asking about the hall", at: Date.now() - 4e6 }, { id: "a1", role: "assistant", content: "Here's a draft.\n\n" + block({ to: ["Nobody At All"], subject: "Hall", body: "Hello,\n\nIs the hall free?" }), at: Date.now() - 39e5 },
  { id: "u3", role: "user", content: "tell Omar thanks", at: Date.now() - 38.5e5 }, { id: "a3", role: "assistant", content: "This is a reply to Omar's email.\n\n" + block({ reply: "abc123", to: ["Omar Adel <omar.adel@example.com>"], subject: "Re: Room change for tomorrow's tutorial", body: "Thank you for telling us." }), at: Date.now() - 38e5 },
  { id: "u2", role: "user", content: "email my TA and ask if I can come to another lab this week", at: Date.now() - 37e5 }, { id: "a2", role: "assistant", content: "Here's the email. Read it over, then press Send when you're happy with it.\n\n" + block({ to: [someone], subject: "Joining another lab this week", body: "Hello,\n\nI have an exam at the same time as my lab this week. Could I join one of your other groups instead?\n\nBest regards,\nSam" }), at: Date.now() - 36e5 }] }];

async function open(theme, size) {
  const context = await browser.newContext({ viewport: size, timezoneId: "Africa/Cairo" }), page = await context.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|net::ERR|\[vite\]|WebSocket/.test(m.text())) page.errors.push(m.text().slice(0, 300)); });
  await page.exposeFunction("__guc", async (json) => { const r = JSON.parse(json); try { return JSON.stringify({ ok: (await read[r.action]?.(r)) ?? null }); } catch (e) { return JSON.stringify({ error: e.message }); } });
  await page.addInitScript(({ theme, gpaSync, gpaChange }) => {
    const chat = new Set(); window.chats = [];
    try { localStorage.setItem("clem-theme", theme); } catch {}
    window.clemDesktop = { onAuth: () => () => {}, onChat: (fn) => { chat.add(fn); return () => chat.delete(fn); }, onGuc: () => () => {},
      invoke: async (r) => { if (r.action.startsWith("guc")) { const a = JSON.parse(await window.__guc(JSON.stringify(r))); if (a.error) throw Error(a.error); return a.ok; } if (r.action === "chat") { window.chats.push(r); const text = /sync from/i.test(r.messages.at(-1).content) ? gpaSync : gpaChange; setTimeout(() => { for (const fn of chat) { fn({ id: r.id, type: "delta", text }); fn({ id: r.id, type: "done" }); } }, 400); return {}; }
        return r.action === "folders" ? [] : r.action === "memoryList" ? { enabled: true, records: [] } : r.action === "essentialSync" ? { skills: r.skills, notes: r.notes } : r.action === "providerAccounts" ? { accounts: [], active: null, autoSwitch: false } : {}; } };
  }, { theme, gpaSync, gpaChange });
  await page.route("**/fixture", (r) => r.fulfill({ contentType: "text/html", body: '<!doctype html><div class="desktop-titlebar"></div><div class="desktop-content"><div id="root"></div></div>' + ["type", "style", "revamp", "production", "popups", "desktop/desktop"].map((f) => `<link rel="stylesheet" href="/src/${f}.css">`).join("") }));
  await page.route("**/api/**", (r) => { const path = new URL(r.request().url()).pathname; return path.includes("/api/local/") ? r.fallback() : r.fulfill({ json: path.endsWith("auth/session") ? { user: { id: OWNER, email: "sam@example.com" }, auth: true } : path.endsWith("models") ? [{ id: "claude:test", name: "Test", provider: "claude", connected: true }] : {} }); });
  await mockLocalStorage(page);
  await page.goto(`http://127.0.0.1:${PORT}/fixture`);
  await page.evaluate(async ({ owner, subjects, chats }) => {
    const { default: R } = await import("/@react-refresh"); R.injectIntoGlobalHook(window);
    window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => (t) => t; window.__vite_plugin_react_preamble_installed__ = true;
    const store = await import("/src/store.ts"); store.setStorageNamespace(owner); await store.saveState({ ...store.emptyState, spaces: subjects, chats });
    location.hash = "/app/guc";
    const { default: React } = await import("/node_modules/.vite/deps/react.js"), { default: D } = await import("/node_modules/.vite/deps/react-dom_client.js"), { default: App } = await import("/src/App.tsx");
    D.createRoot(document.getElementById("root")).render(React.createElement(App));
  }, { owner: OWNER, subjects, chats });
  await page.locator(".go-track li, .go-none").first().waitFor({ timeout: 30000 }).catch(async (e) => { await page.screenshot({ path: join(out, "stuck.png") }); console.log(page.errors); throw e; });
  await page.waitForTimeout(1500);
  return page;
}
/** Nothing on the page is wider than its box, and no line of it is cut off at the window's edge. */
const overflow = (page) => page.evaluate(() => { const w = document.querySelector(".gh"); return w.scrollWidth > w.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth + 1; });
const inside = (page, sel) => page.locator(sel).evaluate((e) => { const r = e.getBoundingClientRect(); return r.bottom <= innerHeight && r.right <= innerWidth && r.top >= 0; });
const go = async (page, path) => { await page.evaluate((p) => { location.hash = p; }, path); await page.waitForTimeout(700); };

try {
  for (const theme of ["dark", "light"]) {
    const page = await open(theme, { width: 1440, height: 900 }), n = theme;
    const shot = (name) => page.screenshot({ path: join(out, `${name}-${theme}.png`) });
    const key = (await engine.courses()).find((c) => c.active && c.materials)?.key || (await engine.courses()).find((c) => c.active).key;
    await shot("overview");
    check(!(await overflow(page)), `${n}: the overview fits the window`);
    for (const [name, path] of [["schedule", "/app/guc/schedule"], ["announcements", "/app/guc/announcements"], ["files", "/app/guc/cms/" + encodeURIComponent(key)], ["teachers", `/app/guc/subject/${encodeURIComponent(key)}/people`], ["grades", `/app/guc/subject/${encodeURIComponent(key)}/grades`], ["attendance", `/app/guc/subject/${encodeURIComponent(key)}/attendance`], ["upcoming", "/app/guc/deadlines"], ["exams", "/app/guc/exams"], ["old-grades", "/app/guc/grades"], ["old-planner", "/app/guc/planner/" + encodeURIComponent(key)], ["old-attendance", "/app/guc/attendance"], ["transcript", "/app/guc/transcript"], ["mail", "/app/guc/mail"]]) {
      await go(page, path);
      check(await page.locator(".guc-panel").count() === 1 && !(await page.locator(".guc-problem").count()) && !(await overflow(page)), `${n}: ${name} opens and fits`);
      check(await page.getByRole("button", { name: "New email" }).count() === (name === "mail" ? 1 : 0), `${n}: New email ${name === "mail" ? "is on" : "isn't on"} ${name}`);
      await shot(name);
    }
    // A class on the overview opens its subject.
    await go(page, "/app/guc"); const lesson = page.locator(".go-class:not(:disabled)").first();
    if (await lesson.count()) { await lesson.click(); check(/\/cms\//.test(await page.evaluate(() => location.hash)), `${n}: a class opens its subject`); }
    // Grades of one subject → grades of the next, in one tap.
    await go(page, `/app/guc/subject/${encodeURIComponent(key)}/grades`);
    await page.locator(".gh-course:not(.active)").first().click();
    check(/\/subject\/.+\/grades$/.test(await page.evaluate(() => location.hash)), `${n}: another subject keeps the view being looked at`);
    check(!(await page.locator(".gh-side button", { hasText: /^Grades/ }).count()), `${n}: no Grades page of its own`);
    // Each part of a subject's grades is there, and the transcript has letters for past semesters and this one's subjects.
    for (const c of (await engine.courses()).filter((c) => c.active)) {
      await go(page, `/app/guc/subject/${encodeURIComponent(c.key)}/grades`);
      check(await page.locator(".cg-main tr").count() === 1 && !(await page.getByText("Final grade", { exact: true }).count()) && await page.getByRole("region", { name: "Coursework" }).count() === 1 && await page.locator(".gp-course").count() === 1 && !(await overflow(page)), `${n}: ${c.code} has its midterm, coursework and planner, and no final grade (that's on the transcript)`);
      await shot("grades-" + c.code.replace(" ", ""));
    }
    await go(page, "/app/guc/transcript");
    const letters = await page.locator(".gt-sem td.is-mark").allTextContents(), finals = (await engine.grades()).filter((g) => g.letter);
    check(letters.length === finals.length && letters.every((l) => /^[A-F][+-]?$/.test(l)), `${n}: every final grade shows its letter (${letters.length})`);
    check(await page.locator(".gt-sem td.is-open").count() > 0, `${n}: this semester's subjects wait on the transcript`);
    // The box: follow the planner, then change anything; the real GPA stays as it is beside it.
    const real = await page.locator(".gt-total:not(.is-if) strong").innerText(), box = page.getByRole("textbox", { name: "Ask Clem about this term's GPA" });
    check(await page.locator(".gt-total.is-if").count() === 0 && await box.count() === 1, `${n}: nothing is assumed until the person says so`); await shot("gpa-before");
    await box.fill("Sync from my grade planner"); await box.press("Enter"); await page.locator(".gt-total.is-if").waitFor();
    check(await page.locator(".gt-sem td.is-if").count() === 3 && await page.locator(".gt-total:not(.is-if) strong").innerText() === real, `${n}: synced subjects show their if, the real GPA stays`); await page.waitForTimeout(400); await shot("gpa-synced");
    check(/highest possible/.test(await page.evaluate(() => JSON.stringify(window.chats.at(-1).messages))) && !/```/.test(await page.locator(".gs").innerText()), `${n}: Clem gets the planner's numbers, and its block isn't shown`);
    await box.fill("I'll get an A- in " + term[3].code);
    // BUG-343: with words in the box the send arrow stands out from its button, on the pixels drawn.
    const shotOf = (await page.locator(".gp-ask-send").screenshot()).toString("base64"), arrow = await page.evaluate(async (png) => {
      const image = new Image(); image.src = "data:image/png;base64," + png; await image.decode();
      const c = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }), g = c.getContext("2d"); g.drawImage(image, 0, 0);
      // The middle of the button: its fill and the arrow on it, without the rounded corners.
      const m = 6, d = g.getImageData(m, m, c.width - 2 * m, c.height - 2 * m).data, lum = [];
      for (let i = 0; i < d.length; i += 4) { const [r, gr, b] = [d[i], d[i + 1], d[i + 2]].map((v) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); lum.push(0.2126 * r + 0.7152 * gr + 0.0722 * b); }
      const fill = [...lum].sort((a, b) => a - b)[lum.length >> 1]; // most of it is fill
      return Math.max(...lum.map((l) => (Math.max(l, fill) + 0.05) / (Math.min(l, fill) + 0.05)));
    }, shotOf);
    check(arrow >= 3, `${n}: the send arrow can be seen while typing (contrast ${arrow.toFixed(1)})`);
    await box.press("Enter"); await page.locator(".gs-note").waitFor(); await page.waitForTimeout(300); await shot("gpa-changed");
    check(await page.locator(".gt-sem td.is-if").count() === 4 && !(await overflow(page)), `${n}: any subject can be given any grade; one without hours is named, not counted`);
    await go(page, "/app/guc/schedule"); await go(page, "/app/guc/transcript");
    check(await page.locator(".gt-sem td.is-if").count() === 4, `${n}: the grades are kept`);
    await page.getByRole("button", { name: "Clear the grades you expect" }).click();
    check(await page.locator(".gt-total.is-if").count() === 0 && await page.locator(".gt-total:not(.is-if) strong").innerText() === real, `${n}: the reset clears them`);
    // The side stays exactly where it is while the page scrolls.
    await go(page, "/app/guc/announcements"); await page.setViewportSize({ width: 1440, height: 480 }); await page.waitForTimeout(400);
    const place = () => page.locator(".gh-side").evaluate((e) => { const r = e.getBoundingClientRect(); return { top: r.top, inside: r.bottom <= innerHeight }; }), at0 = await place();
    const tops = await page.evaluate(async () => { let e = document.querySelector(".gh"); while (e && !(/(auto|scroll)/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 100)) e = e.parentElement; const out = []; for (const y of [5, 15, 30, 60, 100, 420, 1e6]) { e.scrollTop = y; await new Promise(requestAnimationFrame); out.push([e.scrollTop, document.querySelector(".gh-side").getBoundingClientRect().top]); } return out; });
    check(tops.at(-2)[0] === 420 && tops.at(-1)[0] > 420 && tops.every(([, y]) => Math.abs(y - at0.top) < 0.6) && at0.inside, `${n}: the side doesn't move when the page scrolls, and fits a short window ${JSON.stringify(tops)}`); await shot("side-scrolled");
    await page.setViewportSize({ width: 1440, height: 900 }); await go(page, "/app/guc/transcript");
    // Find
    await page.getByRole("combobox", { name: "Find in GUC" }).fill("trans"); await page.waitForTimeout(600); await shot("find");
    await page.keyboard.press("Enter");
    check((await page.evaluate(() => location.hash)).endsWith("/transcript"), `${n}: the find box goes to a page`);
    // Composer
    await go(page, "/app/guc/mail");
    await page.getByRole("button", { name: "New email" }).click();
    await page.waitForTimeout(700); await shot("compose-to");
    check(await inside(page, ".gm-menu"), `${n}: the suggestions stay inside the window`);
    const to = page.locator(".gm").getByRole("combobox"), option = page.locator(".gm-menu [role=option]");
    if (await option.count()) { await option.first().click(); await page.locator(".gm-chip.is-finding").waitFor({ state: "detached" }); }
    else { await to.fill("ta@example.com"); await to.press("Enter"); }
    check(await page.locator(".gm-chip small, .gm-chip b").filter({ hasText: "@example.com" }).count() > 0, `${n}: someone picked gets their address`);
    const send = page.getByRole("button", { name: "Send", exact: true });
    check(await send.isDisabled(), `${n}: an empty email can't be sent`);
    check(await page.locator(".gm .gm-ask, .gm .icon-spark").count() === 0, "Manual composer has no AI shortcut");
    await page.locator(".gm-body").fill("Could I join another tutorial this week?\n\nBest regards,\nSam");
    await shot("compose-written");
    check(sent.length === 0, `${n}: writing it sends nothing`);
    await go(page, "/app/guc/schedule");
    check((await page.locator(".gm-body").inputValue()).includes("Best regards"), `${n}: the email stays while moving around`);
    // In another tab the email is out of sight and still there on the way back.
    await page.locator(".tab-new").click(); await page.waitForTimeout(500); await shot("compose-other-tab");
    check(await page.locator(".gm:visible").count() === 0, `${n}: another tab doesn't show the GUC tab's email`);
    await page.locator(".tab-open").first().click(); await page.waitForTimeout(500);
    check(await page.locator(".gm:visible").count() === 1 && (await page.locator(".gm-body:visible").inputValue()).includes("Best regards"), `${n}: the email is there again in the GUC tab`);
    await page.locator(".tab-close").last().click(); await page.waitForTimeout(300);
    await page.getByRole("button", { name: "Close and keep the draft" }).click(); await go(page, "/app/guc/mail");
    await page.getByRole("button", { name: "Open draft" }).click();
    check((await page.locator(".gm-body").inputValue()).includes("Best regards"), `${n}: a closed draft opens again from Mail`);
    failNext = true; await send.click(); await page.locator(".gm-error").waitFor(); await shot("compose-failed");
    check(sent.length === 0 && (await page.locator(".gm-body").inputValue()).length > 0, `${n}: a failed send keeps the email`);
    await send.dblclick(); await page.locator(".gm").waitFor({ state: "detached" });
    check(sent.length === 1, `${n}: Send sends it once`); sent.length = 0;
    // An email Clem drafted in the main thread: read there, its address found, sent by the press on Send and only then.
    await go(page, "/app"); await page.locator(".sidebar").getByRole("button", { name: "Clem", exact: true }).first().click().catch(() => {});
    const card = page.locator(".email-card").last();
    await card.waitFor({ timeout: 8000 }); await card.locator(".gm-chip small", { hasText: "@example.com" }).first().waitFor();
    await card.scrollIntoViewIfNeeded(); await page.waitForTimeout(500); await shot("thread-draft");
    check(sent.length === 0 && /@example\.com/.test(await card.innerText()), `${n}: the draft shows who it goes to and sends nothing by itself`);
    const unsure = page.locator(".email-card").first();
    check(await unsure.getByRole("button", { name: "Send" }).isDisabled(), `${n}: an email with no address can't be sent`);
    // Changed in its own box: the text, the subject, someone added and taken out again.
    const text = card.getByRole("textbox", { name: "Message" }), subject = card.getByRole("textbox", { name: "Subject" }), who = card.getByRole("combobox");
    await text.fill("Hello,\n\nCould we meet on Sunday instead?\n\nSam"); await subject.fill("Meeting on Sunday");
    await who.fill("nour@example.com"); await page.waitForTimeout(500); await shot("thread-to"); await who.press("Enter");
    await card.locator(".gm-chip").nth(1).waitFor(); check(await card.locator(".gm-chip").count() === 2 && /Sunday instead/.test(await text.inputValue()), `${n}: someone can be added without losing the text`);
    await card.getByRole("button", { name: "Remove nour@example.com" }).click(); await page.waitForTimeout(900); await shot("thread-edit");
    check(await card.locator(".gm-chip").count() === 1 && await subject.inputValue() === "Meeting on Sunday", `${n}: and taken out again`);
    check(await page.evaluate(async () => { const s = await import("/src/store.ts"); for (let i = 0; i < 20; i++) { if (JSON.stringify(await s.loadState()).includes("Sunday instead")) return true; await new Promise((r) => setTimeout(r, 250)); } return false; }), `${n}: what was typed is kept with the message`);
    failNext = true; await card.getByRole("button", { name: "Send" }).click(); await card.locator(".email-error").waitFor();
    check(sent.length === 0, `${n}: a send that fails says so and can be tried again`); await shot("thread-failed"); const left = (await card.boundingBox()).x;
    await card.getByRole("button", { name: "Send" }).dblclick(); await page.locator(".email-card", { hasText: "Email sent" }).waitFor();
    check(sent.length === 1 && sent[0].to[0].endsWith("@example.com") && /Sunday instead/.test(sent[0].body) && sent[0].subject === "Meeting on Sunday", `${n}: Send in the thread sends what the card shows, once`); await page.waitForTimeout(900); await shot("thread-sent");
    check(Math.abs((await card.boundingBox()).x - left) < 2, `${n}: a double press on Send opens nothing else`);
    check(await page.evaluate(async () => { const s = await import("/src/store.ts"); for (let i = 0; i < 20; i++) { const x = await s.loadState(); if (JSON.stringify(x).includes('"status":"applied"')) return true; await new Promise((r) => setTimeout(r, 250)); } return false; }), `${n}: sent is kept with the message`);
    sent.length = 0;
    // A drafted reply says which mail it answers, and goes out as one; the other says it is new.
    check(/New email/.test(await unsure.innerText()), `${n}: a draft that answers nothing says New email`);
    const answer = page.locator(".email-card", { hasText: "Thank you for telling us" }).or(page.locator(".email-card:has(.email-kind b)")).first();
    await answer.locator(".email-kind b", { hasText: "Room change" }).waitFor(); await answer.scrollIntoViewIfNeeded(); await page.waitForTimeout(400); await shot("thread-reply");
    check(/Reply to Omar Adel/.test(await answer.innerText()), `${n}: a drafted reply names the mail it answers before Send`);
    await answer.getByRole("button", { name: "Send" }).click(); await page.locator(".email-card", { hasText: "Reply sent" }).waitFor();
    check(sent.length === 1 && sent[0].reply?.mail === "abc123", `${n}: and is sent as a reply to it`); sent.length = 0;
    check(page.errors.length === 0, `${n}: no errors ${page.errors.slice(0, 3).join(" | ")}`);
    await page.context().close();
    if (theme === "dark") for (const [w, h] of [[1100, 800], [760, 820]]) {
      const small = await open(theme, { width: w, height: h });
      await small.screenshot({ path: join(out, `overview-${w}.png`) });
      check(!(await overflow(small)), `fits a ${w} px window`);
      await go(small, "/app/guc/cms/" + encodeURIComponent(key)); await small.screenshot({ path: join(out, `files-${w}.png`) });
      check(!(await overflow(small)), `a subject fits a ${w} px window`);
      await small.context().close();
    }
  }
} finally { await browser.close(); await server.close(); await engine.close?.(); }
process.exit(failed ? 1 : 0);
