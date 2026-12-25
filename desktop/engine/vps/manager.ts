// One owner's VPS connector on the desktop (docs/GUC-VPS-ENGINE.md "VPS"): the connection and its secrets, the
// storage router and the mover, the worker (install, tunnel, heartbeat, hand-over) and the AI's vps.* tools. No
// electron: secrets, the engine and the local Files folder come in, so tests drive it with fakes.
import { randomBytes } from "node:crypto";
import type { Db } from "../db.ts";
import type { Engine } from "../index.ts";
import { DeviceStore, sha256 } from "../storage.ts";
import { desktopRunsOffline, STALE_MS, BEAT_MS } from "../../../core/vps/lease.ts";
import { MAIN_MEMORY, MEMORY_NOTES, WORKER_PROTOCOL, type StorageMode, type VpsConfig, type VpsStatus, type VpsTest, type WorkerView } from "../../../core/vps/types.ts";
import { leanState, type WsBatch, type WsCursor } from "../../../core/workspace/ops.ts";
import { generateKey, publicOf } from "./keys.ts";
import { DROPPED, SshLink, isDrop, plain, type LinkConfig, type VpsLink } from "./link.ts";
import { installDocker, installWorker, reviveWorker, sendSecret, stopWorker, testServer, WORKER_PORT } from "./install.ts";
import { Migrator } from "./migrate.ts";
import { antigravitySignIn, claudeSignIn, cliSignedIn, codexSignIn, installCli, restartWorker, type ServerCli } from "./cli.ts";
import { StorageRouter, type LocalBlobs } from "./router.ts";
import { VpsStore, vpsRoot } from "./store.ts";
import { WorkerClient } from "./rpc.ts";
import { exportState, mergeState, type OrganizerState } from "../organizer-sync.ts";
import type { KeptYear } from "../transcript-kept.ts";
import { VpsTools } from "./tools.ts";
import { DiskLimit, sshDisk } from "./limit.ts";

/** Everything kept in the Vault under vps-<owner>: the connection, its key or password, and the worker's secrets. */
export type VpsVault = {
  config?: VpsConfig; privateKey?: string; passphrase?: string; password?: string; allowPassword?: boolean;
  /** mode "vps": files are copied to the VPS too (the PC always keeps them). `off`: the person turned copies off. */
  storage?: { mode: StorageMode; cap?: number; off?: boolean };
  worker?: { enabled: boolean; kind?: "docker" | "systemd"; key: string; rpc: string; installedAt?: number; /** The app version whose bundle it runs. */ version?: string; /** It holds the notes themselves (MEMORY_NOTES). */ notes?: boolean };
  modelKey?: { provider: "anthropic"; key: string; model?: string };
};
export type Secrets = { get<T>(key: string): Promise<T | undefined>; set(key: string, value: unknown): Promise<void>; delete(key: string): Promise<void> };
export type ManagerDeps = {
  owner: string; secrets: Secrets; local: LocalBlobs; files: string;
  engine: () => Promise<Engine>;
  /** The worker bundle on this device (desktop-dist/worker). */
  bundle: string; accountService: string;
  /** This app's version: a worker installed by another version is refreshed with this one's bundle. */
  version?: string;
  /** A fresh relay token for the worker (POST /engine/token as the signed-in person). */
  engineToken?: () => Promise<string | undefined>;
  connect?: (c: LinkConfig) => Promise<VpsLink & { fingerprint?: string; firstTime?: boolean }>;
  log?: (m: string) => void;
  changed?: (what: "status" | "migration" | "worker" | "workspace") => void;
  notify?: (n: { key: string; title: string; body: string; open?: object }) => void;
  /** A sign-in window on this PC for a CLI signing in on the server; `landed` hears each address it reaches. */
  openSignIn?: (url: string, landed: (url: string) => void) => () => void;
  /** The AI this PC uses (its signed-in CLI), so the VPS gets the same one. */
  preferredCli?: () => Promise<ServerCli | undefined>;
  /** Tests: the time. */
  clock?: () => number;
  /** Sends one of the person's files on this PC to their Telegram (a file asked for there while the PC was off):
   *  "sent", "gone" (deleted since, or never this PC's) or "later" (Telegram couldn't be reached). */
  sendToTelegram?: (fileId: string) => Promise<"sent" | "gone" | "later">;
  /** What Clem learned about the person, as the main thread recalls it (desktop/memory.ts): the worker's Telegram answers
   *  get it too (sealed, MAIN_MEMORY), sent with the workspace when it changed. */
  learned?: () => Promise<string>;
  /** The notes themselves, while a memory feature needs them on the worker (desktop/memory-tools.ts memoryBundle);
   *  nothing otherwise, and a copy sent earlier is then removed. */
  memoryNotes?: () => Promise<unknown>;
  /** Carries out here what the person asked on Telegram to remember or forget while the worker answered; gives the ids
   *  that are done. */
  takeMemory?: (changes: unknown[]) => Promise<string[]>;
};
/** Reconnecting after a failure waits one beat, then two, four, eight, at most ten minutes (any action tries at once). */
export const RETRY_MAX_MS = 10 * 60_000;
/** How often the organizer's state is exchanged with the worker while connected (and at once after reconnecting). */
export const ORG_SYNC_MS = 5 * 60_000;
/** Beats in a row nothing else may read the Telegram inbox before this PC does, while the VPS is out of its reach. */
const TELEGRAM_QUIET = 5;
/** How long a just-updated or restarted worker gets to start before not answering counts (a beat and a half). */
export const SETTLE_MS = 90_000;
/** Beats in a row the worker didn't answer while SSH did, before Clem starts it again (at most once in 10 minutes). */
export const REVIVE_AFTER = 3;
/** What the person reads when the connection drops during the switch and a second try didn't help either. */
export const INSTALL_DROPPED = "The connection to your VPS dropped while Clem was setting it up. Nothing was left half-done: turn it on again and Clem picks up where it stopped.";

export class VpsManager {
  readonly owner: string;
  private d: ManagerDeps;
  private linkJob?: Promise<VpsLink>;
  private routerJob?: Promise<StorageRouter>;
  private migrator?: Migrator;
  private client?: WorkerClient; private tunnel?: { port: number; close(): void };
  private lastWorker = 0; private workerRunner = false; private workerModel: WorkerView["model"] = "none"; private workerError?: string; private workerAiError?: string;
  private beat?: ReturnType<typeof setInterval>;
  private lastTest?: VpsTest; private online?: boolean;
  private pushTimer?: ReturnType<typeof setTimeout>;
  readonly tools: VpsTools;
  /** The same tools for the Telegram main thread: a server change is asked in words, as on the worker (core/vps/ask.ts). */
  readonly wordTools: VpsTools;
  /** At most 82% of the VPS disk full because of Clem (core/vps/limit.ts): measured with df there, every 5 minutes. */
  readonly limit: DiskLimit;
  constructor(d: ManagerDeps) {
    this.d = d; this.owner = d.owner;
    this.tools = new VpsTools(() => this.link());
    this.wordTools = new VpsTools(() => this.link(), { words: true });
    this.limit = new DiskLimit({ measure: sshDisk(() => this.link(), vpsRoot(d.owner)), clock: d.clock });
  }
  private key() { return "vps-" + this.owner; }
  async vault(): Promise<VpsVault> { return (await this.d.secrets.get<VpsVault>(this.key())) || {}; }
  private async save(patch: Partial<VpsVault>) { const v = { ...(await this.vault()), ...patch }; await this.d.secrets.set(this.key(), v); return v; }
  private log(m: string) { this.d.log?.(m); }

