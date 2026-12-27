// Home's panels against sample GUC answers, in dark and light: no chat box, picker or starter pills on Home, every panel
// drawn, rows open where they point, and Long task gone from the main thread's composer.
// Usage: node scripts/verify/home-panels.mjs [out-dir]   (screenshots are home-panels-*.png)
import { chromium } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { openFixture } from "./local-power-fixture.mjs";
import { addDays, cairo, WEEK_DAYS } from "../../core/guc/hub.ts";
import { addDays as planDay, localDay } from "../../core/plans.ts";

const out = process.argv[2] || process.env.CLEM_SHOTS || "test-results/home-panels";
await mkdir(out, { recursive: true });
const now = Date.now(), hour = 3600e3, day = 24 * hour, c = cairo(now);
const dayName = (offset) => WEEK_DAYS[(new Date(addDays(c.ymd, offset) + "T12:00Z").getUTCDay() + 1) % 7] || "Saturday";
const iso = (ms) => new Date(ms).toISOString();
const slot = (id, d, period, start, end, name, type, location) => ({ id, day: d, period, start, end, code: "", name, type, group: "T014", location });
const days = [0, 1, 2].map(dayName);
const slots = days.flatMap((d, i) => [
  slot(`a${i}`, d, 1, "08:15", "09:45", "Data Structures and Algorithms", "Lecture", "H13"),
  slot(`b${i}`, d, 2, "10:00", "11:30", "Physics 3", "Tutorial", "C7.301"),
  slot(`c${i}`, d, 4, "13:45", "15:15", "Electric Circuits", "Lab", "D2.201"),
  slot(`d${i}`, d, 5, "15:45", "17:15", "Math 301", "Lecture", "H2"),
]);
const deadlines = [
  { id: "q1", courseKey: "k1", code: "CSEN 301", title: "Quiz 3: heaps and priority queues", due: iso(now + 20 * hour), source: "announcement", kind: "quiz", place: "D1.003", timeKnown: true },
  { id: "a1", courseKey: "k2", code: "PHYS 301", title: "Assignment 4: driven oscillations", due: iso(now + 2 * day + 5 * hour), source: "portal", kind: "assignment", timeKnown: true },
  { id: "e1", courseKey: "k3", code: "MATH 301", title: "Midterm exam", due: iso(now + 9 * day), source: "portal", kind: "exam", place: "Exam hall 3", timeKnown: true },
  { id: "l1", courseKey: "k4", code: "ELCT 201", title: "Lab report: Thévenin equivalents", due: iso(now + 4 * day), source: "mail", kind: "lab", timeKnown: true },
];
const call = {
  gucStatus: () => ({ connected: true }),
  gucOverview: () => ({ connected: true, syncing: false, lastSync: now - 12 * 60e3, counts: { courses: 4, unread: 3, materials: 40, deadlines: 4, grades: 6, mail: 2 } }),
  gucSchedule: (r) => ({ weekStart: r.weekStart, slots }),
  gucDeadlines: () => deadlines,
  gucTerm: () => ({ midterms: [{ id: "m1", course: "Physics 3", code: "PHYS 301", grade: "17/20", fresh: true }], coursework: [], exams: [], attendance: [{ id: "at1", course: "Electric Circuits", code: "ELCT 201", level: "", warning: 1, sessions: [], absent: 3, total: 12 }], attendanceRead: true }),
  gucGrades: () => [],
  gucInbox: () => [], gucNewCourses: () => [], gucLinks: () => [], gucCourses: () => [], gucNow: () => null,
  proInbox: () => [], proStatus: () => ({}), proSettings: () => ({}), proLog: () => [], proWatches: () => [], proMutes: () => [], proPoke: () => 60,
  tgStatus: () => ({ configured: false }), vpsStatus: () => ({ connected: false }),
};
const spaces = [
  { id: "dsa", name: "Data Structures and Algorithms", kind: "subject", description: "CSEN 301", memory: "", sources: [] },
  { id: "phys", name: "Physics 3", kind: "subject", description: "PHYS 301", memory: "", sources: [] },
  { id: "circ", name: "Electric Circuits", kind: "subject", description: "ELCT 201", memory: "", sources: [] },
  { id: "math", name: "Math 301", kind: "subject", description: "MATH 301", memory: "", sources: [] },
];
const said = (id, role, content, at) => ({ id, role, content, at });
const chats = [
  { id: "c1", title: "SLL Quiz 2 Revision", spaceId: "dsa", updated: now - 2 * hour, messages: [said("m1", "user", "Revise singly linked lists.", now - 2 * hour)] },
  { id: "c2", title: "Driven Oscillations and Resonance", spaceId: "phys", updated: now - 2 * day, messages: [said("m2", "user", "Explain resonance.", now - 2 * day)] },
  { id: "c3", title: "Kinetic Energy Formula", spaceId: "phys", updated: now - 6 * day, messages: [said("m3", "user", "KE?", now - 6 * day)] },
];

