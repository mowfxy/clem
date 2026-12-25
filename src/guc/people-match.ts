// What the composer's "To" and the hub's find box suggest for what is typed. Pure.
import type { HubCourse } from "../../core/guc/hub";
import { staffKey as who } from "../../core/guc/names.ts";
import type { CoursePerson, MailPerson } from "../../core/guc/people";

/** A teacher as the lists show them: once, with the other courses they teach. */
export type Listed = CoursePerson & { also?: string[] };
/** Each teacher once, in the course where they are most the student's, `also` naming the rest of `all` they teach. */
function once(list: CoursePerson[], all: CoursePerson[]): Listed[] {
  const best = new Map<string, CoursePerson>();
  for (const p of list) { const had = best.get(who(p)); if (!had || Number(p.yours) > Number(had.yours)) best.set(who(p), p); }
  return list.filter((p) => best.get(who(p)) === p).map((p) => {
    const also = [...new Set(all.filter((x) => who(x) === who(p) && x.courseKey !== p.courseKey).map((x) => x.code))];
    return also.length ? { ...p, also } : p;
  });
}

export const EMAIL_SHAPE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]{2,}$/;
export type PeopleGroup = { label: string; people: (Listed | MailPerson)[] };
const flat = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
/** Every typed word starts a word of `text`; a course code matches with or without its space ("csen301"). */
export function matches(q: string, text: string) {
  const t = flat(text), words = t.split(/[^a-z0-9]+/).filter(Boolean), typed = flat(q).split(/[^a-z0-9]+/).filter(Boolean);
  return typed.length > 0 && (typed.every((w) => words.some((x) => x.startsWith(w))) || (typed.join("").length > 2 && t.replace(/[^a-z0-9]/g, "").startsWith(typed.join(""))));
}
/** What is typed names this teacher, by any way their name is written. */
export const named = (q: string, p: CoursePerson) => [p.name, ...(p.aka || [])].some((n) => matches(q, n));
const order = (a: CoursePerson, b: CoursePerson) => Number(b.yours) - Number(a.yours) || a.role.localeCompare(b.role) || a.name.localeCompare(b.name);

/** Nothing typed: the student's own teachers, by course. A course: everyone who teaches it, theirs first. A name: the
 *  teachers it matches. */
export function matchPeople(q: string, people: CoursePerson[], courses: Pick<HubCourse, "key" | "code" | "name">[]): PeopleGroup[] {
  const keys = [...new Set(people.map((p) => p.courseKey))];
  const label = (key: string) => { const c = courses.find((x) => x.key === key); return c ? `${c.code} ${c.name}` : people.find((p) => p.courseKey === key)!.code; };
  const of = (key: string, keep: (p: CoursePerson) => boolean) => ({ key, label: label(key), people: people.filter((p) => p.courseKey === key && keep(p)).sort(order) });
  const groups = !q.trim() ? keys.map((k) => of(k, (p) => p.yours)) : keys.map((k) => matches(q, label(k)) ? of(k, () => true) : of(k, (p) => named(q, p)));
  const kept = once(groups.flatMap((g) => g.people), people);
  return groups.map((g) => ({ label: g.label, people: kept.filter((p) => p.courseKey === g.key) })).filter((g) => g.people.length);
}
/** For the find box: the teachers a name matches (each once), else the student's own in a course it names. */
export function findPeople(q: string, people: CoursePerson[], courses: Pick<HubCourse, "key" | "code" | "name">[]): Listed[] {
  const hit = people.filter((p) => named(q, p)).sort(order);
  const list = hit.length ? hit : matchPeople(q, people, courses).flatMap((g) => g.people as CoursePerson[]).filter((p) => p.yours);
  return once(list, people);
}
