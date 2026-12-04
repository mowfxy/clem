// Small Node scripts Clem runs on the VPS, inside the worker (desktop/engine/vps/cli.ts inWorker), for the AIs that
// aren't npm packages: Grok (xAI's own build) and Gemini (Google's Antigravity agent for other apps). The worker's
// image is node:22-slim, which has neither curl nor unzip, so Node fetches and unpacks them itself. Each script takes
// its folder as the first argument (`node -e SCRIPT <dir>`).

/**
 * Grok without curl or wget: the same files xAI's installer (https://x.ai/cli/install.sh) fetches, from the same address:
 * the stable version from x.ai/cli/stable, then grok-<version>-linux-<arch>.gz, unpacked to ~/.grok/downloads and linked
 * from ~/.grok/bin as the installer does (HOME is the worker's own, so this is never the server user's ~/.grok).
 */
export const GROK_FETCH = String.raw`
const fs=require("fs"),path=require("path"),zlib=require("zlib"),{Readable}=require("stream"),{pipeline}=require("stream/promises");
(async()=>{
  const arch={x64:"x86_64",arm64:"aarch64"}[process.arch];
  if(process.platform!=="linux"||!arch)throw Error("Grok needs a Linux server on x64 or Arm.");
  const base="https://x.ai/cli",home=path.join(process.env.HOME,".grok");
  const version=(await (await fetch(base+"/stable",{signal:AbortSignal.timeout(30000)})).text()).trim().split(/\s+/)[0];
  if(!/^\d+\.\d+\.\d+(-[A-Za-z0-9._]+)?$/.test(version))throw Error("xAI didn't say which Grok is current.");
  const r=await fetch(base+"/grok-"+version+"-linux-"+arch+".gz",{signal:AbortSignal.timeout(1800000)});
  if(!r.ok||!r.body)throw Error("the download failed ("+r.status+")");
  fs.mkdirSync(path.join(home,"downloads"),{recursive:true});fs.mkdirSync(path.join(home,"bin"),{recursive:true});
  const file=path.join(home,"downloads","grok-linux-"+arch),tmp=file+".tmp";
  let n=0;const cap=new (require("stream").Transform)({transform(c,_,cb){n+=c.length;n>600000000?cb(Error("the download is larger than expected")):cb(null,c);}});
  await pipeline(Readable.fromWeb(r.body),zlib.createGunzip(),cap,fs.createWriteStream(tmp));
  fs.chmodSync(tmp,0o755);fs.renameSync(tmp,file);
  for(const name of["grok","agent"]){const link=path.join(home,"bin",name);fs.rmSync(link,{force:true});fs.symlinkSync(file,link);}
  console.log("Grok "+version+" installed.");
})().catch(e=>{console.error("Grok didn't install: "+e.message);process.exit(1);});
`;

/**
 * Gemini: Google's Antigravity agent as the Agent Client Protocol registry lists it for Linux (the same listing the
 * desktop reads), only when it is Google's own dl.google.com download of the version listed, and only when it matches
 * the listing's SHA-256. The two programs are unpacked into <dir> beside agy.json, which says how to start them.
 */
