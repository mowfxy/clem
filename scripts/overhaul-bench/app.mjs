// Benchmark 1: what the desktop app costs. The tree's built app in a throwaway profile with a made-up workspace, signed
// in to stand-ins on this PC. Per process: CPU, memory and context switches, idle in four states and in scripted use;
// startup time; and what the app asks of its main process and of the network in an idle minute.
//   node app.mjs --tree <checkout> --out <folder> [--runs 3] [--minutes 5] [--settle 90] [--states home,main,minimised,hidden|none] [--no-use]
import { startAccount } from "./lib/account-service.mjs";
import { HOME, TYPED, launch, newProfile, requireBuild, steps } from "./lib/app.mjs";
import { between, openSampler } from "./lib/sampler.mjs";
import { flag, meta, num, opt, overRuns, save, show, sleep, stats, tree } from "./lib/util.mjs";

const dir = tree(), runs = num("runs", 3), minutes = num("minutes", 5), settle = num("settle", 90), provider = opt("provider", "antigravity");
const states = opt("states", "home,main,minimised,hidden").split(",").filter((x) => x && x !== "none"), built = requireBuild(dir);
const about = await meta("app", dir), sampler = await openSampler();
const UNIT = { cpuPercent: "% of 1 cpu", megacyclesPerSecond: "Mcycles/s", contextSwitchesPerSecond: "/s", workingSetMB: "MB", privateWorkingSetMB: "MB", commitMB: "MB", processes: "", threads: "", handles: "", peakCpuPercent: "% of 1 cpu", restOfMachinePercent: "% of PC" };
const unitOf = (k) => UNIT[k.split(".").pop()] ?? (/perMinute/.test(k) ? "/min" : "ms");
const flat = (b) => ({ ...Object.fromEntries(Object.entries(b.kinds).flatMap(([kind, v]) => Object.entries(v).map(([k, n]) => [kind + "." + k, n]))), restOfMachinePercent: b.restOfMachinePercent });
const perMinute = (counts, minutes) => Object.fromEntries(Object.entries(counts).map(([g, c]) => [g, Object.fromEntries(Object.entries(c).sort((a, b) => b[1] - a[1]).map(([k, n]) => [k, +(n / minutes).toFixed(3)]))]));
const sum = (o = {}) => Object.values(o).reduce((a, b) => a + b, 0);

/** Snapshots every `every` ms while `during` runs (or for its length in ms): the whole stretch, and the busiest slice. */
async function measure(app, during, every) {
  await app.order("take");
  const shots = [await sampler.snap(app.pid)], end = typeof during === "number" ? Date.now() + during : Infinity;
  let over = false, failed; const work = typeof during === "number" ? null : during().catch((e) => { failed = e; }).finally(() => { over = true; });
  while (!over && Date.now() < end) { await Promise.race([sleep(Math.min(every, Math.max(1, end - Date.now()))), work].filter(Boolean)); shots.push(await sampler.snap(app.pid)); }
  if (failed) throw failed;
  await app.undisturbed("a measurement"); const kindOf = await app.kinds(), counts = await app.order("take"), all = between(shots[0], shots.at(-1), kindOf), out = flat(all);
  for (let i = 1; i < shots.length; i++) { const s = between(shots[i - 1], shots[i], kindOf); if (s.seconds < every / 2000) continue; for (const [kind, v] of Object.entries(s.kinds)) out[kind + ".peakCpuPercent"] = Math.max(out[kind + ".peakCpuPercent"] || 0, v.cpuPercent); }
  const mins = all.seconds / 60;
  for (const g of ["ipc", "page", "network", "sends", "programs", "blocked"]) out["perMinute." + g] = sum(counts[g]) / mins;
  return { seconds: all.seconds, sampledEveryMs: every, ended: all.ended, numbers: out, perMinute: perMinute(counts, mins) };
}

