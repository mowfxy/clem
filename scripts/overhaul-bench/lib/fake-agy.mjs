// A stand-in for an agent that speaks ACP (the open Agent Client Protocol) as Clem's Antigravity connection expects it:
// no network, no model, nothing of Google's. Every wait is a fixed delay, so what is left of an answer's time is Clem's
// own, and each request is written to a trace with this PC's clock. Arguments: the trace file, the delays (JSON).
import { appendFileSync } from "node:fs";
import { answerFor, tagOf, DELAYS, EACH_MS, PIECE } from "./answer.mjs";

const file = process.argv[2], D = { ...DELAYS, ...JSON.parse(process.argv[3] || "{}") };
const trace = (ev, more) => { if (file) appendFileSync(file, JSON.stringify({ at: Date.now(), who: "antigravity", agent: process.pid, ev, ...more }) + "\n"); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
const update = (sessionId, u) => send({ method: "session/update", params: { sessionId, update: u } });
const say = (sessionId, text) => update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
const sessions = new Map();
let made = 0;
const options = (s) => [{ id: "model", name: "Model", category: "model", type: "select", currentValue: "bench-model", options: [{ value: "bench-model", name: "Bench model" }] }, { id: "thinking_level", name: "Thinking", category: "thought_level", type: "select", currentValue: s.level || "high", options: [{ value: "high", name: "High" }, { value: "low", name: "Low" }] }];
async function kinetra(server) {
  const auth = server.headers.find((h) => h.name === "Authorization").value;
  const r = await fetch(server.url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: auth }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "kinetra", arguments: { action: "guc.deadlines" } } }) });
  return (await r.text()).length;
}
async function prompt(id, { sessionId, prompt: blocks }) {
  const s = sessions.get(sessionId); if (!s) return send({ id, error: { code: -32002, message: "Session not found" } });
  const text = blocks.filter((b) => b.type === "text").map((b) => b.text).join("");
  if (text === "/usage") { say(sessionId, "### Session Usage\n- **Session total:** 1,500 tokens (prompt: 1,200, completion: 200, thinking: 100, cached: 800)\n\n### Quota Limits\n- **Gemini Models**\n  - **5-hour Limit:** 80% remaining (resets Oct 02, 2030, 10:00 UTC)\n  - **Weekly Limit:** 91% remaining (resets Oct 05, 2030)\n"); return send({ id, result: { stopReason: "end_turn" } }); }
  // A step after the first of a text tool loop (the VPS worker) carries the result, not the message: the tag is the session's.
  const tag = tagOf(text) || s.tag || 0, tools = /BENCH-TOOL/.test(text) && tag !== s.tooled, mine = s.mcp.length || s.words;
  s.tag = tag;
  trace("prompt", { session: sessionId, tag: mine ? tag : 0, chars: text.length, system: s.system.length, nth: ++s.prompts });
  const answer = answerFor(mine ? tag : 0, s.words);
  await wait(D.first);
  if (mine && tag && tools) {
    s.tooled = tag;
    if (s.mcp.length) {
      update(sessionId, { sessionUpdate: "tool_call", toolCallId: "k" + tag, title: "kinetra", kind: "other", status: "pending", rawInput: { action: "guc.deadlines" }, _meta: { mcp: { server: "kinetra", tool: "kinetra" } } });
      trace("tool", { tag }); const chars = await kinetra(s.mcp[0]).catch((e) => "failed: " + e.message); trace("toolDone", { tag, chars });
      update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "k" + tag, status: "completed" });
      await wait(D.afterTool);
    } else { trace("tool", { tag }); say(sessionId, '{"kinetra":{"action":"guc.deadlines"}}'); trace("answered", { tag: 0 }); return send({ id, result: { stopReason: "end_turn" } }); }
  }
  trace("first", { tag: mine ? tag : 0 });
  const t0 = performance.now();
  for (let at = 0, n = 1; at < answer.length; at += PIECE, n++) { say(sessionId, answer.slice(at, at + PIECE)); if (at + PIECE < answer.length) await wait(Math.max(0, t0 + n * EACH_MS - performance.now())); }
  trace("answered", { tag: mine ? tag : 0 });
  send({ id, result: { stopReason: "end_turn" } });
}
const HANDLE = {
  initialize: async () => { trace("start"); await wait(D.start); trace("ready"); return { protocolVersion: 1, agentCapabilities: { loadSession: true, promptCapabilities: { image: true, audio: true, embeddedContext: true }, mcpCapabilities: { http: true }, sessionCapabilities: { resume: {} } }, agentInfo: { name: "overhaul-bench", version: "0.0.1" } }; },
  authenticate: async () => ({ _meta: { antigravity: { tier: { name: "Google AI Pro", id: "g1-pro-tier" } } } }),
  "session/new": async (p) => open(p, `00000000-0000-4000-8000-${String(process.pid * 1000 + ++made).padStart(12, "0")}`),
  "session/resume": async (p) => open(p, p.sessionId),
  "session/set_config_option": async (p) => { const s = sessions.get(p.sessionId); if (p.configId === "thinking_level") s.level = p.value; trace("config", { session: p.sessionId, what: p.configId }); await wait(D.config); trace("configDone", { session: p.sessionId }); return { configOptions: options(s) }; },
  logout: async () => ({}),
};
async function open(p, id) {
  const a = p._meta?.antigravity || {}, s = { mcp: p.mcpServers || [], system: a.systemPrompt?.append || "", prompts: 0 };
  // The VPS worker offers no tool server: its Telegram conversations are told by their rules.
  s.words = !s.mcp.length && /telegram/i.test(s.system);
  trace("session", { session: id, tools: s.mcp.length }); await wait(D.session); sessions.set(id, s); trace("sessionReady", { session: id });
  return { sessionId: id, configOptions: options(s), _meta: { antigravity: { tier: { name: "Google AI Pro" } } } };
}
let held = "";
process.stdin.setEncoding("utf8").on("data", (d) => {
  held += d; let at;
  while ((at = held.indexOf("\n")) >= 0) {
    const line = held.slice(0, at); held = held.slice(at + 1); if (!line.trim()) continue;
    const m = JSON.parse(line); if (!m.method || m.id === undefined) continue;
    if (m.method === "session/prompt") { void prompt(m.id, m.params); continue; }
    const go = HANDLE[m.method];
    if (!go) send({ id: m.id, error: { code: -32601, message: "Method not found" } });
    else go(m.params || {}).then((result) => send({ id: m.id, result }), (e) => send({ id: m.id, error: { code: -32603, message: e.message } }));
  }
}).on("end", () => process.exit(0));
