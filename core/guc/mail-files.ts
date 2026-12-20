export type MailAttachment = { name: string; type: string; data: Uint8Array<ArrayBuffer> };
export const MAX_MAIL_FILES = 10, MAX_MAIL_BYTES = 10_000_000;
export function attachmentProblem(files: MailAttachment[]) {
  if (files.length > MAX_MAIL_FILES) return "Attach up to 10 files.";
  if (files.some(f => !f.name.trim() || f.name.length > 255 || /[\\/\x00-\x1f]/.test(f.name))) return "Choose a shorter file name without slashes or control characters.";
  if (files.some(f => !f.data.length)) return "Empty files cannot be attached.";
  if (files.reduce((sum, f) => sum + f.data.length, 0) > MAX_MAIL_BYTES) return "Attachments must total 10 MB or less.";
}
