import {spawn} from 'node:child_process';
import {createWriteStream, existsSync, readdirSync} from 'node:fs';
import {mkdir, rename, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {newer} from './engines.ts';

// Google's official Antigravity agent for other apps: the "antigravity-acp" server Google publishes in the Agent Client
// Protocol registry (github.com/agentclientprotocol/registry), the same program T3 Code and other ACP clients run.
// Clem reads the registry's listing for the newest version, downloads Google's own Windows build from dl.google.com when
// the person clicks Install, checks that both programs carry Google's valid code signature, and runs them unmodified.
// Nothing is bundled or redistributed, and Clem never calls Google's services itself.

export const ANTIGRAVITY_REGISTRY = 'https://raw.githubusercontent.com/agentclientprotocol/registry/main/antigravity-acp/agent.json';
const PLATFORMS: Record<string, {key: string; file: string}> = {x64: {key: 'windows-x86_64', file: 'x86_64'}, arm64: {key: 'windows-aarch64', file: 'arm64'}};
export const ANTIGRAVITY_FILES = {server: 'agy_acp_server.exe', harness: 'localharness_external.exe'};
/** The agent's two ways of handing out its Google sign-in page: through BROWSER (Clem's helper), or printed. */
export const ANTIGRAVITY_URL_MARKER = '__CLEM_ANTIGRAVITY_URL__', ANTIGRAVITY_URL_PRINTED = 'Open the following link to authenticate the ACP server: ';
/** Google's sign-in page, as the agent builds it, with a loopback return address on the machine it runs on. */
export function googleSignInUrl(text: string) {
  try {
    const url = new URL(text.trim());
    const back = url.searchParams.get('redirect_uri') || '';
    return url.origin === 'https://accounts.google.com' && url.pathname === '/o/oauth2/v2/auth' && !url.username && !url.password && /^http:\/\/127\.0\.0\.1:\d{4,5}\/$/.test(back) ? url.href : null;
  } catch { return null; }
}
/**
 * What a turn that ended with this text means. The agent reports a failed turn as a message of its own, not as an
 * error: an exhausted plan ("Usage Limit Reached"), a model error ("Agent execution error: …") and a connection it could
 * not get back ("Agent connection was lost …").
 */
export function replyProblem(text: string): {kind: 'limit' | 'error' | 'transient' | 'signed-out'; message: string; resetsAt?: number; note?: string} | null {
  const t = text.trim();
  if (rawServiceError(t)) return replyProblem('Agent execution error: ' + t);
  if (/^Usage Limit Reached\b/.test(t)) {
    const delay = t.match(/(?:in|after)\s+((?:\d+\s+(?:day|hour|minute|second)s?(?:,?\s*(?:and\s+)?)?)+)/i)?.[1];
    let seconds = 0;
    for (const [, n, unit] of (delay || '').matchAll(/(\d+)\s+(day|hour|minute|second)/gi)) seconds += Number(n) * ({day: 86400, hour: 3600, minute: 60, second: 1} as Record<string, number>)[unit.toLowerCase()];
    return {kind: 'limit', message: 'Your Google AI plan has no Gemini usage left right now. Try again later or pick another model.', ...(seconds ? {resetsAt: Date.now() + seconds * 1000} : {})};
  }
  if (/^Agent connection was lost\b/.test(t)) return {kind: 'transient', message: 'Gemini lost its connection to Google. Check your internet connection, then send your message again.', note: 'Gemini lost its connection to Google; trying again…'};
  if (/^Agent execution error:/.test(t)) {
    if (/RESOURCE_EXHAUSTED|Resource has been exhausted|QUOTA|rate limit|\b429\b/i.test(t)) return {kind: 'limit', message: 'Your Google AI plan has no Gemini usage left right now. Try again later or pick another model.'};
    if (/UNAUTHENTICATED|\b401\b|invalid_grant|sign in|logged out/i.test(t)) return {kind: 'signed-out', message: 'Sign in to Gemini again in Settings → Models.'};
    if (/UNAVAILABLE|\b50[234]\b|overloaded|DEADLINE_EXCEEDED|Deadline expired|timed? ?out|connection/i.test(t)) return {kind: 'transient', message: 'Gemini is busy right now. Try again in a moment.', note: 'Gemini is busy; trying again in a moment…'};
    if (/SUBSCRIPTION_REQUIRED|not eligible|ineligible/i.test(t)) return {kind: 'error', message: 'Google says this account has no Gemini plan. Check your Google AI plan, or pick another model.'};
    // Anything else (an internal error, a malformed tool call) is usually Google's for a moment: tried again, with its reason.
    const reason = t.replace(/^Agent execution error:\s*/, '');
    return {kind: 'transient', message: couldNot(reason), note: `Gemini hit an error (${shortReason(reason)}); trying again…`};
  }
  return null;
}
/**
 * Google's own error, handed on by the agent as if it were the reply: its service's fixed sentence for a status, alone in
 * the message, or the client's "Error 400, Message: …, Status: …". This is what a stream Google breaks off partway leaves.
 */
const RAW_ERRORS = [
  /^Error \d{3}, Message: [^\n]*, Status: [A-Z_]+(?:, Details: [^\n]*)?$/,
  /^(?:Request contains an invalid argument|Internal error encountered|An internal error has occurred|The service is currently unavailable|The model is overloaded|Resource has been exhausted(?: \(e\.g\. check quota\))?|Deadline expired before operation could complete|The operation was cancelled)\.(?: Please (?:re)?try[^\n]{0,160})?$/,
];
export const rawServiceError = (text: string) => RAW_ERRORS.some((error) => error.test(text.trim()));
/** What a turn Google cut off partway is asked, in the same conversation. */
export const CARRY_ON = 'The connection to the model dropped before you finished. Carry on from where you stopped: keep the work already done, do only what is left, then write your whole reply to the person (what you wrote before the drop is not shown).';
/** An error's first line, short enough for the status line under an answer. */
export function shortReason(detail: string) {
  return detail.split(/\r?\n/).map((l) => l.trim()).find(Boolean)?.replace(/\s+/g, ' ').slice(0, 80).replace(/[.\s]+$/, '') || 'no reason given';
}
/** The failure with the agent's own reason (its first line, short), so a person can tell what went wrong. */
export function couldNot(detail = '') {
  const reason = detail.split(/\r?\n/).map((l) => l.trim()).find(Boolean)?.replace(/\s+/g, ' ').slice(0, 160).replace(/[.\s]+$/, '');
  return reason ? `Gemini could not complete this request (${reason}). Try again, or pick another model.` : 'Gemini could not complete this request. Try again, or pick another model.';
}
/** Whether a failure is one a retry may fix: anything that is not the account, the plan or the model. */
export const lasting = (message: string) => /^(Sign in|Google says|This Gemini model)/.test(message);

/** The largest download accepted (Google's Windows archive is about 130 MB). */
const MAX_ARCHIVE = 1_000_000_000;

/** This PC's build from the registry listing, only when it is Google's own download of the version listed. */
export function antigravityRelease(manifest: any, arch = process.arch) {
  const platform = PLATFORMS[arch];
  const version = String(manifest?.version || '');
  const archive = String(manifest?.distribution?.binary?.[platform?.key || '']?.archive || '');
  if (!platform || manifest?.id !== 'antigravity-acp' || !/^\d+\.\d+\.\d+$/.test(version)) return null;
  const expected = `https://dl.google.com/agy-extensions/releases/windows/agy-acp-server-${version}-windows-${platform.file}.zip`;
  return archive === expected ? {version, url: archive} : null;
}

function run(executable: string, args: string[], timeout: number) {
  return new Promise<{code: number | null; out: string}>((resolve) => {
    let out = '';
    let child;
    try { child = spawn(executable, args, {windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe']}); }
    catch { resolve({code: null, out: ''}); return; }
    const timer = setTimeout(() => child.kill(), timeout);
    child.stdout.on('data', (d) => { out = (out + d).slice(-20000); });
    child.stderr.on('data', (d) => { out = (out + d).slice(-20000); });
    child.on('error', () => { clearTimeout(timer); resolve({code: null, out}); });
    child.on('close', (code) => { clearTimeout(timer); resolve({code, out}); });
  });
}

/** Whether every file carries a valid Authenticode signature issued to Google LLC (Windows checks the chain itself). */
export async function signedByGoogle(paths: string[]) {
  const list = paths.map((p) => `'${p.replace(/'/g, "''")}'`).join(',');
  const script = `Get-AuthenticodeSignature -LiteralPath ${list} | ForEach-Object { [pscustomobject]@{s=[string]$_.Status;n=[string]$_.SignerCertificate.Subject} } | ConvertTo-Json -Compress`;
  const {code, out} = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], 60000);
  if (code !== 0) return false;
  try {
    const parsed = JSON.parse(out.trim());
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    return rows.length === paths.length && rows.every((r: any) => r?.s === 'Valid' && /^CN=Google LLC,/.test(String(r?.n || '')));
  } catch { return false; }
}

export type AntigravityInstall = {version: string; server: string; harness: string};

/**
 * The Antigravity agent Clem runs, kept in `<data>/engines/antigravity/<version>` (shared by every Antigravity account).
 * `CLEM_ANTIGRAVITY_EXECUTABLE` points at another copy of agy_acp_server.exe (its harness beside it) instead.
 */
export class AntigravityEngine {
  private root: string;
  private configured: string | undefined;
  private job: Promise<AntigravityInstall> | null = null;
  constructor(local: string, configured = process.env.CLEM_ANTIGRAVITY_EXECUTABLE) { this.root = join(local, 'engines', 'antigravity'); this.configured = configured; void this.prune(); }
  private versions() {
    try {
      return readdirSync(this.root, {withFileTypes: true})
        .filter((e) => e.isDirectory() && /^\d+\.\d+\.\d+$/.test(e.name) && existsSync(join(this.root, e.name, ANTIGRAVITY_FILES.server)) && existsSync(join(this.root, e.name, ANTIGRAVITY_FILES.harness)))
        .map((e) => e.name).sort((a, b) => (newer(a, b) ? -1 : newer(b, a) ? 1 : 0));
    } catch { return []; }
  }
  /** The newest installed copy, read at every start, so an update takes effect on the next agent without a restart. */
  installed(): AntigravityInstall | null {
    if (this.configured) return existsSync(this.configured) ? {version: 'custom', server: this.configured, harness: join(this.configured, '..', ANTIGRAVITY_FILES.harness)} : null;
    const best = this.versions()[0];
    return best ? {version: best, server: join(this.root, best, ANTIGRAVITY_FILES.server), harness: join(this.root, best, ANTIGRAVITY_FILES.harness)} : null;
  }
  /** At start no agent is running yet: only the newest copy is kept (each is about 230 MB), and unpacking left behind goes. */
  private async prune() {
    const keep = this.versions()[0];
    try {
      for (const entry of readdirSync(this.root, {withFileTypes: true}))
        if ((keep && entry.name !== keep && /^\d+\.\d+\.\d+$/.test(entry.name)) || entry.name.startsWith('.staging-')) await rm(join(this.root, entry.name), {recursive: true, force: true}).catch(() => {});
    } catch { /* nothing installed yet */ }
  }
  /** Installs (or updates to) the newest version; a second click joins the install that is running. */
  install() {
    this.job ??= this.fetch().finally(() => { this.job = null; });
    return this.job;
  }
  /** Updates an installed agent when Google lists a newer one; never throws. Resolves true when a newer one was installed. */
  async update() {
    const have = this.installed();
    if (!have || this.configured) return false;
    try { return (await this.install()).version !== have.version; }
    catch (error) { console.warn('Gemini update:', (error as Error)?.message || error); return false; }
  }
  private async fetch(): Promise<AntigravityInstall> {
    if (process.platform !== 'win32' || !PLATFORMS[process.arch]) throw Error('Gemini is available for Windows on x64 and Arm PCs.');
    let manifest: any;
    try { manifest = await (await fetch(ANTIGRAVITY_REGISTRY, {signal: AbortSignal.timeout(20000)})).json(); }
    catch { throw Error('Couldn’t reach the Gemini download. Check your internet connection and try again.'); }
    const release = antigravityRelease(manifest);
    if (!release) throw Error('Google’s Gemini download is not available right now. Try again later.');
    const have = this.installed();
    if (have && have.version !== 'custom' && !newer(release.version, have.version)) return have;
    await mkdir(this.root, {recursive: true});
    const staging = join(this.root, '.staging-' + release.version), archive = staging + '.zip';
    await rm(staging, {recursive: true, force: true});
    await mkdir(staging, {recursive: true});
    try {
      let response: Response;
      try { response = await fetch(release.url, {signal: AbortSignal.timeout(30 * 60_000)}); }
      catch { throw Error('Couldn’t reach the Gemini download. Check your internet connection and try again.'); }
      // Google's own download host, wherever it redirected within Google.
      if (!response.ok || !response.body || !/^https:\/\/([a-z0-9-]+\.)*(google\.com|gvt1\.com)\//.test(response.url)) throw Error('The Gemini download failed. Try again.');
      if (Number(response.headers.get('content-length') || 0) > MAX_ARCHIVE) throw Error('The Gemini download is larger than expected.');
      let bytes = 0;
      const body = Readable.fromWeb(response.body as any);
      body.on('data', (chunk: Buffer) => { bytes += chunk.length; if (bytes > MAX_ARCHIVE) body.destroy(Error('The Gemini download is larger than expected.')); });
      await pipeline(body, createWriteStream(archive));
      // Windows' own tar reads zip archives; only the two programs are taken out.
      const tar = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
      const unpacked = await run(tar, ['-xf', archive, '-C', staging, ANTIGRAVITY_FILES.server, ANTIGRAVITY_FILES.harness], 10 * 60_000);
      const server = join(staging, ANTIGRAVITY_FILES.server), harness = join(staging, ANTIGRAVITY_FILES.harness);
      if (unpacked.code !== 0 || !existsSync(server) || !existsSync(harness)) throw Error('Gemini didn’t finish installing. Try again, or contact support@m4labs.xyz.');
      if (!(await signedByGoogle([server, harness]))) throw Error('The Gemini download is not signed by Google, so Clem did not install it.');
      await rm(join(this.root, release.version), {recursive: true, force: true});
      await rename(staging, join(this.root, release.version));
    } finally {
      await rm(archive, {force: true}).catch(() => {});
      await rm(staging, {recursive: true, force: true}).catch(() => {});
    }
    // The copy that was in use stays until the next start (an answer may be running on it); anything older goes.
    for (const old of this.versions().slice(2)) await rm(join(this.root, old), {recursive: true, force: true}).catch(() => {});
    return this.installed()!;
  }
}

// ---------- Models (shared with the VPS worker: desktop/engine/vps/antigravity.ts) ----------
/** The options of one of the agent's session settings ("model", "thinking_level"), with nested groups flattened. */
type Choice = {value: string; name: string; description?: string};
function selectOptions(configOptions: any, id: string, category: string): {options: Choice[]; current?: string} {
  const option = (Array.isArray(configOptions) ? configOptions : []).find((o: any) => o?.id === id || o?.category === category);
  if (option?.type !== 'select' || !Array.isArray(option.options)) return {options: []};
  const flat: any[] = option.options.flatMap((o: any) => (Array.isArray(o?.options) ? o.options : [o]));
  const seen = new Set<string>();
  const options = flat.flatMap((o): Choice[] => {
    const value = typeof o?.value === 'string' ? o.value : '';
    if (!/^[A-Za-z0-9._:\/-]{1,120}$/.test(value) || seen.has(value)) return [];
    seen.add(value);
    const name = typeof o.name === 'string' && o.name.trim() ? o.name.trim().slice(0, 80) : value;
    return [{value, name, ...(typeof o.description === 'string' && o.description.trim() ? {description: o.description.trim().slice(0, 200)} : {})}];
  });
  return {options, current: typeof option.currentValue === 'string' ? option.currentValue : undefined};
}
/** The models the agent offers this account, from session/new's `model` setting (or ACP's older `models` list). */
export function parseAntigravityModels(setup: any): {models: {id: string; name: string; description?: string}[]; current?: string} {
  const {options, current} = selectOptions(setup?.configOptions, 'model', 'model');
  if (options.length) return {models: options.map((o) => ({id: o.value, name: o.name, ...(o.description ? {description: o.description} : {})})), current};
  const listed = Array.isArray(setup?.models?.availableModels) ? setup.models.availableModels : [];
  const models = listed.filter((m: any) => typeof m?.modelId === 'string' && /^[A-Za-z0-9._:\/-]{1,120}$/.test(m.modelId)).map((m: any) => ({id: m.modelId, name: typeof m.name === 'string' && m.name.trim() ? m.name.trim() : m.modelId}));
  return {models, current: typeof setup?.models?.currentModelId === 'string' ? setup.models.currentModelId : undefined};
}
/** The agent's thinking levels for the selected model, lowest first. */
const LEVEL_ORDER = ['minimal', 'low', 'medium', 'high', 'xhigh', 'extra_high', 'max'];
export function parseAntigravityLevels(configOptions: any) {
  const {options, current} = selectOptions(configOptions, 'thinking_level', 'thought_level');
  const levels = options.map((o) => o.value).filter((v) => /^[a-z_]{2,16}$/.test(v)).sort((a, b) => LEVEL_ORDER.indexOf(a) - LEVEL_ORDER.indexOf(b));
  return {levels, current: current && levels.includes(current) ? current : undefined};
}
