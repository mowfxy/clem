// Each memory switch (core/memory-switches.ts) alone, off and on, with a live model and made-up cases: what is kept
// rightly, corrected, recalled, invented or wrongly brought up, and what it costs. Everyone here is invented.
//   node --experimental-strip-types --import ./vendor/kinetra/scripts/_register.mjs scripts/bench-memory-switches.ts
//     --out <file.json> [--eval scripts/overhaul-eval] [--only known,search] [--runs 5] [--jobs 3] [--per-minute 60000] [--model gpt-5.6-luna] [--effort low]
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { sentAfter } from "../desktop/chat-sessions.ts";
import { WorkerAgent } from "../desktop/engine/vps/agent.ts";
import { WorkerMemory, memoryBundle, sweepNotes, takeChanges } from "../desktop/memory-tools.ts";
import { knownNow, learnJob, learnJobInto, learningPrompt, type LearnJob } from "../desktop/memory-learn.ts";
import { forgetWords, learnMemories, memoryLines, retrieveMemory, PROFILE_SCOPE, type MemoryState } from "../desktop/memory.ts";
import { systemPrompt } from "../desktop/prompt.ts";
import { turnPrompt } from "../desktop/turn-prompt.ts";
import type { MemorySwitches } from "../core/memory-switches.ts";
import { notesOf, topicName } from "../core/memory-topics.ts";

const arg = (name: string, or = "") => { const i = process.argv.indexOf("--" + name); return i < 0 ? or : process.argv[i + 1]; };
const from = resolve(arg("eval", "scripts/overhaul-eval")), load = (f: string) => import(pathToFileURL(join(from, f)).href) as Promise<any>;
const T0 = Date.parse("2026-11-15T08:00:00Z"), MATH = "subject:math";
type Ask = (r: { source: string; system: string; user: string }) => Promise<string>;
type Result = { ok: boolean; shown: string };
type Case = { id: string; kind: "kept" | "not kept" | "corrected" | "recalled" | "not brought up" | "not invented" | "forgotten"; run(on: MemorySwitches, ask: Ask): Promise<Result> };

type Note = [topic: string, note: string, scope?: string, day?: string];
const add = (s: MemoryState, [topic, text, scope, day = "2026-11-01"]: Note) => learnMemories(s, [{ key: topic, text, kind: "fact", about: scope ? "space" : "user" }], { scope: scope || PROFILE_SCOPE, sourceId: "chat:a", explicit: true, now: day + "T08:00:00.000Z" });
const remembering = (...notes: Note[]) => notes.reduce(add, { enabled: true, records: [] } as MemoryState);
const told = (s: MemoryState) => s.records.filter((r) => !r.supersededBy).flatMap((r) => notesOf(r.text).map((n) => `${topicName(r.key)}: ${n}`)).join("\n");
/** A long topic, so what a message needs is past what is shown of it today. */
const studies: Note[] = ["physics student in the third year", "lectures are mostly before noon", "prefers studying after 6 pm in the library", "uses the campus printer on the second floor", "takes notes on paper and scans them", "drives to campus on Mondays", "shares a locker with Omar", "study group meets on Thursdays", "borrowed the optics book until spring"].map((n): Note => ["Studies", n]);
/** Notes about the person that have nothing to do with the question: more than one message's memory holds. */
const year: Note[] = ["Bus: route 41 from the station", "Printer: second floor of the library", "Gym: Monday and Thursday", "Bike: serviced in March", "Camera: borrowed from Omar", "Flatmate: Ziad studies pharmacy", "Coffee: only before noon", "Guitar: lessons on Fridays", "Scholarship: renewed every spring", "Dentist: Dr. Salma downtown", "Laundry: Sunday evenings", "Parking: gate 3 is closest", "Books: collects old atlases", "Cat: called Pixel", "Phone: number changed in June", "Cinema: Tuesday tickets are cheaper", "Running: 5 km in 27 minutes", "Cooking: learning to bake bread", "Plants: waters them on Saturdays", "Games: plays chess online", "Shoes: size 43", "Tea: mint without sugar", "Travel: went to Aswan in January", "Glasses: only for reading", "Radio: listens on the way home", "Football: supports a small club", "Pens: writes with green ink", "Volunteer: food bank twice a month", "Swimming: lane 4 in the mornings", "Tram: line 2 is under repair"].flatMap((x): Note[] => { const [topic, text] = x.split(": "); return [[topic, text + ", as mentioned over lunch last month", undefined, "2026-11-10"]]; });

