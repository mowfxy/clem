import {spawn, type ChildProcessWithoutNullStreams} from 'node:child_process';
import {mkdir,readdir,readFile,rm,stat,writeFile} from 'node:fs/promises';
import {delimiter,join} from 'node:path';
import {existsSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {wellFormed} from './well-formed.ts';
import {installedPath,signInWindow} from './cli-install.ts';
import {SessionLost,UsageLimit,Transient,unsupportedFlag,MAX_CALLS} from './kinetra-turn.ts';
import {kinetraMcp,claudeMcpConfig,keepingAlive,NATIVE_NOTE,CLAUDE_TOOL,TOOL_TIMEOUT_SECONDS,TOOL_OUTPUT_TOKENS,type NativeCall} from './kinetra-mcp.ts';
import {liveText} from './live-reply.ts';

/**
 * Claude Code's arguments for one answer. Web search is its only built-in tool: it lets Claude find real, current
 * sources (such as YouTube videos) on the person's own plan. With `mcpConfig` (the path of a config file holding the endpoint and its token), Kinetra is a native
 * tool as well (desktop/kinetra-mcp.ts): it is the only MCP server loaded (--strict-mcp-config), it is allowed without a
 * prompt, and one reply may make as many calls as the tool loop allows. Safe mode is left out then, since it turns off
 * every MCP server; Claude Code runs in Clem's own configuration folder and workspace either way.
 */
export function claudeArgs(model:string,effort:string|undefined,session:{id:string;resume:boolean}|undefined,mcpConfig?:string,bare=false){
  const tools=mcpConfig
    ?['--tools','WebSearch','--allowedTools',`WebSearch,${CLAUDE_TOOL}`,'--mcp-config',mcpConfig,'--strict-mcp-config','--disable-slash-commands','--max-turns',String(MAX_CALLS+10)]
    // A side job (a memory note, a file name, a chat brief) is one reply from the text it is given: no tools, one turn.
    :bare?['--tools','','--disallowedTools','mcp__*','--strict-mcp-config','--disable-slash-commands','--max-turns','1','--safe-mode']
    :['--tools','WebSearch','--allowedTools','WebSearch','--disallowedTools','mcp__*','--max-turns','6','--safe-mode'];
  const args=['-p','--input-format','stream-json','--output-format','stream-json','--verbose','--include-partial-messages','--model',model,...tools,'--permission-prompts','none'];
  // A tool loop keeps one Claude Code session across its steps: later steps send only the new results and Claude Code supplies the history.
  args.push(...(session?(session.resume?['--resume',session.id]:['--session-id',session.id]):['--no-session-persistence']));
  if(effort)args.push('--effort',effort);
  return args;
}
/**
 * Claude Code's own tools that an answer in a working folder keeps (desktop/ai-workspace.ts): reading, searching and
 * writing files, the web, and its task list for long work. Left out: anything that runs commands or code, subagents,
 * schedules, notifications, worktrees, artifacts, the browser and computer use. (Older and newer Claude Code name the
 * task list differently; a name this one does not know is ignored.)
 */
export const CLAUDE_CLI_TOOLS='Read,Write,Edit,Glob,Grep,WebSearch,WebFetch,TodoWrite,TaskCreate,TaskUpdate,TaskList,TaskGet,ToolSearch';
/** With a writer (claudeWriters), the tool that starts it too ("Task" in older Claude Code, "Agent" in newer). */
export const CLAUDE_AGENT_TOOLS='Task,Agent';
/** The tools a writer has: its own file tools, the web and Kinetra. It starts no further subagents. */
const WRITER_TOOLS=['Read','Write','Edit','Glob','Grep','WebSearch','WebFetch','ToolSearch',CLAUDE_TOOL];
export const WRITER='clem-writer';
/**
 * Claude Code's subagent for one document of several (--agents, one file per answer). A request for a document per
 * lecture used to read every lecture into one conversation, and every later step re-read all of them; a writer reads
 * only its own sources, so each step carries a third of that, and the documents are written side by side. It has the
 * same rules, tool guide and recipes as the answer itself (`prompt`), and reports back in a few lines.
 */
export function claudeWriters(prompt:string){
  return JSON.stringify({[WRITER]:{
    description:'Writes ONE complete document (pdf or docx) for the person from given source files, at full depth, and makes it with Kinetra. Use one per document when a request needs two or more documents; start them together.',
    prompt:`${prompt}\n\nYOU ARE A CLEM DOCUMENT WRITER: Clem's main assistant started you for ONE document. Your task says what the person asked (word for word), which document you write, its sources and its draft file. Read those sources yourself (open each PDF and read its pages as drawn, several page ranges at once), check every number with Kinetra, write the draft at full depth (everything the request and the sources call for; nothing summarised away), make the file with one pdf or docx request (with its "plan" and a check after every worked example), look at what comes back and fix what is wrong; until the result says every planned part is written, keep writing. Then reply in a few lines: the file's id and name, what it covers, and anything you could not do. The document is for the person, not for the assistant.`,
    tools:WRITER_TOOLS,model:'inherit'}});
}
/** What the answer itself is told about its writers (the guide in its prompt explains documents; this, when to delegate). */
export const WRITERS_NOTE=`SEVERAL DOCUMENTS: when the request needs two or more documents (one per lecture, chapter or file), give each one to a ${WRITER} subagent and start them all in the same turn (parallel calls), rather than reading every source yourself: each writer reads only its own sources, so the work is faster and uses far less of the person's plan. Tell each writer: the person's request word for word, the one document it writes (title, kind, everything it must cover), its source files (paths in your working folder) and pages, and its draft file (in your drafts folder, one file each). Read a source yourself only as far as you need to divide the work. When the writers finish, check each report (the file was made, nothing was left out), then answer the person. When Clem says a writer's document is unfinished (planned sections missing or a stub, worked examples without a check), start a new ${WRITER} for just that: its draft file, what is missing, and the sources and pages those parts come from. Never read a writer's sources yourself to finish its document. One document: write it yourself.`;
/**
 * Claude Code as itself, for an answer with tools: its own system prompt (Clem's rules are appended to it), its own
 * file tools working in the conversation's folder, and Kinetra as its one MCP server. --restricted removes every tool
 * that runs commands or code, keeps the file tools inside the working directories (the folder and `addDirs`), and
 * ignores the person's own Claude Code settings; `settingsFile` adds the rules for this answer (linked folders are
 * read-only). acceptEdits lets it write in its folder without asking; anything else that would ask is refused.
 */
/** `steady`: Claude Code's per-machine sections (this chat's folder, its environment and git status) go in the first
 *  message instead of its system prompt, so that prompt is the same in every chat and its prompt cache serves them all. */
export function claudeCliArgs(model:string,effort:string|undefined,session:{id:string;resume:boolean}|undefined,{mcpConfig,addDirs=[],settingsFile,agentsFile,steady=true}:{mcpConfig?:string;addDirs?:string[];settingsFile?:string;agentsFile?:string;steady?:boolean}={}){
  const args=['-p','--input-format','stream-json','--output-format','stream-json','--verbose','--include-partial-messages','--model',model,...(steady?[STEADY_PROMPT]:[]),
    '--restricted','--no-chrome','--strict-mcp-config','--tools',agentsFile?CLAUDE_CLI_TOOLS+','+CLAUDE_AGENT_TOOLS:CLAUDE_CLI_TOOLS,'--allowedTools',`WebSearch,WebFetch${mcpConfig?','+CLAUDE_TOOL:''}${agentsFile?','+CLAUDE_AGENT_TOOLS:''}`,
    '--permission-mode','acceptEdits','--permission-prompts','none','--disable-slash-commands','--max-turns',String(MAX_CALLS+10),
    ...(mcpConfig?['--mcp-config',mcpConfig]:[]),...(settingsFile?['--settings',settingsFile]:[]),...(agentsFile?['--agents',agentsFile]:[]),...addDirs.flatMap(dir=>['--add-dir',dir])];
  args.push(...(session?(session.resume?['--resume',session.id]:['--session-id',session.id]):['--no-session-persistence']));
  if(effort)args.push('--effort',effort);
  return args;
}
/** Claude Code's flag for a system prompt that is the same in every folder (older ones refuse it: see noSteadyPrompt). */
export const STEADY_PROMPT='--exclude-dynamic-system-prompt-sections';
/**
 * A chat's Claude Code stays open between its messages, as T3 Code holds one query per thread: the next message goes
 * straight in, without starting the program, its tool server and a resumed transcript again (500-600 ms each time,
 * against about 40 ms on a process that is already open). Each one holds memory, so only the chats in use keep one; a
 * chat whose process has gone resumes its session as before.
 */
export const HELD_MAX=4,HELD_IDLE=15*60_000;
/** How long a process started ahead for a new chat's first message waits for it: it is started while the person types. */
export const SPARE_IDLE=3*60_000;
/** Without any output for this long a step is taken as stuck (Hermes's stale-stream limit); a tool call keeps it alive. */
export const CLAUDE_IDLE_LIMIT=3*60_000;
/** A chat's open Claude Code: what it was started with, and the tool endpoint each answer on it takes over. */
type HeldClaude={child:ChildProcessWithoutNullStreams;signature:string;route:ClaudeRoute;busy:boolean;idle?:ReturnType<typeof setTimeout>;close:()=>Promise<void>;clean:()=>Promise<void>};
type ClaudeRoute={native?:NativeCall;alive:()=>void};
/** What a process is started with, the session aside. `tool`: Kinetra is offered as a native tool. */
type ClaudeSpec={model:string;effort?:string;system?:string;workspace?:ClaudeWorkspace;tool:boolean;bare?:boolean};
/** A path as Claude Code's permission rules name it: "//c/Users/…" for C:\Users\… (an absolute path from the root). */
export const rulePath=(path:string)=>'//'+path.replace(/\\/g,'/').replace(/^([A-Za-z]):/,(_,d:string)=>d.toLowerCase()).replace(/^\/+/,'').replace(/\/+$/,'');
/** The settings for one answer: the linked folders it may read but never change itself (edits to them are proposed). */
export function claudeCliSettings(readOnly:string[]){
  return JSON.stringify({permissions:{deny:readOnly.flatMap(dir=>[`Edit(${rulePath(dir)}/**)`,`Write(${rulePath(dir)}/**)`,`NotebookEdit(${rulePath(dir)}/**)`])}});
}
/** Where one answer runs as Claude Code itself: its working folder and the linked folders it may read. `writer`: what a
 *  document writer is told beyond the system prompt (this request's figure recipes and design guides); with it, the
 *  answer may hand documents to writers (claudeWriters). */
export type ClaudeWorkspace={root:string;readOnly?:string[];protect?:string[];writer?:string};
import {resumeAt,type UsageSnapshot,type UsageWindow} from '../core/account-usage.ts';
import {describeTool,StepCounter} from './tool-status.ts';

/** One answer's tokens in the console (counts only, never content), to measure efficiency work before and after a change. */
function logUsage(model:string,result:any){
  const u=result?.usage;if(!u)return;
  const n=(x:unknown)=>Number(x)||0;
  console.log(`[clem tokens] ${model} steps=${n(result.num_turns)} input=${n(u.input_tokens)} cache-write=${n(u.cache_creation_input_tokens)} cache-read=${n(u.cache_read_input_tokens)} output=${n(u.output_tokens)} ms=${n(result.duration_ms)}`);
}
/**
 * Whether Claude Code can open a PDF's pages itself: its Read renders page ranges with poppler's pdftoppm, which it
 * looks for on the PATH it inherits from Clem. Without it every page read fails ("pdftoppm is not installed"), so the
 * working folder treats Claude like Codex: PDF text in _text/ and pages through Kinetra's look.
 */
let pdfPages:boolean|undefined;
export function claudeOpensPdfPages(path=process.env.PATH||''){
  if(pdfPages===undefined)pdfPages=path.split(delimiter).some(dir=>dir&&['pdftoppm.exe','pdftoppm'].some(name=>existsSync(join(dir,name))));
  return pdfPages;
}
/**
 * The whole system prompt of a side job (desktop/main.ts quickAsk): in place of Claude Code's own, which describes a
 * coding agent's tools and ways of working and is several thousand tokens read again by every memory note and file name.
 */
export const SIDE_JOB_SYSTEM='You are a helper inside Clem, a desktop app for learning and professional work. Do exactly the task the message gives, from the text (and any file) it includes, and reply with only what the task asks for, in the format it names. You have no tools.';
export type ClaudeImage = { mime: string; data: string };
export type ClaudePdf = { name: string; data: string };
/** A Claude Code too old for --system-prompt-file: the step is run again with the rules in the message. */
class NoSystemFile extends Error {}
/** A few words on what Claude is doing, from one stream-json event (null when the event says nothing new). */
export function claudeStatus(event:any):string|null{
  const block=event?.type==='stream_event'&&event.event?.type==='content_block_start'?event.event.content_block:null;
  if(block?.type==='thinking')return 'Thinking it through…';
  // The answer itself shows as it is written: no status line under it.
  if(block?.type==='text')return '';
  if(block?.type==='server_tool_use'||block?.type==='tool_use')return block.name==='web_search'||block.name==='WebSearch'?'Searching the web…':'Using a tool…';
  if(event?.type==='assistant')for(const part of event.message?.content||[])if((part.type==='tool_use'||part.type==='server_tool_use')&&/web_?search/i.test(part.name||'')){
    const query=String(part.input?.query||'').trim();return query?`Searching the web for “${query.slice(0,80)}”…`:'Searching the web…';
  }
  if(event?.type==='assistant')for(const part of event.message?.content||[])if(part.type==='tool_use'){const said=describeTool(part.name,part.input);if(said)return said;}
  if(event?.type==='user'&&(event.message?.content||[]).some((part:any)=>part.type==='tool_result'))return 'Reading what it found…';
  return null;
}
/** One of Claude Code's `rate_limit_event` lines: how much of a plan window is used and when it resets. */
export type ClaudeLimit = {type:string;status?:string;utilization?:number;resetsAt?:number};
export function parseRateLimit(event:any):ClaudeLimit|null{
  if(event?.type!=='rate_limit_event')return null;
  const info=event.rate_limit_info||event.rateLimitInfo||event;
  const type=String(info?.rateLimitType||info?.rate_limit_type||'five_hour');
  const utilization=typeof info?.utilization==='number'&&Number.isFinite(info.utilization)?info.utilization:undefined;
  const resets=Number(info?.resetsAt??info?.resets_at);
  return {type,status:typeof info?.status==='string'?info.status:undefined,utilization,resetsAt:Number.isFinite(resets)&&resets>0?(resets>1e12?Math.round(resets/1000):resets):undefined};
}
/** Claude's plan windows in the same shape as ChatGPT's, so both show and switch the same way. Utilization is a
 *  fraction (0–1) when Claude Code reports it; a window it refused is shown as used up until it resets. */
export function claudeUsage(limits:ClaudeLimit[],now=Date.now()/1000):UsageSnapshot|undefined{
  if(!limits.length)return undefined;
  const window=(limit:ClaudeLimit|undefined,minutes:number):UsageWindow|null=>{
    if(!limit)return null;
    const expired=!!limit.resetsAt&&limit.resetsAt<=now;
    // Utilization is a fraction (as Claude Code's events give it), so 1 is a full window, not 1%.
    // A window that refused a request is used up, whatever share was last reported for it.
    const used=expired?0:limit.status==='rejected'?100:typeof limit.utilization==='number'?Math.max(0,Math.min(100,limit.utilization*100)):null;
    return {usedPercent:used,windowDurationMins:minutes,resetsAt:expired?null:limit.resetsAt??null};
  };
  const short=limits.find(l=>/five|5h|hour|session/i.test(l.type));
  const weekly=limits.find(l=>/seven|7d|week/i.test(l.type));
  const refused=limits.some(l=>l.status==='rejected'&&(!l.resetsAt||l.resetsAt>now));
  return {rateLimits:{primary:window(short,300),secondary:window(weekly,10080)},...(refused?{ordinaryUsageAllowed:false}:{})};
}
type ClaudeModel = {id:string;name:string;provider:string;connected:boolean;context:number;specialties:string[];tools:string[];description:string;reasoningEfforts:{reasoningEffort:string;description:string}[];defaultReasoningEffort:string};
const effortNames:Record<string,string>={low:'Low',medium:'Medium',high:'High',xhigh:'Extra high',max:'Max'};
const levels=(names:string[])=>names.map(reasoningEffort=>({reasoningEffort,description:effortNames[reasoningEffort]||reasoningEffort}));
/** Used only until Claude Code has said which models the person's plan has (or when it cannot say). */
export const claudeModels:ClaudeModel[] = [
  {id:'claude:sonnet',name:'Claude Sonnet 5.5',provider:'Anthropic',connected:true,context:32000,specialties:[],tools:[],description:'Current Sonnet on your Claude subscription',reasoningEfforts:levels(['low','medium','high']),defaultReasoningEffort:'medium'},
  {id:'claude:opus',name:'Claude Opus 5.5',provider:'Anthropic',connected:true,context:32000,specialties:[],tools:[],description:'Current Opus on your Claude subscription',reasoningEfforts:levels(['low','medium','high']),defaultReasoningEffort:'high'},
  {id:'claude:haiku',name:'Claude Haiku 5.5',provider:'Anthropic',connected:true,context:32000,specialties:[],tools:[],description:'Current Haiku on your Claude subscription',reasoningEfforts:[],defaultReasoningEffort:''},
];
/**
 * What went wrong when Claude Code ended without an answer, from everything it said: the `error` kind on its synthetic
 * assistant message (rate_limit, billing_error, authentication_failed, overloaded, server_error, max_output_tokens…),
 * that message's text ("You've hit your session limit · resets 3pm"), the result's text or `errors` list (an
 * error_during_execution result has no `result` at all), a `rate_limit_event` that refused the request, and stderr.
 * Earlier only the result text and stderr were read, so a limit reported anywhere else became "could not complete".
 */
export type ClaudeFailure={kind:'limit'|'signin'|'busy'|'turns'|'length'|'model'|'context'|'other';message:string};
export function claudeFailure({result,apiError,apiText='',stderr='',refused=false,streamed=false}:{result?:any;apiError?:string;apiText?:string;stderr?:string;refused?:boolean;streamed?:boolean}):ClaudeFailure{
  const errors=Array.isArray(result?.errors)?result.errors.map((e:unknown)=>typeof e==='string'?e:JSON.stringify(e)).join(' '):'';
  const said=[apiText,typeof result?.result==='string'?result.result:'',errors].filter(Boolean).join(' ').trim();
  const detail=said+' '+stderr;
  const line=said.split(/\r?\n/).map(s=>s.trim()).find(Boolean)?.slice(0,240)||'';
  if(result?.subtype==='error_max_turns'&&!apiError&&!refused)return {kind:'turns',message:'The task took more steps than one answer allows. Say “continue” and Claude carries on from here.'};
  if(apiError==='rate_limit'||apiError==='billing_error'||refused||/hit your .{0,40}limit|usage limit|limit reached|reached your .{0,40}limit|out of (?:usage|extra usage|credits)|usage credits|spend limit|shared budget|rate.?limit|quota|\b429\b/i.test(detail))
    return {kind:'limit',message:line||'Claude usage limit reached.'};
  if(apiError==='authentication_failed'||apiError==='oauth_org_not_allowed'||/not logged in|please run \/login|invalid (?:api key|credential)|oauth token (?:has )?expired|\b401\b/i.test(detail))
    return {kind:'signin',message:'Sign in to Claude again in Settings → Models.'};
  if(apiError==='account_on_hold')return {kind:'other',message:'Your Claude account is on hold. Check it at claude.ai.'};
  if(apiError==='max_output_tokens'||/output token maximum|max_output_tokens/i.test(detail))return {kind:'length',message:'Claude’s reply ran past the longest reply it can write at once. Say “continue” and it carries on.'};
  if(apiError==='model_not_found'||/model.{0,40}(?:not found|not available|does not exist|no access)|not_found_error/i.test(detail))return {kind:'model',message:'That Claude model is not available on this account. Pick another one.'};
  if(/prompt is too long|context (?:window|length)|too many tokens|exceeds? the (?:context|maximum)/i.test(detail))return {kind:'context',message:'This chat is too long for Claude to read at once. Use /compact, or continue in a new chat.'};
  // A step that failed before writing anything can be run again; one that streamed would repeat itself.
  if(!streamed&&(apiError==='overloaded'||apiError==='server_error'||/overloaded|\b5(?:00|02|03|04|29)\b|internal server error|api_error|connection (?:error|reset|refused)|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|fetch failed|network/i.test(detail)))
    return {kind:'busy',message:'Claude’s servers are busy right now. Try again in a moment.'};
  if(apiError==='overloaded'||apiError==='server_error')return {kind:'other',message:'Claude’s servers failed part-way through this reply. Try again in a moment.'};
  return {kind:'other',message:line?`Claude could not complete this request: ${line}`:'Claude could not complete this request. Try again, or check its sign-in in Settings → Models.'};
}
/** A failure that looks like a lapsed sign-in: the next request checks the sign-in again instead of trusting the last check. */
const signedOut=/not logged in|log ?in|unauthori[sz]ed|\b401\b|authenticat|oauth token|invalid api key/i;
/** Model names Clem passes to `--model`: Claude Code's aliases and ids, such as opus, claude-opus-5-5 or sonnet[1m]. */
const MODEL_NAME=/^[A-Za-z0-9._-]{1,80}(?:\[[a-z0-9]{1,8}\])?$/;

/**
 * Claude Code names its models by family only ("Opus", "Fable"); the version sits at the start of the description
 * ("Opus 5.5 · Best for…") and in `resolvedModel` (claude-opus-5-5). Clem shows both, as "Claude Opus 5.5",
 * keeping a qualifier such as "(1M context)".
 */
export function claudeModelName(m:any,value:string){
  const shown=String(m?.displayName||value).replace(/\s*\((?:recommended|default)\)\s*$/i,'').trim().slice(0,80)||value;
  const tail=shown.match(/\s*\([^)]*\)\s*$/)?.[0]||'';
  const family=shown.slice(0,shown.length-tail.length).replace(/^claude\s+/i,'').trim();
  let description=String(m?.description||'').trim();
  let version='';
  const lead=description.match(/^([A-Za-z]+)\s+(\d+(?:\.\d+)*)\s*(?:·|—|-|$)\s*/);
  const resolved=String(m?.resolvedModel||value).match(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?:\[|$)/i);
  if(lead&&lead[1].toLowerCase()===family.toLowerCase()){version=lead[2];description=description.slice(lead[0].length);}
  else if(resolved&&resolved[1].toLowerCase()===family.toLowerCase())version=resolved[2]+(resolved[3]?'.'+resolved[3]:'');
  const base=/\d/.test(family)?family:[family,version].filter(Boolean).join(' ');
  return {name:['Claude',base,tail.trim()].filter(Boolean).join(' ').slice(0,80),description:(description||'On your Claude subscription').slice(0,200)};
}

