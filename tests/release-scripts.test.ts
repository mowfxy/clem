// The release scripts, run for real in a made-up folder with made-up settings: tests/fixtures/release-sandbox.mjs answers
// their requests and stands in for the programs they start, so nothing is uploaded, deployed, configured or sent.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const repo = fileURLToPath(new URL("..", import.meta.url));
const folders: string[] = [];
after(() => { for (const dir of folders) rmSync(dir, { recursive: true, force: true }); });
function folder(files: Record<string, string | Buffer> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "clem-release-"));
  folders.push(dir);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

type Reply = { url: string; method?: string; status?: number; body?: string; headers?: Record<string, string>; echo?: boolean };
type Seen = { url?: string; method?: string; body?: string; spawn?: string[]; input?: string };
/** Runs one of scripts/ in `cwd`. The test's own environment is not passed on, so a developer's real settings cannot leak in. */
function run(script: string, cwd: string, { args = [], replies = [], env = {} }: { args?: string[]; replies?: Reply[]; env?: Record<string, string> } = {}) {
  const log = join(folder(), "seen.jsonl");
  writeFileSync(log, "");
  const base = Object.fromEntries(["PATH", "Path", "SystemRoot", "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE"].flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : [])));
  const done = spawnSync(process.execPath, ["--experimental-strip-types", "--import", pathToFileURL(join(repo, "tests/fixtures/release-sandbox.mjs")).href, join(repo, "scripts", script), ...args],
    { cwd, encoding: "utf8", timeout: 100_000, env: { ...base, ...env, CLEM_TEST_LOG: log, CLEM_TEST_REPLIES: JSON.stringify(replies) } });
  const seen: Seen[] = readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  return { code: done.status, out: done.stdout, err: done.stderr, seen };
}
const settings = (values: Record<string, string>) => Object.entries(values).map(([k, v]) => `${k}=${v}`).join("\n") + "\n";
const mail = { SMTP_HOST: "127.0.0.1", SMTP_PORT: "1", SMTP_USER: "hello@example.test", SMTP_PASSWORD: "made-up", SMTP_FROM: "Clem <hello@example.test>" };

test("every secret setting is sent to the host as sensitive, and no value is printed", () => {
  // Every setting name the script mentions gets a value, so a name added later is covered without touching this test.
  const names = [...new Set(readFileSync(join(repo, "scripts/sync-env.mjs"), "utf8").match(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g))];
  const values = Object.fromEntries(names.map((name) => [name, "made-up-" + name.toLowerCase()]));
  const sent = (env: Record<string, string>) => {
    const r = run("sync-env.mjs", folder({ ".env.local": settings(env) }));
    assert.equal(r.code, 0, r.err);
    for (const value of Object.values(env)) assert.ok(!r.out.includes(value) && !r.err.includes(value), "a value was printed");
    return new Map(r.seen.map((s) => { const at = s.spawn!.indexOf("add"); return [s.spawn![at + 1], s.spawn!] as const; }));
  };
  const all = sent(values);
  const { CLOUDFLARE_DATABASE_URL: _d1, SUPABASE_URL: _auth, ...older } = values;
  const kinds = new Map([...all, ...sent(older)]);
  for (const name of ["ZOHO_REFRESH_TOKEN", "SMTP_PASSWORD", "SESSION_SECRET", "ANTHROPIC_API_KEY", "GOOGLE_CLIENT_SECRET", "DATABASE_URL"]) assert.ok(kinds.has(name), name + " is sent");
  for (const [name, args] of kinds) {
    const secret = /SECRET|KEY|PASSWORD|TOKEN/.test(name) || name === "DATABASE_URL";
    if (secret) assert.ok(args.includes("--sensitive") && !args.includes("--no-sensitive"), `${name} is stored readable`);
    assert.ok(!args.some((a) => a.startsWith("made-up-")), `${name}'s value is on the command line`);
  }
  assert.ok(all.get("APP_URL")!.includes("--no-sensitive"));
});

