// Production gets what is on main, nothing else: the deploy scripts copy the working tree, so unfinished local edits or an
// unmerged branch would go live with it. CLEM_DEPLOY_ANYWAY=1 skips this in an emergency.
import { execFileSync } from "node:child_process";
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
if (process.env.CLEM_DEPLOY_ANYWAY !== "1") {
  const edited = git("status", "--porcelain", "--", "src", "core", "public", "server", "api", "desktop", "cloudflare", "scripts", "index.html", "package.json", "package-lock.json", "vercel.json", "vite.config.ts", "tsconfig.json", ":(exclude)public/releases.json");
  if (edited) throw Error("Commit or put aside these edits before deploying:\n" + edited);
  git("fetch", "--quiet", "origin", "main");
  if (git("rev-parse", "HEAD") !== git("rev-parse", "origin/main")) throw Error("Deploys go out from main. Switch to an up-to-date main first.");
}
