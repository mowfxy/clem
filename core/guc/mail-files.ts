export type MailAttachment = { originalName?: string; name: string; type: string; data: Uint8Array<ArrayBuffer> };
export const MAX_MAIL_FILES = 10, MAX_MAIL_BYTES = 10_000_000;
/** The most people one email goes to, To, Cc and Bcc together. */
export const MAX_PEOPLE = 20;
/** The three places a person can be on an email. Only the sender ever sees who is in Bcc. */
export const FIELDS = ["to", "cc", "bcc"] as const;
export type Field = (typeof FIELDS)[number];
/** Who is on an email, field by field, each only in the first field that has them (`key`: what makes two the same). */
export function onlyOnce<T>(people: Partial<Record<Field, T[]>>, key: (p: T) => string): Record<Field, T[]> {
  const seen = new Set<string>(), keep = (list: T[] = []) => list.filter((p) => { const k = key(p).trim().toLowerCase(); return !seen.has(k) && !!seen.add(k); });
  return { to: keep(people.to), cc: keep(people.cc), bcc: keep(people.bcc) };
}
/** The outgoing copy can have a different name, never a different file type. */
export function mailName(original: string, proposed?: string) {
  const name = proposed?.trim();
  if (!name || name === original) return original;
  if (/[\\/:*?"<>|\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(name) || /[. ]$/.test(name)) return null;
  const ext = (s: string) => /^.+(\.[^.]+)$/.exec(s)?.[1] || "";
  const suffix = ext(original), given = ext(name);
  if (given && given.toLowerCase() !== suffix.toLowerCase()) return null;
  const out = given ? name : name + suffix;
  return out.length <= 255 ? out : null;
}

export function attachmentProblem(files: MailAttachment[]) {
  if (files.length > MAX_MAIL_FILES) return "Attach up to 10 files.";
  if (files.some(f => !f.name.trim() || f.name.length > 255 || /[\\/\x00-\x1f]/.test(f.name))) return "Choose a shorter file name without slashes or control characters.";
  if (files.some(f => !f.data.length)) return "Empty files cannot be attached.";
  if (files.reduce((sum, f) => sum + f.data.length, 0) > MAX_MAIL_BYTES) return "Attachments must total 10 MB or less.";
}
