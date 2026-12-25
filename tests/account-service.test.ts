// The account Worker as a whole, over in-memory SQLite and made-up people: how much it asks of D1 for each call, and
// what it does when something fails or arrives twice. Nothing here reaches a network.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createHmac } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
// @ts-expect-error plain JavaScript worker module
import worker from "../cloudflare/account-worker.js";
// @ts-expect-error plain JavaScript worker module
import { readJson } from "../cloudflare/lib/http.js";

const root = new URL("../cloudflare/", import.meta.url);
type Ran = { sql: string; args: any[] };
/** D1 over in-memory SQLite. `ran` keeps every statement; `fail` makes the ones it matches throw, as D1 does when it is
 *  down or over its limits; `together` is the most statements that were ever waiting at the same time. */
function d1() {
  const db = new DatabaseSync(":memory:");
  for (const f of ["account-schema.sql", "admin-schema.sql", "sync-schema.sql", "provider-links.sql", "telegram-schema.sql", "email-schema.sql"]) db.exec(fs.readFileSync(new URL(f, root), "utf8"));
  db.exec("CREATE TABLE clem_email_challenges(owner_id TEXT,session_id TEXT,code_hash TEXT,attempts INTEGER,sent_at TEXT,expires_at TEXT)"); // from schema.sql
  const DB = {
    db, ran: [] as Ran[], fail: null as RegExp | null, open: 0, together: 0,
    prepare(sql: string) {
      let args: any[] = [];
      const go = async <T>(work: () => T): Promise<T> => {
        DB.ran.push({ sql, args }); DB.together = Math.max(DB.together, ++DB.open);
        await new Promise((ok) => setImmediate(ok)); DB.open--;
        if (DB.fail?.test(sql)) throw Error("D1_ERROR: made-up outage");
        return work();
      };
      const st = {
        sql, bind(...v: any[]) { args = v; return st; }, now: () => db.prepare(sql).all(...args),
        all: () => go(() => ({ results: db.prepare(sql).all(...args) })),
        first: () => go(() => db.prepare(sql).get(...args) ?? null),
        run: () => go(() => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } })),
      };
      return st;
    },
    async batch(list: { sql: string; now: () => unknown[] }[]) {
      DB.ran.push(...list.map((s) => ({ sql: s.sql, args: [] })));
      if (list.some((s) => DB.fail?.test(s.sql))) throw Error("D1_ERROR: made-up outage");
      db.exec("BEGIN");
      try { const r = list.map((s) => ({ results: s.now(), meta: { changes: Number(db.prepare("SELECT changes() AS n").get()!.n) } })); db.exec("COMMIT"); return r; }
      catch (e) { db.exec("ROLLBACK"); throw e; }
    },
  };
  return DB;
}
const claims = (c: Record<string, unknown>) => "Bearer h." + Buffer.from(JSON.stringify(c)).toString("base64url") + ".s";
const fast = { limit: async () => ({ success: true }) };
let person = 0;
/** One signed-in person and the Worker they talk to. */
function setup(o: { user?: Record<string, unknown>; env?: Record<string, unknown>; aal?: string; amr?: unknown } = {}) {
  const id = "person-" + ++person, DB = d1();
  const user = { id, email: id + "@example.test", email_confirmed_at: "2026-01-01", ...o.user };
  const env = { DB, SUPABASE_URL: "https://supabase.test", SUPABASE_ANON_KEY: "k", RL_IP: fast, RL_USER: fast, RL_ADMIN_IP: fast, PROVIDER_VAULT_KEY: Buffer.alloc(32, 5).toString("base64"), ...o.env } as any;
  const authorization = claims({ sub: user.id, session_id: "session-" + id, aal: o.aal || "aal1", amr: o.amr, exp: Math.floor(Date.now() / 1000) + 3600 });
  const net: ((url: string, init?: RequestInit) => Response | undefined)[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: any, init?: RequestInit) => {
    const url = String(input);
    for (const answer of net) { const r = answer(url, init); if (r) return r; }
    if (url === "https://supabase.test/auth/v1/user") return Response.json(user);
    throw Error("unexpected request: " + url);
  }) as typeof fetch;
  const call = async (path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r: Response = await worker.fetch(new Request("https://accounts.test" + path, { method: body === undefined ? "GET" : "POST", headers: { Authorization: authorization, ...headers }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) }), env);
    return { status: r.status, body: await r.json() as any, headers: r.headers };
  };
  return { id, DB, env, call, net, authorization, done: () => { globalThis.fetch = real; } };
}
const reads = (DB: ReturnType<typeof d1>, what: RegExp) => DB.ran.filter((r) => what.test(r.sql)).length;

