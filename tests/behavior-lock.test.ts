// What reminders and attendance say today, word for word: the same input must keep giving the same output while the code
// around them is made smaller. (Memory: tests/desktop/memory-app.test.ts. Telegram turns: tests/telegram-thread.test.ts.)
import test from "node:test";
import assert from "node:assert/strict";
import { cairoAt } from "../core/proactivity/settings.ts";
import { attendanceNow, attendanceText } from "../core/guc/ai-tools.ts";
import { attendanceOptions, parseAbsenceReport, parseCourseAttendance, portalUrls } from "../core/guc/parse.ts";
import { Engine } from "../desktop/engine/index.ts";
import { attendance, host as fakeHost } from "./guc-fake.ts";

const T = (day: string, hm: string) => cairoAt(day, hm);
// Sunday 15 November 2026, Cairo.
const SUN = "2026-11-15", NEXT = "2026-11-22";

test("reminders, asked in the AI's words: set, listed, not doubled, rung early when asked, weekly, late and cancelled", async () => {
  const clock = { t: T(SUN, "12:00") }, pushed: string[] = [], h = fakeHost();
  h.workspace = async () => ({ spaces: [{ id: "circ", name: "Circuits", kind: "subject" as const, description: "ELCT 201", memory: "", sources: [] }], plans: [], chats: [{ id: "main", kind: "main", messages: [] }], files: [], studySets: [], automations: [] });
  h.notify = (n: { body: string }) => { pushed.push(n.body); };
  const e = await Engine.open("lock-owner", h, { memory: true, jobs: false, clock: () => clock.t }), o = e.organizer;
  const tool = async (args: object) => await o.tool(args as never) as Record<string, any>;
  const said = async () => (await o.inbox()).posts.map((p) => p.content);
  try {
    assert.deepEqual(await tool({ action: "clem.reminders" }), { text: "No upcoming reminders." });
    const lab = await tool({ action: "clem.remind", text: "Leave for the lab", at: "2026-11-15T15:00", before: 30, subject: "Circuits" });
    assert.equal(lab.rings, "Sun, Nov 15 14:30 Cairo time");
    const weekly = await tool({ action: "clem.remind", text: "Water the plants", at: "2026-11-15T14:00", repeat: "weekly" });
    assert.equal(weekly.repeats, "every week");
    const again = await tool({ action: "clem.remind", text: "Leave for the lab", at: "2026-11-15T15:00", before: 30, subject: "Circuits" });
    assert.equal(again.id, lab.id);
    assert.match(again.already, /already set/);
    assert.deepEqual(await tool({ action: "clem.reminders" }), { text: `- ${weekly.id}: Sun, Nov 15 14:00 · Water the plants · every week\n- ${lab.id}: Sun, Nov 15 14:30 · Leave for the lab (Circuits)` });

    clock.t = T(SUN, "14:01"); await o.ring();
    clock.t = T(SUN, "14:31"); await o.ring(); await o.ring();
    assert.deepEqual(pushed, ["Reminder: Water the plants.", "Reminder: Leave for the lab."]);
    assert.deepEqual(await said(), pushed, "each is one plain message");
    assert.deepEqual((await o.reminders()).map((r) => [r.text, r.at]), [["Water the plants", T(NEXT, "14:00")]], "the weekly one waits for next week");

    // Clem was off when it was due: it is still said, once, when Clem is back.
    await tool({ action: "clem.remind", text: "Call the library", at: "2026-11-15T15:00" });
    clock.t = T(SUN, "21:00"); await o.ring();
    assert.deepEqual([pushed.length, pushed.at(-1), (await said()).at(-1)], [3, "Reminder: Call the library.", "Reminder: Call the library."]);

    assert.deepEqual(await tool({ action: "clem.unremind", id: weekly.id }), { ok: true });
    assert.deepEqual(await tool({ action: "clem.unremind", id: weekly.id }), { error: "No upcoming reminder has that id." });
    clock.t = T(NEXT, "14:01"); await o.ring();
    assert.equal((await said()).filter((c) => /Water the plants/.test(c)).length, 1, "a cancelled reminder never rings");
    assert.match((await tool({ action: "clem.remind", text: "Leave", at: "2026-11-22T14:10", before: 30 })).error, /would ring in the past/);
  } finally { await e.close(); }
});

test("attendance: what the AI is told about a course's absences, from the portal's own pages", () => {
  const page = (o: object, form?: Record<string, string>) => (attendance(o) as (r: object) => string)({ method: form ? "POST" : "GET", url: portalUrls.attendance, form });
  const o = { level701: "Level 2", absent701: 2 }, list = attendanceOptions(page(o))!;
  const courses = list.options.map((option) => { const html = page(o, { __EVENTTARGET: list.field, [list.field]: option.value }); return parseCourseAttendance(html, option, parseAbsenceReport(html)); });
  assert.deepEqual(attendanceNow(courses), ["CSEN 701: Level 2, absent 2 of 6"], "in front of the AI in every main-thread and Telegram turn");
  assert.equal(attendanceText(courses), `Attendance this term (each course's page: #/app/guc/attendance/CSEN701 and so on):
- CSEN 701 Embedded Systems: Level 2 · absent 2 of 6 sessions
  absent: CSEN701 - Lecture - Week 1; CSEN701 - Lecture - Week 2
- CSEN 702 Microprocessors: no warning · absent 0 of 1 sessions`);
  const last = courses.map((c, i) => i ? c : { ...c, warning: 3, level: "Level 3" });
  assert.deepEqual(attendanceNow(last), ["CSEN 701: last warning (one more absence can bar the exam), absent 2 of 6"]);
  assert.match(attendanceText(last), /Level 3 \(the last warning: one more absence can bar the exam\)/);
  assert.equal(attendanceText([]), "No attendance on the portal yet.");
});