test("the mail port reaches Supabase as text, which is the only form it accepts", () => {
  const api = "https://api.supabase.com/v1/projects/npdkvkikudvjrgnesuhc/config/auth";
  const cwd = folder({ ".env.local": settings({ ...mail, SMTP_PORT: "465", SUPABASE_ACCESS_TOKEN: "made-up" }) });
  cpSync(join(repo, "emails"), join(cwd, "emails"), { recursive: true });
  const r = run("configure-supabase.mjs", cwd, { replies: [{ url: api, method: "PATCH" }, { url: api, method: "GET", echo: true }] });
  assert.equal(r.code, 0, r.err);
  const config = JSON.parse(r.seen.find((s) => s.method === "PATCH")!.body!);
  assert.equal(config.smtp_port, "465");
  assert.equal(config.smtp_admin_email, "hello@example.test");
});

test("a desktop build without its sign-in settings stops before building anything", () => {
  const refused = /sign-in would not work in this build/;
  const started = (env: Record<string, string>) => { const cwd = folder(); const r = run("build-desktop.mjs", cwd, { env }); return { ...r, built: existsSync(join(cwd, "desktop-dist")) }; };
  for (const env of [{}, { SUPABASE_URL: "https://made-up.supabase.co" }, { SUPABASE_PUBLISHABLE_KEY: "made-up" }, { CLEM_ALLOW_NO_SIGNIN: "yes" }] as Record<string, string>[]) {
    const r = started(env);
    assert.equal(r.code, 1);
    assert.match(r.err, refused);
    assert.equal(r.built, false);
  }
  // With them (or with the switch for local experiments) it goes on; this folder has nothing to build, so it ends later.
  for (const env of [{ SUPABASE_URL: "https://made-up.supabase.co", SUPABASE_PUBLISHABLE_KEY: "made-up" }, { CLEM_ALLOW_NO_SIGNIN: "1" }] as Record<string, string>[]) {
    const r = started(env);
    assert.doesNotMatch(r.err, refused);
    assert.equal(r.built, true);
  }
});

test("the size check reads the build's own list: each chunk once, by how it is loaded, and old files are not counted", () => {
  const noise = (bytes: number) => randomBytes(bytes); // does not compress, so its size is known
  const chunk = (file: string, more = {}) => ({ file, src: file, ...more });
  const build = (sizes: Record<string, number>, manifest: object) =>
    folder({ "dist/.vite/manifest.json": JSON.stringify(manifest), ...Object.fromEntries(Object.entries(sizes).map(([f, n]) => ["dist/" + f, noise(n)])) });
  const manifest = {
    "index.html": chunk("assets/entry.js", { isEntry: true, imports: ["_shared", "_other"], dynamicImports: ["App.tsx"] }),
    _shared: chunk("assets/shared.js"),
    _other: chunk("assets/other.js", { imports: ["_shared"] }),
    "App.tsx": chunk("assets/app.js", { isDynamicEntry: true, imports: ["_shared"] }),
    "style.css": chunk("assets/style.css"),
  };
  const small = { "assets/entry.js": 10_000, "assets/shared.js": 20_000, "assets/other.js": 5_000, "assets/app.js": 40_000, "assets/style.css": 900_000, "assets/entry-from-an-older-build.js": 2_500_000 };
  const ok = run("check-performance-budget.mjs", build(small, manifest), { args: ["--json"] });
  assert.equal(ok.code, 0, ok.err);
  const report = JSON.parse(ok.out);
  assert.deepEqual(report.initial.chunks.map((c: any) => c.file).sort(), ["assets/entry.js", "assets/other.js", "assets/shared.js"]);
  assert.deepEqual(report.lazy.chunks.map((c: any) => c.file), ["assets/app.js"]);
  assert.ok(report.initial.gzip > 35_000 && report.initial.gzip < 35_300, String(report.initial.gzip));
  assert.equal(report.total.gzip, report.initial.gzip + report.lazy.gzip);

  const failing = (sizes: Record<string, number>, said: RegExp) => { const r = run("check-performance-budget.mjs", build({ ...small, ...sizes }, manifest)); assert.equal(r.code, 1); assert.match(r.err, said); };
  failing({ "assets/shared.js": report.initial.budget }, /Initial JavaScript exceeds/);
  failing({ "assets/app.js": report.lazy.budgetLargest + 1000 }, /Lazy chunk assets\/app\.js .*exceeds/);
  const many = Object.fromEntries(Array.from({ length: 4 }, (_, i) => [`L${i}`, chunk(`assets/lazy${i}.js`, { isDynamicEntry: true })]));
  const total = run("check-performance-budget.mjs", build({ ...small, ...Object.fromEntries(Object.values(many).map((c) => [c.file, report.total.budget / 4])) }, { ...manifest, ...many }));
  assert.equal(total.code, 1);
  assert.match(total.err, /All JavaScript together exceeds/);
  const none = run("check-performance-budget.mjs", folder());
  assert.equal(none.code, 1);
});

