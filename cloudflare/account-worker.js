import { handleProviders } from "./provider-vault.js";
import { engineUser, handleEngineTokens, handleTelegram, purgeDrops, setCommands, telegramWebhook } from "./telegram.js";
import { pack, unpack } from "./lib/pack.js";
import { validateSync } from "../core/sync.ts";
import {
  normalizeUsername,
  validUsername,
  ownerEligible,
  verifySignature,
} from "./account-policy.js";
import { corsHeaders, HttpError, json, lemon, limit, limitFast, readJson, readText } from "./lib/http.js";
import {
  complimentary,
  hasActiveSubscription,
  recordActivity,
  subscriptions as subscriptionsFor,
  suspension,
} from "./lib/account-state.js";
import { handleAdmin } from "./admin.js";
import { handleSupport } from "./support.js";
import { handleUsage } from "./usage.js";
import { purgeMailRecords } from "./lib/retention.js";
import { claimUsername, mirrorUsername } from "./lib/username.js";

// core/sync.ts allows notes up to 200 x 30,000 characters (about 6 MB as plain JSON); allow that with headroom.
// Stored compressed, a collection must still fit D1's 2 MB value limit, checked after packing.
const SYNC_MAX_BYTES = 8_000_000, SYNC_MAX_STORED = 1_900_000;

// Supabase confirms each token over the network. Within one isolate a confirmed token is reused for up to a minute
// (never past its own expiry), so a burst of app calls costs one check instead of one each.
const USER_CACHE_MS = 60_000;
const verifiedUsers = new Map();
function tokenClaims(authorization) {
  try {
    const part = authorization.slice(7).split(".")[1];
    return JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/")));
  } catch {
    return {};
  }
}
export async function verifiedUser(env, authorization, at = Date.now()) {
  const cached = verifiedUsers.get(authorization);
  if (cached && cached.until > at) return cached.user;
  verifiedUsers.delete(authorization);
  const check = await fetch(env.SUPABASE_URL + "/auth/v1/user", {
    headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: authorization },
    signal: AbortSignal.timeout(10000),
  });
  if (!check.ok) return null;
  const user = await check.json();
  const expires = Number(tokenClaims(authorization).exp) * 1000;
  const until = Math.min(at + USER_CACHE_MS, Number.isFinite(expires) ? expires : at);
  if (until > at) {
    if (verifiedUsers.size >= 500) verifiedUsers.clear();
    verifiedUsers.set(authorization, { user, until });
  }
  return user;
}

/** Whether this session signed in (or passed a second step) within `minutes`. Supabase confirmed the token before this. */
export function signedInWithin(authorization, minutes, at = Date.now()) {
  const steps = tokenClaims(authorization).amr;
  return Array.isArray(steps) && steps.some((s) => Number(s?.timestamp) * 1000 > at - minutes * 60_000);
}

const hex = (bytes) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
/**
 * Email two-step for the account service, always on for people who turned it on. Their synced notes, skills and memory,
 * linked AI accounts, Telegram and relay tokens and the staff portal need a proof that this sign-in session passed the
 * emailed code. The desktop gets it with its session (the website's code check hands it over) or from its own code
 * prompt (server/security.ts /api/security/email/verify with its bearer token) and sends it as
 * X-Clem-Email-Proof: "<expires>.<HMAC-SHA256(FILE_GATE_SECRET, userId|session_id|session|expires) hex>".
 * What explains a lockout or asks for help stays open without it: the entitlement answer, announcements, support and
 * reading the profile. Without FILE_GATE_SECRET nothing sensitive opens for those people (fail closed).
 */
