// The tree's account worker on this PC: local workerd and a local, throwaway D1 (miniflare, from the wrangler version the
// project pins), a stand-in for Supabase's auth API, and a stand-in for Telegram's. Nothing here can reach the real
// service: every outgoing request the worker makes is answered in this file.
import { build } from "esbuild";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { AUTH_PORT, SERVICE_PORT } from "./ports.mjs";
import { HERE, sleep } from "./util.mjs";

const WRANGLER = "4.173.0";
/** Miniflare as the pinned wrangler brings it, from npx's cache (put there by any `npx wrangler@4.173.0`); never downloaded. */
export function miniflarePath() {
  const cache = join(process.env.npm_config_cache || join(process.env.LOCALAPPDATA || join(os.homedir(), ".npm"), "npm-cache"), "_npx");
  for (const d of existsSync(cache) ? readdirSync(cache) : []) {
    const at = join(cache, d, "node_modules"), w = join(at, "wrangler", "package.json");
    if (existsSync(w) && JSON.parse(readFileSync(w, "utf8")).version === WRANGLER && existsSync(join(at, "miniflare", "package.json"))) return { dir: join(at, "miniflare"), version: JSON.parse(readFileSync(join(at, "miniflare", "package.json"), "utf8")).version };
  }
  throw Error(`wrangler ${WRANGLER} is not in npx's cache. Run once: npx --yes wrangler@${WRANGLER} --version`);
}
export const jsonc = (text) => JSON.parse(text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, s) => s || "").replace(/,(\s*[}\]])/g, "$1"));
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
export const USER = { id: "11111111-2222-4333-8444-555555555555", aud: "authenticated", role: "authenticated", email: "sam@example.com", email_confirmed_at: "2026-01-01T00:00:00Z", app_metadata: { provider: "email" }, user_metadata: {}, identities: [], factors: [], created_at: "2026-01-01T00:00:00Z" };
/** A made-up signed-in session (not a real token: only the stand-in below accepts it). */
export function session(user = USER, hours = 24) {
  const now = Math.floor(Date.now() / 1000), exp = now + hours * 3600;
  const access_token = [b64({ alg: "HS256", typ: "JWT" }), b64({ sub: user.id, email: user.email, aal: "aal1", session_id: "bench-session-" + user.id.slice(0, 8), role: "authenticated", aud: "authenticated", iat: now, exp }), Buffer.from("bench").toString("base64url")].join(".");
  return { access_token, refresh_token: "bench", token_type: "bearer", expires_in: hours * 3600, expires_at: exp, user };
}
const authAnswer = (path, authorization) => {
  if (path.startsWith("/auth/v1/user")) {
    try { const c = JSON.parse(Buffer.from(String(authorization).slice(7).split(".")[1], "base64url").toString()); return [200, { ...USER, id: c.sub, email: c.email }]; } catch { return [401, { message: "no session" }]; }
  }
  if (path.startsWith("/auth/v1/token")) return [200, session()];
  return [200, {}];
};

