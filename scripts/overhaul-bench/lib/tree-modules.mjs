// Loaded with --import into a tree's own build scripts, which copy files from "node_modules/..." beside them. A git
// worktree has no node_modules, so such a path that isn't there is read from the nearest one above. Nothing is linked
// or installed in the tree.
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { dirname, join, parse, resolve } from "node:path";
function real(path) {
  if (typeof path !== "string") return path;
  const m = /^(?:\.[\\/])?node_modules[\\/](.+)$/.exec(path);
  if (!m || fsExists(path)) return path;
  for (let d = process.cwd(); ; d = dirname(d)) {
    const p = join(d, "node_modules", m[1]);
    if (fsExists(p)) return p;
    if (d === parse(d).root) return resolve(path);
  }
}
const fsExists = fs.existsSync;
for (const [host, names] of [[fs, ["readFileSync", "copyFileSync", "cpSync", "existsSync", "statSync"]], [fs.promises, ["readFile", "copyFile", "cp", "stat"]]])
  for (const name of names) { const was = host[name]; host[name] = (path, ...rest) => was.call(host, real(path), ...rest); }
syncBuiltinESMExports();
