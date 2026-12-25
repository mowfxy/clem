// The model on the VPS worker (docs/GUC-VPS-ENGINE.md "Model on the VPS"), in order: an API key the person typed for
// the worker (Clem never reads keys from their CLIs), else a CLI Clem installed and signed in to on the VPS from Settings
// (Claude Code, Codex, or Gemini through Google's own Antigravity agent, ./antigravity.ts; or a `claude` or `codex` they put
// there themselves), else none: sweeps run on rules alone and Telegram stays with the desktop.
// The agent that answers with it is desktop/engine/vps/agent.ts (the window's loop, actions and workspace).
import Anthropic from "@anthropic-ai/sdk";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { AppServer } from "../../app-server.ts";
import { streamTurn, type TurnSession } from "../../codex-stream.ts";
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import { antigravityModel, installedAgy } from "./antigravity.ts";
import { Chat, ChatLost } from "./chat.ts";
import { estimate, fingerprint, UsageGuard, type UsageSource } from "../../../core/usage-guard.ts";
import { ORGANIZER_GUIDE } from "../../../core/proactivity/sweep.ts";
import { ROUTINE_SYSTEM } from "../../../core/proactivity/routines.ts";
import { ownGuide, telegramGuide } from "../../../core/telegram/thread.ts";
export { Chat, ChatLost };

/** `model` and `reasoning` are the person's main-thread choice (State.organizer, e.g. "antigravity:gemini-4-hydrogen" and
 *  "medium"): an AI that offers that model answers with it, so the VPS answers as the PC's main thread would. */
export type Complete = (r: CompleteRequest) => Promise<string>;
export type CompleteRequest = { system: string; user: string; model?: string; reasoning?: string; /** A conversation kept with the model (desktop/engine/vps/agent.ts): `chat.followUp` sends only what is new on it. */ chat?: Chat; /** Where the call comes from (core/usage-guard.ts); worked out from `system` when left out. */ source?: UsageSource };

// ---------- The person's model on the server's CLIs ----------
// The person's main-thread model and thinking level (State.organizer): "claude:<id>" runs Claude Code with it, a Codex
// model id runs Codex with it (Gemini's are chosen in ./antigravity.ts). One the server's CLI can't run (not on its plan, a
// level it lacks) is logged and the CLI's own default answers instead: never a failed answer over the choice.
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}(?:\[[a-z0-9]{1,8}\])?$/, LEVELS = new Set(["minimal", "low", "medium", "high", "xhigh", "max"]);
export type Choice = { model?: string; effort?: string };
const OTHER = /^(antigravity|grok|claude|openai|gemini)[:\/]/i;
/** What `cli` should run with for the person's choice ({} for its default). */
export function choiceFor(cli: "claude" | "codex", model?: string, reasoning?: string): Choice {
  const id = cli === "claude" ? (model?.startsWith("claude:") ? model.slice(7) : undefined) : (model && !OTHER.test(model) ? model : undefined);
  if (!id || !NAME.test(id)) return {};
  return { model: id, ...(reasoning && LEVELS.has(reasoning) ? { effort: reasoning } : {}) };
}
/** The CLI that offers the person's model, if any. */
export const cliOf = (model?: string) => (model?.startsWith("claude:") ? "claude" : model?.startsWith("antigravity:") ? "antigravity" : model && !OTHER.test(model) && NAME.test(model) ? "codex" : undefined);
const choiceKey = (c: Choice) => (c.model ? c.model + "/" + (c.effort || "") : "");
const describe = (c: Choice) => c.model + (c.effort ? " (" + c.effort + " thinking)" : "");
/** Choices that couldn't run on this server, so later steps go straight to the default (for an hour). */
class Refused {
  private at = new Map<string, number>();
  has(c: Choice) { const t = this.at.get(choiceKey(c)); return t !== undefined && Date.now() - t < 3600_000; }
  add(c: Choice) { this.at.set(choiceKey(c), Date.now()); }
}
/** Runs `go` with the person's choice; when that fails for anything but time, once more with the CLI's default. */
async function withChoice<T>(cli: string, choice: Choice, refused: Refused, log: ((m: string) => void) | undefined, go: (c: Choice) => Promise<T>): Promise<T> {
  if (!choice.model || refused.has(choice)) return go({});
  try { return await go(choice); }
  catch (e) {
    if (e instanceof ChatLost || /took too long|timed out/i.test(String((e as Error)?.message))) throw e;
    refused.add(choice);
    log?.(`[worker] ai: ${cli} couldn't answer with ${describe(choice)} here (${aiReason((e as Error)?.message)}); answering with its default model`);
    return go({});
  }
}
export type ModelKey = { provider: "anthropic"; key: string; model?: string };
export const DEFAULT_MODEL = "claude-opus-5-5";
/** One step of the agent on the server's CLI (a long answer, a deck from many pages). */
const STEP_MS = 300_000;

