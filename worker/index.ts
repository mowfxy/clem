// Clem's background worker on the person's VPS (docs/GUC-VPS-ENGINE.md "Background worker"): the same engine as the
// desktop, headless. Postgres when DATABASE_URL is set (Docker), else PGlite under CLEM_DATA (systemd with Node).
// Secrets come from an AES-256-GCM store under a key file the desktop wrote at install; none is ever logged.
import { readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { GUC_GUIDE } from "../core/guc/ai-tools.ts";
import { TELEGRAM_GUIDE } from "../core/telegram/guide.ts";
import { CALENDAR_GUIDE } from "../core/proactivity/calendar.ts";
import { ROUTINE_GUIDE } from "../core/proactivity/routines.ts";
import { isClemAction } from "../core/proactivity/tools.ts";
import { BEAT_MS, step, type Lease } from "../core/vps/lease.ts";
import { runGucTool, runTelegramTool } from "../desktop/engine/ai-tools.ts";
import { openPgliteRepairing, openPostgres, type Backend } from "../desktop/engine/db.ts";
import type { EngineHost } from "../desktop/engine/host.ts";
import { Engine } from "../desktop/engine/index.ts";
import { DeviceStore } from "../desktop/engine/storage.ts";
import { apiComplete, cliComplete, type Complete, type ModelKey } from "../desktop/engine/vps/headless.ts";
import { workerAgent } from "../desktop/engine/vps/agent.ts";
import { WorkspaceMirror } from "../desktop/engine/vps/mirror.ts";
import { kinetraTool } from "../desktop/kinetra-runtime.ts";
import { callPath, serveWorker } from "../desktop/engine/vps/rpc.ts";
import { FileSecrets } from "../desktop/engine/vps/secrets.ts";
import { serveHooks } from "../desktop/engine/hooks.ts";

export const WORKER_VERSION = 2;
const here = typeof __filename === "string" ? dirname(__filename) : process.cwd();
type Config = { owner: string; accountService: string; publicHost?: string };

export async function startWorker(o: { config?: Config; key?: Uint8Array; env?: NodeJS.ProcessEnv; migrations?: string; backend?: Backend; beat?: number } = {}) {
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
  const modelKey = await secrets.get<ModelKey>("model");
  const cli = modelKey ? undefined : await cliComplete({ data, warm: true });
  const complete: Complete | undefined = modelKey ? apiComplete(modelKey) : cli?.complete;
  const model = modelKey ? "api" : cli ? "cli" : "none";
  log("info", `[worker] model: ${model}${cli ? " (" + cli.name + ")" : ""}`);

  const notices: { key: string; title: string; body: string; open?: object }[] = [];
  const hookPort = Number(env.CLEM_HOOK_PORT || 7718);
  const disk = new DeviceStore(files, { location: "vps", sub: "" });
  const workspaceFile = join(data, "workspace.json");
  let engine: Engine | undefined;
  let mirror: WorkspaceMirror | undefined;
  // The desktop's mirror of the workspace (with the agent's own ops on top), or an older desktop's compact snapshot.
  const workspace = async () => {
    const raw = JSON.parse(await readFile(workspaceFile, "utf8").catch(() => "null"));
    return raw?.__mirror && mirror ? mirror.current() : raw;
  };
  const subjects = async () => {
    const snap = (await workspace()) || {};
    return (snap.spaces || []).filter((s: { kind: string }) => s.kind === "subject").map((s: { id: string; name: string; code?: string; description?: string; examDate?: string }) => ({ id: s.id, name: s.name, description: s.code || s.description, examDate: s.examDate }));
  };
  const clemTools = async (tool: Record<string, unknown>) => {
    const ctx = { engine: engine!, owner: config.owner, subjects: await subjects() };
    if (isClemAction(tool.action)) return engine!.organizer.tool(tool as Record<string, unknown>).catch((e: Error) => ({ error: e.message }));
    return String(tool.action || "").startsWith("telegram.") ? runTelegramTool(ctx, tool) : runGucTool(ctx, tool);
  };
  const host: EngineHost = {
    secrets: { get: (k) => secrets.get(k), set: (k, v) => secrets.set(k, v), delete: (k) => secrets.delete(k) },
    // No screen here: the desktop pulls these and shows them; Telegram gets its own pushes through the notifier.
    notify: (n) => { notices.push(n); if (notices.length > 50) notices.shift(); },
    paths: { data, migrations: o.migrations || join(here, "migrations"), files, temp: join(data, "tmp") },
    log,
    changed: () => {},
    workspace,
    ...(complete ? { complete: ({ system, user, model: m }) => complete({ system, user, model: m }) } : {}),
    account: async (path, init, signal, timeout = 30_000) => {
      const t = await secrets.get<string>("engine-token");
      if (!t) throw Error("No relay token yet.");
      return fetch(config.accountService + path, { ...init, headers: { ...(init?.headers || {}), authorization: "Engine " + t }, signal: signal || AbortSignal.timeout(timeout) });
    },
    // The full agent (desktop/engine/vps/agent.ts): the same loop and actions as the desktop's main thread.
    ...(complete ? {
      converse: (turn) => workerAgent({
        complete, ...(cli?.chats ? { chat: (system: string) => cli.chats!.chat(system) } : {}), mirror: mirror!, tools: clemTools, store: disk, log: (m) => log("warn", m),
        kinetra: (request) => kinetraTool(request),
        guide: [GUC_GUIDE, CALENDAR_GUIDE, ROUTINE_GUIDE, TELEGRAM_GUIDE].join("\n\n"),
        now: async () => "Now: " + JSON.stringify(await engine!.now().catch(() => null)),
        taps: { undo: (key) => engine!.organizer.undo(key).then(Boolean), confirm: (key) => engine!.organizer.confirm(key).then(Boolean) },
      })(turn),
    } : {}),
    fileStore: () => disk,
    fileStores: () => ({ vps: disk }),
    vps: () => ({ files: true }),
    hookBase: () => env.CLEM_HOOK_URL || `http://${config.publicHost || "YOUR-SERVER-ADDRESS"}:${hookPort}`,
  };
  const backend = o.backend || (env.DATABASE_URL ? await openPostgres(env.DATABASE_URL) : (await openPgliteRepairing(join(data, "db"), (m) => console.warn(m))).backend);
  engine = await Engine.open(config.owner, host, { backend, jobs: false, store: disk });
  mirror = new WorkspaceMirror({ db: engine.db, owner: config.owner, dir: data });

  // Single runner (core/vps/lease.ts): the worker beats every minute and runs jobs while it holds the lease.
  const lease = async (who: "worker" | "desktop") => engine!.db.tx(async (t) => {
    const [row] = await t.query<{ lease: Lease }>("select lease from engine_lease where owner_id = $1 for update", [config.owner]);
    const next = step(row?.lease || null, who, Date.now());
    await t.query("insert into engine_lease (owner_id, lease) values ($1, $2) on conflict (owner_id) do update set lease = excluded.lease", [config.owner, next.lease]);
    return next;
  });
  const beat = async () => {
    try {
      const { run } = await lease("worker");
      await engine!.runner(run);
      // Without a model, Telegram messages stay with the desktop's window (it answers as before).
      if (run && !complete) await engine!.telegram.stop();
    } catch (e) { log("warn", "[worker] heartbeat: " + (e as Error).message); }
  };
  await beat();
  const timer = setInterval(beat, o.beat || BEAT_MS);

  const server = await serveWorker({
    token, port: Number(env.CLEM_PORT || 7717), host: env.CLEM_BIND || "127.0.0.1", log: (m) => log("warn", m),
    handlers: {
      call: (path, args) => callPath(engine!, path, args),
      workspace: async (snap) => {
        if ((snap as { __mirror?: boolean })?.__mirror) await mirror!.push(snap); else await writeFile(workspaceFile, JSON.stringify(snap));
        void engine!.organizer.poke("workspace").catch(() => {});
      },
      // Taken ones too: the window asks from the last op it saved, so an op is never lost to a crash before its save.
      ops: (after) => mirror!.pending(after, true),
      ackOps: (seq) => mirror!.ack(seq),
      texts: (texts) => mirror!.putTexts(texts as Record<string, string | null>),
      lease: () => lease("desktop"),
      health: async () => ({ ok: true, version: WORKER_VERSION, owner: config.owner, runner: engine!.isRunner ? "worker" : "desktop", model, db: env.DATABASE_URL ? "postgres" : "pglite", at: Date.now() }),
      notices: () => notices.splice(0),
    },
  });
  log("info", `[worker] listening on ${env.CLEM_BIND || "127.0.0.1"}:${env.CLEM_PORT || 7717}`);
  // Routines' webhooks, reachable from outside (CLEM_HOOK_PORT=0 turns them off). Only the runner answers them.
  const hooks = hookPort ? await serveHooks({ port: hookPort, host: env.CLEM_HOOK_BIND || "0.0.0.0", log: (m) => log("warn", m),
    target: async () => (engine!.isRunner ? (id, key, payload) => engine!.organizer.hook(id, key, payload) : undefined) }).catch((e) => { log("warn", "[worker] webhooks off: " + (e as Error).message); return undefined; }) : undefined;
  const stop = async () => { clearInterval(timer); server.close(); hooks?.close(); await engine!.close(); };
  return { engine, server, stop, model };
}

// Run directly (node index.cjs), not when imported by a test.
if (typeof require !== "undefined" && require.main === module) {
  startWorker().then(({ stop }) => {
    for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => void stop().finally(() => process.exit(0)));
  }, (e) => { console.error("[worker] could not start:", (e as Error).message); process.exit(1); });
}