  // ---------- Connection ----------
  private linkConfig(v: VpsVault): LinkConfig {
    if (!v.config) throw Error("Set up the VPS first.");
    return { host: v.config.host, port: v.config.port, user: v.config.user, fingerprint: v.config.fingerprint, ...(v.privateKey ? { privateKey: v.privateKey, passphrase: v.passphrase } : {}), ...(v.allowPassword && v.password ? { password: v.password } : {}) };
  }
  private now() { return (this.d.clock || Date.now)(); }
  link(): Promise<VpsLink> {
    // A connection that died (the server closed it, the PC slept) is never handed out again.
    if (this.current?.closed) { this.linkJob = undefined; this.current = undefined; this.tunnel?.close(); this.tunnel = undefined; this.client = undefined; }
    this.linkJob ||= (async () => {
      const c = this.linkConfig(await this.vault());
      const l = await (this.d.connect || SshLink.connect)(c);
      this.online = true; this.current = l;
      return l;
    })().catch((e) => { this.linkJob = undefined; this.online = false; throw e; });
    return this.linkJob;
  }
  private async drop() { const j = this.linkJob; this.linkJob = undefined; this.current = undefined; this.tunnel?.close(); this.tunnel = undefined; this.client = undefined; await j?.then((l) => l.close()).catch(() => {}); }

  /** Host, port and user (and password only with the advanced toggle). A changed host forgets the old fingerprint. */
  async setup(c: { host: string; port: number; user: string; auth: "key" | "password"; password?: string; allowPassword?: boolean }) {
    const v = await this.vault();
    const same = v.config && v.config.host === c.host && v.config.port === c.port;
    if (c.auth === "password" && !c.allowPassword) throw Error("Password sign-in is off. Turn it on under Advanced, or use a key.");
    await this.save({ config: { host: c.host, port: c.port, user: c.user, auth: c.auth, ...(same && v.config?.fingerprint ? { fingerprint: v.config.fingerprint } : {}), ...(v.config?.publicKey ? { publicKey: v.config.publicKey } : {}) }, allowPassword: !!c.allowPassword, ...(c.password ? { password: c.password } : c.auth === "key" ? { password: undefined } : {}) });
    await this.drop();
    return this.status();
  }
  /** A new ed25519 key: the private half stays in the Vault; the window gets only the public line. */
  async generate() {
    const k = generateKey("clem-" + this.owner.slice(0, 8));
    const v = await this.vault();
    await this.save({ privateKey: k.privateKey, passphrase: undefined, config: { ...(v.config || { host: "", port: 22, user: "", auth: "key" }), auth: "key", publicKey: k.publicKey } });
    await this.drop();
    return { publicKey: k.publicKey };
  }
  async pasteKey(privateKey: string, passphrase?: string) {
    const publicKey = publicOf(privateKey, passphrase);
    const v = await this.vault();
    await this.save({ privateKey: privateKey.trim() + "\n", passphrase: passphrase || undefined, config: { ...(v.config || { host: "", port: 22, user: "", auth: "key" }), auth: "key", publicKey } });
    await this.drop();
    return { publicKey };
  }
  /** Test connection: trust on first use stores the fingerprint; a changed one is refused with a plain message. */
  async test(): Promise<VpsTest> {
    await this.drop();
    try {
      const v = await this.vault();
      const l = await this.link() as SshLink;
      const t = await testServer(l);
      if (!v.config?.fingerprint && t.fingerprint) await this.save({ config: { ...v.config!, fingerprint: t.fingerprint } });
      this.lastTest = t;
    } catch (e) {
      this.lastTest = { ok: false, error: (e as Error).message, ...((e as { fingerprint?: string }).fingerprint ? { fingerprint: (e as { fingerprint?: string }).fingerprint } : {}) };
    }
    this.d.changed?.("status");
    return this.lastTest;
  }
  /** Forgets the server, its key, the worker's secrets here and the stored fingerprint. The PC keeps every file; one
   *  still only on the VPS (an older install) is brought here first, so nothing is lost. The VPS copies stay there. */
  async forget() {
    if (await this.vpsOnly().catch(() => 0)) {
      void this.fillLocal().catch(() => {});
      throw Error("A few files are still only on your VPS. Clem is copying them to this PC; try again in a moment.");
    }
    this.stopHeartbeat();
    await this.drop();
    await this.d.secrets.delete(this.key());
    this.lastTest = undefined; this.online = undefined;
    await (await this.d.engine()).runner(true);
    return this.status();
  }