/** `telegram`: whether the person has paired Telegram (then the engine long-polls its inbox). */
export async function startAccount(tree, { port = SERVICE_PORT, authPort = AUTH_PORT, telegram = false, limits = 1e9, inspectorPort } = {}) {
  const { dir, version } = miniflarePath();
  const { Miniflare, Response: MfResponse, convertV4MiniflareOptions } = await import(pathToFileURL(join(dir, "dist", "src", "index.js")).href).then((m) => m.default || m);
  const config = jsonc(readFileSync(join(tree, "cloudflare", "account.wrangler.jsonc"), "utf8"));
  const bundle = await build({ entryPoints: [join(HERE, "lib", "account-entry.js")], bundle: true, format: "esm", platform: "neutral", mainFields: ["module", "main"], conditions: ["workerd", "worker", "browser"], write: false, logLevel: "error", external: ["cloudflare:*", "node:*"],
    plugins: [{ name: "tree", setup(b) { b.onResolve({ filter: /^account-worker-under-test$/ }, () => ({ path: join(tree, "cloudflare", "account-worker.js") })); } }] });
  const authLog = [], outside = [];
  const auth = createServer((req, res) => { authLog.push({ at: Date.now(), route: req.method + " " + req.url.split("?")[0] }); const [code, body] = authAnswer(req.url, req.headers.authorization); req.resume(); res.writeHead(code, { "content-type": "application/json", "access-control-allow-origin": "*" }).end(JSON.stringify(body)); });
  await new Promise((ok, no) => auth.once("error", no).listen(authPort, "127.0.0.1", ok));
  let message = 100;
  const ratelimits = Object.fromEntries((config.ratelimits || []).map((r) => [r.name, { namespace_id: r.namespace_id, simple: { limit: limits, period: r.simple.period } }]));
  const mf = new Miniflare(convertV4MiniflareOptions({
    host: "127.0.0.1", port, modules: true, script: bundle.outputFiles[0].text, compatibilityDate: config.compatibility_date, compatibilityFlags: config.compatibility_flags || [], ...(inspectorPort ? { inspectorPort } : {}),
    d1Databases: { DB: "overhaul-bench-local" }, ratelimits,
    // The project's own settings; addresses and secrets are the stand-ins'.
    bindings: { ...config.vars, SUPABASE_URL: `http://127.0.0.1:${authPort}`, SUPABASE_ANON_KEY: "overhaul-bench", TELEGRAM_BOT_TOKEN: "1:bench", TELEGRAM_WEBHOOK_SECRET: "b".repeat(40), PROVIDER_VAULT_KEY: Buffer.alloc(32, 7).toString("base64"), FILE_GATE_SECRET: "bench" },
    outboundService: async (request) => {
      const u = new URL(request.url);
      if (u.port === String(authPort)) { const [status, body] = authAnswer(u.pathname, request.headers.get("authorization")); return new MfResponse(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }); }
      const body = await request.text().catch(() => "");
      outside.push({ at: Date.now(), route: request.method + " " + u.hostname + u.pathname.replace(/bot[^/]+/, "bot"), body: body.slice(0, 20000) });
      return new MfResponse(JSON.stringify({ ok: true, result: /send(Message|Document|Photo)/.test(u.pathname) ? { message_id: message++, date: 0, chat: { id: 1 } } : true }), { headers: { "content-type": "application/json" } });
    },
  }));
  await mf.ready;
  const DB = await mf.getD1Database("DB");
  // The tables a fresh install has: each schema file that only creates things (the others are one-off migrations of old data).
  for (const f of ["account-schema.sql", "admin-schema.sql", "sync-schema.sql", "provider-links.sql", "telegram-schema.sql", "email-schema.sql"]) {
    const p = join(tree, "cloudflare", f); if (!existsSync(p)) continue;
    const sql = readFileSync(p, "utf8").replace(/--[^\n]*/g, "");
    for (const s of sql.split(/;\s*(?:\r?\n|$)/).map((x) => x.trim()).filter(Boolean)) await DB.prepare(s).run();
  }
  const base = `http://127.0.0.1:${port}`, token = session().access_token;
  const call = async (path, body, authorization = "Bearer " + token) => { const r = await fetch(base + path, { method: body === undefined ? "GET" : "POST", headers: { authorization, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }); const text = await r.text(); try { return { status: r.status, body: JSON.parse(text) }; } catch { return { status: r.status, body: text }; } };
  /** What Telegram sends the worker when the paired person writes. */
  const telegramUpdate = (u) => fetch(base + "/webhooks/telegram", { method: "POST", headers: { "x-telegram-bot-api-secret-token": "b".repeat(40), "content-type": "application/json" }, body: JSON.stringify({ ...u, message: { chat: { id: 42, type: "private" }, from: { id: 42, is_bot: false, first_name: "Sam", username: "sam" }, ...u.message } }) });
  const sql = (q, ...args) => DB.prepare(q).bind(...args).run();
  await call("/entitlement");
  await call("/username", { username: "samstudies" });
  await call("/profile", { step: 4, username: "samstudies", displayName: "Sam", memory: true });
  if (telegram) {
    const cols = (await DB.prepare("SELECT name FROM pragma_table_info('telegram_links')").all()).results.map((r) => r.name);
    if (cols.length) {
      await sql("INSERT OR REPLACE INTO telegram_access(user_id,requested_at,approved_at) VALUES(?,1,1)", USER.id);
      const pair = await call("/telegram/pair", {});
      if (!pair.body.code) throw Error("Telegram pairing failed on the local account worker: " + JSON.stringify(pair));
      const r = await telegramUpdate({ update_id: 1, message: { message_id: 1, date: 1, text: "/start " + pair.body.code } });
      if (!r.ok) throw Error("Telegram webhook refused: " + r.status);
    }
  }
  const log = async () => (await fetch(base + "/__bench/log")).json();
  await log(); authLog.length = 0; outside.length = 0;
  return { base, token, call, sql, telegram: telegramUpdate, log, authLog, outside, mf, versions: { miniflare: version, wrangler: WRANGLER },
    async stop() { await mf.dispose(); auth.closeAllConnections(); await new Promise((r) => auth.close(r)); await sleep(50); } };
}
