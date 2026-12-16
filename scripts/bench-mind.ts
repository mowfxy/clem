// How well Clem speaks by itself and remembers, and what that costs (docs/AI-BENCHMARKS.md). Made-up data only; a live
// model (scripts/bench-mind/model.ts). Every scenario runs `--runs` times, because answers vary.
//   node --experimental-strip-types --import ./vendor/kinetra/scripts/_register.mjs scripts/bench-mind.ts --label before --runs 5
//   … scripts/bench-mind.ts --compare docs/ai-bench/mind-before.json docs/ai-bench/mind-after.json
// Options: --only id,id · --set dev|held · --jobs 4 · --model gpt-5.6-luna · --effort low · --per-minute 60000 (tokens) · --show (print what was said).
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { codexModel, type Call } from "./bench-mind/model.ts";
import { scenarios, type Check } from "./bench-mind/scenarios.ts";
import { openWorld } from "./bench-mind/world.ts";

type Run = { scenario: string; set: string; group: string; run: number; checks: Check[]; calls: Call[]; said: { label: string; text: string | string[] }[]; error?: string };
type Report = { label: string; model: string; effort: string; overhead: number; runs: Run[] };
const arg = (name: string, or = "") => { const i = process.argv.indexOf("--" + name); return i < 0 ? or : process.argv[i + 1]; };
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const rate = (checks: Check[]) => `${checks.filter((c) => c.ok).length}/${checks.length}`;
const round = (n: number) => Math.round(n).toLocaleString("en-US");
const md = (t: string[][]) => [t[0], t[0].map(() => "---"), ...t.slice(1)].map((x) => `| ${x.join(" | ")} |`).join("\n");

/** Pass rates and mean tokens per scenario run, what each kind of check passed, and what each kind of call weighs. A group's line adds up its scenarios.
 *  "sent": what Clem put in its requests, about four characters a token: the same on every run of the same words.
 *  "input": what the provider counted, less the CLI's own fixed part; now and then the CLI asks twice within one call,
 *  so it moves between runs. */
function tables(reports: Report[]) {
  const ids = [...new Set(reports.flatMap((r) => r.runs.map((x) => x.scenario)))];
  const rows = [["Scenario", "Set", ...reports.flatMap((r) => [`${r.label}: passed`, "calls", "sent", "input", "cached", "output"])]];
  const line = (name: string, set: string, pick: (x: Run) => boolean) => rows.push([name, set, ...reports.flatMap((r) => {
    const runs = r.runs.filter((x) => !x.error && pick(x)), total = [0, 0, 0, 0, 0];
    for (const id of new Set(runs.map((x) => x.scenario))) {
      const own = runs.filter((x) => x.scenario === id), calls = own.flatMap((x) => x.calls);
      [calls.length, sum(calls.map((k) => k.chars / 4)), sum(calls.map((k) => k.input - r.overhead)), sum(calls.map((k) => k.cached)), sum(calls.map((k) => k.output))].forEach((v, i) => (total[i] += v / own.length));
    }
    return [rate(runs.flatMap((x) => x.checks)), total[0].toFixed(1), round(total[1]), round(total[2]), round(total[3]), round(total[4])];
  })]);
  for (const id of ids) line(id, reports[0].runs.find((x) => x.scenario === id)?.set || "", (x) => x.scenario === id);
  for (const group of ["proactivity", "memory"]) for (const set of ["dev", "held"]) line(`**All ${group}**`, set, (x) => x.group === group && x.set === set);
  line("**Everything**", "", () => true);
  const checks = (r: Report) => r.runs.flatMap((x) => x.checks), calls = (r: Report, s: string) => r.runs.flatMap((x) => x.calls).filter((x) => x.source === s);
  const areas = [...new Set(reports.flatMap((r) => checks(r).map((c) => c.area)))], sources = [...new Set(reports.flatMap((r) => r.runs.flatMap((x) => x.calls.map((c) => c.source))))];
  const each = (xs: number[]) => round(sum(xs) / (xs.length || 1));
  return [md(rows), md([["What is checked", ...reports.map((r) => r.label)], ...areas.map((a) => [a, ...reports.map((r) => rate(checks(r).filter((c) => c.area === a)))])]),
    md([["Call", ...reports.flatMap((r) => [`${r.label}: calls`, "sent each", "input each", "output each"])], ...sources.map((s) => [s, ...reports.flatMap((r) => [String(calls(r, s).length), each(calls(r, s).map((x) => x.chars / 4)), each(calls(r, s).map((x) => x.input - r.overhead)), each(calls(r, s).map((x) => x.output))])])])].join("\n\n");
}

if (process.argv.includes("--compare")) {
  const files = process.argv.slice(process.argv.indexOf("--compare") + 1).filter((x) => x.endsWith(".json"));
  console.log(tables(await Promise.all(files.map(async (f) => JSON.parse(await readFile(f, "utf8")) as Report))));
} else {
  const label = arg("label", "run"), model = arg("model", "gpt-5.6-luna"), effort = arg("effort", "low"), only = arg("only").split(",").filter(Boolean), set = arg("set");
  const picked = scenarios.filter((s) => (!only.length || only.includes(s.id)) && (!set || s.set === set));
  const live = await codexModel({ model, effort, perMinute: Number(arg("per-minute", "60000")) }), runs: Run[] = [];
  const out = arg("out", "docs/ai-bench"), file = `${out}/mind-${label}.json`, order = scenarios.map((s) => s.id);
  await mkdir(out, { recursive: true });
  const report: Report = { label, model, effort, overhead: live.overhead, runs };
  // Saved after every scenario; --add goes on from a file that is there (what it already ran is not run again).
  const save = async () => { runs.sort((a, b) => order.indexOf(a.scenario) - order.indexOf(b.scenario) || a.run - b.run); await writeFile(file, JSON.stringify(report) + "\n"); };
  if (process.argv.includes("--add")) runs.push(...(JSON.parse(await readFile(file, "utf8")) as Report).runs.filter((r) => !r.error));
  const queue = Array.from({ length: Number(arg("runs", "3")) }, (_, run) => picked.map((s) => ({ s, run: run + 1 }))).flat().filter((j) => !runs.some((r) => r.scenario === j.s.id && r.run === j.run));
  const worker = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const r: Run = { scenario: job.s.id, set: job.s.set, group: job.s.group, run: job.run, checks: [], calls: [], said: [] };
      // Clem keeps quiet when its model fails (the news waits for the next sweep): such a run says nothing about Clem.
      const ask = live.ask((c) => r.calls.push(c)), w = await openWorld((x) => ask(x).catch((e: Error) => { r.error = e.message; throw e; }));
      try { r.checks = await job.s.run(w, (what, text) => r.said.push({ label: what, text })); }
      catch (e) { r.error ||= (e as Error).message; }
      await w.close();
      runs.push(r);
      await save();
      const bad = r.checks.filter((c) => !c.ok);
      console.log(`${new Date().toTimeString().slice(0, 8)} ${r.scenario} #${r.run}: ${r.error ? "ERROR " + r.error : rate(r.checks)}${bad.length ? " · missed: " + bad.map((c) => c.name).join("; ") : ""}`);
      if (process.argv.includes("--show")) console.log(r.said.map((x) => `    ${x.label}: ${JSON.stringify(x.text)}`).join("\n"));
    }
  };
  await Promise.all(Array.from({ length: Number(arg("jobs", "4")) }, worker));
  await live.close();
  console.log("\n" + tables([report]));
}
