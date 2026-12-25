// Benchmark 5, and the real figures behind benchmark 7: what Clem's answers cost and how long they took, from the ledger
// it keeps (logs/answers.jsonl: counts and milliseconds only) and the [clem timing] lines of its log. Nothing is asked of
// any AI. Then the tree's own deterministic token counts (scripts/bench-usage.ts, scripts/ai-usage.ts, bench-ai.ts offline).
//   node ai.mjs --tree <checkout> --private <folder with logs/ and data/> --out <folder> [--prices prices.json] [--no-scripts]
// Cost is worked out only with --prices: {"source": "<where the prices are from>", "date": "...", "models": {"<model>": {"input": $, "cacheRead": $, "cacheWrite": $, "output": $}}}, per million tokens.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { flag, meta, num, opt, outDir, privateDir, save, stats, tree } from "./lib/util.mjs";

const dir = tree(), from = privateDir(), about = await meta("ai", dir), prices = opt("prices") ? JSON.parse(await readFile(opt("prices"), "utf8")) : null;
if (prices && !prices.source) throw Error("--prices needs a \"source\": where the prices are from");
const ledger = (await readFile(join(from, "logs", "answers.jsonl"), "utf8")).split("\n").flatMap((l) => { try { const e = JSON.parse(l); return typeof e.provider === "string" ? [e] : []; } catch { return []; } });
const brief = (xs) => { const { samples: _s, ...o } = stats(xs, "ms"); return o; };
const sum = (xs) => xs.reduce((a, b) => a + b, 0), got = (list, f) => list.map(f).filter((x) => typeof x === "number" && Number.isFinite(x));
const source = (e) => e.source || "person", session = (e) => (e.continued ? "kept" : e.spare === true ? "new, opened ahead" : e.spare === false ? "new, opened then" : "new");
const model = (e) => e.model || "unknown", tools = (e) => { const n = (e.calls || 0) + (e.cliCalls || 0); return n === 0 ? "0 tool calls" : n <= 3 ? "1-3 tool calls" : n <= 10 ? "4-10 tool calls" : "over 10 tool calls"; };
const cost = (list) => { if (!prices) return undefined; let usd = 0, unpriced = 0; for (const e of list) { const p = prices.models[model(e)], t = e.tokens; if (!p || !t) { unpriced++; continue; } usd += (t.input * p.input + t.cacheRead * p.cacheRead + t.cacheWrite * p.cacheWrite + t.output * p.output) / 1e6; } return { estimateUsd: +usd.toFixed(4), answersWithoutAPrice: unpriced }; };
function usage(list) {
  const t = (k) => sum(got(list, (e) => e.tokens?.[k])), input = t("input"), read = t("cacheRead"), write = t("cacheWrite"), known = list.filter((e) => e.tokens).length;
  return { calls: list.length, failed: list.filter((e) => e.outcome === "failed").length, withTokens: known, freshInput: input, cacheRead: read, cacheWrite: write, output: t("output"), cacheHitRate: input + read + write ? +(read / (input + read + write)).toFixed(4) : null, firstText: brief(got(list, (e) => e.firstTextMs)), total: brief(got(list, (e) => e.totalMs)), ...(prices ? { cost: cost(list) } : {}) };
}
const by = (list, f, g) => { const m = new Map(); for (const e of list) { const k = f(e); m.set(k, [...(m.get(k) || []), e]); } return Object.fromEntries([...m].sort((a, b) => b[1].length - a[1].length).map(([k, l]) => [k, g(l)])); };
const day = (e) => new Date(e.at).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });

