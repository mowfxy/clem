// The live model of the evaluation: one isolated `codex exec` per call, started exactly as scripts/bench-mind/model.ts
// starts it (no saved session, the person's config and rules ignored, read-only sandbox, no shell, no web, an empty
// working folder). That file waits and tries again on any failure, which would hammer a plan that has run out; here a
// usage limit is recognised and stops the whole run, and a call that keeps failing is reported as failed.
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CallRow } from "./case.ts";

/** The plan's allowance is used up: nothing more is asked until the person says so. */
export class UsageLimit extends Error {}
export class CallFailed extends Error {}
/** The provider asks for fewer calls a minute. */
class TooFast extends Error {}
const LIMIT = /usage limit|out of (?:credits|messages)|insufficient_quota|upgrade to (?:plus|pro)|limit reached|try again (?:in|at) .{0,20}(?:\d+ ?(?:h|hour|day)|[ap]m)/i;
/** Too many tokens within a minute is not the plan running out: that call is tried again. */
const PACE = /\b429\b|too many requests|per min|\bTPM\b|\bRPM\b|try again in [\d.]+ ?m?s\b/i;
const OFF = ["shell_tool", "unified_exec", "apps", "browser_use", "browser_use_external", "computer_use", "image_generation", "in_app_browser", "multi_agent", "plugins", "goals", "hooks"].flatMap((f) => ["--disable", f]);

async function once(dir: string, model: string, effort: string, system: string, user: string) {
  const at = await mkdtemp(join(dir, "c-")), rules = join(at, "system.txt"), empty = join(at, "empty"), started = Date.now();
  await mkdir(empty);
  await writeFile(rules, system);
  const args = ["exec", "--json", "--ephemeral", "--ignore-user-config", "--ignore-rules", "--skip-git-repo-check", "-s", "read-only", "-C", empty, "-m", model,
    "-c", `model_reasoning_effort=${effort}`, "-c", `model_instructions_file='${rules.replace(/\\/g, "/")}'`, "-c", "web_search=disabled", ...OFF, "-"];
  const child = process.platform === "win32" ? spawn(`codex ${args.map((a) => `"${a}"`).join(" ")}`, { shell: true, windowsHide: true }) : spawn("codex", args);
  let out = "", err = "", first = 0;
  child.stdout.setEncoding("utf8").on("data", (d: string) => { out += d; if (!first && out.includes('"agent_message"')) first = Date.now() - started; });
  child.stderr.setEncoding("utf8").on("data", (d: string) => (err += d));
  const timer = setTimeout(() => child.kill(), 240_000);
  child.stdin.on("error", () => {});
  child.stdin.end(user, "utf8");
  await new Promise<void>((ok, bad) => { child.on("error", bad); child.on("close", () => ok()); });
  clearTimeout(timer);
  await rm(at, { recursive: true, force: true }).catch(() => {});
  let text: string | undefined, usage: Record<string, number> | undefined;
  const errors: string[] = [];
  for (const line of out.split("\n")) {
    try {
      const e = JSON.parse(line);
      if (e.type === "item.completed" && e.item?.type === "agent_message" && e.item.text?.trim()) text = e.item.text; // the last one can come empty
      if (e.type === "turn.completed") usage = e.usage;
      if (e.type === "error" || e.type === "turn.failed") errors.push(String(e.message || e.error?.message || ""));
    } catch { /* not an event */ }
  }
  if (text === undefined || !usage) {
    const why = (errors.join(" ") || out + err).replace(/\s+/g, " ").slice(-400);
    throw new (PACE.test(why) && !/usage limit/i.test(why) ? TooFast : LIMIT.test(why) ? UsageLimit : CallFailed)(why || "an empty answer");
  }
  return { text, usage, first, ms: Date.now() - started };
}

