// The live model for the AI benchmark: Claude Code kept warm exactly as the VPS worker keeps it (WarmClaude: a spare
// process waiting, a kept conversation per Telegram message), on this PC's own `claude` sign-in (never Clem's). Its
// stream-json output is read alongside to count tokens (fresh input, cache reads and writes, output) and time each call.
import { spawn } from "node:child_process";
import { WarmClaude, type Complete } from "../../desktop/engine/vps/headless.ts";

export type Usage = { input: number; cacheRead: number; cacheWrite: number; output: number; apiMs: number };
export type LiveMeter = { usage?: Usage; firstMs?: number; started: number };

export function liveModel() {
  let current: LiveMeter | undefined;
  const env = { ...process.env };
  // The benchmark's own sign-in: this PC's ~/.claude (CLAUDE_CONFIG_DIR unset), never a folder Clem signed in to.
  delete env.CLAUDE_CONFIG_DIR;
  const start = (args: string[]) => {
    const p = spawn("claude", args, { stdio: ["pipe", "pipe", "pipe"], env, windowsHide: true });
    let buf = "";
    p.stdout.on("data", (b: Buffer) => {
      buf += b.toString("utf8");
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        let e: any; try { e = JSON.parse(line); } catch { continue; }
        if (!current) continue;
        if (e.type === "assistant" && current.firstMs === undefined) current.firstMs = Date.now() - current.started;
        if (e.type === "result" && e.usage) {
          const u = e.usage;
          current.usage = { input: u.input_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0, output: u.output_tokens || 0, apiMs: e.duration_api_ms || 0 };
        }
      }
    });
    return p as never;
  };
  const warm = new WarmClaude(env, start);
  /** Every call, metered: the caller reads `last()` right after it returns. */
  const complete: Complete = async (r) => {
    current = { started: Date.now() };
    try { return await warm.complete(r); } finally { /* kept in current until read */ }
  };
  return { complete, last: () => current, stop: () => warm.stop() };
}
