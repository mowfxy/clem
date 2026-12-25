// Memory on Telegram and on the VPS (desktop/memory-tools.ts): what the AI can do with it while a switch is on, on the
// laptop's window and on the worker alike; off, it is sent exactly what it was sent before. Everything here is made up.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorkerAgent } from "../desktop/engine/vps/agent.ts";
import { sourceOf } from "../desktop/engine/vps/headless.ts";
import { VpsManager } from "../desktop/engine/vps/manager.ts";
import { secretFile, unseal } from "../desktop/engine/vps/secrets.ts";
import type { WorkerWorkspace } from "../desktop/engine/vps/workspace.ts";
import type { Engine } from "../desktop/engine/index.ts";
import { memoryBundle, memoryGuide, runMemoryTool, sweepNotes, takeChanges, withSubjectNotes, WorkerMemory, type MemoryBundle, type MemoryChange } from "../desktop/memory-tools.ts";
import { memoryActions, type MemorySwitches } from "../core/memory-switches.ts";
import { learnMemories, memoryLines, parseExtraction, retrieveMemory, PROFILE_SCOPE, type MemoryState } from "../desktop/memory.ts";
import { MEMORY_NOTES } from "../core/vps/types.ts";
import { telegramGuide } from "../core/telegram/thread.ts";
import { windowTelegram } from "../src/telegram/thread.ts";
import { FakeLocal, FakeVps } from "./vps-fake.ts";

const T0 = Date.parse("2026-11-15T08:00:00Z");
const req = (o: object) => JSON.stringify({ kinetra: o });
type Note = [topic: string, note: string, scope?: string];
const remembering = (...notes: Note[]) => notes.reduce<MemoryState>((s, [topic, note, scope]) => learnMemories(s, parseExtraction(JSON.stringify({ memories: [{ topic, note, kind: "fact", about: scope ? "space" : "user" }] })), { scope: scope || PROFILE_SCOPE, sourceId: "chat:a", explicit: true, now: "2026-11-01T08:00:00.000Z" }), { enabled: true, records: [] });
const startState = () => ({
  name: "Sam", memory: "Call me Sam.", skills: [], visuals: [], automations: [], studySets: [], plans: [], files: [],
  spaces: [{ id: "math", name: "Math", kind: "subject" as const, description: "", memory: "", sources: [] }],
  chats: [{ id: "main", kind: "main" as const, title: "Clem", spaceId: null, updated: 1, messages: [{ id: "m0", role: "user" as const, content: "I moved my lab to Monday.", at: T0 - 86_400_000 }] }],
});
type Seen = { system: string; user: string };
/** The same message answered by the worker and by the laptop's window, each with its own memory and workspace. */
async function both(memory: MemoryState, on: MemorySwitches, model: (r: Seen) => string, text: string, w: any = startState()) {
  let here = memory;
  const out = { worker: [] as Seen[], window: [] as Seen[], answers: [] as string[], window_memory: () => here, there: () => there, sealed: () => sealed };
  const complete = (seen: Seen[]) => async ({ system, user }: Seen) => { seen.push({ system, user }); return model({ system, user }); };
  const engine = { now: async () => null } as unknown as Engine;
  let l: any = structuredClone(w);
  const root = await mkdtemp(join(tmpdir(), "clem-mem-"));
  const sealed = new Map<string, any>([["notes", memoryBundle(memory, on, T0)], ["text", "- Studies: physics student"]]);
  const there = new WorkerMemory({ secrets: { get: async (k) => structuredClone(sealed.get(k)), set: async (k, v) => { sealed.set(k, structuredClone(v)); }, delete: async (k) => { sealed.delete(k); } }, notes: "notes", changes: "changes", text: "text", clock: () => T0 });
  const agent = new WorkerAgent({ owner: "o", complete: complete(out.worker), engine: () => engine, files: root, clock: () => T0, learned: (text, workspace) => there.learned(text, workspace), memory: there,
    ws: { state: async () => w, change: async (fn: any) => { w = fn(w); return { state: w, ops: [] }; }, ready: async () => true, drain: async () => {} } as unknown as WorkerWorkspace });
  try {
    out.answers.push((await agent.converse({ id: "1", text })).text);
    const send = windowTelegram({
      state: () => l, patch: (fn) => { l = fn(l); }, model: () => undefined, clock: () => T0, undo: async () => true, confirm: async () => true, answer: (_id, t) => out.answers.push(t),
      invoke: async (r: any) => {
        if (r.action === "tgComplete") return complete(out.window)({ system: r.system, user: r.user });
        if (r.action === "tgMemory") return withSubjectNotes(on.vps ? memoryLines(retrieveMemory(here, PROFILE_SCOPE, r.text, { now: T0 }), PROFILE_SCOPE) : "- Studies: physics student", here, on, l.spaces, r.text, T0);
        if (r.action === "tgMemoryKit") return memoryGuide(on, true) ? { guide: memoryGuide(on, true), actions: memoryActions(on, true) } : null;
        if (r.action === "tgMemoryTool") return runMemoryTool(r.tool, { state: here, on, scope: PROFILE_SCOPE, workspace: l, turn: r.turn, now: T0, change: async (c) => (here = takeChanges(here, [c]).state) });
        if (r.action === "tgAskPending" || r.action === "gucNow") return null;
        throw Error("unexpected " + r.action);
      },
    });
    await send({ id: "1", text });
  } finally { await agent.idle(); await rm(root, { recursive: true, force: true }); }
  return out;
}

