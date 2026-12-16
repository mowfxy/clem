// Who teaches the student: the portal's academic schedule (Scheduling/SearchAcademicScheduled_001.aspx) lists every
// class of a course with its group, room and staff member, and matching those against the student's own timetable says
// which of them are theirs. Layout from open-source GUC tools (UniLink, V3-GUCSCRAPPER): `courses = [{'id','value'}]` in
// the page's script, then one post of `course[]` draws `#…_schedule` with a `div.slot` per class. Pure; the I/O is
// desktop/engine/people.ts.
import * as cheerio from "cheerio";
import { normCode, sameCode } from "./codes.ts";
import { nameKey } from "./names.ts";
import { PORTAL, formFields } from "./parse.ts";
import { WEEK_DAYS } from "./hub.ts";
import type { GucCoursework, GucSlot } from "./types.ts";

export const STAFF_URL = PORTAL + "/Scheduling/SearchAcademicScheduled_001.aspx";
/** A staff member's own page: the portal names it by their id in base64. */
export const profileUrl = (staffId: string) => `${PORTAL}/UserProfile/UserProfileView.aspx?id=${encodeURIComponent(btoa(staffId))}`;
const P = "ContentPlaceHolderright_ContentPlaceHoldercontent_", F = "ctl00$ctl00$ContentPlaceHolderright$ContentPlaceHoldercontent$";
const line = (s: string) => s.replace(/\s+/g, " ").trim();

/** One person teaching one course. `yours`: they teach (or marked) the student's own group. `id` is the portal's staff
 *  id; empty when they are known only from a mark. */
export type CoursePerson = { id: string; name: string; courseKey: string; code: string; role: "Lecturer" | "TA"; teaches: string[]; yours: boolean };
/** `complete`: the portal's schedule was read; otherwise these are only the names on the student's marks. */
export type HubPeople = { people: CoursePerson[]; complete: boolean };
/** Someone in the university's mail directory. */
export type MailPerson = { name: string; email: string; title?: string };

