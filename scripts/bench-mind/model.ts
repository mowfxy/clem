// The live model of scripts/bench-mind.ts: one isolated `codex exec` per call, metered. Never Clem's own sign-ins: it
// uses the Codex CLI signed in on this PC, with the person's config and rules ignored, a read-only sandbox, no shell,
// no web, no saved session and an empty working folder. Only made-up text (scenarios.ts) is ever sent.
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type Call = { source: string; input: number; cached: number; output: number; reasoning: number; steps: number; chars: number; ms: number };
export type Ask = (r: { source: string; system: string; user: string }) => Promise<string>;
const OFF = ["shell_tool", "unified_exec", "apps", "browser_use", "browser_use_external", "computer_use", "image_generation", "in_app_browser", "multi_agent", "plugins", "goals", "hooks"].flatMap((f) => ["--disable", f]);

/** One call; throws when the model did not answer. The usage is the provider's, the CLI's own fixed part included. */
async function once(dir: string, model: string, effort: string, system: string, user: string) {
  const at = await mkdtemp(join(dir, "c-")), rules = join(at, "system.txt"), empty = join(at, "empty"), started = Date.now();
  await mkdir(empty);
  await writeFile(rules, system);
  const args = ["exec", "--json", "--ephemeral", "--ignore-user-config", "--ignore-rules", "--skip-git-repo-check", "-s", "read-only", "-C", empty, "-m", model,
    "-c", `model_reasoning_effort=${effort}`, "-c", `model_instructions_file='${rules.replace(/\\/g, "/")}'`, "-c", "web_search=disabled", ...OFF, "-"];
  // On Windows the CLI is a .cmd shim, which needs a shell; every argument here is ours and quoted.
  const child = process.platform === "win32" ? spawn(`codex ${args.map((a) => `"${a}"`).join(" ")}`, { shell: true, windowsHide: true }) : spawn("codex", args);
  let out = "", err = "";
  child.stdout.setEncoding("utf8").on("data", (d: string) => (out += d));
  child.stderr.setEncoding("utf8").on("data", (d: string) => (err += d));
  const timer = setTimeout(() => child.kill(), 240_000);
  child.stdin.end(user, "utf8");
  await new Promise<void>((ok, bad) => { child.on("error", bad); child.on("close", () => ok()); });
  clearTimeout(timer);
  await rm(at, { recursive: true, force: true }).catch(() => {});
  let steps = 0, text: string | undefined, usage: Record<string, number> | undefined;
  for (const line of out.split("\n")) {
    try {
      const e = JSON.parse(line);
      if (process.env.BENCH_RAW && e.type) console.error("RAW", line.slice(0, 600));
      if (e.type === "item.completed") steps++;
      if (e.type === "item.completed" && e.item?.type === "agent_message") text = e.item.text;
      if (e.type === "turn.completed") usage = e.usage;
    } catch { /* not an event */ }
  }
  if (text === undefined || !usage) throw Error("The model did not answer: " + (out + err).replace(/\s+/g, " ").slice(-300));
  return { text, usage, steps, ms: Date.now() - started };
}

/** The live model, with every call's usage passed to `meter`. A call that fails is tried again, later each time
 *  (the provider limits how fast one account may ask). */
export async function codexModel(o: { model: string; effort: string }) {
  const dir = await mkdtemp(join(tmpdir(), "clem-bench-mind-"));
  const run = async (system: string, user: string) => {
    for (let n = 1; ; n++) {
      try { return await once(dir, o.model, o.effort, system, user); }
      catch (e) { if (n >= 5) throw e; await new Promise((r) => setTimeout(r, 20_000 * n)); }
    }
  };
  // What the CLI itself sends with nothing of ours: taken off the totals, as no change to Clem can move it.
  const overhead = (await run("Reply with: ok", "ok")).usage.input_tokens;
  return {
    overhead,
    ask: (meter: (c: Call) => void): Ask => async ({ source, system, user }) => {
      const r = await run(system, user), u = r.usage;
      meter({ source, input: u.input_tokens, cached: u.cached_input_tokens || 0, output: u.output_tokens, reasoning: u.reasoning_output_tokens || 0, steps: r.steps, chars: system.length + user.length, ms: r.ms });
      return r.text;
    },
    close: () => rm(dir, { recursive: true, force: true }).catch(() => {}),
  };
}
