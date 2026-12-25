// Starts a tree's built desktop app in a throwaway profile under the probe, and drives it. Never the installed Clem:
// another program file (Electron from node_modules), another profile, another home folder.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { USER, session } from "./account-service.mjs";
import { AUTH_PORT, HOOK_PORT, SERVICE_PORT } from "./ports.mjs";
import { HERE, flag, packageDir, sleep } from "./util.mjs";
import { FILE_TEXT, workspace } from "./workspace.mjs";

export function requireBuild(tree) {
  const at = join(tree, "desktop-dist", "overhaul-bench.json");
  if (!existsSync(at)) throw Error("Build the tree for benchmarks first: node scripts/overhaul-bench/build.mjs --tree " + tree);
  return JSON.parse(readFileSync(at, "utf8"));
}
/** A profile folder with the made-up workspace already on disk. */
export async function newProfile({ provider = "antigravity" } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "clem-overhaul-bench-")), files = join(dir, "user", "Workspace", "Accounts", USER.id, "Files");
  await mkdir(files, { recursive: true });
  for (const h of ["Roaming", "Local", "Temp"]) await mkdir(join(dir, "home", h), { recursive: true });
  const ws = workspace(Date.now(), provider);
  // Only a name for the probe to answer to (lib/guard.cjs starts the stand-in instead); it is never run.
  await writeFile(join(dir, "overhaul-bench-agy.exe"), "");
  await writeFile(join(files, "..", "workspace.json"), JSON.stringify(ws));
  for (const f of ws.files) await writeFile(join(files, f.id + ".blob"), FILE_TEXT);
  return { dir, user: join(dir, "user"), home: join(dir, "home"), remove: () => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch((e) => console.warn("left behind: " + dir + " (" + e.code + ")")) };
}
export const HOME = "document.querySelector('.greeting-row')";

