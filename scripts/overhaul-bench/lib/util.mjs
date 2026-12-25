// Shared by every benchmark here: options, statistics, what machine it ran on, and the JSON it leaves in --out.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import { dirname, join, parse, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const HERE = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
export const opt = (name, d) => { const i = args.indexOf("--" + name); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d; };
export const num = (name, d) => { const v = Number(opt(name, d)); if (!Number.isFinite(v)) throw Error(`--${name} must be a number`); return v; };
export const flag = (name) => args.includes("--" + name);
/** The checkout being measured. Never the one the harness is in unless --tree says so. */
export function tree() {
  const t = opt("tree");
  if (!t) throw Error("--tree <path to a Clem checkout> is required");
  const dir = resolve(t);
  if (!existsSync(join(dir, "desktop", "main.ts"))) throw Error("Not a Clem checkout: " + dir);
  return dir;
}
export const outDir = () => { const o = opt("out"); if (!o) throw Error("--out <folder for the JSON> is required"); return resolve(o); };
/** Private data (copied engine database, workspace, ledger) is only ever read from where --private points. */
export function privateDir() {
  const p = opt("private");
  if (!p) throw Error("--private <folder with data/ and logs/> is required for this benchmark");
  return resolve(p);
}
/** The node_modules folder a package is really in: a git worktree has none of its own, so look upward. */
export function packageDir(name, from) {
  for (let d = resolve(from); ; d = dirname(d)) {
    const p = join(d, "node_modules", name);
    if (existsSync(join(p, "package.json"))) return p;
    if (d === parse(d).root) throw Error(`${name} is not installed above ${from}`);
  }
}
export const requireFrom = (dir) => createRequire(join(dir, "package.json"));

export function quantile(sorted, q) {
  if (!sorted.length) return null;
  const at = (sorted.length - 1) * q, lo = Math.floor(at), hi = Math.ceil(at);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo);
}
const tidy = (n) => (n === null || !Number.isFinite(n) ? null : +n.toPrecision(6));
/** Sample statistics. `sd` is the sample standard deviation and null for one sample: one run has no spread. */
export function stats(samples, unit) {
  const xs = samples.filter((x) => Number.isFinite(x)), s = [...xs].sort((a, b) => a - b);
  const mean = xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
  const sd = xs.length > 1 ? Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / (xs.length - 1)) : null;
  return { unit, runs: xs.length, mean: tidy(mean), p50: tidy(quantile(s, 0.5)), p95: tidy(quantile(s, 0.95)), sd: tidy(sd), min: tidy(s[0] ?? null), max: tidy(s.at(-1) ?? null), samples: xs.map(tidy) };
}
/** One stats() per key over runs that each returned an object of numbers. A key missing from a run is not filled in. */
export function overRuns(runs, unitOf = () => undefined) {
  const out = {};
  for (const k of new Set(runs.flatMap((r) => Object.keys(r)))) out[k] = stats(runs.map((r) => r[k]).filter((v) => typeof v === "number"), unitOf(k));
  return out;
}
const git = (dir, ...a) => { try { return execFileSync("git", ["-C", dir, ...a], { encoding: "utf8" }).trim(); } catch { return null; } };
/** How busy the whole PC was over `ms`, so a run made beside other work can be told apart later. */
export async function machineLoad(ms = 2000) {
  const read = () => os.cpus().reduce((a, c) => { const t = Object.values(c.times).reduce((x, y) => x + y, 0); return { idle: a.idle + c.times.idle, all: a.all + t }; }, { idle: 0, all: 0 });
  const a = read(); await new Promise((r) => setTimeout(r, ms)); const b = read();
  return +(100 * (1 - (b.idle - a.idle) / (b.all - a.all))).toFixed(1);
}
export async function meta(name, dir) {
  const pkg = JSON.parse(await readFile(join(dir, "package.json"), "utf8"));
  let electron = null; try { electron = JSON.parse(await readFile(join(packageDir("electron", dir), "package.json"), "utf8")).version; } catch {}
  return {
    benchmark: name, at: new Date().toISOString(), command: ["node", ...process.argv.slice(1)].join(" "),
    tree: { path: dir, version: pkg.version, commit: git(dir, "rev-parse", "HEAD"), branch: git(dir, "rev-parse", "--abbrev-ref", "HEAD"), dirty: (git(dir, "status", "--porcelain") || "").split("\n").filter(Boolean).length },
    harness: { commit: git(HERE, "rev-parse", "HEAD") },
    machine: { cpu: os.cpus()[0]?.model.trim(), threads: os.cpus().length, memoryGB: +(os.totalmem() / 2 ** 30).toFixed(1), freeMemoryGB: +(os.freemem() / 2 ** 30).toFixed(1), loadPercentBefore: await machineLoad() },
    os: `${os.version()} ${os.release()}`, node: process.version, electron, official: flag("official"),
  };
}
export async function save(name, result) {
  const dir = outDir(); await mkdir(dir, { recursive: true });
  const label = opt("label"), file = join(dir, name + (label ? "-" + label : "") + ".json");
  await writeFile(file, JSON.stringify(result, null, 1));
  console.log("wrote " + file);
}
/** Prints a stats() table, for the person watching. */
export function show(title, table) {
  console.log("\n" + title);
  for (const [k, v] of Object.entries(table)) if (v?.runs) console.log(`  ${k.padEnd(46)} ${String(v.mean).padStart(10)} ${(v.unit || "").padEnd(9)} p50 ${v.p50}  p95 ${v.p95}  sd ${v.sd ?? "-"}${v.sd && v.mean ? ` (${Math.abs((100 * v.sd) / v.mean).toFixed(1)}%)` : ""}  n=${v.runs}`);
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