  // ---------- Storage ----------
  private store?: VpsStore;
  /** The VPS store while connected (reads and writes fail plainly when the server can't be reached). */
  vpsStore(): VpsStore | undefined {
    if (!this.store) this.store = new VpsStore(() => { if (!this.current) throw Error("Your VPS isn't reachable right now."); return this.current; }, vpsRoot(this.owner), { onExpose: (id, path) => this.adopt(id, path) });
    return this.current ? this.store : undefined;
  }
  /** The live link, for the synchronous store getters (kept fresh by `link()` calls and the heartbeat). */
  private current?: VpsLink;
  async ready() { try { this.current = await this.link(); return true; } catch { this.current = undefined; return false; } }
  private async adopt(fileId: string, path: string) {
    const r = await this.router(), size = await this.current?.size(path) || 0;
    await r.markVps(fileId, path, VpsStore.hashOf(path), size, false);
  }
  async mode(): Promise<StorageMode> { return (await this.vault()).storage?.mode || "device"; }
  private modeNow: StorageMode = "device";
  router(): Promise<StorageRouter> {
    this.routerJob ||= (async () => {
      const v = await this.vault(); this.modeNow = v.storage?.mode || "device";
      const engine = await this.d.engine();
      return new StorageRouter({ db: engine.db as Db, owner: this.owner, local: this.d.local, remote: () => this.vpsStore(), mode: () => this.modeNow, log: (m) => this.log(m), limit: this.limit }).init();
    })().catch((e) => { this.routerJob = undefined; throw e; });
    return this.routerJob;
  }
  private async migratorFor() {
    if (!this.migrator) {
      const engine = await this.d.engine();
      this.migrator = new Migrator({ db: engine.db, owner: this.owner, router: await this.router(), local: this.d.local, remote: () => this.vpsStore(), device: new DeviceStore(this.d.files), log: (m) => this.log(m), limit: this.limit,
        onProgress: () => { this.d.changed?.("migration"); } });
    }
    return this.migrator;
  }
  /** "Keep a copy of my files on the VPS" (owner, 2026-11-15: files live on both). On: every file is copied there too,
   *  quietly, under the 82% limit (the mover "up"). Off: the VPS copies are removed, each only once this PC holds it
   *  (the mover "down"). The PC always keeps everything. `person`: they chose it (remembered, so the switch respects it). */
  async setCopies(on: boolean, o: { person?: boolean } = {}) {
    const v = await this.vault();
    this.modeNow = on ? "vps" : "device";
    // Off by the person's word is remembered (the switch then leaves copies off); on, or off by the switch, isn't.
    const off = on ? false : (o.person ?? true) ? true : !!v.storage?.off;
    await this.save({ storage: { mode: this.modeNow, ...(off ? { off: true } : {}) } });
    this.d.changed?.("status");
    // The worker keeps files (CMS ones it saves) only with copies on.
    void this.secretChanged("copies", on).catch((e) => this.log("[vps] copies: " + (e as Error).message));
    if (await this.ready()) void (await this.migratorFor()).start(on ? "up" : "down").catch((e) => this.log("[vps] copies: " + (e as Error).message));
    return this.status();
  }
  async copies() { return (await this.mode()) === "vps"; }
  /** Files whose only copy is on the VPS (installs from before the PC kept everything). */
  async vpsOnly() {
    const engine = await this.d.engine();
    const rows = await engine.db.query<{ file_id: string }>("select file_id from file_objects where owner_id = $1 and location = 'vps' and (file_id like 'ws:%' or file_id like 'guc:%')", [this.owner]);
    let n = 0;
    for (const r of rows) if (r.file_id.startsWith("guc:") || !(await this.d.local.has(r.file_id.slice(3)))) n++;
    return n;
  }
  private filling?: Promise<number>;
  /** Brings every file that is only on the VPS to this PC, quietly (resumed on the next beat after a dropped link).
   *  A workspace file keeps its VPS copy; a CMS file's VPS copy goes once this PC's copy is checked. */
  fillLocal() {
    return (this.filling ||= (async () => {
      const engine = await this.d.engine(), r = await this.router();
      const rows = await engine.db.query<{ file_id: string }>("select file_id from file_objects where owner_id = $1 and location = 'vps' and (file_id like 'ws:%' or file_id like 'guc:%')", [this.owner]);
      let n = 0;
      for (const row of rows) {
        if (row.file_id.startsWith("ws:")) { const id = row.file_id.slice(3); if (!(await this.d.local.has(id))) { await r.readFile(id); n++; } }
        else { await (await this.migratorFor()).bringDown(row.file_id); n++; }
      }
      return n;
    })().finally(() => { this.filling = undefined; }));
  }
  private copiedAt = 0;
  /** On the heartbeat, at most every ten minutes: files only on the VPS come here, and with copies on, files without
   *  a VPS copy (new ones a dropped link left out, ones that didn't fit before) are copied. Never blocks anything. */
  private async keepCopies() {
    if (this.now() - this.copiedAt < 10 * 60_000) return;
    this.copiedAt = this.now();
    const m = await this.migratorFor();
    if (m.busy) return;
    await this.fillLocal();
    if (this.modeNow === "vps") await m.start("up");
  }
  /** After a restart: carry on a copy or a removal that was running or paused. */
  async resumeMove() { if (!(await this.vault()).config) return; if (await this.ready()) await (await this.migratorFor()).resume(); }

