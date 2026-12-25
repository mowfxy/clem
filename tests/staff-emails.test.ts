import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {brotliDecompressSync} from 'node:zlib';
import {load} from 'cheerio';
import express from 'express';
import type {AddressInfo} from 'node:net';

// Fake account service, D1 and mail server: nothing here reaches a real inbox or database.
Object.assign(process.env,{CLEM_ACCOUNT_SERVICE:'https://accounts.test',CLOUDFLARE_DATABASE_URL:'https://d1.test',CLOUDFLARE_DATABASE_SECRET:'x',SESSION_SECRET:'secret',
  SMTP_HOST:'smtp.test',SMTP_PORT:'465',SMTP_USER:'u',SMTP_PASSWORD:'p',SMTP_FROM:'Clem <hello@m4labs.xyz>'});
const {staffEmailRouter}=await import('../server/staff-emails.ts');

const roles:Record<string,string>={'Bearer admin':'admin','Bearer owner':'owner','Bearer support':'support'};
let queries:{sql:string;params:unknown[]}[]=[];
let optedOut=false,recent=false;
const realFetch=globalThis.fetch;
globalThis.fetch=(async(input:RequestInfo|URL,init?:RequestInit)=>{
  const url=String(input);
  if(url==='https://accounts.test/admin/me'){
    const role=roles[new Headers(init?.headers).get('authorization')||''];
    return role?Response.json({id:'staff-1',email:'staff@m4labs.xyz',role}):Response.json({error:'This account does not have staff access.'},{status:403});
  }
  if(url==='https://accounts.test/admin/cases/case-7f1a2b3c'){
    if(!roles[new Headers(init?.headers).get('authorization')||''])return Response.json({error:'Staff only.'},{status:403});
    return Response.json({case:{id:'case-7f1a2b3c',owner_id:user,subject:'PPTX export shows odd symbols',email:'Ava@Studio.co',display_name:'Ava Laurent'},
      messages:[{id:'m1',author:'staff',body:'Old reply'},{id:'m2',author:'note',body:'Internal only'},{id:'m3',author:'staff',body:'Fixed in the latest version.'}]});
  }
  if(url==='https://d1.test'){
    const {queries:batch}=JSON.parse(String(init!.body));
    queries.push(...batch);
    const results=batch.map(({sql}:{sql:string})=>{
      if(sql.includes('lower(a.email)'))return {results:[]};
      if(sql.includes('FROM desktop_activity'))return {results:[{email:'Ava@Studio.co',display_name:'Ava Laurent',username:'ava'}]};
      if(sql.includes('FROM clem_email_optout'))return {results:optedOut?[{hit:1}]:[]};
      if(sql.includes('FROM desktop_audit_log'))return {results:recent?[{hit:1}]:[]};
      return {results:[]};
    });
    return Response.json({results});
  }
  return realFetch(input,init);
}) as typeof fetch;

