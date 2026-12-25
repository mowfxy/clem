// Starts the real desktop app (desktop/main.ts, bundled as the build does) in a plain Node process with a stand-in for
// Electron (electron.cjs), so what only main.ts does can be tested: who may open a window, what a wake-up runs, what
// happens to a chat's files. Everything it touches is a temporary folder and a local account server; no real AI, account
// or address is used.
import { build } from "esbuild";
import { fork } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { copyFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";

const OWNER = "11111111-1111-4111-8111-111111111111";
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");

let bundled: Promise<string> | undefined;
/** desktop/main.ts and what it reads from beside itself, as scripts/build-desktop.mjs lays them out. */
const bundle = () => bundled ??= (async () => {
  const root = await mkdtemp(join(tmpdir(), "clem-app-")), out = join(root, "desktop-dist"), pglite = dirname(require_("@electric-sql/pglite"));
  await mkdir(out);
  process.on("exit", () => { try { (process.getBuiltinModule("node:fs")).rmSync(root, { recursive: true, force: true }); } catch { /* still open: the system clears its temp folder */ } });
  await build({
    entryPoints: ["desktop/main.ts"], outfile: join(out, "main.cjs"), bundle: true, platform: "node", format: "cjs", logLevel: "error", external: ["electron", "pg-native", "cpu-features", "*.node"],
    banner: { js: 'const __importMetaUrl = require("url").pathToFileURL(__filename).href;' }, define: { "import.meta.url": "__importMetaUrl" },
    // The account server's address is known only when a test starts: it comes from the environment.
    plugins: [{ name: "test-config", setup(b) { b.onLoad({ filter: /public-config\.json$/ }, () => ({ contents: "module.exports = JSON.parse(process.env.CLEM_TEST_CONFIG)", loader: "js" })); } }],
  });
  for (const file of ["pglite.wasm", "pglite.data", "initdb.wasm"]) await copyFile(join(pglite, file), join(out, file));
  await cp("desktop/engine/migrations", join(out, "migrations"), { recursive: true });
  return join(out, "main.cjs");
})();
const require_ = (name: string) => process.getBuiltinModule("node:module").createRequire(import.meta.url).resolve(name);

/** How far it is, in milliseconds, to the middle of today in Cairo. */
export const toNoon = () => { const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date()).split(":").map(Number); return (12 * 60 - h * 60 - m) * 60_000; };

export type App = Awaited<ReturnType<typeof startApp>>;
/** `home`: the folder an earlier run closed with `keep` left, so this is the same person starting Clem again. `second`: another Clem is already running. `signedIn`: a saved session the account server accepts. `claude`: the
 *  made-up Claude Code's answers, each given to the first request holding its `when` words (claude.cjs). `holdTimers`:
 *  waits of 15 seconds or more are held until the test ends them (`long` in electron.cjs). `noon`: its clock is
 *  moved to the nearest midday in Cairo, for what depends on the time of day. `seed`: files an earlier run left. */