export const AGY_INSTALL = String.raw`
const fs=require("fs"),path=require("path"),zlib=require("zlib"),crypto=require("crypto"),{Readable,Transform}=require("stream"),{pipeline}=require("stream/promises");
const dir=process.argv[1];
const REGISTRY="https://raw.githubusercontent.com/agentclientprotocol/registry/main/antigravity-acp/agent.json";
async function unzip(file,out){
  const fd=fs.openSync(file,"r");
  try{
    const size=fs.fstatSync(fd).size,tail=Buffer.alloc(Math.min(size,65557));
    fs.readSync(fd,tail,0,tail.length,size-tail.length);
    const e=tail.lastIndexOf(Buffer.from([80,75,5,6]));
    if(e<0)throw Error("the download isn't a zip archive");
    const count=tail.readUInt16LE(e+10),cdSize=tail.readUInt32LE(e+12),cdOff=tail.readUInt32LE(e+16);
    const cd=Buffer.alloc(cdSize);fs.readSync(fd,cd,0,cdSize,cdOff);
    for(let i=0,p=0;i<count;i++){
      if(cd.readUInt32LE(p)!==0x02014b50)throw Error("the zip archive is damaged");
      const method=cd.readUInt16LE(p+10),packed=cd.readUInt32LE(p+20),nl=cd.readUInt16LE(p+28),xl=cd.readUInt16LE(p+30),kl=cd.readUInt16LE(p+32),local=cd.readUInt32LE(p+42);
      const name=cd.subarray(p+46,p+46+nl).toString("utf8");p+=46+nl+xl+kl;
      if(!/^[\w.-]+$/.test(name))continue;
      if(packed===0xffffffff||local===0xffffffff)throw Error("the zip archive is too large");
      const head=Buffer.alloc(30);fs.readSync(fd,head,0,30,local);
      const start=local+30+head.readUInt16LE(26)+head.readUInt16LE(28),target=path.join(out,name);
      const src=fs.createReadStream(file,{start,end:start+packed-1}),dst=fs.createWriteStream(target);
      if(method===8)await pipeline(src,zlib.createInflateRaw(),dst);else if(method===0)await pipeline(src,dst);else throw Error("the zip archive uses an unknown method");
      fs.chmodSync(target,0o755);
    }
  }finally{fs.closeSync(fd);}
}
(async()=>{
  const plat={x64:["linux-x86_64","x86_64"],arm64:["linux-aarch64","arm64"]}[process.arch];
  if(process.platform!=="linux"||!plat)throw Error("Gemini needs a Linux server on x64 or Arm.");
  const m=await (await fetch(REGISTRY,{signal:AbortSignal.timeout(30000)})).json();
  const v=String(m&&m.version||""),b=m&&m.distribution&&m.distribution.binary&&m.distribution.binary[plat[0]];
  if(!m||m.id!=="antigravity-acp"||!/^\d+\.\d+\.\d+$/.test(v)||!b)throw Error("Google's download isn't listed for this server.");
  const url=String(b.archive||""),sum=String(b.sha256||"").toLowerCase(),cmd=path.basename(String(b.cmd||""));
  if(url!=="https://dl.google.com/agy-extensions/releases/linux/agy-acp-server-"+v+"-linux-"+plat[1]+".zip"||!/^[0-9a-f]{64}$/.test(sum)||!/^[\w.-]+$/.test(cmd))throw Error("Google's download isn't listed as expected.");
  let have={};try{have=JSON.parse(fs.readFileSync(path.join(dir,"agy.json"),"utf8"));}catch{}
  if(have.version===v&&fs.existsSync(path.join(dir,String(have.server))))return console.log("Gemini "+v+" is installed.");
  fs.mkdirSync(dir,{recursive:true});
  const stage=path.join(dir,".staging"),zip=stage+".zip";
  fs.rmSync(stage,{recursive:true,force:true});fs.mkdirSync(stage);
  try{
    const r=await fetch(url,{signal:AbortSignal.timeout(1800000)});
    if(!r.ok||!r.body||!/^https:\/\/([a-z0-9-]+\.)*(google\.com|gvt1\.com)\//.test(r.url))throw Error("the download failed ("+r.status+")");
    const hash=crypto.createHash("sha256");let n=0;
    await pipeline(Readable.fromWeb(r.body),new Transform({transform(c,_,cb){n+=c.length;if(n>1000000000)return cb(Error("the download is larger than expected"));hash.update(c);cb(null,c);}}),fs.createWriteStream(zip));
    if(hash.digest("hex")!==sum)throw Error("the download didn't match Google's checksum, so Clem did not install it");
    await unzip(zip,stage);
    if(!fs.existsSync(path.join(stage,cmd)))throw Error("the download is missing its program");
    for(const f of fs.readdirSync(stage)){fs.rmSync(path.join(dir,f),{force:true});fs.renameSync(path.join(stage,f),path.join(dir,f));}
    fs.writeFileSync(path.join(dir,"agy.json"),JSON.stringify({version:v,server:cmd,harness:"localharness_external",args:Array.isArray(b.args)?b.args.map(String):[]}));
    console.log("Gemini "+v+" installed.");
  }finally{fs.rmSync(zip,{force:true});fs.rmSync(stage,{recursive:true,force:true});}
})().catch(e=>{console.error("Gemini didn't install: "+e.message);process.exit(1);});
`;

/** Markers the sign-in helper prints on stdout. */
export const AGY_URL = "CLEM_SIGNIN_URL ", AGY_SIGNED_IN = "CLEM_SIGNED_IN";

/**
 * Starts Google's agent from <dir>/agy.json and asks it to sign in (ACP initialize, then authenticate with Google's own
 * sign-in, "oauth-personal"). `status` (the second argument): exits 0 when it is signed in and 1 the moment it wants
 * Google's sign-in page. `login`: prints that page (AGY_URL) and exits 0 once the agent's own address on the server got
 * Google's answer (AGY_SIGNED_IN). Its sign-in stays in GEMINI_HOME, the worker's own folder.
 */