export function apiComplete(k: ModelKey, client = new Anthropic({ apiKey: k.key })): Complete {
  const me = {};
  type Kept = { system: string; messages: { role: "user" | "assistant"; content: string }[] };
  return async ({ system, user, chat }) => {
    const kept: Kept = chat?.followUp ? chat.heldBy<Kept>(me) : { system, messages: [] };
    const messages = [...kept.messages, { role: "user" as const, content: user }];
    // The rules are the same bytes every time: cached by the API, so a step after the first reads them for a tenth.
    const r = await client.messages.create({ model: k.model || DEFAULT_MODEL, max_tokens: 16000, output_config: { effort: "low" }, system: [{ type: "text", text: kept.system, cache_control: { type: "ephemeral" } }], messages } as Anthropic.MessageCreateParamsNonStreaming);
    if (r.stop_reason === "refusal") throw Error("The model declined this request.");
    const text = r.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    if (chat) { const next: Kept = { system: kept.system, messages: [...messages, { role: "assistant", content: text }] }; if (chat.followUp) kept.messages = next.messages; else chat.hold(me, next, () => {}); }
    return text;
  };
}

const run = (cmd: string, args: string[], input: string, timeout = 180_000, env: NodeJS.ProcessEnv = process.env) => new Promise<string>((resolve, reject) => {
  const p = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"], env: { ...env } });
  let out = "", err = "";
  const t = setTimeout(() => { p.kill(); reject(Error("The model took too long.")); }, timeout);
  p.stdout.on("data", (b) => { out += b; }); p.stderr.on("data", (b) => { err += b; });
  p.on("error", (e) => { clearTimeout(t); reject(e); });
  // A CLI says why it failed on stderr or, like Claude Code in print mode, on stdout: either is kept, so
  // Settings shows the real reason ("Invalid API key", "quota exceeded") instead of "failed".
  p.on("close", (code) => { clearTimeout(t); code === 0 ? resolve(out.trim()) : reject(Error(failure(cmd, code, err, out))); });
  p.stdin.end(input);
});
/** Why a CLI run failed, in a few lines: its stderr, else the end of its stdout, else its exit code. */
export function failure(cmd: string, code: number | null, err: string, out: string) {
  const tail = (t: string) => t.replace(/\x1b\[[0-9;]*m/g, "").trim().split("\n").slice(-6).join("\n").slice(-600);
  return tail(err) || tail(out) || `${cmd} stopped with exit code ${code ?? "unknown"} and said nothing.`;
}
/** The environment of the CLIs Clem installed and signed in to on the server itself (desktop/engine/vps/cli.ts):
 *  under the worker's data folder, with their own sign-in folders, never the server user's own ~/.claude or ~/.codex. */
export function ownCliEnv(data: string, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return { ...base, HOME: join(data, "home"), CLAUDE_CONFIG_DIR: join(data, "claude"), CODEX_HOME: join(data, "codex"), PATH: join(data, "cli", "node_modules", ".bin") + delimiter + (base.PATH || "") };
}
/** A model failure as one short line for Settings: the CLI's last meaningful line (stack frames and colour codes left out). */
export function aiReason(message: string): string {
  if (/^\s*Not logged in\b/im.test(String(message || ""))) return "Claude Code on your VPS is signed out.";
  const lines = String(message || "").replace(/\x1b\[[0-9;]*m/g, "").split("\n").map((l) => l.trim()).filter((l) => l && !/^at\s|^\{$|^\}$|^exitCode:/.test(l));
  return (lines.find((l) => /error|not |can't|cannot|required|denied|expired|invalid|limit|log ?in|sign/i.test(l)) || lines[0] || "it failed without saying why").slice(0, 180);
}
/** The worker's model, its last failure kept (one short line) until an answer works again. */
export function watchedComplete(base: Complete, log?: (m: string) => void): { complete: Complete; error: () => string | undefined } {
  let last: string | undefined;
  return {
    complete: async (r) => {
      try { const out = await base(r); last = undefined; return out; }
      catch (e) { last = aiReason((e as Error)?.message); log?.("[worker] ai: " + last); throw e; }
    },
    error: () => last,
  };
}
// ---------- The usage guard ----------
let guides: { telegram: string; own: string } | undefined;
/** Where a worker call comes from, by its rules: Telegram's guide, a briefing's, a sweep's, a routine's, else GUC's
 *  deadline reader or a scheduled task (both "reader"-sized; a scheduled task names itself "job"). */
export function sourceOf(system: string): UsageSource {
  guides ??= { telegram: telegramGuide(), own: ownGuide() };
  // With a memory switch on, the guide goes on after its usual end (desktop/memory-tools.ts memoryGuide).
  if (system.startsWith(guides.telegram)) return "telegram";
  if (system === guides.own) return "briefing";
  if (system === ORGANIZER_GUIDE) return "sweep";
  if (system === ROUTINE_SYSTEM || system.startsWith("Complete this user-scheduled task.")) return "job";
  return "reader";
}
/** The worker's model under a usage guard (core/usage-guard.ts): nothing the worker does by itself, nor a Telegram relay
 *  that keeps redelivering, can spend the person's plan without end. A refusal fails like any failed answer: sweeps go on
 *  by rules, a briefing is kept for later, Telegram says it couldn't answer. Tokens are estimated (a kept conversation's
 *  follow-up does not resend the rules, so they are not counted again). */
export function guardedComplete(base: Complete, guard: UsageGuard): Complete {
  return async (r) => {
    const source = r.source ?? sourceOf(r.system), followUp = !!r.chat?.followUp;
    guard.begin(source, followUp ? undefined : fingerprint(r.system, r.user));
    const out = await base(r);
    guard.spend(source, estimate(followUp ? "" : r.system, r.user, out));
    return out;
  };
}

// ---------- Kept warm ----------
// Starting a CLI is the slowest part of an answer (the desktop keeps its own open: desktop/claude.ts, desktop/codex.ts),
// so the worker does the same: Claude Code with a spare process always waiting, Codex as one open app-server.
const SEND_MS = STEP_MS;
/** A spare process older than this is replaced (it only ever waits, so nothing is lost). */
const SPARE_AGE = 60 * 60_000;
/** Instructions go in the message: a process started ahead of time can't be given them on its command line. They come
 *  first and are the same bytes every time, so the provider caches them. */
const withRules = (system: string, user: string) => (system ? `<instructions>\n${system}\n</instructions>\n\n` : "") + user;
// Claude Code on stream-json, as the desktop runs it: no built-in tools or MCP servers (the agent asks for Clem's actions
// in text), and no session files left behind.
export const CLAUDE_WARM_ARGS = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--tools", "", "--strict-mcp-config", "--no-session-persistence"];
/** Claude Code's arguments for the person's model and thinking level ({}: its default). */
export const claudeWarmArgs = (c: Choice) => [...CLAUDE_WARM_ARGS, ...(c.model ? ["--model", c.model] : []), ...(c.model && c.effort ? ["--effort", c.effort] : [])];

type Proc = { stdin: NodeJS.WritableStream; stdout: NodeJS.ReadableStream; stderr: NodeJS.ReadableStream; kill(): unknown; on(e: "close" | "error", f: (x?: unknown) => void): unknown };
/** The kept process ended before it answered (it couldn't start, or crashed): the caller runs the request the old way. */
export class WarmStopped extends Error {}
/** One open Claude Code: each `send` is one message, answered by its `result` event. A kept conversation sends more. */
class ClaudeProcess {
  dead = false;
  private buffer = ""; private err = ""; private out = "";
  private waiting?: { resolve(s: string): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> };
  private child: Proc;
  constructor(start: () => Proc) {
    this.child = start();
    this.child.stdout.on("data", (b: Buffer) => {
      this.buffer += b.toString("utf8");
      let i;
      while ((i = this.buffer.indexOf("\n")) >= 0) { this.line(this.buffer.slice(0, i)); this.buffer = this.buffer.slice(i + 1); }
    });
    this.child.stderr.on("data", (b: Buffer) => { this.err = (this.err + b.toString("utf8")).slice(-4000); });
    const gone = (e?: unknown) => { this.dead = true; this.settle(undefined, new WarmStopped((e as Error)?.message || failure("claude", null, this.err, this.out))); };
    this.child.on("close", () => gone()); this.child.on("error", gone);
  }
  private line(raw: string) {
    if (!raw.trim()) return;
    this.out = (this.out + raw + "\n").slice(-4000);
    let e: { type?: string; subtype?: string; is_error?: boolean; result?: unknown };
    try { e = JSON.parse(raw); } catch { return; }
    if (e.type !== "result") return;
    if (e.is_error || (e.subtype && e.subtype !== "success")) this.settle(undefined, Error(String(e.result || e.subtype || "Claude Code failed.").slice(0, 600)));
    else this.settle(String(e.result ?? "").trim());
  }
  private settle(value?: string, error?: Error) {
    const w = this.waiting; if (!w) return;
    this.waiting = undefined; clearTimeout(w.timer);
    if (error) w.reject(error); else w.resolve(value!);
  }
  send(text: string): Promise<string> {
    if (this.dead) return Promise.reject(new WarmStopped(failure("claude", null, this.err, this.out)));
    if (this.waiting) return Promise.reject(Error("Claude Code is still answering."));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.settle(undefined, Error("The model took too long.")); this.close(); }, SEND_MS);
      this.waiting = { resolve, reject, timer };
      this.child.stdin.write(JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text }] } }) + "\n");
    });
  }
  close() { if (this.dead) return; this.dead = true; try { this.child.kill(); } catch { /* gone */ } }
}