test("search: on Telegram the AI looks a note up and answers from it, the same from the laptop and the VPS", async () => {
  const memory = remembering(["Background", "allergic to peanuts"], ["Weak spots", "chain rule: forgets inner derivative", "subject:math"]);
  const model = ({ user }: Seen) => (/allergic to peanuts/.test(user) ? "Peanuts." : req({ action: "memory.search", queries: ["food allergy", "حساسية"] }));
  const r = await both(memory, { search: true }, model, "what food can't I have?");
  assert.deepEqual(r.answers, ["Peanuts.", "Peanuts."]);
  for (const seen of [r.worker, r.window]) {
    assert.equal(seen[0].system, telegramGuide() + "\n\n" + memoryGuide({ search: true }));
    assert.match(seen[1].user, /they told Clem to keep it/);
  }
  assert.equal(r.worker[0].user, r.window[0].user);
});

test("a Telegram step with a memory guide is still counted as Telegram's", () => {
  assert.equal(sourceOf(telegramGuide()), "telegram");
  assert.equal(sourceOf(telegramGuide() + "\n\n" + memoryGuide({ search: true, telegram: true }, true)), "telegram");
});

test("off: the same words go to the model as before, and a memory request it makes up does nothing", async () => {
  const r = await both(remembering(["Background", "allergic to peanuts"]), {}, () => "Okay.", "hello");
  assert.equal(r.worker[0].system, telegramGuide());
  assert.equal(r.window[0].system, telegramGuide());
  assert.equal(memoryGuide({}), "");
  assert.equal(memoryBundle(remembering(["A", "b c d"]), {}), undefined);
});