export const AGY_HELPER = String.raw`
const {spawn}=require("child_process"),fs=require("fs"),path=require("path"),os=require("os");
const NL=String.fromCharCode(10),dir=process.argv[1],mode=process.argv[2]==="login"?"login":"status";
const cfg=JSON.parse(fs.readFileSync(path.join(dir,"agy.json"),"utf8"));
const home=process.env.GEMINI_HOME||path.join(os.homedir(),".gemini");
fs.mkdirSync(path.join(home,"antigravity-acp"),{recursive:true});
fs.writeFileSync(path.join(home,"antigravity-acp","settings.json"),JSON.stringify({auth:{type:"oauth-personal"}})+NL);
const base=process.env.CLEM_TMP||os.tmpdir();fs.mkdirSync(base,{recursive:true});
const tmp=fs.mkdtempSync(path.join(base,"agyc-"));
const MARK="__CLEM_ANTIGRAVITY_URL__",PRINTED="Open the following link to authenticate the ACP server: ";
const quote=s=>"'"+s.replace(/'/g,"'\"'\"'")+"'";
const browser=[process.execPath,"-e","process.stderr.write("+JSON.stringify(MARK)+"+JSON.stringify(process.argv[1])+String.fromCharCode(10),()=>process.exit(0))","--","%s"].map(quote).join(" ");
const env={...process.env,GEMINI_HOME:home,AGY_ACP_FORCE_FILE_STORAGE:"1",ANTIGRAVITY_HARNESS_PATH:path.resolve(dir,cfg.harness),PYTHONUNBUFFERED:"1",NO_COLOR:"1",BROWSER:browser,TMPDIR:tmp,TEMP:tmp,TMP:tmp};
for(const k of["GEMINI_API_KEY","GOOGLE_API_KEY","GOOGLE_CLOUD_PROJECT","GOOGLE_APPLICATION_CREDENTIALS","GOOGLE_GENAI_USE_VERTEXAI"])delete env[k];
const group=process.platform!=="win32";
const child=spawn(path.resolve(dir,cfg.server),cfg.args||[],{cwd:tmp,env,stdio:"pipe",detached:group});
let done=false,shown=false,out="",err="";
const end=(code,line)=>{
  if(done)return;done=true;if(line)console.log(line);
  try{group&&child.pid?process.kill(-child.pid,"SIGTERM"):child.kill();}catch{try{child.kill();}catch{}}
  setTimeout(()=>{try{fs.rmSync(tmp,{recursive:true,force:true});}catch{}process.exit(code);},500);
};
const send=(id,method,params)=>child.stdin.write(JSON.stringify({jsonrpc:"2.0",id,method,params})+NL);
child.stdin.on("error",()=>{});
child.stdout.setEncoding("utf8");
child.stdout.on("data",d=>{out+=d;let i;while((i=out.indexOf(NL))>=0){const l=out.slice(0,i).trim();out=out.slice(i+1);if(!l)continue;let m;try{m=JSON.parse(l);}catch{continue;}
  if(m.method&&m.id!==undefined){child.stdin.write(JSON.stringify({jsonrpc:"2.0",id:m.id,error:{code:-32601,message:"Not supported"}})+NL);continue;}
  if(m.id===1){if(m.error)end(3,"CLEM_ERROR "+String(m.error.message||""));else send(2,"authenticate",{methodId:"oauth-personal"});}
  else if(m.id===2)m.error?end(1,"CLEM_SIGNED_OUT "+String(m.error.message||"")):end(0,"CLEM_SIGNED_IN");
}});
child.stderr.setEncoding("utf8");
child.stderr.on("data",d=>{err=(err+d).slice(-40000);let i;while((i=err.indexOf(NL))>=0){const l=err.slice(0,i).trim();err=err.slice(i+1);
  let url="";if(l.startsWith(MARK)){try{url=String(JSON.parse(l.slice(MARK.length)));}catch{}}else if(l.startsWith(PRINTED))url=l.slice(PRINTED.length);
  if(!url)continue;
  if(mode==="status")end(1,"CLEM_SIGNED_OUT");else if(!shown){shown=true;console.log("CLEM_SIGNIN_URL "+url);}
}});
child.on("error",e=>end(3,"CLEM_ERROR "+e.message));
child.on("close",c=>end(3,"CLEM_ERROR the agent stopped ("+c+")"));
setTimeout(()=>end(2,"CLEM_ERROR timed out"),mode==="login"?900000:180000);
send(1,"initialize",{protocolVersion:1,clientCapabilities:{fs:{readTextFile:false,writeTextFile:false},terminal:false},clientInfo:{name:"clem",title:"Clem",version:"1"}});
`;