const today = localDay(now), on = (n) => planDay(today, n);
const task = (id, title, due, more = {}) => ({ id, title, due, ...more });
const plan = (spaceId, title, tasks) => ({ id: "plan-" + spaceId, spaceId, title, start: on(-7), tasks, created: now - 7 * day, updated: now, rev: 1 });
const plans = [
  plan("dsa", "Heaps before Quiz 3", [task("t1", "Redo the heapify exercises from Tutorial 6", today, { done: now - 60e3 }), task("t2", "Write a priority queue from scratch", today), task("t3", "Quiz 3 practice paper, timed", today, { time: "18:00" }), task("t4", "Review the marked quiz", on(3))]),
  plan("phys", "Oscillations", [task("p1", "Solve problems 3 to 7 on driven oscillations", today), task("p2", "Read the resonance slides", on(-2)), task("p3", "Assignment 4 first draft", on(1))]),
  plan("circ", "Lab report", [task("e1", "Lab quiz", today, { kind: "milestone", time: "13:45" }), task("e2", "Plot the Thévenin measurements", today), task("e3", "Write the results section", on(2))]),
  plan("math", "Midterm revision", [task("m1", "Chapter 4 summary", on(1))]),
];

const browser = await chromium.launch();
let failed = false;
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) failed = true; };
try {
  for (const theme of ["dark", "light"]) {
    const fx = await openFixture(browser, {
      port: 5253, viewport: { width: 1440, height: 900 }, extraSpaces: spaces, extraChats: chats, extraState: { plans },
      // CLEM_VIDEO=1 records the opening (Playwright's .webm next to the screenshots).
      ...(process.env.CLEM_VIDEO ? { recordVideo: { dir: out, size: { width: 1440, height: 900 } } } : {}),
      initScripts: [`try{localStorage.setItem("clem-theme",${JSON.stringify(theme)})}catch{}`],
      guc: async (r) => { const fn = call[r.action]; return fn ? fn(r) : null; },
    });
    const { page, errors } = fx;
    try {
      await page.locator(".study-home .sw-due li").first().waitFor({ timeout: 8000 });
      check(await page.locator(".study-home[data-intro]").count() === 1, `${theme}: the first Home plays the opening`);
      await page.waitForTimeout(2600);
      await page.screenshot({ path: `${out}/home-panels-${theme}.png` });
      check(await page.locator(".new-chat-content .composer, .new-chat-content .suggestions, .home-pick").count() === 0, `${theme}: no chat box, pills or picker on Home`);
      const titles = await page.locator(".study-home .sw-title span").allTextContents();
      check(titles.length >= 5, `${theme}: the panels (${titles.join(", ")})`);
      check(await page.locator(".sw-due li").count() === 4, `${theme}: four things due`);
      check(!/Plan ·|Chapter 4 summary|Assignment 4 first draft/.test(await page.locator(".sw-due").textContent()), `${theme}: Due soon holds GUC's items only, no plan tasks`);
      check((await page.locator(".sw-news li").allTextContents()).join("|").includes("3 new announcements"), `${theme}: GUC news counts`);
      check(await page.locator(".tp-col").count() === 3 && (await page.locator(".tp-next").textContent()).includes("Math 301"), `${theme}: a column per plan with work today, the rest underneath`);
      check((await page.locator(".sw-plan .sw-note").textContent()) === "1 of 6 done", `${theme}: today's count`);
      await page.locator(".tp-row", { hasText: "priority queue" }).click();
      check((await page.locator(".sw-plan .sw-note").textContent()) === "2 of 6 done", `${theme}: ticking a task counts it`);
      await page.locator(".tp-row", { hasText: "resonance slides" }).click();
      check(await page.locator(".tp-row[aria-checked=true]", { hasText: "resonance slides" }).count() === 1, `${theme}: a late task ticked now stays for a moment`);
      await page.waitForTimeout(2500);
      await page.locator(".tp-row", { hasText: "resonance slides" }).click();
      await page.waitForTimeout(3500);
      check(await page.locator(".tp-row", { hasText: "priority queue" }).count() === 0, `${theme}: a finished task leaves after five seconds`);
      check(await page.locator(".tp-row[aria-checked=false]", { hasText: "resonance slides" }).count() === 1, `${theme}: one ticked by accident and taken back stays`);
      check(await page.locator(".tp-row[aria-checked=true]").count() === 0 && (await page.locator(".sw-plan .sw-note").textContent()) === "2 of 6 done", `${theme}: nothing finished is left, and the count still says so`);
      await page.setViewportSize({ width: 900, height: 900 }); await page.waitForTimeout(400);
      await page.screenshot({ path: `${out}/home-panels-${theme}-narrow.png` });
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.locator(".sw-due li button").first().click();
      check(await page.evaluate(() => location.hash.includes("/app/guc/deadlines/q1")), `${theme}: a deadline opens in GUC`);
      await page.locator(".nav-item", { hasText: "Clem" }).first().click();
      await page.locator(".chat-view.main-thread").waitFor({ timeout: 4000 });
      check(await page.locator(".long-toggle").count() === 0, `${theme}: no Long task in the main thread`);
      await page.locator(".nav-item", { hasText: "Home" }).first().click();
      await page.locator(".study-home").waitFor({ timeout: 4000 });
      check(await page.locator(".study-home[data-intro]").count() === 0, `${theme}: coming back to Home doesn't play it again`);
      check(errors.length === 0, `${theme}: no page errors ${errors.join("; ")}`);
    } finally { await fx.close?.(); }
  }
} finally { await browser.close(); }
process.exit(failed ? 1 : 0);
