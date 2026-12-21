import {createServer, type Server} from "node:http";
import {randomBytes} from "node:crypto";
import {Readable} from "node:stream";
import {driveQuery, driveTerms, viewFormat, type DriveHit} from "../core/drive-search.ts";
import {decodeEntities, isMediaType, parseCaptions, pickTrack, transcriptText, type CaptionTrack, type VideoCaptions} from "../core/captions.ts";

// Google Drive, live, under drive.file: Clem opens only what people choose in Google's own picker and the files it makes.
// It browses and searches those (with subfolders and thumbnails), reads text and streams files straight from Google with
// byte ranges so long videos seek instantly. Nothing is written to disk; the short-lived access token stays in the main
// process.
//
// Google grants a chosen folder by itself, not the files and subfolders already inside it. Whatever is chosen with it in
// the same pick (or later) shows up in its real place inside that folder; the rest of the folder stays out of Clem's reach.

const API = "https://www.googleapis.com/drive/v3/files";
const FOLDER = "application/vnd.google-apps.folder";
const RECONNECT = "Reconnect Google Drive once so Clem can save files into your folders.";
const CHOOSE = "Clem now opens only the Drive files and folders you choose. Reconnect Google Drive and choose them.";
const GONE = "Clem no longer has access to this Drive folder. Add it again in Settings → Connectors → Google Drive.";
/** The whole-Drive scope earlier builds asked for. A connection still holding it is asked to reconnect and choose. */
const FULL_SCOPE = "https://www.googleapis.com/auth/drive";
/** Grants that let Clem save into a chosen folder. */
const WRITE_SCOPES = ["https://www.googleapis.com/auth/drive.file", "https://www.googleapis.com/auth/drive"];
/** Why Google refused a save: missing permission on the connection (reconnect), or on the folder itself (shared read-only). */
const refusal = async (r: Response) => {
  const reason = String(((await r.json().catch(() => ({}))) as {error?:{errors?:{reason?:string}[]}}).error?.errors?.[0]?.reason || "");
  return /insufficientScopes|appNotAuthorized|insufficientPermissions|authError/i.test(reason) && !/insufficientFilePermissions|insufficientParentPermissions/i.test(reason)
    ? RECONNECT : /storageQuotaExceeded|quota/i.test(reason) ? "Your Google Drive is full." : "You can only view this Drive folder, so Clem cannot save into it.";
};
/** Why Google refused a read, when it is something other than this folder or file: the Drive API switched off for Clem's
 *  Google project, or a connection without access. Otherwise `fallback`. */
const unread = async (r: Response, fallback: string) => {
  const body = (await r.clone().json().catch(() => ({}))) as {error?:{errors?:{reason?:string}[];details?:{reason?:string}[]}};
  const reasons = [...(body.error?.errors||[]), ...(body.error?.details||[])].map(e => String(e.reason||"")).join(" ");
  if (/accessNotConfigured|SERVICE_DISABLED|API_DISABLED/i.test(reasons)) return "Google Drive is switched off for Clem on Google's side right now, so Drive can't be read. Try again later.";
  if (r.status === 401 || /insufficientScopes|appNotAuthorized|authError/i.test(reasons)) return "Reconnect Google Drive in Settings → Connectors, then try again.";
  return fallback;
};
type Meta = {id:string;name:string;mimeType:string;size?:string;thumbnailLink?:string;webViewLink?:string;modifiedTime?:string;iconLink?:string;videoMediaMetadata?:{durationMillis?:string};shortcutDetails?:{targetId?:string;targetMimeType?:string}};
const SHORTCUT = "application/vnd.google-apps.shortcut";
// Drive's own video player reads playback details (including its caption tracks) from this service, with this public
// browser key. It is not a documented API, so every step below falls back quietly.
const PLAYBACK = "https://content-workspacevideo-pa.googleapis.com/v1/drive/media";
const PLAYER_KEY = "AIzaSyDVQw45DwoYh632gvsP5vPDqEKvb-Ywnb8";
const CAPTION_FILE = /\.(srt|vtt|sbv|ttml|dfxp|xml|txt)$/i;
const untimed = (f: Meta) => /\.txt$/i.test(f.name) || f.mimeType.startsWith("application/vnd.google-apps.");
/** A Drive shortcut stands for what it points to: a shortcut to a folder opens that folder, one to a file opens the file. */
const resolve = <T extends Meta>(f: T): T => f.mimeType === SHORTCUT && f.shortcutDetails?.targetId && f.shortcutDetails.targetMimeType
  ? { ...f, id: f.shortcutDetails.targetId, mimeType: f.shortcutDetails.targetMimeType, size: undefined, thumbnailLink: f.shortcutDetails.targetMimeType === FOLDER ? undefined : f.thumbnailLink }
  : f;
/** A file or folder as the app shows it. `path` is the subfolder it sits in, inside a linked folder. `inside` (folders
 *  in Clem's access list) is how many items in it Clem can open. */
export type DriveItem = {id:string;name:string;mimeType:string;size?:number;modified?:string;thumbnail?:boolean;durationMs?:number;path?:string;folder?:boolean;inside?:number};
const FIELDS = "id,name,mimeType,size,modifiedTime,thumbnailLink,hasThumbnail,webViewLink,iconLink,videoMediaMetadata(durationMillis),shortcutDetails(targetId,targetMimeType)";
const quote = (s: string) => "'" + s.replace(/\\/g, "\\\\").replace(/'/g, "\\'") + "'";
const OFFLINE = "Clem couldn't reach Google Drive. Check your connection and try again.";
const wait = (ms: number) => new Promise((go) => setTimeout(go, ms));
/** A dropped connection or a timeout, rather than an answer from the server. */
const unreached = (e: unknown) => e instanceof TypeError || /^(TimeoutError|AbortError)$/.test((e as Error)?.name || "") || /fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket|network/i.test(String((e as Error)?.message || e));
/** Google asks for a moment: 429, a 5xx, or a 403 whose reason is a rate limit. */
const busy = async (r: Response) => r.status === 429 || r.status >= 500 ||
  (r.status === 403 && /rateLimitExceeded|userRateLimitExceeded|backendError/i.test(await r.clone().text().catch(() => "")));
/**
 * One request, tried again (up to four times in all, waiting longer each time) when the connection drops, it times out or
 * Google is briefly busy. A fresh timeout is made for each try, so one slow answer does not use up the others.
 */
async function sturdy(fetcher: typeof fetch, url: string, init: RequestInit & {timeout?: number} = {}): Promise<Response> {
  const {timeout, ...rest} = init;
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetcher(url, {...rest, ...(timeout ? {signal: AbortSignal.timeout(timeout)} : {})});
      if (attempt < 3 && await busy(r)) { void r.body?.cancel().catch(() => {}); await wait(500 * 3 ** attempt); continue; }
      return r;
    } catch (error) {
      if (!unreached(error)) throw error;
      if (attempt >= 3) throw Object.assign(Error(OFFLINE), {code: "offline"});
      await wait(500 * 3 ** attempt);
    }
  }
}
const item = (f: Meta & {hasThumbnail?:boolean}, path?: string): DriveItem => ({
  id: f.id, name: f.name, mimeType: f.mimeType, size: f.size ? Number(f.size) : undefined, modified: f.modifiedTime,
  thumbnail: !!f.thumbnailLink || !!f.hasThumbnail, durationMs: f.videoMediaMetadata?.durationMillis ? Number(f.videoMediaMetadata.durationMillis) : undefined,
  ...(path ? {path} : {}), ...(f.mimeType === FOLDER ? {folder: true} : {}),
});

export class DriveLive {
  private cached: {token:string;until:number;scope:string}|null = null;
  private meta = new Map<string, Meta>();
  private session:()=>Promise<string|null>;
  private fetcher:typeof fetch;
  private service:string;
  private known: {connected:boolean;at:number}|null = null;
  private trees = new Map<string, {at:number;items:DriveItem[];folders:string[]}>();
  constructor(session:()=>Promise<string|null>,fetcher:typeof fetch=fetch,service="https://clem.m4labs.xyz"){this.session=session;this.fetcher=fetcher;this.service=service;}

