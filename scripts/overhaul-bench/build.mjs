// Builds a tree's desktop app for the benchmarks, inside that tree (dist, desktop-dist: git-ignored), with its own build
// scripts. Sign-in and the account service point at 127.0.0.1, so a benchmark build can never reach the real ones.
//   node scripts/overhaul-bench/build.mjs --tree <path> --out <folder>
import { spawnSync } from "node:child_process";
import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { AUTH_PORT, SERVICE_PORT } from "./lib/ports.mjs";
import { HERE, meta, packageDir, save, tree } from "./lib/util.mjs";

const dir = tree(), about = await meta("build", dir), ms = {};
const hook = pathToFileURL(join(HERE, "lib", "tree-modules.mjs")).href;
const env = { ...process.env, SUPABASE_URL: `http://127.0.0.1:${AUTH_PORT}`, SUPABASE_PUBLISHABLE_KEY: "overhaul-bench", CLEM_ACCOUNT_SERVICE: `http://127.0.0.1:${SERVICE_PORT}` };
const step = (name, ...args) => {
  const t = performance.now(), r = spawnSync(process.execPath, ["--import", hook, ...args], { cwd: dir, env, stdio: "inherit" });
  ms[name] = Math.round(performance.now() - t);
  if (r.status !== 0) throw Error(name + " failed");
};
step("kinetra", "scripts/build-kinetra.mjs");
step("vite", join(packageDir("vite", dir), "bin", "vite.js"), "build");
step("desktop", "scripts/build-desktop.mjs");
const main = await readFile(join(dir, "desktop-dist", "main.cjs"), "utf8");
if (!main.includes(`http://127.0.0.1:${SERVICE_PORT}`)) throw Error("The build did not take the benchmark's account service address.");
await writeFile(join(dir, "desktop-dist", "overhaul-bench.json"), JSON.stringify({ commit: about.tree.commit, dirty: about.tree.dirty, at: about.at }));
await save("build", { ...about, note: "One build; the times are for the record, not a result.", ms, mainBytes: (await stat(join(dir, "desktop-dist", "main.cjs"))).size });