test("an ordinary call asks what is true of the account at once, and only what that call needs", async () => {
  const s = setup({ user: { email: "m@mohamedmowafy.com" } });
  try {
    assert.deepEqual((await s.call("/entitlement")).body, { active: true, reason: "owner" });
    s.DB.ran.length = 0; s.DB.together = 0;
    await s.call("/profile");
    assert.equal(reads(s.DB, /INSERT/), 0, "an owner already recorded is not recorded again");
    assert.equal(reads(s.DB, /desktop_comp_grants|desktop_subscriptions/), 0, "payments are only for the entitlement answer");
    assert.equal(s.DB.together, 3, "the three questions wait side by side, not one after the other");
    assert.equal(s.DB.ran.length, 4);
  } finally { s.done(); }
});

test("the entitlement answer still says why: complimentary, subscription, free, suspended", async () => {
  const s = setup(), run = (sql: string, ...v: any[]) => s.DB.db.prepare(sql).run(...v);
  try {
    assert.deepEqual((await s.call("/entitlement")).body, { active: true, reason: "free" });
    run("INSERT INTO desktop_subscriptions(subscription_id,user_id,status,valid_until,updated_at) VALUES('1',?,'active',?,'x')", s.id, new Date(Date.now() + 864e5).toISOString());
    assert.equal((await s.call("/entitlement")).body.reason, "subscription");
    run("INSERT INTO desktop_comp_grants(id,user_id,created_by,created_at) VALUES('g',?,'x','x')", s.id);
    assert.equal((await s.call("/entitlement")).body.reason, "complimentary");
    run("INSERT INTO desktop_moderation(user_id,status,reason,updated_by,updated_at) VALUES(?,'suspended','why','x','x')", s.id);
    assert.deepEqual((await s.call("/entitlement")).body, { active: false, reason: "suspended", message: "why", until: null });
    assert.equal((await s.call("/sync/notes")).status, 403);
  } finally { s.done(); }
});

test("sync: the payload is read once when it changed and not at all when it didn't", async () => {
  const s = setup();
  try {
    const saved = await s.call("/sync/skills", { revision: 0, data: [] });
    assert.equal(saved.body.revision, 1);
    for (const [path, answer] of [["?since=1", { revision: 1, unchanged: true }], ["?since=7", { revision: 1, data: [] }], ["", { revision: 1, data: [] }], ["?since=x", { revision: 1, data: [] }]] as const) {
      s.DB.ran.length = 0;
      assert.deepEqual((await s.call("/sync/skills" + path)).body, answer);
      assert.equal(reads(s.DB, /desktop_sync/), 1, path);
    }
    assert.deepEqual((await s.call("/sync/memory?since=3")).body, { revision: 0, data: [] });
  } finally { s.done(); }
});

test("an open staff portal costs no D1 write for its request count", async () => {
  const s = setup({ user: { email: "m@mohamedmowafy.com" } });
  try {
    await s.call("/admin/me"); s.DB.ran.length = 0;
    assert.equal((await s.call("/admin/me")).status, 200);
    assert.equal(reads(s.DB, /^\s*(INSERT|UPDATE|DELETE)/), 0);
  } finally { s.done(); }
});

