// Benchmark 4: the account worker (cloudflare/account-worker.js) on this PC, in the same runtime with a local D1 filled
// with made-up people. Per route: D1 rows read and written, statements and CPU; then what one idle laptop and one VPS
// worker ask of it in an hour. The CPU is the whole local runtime's, its stand-in for D1 included, so it only compares
// one run of this file with another: it is not what Cloudflare bills. Never the real service: no wrangler, no --remote, no sign-in.
//   node account.mjs --tree <checkout> --out <folder> [--runs 3] [--calls 200] [--people 300] [--minutes 15] [--hours laptop,vps|none]
import { startAccount, USER } from "./lib/account-service.mjs";
import { HOME, launch, newProfile, requireBuild } from "./lib/app.mjs";
import { openSampler } from "./lib/sampler.mjs";
import { meta, num, opt, overRuns, save, show, sleep, stats, tree } from "./lib/util.mjs";
import { startVps } from "./lib/vps.mjs";

const dir = tree(), runs = num("runs", 3), calls = num("calls", 200), people = num("people", 300), minutes = num("minutes", 15), about = await meta("account", dir), sampler = await openSampler();
/** Every table that holds something of the made-up person gets as many rows for each of `people` others, so a query
 *  without an index shows itself in the rows it reads. Unique columns are kept unique. */
async function crowd(account) {
  const db = await account.mf.getD1Database("DB"), all = async (q, ...a) => (await db.prepare(q).bind(...a).all()).results, seeded = {};
  for (const { name } of await all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite%' AND name NOT LIKE 'd1\\_%' ESCAPE '\\'")) {
    const cols = await all(`SELECT name,type,pk FROM pragma_table_info('${name}')`), owner = cols.find((c) => /^(user_id|owner_id|owner)$/.test(c.name)); if (!owner) continue;
    const rows = await all(`SELECT * FROM "${name}" WHERE "${owner.name}" LIKE ?`, "%" + USER.id); if (!rows.length) continue;
    const unique = new Set(cols.filter((c) => c.pk).map((c) => c.name)); for (const i of await all(`SELECT name FROM pragma_index_list('${name}') WHERE "unique"=1`)) for (const c of await all(`SELECT name FROM pragma_index_info('${i.name}')`)) unique.add(c.name);
    const q = db.prepare(`INSERT OR IGNORE INTO "${name}" (${cols.map((c) => `"${c.name}"`).join(",")}) VALUES (${cols.map(() => "?").join(",")})`), batch = [];
    for (let n = 1; n <= people; n++) { const id = USER.id.slice(0, -6) + String(n).padStart(6, "0"); for (const row of rows) batch.push(q.bind(...cols.map((c) => { const v = row[c.name]; if (typeof v === "string" && v.includes(USER.id)) return v.replaceAll(USER.id, id); if (!unique.has(c.name) || v == null) return v; return typeof v === "number" ? v + 100000 + n : v + "-" + n; }))); }
    for (let i = 0; i < batch.length; i += 100) await db.batch(batch.slice(i, i + 100)); seeded[name] = batch.length;
  }
  return seeded;
}
const grouped = (log) => { const m = {}; for (const e of log) { const g = (m[(e.by ? e.by + " " : "") + e.route] ||= { requests: 0, statements: 0, rowsRead: 0, rowsWritten: 0, unknown: 0 }); g.requests++; g.statements += e.queries; g.rowsRead += e.rowsRead; g.rowsWritten += e.rowsWritten; g.unknown += e.unknown || 0; } return m; };
const total = (m) => Object.values(m).reduce((a, g) => ({ requests: a.requests + g.requests, statements: a.statements + g.statements, rowsRead: a.rowsRead + g.rowsRead, rowsWritten: a.rowsWritten + g.rowsWritten }), { requests: 0, statements: 0, rowsRead: 0, rowsWritten: 0 });
const runtime = async () => { const s = await sampler.snap(process.pid), p = s.p.filter((x) => x.name === "workerd.exe"); return { cpuMs: p.reduce((a, x) => a + x.cpuMs, 0), cycles: p.reduce((a, x) => a + x.cycles, 0) }; };

