// People's names as the portal and the directory write them. No parsers here: the window imports it.
import type { MailPerson } from "./people.ts";

export const nameKey = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase().replace(/^(dr|prof|eng|mr|mrs|ms)\.?\s+/, "");

/** The one person in `found` who is `name`: the directory often writes fewer of someone's names than the portal. Every
 *  name the directory gives must be one of theirs, and the first must match; two such people is nobody (the person
 *  chooses), never a guess. */
export function samePerson(name: string, found: MailPerson[]): MailPerson | undefined {
  const full = nameKey(name).split(" ");
  const fits = found.filter((f) => { const n = nameKey(f.name).split(" ").filter(Boolean); return n.length >= 2 && n[0] === full[0] && n.every((w) => full.includes(w)); });
  const exact = fits.filter((f) => nameKey(f.name) === full.join(" "));
  return exact.length === 1 ? exact[0] : fits.length === 1 ? fits[0] : undefined;
}