/** Claude Code started ahead of time: one spare is always waiting, with the person's model (the last one asked for), and
 *  each request takes it (a new spare starts at once). A kept conversation (`chat`) keeps its process for the next step. */
export class WarmClaude {
  private spare?: { p: ClaudeProcess; at: number; key: string };
  private refresh?: ReturnType<typeof setInterval>;
  private start: (args: string[]) => Proc;
  private want: Choice = {};
  private refused = new Refused();
  private log?: (m: string) => void;
  constructor(env: NodeJS.ProcessEnv, start?: (args: string[]) => Proc, log?: (m: string) => void) {
    this.start = start || ((args) => spawn("claude", args, { stdio: ["pipe", "pipe", "pipe"], env: { ...env } }) as unknown as Proc);
    this.log = log;
  }
  private process(c: Choice) { return new ClaudeProcess(() => this.start(claudeWarmArgs(c))); }
  /** Keeps one spare ready for the person's model (replaced when it died, waited too long, or the model changed). */
  warm() {
    const key = choiceKey(this.want);
    if (this.spare && !this.spare.p.dead && Date.now() - this.spare.at < SPARE_AGE && this.spare.key === key) return;
    this.spare?.p.close();
    try { this.spare = { p: this.process(this.want), at: Date.now(), key }; } catch { this.spare = undefined; }
    if (!this.refresh) { this.refresh = setInterval(() => this.warm(), 10 * 60_000); this.refresh.unref?.(); }
  }
  complete: Complete = async ({ system, user, model, reasoning, chat }) => {
    if (chat?.followUp) {
      const p = chat.heldBy<ClaudeProcess>(this);
      if (p.dead) { chat.end(); throw new ChatLost("Claude Code's conversation ended."); }
      return p.send(user);
    }
    return withChoice("Claude Code", choiceFor("claude", model, reasoning), this.refused, this.log, async (c) => {
      this.want = c;
      this.warm();
      const spare = this.spare && this.spare.key === choiceKey(c) && !this.spare.p.dead ? this.spare.p : undefined;
      const p = spare || this.process(c);
      if (spare) this.spare = undefined;
      setImmediate(() => this.warm());
      if (!chat) { try { return await p.send(withRules(system, user)); } finally { p.close(); } }
      chat.hold(this, p, () => p.close());
      try { return await p.send(withRules(system, user)); } catch (e) { chat.end(); throw e; }
    });
  };
  stop() { clearInterval(this.refresh); this.refresh = undefined; this.spare?.p.close(); this.spare = undefined; }
}