  // ---------- Worker ----------
  /** "Run Clem's background jobs on my VPS": install or refresh the worker, send its secrets sealed, start the
   *  heartbeat. The desktop keeps running jobs until the worker's first beat takes the lease. */
  async enableWorker(progress?: (label: string) => void) {
    // One switch does it all: Docker first when the server can take it (else systemd with Node, as before)…
    const installed = await installDocker(await this.link(), progress).catch((e) => { this.log("[vps] docker: " + (e as Error).message); return false; });
    if (installed) await this.drop(); // the docker group counts only on a new SSH session
    await this.retryDropped(() => this.install(progress));
    // Its database starts empty: subject links and settings, the organizer's settings, watches and mutes follow.
    await this.handover().catch((e) => this.log("[vps] handover: " + (e as Error).message));
    this.startHeartbeat();
    await this.pushWorkspace(true);
    // …and files kept on the VPS as well (copied, never moved), unless the person turned that off…
    if (!(await this.vault()).storage?.off) await this.setCopies(true, { person: false }).catch((e) => this.log("[vps] copies: " + (e as Error).message));
    // …then the same AI as this PC, installed and signed in on the server (one sign-in window, once). Never one the
    // person doesn't use: with no AI signed in on this PC, Settings offers the choice instead.
    const v = await this.vault(), cli = await this.d.preferredCli?.().catch(() => undefined);
    if (!v.modelKey && cli && !this.workerUses(cli)) await this.connectCli(cli).catch((e) => this.log("[vps] ai: " + (e as Error).message));
    return this.status();
  }
  /** Uploads this app's worker bundle with the worker's key and secrets, and starts it (its database is kept). */
  private async install(progress?: (label: string) => void) {
    const v = await this.vault();
    const l = await this.link();
    const key = v.worker?.key || randomBytes(32).toString("base64"), rpc = v.worker?.rpc || randomBytes(32).toString("hex");
    const engineToken = await this.d.engineToken?.().catch(() => undefined);
    const guc = await this.d.secrets.get("guc-" + this.owner);
    const secrets: Record<string, unknown> = { rpc, ...(guc ? { ["guc-" + this.owner]: guc } : {}), ...(engineToken ? { "engine-token": engineToken } : {}), ...(v.modelKey ? { model: v.modelKey } : {}) };
    const r = await installWorker({ link: l, owner: this.owner, bundle: this.d.bundle, key: Buffer.from(key, "base64"), secrets, accountService: this.d.accountService, publicHost: v.config?.host, progress, ...(v.config ? { hostAccess: { user: v.config.user, port: v.config.port, ...(v.config.fingerprint ? { fingerprint: v.config.fingerprint } : {}) } } : {}) });
    await this.save({ worker: { enabled: true, kind: r.kind, key, rpc, installedAt: Date.now(), ...(this.d.version ? { version: this.d.version } : {}) } });
  }
  /** A step over SSH that the connection dropping in the middle of shouldn't break: tried again once on a fresh
   *  connection (every step of the install can run twice), then one plain sentence. */
  private async retryDropped<T>(fn: () => Promise<T>): Promise<T> {
    try { return await fn(); } catch (e) {
      if (!isDrop(e) && !this.current?.closed) throw Error(plain(e));
      this.log("[vps] connection dropped; trying once more");
      await this.drop();
      try { return await fn(); } catch (e2) { throw Error(isDrop(e2) || this.current?.closed ? INSTALL_DROPPED : plain(e2)); }
    }
  }
  private refreshing?: Promise<void>; private refreshFailed = 0;
  /** The worker is being rebuilt with this version (an app update): it doesn't answer for a few minutes, which is
   *  not a fault, so Settings says "Updating" and nothing restarts it meanwhile. */
  private updating = false;
  /** Until when a worker that was just updated or restarted may still be starting: not answering then is expected, so
   *  it is neither shown as an error nor counted as a failure (the person saw "unable to connect" flash after updates). */
  private settleUntil = 0;
  private settling() { return this.updating || this.now() < this.settleUntil; }
  private settle() { this.settleUntil = this.now() + SETTLE_MS; }
  /** After an app update the worker on the VPS still runs the old version's code (its GUC reading, its jobs), and a
   *  worker whose health names another protocol than this desktop's (WORKER_PROTOCOL) may not understand it: either
   *  is refreshed with this version's bundle once, in the background, keeping its database. The desktop keeps the
   *  lease meanwhile as usual (an unreachable worker is covered by desktopRunsOffline). A failed refresh waits 30 minutes. */
  refreshWorker(force = false) {
    if (!this.refreshing && this.now() - this.refreshFailed < 30 * 60_000) return Promise.resolve();
    this.refreshing ||= (async () => {
      const v = await this.vault();
      if (!v.worker?.enabled) return;
      if (!force && (!this.d.version || v.worker.version === this.d.version)) return;
      this.log("[vps] refreshing the worker" + (this.d.version ? " to " + this.d.version : ""));
      this.updating = true; this.d.changed?.("worker");
      await this.retryDropped(() => this.install());
      this.client = undefined; this.tunnel?.close(); this.tunnel = undefined;
      await this.pushWorkspace(true);
    })().then(() => { this.refreshing = undefined; }, (e) => { this.log("[vps] worker refresh: " + (e as Error).message); this.refreshing = undefined; this.refreshFailed = this.now(); })
      .finally(() => { if (this.updating) { this.updating = false; this.settle(); this.workerDown = 0; this.failures = 0; this.retryAt = 0; void this.heartbeat(); } });
    return this.refreshing;
  }
  async disableWorker() {
    const v = await this.vault();
    // Plans made or changed while the worker ran come back to this PC's engine before it stops (the newer copy wins).
    if (v.worker?.enabled) {
      const plans = await this.worker().then((c) => c.call<unknown[]>("rawGradePlans", [])).catch(() => []);
      if (Array.isArray(plans) && plans.length) await (await this.d.engine()).putGradePlans(plans as any).catch(() => {});
      // So do the reminders, mutes, watches and routines set there, and what was already said.
      await this.worker().then(async (c) => this.syncTranscript(c, await this.d.engine())).catch(() => {});
      await this.worker().then(async (c) => this.syncOrganizer(c, await this.d.engine())).catch((e) => this.log("[vps] organizer state: " + (e as Error).message));
    }
    if (v.worker?.notes) await this.worker().then((c) => this.pullMemory(c)).catch((e) => this.log("[vps] memory: " + (e as Error).message));
    // What it knew about the person goes too: from here on a note forgotten on this PC could not be forgotten there.
    if (v.worker?.enabled) await this.secretChanged(MAIN_MEMORY, undefined).then(() => this.secretChanged(MEMORY_NOTES, undefined)).catch((e) => this.log("[vps] memory off the server: " + (e as Error).message));
    this.learnedSent = this.notesSent = undefined;
    if (v.worker?.kind) await stopWorker(await this.link(), this.owner, v.worker.kind).catch((e) => this.log("[vps] stop worker: " + (e as Error).message));
    await this.save({ worker: v.worker ? { ...v.worker, enabled: false, notes: undefined } : undefined });
    // Off is off: the VPS copies go too (each only once this PC holds it); the person's own choice is remembered.
    if (v.storage?.mode === "vps") await this.setCopies(false, { person: false }).catch((e) => this.log("[vps] copies: " + (e as Error).message));
    this.stopHeartbeat(); this.tunnel?.close(); this.tunnel = undefined; this.client = undefined;
    this.workerRunner = false;
    await (await this.d.engine()).runner(true);
    return this.status();
  }
  /** A changed secret (a new GUC password; GUC disconnected) for an installed worker. */
  async secretChanged(name: string, value: unknown) {
    const v = await this.vault();
    if (!v.worker?.enabled) return;
    await sendSecret(await this.link(), this.owner, Buffer.from(v.worker.key, "base64"), name, value);
  }
  // ---------- AI on the VPS ----------
  private signIn?: NonNullable<WorkerView["signIn"]>; private pasteCode?: (code: string) => void;
  /** "Use Gemini / Claude / ChatGPT on my VPS": installs the CLI inside the worker, signs it in there with the person's own
   *  account (a window on this PC for Gemini and Claude, a device code for Codex), then restarts the worker so it uses it.
   *  Returns at once; progress is in `status().worker.signIn`. */
  async connectCli(chosen?: ServerCli) {
    // Unnamed (Settings' "Set up the AI"): the AI this PC uses, never a default the person may not have.
    const cli = chosen || this.serverCli(await this.d.preferredCli?.().catch(() => undefined));
    if (!cli) throw Error("Sign in to Gemini, Claude or ChatGPT under Models first, then Clem sets up the same one on your VPS.");
    const v = await this.vault();
    if (!v.worker?.enabled || !v.worker.kind) throw Error("Turn on background jobs on your VPS first.");
    if (this.signIn && ["installing", "waiting", "finishing"].includes(this.signIn.step)) return this.status();
    const kind = v.worker.kind, owner = this.owner;
    const step = (s: NonNullable<WorkerView["signIn"]>) => { this.signIn = s; this.d.changed?.("worker"); };
    step({ cli, step: "installing" });
    void (async () => {
      const l = await this.link();
      await installCli(l, kind, owner, cli);
      if (!(await cliSignedIn(l, kind, owner, cli))) {
        let done: Promise<boolean>;
        if (cli === "codex") { const c = await codexSignIn(l, kind, owner); step({ cli, step: "waiting", url: c.url, code: c.code }); done = c.done; }
        else {
          if (!this.d.openSignIn) throw Error("Sign-in windows need the Clem desktop app.");
          const c = await (cli === "antigravity" ? antigravitySignIn : claudeSignIn)(l, kind, owner, this.d.openSignIn);
          this.pasteCode = c.paste; step({ cli, step: "waiting", url: c.url }); done = c.done;
        }
        const ok = await done; this.pasteCode = undefined;
        if (!ok || !(await cliSignedIn(l, kind, owner, cli))) throw Error("The sign-in on your VPS didn't finish. Try again.");
      }
      step({ cli, step: "finishing" });
      this.settle();
      await restartWorker(l, kind, owner);
      this.settle();
      this.client = undefined; this.tunnel?.close(); this.tunnel = undefined;
      // It answers again within seconds; the next heartbeat reads its model.
      for (let i = 0; i < 12 && this.workerModel !== "cli"; i++) { await new Promise((r) => setTimeout(r, 5000)); await this.heartbeat().catch(() => {}); }
      this.signIn = undefined; this.d.changed?.("worker");
    })().catch((e) => { this.pasteCode = undefined; step({ cli, step: "failed", error: (e as Error).message }); });
    return this.status();
  }
  /** The AI for the VPS when none was named: the one this PC uses (Gemini is the same Antigravity agent as here). */
  private serverCli(preferred?: ServerCli): ServerCli | undefined { return preferred; }
  /** Whether the worker answers with this AI already (its health lists the ones signed in there). */
  private workerUses(cli: ServerCli) { return this.workerModel === "cli" && this.workerClis.includes(cli); }
  /** The AIs the worker can answer with, the first one answering (its health's `cli`). */
  private workerClis: string[] = [];
  /** Set up once per run of the app, on its own: the person's AI on a worker that isn't using it yet. */
  private aiChecked = false;
  /** A code the person copied from Claude's page, if the window didn't hand it over by itself. */
  pasteCliCode(code: string) { if (!this.pasteCode) throw Error("No sign-in is waiting for a code."); this.pasteCode(code); return { ok: true }; }

