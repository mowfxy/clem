// The model on the VPS worker (docs/GUC-VPS-ENGINE.md "Model on the VPS"), in order: an API key the person typed for
// the worker (Clem never reads keys from their CLIs), else a CLI Clem installed and signed in to on the VPS from Settings
// (Claude Code, Codex, Grok or Gemini; or one they put there themselves: `claude`, `codex` or `grok`), else none: sweeps
// run on rules alone and Telegram stays with the desktop.
// The agent that answers Telegram on the worker with this model is desktop/engine/vps/agent.ts.
import Anthropic from "@anthropic-ai/sdk";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { AppServer } from "../../app-server.ts";
import { streamTurn } from "../../codex-stream.ts";
import { AcpConnection } from "../../acp.ts";
import { parseGrokReply } from "../../grok.ts";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";

export type Complete = (r: { system: string; user: string; model?: string }) => Promise<string>;
export type ModelKey = { provider: "anthropic"; key: string; model?: string };
export const DEFAULT_MODEL = "claude-opus-5-5";

export function apiComplete(k: ModelKey, client = new Anthropic({ apiKey: k.key })): Complete {
  return async ({ system, user }) => {
    const r = await client.messages.create({ model: k.model || DEFAULT_MODEL, max_tokens: 16000, output_config: { effort: "low" }, system, messages: [{ role: "user", content: user }] } as Anthropic.MessageCreateParamsNonStreaming);
    if (r.stop_reason === "refusal") throw Error("The model declined this request.");
    return r.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  };
}

const run = (cmd: string, args: string[], input: string, timeout = 180_000, env: NodeJS.ProcessEnv = process.env) => new Promise<string>((resolve, reject) => {
  const p = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"], env: { ...env } });
  let out = "", err = "";
  const t = setTimeout(() => { p.kill(); reject(Error("The model took too long.")); }, timeout);
  p.stdout.on("data", (b) => { out += b; }); p.stderr.on("data", (b) => { err += b; });
  p.on("error", (e) => { clearTimeout(t); reject(e); });
  p.on("close", (code) => { clearTimeout(t); code === 0 ? resolve(out.trim()) : reject(Error(err.trim().slice(0, 300) || "The model CLI failed.")); });
  p.stdin.end(input);
});
/** One conversation on a model: the first `send` carries the instructions, later ones only what is new. */
export type Chat = { send(text: string): Promise<string>; close(): void; readonly dead: boolean };

// Claude Code kept open on stream-json, as the desktop does (desktop/claude.ts): no built-in tools or MCP (the worker's
// agent asks for its actions in text), and no session files left behind.
export const CLAUDE_CHAT_ARGS = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--tools", "", "--strict-mcp-config", "--no-session-persistence"];
const SEND_LIMIT = 300_000;
/** A spare process older than this is replaced (it is only ever waiting, so nothing is lost). */
const SPARE_AGE = 60 * 60_000;

type Proc = { stdin: NodeJS.WritableStream; stdout: NodeJS.ReadableStream; stderr: NodeJS.ReadableStream; kill(): unknown; on(e: "close" | "error", f: (x?: unknown) => void): unknown };
/** One open Claude Code: each `send` is one message, answered by its `result` event. */
class ClaudeProcess {
  dead = false;
  private buffer = ""; private err = "";
  private waiting?: { resolve(s: string): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> };
  private child: Proc;
  constructor(start: () => Proc) {
    this.child = start();
    this.child.stdout.on("data", (b: Buffer) => { this.buffer += b.toString("utf8"); let i; while ((i = this.buffer.indexOf("\n")) >= 0) { this.line(this.buffer.slice(0, i)); this.buffer = this.buffer.slice(i + 1); } });
    this.child.stderr.on("data", (b: Buffer) => { this.err = (this.err + b.toString("utf8")).slice(-2000); });
    const gone = (e?: unknown) => { this.dead = true; this.settle(undefined, Error((e as Error)?.message || this.err.trim().slice(0, 300) || "The model CLI stopped.")); };
    this.child.on("close", () => gone()); this.child.on("error", gone);
  }
  private line(raw: string) {
    if (!raw.trim()) return;
    let e: { type?: string; subtype?: string; is_error?: boolean; result?: unknown };
    try { e = JSON.parse(raw); } catch { return; }
    if (e.type !== "result") return;
    if (e.is_error || (e.subtype && e.subtype !== "success")) this.settle(undefined, Error(String(e.result || e.subtype || "The model CLI failed.").slice(0, 300)));
    else this.settle(String(e.result ?? "").trim());
  }
  private settle(value?: string, error?: Error) {
    const w = this.waiting; if (!w) return;
    this.waiting = undefined; clearTimeout(w.timer);
    error ? w.reject(error) : w.resolve(value!);
  }
  send(text: string): Promise<string> {
    if (this.dead) return Promise.reject(Error("The model CLI stopped."));
    if (this.waiting) return Promise.reject(Error("The model is still answering."));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.close(); this.settle(undefined, Error("The model took too long.")); }, SEND_LIMIT);
      this.waiting = { resolve, reject, timer };
      this.child.stdin.write(JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text }] } }) + "\n");
    });
  }
  close() { if (this.dead) return; this.dead = true; try { this.child.kill(); } catch { /* gone */ } }
}

