import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { neonConfig } from "@neondatabase/serverless";
process.env.CLEM_LEGACY_WORKSPACE="true";
const pg = new PGlite();
await pg.exec(await fs.readFile("database/001_core.sql", "utf8"));
await pg.exec(await fs.readFile("database/002_accounts.sql", "utf8"));
await pg.exec(await fs.readFile("database/003_github.sql", "utf8"));
process.env.DATABASE_URL = "postgresql://test:test@local.neon.tech/test";
process.env.SESSION_SECRET = "test-session-secret-32-characters-minimum";
process.env.CREDENTIAL_ENCRYPTION_KEY = "test-encryption-secret-at-least-thirty-two-characters";
neonConfig.fetchFunction = async (_url: any, init: any) => {
  try {
    const body = JSON.parse(init.body);
    const run = async (q: any) => {
      const r = await pg.query(q.query, q.params);
      return {
        fields: r.fields.map((f) => ({
          name: f.name,
          dataTypeID: f.dataTypeID,
        })),
        rows: (r.rows as any[]).map((row) =>
          r.fields.map((f) => {
            const v = row[f.name];
            return v === null
              ? null
              : typeof v === "object"
                ? JSON.stringify(v)
                : String(v);
          }),
        ),
        rowCount: r.affectedRows || r.rows.length,
      };
    };
    if (body.queries) {
      await pg.exec("BEGIN");
      try {
        const results = [];
        for (const q of body.queries) results.push(await run(q));
        await pg.exec("COMMIT");
        return Response.json({ results });
      } catch (e) {
        await pg.exec("ROLLBACK");
        throw e;
      }
    }
    return Response.json(await run(body));
  } catch (e) {
    return Response.json({ message: (e as Error).message }, { status: 400 });
  }
};
const { default: app } = await import("../server/app.ts");
const server = app.listen(0, "127.0.0.1");
await new Promise<void>((r) => server.once("listening", r));
const port = (server.address() as any).port;
async function request(path: string, method = "GET", body?: any, cookie = "") {
  return fetch(`http://127.0.0.1:${port}/api/${path}`, {
    method,
    headers: {
      Origin: "http://127.0.0.1:5173",
      "Content-Type": "application/json",
      Cookie: cookie,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}
after(async () => {
  server.close();
  await pg.close();
});
test("accounts, scoped persistence and encrypted connections work with PostgreSQL", async () => {
  const a = await request("auth/signup", "POST", {
    name: "Alice",
    email: "alice@example.test",
    password: "Long-example-password1",
  });
  assert.equal(a.status, 200);
  const au = (await a.json()).user;
  const ac = a.headers.get("set-cookie")!.split(";")[0];
  const b = await request("auth/signup", "POST", {
    name: "Bob",
    email: "bob@example.test",
    password: "Long-example-password2",
  });
  assert.equal(b.status, 200);
  const bc = b.headers.get("set-cookie")!.split(";")[0];
  assert.equal(
    (
      await request(
        "workspace",
        "PUT",
        { ownerId: au.id, state: { chats: ["private"] }, revision: 0 },
        ac,
      )
    ).status,
    200,
  );
  assert.equal(
    (await (await request("workspace", "GET", undefined, bc)).json()).state,
    null,
  );
  assert.equal(
    (
      await request(
        "workspace",
        "PUT",
        { ownerId: au.id, state: { chats: [] }, revision: 1 },
        bc,
      )
    ).status,
    409,
  );
  assert.equal(
    (
      await request(
        "workspace",
        "PUT",
        { ownerId: au.id, state: { chats: [] }, revision: 0 },
        ac,
      )
    ).status,
    409,
  );
  assert.equal(
    (
      await request(
        "providers",
        "POST",
        {
          provider: "anthropic",
          key: "test-dummy-key-do-not-use",
          model: "example",
          context: 32000,
        },
        ac,
      )
    ).status,
    200,
  );
  const creds = await pg.query("SELECT ciphertext FROM clem_credentials");
  assert.ok(!(creds.rows[0] as any).ciphertext.includes("test-dummy"));
  const models = await (await request("models", "GET", undefined, bc)).json();
  assert.equal(models.find((m:any)=>m.id==='anthropic').connected, false);
  assert.equal((await request('providers','POST',{provider:'openai',key:'test-dummy-key',model:'example'},ac)).status,400);
  assert.equal((await request('subscriptions','GET')).status,401);
  const wrong = await request("auth/login", "POST", {
    email: "alice@example.test",
    password: "not-the-password",
  });
  assert.equal(wrong.status, 401);
  const good = await request("auth/login", "POST", {
    email: "alice@example.test",
    password: "Long-example-password1",
  });
  assert.equal(good.status, 200);
  const personal = await (
    await request("scopes/personal", "GET", undefined, ac)
  ).json();
  assert.equal(
    personal.id,
    (await (await request("scopes/personal", "GET", undefined, ac)).json()).id,
  );
  assert.equal(
    (await request("files/" + crypto.randomUUID(), "GET", undefined, bc))
      .status,
    404,
  );
});
test("mutations reject foreign origins and scheduler rejects missing authorization", async () => {
  const r = await fetch(`http://127.0.0.1:${port}/api/auth/signup`, {
    method: "POST",
    headers: {
      Origin: "https://untrusted.example",
      "Content-Type": "application/json",
    },
    body: "{}",
  });
  assert.equal(r.status, 403);
  assert.equal((await request("cron")).status, 401);
  assert.equal((await request("workspace")).status, 401);
});

test('desktop Drive enforces identity, consent state, exports and disconnect',async()=>{
 const rawFetch=globalThis.fetch;
 const names=['SUPABASE_URL','SUPABASE_PUBLISHABLE_KEY','GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET','APP_URL'];const previous=Object.fromEntries(names.map(n=>[n,process.env[n]]));
 Object.assign(process.env,{SUPABASE_URL:'https://drive-test.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test',GOOGLE_CLIENT_ID:'test-id',GOOGLE_CLIENT_SECRET:'test-secret',APP_URL:'http://127.0.0.1:5173'});
 await pg.exec('CREATE TABLE IF NOT EXISTS clem_security (owner_id text primary key,email_mfa boolean default false)');
 const uid='11111111-1111-4111-8111-111111111111';await pg.query('INSERT INTO clem_users(id,display_name) VALUES($1,$2) ON CONFLICT DO NOTHING',['supabase:'+uid,'Drive test']);
 const token='e30.'+Buffer.from(JSON.stringify({aal:'aal1'})).toString('base64url')+'.test';let exportUrl='',revoked=false,uploaded='',hang='';const unlimited:string[]=[];
 globalThis.fetch=async(input:any,init:any)=>{
  const url=String(input);
  if(url.includes('googleapis.com/')){
   if(!init?.signal)unlimited.push(url);
   if(hang&&url.includes(hang))throw new DOMException('This operation was aborted','AbortError');
  }
  if(url.startsWith('https://drive-test.supabase.co/'))return init?.headers?.Authorization==='Bearer '+token?Response.json({id:uid,email_confirmed_at:'2026-09-19',email:'test@example.test'}):new Response('{}',{status:401});
  if(url==='https://oauth2.googleapis.com/token')return Response.json({refresh_token:'fixture-refresh',access_token:'fixture-access'});
  if(url==='https://oauth2.googleapis.com/revoke'){revoked=true;return new Response('{}');}
  if(url.startsWith('https://www.googleapis.com/drive/v3/files/')){
   if(url.includes('/export?')){exportUrl=url;return new Response('fixture-office-bytes');}
   return Response.json({id:'doc123',name:'Research',mimeType:'application/vnd.google-apps.document'});
  }
  if(url.startsWith('https://www.googleapis.com/drive/v3/files?'))return Response.json({files:[{id:'doc123',name:'Research'}]});
  if(url.startsWith('https://www.googleapis.com/upload/drive/v3/files?')){uploaded=Buffer.from(init.body).toString();return Response.json({id:'up123'});}
  return rawFetch(input,init);
 };
 const base=`http://127.0.0.1:${port}/api/drive/`;
 const headers={Authorization:'Bearer '+token,Origin:'http://127.0.0.1:5173'};
 const cookie='clem_supabase='+token;
 try{
  assert.equal((await rawFetch(base+'files',{headers:{Authorization:'Bearer forged'}})).status,401);
  const connect=await rawFetch(base+'connect?desktop=1&account='+uid,{headers:{Cookie:cookie},redirect:'manual'});assert.equal(connect.status,302);
  const google=new URL(connect.headers.get('location')!);const state=google.searchParams.get('state');const oauthCookie=connect.headers.get('set-cookie')!.split(';')[0];
  const wrong=await rawFetch(base+'callback?code=test&state='+state,{headers:{Cookie:cookie},redirect:'manual'});assert.equal(wrong.status,400);
  const callback=await rawFetch(base+'callback?code=test&state='+state,{headers:{Cookie:cookie+'; '+oauthCookie},redirect:'manual'});assert.equal(callback.status,200);assert.match(await callback.text(),/Drive is connected/);
  assert.equal((await rawFetch(base+'files',{headers})).status,200);
  // Clem asks only for drive.file, with Google's picker in the consent screen taking many files and folders at once.
  assert.equal(google.searchParams.get('scope'),'https://www.googleapis.com/auth/drive.file');assert.equal(google.searchParams.get('trigger_onepick'),'true');
  assert.equal(google.searchParams.get('allow_folder_selection'),'true');assert.equal(google.searchParams.get('allow_multiple'),'true');assert.equal(google.searchParams.get('mimetypes'),null);
  // Items taken out of Clem's access stay out, and choosing one again in the picker gives it back.
  assert.deepEqual(await (await rawFetch(base+'hidden',{headers})).json(),{hidden:[]});
  const hide=await rawFetch(base+'hidden',{method:'PUT',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({hide:['fold1234567','keep1234567']})});
  assert.deepEqual(await hide.json(),{hidden:['fold1234567','keep1234567']});
  assert.equal((await rawFetch(base+'hidden',{method:'PUT',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({hide:['bad id']})})).status,400);
  // The desktop collects what was picked exactly once.
  const pickRequest='0123456789abcdef0123';
  const picking=await rawFetch(base+'connect?desktop=1&pick=files&request='+pickRequest+'&account='+uid,{headers:{Cookie:cookie},redirect:'manual'});
  const pickUrl=new URL(picking.headers.get('location')!);
  assert.equal(pickUrl.searchParams.get('trigger_onepick'),'true');assert.equal(pickUrl.searchParams.get('scope'),'https://www.googleapis.com/auth/drive.file');
  assert.equal((await (await rawFetch(base+'picked?request='+pickRequest,{headers})).json()).done,false);
  const picked=await rawFetch(base+'callback?code=test&picked_file_ids=fold1234567,file1234567,bad%20id&state='+pickUrl.searchParams.get('state'),{headers:{Cookie:cookie+'; '+picking.headers.get('set-cookie')!.split(';')[0]},redirect:'manual'});
  assert.equal(picked.status,200);assert.match(await picked.text(),/Clem can open the 2 items you chose/);
  assert.deepEqual(await (await rawFetch(base+'picked?request='+pickRequest,{headers})).json(),{done:true,ids:['fold1234567','file1234567']});
  assert.equal((await (await rawFetch(base+'picked?request='+pickRequest,{headers})).json()).done,false);
  assert.deepEqual(await (await rawFetch(base+'hidden',{headers})).json(),{hidden:['keep1234567']});
  // Linking a folder can ask the picker for folders only.
  const folderPick=new URL((await rawFetch(base+'connect?desktop=1&pick=folder&request='+pickRequest+'&account='+uid,{headers:{Cookie:cookie},redirect:'manual'})).headers.get('location')!);
  assert.equal(folderPick.searchParams.get('mimetypes'),'application/vnd.google-apps.folder');
  const download=await rawFetch(base+'file/doc123',{headers});assert.equal(download.status,200);assert.equal(decodeURIComponent(download.headers.get('X-Clem-File-Name')!),'Research.docx');assert.match(exportUrl,/wordprocessingml/);
  // Drive decides the type, so a shared HTML file opened by URL must download, not run on this origin.
  assert.equal(download.headers.get('Content-Disposition'),'attachment');assert.match(download.headers.get('Content-Security-Policy')!,/sandbox/);
  // Uploads carry raw file bytes of any type (JSON included), from the desktop's bearer token or a same-origin page.
  const upload=await rawFetch(base+'upload?folder=fold123&name=data.json',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:'{"a":1}'});
  assert.equal(upload.status,200);assert.equal((await upload.json()).id,'up123');assert.match(uploaded,/\{"a":1\}/);
  assert.equal((await rawFetch(base+'upload?folder=fold123&name=notes.txt',{method:'POST',headers:{Cookie:cookie,Origin:'http://127.0.0.1:5173','Content-Type':'text/plain'},body:'hello'})).status,200);
  assert.equal((await rawFetch(base+'upload?folder=fold123&name=notes.txt',{method:'POST',headers:{Cookie:cookie,Origin:'https://untrusted.example','Content-Type':'text/plain'},body:'hello'})).status,403);
  // Google hanging ends in words for the person, and every request to Google has a limit.
  for(const [where,path,init] of [['/drive/v3/files?','files',{headers}],['/drive/v3/files/','file/doc123',{headers}],['/upload/drive/','upload?folder=fold123&name=a.txt',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'text/plain'},body:'x'}]] as const){
   hang=where;const answer=await rawFetch(base+path,init as RequestInit);assert.equal(answer.status,400,path);assert.match((await answer.json()).error,/Google Drive (is not answering|did not confirm)/,path);
  }
  hang='';assert.deepEqual(unlimited,[]);
  assert.equal((await rawFetch(base+'connection',{method:'DELETE',headers})).status,200);assert.ok(revoked);
  assert.equal((await pg.query("SELECT * FROM clem_credentials WHERE owner_id=$1 AND provider='drive'",['supabase:'+uid])).rows.length,0);
  await pg.query('INSERT INTO clem_security(owner_id,email_mfa) VALUES($1,true)',['supabase:'+uid]);
  // With email two-step on, neither a cookie session without the code nor a bearer token (which cannot carry it) reaches Drive.
  assert.equal((await rawFetch(base+'files',{headers:{Cookie:cookie}})).status,401);
  assert.equal((await rawFetch(base+'files',{headers})).status,401);
  assert.match((await (await rawFetch(base+'files',{headers})).json()).error,/email two-step/);
 }finally{globalThis.fetch=rawFetch;for(const name of names){if(previous[name]===undefined)delete process.env[name];else process.env[name]=previous[name];}}
});

