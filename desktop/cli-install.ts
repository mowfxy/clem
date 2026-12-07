import {spawn} from 'node:child_process';
import {createHash,randomBytes} from 'node:crypto';
import {createReadStream,createWriteStream,existsSync} from 'node:fs';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {homedir,tmpdir} from 'node:os';
import {join} from 'node:path';

// Installs the official command-line tools Clem uses for Claude and Grok, so nobody has to open a terminal.
// Everything comes over HTTPS from the vendor's own domain at the moment the person clicks Install; nothing is bundled
// or redistributed. Each install is pinned to one version, and every file Clem runs is checked against a SHA-256
// written into Clem itself before it runs, so a changed or replaced download is refused rather than run:
//  - Claude Code: Clem downloads the pinned claude.exe itself (what Anthropic's install.ps1 does), checks it, and runs
//    its own `claude.exe install <version>`; no script runs.
//  - Grok: xAI's install.ps1 is downloaded and run only when it is byte-for-byte the script that was reviewed (its
//    SHA-256 is pinned), with the pinned version; afterwards grok.exe and its helpers must match their pinned SHA-256,
//    or they are removed and the install fails.
// Both install for the current user only (no administrator rights) into the locations below. Moving to a newer
// version means updating the pins here (scripts: `curl -sSL <url> | sha256sum`; Claude's checksums are in
// downloads.claude.ai/claude-code-releases/<version>/manifest.json; Grok's from hashing each pinned file).

export type CliKind = 'claude'|'grok';
type Arch = 'x64'|'arm64';
export const clis:Record<CliKind,{name:string;version:string;path:()=>string|undefined;terms:string}> = {
  claude:{name:'Claude Code',version:'2.1.332',terms:'https://www.anthropic.com/legal/consumer-terms',
    path:()=>process.env.USERPROFILE&&join(process.env.USERPROFILE,'.local','bin','claude.exe')},
  grok:{name:'Grok',version:'1.0.104',terms:'https://x.ai/legal/terms-of-service',
    path:()=>process.env.USERPROFILE&&join(process.env.USERPROFILE,'.grok','bin','grok.exe')},
};

/** Claude Code's Windows builds of the pinned version (sha256 from the version's manifest.json). */
export const CLAUDE_BUILDS:Record<Arch,{url:string;sha256:string}> = {
  x64:{url:`https://downloads.claude.ai/claude-code-releases/${clis.claude.version}/win32-x64/claude.exe`,sha256:'e6652f9170a07df45f1db3e0520f1df0f7b385181ff74f70f49398a67b5fd320'},
  arm64:{url:`https://downloads.claude.ai/claude-code-releases/${clis.claude.version}/win32-arm64/claude.exe`,sha256:'3e5f5a60279364592f2be7b35a7812f8474e5c8ac809203ceb0a4b12bcd02f32'},
};
/** xAI's install.ps1 as reviewed, and what it installs for the pinned version (either architecture). */
export const GROK_SCRIPT={url:'https://x.ai/cli/install.ps1',sha256:'9b01d1e9bdcc5a5e260eb29143dc5942e5c070fc22bb2f748ae0c2998fb0570a'};
export const GROK_FILES:Record<string,string[]> = {
  'grok.exe':['7c0bf422a27959e68bb6e9ef6edffe3320b75337b40d0f5b45996dc330ef1eb3','8ee57bdb6aaca2c38542292fc6a7352a6be392a25f753041550556e35de65cc4'],
  // The installer puts the same build in as agent.exe too.
  'agent.exe':['7c0bf422a27959e68bb6e9ef6edffe3320b75337b40d0f5b45996dc330ef1eb3','8ee57bdb6aaca2c38542292fc6a7352a6be392a25f753041550556e35de65cc4'],
  'grove.exe':['bc91b1a47abd43d4a796f6bdd08948733b1c5a3c90503b14b32491475921e330','b5eb7ec8bdd92a268dcd4591f2def4f7fa7db212cb124eaa1dc1374a421eb916'],
  'grove-fsmonitor.exe':['83017625d5c86decaf955bc939c097abb6b1cbe4d8044be3e2b9bc36154224ed','3fba20799bd35b1056f1566eb0080b96e6f09f45eba39bdf7c8e6a7433bb2b46'],
  'grove-credential.exe':['810295b62bd5a1fdb35b4aea906c72b03c77c5aa60ab6c7ea34b88d3bf8c870d','438f9ea6f8dcc0e8bfaa061dd2d9776fa46dbcc9ea724567b874eace028066aa'],
};

