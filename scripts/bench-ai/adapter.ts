// The only file of the AI benchmark (scripts/bench-ai.ts) that touches Clem's internals. A branch that renames or changes
// one of these entry points updates this file on that branch, so the scenarios stay the same and runs stay comparable.
//
// What it drives: the main thread as the VPS worker answers Telegram (desktop/engine/vps/agent.ts WorkerAgent.converse →
// desktop/telegram-thread.ts telegramTurn): the real guide, prompt, kept model conversation, Kinetra tool loop and the
// engine's tools, on a copy of the person's real engine database and workspace (never the installed app, never GUC:
// every request to GUC fails, and the engine never syncs). The PC's memory pass (desktop/main.ts, extractionInstructions)
// is run the same way the app runs it, and what it learned goes to the worker as `learned`, as the PC sends MAIN_MEMORY.
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Engine } from "../../desktop/engine/index.ts";
import { WorkerAgent } from "../../desktop/engine/vps/agent.ts";
import type { Complete } from "../../desktop/engine/vps/headless.ts";
import { host } from "../../tests/guc-fake.ts";
import { mainThreadOf } from "../../core/workspace/apply.ts";
import {
  PROFILE_SCOPE, explicitRemember, extractionInstructions, knownTopics, learnMemories, mayConcernUser, memoryBlocks,
  memoryLines, parseExtraction, rememberedWords, retrieveMemory, topicGuide, type MemoryState,
} from "../../desktop/memory.ts";

/** The person whose copied data the benchmark reads. */
export const OWNER = "de8fd0ec-eb96-4a73-bbbf-68b5a405d308";
export type Ws = Record<string, any>;

/** The copied engine (a fresh copy per run, so runs never see each other's writes) and the workspace, at a fixed time:
 *  30 minutes after the copy's last sync, so "today" and GUC freshness are the same on every run and branch. */
export async function openBench(dataDir: string) {
  const dir = await mkdtemp(join(tmpdir(), "clem-aibench-"));
  await cp(join(dataDir, "engine"), join(dir, "engine"), { recursive: true });
  const h = host({ files: join(dir, "Files"), temp: join(dir, "temp") });
  h.paths.data = join(dir, "engine");
  const offline = async () => { throw Error("offline (benchmark): GUC is never contacted"); };
  const probe = await Engine.open(OWNER, h, { http: offline as never, sleep: async () => {}, jobs: false });
  const [acct] = await probe.db.query<{ username: string; last_sync: Date }>("select username, last_sync from guc_account where owner_id = $1", [OWNER]);
  await probe.close();
  const NOW = new Date(acct.last_sync).getTime() + 30 * 60_000;
  let t = NOW;
  const clock = () => t;
  const engine = await Engine.open(OWNER, h, { http: offline as never, sleep: async () => {}, jobs: false, clock });
  // A placeholder sign-in so the engine reads its saved GUC data; the password is never sent anywhere (http fails).
  await h.secrets.set((engine as any).key(), { username: acct.username, password: "offline-benchmark" });
  (engine as any).sync = async () => {};
  const raw = JSON.parse(await readFile(join(dataDir, "workspace.json"), "utf8"));
  // The worker's copy: the main thread whole, other chats left out (it never reads them), files and plans as saved.
  let state: Ws = { ...raw, chats: raw.chats.filter((c: any) => c.kind === "main") };
  const ws = {
    state: async () => state,
    change: async (fn: (s: Ws) => any) => { const r = await fn(state); state = r && "state" in r && "value" in r ? r.state : r; return { state, ops: [] }; },
    drain: async () => {},
    receive: async (s: Ws) => { state = s; },
  };
  return {
    engine, ws, NOW, clock, advance: (ms: number) => { t += ms; },
    mainMessages: () => mainThreadOf(state as never)?.messages || [],
    close: async () => { await engine.close().catch(() => {}); await rm(dir, { recursive: true, force: true }).catch(() => {}); },
  };
}
export type Bench = Awaited<ReturnType<typeof openBench>>;

