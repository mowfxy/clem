import {test} from 'node:test';
import assert from 'node:assert/strict';
import {claudeSubscriptionStatus,claudeModels} from '../../desktop/claude.ts';
import {ClaudeProvider} from '../../desktop/claude.ts';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('Claude connection accepts only a confirmed subscription login',()=>{
  assert.equal(claudeSubscriptionStatus(JSON.stringify({loggedIn:true,authMethod:'claude.ai',subscriptionType:'max',email:'claude@example.com'}),0).connected,true);
  assert.equal(claudeSubscriptionStatus(JSON.stringify({loggedIn:true,authMethod:'oauth_token',apiProvider:'firstParty'}),0).connected,false);
  assert.equal(claudeSubscriptionStatus(JSON.stringify({loggedIn:true,authMethod:'claude.ai',subscriptionType:'max'}),1).connected,false);
  assert.equal(claudeSubscriptionStatus('{broken',0).connected,false);
  assert.deepEqual(claudeModels.map(model=>model.id),['claude:sonnet','claude:opus','claude:haiku']);
});

test('Claude execution confines tools, streams progress, sends pictures and returns only the confirmed result',async()=>{
  const provider:any=new ClaudeProvider('fixture','C:/fixture');
  provider.status=async()=>({connected:true});
  let args:string[]=[];let input='';
  provider.start=async(given:string[])=>{
    args=given;
    const child:any=new EventEmitter();
    child.stdin=new PassThrough();child.stdout=new PassThrough();child.stderr=new PassThrough();child.kill=()=>{};
    child.stdin.on('data',(part:Buffer)=>input+=part.toString());
    child.stdin.on('finish',()=>queueMicrotask(()=>{
      child.stdout.write(JSON.stringify({type:'system',subtype:'init'})+'\n');
      child.stdout.write(JSON.stringify({type:'stream_event',event:{type:'content_block_start',content_block:{type:'thinking'}}})+'\n');
      child.stdout.write(JSON.stringify({type:'stream_event',event:{type:'content_block_start',content_block:{type:'text'}}})+'\n');
      child.stdout.write(JSON.stringify({type:'result',subtype:'success',result:'Completed step',is_error:false}));
      child.emit('close',0);
    }));
    return child;
  };
  const events:any[]=[];
  await provider.run('one','Full handoff context','claude:sonnet','high',(event:any)=>events.push(event),[{mime:'image/png',data:'iVBORw0KGgo='}]);
  const sent=JSON.parse(input.trim());
  assert.equal(sent.type,'user');
  assert.deepEqual(sent.message.content[0],{type:'text',text:'Full handoff context'});
  assert.deepEqual(sent.message.content[1],{type:'image',source:{type:'base64',media_type:'image/png',data:'iVBORw0KGgo='}});
  const shown=events.filter(event=>event.type!=='stage');
  assert.deepEqual(shown.map(event=>event.type),['status','status','delta','done']);
  assert.deepEqual(shown.slice(0,2).map(event=>event.text),['Thinking it through…','']);
  assert.equal(shown[2].text,'Completed step');
  assert.deepEqual(args.slice(0,5),['-p','--input-format','stream-json','--output-format','stream-json']);
  assert.ok(args.includes('--tools'));
  assert.ok(args.includes('--safe-mode'));
  assert.ok(args.includes('--no-session-persistence'));
  assert.deepEqual(args.slice(-2),['--effort','high']);
});

test('Claude output split inside a multi-byte character is decoded intact',async()=>{
  const provider:any=new ClaudeProvider('fixture','C:/fixture');
  provider.status=async()=>({connected:true});
  provider.start=async()=>{
    const child:any=new EventEmitter();
    child.stdin=new PassThrough();child.stdout=new PassThrough();child.stderr=new PassThrough();child.kill=()=>{};
    child.stdin.on('finish',()=>queueMicrotask(()=>{
      const bytes=Buffer.from(JSON.stringify({type:'result',subtype:'success',result:'Café — مرحبا',is_error:false})+'\n');
      const cut=bytes.indexOf(Buffer.from('é'))+1;
      child.stdout.write(bytes.subarray(0,cut));child.stdout.write(bytes.subarray(cut));
      child.stdout.end();child.stdout.on('end',()=>child.emit('close',0));
    }));
    return child;
  };
  const events:any[]=[];
  await provider.run('one','hi','claude:sonnet',undefined,(event:any)=>events.push(event));
  assert.equal(events.find(event=>event.type==='delta').text,'Café — مرحبا');
});

