import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reasoningHeadline, streamCodex } from "../../desktop/codex-stream.ts";
import { Codex, codexFailureMessage } from "../../desktop/codex.ts";
function fake() {
  const p: any = new EventEmitter();
  p.stdout = new PassThrough();
  p.stderr = new PassThrough();
  p.stdin = new PassThrough();
  p.kill = () => {
    p.emit("close", 0);
    return true;
  };
  return p;
}
test("Codex catalog initializes, paginates, filters hidden models and caches", async () => {
  const codex: any = new Codex("fixture", "fixture", "fixture");
  codex.status = async () => true;
  let starts = 0;
  codex.start = async () => {
    starts++;
    const p = fake();
    p.stdin.on("data", (data: Buffer) => {
      const req = JSON.parse(data.toString());
      if (!req.id) return;
      const result =
        req.method === "initialize"
          ? {}
          : {
              data: [
                {
                  model: req.params.cursor ? "model-b" : "model-a",
                  displayName: "Available",
                  supportedReasoningEfforts: [
                    { reasoningEffort: "medium", description: "Balanced" },
                  ],
                  defaultReasoningEffort: "medium",
                },
                { model: "hidden", hidden: true },
              ],
              nextCursor: req.params.cursor ? null : "next",
            };
      queueMicrotask(() =>
        p.stdout.write(JSON.stringify({ id: req.id, result }) + "\n"),
      );
    });
    return p;
  };
  const models = await codex.models();
  assert.deepEqual(
    models.map((m: any) => m.id),
    ["model-a", "model-b"],
  );
  assert.equal(models[0].reasoningEfforts[0].reasoningEffort, "medium");
  await codex.models();
  assert.equal(starts, 1);
});
test("Codex execution passes selected model and effort and rejects unsupported effort", async () => {
  const codex: any = new Codex("fixture", "fixture", "fixture");
  codex.status = async () => true;
  codex.models = async () => [
    { id: "model-a", reasoningEfforts: [{ reasoningEffort: "high" }] },
  ];
  let args: string[] = [], turn:any, thread:any;
  codex.start = async (a: string[]) => {
    args = a;const p=fake();
    p.stdin.on("data",(data:Buffer)=>{const req=JSON.parse(data.toString());
      if(req.method==="initialize")queueMicrotask(()=>p.stdout.write(JSON.stringify({id:1,result:{}})+"\n"));
      if(req.method==="thread/start"){thread=req.params;queueMicrotask(()=>p.stdout.write(JSON.stringify({id:2,result:{thread:{id:"t"}}})+"\n"));}
      if(req.method==="turn/start"){turn=req.params;queueMicrotask(()=>p.stdout.write(JSON.stringify({method:"turn/completed",params:{threadId:"t",turn:{status:"completed"}}})+"\n"));}
    });return p;
  };
  await codex.run("id", "prompt", () => {}, [], {model:"model-a",reasoning:"high"});
  assert.equal(turn.model,"model-a");assert.equal(turn.effort,"high");
  assert.equal(thread.ephemeral,true);assert.equal(thread.sandbox,"read-only");
  assert.equal(thread.config["features.shell_tool"],false);
  assert.ok(args.includes('cli_auth_credentials_store="file"'));
  await assert.rejects(
    () =>
      codex.run("id", "prompt", () => {}, [], {
        model: "model-a",
        reasoning: "ultra",
      }),
    /unavailable/,
  );
});

test('Codex account usage reads real RPC buckets, caches, and keeps missing usage distinct from zero',async()=>{
 const codex:any=new Codex('fixture','fixture','fixture');let starts=0,unavailable=false;
 codex.start=async()=>{starts++;const p=fake();p.stdin.on('data',(data:Buffer)=>{const req=JSON.parse(data.toString());if(!req.id)return;const result=req.method==='initialize'?{}:req.method==='account/read'?{account:{type:'chatgpt',email:'fixture@example.com',planType:'plus'}}:{rateLimits:{primary:{usedPercent:42,windowDurationMins:300,resetsAt:1900000000}},rateLimitsByLimitId:{codex:{primary:{usedPercent:42,windowDurationMins:300,resetsAt:1900000000}}}};queueMicrotask(()=>p.stdout.write(JSON.stringify(req.method==='account/rateLimits/read'&&unavailable?{id:req.id,error:{message:'unavailable'}}:{id:req.id,result})+'\n'));});return p;};
 const account=await codex.account();assert.equal(account.email,'fixture@example.com');assert.equal(account.usage.rateLimitsByLimitId.codex.primary.usedPercent,42);await codex.account();assert.equal(starts,1);unavailable=true;const missing=await codex.account(true);assert.equal(missing.connected,true);assert.equal(missing.usage,null);assert.match(missing.usageError,/unavailable/);
});

