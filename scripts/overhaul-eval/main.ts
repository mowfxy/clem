// The gate every change to Clem's AI must pass (docs/overhaul/EVALUATION.md).
//   node --experimental-strip-types --import ./vendor/kinetra/scripts/_register.mjs scripts/overhaul-eval/main.ts <command> …
//   run      --out <dir> [--tree <path>] [--cases <file.json>,…] [--runs 5] [--jobs 4] [--per-minute 60000] [--only id,…] [--set dev|held]
//            asks the live model; run again with the same --out to go on after an interruption
//   offline  --out <file.json> [--tree <path>] [--cases …]     the exact requests, as hashes; no model
//   same     <a.json> <b.json>                                  are the requests byte for byte the same?
//   report   <dir> [--cases …] [--misses] [--summary <file.json>]
//   compare  <before dir> <after dir> [--cases …]               the gate: exit 0 pass, 1 fail, 3 cannot tell yet
process.env.TZ = "Africa/Cairo";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import crypto from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { CallRow, Case, Check, Outcome } from "./case.ts";
import { answering } from "./cases/answering.ts";
import { memory } from "./cases/memory.ts";
import { speaking } from "./cases/speaking.ts";
import { ENOUGH, gate, groupBy, noise, quality, rates, type Change, type Graded } from "./compare.ts";
import { codex, scripted, UsageLimit } from "./model.ts";
import { FALSE_AREAS, score } from "./score.ts";
import { openTree, runCase, type Ask } from "./world.ts";
import { scenarios } from "../bench-mind/scenarios.ts";

const HERE = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const arg = (name: string, or = "") => { const i = process.argv.indexOf("--" + name); return i < 0 ? or : process.argv[i + 1]; };
const flag = (name: string) => process.argv.includes("--" + name);
const list = (name: string) => arg(name).split(",").filter(Boolean);
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const words = process.argv.slice(3).filter((x, i, all) => !x.startsWith("--") && !(all[i - 1] || "").startsWith("--"));

const cases: Case[] = [...speaking, ...answering, ...memory, ...list("cases").flatMap((f) => JSON.parse(readFileSync(f, "utf8")) as Case[])];
if (new Set(cases.map((c) => c.id)).size !== cases.length) throw Error("Two cases share an id.");
/** What a case puts in, without what is expected of it: runs of a case whose input has changed are not counted. */
const inputOf = (c: Case) => { const { expect: _, label: __, set: ___, type: ____, ...input } = c; return sha(JSON.stringify(input)).slice(0, 16); };
type Job = { id: string; set: "dev" | "held"; input: string; case?: Case };
const wanted = (): Job[] => {
  const only = list("only"), set = arg("set");
  return [...cases.map((c): Job => ({ id: c.id, set: c.set, input: inputOf(c), case: c })), ...scenarios.map((s): Job => ({ id: "s-" + s.id, set: s.set, input: sha(s.run.toString()).slice(0, 16) }))]
    .filter((j) => (!only.length || only.includes(j.id)) && (!set || j.set === set));
};