/**
 * The models Claude Code offers this account, from its own startup handshake (the list its model picker shows),
 * so a model added to the person's plan appears without a Clem update. "default" only repeats one of the others.
 */
export function parseClaudeModels(list:any):ClaudeModel[]{
  if(!Array.isArray(list))return [];
  const seen=new Set<string>();const models:ClaudeModel[]=[];
  for(const m of list){
    const value=String(m?.value||'');
    if(!MODEL_NAME.test(value)||value==='default'||seen.has(value))continue;
    seen.add(value);
    const listed=(Array.isArray(m.supportedEffortLevels)?m.supportedEffortLevels:[]).filter((e:any)=>typeof e==='string'&&/^[a-z]{2,12}$/.test(e));
    // A model that supports effort without naming its levels gets Claude Code's standard three, so Claude has a thinking picker like ChatGPT.
    const efforts=m.supportsEffort===false||/haiku/i.test(value)&&!listed.length?[]:listed.length?listed:['low','medium','high'];
    const {name,description}=claudeModelName(m,value);
    models.push({id:'claude:'+value,name,provider:'Anthropic',connected:true,context:/\[1m\]$/i.test(value)?1_000_000:32000,specialties:[],tools:[],
      description,reasoningEfforts:levels(efforts),defaultReasoningEffort:efforts.includes('high')&&/opus/i.test(value)?'high':efforts.includes('medium')?'medium':efforts[0]||''});
  }
  return models;
}