export type Meter = (c: CallRow) => void;
export type Live = { overhead: number; ask(meter: Meter): (r: { source: string; system: string; user: string }) => Promise<string>; close(): Promise<void> };
/** `perMinute`: the most tokens sent in a rolling minute; a call waits until there is room for it. When the provider
 *  answers "too many requests" everything pauses, the pace drops by a quarter, and it climbs back slowly. */
export async function codex(o: { model: string; effort: string; perMinute: number; tries?: number; log?: (m: string) => void }): Promise<Live> {
  const dir = await mkdtemp(join(tmpdir(), "clem-eval-")), sent: { at: number; tokens: number }[] = [], wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  let over: UsageLimit | undefined, pace = o.perMinute, until = 0, refused = 0;
  const run = async (system: string, user: string) => {
    for (let n = 1, slow = 0; ; ) {
      const tokens = 4000 + (system.length + user.length) / 4;
      for (;;) {
        if (over) throw over;
        while (sent.length && sent[0].at < Date.now() - 60_000) sent.shift();
        if (Date.now() >= until && (!sent.length || sent.reduce((s, x) => s + x.tokens, tokens) <= pace)) break;
        await wait(500);
      }
      const mine = { at: Date.now(), tokens };
      sent.push(mine);
      try { const r = await once(dir, o.model, o.effort, system, user); mine.tokens = r.usage.input_tokens; refused = 0; pace = Math.min(o.perMinute, pace + 500); return r; }
      catch (e) {
        if (e instanceof UsageLimit) { over = e; throw e; }
        if (e instanceof TooFast && slow++ < 8) {
          // Several calls are refused together: one pause and one step down for all of them.
          if (mine.at >= until) { until = Date.now() + Math.min(300_000, 20_000 * 2 ** refused++); pace = Math.max(15_000, pace * 0.75); o.log?.(`  too many requests: pausing ${Math.round((until - Date.now()) / 1000)}s, then ${Math.round(pace / 1000)}k tokens a minute`); }
          continue;
        }
        o.log?.(`  call failed (try ${n}): ${(e as Error).message.slice(0, 160)}`);
        if (n++ >= (o.tries ?? 3)) throw e;
        await wait(20_000 * n);
      }
    }
  };
  const first = await run("Reply with: ok", "ok").catch(async (e) => { await rm(dir, { recursive: true, force: true }).catch(() => {}); throw e; });
  return {
    overhead: first.usage.input_tokens,
    ask: (meter) => async ({ source, system, user }) => {
      const r = await run(system, user), u = r.usage;
      meter({ source, system, user, answer: r.text, input: u.input_tokens, cached: u.cached_input_tokens || 0, output: u.output_tokens, reasoning: u.reasoning_output_tokens || 0, chars: system.length + user.length, ms: r.ms, first: r.first });
      return r.text;
    },
    close: () => rm(dir, { recursive: true, force: true }).catch(() => {}),
  };
}

/** Replies that need no model, for the offline mode: every item of news is told, every other call gets a fixed answer.
 *  `script`: a case's own replies by source, used first, so requests that carry a tool's result are made too. */
export function scripted(script: Record<string, string[]> = {}) {
  const left = Object.fromEntries(Object.entries(script).map(([k, v]) => [k, [...v]]));
  return ({ source, user }: { source: string; system: string; user: string }) => {
    const own = left[source]?.shift();
    if (own !== undefined) return own;
    if (source === "sweep") {
      const news = /\nNews:\n([\s\S]*?)(?:\n\n[A-Z][^\n]*:\n|$)/.exec(user)?.[1] || "", n = (news.match(/^\d+\. /gm) || []).length;
      return JSON.stringify({ message: "", levels: Array.from({ length: n }, (_, i) => ({ i, level: "notify", why: "scripted", say: "" })), watches: [], take: [], actions: [] });
    }
    if (source === "reader") return '{"deadlines":[],"cancel":[]}';
    if (source === "memory") return "[]";
    return "Scripted answer.";
  };
}
