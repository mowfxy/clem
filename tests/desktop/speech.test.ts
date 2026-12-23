import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {existsSync} from 'node:fs';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {AddressInfo} from 'node:net';
import {Speech,SPEECH_MODEL} from '../../desktop/speech.ts';
import {requestSchema} from '../../desktop/contracts.ts';

const bytes=Buffer.alloc(300_000,'speech');
const settled=async(s:Speech)=>{for(let i=0;i<400;i++){const now=await s.status();if(now.phase!=='downloading')return now;await new Promise(r=>setTimeout(r,10));}throw Error('still downloading');};
/** A model server that can cut the first answer short, and a stand-in for the worker. */
async function setup(o:{cut?:boolean;sha?:string}={}){
  const folder=await mkdtemp(join(tmpdir(),'clem-speech-')),ranges:(string|undefined)[]=[];let cut=!!o.cut;
  const server=createServer((q,r)=>{
    ranges.push(q.headers.range);const from=Number(q.headers.range?.match(/\d+/)?.[0]||0);
    r.writeHead(from?206:200,{'content-length':bytes.length-from});
    if(cut){cut=false;r.write(bytes.subarray(0,100_000),()=>setTimeout(()=>r.destroy(),50));}else r.end(bytes.subarray(from));
  });
  await new Promise<void>(ok=>server.listen(0,'127.0.0.1',ok));
  const worker=join(folder,'worker.mjs');
  await writeFile(worker,`process.on('message',({id,op,audio})=>{
    if(process.argv[3]==='auto'&&op==='text'&&audio[0]===1)process.exit(5);
    if(op==='text'&&audio[0]===2)return process.send({id,ok:false,error:'bad sound'});
    process.send({id,ok:true,text:op==='text'?process.argv[3]+' '+audio.constructor.name+' '+audio.length:undefined});});`);
  const speech=new Speech({folder,worker,model:{file:'m.gguf',size:bytes.length,sha256:o.sha||createHash('sha256').update(bytes).digest('hex'),url:`http://127.0.0.1:${(server.address() as AddressInfo).port}/m`}});
  return{speech,folder,ranges,end:async()=>{speech.stop();server.closeAllConnections();server.close();await rm(folder,{recursive:true,force:true,maxRetries:10,retryDelay:100});}};
}

test('the speech model downloads once, and a dropped download carries on from where it stopped',async()=>{
  const s=await setup({cut:true});
  try{
    assert.equal((await s.speech.status()).phase,'missing');
    await assert.rejects(s.speech.text(new Float32Array(1)),/not on this PC/);
    assert.equal((await s.speech.download()).phase,'downloading');
    const dropped=await settled(s.speech);
    assert.equal(dropped.phase,'missing');assert.match(dropped.error!,/internet connection/);
    await s.speech.download();assert.equal((await settled(s.speech)).phase,'ready');
    assert.equal(s.ranges[0],undefined);assert.match(s.ranges[1]!,/^bytes=[1-9]\d*-$/);
    assert.deepEqual(await readFile(join(s.folder,'m.gguf')),bytes);
    await s.speech.download();assert.equal(s.ranges.length,2,'nothing is fetched again');
  }finally{await s.end();}
});
test('Clem fetches the model by itself, quietly, and carries on after a drop',async()=>{
  const s=await setup({cut:true});
  try{
    await s.speech.fetchQuietly();
    assert.equal((await s.speech.status()).quiet,true);
    assert.equal((await settled(s.speech)).phase,'missing');
    await s.speech.fetchQuietly();assert.equal((await settled(s.speech)).phase,'ready');
    assert.match(s.ranges[1]!,/^bytes=[1-9]\d*-$/);
    await s.speech.fetchQuietly();assert.equal(s.ranges.length,2,'nothing is fetched again');
  }finally{await s.end();}
});
test('pressing the microphone joins the quiet download; stopping it keeps Clem from starting it again by itself',async()=>{
  const s=await setup();
  try{
    await s.speech.fetchQuietly();
    const joined=await s.speech.download();
    assert.equal(joined.phase,'downloading');assert.equal(joined.quiet,undefined);
    assert.equal((await s.speech.cancel()).phase,'missing');
    const asked=s.ranges.length;
    await s.speech.fetchQuietly();assert.equal((await s.speech.status()).phase,'missing');assert.equal(s.ranges.length,asked);
    await s.speech.download();assert.equal((await settled(s.speech)).phase,'ready');
  }finally{await s.end();}
});
test('a model that does not match its checksum is thrown away, and not fetched again by itself',async()=>{
  const s=await setup({sha:'0'.repeat(64)});
  try{
    await s.speech.download();const now=await settled(s.speech);
    assert.equal(now.phase,'missing');assert.match(now.error!,/checksum/);
    assert.ok(!existsSync(join(s.folder,'m.gguf'))&&!existsSync(join(s.folder,'m.gguf.part')));
    const asked=s.ranges.length;await s.speech.fetchQuietly();assert.equal((await s.speech.status()).phase,'missing');assert.equal(s.ranges.length,asked);
  }finally{await s.end();}
});
test('speech goes to the worker; a crash there is tried again on the processor',async()=>{
  const s=await setup();
  try{
    await s.speech.download();await settled(s.speech);
    await s.speech.warm();
    assert.equal(await s.speech.text(new Float32Array(16)),'auto Float32Array 16');
    assert.equal(await s.speech.text(new Float32Array([1,0,0])),'cpu Float32Array 3');
    await assert.rejects(s.speech.text(new Float32Array([2])),/bad sound/);
    assert.equal(await s.speech.text(new Float32Array(4)),'cpu Float32Array 4','it starts again after a failure');
  }finally{await s.end();}
});
test('the model is pinned, and a recording is limited to ten minutes',()=>{
  assert.match(SPEECH_MODEL.url,/\/resolve\/[0-9a-f]{40}\//);assert.match(SPEECH_MODEL.sha256,/^[0-9a-f]{64}$/);
  assert.ok(requestSchema.safeParse({action:'speechText',audio:new Float32Array(16_000)}).success);
  assert.ok(!requestSchema.safeParse({action:'speechText',audio:new Float32Array(16_000*700)}).success);
  assert.ok(!requestSchema.safeParse({action:'speech',op:'text'}).success);
});
