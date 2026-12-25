// A made-up Claude Code: signed in, one model, and answers read from <home>/claude.json, a list the test writes. Each
// answer may write files for the person, and ends well or on a usage limit. What it was started
// with and what it was sent goes to <home>/claude-runs.jsonl.
const fs = require("node:fs"), { dirname, join } = require("node:path");
const home = process.env.CLEM_TEST_HOME, args = process.argv.slice(2), out = (event) => process.stdout.write(JSON.stringify(event) + "\n");
if (args[0] === "auth") { process.stdout.write(JSON.stringify({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "pro", email: "sam@example.test" })); process.exit(0); }
if (args[0] !== "-p") { process.stdout.write("9.9.9 (Claude Code)"); process.exit(0); }
/** The whole request: the tests' script names which answer goes to a request by words in it. */
const answerTo = (sent) => {
  const script = JSON.parse(fs.readFileSync(join(home, "claude.json"), "utf8")), at = script.findIndex((s) => !s.used && [s.when].flat().every((words) => sent.includes(words)));
  if (at < 0) return { text: "{}" };
  script[at].used = true; fs.writeFileSync(join(home, "claude.json"), JSON.stringify(script)); return script[at];
};
let kept = "";
const flag = (name) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
const readFile = (path) => { try { return fs.readFileSync(path, "utf8"); } catch { return undefined; } };
function answer(line) {
  const event = JSON.parse(line);
  if (event.type === "control_request") return out({ type: "control_response", response: { request_id: event.request_id, response: { models: [{ value: "sonnet", displayName: "Sonnet", description: "Sonnet" }] } } });
  if (event.type !== "user") return;
  const sent = typeof event.message.content === "string" ? event.message.content : event.message.content.map((p) => p.text || "").join("\n"), compacting = sent.trim() === "/compact", step = compacting ? answerTo("/compact") : answerTo(sent), parts = typeof event.message.content === "string" ? ["text"] : event.message.content.map((p) => p.type);
  const system = readFile(flag("--append-system-prompt-file") || flag("--system-prompt-file"));
  fs.appendFileSync(join(home, "claude-runs.jsonl"), JSON.stringify({ args, cwd: process.cwd(), sent, parts, system }) + "\n");
  // Claude Code's own /compact says how much its session holds afterwards; a script's "refuse" is a compaction that fails.
  if (compacting) { if (step.text !== "refuse") out({ type: "system", subtype: "compact_boundary", compact_metadata: { post_tokens: step.tokens || 9000 } }); return out({ type: "result", subtype: "success", is_error: false, result: "" }); }
  // How much the session held at this step, as Claude Code reports it with each message.
  if (step.tokens) out({ type: "assistant", message: { model: "claude-sonnet", content: [], usage: { input_tokens: 5, cache_read_input_tokens: step.tokens - 5, cache_creation_input_tokens: 0, output_tokens: 0 } } });
  // Files go where the request says this chat's files are delivered from.
  const outputs = /Outputs\/[\w.-]*\w/.exec(sent + "\n" + system)?.[0];
  for (const [name, text] of Object.entries(step.write || {})) { const path = join(process.cwd(), outputs, name); fs.mkdirSync(dirname(path), { recursive: true }); fs.writeFileSync(path, text); }
  if (step.limit) {
    const said = "You've hit your session limit · resets 5pm";
    out({ type: "rate_limit_event", rate_limit_info: { status: "rejected", rateLimitType: "five_hour", resetsAt: Math.round(Date.now() / 1000) + 7200 } });
    out({ type: "assistant", error: "rate_limit", isApiErrorMessage: true, message: { model: "<synthetic>", content: [{ type: "text", text: said }] } });
    out({ type: "result", subtype: "success", is_error: true, result: said });
    return process.exit(1);
  }
  out({ type: "result", subtype: "success", is_error: false, result: step.text, usage: { input_tokens: 1, output_tokens: 1 } });
}
process.stdin.on("data", (part) => { kept += part; for (let i; (i = kept.indexOf("\n")) >= 0; kept = kept.slice(i + 1)) if (kept.slice(0, i).trim()) answer(kept.slice(0, i)); });
process.stdin.on("end", () => process.exit(0));
