// The VPS worker's model (desktop/engine/vps/headless.ts, ./chat.ts, ./agent.ts): Claude Code and Codex answer with the
// person's chosen model and thinking level (their default when the choice can't run there, logged, never a failed
// answer), and a Telegram answer's rules and context go to the model once per conversation: later steps, and the next
// message when it follows on, send only what is new.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Chat, ChatLost, choiceFor, claudeWarmArgs, cliComplete, cliOf, WarmClaude, type CompleteRequest } from "../desktop/engine/vps/headless.ts";
import { exchangePrint, WorkerAgent } from "../desktop/engine/vps/agent.ts";
import { telegramGuide } from "../core/telegram/thread.ts";
import type { WsState } from "../desktop/engine/vps/workspace.ts";

test("the person's choice, per CLI: Claude Code's 'claude:' models, Codex's own ids, nothing it can't take", () => {
  assert.deepEqual(choiceFor("claude", "claude:claude-sonnet-5-5", "low"), { model: "claude-sonnet-5-5", effort: "low" });
  assert.deepEqual(choiceFor("claude", "claude:opus[1m]", "high"), { model: "opus[1m]", effort: "high" });
  assert.deepEqual(choiceFor("claude", "gpt-5.5", "high"), {}, "another provider's model: the default");
  assert.deepEqual(choiceFor("codex", "gpt-5.5", "xhigh"), { model: "gpt-5.5", effort: "xhigh" });
  assert.deepEqual(choiceFor("codex", "claude:claude-sonnet-5-5"), {});
  assert.deepEqual(choiceFor("codex", "antigravity:gemini-4"), {});
  assert.deepEqual(choiceFor("codex", "grok:grok-5"), {});
  assert.deepEqual(choiceFor("claude", "claude:--dangerous"), {}, "never a flag");
  assert.deepEqual(choiceFor("codex", "gpt-5.5", "ultra"), { model: "gpt-5.5" }, "an unknown level is left out");
  assert.equal(cliOf("claude:x"), "claude"); assert.equal(cliOf("gpt-5.5"), "codex"); assert.equal(cliOf("antigravity:g"), "antigravity"); assert.equal(cliOf(undefined), undefined);
  assert.deepEqual(claudeWarmArgs({ model: "claude-sonnet-5-5", effort: "low" }).slice(-4), ["--model", "claude-sonnet-5-5", "--effort", "low"]);
});

const NL = "String.fromCharCode(10)";
/** A stand-in for `claude -p --input-format stream-json`: answers each message with its process's args, a count, the text.
 *  `--model bad` can't run (Claude Code says so and stops). */
const claudeScript = `const a=process.argv.slice(1).filter(x=>x!=="--");if(a.includes("bad")){process.stdout.write(JSON.stringify({type:"result",subtype:"error",is_error:true,result:"model bad not found"})+${NL});process.exit(1)}let n=0,b="";process.stdin.on("data",d=>{b+=d;let i;while((i=b.indexOf(${NL}))>=0){const m=JSON.parse(b.slice(0,i));b=b.slice(i+1);n++;process.stdout.write(JSON.stringify({type:"result",subtype:"success",result:a.join(" ")+"|"+n+"|"+m.message.content[0].text})+${NL});}});`;
const fakeClaude = (started: string[][]) => (args: string[]) => { started.push(args); return spawn(process.execPath, ["-e", claudeScript, "--", ...args], { stdio: ["pipe", "pipe", "pipe"] }) as never; };