  /** null means Drive isn't connected for this account. */
  private async token(force=false):Promise<string|null>{
    if(!force&&this.cached&&Date.now()<this.cached.until)return this.cached.token;
    // A folder read starts many requests at once; they share one token request instead of each asking for its own.
    if(!force&&this.asking)return this.asking;
    const asking=this.fresh().finally(()=>{if(this.asking===asking)this.asking=null;});
    this.asking=asking;
    return asking;
  }
  private asking:Promise<string|null>|null=null;
  private async fresh():Promise<string|null>{
    const session=await this.session();if(!session)return null;
    // A sign-out or account switch during this request must not leave the previous person's token behind.
    const generation=this.generation;
    const r=await sturdy(this.fetcher,this.service+"/api/drive/token",{headers:{Authorization:"Bearer "+session,Origin:this.service},redirect:"error",timeout:20000});
    if(r.status===400||r.status===404||r.status===401||r.status===500){const body=await r.json().catch(()=>({}));if(/connect google drive|reconnect|expired/i.test(body.error||"")){if(generation===this.generation){this.cached=null;this.known={connected:false,at:Date.now()};}return null;}throw Error(body.error||"Google Drive is unavailable right now.");}
    if(!r.ok)throw Error("Google Drive is unavailable right now.");
    const {accessToken,expiresIn,scope}=await r.json();
    if(generation!==this.generation)throw Error("The account changed. Try again.");
    this.cached={token:accessToken,until:Date.now()+Math.max(60,Number(expiresIn)-120)*1000,scope:typeof scope==="string"?scope:""};
    this.known={connected:true,at:Date.now()};
    return accessToken;
  }
  private async google(url:string,init:RequestInit&{timeout?:number}={},retry=true):Promise<Response>{
    const token=await this.token();if(!token)throw Object.assign(Error("Connect Google Drive in Settings → Connectors first."),{code:"not_connected"});
    const r=await sturdy(this.fetcher,url,{...init,headers:{...(init.headers as Record<string,string>||{}),Authorization:"Bearer "+token}});
    if(r.status===401&&retry){this.cached=null;return this.google(url,init,false);}
    return r;
  }
  /** A read-only connection cannot add to a folder; it says so up front instead of letting Google refuse the file.
   *  An unknown scope (older service) is let through. */
  private async canWrite(){
    const full=()=>{const scope=this.cached?.scope||"";return !scope||scope.split(/\s+/).some(s=>WRITE_SCOPES.includes(s));};
    await this.token();
    // A reconnect since the token was cached shows only in a fresh one.
    if(!full())await this.token(true);
    if(!full())throw Object.assign(Error(RECONNECT),{code:"reconnect"});
  }
  /** A connection made when Clem asked for the whole Drive is asked to reconnect, so what Clem opens is only what was
   *  chosen. An unknown scope (older service) is let through. */
  private async canBrowse(){
    const whole=()=>(this.cached?.scope||"").split(/\s+/).includes(FULL_SCOPE);
    // Asked again at most once a minute: a linked folder is listed on every message, and each asked the service anew.
    if(whole()&&Date.now()-this.wholeAt>=60_000){await this.token(true);this.wholeAt=whole()?Date.now():0;}
    if(whole())throw Object.assign(Error(CHOOSE),{code:"reconnect"});
  }
  private wholeAt=0;
  /** Items taken out of Clem's access (kept with the account), read again after a minute or any change. */
  private hiddenIds:{at:number;ids:Set<string>}|null=null;
  private async hidden():Promise<Set<string>>{
    if(this.hiddenIds&&Date.now()-this.hiddenIds.at<60_000)return this.hiddenIds.ids;
    const generation=this.generation;
    const session=await this.session();if(!session)return new Set();
    const r=await sturdy(this.fetcher,this.service+"/api/drive/hidden",{headers:{Authorization:"Bearer "+session,Origin:this.service},redirect:"error",timeout:15000}).catch(()=>null);
    // An older service without the list, or a brief failure, hides nothing rather than blocking Drive.
    const ids=new Set(r?.ok?(((await r.json().catch(()=>({}))) as {hidden?:string[]}).hidden||[]):this.hiddenIds?[...this.hiddenIds.ids]:[]);
    if(generation===this.generation)this.hiddenIds={at:Date.now(),ids};
    return ids;
  }
  /** Takes items out of Clem's access (`hide`) or gives them back (`show`). */
  async setHidden({hide,show}:{hide?:string[];show?:string[]}){
    const session=await this.session();if(!session)throw Error("Sign in to Clem again.");
    const r=await sturdy(this.fetcher,this.service+"/api/drive/hidden",{method:"PUT",headers:{Authorization:"Bearer "+session,Origin:this.service,"Content-Type":"application/json"},body:JSON.stringify({hide,show}),redirect:"error",timeout:15000});
    if(!r.ok)throw Error(((await r.json().catch(()=>({}))) as {error?:string}).error||"Clem could not change its Drive access. Try again.");
    const {hidden}=await r.json() as {hidden:string[]};
    this.hiddenIds={at:Date.now(),ids:new Set(hidden)};this.trees.clear();
    return {ok:true};
  }
  /** What was chosen in Google's picker for this request; not done while the person is still choosing. */
  async picked(request:string):Promise<{done:boolean;files:DriveItem[]}>{
    const session=await this.session();if(!session)return {done:false,files:[]};
    const r=await sturdy(this.fetcher,this.service+"/api/drive/picked?request="+encodeURIComponent(request),{headers:{Authorization:"Bearer "+session,Origin:this.service},redirect:"error",timeout:20000});
    if(!r.ok)return {done:false,files:[]};
    const body=await r.json() as {done?:boolean;ids?:string[]};
    if(!body.done)return {done:false,files:[]};
    // The picker gave a new grant (and may have given back removed items); what was cached predates it.
    this.cached=null;this.trees.clear();this.hiddenIds=null;
    let refused="";
    const files=(await Promise.all((body.ids||[]).slice(0,60).map(async id=>{
      const m=await this.google(`${API}/${encodeURIComponent(id)}?supportsAllDrives=true&fields=${encodeURIComponent(FIELDS)}`,{timeout:20000});
      if(!m.ok){refused=await unread(m,"Google Drive could not open what you chose. Try choosing it again.");return null;}
      const f=resolve(await m.json() as Meta);this.meta.set(f.id,f);return item(f);
    }))).filter((f):f is DriveItem=>!!f);
    // Something was chosen but none of it opens: say why, rather than acting as if nothing was chosen.
    if(refused&&!files.length&&body.ids?.length)throw Error(refused);
    return {done:true,files};
  }
  /**
   * Everything Clem can open, as the person chose it: each chosen item at the top, unless what holds it was chosen too,
   * in which case it sits inside that folder. Folders say how many items inside them Clem can open.
   */
  async access():Promise<{connected:boolean;files:DriveItem[]}>{
    if(!await this.token())return {connected:false,files:[]};
    await this.canBrowse();
    const hidden=await this.hidden();
    const all=new Map<string,Meta&{parents?:string[]}>();
    let page:string|undefined;
    do{
      const url=new URL(API);
      url.search=new URLSearchParams({q:"trashed = false",pageSize:"1000",supportsAllDrives:"true",includeItemsFromAllDrives:"true",
        fields:`nextPageToken,files(${FIELDS},parents)`,...(page?{pageToken:page}:{})}).toString();
      const r=await this.google(url.href,{timeout:25000});
      if(!r.ok)throw Error(await unread(r,"Google Drive could not list what Clem can open."));
      const body=await r.json() as {files?:(Meta&{parents?:string[]})[];nextPageToken?:string};
      for(const f of body.files||[])all.set(f.id,f);
      page=body.nextPageToken;
    }while(page&&all.size<5000);
    // Removed items take what sits inside them along.
    const out=(f:Meta&{parents?:string[]},depth=0):boolean=>hidden.has(f.id)||(depth<20&&(f.parents||[]).some(p=>{const up=all.get(p);return !!up&&out(up,depth+1);}));
    const kept=[...all.values()].filter(f=>!out(f));
    const inside=new Map<string,number>();
    for(const f of kept)for(const p of f.parents||[])inside.set(p,(inside.get(p)||0)+1);
    const files=kept.filter(f=>!(f.parents||[]).some(p=>all.has(p))).map(raw=>{
      const f=resolve(raw);this.meta.set(f.id,f);
      return {...item(f),...(f.mimeType===FOLDER?{inside:inside.get(raw.id)||0}:{})};
    }).sort((a,b)=>Number(!!b.folder)-Number(!!a.folder)||a.name.localeCompare(b.name,undefined,{numeric:true,sensitivity:"base"}));
    return {connected:true,files};
  }
  async connected(){try{return !!await this.token();}catch{return false;}}
  /** The connection as last confirmed. A network hiccup keeps the last answer instead of asking to reconnect. */
  async state(refresh=false):Promise<{connected:boolean;checked:boolean;error?:string}>{
    if(!refresh&&this.known&&Date.now()-this.known.at<5*60_000)return {connected:this.known.connected,checked:true};
    try{const connected=!!await this.token(refresh);return {connected,checked:true};}
    catch(error){return this.known?{connected:this.known.connected,checked:true,error:(error as Error).message}:{connected:false,checked:false,error:(error as Error).message};}
  }
  private generation=0;
  /** Drops everything held for the signed-in person (token, connection state, folder trees, file details). */
  forget(){this.generation++;this.cached=null;this.asking=null;this.known=null;this.wholeAt=0;this.trees.clear();this.meta.clear();this.hiddenIds=null;}