test("the hourly cleanup: one step failing never stops the others, and mail records are gone through once a day", async () => {
  const s = setup(), at = Date.UTC(2026, 11, 25, 3, 17), old = new Date(at - 30 * 864e5).toISOString();
  const count = (table: string) => Number(s.DB.db.prepare("SELECT count(*) AS n FROM " + table).get()!.n);
  const fill = () => {
    s.DB.db.prepare("INSERT OR IGNORE INTO telegram_sent(user_id,key,at) VALUES('u','k',?)").run(at - 2 * 864e5);
    s.DB.db.prepare("INSERT OR IGNORE INTO clem_email_log(owner_id,kind,sent_at) VALUES('u','welcome',?)").run(old);
  };
  const errors: unknown[] = [], log = console.error; console.error = (...x) => { errors.push(x); };
  try {
    fill(); s.DB.fail = /desktop_rate_limits/;
    await worker.scheduled({ scheduledTime: at }, s.env);
    assert.deepEqual([count("telegram_sent"), count("clem_email_log"), errors.length], [0, 0, 1]);
    fill(); s.DB.fail = null; s.DB.ran.length = 0;
    await worker.scheduled({ scheduledTime: at + 3600_000 }, s.env);
    assert.deepEqual([count("telegram_sent"), count("clem_email_log")], [0, 1]);
    assert.equal(reads(s.DB, /clem_email_log|desktop_audit_log/), 0);
  } finally { console.error = log; s.done(); }
});

test("the cleanup and the staff lookup by email use an index instead of reading the whole table", () => {
  const s = setup();
  try {
    const plan = (sql: string) => s.DB.db.prepare("EXPLAIN QUERY PLAN " + sql).all().map((r) => String(r.detail)).join(" ");
    assert.match(plan("DELETE FROM desktop_audit_log WHERE action='email.send' AND created_at<'x'"), /desktop_audit_log_mail/);
    assert.match(plan("SELECT a.user_id FROM desktop_activity a WHERE lower(a.email)='x'"), /desktop_activity_email_lower/);
    s.DB.db.exec(fs.readFileSync(new URL("cleanup-indexes.sql", root), "utf8"));
  } finally { s.done(); }
});

test("a body too large is refused while it arrives, and any language counts by its characters", async () => {
  let sent = 0;
  const endless = new ReadableStream({ pull(c) { sent += 10_000; if (sent > 5_000_000) c.close(); else c.enqueue(new Uint8Array(10_000).fill(97)); } });
  const request = (body: BodyInit) => new Request("https://accounts.test/x", { method: "POST", body, duplex: "half" } as RequestInit);
  await assert.rejects(readJson(request(endless)), (e: { status: number }) => e.status === 413);
  assert.ok(sent < 200_000, "stopped after " + sent);
  const text = "\u0645".repeat(63_000); // two bytes each
  assert.deepEqual(await readJson(request(JSON.stringify({ text }))), { text });
  assert.deepEqual(await readJson(new Request("https://accounts.test/x", { method: "POST" })), {});
});