test('production storage policy blocks legacy workspace uploads',async()=>{delete process.env.CLEM_LEGACY_WORKSPACE;try{for(const path of ['workspace','scopes','files/reserve'])assert.equal((await request(path,'POST',{})).status,410);}finally{process.env.CLEM_LEGACY_WORKSPACE='true';}});

test('subscription VM time has a per-person share and unused reservations are refunded',async()=>{
 const {reserveRuntime,refundRuntime,USER_MONTHLY_RUNTIME_SECONDS}=await import('../server/subscriptions.ts');
 await pg.exec('CREATE TABLE IF NOT EXISTS clem_runtime_budget(month text primary key,reserved_seconds integer not null default 0)');
 const month=new Date().toISOString().slice(0,7),used=async(key:string)=>(await pg.query<{reserved_seconds:number}>('SELECT reserved_seconds FROM clem_runtime_budget WHERE month=$1',[key])).rows[0]?.reserved_seconds??0;
 const taken=[];for(let i=0;i<USER_MONTHLY_RUNTIME_SECONDS/600;i++)taken.push(await reserveRuntime('supabase:heavy',600));
 await assert.rejects(reserveRuntime('supabase:heavy',600),/Your free account connection allowance/);
 assert.equal(await used(month),USER_MONTHLY_RUNTIME_SECONDS);
 // Someone else still has their own share.
 const other=await reserveRuntime('supabase:light',180);
 assert.equal(await used(month),USER_MONTHLY_RUNTIME_SECONDS+180);
 // A VM deleted early gives back what it did not use, exactly once per reservation.
 await refundRuntime(taken[0]);await refundRuntime(other);
 assert.ok(await used(month)<=USER_MONTHLY_RUNTIME_SECONDS-590);
 assert.ok(await used(month+':supabase:heavy')<=USER_MONTHLY_RUNTIME_SECONDS-590);
 assert.ok(await used(month+':supabase:light')<=1);
 await reserveRuntime('supabase:heavy',500);
});

