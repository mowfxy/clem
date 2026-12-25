// People's names as the portal and the directory write them. No parsers here: the window imports it.
import type { MailPerson } from "./people.ts";

/** Who a teacher is, in any of their courses. */
export const staffKey = (p: { id: string; name: string }) => p.id || p.name;
export const nameKey = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase().replace(/^(dr|prof|eng|mr|mrs|ms)\.?\s+/, "");

const TITLE = /^(?:(?:dr|prof|professor|doctor|eng|engineer|mr|mrs|ms|miss|assoc|asst|ta)(?:\.\s*|\s+)|(?:أ\.?\s?د|د|م)(?:\.\s*|\s+))/i;
/** The name without the titles before it ("Assoc. Prof. Dr. …"). */
export function untitled(name: string): string {
  let s = name.replace(/\s+/g, " ").trim();
  for (let left; TITLE.test(s) && /[^\s.]\s+\S/.test(left = s.replace(TITLE, "").trim()); ) s = left;
  return s;
}
/** Someone's names in order, as they compare: without titles, capitals, accents or the marks between them. */
export function nameWords(name: string): string[] {
  let s = untitled(name);
  // "Example, Nader" is Nader Example.
  const turned = /^([^,]+),\s*([^,]+)$/.exec(s);
  if (turned) s = `${turned[2]} ${turned[1]}`;
  return s.normalize("NFD").replace(/\p{M}|ـ/gu, "").toLowerCase().replace(/ى/g, "ي").replace(/['’`]/g, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}
/** The whole name as one key: "Nader El-Sample", "Dr. nader el sample" and "Nader ElSample" are one spelling. Empty for a
 *  single name, which says too little to be anyone. */
export const fullName = (name: string) => { const w = nameWords(name); return w.length > 1 ? w.join("") : ""; };
/** `part` is `whole` with some names left out: the same first name, the rest in the same order. */
export function shorterName(part: string, whole: string) {
  const a = nameWords(part), b = nameWords(whole);
  if (a.length < 2 || a[0] !== b[0]) return false;
  let at = 0;
  for (const w of b) if (w === a[at]) at++;
  return at === a.length;
}

/** The one person in `found` who is `name`: their whole name, or, as the directory often writes it, at least three of
 *  their names in order. Two names alone fit too many people, and two people who fit is nobody (the person chooses). */
export function samePerson(name: string, found: MailPerson[]): MailPerson | undefined {
  const full = fullName(name);
  if (!full) return undefined;
  const exact = found.filter((f) => fullName(f.name) === full), fits = found.filter((f) => shorterName(f.name, name));
  return exact.length ? (exact.length === 1 ? exact[0] : undefined) : fits.length === 1 && nameWords(fits[0].name).length >= 3 ? fits[0] : undefined;
}
