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
/** One name is the other with only middle names left out: "Nader Sample" and "Nader Fekry Aly Sample". The first and the
 *  last are the same. It says they could be one person, not that they are. */
export function middleLeftOut(a: string, b: string) {
  const x = nameWords(a), y = nameWords(b);
  return x.length > 1 && y.length > 1 && x.at(-1) === y.at(-1) && x.length !== y.length && (shorterName(a, b) || shorterName(b, a));
}
/** How many letters apart two spellings are ("ali" and "aly": 1). */
function apart(a: string, b: string) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + Number(a[i - 1] !== b[j - 1])); row = next; }
  return row[b.length];
}
/** Whether an address can be this person's: every name written in it is one of theirs, give or take how it is spelled
 *  ("nader.ali-sample@…" for Nader Fekry Aly Sample). A word can be several of their names written as one, spelled its own
 *  way ("nooreldin" is Nour Eldin, "nadersample" Nader Fekry Sample). One with another name in it ("nader.adel-sample@…")
 *  can't. */
export function addressFits(email: string, name: string) {
  const names = nameWords(name).slice(0, 8), all = names.join("");
  const runs = Array.from({ length: 2 ** names.length - 1 }, (_, i) => names.filter((_, at) => (i + 1) & (1 << at)).join(""));
  return email.split("@")[0].toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2)
    .every((w) => all.includes(w) || runs.some((n) => apart(w, n) <= (Math.min(w.length, n.length) > 5 ? 2 : 1)));
}

/** The one person in `found` who is `name`: their whole name, or, as the directory often writes it, at least three of
 *  their names in order. Two names alone fit too many people, and two people who fit is nobody (the person chooses). */
export function samePerson(name: string, found: MailPerson[]): MailPerson | undefined {
  const full = fullName(name);
  if (!full) return undefined;
  const exact = found.filter((f) => fullName(f.name) === full), fits = found.filter((f) => shorterName(f.name, name));
  return exact.length ? (exact.length === 1 ? exact[0] : undefined) : fits.length === 1 && nameWords(fits[0].name).length >= 3 ? fits[0] : undefined;
}