  async search(question:string):Promise<{connected:boolean;files:DriveHit[]}>{
    if(!await this.token())return {connected:false,files:[]};
    await this.canBrowse();
    const url=new URL(API);
    url.search=new URLSearchParams({q:driveQuery(question),pageSize:"12",supportsAllDrives:"true",includeItemsFromAllDrives:"true",
      fields:`files(${FIELDS},parents)`}).toString();
    const r=await this.google(url.href,{timeout:20000});
    if(!r.ok)throw Error(await unread(r,"Google Drive search failed. Try again."));
    const hidden=await this.hidden();
    const files=(((await r.json()).files||[]) as (Meta&{parents?:string[]})[]).filter(f=>!hidden.has(f.id)&&!(f.parents||[]).some(p=>hidden.has(p))).map(resolve).filter(f=>f.mimeType!==SHORTCUT&&f.mimeType!==FOLDER);
    for(const f of files)this.meta.set(f.id,f);
    const hits:DriveHit[]=files.map(f=>({id:f.id,name:f.name,mimeType:f.mimeType,modified:f.modifiedTime,size:f.size?Number(f.size):undefined,durationMs:f.videoMediaMetadata?.durationMillis?Number(f.videoMediaMetadata.durationMillis):undefined}));
    // A short excerpt of the best text matches helps the model pick the right file.
    await Promise.all(hits.slice(0,4).map(async h=>{h.excerpt=await this.excerpt(h).catch(()=>undefined);}));
    return {connected:true,files:hits};
  }

  /** One page of a folder, folders first; "access" (the default) is everything Clem can open, as chosen; or a search
   *  across what Clem can open. */
  async list({folder="access",page,query,kind="all"}:{folder?:string;page?:string;query?:string;kind?:"all"|"folders"}={}):Promise<{connected:boolean;files:DriveItem[];next?:string}>{
    if(!(query||"").trim()&&folder==="access")return this.access().then(r=>kind==="folders"?{...r,files:r.files.filter(f=>f.folder)}:r);
    if(!await this.token())return {connected:false,files:[] as DriveItem[]};
    await this.canBrowse();
    const hidden=await this.hidden();
    if(hidden.has(folder))throw Error(GONE);
    const clauses=["trashed = false"];
    const words=(query||"").trim();
    if(words)clauses.push(`name contains ${quote(words.slice(0,100))}`);
    else if(folder==="shared")clauses.push("sharedWithMe = true");
    else clauses.push(`${quote(folder)} in parents`);
    if(kind==="folders")clauses.push(`(mimeType = '${FOLDER}' or mimeType = '${SHORTCUT}')`);
    const url=new URL(API);
    url.search=new URLSearchParams({q:clauses.join(" and "),pageSize:"100",supportsAllDrives:"true",includeItemsFromAllDrives:"true",
      ...(words?{}:{orderBy:"folder,name_natural"}),fields:`nextPageToken,files(${FIELDS})`,...(page?{pageToken:page}:{})}).toString();
    const r=await this.google(url.href,{timeout:20000});
    if(!r.ok)throw Error(r.status===404?"This Drive folder is no longer available.":await unread(r,"Google Drive could not list these files."));
    const body=await r.json() as {files?:Meta[];nextPageToken?:string};
    const resolved=(body.files||[]).filter(f=>!hidden.has(f.id)).map(resolve).filter(f=>f.mimeType!==SHORTCUT&&(kind!=="folders"||f.mimeType===FOLDER));
    for(const f of resolved)this.meta.set(f.id,f);
    const files=resolved.map(f=>item(f)).sort((a,b)=>Number(!!b.folder)-Number(!!a.folder));
    return {connected:true,files,next:body.nextPageToken};
  }

  /** Saves a new file into a Drive folder (resumable, so large files go too); the folder is read fresh next time. */
  async upload(folderId:string,name:string,type:string,data:Uint8Array){
    await this.canWrite();
    const mime=uploadType(type,name,data);
    const start=await this.google("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,modifiedTime",{
      method:"POST",timeout:30000,
      headers:{"Content-Type":"application/json; charset=UTF-8","X-Upload-Content-Type":mime,"X-Upload-Content-Length":String(data.length)},
      body:JSON.stringify({name:name.replace(/[\x00-\x1f]/g,"").slice(0,200),parents:[folderId],mimeType:mime}),
    });
    if(start.status===403)throw Error(await refusal(start));
    const session=start.headers.get("Location");
    if(!start.ok||!session)throw Error(start.status===404?"This Drive folder is no longer available.":"Google Drive did not accept the file.");
    const done=await this.fetcher(session,{method:"PUT",headers:{"Content-Type":mime},body:data as unknown as BodyInit,signal:AbortSignal.timeout(Math.max(120_000,data.length/50))});
    if(!done.ok)throw Error("Google Drive did not finish saving the file. Try again.");
    for(const [id,tree] of this.trees)if(id===folderId||tree.folders.includes(folderId))this.trees.delete(id);
    return await done.json() as {id:string;modifiedTime?:string};
  }