export async function launch(tree, profile, { extra = [], marks = false, delays } = {}) {
  const electron = packageDir("electron", tree), exe = join(electron, "dist", "electron.exe"), secret = crypto.randomUUID();
  if (!existsSync(exe)) throw Error("Electron is not installed: " + exe);
  const server = createServer(); await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const connected = new Promise((ok) => server.on("connection", (s) => { let held = ""; const hello = (d) => { held += d; const at = held.indexOf("\n"); if (at < 0) return; const m = JSON.parse(held.slice(0, at)); if (m.hello !== secret) return s.destroy(); s.off("data", hello); ok({ s, rest: held.slice(at + 1), pid: m.pid }); }; s.on("data", hello); s.on("error", () => {}); }));
  const keep = ["SystemRoot", "SystemDrive", "WINDIR", "ComSpec", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "ProgramData", "ProgramFiles", "OS", "USERNAME", "COMPUTERNAME"], env = {};
  for (const [k, v] of Object.entries(process.env)) if (keep.some((x) => x.toLowerCase() === k.toLowerCase())) env[k] = v;
  // A home of its own: no CLI's sign-in or settings of this PC can be found, let alone used.
  Object.assign(env, { PATH: join(env.SystemRoot || env.SYSTEMROOT || "C:\\Windows", "System32"), USERPROFILE: profile.home, HOME: profile.home, APPDATA: join(profile.home, "Roaming"), LOCALAPPDATA: join(profile.home, "Local"), TEMP: join(profile.home, "Temp"), TMP: join(profile.home, "Temp"),
    CLEM_CODEX_EXECUTABLE: "overhaul-bench-codex.exe", CLEM_CLAUDE_EXECUTABLE: "overhaul-bench-none.exe", CLEM_GROK_EXECUTABLE: "overhaul-bench-none.exe", CLEM_ANTIGRAVITY_EXECUTABLE: join(profile.dir, "overhaul-bench-agy.exe"), CLEM_HOOK_PORT: String(HOOK_PORT),
    CLEM_BENCH: JSON.stringify({ port: server.address().port, secret, authPort: AUTH_PORT, servicePort: SERVICE_PORT, authUrl: `http://127.0.0.1:${AUTH_PORT}`, session: session(), node: process.execPath, codex: join(HERE, "lib", "fake-codex.mjs"), agy: join(HERE, "lib", "fake-agy.mjs"), trace: join(profile.dir, "trace.jsonl"), marks, delays, background: flag("background") }) });
  const spawnedAt = Date.now();
  // Windows tells Chromium when another window covers this one, which would turn "visible" into "hidden" by chance.
  const child = spawn(exe, ["-r", join(HERE, "lib", "probe.cjs"), join(tree, "desktop-dist", "main.cjs"), "--user-data-dir=" + profile.user, "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", "--disable-features=CalculateNativeWinOcclusion", ...extra], { cwd: profile.dir, env, stdio: ["ignore", "pipe", "pipe"] });
  let output = ""; for (const s of [child.stdout, child.stderr]) s.on("data", (d) => { output = (output + d).slice(-20000); });
  let over = null;
  const exited = new Promise((r) => child.on("exit", (code, signal) => { over = `exit ${code ?? signal}`; r(code); }));
  let answered = false; void connected.then(() => { answered = true; });
  const first = await Promise.race([connected, exited.then((c) => { throw Error("The app ended at once (" + c + "): " + output.slice(-2000)); }), sleep(30000).then(() => { if (answered) return; child.kill(); throw Error("The app never answered: " + output.slice(-2000)); })]);
  const waiting = new Map(); let n = 0, held = first.rest;
  const read = (d) => { held += d; let at; while ((at = held.indexOf("\n")) >= 0) { const m = JSON.parse(held.slice(0, at)); held = held.slice(at + 1); const w = waiting.get(m.id); waiting.delete(m.id); if (m.error) w?.no(Error(m.error)); else w?.ok(m.value); } };
  first.s.on("data", read); read("");
  void exited.then(() => { for (const w of waiting.values()) w.no(Error(`The app closed (${over}): ` + output.slice(-1500))); waiting.clear(); });
  const order = (name, o = {}) => new Promise((ok, no) => { if (over) return no(Error(`The app is closed (${over})`)); const id = ++n; waiting.set(id, { ok, no }); first.s.write(JSON.stringify({ ...o, id, order: name }) + "\n"); });
  const a = {
    /** Throws when a person (or another program) minimised or hid the window while it was being measured. */
    async undisturbed(what) { const n = await order("disturbed"); if (n) throw Error(`The app's window was minimised, hidden or restored from outside during "${what}": this run does not count. Leave the PC alone, or add --background.`); },
    pid: first.pid, spawnedAt, order, js: (code) => order("js", { code }), until: (test, ms = 30000) => order("until", { test, ms }), output: () => output,
    /** Each process by what it is: Electron's own names, the stand-in CLI apart. */
    async kinds() { const m = new Map((await order("metrics")).map((x) => [x.pid, x])); return (pid, p) => { const x = m.get(pid); if (x) return { Browser: "main", Tab: "renderer", GPU: "gpu", Utility: "utility: " + (x.name || "other") }[x.type] || x.type.toLowerCase(); return p.name === "node.exe" || p.name === "conhost.exe" ? "stand-in" : "other: " + p.name; }; },
    async quit() { const t = Date.now(); order("quit").catch(() => {}); const how = await Promise.race([exited.then(() => "quit"), sleep(20000).then(() => "killed")]); if (how === "killed") child.kill(); first.s.destroy(); server.close(); return { how, ms: Date.now() - t }; },
  };
  return a;
}
// ---------- what a person does ----------
const click = (find) => `(()=>{const e=${find};if(!e)throw Error("not on the page: "+${JSON.stringify(find)});e.click();return true})()`;
const titled = (t) => `[...document.querySelectorAll('.sidebar .history-title')].find(e=>e.textContent.trim()===${JSON.stringify(t)})`;
export const steps = {
  unfold: async (a) => { for (let i = 0; i < 12; i++) { if (!(await a.js(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>/^Show chats in /.test(b.getAttribute('aria-label')||''));b?.click();return !!b})()`))) break; await sleep(150); } },
  chat: async (a, title) => { await a.js(click(titled(title))); await a.until("document.querySelector('.chat-view.has-messages')"); },
  mainThread: async (a) => { await a.js(click("[...document.querySelectorAll('.sidebar .nav-item')].find(e=>e.textContent.trim().startsWith('Clem'))")); await a.until("document.querySelector('.chat-view.main-thread')"); },
  scroll: async (a, delta, times) => { const b = await a.js("(()=>{const r=document.querySelector('.workspace').getBoundingClientRect(),z=window.outerWidth/window.innerWidth;return {x:Math.round((r.left+r.width/2)*z),y:Math.round((r.top+r.height/2)*z)}})()"); await a.order("wheel", { ...b, delta, times, each: 16 }); },
  focusBox: async (a) => { await a.order("window", { to: "show" }); await a.js("(()=>{const t=[...document.querySelectorAll('.composer textarea, form textarea')].at(-1);if(!t)throw Error('no message box');t.focus();return true})()"); },
  type: (a, text, each = 60) => a.order("key", { text, each }),
  clear: async (a, n) => { for (let i = 0; i < n; i++) await a.js("document.execCommand('delete')"); },
  answered: (a, text, ms = 120000) => a.until(`(document.querySelector('.messages')?.textContent||'').includes('${text}')`, ms),
};
export const TYPED = "why is the load removed before the thevenin voltage is found, and does it matter which side we look from";