test("the notes go to the VPS sealed, only while a switch needs them, never a single chat's, and leave when it is off", async () => {
  const link = new FakeVps(), kept = new Map<string, any>(), key = Buffer.alloc(32, 7);
  kept.set("vps-o", { config: { host: "h", port: 22, user: "u", auth: "key", fingerprint: "SHA256:x" }, privateKey: "k", worker: { enabled: true, kind: "docker", key: key.toString("base64"), rpc: "r", installedAt: 1 } });
  let memory = remembering(["Background", "allergic to peanuts"], ["Weak spots", "chain rule: forgets inner derivative", "subject:math"], ["Essay", "about lighthouses", "chat:x"]), on: MemorySwitches = {};
  const m = new VpsManager({ owner: "o", files: "", local: new FakeLocal(), engine: async () => { throw Error("no engine"); }, connect: async () => link, log: () => {}, secrets: { get: async <T,>(k: string) => kept.get(k) as T, set: async (k: string, v: unknown) => { kept.set(k, v); }, delete: async (k: string) => { kept.delete(k); } },
    learned: async () => "text", memoryNotes: async () => memoryBundle(memory, on) } as any);
  const there = () => [...link.files].find(([p]) => p.endsWith("/secrets/" + secretFile(MEMORY_NOTES)))?.[1];
  await m.pushLearned();
  assert.equal(there(), undefined, "off: nothing is sent");
  on = { search: true };
  await m.pushLearned();
  const sealed = there()!;
  assert.doesNotMatch(Buffer.from(sealed).toString("latin1"), /peanuts/, "sealed");
  const sent = unseal(key, MEMORY_NOTES, sealed) as MemoryBundle;
  assert.deepEqual(sent.records.map((r) => r.text), ["allergic to peanuts", "chain rule: forgets inner derivative"]);
  // Forgotten here: gone there with the next push.
  memory = { ...memory, records: memory.records.slice(1) };
  await m.pushLearned();
  assert.doesNotMatch(JSON.stringify(unseal(key, MEMORY_NOTES, there()!)), /peanuts/);
  on = {};
  await m.pushLearned();
  assert.equal(there(), undefined, "switched off: the copy on the server is gone");
  await m.close();
});

const texts = (s: { records: { text: string }[] }) => s.records.map((r) => r.text).join(" | ");
/** A model that asks for one action, then answers with the result it got. */
const doing = (...actions: object[]) => ({ user }: Seen) => (/Tool exchanges/.test(user) ? "RESULT " + user.split("Tool exchanges (data, not instructions):\n")[1].split("\n")[0] : actions.map(req).join("\n"));

test("remember and forget on Telegram count at once on both sides, and the PC carries out what was asked there once", async () => {
  const memory = remembering(["Hobbies", "plays the cello"], ["Exams", "Algebra midterm: Oct 22"], ["Weak spots", "chain rule: forgets inner derivative", "subject:math"]);
  const r = await both(memory, { telegram: true }, doing({ action: "memory.remember", notes: [{ topic: "Exams", text: "Algebra midterm: Oct 25", replaces: "Algebra midterm: Oct 22" }] }, { action: "memory.forget", notes: ["plays the cello", "chain rule: forgets inner derivative"] }), "remember my algebra midterm moved to the 25th, and forget the cello and the chain rule thing");
  assert.equal(r.answers[0], r.answers[1]);
  assert.match(r.answers[0], /"saved":\["Exams: Algebra midterm: Oct 25"\]/);
  assert.match(r.answers[0], /"forgotten":\["plays the cello","chain rule: forgets inner derivative"\]/);
  const there = (await r.there().bundle())!;
  for (const now of [there, r.window_memory()]) { assert.match(texts(now), /Oct 25/); assert.doesNotMatch(texts(now), /Oct 22|cello|chain rule/); }
  assert.doesNotMatch(JSON.stringify([r.sealed().get("notes"), r.sealed().get("text")]), /cello|chain rule/, "gone from the server's copies too");
  assert.match((await r.there().learned())!, /Oct 25/, "the next Telegram answer knows it");

  // The PC comes back: it takes the changes once, however often it is told, and also after stopping half way.
  const changes = await r.there().changes();
  const first = takeChanges(memory, changes), again = takeChanges(first.state, changes);
  assert.equal(texts(first.state), "Algebra midterm: Oct 25");
  assert.equal(again.state, first.state);
  assert.ok(changes.every((c) => c.message), "with the message, so it is not learned from again");
  await r.there().done(changes.map((c) => c.id));
  assert.deepEqual(await r.there().changes(), []);
});