export function claudeSubscriptionStatus(raw:string,code:number|null) {
  if(code!==0)return {installed:true,connected:false};
  try {const status=JSON.parse(raw);return {installed:true,connected:status.loggedIn===true && status.authMethod==='claude.ai' && !!status.subscriptionType,email:typeof status.email==='string'?status.email:undefined,plan:typeof status.subscriptionType==='string'?status.subscriptionType:undefined};}
  catch{return {installed:true,connected:false};}
}

/**
 * Claude Code on the person's plan. An answer with tools runs it as itself in the conversation's working folder
 * (claudeCliArgs: its own prompt and file tools, no commands or code); short internal requests run it with web search
 * only. Either way no plugins or settings of the person's own, and no MCP server but Clem's Kinetra one (desktop/kinetra-mcp.ts).
 */
export class ClaudeProvider {
  private active=new Map<string,ChildProcessWithoutNullStreams>();
  /** Set when this Claude Code refused --session-id/--resume: tool loops then run without a session. */
  private noSessions=false;
  /** Set when this Claude Code refused --system-prompt-file: Clem's rules then go at the top of the message. */
  private noSystemFile=false;
  /** Set when this Claude Code refused --agents: answers then write every document themselves. */
  private noAgents=false;
  /** Set when this Claude Code refused --exclude-dynamic-system-prompt-sections: its prompt then keeps the folder as before. */
  private noSteadyPrompt=false;
  private statusCache:{at:number;value:ReturnType<typeof claudeSubscriptionStatus>}|null=null;
  /** The last sign-in check while it is recent: each step of a tool loop reuses it instead of starting `claude auth status` again. */
  private recentStatus(){return this.statusCache&&Date.now()-this.statusCache.at<10*60_000?this.statusCache.value:undefined;}
  /**
   * The last check an answer may start on without waiting for a new one: a recent one as it is, an older one (up to a
   * day) too, checked again once the answer is done (beside it, the check slowed the answer's own start). A sign-in
   * that lapsed meanwhile fails the answer itself, which clears the check, so the person is still told to sign in again.
   */
  private knownStatus(){
    if(!this.statusCache||Date.now()-this.statusCache.at>=24*60*60_000)return undefined;
    return this.statusCache.value;
  }
  /** After an answer that started on an older check: checks again for the next one. */
  private recheck(){if(this.statusCache&&!this.recentStatus())void this.status(true).catch(()=>{});}
  /**
   * Gets this account ready for a message. `ahead` (the window coming back into view, well before a message): an older
   * check is renewed while the person types. Otherwise the message is being sent now, and only an account with no usable
   * check is checked, so the answer can share that check instead of starting its own.
   */
  prepare(ahead=false,typing=false){
    if(ahead?!this.recentStatus():!this.knownStatus())void this.status().catch(()=>{});
    if(typing)void this.fillSpare().catch(()=>{});
  }
  /** What the last new chat's process was started with: the next one's is started the same way. */
  private lastSpec?:ClaudeSpec;
  /** One process started ahead, with the arguments and files a new chat's first message starts its own with: the message
   *  then goes straight in. `day`: Claude Code tells the model the date it started on, so one from yesterday is not used. */
  private spare:{key:string;day:string;session:string;held:Promise<HeldClaude>;open?:HeldClaude}|null=null;
  private sparing=false;
  private specKey(spec:ClaudeSpec){return JSON.stringify([this.signature(spec),!!this.noSteadyPrompt,!!this.noAgents,!!this.noSystemFile]);}
  private signature({model,effort,system,workspace}:ClaudeSpec){return JSON.stringify([model,effort,system,workspace?.root,workspace?.readOnly,workspace?.protect,workspace?.writer]);}
  private async fillSpare(){
    const spec=this.lastSpec;
    if(!spec||!this.holding||this.noSessions||this.sparing)return;
    const key=this.specKey(spec),day=new Date().toDateString();
    if(this.spare?.key===key&&this.spare.day===day){void this.restSpare();return;}
    this.sparing=true;
    try{
      await this.dropSpare();
      if(!this.knownStatus()?.connected)return;
      const session=randomUUID();
      const held=this.launch({id:session,resume:false},spec);
      const spare:NonNullable<typeof this.spare>=this.spare={key,day,session,held};
      const open=await held.catch(()=>undefined);
      if(!open){if(this.spare===spare)this.spare=null;return;}
      spare.open=open;
      open.child.once('close',()=>{if(this.spare===spare)this.spare=null;});
      open.child.on('error',()=>{});open.child.stdin.on('error',()=>{});
      if(this.spare===spare)await this.restSpare();
    }finally{this.sparing=false;}
  }
  /** The spare closes when no message takes it in time. */
  private async restSpare(){
    const spare=this.spare,held=await spare?.held.catch(()=>undefined);
    if(!held||this.spare!==spare)return;
    clearTimeout(held.idle);
    held.idle=setTimeout(()=>{if(this.spare===spare)void this.dropSpare();},SPARE_IDLE);
    held.idle.unref?.();
  }
  private async dropSpare(){
    const spare=this.spare;this.spare=null;
    // At once when it already runs: Clem may be quitting.
    spare?.open?.child.kill();
    const held=await spare?.held.catch(()=>undefined);
    if(held){clearTimeout(held.idle);held.child.kill();await held.close();}
  }
  /** The spare, when it was started exactly as this message's process would be. */
  private async takeSpare(spec:ClaudeSpec){
    const spare=this.spare;
    if(!spare||spare.key!==this.specKey(spec)||spare.day!==new Date().toDateString())return undefined;
    this.spare=null;
    const held=await spare.held.catch(()=>undefined);
    if(!held)return undefined;
    clearTimeout(held.idle);
    if(typeof held.child.exitCode==='number'||held.child.killed){await held.close();return undefined;}
    return {session:spare.session,held};
  }
  private swept?:Promise<void>;
  /** Files of processes an earlier run of Clem left behind when it crashed or was ended. Only one Clem runs at a time, so
   *  whatever is older than this one belongs to nobody. */
  private sweep(folder:string){
    return this.swept??=(async()=>{
      const began=Date.now()-process.uptime()*1000;
      for(const name of await readdir(folder).catch(()=>[] as string[])){
        if(!/^\.(system|mcp|settings|agents)-[0-9a-f-]{36}\./.test(name))continue;
        const file=join(folder,name),made=await stat(file).catch(()=>undefined);
        if(made&&made.mtimeMs<began)await rm(file,{force:true}).catch(()=>{});
      }
    })();
  }
  /** Starts a process with its files and its tool endpoint, which last as long as it does. */
  private async launch(session:{id:string;resume:boolean}|undefined,spec:ClaudeSpec):Promise<HeldClaude>{
    const {model,effort,system,workspace,tool,bare}=spec,folder=join(this.root,'workspace');
    const route:ClaudeRoute={alive:()=>{}};
    const named=(kind:string,ending:string)=>join(folder,'.'+kind+'-'+randomUUID()+ending);
    const files:{settings?:string;agents?:string;system?:string;mcp?:string}={};
    const removeFiles=async()=>{for(const file of Object.values(files))await rm(file,{force:true}).catch(()=>{});};
    let endpoint:Awaited<ReturnType<typeof kinetraMcp.open>>|undefined;
    try{
      await mkdir(folder,{recursive:true});
      void this.sweep(folder);
      // In a working folder Claude Code keeps its own prompt and Clem's rules follow it; the linked folders it may only read go in its settings.
      if(workspace?.readOnly?.length||workspace?.protect?.length){files.settings=named('settings','.json');await writeFile(files.settings,claudeCliSettings([...(workspace.readOnly||[]),...(workspace.protect||[])]));}
      // Writers need Kinetra, so they come only with the native tool; a Claude Code too old for --agents runs without them.
      if(this.hasWriters(spec)){files.agents=named('agents','.json');await writeFile(files.agents,claudeWriters(system+(workspace!.writer?'\n\n'+workspace!.writer:'')));}
      // Clem's own rules go in a file: they are far past Windows' command-line limit. Outside a working folder they replace
      // Claude Code's coding-agent prompt. A resumed session reuses the ones it recorded; they are passed again for a
      // Claude Code that does not record them.
      if(system){files.system=named('system','.txt');await writeFile(files.system,system);}
      if(tool)endpoint=await kinetraMcp.open(request=>keepingAlive(()=>route.native?route.native(request):Promise.reject(Error('No answer is running in this conversation.')),()=>route.alive()));
      // The endpoint's token goes in a file in this account's own folder (owner-only), never on the command line, which
      // other programs and process listings can read.
      if(endpoint){files.mcp=named('mcp','.json');await writeFile(files.mcp,claudeMcpConfig(endpoint),{mode:0o600});}
      const child=workspace
        ?await this.start([...claudeCliArgs(model.slice(7),effort,session,{mcpConfig:files.mcp,addDirs:workspace.readOnly||[],settingsFile:files.settings,agentsFile:files.agents,steady:!this.noSteadyPrompt}),...(files.system?['--append-system-prompt-file',files.system]:[])],workspace.root)
        :await this.start([...claudeArgs(model.slice(7),effort,session,files.mcp,bare),...(files.system?['--system-prompt-file',files.system]:[])]);
      const clean=()=>{endpoint?.close();return removeFiles();};
      const gone=new Promise<void>(done=>child.once('close',()=>void clean().finally(done)));
      return {child,signature:this.signature(spec),route,busy:true,clean,close:()=>Promise.race([gone,new Promise<void>(done=>{const wait=setTimeout(done,3000);wait.unref?.();})])};
    }catch(error){endpoint?.close();await removeFiles();throw error;}
  }
  private hasWriters({system,workspace,tool}:ClaudeSpec){return tool&&!!system&&workspace?.writer!==undefined&&!this.noAgents;}
  private held=new Map<string,HeldClaude>();
  /** Test seam: off, each answer runs its own process, as every side job does. */
  holding=true;
  /** Closes a chat's open process, if it has one, and waits for it to go: its session can then be resumed or removed. */
  private async release(session:string){
    const held=this.held.get(session);
    if(!held)return;
    this.held.delete(session);
    clearTimeout(held.idle);
    held.child.kill();
    await held.close();
  }
  /** After an answer: the process waits for the chat's next message, and the longest idle goes past HELD_MAX. */
  private rest(session:string,held:HeldClaude){
    held.busy=false;
    clearTimeout(held.idle);
    held.idle=setTimeout(()=>void this.release(session),HELD_IDLE);
    held.idle.unref?.();
    this.held.delete(session);this.held.set(session,held);
    for(const [other,open] of this.held){if(this.held.size<=HELD_MAX)break;if(!open.busy)void this.release(other);}
  }
  /** The plan windows Claude Code last reported (it says so with each answer), and when. */
  private limits=new Map<string,ClaudeLimit>();
  private limitsAt=0;
  usage(){const usage=claudeUsage([...this.limits.values()]);return usage?{usage,checkedAt:this.limitsAt}:{};}
  /** Claude Code's events may leave out how much is used (they carry it mostly near a limit): a window's last known
   *  share is kept while the window is the same, so an event without it does not blank the meter. */
  private noteLimit(limit:ClaudeLimit){
    const before=this.limits.get(limit.type);
    const same=before&&(!limit.resetsAt||!before.resetsAt||limit.resetsAt===before.resetsAt);
    this.limits.set(limit.type,limit.utilization===undefined&&same&&before.utilization!==undefined?{...limit,utilization:before.utilization,resetsAt:limit.resetsAt??before.resetsAt}:limit);
    this.limitsAt=Date.now();
  }
  /** Where the last reported windows are kept between runs of Clem, beside the other files Clem keeps for this account. */
  private get limitsFile(){return join(this.root,'workspace','.plan-limits.json');}
  private limitsLoaded:Promise<void>|null=null;
  private limitsSaving:Promise<void>=Promise.resolve();
  /** The windows an earlier run of Clem was told, unless this one has been told something newer already. */
  private loadLimits(){
    return this.limitsLoaded??=readFile(this.limitsFile,'utf8').then(text=>{
      const saved=JSON.parse(text);
      if(this.limitsAt||typeof saved?.at!=='number'||!Array.isArray(saved.limits))return;
      for(const l of saved.limits)if(l&&typeof l.type==='string')this.limits.set(l.type,{type:l.type,status:typeof l.status==='string'?l.status:undefined,utilization:typeof l.utilization==='number'?l.utilization:undefined,resetsAt:typeof l.resetsAt==='number'?l.resetsAt:undefined});
      if(this.limits.size)this.limitsAt=saved.at;
    }).catch(()=>{});
  }
  private saveLimits(){
    const text=JSON.stringify({at:this.limitsAt,limits:[...this.limits.values()]});
    this.limitsSaving=this.limitsSaving.then(async()=>{await mkdir(join(this.root,'workspace'),{recursive:true});await writeFile(this.limitsFile,text);}).catch(()=>{});
  }
  /**
   * How much of the plan's session and weekly windows is used, as Claude Code itself last reported it with an answer
   * (its `rate_limit_event`), kept across restarts. Clem never reads Claude Code's sign-in and never asks Anthropic
   * itself, so between answers this stays as it was last reported; a window whose reset has passed shows as unused.
   */
  async readUsage(){await this.loadLimits();return this.usage();}
  /** Whether a request is running on this account (an account is never switched or removed mid-answer). */
  get busy(){return this.active.size>0;}
  private configured:string;
  /** Re-resolved each time so a Claude Code that Clem just installed is found without restarting. */
  private get executable(){return this.configured==='claude'?installedPath('claude','claude'):this.configured;}
  private root:string;
  constructor(executable:string,root:string){this.configured=executable;this.root=root;}
  private env():NodeJS.ProcessEnv {
    const env:NodeJS.ProcessEnv={};
    for(const key of ['PATH','SystemRoot','WINDIR','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA','HOMEDRIVE','HOMEPATH'])if(process.env[key])env[key]=process.env[key];
    env.CLAUDE_CONFIG_DIR=this.root;
    env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC='1';
    // The longest reply each model allows, so one part of a long document is not cut off mid-request.
    env.CLAUDE_CODE_MAX_OUTPUT_TOKENS='64000';
    // Native Kinetra calls (desktop/kinetra-mcp.ts): as long as a tool may take, and results passed whole, as in the text protocol.
    env.MCP_TOOL_TIMEOUT=String(TOOL_TIMEOUT_SECONDS*1000);
    env.MAX_MCP_OUTPUT_TOKENS=String(TOOL_OUTPUT_TOKENS);
    return env;
  }
  private async start(args:string[],cwd=join(this.root,'workspace')){await mkdir(this.root,{recursive:true});await mkdir(cwd,{recursive:true});const child=spawn(this.executable,args,{cwd,env:this.env(),shell:false,windowsHide:true,stdio:'pipe'});return child;}
  private statusRequest:Promise<ReturnType<typeof claudeSubscriptionStatus>>|null=null;
  /** One check at a time: callers that arrive while one runs share it. */
  async status(force=false){
    if(!force&&this.statusCache&&Date.now()-this.statusCache.at<30000)return this.statusCache.value;
    this.statusRequest??=this.readStatus().finally(()=>{this.statusRequest=null;});
    return this.statusRequest;
  }
  private async readStatus(){
    await mkdir(join(this.root,'workspace'),{recursive:true});
    let child:ChildProcessWithoutNullStreams;
    try{child=await this.start(['auth','status']);}catch{return {installed:false,connected:false};}
    const value=await new Promise<ReturnType<typeof claudeSubscriptionStatus>>(resolve=>{
      let output='';let done=false;
      const finish=(result:ReturnType<typeof claudeSubscriptionStatus>)=>{if(done)return;done=true;clearTimeout(timer);child.kill();resolve(result);};
      const timer=setTimeout(()=>finish({installed:true,connected:false}),10000);
      child.stdout.setEncoding('utf8');child.stdout.on('data',(part:string)=>{output+=part;if(output.length>16000)finish({installed:true,connected:false});});
      child.stderr.resume();child.on('error',()=>finish({installed:false,connected:false}));child.on('close',code=>finish(claudeSubscriptionStatus(output,code)));
    });
    this.statusCache={at:Date.now(),value};return value;
  }
  forget(){this.statusCache=null;this.catalog=null;}
  private catalog:{at:number;models:ClaudeModel[]}|null=null;
  /** The models known now, without waiting for Claude Code: the account's list once read, the fixed one until then. */
  get listed(){return this.catalog?.models||claudeModels;}
  private catalogRequest:Promise<ClaudeModel[]>|null=null;
  /** The models this Claude account can use, read from Claude Code every ten minutes; the fixed list if it cannot say. */
  async models():Promise<ClaudeModel[]>{
    if(this.catalog&&Date.now()-this.catalog.at<10*60_000)return this.catalog.models;
    if(!this.catalogRequest)this.catalogRequest=this.readModels().then(models=>{
      if(models.length)this.catalog={at:Date.now(),models};
      return models.length?models:this.catalog?.models||claudeModels;
    }).finally(()=>{this.catalogRequest=null;});
    return this.catalogRequest;
  }
  /** Opens Claude Code's stream-json control channel, asks `initialize` (which lists the models) and stops before any prompt. */
  private async readModels():Promise<ClaudeModel[]>{
    let child:ChildProcessWithoutNullStreams;
    try{child=await this.start(['-p','--input-format','stream-json','--output-format','stream-json','--verbose','--tools','WebSearch','--allowedTools','WebSearch','--disallowedTools','mcp__*','--max-turns','1','--permission-prompts','none','--safe-mode','--no-session-persistence']);}catch{return [];}
    return new Promise(resolve=>{
      let buffer='',done=false;
      const finish=(models:ClaudeModel[])=>{if(done)return;done=true;clearTimeout(timer);child.kill();resolve(models);};
      const timer=setTimeout(()=>finish([]),25000);
      child.stdout.setEncoding('utf8');
      child.stdout.on('data',(part:string)=>{
        buffer+=part;if(buffer.length>4_000_000){finish([]);return;}
        let newline;
        while((newline=buffer.indexOf('\n'))>=0){
          const line=buffer.slice(0,newline);buffer=buffer.slice(newline+1);
          let event:any;try{event=JSON.parse(line);}catch{continue;}
          if(event.type!=='control_response'||event.response?.request_id!=='clem-models')continue;
          finish(parseClaudeModels(event.response?.response?.models??event.response?.models));
        }
      });
      child.stderr.resume();child.on('error',()=>finish([]));child.on('close',()=>finish([]));
      child.stdin.write(JSON.stringify({type:'control_request',request_id:'clem-models',request:{subtype:'initialize'}})+'\n');
    });
  }
  /** Claude Code's own updater, at most once a day: a new model can need a newer Claude Code. Clem turns off
   *  Claude Code's background traffic, which includes its automatic updates, so Clem asks for them here instead. */
  async update(){
    if(!(await this.status()).installed)return;
    const child=await this.start(['update']).catch(()=>null);
    if(!child)return;
    await new Promise<void>(resolve=>{const timer=setTimeout(()=>child.kill(),5*60_000);child.stdout.resume();child.stderr.resume();child.on('error',()=>{clearTimeout(timer);resolve();});child.on('close',()=>{clearTimeout(timer);resolve();});child.stdin.end();});
    this.catalog=null;
  }
  /** `page`: opens Claude's sign-in page in a Clem window (see signInWindow); without it the default browser is used. */
  async login(page?:(url:string)=>()=>void){
    await mkdir(this.root,{recursive:true});
    // One started ahead belongs to the sign-in before this one.
    await this.dropSpare();
    this.statusCache=null;
    return signInWindow({title:'Sign in to Claude · Clem',message:page?'Sign in with your Claude account in the Clem window that opens.':'Sign in with your Claude account in the browser that opens.',env:this.env(),
      ...(page?{page:{hosts:/^(?:[a-z0-9-]+\.)*(?:claude\.ai|claude\.com|anthropic\.com)$/,open:page}}:{}),
      command:`$env:CLAUDE_CONFIG_DIR='${this.root.replace(/'/g,"''")}'; & '${this.executable.replace(/'/g,"''")}' auth login`,
      signedIn:async()=>(await this.status(true)).connected});
  }
  /**
   * One answer on the person's Claude plan. Input and output are Claude Code's stream-json, so pictures go in as
   * image blocks and the person sees what Claude is doing (thinking, searching, writing) while it works.
   * The reply streams as `partial` events while it is written (desktop/live-reply.ts); the final `delta` is the
   * confirmed result, which alone is read for tool requests.
   */
  /** `native`: Kinetra's tool calls for this reply, offered as a native tool through a local MCP endpoint. `system`: Clem's system prompt.
   *  `pdfs`: PDFs read whole as document blocks, as claude.ai takes an upload (every page as drawn plus its text). */
  async run(id:string,prompt:string,model:string,effort:string|undefined,emit:(event:any)=>void,images:ClaudeImage[]=[],session?:{id:string;resume:boolean},native?:NativeCall,{system,pdfs=[],workspace,bare=false}:{system?:string;pdfs?:ClaudePdf[];workspace?:ClaudeWorkspace;bare?:boolean}={}):Promise<void>{
    // A side job replaces Claude Code's coding-agent prompt (and its tools) with a few lines: it answers from the text it is given.
    if(bare&&!session&&!native&&!workspace)system??=SIDE_JOB_SYSTEM;else bare=false;
    // The request as asked: a step run again (NoSystemFile below) adds its own notes to it, not to this one's.
    const asked=prompt;
    // A Claude Code that refused the session flags once runs every later step without them (the tool loop resends everything).
    // A session to go on cannot be resumed by a CLI that keeps none: the message is sent again with everything instead.
    if(this.noSessions){if(session?.resume)throw new SessionLost('This Claude Code does not keep sessions.');session=undefined;}
    // One without --system-prompt-file gets Clem's rules ahead of the request, as before, rather than not at all.
    if(system&&this.noSystemFile){prompt=system+'\n\n'+prompt;system=undefined;}
    if(!model.startsWith('claude:')||!MODEL_NAME.test(model.slice(7)))throw Error('Choose a supported Claude model.');
    // Checked against the account's own list when Clem has it; otherwise Claude Code itself refuses an unknown model.
    // The windows an earlier run was told come first, so an event without a share of use keeps the one last reported.
    await this.loadLimits();
    const listed=this.listed;
    const selected=listed.find(item=>item.id===model);
    if(!selected&&this.catalog)throw Error('That Claude model is no longer available on your plan. Pick another one.');
    if(effort&&selected&&!selected.reasoningEfforts.some(item=>item.reasoningEffort===effort))throw Error('Choose a supported Claude thinking level.');
    // A sign-in that lapsed since fails the step itself, which clears the check (below); only a signed-out one is checked again now.
    if(!(this.knownStatus()?.connected||(await this.status(true)).connected))throw Error('Sign in to a Claude subscription through Claude Code first.');
    // A new session learns that requests go to the tool (a resumed one already has it in its history).
    if(native&&!session?.resume)prompt=NATIVE_NOTE+prompt;
    // A chat's answer stays on an open process (HELD_MAX). One started differently (another model, thinking level or
    // folder list) closes, and the session resumes on a new one.
    const spec:ClaudeSpec={model,effort,system,workspace,tool:!!native,bare},holds=!!(session&&workspace&&native&&this.holding);
    let open=holds?this.held.get(session!.id):undefined;
    if(open&&(open.signature!==this.signature(spec)||typeof open.child.exitCode==='number')){await this.release(session!.id);open=undefined;}
    // What came with a process started now: what a refused flag means for the next try (settle, below).
    const withSystemFile=!open&&!!system,withWriters=!open&&this.hasWriters(spec);
    if(withWriters&&!session?.resume)prompt=WRITERS_NOTE+'\n\n'+prompt;
    let running=open;
    if(running){clearTimeout(running.idle);running.busy=true;emit({id,type:'stage',stage:'session',spare:true});}
    else{
      if(holds)this.lastSpec=spec;
      const ready=holds&&!session!.resume?await this.takeSpare(spec):undefined;
      // The chat's session is the one the process was started with.
      if(ready){session={id:ready.session,resume:false};emit({id,type:'session',session:ready.session});}
      emit({id,type:'stage',stage:'session',spare:!!ready});
      const started=running=ready?.held??await this.launch(session,spec);
      if(holds){
        const own=session!.id;
        open=started;
        this.held.set(own,started);
        started.child.once('close',()=>{if(this.held.get(own)?.child===started.child){clearTimeout(started.idle);this.held.delete(own);}});
      }
    }
    const {child,route}=running;
    // While a native Kinetra call runs Claude Code prints nothing, so the inactivity limit below is kept from firing.
    route.native=native;
    this.active.set(id,child);
    let kept=false;
    emit({id,type:'stage',stage:'prompt'});
    try{
      const answer=await new Promise<string>((resolve,reject)=>{
        let buffer='',bytes=0,error='',done=false,result:any=null;
        // What Claude Code said about a failure besides its result (claudeFailure): its synthetic error message, and a refused window.
        let apiError:string|undefined,apiText='',refused:ClaudeLimit|undefined,streamed=false,limitsTold=false;
        const finish=(value?:string,failure?:Error)=>{if(done)return;done=true;clearTimeout(timer);child.stdout.off('data',onOut);child.stderr.off('data',onErr);child.off('error',onError);child.off('close',onClose);route.alive=()=>{};failure?reject(failure):resolve(value||'');};
        // An inactivity limit: any output from Claude Code restarts it, so a long answer that keeps streaming is never cut off.
        let timer:ReturnType<typeof setTimeout>;
        const touch=()=>{if(done)return;clearTimeout(timer);timer=setTimeout(()=>{child.kill();finish(undefined,streamed?Error('Claude took too long to respond.'):new Transient('Claude took too long to respond.'));},CLAUDE_IDLE_LIMIT);};
        touch();route.alive=touch;
        let last='';
        const live=liveText((text,fresh)=>emit({id,type:'partial',text,fresh}));
        // How many model steps asked for tools, and how many calls each carried (the timing log; desktop/tool-status.ts).
        const steps=new StepCounter();
        const read=(line:string)=>{
          if(!line.trim())return;
          let event:any;try{event=JSON.parse(line);}catch{return;}
          if(event.type==='result'){
            result=event;logUsage(model,event);
            const u=event.usage;
            if(u)emit({id,type:'tokens',input:Number(u.input_tokens)||0,cacheRead:Number(u.cache_read_input_tokens)||0,cacheWrite:Number(u.cache_creation_input_tokens)||0,output:Number(u.output_tokens)||0});
            // An open process stays after its answer, so the result, not its exit, ends the answer.
            if(open)settle();
            return;
          }
          if(event.type==='assistant'&&(typeof event.error==='string'||event.isApiErrorMessage||event.message?.model==='<synthetic>')){
            if(typeof event.error==='string')apiError=event.error;
            apiText=(event.message?.content||[]).filter((part:any)=>part?.type==='text').map((part:any)=>String(part.text||'')).join(' ').slice(0,2000)||apiText;
            return;
          }
          if(event.type==='stream_event'&&event.event?.type==='content_block_delta'){
            if(!streamed)emit({id,type:'stage',stage:'text'});
            streamed=true;
          }
          // How much context the session's latest step read (a writer's steps are its own): the chat's next message
          // compacts this session first when that is large (desktop/chat-sessions.ts COMPACT_AT_TOKENS).
          const used=event.type==='assistant'&&!event.parent_tool_use_id?event.message?.usage:undefined;
          if(used)emit({id,type:'context',tokens:(Number(used.input_tokens)||0)+(Number(used.cache_read_input_tokens)||0)+(Number(used.cache_creation_input_tokens)||0)+(Number(used.output_tokens)||0)});
          live(event);
          steps.read(event);
          const limit=parseRateLimit(event);
          if(limit){this.noteLimit(limit);limitsTold=true;if(limit.status==='rejected')refused=limit;else if(refused&&limit.type===refused.type)refused=undefined;}
          const status=claudeStatus(event);
          if(status!==null&&status!==undefined&&status!==last){last=status;emit({id,type:'status',text:status});}
        };
        // Decoded as a stream: a character split between two chunks (é, —, Arabic) must not turn into �.
        child.stdout.setEncoding('utf8');
        function onOut(part:string){
          if(!done)touch();
          bytes+=part.length;if(bytes>64_000_000){child.kill();finish(undefined,Error('Claude response exceeded the safe limit.'));return;}
          buffer+=part;let newline;
          while(!done&&(newline=buffer.indexOf('\n'))>=0){read(buffer.slice(0,newline));buffer=buffer.slice(newline+1);}
        }
        function onErr(part:string){error=(error+part).slice(-5000);}
        function onError(){finish(undefined,Error('Claude Code could not start. Install its native CLI.'));}
        function onClose(){read(buffer);if(!done)settle();}
        child.stdout.on('data',onOut);
        child.stderr.setEncoding('utf8');child.stderr.on('data',onErr);
        child.on('error',onError);
        child.on('close',onClose);
        /** The answer's end, from its result or the process's exit: a success, or what went wrong. */
        const settle=()=>{
          if(limitsTold)this.saveLimits();
          if(steps.calls)emit({id,type:'toolsteps',steps:steps.steps,calls:steps.calls});
          // A finished answer is kept even when Claude Code's exit code says otherwise (a fault while shutting down).
          if(result&&!result.is_error&&result.subtype==='success'&&typeof result.result==='string'&&!apiError){finish(result.result);return;}
          const detail=String(result?.result||'')+' '+(Array.isArray(result?.errors)?result.errors.join(' '):'')+' '+apiText+' '+error;
          // Checked first: its name has "system-prompt" in it too. Nothing ran: the same step again without it.
          if(workspace&&!this.noSteadyPrompt&&unsupportedFlag.test(detail)&&/exclude-dynamic/i.test(detail)){this.noSteadyPrompt=true;return finish(undefined,new NoSystemFile());}
          if(withSystemFile&&unsupportedFlag.test(detail)&&/system-prompt/i.test(detail)){this.noSystemFile=true;return finish(undefined,new NoSystemFile());}
          // Nothing ran: the same step again without writers.
          if(withWriters&&unsupportedFlag.test(detail)&&/agents/i.test(detail)){this.noAgents=true;return finish(undefined,new NoSystemFile());}
          if(session&&unsupportedFlag.test(detail)){this.noSessions=true;return finish(undefined,new SessionLost('This Claude Code does not keep sessions.'));}
          if(session?.resume&&/no conversation found|session.{0,40}(not found|does not exist|missing)/i.test(detail+JSON.stringify(result?.errors||'')))return finish(undefined,new SessionLost('Claude Code no longer has this session.'));
          const failure=claudeFailure({result,apiError,apiText,stderr:error,refused:!!refused,streamed});
          if(failure.kind==='limit')return finish(undefined,new UsageLimit(failure.message,refused?.resetsAt?refused.resetsAt*1000:undefined));
          if(failure.kind==='signin'||signedOut.test(detail))this.statusCache=null;
          if(failure.kind==='busy')return finish(undefined,new Transient(failure.message));
          finish(undefined,Error(failure.message));
        };
        // A Claude Code that exits without reading the message (a flag it refuses) fails the pending write: its exit says why, above.
        child.stdin.removeAllListeners('error');child.stdin.on('error',()=>{});
        const message=(JSON.stringify({type:'user',message:{role:'user',content:[...pdfs.map(pdf=>({type:'document',source:{type:'base64',media_type:'application/pdf',data:pdf.data},title:pdf.name})),{type:'text',text:prompt},...images.map(image=>({type:'image',source:{type:'base64',media_type:image.mime,data:image.data}}))]}},wellFormed)+'\n');
        if(open)child.stdin.write(message);else child.stdin.end(message);
      });
      kept=!!open;
      emit({id,type:'delta',text:answer});emit({id,type:'done'});
    }catch(error){
      // Nothing ran: the same step again, with the rules in the message instead.
      if(error instanceof NoSystemFile)return this.run(id,asked,model,effort,emit,images,session,native,{system,pdfs,workspace,bare});
      // Out of usage: the notice says when it resets, from the windows Claude Code has reported.
      if(error instanceof UsageLimit)error.resetsAt??=resumeAt((await this.readUsage()).usage);
      throw error;
    }finally{
      this.active.delete(id);this.recheck();
      if(open){route.native=undefined;if(kept)this.rest(session!.id,open);else await this.release(session!.id);}
      else await running.clean();
    }
  }
  /**
   * Compacts a kept session in place with Claude Code's own /compact, so the chat's next message goes on a summary of
   * the work instead of re-reading every source, draft and picture of it at each step. Resolves with the tokens the
   * session holds afterwards; throws when it did not compact (the caller then starts a new session instead).
   * Slash commands are on for this one step only: answers run with them off.
   */
  async compact(sessionId:string,model:string,cwd?:string,id?:string):Promise<number>{
    if(!/^[0-9a-f-]{36}$/i.test(sessionId)||!model.startsWith('claude:'))throw Error('Nothing to compact.');
    await this.release(sessionId);
    const child=await this.start(['-p','--input-format','stream-json','--output-format','stream-json','--verbose','--model',model.slice(7),'--strict-mcp-config','--tools','','--resume',sessionId],cwd);
    // Under the answer's id, so Stop (cancel) and quitting (stop) end it too.
    if(id)this.active.set(id,child);
    return new Promise<number>((resolve,reject)=>{
      let buffer='',after:number|undefined,done=false,said='',stderr='';
      const finish=(error?:Error)=>{if(done)return;done=true;clearTimeout(timer);if(id&&this.active.get(id)===child)this.active.delete(id);if(after!==undefined&&!error)resolve(after);else reject(error||Error(('Claude Code did not compact the session. '+said+' '+stderr).trim().slice(0,600)));};
      const timer=setTimeout(()=>{child.kill();finish(Error('Compacting took too long.'));},5*60_000);
      const read=(line:string)=>{
        let event:any;try{event=JSON.parse(line);}catch{return;}
        if(event.type==='system'&&event.subtype==='compact_boundary')after=Number(event.compact_metadata?.post_tokens)||0;
        if(event.type==='result')said=String(event.result||'')+' '+(Array.isArray(event.errors)?event.errors.join(' '):'');
      };
      child.stdout.setEncoding('utf8');
      child.stdout.on('data',(part:string)=>{buffer+=part;let newline;while((newline=buffer.indexOf('\n'))>=0){read(buffer.slice(0,newline));buffer=buffer.slice(newline+1);}});
      child.stderr.setEncoding('utf8');child.stderr.on('data',(part:string)=>{stderr=(stderr+part).slice(-2000);});
      child.on('error',()=>finish(Error('Claude Code could not start.')));
      child.on('close',()=>{read(buffer);finish();});
      child.stdin.on('error',()=>{});
      child.stdin.end(JSON.stringify({type:'user',message:{role:'user',content:[{type:'text',text:'/compact'}]}})+'\n');
    });
  }
  /** Removes the transcript of a tool loop's session once its answer is done, so steps do not pile up on disk.
   *  CLEM_KEEP_SESSIONS=1 keeps them, to see afterwards what every step sent and cost. */
  async endSession(sessionId:string){
    await this.release(sessionId);
    if(!/^[0-9a-f-]{36}$/i.test(sessionId)||process.env.CLEM_KEEP_SESSIONS)return;
    const projects=join(this.root,'projects');
    for(const folder of await readdir(projects).catch(()=>[] as string[])){
      await rm(join(projects,folder,sessionId+'.jsonl'),{force:true}).catch(()=>{});
      await rm(join(projects,folder,sessionId),{recursive:true,force:true}).catch(()=>{});
    }
  }
  /** Signs this Claude Code out (its own command), so the account's sign-in is cleared from this PC. */
  async logout(){
    this.lastSpec=undefined;await this.dropSpare();
    this.statusCache=null;this.limits.clear();this.limitsAt=0;await this.limitsSaving;await rm(this.limitsFile,{force:true}).catch(()=>{});
    const child=await this.start(['auth','logout']).catch(()=>null);
    if(!child)return;
    await new Promise<void>(resolve=>{const timer=setTimeout(()=>{child.kill();resolve();},20000);child.stdout.resume();child.stderr.resume();child.on('error',()=>{clearTimeout(timer);resolve();});child.on('close',()=>{clearTimeout(timer);resolve();});child.stdin.end();});
  }
  cancel(id:string){this.active.get(id)?.kill();}
  stop(){void this.dropSpare();this.lastSpec=undefined;for(const child of this.active.values())child.kill();for(const session of [...this.held.keys()])void this.release(session);}
}