const outbox:{to:string;subject:string;text:string;extra:{html?:string;headers?:Record<string,string>;from?:string}}[]=[];
const app=express();app.use(express.json());
app.use('/api/email/staff',staffEmailRouter(async(to,subject,text,_reply,extra={})=>{outbox.push({to,subject,text,extra});return {status:'submitted' as const,messageId:'m1'};}));
const server=app.listen(0);
const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/email/staff`;
test.after(()=>{server.close();globalThis.fetch=realFetch;});
test.beforeEach(()=>{queries=[];outbox.length=0;optedOut=false;recent=false;});

const call=(path:string,body?:unknown,token='admin')=>realFetch(base+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});
const user='0b6a4c1e-1111-4222-8333-444455556666';

test('only admins and owners can use preset emails',async()=>{
  assert.equal((await call('/presets',undefined,'')).status,401);
  assert.equal((await call('/presets',undefined,'nobody')).status,403);
  const support=await call('/send',{kind:'welcome',userId:user},'support');
  assert.equal(support.status,403);
  assert.match((await support.json()).error,/admin role/);
  const ok=await call('/presets',undefined,'owner');
  assert.equal(ok.status,200);
  const body=await ok.json();
  assert.deepEqual(body.presets.map((p:{id:string})=>p.id),['custom','welcome-m4labs','welcome','update','automation-complete','automation-failed','support-received']);
  assert.equal(outbox.length,0);
});

test('sends a welcome email to the person and records it',async()=>{
  const r=await call('/send',{kind:'welcome',userId:user});
  assert.equal(r.status,200);
  assert.deepEqual(await r.json(),{ok:true,to:'ava@studio.co',subject:'Welcome to Clem'});
  assert.equal(outbox.length,1);
  assert.equal(outbox[0].to,'ava@studio.co');
  assert.match(outbox[0].extra.html!,/Welcome to Clem, Ava/);
  // Marks the automatic welcome as done, so it never arrives a second time.
  const log=queries.find(q=>q.sql.startsWith('INSERT INTO clem_email_log'))!;
  assert.deepEqual(log.params.slice(0,2),['supabase:'+user,'welcome']);
  const audit=queries.find(q=>q.sql.startsWith('INSERT INTO desktop_audit_log'))!;
  assert.equal(audit.params[1],'staff-1');
  assert.equal(audit.params[3],user);
  assert.match(String(audit.params[4]),/^welcome · Welcome to Clem → ava@studio\.co$/);
});

test('sends the M4 Labs welcome from M4 Labs and records it',async()=>{
  const r=await call('/send',{kind:'welcome-m4labs',userId:user});
  assert.equal(r.status,200);
  assert.deepEqual(await r.json(),{ok:true,to:'ava@studio.co',subject:'Welcome to M4 Labs'});
  assert.equal(outbox[0].extra.from,'M4 Labs');
  assert.match(outbox[0].extra.html!,/Welcome to M4 Labs, Ava/);
  const log=queries.find(q=>q.sql.startsWith('INSERT INTO clem_email_log'))!;
  assert.deepEqual(log.params.slice(0,2),['supabase:'+user,'welcome-m4labs']);
});

test('update emails need a version and notes, carry an unsubscribe link and respect opt-outs',async()=>{
  assert.equal((await call('/send',{kind:'update',userId:user,version:'soon',notes:'x'})).status,400);
  assert.equal((await call('/send',{kind:'update',userId:user,version:'0.3.0',notes:''})).status,400);
  optedOut=true;
  const blocked=await call('/send',{kind:'update',userId:user,version:'0.3.0',notes:'Faster search'});
  assert.equal(blocked.status,409);
  assert.equal(outbox.length,0);
  optedOut=false;
  const r=await call('/send',{kind:'update',userId:user,version:'0.3.0-preview.34',notes:'Faster search\nNew fonts'});
  assert.equal(r.status,200);
  assert.equal(outbox[0].subject,'Clem 0.3.0-preview.34 is available');
  assert.match(outbox[0].extra.headers!['List-Unsubscribe'],/api\/email\/unsubscribe\?e=ava%40studio\.co&t=/);
  assert.match(outbox[0].text,/- Faster search\n- New fonts/);
  const log=queries.find(q=>q.sql.startsWith('INSERT INTO clem_email_log'))!;
  assert.equal(log.params[1],'update:0.3.0-preview.34');
});

test('notices send as is and are not logged as automatic emails',async()=>{
  const r=await call('/send',{kind:'automation-complete',userId:user});
  assert.equal(r.status,200);
  assert.equal(outbox[0].subject,'Your routine has finished');
  assert.ok(!queries.some(q=>q.sql.startsWith('INSERT INTO clem_email_log')));
});

test('rejects unknown presets, bad ids and a repeat within a minute',async()=>{
  assert.equal((await call('/send',{kind:'password-changed',userId:user})).status,400);
  assert.equal((await call('/send',{kind:'welcome',userId:'../x'})).status,400);
  recent=true;
  assert.equal((await call('/send',{kind:'welcome',userId:user})).status,409);
  assert.equal(outbox.length,0);
});

test('preview renders the email without sending it',async()=>{
  const r=await call('/preview',{kind:'support-received',userId:user});
  assert.equal(r.status,200);
  const body=await r.json();
  assert.equal(body.subject,'We received your message');
  assert.equal(body.to,'ava@studio.co');
  assert.match(body.html,/^<!doctype html>/);
  assert.equal(outbox.length,0);
  assert.ok(!queries.some(q=>q.sql.startsWith('INSERT')));
});

test('a hand-written email needs a subject and message, and replies go to support',async()=>{
  assert.equal((await call('/send',{kind:'custom',userId:user,subject:'',message:'Hello'})).status,400);
  assert.equal((await call('/send',{kind:'custom',userId:user,subject:'Hi',message:''})).status,400);
  const r=await call('/send',{kind:'custom',userId:user,subject:'Your <files>',message:'Line one\nLine two'});
  assert.equal(r.status,200);
  assert.equal(outbox[0].subject,'Your <files>');
  assert.match(outbox[0].text,/^Hi Ava,\n\nLine one\nLine two/);
  assert.match(outbox[0].extra.html!,/Your &lt;files&gt;/);
  assert.ok(!outbox[0].extra.html!.includes('<files>'));
  assert.ok(!queries.some(q=>q.sql.startsWith('INSERT INTO clem_email_log')));
});

test('sends to a typed address that has no account',async()=>{
  assert.equal((await call('/send',{kind:'custom',email:'not an email',subject:'Hi',message:'Hello'})).status,400);
  const r=await call('/send',{kind:'custom',email:' Client@Example.com ',subject:'Your order',message:'Thanks!'});
  assert.equal(r.status,200);
  assert.equal(outbox[0].to,'client@example.com');
  assert.match(outbox[0].text,/^Thanks!/);
  const audit=queries.find(q=>q.sql.startsWith('INSERT INTO desktop_audit_log'))!;
  assert.equal(audit.params[3],'client@example.com');
});

test('emails the newest staff reply on a case, once, for any staff role',async()=>{
  assert.equal((await call('/case-reply',{caseId:'case-7f1a2b3c'},'nobody')).status,403);
  const r=await call('/case-reply',{caseId:'case-7f1a2b3c'},'support');
  assert.equal(r.status,200);
  assert.equal(outbox.length,1);
  assert.equal(outbox[0].to,'ava@studio.co');
  assert.equal(outbox[0].subject,'Re: PPTX export shows odd symbols');
  assert.match(outbox[0].text,/^Hi Ava,\n\nFixed in the latest version\./);
  assert.ok(!outbox[0].text.includes('Internal only'));
  recent=true;
  assert.equal((await call('/case-reply',{caseId:'case-7f1a2b3c'},'support')).status,409);
  assert.equal(outbox.length,1);
});

test('an unsubscribe link works only for its own address, and never on a server without a signing secret',async()=>{
  const {emailRouter,unsubscribeToken}=await import('../server/emails.ts');
  const site=express();site.use(emailRouter);
  const listening=site.listen(0);
  const go=(email:string,token:string,method:string)=>realFetch(`http://127.0.0.1:${(listening.address() as AddressInfo).port}/unsubscribe?e=${encodeURIComponent(email)}&t=${token}`,{method});
  const saved=process.env.SESSION_SECRET;
  const optOuts=()=>queries.filter(q=>q.sql.startsWith('INSERT INTO clem_email_optout')).map(q=>q.params[0]);
  try{
    const mine=unsubscribeToken('ava@example.test');
    // Opening the link only asks (mail scanners open links); the button does it.
    assert.equal((await go('ava@example.test',mine,'GET')).status,200);
    assert.deepEqual(optOuts(),[]);
    assert.equal((await go('Ava@Example.test',mine,'POST')).status,200);
    assert.deepEqual(optOuts(),['ava@example.test']);
    for(const [email,token] of [['ben@example.test',mine],['ava@example.test',mine.slice(1)],['ava@example.test',''],['',mine]])for(const method of ['GET','POST'])
      assert.equal((await go(email,token,method)).status,400,`${method} ${email||'(no address)'}`);
    // Without the secret anyone could work out the token (it would be signed with an empty one).
    for(const secret of [undefined,'']){
      if(secret===undefined)delete process.env.SESSION_SECRET;else process.env.SESSION_SECRET=secret;
      for(const method of ['GET','POST'])assert.equal((await go('ava@example.test',unsubscribeToken('ava@example.test'),method)).status,400);
    }
    assert.deepEqual(optOuts(),['ava@example.test']);
  }finally{process.env.SESSION_SECRET=saved;listening.close();}
});