  async setModelKey(k?: { key: string; model?: string }) { await this.save({ modelKey: k?.key ? { provider: "anthropic", key: k.key.trim(), ...(k.model ? { model: k.model } : {}) } : undefined }); await this.secretChanged("model", k?.key ? (await this.vault()).modelKey : undefined); return this.status(); }

  private async worker(): Promise<WorkerClient> {
    if (this.client) return this.client;
    const v = await this.vault();
    if (!v.worker?.enabled) throw Error("The worker is off.");
    this.tunnel ||= await (await this.link()).tunnel(WORKER_PORT);
    this.client = new WorkerClient(`http://127.0.0.1:${this.tunnel.port}`, v.worker.rpc);
    return this.client;
  }
  /** The worker's engine, while it is the one running jobs (the window's requests go there). */
  async remote(): Promise<WorkerClient | undefined> {
    if (!this.workerRunner || this.now() - this.lastWorker > STALE_MS) return undefined;
    return this.worker().catch(() => undefined);
  }
  /** Where the person is (core/presence.ts), as main last said: sent to the worker when it changes and every
   *  PRESENCE_EVERY_MS (`again`), so the worker's organizer knows whether to say things in the app only, or on Telegram
   *  with a toast. The answer carries the worker's toasts for this PC, shown at once. Never opens a connection itself. */
  private presenceNow?: { main: boolean };
  presence(p: { main: boolean }, again = false) {
    const changed = this.presenceNow?.main !== p.main;
    this.presenceNow = { main: p.main === true };
    if (changed || again) void this.sendPresence();
  }
  private async sendPresence() {
    const c = this.client, p = this.presenceNow;
    if (!c || !p) return;
    const r = await c.call<{ notices?: { key: string; title: string; body: string; open?: object }[] }>("worker.presence", [p]).catch(() => null);
    for (const n of r?.notices || []) this.d.notify?.(n);
  }
  /** When the organizer's state was last exchanged with the worker (0: on the next beat, e.g. after reconnecting). */
  private orgSyncedAt = 0;
  async syncOrganizer(c: WorkerClient, engine: { db: import("../db.ts").Db; owner: string }) {
    const theirs = await c.call<OrganizerState>("worker.orgState");
    const mine = await exportState(engine.db, engine.owner);
    await c.call("worker.orgMerge", [mine]);
    await mergeState(engine.db, engine.owner, theirs);
  }
  /** The transcript's kept years both ways: a year the VPS lost comes back from this PC, and the other way round. */
  async syncTranscript(c: Pick<WorkerClient, "call">, engine: Pick<Engine, "keptTranscript" | "putTranscript">) {
    const theirs = await c.call<KeptYear[]>("keptTranscript"), mine = await engine.keptTranscript();
    if (mine.length) await c.call("putTranscript", [mine]);
    if (Array.isArray(theirs) && theirs.length) await engine.putTranscript(theirs);
  }
  private beating?: Promise<void>; private lastBeat = 0; private awakeSince = 0; private failures = 0; private retryAt = 0; private workerDown = 0; private revivedAt = 0;
  /** One beat: step the lease on the worker; this engine runs jobs only when the lease says so, or when the worker
   *  has been unreachable for longer than STALE_MS. Pulls the worker's notices; Telegram stays here without its model.
   *  Beats never overlap; after a failure the next tries back off (RETRY_MAX_MS); the first beat after the PC slept
   *  reconnects before deciding anything, so a laptop that wakes never runs jobs the worker is already running. */
  heartbeat() { return (this.beating ||= this.beatOnce().finally(() => { this.beating = undefined; })); }
  private async beatOnce() {
    const engine = await this.d.engine(), now = this.now();
    const slept = this.lastBeat > 0 && now - this.lastBeat > 3 * BEAT_MS;
    this.lastBeat = now;
    // The first beat after the app started is like waking: a connection that isn't up yet (login before Wi-Fi) is not a
    // worker that has been away, so the jobs stay with it until it has been out of reach for STALE_MS from here.
    this.awakeSince ||= now;
    // Time asleep doesn't count as the worker being out of reach: only time awake without reaching it does.
    if (slept) { this.log("[vps] back after a pause: reconnecting"); this.retryAt = 0; this.awakeSince = now; await this.drop(); }
    let desktopRuns: boolean;
    try {
      if (now < this.retryAt) throw Error(this.workerError || DROPPED);
      const { c, health } = await this.connected();
      const { lease, run } = await c.lease();
      this.lastWorker = lease.seen.worker || 0;
      this.workerRunner = lease.holder === "worker";
      this.workerModel = (health.model as WorkerView["model"]) || "none";
      this.workerAiError = typeof health.aiError === "string" && health.aiError ? health.aiError.slice(0, 200) : undefined;
      this.workerClis = Array.isArray(health.cli) ? (health.cli as unknown[]).map(String) : [];
      this.workerError = undefined; this.failures = 0; this.retryAt = 0; this.workerDown = 0;
      // What the worker couldn't keep on the VPS past the limit, waiting for this PC (shown with the storage).
      if (Array.isArray(health.waiting)) void this.router().then((r) => { r.waiting = (health.waiting as unknown[]).map(String).slice(0, 5); }).catch(() => {});
      // Deletes made while the VPS was out of reach are applied now, once, never on bytes the worker uses again.
      void this.sweepDeletes(c).catch((e) => this.log("[vps] deletes: " + (e as Error).message));
      // The person's standing answer is "send them to my PC": CMS files the worker skipped at the limit are fetched here.
      if (Number(health.waitingCms) > 0) void this.fetchWaiting(c).catch((e) => this.log("[vps] waiting: " + (e as Error).message));
      // Copies kept or not, by the person's word on Telegram with this PC off: carried out now.
      if (typeof health.copiesWish === "boolean") { const want = health.copiesWish; void this.setCopies(want).then(() => c.call("worker.copiesDone")).catch((e) => this.log("[vps] copies: " + (e as Error).message)); }
      // Files only on the VPS come here; files without a VPS copy go there (copies on), quietly.
      void this.keepCopies().catch((e) => this.log("[vps] copies: " + (e as Error).message));
      // Files asked for on Telegram while only on this PC: sent now that the PC is online, each once, no question.
      if (Number(health.pendingSends) > 0 && this.d.sendToTelegram) void this.sendPending(c).catch((e) => this.log("[vps] telegram: " + (e as Error).message));
      // A worker with another protocol than this desktop's is brought up to date (it keeps its database).
      if (health.version !== WORKER_PROTOCOL) void this.refreshWorker(true);
      // An up-to-date worker that doesn't answer with the AI this PC uses (a Gemini person whose VPS was given Claude
      // Code, or none) gets it, once per run: installed quietly, then Google's (or the provider's) one sign-in window.
      else if (!this.aiChecked && !this.signIn && !(await this.vault()).modelKey) {
        this.aiChecked = true;
        void this.d.preferredCli?.().then((cli) => { if (cli && !this.workerUses(cli)) return this.connectCli(cli); }).catch((e) => this.log("[vps] ai: " + (e as Error).message));
      }
      if ((await this.vault()).worker?.notes) await this.pullMemory(c).catch((e) => this.log("[vps] memory: " + (e as Error).message));
      // The worker changed the workspace (Telegram, a sweep, a routine) since this PC last pulled: the window pulls.
      const head = health.ws as { id: string; seq: number } | null | undefined;
      if (head && (head.seq > this.pulled || head.id !== this.wsHead?.id)) { this.wsHead = head; this.d.changed?.("workspace"); }
      // Reached again after a while (the laptop woke): the worker gets this PC's workspace first.
      if (Date.now() - this.pushedAt > 10 * 60_000) void this.pushWorkspace(true);
      desktopRuns = run;
      this.telegramThere = false; this.quietThere = 0;
      await this.sendPresence();
      // The organizer's own state (reminders, what was sent and said) both ways, so whichever side runs Clem next rings
      // the same reminders and never says again what the other said (desktop/engine/organizer-sync.ts).
      if (now - this.orgSyncedAt > ORG_SYNC_MS) await this.syncTranscript(c, engine).catch((e) => this.log("[vps] transcript: " + (e as Error).message));
      if (now - this.orgSyncedAt > ORG_SYNC_MS) await this.syncOrganizer(c, engine).then(() => { this.orgSyncedAt = now; }, (e) => this.log("[vps] organizer state: " + (e as Error).message));
      for (const n of await c.notices().catch(() => [])) this.d.notify?.(n);
    } catch (e) {
      this.client = undefined; this.tunnel?.close(); this.tunnel = undefined; this.orgSyncedAt = 0;
      this.workerError = this.settling() ? undefined : (e as Error).message;
      if (now >= this.retryAt && !this.settling()) { this.failures++; this.retryAt = now + Math.min(RETRY_MAX_MS, BEAT_MS * 2 ** (this.failures - 1)) - 1000; }
      // Just woke and still can't reach it: decide on the next beat, not on a connection the sleep broke.
      desktopRuns = slept ? engine.isRunner : desktopRunsOffline(Math.max(this.lastWorker, this.awakeSince), now);
      if (desktopRuns) { this.workerRunner = false; await this.whoHasTelegram(engine); }
    }
    engine.telegram.hold?.(desktopRuns && this.telegramThere);
    await engine.runner(desktopRuns);
    // Known from the worker itself: one this PC hasn't reached yet may well have an AI and be answering.
    if (!desktopRuns && this.lastWorker && this.workerModel === "none") engine.telegram.start();
    this.d.changed?.("worker");
  }
  /** The VPS out of this PC's reach may still be running Clem (a network that blocks SSH): Clem's server sees an engine
   *  reading the Telegram inbox while this PC isn't. Then this PC runs the jobs, as before, and Telegram stays with the
   *  VPS, so nothing is answered or sent there twice. Once nothing has read the inbox for TELEGRAM_QUIET beats (a long
   *  answer pauses the reading), this PC takes Telegram too. */
  private telegramThere = false; private quietThere = 0;
  private async whoHasTelegram(engine: Engine) {
    // Reading the inbox here already: "online" would be this PC itself.
    if (engine.telegram.reading && !this.telegramThere) return;
    const online = await engine.telegram.status?.(true).then((s) => !!s.paired?.online, () => undefined);
    if (online) { this.telegramThere = true; this.quietThere = 0; }
    else if (online === false && this.telegramThere && ++this.quietThere >= TELEGRAM_QUIET) this.telegramThere = false;
  }
  /** The worker's client through a live connection. SSH answering while the worker doesn't, beat after beat, means
   *  the worker is down (stopped, crashed, hung): Clem starts it again, at most once in ten minutes. */
  private async connected(): Promise<{ c: WorkerClient; health: Record<string, unknown> }> {
    const l = await this.link();
    try {
      const c = await this.worker();
      return { c, health: await c.health() };
    } catch (e) {
      const unreachable = (e as { unreachable?: boolean }).unreachable || /Not allowed|refused|isn't answering|didn't answer/i.test((e as Error).message);
      if (!unreachable || l.closed || this.settling()) throw e;
      this.workerDown++;
      const v = await this.vault();
      if (this.workerDown >= REVIVE_AFTER && v.worker?.kind && this.now() - this.revivedAt > 10 * 60_000) {
        this.revivedAt = this.now();
        this.log("[vps] the worker isn't answering; starting it again");
        this.settle();
        await reviveWorker(l, this.owner, v.worker.kind).catch((err) => this.log("[vps] revive: " + (err as Error).message));
        this.settle();
        this.client = undefined; this.tunnel?.close(); this.tunnel = undefined;
      }
      throw e;
    }
  }
  startHeartbeat() { if (this.beat) return; void this.refreshWorker(); void this.heartbeat(); this.beat = setInterval(() => void this.heartbeat(), BEAT_MS); this.beat.unref?.(); }
  /** The PC woke from sleep or came back online (main hears powerMonitor): beat now instead of within the minute. */
  wake() { if (this.beat) { this.lastBeat = 1; void this.heartbeat(); } }
  stopHeartbeat() { if (this.beat) clearInterval(this.beat); this.beat = undefined; }
  /** The workspace the worker's agent and organizer work on (core/workspace/ops.ts leanState: chats cut to their
   *  latest messages, files as metadata with where their bytes are on the VPS), sent when it changes (at most every
   *  20 s) and when the worker is reached again. The worker keeps its own changes the desktop hasn't saved on top. */
  async pushWorkspace(now = false, state?: unknown) {
    if (!(await this.vault()).worker?.enabled) return;
    const send = async () => {
      this.pushTimer = undefined;
      try {
        const lean = leanState(state ?? await this.workspaceState?.());
        await (await this.worker()).pushWorkspace({ ...lean, files: await this.withBlobs(lean.files) });
        this.pushedAt = Date.now();
        await this.pushLearned();
      } catch (e) { this.log("[vps] workspace push: " + (e as Error).message); }
    };
    if (now) return send();
    if (!this.pushTimer) { this.pushTimer = setTimeout(() => void send(), 20_000); this.pushTimer.unref?.(); }
  }
  private pushedAt = 0;
  private learnedSent?: string;
  /** What Clem learned about the person, to the worker when it changed (the worker's Telegram answers use it). */
  async pushLearned() {
    if (!this.d.learned) return;
    try {
      const text = await this.d.learned();
      if (text !== this.learnedSent) {
        await this.secretChanged(MAIN_MEMORY, text);
        this.learnedSent = text;
      }
      await this.pushNotes();
    } catch (e) { this.log("[vps] memory push: " + (e as Error).message); }
  }
  /** What was asked for on Telegram there, taken into memory here, sent back as part of the notes, then let go there. */
  private async pullMemory(c: WorkerClient) {
    const changes = this.d.takeMemory ? await c.call<unknown[]>("worker.memoryChanges").catch(() => []) : [];
    if (!Array.isArray(changes) || !changes.length) return;
    const done = await this.d.takeMemory!(changes);
    await this.pushLearned();
    await c.call("worker.memoryChangesDone", [done]);
  }
  private notesSent?: string;
  /** The notes themselves (MEMORY_NOTES), when they changed; taken off the server again once nothing needs them there. */
  private async pushNotes() {
    const notes = await this.d.memoryNotes?.(), v = await this.vault();
    if (!v.worker?.enabled) return;
    if (!notes) {
      if (!v.worker.notes) return;
      // What was asked for there and not taken yet comes first.
      const changes = this.d.takeMemory ? await this.worker().then((c) => c.call<unknown[]>("worker.memoryChanges")).catch(() => []) : [];
      if (Array.isArray(changes) && changes.length) { const done = await this.d.takeMemory!(changes); await (await this.worker()).call("worker.memoryChangesDone", [done]); }
      await this.secretChanged(MEMORY_NOTES, undefined);
      this.notesSent = undefined;
      const { notes: _sent, ...worker } = v.worker;
      return void await this.save({ worker });
    }
    const said = JSON.stringify(notes);
    if (said === this.notesSent) return;
    // Noted before it goes, so a copy is never left behind unknown.
    if (!v.worker.notes) await this.save({ worker: { ...v.worker, notes: true } });
    await this.secretChanged(MEMORY_NOTES, notes);
    this.notesSent = said;
  }
  /** Each file with where its bytes are on the VPS (content-addressed: the worker reads the same name on its disk). */
  private async withBlobs(files: { id: string }[]) {
    const engine = await this.d.engine();
    const rows = await engine.db.query<{ file_id: string; path: string; size: string; sha256: string }>("select file_id, path, size, sha256 from file_objects where owner_id = $1 and location = 'vps' and (file_id like 'ws:%' or file_id like 'guc:%')", [this.owner]);
    const at = new Map(rows.map((r) => [r.file_id, r]));
    return files.map((f) => {
      const r = at.get(f.id.startsWith("guc_") ? "guc:" + f.id.slice(4) : "ws:" + f.id);
      if (!r) return f;
      const ext = (r.path.split("/").pop() || "").split(".")[1] || "";
      return { ...f, blob: { sha256: r.sha256, ext, size: Number(r.size) } };
    });
  }
  /** Deletes the PC made while the VPS was out of reach (router vps_deletes), applied now: bytes the worker's copy
   *  uses again (the same content re-added) are left. */
  private async sweepDeletes(c: WorkerClient) {
    const r = await this.router();
    const [pending] = await (await this.d.engine()).db.query<{ n: number }>("select count(*)::int as n from vps_deletes where owner_id = $1", [this.owner]);
    if (!pending?.n) return 0;
    const used = new Set(await c.call<string[]>("worker.blobs").catch(() => null) || []);
    return r.sweepDeletes((path) => used.has((path.split("/").pop() || "").split(".")[0]));
  }
  /** vps.cleanup from the window's AI: the worker clears its copies of CMS files (desktop/engine/vps/cms-cache.ts). */
  async cleanup(o: { olderThanDays?: number }) {
    if (!(await this.vault()).worker?.enabled) return { cleared: 0, note: "Clem isn't running on the VPS, so it keeps no CMS files there. Say so plainly." };
    return (await this.worker()).call<unknown>("worker.cleanup", [o]);
  }
  /** vps.waiting from the window's AI: what the worker left off the VPS at its limit (information only). */
  async waiting() {
    const w = await (await this.worker()).call<{ items: { item: string; name: string; bytes: number }[] }>("worker.waiting");
    return { items: w.items };
  }
  /** CMS files the worker couldn't keep past the limit, fetched by this PC (through the worker, from the CMS) and kept in
   *  its own Files: the PC keeps everything. */
  private fetching?: Promise<void>;
  /** Files that could not be fetched, and when each is tried again: 5 minutes, then twice as long each time, up to six
   *  hours. Every heartbeat used to ask for all of them again, each a whole download that failed the same way. */
  private fetchLater = new Map<string, { tries: number; at: number }>();
  private fetchWaiting(c: WorkerClient) {
    return (this.fetching ||= (async () => {
      const w = await c.call<{ items: { item: string; name: string }[]; cms?: { item: string; name: string }[] }>("worker.waiting");
      const engine = await this.d.engine(), store = new DeviceStore(this.d.files), done: { item: string; path: string; sha256: string; size: number }[] = [];
      const wanted = w.cms || w.items.filter((i) => i.item.startsWith("cms:")), still = new Set(wanted.map((i) => i.item));
      for (const item of this.fetchLater.keys()) if (!still.has(item)) this.fetchLater.delete(item);
      for (const it of wanted.filter((i) => (this.fetchLater.get(i.item)?.at ?? 0) <= Date.now()).slice(0, 25)) {
        const id = it.item.replace(/^(cms|pc):/, "");
        try {
          const f = await c.file(id), bytes = f.bytes, hash = sha256(bytes), ext = /\.([a-z0-9]{1,5})$/i.exec(f.name)?.[1]?.toLowerCase() || "";
          const path = await store.put(hash, ext, bytes);
          await engine.db.query("insert into file_objects (owner_id, file_id, location, path, sha256, size, material_id, name, mime, saved_at) values ($1, $2, 'device', $3, $4, $5, $6, $7, $8, now()) on conflict (owner_id, file_id) do update set location = 'device', path = excluded.path, sha256 = excluded.sha256, size = excluded.size", [this.owner, "guc:" + id, path, hash, bytes.length, id, f.name, f.type]);
          done.push({ item: it.item, path, sha256: hash, size: bytes.length });
          this.fetchLater.delete(it.item);
        } catch (e) {
          const tries = (this.fetchLater.get(it.item)?.tries ?? 0) + 1;
          this.fetchLater.set(it.item, { tries, at: Date.now() + Math.min(6 * 3600_000, 5 * 60_000 * 2 ** (tries - 1)) });
          this.log("[vps] waiting: " + (e as Error).message);
          // The connection went: the rest would only fail the same way.
          if ((e as { unreachable?: boolean }).unreachable) break;
        }
      }
      if (done.length) await c.call("worker.waitingDone", [done]);
    })().finally(() => { this.fetching = undefined; }));
  }
  /** vps.keep from the window's AI: where one file is kept (router.keepOn). */
  private sending?: Promise<void>;
  /** Files asked for on Telegram while the PC was off and only here: sent from this PC, then cleared on the worker. */
  sendPending(c: WorkerClient) {
    return (this.sending ||= (async () => {
      const list = await c.call<{ id: string; name: string }[]>("worker.pendingSends");
      const done: string[] = [];
      for (const f of list) { const r = await this.d.sendToTelegram!(f.id).catch(() => "later" as const); if (r !== "later") done.push(f.id); }
      if (done.length) await c.call("worker.sendsDone", [done]);
    })().finally(() => { this.sending = undefined; }));
  }
  async keep(fileId: string, where: "pc" | "vps" | "auto") { return (await this.router()).keepOn(fileId, where === "auto" ? undefined : where); }

