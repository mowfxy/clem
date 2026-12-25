// Benchmark 6: size and code. Bundles, chunks and installer; lines by area; largest files; duplicated code; test counts;
// coverage from node's own test runner.
//   node size.mjs --tree <checkout> --out <folder> [--coverage unit,desktop|none]
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { meta, opt, save, tree } from "./lib/util.mjs";

const dir = tree(), about = await meta("size", dir), coverage = opt("coverage", "unit,desktop").split(",").filter((x) => x !== "none");
const run = (cmd, args, o = {}) => new Promise((ok) => execFile(cmd, args, { cwd: dir, maxBuffer: 1e9, ...o }, (e, stdout, stderr) => ok({ code: e ? e.code ?? "killed" : 0, stdout, stderr })));
const walk = async (d, base = d) => (await Promise.all((await readdir(d, { withFileTypes: true }).catch(() => [])).map((e) => (e.isDirectory() ? walk(join(d, e.name), base) : [join(d, e.name)])))).flat();
const weigh = async (folder) => { const files = await walk(join(dir, folder)), out = []; for (const f of files) { const b = await readFile(f); out.push({ file: f.slice(dir.length + 1).replace(/\\/g, "/"), bytes: b.length, ...(/\.(m?js|cjs|css|html)$/.test(f) ? { gzip: gzipSync(b).length } : {}) }); } return out.sort((a, b) => b.bytes - a.bytes); };
const plus = (l, k) => l.reduce((a, x) => a + (x[k] || 0), 0);

// ---------- What is shipped ----------
const bundles = {};
for (const f of ["dist", "desktop-dist"]) { const l = await weigh(f), js = l.filter((x) => /\.(m?js|cjs)$/.test(x.file)); bundles[f] = l.length ? { files: l.length, bytes: plus(l, "bytes"), javascript: { files: js.length, bytes: plus(js, "bytes"), gzip: plus(js, "gzip") }, css: { bytes: plus(l.filter((x) => x.file.endsWith(".css")), "bytes") }, largest: l.slice(0, 30) } : { missing: "not built: run build.mjs first" }; }
const budget = await run(process.execPath, ["scripts/check-performance-budget.mjs", "--json"]); let budgetJson; try { budgetJson = JSON.parse(budget.stdout); } catch { budgetJson = { notMeasured: budget.stderr.trim().slice(-300) }; }
const release = JSON.parse(await readFile(join(dir, "public", "desktop-release.json"), "utf8"));

