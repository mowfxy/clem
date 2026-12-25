// The harness's side of sampler.ps1: snapshots of a process tree, and what happened between two of them.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { join } from "node:path";
import os from "node:os";
import { HERE } from "./util.mjs";

export async function openSampler() {
  if (process.platform !== "win32") throw Error("The process sampler is for Windows.");
  const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", join(HERE, "lib", "sampler.ps1")], { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
  const lines = createInterface({ input: child.stdout }), waiting = [];
  let gone = false;
  const fail = () => { gone = true; for (const w of waiting.splice(0)) w.no(Error("The process sampler stopped.")); };
  lines.on("line", (l) => waiting.shift()?.ok(l));
  child.on("close", fail);
  const next = () => new Promise((ok, no) => (gone ? no(Error("The process sampler stopped.")) : waiting.push({ ok, no })));
  if ((await next()) !== "ready") throw Error("The process sampler did not start.");
  return {
    async snap(root) { const p = next(); child.stdin.write(root + "\n"); const s = JSON.parse(await p); if (s.error) throw Error(s.error); s.cpus = os.cpus().reduce((a, c) => { const all = Object.values(c.times).reduce((x, y) => x + y, 0); return { busy: a.busy + all - c.times.idle, all: a.all + all }; }, { busy: 0, all: 0 }); return s; },
    close() { child.stdin.end(); },
  };
}

/** What each kind of process did from snapshot a to b. `kindOf(pid, process)` names the kind. A process that ended in
 *  between is left out of the totals and counted in `ended`. CPU is in percent of ONE logical processor. */
export function between(a, b, kindOf) {
  const seconds = (b.t - a.t) / 1000, before = new Map(a.p.map((p) => [p.pid, p])), kinds = {};
  let ended = 0; const now = new Set(b.p.map((p) => p.pid));
  for (const p of a.p) if (!now.has(p.pid)) ended++;
  const add = (kind, p, was) => {
    const k = (kinds[kind] ||= { processes: 0, cpuPercent: 0, megacyclesPerSecond: 0, contextSwitchesPerSecond: 0, workingSetMB: 0, privateWorkingSetMB: 0, commitMB: 0, threads: 0, handles: 0 });
    k.processes++; k.cpuPercent += (p.cpuMs - (was?.cpuMs || 0)) / 10 / seconds; k.megacyclesPerSecond += (p.cycles - (was?.cycles || 0)) / 1e6 / seconds;
    k.contextSwitchesPerSecond += (p.cs - (was?.cs || 0)) / seconds; k.workingSetMB += p.ws / 2 ** 20; k.privateWorkingSetMB += p.wsPrivate / 2 ** 20; k.commitMB += p.commit / 2 ** 20; k.threads += p.threads; k.handles += p.handles;
  };
  for (const p of b.p) { const kind = kindOf(p.pid, p); add(kind, p, before.get(p.pid)); if (!kind.startsWith("stand-in")) add("total", p, before.get(p.pid)); }
  return { seconds, kinds, ended, restOfMachinePercent: 100 * (b.cpus.busy - a.cpus.busy) / (b.cpus.all - a.cpus.all) - Object.entries(kinds).filter(([k]) => k !== "total").reduce((n, [, k]) => n + k.cpuPercent, 0) / os.cpus().length };
}
