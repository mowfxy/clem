import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { neonConfig } from "@neondatabase/serverless";
// Retired legacy uploads stay retired here (cloud.test.ts turns them on to test the legacy readers).
delete process.env.CLEM_LEGACY_WORKSPACE;
delete process.env.VERCEL;
const pg = new PGlite();
for (const file of ["001_core.sql", "002_accounts.sql", "003_github.sql"]) await pg.exec(await fs.readFile("database/" + file, "utf8"));
process.env.DATABASE_URL = "postgresql://test:test@local.neon.tech/test";
process.env.SESSION_SECRET = "test-session-secret-32-characters-minimum";
process.env.CREDENTIAL_ENCRYPTION_KEY = "test-encryption-secret-at-least-thirty-two-characters";
neonConfig.fetchFunction = async (_url: any, init: any) => {
  try {
    const body = JSON.parse(init.body);
    // A little network latency, so concurrent requests interleave the way they do against a real database.
    await new Promise((resolve) => setTimeout(resolve, 5));
    const r = await pg.query(body.query, body.params);
    return Response.json({
      fields: r.fields.map((f) => ({ name: f.name, dataTypeID: f.dataTypeID })),
      rows: (r.rows as any[]).map((row) => r.fields.map((f) => (row[f.name] === null ? null : typeof row[f.name] === "object" ? JSON.stringify(row[f.name]) : String(row[f.name])))),
      rowCount: r.affectedRows || r.rows.length,
    });
  } catch (e) {
    return Response.json({ message: (e as Error).message }, { status: 400 });
  }
};
// The files route exists only on a server with Supabase sign-in; the tests below that use the older sign-in go without it.
const supabase = { SUPABASE_URL: "https://made-up.supabase.co", SUPABASE_PUBLISHABLE_KEY: "sb_publishable_made_up" };
Object.assign(process.env, supabase);
const { default: app, exposable } = await import("../server/app.ts");
for (const name of Object.keys(supabase)) delete process.env[name];
const server = app.listen(0, "127.0.0.1");
await new Promise<void>((r) => server.once("listening", r));
const port = (server.address() as any).port;
const request = (path: string, method = "GET", body?: unknown, cookie = "") =>
  fetch(`http://127.0.0.1:${port}/api/${path}`, { method, headers: { Origin: "http://127.0.0.1:5173", "Content-Type": "application/json", Cookie: cookie }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000) });
after(async () => {
  server.close();
  server.closeAllConnections();
  await pg.close();
});

test("retired workspace, scope and file uploads stay closed whatever the path's case", async () => {
  for (const [path, method] of [["workspace", "PUT"], ["Workspace", "PUT"], ["WORKSPACE", "PUT"], ["scopes", "POST"], ["Scopes", "POST"], ["Files/reserve", "POST"], ["fIlEs/x/complete", "POST"]])
    assert.equal((await request(path, method, { ownerId: "x", state: {}, revision: 0 })).status, 410, `${method} ${path}`);
  // Saving edits to a cloud document is not an upload and stays open (it reaches its own route, not the 410).
  assert.notEqual((await request("files/123e4567-e89b-12d3-a456-426614174000/edits", "PUT", { revision: 0, content: {} })).status, 410);
});

test("edits to a cloud document are saved against its owner's copy, and an edit past the size cap is refused", async () => {
  await pg.exec(await fs.readFile("cloudflare/document-edits.sql", "utf8"));
  await pg.exec("CREATE TABLE IF NOT EXISTS clem_security(owner_id TEXT PRIMARY KEY, email_mfa INTEGER NOT NULL DEFAULT 0)");
  const file = "123e4567-e89b-12d3-a456-426614174000", me = "0b6a4c1e-1111-4222-8333-444455556666";
  const realFetch = globalThis.fetch;
  Object.assign(process.env, supabase);
  // The account service: one signed-in person, who owns one file.
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input?.url || input);
    if (url.endsWith("/auth/v1/user")) return Response.json({ id: me, email: "ava@example.test", email_confirmed_at: "2026-01-01T00:00:00Z", factors: [] });
    if (url.includes("/rest/v1/clem_files")) return url.includes(file) ? Response.json({ id: file }) : Response.json({ message: "no rows", code: "PGRST116" }, { status: 406 });
    return realFetch(input, init);
  }) as typeof fetch;
  try {
    const cookie = `clem_supabase=x.${Buffer.from(JSON.stringify({ aal: "aal1" })).toString("base64url")}.x`;
    const save = async (revision: number, content: unknown, id = file) => { const r = await request(`files/${id}/edits`, "PUT", { revision, content }, cookie); return { status: r.status, body: await r.json() }; };
    assert.deepEqual(await save(0, { text: "First edit" }), { status: 200, body: { revision: 1 } });
    assert.deepEqual(await save(1, { text: "Second edit" }), { status: 200, body: { revision: 2 } });
    assert.equal((await save(1, { text: "From an old copy" })).status, 409);
    // Each part is within its own limit; together they are more than a document's edits may take.
    const office = Array.from({ length: 30 }, (_, index) => ({ part: "word/document.xml", index, text: "x".repeat(20_000) }));
    assert.equal((await save(2, { office })).status, 413);
    assert.equal((await save(0, { text: "Not mine" }, "123e4567-e89b-12d3-a456-426614174999")).status, 404);
    assert.deepEqual(await (await request(`files/${file}/edits`, "GET", undefined, cookie)).json(), { revision: 2, content: { text: "Second edit" } });
  } finally {
    globalThis.fetch = realFetch;
    for (const name of Object.keys(supabase)) delete process.env[name];
  }
});

