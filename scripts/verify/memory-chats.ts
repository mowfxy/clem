/**
 * The same realistic study chats through three versions of Clem's memory: before the last memory update (default
 * 2abb244^), main, and this checkout. Prints what each version stores after every chat, what it sends with a message,
 * and what this checkout's cleanup leaves of the older versions' memory.
 *
 *   node --experimental-strip-types scripts/verify/memory-chats.ts [beforeRef] [mainRef]
 *
 * No AI is called. Each chat carries what the extraction model returned for it under the older prompts (the junk
 * people saw: "learning lecture 10", a weak spot from one question, the same preference three times), and every version
 * gets exactly that, so the difference shown is what each version's code does with it. A version whose gate would not
 * have asked the model at all stores nothing for that message.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const refs = { before: process.argv[2] || "2abb244^", main: process.argv[3] || "main" };
async function load(ref: string) {
  const dir = join(tmpdir(), `clem-memory-chats-${process.pid}-${ref.replace(/\W/g, "_")}`);
  for (const file of ["desktop/memory.ts", "core/memory-topics.ts", "core/project-memory.ts", "core/secrets.ts"]) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), execFileSync("git", ["show", `${ref}:${file}`], { encoding: "utf8" }));
  }
  return import(pathToFileURL(join(dir, "desktop/memory.ts")).href);
}
const versions: Record<string, any> = {
  [`before (${refs.before})`]: await load(refs.before),
  [`main (${refs.main})`]: await load(refs.main),
  branch: await import(new URL("../../desktop/memory.ts", import.meta.url).href),
};

type Item = { key: string; text: string; kind: "fact" | "preference"; about: "user" | "space"; until?: string };
const S = "subject:calc", M = "user:me";
const sp = (key: string, text: string, extra: Partial<Item> = {}): Item => ({ key, text, kind: "fact", about: "space", ...extra });
const me = (key: string, text: string, extra: Partial<Item> = {}): Item => ({ key, text, kind: "fact", about: "user", ...extra });
const pref = (key: string, text: string): Item => ({ key, text, kind: "preference", about: "user" });
const chats: { label: string; scope: string; chat: string; day: number; message: string; returned: Item[] }[] = [
  { label: "lecture 10", scope: S, chat: "a", day: 1, message: "ok I'm on lecture 10 now, can you walk me through the first example?", returned: [sp("Studying", "Lecture 10", { until: "2026-11-22" }), me("Studies", "learning lecture 10")] },
  { label: "one parametrization question", scope: S, chat: "a", day: 1, message: "I don't get parametrization, how do I parametrize the circle x^2+y^2=4?", returned: [sp("Weak spots", "parametrization")] },
  { label: "preference #1", scope: M, chat: "b", day: 2, message: "I prefer short answers", returned: [pref("Answer style", "short answers")] },
  { label: "preference #2", scope: M, chat: "c", day: 5, message: "please keep it short, I prefer brief replies", returned: [pref("Answer style", "prefers brief replies")] },
  { label: "preference #3", scope: M, chat: "d", day: 8, message: "I'd rather have short answers, like I said", returned: [pref("Style", "short answers")] },
  { label: "lecture 11 + one question", scope: S, chat: "e", day: 9, message: "I'm studying lecture 11 now, what's Green's theorem?", returned: [sp("Studying", "Lecture 11 slides", { until: "2026-11-30" }), me("Interests", "interested in Green's theorem")] },
  { label: "one-off plan request", scope: M, chat: "f", day: 10, message: "I have the calc quiz on Thursday, make me a study plan for this week", returned: [me("Plans", "study plan: calc Mon-Wed, quiz Thu"), me("Studies", "wants a study plan for this week")] },
  { label: "wrong attempt (session 2)", scope: S, chat: "g", day: 12, message: "is this right? r(t) = (cos t, sin t) for the circle of radius 2", returned: [sp("Weak spots", "parametrization: forgets the radius")] },
  { label: "same mistake (session 3)", scope: S, chat: "h", day: 16, message: "I got r(t) = (cos 2t, sin 2t), is that correct?", returned: [sp("Weak spots", "parametrization: forgets the radius")] },
  { label: "real goal + exam date", scope: M, chat: "i", day: 17, message: "my calc midterm is on Dec 20 and I'm aiming for an A", returned: [me("Exams", "Calc midterm: Dec 20", { until: "2026-12-21" }), me("Goals", "Calc target: A")] },
];
const day = (n: number) => new Date(Date.parse("2026-11-01T10:00:00Z") + (n - 1) * 86_400_000).toISOString();
const notes = (s: any) => s.records.filter((r: any) => !r.supersededBy).flatMap((r: any) => r.text.split("; ").map((n: string) => `${r.key.replace(/^(?:pref:)?topic:/, "")}: ${n}`));
const turns = new Map<string, number>();
const states: Record<string, any> = {};
const rows: Record<string, Record<string, string>> = {};
for (const name of Object.keys(versions)) states[name] = { enabled: true, records: [] };
for (const c of chats) {
  const turn = (turns.get(c.chat) || 0) + 1;
  turns.set(c.chat, turn);
  const row: Record<string, string> = {};
  for (const [name, m] of Object.entries(versions)) {
    const asks = m.worthLearning ? m.worthLearning(c.message, c.scope, turn) : m.mayConcernUser(c.message);
    const was = notes(states[name]);
    if (asks) states[name] = m.learnMemories(states[name], c.returned, { scope: c.scope, sourceId: "chat:" + c.chat, explicit: false, now: day(c.day) });
    const added = notes(states[name]).filter((n: string) => !was.includes(n));
    row[name] = !asks ? "(not asked)" : added.length ? added.join(" | ") : "nothing";
  }
  rows[c.label] = row;
}
console.log("\nWhat each version saves after each chat (same model output for all):");
console.table(rows);
const now = Date.parse(day(18));
const summary: Record<string, Record<string, string | number>> = {};
for (const [name, m] of Object.entries(versions)) {
  const s = states[name];
  const subjectBlock = m.memoryLines(m.retrieveMemory(s, S, "can you quiz me?", { now }), S);
  const mainBlock = m.memoryLines(m.retrieveMemory(s, M, "hi", { now }), M);
  summary[name] = { "notes stored": notes(s).length, "chars sent in a calc chat": subjectBlock.length, "chars sent in the main thread": mainBlock.length };
}
console.log("\nEnd state:");
console.table(summary);
for (const [name] of Object.entries(versions)) console.log(`\n${name} stores:\n  ${notes(states[name]).join("\n  ") || "(nothing)"}`);
// What this checkout does to memory an older version saved, on its first sync (desktop/main.ts moveToTopics).
const b = versions.branch;
console.log("\nThis checkout's cleanup on upgrade, applied to each older version's memory:");
for (const name of Object.keys(versions).slice(0, 2)) {
  const s = JSON.parse(JSON.stringify(states[name]));
  const cleaned = b.cleanMemory(b.topicsFrom(s, day(18)), day(18));
  const kept = notes(cleaned);
  console.log(`\n${name}: ${notes(s).length} notes → ${kept.length}; ${b.memoryLines(b.retrieveMemory(cleaned, S, "can you quiz me?", { now }), S).length} chars sent in a calc chat`);
  console.log("  " + kept.join("\n  "));
  if (cleaned.pending?.length) console.log("  waiting for a second session (not memory): " + cleaned.pending.map((p: any) => p.note).join(", "));
}