/** The installed program's full path when it exists, since Clem's PATH doesn't see a fresh install until it restarts. */
export function installedPath(kind:CliKind,fallback:string){const path=clis[kind].path();return path&&existsSync(path)?path:fallback;}

export const sha256File=(path:string)=>new Promise<string>((resolve,reject)=>{const hash=createHash('sha256');createReadStream(path).on('data',d=>hash.update(d)).on('end',()=>resolve(hash.digest('hex'))).on('error',reject);});

/** Downloads `url` to `file` and returns its SHA-256. */
export async function download(url:string,file:string,fetcher:typeof fetch=fetch){
  const response=await fetcher(url,{headers:{'user-agent':'Clem'},redirect:'follow'});
  if(!response.ok||!response.body)throw Error(`${url} answered ${response.status}`);
  const hash=createHash('sha256'),out=createWriteStream(file),reader=response.body.getReader();
  try{
    for(;;){const {done,value}=await reader.read();if(done)break;hash.update(value);if(!out.write(value))await new Promise<void>(r=>out.once('drain',()=>r()));}
  }finally{await new Promise<void>((resolve,reject)=>out.end((e?:Error|null)=>e?reject(e):resolve()));}
  return hash.digest('hex');
}

/** Whether the files Grok installed are the pinned build; the names that are not. Missing helpers are allowed (older
 *  or partial installs skip them), a missing grok.exe is not. */
export async function unverifiedGrokFiles(binDir:string){
  const wrong:string[]=[];
  for(const [name,hashes] of Object.entries(GROK_FILES)){
    const path=join(binDir,name);
    if(!existsSync(path)){if(name==='grok.exe')wrong.push(name);continue;}
    if(!hashes.includes(await sha256File(path).catch(()=>'')))wrong.push(name);
  }
  return wrong;
}

/** a >= b for x.y.z versions; false when a is unknown. */
export const newerOrSame=(a:string|undefined,b:string)=>{
  if(!a)return false;
  const x=a.split('.').map(Number),y=b.split('.').map(Number);
  for(let i=0;i<3;i++)if((x[i]||0)!==(y[i]||0))return (x[i]||0)>(y[i]||0);
  return true;
};
const grokVersion=()=>new Promise<string|undefined>((resolve)=>{
  const path=clis.grok.path();if(!path||!existsSync(path))return resolve(undefined);
  const child=spawn(path,['--version'],{windowsHide:true,stdio:['ignore','pipe','ignore']});let out='';
  const timer=setTimeout(()=>child.kill(),15_000);
  child.stdout.on('data',(d:Buffer)=>{out+=d;});child.on('error',()=>{clearTimeout(timer);resolve(undefined);});
  child.on('close',()=>{clearTimeout(timer);resolve(out.match(/\d+\.\d+\.\d+/)?.[0]);});
});

const running=new Map<CliKind,Promise<void>>();
const arch=():Arch=>/arm64/i.test(process.env.PROCESSOR_ARCHITEW6432||process.env.PROCESSOR_ARCHITECTURE||process.arch)?'arm64':'x64';
const offlineError=/could not be resolved|unable to connect|timed out|no such host|network|ENOTFOUND|ECONNRESET|ETIMEDOUT|fetch failed/i;

function runHidden(name:string,command:string,args:string[],env:NodeJS.ProcessEnv){
  return new Promise<{code:number|null;log:string}>((resolve,reject)=>{
    const child=spawn(command,args,{windowsHide:true,stdio:['ignore','pipe','pipe'],cwd:process.env.USERPROFILE||process.cwd(),env});
    let log='';const keep=(d:Buffer)=>{log=(log+d.toString()).slice(-4000);};
    child.stdout.on('data',keep);child.stderr.on('data',keep);
    const timer=setTimeout(()=>{child.kill();reject(Error(`${name} took too long to install. Check your internet connection and try again.`));},10*60_000);
    child.on('error',()=>{clearTimeout(timer);reject(Error(`${name} could not be started to install.`));});
    child.on('close',code=>{clearTimeout(timer);resolve({code,log});});
  });
}

