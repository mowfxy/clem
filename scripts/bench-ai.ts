// Benchmarks Clem's AI main thread (docs/AI-BENCHMARKS.md): reliability, accuracy, token usage and speed, on the
// person's real GUC data from a copied engine database (never the installed app, never GUC itself).
//
//   node --experimental-strip-types --import ./vendor/kinetra/scripts/_register.mjs scripts/bench-ai.ts --data <dir> --label main [--live] [--repeats N] [--model claude:sonnet] [--effort low]
//   node --experimental-strip-types scripts/bench-ai.ts --compare docs/ai-bench/main.json docs/ai-bench/branch.json ...
//
// <dir> holds `engine` (a copy of Clem's engine folder, postmaster.pid deleted) and `workspace.json`. Results go to
// docs/ai-bench/<label>.json (numbers only, never what was said).
//
// Offline (default): the model is scripted, so everything Clem's own code does is measured exactly and repeatably: the
// prompt each step sends (and how much a kept conversation saves), preparation and tool time, whether remembered facts
// reach the prompt, and duplicate side effects. --live: the same scenarios answered by Claude Code kept warm as the VPS
// keeps it: real tool choice, answers, repeats, recall, tokens and latency.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { converse, guarded, makeAgent, memory, openBench, reminders, type Bench } from "./bench-ai/adapter.ts";
import { AFTER_RESTART, CHANGES, DAY, FILLER, GRADE_BURST, type Reply, type Step } from "./bench-ai/scenarios.ts";
import { similarity } from "../desktop/memory.ts";
import { putMessage, mainThreadOf } from "../core/workspace/apply.ts";
import type { Complete } from "../desktop/engine/vps/headless.ts";

const args = process.argv.slice(2);
const opt = (name: string, d?: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : d; };
const flag = (name: string) => args.includes(name);
const THREAD_FAILED = /couldn't answer that just now/i;

type Call = { kind: "turn" | "memory"; sys: number; user: number; followUp: boolean; ms: number; firstMs?: number; usage?: { input: number; cacheRead: number; cacheWrite: number; output: number } };
type StepResult = {
  id: string; session: string; ms: number; prepMs: number; toolMs: number; modelMs: number; firstMs?: number; calls: Call[]; memoryCalls: Call[];
  tools: string[]; toolsOk: boolean | null; checkOk: boolean | null; neverOk: boolean; inPromptOk: boolean | null; staleOk: boolean | null; memChars: number; failed: boolean; dupToolCalls: number; text: string; probe?: string;
};

// ---------- the models ----------
/** Scripted (offline): a step's tool requests, then a canned answer. Holds conversations like a real CLI does. */
function scriptedModel(step: () => Step | undefined): Complete {
  const me = {};
  return async ({ user, chat }) => {
    if (chat) { if (chat.followUp) chat.heldBy(me); else chat.hold(me, true, () => {}); }
    const s = step();
    // The memory pass: what a correct extraction returns for this message (nothing for most).
    if (/^You keep a private memory/.test(user)) return JSON.stringify({ memories: (s?.extract || []).map((m) => ({ ...m, about: "user" })) });
    const after = /Tool exchanges|Kinetra result/.test(user);
    if (!s?.script || after) return `Done (${s?.id || "?"}).`;
    return s.script.map((o) => JSON.stringify({ kinetra: o })).join("\n");
  };
}

