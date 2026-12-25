// Attendance from the portal (ClassAttendance_ViewStudentAttendance_001.aspx): the absence report's warning per course,
// each course's sessions after its dropdown's postback, and an event when a warning goes up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { attendanceOptions, parseAbsenceReport, parseCourseAttendance, portalUrls, reportOnly, warningLevel } from "../core/guc/parse.ts";
import { importance } from "../core/proactivity/attention.ts";
import { attendanceNow, attendanceText } from "../core/guc/ai-tools.ts";
import { attendanceName } from "../core/guc/hub.ts";
import { renderNow, withGuc } from "../core/main-thread/context.ts";
import { Engine } from "../desktop/engine/index.ts";
import { attendance, fakeGuc, host, noWait, site } from "./guc-fake.ts";

const page = (o: Parameters<typeof attendance>[0] = {}, form?: Record<string, string>) => (attendance(o) as (r: { method: "GET" | "POST"; url: string; form?: Record<string, string> }) => string)({ method: form ? "POST" : "GET", url: portalUrls.attendance, form });
const FIELD = "ctl00$ctl00$ContentPlaceHolderright$ContentPlaceHoldercontent$DDL_Courses";

test("GUC's warning words read as a level", () => {
  for (const [text, level] of [["", 0], ["No Warning", 0], ["-", 0], ["Level 1", 1], ["First Warning", 1], ["Warning", 1], ["Level 2", 2], ["2nd warning", 2], ["Level 3", 3], ["Third Warning", 3], ["FA", 3], ["Dropped", 3]] as const)
    assert.equal(warningLevel(text), level, text);
});

test("the attendance page: its absence report, its course dropdown and one course's sessions", () => {
  const landing = page({ level701: "Level 2" });
  assert.deepEqual(parseAbsenceReport(landing), [{ code: "CSEN 701", name: "Embedded Systems", level: "Level 2", warning: 2 }]);
  const list = attendanceOptions(landing)!;
  assert.equal(list.field, FIELD);
  assert.deepEqual(list.options.map((o) => o.value), ["31701", "31702"], "the 'Choose a Course' option is left out");

  const after = page({ level701: "Level 2", absent701: 2 }, { __EVENTTARGET: FIELD, [FIELD]: "31701" });
  const a = parseCourseAttendance(after, list.options[0], parseAbsenceReport(after));
  assert.equal(a.code, "CSEN 701");
  assert.equal(a.course, "CSEN 701 - Embedded Systems");
  assert.equal(a.warning, 2);
  assert.equal(a.level, "Level 2");
  assert.equal(a.total, 6);
  assert.equal(a.absent, 2);
  assert.deepEqual(a.sessions.slice(0, 3).map((s) => s.status), ["absent", "absent", "attended"]);
  assert.equal(a.sessions[0].session, "CSEN701 - Lecture - Week 1");

  const none = parseCourseAttendance(page({}, { __EVENTTARGET: FIELD, [FIELD]: "31702" }), list.options[1]);
  assert.equal(none.warning, 0);
  assert.equal(none.absent, 0);
  assert.equal(none.total, 1);
  // A course in the report but not the dropdown still shows its warning.
  assert.equal(reportOnly([{ code: "MATH 301", name: "Calculus", level: "Level 1", warning: 1 }], [a, none])[0].code, "MATH 301");
  assert.equal(reportOnly(parseAbsenceReport(after), [a, none]).length, 0);
});

test("a warning is urgent only when it is the last one, and the AI reads attendance", () => {
  assert.equal(importance({ key: "k", kind: "attendance_warning", title: "Attendance warning: CSEN 701", detail: "Level 1" }).level, "notify");
  assert.equal(importance({ key: "k", kind: "attendance_warning", title: "Last attendance warning: CSEN 701", detail: "Level 3" }).level, "urgent");
  const text = attendanceText([{ id: "a", course: "CSEN 701 - Embedded Systems", code: "CSEN 701", level: "Level 2", warning: 2, absent: 2, total: 6, sessions: [{ status: "absent", session: "Week 1" }, { status: "attended", session: "Week 2" }] }]);
  assert.match(text, /CSEN 701 Embedded Systems: Level 2 · absent 2 of 6 sessions/);
  assert.match(text, /absent: Week 1$/m);
});

