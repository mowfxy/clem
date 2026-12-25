// A stand-in for the Codex CLI: speaks enough of `codex app-server` for Clem to sign in, list a model and stream an
// answer at a fixed pace, with no network and no model. The same prompt always gives the same bytes at the same times.
// Its own CPU is reported apart ("stand-in"), never as the app's.
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { answerFor, tagOf, DELAYS, EACH_MS, PIECE } from "./answer.mjs";
// Arguments: the trace file, the delays (JSON), then Codex's own.
const [file, delays, ...args] = process.argv.slice(2), D = { ...DELAYS, ...JSON.parse(delays || "{}") };
const trace = (ev, more) => { if (file) appendFileSync(file, JSON.stringify({ at: Date.now(), who: "codex", agent: process.pid, ev, ...more }) + "\n"); };
if (args.includes("login") && args.includes("status")) { console.log("Logged in using ChatGPT"); process.exit(0); }
if (!args.includes("app-server")) process.exit(1);
const send = (o) => process.stdout.write(JSON.stringify(o) + "\n");
let threads = 0, turns = 0;
const running = new Map();
const uuid = (n) => `00000000-0000-4000-8000-${String(process.pid * 1000 + n).padStart(12, "0")}`;
createInterface({ input: process.stdin }).on("line", (line) => {
  let m; try { m = JSON.parse(line); } catch { return; }
  if (m.id === undefined) return;
  const ok = (result) => send({ id: m.id, result });
  if (m.method === "initialize") { trace("start"); return void setTimeout(() => { trace("ready"); ok({}); }, D.start); }
  if (m.method === "model/list") return ok({ data: [{ model: "bench-model", displayName: "Bench model", isDefault: true, defaultReasoningEffort: "medium", supportedReasoningEfforts: [{ reasoningEffort: "low", description: "Low" }, { reasoningEffort: "medium", description: "Medium" }] }] });
  if (m.method === "account/read") return ok({ account: { type: "chatgpt", email: "sam@example.com", planType: "plus" } });
  if (m.method === "account/rateLimits/read") return ok({ rateLimits: { primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: 4102444800 }, secondary: { usedPercent: 5, windowDurationMins: 10080, resetsAt: 4102444800 } } });
  if (m.method === "thread/start") { const id = uuid(++threads); trace("session", { session: id }); return void setTimeout(() => { trace("sessionReady", { session: id }); ok({ thread: { id } }); }, D.session); }
  if (m.method === "thread/resume") return ok({ thread: { id: m.params.threadId } });
  if (m.method === "turn/interrupt") { clearInterval(running.get(m.params.turnId)); return ok({}); }
  if (m.method !== "turn/start") return ok({});
  const { threadId } = m.params, id = "turn-" + ++turns, itemId = "item-" + turns, text = String(m.params.input?.[0]?.text || "");
  ok({ turn: { id } });
  const tag = tagOf(text), answer = answerFor(/private memory/i.test(text.slice(0, 4000)) ? 0 : tag);
  trace("prompt", { session: threadId, tag, chars: text.length });
  let at = 0;
  send({ method: "item/started", params: { threadId, item: { id: itemId, type: "agentMessage" } } });
  const done = () => {
    trace("answered", { tag });
    send({ method: "item/completed", params: { threadId, item: { id: itemId, type: "agentMessage", text: answer } } });
    send({ method: "thread/tokenUsage/updated", params: { threadId, tokenUsage: { last: { inputTokens: Math.ceil(text.length / 4), cachedInputTokens: 0, outputTokens: Math.ceil(answer.length / 4) } } } });
    send({ method: "turn/completed", params: { threadId, turn: { id, status: "completed" } } });
  };
  const stream = () => { trace("first", { tag }); const timer = setInterval(() => { send({ method: "item/agentMessage/delta", params: { threadId, itemId, delta: answer.slice(at, at + PIECE) } }); at += PIECE; if (at >= answer.length) { clearInterval(timer); done(); } }, EACH_MS); running.set(id, timer); };
  running.set(id, setTimeout(stream, D.first));
}).on("close", () => process.exit(0));