/** Codex kept open as `codex app-server` (the connection the desktop keeps warm, desktop/codex.ts): each request is its
 *  own ephemeral, read-only thread on it, with no shell; a kept conversation goes on with its thread. */
export class WarmCodex {
  private server?: AppServer;
  private start: () => ChildProcessWithoutNullStreams;
  private refused = new Refused();
  private log?: (m: string) => void;
  constructor(env: NodeJS.ProcessEnv, start?: () => ChildProcessWithoutNullStreams, log?: (m: string) => void) {
    this.start = start || (() => spawn("codex", ["app-server", "-c", 'cli_auth_credentials_store="file"', "-c", "features.shell_tool=false", "-c", "features.unified_exec=false"], { stdio: ["pipe", "pipe", "pipe"], env: { ...env } }));
    this.log = log;
  }
  /** The open connection (a new one when there is none or it closed). */
  warm(): AppServer {
    if (!this.server || this.server.dead) this.server = new AppServer(this.start());
    return this.server;
  }
  complete: Complete = async ({ system, user, model, reasoning, chat }) => {
    if (chat?.followUp) {
      const k = chat.heldBy<CodexKept>(this);
      if (k.server.dead) { chat.end(); throw new ChatLost("Codex's conversation ended."); }
      return this.turn(k.server, k.session, user, k.choice, chat);
    }
    let server: AppServer;
    try { server = this.warm(); await server.ready; } catch (e) { this.server = undefined; throw new WarmStopped((e as Error)?.message || "Codex couldn't start."); }
    return withChoice("Codex", choiceFor("codex", model, reasoning), this.refused, this.log, async (c) => {
      const session: TurnSession = {};
      if (chat) chat.hold(this, { server, session, choice: c } satisfies CodexKept, () => {});
      return this.turn(server, session, withRules(system, user), c, chat);
    });
  };
  private async turn(server: AppServer, session: TurnSession, text: string, c: Choice, chat?: Chat) {
    let out = "";
    try { await streamTurn(server, session, text, c.model ? { model: c.model, reasoning: c.effort } : undefined, [], (t) => { out += t; }, () => false, {}, SEND_MS); }
    catch (e) {
      // A connection that died mid-answer runs it again the old way; one that ran out of time doesn't wait twice.
      const lost = server.dead && !/timed out/i.test(String((e as Error)?.message));
      const followUp = !!chat?.followUp;
      if (chat && (lost || !followUp)) chat.end();
      if (lost) throw followUp ? new ChatLost("Codex stopped.") : new WarmStopped((e as Error)?.message || "Codex stopped.");
      throw e;
    }
    if (!out.trim()) throw Error("Codex gave an empty answer.");
    return out.trim();
  }
  stop() { this.server?.close(); this.server = undefined; }
}
type CodexKept = { server: AppServer; session: TurnSession; choice: Choice };