  /** The "Clem backups" folder in My Drive (desktop/backup-service.ts), made the first time it is needed. */
  async backupFolder(){
    await this.canWrite();
    const url=new URL(API);
    url.search=new URLSearchParams({q:`name = 'Clem backups' and mimeType = '${FOLDER}' and 'root' in parents and trashed = false`,fields:"files(id)",pageSize:"1"}).toString();
    const found=await this.google(url.href,{timeout:20000});
    if(!found.ok)throw Error(await unread(found,"Google Drive could not be read."));
    const id=((await found.json()) as {files?:{id:string}[]}).files?.[0]?.id;
    if(id)return id;
    const made=await this.google(`${API}?fields=id`,{method:"POST",timeout:20000,headers:{"Content-Type":"application/json; charset=UTF-8"},body:JSON.stringify({name:"Clem backups",mimeType:FOLDER,parents:["root"]})});
    if(made.status===403)throw Error(await refusal(made));
    if(!made.ok)throw Error("Google Drive did not make the Clem backups folder.");
    return ((await made.json()) as {id:string}).id;
  }
  /** The folder `name` in `parentId` ("root": My Drive), made when missing (the GUC copy: Clem/GUC/<course>/<week>). */
  async folderIn(parentId:string,name:string){
    await this.canWrite();
    const url=new URL(API);
    url.search=new URLSearchParams({q:`name = ${quote(name)} and mimeType = '${FOLDER}' and ${quote(parentId)} in parents and trashed = false`,fields:"files(id)",pageSize:"1",supportsAllDrives:"true",includeItemsFromAllDrives:"true"}).toString();
    const found=await this.google(url.href,{timeout:20000});
    if(!found.ok)throw Error(found.status===404?"This Drive folder is no longer available.":await unread(found,"Google Drive could not be read."));
    const id=((await found.json()) as {files?:{id:string}[]}).files?.[0]?.id;
    if(id)return id;
    const made=await this.google(`${API}?fields=id&supportsAllDrives=true`,{method:"POST",timeout:20000,headers:{"Content-Type":"application/json; charset=UTF-8"},body:JSON.stringify({name,mimeType:FOLDER,parents:[parentId]})});
    if(made.status===403)throw Error(await refusal(made));
    if(made.status===404)throw Error("This Drive folder is no longer available.");
    if(!made.ok)throw Error("Google Drive did not make the folder.");
    for(const [id,tree] of this.trees)if(id===parentId||tree.folders.includes(parentId))this.trees.delete(id);
    return ((await made.json()) as {id:string}).id;
  }
  /** Backup files in a folder, newest first. */
  async backupFiles(folderId:string){
    const url=new URL(API);
    url.search=new URLSearchParams({q:`${quote(folderId)} in parents and name contains '.clembackup' and trashed = false`,fields:"files(id,name,size,createdTime)",pageSize:"200",orderBy:"createdTime desc"}).toString();
    const r=await this.google(url.href,{timeout:20000});
    if(!r.ok)throw Error(await unread(r,"Google Drive could not list your backups."));
    return (((await r.json()) as {files?:{id:string;name:string;size?:string;createdTime?:string}[]}).files||[]).map(f=>({id:f.id,name:f.name,size:Number(f.size||0),at:Date.parse(f.createdTime||"")||0}));
  }
  /** Uploads a file from disk in 8 MB pieces (resumable), so a large backup is never held in memory whole. */
  async uploadFile(folderId:string,name:string,path:string,mime="application/octet-stream"){
    await this.canWrite();
    const {open}=await import("node:fs/promises");
    const handle=await open(path,"r");
    try{
      const size=(await handle.stat()).size;
      const start=await this.google("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id",{
        method:"POST",timeout:30000,
        headers:{"Content-Type":"application/json; charset=UTF-8","X-Upload-Content-Type":mime,"X-Upload-Content-Length":String(size)},
        body:JSON.stringify({name:name.replace(/[\x00-\x1f]/g,"").slice(0,200),parents:[folderId],mimeType:mime}),
      });
      if(start.status===403)throw Error(await refusal(start));
      const session=start.headers.get("Location");
      if(!start.ok||!session)throw Error("Google Drive did not accept the backup.");
      const piece=8*1024*1024;
      for(let at=0;;){
        const length=Math.min(piece,size-at),bytes=Buffer.alloc(length);
        if(length)await handle.read(bytes,0,length,at);
        const r=await this.fetcher(session,{method:"PUT",headers:{"Content-Range":length?`bytes ${at}-${at+length-1}/${size}`:`bytes */${size}`},body:bytes as unknown as BodyInit,signal:AbortSignal.timeout(300_000)});
        if(r.ok)return await r.json() as {id:string};
        if(r.status!==308)throw Error(r.status===403?await refusal(r):"Google Drive did not finish saving the backup. Try again.");
        const range=/bytes=0-(\d+)/.exec(r.headers.get("Range")||"");
        at=range?Number(range[1])+1:at+length;
      }
    }finally{await handle.close();}
  }
  /** Downloads a Drive file to a path on this PC. */
  async downloadFile(id:string,path:string){
    const r=await this.google(`${API}/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`,{timeout:600_000});
    if(r.status===404)throw Error("That backup is no longer in Drive.");
    if(!r.ok||!r.body)throw Error(await unread(r,"Google Drive could not send the backup."));
    const [{createWriteStream},{pipeline}]=await Promise.all([import("node:fs"),import("node:stream/promises")]);
    await pipeline(Readable.fromWeb(r.body as import("node:stream/web").ReadableStream),createWriteStream(path));
  }

  /** A Drive video's name, type, size and length, for deciding whether a model can watch it (nothing is downloaded). */
  async video(id:string):Promise<{name:string;mime:string;size:number;durationSec?:number}>{
    const m=await this.info(id);
    const millis=Number(m.videoMediaMetadata?.durationMillis);
    return {name:m.name,mime:playableType(m.mimeType,m.name),size:Number(m.size)||0,...(millis>0?{durationSec:Math.round(millis/1000)}:{})};
  }
  /** Downloads a Drive video for a model to watch, stopping (and failing) past `limit` bytes so a wrong size can't fill the disk. */
  async downloadVideo(id:string,path:string,limit:number){
    if((await this.hidden()).has(id))throw Error("Clem no longer has access to this Drive file.");
    const r=await this.google(`${API}/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true&acknowledgeAbuse=false`,{timeout:600_000});
    if(!r.ok||!r.body)throw Error(r.status===403?"Google blocks downloads for this Drive video.":r.status===404?"This Drive video is no longer available.":"Google Drive could not send this video.");
    const [{createWriteStream},{pipeline},{Transform}]=await Promise.all([import("node:fs"),import("node:stream/promises"),import("node:stream")]);
    let got=0;
    const cap=new Transform({transform(chunk:Buffer,_,done){got+=chunk.length;done(got>limit?Error("This Drive video is larger than Gemini can watch at once."):null,chunk);}});
    try{await pipeline(Readable.fromWeb(r.body as import("node:stream/web").ReadableStream),cap,createWriteStream(path));}
    catch(error){const {rm}=await import("node:fs/promises");await rm(path,{force:true}).catch(()=>{});throw error;}
  }

  /** Replaces the contents of a file Clem saved to Drive earlier (after an approved edit), keeping its id, name and place. */
  async update(fileId:string,type:string,data:Uint8Array){
    await this.canWrite();
    const mime=uploadType(type,(await this.info(fileId).catch(()=>null))?.name||"",data);
    const start=await this.google(`https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=resumable&supportsAllDrives=true&fields=id,modifiedTime`,{
      method:"PATCH",timeout:30000,
      headers:{"Content-Type":"application/json; charset=UTF-8","X-Upload-Content-Type":mime,"X-Upload-Content-Length":String(data.length)},
      // The type goes with the new version too, so a file saved earlier under a wrong type is put right.
      body:JSON.stringify({mimeType:mime}),
    });
    if(start.status===404)throw Object.assign(Error("The file is no longer in Drive."),{code:"missing"});
    if(start.status===403)throw Error(await refusal(start));
    const session=start.headers.get("Location");
    if(!start.ok||!session)throw Error("Google Drive did not accept the change.");
    const done=await this.fetcher(session,{method:"PUT",headers:{"Content-Type":mime},body:data as unknown as BodyInit,signal:AbortSignal.timeout(Math.max(120_000,data.length/50))});
    if(!done.ok)throw Error("Google Drive did not finish saving the change. Try again.");
    this.trees.clear();
    return await done.json() as {id:string;modifiedTime?:string};
  }