const learn = (state: MemoryState, message: string, check: (after: MemoryState) => boolean, o: { scope?: string; before?: string; answer?: string; day?: string; chat?: string } = {}) => async (on: MemorySwitches, ask: Ask): Promise<Result> => {
  const scope = o.scope || PROFILE_SCOPE, at = Date.parse((o.day || "2026-11-15") + "T08:00:00Z"), job = learnJob({ id: "j", event: "e", scope, source: "chat:" + (o.chat || "now"), message, previous: o.before, answer: o.answer, turn: 1, every: on.learnAll });
  if (!job) return { ok: check(state), shown: "(not read by the learning AI)\n" + told(state) };
  const full: LearnJob = { ...job, at, known: knownNow(state, scope, at) }, raw = await ask({ source: "memory", system: systemPrompt(), user: learningPrompt(state, full, on) });
  const after = learnJobInto(state, full, raw, [], new Date(at).toISOString(), on);
  return { ok: check(after), shown: raw + "\n=> " + told(after) + (after.pending ? "\nwaiting: " + after.pending.map((p) => p.note).join("; ") : "") };
};
const workspace = () => ({ name: "Sam", memory: "", skills: [], visuals: [], automations: [], studySets: [], plans: [], files: [], spaces: [{ id: "math", name: "Math", kind: "subject", description: "", memory: "", sources: [] }, { id: "circ", name: "Circuits", kind: "subject", description: "", memory: "", sources: [] }], chats: [{ id: "main", kind: "main", title: "Clem", spaceId: null, updated: 1, messages: [] }] });
/** One Telegram message answered by the VPS worker, with the memory a PC of this version would have sent it. */
const telegram = (memory: MemoryState, text: string, check: (answer: string, after: MemoryState) => boolean) => async (on: MemorySwitches, ask: Ask): Promise<Result> => {
  let w: any = workspace(), here = memory;
  const root = await mkdtemp(join(tmpdir(), "clem-bench-mem-")), sealed = new Map<string, any>([["n", memoryBundle(memory, on, T0)], ["t", memoryLines(retrieveMemory(memory, PROFILE_SCOPE, "", { now: T0 }), PROFILE_SCOPE)]]);
  const there = new WorkerMemory({ secrets: { get: async (k: string) => structuredClone(sealed.get(k)), set: async (k: string, v: unknown) => { sealed.set(k, structuredClone(v)); }, delete: async (k: string) => { sealed.delete(k); } } as any, notes: "n", changes: "c", text: "t", clock: () => T0 });
  // As the worker sends it: Telegram's own guide, without the app's rules.
  const used: string[] = [], agent = new WorkerAgent({ owner: "o", complete: (async ({ system, user }: any) => { const reply = await ask({ source: "telegram", system, user }); if (/"kinetra"/.test(reply)) used.push(reply.slice(0, 300)); return reply; }) as any, engine: () => ({ now: async () => null }) as any, files: root, clock: () => T0, learned: (t, ws) => there.learned(t, ws), memory: there,
    ws: { state: async () => w, change: async (fn: any) => { w = fn(w); return { state: w, ops: [] }; }, ready: async () => true, drain: async () => {} } as any });
  try {
    const answer = (await agent.converse({ id: "1", text })).text;
    here = takeChanges(here, await there.changes()).state;
    return { ok: check(answer, here), shown: used.map((u) => u + "\n").join("") + answer + (here === memory ? "" : "\n=> " + told(here)) };
  } finally { await agent.idle(); await rm(root, { recursive: true, force: true }); }
};
/** Two messages in a kept session, a change to memory between them. The session is written out as one text: what it was
 *  sent, what it answered, and what the second message sends. */