/** Claude Code started ahead of time: starting the CLI is the slowest part of an answer (the desktop keeps its own warm
 *  too), so one spare is always waiting, and each conversation stays on one process for every step of its answer. */
export class WarmClaude {
  private spare?: { p: ClaudeProcess; at: number };
  private refresh?: ReturnType<typeof setInterval>;
  private start: () => Proc;
  constructor(env: NodeJS.ProcessEnv, start?: () => Proc) {
    this.start = start || (() => spawn("claude", CLAUDE_CHAT_ARGS, { stdio: ["pipe", "pipe", "pipe"], env: { ...env } }) as unknown as Proc);
  }
  /** Keeps one spare ready (and replaces it when it died or has waited too long). */
  warm() {
    if (this.spare && !this.spare.p.dead && Date.now() - this.spare.at < SPARE_AGE) return;
    this.spare?.p.close();
    try { this.spare = { p: new ClaudeProcess(this.start), at: Date.now() }; } catch { this.spare = undefined; }
    if (!this.refresh) { this.refresh = setInterval(() => this.warm(), 10 * 60_000); this.refresh.unref?.(); }
  }
  /** A conversation on the spare (a new process if none is ready); the next spare starts at once. */
  chat(system: string): Chat {
    this.warm();
    const p = this.spare?.p || new ClaudeProcess(this.start);
    this.spare = undefined;
    setImmediate(() => this.warm());
    let first = true;
    return {
      // Instructions go in the first message: the spare was started before they were known.
      send: (text) => { const msg = first && system ? "Instructions (follow them):\n" + system + "\n\n" + text : text; first = false; return p.send(msg); },
      close: () => p.close(),
      get dead() { return p.dead; },
    };
  }
  complete: Complete = async ({ system, user }) => { const c = this.chat(system); try { return await c.send(user); } finally { c.close(); } };
  stop() { clearInterval(this.refresh); this.refresh = undefined; this.spare?.p.close(); this.spare = undefined; }
}

/** Codex kept open as `codex app-server`, the same connection the desktop keeps warm (desktop/codex.ts): each
 *  conversation is its own ephemeral, read-only thread on it, and every step of an answer continues that thread. */
export class WarmCodex {
  private server?: AppServer;
  private start: () => ChildProcessWithoutNullStreams;
  constructor(env: NodeJS.ProcessEnv, start?: () => ChildProcessWithoutNullStreams) {
    this.start = start || (() => spawn("codex", ["app-server", "-c", 'cli_auth_credentials_store="file"', "-c", "features.shell_tool=false", "-c", "features.unified_exec=false"], { stdio: ["pipe", "pipe", "pipe"], env: { ...env } }));
  }
  /** The open connection (a new one when there is none or it closed). */
  warm(): AppServer {
    if (!this.server || this.server.dead) { try { this.server = new AppServer(this.start()); } catch (e) { this.server = undefined; throw e; } }
    return this.server;
  }
  chat(system: string): Chat {
    let server: AppServer | undefined, closed = false, first = true;
    const session: { threadId?: string } = {};
    return {
      send: async (text) => {
        if (closed) throw Error("The model CLI stopped.");
        // A follow-up stays on the connection its thread is on: if that closed, the conversation is gone.
        if (server && server.dead) throw Error("The model CLI stopped.");
        server ||= this.warm();
        const msg = first && system ? "Instructions (follow them):\n" + system + "\n\n" + text : text;
        first = false;
        let out = "";
        await streamTurn(server, session, msg, undefined, [], (t) => { out += t; }, () => closed, {}, SEND_LIMIT);
        return out.trim();
      },
      close: () => { closed = true; },
      get dead() { return closed || !!server?.dead; },
    };
  }
  complete: Complete = async ({ system, user }) => { const c = this.chat(system); try { return await c.send(user); } finally { c.close(); } };
  stop() { this.server?.close(); this.server = undefined; }
}
/** An agent spoken to over the Agent Client Protocol (desktop/acp.ts), as the desktop runs Gemini: Grok's own
 *  `grok agent stdio` and Google's Antigravity agent. */