test("a course's name without the portal's season and code", () => {
  assert.equal(attendanceName({ course: "Winter 2026 - CPS 402 - Communication & Presentation Skills (A2)", code: "CPS 402" }), "Communication & Presentation Skills (A2)");
  assert.equal(attendanceName({ course: "Winter 2026 - PHYSP 301 - Physics III (P)", code: "PHYSP 301" }), "Physics III (P)");
  assert.equal(attendanceName({ course: "CSEN 701 - Embedded Systems", code: "CSEN 701" }), "Embedded Systems");
  assert.equal(attendanceName({ course: "Embedded Systems" }), "Embedded Systems");
});

test("the AI always has attendance warnings in front of it (the Now card), worst first", () => {
  const a = (code: string, warning: number, absent: number, total: number, level = "") => ({ id: code, code, course: `Winter 2026 - ${code} - X`, level, warning, absent, total, sessions: [] });
  const lines = attendanceNow([a("DE 303", 0, 2, 15), a("CSEN 301", 1, 4, 15, "1"), a("MATH 301", 2, 5, 16, "2"), a("ELCT 301", 3, 6, 16)]);
  assert.deepEqual(lines, ["ELCT 301: last warning (one more absence can bar the exam), absent 6 of 16", "MATH 301: 2, absent 5 of 16", "CSEN 301: 1, absent 4 of 15"]);
  const card = renderNow(withGuc({ today: "2026-11-21" }, { schedule: [], deadlines: [], unread: 0, attendance: lines }));
  assert.match(card, /^Attendance warnings: ELCT 301: last warning/m);
  assert.doesNotMatch(renderNow(withGuc({ today: "2026-11-21" }, { schedule: [], deadlines: [], unread: 0 })), /Attendance/);
});

test("warnings already on the portal when Clem first reads attendance are told once, on the next read", async () => {
  const pages = site(), guc = fakeGuc(pages), h = host();
  pages[portalUrls.attendance] = attendance({ level701: "Level 2", absent701: 3 });
  const engine = await Engine.open("owner-att-told", h, { http: guc.http, sleep: noWait, memory: true, jobs: false });
  try {
    await engine.connect("student.name", "secret");
    const warned = () => engine.db.query<{ title: string; detail: string }>("select title, detail from guc_events where kind = 'attendance_warning'");
    await engine.sync();
    assert.deepEqual((await warned()).map((e) => e.title), ["Attendance warning: CSEN 701"]);
    assert.match((await engine.now()).attendance?.[0] || "", /^CSEN 701: Level 2, absent 3 of 6$/);
    await engine.sync();
    assert.equal((await warned()).length, 1, "told once");
  } finally { await engine.close(); }
});

