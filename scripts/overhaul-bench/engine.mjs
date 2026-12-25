// Benchmark 3: Clem's engine (desktop/engine) on a copy of a real engine database: opening it, its main queries, a tick
// and a sweep when nothing changed, and what it asks of its database in an idle hour. GUC, the network and AI models are
// never contacted: requests to GUC fail before leaving this file, and a sync does nothing. What a sync with no change
// costs is measured apart, on the tree's own made-up GUC (scripts/bench-guc-engine.ts).
//   node engine.mjs --tree <checkout> --private <folder with data/engine> --out <folder> [--runs 5] [--idle 30] [--idle-runs 2]
import { execFile } from "node:child_process";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { meta, num, opt, overRuns, packageDir, privateDir, save, show, sleep, stats, tree } from "./lib/util.mjs";

const dir = tree();
if (opt("child")) await child(); else await parent();
process.exit(0);

async function child() {
  const from = join(privateDir(), "data", "engine"), idle = num("child", 0), work = await mkdtemp(join(tmpdir(), "clem-overhaul-engine-"));
  await cp(from, join(work, "engine"), { recursive: true });
  const outside = {}, deny = (what) => async (r) => { const k = what + " " + (r?.method || "GET"); outside[k] = (outside[k] || 0) + 1; throw Error("offline (benchmark)"); };
  globalThis.fetch = deny("fetch");
  const { PGlite } = await import(pathToFileURL(join(packageDir("@electric-sql/pglite", dir), "dist", "index.js")).href);
  // Every statement, by its text (values are parameters and never kept).
  let count = 0, ms = 0, by = {}; const seen = (sql, took) => { count++; ms += took; const k = String(sql).replace(/'[^']*'/g, "'?'").replace(/\$\d+/g, "$").replace(/\s+/g, " ").trim().slice(0, 110); const b = (by[k] ||= { n: 0, ms: 0 }); b.n++; b.ms += took; };
  const timed = (fn) => async function (sql, ...a) { const t = performance.now(); try { return await fn.call(this, sql, ...a); } finally { seen(sql, performance.now() - t); } };
  let inTx = 0;
  for (const name of ["query", "exec"]) { let p = PGlite.prototype; while (p && !Object.hasOwn(p, name)) p = Object.getPrototypeOf(p); p[name] = timed(p[name]); }
  { let p = PGlite.prototype; while (p && !Object.hasOwn(p, "transaction")) p = Object.getPrototypeOf(p); const was = p.transaction; p.transaction = function (fn, ...a) { return was.call(this, (t) => { inTx++; const query = t.query.bind(t), exec = t.exec.bind(t); t.query = (...x) => timed(query)(...x); t.exec = (...x) => timed(exec)(...x); return fn(t); }, ...a); }; }
  const take = () => { const o = { statements: count, databaseMs: ms, transactions: inTx, by }; count = ms = inTx = 0; by = {}; return o; };
  const { Engine } = await import(pathToFileURL(join(dir, "desktop", "engine", "index.ts")).href);
  const saved = JSON.parse(await readFile(join(privateDir(), "data", "workspace.json"), "utf8")), store = new Map(), models = {}; let changed = 0;
  const host = { secrets: { get: async (k) => store.get(k), set: async (k, v) => { store.set(k, v); }, delete: async (k) => { store.delete(k); } }, notify() {}, changed() { changed++; }, log() {},
    paths: { data: join(work, "engine"), migrations: join(dir, "desktop", "engine", "migrations"), files: join(work, "Files"), temp: join(work, "temp") },
    workspace: async () => structuredClone(saved),
    // Whatever Clem would ask a model is counted and answered with "nothing to do": no AI is contacted.
    complete: async (r) => { const k = r.source || "unnamed"; models[k] = (models[k] || 0) + 1; return '{"actions":[]}'; } };
  // Who the copy belongs to, and when it last synced: read from the copy, never written down here.
  const probe = new PGlite(join(work, "engine")); const [account] = (await probe.query("select owner_id, username, last_sync from guc_account limit 1")).rows; await probe.close(); take();
  const began = Date.now(), start = new Date(account.last_sync).getTime() + 30 * 60000, clock = () => start + (Date.now() - began), o = { http: deny("guc"), sleep: async () => {}, clock };
  let t = performance.now(); let engine = await Engine.open(account.owner_id, host, { ...o, jobs: false });
  const out = { openMs: performance.now() - t, openStatements: take().statements };
  store.set(engine.key(), { username: account.username, password: "offline-benchmark" }); engine.sync = async () => {};
  if (!idle) {
    const courses = await engine.courses(), key = courses.find((c) => c.active)?.courseKey ?? courses[0]?.courseKey, links = await engine.links();
    const reads = { overview: () => engine.overview(), courses: () => engine.courses(), materials: () => engine.materials(key), announcements: () => engine.announcements(), deadlines: () => engine.deadlines(), grades: () => engine.grades(), now: () => engine.now(), mail: () => engine.mail(), inbox: () => engine.inbox(), search: () => engine.search("lecture"), ...(links[0] ? { subject: () => engine.subject(links[0].subjectId) } : {}), organizerInbox: () => engine.organizer.inbox() };
    const REPEAT = 25; out.reads = {};
    for (const [name, go] of Object.entries(reads)) { await go(); take(); const s = []; for (let i = 0; i < REPEAT; i++) { const t0 = performance.now(); await go(); s.push(performance.now() - t0); } const c = take(); out.reads[name] = { ms: stats(s, "ms"), statements: c.statements / REPEAT }; }
    out.tick = [];
    for (let i = 0; i < 4; i++) { t = performance.now(); await engine.organizer.tick(); const c = take(); out.tick.push({ ms: performance.now() - t, statements: c.statements }); }
    // The sweep a change starts, three times: the later ones find nothing new.
    out.sweep = [];
    for (let i = 0; i < 3; i++) { const before = Object.values(models).reduce((a, b) => a + b, 0); t = performance.now(); const failed = await Promise.resolve(engine.organizer.sweep("event")).then((r) => r, (e) => String(e.message).slice(0, 80)); const c = take(); out.sweep.push({ ms: performance.now() - t, statements: c.statements, modelCalls: Object.values(models).reduce((a, b) => a + b, 0) - before, result: failed }); }
  } else {
    await engine.close(); engine = await Engine.open(account.owner_id, host, o); engine.sync = async () => {};
    // The first two minutes are the start; the rest is idling.
    await sleep(Math.min(120000, idle * 60000 / 4)); out.start = take(); const cpu = process.cpuUsage(), at = Date.now(), minutes = []; for (const k in models) delete models[k]; for (const k in outside) delete outside[k];
    let all = { statements: 0, databaseMs: 0, transactions: 0, by: {} };
    for (let m = 0; m < idle; m++) { await sleep(at + (m + 1) * 60000 - Date.now()); const c = take(); minutes.push(c.statements); all.statements += c.statements; all.databaseMs += c.databaseMs; all.transactions += c.transactions; for (const [k, v] of Object.entries(c.by)) { const b = (all.by[k] ||= { n: 0, ms: 0 }); b.n += v.n; b.ms += v.ms; } }
    const used = process.cpuUsage(cpu), hours = (Date.now() - at) / 3600000;
    out.idle = { minutes: idle, statementsEachMinute: minutes, perHour: { statements: all.statements / hours, transactions: all.transactions / hours, databaseMs: all.databaseMs / hours, cpuMs: (used.user + used.system) / 1000 / hours, modelCallsAsked: Object.values(models).reduce((a, b) => a + b, 0) / hours }, top: Object.entries(all.by).sort((a, b) => b[1].n - a[1].n).slice(0, 25).map(([sql, v]) => ({ sql, perHour: +(v.n / hours).toFixed(1), msPerHour: +(v.ms / hours).toFixed(1) })) };
  }
  out.memoryMB = process.memoryUsage().rss / 2 ** 20; out.modelCallsAsked = { ...models }; out.outsideRequestsRefused = { ...outside };
  t = performance.now(); await engine.close(); out.closeMs = performance.now() - t;
  await rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
  process.stdout.write("\n@@" + JSON.stringify(out) + "\n", () => process.exit(0)); await new Promise(() => {});
}
async function parent() {
  const runs = num("runs", 5), idle = num("idle", 30), idleRuns = num("idle-runs", 2), about = await meta("engine", dir), node = promisify(execFile);
  privateDir();
  const one = async (minutes) => { const { stdout } = await node(process.execPath, ["--no-warnings", "--experimental-strip-types", ...process.argv.slice(1), "--child", String(minutes)], { maxBuffer: 1e8, cwd: tmpdir() }); return JSON.parse(stdout.slice(stdout.lastIndexOf("\n@@") + 3)); };
  const results = [], hours = [], fake = [];
  for (let i = 0; i < runs; i++) { const r = await one(0); results.push(r); console.log(`run ${i + 1}: open ${r.openMs.toFixed(0)} ms, tick ${r.tick.at(-1).ms.toFixed(0)} ms / ${r.tick.at(-1).statements} statements`); }
  for (let i = 0; i < runs; i++) { const { stdout } = await node(process.execPath, ["--no-warnings", "--experimental-strip-types", join(dir, "scripts", "bench-guc-engine.ts"), "--json"], { maxBuffer: 1e7, cwd: dir }); fake.push(JSON.parse(stdout.slice(stdout.indexOf("{")))); }
  if (idle) for (let i = 0; i < idleRuns; i++) { const r = await one(idle); hours.push(r); console.log(`idle ${i + 1}: ${r.idle.perHour.statements.toFixed(0)} statements an hour`); }
  const unit = (k) => (/Ms$/.test(k) ? "ms" : /MB$/.test(k) ? "MB" : "");
  const summary = {
    open: overRuns(results.map((r) => ({ openMs: r.openMs, openStatements: r.openStatements, closeMs: r.closeMs, memoryMB: r.memoryMB })), unit),
    reads: overRuns(results.map((r) => Object.fromEntries(Object.entries(r.reads).flatMap(([k, v]) => [[k + " p50Ms", v.ms.p50], [k + " statements", v.statements]]))), unit),
    tick: overRuns(results.map((r) => ({ firstMs: r.tick[0].ms, firstStatements: r.tick[0].statements, nothingChangedMs: stats(r.tick.slice(1).map((x) => x.ms)).p50, nothingChangedStatements: stats(r.tick.slice(1).map((x) => x.statements)).p50 })), unit),
    sweep: overRuns(results.map((r) => ({ firstMs: r.sweep[0].ms, firstStatements: r.sweep[0].statements, firstModelCalls: r.sweep[0].modelCalls, nothingChangedMs: r.sweep[2].ms, nothingChangedStatements: r.sweep[2].statements, nothingChangedModelCalls: r.sweep[2].modelCalls })), unit),
    fakeGuc: overRuns(fake, unit), ...(hours.length ? { idleHour: overRuns(hours.map((h) => h.idle.perHour), unit) } : {}),
  };
  await save("engine", { ...about, options: { runs, idle, idleRuns }, summary, runs: results, idleRuns: hours, fakeGucRuns: fake });
  for (const [k, t] of Object.entries(summary)) show(k, t);
}