type Option = { id: string; name: string };
/** The page's course list, from its script. */
export function staffCourses(html: string): Option[] {
  const list = /\bcourses\s*=\s*\[([\s\S]*?)\]\s*;?/.exec(html)?.[1] || "";
  const out: Option[] = [];
  for (const m of list.matchAll(/\{\s*['"]?id['"]?\s*:\s*['"]?([\w-]+)['"]?\s*,\s*['"]?value['"]?\s*:\s*(?:'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)")\s*\}/g))
    out.push({ id: m[1], name: line((m[2] ?? m[3] ?? "").replace(/\\(.)/g, "$1")) });
  return out;
}
/** The post that shows those courses' classes: the page's hidden fields, the button, and `course[]` once per course. */
export function staffForm(html: string, ids: string[]) {
  const form = new URLSearchParams({ ...formFields(html), __EVENTTARGET: F + "B_ShowSchedule", __EVENTARGUMENT: "" });
  form.delete("course[]"); form.delete("ta[]");
  for (const id of ids) form.append("course[]", id);
  return form.toString();
}

export type StaffSlot = { courseId: string; staffId: string; staff: string; group: string; location: string; day: string; period: number };
/** Every class drawn on the page; null when the schedule isn't there at all. */
export function parseStaffSlots(html: string): StaffSlot[] | null {
  const $ = cheerio.load(html), table = $(`#${P}schedule`);
  if (!table.length) return null;
  const out: StaffSlot[] = [];
  table.find("tr").each((_, tr) => {
    const row = $(tr), head = row.children("th").first(), first = head.length ? head : row.children("td").first();
    const day = WEEK_DAYS.find((d) => line(first.text()).toLowerCase().startsWith(d.toLowerCase()));
    if (!day) return;
    const cells = row.children("td").toArray().slice(head.length ? 0 : 1);
    cells.forEach((cell, i) => $(cell).find("div.slot").each((_, el) => {
      const slot = $(el), said = (label: string) => line(slot.find("dt").filter((_, dt) => line($(dt).text()).toLowerCase().startsWith(label)).first().next("dd").text());
      const staff = said("staff");
      if (staff) out.push({ courseId: slot.attr("data-course-id") || "", staffId: slot.attr("data-staff-id") || "", staff, group: said("group"), location: said("location"), day, period: i + 1 });
    }));
  });
  return out;
}

/** "3MIET T014", "3MIET T14" and "3 MIET - T 14" are one group. */
const groupKey = (g: string) => g.toUpperCase().replace(/[^A-Z0-9]+/g, "").replace(/([LTP])0+(?=\d+$)/, "$1");
const room = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, "");
const kindOf = (group: string) => { const k = /([LTP])\d+$/.exec(groupKey(group))?.[1]; return k === "L" ? "Lecture" : k === "T" ? "Tutorial" : k === "P" ? "Lab" : ""; };

type Course = { key: string; code: string };
/** The people teaching `courses`, the student's own first. A class is theirs when it is at their hour with their group
 *  or in their room: the same group name alone also matches other weeks' make-ups, the same hour alone other groups. */
export function coursePeople(o: { courses: Course[]; options: Option[]; taught: StaffSlot[] | null; slots: GucSlot[]; coursework?: GucCoursework[] }): HubPeople {
  const out: CoursePerson[] = [];
  for (const course of o.courses) {
    const ids = new Set(optionsFor(course.code, o.options)), mine = o.slots.filter((s) => sameCode(s.code, course.code));
    const found = new Map<string, CoursePerson>();
    for (const t of o.taught || []) {
      if (!ids.has(t.courseId)) continue;
      const key = t.staffId || nameKey(t.staff), kind = kindOf(t.group);
      const theirs = mine.some((s) => s.day.toLowerCase() === t.day.toLowerCase() && s.period === t.period && (groupKey(s.group) === groupKey(t.group) || (!!room(t.location) && room(s.location) === room(t.location))));
      const p = found.get(key) || { id: t.staffId, name: t.staff, courseKey: course.key, code: course.code, role: "TA" as const, teaches: [], yours: false };
      found.set(key, { ...p, role: p.role === "Lecturer" || kind === "Lecture" ? "Lecturer" : "TA", yours: p.yours || theirs, teaches: kind && !p.teaches.includes(kind) ? [...p.teaches, kind] : p.teaches });
    }
    // Whoever marked their work is theirs too, whether or not the schedule could be read.
    for (const w of (o.coursework || []).filter((w) => sameCode(w.code, course.code))) for (const e of w.entries.flatMap((x) => x.elements)) {
      const name = line(e.professor || "");
      if (!name) continue;
      const known = [...found.entries()].find(([, p]) => nameKey(p.name) === nameKey(name));
      if (known) found.set(known[0], { ...known[1], yours: true });
      else found.set(nameKey(name), { id: "", name, courseKey: course.key, code: course.code, role: "TA", teaches: [], yours: true });
    }
    out.push(...[...found.values()].sort((a, b) => Number(b.yours) - Number(a.yours) || Number(b.role === "Lecturer") - Number(a.role === "Lecturer") || a.name.localeCompare(b.name)));
  }
  return { people: out, complete: o.taught !== null };
}
/** The portal's ids for one course code ("CSEN 301: Data Structures", "CSEN301 Data…"). */
export const optionsFor = (code: string, options: Option[]) => options.filter((x) => sameCode(normCode(x.name) || x.name.split(/[:\-–]/)[0], code)).map((x) => x.id);

/** The address on a staff member's page. */
export function parseProfile(html: string): string | undefined {
  const $ = cheerio.load(html), a = $(`#${P}HyperLinkEmail`);
  const said = [a.text(), (a.attr("href") || "").replace(/^mailto:/i, "")].map(line).find((s) => EMAIL.test(s));
  return said?.toLowerCase();
}
export const EMAIL = /^[\w.!#$%&'*+/=?^`{|}~-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;