test("payment webhook: one that can't be read is refused for good, one the provider can't confirm is asked for again", async () => {
  const s = setup({ env: { LEMON_WEBHOOK_SECRET: "made-up", LEMON_API_KEY: "k", LEMON_STORE_ID: "1", LEMON_VARIANT_ID: "2" } }), log = console.error, lines: string[] = [];
  console.error = (...x) => { lines.push(x.join(" ")); };
  const send = (raw: string) => s.call("/webhooks/lemon", raw, { "X-Signature": createHmac("sha256", "made-up").update(raw).digest("hex") });
  try {
    assert.equal((await send("{not json")).status, 400);
    assert.equal((await send("null")).status, 200);
    const event = JSON.stringify({ data: { type: "subscriptions", id: "7" }, meta: { custom_data: { checkout_id: "c1" } } });
    s.net.push((url) => (url.startsWith("https://api.lemonsqueezy.com/") ? new Response("", { status: 500 }) : undefined));
    assert.equal((await send(event)).status, 503);
    assert.deepEqual(lines, ["Account request failed POST /webhooks/lemon Payment provider unavailable."]);
    // Delivered twice, and an older state after a newer one: the newer one stays.
    s.net.length = 0;
    let state = { store_id: 1, variant_id: 2, test_mode: false, status: "cancelled", ends_at: "2030-01-01T00:00:00Z", updated_at: "2026-02-02T00:00:00Z" };
    s.net.push((url) => (url.startsWith("https://api.lemonsqueezy.com/") ? Response.json({ data: { attributes: state } }) : undefined));
    s.DB.db.prepare("INSERT INTO desktop_checkouts(id,user_id,expires_at) VALUES('c1',?,'x')").run(s.id);
    assert.equal((await send(event)).status, 200); assert.equal((await send(event)).status, 200);
    state = { ...state, status: "active", updated_at: "2026-01-01T00:00:00Z" };
    assert.equal((await send(event)).status, 200);
    assert.deepEqual(s.DB.db.prepare("SELECT user_id,status FROM desktop_subscriptions").all().map((r) => ({ ...r })), [{ user_id: s.id, status: "cancelled" }]);
  } finally { console.error = log; s.done(); }
});

test("an announcement links only to Clem's own site", async () => {
  const s = setup({ user: { email: "m@mohamedmowafy.com" } });
  const post = (link: string) => s.call("/admin/announcements", { title: "News", body: "Something new", link });
  try {
    assert.equal((await post("https://clem.m4labs.xyz/#/changes")).status, 200);
    for (const link of ["https://clem-m4labs.xyz/", "https://clemxm4labsxxyz/", "http://clem.m4labs.xyz/", "https://clem.m4labs.xyz.example.test/"]) assert.equal((await post(link)).status, 400, link);
  } finally { s.done(); }
});

const telegram = { TELEGRAM_BOT_TOKEN: "1:made-up", TELEGRAM_WEBHOOK_SECRET: "s".repeat(40), TELEGRAM_BOT_USERNAME: "ClemBot" };
test("PROVIDER_FRESH_MINUTES: off, connected accounts come back as always; on, only to a session that signed in lately", async () => {
  const ago = (minutes: number) => [{ method: "password", timestamp: Math.floor(Date.now() / 1000) - minutes * 60 }];
  for (const [amr, minutes, status] of [[ago(600), undefined, 200], [undefined, "", 200], [ago(600), "15", 403], [undefined, "15", 403], [ago(5), "15", 200], [[...ago(600), ...ago(1)], "15", 200]] as const) {
    const s = setup({ amr, env: { PROVIDER_FRESH_MINUTES: minutes } });
    try {
      assert.equal((await s.call("/providers/put", { id: "claude", kind: "claude", data: "{}", hash: "h" })).status, 200, "saving is never held back");
      const got = await s.call("/providers");
      assert.equal(got.status, status);
      if (status === 200) assert.equal(got.body.items[0].data, "{}"); else assert.deepEqual([got.body.code, got.body.items], ["FRESH_SIGN_IN", undefined]);
    } finally { s.done(); }
  }
});

