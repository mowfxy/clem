// Clem's background worker on the person's VPS (docs/GUC-VPS-ENGINE.md "Background worker"): the same engine as the
// desktop, headless. Postgres when DATABASE_URL is set (Docker), else PGlite under CLEM_DATA (systemd with Node).
// Secrets come from an AES-256-GCM store under a key file the desktop wrote at install; none is ever logged.
import { readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { BEAT_MS, step, type Lease } from "../core/vps/lease.ts";
import { openPgliteRepairing, openPostgres, type Backend } from "../desktop/engine/db.ts";
import type { EngineHost } from "../desktop/engine/host.ts";
import { Engine } from "../desktop/engine/index.ts";
import { DeviceStore } from "../desktop/engine/storage.ts";
import { apiComplete, cliComplete, guardedComplete, sourceOf, watchedComplete, type Complete, type ModelKey } from "../desktop/engine/vps/headless.ts";
import { UsageGuard } from "../core/usage-guard.ts";
import { PENDING_SENDS, WorkerAgent, type PendingSend } from "../desktop/engine/vps/agent.ts";
import { LocalLink } from "../desktop/engine/vps/local-link.ts";
import { SshLink, type VpsLink } from "../desktop/engine/vps/link.ts";
import { VpsTools } from "../desktop/engine/vps/tools.ts";
import { WorkerWorkspace, type WsState } from "../desktop/engine/vps/workspace.ts";
import { WorkerState } from "../desktop/engine/vps/state.ts";
import { FullNotice } from "../desktop/engine/vps/full.ts";
import { cleanNeed, roomOn } from "../core/vps/limit.ts";
import { clearCmsCopies, clearedNote } from "../desktop/engine/vps/cms-cache.ts";
import { DiskLimit, LimitedStore, Waiting, localDisk } from "../desktop/engine/vps/limit.ts";
import type { DiskSize } from "../core/vps/limit.ts";
import { callPath, serveWorker } from "../desktop/engine/vps/rpc.ts";
import { FileSecrets } from "../desktop/engine/vps/secrets.ts";
import { exportState, mergeState, type OrganizerState } from "../desktop/engine/organizer-sync.ts";
import { serveHooks } from "../desktop/engine/hooks.ts";
import { WorkerMemory } from "../desktop/memory-tools.ts";
import { MAIN_MEMORY, MEMORY_CHANGES, MEMORY_NOTES, WORKER_PROTOCOL } from "../core/vps/types.ts";
import { StudyReminders } from "../desktop/study-reminders.ts";
import { agyCommand } from "../desktop/engine/vps/antigravity.ts";
import { runGucTool, type CmsPdf } from "../desktop/engine/ai-tools.ts";
import type { ToolSubject } from "../core/guc/ai-tools.ts";

/** The endpoint and behaviour this bundle has (core/vps/types.ts WORKER_PROTOCOL): a desktop expecting another refreshes it. */
export const WORKER_VERSION = WORKER_PROTOCOL;
/** Toasts older than an hour a PC still gets when it comes back. */
const OLD_NOTICES = 3;
const here = typeof __filename === "string" ? dirname(__filename) : process.cwd();
type Config = { owner: string; accountService: string; publicHost?: string };

/** How often the worker checks whether to clean up (and how old a viewed or sent CMS copy may get). */
const TIDY_MS = 10 * 60_000;

export async function startWorker(o: { config?: Config; key?: Uint8Array; env?: NodeJS.ProcessEnv; migrations?: string; backend?: Backend; beat?: number; /** Tests: the model. */ complete?: Complete; clock?: () => number; /** Tests: the disk's size. */ disk?: () => Promise<DiskSize> } = {}) {
  const env = o.env || process.env;
  const config: Config = o.config || JSON.parse(readFileSync(join(process.cwd(), "config.json"), "utf8"));
  if (!/^[\w-]{1,100}$/.test(config.owner)) throw Error("Invalid owner in config.json");
  const data = env.CLEM_DATA || join(process.cwd(), "state"), files = env.CLEM_FILES || join(data, "..", "..", "files");
  const key = o.key || Buffer.from(readFileSync(env.CLEM_KEY_FILE || join(process.cwd(), ".key"), "utf8").trim(), "base64");
  const secrets = new FileSecrets(join(data, "secrets"), key);
  const token = await secrets.get<string>("rpc");
  if (!token) throw Error("No RPC token: install the worker from Clem's Settings → Connectors → VPS.");
  await mkdir(data, { recursive: true });
  const log = (level: "info" | "warn" | "error", m: string) => console[level === "info" ? "log" : level](new Date().toISOString(), m);

  // The model: an API key typed for the worker, else a CLI signed in on this server, else rules only.
  const modelKey = o.complete ? undefined : await secrets.get<ModelKey>("model");
  const cli = modelKey || o.complete ? undefined : await cliComplete({ data, warm: true, log: (m) => log("warn", m) });
  const base: Complete | undefined = o.complete || (modelKey ? apiComplete(modelKey) : cli?.complete);
  const model = modelKey ? "api" : cli || o.complete ? "cli" : "none";
  log("info", `[worker] model: ${model}${cli ? " (" + cli.name + ")" : ""}`);
  // Whatever the AI (Claude Code, Codex, Gemini or a key), its last failure is kept until an answer works, and the PC
  // shows it in place of "AI signed in": a CLI that is signed in but can't answer is never silent again.
  const watched = base && watchedComplete(base, (m) => log("warn", m));
  // Under the usage guard (core/usage-guard.ts); a call it holds back is not an AI failure, so it sits outside `watched`.
  const complete: Complete | undefined = watched && guardedComplete(watched.complete, new UsageGuard(undefined, undefined, (m) => log("warn", m)));

  const notices: { key: string; title: string; body: string; open?: object; at?: number }[] = [];
  // What waited for a PC that was off: everything from the last hour, and the latest few from before it, so opening the
  // laptop in the morning doesn't throw up dozens of toasts (all of it is in the main thread).
  const takeNotices = () => {
    if (!notices.length) return [];
    const all = notices.splice(0), old = all.filter((n) => Date.now() - (n.at ?? 0) > 3600_000), drop = new Set(old.slice(0, -OLD_NOTICES));
    keepNotices();
    return all.filter((n) => !drop.has(n)).map(({ at: _at, ...n }) => n);
  };
  // Kept in the worker's state, one write after the other, so what waits for the PC survives a restart.
  let state: WorkerState | undefined, noticesSaved: Promise<unknown> = Promise.resolve();
  const keepNotices = () => { noticesSaved = noticesSaved.then(() => state?.set("notices", notices)).catch((e) => log("warn", "[worker] notices: " + (e as Error).message)); };
  const hookPort = Number(env.CLEM_HOOK_PORT || 7718);
  // Routines' webhooks reach this server from the internet only through HTTPS: CLEM_HOOK_URL names the https:// address
  // a TLS proxy (Caddy, nginx) serves and forwards to the hook port. Without one they answer on this machine only, so a
  // key is never sent in the clear.
  const hookUrl = env.CLEM_HOOK_URL && /^https:\/\/[^/\s]+/i.test(env.CLEM_HOOK_URL) ? env.CLEM_HOOK_URL : undefined;
  if (env.CLEM_HOOK_URL && !hookUrl) log("warn", "[worker] CLEM_HOOK_URL must be an https:// address; routines' webhooks answer on this machine only");
  // At most 82% of this server's disk full because of Clem (core/vps/limit.ts), measured on the files folder.
  await mkdir(files, { recursive: true });
  const measureDisk = o.disk || localDisk(files);
  const limit = new DiskLimit({ measure: measureDisk, clock: o.clock });
  const plainDisk = new DeviceStore(files, { location: "vps", sub: "" });
  // "Keep a copy of my files on the VPS" (the PC sends the person's choice, sealed): off, the VPS keeps no file.
  let copiesOn = (await secrets.get<boolean>("copies")) !== false;
  const disk = new LimitedStore({ inner: plainDisk, limit, root: files, off: () => !copiesOn });
  const workspaceFile = join(data, "workspace.json");
  let engine: Engine | undefined, ws: WorkerWorkspace | undefined, agent: WorkerAgent | undefined;
  let draining = false, again = false, soonTimer: ReturnType<typeof setTimeout> | undefined;
  const soon = () => { if (soonTimer) return; soonTimer = setTimeout(() => { soonTimer = undefined; void work(); }, 2000); soonTimer.unref?.(); };
  const memory = new WorkerMemory({ secrets, notes: MEMORY_NOTES, changes: MEMORY_CHANGES, text: MAIN_MEMORY, clock: o.clock });
  const host: EngineHost = {
    secrets: { get: (k) => secrets.get(k), set: (k, v) => secrets.set(k, v), delete: (k) => secrets.delete(k) },
    // No screen here: the desktop pulls these and shows them; Telegram gets its own pushes through the notifier.
    notify: (n) => { notices.push({ ...n, at: Date.now() }); if (notices.length > 50) notices.shift(); keepNotices(); },
    paths: { data, migrations: o.migrations || join(here, "migrations"), files, temp: join(data, "tmp") },
    log,
    // Something changed (a sweep posted, an action waits): applied to the workspace copy here when this worker runs.
    changed: () => soon(),
    // The workspace copy (desktop/engine/vps/workspace.ts); before any desktop sent one, an older desktop's snapshot.
    workspace: async () => (await ws?.state()) ?? JSON.parse(await readFile(workspaceFile, "utf8").catch(() => "null")),
    ...(complete ? { complete: async ({ system, user, model: m, reasoning, source }) => complete({ system, user: (source ?? sourceOf(system)) === "sweep" ? user + await memory.sweep() : user, model: m, reasoning, source }) } : {}),
    account: async (path, init, signal, timeout = 30_000) => {
      const t = await secrets.get<string>("engine-token");
      if (!t) throw Error("No relay token yet.");
      return fetch(config.accountService + path, { ...init, headers: { ...(init?.headers || {}), authorization: "Engine " + t }, signal: signal || AbortSignal.timeout(timeout) });
    },
    // A Telegram message answered here by the Telegram main thread, as the window answers it (desktop/engine/vps/agent.ts).
    ...(complete ? { converse: (turn) => agent!.converse(turn) } : {}),
    // What Clem says by itself is written by the server's AI (the organizer's briefings), never a template.
    ...(complete ? { speak: (own) => agent!.speak(own), spoken: (key) => agent!.spoken(key) } : {}),
    // Off unless the server says so (docs/GUC-VPS-ENGINE.md): what isn't urgent and comes at night is written in the
    // morning, from what is true then, instead of at night and sent in the morning.
    switches: { morningNews: env.CLEM_MORNING_NEWS === "1", newsFacts: env.CLEM_NEWS_FACTS === "1" },
    fileStore: () => disk,
    fileStores: () => ({ vps: disk }),
    vps: () => ({ files: true }),
    hookBase: () => hookUrl || `http://127.0.0.1:${hookPort}`,
  };
  const backend = o.backend || (env.DATABASE_URL ? await openPostgres(env.DATABASE_URL) : (await openPgliteRepairing(join(data, "db"), (m) => console.warn(m))).backend);
  engine = await Engine.open(config.owner, host, { backend, jobs: false, store: disk });
  // No desktop has said where the person is yet: Clem is closed there, so what Clem says goes to Telegram only
  // (core/presence.ts); the desktop says otherwise within seconds of opening (worker.presence).
  engine.organizer.where = { main: false, at: 0 };
  ws = new WorkerWorkspace({ db: engine.db, owner: config.owner, clock: o.clock, log: (m) => log("warn", m) });
  const waiting = disk.waiting = new Waiting(engine.db, config.owner);
  // On the server itself; a change to it is asked in words, once (core/vps/ask.ts), and runs when the person says yes.
  // Under systemd the worker is the person's user on the host already; in Docker it signs in to the host over SSH with
  // its own key (install.ts authorizeWorker), so commands run on the server, not in the container.
  const hostSsh = await secrets.get<{ user: string; port: number; fingerprint?: string; privateKey: string }>("host-ssh");
  let ssh: SshLink | undefined;
  const selfLink = async (): Promise<VpsLink> => {
    if (!hostSsh || !env.DATABASE_URL) return new LocalLink();
    if (!ssh || ssh.closed) ssh = await SshLink.connect({ host: env.CLEM_HOST_ADDR || "host.docker.internal", port: hostSsh.port || 22, user: hostSsh.user, privateKey: hostSsh.privateKey, fingerprint: hostSsh.fingerprint });
    return ssh;
  };
  const vpsTools = new VpsTools(selfLink, { words: true });
  state = new WorkerState(engine.db, config.owner);
  notices.unshift(...((await state.get<typeof notices>("notices").catch(() => undefined)) || []));
  if (notices.length) keepNotices();
  // Full: told once (desktop/engine/vps/full.ts), nothing asked; checked whenever something is left off and on each beat.
  const full = new FullNotice({ state, waiting, ws, clock: o.clock, log: (m) => log("warn", m),
    full: () => { const d = limit.last; return !!d && roomOn({ total: d.total, free: d.free }) <= 0; },
    post: async (text) => { if ((await engine!.telegram.status().catch(() => null))?.paired) await engine!.telegram.post(text); } });
  waiting.onAdd = () => { void full.check().catch((e) => log("warn", "[worker] full: " + (e as Error).message)); };
  /** A file's bytes leave the store when nothing else uses them; the room counts at once. */
  const dropBytes = async (blob: { sha256: string; ext: string; size: number }, stillUsed: boolean) => {
    if (stillUsed || !/^[a-f0-9]{64}$/.test(blob.sha256)) return 0;
    const path = join(files, blob.sha256 + (blob.ext ? "." + blob.ext : ""));
    if (!(await plainDisk.has(path))) return 0;
    await plainDisk.remove(path);
    limit.freed(blob.size);
    return blob.size;
  };
  // Cleaning up (desktop/engine/vps/cms-cache.ts): the VPS's copies of CMS files go whenever room is needed (they stay
  // on the CMS), and copies fetched only to view or send go after an hour, so the disk never fills with what the CMS keeps.
  const inUse = async () => new Set((((await ws!.state())?.files || []) as { blob?: { sha256: string } }[]).map((f) => f.blob?.sha256).filter((x): x is string => !!x));
  const cleanup = (c: { need?: number; olderThanDays?: number } = {}) => clearCmsCopies({ db: engine!.db, owner: config.owner, store: plainDisk, files, inUse, freed: (b) => limit.freed(b), ...c });
  let tidiedAt = 0;
  const tidy = async () => {
    if (Date.now() - tidiedAt < TIDY_MS) return;
    tidiedAt = Date.now();
    const temp = await engine!.pruneTemp().catch(() => 0);
    // Measured on its own: the storage limit keeps its own measurement (and what it reserved since).
    const d = await measureDisk().catch(() => undefined), need = d ? cleanNeed(d) : 0;
    const c = need > 0 ? await cleanup({ need }) : null;
    if (temp || c?.files) log("info", `[worker] cleaned up: ${c?.files || 0} CMS copies, ${Math.round(((c?.bytes || 0) + temp) / 1048576)} MB`);
  };
  // Telegram's main thread here (no study answers, no files: those are done in the app on the PC).
  if (complete) agent = new WorkerAgent({
    owner: config.owner, complete, engine: () => engine!, ws, files, clock: o.clock, log: (m) => log("warn", m), info: (m) => log("info", m),
    vps: (tool) => vpsTools.run(config.owner, tool),
    vpsPerform: (ask) => vpsTools.perform(config.owner, ask),
    state, waiting: () => waiting.items(),
    learned: (text, workspace) => memory.learned(text, workspace), memory,
    cleanup: async (c) => clearedNote(await cleanup(c)),
  });
  // The flashcards-due reminder (desktop/study-reminders.ts), as the laptop sends it, while this worker runs Clem's jobs:
  // to the PC as a notice and to Telegram when paired. The person's time and switch come from the PC (a sealed secret).
  const studyReminders = new StudyReminders({
    vault: { read: async <T,>(k: string, fallback: T) => (await secrets.get<T>(k)) ?? fallback, write: (k, v) => secrets.set(k, v) },
    workspace: async () => ws!.state(),
    notify: ({ title, body, spaceId }) => {
      host.notify({ key: "study-due:" + spaceId, title, body, open: { route: "#/app" } });
      void engine!.organizer.push("study-due:" + new Date((o.clock || Date.now)()).toISOString().slice(0, 10), title, body, {}, undefined, { channels: ["telegram"] }).catch(() => {});
    },
  });
  // While this worker runs Clem: the organizer's decisions go into the workspace copy, and due routines run.
  async function work() {
    if (draining) { again = true; return; }
    draining = true;
    try {
      do { again = false; if (engine!.isRunner && await ws!.ready()) { await ws!.drain(engine!.organizer); if (agent) while (await agent.routines()); await full.check(); await studyReminders.tick(config.owner, cairoWall((o.clock || Date.now)())).catch((e) => log("warn", "[worker] reminders: " + (e as Error).message)); } } while (again);
    } catch (e) { log("warn", "[worker] workspace: " + (e as Error).message); } finally { draining = false; }
  }

  // Single runner (core/vps/lease.ts): the worker beats every minute and runs jobs while it holds the lease.
  const lease = async (who: "worker" | "desktop") => engine!.db.tx(async (t) => {
    const [row] = await t.query<{ lease: Lease }>("select lease from engine_lease where owner_id = $1 for update", [config.owner]);
    const next = step(row?.lease || null, who, Date.now());
    await t.query("insert into engine_lease (owner_id, lease) values ($1, $2) on conflict (owner_id) do update set lease = excluded.lease", [config.owner, next.lease]);
    return next;
  });
  // One beat at a time: a slow one is not overtaken by the next (it would take the lease back and forth, or tidy twice),
  // unless it hangs for five. Its long work (a routine's answer) is outside: the lease goes on being renewed meanwhile.
  let beating = 0, tidying = false;
  const beat = async () => {
    if (beating && Date.now() - beating < 5 * (o.beat || BEAT_MS)) return;
    const mine = (beating = Date.now());
    let run = false;
    try {
      copiesOn = (await secrets.get<boolean>("copies").catch(() => undefined)) !== false;
      ({ run } = await lease("worker"));
      await engine!.runner(run);
      // Without a model, Telegram messages stay with the desktop's window (it answers as before).
      if (run && !complete) await engine!.telegram.stop();
    } catch (e) { log("warn", "[worker] heartbeat: " + (e as Error).message); run = false; } finally { if (beating === mine) beating = 0; }
    if (run) await work();
    if (tidying) return;
    tidying = true;
    await tidy().catch((e) => log("warn", "[worker] cleanup: " + (e as Error).message)).finally(() => { tidying = false; });
  };
  await beat();
  const timer = setInterval(beat, o.beat || BEAT_MS);

  const server = await serveWorker({
    token, port: Number(env.CLEM_PORT || 7717), host: env.CLEM_BIND || "127.0.0.1", log: (m) => log("warn", m),
    handlers: {
      // With a workspace copy here, this worker applies the organizer's decisions itself (work above): the window
      // gets them as workspace changes, never twice.
      call: async (path, args) => {
        if (path === "organizer.inbox" && await ws!.ready()) return { posts: [], apply: [], revert: [] };
        // The desktop says where the person is (core/presence.ts), every few seconds while Clem is open; the toasts this
        // worker meant for the desktop go back with the answer, so they show within seconds, not at the next heartbeat.
        // The organizer's own state, exchanged with the PC whenever it is connected (desktop/engine/organizer-sync.ts).
        if (path === "worker.orgState") return exportState(engine!.db, config.owner);
        if (path === "worker.orgMerge") { const n = await mergeState(engine!.db, config.owner, args[0] as OrganizerState); if (n && engine!.isRunner) void engine!.organizer.rearm().then(() => engine!.organizer.ring()).catch((e) => log("warn", "[worker] merged state: " + (e as Error).message)); return { changed: n }; }
        if (path === "worker.presence") { await engine!.organizer.present((args[0] || {}) as { main?: unknown }); return { notices: takeNotices() }; }
        // What the worker left off the VPS at its limit (the PC fetches CMS files among them by itself).
        if (path === "worker.waiting") return { items: (await waiting.items()).filter((i) => !i.item.startsWith("pc:")), cms: (await waiting.items()).filter((i) => i.item.startsWith("cms:") || i.item.startsWith("pc:")) };
        // The person said in words, with the PC off, to keep (or stop keeping) copies of files on the VPS: the PC applies it.
        if (path === "worker.copiesDone") { await state.delete("copies-wish"); return { ok: true }; }
        // The PC fetched these CMS files itself and keeps them: they wait no more, and the worker knows where they are.
        if (path === "worker.waitingDone") {
          const done = (Array.isArray(args[0]) ? args[0] : []) as { item: string; path: string; sha256: string; size: number }[];
          for (const d of done) if (d.item.startsWith("cms:") || d.item.startsWith("pc:")) await engine!.db.query("insert into file_objects (owner_id, file_id, location, path, sha256, size, material_id, saved_at) values ($1, $2, 'device', $3, $4, $5, $6, now()) on conflict (owner_id, file_id) do nothing", [config.owner, "guc:" + d.item.replace(/^(cms|pc):/, ""), d.path, d.sha256, d.size, d.item.replace(/^(cms|pc):/, "")]);
          await waiting.clear(done.map((d) => d.item));
          return { ok: true };
        }
        // The content this worker's copy still uses, so a delete the PC made offline never removes bytes re-added since.
        // What the person asked on Telegram to remember or forget (desktop/memory-tools.ts): the PC owns memory and takes it.
        if (path === "worker.memoryChanges") return memory.changes();
        if (path === "worker.memoryChangesDone") { await memory.done((Array.isArray(args[0]) ? args[0] : []).map(String)); return { ok: true }; }
        // Files asked for on Telegram while only on the PC: the PC sends them when it is online, then says so here.
        if (path === "worker.pendingSends") return (await state.get<PendingSend[]>(PENDING_SENDS)) || [];
        if (path === "worker.sendsDone") { const done = new Set((Array.isArray(args[0]) ? args[0] : []).map(String)); await state.set(PENDING_SENDS, ((await state.get<PendingSend[]>(PENDING_SENDS)) || []).filter((x) => !done.has(x.id))); return { ok: true }; }
        // The PC's AI asking for GUC (guc.*) while this worker runs Clem's jobs: run here, on the database the hub reads.
        if (path === "worker.gucTool") {
          const request = (args[0] && typeof args[0] === "object" ? args[0] : {}) as Record<string, unknown>;
          const ctx = (args[1] && typeof args[1] === "object" ? args[1] : {}) as { subjects?: ToolSubject[]; scope?: string; now?: number; visual?: boolean };
          let pdf: CmsPdf | undefined;
          const text = await runGucTool({ pdf: ctx.visual ? value => { pdf = value; } : undefined, engine: engine!, owner: config.owner, subjects: Array.isArray(ctx.subjects) ? ctx.subjects : [], scope: typeof ctx.scope === "string" ? ctx.scope : undefined, now: typeof ctx.now === "number" ? ctx.now : undefined, changed: () => {} }, request);
          return pdf && typeof text === "string" ? { text, pdf } : text;
        }
        // vps.cleanup from the PC's AI: the copies of CMS files here cleared (older than N days when given).
        if (path === "worker.cleanup") { const days = (args[0] as { olderThanDays?: unknown } | undefined)?.olderThanDays; return clearedNote(await cleanup(typeof days === "number" && Number.isFinite(days) && days >= 0 ? { olderThanDays: days } : {})); }
        if (path === "worker.blobs") return (((await ws!.state())?.files || []) as { blob?: { sha256: string } }[]).map((f) => f.blob?.sha256).filter(Boolean);
        return callPath(engine!, path, args);
      },
      workspace: async (snap) => {
        // An older desktop sends the organizer's compact snapshot; a current one its whole (lean) workspace.
        if ((snap as { __snapshot?: boolean })?.__snapshot) await writeFile(workspaceFile, JSON.stringify(snap));
        else {
          // Files the PC deleted: their bytes here go too (when the PC couldn't remove them), and the room counts at once.
          const before = ((await ws!.state())?.files || []) as { id: string; blob?: { sha256: string; ext: string; size: number } }[];
          await ws!.receive(snap as WsState); soon();
          const after = ((await ws!.state())?.files || []) as { id: string; blob?: { sha256: string } }[];
          const kept = new Set(after.map((f) => f.id)), used = new Set(after.map((f) => f.blob?.sha256).filter(Boolean));
          for (const f of before.filter((x) => !kept.has(x.id))) {
            if (f.blob) await dropBytes(f.blob, used.has(f.blob.sha256)).catch(() => {});
            await waiting.clear(["ws:" + f.id]).catch(() => {});
          }
          // Files the desktop now holds aren't waiting for it any more.
          await waiting.clear(((snap as WsState).files || []).map((f) => "ws:" + f.id)).catch(() => {});
        }
        void engine!.organizer.poke("workspace").catch(() => {});
      },
      ops: (cursor) => ws!.opsAfter(cursor),
      file: (id) => engine!.file(id),
      lease: () => lease("desktop"),
      health: async () => ({ ok: true, version: WORKER_VERSION, owner: config.owner, runner: engine!.isRunner ? "worker" : "desktop", model, ...(cli ? { cli: cli.names } : {}), ...(watched?.error() ? { aiError: watched.error() } : {}), db: env.DATABASE_URL ? "postgres" : "pglite", at: Date.now(), ws: await ws!.head().catch(() => null), waiting: await waiting.sentences().catch(() => []), disk: limit.last || null,
        copiesWish: (await state.get<boolean>("copies-wish").catch(() => undefined)) ?? null, waitingCms: (await waiting.items().catch(() => [])).filter((i) => i.item.startsWith("cms:") || i.item.startsWith("pc:")).length,
        pendingSends: ((await state.get<PendingSend[]>(PENDING_SENDS).catch(() => undefined)) || []).length }),
      notices: takeNotices,
    },
  });
  log("info", `[worker] listening on ${env.CLEM_BIND || "127.0.0.1"}:${env.CLEM_PORT || 7717}`);
  // Routines' webhooks (CLEM_HOOK_PORT=0 turns them off). Only the runner answers them. Open to other machines only
  // with an HTTPS address in front, and then only calls that proxy marks as HTTPS.
  const hooks = hookPort ? await serveHooks({ port: hookPort, host: env.CLEM_HOOK_BIND || (hookUrl ? "0.0.0.0" : "127.0.0.1"), requireHttps: true, log: (m) => log("warn", m),
    target: async () => (engine!.isRunner ? (id, key, payload) => engine!.organizer.hook(id, key, payload) : undefined) }).catch((e) => { log("warn", "[worker] webhooks off: " + (e as Error).message); return undefined; }) : undefined;
  const stop = async () => { await ssh?.close().catch(() => {}); clearInterval(timer); if (soonTimer) clearTimeout(soonTimer); server.close(); hooks?.close(); await agent?.idle(); await noticesSaved; await engine!.close(); };
  return { engine, host, server, stop, model, ws, agent, port: (server.address() as { port: number }).port, work, full, waiting, limit, state, studyReminders, notices };
}

/** The time as Cairo's wall clock in this machine's local fields: the reminder's hour is the person's (a server often
 *  runs on UTC), as on their laptop. */
export function cairoWall(t: number) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(t).map((x) => [x.type, x.value]));
  return new Date(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
}

// Run directly (node index.cjs), not when imported by a test. `node index.cjs agy …`: the desktop setting up Gemini
// (Google's Antigravity agent) in this worker's data folder over SSH (desktop/engine/vps/antigravity.ts).
if (typeof require !== "undefined" && require.main === module && process.argv[2] === "agy") {
  agyCommand(process.argv.slice(3), process.env.CLEM_DATA || join(process.cwd(), "state")).then((code) => process.exit(code), (e) => { console.log("CLEM_AGY_DONE failed " + String((e as Error)?.message || e).replace(/\s+/g, " ").slice(0, 300)); process.exit(1); });
} else if (typeof require !== "undefined" && require.main === module) {
  startWorker().then(({ stop }) => {
    for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => void stop().finally(() => process.exit(0)));
  }, (e) => { console.error("[worker] could not start:", (e as Error).message); process.exit(1); });
}