test('Claude models come from Claude Code itself, so a model added to the plan appears without a Clem update',async()=>{
  const {parseClaudeModels}=await import('../../desktop/claude.ts');
  const parsed=parseClaudeModels([
    {value:'default',displayName:'Default (recommended)',description:'Opus 5.5'},
    {value:'opus',displayName:'Opus',description:'Opus 5.5 · Most capable',supportsEffort:true,supportedEffortLevels:['low','medium','high','xhigh','max']},
    {value:'claude-fable-5-1',displayName:'Fable 5.1',description:'New model',supportedEffortLevels:['low','high']},
    {value:'opus[1m]',displayName:'Opus (1M context)',description:'Long context'},
    {value:'bad name; rm',displayName:'x'},
  ]);
  assert.deepEqual(parsed.map(m=>m.id),['claude:opus','claude:claude-fable-5-1','claude:opus[1m]']);
  assert.equal(parsed[0].name,'Claude Opus 5.5');assert.equal(parsed[0].description,'Most capable');assert.equal(parsed[1].name,'Claude Fable 5.1');assert.equal(parsed[2].name,'Claude Opus (1M context)');assert.equal(parsed[0].defaultReasoningEffort,'high');
  assert.deepEqual(parsed[0].reasoningEfforts.map(e=>e.reasoningEffort),['low','medium','high','xhigh','max']);
  assert.equal(parsed[2].context,1_000_000);

  const provider:any=new ClaudeProvider('fixture','C:/fixture');
  let request:any=null;
  provider.start=async()=>{
    const child:any=new EventEmitter();
    child.stdin=new PassThrough();child.stdout=new PassThrough();child.stderr=new PassThrough();child.kill=()=>{};
    child.stdin.on('data',(part:Buffer)=>{request=JSON.parse(part.toString());queueMicrotask(()=>child.stdout.write(JSON.stringify({type:'control_response',response:{subtype:'success',request_id:request.request_id,response:{models:[{value:'claude-fable-5-1',displayName:'Fable 5.1',description:'New'}]}}})+'\n'));});
    return child;
  };
  assert.deepEqual((await provider.models()).map((m:any)=>m.id),['claude:claude-fable-5-1']);
  assert.equal(request.request.subtype,'initialize');
  // A model the plan no longer lists is refused before anything starts.
  provider.status=async()=>({connected:true});
  await assert.rejects(provider.run('x','hi','claude:opus',undefined,()=>{}),/no longer available/);
});

test('a tool loop continues one Claude Code session: the first step names it, later steps resume it, a lost session is reported',async()=>{
  const {SessionLost}=await import('../../desktop/kinetra-turn.ts');
  const provider:any=new ClaudeProvider('fixture','C:/fixture');
  provider.status=async()=>({connected:true});
  let args:string[]=[];let failure='';
  provider.start=async(given:string[])=>{
    args=given;
    const child:any=new EventEmitter();
    child.stdin=new PassThrough();child.stdout=new PassThrough();child.stderr=new PassThrough();child.kill=()=>{};
    child.stdin.on('finish',()=>queueMicrotask(()=>{
      child.stdout.write(JSON.stringify(failure?{type:'result',subtype:'error_during_execution',is_error:true,result:failure}:{type:'result',subtype:'success',result:'ok',is_error:false}));
      child.emit('close',failure?1:0);
    }));
    return child;
  };
  const id='0b8f6a54-3d0e-4a39-9a0d-6d3a4b1d9c11';
  await provider.run('a','first','claude:sonnet',undefined,()=>{},[],{id,resume:false});
  assert.deepEqual(args.slice(args.indexOf('--session-id'),args.indexOf('--session-id')+2),['--session-id',id]);
  assert.ok(!args.includes('--no-session-persistence'));
  await provider.run('a','more','claude:sonnet',undefined,()=>{},[],{id,resume:true});
  assert.deepEqual(args.slice(args.indexOf('--resume'),args.indexOf('--resume')+2),['--resume',id]);
  await provider.run('a','plain','claude:sonnet',undefined,()=>{});
  assert.ok(args.includes('--no-session-persistence')&&!args.includes('--resume'));
  failure='No conversation found with session ID: '+id;
  await assert.rejects(provider.run('a','more','claude:sonnet',undefined,()=>{},[],{id,resume:true}),SessionLost);
  // The same failure on a first step is an ordinary error, not a lost session.
  await assert.rejects(provider.run('a','first','claude:sonnet',undefined,()=>{},[],{id,resume:false}),e=>!(e instanceof SessionLost));
});