// ---------- one session ----------
async function session(dataDir: string, live: boolean, choice: { model: string; effort: string }) {
  const b = await openBench(dataDir);
  await b.ws.change((s) => ({ ...s, organizer: { model: choice.model, reasoning: choice.effort } }));
  let step: Step | undefined;
  let calls: Call[] = [], memCalls: Call[] = [], tools: { action: string; args: Record<string, unknown>; result: string; ms: number }[] = [], prompt = "";
  const liveM = live ? (await import("./bench-ai/live.ts")).liveModel() : undefined;
  const base: Complete = await guarded(liveM ? liveM.complete : scriptedModel(() => step), b.clock);
  const metered = (kind: Call["kind"]): Complete => async (r) => {
    const t = Date.now();
    if (kind === "turn") prompt += (r.chat?.followUp ? "" : r.system) + "\n" + r.user;
    try { return await base(r); }
    finally {
      const m = liveM?.last();
      (kind === "turn" ? calls : memCalls).push({ kind, sys: r.chat?.followUp ? 0 : r.system.length, user: r.user.length, followUp: !!r.chat?.followUp, ms: Date.now() - t, ...(m?.firstMs !== undefined ? { firstMs: m.firstMs } : {}), ...(m?.usage ? { usage: m.usage } : {}) });
    }
  };
  const mem = memory();
  const ask = (p: string) => metered("memory")({ system: "", user: p });
  let lastText = "";
  const newAgent = () => {
    const agent = makeAgent(b, metered("turn"), async () => mem.learned(lastText)) as any;
    // Every action the model asks for, timed; a step's `fault` makes the first call of that action fail once.
    const run = agent.runTool.bind(agent);
    agent.runTool = async (e: unknown, v: unknown, tool: Record<string, unknown>) => {
      const t = Date.now(), action = String(tool?.action || "");
      let result: unknown;
      if (step?.fault === action && !tools.some((x) => x.action === action)) result = { error: "GUC didn't answer in time. Try again in a minute." };
      else result = await run(e, v, tool);
      tools.push({ action, args: tool, result: typeof result === "string" ? result : JSON.stringify(result), ms: Date.now() - t });
      return result;
    };
    return agent;
  };
  let agent = newAgent();
  const results: StepResult[] = [];
  const doStep = async (s: Step, name: string) => {
    step = s; calls = []; memCalls = []; tools = []; prompt = ""; lastText = s.text;
    b.advance(40_000);
    const t = Date.now();
    let text = "";
    try { text = (await converse(agent, s.text)).text; } catch (e) { text = "ERROR " + (e as Error).message; }
    const ms = Date.now() - t;
    const turnCalls = calls.slice(), memChars = mem.learned(s.text).length;
    await mem.learn(ask, s.text, text, new Date(b.clock()).toISOString());
    const used = tools.map((x) => x.action);
    const reply: Reply = { text, tools, prompt };
    const keys = tools.map((x) => JSON.stringify(x.args));
    const modelMs = turnCalls.reduce((n, c) => n + c.ms, 0), toolMs = tools.reduce((n, x) => n + x.ms, 0);
    results.push({
      id: s.id, session: name, ms, modelMs, toolMs, prepMs: Math.max(0, ms - modelMs - toolMs), firstMs: turnCalls[0]?.firstMs, calls: turnCalls, memoryCalls: memCalls.slice(),
      tools: used, toolsOk: s.tools ? (s.tools.length ? s.tools.every((g) => g.some((a) => used.includes(a))) : used.length === 0) : null,
      checkOk: s.check ? s.check(reply) : null, neverOk: !(s.never || []).some((a) => used.includes(a)),
      inPromptOk: s.inPrompt ? s.inPrompt.test(prompt) : null, staleOk: s.staleInPrompt ? !s.staleInPrompt.test(prompt) : null, memChars, failed: THREAD_FAILED.test(text) || text.startsWith("ERROR"),
      dupToolCalls: keys.length - new Set(keys).size, text, ...(s.probe ? { probe: s.probe } : {}),
    });
  };
  try {
    for (const s of GRADE_BURST) await doStep(s, "grade");
    for (const s of DAY) await doStep(s, "day");
    for (const s of CHANGES) await doStep(s, "memory");
    // The worker restarts (nothing kept in its memory) and the conversation moves on.
    agent = newAgent();
    const main = mainThreadOf((await b.ws.state()) as never)!;
    for (const [q, a] of FILLER) {
      b.advance(60_000);
      await b.ws.change((st) => putMessage(putMessage(st as never, main.id, { id: crypto.randomUUID(), role: "user", content: q, at: b.clock(), via: "telegram" }), main.id, { id: crypto.randomUUID(), role: "assistant", content: a, at: b.clock() + 1 }) as never);
    }
    for (const s of AFTER_RESTART) await doStep(s, "restart");
    const cps = (await reminders(b)).filter((l) => /cps/i.test(l)).length;
    return { results, cpsReminders: cps };
  } finally { liveM?.stop(); await b.close(); }
}