/**
 * Installs the pinned version and resolves when it is in place; a second click joins the running install.
 * `update`: the daily check of an installed CLI; it does nothing when the installed build is already the pinned one.
 */
export function installCli(kind:CliKind,options:{update?:boolean}={}){
  const existing=running.get(kind);if(existing)return existing;
  const {name,version}=clis[kind];
  const job=(async()=>{
    // Already the pinned build, or newer from Grok's own updater: nothing to do (Clem never moves Grok backwards).
    if(kind==='grok'&&options.update&&(!(await unverifiedGrokFiles(join(homedir(),'.grok','bin'))).length||newerOrSame(await grokVersion(),version)))return;
    const work=await mkdtemp(join(tmpdir(),'clem-cli-'));
    try{
      let result:{code:number|null;log:string};
      if(kind==='claude'){
        const build=CLAUDE_BUILDS[arch()],exe=join(work,'claude.exe');
        const got=await download(build.url,exe).catch(e=>{throw Error(offlineError.test(String(e?.message||e))?`Couldn’t reach the ${name} download. Check your internet connection and try again.`:`${name} couldn’t be downloaded. Try again.`);});
        if(got!==build.sha256)throw Error(`The ${name} download didn’t match the version Clem expects, so it wasn’t run.`);
        result=await runHidden(name,exe,['install',version],process.env);
      }else{
        const script=join(work,'install.ps1');
        const got=await download(GROK_SCRIPT.url,script).catch(e=>{throw Error(offlineError.test(String(e?.message||e))?`Couldn’t reach the ${name} download. Check your internet connection and try again.`:`${name} couldn’t be downloaded. Try again.`);});
        if(got!==GROK_SCRIPT.sha256)throw Error(`${name}’s installer has changed since this version of Clem was made, so Clem didn’t run it. Update Clem, then install ${name} again.`);
        const env:NodeJS.ProcessEnv={...process.env,GROK_CHANNEL:'stable'};delete env.GROK_BIN_DIR;delete env.GROK_VERSION;
        result=await runHidden(name,'powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,'-Version',version],env);
        const binDir=join(homedir(),'.grok','bin'),wrong=await unverifiedGrokFiles(binDir);
        if(result.code===0&&wrong.length){
          // A Cursor CLI that took over the grok name keeps its own files; anything else that doesn't match is removed.
          if(!existsSync(join(homedir(),'.cursor','grok-switch.json')))
            for(const file of [...wrong,...(wrong.includes('grok.exe')?['agent.exe']:[])])await rm(join(binDir,file),{force:true}).catch(()=>{});
          throw Error(`The ${name} that was installed didn’t match the version Clem expects, so it was removed. Try again, or contact support@m4labs.xyz.`);
        }
      }
      if(result.code===0&&existsSync(clis[kind].path()||''))return;
      throw Error(offlineError.test(result.log)?`Couldn’t reach the ${name} download. Check your internet connection and try again.`:`${name} didn’t finish installing. Try again, or contact support@m4labs.xyz.`);
    }finally{await rm(work,{recursive:true,force:true}).catch(()=>{});}
  })().finally(()=>running.delete(kind));
  running.set(kind,job);return job;
}

/** Sign-in needs the vendor's own interactive screen, so it opens in a small titled window while the actual sign-in
 *  happens on the vendor's page in the browser. Clem checks `signedIn` every few seconds and closes the window itself
 *  as soon as the account is connected, so the person never has to deal with it. */
const signIns=new Set<string>();
/** Where a CLI's sign-in page may be opened by Clem itself: the vendor's own https sign-in hosts only. */
export function signInPageUrl(text:string,hosts:RegExp){
  const raw=text.trim().replace(/^"|"$/g,'').trim();
  try{const url=new URL(raw);return url.protocol==='https:'&&!url.username&&!url.password&&hosts.test(url.hostname)?url.href:null;}catch{return null;}
}

/** `page`: Clem opens the sign-in page in its own window instead of the default browser (the CLI's BROWSER is pointed
 *  at a tiny script that hands the address back). In the default browser an installed Claude desktop app took over
 *  claude.ai's sign-in, so the person ended up signed in to that app and the CLI was never authorised. Returns a closer. */
export async function signInWindow(options:{title:string;message:string;command:string;cwd?:string;env:NodeJS.ProcessEnv;signedIn:()=>Promise<boolean>;page?:{hosts:RegExp;open:(url:string)=>()=>void}}){
  // One window per account: clicking Sign in again while one is open leaves that one to finish.
  if(signIns.has(options.command))return {started:true};
  signIns.add(options.command);
  let handoff:string|undefined,closePage=()=>{};
  if(options.page){
    handoff=join(tmpdir(),'clem-signin-'+randomBytes(8).toString('hex'));
    await mkdir(handoff,{recursive:true});
    // %* keeps the quotes the CLI puts round the address, so the & in it stays literal for cmd.
    await writeFile(join(handoff,'open.cmd'),`@echo %*> "${join(handoff,'url.txt')}"\r\n`);
    options={...options,env:{...options.env,BROWSER:join(handoff,'open.cmd')}};
  }
  const cleanup=()=>{closePage();closePage=()=>{};if(handoff)void rm(handoff,{recursive:true,force:true}).catch(()=>{});};
  const quote=(s:string)=>s.replace(/'/g,"''");
  const script=`$Host.UI.RawUI.WindowTitle='${quote(options.title)}'; Write-Host ''; Write-Host '  ${quote(options.message)}' -ForegroundColor Cyan; Write-Host '  Clem closes this window when you are signed in.'; Write-Host ''; ${options.command}`;
  // The window is opened by Start-Process, not spawned directly: a spawned console gets Node's standard handles
  // (stdin is NUL), so PowerShell read end-of-input and closed at once, and the CLI, seeing no terminal, fell back to
  // a paste-the-code sign-in nobody could finish. Start-Process gives it a real console of its own.
  const encoded=Buffer.from(script,'utf16le').toString('base64');
  let pid:number;
  try{
    pid=await new Promise<number>((resolve,reject)=>{
      const launcher=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',`(Start-Process -FilePath powershell.exe -ArgumentList '-NoProfile','-NoExit','-EncodedCommand','${encoded}' -PassThru).Id`],
        {cwd:options.cwd,env:options.env,windowsHide:true,stdio:['ignore','pipe','pipe']});
      let output='';launcher.stdout.setEncoding('utf8');launcher.stdout.on('data',(part:string)=>{output+=part;});launcher.stderr.resume();
      const timer=setTimeout(()=>{launcher.kill();reject(Error('The sign-in window took too long to open. Try again.'));},20000);
      launcher.on('error',()=>{clearTimeout(timer);reject(Error('Windows PowerShell is needed to sign in.'));});
      launcher.on('close',()=>{clearTimeout(timer);const id=Number(output.trim());Number.isInteger(id)&&id>0?resolve(id):reject(Error('The sign-in window could not open. Try again.'));});
    });
  }catch(error){signIns.delete(options.command);cleanup();throw error;}
  const started=Date.now();
  const close=()=>spawn('taskkill.exe',['/PID',String(pid),'/T','/F'],{windowsHide:true,stdio:'ignore'}).on('error',()=>{});
  const open=()=>{try{process.kill(pid,0);return true;}catch{return false;}};
  // Each check starts the CLI, so checks space out (3 s, then up to 15 s) while the person takes their time.
  let wait=3000;
  const check=async()=>{
    // Closed by the person: the next click opens a new window.
    if(!open()){signIns.delete(options.command);cleanup();return;}
    if(Date.now()-started>15*60_000){close();signIns.delete(options.command);cleanup();return;}
    if(await options.signedIn().catch(()=>false)){close();signIns.delete(options.command);cleanup();return;}
    setTimeout(check,wait);wait=Math.min(15000,Math.round(wait*1.3));
  };
  setTimeout(check,4000);
  // The address arrives within a few seconds of the window opening; it is looked for for up to a minute.
  if(options.page&&handoff){
    const page=options.page,file=join(handoff,'url.txt');
    const look=async(tries:number)=>{
      const url=signInPageUrl(await readFile(file,'utf8').catch(()=>''),page.hosts);
      if(url&&signIns.has(options.command)){closePage=page.open(url);return;}
      if(tries>0&&signIns.has(options.command))setTimeout(()=>void look(tries-1),500);
    };
    void look(120);
  }
  return {started:true};
}
