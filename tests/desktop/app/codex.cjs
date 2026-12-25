// A made-up Codex that is not signed in: every request of its app-server is answered with nothing.
let kept = "";
process.stdin.on("data", (part) => { kept += part; for (let i; (i = kept.indexOf("\n")) >= 0; kept = kept.slice(i + 1)) { const m = JSON.parse(kept.slice(0, i) || "{}"); if (m.id !== undefined) process.stdout.write(JSON.stringify({ id: m.id, result: { data: [] } }) + "\n"); } });
process.stdin.on("end", () => process.exit(0));
if (process.argv[2] !== "app-server") process.exit(1);