  /** Renames a file or folder in Drive, in place. */
  async rename(fileId:string,name:string){
    await this.canWrite();
    const r=await this.google(`${API}/${fileId}?supportsAllDrives=true&fields=id,name,modifiedTime`,{method:"PATCH",timeout:20000,
      headers:{"Content-Type":"application/json; charset=UTF-8"},body:JSON.stringify({name:name.replace(/[\x00-\x1f]/g,"").slice(0,200)})});
    if(r.status===404)throw Error("The file is no longer in Drive.");
    if(r.status===403)throw Error(await refusal(r));
    if(!r.ok)throw Error("Google Drive did not rename the file.");
    this.trees.clear();this.meta.delete(fileId);
    return await r.json() as {id:string;name:string;modifiedTime?:string};
  }
  /** Moves a file or folder to another folder, both inside the linked folder `root` (never out of it, and a folder
   *  never into itself or one of its own subfolders). */
  async move(root:string,fileId:string,to:string){
    await this.canWrite();
    const tree=await this.tree(root,true);
    const moving=tree.items.find(i=>i.id===fileId);
    if(!moving||!(to===root||tree.folders.includes(to)))throw Error("That is not in the linked Drive folder.");
    const own=(moving.path?moving.path+" / ":"")+moving.name,target=to===root?"":(()=>{const f=tree.items.find(i=>i.id===to)!;return (f.path?f.path+" / ":"")+f.name;})();
    if(moving.folder&&(to===fileId||target===own||target.startsWith(own+" / ")))throw Error("A folder can't go inside itself.");
    const meta=await this.google(`${API}/${fileId}?supportsAllDrives=true&fields=parents`,{timeout:15000});
    if(meta.status===404)throw Error("The file is no longer in Drive.");
    if(!meta.ok)throw Error("Google Drive could not find the file.");
    const from=((await meta.json()) as {parents?:string[]}).parents||[];
    if(from.includes(to))return {ok:true};
    const r=await this.google(`${API}/${fileId}?supportsAllDrives=true&fields=id,modifiedTime&addParents=${encodeURIComponent(to)}&removeParents=${encodeURIComponent(from.join(","))}`,{method:"PATCH",timeout:20000,
      headers:{"Content-Type":"application/json; charset=UTF-8"},body:"{}"});
    if(r.status===404)throw Error("The file is no longer in Drive.");
    if(r.status===403)throw Error(await refusal(r));
    if(!r.ok)throw Error("Google Drive did not move the file.");
    this.trees.clear();
    return {ok:true};
  }
  /** Moves a file to Drive’s trash, where it can be restored for 30 days; nothing is deleted for good. */
  async trash(fileId:string){
    await this.canWrite();
    const r=await this.google(`${API}/${fileId}?supportsAllDrives=true&fields=id`,{method:"PATCH",timeout:20000,
      headers:{"Content-Type":"application/json; charset=UTF-8"},body:JSON.stringify({trashed:true})});
    if(r.status===403)throw Error(await refusal(r));
    if(!r.ok&&r.status!==404)throw Error("Google Drive did not move the file to the trash.");
    this.trees.clear();this.meta.delete(fileId);
    return {ok:true};
  }

  /** Everything inside a linked folder and its subfolders (5 levels, 1500 items), read live and kept for two minutes.
   *  A listing up to ten minutes old answers at once and is read again beside it, so a chat message never waits on
   *  Drive listing a whole folder tree; changes made here (upload, rename, move, trash) drop it. */
  async tree(folderId:string,refresh=false){
    const cached=this.trees.get(folderId);
    if(!refresh&&cached&&Date.now()-cached.at<120_000)return cached;
    if(!refresh&&cached&&Date.now()-cached.at<600_000){void this.relist(folderId).catch(()=>{});return cached;}
    return this.relist(folderId);
  }
  private listing=new Map<string,Promise<{at:number;items:DriveItem[];folders:string[]}>>();
  private relist(folderId:string){
    let run=this.listing.get(folderId);
    if(!run){run=this.listTree(folderId).finally(()=>this.listing.delete(folderId));this.listing.set(folderId,run);}
    return run;
  }
  private async listTree(folderId:string){
    const generation=this.generation;
    // Known not to be connected: said at once, and asked again beside it. Every message in a subject with a linked folder
    // waited a second or two for the service to say the same thing. Connecting (state(true)) is known straight away.
    if(this.known&&!this.known.connected&&Date.now()-this.known.at<5*60_000){
      if(Date.now()-this.known.at>=30_000)void this.token().catch(()=>{});
      throw Object.assign(Error("Connect Google Drive in Settings → Connectors first."),{code:"not_connected"});
    }
    if(!await this.token())throw Object.assign(Error("Connect Google Drive in Settings → Connectors first."),{code:"not_connected"});
    await this.canBrowse();
    const hidden=await this.hidden();
    if(hidden.has(folderId))throw Object.assign(Error(GONE),{code:"hidden"});
    const items:DriveItem[]=[],folders=[folderId],paths=new Map<string,string>([[folderId,""]]),seen=new Set([folderId]);
    let level=[folderId];
    for(let depth=0;depth<8&&level.length&&items.length<5000;depth++){
      const next:string[]=[];
      // Drive accepts several parents in one query, so a whole level is listed in a few requests.
      for(let i=0;i<level.length&&items.length<5000;i+=15){
        const group=level.slice(i,i+15);
        let page:string|undefined;
        do{
          const url=new URL(API);
          url.search=new URLSearchParams({q:`trashed = false and (${group.map(id=>`${quote(id)} in parents`).join(" or ")})`,pageSize:"200",supportsAllDrives:"true",includeItemsFromAllDrives:"true",
            fields:`nextPageToken,files(${FIELDS},parents)`,...(page?{pageToken:page}:{})}).toString();
          const r=await this.google(url.href,{timeout:25000});
          if(!r.ok)throw Error(r.status===404?"The linked Drive folder is no longer available.":await unread(r,"Google Drive could not list the linked folder."));
          const body=await r.json() as {files?:(Meta&{parents?:string[]})[];nextPageToken?:string};
          for(const raw of body.files||[]){
            const parent=raw.parents?.find(p=>paths.has(p))||group[0],path=paths.get(parent)||"";
            const f=resolve(raw);
            // A removed subfolder is skipped, and with it everything inside it.
            if(f.mimeType===SHORTCUT||seen.has(f.id)||hidden.has(raw.id)||hidden.has(f.id))continue;
            seen.add(f.id);
            this.meta.set(f.id,f);
            if(f.mimeType===FOLDER){paths.set(f.id,path?path+" / "+f.name:f.name);next.push(f.id);folders.push(f.id);}
            items.push(item(f,path));
          }
          page=body.nextPageToken;
        }while(page&&items.length<5000);
      }
      level=next;
    }
    const value={at:Date.now(),items,folders};
    if(generation===this.generation)this.trees.set(folderId,value);
    return value;
  }

  /**
   * What a question needs from a linked folder: every item (for browsing), plus the files that best match the
   * question, ranked by name and by Drive's own full-text index.
   */
  async folder(folderId:string,question="",refresh=false,limit=8){
    const tree=await this.tree(folderId,refresh);
    const files=tree.items.filter(i=>!i.folder);
    const terms=driveTerms(question);
    const score=new Map<string,number>();
    for(const f of files){const name=(f.path+" "+f.name).toLowerCase();const n=terms.reduce((s,t)=>s+(name.includes(t)?3:0),0);if(n)score.set(f.id,n);}
    if(terms.length){
      const text=terms.map(t=>`fullText contains ${quote(t)}`).join(" or ");
      // Drive's text search, a group of subfolders per request, all asked at once: every subfolder the listing found, so a
      // file deep in a large folder is found by what it says too, not only the ones in its first 60 subfolders.
      const groups:string[][]=[];
      for(let i=0;i<tree.folders.length&&i<600;i+=20)groups.push(tree.folders.slice(i,i+20));
      const found=await Promise.all(groups.map(async group=>{
        const url=new URL(API);
        url.search=new URLSearchParams({q:`trashed = false and (${text}) and (${group.map(id=>`${quote(id)} in parents`).join(" or ")})`,pageSize:"30",supportsAllDrives:"true",includeItemsFromAllDrives:"true",fields:"files(id)"}).toString();
        const r=await this.google(url.href,{timeout:15000}).catch(()=>null);
        return r?.ok?((await r.json().catch(()=>({}))).files||[]) as {id:string}[]:[];
      }));
      for(const f of found.flat())score.set(f.id,(score.get(f.id)||0)+2);
    }
    const hits:DriveHit[]=[...score.entries()].sort((a,b)=>b[1]-a[1]).slice(0,Math.max(1,Math.min(50,limit))).map(([id])=>files.find(f=>f.id===id)!).filter(Boolean)
      .map(f=>({id:f.id,name:f.name,mimeType:f.mimeType,modified:f.modified,size:f.size,durationMs:f.durationMs}));
    // No excerpts: the chat reads the hits it uses itself (src/drive/drive.ts driveSources), so fetching text here only delayed it.
    return {items:tree.items,hits,checked:tree.at};
  }