const VERSION = "9.9.9", INSTALLER = `Clem-Setup-${VERSION}.exe`;
const releases = "https://github.com/mowfxy/clem-releases/releases";
test("the site is pointed at an installer only once that very build is live and is the one GitHub marks as latest", () => {
  const exe = Buffer.from("a made-up installer"), feed = `version: ${VERSION}\npath: ${INSTALLER}\n`, before = "https://example.test/Clem-Setup-9.9.8.exe";
  const asset = `${releases}/download/v${VERSION}/${INSTALLER}`;
  const live: Record<string, Reply> = {
    exe: { url: asset, method: "HEAD", headers: { "content-length": String(exe.length) } },
    feed: { url: `${releases}/download/v${VERSION}/latest.yml`, body: feed },
    latest: { url: `${releases}/latest/download/latest.yml`, body: feed },
  };
  const publish = (replies: Record<string, Reply>) => {
    const cwd = folder({
      "package.json": JSON.stringify({ version: VERSION }), ["release/" + INSTALLER]: exe, "release/latest.yml": feed,
      "vercel.json": JSON.stringify({ redirects: [{ source: "/download/windows", destination: before }] }, null, 2), "public/desktop-release.json": '{"version":"9.9.8"}\n',
    });
    const r = run("publish-installer.mjs", cwd, { args: ["--site"], replies: Object.values(replies) });
    return { ...r, to: JSON.parse(readFileSync(join(cwd, "vercel.json"), "utf8")).redirects[0].destination, version: JSON.parse(readFileSync(join(cwd, "public/desktop-release.json"), "utf8")).version };
  };
  const stops: [string, Record<string, Reply>][] = [
    ["the installer answers 404", { ...live, exe: { ...live.exe, status: 404 } }],
    ["GitHub cannot be reached", {}],
    ["another file is uploaded", { ...live, exe: { ...live.exe, headers: { "content-length": "3" } } }],
    ["latest.yml is missing", { ...live, feed: { ...live.feed, status: 404 } }],
    ["latest.yml names another version", { ...live, feed: { ...live.feed, body: feed.replace(VERSION, "9.9.8") } }],
    ["an older release is the latest", { ...live, latest: { ...live.latest, body: feed.replaceAll(VERSION, "9.9.8") } }],
  ];
  for (const [why, replies] of stops) {
    const r = publish(replies);
    assert.equal(r.code, 1, why);
    assert.match(r.err, /nothing was changed/, why);
    assert.deepEqual([r.to, r.version], [before, "9.9.8"], why);
  }
  const good = publish(live);
  assert.equal(good.code, 0, good.err);
  assert.deepEqual([good.to, good.version], [asset, VERSION]);
});

test("a version is announced only when the site's own download link reaches its installer; otherwise nobody is even looked up", () => {
  const page = "https://clem.m4labs.xyz/download/windows", target = `${releases}/download/v${VERSION}/${INSTALLER}`;
  const hop = (location: string): Reply => ({ url: page, method: "HEAD", status: 307, headers: { location } });
  const accounts: Reply[] = [
    { url: "https://api.supabase.com/v1/projects/made-up/database/query", method: "POST", body: JSON.stringify([{ id: "u1", email: "ava@example.test" }]) },
    { url: "https://d1.example.test", method: "POST", body: JSON.stringify({ results: [{ results: [] }] }) },
  ];
  const cwd = folder({
    ".env.local": settings({ ...mail, SUPABASE_URL: "https://made-up.supabase.co", SUPABASE_ACCESS_TOKEN: "made-up", SESSION_SECRET: "made-up", CLOUDFLARE_DATABASE_URL: "https://d1.example.test", CLOUDFLARE_DATABASE_SECRET: "made-up" }),
    "public/desktop-release.json": JSON.stringify({ version: VERSION }),
  });
  const announce = (replies: Reply[], ...more: string[]) => run("announce-release.mjs", cwd, { args: ["--notes", "Something changed", "--gap", "0", ...more], replies: [...replies, ...accounts] });
  const stops: [string, Reply[]][] = [
    ["the site offers another version", [hop(target.replaceAll(VERSION, "9.9.8")), { url: target.replaceAll(VERSION, "9.9.8"), method: "HEAD" }]],
    ["the site has no redirect", [{ url: page, method: "HEAD", status: 404 }]],
    ["the installer answers 404", [hop(target), { url: target, method: "HEAD", status: 404 }]],
    ["the site cannot be reached", []],
  ];
  for (const [why, replies] of stops) {
    const r = announce(replies, "--send");
    assert.equal(r.code, 1, why);
    assert.match(r.err, /Nothing was sent/, why);
    assert.ok(r.seen.every((s) => s.method === "HEAD"), why + ": accounts were read");
  }
  const dry = announce([hop(target), { url: target, method: "HEAD" }]);
  assert.equal(dry.code, 0, dry.err);
  assert.match(dry.out, /1 accounts, 0 opted out, 0 already sent, 1 to send/);
  assert.ok(existsSync(join(cwd, ".deploy/update-email-preview.html")));
});