test("device login remains resumable and exposes completion failures", async () => {
 const codex:any=new Codex('fixture','fixture','fixture');const p=fake();
 codex.start=async()=>{setTimeout(()=>p.stdout.write('https://auth.openai.com/codex/device ABCD-EFGH'),0);return p;};
 const challenge=await codex.login();assert.equal(codex.loginState().pending,true);
 assert.deepEqual(await codex.login(),challenge);
 p.stderr.write('Failed to save to keyring');p.emit('close',1);
 assert.equal(codex.loginState().pending,false);
 assert.match(codex.loginState().loginError,/Windows could not save/);
});
test("successful device login invalidates disconnected account cache", async () => {
 const codex:any=new Codex('fixture','fixture','fixture');const p=fake();
 codex.start=async()=>{setTimeout(()=>p.stdout.write('https://auth.openai.com/codex/device ABCD-EFGH'),0);return p;};
 await codex.login();codex.accountCache={at:Date.now(),value:{connected:false}};
 p.emit('close',0);assert.equal(codex.accountCache,null);assert.equal(codex.loginState().loginError,null);
});

test("a slow usage service does not discard a confirmed sign-in", async (t) => {
 t.mock.timers.enable({apis:['setTimeout']});
 const codex:any=new Codex('fixture','fixture','fixture');
 codex.start=async()=>{const p=fake();p.stdin.on('data',(data:Buffer)=>{
   const req=JSON.parse(data.toString());
   if(req.method==='initialize')queueMicrotask(()=>p.stdout.write(JSON.stringify({id:req.id,result:{}})+'\n'));
   if(req.method==='account/read')queueMicrotask(()=>p.stdout.write(JSON.stringify({id:req.id,result:{account:{type:'chatgpt',email:'fixture@example.com',planType:'plus'}}})+'\n'));
 });return p;};
 const pending=codex.account();
 for(let i=0;i<10;i++)await Promise.resolve();
 t.mock.timers.tick(20001);
 const account=await pending;
 assert.equal(account.connected,true);
 assert.equal(account.usage,null);
 assert.match(account.usageError,/timed out/);
});

test("Codex retains a terminal provider failure and exposes only curated text", async () => {
  const codex:any=new Codex("fixture","fixture","fixture");
  codex.status=async()=>true;
  codex.start=async()=>{const p=fake();p.stdin.on("data",()=>{
    queueMicrotask(()=>p.stdout.write(JSON.stringify({id:1,error:{message:"401 Unauthorized: private diagnostic secret-value"}})+"\n"));
  });return p;};
  await assert.rejects(codex.run("failed","prompt",()=>{}),error=>{
    assert.match(codexFailureMessage(error),/Retry sign-in/);
    assert.ok(!codexFailureMessage(error).includes("secret-value"));return true;
  });
  assert.equal(codex.busy,false);
  assert.match(codexFailureMessage(Error("429 rate limit")),/usage limit/);
  assert.match(codexFailureMessage(Error("Codex request timed out")),/too long/);
  assert.equal(codexFailureMessage(Error("Request cancelled")),"Request stopped.");
});

test("Codex streams prose before completion without exposing tool envelopes",async()=>{
 const codex:any=new Codex("fixture","fixture","fixture");
 const events:any[]=[];let completed=false;
 codex.runOnce=async(_id:any,_input:any,emit:any)=>{
   emit({type:"delta",text:"Hello"});
   assert.equal(events[0].text,"Hello");assert.equal(completed,false);
   emit({type:"delta",text:" there"});completed=true;
 };
 await codex.run("stream","hello",(e:any)=>events.push(e));
 assert.equal(events.filter(e=>e.type==="delta").map(e=>e.text).join(""),"Hello there");
 assert.equal(events.at(-1).type,"done");
 let calls=0;events.length=0;
 codex.runOnce=async(_id:any,_input:any,emit:any)=>{
   if(calls++===0){emit({type:"delta",text:'{'});emit({type:"delta",text:'"kinetra":{"action":"bad"}}'});assert.equal(events.length,0);}
   else emit({type:"delta",text:"Cannot run that tool."});
 };
 await codex.run("tools","test",(e:any)=>events.push(e));
 assert.equal(events.filter(e=>e.type==="delta").map(e=>e.text).join(""),"Cannot run that tool.");
});