test('Claude’s reply streams as partial events while it is written; text inside a tool never does',async()=>{
  const provider:any=new ClaudeProvider('fixture','C:/fixture');
  provider.status=async()=>({connected:true});
  provider.start=async()=>{
    const child:any=new EventEmitter();
    child.stdin=new PassThrough();child.stdout=new PassThrough();child.stderr=new PassThrough();child.kill=()=>{};
    const event=(e:any,parent:string|null=null)=>JSON.stringify({type:'stream_event',event:e,parent_tool_use_id:parent})+'\n';
    const text=(t:string,parent:string|null=null)=>event({type:'content_block_delta',index:0,delta:{type:'text_delta',text:t}},parent);
    child.stdin.on('finish',()=>queueMicrotask(()=>{
      child.stdout.write(event({type:'message_start',message:{}})+text('Let me ')+text('search.')+event({type:'message_start',message:{}},'toolu_1')+text('inside the search','toolu_1'));
      child.stdout.write(event({type:'message_start',message:{}})+text('Two ')+text('videos.'));
      child.stdout.write(JSON.stringify({type:'result',subtype:'success',result:'Two videos.',is_error:false})+'\n');
      child.emit('close',0);
    }));
    return child;
  };
  const events:any[]=[];
  await provider.run('one','find videos','claude:sonnet',undefined,(event:any)=>events.push(event));
  assert.deepEqual(events.filter(e=>e.type==='partial').map(e=>[e.text,e.fresh]),[['Let me ',true],['search.',false],['Two ',true],['videos.',false]]);
  assert.deepEqual(events.filter(e=>e.type==='delta').map(e=>e.text),['Two videos.']);
});

test('the steps of a tool loop reuse the sign-in check; a sign-in failure makes the next step check again',async()=>{
  const provider:any=new ClaudeProvider('fixture','C:/fixture');
  let checks=0,reply:any={type:'result',subtype:'success',result:'ok',is_error:false};
  provider.start=async(args:string[])=>{
    const child:any=new EventEmitter();
    child.stdin=new PassThrough();child.stdout=new PassThrough();child.stderr=new PassThrough();child.kill=()=>{};
    if(args[0]==='auth'){checks++;setTimeout(()=>{child.stdout.write(JSON.stringify({loggedIn:true,authMethod:'claude.ai',subscriptionType:'max'}));child.emit('close',0);});return child;}
    child.stdin.on('finish',()=>queueMicrotask(()=>{child.stdout.write(JSON.stringify(reply)+'\n');child.emit('close',reply.is_error?1:0);}));
    return child;
  };
  for(let step=0;step<3;step++)await provider.run('one','step','claude:sonnet',undefined,()=>{});
  assert.equal(checks,1);
  reply={type:'result',subtype:'error_during_execution',result:'Not logged in · Please run /login',is_error:true};
  await assert.rejects(()=>provider.run('one','step','claude:sonnet',undefined,()=>{}),/Sign in to Claude again/);
  reply={type:'result',subtype:'success',result:'ok',is_error:false};
  await provider.run('one','step','claude:sonnet',undefined,()=>{});
  assert.equal(checks,2);
  reply={type:'result',subtype:'error_during_execution',result:'Request failed with status 401',is_error:true};
  await assert.rejects(()=>provider.run('one','step','claude:sonnet',undefined,()=>{}));
  reply={type:'result',subtype:'success',result:'ok',is_error:false};
  await provider.run('one','step','claude:sonnet',undefined,()=>{});
  assert.equal(checks,3);
  // Nothing but the number, in the result or on stderr.
  reply={type:'result',subtype:'error_during_execution',result:'401',is_error:true};
  await assert.rejects(()=>provider.run('one','step','claude:sonnet',undefined,()=>{}),/Sign in to Claude again/);
  reply={type:'result',subtype:'success',result:'ok',is_error:false};
  await provider.run('one','step','claude:sonnet',undefined,()=>{});
  assert.equal(checks,4);
  // A number that only contains it says nothing about the sign-in.
  reply={type:'result',subtype:'error_during_execution',result:'Stopped after 14012 tokens',is_error:true};
  await assert.rejects(()=>provider.run('one','step','claude:sonnet',undefined,()=>{}));
  reply={type:'result',subtype:'success',result:'ok',is_error:false};
  await provider.run('one','step','claude:sonnet',undefined,()=>{});
  assert.equal(checks,4);
});

