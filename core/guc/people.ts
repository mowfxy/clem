// Who teaches the student: the portal's academic schedule (Scheduling/SearchAcademicScheduled_001.aspx) lists every
// class of a course with its group, room and staff member, and matching those against the student's own timetable says
// which of them are theirs. Layout from open-source GUC tools (UniLink, V3-GUCSCRAPPER): `courses = [{'id','value'}]` in
// the page's script, then one post of `course[]` draws `#…_schedule` with a `div.slot` per class. Pure; the I/O is
// desktop/engine/people.ts.
import * as cheerio from "cheerio";
import { normCode, sameCode } from "./codes.ts";
import { addressFits, fullName, middleLeftOut, nameKey, nameWords, shorterName, staffKey } from "./names.ts";
import { PORTAL, formFields } from "./parse.ts";
import { WEEK_DAYS } from "./hub.ts";
import type { GucCoursework, GucSlot } from "./types.ts";

export const STAFF_URL = PORTAL + "/Scheduling/SearchAcademicScheduled_001.aspx";
/** A staff member's own page: the portal names it by their id in base64. */
export const profileUrl = (staffId: string) => `${PORTAL}/UserProfile/UserProfileView.aspx?id=${encodeURIComponent(btoa(staffId))}`;
const P = "ContentPlaceHolderright_ContentPlaceHoldercontent_", F = "ctl00$ctl00$ContentPlaceHolderright$ContentPlaceHoldercontent$";
const line = (s: string) => s.replace(/\s+/g, " ").trim();

/** One person teaching one course. `yours`: they teach (or marked) the student's own group. `id` is the portal's staff
 *  id; empty when they are known only from a mark. `address`: their email when it is known, null when GUC has none, absent
 *  when it wasn't looked up. `aka`: how else their name is written (on marks, often with all their names). */
export type CoursePerson = { id: string; name: string; courseKey: string; code: string; role: "Lecturer" | "TA"; teaches: string[]; yours: boolean; address?: string | null; aka?: string[] };
/** `complete`: the portal's schedule was read; otherwise these are only the names on the student's marks. */
export type HubPeople = { people: CoursePerson[]; complete: boolean };
/** Someone in the university's mail directory. `staff`: the teacher they are (`staffKey`), when the address proves it. */
export type MailPerson = { name: string; email: string; title?: string; staff?: string };
export { staffKey } from "./names.ts";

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
    out.push(...[...found.values()].sort(firstTheirs));
  }
  return { people: out, complete: o.taught !== null };
}
const firstTheirs = (a: CoursePerson, b: CoursePerson) => Number(b.yours) - Number(a.yours) || Number(b.role === "Lecturer") - Number(a.role === "Lecturer") || a.name.localeCompare(b.name);

type Known = { id: string; name: string; address?: string | null; courses: Set<string>; yours: Set<string> };
/** One address on two pages is one person when their names agree too: a department's shared mailbox is not. */
function sameMailbox(a: Known, b: Known) {
  if (!a.address || a.address !== b.address) return false;
  const x = nameWords(a.name), y = nameWords(b.name), arabic = (w: string[]) => /\p{Script=Arabic}/u.test(w.join(""));
  return arabic(x) !== arabic(y) || fullName(a.name) === fullName(b.name) || x.filter((w) => y.includes(w)).length >= 2;
}
/** Each teacher once in a course, and under one id and name in all of them: the entry with an email stays and takes what
 *  the others knew. Two entries are one person only on proof: one address, or one whole name. With one name, two addresses
 *  are two people; so are two portal ids nobody has looked up yet, or with only two names and no course in common.
 *  The portal writes "Nader Sample" where a mark says "Nader Fekry Aly Sample" (owner, 2026-12-25): in one course that is
 *  one person when nobody else there could be either, and the address has no name in it that isn't theirs. When the short
 *  one teaches the student's own group and the long one marked their work, that is enough before any address was read,
 *  and whoever teaches only other groups is nobody's rival (owner, 2026-12-27). */