const routeRuns = [], seeded = [];
for (let run = 1; run <= runs; run++) {
  const account = await startAccount(dir, { telegram: true });
  try {
    const relay = (await account.call("/engine/token", {})).body.token, engine = "Engine " + relay;
    const routes = { "GET /entitlement": ["/entitlement"], "GET /profile": ["/profile"], "GET /providers": ["/providers"], "GET /announcements": ["/announcements"], "GET /support/cases": ["/support/cases"], "GET /telegram": ["/telegram"], "GET /telegram/drops": ["/telegram/drops"], "GET /sync/notes": ["/sync/notes"], "GET /sync/skills": ["/sync/skills"], "GET /sync/memory": ["/sync/memory"], "GET /telegram/inbox (engine, no wait)": ["/telegram/inbox?wait=0", undefined, engine], "POST /telegram/typing (engine)": ["/telegram/typing", { hold: [] }, engine] };
    for (const a of Object.values(routes)) await account.call(...a);
    seeded.push(await crowd(account)); await account.log();
    const bare = async () => { const a = await runtime(); for (let i = 0; i < calls; i++) await fetch(account.base + "/__bench/noop").then((r) => r.text()); const b = await runtime(); return { cpuMs: (b.cpuMs - a.cpuMs) / calls, cycles: (b.cycles - a.cycles) / calls }; };
    await bare(); const base = await bare(), out = {};
    for (const [name, a] of Object.entries(routes)) {
      for (let i = 0; i < 20; i++) await account.call(...a); await account.log();
      const before = await runtime(), ms = []; let status;
      for (let i = 0; i < calls; i++) { const t = performance.now(); status = (await account.call(...a)).status; ms.push(performance.now() - t); }
      const after = await runtime(), g = total(grouped(await account.log()));
      out[name] = { status, statements: g.statements / calls, rowsRead: g.rowsRead / calls, rowsWritten: g.rowsWritten / calls, localRuntimeCpuMs: (after.cpuMs - before.cpuMs) / calls - base.cpuMs, localRuntimeMegacycles: ((after.cycles - before.cycles) / calls - base.cycles) / 1e6, answerP50Ms: stats(ms).p50 };
    }
    routeRuns.push(out); console.log(`run ${run}: ${Object.keys(out).length} routes, an empty request costs ${base.cpuMs.toFixed(3)} ms of cpu`);
  } finally { await account.stop(); }
}
/** What `who` asks while it idles. A stretch, scaled to an hour: Clem's own timers here run at least every ten minutes. */
async function hour(who, settle) {
  const account = await startAccount(dir, { telegram: true }); let stop = async () => {};
  try {
    if (who === "laptop") { requireBuild(dir); const profile = await newProfile(), app = await launch(dir, profile); stop = async () => { await app.quit().catch(() => {}); await sleep(500); await profile.remove(); }; await app.until(HOME, 60000); }
    else { const vps = await startVps(dir, account); stop = vps.stop; }
    await crowd(account); await sleep(settle); await account.log(); const auth0 = account.authLog.length, t = Date.now(), log = [];
    while (Date.now() - t < minutes * 60000) { await sleep(Math.min(30000, minutes * 60000 - (Date.now() - t))); log.push(...await account.log()); }
    const hours = (Date.now() - t) / 3600000, by = grouped(log), scale = (g) => Object.fromEntries(Object.entries(g).map(([k, v]) => [k, +(v / hours).toFixed(2)]));
    return { minutes, measured: by, perHour: { ...scale(total(by)), supabaseRequests: +((account.authLog.length - auth0) / hours).toFixed(2) }, byRoutePerHour: Object.fromEntries(Object.entries(by).map(([k, g]) => [k, scale(g)])) };
  } finally { await stop(); await account.stop(); }
}
const hours = {};
for (const who of opt("hours", "laptop,vps").split(",").filter((x) => x !== "none")) { hours[who] = await hour(who, 60000); console.log(`${who}: ` + JSON.stringify(hours[who].perHour)); }
sampler.close();
const unit = (k) => ({ localRuntimeCpuMs: "ms", localRuntimeMegacycles: "Mcycles", answerP50Ms: "ms" })[k] || "";
const summary = Object.fromEntries(Object.keys(routeRuns[0] || {}).map((r) => [r, overRuns(routeRuns.map((x) => x[r]), unit)]));
await save("account", { ...about, options: { runs, calls, people, minutes }, seeded: seeded[0], summary, idleHour: hours, runs: routeRuns });
for (const [r, t] of Object.entries(summary)) show(r, t);
process.exit(0);