/** A CLI that answers one prompt on stdin: Claude Code (`claude -p`) or Codex (`codex exec -`), and Gemini through the
 *  Antigravity agent Clem installed (./antigravity.ts). The ones Clem installed under `data` (and signed in to from
 *  Settings) first, else one the person put on the server's PATH. */
export async function cliComplete(o: { data?: string; /** The worker: keep Claude Code and Codex open between requests (WarmClaude, WarmCodex). */ warm?: boolean; probe?: (cmd: string, env: NodeJS.ProcessEnv) => Promise<boolean>; signedIn?: (cmd: string, env: NodeJS.ProcessEnv) => Promise<boolean>; /** Tests: Gemini's agent. */ agy?: { installed: () => boolean; signedIn: () => Promise<boolean>; complete: Complete }; /** Where a model choice that couldn't run is told. */ log?: (m: string) => void; /** Tests: what runs a CLI once. */ runner?: typeof run } = {}): Promise<{ name: string; names: string[]; complete: Complete } | undefined> {
  const exec = o.runner || run;
  const probe = o.probe || ((cmd: string, env: NodeJS.ProcessEnv) => run(cmd, ["--version"], "", 10_000, env).then(() => true, () => false));
  // Installed is not enough: a CLI that isn't signed in answers every prompt with "Not logged in", after which the
  // next one is tried, so each step pays for it and Settings shows a reason that isn't the real one.
  const signedIn = o.signedIn || (o.probe ? async () => true : cliSignedInHere);
  const own = o.data ? ownCliEnv(o.data) : undefined;
  const has = (cmd: string) => (own ? existsSync(join(o.data!, "cli", "node_modules", ".bin", cmd)) : false);
  // The one Clem signed in on this server comes first (only that one has a sign-in under `data`), then one on PATH.
  const order = (["claude", "codex"] as const).slice().sort((a, b) => Number(has(b)) - Number(has(a)));
  const found: { name: string; complete: Complete }[] = [];
  // Gemini: Google's Antigravity agent Clem installed and signed in on this server. Set up only when it is the person's
  // AI (Settings), so it comes first. Only when it is installed is an agent started: the one kept for the next answer
  // (o.warm) is what checks its sign-in, so the worker never runs two at once (each holds a few hundred MB).
  const model = !o.agy && o.data && installedAgy(o.data) ? antigravityModel(o.data, { keep: o.warm }) : undefined;
  const agy = o.agy || (model ? { installed: () => true, signedIn: model.signedIn, complete: model.complete } : undefined);
  if (agy?.installed() && await agy.signedIn().catch(() => false)) found.push({ name: "antigravity", complete: agy.complete });
  else void model?.stop();
  for (const name of order) {
    const env = has(name) ? own! : process.env;
    if (!(await probe(name, env)) || !(await signedIn(name, env).catch(() => false))) continue;
    const at = found.length, refused = new Refused(), label = name === "claude" ? "Claude Code" : "Codex";
    const pick = (c: Choice, args: string[]) => (!c.model ? args : name === "claude" ? [...args, "--model", c.model, ...(c.effort ? ["--effort", c.effort] : [])] : [...args, "-m", c.model, ...(c.effort ? ["-c", `model_reasoning_effort="${c.effort}"`] : [])]);
    // Run once per request (no conversation is kept this way, so a step that continues one is sent whole instead). A long
    // system prompt (the agent's guides) goes on stdin with the message: one argument may not pass 128 KB on Linux.
    const once: Complete = ({ system, user, model: m, reasoning, chat }) => {
      if (chat?.followUp) return Promise.reject(new ChatLost("No conversation is kept this way."));
      return withChoice(label, choiceFor(name, m, reasoning), refused, o.log, (c) => name === "claude"
        ? (Buffer.byteLength(system) > 60_000 ? exec("claude", pick(c, ["-p", "--output-format", "text"]), `<instructions>\n${system}\n</instructions>\n\n${user}`, STEP_MS, env) : exec("claude", pick(c, ["-p", "--output-format", "text", "--append-system-prompt", system]), user, STEP_MS, env))
        : exec("codex", [...pick(c, ["exec", "--skip-git-repo-check"]), "-"], system + "\n\n" + user, STEP_MS, env));
    };
    found.push({ name, complete: once });
    if (o.warm) {
      // Kept open; a process that can't start, or crashes, runs that request the old way instead.
      const w = name === "claude" ? new WarmClaude(env, undefined, o.log) : new WarmCodex(env, undefined, o.log);
      if (at === 0) try { w.warm(); } catch { /* started on first use */ }
      found[at] = { name, complete: (r) => w.complete(r).catch((e) => { if (e instanceof WarmStopped) return once(r); throw e; }) };
    }
  }
  if (!found.length) return undefined;
  // More than one on the server: one that fails (signed out, out of quota) hands the step to the next, and the one that
  // answered is asked first from then on. A new conversation goes first to the one that offers the person's model; a step
  // that continues one goes only to the one that answered last (which holds it). The first one's reason is what Settings
  // shows when none can answer.
  let first = 0;
  return { name: found[0].name, names: found.map((f) => f.name), complete: async (r) => {
    const mine = r.chat?.followUp ? -1 : found.findIndex((f) => f.name === cliOf(r.model));
    const rest = found.map((_, k) => (first + k) % found.length).filter((i) => i !== mine);
    const tries = r.chat?.followUp ? [first] : [...(mine >= 0 ? [mine] : []), ...rest];
    let reason: unknown;
    for (const i of tries) {
      try { const out = await found[i].complete(r); first = i; return out; }
      catch (e) { reason ??= e; }
    }
    throw reason;
  } };
}
/** Whether a CLI on this server holds a sign-in it can answer with: Claude Code and Codex say so themselves. An API key in
 *  the environment counts too. */
export async function cliSignedInHere(name: string, env: NodeJS.ProcessEnv): Promise<boolean> {
  if (name === "claude") {
    if (env.ANTHROPIC_API_KEY || env.CLAUDE_CODE_OAUTH_TOKEN) return true;
    const out = await run("claude", ["auth", "status"], "", 20_000, env).catch((e: Error) => e.message);
    try { return JSON.parse(out).loggedIn === true; } catch { return !/not logged in|"loggedIn":\s*false/i.test(out); }
  }
  if (name === "codex") {
    if (env.OPENAI_API_KEY) return true;
    const out = await run("codex", ["login", "status"], "", 20_000, env).then((o) => o, (e: Error) => "not logged in " + e.message);
    return /logged in/i.test(out) && !/not logged in/i.test(out);
  }
  return true;
}