export function eachOnce(people: CoursePerson[]): CoursePerson[] {
  const known = new Map<string, Known>();
  const keyOf = (p: CoursePerson) => p.id || "=" + (fullName(p.name) || p.name);
  for (const p of people) {
    const k = known.get(keyOf(p)) || { id: p.id, name: p.name, address: p.address, courses: new Set<string>(), yours: new Set<string>() };
    known.set(keyOf(p), { ...k, address: k.address ?? p.address, courses: k.courses.add(p.courseKey), yours: p.yours ? k.yours.add(p.courseKey) : k.yours });
  }
  const best = (a: Known, b: Known) => Number(!!b.address) - Number(!!a.address) || Number(!!b.id) - Number(!!a.id);
  const groups: Known[][] = [];
  const join = (k: Known, group?: Known[]) => { if (group) group.push(k); else groups.push([k]); };
  const meet = (a: Known, b: Known) => [...a.courses].some((c) => b.courses.has(c));
  /** The person `k` is with middle names left out or written, when only one fits and only `k`'s names fit them. */
  const middleOut = (k: Known) => {
    const fits = groups.filter((g) => g.some((x) => meet(x, k) && middleLeftOut(x.name, k.name))), who = fits[0]?.[0];
    if (fits.length !== 1) return undefined;
    // They teach the student's own group, and this name is on a mark that student got in the same course.
    const theirs = !!who.id && !k.id && [...k.yours].some((c) => who.yours.has(c));
    if (who.address === undefined && !theirs) return undefined;
    // Two portal ids: both teach the student's own group, and GUC has an address for only one of them.
    if (k.id && who.id && !(who.address && k.address === null && [...k.yours].some((c) => who.yours.has(c)))) return undefined;
    if (who.address && !addressFits(who.address, nameWords(k.name).length > nameWords(who.name).length ? k.name : who.name)) return undefined;
    // "Nader Sample" beside both Nader Fekry Sample and Nader Adel Sample is neither for sure.
    const others = [...known.values()].filter((x) => x !== k && !fits[0].includes(x) && meet(x, who) && middleLeftOut(x.name, who.name) && !(theirs && x.id && ![...x.yours].some((c) => k.yours.has(c))));
    return others.every((x) => fullName(x.name) === fullName(k.name) || middleLeftOut(x.name, k.name)) ? fits[0] : undefined;
  };
  // Those with an address first, then those with an id, then the names on marks.
  for (const k of [...known.values()].sort(best)) {
    const mailbox = groups.find((g) => g.some((x) => sameMailbox(x, k)));
    if (mailbox || k.address) { join(k, mailbox); continue; }
    const name = fullName(k.name), long = nameWords(k.name).length > 2, named = name ? groups.filter((g) => g.some((x) => fullName(x.name) === name)) : [];
    const meets = (g: Known[]) => g.some((x) => [...x.courses].some((c) => k.courses.has(c)));
    const near = named.filter(meets), pick = named.length === 1 ? named[0] : near.length === 1 ? near[0] : undefined;
    const proven = pick && (!k.id || !pick[0].id || (k.address === null && pick[0].address !== undefined && (long || meets(pick))));
    join(k, proven ? pick : named.length ? undefined : middleOut(k));
  }
  const one = new Map(groups.flatMap((g) => g.map((k) => [k, g[0]] as const)));
  const names = new Map(groups.map((g) => [g[0], [...new Map(g.map((k) => [fullName(k.name) || k.name, k.name])).values()].filter((n) => fullName(n) !== fullName(g[0].name))]));
  const out = new Map<string, Map<string, CoursePerson>>();
  for (const p of people) {
    const who = one.get(known.get(keyOf(p))!)!, course = out.get(p.courseKey) || new Map<string, CoursePerson>(), key = staffKey(who), had = course.get(key);
    out.set(p.courseKey, course.set(key, {
      ...p, id: who.id, name: who.name, ...(who.address !== undefined ? { address: who.address } : {}), ...(names.get(who)!.length ? { aka: names.get(who)! } : {}),
      role: had?.role === "Lecturer" ? had.role : p.role, yours: p.yours || !!had?.yours, teaches: [...new Set([...(had?.teaches || []), ...p.teaches])],
    }));
  }
  return [...out.values()].flatMap((course) => [...course.values()].sort(firstTheirs));
}
/** The teachers whose address decides whether two entries are one person: one whole name under two portal ids, or a mark
 *  in the same course that leaves out some of a name. */
export function unsure(people: CoursePerson[]): { id: string; name: string }[] {
  const out = new Map<string, { id: string; name: string }>();
  // The student's own first: only so many are looked up before a list is shown.
  const all = [...people].sort((a, b) => Number(b.yours) - Number(a.yours));
  for (const a of all) for (const b of all) {
    if (a === b || (a.id ? a.id === b.id : !b.id)) continue;
    const same = !!fullName(a.name) && fullName(a.name) === fullName(b.name);
    if (a.id && b.id ? same : a.courseKey === b.courseKey && !same && (shorterName(a.name, b.name) || shorterName(b.name, a.name))) for (const p of [a, b]) out.set(staffKey(p), { id: p.id, name: p.name });
  }
  return [...out.values()];
}
/** The portal's ids for one course code ("CSEN 301: Data Structures", "CSEN301 Data…"). */
export const optionsFor = (code: string, options: Option[]) => options.filter((x) => sameCode(normCode(x.name) || x.name.split(/[:\-–]/)[0], code)).map((x) => x.id);

/** The address on a staff member's page. */
export function parseProfile(html: string): string | undefined {
  const $ = cheerio.load(html), a = $(`#${P}HyperLinkEmail`);
  // Written as text, as a link ("mailto:a%40b?subject="), or several in a row: the first whole address counts.
  const plain = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
  const said = [a.text(), plain((a.attr("href") || "").trim().replace(/^mailto:/i, "").replace(/\?.*$/, ""))];
  return said.flatMap((s) => s.split(/[\s,;<>\u200b-\u200f\ufeff]+/)).find((s) => EMAIL.test(s))?.toLowerCase();
}
export const EMAIL = /^[\w.!#$%&'*+/=?^`{|}~-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;
