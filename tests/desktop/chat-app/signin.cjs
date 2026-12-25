// Stands in for the PowerShell that opens a CLI's sign-in console: the CLI in it hands Clem the sign-in address, and the
// console (a process that only waits) stays open until Clem closes it.
const { spawn } = require("node:child_process"), fs = require("node:fs"), { dirname, join } = require("node:path");
if (process.env.BROWSER) fs.writeFileSync(join(dirname(process.env.BROWSER), "url.txt"), '"https://claude.ai/oauth/authorize?client=test"');
const open = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30_000)"], { detached: true, stdio: "ignore", windowsHide: true });
open.unref(); process.stdout.write(String(open.pid));