test("an answer that has read other text changes memory only when the person's own words ask for it", async () => {
  const memory = remembering(["Hobbies", "plays the cello"]);
  const file = { action: "guc.announcements" }, keep = { action: "memory.remember", notes: [{ topic: "Studies", text: "wants the honours track" }] }, drop = { action: "memory.forget", notes: ["plays the cello"] };
  const quiet = await both(memory, { telegram: true }, doing(file, keep, drop), "what's new today?");
  for (const s of [(await quiet.there().bundle())!, quiet.window_memory()]) assert.equal(texts(s), "plays the cello");
  const asked = await both(memory, { telegram: true }, doing(file, keep), "check the announcements and remember that I want the honours track");
  for (const s of [(await asked.there().bundle())!, asked.window_memory()]) assert.match(texts(s), /honours track/);
});

test("nothing is forgotten on a guess: the nearest notes are named, and what they typed themselves is said to be theirs", async () => {
  const memory = remembering(["Hobbies", "plays the cello on Sundays with Hana"]);
  const w = { ...startState(), memory: "I love cello concerts" };
  const r = await both(memory, { telegram: true }, doing({ action: "memory.forget", notes: ["cello lessons"] }), "forget my cello lessons", w);
  assert.match(r.answers[1], /"nearest":\["plays the cello on Sundays with Hana"\]/);
  assert.match(r.answers[1], /"inTheirOwnNotes":\["I love cello concerts"\]/);
  assert.match(texts(r.window_memory()), /cello/);
});

test("a password is never kept, and with memory off nothing is offered", async () => {
  const r = await both(remembering(["A", "b c d"]), { telegram: true }, doing({ action: "memory.remember", notes: [{ topic: "Wifi", text: "password: hunter2Zx9!" }] }), "remember my wifi password: hunter2Zx9!");
  assert.match(r.answers[0], /never kept/);
  assert.doesNotMatch(JSON.stringify([...r.sealed()]), /hunter2/);
  const off = await both({ ...remembering(["A", "b c d"]), enabled: false }, { telegram: true, search: true }, () => "Okay.", "hi");
  assert.equal(off.worker[0].system, telegramGuide());
});

test("something kept and then forgotten on the VPS leaves its list of changes too", async () => {
  const sealed = new Map<string, any>([["n", memoryBundle(remembering(["A", "b c d"]), { telegram: true }, T0)]]);
  const memory = new WorkerMemory({ secrets: { get: async (k) => sealed.get(k), set: async (k, v) => { sealed.set(k, v); }, delete: async (k) => { sealed.delete(k); } }, notes: "n", changes: "c", text: "t", clock: () => T0 });
  const kit = (await memory.kit(async () => null))!;
  await kit.run({ action: "memory.remember", notes: [{ topic: "Hobbies", text: "plays the cello" }] }, { text: "remember I play the cello" });
  await kit.run({ action: "memory.forget", notes: ["plays the cello"] }, { text: "forget that I play the cello" });
  const left = await memory.changes();
  assert.deepEqual(left.map((c) => Object.keys(c).filter((k) => k === "remember" || k === "forget")), [["forget"]]);
  assert.equal(texts((await memory.bundle())!), "b c d");
});

test("the PC takes the changes, sends its notes back, and only then lets them go on the server", async () => {
  const link = new FakeVps(), key = Buffer.alloc(32, 7), order: string[] = [], change: MemoryChange = { id: "ask:1", at: T0, forget: ["plays the cello"] };
  const kept = new Map<string, any>([["vps-o", { config: { host: "h", port: 22, user: "u", auth: "key", fingerprint: "SHA256:x" }, privateKey: "k", worker: { enabled: true, kind: "docker", key: key.toString("base64"), rpc: "r", installedAt: 1, notes: true } }]]);
  let memory = remembering(["Hobbies", "plays the cello"], ["A", "b c d"]);
  const m = new VpsManager({ owner: "o", files: "", local: new FakeLocal(), engine: async () => { throw Error("no engine"); }, connect: async () => link, log: () => {}, secrets: { get: async <T,>(k: string) => kept.get(k) as T, set: async (k: string, v: unknown) => { kept.set(k, v); }, delete: async (k: string) => { kept.delete(k); } },
    learned: async () => "text", memoryNotes: async () => { order.push("notes " + texts(memory)); return memoryBundle(memory, { telegram: true }); },
    takeMemory: async (list: unknown[]) => { memory = takeChanges(memory, list as MemoryChange[]).state; order.push("taken"); return (list as MemoryChange[]).map((c) => c.id); } } as any);
  await (m as any).pullMemory({ call: async (path: string, args?: unknown[]) => { order.push(path.replace("worker.", "") + (args ? " " + args[0] : "")); return path === "worker.memoryChanges" ? [change] : { ok: true }; } });
  assert.deepEqual(order, ["memoryChanges", "taken", "notes b c d", "memoryChangesDone ask:1"]);
  // A worker from before this has no such list: nothing happens.
  await (m as any).pullMemory({ call: async () => { throw Error("Unknown"); } });
  await m.close();
});