test("sync reads attendance once per course, keeps it in the snapshot, and says so only when a warning goes up", async () => {
  const pages = site(), guc = fakeGuc(pages), h = host();
  const engine = await Engine.open("owner-att", h, { http: guc.http, sleep: noWait, memory: true, jobs: false });
  try {
    await engine.connect("student.name", "secret");
    let term = await engine.term();
    assert.equal(term.attendanceRead, true);
    assert.deepEqual(term.attendance.map((a) => [a.code, a.absent, a.total, a.warning]), [["CSEN 701", 1, 6, 0], ["CSEN 702", 0, 1, 0]]);
    assert.equal(guc.log.filter((r) => r.url.startsWith(portalUrls.attendance) && r.method === "POST").length, 2, "one postback per course");

    pages[portalUrls.attendance] = attendance({ level701: "Level 1", absent701: 2 });
    await engine.sync();
    let events = await engine.db.query<{ kind: string; title: string; detail: string; course_key: string | null }>("select kind, title, detail, course_key from guc_events where kind = 'attendance_warning'");
    assert.equal(events.length, 1);
    assert.equal(events[0].title, "Attendance warning: CSEN 701");
    assert.equal(events[0].detail, "Level 1 · absent 2 of 6 sessions");
    assert.equal(events[0].course_key, "1201:64", "it reaches the course's subject");

    // The same warning again is not news; a warning going down never is.
    await engine.sync();
    pages[portalUrls.attendance] = attendance({ absent701: 2 });
    await engine.sync();
    assert.equal((await engine.db.query("select 1 from guc_events where kind = 'attendance_warning'")).length, 1);

    pages[portalUrls.attendance] = attendance({ level701: "Level 3", absent701: 4 });
    await engine.sync();
    events = await engine.db.query("select kind, title, detail, course_key from guc_events where kind = 'attendance_warning' order by created_at, title");
    assert.ok(events.some((e) => e.title === "Last attendance warning: CSEN 701"), events.map((e) => e.title).join());
    term = await engine.term();
    assert.equal(term.attendance[0].warning, 3);
  } finally { await engine.close(); }
});

test("an attendance page Clem can't read keeps the last attendance and the rest of GUC is still read", async () => {
  const pages = site(), guc = fakeGuc(pages), h = host();
  const engine = await Engine.open("owner-att2", h, { http: guc.http, sleep: noWait, memory: true, jobs: false });
  try {
    await engine.connect("student.name", "secret");
    pages[portalUrls.attendance] = "<html><body>Something else entirely</body></html>";
    const status = await engine.sync();
    assert.deepEqual(status.stats!.missed, ["attendance"]);
    assert.equal((await engine.term()).attendance.length, 2, "the last attendance stays");
  } finally { await engine.close(); }
});

test("BUG-456: a course's sessions are listed by their date, whatever order the portal gives them in", async () => {
  const { createElement } = await import("react"), { renderToStaticMarkup } = await import("react-dom/server");
  const { privateParts } = await import("./private-parts.ts");
  const { AttendanceSessions } = await privateParts<{ AttendanceSessions: (p: { a: object }) => never }>("src/guc/GucHub.tsx", ["AttendanceSessions"]);
  // GUC lists practicals, then tutorials, then lectures: three runs, each by date.
  const s = (session: string, status = "attended") => ({ session, status });
  const a = { course: "X", sessions: [s("CSEN 701 Practical @2026.10.05 - Regular - Slot2 - 2h", "absent"), s("CSEN 701 Practical @2026.9.21 - Regular - Slot2 - 2h"), s("Orientation"), s("CSEN 701 Tutorial @2026.09.28 - Regular - Slot4 - 2h"),
    s("CSEN 701 Lecture @2026.09.21 - Regular - Slot1 - 2h", "excused"), s("CSEN 701 Lecture @2026.10.12 - compensation - Slot3 - 2h")] };
  const rows = [...renderToStaticMarkup(createElement(AttendanceSessions, { a })).matchAll(/<li class="is-(\w+)">.*?(?:<time>(.*?)<\/time>)?([^<>]*)<\/span>/g)].map((m) => [m[1], m[2] || "", m[3]]);
  assert.deepEqual(rows, [["excused", "Mon 21 Sept", "Lecture, slot 1"], ["attended", "Mon 21 Sept", "Practical, slot 2"], ["attended", "Mon 28 Sept", "Tutorial, slot 4"], ["absent", "Mon 5 Oct", "Practical, slot 2"], ["attended", "Mon 12 Oct", "Lecture, slot 3, compensation"], ["attended", "", "Orientation"]]
    .map(([st, d, w]) => [st, d.replace("Sept", new Date(Date.UTC(2026, 8, 1)).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" })), w]));
});
