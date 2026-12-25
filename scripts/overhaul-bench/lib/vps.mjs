// The tree's built VPS worker (desktop-dist/worker/index.cjs) on this PC, as Clem installs it on a server except for two
// things: its database is PGlite in the throwaway folder, not PostgreSQL, and its agent is the stand-in. Never the real VPS.
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { USER } from "./account-service.mjs";
import { HOOK_PORT, WORKER_PORT } from "./ports.mjs";
import { HERE, sleep } from "./util.mjs";
import { workspace } from "./workspace.mjs";

export async function startVps(tree, account, { delays } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "clem-overhaul-vps-")), data = join(dir, "state"), key = Buffer.alloc(32, 9), agy = join(data, "cli", "antigravity", "0.0.1"), rpc = "overhaul-bench-rpc", trace = join(dir, "trace.jsonl");
  await mkdir(agy, { recursive: true });
  await writeFile(join(dir, "config.json"), JSON.stringify({ owner: USER.id, accountService: account.base })); await writeFile(join(dir, ".key"), key.toString("base64"));
  // Clem finds an installed agent by this note; the empty file is only a name lib/guard.cjs answers to with the stand-in.
  await writeFile(join(agy, "clem-install.json"), JSON.stringify({ cmd: "overhaul-bench-agy.exe", args: [] })); await writeFile(join(agy, "overhaul-bench-agy.exe"), "");
  const { FileSecrets } = await import(pathToFileURL(join(tree, "desktop", "engine", "vps", "secrets.ts")).href), secrets = new FileSecrets(join(data, "secrets"), key);
  const relay = await account.call("/engine/token", {}); if (!relay.body.token) throw Error("No relay token: " + JSON.stringify(relay));
  await secrets.set("rpc", rpc); await secrets.set("engine-token", relay.body.token);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(SystemRoot|SystemDrive|WINDIR|ComSpec|OS|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE)$/i.test(k)));
  const temp = join(dir, "temp"); await mkdir(temp);
  Object.assign(env, { PATH: join(process.env.SystemRoot || "C:\\Windows", "System32"), HOME: dir, USERPROFILE: dir, TEMP: temp, TMP: temp, CLEM_DATA: data, CLEM_FILES: join(dir, "files"), CLEM_KEY_FILE: join(dir, ".key"), CLEM_PORT: String(WORKER_PORT), CLEM_HOOK_PORT: String(HOOK_PORT), CLEM_BIND: "127.0.0.1",
    CLEM_BENCH: JSON.stringify({ node: process.execPath, agy: join(HERE, "lib", "fake-agy.mjs"), trace, delays }) });
  const child = spawn(process.execPath, ["-r", join(HERE, "lib", "vps-guard.cjs"), join(tree, "desktop-dist", "worker", "index.cjs")], { cwd: dir, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let output = ""; const lines = []; let dead = false; child.on("exit", () => { dead = true; });
  for (const s of [child.stdout, child.stderr]) s.on("data", (d) => { output = (output + d).slice(-20000); for (const l of String(d).split("\n")) if (/\[telegram\]/.test(l)) lines.push({ at: Date.now(), text: l.trim().slice(0, 600) }); });
  const call = async (path, method = "GET", body) => { const r = await fetch(`http://127.0.0.1:${WORKER_PORT}${path}`, { method, headers: { authorization: "Bearer " + rpc, "content-type": "application/json" }, body: body && JSON.stringify(body) }); if (!r.ok) throw Error(path + " " + r.status + " " + await r.text()); return r.json(); };
  const stop = async () => { child.kill(); await sleep(800); await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch((e) => console.warn("left behind: " + dir + " (" + e.code + ")")); };
  const end = Date.now() + 60000; let health;
  for (;;) { if (dead) throw Error("The worker stopped: " + output.slice(-3000)); try { health = await call("/health"); break; } catch (e) { if (Date.now() > end) { await stop(); throw Error("The worker never answered: " + output.slice(-3000)); } await sleep(200); } }
  // The workspace as the PC sends it: without the bytes of files.
  await call("/workspace", "PUT", workspace());
  return { pid: child.pid, dir, trace, lines, call, health, output: () => output, stop, traced: async () => (await readFile(trace, "utf8").catch(() => "")).split("\n").filter(Boolean).map((l) => JSON.parse(l)) };
}