// ---------- The code ----------
const tracked = (await run("git", ["ls-files", "-z"])).stdout.split("\0").filter(Boolean), CODE = new Set([".ts", ".tsx", ".js", ".mjs", ".cjs", ".css", ".sql", ".ps1", ".py", ".html"]);
const files = [];
for (const f of tracked) { if (!CODE.has(extname(f)) || !existsSync(join(dir, f)) || f.startsWith("scripts/overhaul-bench/")) continue; const text = (await readFile(join(dir, f), "utf8")).replace(/\r\n/g, "\n"), lines = text.split("\n"); files.push({ file: f, area: f.includes("/") ? f.split("/")[0] : "(root)", lines: lines.length, codeLines: lines.filter((l) => l.trim() && !/^\s*(\/\/|\/?\*|--|#(?!!))/.test(l)).length, characters: text.length, text }); }
const areas = {}; for (const f of files) { const a = (areas[f.area] ||= { files: 0, lines: 0, codeLines: 0, characters: 0 }); a.files++; a.lines += f.lines; a.codeLines += f.codeLines; a.characters += f.characters; }

/** Copied code: runs of at least WINDOW tokens (comments and spacing left out, names and values kept) that stand more than
 *  once in the app's own source. Lines here are long, so tokens, not lines, are counted. */
const WINDOW = 60, OWN = new Set(["src", "desktop", "core", "worker", "server", "cloudflare", "api"]);
function duplication() {
  const TOKEN = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|[A-Za-z_$][\w$]*|\d[\w.]*|\s+|[^\s\w]/g, ids = new Map(), docs = [];
  for (const f of files) { if (!OWN.has(f.area) || !/\.(tsx?|m?js|cjs)$/.test(f.file)) continue; const t = [], at = []; let line = 1; for (const [m] of f.text.matchAll(TOKEN)) { if (!/^(\s|\/\/|\/\*)/.test(m)) { if (!ids.has(m)) ids.set(m, ids.size + 1); t.push(ids.get(m)); at.push(line); } for (const c of m) if (c === "\n") line++; } docs.push({ file: f.file, t, at, dup: new Uint8Array(t.length) }); }
  // A rolling hash finds candidates; each is then compared token by token, so a chance match never counts.
  const M = 2 ** 31 - 1, B = 65599, mul = (a, b) => Number((BigInt(a) * BigInt(b)) % BigInt(M)); let top = 1; for (let i = 1; i < WINDOW; i++) top = mul(top, B);
  const first = new Map(), pairs = new Map(); const same = (a, i, b, j) => { for (let k = 0; k < WINDOW; k++) if (a.t[i + k] !== b.t[j + k]) return false; return true; };
  docs.forEach((d, n) => { let h = 0; for (let i = 0; i < d.t.length; i++) { if (i >= WINDOW) h = (h - mul(d.t[i - WINDOW], top) + M) % M; h = (mul(h, B) + d.t[i]) % M; const s = i - WINDOW + 1; if (s < 0) continue; const was = first.get(h); if (!was) { first.set(h, [n, s]); continue; } const [m, j] = was, o = docs[m]; if ((m === n && s - j < WINDOW) || !same(o, j, d, s)) continue; let fresh = 0; for (let k = 0; k < WINDOW; k++) { if (!d.dup[s + k]) { d.dup[s + k] = 1; fresh++; } } o.dup.fill(1, j, j + WINDOW); if (fresh) { const key = o.file + " <> " + d.file, p = pairs.get(key) || { a: o.file, b: d.file, tokens: 0, firstAt: `${o.file}:${o.at[j]} = ${d.file}:${d.at[s]}` }; p.tokens += fresh; pairs.set(key, p); } } });
  const all = docs.reduce((a, d) => a + d.t.length, 0), dup = docs.reduce((a, d) => a + d.dup.reduce((x, y) => x + y, 0), 0);
  return { how: `this file's own detector: at least ${WINDOW} equal tokens in a row, in ${[...OWN].join(", ")}`, files: docs.length, tokens: all, duplicatedTokens: dup, percent: +(100 * dup / all).toFixed(2), largestPairs: [...pairs.values()].sort((a, b) => b.tokens - a.tokens).slice(0, 25) };
}

// ---------- Tests ----------
const root = dir.replace(/\\/g, "/") + "/", own = new Set(tracked.filter((f) => !/^(tests|scripts)\//.test(f)));
const testFiles = files.filter((f) => /\.test\.ts$/.test(f.file)), SUITE = { unit: { match: /^tests\/[^/]+\.test\.ts$/, args: ["--import", "./vendor/kinetra/scripts/_register.mjs", "--test", "--test-concurrency=4", "--test-timeout=120000"] }, desktop: { match: /^tests\/desktop\/[^/]+\.test\.ts$/, args: ["--test", "--test-concurrency=2", "--test-timeout=300000"] } }, tests = {};
for (const [name, s] of Object.entries(SUITE)) {
  const list = testFiles.filter((f) => s.match.test(f.file)); tests[name] = { files: list.length, declared: list.reduce((a, f) => a + (f.text.match(/^\s*(?:test|it)(?:\.\w+)?\(/gm) || []).length, 0) };
  if (!coverage.includes(name)) { tests[name].coverage = "not measured: --coverage left it out"; continue; }
  const temp = await mkdtemp(join(tmpdir(), "clem-overhaul-cov-")), lcov = join(temp, "lcov.info"), tap = join(temp, "tap.txt"), t = Date.now();
  const only = opt("only") ? list.filter((f) => f.file.includes(opt("only"))) : list;
  if (!only.length) { tests[name].coverage = "not measured: --only matches none"; continue; }
  const r = await run(process.execPath, ["--experimental-strip-types", ...s.args, "--experimental-test-coverage", "--test-reporter=lcov", "--test-reporter-destination=" + lcov, "--test-reporter=tap", "--test-reporter-destination=" + tap, ...only.map((f) => f.file)]);
  const said = await readFile(tap, "utf8").catch(() => ""), n = (k) => Number(new RegExp(`^# ${k} (\\d+)`, "m").exec(said)?.[1] ?? NaN), cover = {};
  for (const rec of (await readFile(lcov, "utf8").catch(() => "")).split("end_of_record")) { const f = /^SF:(.*)$/m.exec(rec)?.[1]?.trim().replace(/\\/g, "/"); if (!f || !own.has(f.startsWith(root) ? f.slice(root.length) : f)) continue; const g = (k) => Number(new RegExp(`^${k}:(\\d+)`, "m").exec(rec)?.[1] || 0); for (const a of [f.replace(/^.*?((src|desktop|core|worker|server|cloudflare|vendor|api)\/)/, "$2").split("/")[0], "all"]) { const c = (cover[a] ||= { files: 0, lines: 0, linesHit: 0, branches: 0, branchesHit: 0, functions: 0, functionsHit: 0 }); c.files++; c.lines += g("LF"); c.linesHit += g("LH"); c.branches += g("BRF"); c.branchesHit += g("BRH"); c.functions += g("FNF"); c.functionsHit += g("FNH"); } }
  for (const c of Object.values(cover)) { c.linePercent = +(100 * c.linesHit / c.lines).toFixed(2); c.branchPercent = +(100 * c.branchesHit / c.branches).toFixed(2); c.functionPercent = +(100 * c.functionsHit / c.functions).toFixed(2); }
  Object.assign(tests[name], { seconds: (Date.now() - t) / 1000, exit: r.code, ran: n("tests"), passed: n("pass"), failed: n("fail"), skipped: n("skipped"), failures: [...said.matchAll(/^\s*not ok \d+ - (.*)$/gm)].map((m) => m[1]).slice(0, 40), coverage: Object.keys(cover).length ? cover : "not measured: " + r.stderr.slice(-400), note: "files no test loads are not in the percentages" });
  await rm(temp, { recursive: true, force: true }); console.log(`${name}: ${tests[name].passed}/${tests[name].ran} passed in ${tests[name].seconds.toFixed(0)} s, ${cover.all?.linePercent}% of loaded lines`);
}
const result = { bundles, budget: budgetJson, installer: { version: release.version, bytes: release.size, released: release.released }, code: { areas: Object.fromEntries(Object.entries(areas).sort((a, b) => b[1].codeLines - a[1].codeLines)), largest: files.map(({ text: _t, area: _a, ...f }) => f).sort((a, b) => b.characters - a.characters).slice(0, 30) }, duplication: duplication(), tests };
await save("size", { ...about, runs: 1, ...result });
console.log(JSON.stringify({ dist: bundles.dist.javascript, desktop: bundles["desktop-dist"].bytes, installer: release.size, areas: result.code.areas, duplicatedPercent: result.duplication.percent, topPairs: result.duplication.largestPairs.slice(0, 5).map((p) => p.firstAt + " " + p.tokens), largest: result.code.largest.slice(0, 6).map((f) => f.file + " " + f.lines) }, null, 1));
