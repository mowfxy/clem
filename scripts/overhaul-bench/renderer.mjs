// Benchmark 2: the window's own work. React commits and component renders, long tasks and where the main thread's time
// goes, idle and in scripted use. Uses Chromium's debugger and a counting hook, so its CPU numbers are not comparable
// with benchmark 1's: compare counts and times only with another run of this file.
//   node renderer.mjs --tree <checkout> --out <folder> [--runs 5] [--idle 60]
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { startAccount } from "./lib/account-service.mjs";
import { HOME, TYPED, launch, newProfile, requireBuild, steps } from "./lib/app.mjs";
import { HERE, meta, num, opt, overRuns, save, show, sleep, tree } from "./lib/util.mjs";

const dir = tree(), runs = num("runs", 5), idle = num("idle", 60), built = requireBuild(dir), provider = opt("provider", "antigravity");
const about = await meta("renderer", dir), hook = readFileSync(join(HERE, "lib", "render-hook.js"), "utf8");
const KEEP = { ScriptDuration: "scriptMs", LayoutDuration: "layoutMs", RecalcStyleDuration: "styleMs", TaskDuration: "taskMs", LayoutCount: "layouts", RecalcStyleCount: "styleRecalcs" };
const read = async (app) => Object.fromEntries((await app.order("cdp", { method: "Performance.getMetrics" })).metrics.filter((m) => KEEP[m.name] || m.name === "Nodes" || m.name === "JSHeapUsedSize").map((m) => [m.name, m.value]));
async function phase(app, act) {
  await app.js("window.__bench.take()"); const a = await read(app), t = Date.now(); await act(); await app.undisturbed("a phase");
  const seconds = (Date.now() - t) / 1000, b = await read(app), h = await app.js("window.__bench.take()"), o = { seconds, commits: h.commits, renders: h.renders, commitsPerSecond: h.commits / seconds, rendersPerSecond: h.renders / seconds, longTasks: h.long.length, longTaskMs: h.long.reduce((x, y) => x + y, 0), longestTaskMs: Math.max(0, ...h.long), domNodes: b.Nodes, heapMB: b.JSHeapUsedSize / 2 ** 20 };
  for (const [k, name] of Object.entries(KEEP)) o[name] = (b[k] - a[k]) * (/Ms$/.test(name) ? 1000 : 1);
  if (h.events.length) { const e = h.events.sort((x, y) => x - y); o.slowKeyEvents = e.length; o.slowKeyP95Ms = e[Math.floor((e.length - 1) * 0.95)]; }
  return o;
}
const unitOf = (k) => (/Ms$/.test(k) ? "ms" : k === "heapMB" ? "MB" : k === "seconds" ? "s" : /PerSecond/.test(k) ? "/s" : "");
const results = [];
for (let run = 1; run <= runs; run++) {
  const account = await startAccount(dir), profile = await newProfile({ provider }); let app;
  try {
    app = await launch(dir, profile); await app.until(HOME, 60000); await app.order("window", { to: "show" }); await sleep(6000);
    await app.order("inject", { code: hook }); await app.order("reload"); await sleep(1500); await app.until(HOME + "&&window.__bench?.commits>0", 60000); await sleep(12000);
    const r = {};
    r.idleHome = await phase(app, () => sleep(idle * 1000));
    await steps.unfold(app); await sleep(1000);
    r.openChats = await phase(app, async () => { for (const n of [1, 2, 3, 4, 5]) { await steps.chat(app, "Bench chat " + n); await sleep(700); } });
    r.openMain = await phase(app, async () => { await steps.mainThread(app); await sleep(1500); }); await sleep(3000);
    r.idleMain = await phase(app, () => sleep(idle * 1000));
    r.scrollMain = await phase(app, async () => { await steps.scroll(app, -240, 150); await sleep(300); });
    await steps.chat(app, "Bench chat 1"); await sleep(5000); await steps.focusBox(app); await sleep(500);
    r.type = await phase(app, () => steps.type(app, "BENCH-ASK-1 " + TYPED, 60));
    r.stream = await phase(app, async () => { await steps.type(app, "\n", 0); await steps.answered(app, "BENCH-END-1"); await sleep(1000); });
    results.push(r); console.log(`run ${run}: ` + Object.entries(r).map(([k, v]) => `${k} ${v.commits}c/${v.renders}r/${v.longTasks}L`).join("  "));
  } catch (e) { console.error(app?.output().slice(-3000)); throw e; }
  finally { await app?.quit().catch(() => {}); await account.stop(); await sleep(500); await profile.remove(); }
}
const summary = Object.fromEntries(Object.keys(results[0]).map((p) => [p, overRuns(results.map((r) => r[p]), unitOf)]));
await save("renderer", { ...about, build: built, options: { runs, idle, provider }, summary, runs: results });
for (const [p, t] of Object.entries(summary)) show(p, Object.fromEntries(Object.entries(t).filter(([k]) => /^(commits|renders|longTasks|longTaskMs|scriptMs|styleRecalcs)$/.test(k))));
process.exit(0);