type Run = { id: string; run: number; input: string; ms: number; error?: string; outcome?: Outcome; checks?: Check[]; shown?: { label: string; text: string | string[] }[]; calls: CallRow[] };
type Meta = { commit: string; dirty: boolean; model: string; effort: string; cli: string; overhead: number; perMinute: number; jobs: number; started: string };
const readRuns = (dir: string) => (existsSync(join(dir, "runs.jsonl")) ? readFileSync(join(dir, "runs.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Run) : []);

/** One run of a job on the tree: a case, or one of scripts/bench-mind's scenarios in that tree's own bench world. */
async function perform(tree: Awaited<ReturnType<typeof openTree>>, bench: any, job: Job, ask: Ask): Promise<Pick<Run, "outcome" | "checks" | "shown">> {
  if (job.case) return { outcome: await runCase(tree, job.case, ask) };
  const w = await bench.openWorld(ask), shown: Run["shown"] = [];
  try { return { checks: await scenarios.find((s) => "s-" + s.id === job.id)!.run(w, (label, text) => shown!.push({ label, text })) as Check[], shown }; }
  finally { await w.close(); }
}
const treeAt = resolve(arg("tree", HERE));
const open = async () => ({ tree: await openTree(treeAt), bench: await import(pathToFileURL(join(treeAt, "scripts/bench-mind/world.ts")).href) });
const git = (...a: string[]) => { try { return execFileSync("git", ["-C", treeAt, ...a], { encoding: "utf8" }).trim(); } catch { return "unknown"; } };

/** What a tree's behaviour comes from: a commit that only changes this evaluation or the docs is not another version. */
const CODE = ["core", "desktop", "src", "server", "tests/guc-fake.ts", "scripts/bench-mind"];
const version = () => ({ commit: git("log", "-1", "--format=%H", "--", ...CODE), dirty: !!git("status", "--porcelain", "--", ...CODE) });

async function run() {
  const dir = arg("out"), runs = Number(arg("runs", "5")), jobs = Number(arg("jobs", "4")), model = arg("model", "gpt-5.6-luna"), effort = arg("effort", "low"), perMinute = Number(arg("per-minute", "60000"));
  if (!dir) throw Error("run needs --out <dir>");
  mkdirSync(dir, { recursive: true });
  const { commit, dirty } = version(), file = join(dir, "meta.json");
  const old = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) as Meta : undefined;
  if (old && (old.commit !== commit || old.dirty !== dirty || old.model !== model || old.effort !== effort) && !flag("force")) throw Error(`${dir} holds runs of ${old.commit.slice(0, 7)} on ${old.model} ${old.effort}; this is ${commit.slice(0, 7)} on ${model} ${effort}. Use another --out.`);
  const done = readRuns(dir).filter((r) => !r.error), queue = Array.from({ length: runs }, (_, i) => wanted().map((job) => ({ job, run: i + 1 }))).flat().filter((q) => !done.some((r) => r.id === q.job.id && r.run === q.run && r.input === q.job.input));
  console.log(`${queue.length} runs to do (${done.length} done before).`);
  if (!queue.length) return;
  const { tree, bench } = await open(), clock = () => new Date().toTimeString().slice(0, 8);
  let stopped: Error | undefined, failed = 0, count = 0;
  const live = await codex({ model, effort, perMinute, log: (m) => console.log(clock() + m) }).catch((e) => { if (e instanceof UsageLimit) { stopped = e; return undefined; } throw e; });
  if (live) {
    const cli = (() => { try { return execFileSync("codex", ["--version"], { encoding: "utf8", shell: process.platform === "win32" }).trim(); } catch { return "unknown"; } })();
    writeFileSync(file, JSON.stringify({ commit, dirty, model, effort, cli, overhead: live.overhead, perMinute, jobs, started: old?.started || new Date().toISOString() } satisfies Meta, null, 2) + "\n");
    const total = queue.length;
    const worker = async () => {
      for (let q = queue.shift(); q && !stopped; q = queue.shift()) {
        const started = Date.now(), r: Run = { id: q.job.id, run: q.run, input: q.job.input, ms: 0, calls: [] }, ask = live.ask((c) => r.calls.push(c));
        // Clem stays quiet when its model fails: such a run says nothing about Clem, so it is an error, never a pass.
        let bad: Error | undefined;
        try { Object.assign(r, await perform(tree, bench, q.job, (x) => ask(x).catch((e: Error) => { bad ||= e; throw e; }))); } catch (e) { bad ||= e as Error; }
        r.ms = Date.now() - started;
        if (bad instanceof UsageLimit) { stopped = bad; return; }
        if (bad) { r.error = bad.message.slice(0, 500); failed++; }
        appendFileSync(join(dir, "runs.jsonl"), JSON.stringify(r) + "\n");
        console.log(`${clock()} ${++count}/${total} ${r.id} #${r.run} ${r.error ? "CALL FAILED" : `${r.calls.length} calls`} ${(r.ms / 1000).toFixed(0)}s`);
      }
    };
    await Promise.all(Array.from({ length: jobs }, worker));
    await live.close();
  }
  if (failed) console.log(`${failed} runs failed (a call gave no answer after three tries). They are not counted; the same command tries them again.`);
  if (stopped) { console.log(`\nSTOPPED: the Codex plan's usage limit is reached (${stopped.message.slice(0, 200)}). Everything finished is saved. Run the same command again once the plan has room.`); process.exitCode = 4; }
}

/** The same ids and random numbers every time, so two offline runs of one tree make the same bytes. */
function steady() {
  let n = 0, seed = 7;
  const reset = () => { n = 0; seed = 7; };
  (crypto as { randomUUID: unknown }).randomUUID = () => { const h = sha("eval" + n++); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`; };
  globalThis.crypto.randomUUID = crypto.randomUUID;
  Math.random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  syncBuiltinESMExports();
  return reset;
}
type Hashes = { commit: string; dirty: boolean; cases: Record<string, { requests: { source: string; system: string; user: string; chars: number }[]; outcome: string; error?: string }> };
async function offline() {
  const reset = steady(), { tree, bench } = await open(), out: Hashes = { ...version(), cases: {} }, texts: Record<string, unknown[]> = {};
  for (const job of wanted()) {
    reset();
    const reply = scripted(job.case?.script), requests: Hashes["cases"][string]["requests"] = [], said: unknown[] = [];
    try {
      const r = await perform(tree, bench, job, async (x) => { requests.push({ source: x.source, system: sha(x.system), user: sha(x.user), chars: x.system.length + x.user.length }); const answer = reply(x); said.push({ ...x, answer }); return answer; });
      out.cases[job.id] = { requests, outcome: sha(JSON.stringify(r)) };
      if (flag("texts")) said.push(r);
      const warned = r.outcome?.warned;
      if (warned) console.log(`${job.id} warned: ${[...new Set(warned)].join(" | ")}`);
    } catch (e) { out.cases[job.id] = { requests, outcome: "", error: (e as Error).stack?.slice(0, 600) }; console.log(`${job.id}: ${(e as Error).message}`); }
    texts[job.id] = said;
  }
  writeFileSync(arg("out", "requests.json"), JSON.stringify(out, null, 1) + "\n");
  if (arg("texts")) writeFileSync(arg("texts"), JSON.stringify(texts, null, 1));
  const all = Object.values(out.cases);
  console.log(`${all.length} cases, ${all.reduce((s, c) => s + c.requests.length, 0)} requests, ${all.filter((c) => c.error).length} errors.`);
}
function same(a: Hashes, b: Hashes) {
  const ids = new Set([...Object.keys(a.cases), ...Object.keys(b.cases)]), changed = [...ids].filter((id) => JSON.stringify(a.cases[id]?.requests) !== JSON.stringify(b.cases[id]?.requests)), acts = [...ids].filter((id) => !changed.includes(id) && a.cases[id]?.outcome !== b.cases[id]?.outcome);
  const broken = [...ids].filter((id) => a.cases[id]?.error || b.cases[id]?.error);
  console.log(changed.length ? `DIFFERENT: the requests of ${changed.length} of ${ids.size} cases changed: ${changed.join(", ")}` : `IDENTICAL: every request of all ${ids.size} cases is byte for byte the same.`);
  if (acts.length) console.log(`With the same requests and replies, Clem did something else in: ${acts.join(", ")}`);
  if (broken.length) console.log(`These cases did not run: ${broken.join(", ")}`);
  process.exitCode = changed.length || acts.length || broken.length ? 1 : 0;
}

/** Every counted run of a folder, scored as the cases say now. */
function grade(dir: string): { graded: Graded[]; runs: Run[]; failed: number; stale: number } {
  const jobs = new Map(wanted().map((j) => [j.id, j])), all = readRuns(dir), known = all.filter((r) => jobs.has(r.id)), fresh = known.filter((r) => r.input === jobs.get(r.id)!.input);
  const runs = [...new Map(fresh.filter((r) => !r.error).map((r) => [r.id + "#" + r.run, r])).values()], ok = new Set(runs.map((r) => r.id + "#" + r.run));
  const graded = runs.map((r): Graded => {
    const c = jobs.get(r.id)!.case, s = scenarios.find((x) => "s-" + x.id === r.id);
    if (!c) return { id: r.id, type: s!.group, path: "scenario", source: "scenario", set: s!.set, counted: true, run: r.run, checks: r.checks! };
    const scored = score(c, r.outcome!);
    return { id: r.id, type: c.type, path: c.path, source: c.source, set: c.set, counted: c.label.confidence !== "low", ...(c.label.known ? { known: c.label.known } : {}), run: r.run, ...scored };
  });
  return { graded, runs, failed: new Set(fresh.filter((r) => r.error && !ok.has(r.id + "#" + r.run)).map((r) => r.id + "#" + r.run)).size, stale: known.length - fresh.length };
}
const pct = (n: number) => (Number.isFinite(n) ? (n * 100).toFixed(1) + "%" : "-");
const table = (t: (string | number)[][]) => t.map((r) => r.map((c, i) => (i ? String(c).padStart(9) : String(c).padEnd(30))).join(" ")).join("\n");
const at = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0; };

function summary(dir: string) {
  const { graded, runs, failed, stale } = grade(dir), meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8")) as Meta, counted = graded.filter((r) => r.counted), nums = [...new Set(counted.map((r) => r.run))].sort((a, b) => a - b);
  const block = (rs: Graded[]) => {
    const cs = rs.flatMap((r) => r.checks), t = (k: "hit" | "miss" | "false" | "twice") => rs.reduce((s, r) => s + (r.tally?.[k] || 0), 0), q = rates(rs), by = nums.map((n) => quality(rates(rs.filter((r) => r.run === n)).values())).filter(Number.isFinite);
    return { cases: new Set(rs.map((r) => r.id)).size, runs: rs.length, quality: quality(q.values()), low: Math.min(...by), high: Math.max(...by), checks: cs.length, passed: cs.filter((c) => c.ok).length, told: t("hit"), missed: t("miss"), falseAlarms: t("false"), twice: t("twice"), precision: t("hit") / (t("hit") + t("false")), recall: t("hit") / (t("hit") + t("miss")) };
  };
  const by = (f: (r: Graded) => string, rs = counted) => Object.fromEntries([...groupBy(rs, f)].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, block(v)]));
  const calls = runs.flatMap((r) => r.calls), passes = runs.length / new Set(runs.map((r) => r.id)).size;
  const cost = (cs: CallRow[]) => ({ calls: Math.round(cs.length / passes), sent: Math.round(cs.reduce((s, c) => s + c.chars / 4, 0) / passes), input: Math.round(cs.reduce((s, c) => s + c.input, 0) / passes), cached: Math.round(cs.reduce((s, c) => s + c.cached, 0) / passes), output: Math.round(cs.reduce((s, c) => s + c.output, 0) / passes), msHalf: at(cs.map((c) => c.ms), 0.5), msNinety: at(cs.map((c) => c.ms), 0.9), firstHalf: at(cs.map((c) => c.first), 0.5) });
  return { meta, runsPerCase: nums.length, failed, stale, all: block(counted), uncertain: block(graded.filter((r) => !r.counted)), bySource: by((r) => r.source), bySet: by((r) => r.set), byPath: by((r) => r.path), byType: by((r) => r.type),
    areas: Object.fromEntries([...groupBy(counted.flatMap((r) => r.checks), (c) => c.area)].map(([a, cs]) => [a, { passed: cs.filter((c) => c.ok).length, checks: cs.length, fails: FALSE_AREAS.has(a) ? "something there that should not be" : "something missing" }])),
    noise: noise(counted), cost: { all: cost(calls), ...Object.fromEntries([...groupBy(calls, (c) => c.source)].map(([s, cs]) => [s, cost(cs)])) } };
}
function report(dir: string) {
  const s = summary(dir), row = (n: string, b: typeof s.all) => [n, b.cases, pct(b.quality), pct(b.low), pct(b.high), `${b.passed}/${b.checks}`, b.missed, b.falseAlarms, b.twice, pct(b.precision), pct(b.recall)];
  console.log(`${s.meta.commit.slice(0, 7)}${s.meta.dirty ? " with changes" : ""} on ${s.meta.model} ${s.meta.effort}, ${s.runsPerCase} runs a case. Failed runs, not counted: ${s.failed}. Runs of cases whose input changed since, not counted: ${s.stale}.\n`);
  const head = ["", "cases", "quality", "worst run", "best run", "checks", "missed", "false", "twice", "precision", "recall"];
  console.log(table([head, row("Everything counted", s.all), row("Uncertain labels, apart", s.uncertain)]));
  for (const [name, g] of [["By source", s.bySource], ["By set", s.bySet], ["By path", s.byPath], ["By type", s.byType]] as const) console.log(`\n${name}\n` + table([head, ...Object.entries(g).map(([k, b]) => row(k, b))]));
  console.log("\nBy what is checked\n" + table([["", "passed", "checks"], ...Object.entries(s.areas).map(([k, a]) => [k, a.passed, a.checks])]));
  console.log(`\nThe baseline against itself, in halves (${s.noise.splits} ways): quality moves up to ${pct(s.noise.quality)}; about ${s.noise.lower.toFixed(0)} checks look lower by chance.`);
  console.log("\nOne pass over every case costs\n" + table([["", "calls", "sent", "input", "cached", "output", "ms half", "ms 90%", "first half"], ...Object.entries(s.cost).map(([k, c]) => [k, ...Object.values(c)])]));
  if (flag("misses")) {
    console.log("\nChecks that did not pass every time (held-out cases by number only)");
    const { graded } = grade(dir), known = new Map(graded.filter((g) => g.known).map((g) => [g.id, g.known]));
    for (const x of rates(graded.filter((r) => r.counted)).values()) if (x.ok < x.n && !x.held) console.log(`  ${x.ok}/${x.n} ${x.case} · ${x.check}${known.has(x.case) ? "  [known]" : ""}`);
  }
  if (arg("summary")) writeFileSync(arg("summary"), JSON.stringify(s, (_, v) => (typeof v === "number" ? Math.round(v * 1e4) / 1e4 : v), 1) + "\n");
}
function compare(a: string, b: string) {
  const [x, y] = [grade(a), grade(b)], v = gate(x.graded, y.graded), one = (c: Change) => `  ${c.kind}: ${c.case} · ${c.held ? c.area + " (held out)" : c.check}: ${c.was}/${c.wasN} before, ${c.ok}/${c.n} now (chance ${c.p.toFixed(3)})`;
  console.log(`${v.verdict}${v.why.length ? ": " + v.why.join("; ") : ""}.`);
  console.log(`Quality ${pct(v.quality[0])} before, ${pct(v.quality[1])} now; the baseline alone moves up to ${pct(v.spread.quality)}. ${v.better} checks pass more often. Failed runs, not counted: ${x.failed} before, ${y.failed} now.`);
  for (const [name, cs] of [["Certain", v.certain], ["Too few runs to tell", v.unclear], [`Lower, but within chance over ${ENOUGH} runs or more`, v.noise]] as const) if (cs.length) console.log(`\n${name}\n${cs.sort((p, q) => p.p - q.p).map(one).join("\n")}`);
  if (v.certain.length) console.log(`\nWith nothing changed at all, about ${pct(v.byChance)} of such comparisons still show a certain drop somewhere. Before believing this one, or calling it chance, run its cases again into two new folders and compare those: run --only ${[...new Set(v.certain.map((c) => c.case))].join(",")} --runs 10`);
  if (v.unclear.length) console.log(`\nTo settle them, on both trees: run --only ${[...new Set(v.unclear.map((c) => c.case))].join(",")} --runs ${ENOUGH}`);
  const speed = (r: Run[]) => groupBy(r.flatMap((z) => z.calls), (c) => c.source), sa = speed(x.runs), sb = speed(y.runs);
  console.log("\nTime a call (ms, middle and 90th) and tokens sent\n" + table([["", "before", "", "now", "", "sent was", "sent now"], ...[...sa.keys()].filter((s) => sb.has(s)).map((s) => { const m = (cs: CallRow[]) => [at(cs.map((c) => c.ms), 0.5), at(cs.map((c) => c.ms), 0.9)], t = (cs: CallRow[]) => Math.round(cs.reduce((n, c) => n + c.chars / 4, 0) / cs.length); return [s, ...m(sa.get(s)!), ...m(sb.get(s)!), t(sa.get(s)!), t(sb.get(s)!)]; })]));
  process.exitCode = v.verdict === "PASS" ? 0 : v.verdict === "FAIL" ? 1 : 3;
}

const read = (f: string) => JSON.parse(readFileSync(f, "utf8"));
const commands: Record<string, () => unknown> = { run, offline, same: () => same(read(words[0]), read(words[1])), report: () => report(words[0]), compare: () => compare(words[0], words[1]) };
const command = commands[process.argv[2]];
if (!command) { console.log("run | offline | same | report | compare (see the top of this file)"); process.exitCode = 2; } else await command();
