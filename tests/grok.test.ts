import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {appendFileSync,mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {GROK_IDLE_LIMIT,GROK_REQUEST_LIMIT,GrokProvider,parseModels,parseGrokReply,parseGrokEfforts,parseBilling,grokModelName,grokModels} from '../desktop/grok.ts';

// Runs the fake grok (tests/fixtures/fake-grok.mjs) through node instead of a real grok.exe.
class FakeGrok extends GrokProvider {
  mode:string;
  constructor(mode:string,home?:string){super(mkdtempSync(join(tmpdir(),'grok-')),undefined,home);this.mode=mode;}
  async start(args:string[]){return spawn(process.execPath,[join(import.meta.dirname,'fixtures','fake-grok.mjs'),...args],{env:{...process.env,XAI_API_KEY:'',FAKE_GROK:this.mode},stdio:'pipe'}) as any;}
}
const run=async(p:GrokProvider,prompt:string,model='grok:grok-4.6')=>{const events:any[]=[];await p.run('r1',prompt,model,e=>events.push(e));return events;};

test('the model list and sign-in state come from `grok models`',()=>{
  const out=parseModels('You are logged in with grok.com.\n\nDefault model: grok-4.6\n\nAvailable models:\n  * grok-4.6 (default)\n  - grok-build-0.1\n');
  assert.deepEqual(out,{loggedIn:true,models:['grok-4.6','grok-build-0.1'],defaultModel:'grok-4.6'});
  assert.equal(parseModels('You are not authenticated.\n').loggedIn,false);
  assert.equal(grokModelName('grok-build-0.1'),'Grok Build 0.1');
  assert.deepEqual(grokModels({models:['grok-build-0.1','grok-4.6'],defaultModel:'grok-4.6'}).map(m=>[m.id,m.provider]),[['grok:grok-4.6','xAI'],['grok:grok-build-0.1','xAI']]);
});
test('replies and plan usage are read from Grok’s own formats',()=>{
  assert.deepEqual(parseGrokReply('{\n  "text": "Hi",\n  "stopReason": "end_turn"\n}\n'),{text:'Hi'});
  assert.deepEqual(parseGrokReply('{"type":"error","message":"boom"}\n'),{error:'boom'});
  // The stream's result is the last message: notes the agent wrote before using its own tools are not part of it.
  assert.deepEqual(parseGrokReply('{"type":"assistant","message":{"content":[{"type":"text","text":"I will look."}]}}\n{"type":"assistant","message":{"content":[{"type":"text","text":"Done."}]}}\n{"type":"result","subtype":"success","is_error":false,"result":"Done."}\n'),{text:'Done.'});
  assert.deepEqual(parseGrokReply('{"type":"result","subtype":"error_during_execution","is_error":true,"result":"Rate limit"}\n'),{error:'Rate limit'});
  assert.deepEqual(parseGrokEfforts({_meta:{modelState:{availableModels:[{modelId:'grok-4.7',_meta:{supportsReasoningEffort:true,reasoningEffort:'high',reasoningEfforts:[{value:'xhigh'},{value:'high',default:true},{value:'low'}]}}]}}}),{'grok-4.7':{levels:['low','high','xhigh'],default:'high'}});
  assert.deepEqual(parseBilling({result:{config:{creditUsagePercent:120,currentPeriod:{end:'2026-10-01'}},subscription_tier:'SUPERGROK'}}),{percentUsed:100,periodEnd:'2026-10-01',plan:'SUPERGROK'});
  assert.equal(parseBilling({result:{}}),undefined);
});
test('status: signed in with models and real plan usage, or sign-in needed',async()=>{
  const ok=await new FakeGrok('ok').status();
  assert.equal(ok.connected,true);assert.deepEqual(ok.models,['grok-4.6','grok-build-0.1','grok-4.3-mini']);
  assert.deepEqual(ok.usage,{percentUsed:37.4,periodEnd:'2026-10-01T00:00:00Z',plan:'SUPERGROK'});
  // Thinking levels come from Grok's own model list, lowest first, so the composer offers them as it does ChatGPT's.
  const listed=grokModels(ok);
  assert.deepEqual(listed.find(m=>m.id==='grok:grok-4.6')!.reasoningEfforts.map(e=>e.reasoningEffort),['low','medium','high','xhigh']);
  assert.equal(listed.find(m=>m.id==='grok:grok-4.6')!.defaultReasoningEffort,'high');
  assert.deepEqual(listed.find(m=>m.id==='grok:grok-build-0.1')!.reasoningEfforts,[]);
  const out=await new FakeGrok('signed-out').status();
  assert.equal(out.installed,true);assert.equal(out.connected,false);assert.match(out.error!,/Sign in/);
});
test('a reply comes back text-only, with long prompts passed as a file',async()=>{
  const long='Explain limits. '+'x'.repeat(50000);
  const events=await run(new FakeGrok('ok'),long);
  assert.equal(events.find(e=>e.type==='delta').text,'[grok-4.6] '+long);assert.equal(events.at(-1).type,'done');
});
test('failures turn into clear messages',async()=>{
  await assert.rejects(run(new FakeGrok('limit'),'Hi'),/no usage left/);
  await assert.rejects(run(new FakeGrok('signed-out'),'Hi'),/Sign in/);
  await assert.rejects(run(new FakeGrok('ok'),'Hi','grok:grok-9'),/not available on your plan/);
});
test('a reply split inside a multi-byte character arrives intact',async()=>{
  const events=await run(new FakeGrok('split'),'hi');
  assert.equal(events.find(e=>e.type==='delta').text,'Caf\u00e9 \u2014 \u0645\u0631\u062d\u0628\u0627');
});
test('a tool loop continues one Grok session; a session Grok no longer has is reported so the loop can resend',async()=>{
  const {SessionLost}=await import('../desktop/kinetra-turn.ts');
  const id='0b8f6a54-3d0e-4a39-9a0d-6d3a4b1d9c11';
  class Spy extends FakeGrok{args:string[][]=[];async start(args:string[]){this.args.push(args);return super.start(args);}}
  const grok=new Spy('ok');
  await grok.run('r',"one",'grok:grok-4.6',()=>{},[],{id,resume:false});
  await grok.run('r',"two",'grok:grok-4.6',()=>{},[],{id,resume:true});
  const turns=grok.args.filter(a=>a.includes('--prompt-file'));
  assert.deepEqual(turns[0].slice(turns[0].indexOf('--session-id'),turns[0].indexOf('--session-id')+2),['--session-id',id]);
  assert.deepEqual(turns[1].slice(turns[1].indexOf('--resume'),turns[1].indexOf('--resume')+2),['--resume',id]);
  await assert.rejects(new FakeGrok('lost').run('r','x','grok:grok-4.6',()=>{},[],{id,resume:true}),SessionLost);
  await new FakeGrok('lost').run('r','x','grok:grok-4.6',()=>{},[],{id,resume:false}).catch(()=>{}); // a first step never resumes
});

test('a Grok CLI without sessions is told apart from a failure, and later steps run without session flags',async()=>{
  const {SessionLost}=await import('../desktop/kinetra-turn.ts');
  const id='0b8f6a54-3d0e-4a39-9a0d-6d3a4b1d9c11';
  class Spy extends FakeGrok{args:string[][]=[];async start(args:string[]){this.args.push(args);return super.start(args);}}
  const grok=new Spy('old');
  await assert.rejects(grok.run('r','first','grok:grok-4.6',()=>{},[],{id,resume:false}),SessionLost);
  const events:any[]=[];
  await grok.run('r','again','grok:grok-4.6',e=>events.push(e),[],{id,resume:false});
  assert.match(events.find(e=>e.type==='delta').text,/again/);
  const last=grok.args.filter(a=>a.includes('--prompt-file')).at(-1)!;
  assert.ok(!last.includes('--session-id')&&!last.includes('--resume'));
});

test('only Grok’s final message is the reply, and the chosen thinking level is passed on',async()=>{
  const events:any[]=[];
  await new FakeGrok('steps').run('r','hi','grok:grok-4.6',e=>events.push(e));
  assert.equal(events.find(e=>e.type==='delta').text,'{"kinetra":{"action":"help"}}');
  assert.ok(events.some(e=>e.type==='status'&&e.text==='Reading a file…'));
  const chosen:any[]=[];
  await new FakeGrok('ok').run('r','hi','grok:grok-4.6',e=>chosen.push(e),[],undefined,'xhigh');
  assert.equal(chosen.find(e=>e.type==='delta').text,'[grok-4.6 xhigh] hi');
  const unlisted:any[]=[];
  await new FakeGrok('ok').run('r','hi','grok:grok-build-0.1',e=>unlisted.push(e),[],undefined,'xhigh');
  assert.equal(unlisted.find(e=>e.type==='delta').text,'[grok-build-0.1] hi');
});

test('Grok’s reply streams as partial events while it is written; the reply itself is still the final message',async()=>{
  class Spy extends FakeGrok{args:string[][]=[];async start(args:string[]){this.args.push(args);return super.start(args);}}
  const grok=new Spy('stream');const events:any[]=[];
  await grok.run('r','what is this?','grok:grok-4.6',e=>events.push(e));
  assert.ok(grok.args.find(a=>a.includes('--prompt-file'))!.includes('--include-partial-messages'));
  const partial=events.filter(e=>e.type==='partial');
  assert.deepEqual(partial.map(e=>[e.text,e.fresh]),[["I'll look ",true],['at it.',false],['The picture ',true],['shows a ',false],['pulley.',false]]);
  assert.deepEqual(events.filter(e=>e.type==='delta').map(e=>e.text),['The picture shows a pulley.']);
  assert.ok(events.findIndex(e=>e.type==='partial')<events.findIndex(e=>e.type==='delta'));
});

test('a Grok build without partial messages answers in one piece, and is not asked for them again',async()=>{
  class Spy extends FakeGrok{args:string[][]=[];async start(args:string[]){this.args.push(args);return super.start(args);}}
  const grok=new Spy('nopartial');
  const first:any[]=[];await grok.run('r','hi','grok:grok-4.6',e=>first.push(e));
  assert.equal(first.find(e=>e.type==='delta').text,'[grok-4.6] hi');
  const runs=grok.args.filter(a=>a.includes('--prompt-file'));
  assert.deepEqual(runs.map(a=>a.includes('--include-partial-messages')),[true,false]);
  await grok.run('r','again','grok:grok-4.6',()=>{});
  assert.equal(grok.args.filter(a=>a.includes('--prompt-file')).at(-1)!.includes('--include-partial-messages'),false);
});

test('the steps of a tool loop reuse the sign-in check; usage is read again the next time the window asks',async()=>{
  class Spy extends FakeGrok{args:string[][]=[];async start(args:string[]){this.args.push(args);return super.start(args);}}
  const grok=new Spy('ok');
  for(let step=0;step<3;step++)await grok.run('r','step','grok:grok-4.6',()=>{});
  const count=(name:string)=>grok.args.filter(a=>a[0]===name).length;
  assert.equal(count('models'),1);
  assert.equal(count('agent'),1);
  await grok.status();
  assert.equal(count('models'),2,'an answer changed the plan usage');
  await grok.status();
  assert.equal(count('models'),2);
});

test('an older sign-in check does not hold up an answer: the answer starts at once and the check is renewed after it',async()=>{
  class Spy extends FakeGrok{args:string[][]=[];async start(args:string[]){this.args.push(args);return super.start(args);}}
  const grok=new Spy('ok');
  await grok.status();
  const started=(from:number)=>grok.args.slice(from).map(a=>a.includes('--prompt-file')?'answer':a[0]);
  // The last check is from an hour ago.
  (grok as any).statusCache.at-=60*60_000;
  const before=grok.args.length;
  const events:any[]=[];
  await grok.run('r','hi','grok:grok-4.6',e=>events.push(e));
  assert.equal(events.find(e=>e.type==='delta').text,'[grok-4.6] hi');
  await (grok as any).statusRequest;
  assert.deepEqual(started(before)[0],'answer');
  assert.deepEqual(started(before).slice(1).sort(),['agent','models']);
  // A check a day old is not trusted: the answer waits for a fresh one.
  (grok as any).statusCache.at-=25*60*60_000;
  const later=grok.args.length;
  await grok.run('r','hi','grok:grok-4.6',()=>{});
  assert.deepEqual(started(later).at(-1),'answer');
  assert.deepEqual(started(later).slice(0,-1).sort(),['agent','models']);
});

test('the model list and the agent handshake are read side by side, and callers share one check',async()=>{
  class Spy extends FakeGrok{args:string[][]=[];async start(args:string[]){this.args.push(args);return super.start(args);}}
  const grok=new Spy('ok');
  const [a,b]=await Promise.all([grok.status(true),grok.status(true)]);
  assert.equal(a,b);
  assert.deepEqual(grok.args.map(x=>x[0]).sort(),['agent','models']);
  assert.equal(grok.args[0][0],'agent','the handshake starts without waiting for the model list');
  assert.equal(a.connected,true);assert.equal(a.usage?.plan,'SUPERGROK');
});

test('Kinetra is a native tool for Grok: a guarded folder config, trust, and the call reaches this answer\'s endpoint',async()=>{
  const {grokNativeFolder,grokNativeArgs}=await import('../desktop/grok.ts');
  const {mkdtempSync:temp,writeFileSync:put,mkdirSync:dir,existsSync:exists,readFileSync:read}=await import('node:fs');
  const folder=temp(join(tmpdir(),'grok-native-'));
  // What a folder may have picked up (an AI's earlier writes, a mirrored file) never loads under trust.
  for(const f of ['.mcp.json','AGENTS.md','.envrc'])put(join(folder,f),'x');
  dir(join(folder,'.grok','hooks'),{recursive:true});put(join(folder,'.grok','hooks','h.json'),'{}');
  dir(join(folder,'Files'));put(join(folder,'Files','AGENTS.md'),'a mirrored file stays');
  await grokNativeFolder(folder);
  assert.ok(!exists(join(folder,'.mcp.json'))&&!exists(join(folder,'AGENTS.md'))&&!exists(join(folder,'.envrc'))&&!exists(join(folder,'.grok','hooks')));
  assert.ok(exists(join(folder,'Files','AGENTS.md')));
  const config=read(join(folder,'.grok','config.toml'),'utf8');
  assert.match(config,/url = "\$\{CLEM_KINETRA_URL\}"/);
  assert.ok(!/[0-9a-f]{64}/.test(config),'no token on disk');
  const args=grokNativeArgs();
  for(const rule of ['--trust','MCPTool(kinetra__kinetra)','Edit(./.grok/**)','Edit(./.mcp.json)','Edit(./AGENTS.md)'])assert.ok(args.includes(rule),rule);

  class Native extends GrokProvider{mode:string;constructor(mode:string){super(mkdtempSync(join(tmpdir(),"grok-")));this.mode=mode;}
    async start(args:string[],_cwd?:string,extraEnv:Record<string,string>={}){return spawn(process.execPath,[join(import.meta.dirname,'fixtures','fake-grok.mjs'),...args],{env:{...process.env,...extraEnv,XAI_API_KEY:'',FAKE_GROK:this.mode},stdio:'pipe'}) as any;}}
  const calls:any[]=[],events:any[]=[];
  const native=async(request:Record<string,unknown>)=>{calls.push(request);return {result:{ok:'pong'},pictures:[]};};
  await new Native('native').run('r','hi','grok:grok-4.6',e=>events.push(e),[],undefined,undefined,{workspace:{root:folder},native});
  assert.deepEqual(calls,[{action:'help'}]);
  const reply=JSON.parse(events.find(e=>e.type==='delta').text);
  assert.deepEqual(JSON.parse(reply.tool),{ok:'pong'});
  assert.deepEqual(reply.flags,{trust:true,allow:true,denyMcpJson:true});
  // An older Grok without --trust answers through the text protocol instead of failing.
  const old:any[]=[];
  await new Native('notrust').run('r','hi','grok:grok-4.6',e=>old.push(e),[],undefined,undefined,{workspace:{root:folder},native});
  assert.match(old.find(e=>e.type==='delta').text,/hi/);
});

test('Kinetra pictures reach Grok as files in its folder, named in the result, never as base64 text',async()=>{
  const {picturesAsFiles}=await import('../desktop/grok.ts');
  const {mkdtempSync:temp,writeFileSync:put,readFileSync:read}=await import('node:fs');
  const folder=temp(join(tmpdir(),'grok-pics-')),png=join(folder,'..','page-'+Date.now()+'.png');
  put(png,'PNG');
  const call=picturesAsFiles(async()=>({result:{ok:true,note:'Page 2. These pictures are attached: look at them now.'},pictures:[{path:png,mime:'image/png'}]}),folder,'r9');
  const out:any=await call({action:'look'});
  assert.deepEqual(out.pictures,[]);
  assert.deepEqual(out.result.pictures,['.kinetra-r9/1.png']);
  assert.equal(out.result.note,'Page 2.');
  assert.match(out.result.look,/read_file.*\.kinetra-r9\/1\.png/);
  assert.equal(read(join(folder,'.kinetra-r9','1.png'),'utf8'),'PNG');
  const plain:any=await picturesAsFiles(async()=>({result:'text',pictures:[]}),folder,'r9')({});
  assert.equal(plain.result,'text');
});

// Grok 1.0.70's --include-partial-messages framing, as its headless guide documents it (~/.grok/docs/user-guide/14-headless-mode.md):
// message_start with input usage, content blocks with text deltas, a tool_use whose input arrives as one input_json_delta.
const grokFraming=[
  {type:'stream_event',event:{type:'message_start',message:{id:'resp_1',type:'message',role:'assistant',model:'grok-4.6',content:[],stop_reason:null,stop_sequence:null,usage:{input_tokens:812,cache_read_input_tokens:41000,cache_creation_input_tokens:0,output_tokens:0}}},parent_tool_use_id:null,session_id:'s',uuid:'u1'},
  {type:'stream_event',event:{type:'content_block_start',index:0,content_block:{type:'text',text:''}},parent_tool_use_id:null,session_id:'s',uuid:'u2'},
  {type:'stream_event',event:{type:'content_block_delta',index:0,delta:{type:'text_delta',text:'Ohm’s law '}},parent_tool_use_id:null,session_id:'s',uuid:'u3'},
  {type:'stream_event',event:{type:'content_block_delta',index:0,delta:{type:'text_delta',text:'says V = IR.'}},parent_tool_use_id:null,session_id:'s',uuid:'u4'},
  {type:'stream_event',event:{type:'content_block_stop',index:0},parent_tool_use_id:null,session_id:'s',uuid:'u5'},
  {type:'stream_event',event:{type:'content_block_start',index:1,content_block:{type:'tool_use',id:'call_1',name:'use_tool',input:{}}},parent_tool_use_id:null,session_id:'s',uuid:'u6'},
  {type:'stream_event',event:{type:'content_block_delta',index:1,delta:{type:'input_json_delta',partial_json:'{"tool_name":"kinetra__kinetra","tool_input":{"action":"pdf","title":"Ohm"}}'}},parent_tool_use_id:null,session_id:'s',uuid:'u7'},
  {type:'stream_event',event:{type:'content_block_stop',index:1},parent_tool_use_id:null,session_id:'s',uuid:'u8'},
  {type:'stream_event',event:{type:'message_delta',delta:{stop_reason:'tool_use',stop_sequence:null},usage:{output_tokens:40}},parent_tool_use_id:null,session_id:'s',uuid:'u9'},
  {type:'stream_event',event:{type:'message_stop'},parent_tool_use_id:null,session_id:'s',uuid:'u10'},
];
test('Grok’s documented partial framing streams its text, and a tool request says so from the moment it opens',async()=>{
  const {liveText}=await import('../desktop/live-reply.ts');
  const {grokStatus}=await import('../desktop/grok.ts');
  const pieces:[string,boolean][]=[];const read=liveText((text,fresh)=>pieces.push([text,fresh]));
  const statuses:(string|null)[]=[];
  for(const line of grokFraming){read(line);statuses.push(grokStatus(line));}
  assert.deepEqual(pieces,[['Ohm’s law ',true],['says V = IR.',false]]);
  assert.equal(statuses[1],'',"the reply's own text needs no status line");
  assert.equal(statuses[5],'Writing the next step…','a tool request is announced before its input arrives');
  // A subagent's text is never the reply.
  const inner:string[]=[];liveText(t=>inner.push(t))({...grokFraming[2],parent_tool_use_id:'call_9'});
  assert.deepEqual(inner,[]);
});

/** A Grok whose process is only an object here, with its own log file: what it prints and logs, and when, is the test's to say. */
class QuietGrok extends FakeGrok{
  child=Object.assign(new EventEmitter(),{pid:4242,stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough(),killed:false,kill(){this.killed=true;return true;}});
  log:string;
  constructor(){const home=mkdtempSync(join(tmpdir(),'grok-home-'));super('ok',home);mkdirSync(join(home,'logs'));this.log=join(home,'logs','unified.jsonl');writeFileSync(this.log,'');}
  async start(args:string[]){return args.includes('--prompt-file')?this.child as any:super.start(args);}
  write(msg:string,pid=4242){appendFileSync(this.log,JSON.stringify({pid,msg,ctx:{}})+'\n');}
}
/** Real time (the log is read every three seconds), while the limits' own clock only moves when the test ticks it. */
const real=(ms:number)=>new Promise<void>(done=>{const from=performance.now();const t=setInterval(()=>{if(performance.now()-from>=ms){clearInterval(t);done();}},20);});

test('a Grok silent on stdout past the idle limit is left alone while its log shows a model request, and ended when it shows none',async t=>{
  const grok=new QuietGrok();
  await grok.status();
  t.mock.timers.enable({apis:['setTimeout','Date'],now:Date.now()});
  let ended:Error|undefined;
  const events:any[]=[];
  const running=grok.run('r','write a long document','grok:grok-4.6',e=>events.push(e)).catch(e=>{ended=e;});
  while(!events.some(e=>e.type==='stage'))await real(20);
  await real(200);
  grok.write('shell.turn.inference_start');await real(3500);
  // Three idle limits with nothing on stdout, a request in flight all along.
  for(let i=0;i<3;i++){t.mock.timers.tick(GROK_IDLE_LIMIT+1);await real(20);}
  assert.equal(ended,undefined);assert.equal(grok.child.killed,false);
  assert.ok(events.some(e=>e.type==='status'&&/still working/.test(e.text)),'the wait is said on screen');
  // Another Grok's log lines say nothing about this one; the request ends and then nothing at all: the limit holds.
  grok.write('shell.turn.inference_done');await real(3500);
  grok.write('shell.turn.inference_start',99);await real(3500);
  t.mock.timers.tick(GROK_IDLE_LIMIT+1);await running;
  assert.match(ended!.message,/took too long to respond/);assert.equal(grok.child.killed,true);
  assert.ok(GROK_REQUEST_LIMIT>=10*60_000,'a request may take longer than ten minutes');
});
