/**
 * Memory recall, before and after: runs the same scripted student (facts learned over many turns, some later changed)
 * through this checkout's desktop/memory.ts and through the one at a git ref (default: main), and prints recall,
 * stale and false recalls, memory characters per turn and how many messages cost an extraction side call.
 *
 *   node --experimental-strip-types scripts/verify/memory-bench.ts [ref]
 *
 * No AI is called: what extraction would return is scripted, so the numbers measure what is kept and what is sent.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const ref = process.argv[2] || "main";
const dir = join(tmpdir(), "clem-memory-bench-" + process.pid);
for (const file of ["desktop/memory.ts", "core/memory-topics.ts", "core/project-memory.ts", "core/text-cut.ts", "core/secrets.ts"]) {
  mkdirSync(join(dir, file, ".."), { recursive: true });
  writeFileSync(join(dir, file), execFileSync("git", ["show", `${ref}:${file}`], { encoding: "utf8" }));
}
const before = await import(pathToFileURL(join(dir, "desktop/memory.ts")).href);
const after = await import(new URL("../../desktop/memory.ts", import.meta.url).href);

type Item = { key: string; text: string; kind: "fact" | "preference"; about: "user" | "space"; replaces?: string };
const f = (key: string, text: string): Item => ({ key, text, kind: "fact", about: "user" });
/** What extraction returns, turn by turn, for a 3rd-year student using the grade planner. Later turns change earlier facts
 *  without saying which note they replace (the AI often leaves "replaces" out). */
const turns: Item[][] = [
  [f("Studies", "3rd-year computer science at GUC")], [f("Studies", "tutorial group T14")],
  [f("Exams", "DSA midterm: Oct 22")], [f("Exams", "Networks midterm: Oct 25")], [f("Exams", "Physics final: Dec 20")],
  [f("Goals", "Target GPA: 3.3")], [f("Goals", "internship at a fintech next summer")],
  [f("People", "Dr. Hana: CSEN 701 lecturer")], [f("People", "Omar: study partner")],
  [{ key: "Answer style", text: "short answers", kind: "preference", about: "user" }],
  [f("This semester", "CSEN 701 quiz 2: will miss")], [f("This semester", "MATH 203 midterm: got 18/25")],
  ...Array.from({ length: 30 }, (_, i) => [f(["Background", "Studies", "Projects"][i % 3], `side fact ${i} about hobby${i}`)]),
  // Changes.
  [f("Exams", "DSA midterm: Oct 29")], [f("This semester", "CSEN 701 quiz 2: got 8/10")], [f("Goals", "Target GPA: 3.5")],
];
const day = (n: number) => new Date(Date.parse("2026-09-01T10:00:00Z") + n * 3600_000).toISOString();
function build(m: typeof after) {
  let s = { enabled: true, records: [] as unknown[] };
  turns.forEach((items, i) => { s = m.learnMemories(s, items, { scope: "chat:main", sourceId: "chat:" + i, explicit: items[0].kind === "preference" ? "preferences" : false, now: day(i) }); });
  return JSON.parse(JSON.stringify(s)); // as read back after a restart
}
const queries: { q: string; want: string[]; stale: string[] }[] = [
  { q: "when is my DSA midterm?", want: ["Oct 29"], stale: ["Oct 22"] },
  { q: "what did I get in CSEN 701 quiz 2?", want: ["got 8/10"], stale: ["will miss"] },
  { q: "what GPA am I aiming for?", want: ["3.5"], stale: ["3.3"] },
  { q: "who teaches csen701", want: ["Dr. Hana"], stale: [] },
  { q: "what do I need in the MATH 203 final?", want: ["18/25"], stale: [] },
  { q: "who is my study partner", want: ["Omar"], stale: [] },
  { q: "when is the physics final", want: ["Dec 20"], stale: [] },
];
const now = Date.parse("2026-09-20T00:00:00Z");
function score(m: typeof after) {
  const s = build(m);
  let hits = 0, wanted = 0, stale = 0, chars = 0;
  for (const { q, want, stale: old } of queries) {
    const text = m.memoryLines(m.retrieveMemory(s, "chat:main", q, { now }), "chat:main");
    chars += text.length;
    for (const w of want) { wanted++; if (text.includes(w)) hits++; }
    for (const o of old) if (text.includes(o)) stale++;
  }
  const notes = s.records.filter((r: { supersededBy?: string }) => !r.supersededBy).reduce((n: number, r: { text: string }) => n + r.text.split("; ").length, 0);
  return { recall: hits / wanted, staleRecalls: stale, avgMemoryChars: Math.round(chars / queries.length), notesKept: notes };
}
const messages = {
  nothing: ["what do I need in the final?", "when is my exam?", "show my grades", "can you open my notes", "how many absences do I have left?", "what if I get 7 in quiz 3?", "ok thanks", "explain recursion", "can I still pass DSA?", "what's my GPA?"],
  memorable: ["I'm 3rd year now", "I missed quiz 2 in CSEN 701", "the DSA midterm was moved to Oct 29", "Dr. Hana teaches CSEN 701", "actually it's on the 25th", "I prefer short answers", "my target GPA is 3.5", "remember: my TA is Omar"],
};
function gate(m: typeof after) {
  return { sideCallsOnQuestions: messages.nothing.filter(m.mayConcernUser).length + "/" + messages.nothing.length, memorableCaught: messages.memorable.filter(m.mayConcernUser).length + "/" + messages.memorable.length };
}
const rows = { [ref]: { ...score(before), ...gate(before) }, branch: { ...score(after), ...gate(after) } };
console.table(rows);
const b = rows[ref], a = rows.branch;
console.log(`recall ${(b.recall * 100).toFixed(0)}% → ${(a.recall * 100).toFixed(0)}%; stale recalls ${b.staleRecalls} → ${a.staleRecalls}; memory chars per turn ${b.avgMemoryChars} → ${a.avgMemoryChars} (${(b.avgMemoryChars / a.avgMemoryChars).toFixed(1)}× smaller)`);