test("ENGINE_TOKEN_SCOPE and ENGINE_TOKEN_IDLE_DAYS: off, a relay token does what it did; on, it only relays and ends unused", async () => {
  for (const on of [false, true]) {
    const s = setup({ env: { ...telegram, ...(on ? { ENGINE_TOKEN_SCOPE: "relay", ENGINE_TOKEN_IDLE_DAYS: "90" } : {}) } });
    try {
      const { token } = (await s.call("/engine/token", {})).body;
      const engine = (path: string, body?: unknown) => s.call(path, body, { Authorization: "Engine " + token });
      assert.equal((await engine("/telegram/join", {})).status, on ? 403 : 200);
      assert.equal((await engine("/telegram")).status, 200);
      assert.equal((await engine("/telegram/inbox")).status, 200);
      assert.equal((await s.call("/telegram/join", {})).status, 200, "the person's own sign-in always may");
      const used = (days: number) => s.DB.db.prepare("UPDATE engine_tokens SET created_at=1,last_used=?").run(Date.now() - days * 864e5);
      used(89); assert.equal((await engine("/telegram")).status, 200);
      used(91); assert.equal((await engine("/telegram")).status, on ? 401 : 200);
    } finally { s.done(); }
  }
});

test("a relay token reaches the relay and nothing else, only for its own person, and ends when it is replaced, revoked or the account is suspended", async () => {
  const s = setup({ env: telegram });
  try {
    const { token } = (await s.call("/engine/token", {})).body;
    const engine = (path: string, body?: unknown, t = token) => s.call(path, body, { Authorization: "Engine " + t });
    for (const [path, body] of [["/providers"], ["/sync/notes"], ["/profile"], ["/entitlement"], ["/engine/token", {}], ["/admin/me"], ["/support/cases"], ["/telegram/drops"], ["/usage", {}]] as [string, unknown?][]) assert.equal((await engine(path, body)).status, 403, path);
    assert.equal((await engine("/telegram", undefined, token.slice(0, -1) + (token.endsWith("0") ? "1" : "0"))).status, 401);
    const next = (await s.call("/engine/token", {})).body.token;
    assert.equal((await engine("/telegram")).status, 401, "replaced");
    s.DB.db.prepare("INSERT INTO desktop_moderation(user_id,status,updated_by,updated_at) VALUES(?,'suspended','x','x')").run(s.id);
    assert.equal((await engine("/telegram", undefined, next)).status, 403);
    s.DB.db.exec("DELETE FROM desktop_moderation");
    await s.call("/engine/token/revoke", {});
    assert.equal((await engine("/telegram", undefined, next)).status, 401, "revoked");
  } finally { s.done(); }
});

test("nobody reaches another person's data: every signed-in route answers for the caller only", async () => {
  const a = setup(), old = "2026-01-01T00:00:00Z";
  const run = (sql: string, ...v: any[]) => a.DB.db.prepare(sql).run(...v);
  try {
    // Another person's rows beside theirs.
    run("INSERT INTO desktop_sync(user_id,kind,revision,payload,updated_at) VALUES('other','notes',3,'secret',?)", old);
    run("INSERT INTO provider_links(user_id,id,kind,sealed,created_at,updated_at) VALUES('other','claude','claude',x'00',1,1)");
    run("INSERT INTO clem_support(id,owner_id,category,subject,message) VALUES('case-of-other','other','Contact support','secret','secret')");
    run("INSERT INTO desktop_profiles(user_id,username,display_name) VALUES('other','other_name','secret')");
    for (const path of ["/sync/notes", "/providers", "/support/cases", "/profile", "/entitlement", "/announcements"]) {
      const r = await a.call(path);
      assert.equal(r.status, 200, path);
      assert.doesNotMatch(JSON.stringify(r.body), /secret|other/, path);
    }
    assert.equal((await a.call("/support/cases/case-of-other/reply", { body: "let me in" })).status, 404);
    assert.equal((await a.call("/support/cases/case-of-other/seen", {})).status, 404);
    await a.call("/providers/delete", { id: "claude" });
    assert.equal(a.DB.db.prepare("SELECT count(*) AS n FROM provider_links").get()!.n, 1);
    assert.equal((await a.call("/username", { username: "other_name" })).status, 409);
    for (const path of ["/admin/me", "/admin/users", "/admin/cases", "/admin/overview", "/admin/audit"]) assert.equal((await a.call(path)).status, 403, path);
  } finally { a.done(); }
});