test("app-server deltas arrive before completion and final items are not duplicated",async()=>{
 const p=fake(),chunks:string[]=[];let turnStarted=false;
 p.stdin.on("data",(data:Buffer)=>{const req=JSON.parse(data.toString());
  if(req.id===1)queueMicrotask(()=>p.stdout.write(JSON.stringify({id:1,result:{}})+"\n"));
  if(req.id===2)queueMicrotask(()=>p.stdout.write(JSON.stringify({id:2,result:{thread:{id:"stream-thread"}}})+"\n"));
  if(req.id===3){turnStarted=true;queueMicrotask(()=>{
   p.stdout.write(JSON.stringify({method:"item/agentMessage/delta",params:{threadId:"stream-thread",itemId:"a",delta:"Hello"}})+"\n");
   assert.deepEqual(chunks,["Hello"]);
   p.stdout.write(JSON.stringify({method:"item/completed",params:{threadId:"stream-thread",item:{id:"a",type:"agentMessage",text:"Hello there"}}})+"\n");
   p.stdout.write(JSON.stringify({method:"turn/completed",params:{threadId:"stream-thread",turn:{status:"completed"}}})+"\n");
  });}
 });
 await streamCodex(p,"hello",{model:"a",reasoning:"low"},[],text=>chunks.push(text),()=>false);
 assert.equal(turnStarted,true);assert.equal(chunks.join(""),"Hello there");
});

test("reasoning summaries become a few words on what the model is doing", () => {
  assert.equal(reasoningHeadline("**Checking the formula**\n\nI need to"), "Checking the formula…");
  assert.equal(reasoningHeadline("**Comparing the two sources and deciding which one fits best.**"), "Comparing the two sources and deciding…");
  assert.equal(reasoningHeadline("**Still typing"), null);
  assert.equal(reasoningHeadline("No headline here"), null);
});

test("Claude's stream-json events become the same short progress labels as ChatGPT's", async () => {
  const { claudeStatus } = await import("../../desktop/claude.ts");
  assert.equal(claudeStatus({ type: "stream_event", event: { type: "content_block_start", content_block: { type: "thinking" } } }), "Thinking it through…");
  assert.equal(claudeStatus({ type: "stream_event", event: { type: "content_block_start", content_block: { type: "text" } } }), "");
  assert.equal(claudeStatus({ type: "assistant", message: { content: [{ type: "server_tool_use", name: "web_search", input: { query: "krebs cycle video" } }] } }), "Searching the web for “krebs cycle video”…");
  assert.equal(claudeStatus({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "hi" } } }), null);
});
test("the Codex turn limit counts inactivity, not total time", async () => {
  const { streamTurn } = await import("../../desktop/codex-stream.ts");
  let listener: any;
  const server: any = {
    ready: Promise.resolve(), activeThreads: 1, close() {},
    subscribe(_id: string, l: any) { listener = l; return () => {}; },
    async request(method: string) { return method === "turn/start" ? { turn: { id: "t" } } : {}; },
  };
  let text = "";
  const turn = streamTurn(server, { threadId: "th" }, "hi", undefined, [], (t) => { text += t; }, () => false, {}, 80);
  // Output keeps arriving for well past the 80 ms limit, so the turn must not time out.
  for (let i = 0; i < 6; i++) { await new Promise((r) => setTimeout(r, 40)); listener.onMessage("item/agentMessage/delta", { itemId: "a", delta: "x" }); }
  listener.onMessage("turn/completed", { turn: { status: "completed" } });
  await turn;
  assert.equal(text, "xxxxxx");
  // With nothing arriving, the same limit ends the turn.
  await assert.rejects(streamTurn(server, { threadId: "th" }, "hi", undefined, [], () => {}, () => false, {}, 50), /timed out/);
});