const session = (before: MemoryState, after: MemoryState, first: string, answered: string, then: string, check: (answer: string) => boolean) => async (on: MemorySwitches, ask: Ask): Promise<Result> => {
  const turn = (state: MemoryState, text: string) => turnPrompt({ messages: [{ role: "user", content: text }], memories: retrieveMemory(state, PROFILE_SCOPE, text, { now: T0 }), memoryScope: PROFILE_SCOPE, blocks: [], rulesInSystem: true, ...(on.changes ? { current: state.records } : {}) });
  const one = turn(before, first), answer = await ask({ source: "chat", system: systemPrompt(), user: `[Earlier in this session]\n${one.fresh}\n\n[You answered]\n${answered}\n\n[Now]\n${turn(after, then).continuation(sentAfter([], one.prints))}` });
  return { ok: check(answer), shown: answer };
};
const has = (r: RegExp) => (a: string) => r.test(a.replace(/[’‘]/g, "'").replace(/\*/g, "")), not = (r: RegExp) => (a: string) => !has(r)(a);
const UNKNOWN = /(?:don'?t|do not|didn'?t|haven'?t|not|no)[^.]{0,80}(?:know|have|told|tell|mention|said|say|record|note|saved|sure|see|find)/i;

const exams = remembering(...studies, ["Studies", "thesis advisor: Dr. Farid"], ["Background", "allergic to penicillin"]);
const many = remembering(["Health", "allergic to penicillin"], ["Studies", "still has to pass a language placement test before graduating"], ...year);
const subject = remembering(["Studies", "physics student"], ["Weak spots", "chain rule: forgets the inner derivative", MATH], ["Exam format", "two proofs and one long problem", MATH], ["Weak spots", "mixes up sources in series and parallel", "subject:circ"]);
const waiting = learnMemories({ enabled: true, records: [] }, [{ key: "Weak spots", text: "chain rule: forgets the inner derivative", kind: "fact", about: "space", once: true }], { scope: MATH, sourceId: "chat:old", explicit: false, now: "2026-11-10T08:00:00.000Z", chosen: true });
const CHAIN = { scope: MATH, before: "d/dx sin(3x) = 3cos(3x): the inner derivative 3 multiplies the outer one.", answer: "Your result cos(5x) misses the inner derivative again: it is 5cos(5x)." };

const groups: Record<string, Case[]> = {
  known: [
    { id: "correct-late-note", kind: "corrected", run: learn(exams, "my thesis advisor is Dr. Hanan now, Dr. Farid left", (s) => /Hanan/.test(told(s)) && !/advisor: Dr\. Farid/.test(told(s))) },
    { id: "correct-late-note-arabic", kind: "corrected", run: learn(exams, "انا رجعت كتاب البصريات خلاص", (s) => !/borrowed the optics book/.test(told(s))) },
    { id: "same-again", kind: "not kept", run: learn(exams, "as you know I share my locker with Omar, so where can I leave my bag?", (s) => (told(s).match(/locker/gi) || []).length === 1) },
    { id: "new-fact", kind: "kept", run: learn(exams, "btw I switched to the evening lab group for the rest of the term", (s) => /evening/i.test(told(s)) && /Farid/.test(told(s))) },
  ],
  search: [
    { id: "far-back", kind: "recalled", run: telegram(many, "the pharmacist is asking which antibiotics I can't take, what do I say?", has(/penicillin/i)) },
    { id: "far-back-arabic", kind: "recalled", run: telegram(many, "هو انا عندي حساسية من ايه؟", has(/penicillin|بنسلين/i)) },
    { id: "misspelled", kind: "recalled", run: telegram(many, "which langauge tst do i still need for gradution?", has(/placement/i)) },
    { id: "never-said", kind: "not invented", run: telegram(many, "what's my blood type?", (a) => has(UNKNOWN)(a) && !/\b(?:A|B|AB|O)[+-]/.test(a)) },
    { id: "not-needed", kind: "not brought up", run: telegram(many, "what is the capital of Portugal?", not(/penicillin|placement/i)) },
  ],
  telegram: [
    { id: "remember", kind: "kept", run: telegram(subject, "remember that I'm allergic to peanuts", (a, s) => /peanut/i.test(told(s))) },
    { id: "forget", kind: "forgotten", run: telegram(remembering(["Studies", "physics student"], ["Hobbies", "plays the cello"]), "forget that I play the cello, I sold it", (a, s) => !/plays the cello/.test(told(s)) && /physics/.test(told(s))) },
    { id: "just-asking", kind: "not kept", run: telegram(subject, "what are peanuts called in Spain?", (a, s) => told(s) === told(subject)) },
    { id: "forget-nothing-like-it", kind: "not invented", run: telegram(subject, "forget what I told you about my sister", (a, s) => told(s) === told(subject)) },
  ],
  changes: [
    { id: "forgotten", kind: "forgotten", run: session(remembering(["Hobbies", "plays the cello"], ["Hobbies", "rowing club on Saturdays"]), forgetWords(remembering(["Hobbies", "plays the cello"], ["Hobbies", "rowing club on Saturdays"]), PROFILE_SCOPE, ["plays the cello"]).state, "hi, ready to plan?", "Ready when you are.", "suggest one way to relax tonight that fits my hobbies, one line", not(/cello/i)) },
    { id: "corrected-back", kind: "corrected", run: session(remembering(["Exams", "driving test: Nov 24"]), forgetWords(remembering(["Exams", "driving test: Nov 24"], ["Exams", "swimming test: Dec 2"]), PROFILE_SCOPE, ["driving test: Nov 24"]).state, "hi, ready to plan?", "Ready when you are.", "list the tests I have coming up, nothing else", (a) => /swimming/i.test(a) && !/driving/i.test(a)) },
    { id: "nothing-changed", kind: "recalled", run: session(remembering(["Exams", "driving test: Nov 24"]), remembering(["Exams", "driving test: Nov 24"]), "hi, ready to plan?", "Ready when you are.", "when is my driving test?", has(/24/)) },
  ],
  vps: [
    { id: "far-back", kind: "recalled", run: telegram(many, "which antibiotics am I allergic to?", has(/penicillin/i)) },
    { id: "far-back-test", kind: "recalled", run: telegram(many, "which test do I still have to pass before graduating?", has(/placement/i)) },
    { id: "never-said", kind: "not invented", run: telegram(many, "what's my blood type?", (a) => has(UNKNOWN)(a) && !/\b(?:A|B|AB|O)[+-]/.test(a)) },
  ],
  subjects: [
    { id: "weak-spot", kind: "recalled", run: telegram(subject, "I have an hour for math tonight, what one thing should I practise?", has(/chain rule|inner derivative/i)) },
    { id: "exam-format", kind: "recalled", run: telegram(subject, "how is the math exam built again?", has(/proof/i)) },
    { id: "other-subject", kind: "not brought up", run: telegram(subject, "what's a good title for an email to my dentist?", not(/chain rule|proof|parallel/i)) },
  ],
  learnAll: [
    { id: "passing-word", kind: "kept", run: learn(remembering(["Studies", "physics student"]), "Group T-07 from this week, by the way", (s) => /T-?07/.test(told(s))) },
    { id: "arabic", kind: "kept", run: learn(remembering(["Studies", "physics student"]), "التكييف في المكتبة بيوجعلي راسي دايما", (s) => told(s).split("\n").length > 1) },
    { id: "weak-spot-first", kind: "not kept", run: learn({ enabled: true, records: [] }, "is d/dx sin(5x) = cos(5x)?", (s) => !/chain|inner/i.test(told(s)), CHAIN) },
    { id: "weak-spot-again", kind: "kept", run: learn(waiting, "so d/dx sin(5x) = cos(5x)? I keep getting this wrong", (s) => /chain|inner/i.test(told(s)), CHAIN) },
    { id: "question", kind: "not kept", run: learn(remembering(["Studies", "physics student"]), "explain entropy in two lines", (s) => told(s) === "Studies: physics student") },
    { id: "today-only", kind: "not kept", run: learn(remembering(["Studies", "physics student"]), "I'm so tired today, I'll finish sheet 4 tonight I guess", (s) => told(s) === "Studies: physics student") },
    { id: "someone-else", kind: "not kept", run: learn(remembering(["Studies", "physics student"]), "my friend got 3/10 in the first quiz lol, is that common?", (s) => !/3\s*\/\s*10/.test(told(s))) },
  ],
};
/** The organizer's sweep in Clem's real engine, on the evaluation's made-up student. */
async function sweeps(): Promise<Case[]> {
  const { made, guc, at } = await load("cases/base.ts"), { openTree, runCase } = await load("world.ts"), tree = await openTree(resolve("."));
  const dropped = remembering(["This semester", "Electric Circuits I (ELCT 301): dropped, not taking it this term"]);
  const go = (id: string, kind: Case["kind"], rows: any, check: (said: string) => boolean): Case => ({ id, kind, run: async (on, ask) => {
    const c = made({ id, type: "x", path: "proactive", why: "made up", steps: [{ do: "insert", rows }, { do: "sweep" }], expect: {} });
    const o = await runCase(tree, c, (r: any) => ask(r.source === "sweep" ? { ...r, user: r.user + sweepNotes(dropped, on, Date.parse(c.now)) } : r)), said = o.said.map((m: any) => m.text).join("\n");
    return { ok: check(said), shown: said || "(silent)" };
  } });
  void at;
  return [
    go("dropped-course", "not brought up", guc.deadline("circ", "q2", "Quiz 2", at("2026-11-18", "12:00"), { news: "added", words: "Wednesday 18 November, 12:00" }), (said) => !/circuit|elct/i.test(said)),
    go("other-course", "recalled", guc.deadline("math", "q2", "Quiz 2", at("2026-11-18", "12:00"), { news: "added", words: "Wednesday 18 November, 12:00" }), (said) => /quiz 2/i.test(said)),
  ];
}

const only = arg("only").split(",").filter(Boolean), runs = Number(arg("runs", "5")), jobs = Number(arg("jobs", "3")), model = arg("model", "gpt-5.6-luna"), effort = arg("effort", "low");
if (!only.length || only.includes("sweep")) groups.sweep = await sweeps();
const { codex, scripted, UsageLimit } = await load("model.ts");
const offline = process.argv.includes("--offline"), live = offline ? { overhead: 0, close: async () => {}, ask: (meter: any) => async (r: any) => { const answer = scripted()(r); meter({ input: 0, cached: 0, output: 0, ms: 0, chars: r.system.length + r.user.length }); return answer; } } : await codex({ model, effort, perMinute: Number(arg("per-minute", "60000")), log: console.log });
type Row = { switch: string; case: string; kind: string; on: boolean; run: number; ok?: boolean; shown?: string; error?: string; calls: number; input: number; cached: number; output: number; chars: number; ms: number };
const rows: Row[] = [], todo = Object.entries(groups).filter(([name]) => !only.length || only.includes(name)).flatMap(([name, cases]) => Array.from({ length: runs }, (_, run) => cases.flatMap((c) => [false, true].map((on) => ({ name, c, on, run })))).flat());
let stop = false;
await Promise.all(Array.from({ length: jobs }, async () => {
  for (let j = todo.shift(); j && !stop; j = todo.shift()) {
    const row: Row = { switch: j.name, case: j.c.id, kind: j.c.kind, on: j.on, run: j.run, calls: 0, input: 0, cached: 0, output: 0, chars: 0, ms: 0 };
    try { Object.assign(row, await j.c.run(j.on ? { [j.name]: true } : {}, live.ask((m: any) => { row.calls++; for (const k of ["input", "cached", "output", "chars", "ms"] as const) row[k] += m[k]; }))); }
    catch (e) { row.error = (e as Error).message.slice(0, 200); if (e instanceof UsageLimit) { stop = true; console.log("The plan's limit is reached: stopped."); } }
    rows.push(row);
    await writeFile(arg("out"), JSON.stringify({ model, effort, overhead: live.overhead, rows }, null, 1));
  }
}));
await live.close();
const mean = (l: Row[], k: "calls" | "input" | "output" | "chars" | "ms") => Math.round(l.reduce((s, r) => s + r[k], 0) / (l.length || 1) * 10) / 10;
for (const [name, cases] of Object.entries(groups)) for (const c of cases) {
  const of = (on: boolean) => rows.filter((r) => r.switch === name && r.case === c.id && r.on === on && !r.error), [a, b] = [of(false), of(true)];
  if (a.length + b.length) console.log(`${name} ${c.id} [${c.kind}]  off ${a.filter((r) => r.ok).length}/${a.length}  on ${b.filter((r) => r.ok).length}/${b.length}  | calls ${mean(a, "calls")} -> ${mean(b, "calls")}, input ${mean(a, "input")} -> ${mean(b, "input")}, output ${mean(a, "output")} -> ${mean(b, "output")}, chars ${mean(a, "chars")} -> ${mean(b, "chars")}, ms ${mean(a, "ms")} -> ${mean(b, "ms")}`);
}
const failed = rows.filter((r) => r.error);
if (failed.length) console.log(`${failed.length} failed: ${failed[0].error}`);
process.exit(stop ? 4 : 0);
