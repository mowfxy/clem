// Shared helpers for the account Worker and its route modules.
export const allowedOrigins = new Set([
  "https://admin.m4labs.xyz",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
]);

export function corsHeaders(request) {
  const origin = request?.headers.get("Origin");
  if (!origin || !allowedOrigins.has(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

export const json = (data, status = 200) =>
  Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });

export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** A request's text, at most `max` characters: reading stops as soon as it is certainly more, whatever length the sender
 *  claimed, so an oversized body never fills this Worker's memory. */
export async function readText(request, max, tooLarge = "Request is too large.") {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let raw = "", done = false;
  while (!done && raw.length <= max) {
    const part = await reader.read();
    done = part.done;
    raw += decoder.decode(part.value, { stream: !done });
  }
  if (raw.length <= max) return raw;
  await reader.cancel().catch(() => {});
  throw new HttpError(413, tooLarge);
}

/** Reads a bounded JSON body; route handlers never see oversized or malformed payloads. */
export async function readJson(request, max = 64000) {
  const raw = await readText(request, max);
  try {
    const value = JSON.parse(raw || "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) throw Error();
    return value;
  } catch {
    throw new HttpError(400, "Invalid request body.");
  }
}

/** The per-IP and per-person limits every request passes: Cloudflare's rate-limiting binding (`binding`, set up in
 *  account.wrangler.jsonc with the same numbers) when the Worker has it, which costs no D1 writes (they were two of
 *  every request's writes); else the D1 counter below. */
export async function limitFast(env, binding, key, max) {
  const rl = env[binding];
  if (rl?.limit) {
    try { return (await rl.limit({ key })).success; } catch { /* the D1 counter instead */ }
  }
  return limit(env, key, max);
}

export async function limit(env, key, max) {
  const now = Math.floor(Date.now() / 60000);
  const row = await env.DB.prepare(
    "INSERT INTO desktop_rate_limits(key,count,expires) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN expires<? THEN 1 ELSE count+1 END,expires=excluded.expires RETURNING count",
  )
    .bind(key, now, now)
    .first();
  return row.count <= max;
}

export async function lemon(env, path, body, method) {
  const r = await fetch("https://api.lemonsqueezy.com/v1/" + path, {
    method: method || (body ? "POST" : "GET"),
    headers: {
      Authorization: "Bearer " + env.LEMON_API_KEY,
      Accept: "application/vnd.api+json",
      "Content-Type": "application/vnd.api+json",
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw Error("Payment provider unavailable.");
  return r.json();
}

export const now = () => new Date().toISOString();

export function text(value, max, { required = true, min = 1 } = {}) {
  if (typeof value !== "string") {
    if (!required && (value === undefined || value === null)) return "";
    throw new HttpError(400, "Invalid text field.");
  }
  const trimmed = value.trim();
  if ((required && trimmed.length < min) || trimmed.length > max)
    throw new HttpError(400, `Enter between ${min} and ${max} characters.`);
  return trimmed;
}