test('application errors keep their message; only database failures report an outage',async()=>{
 const {DatabaseError}=await import('../server/d1.ts');
 const {default:express}=await import('express');
 const probe=express();probe.get('/app',()=>{throw Error('The free account connection allowance is used up for this month.');});probe.get('/db',()=>{throw new DatabaseError('Cloud database request failed (500).');});
 const [handler]=(app as any).router.stack.slice(-1);probe.use(handler.handle);
 const s=probe.listen(0,'127.0.0.1');await new Promise<void>(r=>s.once('listening',r));const p=(s.address() as any).port;
 try{
  const a=await fetch(`http://127.0.0.1:${p}/app`);assert.equal(a.status,400);assert.match((await a.json()).error,/allowance is used up/);
  assert.equal((await fetch(`http://127.0.0.1:${p}/db`)).status,503);
 }finally{s.close();}
});

test('changing a legacy password ends every session issued before it; cookies are Secure',async()=>{
 const signup=await request('auth/signup','POST',{name:'Pat',email:'pat@example.test',password:'Long-example-password3'});
 assert.equal(signup.status,200);
 const raw=signup.headers.get('set-cookie')!;
 assert.match(raw,/;\s*Secure/i,'Secure even outside Vercel');assert.match(raw,/HttpOnly/i);
 const first=raw.split(';')[0];
 const second=(await request('auth/login','POST',{email:'pat@example.test',password:'Long-example-password3'})).headers.get('set-cookie')!.split(';')[0];
 const who=async(cookie:string)=>(await (await request('auth/session','GET',undefined,cookie)).json()).user;
 assert.equal((await who(first)).name,'Pat');assert.equal((await who(second)).name,'Pat');
 const changed=await request('account/password','POST',{current:'Long-example-password3',password:'Long-example-password4'},first);
 assert.equal(changed.status,200);
 const fresh=changed.headers.get('set-cookie')!.split(';')[0];
 assert.equal(await who(first),null,'the session that changed it was replaced');
 assert.equal(await who(second),null,'other devices are signed out');
 assert.equal((await who(fresh)).name,'Pat','this browser keeps going with a new session');
 // A session signed before sessions named their password (no stamp) is not accepted either.
 const {SignJWT}=await import('jose');
 const [row]=(await pg.query<{id:string}>("SELECT id FROM clem_users WHERE email='pat@example.test'")).rows;
 const old=await new SignJWT({name:'Pat',email:'pat@example.test'}).setProtectedHeader({alg:'HS256'}).setSubject(row.id).setIssuer('clem').setAudience('clem-workspace').setIssuedAt().setExpirationTime('7d').sign(new TextEncoder().encode(process.env.SESSION_SECRET));
 assert.equal(await who('clem_session='+old),null);
});