// ---------- Where a person's answer spent its time ----------
// Each stage's own length: from the end of the one before it, so they can be added up. The marks are those Clem recorded.
const ORDER = ["session", "prompt", "thought", "text", "screen"];
function stages(list) {
  const own = {}, put = (k, v) => { if (typeof v === "number" && Number.isFinite(v) && v >= 0) (own[k] ||= []).push(v); };
  for (const e of list) {
    put("window (Send to main process)", e.windowMs); put("Clem's preparation", e.prepMs); put("of it, files", e.filesMs);
    let at = 0; for (const [k, v] of Object.entries(e.prepStages || {}).sort((a, b) => a[1] - b[1])) { put("preparation: " + k, v - at); at = v; }
    const s = e.stages || {}; if (s.session !== undefined) put("session ready", s.session); if (s.prompt !== undefined && s.session !== undefined) put("session to request sent", s.prompt - s.session);
    const firstWord = Math.min(...["thought", "text"].map((k) => s[k]).filter((x) => x !== undefined)); if (s.prompt !== undefined && Number.isFinite(firstWord)) put("request to first sign of the model", firstWord - s.prompt);
    if (s.prompt !== undefined && s.text !== undefined) put("request to first model text", s.text - s.prompt); if (s.text !== undefined && s.screen !== undefined) put("first model text to first text on screen", s.screen - s.text);
    if (e.firstTextMs !== undefined) put("first text on screen to the end", e.totalMs - e.firstTextMs);
    const n = (e.cliCalls || 0) + (e.calls || 0); if (n) put("tool calls in the answer (count)", n);
  }
  return Object.fromEntries(Object.entries(own).map(([k, v]) => [k, { ...brief(v), ...(/count/.test(k) ? { unit: "" } : {}) }]));
}
const mine = ledger.filter((e) => !e.source && e.outcome === "ok");
const latency = { answers: mine.length, all: { ...stages(mine) }, firstText: brief(got(mine, (e) => e.firstTextMs)), total: brief(got(mine, (e) => e.totalMs)),
  byModel: by(mine, model, (l) => ({ answers: l.length, firstText: brief(got(l, (e) => e.firstTextMs)), total: brief(got(l, (e) => e.totalMs)), stages: stages(l) })),
  bySession: by(mine, session, (l) => ({ answers: l.length, firstText: brief(got(l, (e) => e.firstTextMs)), total: brief(got(l, (e) => e.totalMs)), stages: stages(l) })),
  byTools: by(mine, tools, (l) => ({ answers: l.length, firstText: brief(got(l, (e) => e.firstTextMs)), total: brief(got(l, (e) => e.totalMs)) })) };

// ---------- The log's own timing lines ----------
// Only their numbers: the log holds longer history than the ledger's newest fields.
const lines = { prep: [], answers: [] };
for (const f of (await readdir(join(from, "logs"))).filter((f) => /^main(\.\d+)?\.log$/.test(f))) for (const l of (await readFile(join(from, "logs", f), "utf8")).split("\n")) {
  const at = l.indexOf("[clem timing] "); if (at < 0) continue; const text = l.slice(at + 14);
  if (text.startsWith("prep ")) { const o = {}; const w = /window=(\d+)ms/.exec(text), p = /(?:^prep |window=\d+ms )(\d+)ms/.exec(text), files = /files=(\d+)ms/.exec(text); if (w) o.window = +w[1]; if (p) o.prep = +p[1]; if (files) o.files = +files[1]; let was = 0; for (const [, k, v] of (/steps=(\S+)/.exec(text)?.[1] || "").matchAll(/([a-z]+):(\d+)/g)) { o["step " + k] = +v - was; was = +v; } lines.prep.push(o); }
  else { const m = /^(\S+)(?: (\S+))? (ok|failed) first-text=(\d+ms|none) total=(\d+)ms.*?session=(\S+)/.exec(text); if (m) lines.answers.push({ source: m[2] || "person", outcome: m[3], first: m[4] === "none" ? undefined : parseInt(m[4]), total: +m[5], session: m[6] }); }
}
const timing = { prepLines: lines.prep.length, prep: Object.fromEntries([...new Set(lines.prep.flatMap((o) => Object.keys(o)))].map((k) => [k, brief(got(lines.prep, (o) => o[k]))])), answerLines: lines.answers.length, answers: by(lines.answers, (a) => `${a.source}, ${a.session} session, ${a.outcome}`, (l) => ({ answers: l.length, firstText: brief(got(l, (a) => a.first)), total: brief(got(l, (a) => a.total)) })) };