export function emailProofNeeded(path, method, env = {}, authorization = "") {
  if (path === "/entitlement" || path === "/announcements" || path.startsWith("/support/") || (path === "/profile" && method === "GET")) return false;
  // The staff portal signs in on its own (not through the website's code check) and already demands an authenticator
  // (admin.js, ADMIN_REQUIRE_MFA): with that on and passed, it is the second factor.
  if (path.startsWith("/admin/") && env.ADMIN_REQUIRE_MFA === "true" && tokenClaims(authorization || "").aal === "aal2") return false;
  return true;
}
export async function emailProofAccepted(request, env, user, authorization, at = Date.now()) {
  if (!emailProofNeeded(new URL(request.url).pathname, request.method, env, authorization)) return true;
  return emailChecked(request, env, user, authorization, at);
}
/** Whether this request carries a valid proof, or needs none (two-step off), whatever the route. */
export async function emailChecked(request, env, user, authorization, at = Date.now()) {
  const settings = await env.DB.prepare("SELECT email_mfa FROM clem_security WHERE owner_id=?").bind("supabase:" + user.id).first();
  if (!settings?.email_mfa) return true;
  const [expires, proof] = String(request.headers.get("X-Clem-Email-Proof") || "").split(".");
  const session = tokenClaims(authorization).session_id;
  if (!env.FILE_GATE_SECRET || !session || !/^\d{1,12}$/.test(expires || "") || Number(expires) * 1000 <= at || Number(expires) * 1000 > at + 43_260_000 || !/^[a-f0-9]{64}$/.test(proof || "")) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.FILE_GATE_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode([user.id, session, "session", expires].join("|"))));
  let difference = 0;
  for (let i = 0; i < 64; i++) difference |= expected.charCodeAt(i) ^ proof.charCodeAt(i);
  return difference === 0;
}

async function webhook(request, env) {
  const raw = await readText(request, 256000, "Payload too large");
  if (
    !(await verifySignature(
      raw,
      request.headers.get("X-Signature"),
      env.LEMON_WEBHOOK_SECRET,
    ))
  )
    return json({ error: "Invalid signature" }, 401);
  let event;
  // Signed but unreadable stays unreadable: refused for good, not asked for again.
  try { event = JSON.parse(raw); } catch { return json({ error: "Invalid payload" }, 400); }
  if (event?.data?.type !== "subscriptions") return json({ received: true });
  if (!/^\d+$/.test(String(event.data.id)))
    return json({ error: "Invalid subscription" }, 400);
  // Retrieve authoritative current state: duplicates and out-of-order deliveries cannot restore stale access.
  const current = await lemon(env, "subscriptions/" + event.data.id),
    a = current.data.attributes;
  if (
    String(a.store_id) !== env.LEMON_STORE_ID ||
    String(a.variant_id) !== env.LEMON_VARIANT_ID ||
    Boolean(a.test_mode) !== (env.LEMON_TEST_MODE === "true")
  )
    return json({ error: "Wrong product or environment" }, 400);
  const checkoutId = event.meta?.custom_data?.checkout_id;
  const existing = await env.DB.prepare(
    "SELECT user_id FROM desktop_subscriptions WHERE subscription_id=?",
  )
    .bind(String(event.data.id))
    .first();
  const checkout = checkoutId
    ? await env.DB.prepare("SELECT user_id FROM desktop_checkouts WHERE id=?")
        .bind(checkoutId)
        .first()
    : null;
  const owner = existing?.user_id || checkout?.user_id;
  if (!owner) return json({ error: "Unrecognized desktop checkout" }, 400);
  if (existing && checkout && existing.user_id !== checkout.user_id)
    return json({ error: "Checkout owner mismatch" }, 400);
  const until = a.ends_at || a.renews_at;
  await env.DB.prepare(
    "INSERT INTO desktop_subscriptions(subscription_id,user_id,status,valid_until,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(subscription_id) DO UPDATE SET status=excluded.status,valid_until=excluded.valid_until,updated_at=excluded.updated_at WHERE excluded.updated_at>=desktop_subscriptions.updated_at",
  )
    .bind(String(event.data.id), owner, a.status, until || null, a.updated_at)
    .run();
  return json({ received: true });
}
export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS")
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    const response = await route(request, env);
    const cors = corsHeaders(request);
    if (!Object.keys(cors).length) return response;
    const headers = new Headers(response.headers);
    for (const [key, value] of Object.entries(cors)) headers.set(key, value);
    return new Response(response.body, { status: response.status, headers });
  },
  /** Hourly. One step failing (a table not there yet, D1 busy) never keeps the others from running. */
  async scheduled(event, env) {
    const at = event?.scheduledTime || Date.now();
    const steps = {
      limits: () => env.DB.prepare("DELETE FROM desktop_rate_limits WHERE expires<?").bind(Math.floor(at / 60000) - 60).run(),
      sent: () => env.DB.prepare("DELETE FROM telegram_sent WHERE at<?").bind(at - 864e5).run(),
      drops: () => purgeDrops(env),
      commands: () => setCommands(env),
      // Kept for weeks, so once a day is enough: it reads every mail record there is.
      ...(new Date(at).getUTCHours() === 3 ? { mail: () => purgeMailRecords(env, at) } : {}),
    };
    for (const [name, step] of Object.entries(steps))
      try { await step(); } catch (error) { console.error("Hourly cleanup step failed", name, error?.message); }
  },
};