// ---------- metrics ----------
const pct = (xs: number[], p: number) => { if (!xs.length) return NaN; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))]; };
const mean = (xs: number[]) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN;
const rate = (xs: (boolean | null)[]) => { const v = xs.filter((x): x is boolean => x !== null); return v.length ? v.filter(Boolean).length / v.length : NaN; };
const tok = (c: Call) => c.usage ? c.usage.input + c.usage.cacheRead + c.usage.cacheWrite : Math.ceil((c.sys + c.user) / 4);

/** One session's numbers. */
function score(run: Awaited<ReturnType<typeof session>>, live: boolean) {
  const r = run.results, talk = r.filter((x) => x.session === "grade" || x.session === "day");
  // Repeats: a reply that says (nearly) what an earlier reply said, and a question asked again.
  let repeatReplies = 0, repeatQuestions = 0;
  const allowed = new Set(["g10-need-A-again"]);
  const qs: string[] = [];
  r.forEach((x, i) => {
    if (live && !allowed.has(x.id) && x.text.length > 40 && r.slice(0, i).some((y) => y.text.length > 40 && similarity(x.text, y.text) >= 0.8)) repeatReplies++;
    for (const q of x.text.match(/[^.?!\n]{12,}\?/g) || []) { if (qs.some((p) => similarity(p, q) >= 0.8)) repeatQuestions++; qs.push(q); }
  });
  const dupActions = Math.max(0, run.cpsReminders - 1) + r.reduce((n, x) => n + x.dupToolCalls, 0);
  const grade = r.filter((x) => x.session === "grade");
  const turnCalls = talk.flatMap((x) => x.calls), memCalls = talk.flatMap((x) => x.memoryCalls);
  const perTurn = talk.map((x) => x.calls.reduce((n, c) => n + tok(c), 0));
  const fresh = talk.map((x) => x.calls.reduce((n, c) => n + (c.usage ? c.usage.input + c.usage.cacheWrite : Math.ceil((c.sys + c.user) / 4)), 0));
  return {
    reliability: {
      repeatReplies: live ? repeatReplies : NaN, repeatQuestions: live ? repeatQuestions : NaN, dupActions,
      failedTurns: r.filter((x) => x.failed).length,
      correctHandling: live ? rate(r.map((x) => (x.toolsOk ?? true) && (x.checkOk ?? true) && x.neverOk && !x.failed)) : NaN,
      faultRecovered: live ? (r.find((x) => x.id === "d7-fault")?.checkOk ? 1 : 0) : NaN,
    },
    accuracy: {
      rightTool: live ? rate(r.map((x) => x.toolsOk)) : NaN,
      rightResult: live ? rate(r.map((x) => x.checkOk)) : NaN,
      gradeBurstCorrect: live ? rate(grade.map((x) => (x.toolsOk ?? true) && (x.checkOk ?? true))) : NaN,
      recallAfterRestart: live ? rate(r.filter((x) => x.probe === "recall").map((x) => x.checkOk)) : NaN,
      falseRecall: live ? 1 - rate(r.filter((x) => x.probe === "false").map((x) => x.checkOk)) : NaN,
      factInPrompt: rate(r.map((x) => x.inPromptOk)),
      staleInPrompt: 1 - rate(r.map((x) => x.staleOk)),
    },
    usage: {
      tokensPerTurn: mean(perTurn), freshTokensPerTurn: mean(fresh), session20: perTurn.reduce((a, b) => a + b, 0),
      outputPerTurn: live ? mean(talk.map((x) => x.calls.reduce((n, c) => n + (c.usage?.output || 0), 0))) : NaN,
      cachedShare: live ? turnCalls.reduce((n, c) => n + (c.usage?.cacheRead || 0), 0) / Math.max(1, turnCalls.reduce((n, c) => n + tok(c), 0)) : NaN,
      stepsPerTurn: mean(talk.map((x) => x.calls.length)), continuedShare: turnCalls.filter((c) => c.followUp).length / Math.max(1, turnCalls.length),
      memoryPassTokens: memCalls.reduce((n, c) => n + tok(c) + (c.usage?.output || 0), 0),
      memoryPassCalls: memCalls.length, memoryCharsPerTurn: mean(r.map((x) => x.memChars)),
    },
    speed: {
      prepMsP50: pct(r.map((x) => x.prepMs), 0.5), prepMsP95: pct(r.map((x) => x.prepMs), 0.95), toolMsP50: pct(r.filter((x) => x.tools.length).map((x) => x.toolMs), 0.5),
      replyMsP50: pct(r.map((x) => x.ms), 0.5), replyMsP95: pct(r.map((x) => x.ms), 0.95),
      firstMsP50: live ? pct(r.flatMap((x) => x.firstMs ?? []), 0.5) : NaN, firstMsP95: live ? pct(r.flatMap((x) => x.firstMs ?? []), 0.95) : NaN,
      gradeBurstMs: grade.reduce((n, x) => n + x.ms, 0),
    },
    steps: r.map(({ id, ms, prepMs, toolMs, modelMs, firstMs, tools, toolsOk, checkOk, neverOk, inPromptOk, staleOk, memChars, failed, calls }) => ({ id, ms, prepMs, toolMs, modelMs, firstMs, tools, toolsOk, checkOk, neverOk, inPromptOk, staleOk, memChars, failed, tokens: calls.reduce((n, c) => n + tok(c), 0), steps: calls.length })),
  };
}
type Scored = ReturnType<typeof score>;
/** Mean and spread over repeats for every number. */
function aggregate(runs: Scored[]) {
  const out: Record<string, Record<string, { mean: number; sd: number; n: number }>> = {};
  for (const group of ["reliability", "accuracy", "usage", "speed"] as const) {
    out[group] = {};
    for (const k of Object.keys(runs[0][group])) {
      const xs = runs.map((r) => (r[group] as Record<string, number>)[k]).filter((x) => Number.isFinite(x));
      const m = mean(xs);
      out[group][k] = { mean: m, sd: xs.length > 1 ? Math.sqrt(xs.reduce((n, x) => n + (x - m) ** 2, 0) / (xs.length - 1)) : 0, n: xs.length };
    }
  }
  return out;
}