test("interim commentary becomes status, and separate answer messages never run together", async () => {
  const { streamTurn } = await import("../../desktop/codex-stream.ts");
  let listener: any;
  const server: any = {
    ready: Promise.resolve(), activeThreads: 1, close() {},
    subscribe(_id: string, l: any) { listener = l; return () => {}; },
    async request(method: string) { return method === "turn/start" ? { turn: { id: "t" } } : {}; },
  };
  let text = "";const statuses: string[] = [];
  const turn = streamTurn(server, { threadId: "th" }, "hi", undefined, [], (t) => { text += t; }, () => false, {}, 1000, (s) => statuses.push(s));
  await new Promise((r) => setTimeout(r, 0));
  listener.onMessage("item/started", { item: { id: "c", type: "agentMessage", phase: "commentary", text: "" } });
  listener.onMessage("item/agentMessage/delta", { itemId: "c", delta: "I'll check the latest figures." });
  listener.onMessage("item/completed", { item: { id: "c", type: "agentMessage", phase: "commentary", text: "I'll check the latest figures." } });
  listener.onMessage("item/started", { item: { id: "f", type: "agentMessage", phase: "final_answer", text: "" } });
  listener.onMessage("item/agentMessage/delta", { itemId: "f", delta: '{"kinetra":{"action":"recipes"}}' });
  listener.onMessage("item/completed", { item: { id: "f", type: "agentMessage", phase: "final_answer", text: '{"kinetra":{"action":"recipes"}}' } });
  listener.onMessage("turn/completed", { turn: { status: "completed" } });
  await turn;
  assert.equal(text, '{"kinetra":{"action":"recipes"}}');
  assert.ok(statuses.includes("I'll check the latest figures…"));
  // Older models give no phase: two messages still read as two paragraphs.
  text = "";
  const legacy = streamTurn(server, { threadId: "th" }, "hi", undefined, [], (t) => { text += t; }, () => false, {}, 1000);
  await new Promise((r) => setTimeout(r, 0));
  listener.onMessage("item/agentMessage/delta", { itemId: "a", delta: "First." });
  listener.onMessage("item/agentMessage/delta", { itemId: "b", delta: "Second." });
  listener.onMessage("turn/completed", { turn: { status: "completed" } });
  await legacy;
  assert.equal(text, "First.\n\nSecond.");
});

test("the account and its usage are read through the warm connection, with no program started", async () => {
  const codex: any = new Codex("fixture", "fixture", "fixture");
  let starts = 0;
  codex.start = async () => { starts++; throw Error("no program should start"); };
  const asked: string[] = [];
  codex.server = { dead: false, ready: Promise.resolve(), request: async (method: string) => {
    asked.push(method);
    if (method === "account/read") return { account: { type: "chatgpt", email: "a@example.com", planType: "plus" } };
    if (method === "account/rateLimits/read") return { rateLimits: { primary: { usedPercent: 12 } } };
    throw Error("unexpected");
  } };
  const account = await codex.account(true);
  assert.equal(starts, 0);
  assert.deepEqual(asked, ["account/read", "account/rateLimits/read"]);
  assert.equal(account.connected, true);
  assert.equal(account.email, "a@example.com");
  assert.deepEqual(account.usage, { rateLimits: { primary: { usedPercent: 12 } } });
  // Usage the provider cannot give still shows the account, as the separate check did.
  codex.server.request = async (method: string) => { if (method === "account/read") return { account: { type: "chatgpt", email: "a@example.com" } }; throw Error("nope"); };
  const partial = await codex.account(true);
  assert.equal(partial.connected, true);
  assert.equal(partial.usage, null);
  assert.match(partial.usageError, /unavailable/);
  // No warm connection: a short-lived one is started, as before.
  codex.server = null;
  await assert.rejects(codex.account(true), /no program should start/);
  assert.equal(starts, 1);
});

test("BUG-088: Codex answers from the account's own saved sign-in, whatever the person's own Codex is set to", async () => {
  const cp = process.getBuiltinModule("node:child_process"), module = process.getBuiltinModule("node:module"), real = cp.spawn;
  const home = join(mkdtempSync(join(tmpdir(), "clem-codex-")), "account"), started: { args: string[]; home?: string }[] = [];
  cp.spawn = ((_file: string, args: string[], options: any) => {
    started.push({ args, home: options.env.CODEX_HOME });
    const p = fake();
    p.stdin.on("data", (data: Buffer) => { for (const line of data.toString().split("\n").filter(Boolean)) { const m = JSON.parse(line); if (m.id !== undefined) p.stdout.write(JSON.stringify({ id: m.id, result: { data: [] } }) + "\n"); } });
    if (args.includes("login")) setTimeout(() => { p.stdout.write("Logged in using ChatGPT"); setTimeout(() => p.emit("close", 0), 20); }, 20);
    return p;
  }) as any;
  module.syncBuiltinESMExports();
  const codex: any = new Codex("codex-fixture", home, join(home, "work"));
  try { await codex.connection(); assert.equal(await codex.status(), true); }
  finally { codex.stop(); cp.spawn = real; module.syncBuiltinESMExports(); }
  const server = started.find((s) => s.args.includes("app-server"))!;
  // The subcommand reads its own overrides, not the ones before it.
  const own = server.args.slice(server.args.indexOf("app-server") + 1);
  for (const setting of ['cli_auth_credentials_store="file"', 'forced_login_method="chatgpt"']) assert.equal(own[own.indexOf(setting) - 1], "-c", setting);
  for (const s of started) { assert.equal(s.home, home); assert.ok(s.args.includes('cli_auth_credentials_store="file"')); }
});