async function route(request, env) {
    try {
      const path = new URL(request.url).pathname;
      if (path === "/webhooks/lemon" && request.method === "POST")
        return await webhook(request, env);
      if (path === "/webhooks/telegram" && request.method === "POST")
        return await telegramWebhook(request, env);
      if (request.method !== "GET" && request.method !== "POST")
        return json({ error: "Method not allowed" }, 405);
      if (
        !(await limitFast(
          env,
          path.startsWith("/admin/") ? "RL_ADMIN_IP" : "RL_IP",
          "ip:" + (request.headers.get("CF-Connecting-IP") || "unknown"),
          path.startsWith("/admin/") ? 300 : 90,
        ))
      )
        return json({ error: "Try again shortly." }, 429);
      const authorization = request.headers.get("Authorization");
      // A VPS worker (docs/GUC-VPS-ENGINE.md): its relay token reaches /telegram/* only.
      if (authorization?.startsWith("Engine ")) {
        const owner = await engineUser(env, authorization.slice(7));
        if (!owner) return json({ error: "Session expired" }, 401);
        // The inbox is a long poll the engine makes back to back all day: it paces itself, and counting it wrote to D1 on
        // every pull.
        if (path !== "/telegram/inbox" && !(await limitFast(env, "RL_USER", "user:" + owner.id, 60))) return json({ error: "Try again shortly." }, 429);
        if (await suspension(env, owner.id)) return json({ error: "This account is suspended.", reason: "suspended" }, 403);
        return (await handleTelegram(request, env, owner, path, { engine: true })) || json({ error: "Not allowed" }, 403);
      }
      if (!authorization?.startsWith("Bearer "))
        return json({ error: "Sign in required" }, 401);
      const user = await verifiedUser(env, authorization);
      if (!user) return json({ error: "Session expired" }, 401);
      if (!user.id || !user.email_confirmed_at)
        return json({ error: "Verify your email first" }, 403);
      if (user.factors?.some((f) => f.status === "verified")) {
        const encoded = authorization.slice(7).split(".")[1];
        let claims;
        try {
          claims = JSON.parse(
            atob(encoded.replace(/-/g, "+").replace(/_/g, "/")),
          );
        } catch {
          return json({ error: "Authenticator verification required" }, 403);
        }
        if (claims.sub !== user.id || claims.aal !== "aal2")
          return json({ error: "Authenticator verification required" }, 403);
      }
      // What is true of this account, asked at the same time: each answer is a trip to D1, and every call waits for them.
      const [emailOk, granted, moderated] = await Promise.all([
        emailChecked(request, env, user, authorization),
        env.DB.prepare("SELECT user_id FROM desktop_owner_grants WHERE user_id=?").bind(user.id).first(),
        suspension(env, user.id),
      ]);
      if (!emailOk && emailProofNeeded(path, request.method, env, authorization))
        return json({ error: "Confirm the code we emailed you before continuing.", code: "EMAIL_MFA" }, 403);
      // Recorded once and then only read: a write D1 refuses (its daily limit) must not stop the owner signing in.
      let grant = granted;
      if (!grant && ownerEligible(user))
        grant = await env.DB.prepare(
          "INSERT OR IGNORE INTO desktop_owner_grants(user_id,granted_at) VALUES(?,?)",
        )
          .bind(user.id, new Date().toISOString())
          .run()
          .then(() => ({ user_id: user.id }), (error) => void console.error("Owner grant not recorded", error?.message));
      const suspended = grant ? null : moderated;
      if (path.startsWith("/admin/")) {
        // Counted by Cloudflare where it can be: an open portal asks every half minute, and each count was a D1 write.
        if (!(await limitFast(env, "RL_ADMIN_IP", "admin:" + user.id, 240)))
          return json({ error: "Try again shortly." }, 429);
        // A suspended staff member loses the portal too (and so cannot lift their own suspension).
        if (suspended) return json({ error: "This account is suspended. Contact support@m4labs.xyz." }, 403);
        return await handleAdmin(request, env, user, path, authorization);
      }
      if (path !== "/telegram/inbox" && path !== "/telegram/drops" && !(await limitFast(env, "RL_USER", "user:" + user.id, 60)))
        return json({ error: "Try again shortly." }, 429);
      // Suspended people keep support (to read replies and appeal), announcements, their profile and the
      // entitlement answer that explains the suspension. Everything else is blocked.
      if (
        suspended &&
        !(path === "/entitlement" || path === "/announcements" || path.startsWith("/support/") || (path === "/profile" && request.method === "GET"))
      )
        return json({ error: "This account is suspended. Contact support@m4labs.xyz.", reason: "suspended" }, 403);
      const supportResponse = await handleSupport(request, env, user, path);
      if (supportResponse) return supportResponse;
      const usageResponse = await handleUsage(request, env, user, path);
      if (usageResponse) return usageResponse;
      const providerResponse = await handleProviders(request, env, user, path, (minutes) => signedInWithin(authorization, minutes));
      if (providerResponse) return providerResponse;
      const engineTokenResponse = await handleEngineTokens(request, env, user, path);
      if (engineTokenResponse) return engineTokenResponse;
      const telegramResponse = await handleTelegram(request, env, user, path);
      if (telegramResponse) return telegramResponse;
      if (path.startsWith("/sync/")) {
        const kind = path.slice(6);
        if (!["skills", "memory", "notes"].includes(kind))
          return json({ error: "Only skills and memory can be synced." }, 400);
        if (request.method === "GET") {
          // A device that already has this revision gets a short answer instead of the whole payload again.
          const asked = Number(new URL(request.url).searchParams.get("since"));
          const since = Number.isSafeInteger(asked) && asked > 0 ? asked : 0;
          const row = await env.DB.prepare(
            "SELECT revision,CASE WHEN revision=? THEN NULL ELSE payload END AS payload FROM desktop_sync WHERE user_id=? AND kind=?",
          )
            .bind(since, user.id, kind)
            .first();
          if (row && row.revision === since) return json({ revision: since, unchanged: true });
          return json(
            row
              ? { revision: row.revision, data: JSON.parse(await unpack(row.payload)) }
              : { revision: 0, data: [] },
          );
        }
        const reader = request.body?.getReader();
        let raw = "";
        const decoder = new TextDecoder();
        let bytes = 0;
        if (!reader) return json({ error: "Missing data" }, 400);
        try {
          for (;;) {
            const part = await reader.read();
            if (part.done) break;
            bytes += part.value.length;
            if (bytes > SYNC_MAX_BYTES) {
              await reader.cancel();
              return json({ error: "Sync data exceeds 8 MB." }, 413);
            }
            raw += decoder.decode(part.value, { stream: true });
          }
          raw += decoder.decode();
        } finally {
          reader.releaseLock();
        }
        let body, data;
        try {
          body = JSON.parse(raw);
          if (
            Object.keys(body).some((k) => !["revision", "data"].includes(k)) ||
            !Number.isSafeInteger(body.revision) ||
            body.revision < 0
          )
            throw Error();
          data = validateSync(kind, body.data);
        } catch {
          return json(
            {
              error:
                "Invalid sync data. Chats, files and projects must stay local.",
            },
            400,
          );
        }
        // Stored deflated: skills and memory are text-heavy and compress several times over.
        const packed = await pack(JSON.stringify(data));
        // The whole collection is one D1 value, and D1 caps a value at 2 MB.
        if (packed.length > SYNC_MAX_STORED)
          return json({ error: "This collection is too large to sync. Remove some items and try again." }, 413);
        const row = await env.DB.prepare(
          "INSERT INTO desktop_sync(user_id,kind,revision,payload,updated_at) SELECT ?,?,1,?,? WHERE ?=0 ON CONFLICT(user_id,kind) DO UPDATE SET revision=desktop_sync.revision+1,payload=excluded.payload,updated_at=excluded.updated_at WHERE desktop_sync.revision=? RETURNING revision",
        )
          .bind(
            user.id,
            kind,
            packed,
            new Date().toISOString(),
            body.revision,
            body.revision,
          )
          .first();
        // Existing revisions use UPDATE because the conditional INSERT intentionally has no row.
        const updated =
          row ||
          (body.revision > 0
            ? await env.DB.prepare(
                "UPDATE desktop_sync SET revision=revision+1,payload=?,updated_at=? WHERE user_id=? AND kind=? AND revision=? RETURNING revision",
              )
                .bind(
                  packed,
                  new Date().toISOString(),
                  user.id,
                  kind,
                  body.revision,
                )
                .first()
            : null);
        return updated
          ? json({ revision: updated.revision })
          : json(
              { error: "Sync changed on another device. Retry to merge." },
              409,
            );
      }
      // Clem is free: every signed-in account that is not suspended has access.
      const active = !suspended;
      if (path === "/entitlement") {
        await recordActivity(env, user);
        if (suspended)
          return json({
            active: false,
            reason: "suspended",
            message: suspended.reason,
            until: suspended.until,
          });
        // Two-step by email is on and this sign-in has not passed it (or its 12 hours are up): the app asks for the
        // emailed code before opening, as it does for an authenticator.
        if (!emailOk) return json({ active: false, reason: "email_mfa" });
        if (grant) return json({ active, reason: "owner" });
        const [comp, rows] = await Promise.all([complimentary(env, user.id), subscriptionsFor(env, user.id)]);
        return json({
          active,
          reason: comp ? "complimentary" : hasActiveSubscription(rows) ? "subscription" : "free",
        });
      }
      if (path === "/username") {
        if (!(await limit(env, "username:" + user.id, 30)))
          return json({ error: "Try again shortly." }, 429);
        // Any lab product claims or changes the account's username here.
        if (request.method === "POST")
          return json(await claimUsername(env, user.id, (await readJson(request)).username));
        const username = normalizeUsername(
          new URL(request.url).searchParams.get("value"),
        );
        if (!validUsername(username))
          return json({ available: false, valid: false });
        const found = await env.DB.prepare(
          "SELECT user_id FROM desktop_profiles WHERE username=?",
        )
          .bind(username)
          .first();
        return json({
          available: !found || found.user_id === user.id,
          valid: true,
        });
      }
      if (path === "/profile") {
        if (request.method === "GET") {
          const row = await env.DB.prepare(
            "SELECT * FROM desktop_profiles WHERE user_id=?",
          )
            .bind(user.id)
            .first();
          // A username chosen in any lab product already counts, so Clem's first setup step is skipped.
          return json(
            row
              ? {
                  step: row.username ? Math.max(row.setup_step, 1) : row.setup_step,
                  username: row.username || "",
                  displayName: row.display_name,
                  memory: !!row.memory,
                }
              : { step: 0, username: "", displayName: "", memory: true },
          );
        }
        const body = await readJson(request),
          username = normalizeUsername(body.username);
        if (
          !validUsername(username) ||
          typeof body.displayName !== "string" ||
          body.displayName.length > 80 ||
          !Number.isInteger(body.step) ||
          body.step < 0 ||
          body.step > 4 ||
          typeof body.memory !== "boolean"
        )
          return json({ error: "Invalid setup information" }, 400);
        const before = await env.DB.prepare(
          "SELECT username FROM desktop_profiles WHERE user_id=?",
        )
          .bind(user.id)
          .first();
        try {
          await env.DB.prepare(
            "INSERT INTO desktop_profiles(user_id,username,display_name,setup_step,memory) VALUES(?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET username=excluded.username,display_name=excluded.display_name,setup_step=excluded.setup_step,memory=excluded.memory",
          )
            .bind(
              user.id,
              username,
              body.displayName.trim(),
              body.step,
              body.memory ? 1 : 0,
            )
            .run();
        } catch (error) {
          if (String(error).includes("UNIQUE"))
            return json(
              { error: "That username was just taken. Choose another." },
              409,
            );
          throw error;
        }
        if (before?.username !== username)
          await mirrorUsername(env, user.id, username);
        return json({ ok: true });
      }
      if (path === "/checkout" && request.method === "POST") {
        if (suspended)
          return json({ error: "This account is suspended. Contact support@m4labs.xyz." }, 403);
        if (active) return json({ error: "You already have access." }, 409);
        if (!env.LEMON_API_KEY || !env.LEMON_STORE_ID || !env.LEMON_VARIANT_ID)
          return json(
            { error: "Payments are not configured yet. Your setup is saved." },
            503,
          );
        const profile = await env.DB.prepare(
          "SELECT setup_step FROM desktop_profiles WHERE user_id=?",
        )
          .bind(user.id)
          .first();
        if (!profile || profile.setup_step < 3)
          return json({ error: "Complete desktop setup first." }, 409);
        if (!(await limit(env, "checkout:" + user.id, 3)))
          return json({ error: "Wait before retrying checkout." }, 429);
        const pending = await env.DB.prepare(
          "SELECT url FROM desktop_checkouts WHERE user_id=? AND expires_at>? AND url IS NOT NULL ORDER BY expires_at DESC LIMIT 1",
        )
          .bind(user.id, new Date().toISOString())
          .first();
        if (pending) return json({ url: pending.url });
        const variant = await lemon(env, "variants/" + env.LEMON_VARIANT_ID),
          v = variant.data.attributes;
        if (
          !v.is_subscription ||
          v.interval !== "month" ||
          v.interval_count !== 1 ||
          v.price !== 200
        )
          throw Error(
            "Configure the $2 monthly variant before enabling checkout.",
          );
        const store = await lemon(env, "stores/" + env.LEMON_STORE_ID);
        if (store.data.attributes.currency !== "USD")
          throw Error("Checkout store must use USD.");
        const id = crypto.randomUUID(),
          expires = new Date(Date.now() + 30 * 60000).toISOString();
        await env.DB.prepare(
          "INSERT INTO desktop_checkouts(id,user_id,expires_at) VALUES(?,?,?)",
        )
          .bind(id, user.id, expires)
          .run();
        const result = await lemon(env, "checkouts", {
          data: {
            type: "checkouts",
            attributes: {
              custom_price: 200,
              test_mode: env.LEMON_TEST_MODE === "true",
              expires_at: expires,
              product_options: {
                enabled_variants: [Number(env.LEMON_VARIANT_ID)],
                redirect_url: "https://clem.m4labs.xyz/#/desktop-return",
              },
              checkout_options: { skip_trial: true },
              checkout_data: { email: user.email, custom: { checkout_id: id } },
            },
            relationships: {
              store: { data: { type: "stores", id: env.LEMON_STORE_ID } },
              variant: { data: { type: "variants", id: env.LEMON_VARIANT_ID } },
            },
          },
        });
        const url = result.data.attributes.url;
        await env.DB.prepare("UPDATE desktop_checkouts SET url=? WHERE id=?")
          .bind(url, id)
          .run();
        return json({ url });
      }
      return json({ error: "Not found" }, 404);
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message, ...(error.code && { code: error.code }) }, error.status);
      // What failed and where, never who or what they sent.
      console.error("Account request failed", request.method, new URL(request.url).pathname.split("/").slice(0, 3).join("/"), error?.message);
      return json(
        {
          error:
            "Account service could not complete this request. Your existing data is unchanged.",
        },
        503,
      );
    }
}