export async function startApp(o: { home?: string; second?: boolean; signedIn?: boolean; holdTimers?: boolean; noon?: boolean; claude?: { when: string | string[]; text?: string; tokens?: number; write?: Record<string, string>; limit?: boolean }[]; seed?: (home: string) => Promise<void> } = {}) {
  const main = await bundle(), home = o.home || await mkdtemp(join(tmpdir(), "clem-home-")), asked: string[] = [];
  const user = { id: OWNER, aud: "authenticated", role: "authenticated", email: "sam@example.test", email_confirmed_at: "2026-01-01T00:00:00Z", app_metadata: {}, user_metadata: {}, factors: [], created_at: "2026-01-01T00:00:00Z" };
  const account = createServer((req, res) => {
    asked.push(`${req.method} ${req.url}`);
    const reply = (status: number, body: object) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
    if (req.url?.startsWith("/auth/v1/user")) return reply(200, user);
    if (req.url === "/entitlement") return reply(200, { active: true, reason: "free" });
    if (req.url === "/profile") return reply(200, { step: 4, username: "sam", displayName: "Sam", memory: true });
    reply(404, { error: "Not in this test." });
  });
  await new Promise<void>((done) => account.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${(account.address() as AddressInfo).port}`, kept = join(home, "userData", "protected");
  await mkdir(kept, { recursive: true }); for (const folder of ["temp", "session", "user"]) await mkdir(join(home, folder), { recursive: true });
  /** Something an earlier run left in the vault. */
  const keep = (key: string, value: unknown) => writeFile(join(kept, key + ".bin"), "kept:" + JSON.stringify(value));
  if (o.signedIn) {
    const now = Math.floor(Date.now() / 1000), token = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: OWNER, exp: now + 86_400, iat: now, aal: "aal1", session_id: "s1", role: "authenticated" })}.c2ln`;
    await keep("auth-" + Buffer.from("sb-127-auth-token").toString("hex"), JSON.stringify({ access_token: token, refresh_token: "r1", token_type: "bearer", expires_in: 86_400, expires_at: now + 86_400, user }));
  }
  await writeFile(join(home, "claude.json"), JSON.stringify(o.claude || []));
  await o.seed?.(home);
  const windows = process.env.SystemRoot || "C:\\Windows";
  const child = fork(main, [], {
    execArgv: ["--require", resolve("tests/desktop/chat-app/electron.cjs")], silent: true, cwd: home,
    env: { SystemRoot: windows, WINDIR: windows, PATH: [dirname(process.execPath), join(windows, "System32")].join(delimiter), TEMP: join(home, "temp"), TMP: join(home, "temp"), USERPROFILE: join(home, "user"), HOME: join(home, "user"), APPDATA: join(home, "roaming"), LOCALAPPDATA: join(home, "local"),
      CLEM_TEST_HOME: home, CLEM_TEST_SECOND: o.second ? "1" : "0", CLEM_TEST_HOLD: o.holdTimers ? "1" : "0", CLEM_TEST_SHIFT: String(o.noon ? toNoon() : 0), CLEM_TEST_CONFIG: JSON.stringify({ url, key: "test-key", service: url }), CLEM_CLAUDE_EXECUTABLE: "fake-claude", CLEM_CODEX_EXECUTABLE: "fake-codex", CLEM_HOOK_PORT: "0" },
  });
  let output = "", n = 0;
  const waiting = new Map<number, { done: (v: any) => void; fail: (e: Error) => void }>();
  child.stdout!.on("data", (d) => { output += d; }); child.stderr!.on("data", (d) => { output += d; });
  child.on("message", (m: { id: number; value?: unknown; error?: string }) => { const w = waiting.get(m.id); waiting.delete(m.id); if (m.error) w?.fail(Error(m.error)); else w?.done(m.value); });
  child.on("exit", (code) => { for (const w of waiting.values()) w.fail(Error(`The app ended (${code}).\n${output.slice(-3000)}`)); waiting.clear(); });
  /** Runs a function inside the app's process, with electron.cjs's `electron`, `ask`, `refused`, `long`, `fs`, `home` and `join`. */
  const run = <T>(fn: (arg: any) => T | Promise<T>, arg?: unknown): Promise<Awaited<T>> => new Promise((done, fail) => { const id = ++n; waiting.set(id, { done, fail }); child.send({ id, code: fn.toString(), arg }); });
  /** Waits until `fn`, run inside the app, gives something. */
  const until = async <T>(fn: (arg: any) => T | Promise<T>, arg?: unknown, ms = 60_000): Promise<NonNullable<Awaited<T>>> => { for (const end = Date.now() + ms; ;) { const v = await run(fn, arg); if (v) return v as NonNullable<Awaited<T>>; if (Date.now() > end) throw Error(`Waited ${ms} ms for ${fn}\n${output.slice(-4000)}`); await new Promise((r) => setTimeout(r, 50)); } };
  const app = {
    owner: OWNER, home, url, asked, run, until, output: () => output,
    /** The window's request, answered as the page gets it. */
    ask: (request: object) => run((r) => (globalThis as any).ask(r), request) as Promise<any>,
    /** A request to Clem's own address, as the page's fetch. */
    fetch: async (path: string, init: { method?: string; body?: string } = {}) => {
      const r = await run(async ({ path, init, owner }) => {
        const r = await (globalThis as any).electron.protocol.handlers.get("clem")(new Request("clem://app" + path, { ...init, headers: { "X-Clem-Owner": owner } }));
        return { status: r.status, body: Buffer.from(await r.arrayBuffer()).toString("base64"), type: r.headers.get("content-type") };
      }, { path, init, owner: OWNER });
      return new Response(r.status === 204 || r.status === 304 ? null : Buffer.from(r.body, "base64"), { status: r.status, headers: r.type ? { "content-type": r.type } : {} });
    },
    runs: async () => (await readFile(join(home, "claude-runs.jsonl"), "utf8").catch(() => "")).split("\n").filter(Boolean).map((l) => JSON.parse(l)) as { args: string[]; cwd: string; sent: string; parts: string[]; system?: string }[],
    /** `keep`: its folder stays, for a later start with `home`. */
    async close({ keep = false } = {}) {
      const gone = new Promise<void>((done) => child.exitCode !== null ? done() : child.once("exit", () => done()));
      child.kill(); await gone; account.closeAllConnections(); await new Promise<void>((done) => account.close(() => done()));
      if (!keep) await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
    },
  };
  // Started: the page is loaded (a second Clem never gets that far, so it is given time to do wrong).
  try { if (o.second) await new Promise((r) => setTimeout(r, 2500)); else await until(() => (globalThis as any).electron.log.windows[0]?.webContents.url === "clem://app/"); }
  catch (error) { await app.close(); throw error; }
  return app;
}