test('the local-development cookie exception is explicit and refused in production',async()=>{
 const {cookieSecure}=await import('../server/auth.ts');
 assert.equal(cookieSecure({}),true);
 assert.equal(cookieSecure({NODE_ENV:'development'}),true);
 assert.equal(cookieSecure({CLEM_INSECURE_DEV_COOKIES:'true'}),false);
 assert.throws(()=>cookieSecure({CLEM_INSECURE_DEV_COOKIES:'true',NODE_ENV:'production'}),/local development only/);
 assert.throws(()=>cookieSecure({CLEM_INSECURE_DEV_COOKIES:'true',VERCEL:'1'}),/local development only/);
});

test('email two-step: the desktop earns a proof for its own session; turning it on or off keeps files protected and can be retried',async()=>{
 const rawFetch=globalThis.fetch;
 const names=['SUPABASE_URL','SUPABASE_PUBLISHABLE_KEY','FILE_GATE_SECRET'];const previous=Object.fromEntries(names.map(n=>[n,process.env[n]]));
 Object.assign(process.env,{SUPABASE_URL:'https://sec-test.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test',FILE_GATE_SECRET:'gate-secret'});
 await pg.exec('CREATE TABLE IF NOT EXISTS clem_security (owner_id text primary key,email_mfa boolean default false)');
 await pg.exec('CREATE TABLE IF NOT EXISTS clem_email_challenges(owner_id text not null,session_id text not null,code_hash text not null,attempts integer not null default 0,sent_at timestamptz not null,expires_at timestamptz not null,primary key(owner_id,session_id))');
 const uid='22222222-2222-4222-8222-222222222222',owner='supabase:'+uid,session='sess-desk';
 await pg.query('INSERT INTO clem_users(id,display_name) VALUES($1,$2) ON CONFLICT DO NOTHING',[owner,'Sec test']);
 const token='e30.'+Buffer.from(JSON.stringify({aal:'aal1',session_id:session})).toString('base64url')+'.test';
 // Supabase's file gate: what it was told, and whether it is reachable.
 let filesDown=false;const filesState:(boolean|null)[]=[];
 globalThis.fetch=async(input:any,init:any)=>{
  const url=String(input);
  if(url==='https://sec-test.supabase.co/auth/v1/user')return Response.json({id:uid,email_confirmed_at:'2026-09-19',email:'sec@example.test'});
  if(url==='https://sec-test.supabase.co/rest/v1/rpc/clem_confirm_email_access'){if(filesDown)return Response.json({message:'unavailable'},{status:503});filesState.push(JSON.parse(init.body).p_enabled);return new Response(null,{status:204});}
  return rawFetch(input,init);
 };
 const {createHash,createHmac}=await import('node:crypto');
 const challenge=async(code:string)=>{await pg.query('DELETE FROM clem_email_challenges WHERE owner_id=$1',[owner]);await pg.query("INSERT INTO clem_email_challenges VALUES($1,$2,$3,0,now(),now()+interval '10 minutes')",[owner,session,createHash('sha256').update(owner+':'+session+':'+code+':'+process.env.SESSION_SECRET).digest('hex')]);};
 const call=(path:string,method:string,body?:unknown)=>rawFetch(`http://127.0.0.1:${port}/api/security/email${path}`,{method,headers:{Authorization:'Bearer '+token,Origin:'http://127.0.0.1:5173','Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
 const mfa=async()=>(await pg.query<{email_mfa:boolean}>('SELECT email_mfa FROM clem_security WHERE owner_id=$1',[owner])).rows[0]?.email_mfa;
 try{
  // Turning it on: Supabase (files) is written first, so a failure there leaves both off; the same code then finishes it.
  await challenge('123456');filesDown=true;
  const half=await call('','PUT',{enabled:true,code:'123456'});
  assert.equal(half.status,503);assert.match((await half.json()).error,/same code again/);
  assert.notEqual(await mfa(),true,'not marked on here while files were not told');
  filesDown=false;
  const on=await call('','PUT',{enabled:true,code:'123456'});
  assert.equal(on.status,200);assert.equal(await mfa(),true);assert.deepEqual(filesState,[true]);
  assert.equal(on.headers.get('set-cookie'),null,'the desktop gets a proof, not a cookie');
  const {proof}=await on.json();
  const [expires,mac]=proof.split('.');
  assert.ok(Number(expires)*1000>Date.now()+11*3600_000&&Number(expires)*1000<=Date.now()+12*3600_000+5000);
  assert.equal(mac,createHmac('sha256','gate-secret').update([uid,session,'session',expires].join('|')).digest('hex'),'the proof the account worker checks');
  assert.equal((await call('','PUT',{enabled:false,code:'123456'})).status,400,'a code works once');
  // Signing in again later: the desktop answers a new code for its session and gets a new proof.
  await challenge('654321');
  assert.equal((await call('/verify','POST',{code:'000000'})).status,400);
  const verified=await call('/verify','POST',{code:'654321'});
  assert.equal(verified.status,200);assert.match((await verified.json()).proof,/^\d+\.[a-f0-9]{64}$/);
  assert.equal((await call('/proof','GET')).status,403,'a bearer token cannot ask for a proof without a code');
  // Turning it off: this database first, so while Supabase is unreachable files stay behind the check.
  await challenge('111111');filesDown=true;
  assert.equal((await call('','PUT',{enabled:false,code:'111111'})).status,503);
  assert.equal(await mfa(),false);assert.deepEqual(filesState,[true,null],'files still require the check');
  filesDown=false;
  assert.equal((await call('','PUT',{enabled:false,code:'111111'})).status,200);
  assert.deepEqual(filesState,[true,null,false]);
  // With two-step off there is nothing to hand the desktop.
  assert.deepEqual(await (await rawFetch(`http://127.0.0.1:${port}/api/security/email/proof`,{headers:{Cookie:'clem_supabase='+token}})).json(),{proof:null});
 }finally{globalThis.fetch=rawFetch;for(const name of names){if(previous[name]===undefined)delete process.env[name];else process.env[name]=previous[name];}}
});

/** Runs `body` with a signed-in Supabase person whose bearer token names `session`, and the environment put back after. */
async function signedIn(uid:string,session:string,env:Record<string,string>,body:(call:(path:string,method:string,body?:unknown)=>Promise<Response>)=>Promise<void>){
 const rawFetch=globalThis.fetch;
 const all:Record<string,string>={SUPABASE_URL:'https://sec-test.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test',FILE_GATE_SECRET:'gate-secret',...env};
 const previous=Object.fromEntries(Object.keys(all).map(n=>[n,process.env[n]]));Object.assign(process.env,all);
 const token='e30.'+Buffer.from(JSON.stringify({aal:'aal1',session_id:session})).toString('base64url')+'.test';
 globalThis.fetch=async(input:any,init:any)=>{
  const url=String(input);
  if(url==='https://sec-test.supabase.co/auth/v1/user')return Response.json({id:uid,email_confirmed_at:'2026-09-19',email:'person@example.test'});
  if(url==='https://sec-test.supabase.co/rest/v1/rpc/clem_confirm_email_access')return new Response(null,{status:204});
  return rawFetch(input,init);
 };
 try{await body((path,method,data)=>rawFetch(`http://127.0.0.1:${port}/api/${path}`,{method,headers:{Authorization:'Bearer '+token,Origin:'http://127.0.0.1:5173','Content-Type':'application/json'},body:data===undefined?undefined:JSON.stringify(data)}));}
 finally{globalThis.fetch=rawFetch;for(const [name,value] of Object.entries(previous)){if(value===undefined)delete process.env[name];else process.env[name]=value;}}
}

test('emailed codes: after 20 guesses in an hour the right code is refused too, and a new code does not start the count again',async()=>{
 await pg.exec('CREATE TABLE IF NOT EXISTS clem_security (owner_id text primary key,email_mfa boolean default false)');
 await pg.exec('CREATE TABLE IF NOT EXISTS clem_email_challenges(owner_id text not null,session_id text not null,code_hash text not null,attempts integer not null default 0,sent_at timestamptz not null,expires_at timestamptz not null,primary key(owner_id,session_id))');
 const {createHash}=await import('node:crypto');
 const uid='33333333-3333-4333-8333-333333333333',owner='supabase:'+uid,session='sess-guess';
 await pg.query('INSERT INTO clem_users(id,display_name) VALUES($1,$2) ON CONFLICT DO NOTHING',[owner,'Guess test']);
 // A fresh code, as sending one leaves it: its own attempts back at zero.
 const send=async(code:string)=>{await pg.query('DELETE FROM clem_email_challenges WHERE owner_id=$1',[owner]);await pg.query("INSERT INTO clem_email_challenges VALUES($1,$2,$3,0,now(),now()+interval '10 minutes')",[owner,session,createHash('sha256').update(owner+':'+session+':'+code+':'+process.env.SESSION_SECRET).digest('hex')]);};
 await signedIn(uid,session,{},async call=>{
  const verify=async(code:string)=>(await call('security/email/verify','POST',{code})).status;
  // Four guesses on each of five codes, so no single code ever reaches its own limit of five.
  for(let sent=0;sent<5;sent++){await send('123456');for(let guess=0;guess<4;guess++)assert.equal(await verify('000000'),400);}
  await send('123456');
  assert.equal(await verify('123456'),400,'the right code, newly sent, after 20 wrong ones');
  // An hour later the person can sign in again.
  await pg.query("UPDATE clem_rate_limits SET window_start=now()-interval '61 minutes' WHERE key=$1",['email-code:'+owner]);
  assert.equal(await verify('123456'),200);
 });
});

test('a support case is kept, and the person told it was received, when its email cannot be sent',async()=>{
 // The columns of cloudflare/schema.sql, in PostgreSQL's words.
 await pg.exec('CREATE TABLE IF NOT EXISTS clem_support(id text primary key,owner_id text not null,category text not null,subject text not null,message text not null,delivered integer not null default 0,created_at timestamptz not null default now())');
 const uid='44444444-4444-4444-8444-444444444444';
 // A mail server that refuses the connection: a port that was just free.
 const {createServer}=await import('node:net');
 const closed=await new Promise<number>(r=>{const s=createServer().listen(0,'127.0.0.1',()=>{const p=(s.address() as any).port;s.close(()=>r(p));});});
 const said=console.error;const logged:string[]=[];console.error=(...a:unknown[])=>{logged.push(a.join(' '));};
 try{
  await signedIn(uid,'sess-support',{SMTP_HOST:'127.0.0.1',SMTP_PORT:String(closed),SMTP_USER:'u',SMTP_PASSWORD:'test',SMTP_FROM:'Clem <clem@example.test>'},async call=>{
   const sent=await call('support','POST',{category:'Report a bug',subject:'The page is blank',message:'It stays blank after I open a chat.'});
   assert.equal(sent.status,200);
   const reply=await sent.json();assert.equal(reply.ok,true);
   const {rows}=await pg.query<any>('SELECT * FROM clem_support WHERE owner_id=$1',[uid]);
   assert.equal(rows.length,1);assert.equal(rows[0].id,reply.id);assert.equal(rows[0].subject,'The page is blank');assert.equal(rows[0].message,'It stays blank after I open a chat.');
   assert.equal(rows[0].delivered,0,'marked as not emailed, so staff can tell');
  });
 }finally{console.error=said;}
 assert.ok(logged.some(l=>/Support notification was not delivered/.test(l)));
});