  private async excerpt(h:DriveHit){
    const text=await this.text(h.id,4000).catch(()=>undefined);
    return text?.slice(0,1500);
  }
  /** Text Drive can give directly: Google Docs, Slides and Sheets, and plain text files. Others return undefined. */
  async text(id:string,limit=2_000_000):Promise<string|undefined>{
    const m=await this.info(id);
    const google=/^application\/vnd\.google-apps\.(document|presentation|spreadsheet)$/.test(m.mimeType);
    const plain=/^text\/|json|csv|markdown/.test(m.mimeType)&&Number(m.size||0)<2_000_000;
    if(!google&&!plain)return undefined;
    const as=m.mimeType.endsWith("spreadsheet")?"text/csv":"text/plain";
    const r=await this.google(google?`${API}/${id}/export?mimeType=${encodeURIComponent(as)}`:`${API}/${id}?alt=media&supportsAllDrives=true`,{headers:plain?{Range:`bytes=0-${limit}`}:{},timeout:20000});
    if(!r.ok&&r.status!==206)return undefined;
    return (await r.text()).slice(0,limit);
  }
  private async info(id:string){
    if((await this.hidden()).has(id))throw Error("Clem no longer has access to this Drive file.");
    const known=this.meta.get(id);if(known)return known;
    const r=await this.google(`${API}/${id}?fields=${FIELDS}&supportsAllDrives=true`,{timeout:15000});
    if(!r.ok)throw Error("This Drive file is unavailable.");
    const m=await r.json() as Meta;this.meta.set(id,m);return m;
  }
  /** Streams a file (or Google Docs/Slides/Sheets as PDF), passing Range through so video can seek. */
  async media(id:string,range:string|null):Promise<Response>{
    const m=await this.info(id),format=viewFormat(m.mimeType);
    const r=await this.google(format.export?`${API}/${id}/export?mimeType=${encodeURIComponent(format.export)}`:`${API}/${id}?alt=media&supportsAllDrives=true&acknowledgeAbuse=false`,{headers:range&&!format.export?{Range:range}:{}});
    if(!r.ok&&r.status!==206)return Response.json({error:r.status===403?"This Drive file can't be opened here. Google may block downloads for it.":"This Drive file is unavailable."},{status:r.status===404?404:502});
    const headers=new Headers({"Content-Type":playableType(format.export||m.mimeType||r.headers.get("Content-Type")||"application/octet-stream",m.name),"Cache-Control":"no-store","Accept-Ranges":format.export?"none":"bytes","X-Clem-File-Name":encodeURIComponent(m.name+format.extension)});
    for(const h of ["Content-Length","Content-Range"]){const v=r.headers.get(h);if(v)headers.set(h,v);}
    return new Response(r.body,{status:r.status,headers});
  }
  /** Size and playable type of a file that can be read in byte ranges; null for Google formats, which are exported whole. */
  async stat(id:string):Promise<{size:number;type:string}|null>{
    const m=await this.info(id);
    return viewFormat(m.mimeType).export||!Number(m.size)?null:{size:Number(m.size),type:playableType(m.mimeType,m.name)};
  }
  /** Bytes start..end of a file, straight from Google. Errors carry the HTTP status the player should get. */
  async bytes(id:string,start:number,end:number):Promise<ReadableStream<Uint8Array>>{
    const r=await this.google(`${API}/${id}?alt=media&supportsAllDrives=true&acknowledgeAbuse=false`,{headers:{Range:`bytes=${start}-${end}`}});
    // A plain 200 is the whole file, which is only the right bytes when the range starts at 0.
    if(r.body&&(r.status===206||(r.status===200&&start===0)))return r.body;
    void r.body?.cancel();
    throw Object.assign(Error(r.status===403?"Google blocks downloads for this Drive file.":"This Drive file is unavailable."),{status:r.status===403||r.status===404?r.status:502});
  }
  /** Drive's thumbnail (needs the same sign-in), or 404 so the card falls back to its own poster. */
  async thumbnail(id:string,size=640):Promise<Response>{
    const m=await this.info(id).catch(()=>null);
    if(!m?.thumbnailLink)return new Response(null,{status:404});
    const r=await this.google(m.thumbnailLink.replace(/=s\d+$/,"=s"+size),{timeout:15000}).catch(()=>null);
    if(!r?.ok)return new Response(null,{status:404});
    return new Response(r.body,{headers:{"Content-Type":r.headers.get("Content-Type")||"image/jpeg","Cache-Control":"private, max-age=600"}});
  }
  /**
   * The captions of a Drive video or recording as a timestamped transcript: Drive's own caption tracks (uploaded or
   * automatic), else a caption or transcript file beside the video (same name, .srt/.vtt/.sbv/.txt or a Google Doc).
   * Never throws for a missing transcript: the reason comes back as `error`.
   */
  async captions(id:string,languages:string[]=["en"]):Promise<VideoCaptions>{
    const result:VideoCaptions={source:"drive",id,transcript:""};
    const r=await this.google(`${API}/${id}?fields=id,name,mimeType,parents,videoMediaMetadata(durationMillis)&supportsAllDrives=true`,{timeout:15000});
    if(!r.ok)return {...result,error:r.status===404?"This Drive file is no longer available.":"This Drive file couldn't be read."};
    const m=await r.json() as Meta&{parents?:string[]};
    Object.assign(result,{title:m.name,durationSec:m.videoMediaMetadata?.durationMillis?Math.round(Number(m.videoMediaMetadata.durationMillis)/1000):undefined});
    if(!isMediaType(m.mimeType))return {...result,error:"This Drive file isn't a video or a recording."};
    const own=await this.ownCaptions(id,languages).catch(()=>null);
    if(own)return {...result,...own};
    const beside=await this.captionFile(m.name,m.parents||[]).catch(()=>null);
    if(beside)return {...result,...beside};
    return {...result,error:"Google Drive has no captions for this video yet. Drive makes automatic captions for many videos a while after upload; you can also add a caption file (.srt or .vtt) in Drive with Manage caption tracks, or put one with the same name next to the video."};
  }
  /** Drive's own caption tracks, found the way Drive's player finds them. */
  private async ownCaptions(id:string,languages:string[]){
    const headers={Referer:"https://drive.google.com/"};
    // Signed in first (the person's own private videos), then as the public player (videos shared by link).
    const attempts=[()=>this.google(`${PLAYBACK}/${id}/playback`,{headers,timeout:15000}),()=>this.fetcher(`${PLAYBACK}/${id}/playback?key=${PLAYER_KEY}`,{headers,signal:AbortSignal.timeout(15000)})];
    let base="";
    for(const attempt of attempts){
      const r=await attempt().catch(()=>null);
      if(!r?.ok)continue;
      base=findUrl(await r.json().catch(()=>null))||"";
      if(base)break;
    }
    if(!base)return null;
    const get=async(url:string)=>{
      for(const signed of [false,true]){
        const r=await (signed?this.google(url,{headers,timeout:15000}):this.fetcher(url,{headers,signal:AbortSignal.timeout(15000)})).catch(()=>null);
        if(r?.ok)return r.text();
      }
      return "";
    };
    const withQuery=(extra:Record<string,string>)=>{const u=new URL(base);for(const [k,v] of Object.entries(extra))u.searchParams.set(k,v);if(!u.searchParams.get("v"))u.searchParams.set("v",id);return u.href;};
    const list=await get(withQuery({type:"list",hl:"en"}));
    const tracks:CaptionTrack[]=[...list.matchAll(/<track\b([^>]*)\/?>/g)].map(t=>{
      const a=(k:string)=>decodeEntities(new RegExp(`\\b${k}="([^"]*)"`).exec(t[1])?.[1]||"");
      const kind=a("kind"),name=a("name"),lang=a("lang_code");
      return {lang,name:a("lang_translated")||a("lang_original")||name||undefined,auto:kind==="asr",url:withQuery({type:"track",lang,name,...(kind?{kind}:{}),fmt:"vtt"})};
    }).filter(t=>t.lang);
    // No list (or an empty one): ask for the automatic track in the wanted languages directly.
    const tries:CaptionTrack[]=tracks.length?pickTrack(tracks,languages):[...new Set([...languages.map(l=>l.split(/[-_]/)[0]),"en"])].map(lang=>({lang,auto:true,url:withQuery({type:"track",lang,kind:"asr",fmt:"vtt"})}));
    for(const track of tries.slice(0,4)){
      const cues=parseCaptions(await get(track.url));
      if(cues.length)return {transcript:transcriptText(cues),language:track.name||track.lang,auto:track.auto};
    }
    return null;
  }
  /** A caption or transcript file next to the video: "Lecture 4.srt", "Lecture 4 transcript", "Lecture 4.en.vtt"… */
  private async captionFile(videoName:string,parents:string[]){
    const stem=videoName.replace(/\.[^.]+$/,"");
    if(!parents.length||stem.length<2)return null;
    const url=new URL(API);
    url.search=new URLSearchParams({q:`trashed = false and name contains ${quote(stem.slice(0,100))} and (${parents.slice(0,5).map(p=>`${quote(p)} in parents`).join(" or ")})`,pageSize:"30",supportsAllDrives:"true",includeItemsFromAllDrives:"true",fields:"files(id,name,mimeType,size)"}).toString();
    const r=await this.google(url.href,{timeout:15000});
    if(!r.ok)return null;
    const lower=stem.toLowerCase();
    const files=(((await r.json()).files||[]) as Meta[]).filter(f=>f.name.toLowerCase().startsWith(lower)&&!isMediaType(f.mimeType)&&Number(f.size||0)<5_000_000&&(CAPTION_FILE.test(f.name)||(f.mimeType==="application/vnd.google-apps.document"&&/transcript|captions?|subtitles?/i.test(f.name))))
      // Timed caption files before plain transcripts.
      .sort((a,b)=>Number(untimed(a))-Number(untimed(b)));
    for(const f of files.slice(0,3)){
      const doc=f.mimeType==="application/vnd.google-apps.document";
      const got=await this.google(doc?`${API}/${f.id}/export?mimeType=text%2Fplain`:`${API}/${f.id}?alt=media&supportsAllDrives=true`,{timeout:20000}).catch(()=>null);
      if(!got?.ok)continue;
      const raw=(await got.text()).slice(0,2_000_000);
      const cues=parseCaptions(raw);
      // A plain transcript has no times; it is still the words of the video.
      const transcript=cues.length?transcriptText(cues):/\.txt$/i.test(f.name)||doc?raw.replace(/\s+\n/g,"\n").trim():"";
      if(transcript)return {transcript,from:f.name};
    }
    return null;
  }
  async webLink(id:string){return (await this.info(id)).webViewLink||`https://drive.google.com/file/d/${id}/view`;}
}