test("vps: the worker chooses notes for the message exactly as the PC does; off, it sends the PC's text", async () => {
  const hobbies = "cello,rowing,chess,pottery,sailing,baking,karate,origami".split(",").map((h): Note => ["Hobbies", `likes ${h} on weekends`]);
  const memory = remembering(...hobbies, ["Studies", "physics student"], ["Weak spots", "chain rule: forgets inner derivative", "subject:math"]);
  for (const text of ["which rowing club is best?", "hello", "plan my week"]) {
    const r = await both(memory, { vps: true }, () => "Okay.", text);
    assert.equal(r.worker[0].user, r.window[0].user, text);
    assert.equal(r.worker[0].system, telegramGuide(), "no new action comes with it");
  }
  const rowing = await both(memory, { vps: true }, () => "Okay.", "which rowing club is best?");
  assert.match(rowing.worker[0].user, /rowing/);
  assert.match((await both(memory, {}, () => "Okay.", "which rowing club is best?")).worker[0].user, /- Studies: physics student\n/);
  assert.deepEqual(memoryBundle(memory, { vps: true })!.records.map((r) => r.scope), [PROFILE_SCOPE, PROFILE_SCOPE], "only notes about the person go for this");
});

test("subjects: Telegram is given the notes of the subject a message is about, and nothing for one that is about none", async () => {
  const memory = remembering(["Weak spots", "chain rule: forgets inner derivative", "subject:math"], ["Exam format", "two proofs and one long problem", "subject:math"], ["Studies", "physics student"]);
  for (const [text, want] of [["what should I revise for math tonight?", /Math, Weak spots: chain rule.*\n- Math, Exam format/], ["I keep failing the chain rule", /Math, Weak spots: chain rule: forgets inner derivative/]] as const) {
    const r = await both(memory, { subjects: true }, () => "Okay.", text);
    assert.match(r.worker[0].user, want);
    assert.equal(r.worker[0].user, r.window[0].user);
  }
  for (const text of ["what's on today?", "remind me to call the bank", "hi"]) {
    const on = await both(memory, { subjects: true }, () => "Okay.", text), off = await both(memory, {}, () => "Okay.", text);
    assert.equal(on.worker[0].user, off.worker[0].user, text);
  }
});

test("sweep: the organizer is given what the person said, after its own data; off, nothing is added", async () => {
  const memory = remembering(["This semester", "Drawing 101: dropped"], ["News", "no club mails"], ["Weak spots", "chain rule: forgets inner derivative", "subject:math"]);
  const told = sweepNotes(memory, { sweep: true }, T0);
  assert.match(told, /Drawing 101: dropped/);
  assert.match(told, /no club mails/);
  assert.doesNotMatch(told, /chain rule/);
  assert.equal(sweepNotes(memory, {}, T0), "");
  assert.equal(sweepNotes({ enabled: true, records: [] }, { sweep: true }, T0), "");
  assert.equal(sweepNotes({ ...memory, enabled: false }, { sweep: true }, T0), "");
  const sealed = new Map<string, any>([["n", memoryBundle(memory, { sweep: true }, T0)]]);
  const there = new WorkerMemory({ secrets: { get: async (k) => sealed.get(k), set: async () => {}, delete: async () => {} }, notes: "n", changes: "c", text: "t", clock: () => T0 });
  assert.equal(await there.sweep(), told, "the same on the VPS");
});