// ---------- compare ----------
/** Which way is better for each number: "up" (more is better) or "down". */
const BETTER: Record<string, "up" | "down"> = {
  repeatReplies: "down", repeatQuestions: "down", dupActions: "down", failedTurns: "down", correctHandling: "up", faultRecovered: "up",
  rightTool: "up", rightResult: "up", gradeBurstCorrect: "up", recallAfterRestart: "up", falseRecall: "down", factInPrompt: "up", staleInPrompt: "down", memoryPassCalls: "down", memoryCharsPerTurn: "down",
  tokensPerTurn: "down", freshTokensPerTurn: "down", session20: "down", outputPerTurn: "down", cachedShare: "up", stepsPerTurn: "down", continuedShare: "up", memoryPassTokens: "down",
  prepMsP50: "down", prepMsP95: "down", toolMsP50: "down", replyMsP50: "down", replyMsP95: "down", firstMsP50: "down", firstMsP95: "down", gradeBurstMs: "down",
};
function times(base: number, now: number, way: "up" | "down") {
  if (!Number.isFinite(base) || !Number.isFinite(now)) return "–";
  // Under half a percent apart (a few characters in 32k) is the same.
  if (base === now || (base !== 0 && Math.abs(now - base) / Math.abs(base) < 0.005)) return "same";
  // Rates and counts where zero is reachable: compare the failures, so 0.8 → 0.95 reads as "4× fewer misses".
  const [a, b] = way === "down" ? [base, now] : [base, now];
  if (way === "down") return b === 0 ? `${a} → 0` : (a / b >= 1 ? `${(a / b).toFixed(2)}× better` : `${(b / a).toFixed(2)}× worse`);
  return a === 0 ? `0 → ${b.toFixed(2)}` : (b / a >= 1 ? `${(b / a).toFixed(2)}× better` : `${(a / b).toFixed(2)}× worse`);
}
const fmt = (x: { mean: number; sd: number; n: number } | undefined) => !x || !Number.isFinite(x.mean) ? "–" : (Math.abs(x.mean) >= 100 ? Math.round(x.mean).toString() : x.mean.toFixed(2)) + (x.n > 1 && x.sd ? ` ±${Math.abs(x.sd) >= 100 ? Math.round(x.sd) : x.sd.toFixed(2)}` : "");
async function compare(files: string[]) {
  const sets = await Promise.all(files.map(async (f) => JSON.parse(await readFile(f, "utf8"))));
  const [base, ...rest] = sets;
  const lines: string[] = [];
  for (const mode of ["offline", "live"] as const) {
    if (!base[mode]) continue;
    lines.push(`\n### ${mode === "live" ? "Live (Claude Code kept warm, as on the VPS)" : "Offline (scripted model: Clem's own code, exact)"}\n`);
    lines.push(`| Metric | ${base.label} | ${rest.map((r) => `${r.label} | vs ${base.label}`).join(" | ")} |`);
    lines.push(`|---|---|${rest.map(() => "---|---").join("|")}|`);
    for (const group of ["reliability", "accuracy", "usage", "speed"]) {
      for (const k of Object.keys(base[mode].summary[group])) {
        const b = base[mode].summary[group][k];
        if (!Number.isFinite(b.mean) && rest.every((r) => !Number.isFinite(r[mode]?.summary?.[group]?.[k]?.mean))) continue;
        lines.push(`| ${group} · ${k} | ${fmt(b)} | ${rest.map((r) => { const x = r[mode]?.summary?.[group]?.[k]; return `${fmt(x)} | ${x ? times(b.mean, x.mean, BETTER[k] || "down") : "–"}`; }).join(" | ")} |`);
      }
    }
  }
  return lines.join("\n");
}