export type AcpAgent = {
  name: string;
  start: () => ChildProcessWithoutNullStreams;
  /** Where its sessions work: an empty folder of the worker's own (the agent asks for Clem's actions in text). */
  cwd: string;
  /** Its sign-in method, asked for once per process (Gemini's "oauth-personal"); Grok is signed in already. */
  authenticate?: string;
  /** Extra session/new fields (Gemini: no built-in tools). */
  session?: Record<string, unknown>;
  /** A stderr line saying it wants a sign-in page: signed out on the server, so the process ends at once. */
  signedOut?: (line: string) => boolean;
  /** Each session costs the agent memory: an idle process that held this many is replaced. */
  maxSessions?: number;
};
type AcpLive = { acp: AcpConnection; child: ChildProcessWithoutNullStreams; ready: Promise<void>; sessions: number; open: number; err: string; signedOut?: boolean; text: Map<string, (t: string) => void> };
/** Ends the agent with what it started (Gemini's harness): it runs in a process group of its own on Linux. */
const endTree = (child: ChildProcessWithoutNullStreams) => { try { if (process.platform !== "win32" && child.pid) process.kill(-child.pid, "SIGTERM"); else child.kill(); } catch { try { child.kill(); } catch { /* gone */ } } };
const DECLINED = "The model declined this request.";

/** Grok or Gemini kept open: one agent process started ahead (and again whenever it ends), each conversation its own ACP
 *  session on it, every step of an answer a session/prompt on that session. The agent's own requests (permission to run
 *  a tool) are refused: on the worker it asks for Clem's actions in text, like the other CLIs. */