const results = [], startup = [];
for (let run = 1; run <= runs; run++) {
  const account = await startAccount(dir), profile = await newProfile({ provider }); let app;
  try {
    // Two starts: a profile's first (caches empty, the engine's database made), then as on any later day.
    app = await launch(dir, profile);
    const first = (await app.until(HOME, 60000)) - app.spawnedAt; await sleep(8000);
    await app.quit(); await sleep(1500);
    app = await launch(dir, profile);
    const again = (await app.until(HOME, 60000)) - app.spawnedAt; startup.push({ firstStart: first, laterStart: again });
    console.log(`run ${run}: window usable after ${first} ms (new profile), ${again} ms (later start)`);
    await sleep(settle * 1000);
    const r = { run, states: {}, use: {} };
    for (const state of states) {
      if (state === "main") { await app.order("window", { to: "show" }); await steps.mainThread(app); }
      else if (state === "minimised") await app.order("window", { to: "minimize" });
      else if (state === "hidden") { await app.order("window", { to: "show" }); await app.order("window", { to: "hide" }); }
      else await app.order("window", { to: "show" });
      await sleep(Math.min(10, settle) * 1000);
      const was = await app.order("state"); r.states[state] = await measure(app, minutes * 60000, 10000);
      r.states[state].window = { before: was, after: await app.order("state") };
      const n = r.states[state].numbers; console.log(`  ${state}: ${n["total.cpuPercent"].toFixed(2)} % of one cpu, ${n["total.privateWorkingSetMB"].toFixed(0)} MB, ${n["perMinute.ipc"].toFixed(1)} IPC/min, ${n["perMinute.network"].toFixed(1)} requests/min`);
    }
    if (!flag("no-use")) {
      await app.order("window", { to: "show" }); await steps.unfold(app); await sleep(2000);
      const box = "BENCH-ASK-1 " + TYPED;
      const script = {
        openChats: async () => { for (const n of [1, 2, 3, 4, 5]) { await steps.chat(app, "Bench chat " + n); await sleep(700); } await steps.mainThread(app); await sleep(700); },
        scroll: async () => { await steps.scroll(app, -240, 150); await steps.scroll(app, 240, 150); },
        type: async () => { await steps.focusBox(app); await steps.type(app, box, 60); },
        stream: async () => { await steps.type(app, "\n", 0); await steps.answered(app, "BENCH-END-1"); await sleep(1000); },
      };
      for (const [name, act] of Object.entries(script)) {
        if (name === "type") { await steps.chat(app, "Bench chat 3"); await sleep(4000); }
        r.use[name] = await measure(app, act, 250); await sleep(1500);
        console.log(`  ${name}: ${r.use[name].numbers["total.cpuPercent"].toFixed(1)} % of one cpu, main ${r.use[name].numbers["main.cpuPercent"].toFixed(1)}, renderer ${r.use[name].numbers["renderer.cpuPercent"].toFixed(1)}`);
      }
      r.afterUse = await measure(app, 10000, 5000);
    }
    r.versions = await app.order("versions"); r.quit = await app.quit(); app = null;
    r.outside = account.outside.map((x) => x.route); results.push(r);
  } catch (e) { console.error(app?.output().slice(-3000)); throw e; }
  finally { if (app) await app.quit().catch(() => {}); await account.stop(); await sleep(500); await profile.remove(); }
}
sampler.close();
const table = (pick) => overRuns(results.map(pick).filter(Boolean).map((m) => m.numbers), unitOf);
const summary = { startup: overRuns(startup, () => "ms"), quit: stats(results.map((r) => r.quit.ms), "ms"), states: Object.fromEntries(states.map((s) => [s, table((r) => r.states[s])])), use: Object.fromEntries(Object.keys(results[0].use).map((s) => [s, table((r) => r.use[s])])) };
await save("app", { ...about, build: built, options: { runs, minutes, settle, provider, states }, summary, runs: results });
const short = (t) => Object.fromEntries(Object.entries(t).filter(([k]) => /^(total|main|renderer|gpu)\.(cpuPercent|privateWorkingSetMB|contextSwitchesPerSecond)$|perMinute\.(ipc|network)|total\.peak/.test(k)));
show("startup", summary.startup); for (const g of ["states", "use"]) for (const [s, t] of Object.entries(summary[g])) show(s, short(t));
process.exit(0);