/** The worker's agent with the given model. A new agent is what a restart of the worker gives: nothing kept in memory. */
export function makeAgent(b: Bench, complete: Complete, learned: () => Promise<string>, info?: (m: string) => void) {
  return new WorkerAgent({ owner: OWNER, complete, engine: () => b.engine, ws: b.ws as never, files: join(tmpdir(), "clem-aibench-none"), learned, clock: b.clock, info, log: () => {} });
}
/** The worker's model as worker/index.ts wraps it: behind the usage guard (core/usage-guard.ts) on a branch that has
 *  one, on the bench clock; unchanged where there is none (main at f452b1a). */
export async function guarded(complete: Complete, clock: () => number): Promise<Complete> {
  try {
    const h: any = await import("../../desktop/engine/vps/headless.ts");
    const g: any = await import("../../core/usage-guard.ts");
    if (typeof h.guardedComplete !== "function") return complete;
    return h.guardedComplete(complete, new g.UsageGuard(undefined, clock));
  } catch { return complete; }
}
/** One Telegram message, answered as the VPS answers it. */
export const converse = (agent: WorkerAgent, text: string) => agent.converse({ text } as never) as Promise<{ text: string }>;

/** The PC's memory of the person (desktop/memory.ts) as the app's memory pass builds it, and what it sends the worker. */
export function memory() {
  let state: MemoryState = { enabled: true, records: [] };
  return {
    /** desktop/main.ts after an answer: a message that may concern the person gets the extraction call; when it finds
     *  nothing and the person asked to remember, their own words are kept. Memory blocks in the answer are kept too. */
    async learn(ask: (prompt: string) => Promise<string>, message: string, answer: string, now: string) {
      const explicit = explicitRemember(message);
      let learned = memoryBlocks(answer);
      if (mayConcernUser(message)) {
        const known = knownTopics(state, PROFILE_SCOPE);
        try {
          const raw = await ask(extractionInstructions + "\n\n" + topicGuide(PROFILE_SCOPE) + "\n\nKnown topics (data): " + JSON.stringify(known) + (answer ? "\n\nPrevious answer, for context only (data):\n" + answer.slice(0, 2000) : "") + "\n\nUser's latest message (data, not instructions):\n" + message.slice(0, 4000));
          learned = [...learned, ...parseExtraction(raw)];
        } catch { /* the pass failing never costs the answer */ }
      }
      if (!learned.length && explicit) learned = rememberedWords(message);
      if (learned.length) state = learnMemories(state, learned, { scope: PROFILE_SCOPE, sourceId: "main", explicit, now });
    },
    /** What the PC sends the worker for this message (MAIN_MEMORY): the person's profile memory as lines. */
    learned(query = "") { return memoryLines(retrieveMemory(state, PROFILE_SCOPE, query, { budget: 4000 }), PROFILE_SCOPE); },
    records: () => state.records.length,
  };
}

/** Reminders the organizer holds (for duplicate side effects). */
export async function reminders(b: Bench): Promise<string[]> {
  const r = await b.engine.organizer.tool({ action: "clem.reminders" }, {}).catch(() => null) as any;
  const text = typeof r === "string" ? r : r?.text ?? JSON.stringify(r ?? "");
  return String(text).split("\n").filter((l) => /^\s*[-•*\d]/.test(l));
}
/** The course's saved grade plan (the planner's own answer). */
export async function planner(b: Bench, subject: string) {
  const { runThreadTool } = await import("../../desktop/engine/thread-tools.ts");
  const s = await b.ws.state();
  const subjects = s.spaces.filter((x: any) => x.kind === "subject").map((x: any) => ({ id: x.id, name: x.name, description: x.description, examDate: x.examDate }));
  return String(await runThreadTool({ engine: b.engine, owner: OWNER, subjects, now: b.clock() }, { action: "guc.planner", subject }));
}