/** How wide a character is in a WOFF2 font, as a share of its size (its hmtx and cmap tables). */
function widthIn(file:string){
  const data=readFileSync(new URL(file,import.meta.url)),tables=new Map<number,{at:number;length:number}>();
  let o=48,at=0;
  const number=()=>{let v=0;for(;;){const c=data[o++];v=v*128+(c&127);if(!(c&128))return v;}};
  for(let i=0;i<data.readUInt16BE(12);i++){
    const flags=data[o++],tag=flags&63,version=flags>>6;if(tag===63)o+=4;
    let length=number();if(tag===10||tag===11?version===0:version!==0)length=number();
    tables.set(tag,{at,length});at+=length;
  }
  const plain=brotliDecompressSync(data.subarray(o,o+data.readUInt32BE(20)));
  const table=(tag:number)=>plain.subarray(tables.get(tag)!.at,tables.get(tag)!.at+tables.get(tag)!.length);
  const cmap=table(0),head=table(1),hhea=table(2),hmtx=table(3);
  const glyph=(code:number)=>{
    for(let i=0;i<cmap.readUInt16BE(2);i++){
      const sub=cmap.subarray(cmap.readUInt32BE(8+i*8));
      if(sub.readUInt16BE(0)!==4)continue;
      const segments=sub.readUInt16BE(6)/2;
      for(let s=0;s<segments;s++){
        const end=sub.readUInt16BE(14+s*2),start=sub.readUInt16BE(16+segments*2+s*2);
        if(code>end||code<start)continue;
        const delta=sub.readUInt16BE(16+segments*4+s*2),where=16+segments*6+s*2,range=sub.readUInt16BE(where);
        return range?(sub.readUInt16BE(where+range+(code-start)*2)+delta)&65535:(code+delta)&65535;
      }
    }
    throw Error('no glyph');
  };
  return (character:string)=>hmtx.readUInt16BE(Math.min(glyph(character.charCodeAt(0)),hhea.readUInt16BE(34)-1)*4)/head.readUInt16BE(18);
}