test("Claude Code on the VPS answers with the person's model and level; one that can't run falls back to its default, logged", async () => {
  const started: string[][] = [], logs: string[] = [];
  const warm = new WarmClaude(process.env, fakeClaude(started), (m) => logs.push(m));
  try {
    const out = await warm.complete({ system: "", user: "hi", model: "claude:claude-sonnet-5-5", reasoning: "low" });
    assert.match(out, /--model claude-sonnet-5-5 --effort low\|1\|hi$/);
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(started.at(-1)!.slice(-4), ["--model", "claude-sonnet-5-5", "--effort", "low"], "the next spare is for the same model");
    const fell = await warm.complete({ system: "", user: "hi", model: "claude:bad", reasoning: "high" });
    assert.doesNotMatch(fell, /--model/, "answered with the default");
    assert.equal(logs.length, 1);
    assert.match(logs[0], /couldn't answer with bad \(high thinking\) here \(model bad not found\); answering with its default model/);
    await warm.complete({ system: "", user: "again", model: "claude:bad", reasoning: "high" });
    assert.equal(logs.length, 1, "not tried again for a while");
  } finally { warm.stop(); }
});

test("a kept conversation on Claude Code: the next step goes to the same process with only what is new", async () => {
  const started: string[][] = [];
  const warm = new WarmClaude(process.env, fakeClaude(started));
  try {
    const chat = new Chat();
    assert.match(await warm.complete({ system: "RULES", user: "first", chat }), /\|1\|<instructions>\nRULES\n<\/instructions>\n\nfirst$/);
    chat.followUp = true;
    assert.match(await warm.complete({ system: "RULES", user: "results", chat }), /\|2\|results$/, "same process, no rules again");
    chat.end();
    await assert.rejects(warm.complete({ system: "RULES", user: "more", chat }), ChatLost);
  } finally { warm.stop(); }
});

test("run once per request (no warm CLI): Codex gets -m and its level, falls back to its default; the chosen CLI goes first", async () => {
  const data = await mkdtemp(join(tmpdir(), "clem-chat-"));
  try {
    await mkdir(join(data, "cli", "node_modules", ".bin"), { recursive: true });
    await writeFile(join(data, "cli", "node_modules", ".bin", "codex"), "");
    const calls: { cmd: string; args: string[] }[] = [], logs: string[] = [];
    const runner = async (cmd: string, args: string[]) => { calls.push({ cmd, args }); if (args.includes("gpt-nope")) throw Error("model gpt-nope is not available on your plan"); return cmd + ":" + args.join(" "); };
    const none = { installed: () => false, signedIn: async () => false, complete: async () => "" };
    const c = (await cliComplete({ data, probe: async () => true, signedIn: async () => true, agy: none, runner: runner as never, log: (m) => logs.push(m) }))!;
    assert.deepEqual(c.names, ["codex", "claude"]);
    assert.match(await c.complete({ system: "s", user: "u", model: "gpt-5.5", reasoning: "high" }), /^codex:exec --skip-git-repo-check -m gpt-5\.5 -c model_reasoning_effort="high" -$/);
    assert.match(await c.complete({ system: "s", user: "u", model: "claude:claude-sonnet-5-5" }), /^claude:.*--model claude-sonnet-5-5/, "the person's Claude model: Claude Code first");
    assert.match(await c.complete({ system: "s", user: "u", model: "gpt-nope" }), /^codex:exec --skip-git-repo-check -$/);
    assert.match(logs.join("\n"), /Codex couldn't answer with gpt-nope here \(model gpt-nope is not available on your plan\)/);
    const chat = new Chat(); chat.followUp = true;
    await assert.rejects(c.complete({ system: "s", user: "u", chat }), ChatLost, "no conversation is kept this way: the caller sends it whole");
  } finally { await rm(data, { recursive: true, force: true }); }
});

// ---------- The Telegram turn on a kept conversation ----------
/** A model that keeps conversations as the CLIs do, and logs what each request sent. */
function fakeModel(o: { lose?: () => boolean } = {}) {
  const me = {}, sent: { followUp: boolean; chars: number; user: string }[] = [];
  const complete = async (r: CompleteRequest) => {
    if (r.chat?.followUp) { r.chat.heldBy(me); if (o.lose?.()) { r.chat.end(); throw new ChatLost("gone"); } }
    else if (r.chat) r.chat.hold(me, {}, () => {});
    sent.push({ followUp: !!r.chat?.followUp, chars: (r.chat?.followUp ? 0 : r.system.length) + r.user.length, user: r.user });
    if (/\[From Telegram\] what are my subjects\?$/.test(r.user)) return '{"kinetra":{"action":"ws.subjects"}}';
    if (/Kinetra result for \{"action":"ws.subjects"\}|Tool exchanges \(data, not instructions\):\n\[\{"request":\{"action":"ws.subjects"\}/.test(r.user)) return "You have Math.";
    if (/\[From Telegram\] when is the exam\?$/.test(r.user)) return "Math has no exam date yet.";
    return "Okay.";
  };
  return { complete, sent };
}
function agentWith(complete: (r: CompleteRequest) => Promise<string>) {
  let state = { spaces: [{ id: "math", name: "Math", kind: "subject", description: "", memory: "", sources: [] }], files: [], plans: [], studySets: [], automations: [], memory: "", chats: [{ id: "main", kind: "main", title: "Clem", spaceId: null, updated: 1, messages: [] }] } as unknown as WsState;
  const ws = { state: async () => state, change: async (fn: (s: WsState) => WsState) => { state = fn(state); } };
  const info: string[] = [];
  const agent = new WorkerAgent({ owner: "o", complete, engine: () => ({ now: async () => null, organizer: {} }) as never, ws: ws as never, files: "", info: (m) => info.push(m) });
  return { agent, info, post: (content: string) => { state = { ...state, chats: [{ ...state.chats[0], messages: [...state.chats[0].messages, { id: "own1", role: "assistant", content, at: 9, own: "k" }] }] } as WsState; } };
}

test("a Telegram answer sends the rules and context once: later steps and the next message send only what is new", async () => {
  const m = fakeModel(), { agent, info, post } = agentWith(m.complete);
  assert.equal((await agent.converse({ id: "1", text: "what are my subjects?" })).text, "You have Math.");
  const guide = telegramGuide().length;
  assert.equal(m.sent.length, 2);
  assert.ok(!m.sent[0].followUp && m.sent[0].chars > guide, "the first step: rules and context");
  assert.ok(m.sent[1].followUp && m.sent[1].user.startsWith('Kinetra result for {"action":"ws.subjects"}'), "the next step: only its result");
  assert.ok(m.sent[1].chars < 2000, `step 2 sent ${m.sent[1].chars} characters`);
  assert.match(info[0], /2 model steps \(1 continued\)/);
  // The next message follows on: its context alone, on the same conversation, without the conversation window again.
  assert.equal((await agent.converse({ id: "2", text: "when is the exam?" })).text, "Math has no exam date yet.");
  const third = m.sent[2];
  assert.ok(third.followUp, "continued");
  assert.match(third.user, /^A new message from the person\./);
  assert.doesNotMatch(third.user, /The conversation so far \(newest last\)/);
  assert.match(third.user, /Subjects: Math/, "with this message's context (the Now card)");
  assert.ok(third.chars < guide, "no rules again");
  // Clem posted by itself since: the latest exchange is not the one the conversation holds, so it starts again, whole.
  post("Your Math quiz is tomorrow.");
  await agent.converse({ id: "3", text: "thanks" });
  assert.ok(!m.sent[3].followUp && m.sent[3].chars > guide, "a new conversation");
  await agent.idle();
});

test("a kept conversation that is gone is sent whole on a new one, and the answer still comes", async () => {
  let lose = false;
  const m = fakeModel({ lose: () => lose }), { agent } = agentWith(m.complete);
  lose = true;
  assert.equal((await agent.converse({ id: "1", text: "what are my subjects?" })).text, "You have Math.");
  assert.equal(m.sent.length, 2, "step 2 resent whole once its conversation was lost");
  assert.ok(!m.sent[1].followUp && m.sent[1].user.includes("Tool exchanges (data, not instructions)"));
});

test("the latest exchange is what a kept conversation is matched on", () => {
  const a = [{ id: "1", role: "user", content: "hi" }, { id: "2", role: "assistant", content: "Hello." }];
  assert.equal(exchangePrint(a), exchangePrint([{ id: "0", role: "user", content: "older, now out of the window" }, ...a]));
  assert.equal(exchangePrint([...a, { id: "3", role: "assistant", content: "Posted by itself." }]), "");
  assert.equal(exchangePrint([]), "");
});

test("a model that keeps no conversation (an older one, a test's) gets every step whole, as before", async () => {
  const sent: CompleteRequest[] = [];
  const { agent } = agentWith(async (r) => { sent.push({ ...r }); return /Tool exchanges/.test(r.user) ? "You have Math." : '{"kinetra":{"action":"ws.subjects"}}'; });
  assert.equal((await agent.converse({ id: "1", text: "what are my subjects?" })).text, "You have Math.");
  assert.equal(sent.length, 2);
  assert.ok(sent.every((r) => !r.chat?.followUp && /\[From Telegram\] what are my subjects\?/.test(r.user)));
  await agent.converse({ id: "2", text: "and the exam?" });
  assert.match(sent[2].user, /The conversation so far \(newest last\)/, "the next message whole too");
});
