// A kept CLI session holds every note it was sent, also after the person corrected or forgot one. It is told once: what
// the note's topic holds now, never the words that are gone. What a session believes is kept as one fingerprint per topic
// (desktop/chat-sessions.ts sentAfter replaces a topic's older one), holding only hashes of its notes.
import { isTopicKey, joinNotes, noteHash, notesOf, topicName } from "../core/memory-topics.ts";
import { PROFILE_SCOPE, type Memory } from "./memory.ts";

type Note = Pick<Memory, "scope" | "key" | "text">;
const HEAD = "context:memory of ";
const notes = (m: Note) => (isTopicKey(m.key) ? notesOf(m.text) : [m.text]);
const headOf = (m: Note) => HEAD + `${m.scope} ${m.key}`.replace(/:/g, ";") + ":";
/** What each topic of these holds, by its head. */
function held(records: Note[]) {
  const by = new Map<string, Map<string, string>>();
  for (const m of records) {
    const at = headOf(m), topic = by.get(at) || new Map<string, string>();
    for (const n of notes(m)) topic.set(noteHash(n), n);
    by.set(at, topic);
  }
  return by;
}
/** The fingerprints of the notes one message carries. */
export const believed = (memories: Note[]) => [...held(memories)].map(([head, topic]) => head + [...topic.keys()].join("."));
/**
 * What a kept session must be told, and its fingerprints after this message. `current`: every note there is now.
 */
export function memoryChanges(sent: Iterable<string>, memories: Note[], current: Note[]): { told: string; prints: string[] } {
  const now = held(current), carries = held(memories), lines: string[] = [], prints = new Map(believed(memories).map((p) => [p.slice(0, p.lastIndexOf(":") + 1), p]));
  for (const print of sent) {
    if (!print.startsWith(HEAD)) continue;
    const head = print.slice(0, print.lastIndexOf(":") + 1), before = print.slice(head.length).split(".").filter(Boolean), is = now.get(head) || new Map<string, string>();
    if (before.every((h) => is.has(h))) { prints.set(head, head + [...new Set([...before, ...(carries.get(head)?.keys() || [])])].join(".")); continue; }
    const where = head.slice(HEAD.length, -1), space = where.indexOf(" "), key = where.slice(space + 1).replace(/;/g, ":");
    const name = (isTopicKey(key) ? topicName(key) : "One thing noted earlier") + (where.slice(0, space) === PROFILE_SCOPE.replace(":", ";") ? "" : " (in this space)");
    lines.push(`- ${name}: ${is.size ? "now only " + joinNotes([...is.values()]) : "nothing any more"}`);
    prints.set(head, head + [...is.keys()].join("."));
  }
  return {
    told: lines.length ? `Memory changed since earlier in this conversation: the person corrected or deleted something. What these topics hold now replaces everything given under them before; do not use what is no longer there, and do not bring the change up:\n${lines.join("\n")}` : "",
    prints: [...prints.values()],
  };
}