  /** What the worker changed in the workspace since `cursor` (the window's own `State.vpsSync`): files it made are
   *  known to this PC's router as files on the VPS before the window sees them. Null without a worker copy. */
  async pullOps(cursor?: WsCursor | null): Promise<WsBatch | null> {
    const v = await this.vault();
    if (!v.worker?.enabled) return null;
    const batch = await (await this.worker()).ops(cursor);
    if (!batch) return null;
    const r = await this.router(), keeps: [string, "pc" | "vps" | undefined][] = [];
    for (const op of batch.ops) {
      // A file the AI deleted on the VPS is deleted here too: its bytes, its row and its cache entry (once: the cursor).
      if (op.t === "del" && op.kind === "file") { await r.deleteFile(op.id).catch((e) => this.log("[vps] pull: " + (e as Error).message)); continue; }
      // Where the person said it's kept (vps.keep on the VPS): this PC moves it.
      if (op.t === "put" && op.kind === "file" && typeof op.item.keep === "string") keeps.push([String(op.item.id), op.item.keep === "pc" || op.item.keep === "vps" ? op.item.keep : undefined]);
      // A file the worker couldn't keep on the VPS past its storage limit came with its bytes: kept on this PC now.
      if (op.t === "put" && op.kind === "file" && typeof op.item.inline === "string") {
        const { inline, blob: _b, ...file } = op.item as { id: string; inline: string; blob?: unknown };
        await r.writeFile(file.id, new Uint8Array(Buffer.from(inline, "base64"))).catch((e) => this.log("[vps] pull: " + (e as Error).message));
        (op as { item: unknown }).item = file;
        continue;
      }
      if (op.t !== "put" || op.kind !== "file" || !op.item.blob) continue;
      const { blob, ...file } = op.item as { id: string; blob: { sha256: string; ext: string; size: number } };
      const store = this.vpsStore();
      if (!/^[a-f0-9]{64}$/.test(blob.sha256)) continue;
      const path = store ? store.pathOf(blob.sha256, blob.ext) : `${vpsRoot(this.owner)}/${blob.sha256}${blob.ext ? "." + blob.ext : ""}`;
      if (!file.id.startsWith("guc_")) await r.markVps(file.id, path, blob.sha256, blob.size, false).catch((e) => this.log("[vps] pull: " + (e as Error).message));
      (op as { item: unknown }).item = file;
    }
    // After the files are known where they are: the person's word on where each is kept is carried out.
    for (const [id, where] of keeps) await r.keepOn(id, where).catch((e) => this.log("[vps] keep: " + (e as Error).message));
    this.pulled = Math.max(this.pulled, batch.last);
    return batch;
  }
  private pulled = 0; private wsHead?: { id: string; seq: number };
  /** The worker runs Clem's jobs (and the person's routines) right now: the window leaves them to it. */
  workerRuns() { return this.workerRunner && Date.now() - this.lastWorker <= STALE_MS; }
  /** The saved workspace (main sets this to the window's state.json reader). */
  workspaceState?: () => Promise<unknown>;
  /** Copies what the worker's empty database needs from this engine's. */
  private async handover() {
    const engine = await this.d.engine(), c = await this.worker();
    for (const l of await engine.links()) {
      const view = await engine.subject(l.subjectId);
      await c.call("link", [l.subjectId, l.courseKey]).catch(() => {});
      await c.call("setSettings", [l.subjectId, { save: view.settings.save, check: view.settings.check, drive: view.settings.drive, storage: view.settings.storage }]).catch(() => {});
    }
    await c.call("organizer.setSettings", [await engine.organizer.settings()]).catch(() => {});
    // Grade plans (the GUC hub's Grade planner) go with it, so the worker answers "what do I need in the final" the same.
    const plans = await engine.rawGradePlans().catch(() => []);
    if (plans.length) await c.call("putGradePlans", [plans]).catch(() => {});
    await this.syncTranscript(c, engine).catch(() => {});
  }