const CODE = [".ts", ".tsx", ".mts", ".mjs", ".js"];
/** Every relative import (types too: the deployed build runs tsc) of the files under `dir` that leads to no file. */
function unresolved(root: string, starts: string[]) {
  const missing: string[] = [], seen = new Set<string>();
  const queue = starts.flatMap((start) => {
    const at = join(root, start);
    return statSync(at).isDirectory() ? (readdirSync(at, { recursive: true }) as string[]).filter((f) => CODE.includes(extname(f))).map((f) => join(at, f)) : [at];
  });
  for (let file = queue.pop(); file; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    const { importedFiles, referencedFiles } = ts.preProcessFile(readFileSync(file, "utf8"), true, true);
    for (const fileName of [...importedFiles.map((i) => i.fileName).filter((n) => n.startsWith(".")), ...referencedFiles.map((r) => r.fileName)]) {
      const path = resolve(dirname(file), fileName.replace(/\?.*$/, ""));
      const hit = [path, ...CODE.map((e) => path + e), path + ".d.ts", ...CODE.map((e) => join(path, "index" + e))].find((p) => existsSync(p) && statSync(p).isFile());
      if (!hit) missing.push(`${file.slice(root.length + 1).replaceAll("\\", "/")} → ${fileName}`);
      else if (CODE.includes(extname(hit))) queue.push(hit);
    }
  }
  return missing.sort();
}
/** The tree `npm run deploy` uploads, prepared twice from a copy of this checkout with a file deleted in between. */
function prepared() {
  const cwd = folder({ ".vercel/project.json": "{}" });
  for (const name of ["core", "src", "server", "desktop", "scripts", "vendor", "cloudflare"]) cpSync(join(repo, name), join(cwd, name), { recursive: true });
  for (const name of ["package.json", "package-lock.json", "index.html", "tsconfig.json", "vite.config.ts", "vercel.json"]) cpSync(join(repo, name), join(cwd, name));
  mkdirSync(join(cwd, "public"));
  if (existsSync(join(repo, "node_modules"))) symlinkSync(join(repo, "node_modules"), join(cwd, "node_modules"), "junction");
  writeFileSync(join(cwd, "src/gone-later.ts"), "export {};\n");
  const first = run("prepare-deploy.mjs", cwd);
  assert.equal(first.code, 0, first.err);
  assert.ok(existsSync(join(cwd, ".deploy/site/src/gone-later.ts")));
  rmSync(join(cwd, "src/gone-later.ts"));
  const second = run("prepare-deploy.mjs", cwd);
  assert.equal(second.code, 0, second.err);
  return join(cwd, ".deploy/site");
}
let tree = "";
test("the prepared website tree holds no file deleted since the last deploy, and no settings file", () => {
  tree = prepared();
  assert.ok(existsSync(join(tree, "src/main.tsx")) && existsSync(join(tree, "api/index.js")));
  assert.equal(existsSync(join(tree, "src/gone-later.ts")), false);
  assert.deepEqual((readdirSync(tree, { recursive: true }) as string[]).filter((f) => /(^|[\\/])\.env/.test(f)), []);
});
test("the prepared website tree holds every file its build imports", () => {
  assert.deepEqual(unresolved(tree, ["src", "core", "vite.config.ts"]), []);
});
