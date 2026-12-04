// Grok and Gemini (Antigravity) installed, signed in and kept open on the VPS worker (desktop/engine/vps/cli.ts,
// cli-scripts.ts, headless.ts WarmAcp), on a fake server and fake agents.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { antigravitySignIn, chooseCli, cliSignedIn, deviceSignIn, googlePage, googleReturn, inWorker, installCli, installScript } from "../desktop/engine/vps/cli.ts";
import { AGY_HELPER, AGY_INSTALL } from "../desktop/engine/vps/cli-scripts.ts";
import { cliComplete, grokAgent, ownCliEnv, WarmAcp, type AcpAgent } from "../desktop/engine/vps/headless.ts";
import type { LiveCommand } from "../desktop/engine/vps/link.ts";
import { FakeVps } from "./vps-fake.ts";

const GOOGLE = "https://accounts.google.com/o/oauth2/v2/auth?client_id=x&redirect_uri=http%3A%2F%2F127.0.0.1%3A41234%2F&state=s";

/** A server whose status commands answer `status`, and whose interactive commands print `lines` and end with `exit`. */
class Server extends FakeVps {
  status = ""; lines: string[] = []; after: string[] = []; exit = 0; wait?: () => boolean;
  override async exec(cmd: string, o: { cap?: number } = {}) {
    if (/grok models|" status$/.test(cmd.replace(/'$/, ""))) { this.commands.push(cmd); return { code: this.status ? 0 : 1, stdout: this.status, stderr: "" }; }
    return super.exec(cmd, o);
  }
  async interactive(cmd: string): Promise<LiveCommand> {
    this.commands.push(cmd);
    const listeners: ((s: string) => void)[] = [];
    let end!: (n: number) => void; const done = new Promise<number>((r) => { end = r; });
    setTimeout(() => { for (const l of this.lines) for (const f of listeners) f(l); }, 5);
    const poll = setInterval(() => { if (!this.wait || this.wait()) { clearInterval(poll); setTimeout(() => { for (const l of this.after) for (const f of listeners) f(l); end(this.exit); }, 20); } }, 10);
    return { onData: (f) => listeners.push(f), write: () => {}, done, close: () => { clearInterval(poll); end(-1); } };
  }
}

test("Grok and Gemini install into the worker's own folders: xAI's installer (or its files, without curl), Google's agent", async () => {
  const s = new Server();
  const prelude = inWorker("docker", "u1", "x");
  assert.match(prelude, /GEMINI_HOME="\$D\/gemini"/);
  assert.match(prelude, /PATH="\$D\/cli\/node_modules\/.bin:\$D\/home\/.grok\/bin:\$PATH"/);
  const grok = installScript("grok");
  assert.match(grok, /^\[ -x "\$HOME\/.grok\/bin\/grok" \] \|\|/);
  assert.match(grok, /curl -fsSL https:\/\/x\.ai\/cli\/install\.sh \| bash/);
  assert.match(grok, /else node -e '/);
  assert.match(grok, /grok --version$/);
  assert.match(installScript("antigravity"), /^\[ -f "\$D\/agy\/agy.json" \] \|\| node -e '.*' "\$D\/agy"/s);
  await installCli(s, "docker", "u1", "grok");
  assert.match(s.commands.at(-1)!, /docker compose exec -T worker sh -c/);
  await chooseCli(s, "systemd", "u1", "antigravity");
  assert.match(s.commands.at(-1)!, /printf %s antigravity > "\$D\/cli\/chosen"/);
});

test("sign-in status: `grok models` says who is logged in; Gemini's helper says CLEM_SIGNED_IN", async () => {
  const s = new Server();
  assert.equal(await cliSignedIn(s, "docker", "u1", "grok"), false);
  s.status = "You are not authenticated.\n\nDefault model: grok-4.6\n";
  assert.equal(await cliSignedIn(s, "docker", "u1", "grok"), false);
  s.status = "You are logged in with grok.com.\n\nDefault model: grok-4.6\n";
  assert.equal(await cliSignedIn(s, "docker", "u1", "grok"), true);
  s.status = "CLEM_SIGNED_IN\n";
  assert.equal(await cliSignedIn(s, "docker", "u1", "antigravity"), true);
  s.status = "CLEM_SIGNED_OUT\n";
  assert.equal(await cliSignedIn(s, "docker", "u1", "antigravity"), false);
});

test("Grok signs in on the server with a device code shown in Clem", async () => {
  const s = new Server();
  s.lines = ["To sign in, open this URL in your browser:\n\n  https://accounts.x.ai/oauth2/device?user_code=QWER-7Y8U\n\n", "Confirm this code in your browser:\n\n  QWER-7Y8U\n\n\x1b[90mOnly continue with a code you requested.\x1b[0m\n"];
  const c = await deviceSignIn(s, "docker", "u1", "grok");
  assert.equal(c.url, "https://accounts.x.ai/oauth2/device?user_code=QWER-7Y8U");
  assert.equal(c.code, "QWER-7Y8U");
  assert.equal(await c.done, true);
  assert.match(s.commands.at(-1)!, /grok login --device-auth/);
});

test("Gemini signs in through a window here: Google's answer is fetched on the server, where the agent listens", async () => {
  const s = new Server();
  let fetched = "";
  const exec = s.exec.bind(s);
  s.exec = async (cmd, o) => { if (cmd.includes("fetch(process.argv[1])")) fetched = cmd; return exec(cmd, o); };
  // The helper prints Google's page, then CLEM_SIGNED_IN once Google's answer reached the agent on the server.
  s.lines = ["Starting…\nCLEM_SIGNIN_URL " + GOOGLE + "\n"];
  s.after = ["CLEM_SIGNED_IN\n"];
  s.wait = () => !!fetched;
  let opened = "", closed = false;
  const c = await antigravitySignIn(s, "docker", "u1", (url, landed) => {
    opened = url;
    setTimeout(() => { landed("https://accounts.google.com/signin"); landed("http://127.0.0.1:41234/?state=s&code=4%2FABC&scope=x"); }, 5);
    return () => { closed = true; };
  });
  assert.equal(opened, GOOGLE);
  assert.equal(c.url, GOOGLE);
  assert.match(s.commands.find((x) => x.includes(" login"))!, /node -e '.*' "\$D\/agy" login/s);
  assert.equal(await c.done, true);
  assert.match(fetched, /http:\/\/127\.0\.0\.1:41234\/\?state=s&code=4%2FABC/);
  assert.ok(closed);
});

test("only Google's own sign-in page and the agent's loopback answer are used", () => {
  assert.equal(googlePage(GOOGLE), GOOGLE);
  assert.equal(googlePage("https://evil.example/o/oauth2/v2/auth?redirect_uri=http://127.0.0.1:1/"), null);
  assert.equal(googlePage("https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=https%3A%2F%2Fevil.example%2F"), null);
  assert.ok(googleReturn("http://127.0.0.1:41234/?code=a&state=b"));
  assert.equal(googleReturn("https://127.0.0.1:41234/?code=a"), null);
  assert.equal(googleReturn("http://evil.example/?code=a"), null);
  assert.equal(googleReturn("http://127.0.0.1:41234/"), null);
});

test("the worker starts the AI connected last, and finds Gemini and Grok where Clem put them", async () => {
  const data = await mkdtemp(join(tmpdir(), "clem-acp-"));
  try {
    const probe = async (cmd: string) => cmd === "claude" || cmd === "grok";
    assert.equal((await cliComplete({ data, probe }))?.name, "claude");
    await mkdir(join(data, "cli"), { recursive: true });
    await writeFile(join(data, "cli", "chosen"), "grok");
    const seen: NodeJS.ProcessEnv[] = [];
    await mkdir(join(data, "home", ".grok", "bin"), { recursive: true });
    await writeFile(join(data, "home", ".grok", "bin", "grok"), "");
    assert.equal((await cliComplete({ data, probe: async (cmd, env) => { seen.push(env); return cmd === "claude" || cmd === "grok"; } }))?.name, "grok");
    assert.equal(seen[0].HOME, join(data, "home"));
    assert.ok(String(ownCliEnv(data).PATH).includes(join(data, "home", ".grok", "bin")));
    await writeFile(join(data, "cli", "chosen"), "antigravity");
    assert.equal((await cliComplete({ data, probe }))?.name, "claude", "no Gemini installed yet");
    await mkdir(join(data, "agy"), { recursive: true });
    await writeFile(join(data, "agy", "agy.json"), JSON.stringify({ version: "1.0.0", server: "agy", harness: "h" }));
    const ag = await cliComplete({ data, probe });
    assert.equal(ag?.name, "antigravity");
    await writeFile(join(data, "cli", "chosen"), "nonsense");
    assert.equal((await cliComplete({ data, probe }))?.name, "claude");
  } finally { await rm(data, { recursive: true, force: true }); }
});

/** A stand-in ACP agent: answers initialize/authenticate/session/new, and each prompt with "<session>:<n>:<text>" in two
 *  message chunks. It asks permission once (expects a refusal), and with SIGNED_OUT says it wants a sign-in page. */
const FAKE_AGENT = String.raw`
let b="",sessions=0,started=Date.now();const n={};const NL=String.fromCharCode(10);
const out=m=>process.stdout.write(JSON.stringify({jsonrpc:"2.0",...m})+NL);
process.stdin.on("data",d=>{b+=d;let i;while((i=b.indexOf(NL))>=0){const m=JSON.parse(b.slice(0,i));b=b.slice(i+1);
  if(m.method==="initialize")out({id:m.id,result:{protocolVersion:1,pid:process.pid}});
  else if(m.method==="authenticate"){if(process.env.SIGNED_OUT){process.stderr.write("Open the following link to authenticate the ACP server: https://accounts.google.com/x"+NL);}else out({id:m.id,result:{}});}
  else if(m.method==="session/new"){const id="s"+(++sessions);n[id]=0;out({id:m.id,result:{sessionId:id,meta:m.params._meta||null}});}
  else if(m.method==="session/prompt"){const s=m.params.sessionId,t=m.params.prompt[0].text;n[s]++;
    if(t==="ask"){out({id:900,method:"session/request_permission",params:{sessionId:s,options:[{optionId:"ok",kind:"allow_once"},{optionId:"no",kind:"reject_once"}]}});pending={id:m.id,s};continue;}
    out({method:"session/update",params:{sessionId:s,update:{sessionUpdate:"agent_thought_chunk",content:{type:"text",text:"hmm"}}}});
    out({method:"session/update",params:{sessionId:s,update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text:s+":"+n[s]+":"}}}});
    out({method:"session/update",params:{sessionId:s,update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text:t}}}});
    out({id:m.id,result:{stopReason:"end_turn"}});}
  else if(m.id===900){out({method:"session/update",params:{sessionId:pending.s,update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text:"permission:"+m.result.outcome.optionId}}}});out({id:pending.id,result:{stopReason:"end_turn"}});}
  else if(m.method==="session/close")out({id:m.id,result:{}});
}});var pending;`;

test("Grok and Gemini stay open: one agent process, a session per conversation, instructions in the first message", async () => {
  const dir = await mkdtemp(join(tmpdir(), "clem-warm-acp-"));
  try {
    let started = 0;
    const agent: AcpAgent = { name: "Gemini", cwd: join(dir, "work"), authenticate: "oauth-personal", session: { _meta: { antigravity: { enabledTools: [] } } }, maxSessions: 2,
      start: () => { started++; return spawn(process.execPath, ["-e", FAKE_AGENT], { stdio: ["pipe", "pipe", "pipe"] }); } };
    const warm = new WarmAcp(agent);
    warm.warm();
    assert.equal(started, 1);
    const chat = warm.chat("RULES");
    assert.equal(await chat.send("hi"), "s1:1:Instructions (follow them):\nRULES\n\nhi");
    assert.equal(await chat.send("more"), "s1:2:more");
    assert.equal(await chat.send("ask"), "permission:no", "the agent's own tools are refused");
    const other = warm.chat("");
    assert.equal(await other.send("x"), "s2:1:x");
    assert.equal(started, 1, "both conversations on the one process kept open");
    chat.close(); other.close();
    assert.equal(chat.dead, true);
    // Two sessions held (maxSessions): the idle process is replaced for the next one.
    assert.match(await warm.complete({ system: "S", user: "q" }), /^s1:1:Instructions/);
    assert.equal(started, 2);
    warm.stop();
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("a signed-out agent on the server fails at once with what to do, instead of waiting on a sign-in", async () => {
  const dir = await mkdtemp(join(tmpdir(), "clem-warm-out-"));
  try {
    const agent: AcpAgent = { name: "Gemini", cwd: join(dir, "work"), authenticate: "oauth-personal", signedOut: (l) => l.startsWith("Open the following link"),
      start: () => spawn(process.execPath, ["-e", FAKE_AGENT], { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, SIGNED_OUT: "1" } }) };
    const warm = new WarmAcp(agent);
    const chat = warm.chat("R");
    await assert.rejects(chat.send("hi"), /Gemini on your VPS is signed out/);
    assert.equal(chat.dead, true);
    warm.stop();
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("Grok's agent runs as `grok agent stdio` without any API key from the worker's environment", () => {
  const a = grokAgent({ PATH: "/bin", XAI_API_KEY: "k", HOME: "/data/home" }, "/data");
  assert.equal(a.name, "Grok");
  assert.equal(a.cwd, join("/data", "tmp", "grok-work"));
  assert.equal(a.authenticate, undefined);
});

test("Gemini's sign-in helper: signed in → CLEM_SIGNED_IN; signed out → it stops at Google's page", async () => {
  const dir = await mkdtemp(join(tmpdir(), "clem-agy-helper-"));
  try {
    await writeFile(join(dir, "fake.js"), FAKE_AGENT);
    await writeFile(join(dir, "agy.json"), JSON.stringify({ version: "1.0.0", server: process.execPath, harness: "h", args: [join(dir, "fake.js")] }));
    const env = { ...process.env, GEMINI_HOME: join(dir, "gemini"), CLEM_TMP: join(dir, "tmp") };
    const ok = spawnSync(process.execPath, ["-e", AGY_HELPER, dir, "status"], { env, encoding: "utf8", timeout: 30_000 });
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /CLEM_SIGNED_IN/);
    assert.deepEqual(JSON.parse(await readFile(join(dir, "gemini", "antigravity-acp", "settings.json"), "utf8")), { auth: { type: "oauth-personal" } });
    const out = spawnSync(process.execPath, ["-e", AGY_HELPER, dir, "status"], { env: { ...env, SIGNED_OUT: "1" }, encoding: "utf8", timeout: 30_000 });
    assert.equal(out.status, 1);
    assert.match(out.stdout, /CLEM_SIGNED_OUT/);
    const login = spawnSync(process.execPath, ["-e", AGY_HELPER, dir, "login"], { env: { ...env, SIGNED_OUT: "1" }, encoding: "utf8", timeout: 3000 });
    assert.match(login.stdout, /CLEM_SIGNIN_URL https:\/\/accounts\.google\.com\/x/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

/** A zip of `files` (deflated), as Google's archive is laid out: local headers, data, central directory, end record. */
function zip(files: Record<string, Buffer>) {
  const locals: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of Object.entries(files)) {
    const packed = deflateRawSync(data), n = Buffer.from(name);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8); h.writeUInt32LE(packed.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt32LE(packed.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42);
    locals.push(h, n, packed); central.push(c, n);
    offset += 30 + n.length + packed.length;
  }
  const cd = Buffer.concat(central), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(central.length / 2, 8); e.writeUInt16LE(central.length / 2, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, e]);
}

test("Gemini installs Google's listed Linux build only when it matches the listing's checksum", async () => {
  const dir = await mkdtemp(join(tmpdir(), "clem-agy-install-"));
  try {
    const archive = zip({ "agy_acp_server.par": Buffer.from("SERVER".repeat(5000)), "localharness_external": Buffer.from("HARNESS"), "../evil": Buffer.from("x") });
    const arch = process.arch === "arm64" ? ["linux-aarch64", "arm64"] : ["linux-x86_64", "x86_64"];
    const url = `https://dl.google.com/agy-extensions/releases/linux/agy-acp-server-1.2.3-linux-${arch[1]}.zip`;
    const write = (sum: string) => writeFile(join(dir, "pre.cjs"), `Object.defineProperty(process,"platform",{value:"linux"});
globalThis.fetch=async(u)=>{const zip=require("fs").readFileSync(${JSON.stringify(join(dir, "a.zip"))});
if(u.includes("registry"))return new Response(JSON.stringify({id:"antigravity-acp",version:"1.2.3",distribution:{binary:{${JSON.stringify(arch[0])}:{archive:${JSON.stringify(url)},cmd:"./agy_acp_server.par",args:["--uid="],sha256:${JSON.stringify(sum)}}}}}));
const r=new Response(zip);Object.defineProperty(r,"url",{value:u});return r;};`);
    await writeFile(join(dir, "a.zip"), archive);
    const target = join(dir, "agy");
    await write("0".repeat(64));
    const bad = spawnSync(process.execPath, ["-r", join(dir, "pre.cjs"), "-e", AGY_INSTALL, target], { encoding: "utf8", timeout: 30_000 });
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /didn't match Google's checksum/);
    assert.equal(existsSync(join(target, "agy.json")), false);
    await write(createHash("sha256").update(archive).digest("hex"));
    const good = spawnSync(process.execPath, ["-r", join(dir, "pre.cjs"), "-e", AGY_INSTALL, target], { encoding: "utf8", timeout: 30_000 });
    assert.equal(good.status, 0, good.stderr);
    assert.equal(await readFile(join(target, "agy_acp_server.par"), "utf8"), "SERVER".repeat(5000));
    assert.equal(await readFile(join(target, "localharness_external"), "utf8"), "HARNESS");
    assert.equal(existsSync(join(dir, "evil")), false, "only top-level files are unpacked");
    assert.deepEqual(JSON.parse(await readFile(join(target, "agy.json"), "utf8")), { version: "1.2.3", server: "agy_acp_server.par", harness: "localharness_external", args: ["--uid="] });
    const again = spawnSync(process.execPath, ["-r", join(dir, "pre.cjs"), "-e", AGY_INSTALL, target], { encoding: "utf8", timeout: 30_000 });
    assert.match(again.stdout, /is installed/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