  async status(): Promise<VpsStatus> {
    const v = await this.vault();
    const none = { mode: v.storage?.mode || "device" as const, device: 0, vps: 0, files: { device: 0, vps: 0 } };
    // The disk is measured (again every 5 minutes) while the VPS answers; Settings shows Clem's share of it.
    if (v.config && this.current && !this.current.closed) await this.limit.size().catch(() => undefined);
    const storage = v.config ? await this.router().then((r) => r.usage(), () => none) : none;
    const migration = v.config ? await this.migratorFor().then((m) => m.view(), () => undefined) : undefined;
    const worker: WorkerView = { enabled: !!v.worker?.enabled, installed: !!v.worker?.installedAt, ...(v.worker?.kind ? { kind: v.worker.kind } : {}), runner: !v.worker?.enabled ? "desktop" : this.lastWorker ? (this.workerRunner ? "worker" : "desktop") : "unknown", ...(this.lastWorker ? { heartbeat: this.lastWorker } : {}), model: v.modelKey ? "api" : this.workerModel, ...(this.workerError && v.worker?.enabled && !this.settling() ? { error: this.workerError } : {}), ...(this.updating && v.worker?.enabled ? { updating: true } : {}), ...(this.workerAiError && v.worker?.enabled ? { aiError: this.workerAiError } : {}), ...(this.signIn && v.worker?.enabled ? { signIn: this.signIn } : {}) };
    return { connected: !!v.config?.host && !!(v.privateKey || v.password), ...(v.config ? { config: v.config } : {}), ...(this.online !== undefined ? { online: this.online } : {}), ...(this.lastTest ? { lastTest: this.lastTest } : {}), storage, ...(migration ? { migration } : {}), worker, passwordAllowed: !!v.allowPassword };
  }
  async close() { this.stopHeartbeat(); if (this.pushTimer) clearTimeout(this.pushTimer); await this.migrator?.abort().catch(() => {}); await this.drop(); }
}