// ---------- The tree's own deterministic counts ----------
const scripts = {};
if (!flag("no-scripts")) {
  const node = (args, cwd) => new Promise((ok) => { const t = Date.now(); execFile(process.execPath, args, { cwd, maxBuffer: 1e8, timeout: 900000 }, (e, stdout, stderr) => ok({ seconds: (Date.now() - t) / 1000, exit: e ? e.code ?? "killed" : 0, output: stdout.trim().slice(0, 60000), ...(e ? { error: stderr.trim().slice(-1500) } : {}) })); });
  const strip = ["--no-warnings", "--experimental-strip-types"], reg = ["--import", "./vendor/kinetra/scripts/_register.mjs"];
  for (const [name, args] of [["bench-usage", [...strip, ...reg, "scripts/bench-usage.ts"]], ["ai-usage", [...strip, ...reg, "scripts/ai-usage.ts"]]]) {
    if (!existsSync(join(dir, "scripts", name + ".ts"))) { scripts[name] = { missing: "not in this tree" }; continue; }
    // Twice: a deterministic count is the same both times.
    const a = await node(args, dir), b = await node(args, dir); scripts[name] = { ...a, sameTwice: a.output === b.output }; console.log(`${name}: exit ${a.exit}, ${a.seconds.toFixed(1)} s, same twice: ${a.output === b.output}`);
  }
  if (existsSync(join(dir, "scripts", "bench-ai.ts"))) {
    // It writes docs/ai-bench/<label>.json under its working folder: moved out of the tree, which is left as it was.
    const label = "overhaul-" + process.pid, made = join(dir, "docs", "ai-bench", label + ".json");
    const r = await node([...strip, ...reg, "scripts/bench-ai.ts", "--data", join(from, "data"), "--label", label, "--repeats", String(num("repeats", 1))], dir);
    if (existsSync(made)) { await mkdir(outDir(), { recursive: true }); await cp(made, join(outDir(), `ai-offline${opt("label") ? "-" + opt("label") : ""}.json`)); await rm(made); }
    scripts["bench-ai (offline)"] = r; console.log(`bench-ai offline: exit ${r.exit}, ${r.seconds.toFixed(1)} s`);
  }
}
const span = ledger.length ? [day(ledger[0]), day(ledger.at(-1))] : null;
await save("ai", { ...about, options: { prices: prices ? { source: prices.source, date: prices.date } : "none given: no cost is estimated" }, span, summary: { all: usage(ledger), bySource: by(ledger, source, usage), byDay: Object.fromEntries(Object.entries(by(ledger, day, (l) => ({ ...usage(l), bySource: by(l, source, usage) }))).sort()), byModel: by(ledger, model, usage) }, latency, timing, scripts });
const line = (k, u) => console.log(`  ${k.padEnd(26)} ${String(u.calls).padStart(4)} calls ${String(u.failed).padStart(3)} failed  in ${u.freshInput}  cached ${u.cacheRead}  out ${u.output}  hit ${u.cacheHitRate}  first p50 ${u.firstText.p50} p95 ${u.firstText.p95}  total p50 ${u.total.p50} p95 ${u.total.p95}`);
console.log(`\n${span?.join(" to ")}`); line("all", usage(ledger)); for (const [k, u] of Object.entries(by(ledger, source, usage))) line(k, u);
console.log("\nthe person's answers"); for (const [k, v] of Object.entries(latency.all)) console.log(`  ${k.padEnd(44)} n=${String(v.runs).padEnd(4)} p50 ${v.p50}  p95 ${v.p95}`);
for (const g of ["bySession", "byTools", "byModel"]) for (const [k, v] of Object.entries(latency[g])) console.log(`  ${g} ${k.padEnd(34)} n=${String(v.answers).padEnd(4)} first p50 ${v.firstText.p50}  total p50 ${v.total.p50} p95 ${v.total.p95}`);