test('an older Claude sign-in check does not hold up an answer (it is renewed afterwards); a day-old one is checked first',async()=>{
  const provider:any=new ClaudeProvider('fixture','C:/fixture');
  const order:string[]=[];
  let signedIn=true;
  provider.readStatus=async()=>{order.push('check');await new Promise(r=>setTimeout(r,30));const value={installed:true,connected:signedIn};provider.statusCache={at:Date.now(),value};return value;};
  provider.start=async()=>{
    order.push('answer');
    const child:any=new EventEmitter();
    child.stdin=new PassThrough();child.stdout=new PassThrough();child.stderr=new PassThrough();child.kill=()=>{};
    child.stdin.on('finish',()=>queueMicrotask(()=>{child.stdout.write(JSON.stringify({type:'result',subtype:'success',result:'ok',is_error:false})+'\n');child.emit('close',0);}));
    return child;
  };
  const answer=()=>provider.run('r','hi','claude:sonnet',undefined,()=>{});
  // Never checked: the answer waits for the check.
  await answer();
  assert.deepEqual(order,['check','answer']);
  // An hour old: the answer starts at once, and the check is renewed once it is done.
  order.length=0;provider.statusCache.at-=60*60_000;
  await answer();
  assert.deepEqual(order,['answer','check']);
  await provider.statusRequest;
  // Recent: no check at all.
  order.length=0;
  await answer();
  assert.deepEqual(order,['answer']);
  // A day old: checked again before anything starts, and a lapsed sign-in is refused.
  order.length=0;signedIn=false;provider.statusCache.at-=25*60*60_000;
  await assert.rejects(answer(),/Sign in/);
  assert.deepEqual(order,['check']);
});

test('Claude model names carry their version, read from what Claude Code reports',async()=>{
  const {parseClaudeModels}=await import('../../desktop/claude.ts');
  const parsed=parseClaudeModels([
    {value:'default',resolvedModel:'claude-opus-5-5',displayName:'Default (recommended)',description:'Use the default model (currently Opus 5.5)'},
    {value:'opus',resolvedModel:'claude-opus-5-5',displayName:'Opus',description:'Opus 5.5 · Best for everyday, complex tasks · $4/$20 per Mtok'},
    {value:'claude-fable-5-1[1m]',resolvedModel:'claude-fable-5-1',displayName:'Fable',description:'Fable 5.1 · Most capable for your hardest and longest-running tasks'},
    {value:'sonnet',resolvedModel:'claude-sonnet-5-5',displayName:'Sonnet',description:'Efficient for routine tasks'},
    {value:'haiku',resolvedModel:'claude-haiku-4-5-20251001',displayName:'Haiku',description:'Haiku 4.5 · Fastest for quick answers'},
    {value:'opus[1m]',resolvedModel:'claude-opus-5-5',displayName:'Opus (1M context)',description:'Opus 5.5 for long sessions'},
  ]);
  assert.deepEqual(parsed.map(m=>m.name),['Claude Opus 5.5','Claude Fable 5.1','Claude Sonnet 5.5','Claude Haiku 4.5','Claude Opus 5.5 (1M context)']);
  assert.equal(parsed[0].description,'Best for everyday, complex tasks · $4/$20 per Mtok');
  assert.equal(parsed[1].context,1_000_000);
});

/** A Claude Code that is still working: it says nothing and ends only when it is told to. */
function working(){
  const child:any=new EventEmitter();
  child.stdin=new PassThrough();child.stdout=new PassThrough();child.stderr=new PassThrough();child.killed=false;
  child.kill=()=>{if(child.killed)return;child.killed=true;setImmediate(()=>child.emit('close',null));};
  return child;
}
const settled=()=>new Promise(r=>setTimeout(r,20));

test('how much of the plan is used stays shown when an answer’s event does not say it',async()=>{
  const provider:any=new ClaudeProvider('fixture',await mkdtemp(join(tmpdir(),'clem-claude-')));
  provider.status=async()=>({connected:true});
  const resetsAt=Math.round(Date.now()/1000)+3600;
  let events:any[]=[];
  provider.start=async()=>{
    const child=working();
    child.stdin.on('finish',()=>queueMicrotask(()=>{
      for(const info of events)child.stdout.write(JSON.stringify({type:'rate_limit_event',rate_limit_info:info})+'\n');
      child.stdout.write(JSON.stringify({type:'result',subtype:'success',result:'ok',is_error:false})+'\n');child.emit('close',0);
    }));
    return child;
  };
  const answer=async(...said:any[])=>{events=said;await provider.run('one','hi','claude:sonnet',undefined,()=>{});const {primary,secondary}=provider.usage().usage.rateLimits;return [primary?.usedPercent,secondary?.usedPercent];};
  const five={rateLimitType:'five_hour',status:'allowed',resetsAt},week={rateLimitType:'seven_day',status:'allowed',resetsAt:resetsAt+86400};
  assert.deepEqual(await answer({...five,utilization:.4},{...week,utilization:.7}),[40,70]);
  // The usual event: the window and when it resets, not how much is used. An answer with no event at all changes nothing either.
  assert.deepEqual(await answer(five,{rateLimitType:'seven_day',status:'allowed'}),[40,70]);
  assert.deepEqual(await answer(),[40,70]);
  // A new window starts unknown: the old one's share is not carried into it.
  assert.deepEqual(await answer({...five,resetsAt:resetsAt+18000}),[null,70]);
});