export class WarmAcp {
  private live?: AcpLive;
  private agent: AcpAgent;
  constructor(agent: AcpAgent) { this.agent = agent; }
  private process(): AcpLive {
    const l = this.live;
    if (l && !l.acp.closed && !(l.open === 0 && l.sessions >= (this.agent.maxSessions || Infinity))) return l;
    if (l && !l.acp.closed) endTree(l.child);
    mkdirSync(this.agent.cwd, { recursive: true });
    const child = this.agent.start(), acp = new AcpConnection(child);
    const live: AcpLive = { acp, child, ready: Promise.resolve(), sessions: 0, open: 0, err: "", text: new Map() };
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (t: string) => {
      live.err = (live.err + t).slice(-4000);
      if (this.agent.signedOut && t.split("\n").some((line) => this.agent.signedOut!(line.trim()))) { live.signedOut = true; endTree(child); }
    });
    acp.onNotification = (method, params) => {
      const u = params?.update;
      if (method === "session/update" && u?.sessionUpdate === "agent_message_chunk" && u.content?.type === "text") live.text.get(String(params.sessionId))?.(String(u.content.text || ""));
    };
    acp.onRequest = async (method, params) => {
      if (method !== "session/request_permission") throw Object.assign(Error("Not supported"), { code: -32601 });
      const reject = (Array.isArray(params?.options) ? params.options : []).find((o: { kind?: string; optionId?: unknown }) => o?.kind === "reject_once" && typeof o.optionId === "string")?.optionId;
      return reject ? { outcome: { outcome: "selected", optionId: reject } } : { outcome: { outcome: "cancelled" } };
    };
    live.ready = (async () => {
      // The first start on a server may unpack the agent, which takes a while.
      await acp.request("initialize", { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: "clem", title: "Clem", version: "1" } }, 240_000);
      if (this.agent.authenticate) await acp.request("authenticate", { methodId: this.agent.authenticate }, 120_000);
    })();
    live.ready.catch(() => {});
    this.live = live;
    return live;
  }
  private failure(live: AcpLive, e: unknown) {
    const m = (e as Error)?.message || "";
    if (live.signedOut || /authenticat|sign in|unauthori[sz]ed|logged out/i.test(m)) return Error(`${this.agent.name} on your VPS is signed out. Turn the VPS switch off and on again to sign in.`);
    return Error(`${this.agent.name} on your VPS failed: ` + (m || live.err.trim().slice(-300) || "it stopped."));
  }
  /** Starts the agent ahead of the first message (starting it is the slow part). */
  warm() { this.process(); }
  chat(system: string): Chat {
    let live: AcpLive | undefined, session: string | undefined, closed = false, first = true;
    const close = () => {
      if (closed) return;
      closed = true;
      if (!live) return;
      live.open--;
      if (session && !live.acp.closed) live.acp.request("session/close", { sessionId: session }, 10_000).catch(() => {});
      // A process that held its share of sessions is replaced once nothing runs on it.
      if (live.open === 0 && live.sessions >= (this.agent.maxSessions || Infinity) && this.live === live) { endTree(live.child); this.live = undefined; }
    };
    return {
      send: async (text) => {
        if (closed) throw Error("The model CLI stopped.");
        // A follow-up stays on the process its session is on: if that ended, the conversation is gone.
        if (live?.acp.closed) throw Error("The model CLI stopped.");
        if (!live) { live = this.process(); live.open++; }
        const l = live;
        try {
          await l.ready;
          if (!session) {
            session = String((await l.acp.request("session/new", { cwd: this.agent.cwd, mcpServers: [], ...this.agent.session }, 120_000))?.sessionId || "");
            if (!session) throw Error("The agent opened no session.");
            l.sessions++;
          }
        } catch (e) { close(); throw this.failure(l, e); }
        const msg = first && system ? "Instructions (follow them):\n" + system + "\n\n" + text : text;
        first = false;
        let out = "";
        const id = session;
        l.text.set(id, (t) => { out += t; });
        try {
          const r = await l.acp.request<{ stopReason?: string }>("session/prompt", { sessionId: id, prompt: [{ type: "text", text: msg }] }, SEND_LIMIT);
          if (r?.stopReason === "refusal") throw Error(DECLINED);
          return out.trim();
        } catch (e) {
          if (!l.acp.closed) l.acp.notify("session/cancel", { sessionId: id });
          close();
          throw (e as Error).message === DECLINED ? e : this.failure(l, e);
        } finally { l.text.delete(id); }
      },
      close,
      get dead() { return closed || !!live?.acp.closed; },
    };
  }
  complete: Complete = async ({ system, user }) => { const c = this.chat(system); try { return await c.send(user); } finally { c.close(); } };
  stop() { if (this.live) endTree(this.live.child); this.live = undefined; }
}
export type WarmChats = WarmClaude | WarmCodex | WarmAcp;

/** Only what the agent needs: an API key in the worker's environment would bypass the person's own plan. */
const KEYS = ["XAI_API_KEY", "GROK_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_CLOUD_PROJECT", "GOOGLE_APPLICATION_CREDENTIALS", "GOOGLE_GENAI_USE_VERTEXAI"];
const withoutKeys = (env: NodeJS.ProcessEnv) => { const e: NodeJS.ProcessEnv = { ...env, NO_COLOR: "1" }; for (const k of KEYS) delete e[k]; return e; };
const work = (data: string | undefined, name: string) => join(data ? join(data, "tmp") : tmpdir(), name);

/** Grok's own agent over ACP (`grok agent stdio`, which the desktop already asks for the plan's usage), signed in with
 *  `grok login` under the worker's HOME. */
export function grokAgent(env: NodeJS.ProcessEnv, data?: string, cmd = "grok", args = ["agent", "stdio"]): AcpAgent {
  const cwd = work(data, "grok-work");
  return { name: "Grok", cwd, start: () => spawn(cmd, args, { cwd, env: withoutKeys(env), stdio: ["pipe", "pipe", "pipe"], detached: process.platform !== "win32" }) };
}