test('every email shows its words without an animation, with open spaces between a headline’s words',async()=>{
  const mails=await import('../server/email-layout.ts');
  const all:Record<string,string>=Object.fromEntries(Object.keys(mails.templates).map(name=>[name,mails.templateHtml(name)]));
  all.welcome=mails.welcomeEmail('Ava').html;all['welcome-m4labs']=mails.m4labsWelcomeEmail('Ava').html;all.code=mails.codeEmail('123456').html;
  all['app-update']=mails.updateEmail('9.9.9','Something changed','https://example.test/').html;all['case-reply']=mails.caseReplyEmail('A question','An answer','Ava').html;
  const serif=widthIn('../public/fonts/MowafySerif-Regular.woff2'),clear=/opacity\s*:\s*0*(?:\.0+)?(?![.\d])/;
  assert.ok(serif('n')>.4&&serif('n')<.8,'the font was read');
  for(const [name,html] of Object.entries(all)){
    const $=load(html);
    // A phone that pauses animations shows their first frame: one that starts invisible stays invisible.
    assert.doesNotMatch($('style').text(),/@keyframes|animation|opacity|visibility/,name);
    $('body *').each((_,el)=>{const style=$(el).attr('style')||'';if(!/display\s*:\s*none/.test(style))assert.doesNotMatch(style,clear,name);});
    const h1=$('h1'),style=h1.attr('style')!;
    assert.match(h1.text().trim(),/\S \S/,name);
    if(!/Mowafy Serif/.test(style))continue;
    const size=Number(/font-size:([\d.]+)px/.exec(style)![1]);
    const extra=(property:string)=>{const m=new RegExp(property+':(-?[\\d.]+)(px|em)').exec(style);return m?Number(m[1])/(m[2]==='px'?size:1):0;};
    // Typefaces set their word space at about a fifth to a quarter of the size; at 0.13 "Confirm your email" read as one word.
    const space=serif(' ')+extra('letter-spacing')+extra('word-spacing');
    assert.ok(space>=.16,`${name}: the headline's word space is ${space.toFixed(3)} em`);
  }
});