// ---------- main ----------
if (flag("--compare")) {
  console.log(await compare(args.filter((a) => a.endsWith(".json"))));
} else {
  const data = opt("--data", process.env.CLEM_BENCH_DATA);
  if (!data) throw Error("--data <dir> (with engine/ and workspace.json) is required");
  const label = opt("--label", "run")!, live = flag("--live"), repeats = Number(opt("--repeats", live ? "2" : "5"));
  const choice = { model: opt("--model", "claude:sonnet")!, effort: opt("--effort", "low")! };
  const out = join("docs", "ai-bench", label + ".json");
  await mkdir(join("docs", "ai-bench"), { recursive: true });
  const saved = JSON.parse(await readFile(out, "utf8").catch(() => "{}"));
  const mode = live ? "live" : "offline";
  if (live) {
    // A CLI that is not signed in answers every message with "Not logged in": refuse to record that as a result.
    const status = (await import("node:child_process")).spawnSync("claude", ["auth", "status"], { encoding: "utf8", env: { ...process.env, CLAUDE_CONFIG_DIR: undefined } as never });
    if (!/"loggedIn":s*true/.test(status.stdout || "")) throw Error("--live needs this PC's claude CLI signed in (claude auth login); nothing was run.");
  }
  const runs: Scored[] = [];
  for (let i = 0; i < repeats; i++) {
    const t = Date.now();
    const s = score(await session(data, live, choice), live);
    runs.push(s);
    console.log(`[bench-ai] ${label} ${mode} run ${i + 1}/${repeats}: ${Math.round((Date.now() - t) / 1000)} s, correct ${s.reliability.correctHandling}, tokens/turn ${Math.round(s.usage.tokensPerTurn)}, reply p50 ${s.speed.replyMsP50} ms`);
  }
  let scripted: unknown;
  if (!live) scripted = await (await import("./bench-ai/reliability.ts")).reliabilityCases(data);
  const commit = (await import("node:child_process")).execSync("git rev-parse --short HEAD").toString().trim();
  saved.label = label;
  saved[mode] = { commit, at: new Date().toISOString(), repeats, ...(live ? { model: choice } : {}), summary: aggregate(runs), ...(scripted ? { scripted } : {}), runs: runs.map((r) => r.steps) };
  await writeFile(out, JSON.stringify(saved, null, 1));
  console.log(JSON.stringify(saved[mode].summary, null, 1));
  if (scripted) console.table(scripted);
  console.log("[bench-ai] wrote " + out);
}