/** How the sign-in helper (cli-scripts.ts AGY_HELPER) and this agree that the agent wants Google's sign-in page. */
const AGY_MARK = "__CLEM_ANTIGRAVITY_URL__", AGY_PRINTED = "Open the following link to authenticate the ACP server: ";
/** Google's Antigravity agent Clem installed in <data>/agy (cli-scripts.ts AGY_INSTALL), signed in under GEMINI_HOME. */
export function antigravityAgent(data: string, env: NodeJS.ProcessEnv): AcpAgent {
  const dir = join(data, "agy"), cwd = work(data, "agy-work"), temp = join(data, "tmp");
  // Each start unpacks the agent (about 1 GB) into its own temporary folder: what an earlier worker left goes now.
  try { for (const f of readdirSync(temp)) if (f.startsWith("agy-") && f !== "agy-work") rmSync(join(temp, f), { recursive: true, force: true }); } catch { /* none yet */ }
  return {
    name: "Gemini", cwd, authenticate: "oauth-personal", maxSessions: 40,
    // No built-in tools, as the desktop's own checks open it (desktop/antigravity.ts).
    session: { _meta: { antigravity: { enabledTools: [] } } },
    signedOut: (line) => line.startsWith(AGY_MARK) || line.startsWith(AGY_PRINTED),
    start: () => {
      const cfg = JSON.parse(readFileSync(join(dir, "agy.json"), "utf8")) as { server: string; harness: string; args?: string[] };
      const home = env.GEMINI_HOME || join(data, "gemini");
      mkdirSync(join(home, "antigravity-acp"), { recursive: true });
      // Only Google's own sign-in (oauth-personal), never a key.
      writeFileSync(join(home, "antigravity-acp", "settings.json"), JSON.stringify({ auth: { type: "oauth-personal" } }) + "\n");
      mkdirSync(temp, { recursive: true });
      const tmp = mkdtempSync(join(temp, "agy-run-"));
      // Signed out, the agent opens its sign-in page through BROWSER: this one only says so on stderr.
      const quote = (s: string) => `'${s.replace(/'/g, `'"'"'`)}'`;
      const browser = [process.execPath, "-e", `process.stderr.write(${JSON.stringify(AGY_MARK)}+JSON.stringify(process.argv[1])+String.fromCharCode(10),()=>process.exit(0))`, "--", "%s"].map(quote).join(" ");
      const child = spawn(resolve(dir, cfg.server), cfg.args || [], { cwd, stdio: ["pipe", "pipe", "pipe"], detached: process.platform !== "win32",
        env: { ...withoutKeys(env), GEMINI_HOME: home, AGY_ACP_FORCE_FILE_STORAGE: "1", ANTIGRAVITY_HARNESS_PATH: resolve(dir, cfg.harness), PYTHONUNBUFFERED: "1", BROWSER: browser, TMPDIR: tmp, TEMP: tmp, TMP: tmp } });
      child.on("close", () => { setTimeout(() => rmSync(tmp, { recursive: true, force: true }), 2000).unref?.(); });
      return child;
    },
  };
}

/** The environment of the CLIs Clem installed and signed in to on the server itself (desktop/engine/vps/cli.ts):
 *  under the worker's data folder, with their own sign-in folders, never the server user's own ~/.claude, ~/.codex,
 *  ~/.grok or ~/.gemini. */
