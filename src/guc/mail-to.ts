// Who an email Clem drafted goes to. Clem names people ("Nader Fekry", "the CSEN 301 TA"); the address always comes from
// GUC's staff pages or its directory, or is one the person or a mail gave. Two people who fit are offered, never guessed.
import { normCode, sameCode } from "../../core/guc/codes.ts";
import type { CoursePerson, HubPeople, MailPerson } from "../../core/guc/people";
import { samePerson, untitled } from "../../core/guc/names.ts";
import type { DesktopRequest } from "../../desktop/contracts";
import { EMAIL_SHAPE, named as isNamed } from "./people-match.ts";

export type Found = { person?: MailPerson; /** People it could be, for the person to pick from. */ choices: (CoursePerson | MailPerson)[] };
type Ask = <T>(request: DesktopRequest) => Promise<T>;
const bare = (s: string) => s.replace(/\b(dr|prof|professor|doctor|eng|mr|mrs|ms)\b\.?/gi, " ").replace(/\s+/g, " ").trim();

/** The teachers `text` names: a course's ("CSEN 301 TA", "my MATH 301 lecturer"), the student's own first, or by name. */
export function teachersNamed(text: string, people: CoursePerson[]): CoursePerson[] {
  const code = normCode(text);
  const once = (list: CoursePerson[]) => list.filter((p, i) => list.findIndex((x) => (x.id || x.name) === (p.id || p.name)) === i);
  if (!code) return once(people.filter((p) => isNamed(bare(text), p)));
  const role = /\b(lecturer|doctor|dr|prof(?:essor)?)s?\b/i.test(text) ? "Lecturer" : /\b(tas?|tutors?|assistants?|instructors?)\b/i.test(text) ? "TA" : undefined;
  const course = people.filter((p) => sameCode(p.code, code)), named = course.filter((p) => !role || p.role === role), list = named.length ? named : course;
  const own = list.filter((p) => p.yours);
  return once(own.length ? own : list);
}

export async function addressOf(p: CoursePerson | MailPerson, ask: Ask): Promise<MailPerson | null> {
  return "email" in p ? p : ask<MailPerson | null>({ action: "gucAddress", id: p.id, name: p.name });
}
/** Someone given with their address: "Sara <x@y.edu>" or "x@y.edu". */
export function givenAddress(text: string): MailPerson | undefined {
  const typed = text.trim(), boxed = /^(.*?)\s*<([^<>]+)>$/.exec(typed), address = (boxed?.[2] || typed).trim();
  return EMAIL_SHAPE.test(address) ? { name: boxed?.[1]?.replace(/^"|"$/g, "") || address, email: address } : undefined;
}
export async function findTo(text: string, ask: Ask): Promise<Found> {
  const typed = text.trim(), given = givenAddress(typed);
  if (given) return { person: given, choices: [] };
  const staff = teachersNamed(typed, (await ask<HubPeople>({ action: "gucPeople" }).catch(() => ({ people: [] as CoursePerson[], complete: false }))).people);
  if (staff.length > 1) return { choices: staff.slice(0, 8) };
  if (staff.length === 1) { const person = await addressOf(staff[0], ask); if (person) return { person, choices: [] }; }
  // GUC gives no sure address for that teacher: those in the directory who could be them are offered, not picked.
  if (staff.length === 1) return { choices: (await ask<MailPerson[]>({ action: "gucDirectory", query: untitled(staff[0].name).split(" ").slice(0, 2).join(" ") }).catch(() => [])).slice(0, 8) };
  if (normCode(typed)) return { choices: [] };
  const found = await ask<MailPerson[]>({ action: "gucDirectory", query: bare(typed) }), one = samePerson(bare(typed), found);
  return one ? { person: one, choices: [] } : { choices: found.slice(0, 8) };
}
