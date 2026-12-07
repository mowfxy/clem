import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodeRunner, type CodeEvent } from "../../desktop/code-runner.ts";
import { runEnv } from "../../desktop/code-sandbox.ts";

test("a run's environment keeps system variables and drops Clem's own and every secret", () => {
  const env = runEnv({ PATH: "C:\\bin", SystemRoot: "C:\\Windows", USERPROFILE: "C:\\Users\\a", ANTHROPIC_API_KEY: "sk-1", GITHUB_TOKEN: "g", SUPABASE_URL: "u", CLEM_RELEASE_DIR: "r", NODE_OPTIONS: "--require evil.js", ELECTRON_RUN_AS_NODE: "1", LC_ALL: "C" }, { GOFLAGS: "" }, "C:\\run\\.tmp");
  assert.deepEqual(env, { PATH: "C:\\bin", SystemRoot: "C:\\Windows", USERPROFILE: "C:\\Users\\a", LC_ALL: "C", GOFLAGS: "", TEMP: "C:\\run\\.tmp", TMP: "C:\\run\\.tmp", TMPDIR: "C:\\run\\.tmp" });
});

/** Runs a JavaScript block the way the Run button does and collects what it printed. */
async function run(runner: CodeRunner, events: CodeEvent[], code: string) {
  const id = "t" + Math.random().toString(36).slice(2);
  await runner.handle({ op: "start", id, lang: "javascript", code });
  for (let i = 0; i < 600 && !events.some((e) => e.id === id && e.type === "done"); i++) await new Promise((r) => setTimeout(r, 100));
  const mine = events.filter((e) => e.id === id);
  return { out: mine.filter((e) => e.type === "out").map((e) => e.text).join(""), err: mine.filter((e) => e.type === "err").map((e) => e.text).join(""), ok: mine.find((e) => e.type === "done")?.ok };
}

test("a chat program sees no secrets, writes in its own folder, and on Windows cannot write the person's files", async () => {
  const runtimes = await mkdtemp(join(tmpdir(), "clem-runtimes-"));
  const outside = await mkdtemp(join(tmpdir(), "clem-outside-"));
  process.env.CLEM_TEST_SECRET = "do-not-leak";
  try {
    const events: CodeEvent[] = [];
    const runner = new CodeRunner(runtimes, (e) => events.push(e));
    const result = await run(runner, events, `
      const fs = require("node:fs"), path = require("node:path");
      console.log("secret=" + (process.env.CLEM_TEST_SECRET ?? "none"));
      console.log("temp-inside=" + process.env.TEMP.startsWith(process.cwd()));
      fs.writeFileSync("here.txt", "ok"); fs.writeFileSync(path.join(process.env.TEMP, "t.txt"), "ok");
      console.log("own-folder=ok");
      try { fs.writeFileSync(${JSON.stringify(join(outside, "escape.txt"))}, "x"); console.log("outside=written"); } catch (e) { console.log("outside=" + e.code); }
    `);
    assert.equal(result.ok, true, result.err);
    assert.match(result.out, /secret=none/);
    assert.match(result.out, /temp-inside=true/);
    assert.match(result.out, /own-folder=ok/);
    if (process.platform === "win32") {
      assert.ok(existsSync(join(runtimes, "sandbox")), "the sandbox launcher was built");
      assert.match(result.out, /outside=EPERM|outside=EACCES/);
      assert.equal(existsSync(join(outside, "escape.txt")), false);
    }
    // Input still reaches a sandboxed program.
    const id = "input";
    await runner.handle({ op: "start", id, lang: "javascript", code: "console.log('got ' + prompt('name?'))" });
    for (let i = 0; i < 600 && !events.some((e) => e.id === id && e.type === "started"); i++) await new Promise((r) => setTimeout(r, 50));
    await runner.handle({ op: "input", id, text: "Ada" });
    for (let i = 0; i < 600 && !events.some((e) => e.id === id && e.type === "done"); i++) await new Promise((r) => setTimeout(r, 50));
    assert.match(events.filter((e) => e.id === id && e.type === "out").map((e) => e.text).join(""), /got Ada/);
  } finally {
    delete process.env.CLEM_TEST_SECRET;
    await rm(runtimes, { recursive: true, force: true }).catch(() => {});
    await rm(outside, { recursive: true, force: true }).catch(() => {});
  }
});