export function ownCliEnv(data: string, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return { ...base, HOME: join(data, "home"), CLAUDE_CONFIG_DIR: join(data, "claude"), CODEX_HOME: join(data, "codex"), GEMINI_HOME: join(data, "gemini"), CLEM_TMP: join(data, "tmp"),
    PATH: [join(data, "cli", "node_modules", ".bin"), join(data, "home", ".grok", "bin"), base.PATH || ""].join(delimiter) };
}
const CLIS = ["claude", "codex", "grok", "antigravity"] as const;
type CliName = (typeof CLIS)[number];
/** The AI the person connected last from Settings (cli.ts chooseCli) goes first, then the rest in the usual order. */
function cliOrder(data?: string): CliName[] {
  let chosen = "";
  try { if (data) chosen = readFileSync(join(data, "cli", "chosen"), "utf8").trim(); } catch { /* none chosen */ }
  return (CLIS as readonly string[]).includes(chosen) ? [chosen as CliName, ...CLIS.filter((c) => c !== chosen)] : [...CLIS];
}
/** Grok answering one prompt and exiting (headless, as the desktop runs it: desktop/grok.ts), with only web search. */
function grokOnce(env: NodeJS.ProcessEnv, data?: string): Complete {
  return async ({ system, user }) => {
    const cwd = work(data, "grok-work");
    mkdirSync(cwd, { recursive: true });
    const file = join(cwd, ".prompt-" + process.pid + "-" + Date.now() + "-" + Math.random().toString(36).slice(2) + ".txt");
    writeFileSync(file, "Instructions (follow them):\n" + system + "\n\n" + user);
    try {
      const out = await run("grok", ["--prompt-file", file, "--output-format", "streaming-messages-json", "--permission-mode", "dontAsk", "--no-subagents", "--no-plan", "--tools", "web_search", "--no-auto-update", "--cwd", cwd], "", 300_000, withoutKeys(env));
      const r = parseGrokReply(out);
      if (r.error || !r.text) throw Error(r.error || "Grok gave no answer.");
      return r.text.trim();
    } finally { rmSync(file, { force: true }); }
  };
}
/** The model CLI on the server: the one Clem installed under `data` (and signed in to from Settings) first, else one the
 *  person put on the server's PATH. Claude Code and Codex answer on stdin, Grok headless; with `warm` (the worker) each is
 *  kept open instead (WarmClaude, WarmCodex, and WarmAcp for Grok and Gemini). Gemini is only ever the one Clem installed. */
export async function cliComplete(o: { data?: string; probe?: (cmd: string, env: NodeJS.ProcessEnv) => Promise<boolean>; warm?: boolean } = {}): Promise<{ name: string; complete: Complete; chats?: WarmChats } | undefined> {
  const probe = o.probe || ((cmd: string, env: NodeJS.ProcessEnv) => run(cmd, ["--version"], "", 10_000, env).then(() => true, () => false));
  const own = o.data ? ownCliEnv(o.data) : undefined;
  const has = (cmd: string) => (own ? existsSync(join(o.data!, "cli", "node_modules", ".bin", cmd)) || (cmd === "grok" && existsSync(join(o.data!, "home", ".grok", "bin", "grok"))) : false);
  for (const name of cliOrder(o.data)) {
    if (name === "antigravity") {
      if (!o.data || !existsSync(join(o.data, "agy", "agy.json"))) continue;
      const chats = new WarmAcp(antigravityAgent(o.data, own!));
      if (o.warm) { try { chats.warm(); } catch { /* started on first use */ } return { name, complete: chats.complete, chats }; }
      return { name, complete: async (r) => { try { return await chats.complete(r); } finally { chats.stop(); } } };
    }
    const env = has(name) ? own! : process.env;
    if (!(await probe(name, env))) continue;
    if (name === "grok") {
      if (!o.warm) return { name, complete: grokOnce(env, o.data) };
      const chats = new WarmAcp(grokAgent(env, o.data));
      try { chats.warm(); } catch { /* started on first use */ }
      return { name, complete: chats.complete, chats };
    }
    // The worker keeps the CLI open (WarmClaude, WarmCodex) instead of starting it for every request.
    if (o.warm) { const chats = name === "claude" ? new WarmClaude(env) : new WarmCodex(env); try { chats.warm(); } catch { /* started on first use */ } return { name, complete: chats.complete, chats }; }
    return name === "claude"
      // A long system prompt (the full agent's guides) goes on stdin: one argument is capped at 128 KB on Linux.
      ? { name, complete: ({ system, user }) => system.length > 60_000
        ? run("claude", ["-p", "--output-format", "text"], "Instructions (follow them):\n" + system + "\n\n" + user, 300_000, env)
        : run("claude", ["-p", "--output-format", "text", "--append-system-prompt", system], user, 300_000, env) }
      : { name, complete: ({ system, user }) => run("codex", ["exec", "--skip-git-repo-check", "-"], system + "\n\n" + user, 180_000, env) };
  }
  return undefined;
}

/** What the worker's agent may call besides its own actions: GUC, Telegram and clem.* (desktop/engine/vps/agent.ts). */
export type HeadlessTools = (tool: Record<string, unknown>) => Promise<unknown>;
