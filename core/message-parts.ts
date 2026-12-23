/**
 * What goes with a message beside the message itself (guides, playbooks, memory, notes), in named parts. They were one
 * joined text, so on a chat's kept CLI session any small change (a playbook that matched, a new title) sent all of it
 * again: ~5k tokens a message in a subject chat, re-read by every later step. By name, only the part that changed goes
 * again (desktop/chat-sessions.ts). Joined, the parts read exactly as the one text did.
 */
export type Part = { part: string; text: string };
export const partOf = (part: string, text: string | undefined | false): Part[] => (text && text.trim() ? [{ part, text }] : []);
export const joinParts = (parts: Part[]) => parts.map((p) => p.text).join("\n\n");
/** The parts as system messages: one each on the desktop, which remembers what each session was sent; one joined text elsewhere. */
export const partMessages = (parts: Part[], separate: boolean): { role: "system"; content: string; part?: string }[] =>
  !parts.length ? [] : separate ? parts.map((p) => ({ role: "system", content: p.text, part: p.part })) : [{ role: "system", content: joinParts(parts) }];
/** The parts cut to `max` characters in all, exactly where their joined text would be cut by `clip`. */
export function clipParts(parts: Part[], max: number, clip: (text: string, max: number) => string): Part[] {
  const out: Part[] = [];
  let left = max;
  for (const [i, p] of parts.entries()) {
    // The rest is measured whole, so a text that just fits is never cut for a separator.
    const rest = joinParts(parts.slice(i));
    if (rest.length <= left) return [...out, ...parts.slice(i)];
    if (p.text.length + 2 >= left) { const text = clip(rest, left).trimEnd(); if (text) out.push({ part: p.part, text }); return out; }
    out.push(p);
    left -= p.text.length + 2;
  }
  return out;
}