/** The caption base URL anywhere in Drive's playback details (its field names have changed over time). */
export function findUrl(value:unknown,depth=0):string|undefined{
  if(!value||typeof value!=="object"||depth>8)return undefined;
  for(const [k,v] of Object.entries(value as Record<string,unknown>)){
    if(typeof v==="string"&&/^(timedText\w*Url|ttsurl)$/i.test(k)&&/^https:\/\//.test(v))return v;
    const inner=findUrl(v,depth+1);if(inner)return inner;
  }
  return undefined;
}

const BY_NAME: Record<string, string> = {
  pdf: "application/pdf", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml",
  mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", zip: "application/zip",
  txt: "text/plain", md: "text/markdown", csv: "text/csv", html: "text/html", json: "application/json",
};
/**
 * The type a file is saved to Drive as. A file kept on this PC can come with no type or a wrong one (a PDF labelled as
 * text), and Drive then shows its raw bytes as text, so what the bytes start with and the file's name come before
 * what the file says it is.
 */
export function uploadType(type: string, name: string, data: Uint8Array) {
  const given = type.split(";")[0].replace(/[^\w.+/-]/g, "").toLowerCase();
  const head = String.fromCharCode(...data.subarray(0, 8));
  if (head.startsWith("%PDF-")) return "application/pdf";
  if (head.startsWith("\x89PNG")) return "image/png";
  if (head.startsWith("\xff\xd8\xff")) return "image/jpeg";
  const byName = BY_NAME[name.toLowerCase().split(".").pop() || ""];
  // Word, PowerPoint and Excel files are zip archives underneath; their name says which.
  if (head.startsWith("PK\x03\x04") && byName && /officedocument|zip/.test(byName)) return byName;
  const generic = !given || given === "application/octet-stream" || given.startsWith("text/") && !!byName && !byName.startsWith("text/");
  return generic ? byName || given || "application/octet-stream" : given;
}

/** Chromium plays MP4/WebM/Ogg. Drive sometimes labels them generically, which makes <video> refuse to start. */
export function playableType(mime:string,name:string){
  if(mime&&mime!=="application/octet-stream"&&mime!=="video/*")return mime==="video/quicktime"&&/\.mp4$/i.test(name)?"video/mp4":mime;
  const ext=name.toLowerCase().split(".").pop()||"";
  return ({mp4:"video/mp4",m4v:"video/mp4",mov:"video/mp4",webm:"video/webm",ogv:"video/ogg",mp3:"audio/mpeg",m4a:"audio/mp4",wav:"audio/wav",ogg:"audio/ogg"} as Record<string,string>)[ext]||mime||"application/octet-stream";
}

const BLOCK = 1 << 20, RUN = 8, KEEP = 64;
type Pending = {promise: Promise<Uint8Array>; resolve: (b: Uint8Array) => void; reject: (e: unknown) => void};
const pending = (): Pending => { let resolve!: Pending["resolve"], reject!: Pending["reject"]; const promise = new Promise<Uint8Array>((y, n) => { resolve = y; reject = n; }); promise.catch(() => {}); return {promise, resolve, reject}; };

/**
 * Video and audio from Drive play through a private server on 127.0.0.1. Chromium's media player needs real HTTP
 * range responses to start and seek long files; a custom protocol can stall on them. Every URL carries a random
 * key made for this run, so no other program on the PC can use it.
 *
 * Before a long video shows its first frame Chromium opens dozens of range requests a few hundred KB apart, and each
 * one sent straight to Google waits half a second or more, so a lecture took minutes to start. Instead the file is
 * read from Google in 8 MiB runs into 1 MiB blocks held in memory (the last 64 MiB, never on disk), those nearby
 * requests are answered from memory, and the next run starts while the current one plays.
 *
 * Some recorders also write a video as thousands of small mdat boxes, and Chromium reads the header of every top-level
 * box of an MP4 before its first frame: hundreds of range requests across the whole file. See `layout`.
 */
export class DriveMediaServer {
  private server?: Server;
  private ready?: Promise<number>;
  private key = randomBytes(24).toString("hex");
  private drive: DriveLive;
  private allowed: () => Promise<boolean>;
  private blocks = new Map<string, Promise<Uint8Array>>();
  private layouts = new Map<string, Promise<{at: number; bytes: Uint8Array} | null>>();
  constructor(drive: DriveLive, allowed: () => Promise<boolean>) { this.drive = drive; this.allowed = allowed; }
  /** Block i of a file; a missing block starts a run from it up to the next block already held. */
  private block(id: string, size: number, i: number) {
    const key = id + ":" + i, held = this.blocks.get(key);
    if (held) { this.blocks.delete(key); this.blocks.set(key, held); return held; }
    // The opening run is short: a player that jumps straight to an index at the end shouldn't wait behind 8 MiB.
    const last = Math.ceil(size / BLOCK) - 1, run: Pending[] = [], most = i === 0 ? 2 : RUN;
    for (let j = i; j <= last && run.length < most && (j === i || !this.blocks.has(id + ":" + j)); j++) { const p = pending(); run.push(p); this.blocks.set(id + ":" + j, p.promise); }
    void this.fill(id, size, i, run);
    for (const old of this.blocks.keys()) { if (this.blocks.size <= KEEP) break; this.blocks.delete(old); }
    return run[0].promise;
  }
  private async fill(id: string, size: number, first: number, run: Pending[]) {
    const length = (k: number) => Math.min(BLOCK, size - (first + k) * BLOCK);
    let k = 0;
    try {
      const reader = (await this.drive.bytes(id, first * BLOCK, Math.min(size, (first + run.length) * BLOCK) - 1)).getReader();
      let buffer = new Uint8Array(length(0)), at = 0;
      while (k < run.length) {
        const {done, value} = await reader.read();
        if (done) throw Error("Drive stopped sending this file.");
        for (let off = 0; off < value.length && k < run.length;) {
          const take = Math.min(value.length - off, buffer.length - at);
          buffer.set(value.subarray(off, off + take), at); at += take; off += take;
          if (at === buffer.length) { run[k++].resolve(buffer); if (k < run.length) { buffer = new Uint8Array(length(k)); at = 0; } }
        }
      }
      void reader.cancel().catch(() => {});
    } catch (error) {
      for (; k < run.length; k++) { run[k].reject(error); if (this.blocks.get(id + ":" + (first + k)) === run[k].promise) this.blocks.delete(id + ":" + (first + k)); }
    }
  }
  private async read(id: string, size: number, at: number, length: number) {
    const out = new Uint8Array(length);
    for (let i = 0; i < length;) { const p = at + i, data = await this.block(id, size, Math.floor(p / BLOCK)), o = p % BLOCK, n = Math.min(length - i, data.length - o); out.set(data.subarray(o, o + n), i); i += n; }
    return out;
  }
  /**
   * When an MP4's index (moov) comes before its media and the file isn't fragmented, the first mdat is presented as
   * running to the end of the file. Every byte stays where the index says it is; the later mdat headers become unread
   * bytes inside the first one, so Chromium stops after one box instead of walking the whole file. Returns the bytes
   * to overwrite, or null to serve the file unchanged.
   */
  private layout(id: string, size: number) {
    let known = this.layouts.get(id);
    if (!known) this.layouts.set(id, known = (async () => {
      const header = async (at: number) => {
        const h = await this.read(id, size, at, Math.min(16, size - at)), v = new DataView(h.buffer);
        const type = String.fromCharCode(...h.subarray(4, 8)), large = v.getUint32(0) === 1;
        return {type, head: large ? 16 : 8, box: large ? Number(v.getBigUint64(8)) : v.getUint32(0)};
      };
      let moov = false;
      for (let at = 0, n = 0; at + 8 <= size && n < 16; n++) {
        const {type, head, box} = await header(at);
        if (box < head || at + box > size) return null;
        if (type === "moov") {
          for (let c = at + head, k = 0; c + 8 <= at + box && k < 64; k++) { const child = await header(c); if (child.type === "mvex") return null; if (child.box < child.head) return null; c += child.box; }
          moov = true;
        }
        if (type === "mdat") {
          if (!moov || at + box >= size) return null;
          const bytes = new Uint8Array(head === 16 ? 8 : 4), v = new DataView(bytes.buffer);
          if (head === 16) v.setBigUint64(0, BigInt(size - at)); else v.setUint32(0, size - at > 0xffffffff ? 0 : size - at);
          return {at: head === 16 ? at + 8 : at, bytes};
        }
        at += box;
      }
      return null;
    })().catch(() => { this.layouts.delete(id); return null; }));
    return known;
  }
  /** Answers one range request from the blocks, keeping the next run loading while the player reads. */
  private async stream(id: string, file: {size: number; type: string}, range: string | undefined, head: boolean, res: import("node:http").ServerResponse) {
    const {size} = file, m = /^bytes=(\d*)-(\d*)$/.exec(range || "");
    let start = 0, end = size - 1;
    if (m && m[1]) { start = Number(m[1]); if (m[2]) end = Math.min(end, Number(m[2])); }
    else if (m && m[2]) start = Math.max(0, size - Number(m[2]));
    if (start >= size || start > end) { res.writeHead(416, {"Content-Range": `bytes */${size}`}).end(); return; }
    const from = Math.floor(start / BLOCK), to = Math.floor(end / BLOCK);
    // The first block is awaited before answering, so a file Google refuses gets a real error status.
    await this.block(id, size, from);
    const fix = /mp4|quicktime/.test(file.type) ? await this.layout(id, size) : null;
    res.writeHead(m ? 206 : 200, {"Content-Type": file.type, "Content-Length": String(end - start + 1), "Accept-Ranges": "bytes", "Cache-Control": "no-store", ...(m ? {"Content-Range": `bytes ${start}-${end}/${size}`} : {})});
    if (head) { res.end(); return; }
    let closed = false; res.on("close", () => { closed = true; });
    for (let i = from; i <= to && !closed; i++) {
      const data = await this.block(id, size, i);
      // One Google connection gives 1-3 MB/s, so up to three runs load side by side ahead of the player.
      for (let ahead = i + RUN / 2; ahead <= Math.min(to, i + RUN / 2 + 2 * RUN); ahead += RUN) void this.block(id, size, ahead).catch(() => {});
      let chunk = data.subarray(i === from ? start - i * BLOCK : 0, i === to ? end - i * BLOCK + 1 : data.length);
      const at = i === from ? start : i * BLOCK;
      if (fix && fix.at < at + chunk.length && fix.at + fix.bytes.length > at) { chunk = chunk.slice(); fix.bytes.forEach((b, j) => { if (fix.at + j >= at && fix.at + j < at + chunk.length) chunk[fix.at + j - at] = b; }); }
      if (!res.write(chunk) && !closed) await new Promise<void>((go) => { const done = () => { res.off("drain", done); res.off("close", done); go(); }; res.on("drain", done); res.on("close", done); });
    }
    res.end();
  }
  private start() {
    if (this.ready) return this.ready;
    this.ready = new Promise<number>((resolve, reject) => {
      const server = createServer(async (req, res) => {
        try {
          const url = new URL(req.url || "/", "http://127.0.0.1");
          const match = /^\/drive\/([\w-]{10,150})$/.exec(url.pathname);
          if (req.method !== "GET" && req.method !== "HEAD" || !match || url.searchParams.get("k") !== this.key || !await this.allowed()) { res.writeHead(404).end(); return; }
          const file = await this.drive.stat(match[1]);
          if (file) { await this.stream(match[1], file, typeof req.headers.range === "string" ? req.headers.range : undefined, req.method === "HEAD", res); return; }
          const upstream = await this.drive.media(match[1], typeof req.headers.range === "string" ? req.headers.range : null);
          const headers: Record<string, string> = {};
          upstream.headers.forEach((value, name) => { if (name !== "x-clem-file-name") headers[name] = value; });
          res.writeHead(upstream.status, headers);
          if (req.method === "HEAD" || !upstream.body) { res.end(); return; }
          const body = Readable.fromWeb(upstream.body as never);
          req.on("close", () => body.destroy());
          body.on("error", () => res.destroy());
          body.pipe(res);
        } catch (error) { if (res.headersSent) res.destroy(); else res.writeHead((error as {status?: number}).status || 502).end(); }
      });
      server.on("error", reject);
      server.listen(0, "127.0.0.1", () => { this.server = server; resolve((server.address() as {port:number}).port); });
    });
    // A server that could not start is tried again on the next video, not refused for the rest of the run.
    this.ready.catch(() => { this.ready = undefined; });
    return this.ready;
  }
  async url(id: string) { return `http://127.0.0.1:${await this.start()}/drive/${id}?k=${this.key}`; }
  /** Drops media read for the previous account; the server keeps running. */
  forget() { this.blocks.clear(); this.layouts.clear(); }
  stop() { this.server?.close(); this.forget(); }
}