test("an answer that times out ends the response and says so, before and after its first words", { timeout: 20_000 }, async () => {
  const saved = { ...process.env }, realFetch = globalThis.fetch, realTimeout = globalThis.setTimeout;
  Object.assign(process.env, { ANTHROPIC_API_KEY: "sk-test-server-key", ANTHROPIC_MODEL: "claude-test" });
  // The route's own limit (minutes) passes in a moment; every other timer is left as it is.
  globalThis.setTimeout = ((fn: any, ms?: number, ...rest: any[]) => realTimeout(fn, ms && ms > 60_000 ? 150 : ms, ...rest)) as typeof setTimeout;
  let first = "";
  globalThis.fetch = (async (input: any, init?: any) => {
    if (!String(input).includes("api.anthropic.com")) return realFetch(input, init);
    // A provider that goes quiet: it ends only when the request is given up.
    return new Response(new ReadableStream({
      start(c) {
        if (first) c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ type: "content_block_delta", delta: { text: first } })}\n\n`));
        init.signal.addEventListener("abort", () => c.error(init.signal.reason));
      },
    }));
  }) as typeof fetch;
  try {
    const ask = () => request("chat", "POST", { model: "anthropic", messages: [{ role: "user", content: "hi" }] });
    const silent = await ask();
    assert.equal(silent.status, 504);
    assert.match((await silent.json()).error, /took too long/);
    first = "Half an ans";
    const cut = await ask();
    assert.equal(cut.status, 200);
    const lines = (await cut.text()).trim().split("\n").map((l) => JSON.parse(l));
    assert.ok(JSON.stringify(lines).includes("Half an ans"));
    assert.equal(lines.at(-1).type, "error");
    assert.match(lines.at(-1).error, /took too long/);
  } finally {
    globalThis.fetch = realFetch;
    globalThis.setTimeout = realTimeout;
    for (const name of ["ANTHROPIC_API_KEY", "ANTHROPIC_MODEL"]) if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name];
  }
});

test("parallel requests cannot create more than five automations", async () => {
  const signup = await request("auth/signup", "POST", { name: "Ava", email: "ava@example.test", password: "Long-example-password1" });
  assert.equal(signup.status, 200);
  const cookie = signup.headers.get("set-cookie")!.split(";")[0];
  const results = await Promise.all(
    Array.from({ length: 8 }, (_, i) => request("automations", "POST", { name: "Routine " + i, prompt: "Summarise the news", model: "anthropic", schedule: "daily" }, cookie)),
  );
  assert.equal(results.filter((r) => r.status === 200).length, 5);
  const refused = results.find((r) => r.status !== 200)!;
  assert.match((await refused.json()).error, /at most five/);
  assert.equal((await (await request("automations", "GET", undefined, cookie)).json()).length, 5);
});

test("only messages Clem wrote reach people; library and runtime errors stay generic", () => {
  assert.equal(exposable(new Error("Connect Google Drive first.")), true);
  assert.equal(exposable(new TypeError("Cannot read properties of undefined")), false);
  assert.equal(exposable(Object.assign(new Error("Invalid login: 535 5.7.8 smtp.example rejected"), { code: "EAUTH" })), false);
  class StorageError extends Error {}
  assert.equal(exposable(new StorageError("bucket clem-files row-level security")), false);
  assert.equal(exposable("text"), false);
});

test("credentials saved under SESSION_SECRET still open after CREDENTIAL_ENCRYPTION_KEY is added", async () => {
  const { encrypt, decrypt } = await import("../server/vault.ts");
  const saved = { ...process.env };
  try {
    delete process.env.CREDENTIAL_ENCRYPTION_KEY;
    const old = encrypt("old-refresh-token", "alice");
    process.env.CREDENTIAL_ENCRYPTION_KEY = "a-new-dedicated-credential-key-of-32-plus-chars";
    assert.equal(decrypt(old.ciphertext, old.nonce, "alice"), "old-refresh-token");
    assert.throws(() => decrypt(old.ciphertext, old.nonce, "bob"));
    // New credentials use the dedicated key: they survive SESSION_SECRET being rotated away.
    const fresh = encrypt("new-refresh-token", "alice");
    process.env.SESSION_SECRET = "a-completely-different-session-secret-value";
    assert.equal(decrypt(fresh.ciphertext, fresh.nonce, "alice"), "new-refresh-token");
    assert.throws(() => decrypt(old.ciphertext, old.nonce, "alice"));
    process.env.CREDENTIAL_ENCRYPTION_KEY = "short";
    assert.throws(() => encrypt("x", "alice"), /strong/);
  } finally {
    process.env.CREDENTIAL_ENCRYPTION_KEY = saved.CREDENTIAL_ENCRYPTION_KEY;
    process.env.SESSION_SECRET = saved.SESSION_SECRET;
  }
});

test("a deployment uses the server's own provider keys only when it opts in", async () => {
  const { serverKeysAllowed, requestSpec, modelCatalog } = await import("../server/providers.ts");
  const saved = { ...process.env };
  try {
    Object.assign(process.env, { ANTHROPIC_API_KEY: "sk-test-server-key", ANTHROPIC_MODEL: "claude-test" });
    assert.equal(serverKeysAllowed(), true); // local development
    assert.equal(requestSpec("anthropic", [{ role: "user", content: "hi" }]).headers["x-api-key"], "sk-test-server-key");
    // The system prompt and the conversation up to the latest message are cached between requests.
    const body = requestSpec("anthropic", [{ role: "system", content: "RULES" }, { role: "user", content: "a" }, { role: "assistant", content: "b" }, { role: "user", content: "c" }]).body as any;
    assert.deepEqual(body.system, [{ type: "text", text: "RULES", cache_control: { type: "ephemeral" } }]);
    // Clem's policy (the first system message) is cached on its own too, so chats with other instructions still share it.
    const two = requestSpec("anthropic", [{ role: "system", content: "POLICY" }, { role: "system", content: "CHAT" }, { role: "user", content: "a" }]).body as any;
    assert.deepEqual(two.system, [{ type: "text", text: "POLICY", cache_control: { type: "ephemeral" } }, { type: "text", text: "\nCHAT", cache_control: { type: "ephemeral" } }]);
    assert.deepEqual(body.messages, [{ role: "user", content: "a" },{ role: "assistant", content: "b" }, { role: "user", content: [{ type: "text", text: "c", cache_control: { type: "ephemeral" } }] }]);
    process.env.VERCEL = "1";
    assert.equal(serverKeysAllowed(), false);
    assert.throws(() => requestSpec("anthropic", [{ role: "user", content: "hi" }]), /connect your own model/);
    assert.equal(modelCatalog().find((m) => m.id === "anthropic")!.connected, false);
    // A person's own key still works on the deployment.
    assert.equal(requestSpec("anthropic", [{ role: "user", content: "hi" }], { key: "sk-own", model: "claude-own" }).headers["x-api-key"], "sk-own");
    process.env.CLEM_SERVER_KEYS = "true";
    assert.equal(serverKeysAllowed(), true);
  } finally {
    for (const name of ["VERCEL", "CLEM_SERVER_KEYS", "ANTHROPIC_API_KEY", "ANTHROPIC_MODEL"]) if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name];
  }
});

test("the real site takes changes from its own address only; local development keeps its local ones", async () => {
  const from = async (origin: string) => (await fetch(`http://127.0.0.1:${port}/api/auth/logout`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: "{}" })).status;
  const saved = { VERCEL_ENV: process.env.VERCEL_ENV, APP_URL: process.env.APP_URL };
  try {
    process.env.APP_URL = "https://site.example.test";
    assert.notEqual(await from("http://localhost:5173"), 403);
    process.env.VERCEL_ENV = "production";
    for (const origin of ["http://localhost:5173", "http://127.0.0.1:4173", "https://elsewhere.example.test"]) assert.equal(await from(origin), 403, origin);
    assert.notEqual(await from("https://site.example.test"), 403);
  } finally { for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value; }
});