test('the plan’s windows come only from Claude Code’s own events, are kept across a restart, and its sign-in is never opened',async()=>{
  const root=await mkdtemp(join(tmpdir(),'clem-claude-'));
  const resetsAt=Math.round(Date.now()/1000)+3600;
  // A sign-in that would work: Clem must neither read it nor send it anywhere.
  await writeFile(join(root,'.credentials.json'),JSON.stringify({claudeAiOauth:{accessToken:'fixture-token',expiresAt:Date.now()+3600_000}}));
  const asked:string[]=[],real=globalThis.fetch;
  globalThis.fetch=(async(url:any)=>{asked.push(String(url));return new Response('{"five_hour":{"utilization":99}}');}) as typeof fetch;
  try{
    const provider:any=new ClaudeProvider('fixture',root);
    provider.status=async()=>({connected:true});
    provider.start=async()=>{
      const child=working();
      child.stdin.on('finish',()=>queueMicrotask(()=>{
        child.stdout.write(JSON.stringify({type:'rate_limit_event',rate_limit_info:{rateLimitType:'five_hour',status:'allowed_warning',utilization:.8,resetsAt}})+'\n');
        child.stdout.write(JSON.stringify({type:'result',subtype:'success',result:'ok',is_error:false})+'\n');child.emit('close',0);
      }));
      return child;
    };
    assert.deepEqual(await provider.readUsage(),{},'nothing is shown before Claude Code has said anything');
    await provider.run('one','hi','claude:sonnet',undefined,()=>{});
    assert.equal((await provider.readUsage()).usage.rateLimits.primary.usedPercent,80);
    await provider.limitsSaving;
    const later:any=new ClaudeProvider('fixture',root),shown=await later.readUsage();
    assert.equal(shown.usage.rateLimits.primary.usedPercent,80);
    assert.equal(shown.checkedAt,provider.usage().checkedAt,'it says when it was reported, not when Clem started');
    assert.deepEqual(asked,[]);
    assert.doesNotMatch(await readFile(new URL('../../desktop/claude.ts',import.meta.url),'utf8'),/\.credentials\.json|api\.anthropic\.com/);
  }finally{globalThis.fetch=real;}
});

test('Stop ends the one side process it names, and quitting ends every live one',async()=>{
  const provider:any=new ClaudeProvider('fixture','C:/fixture');
  provider.status=async()=>({connected:true});provider.readUsage=async()=>({});
  const started:any[]=[];
  provider.start=async()=>{const child=working();started.push(child);return child;};
  const session='0b8f6a54-3d0e-4a39-9a0d-6d3a4b1d9c11';
  const ended:string[]=[];
  const job=(name:string,work:Promise<unknown>)=>work.then(()=>ended.push(name+' finished'),()=>ended.push(name));
  // A chat's session being compacted before its answer, a memory note (a side job), and an answer.
  const jobs:Promise<unknown>[]=[];
  try{
  for(const begin of [()=>job('compact',provider.compact(session,'claude:sonnet',undefined,'chat-a')),()=>job('note',provider.run('note','x','claude:haiku',undefined,()=>{},[],undefined,undefined,{bare:true})),()=>job('answer',provider.run('chat-b','x','claude:sonnet',undefined,()=>{}))]){
    const before=started.length;jobs.push(begin());for(let i=0;i<100&&started.length===before;i++)await settled();
  }
  assert.equal(started.length,3);assert.equal(provider.busy,true);
  provider.cancel('chat-a');
  await settled();
  assert.deepEqual(started.map(c=>c.killed),[true,false,false]);assert.deepEqual(ended,['compact']);
  provider.cancel('note');
  await settled();
  assert.deepEqual(started.map(c=>c.killed),[true,true,false]);
  jobs.push(job('compact again',provider.compact(session,'claude:sonnet',undefined,'chat-c')));
  await settled();
  provider.stop();
  await settled();
  assert.deepEqual(started.map(c=>c.killed),[true,true,true,true]);
  await Promise.all(jobs);
  assert.deepEqual(ended.sort(),['answer','compact','compact again','note']);
  assert.equal(provider.busy,false);
  }finally{for(const child of started)child.kill();}
});
