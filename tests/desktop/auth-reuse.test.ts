import { test } from "node:test";
import assert from "node:assert/strict";
import { DesktopAuth } from "../../desktop/auth.ts";

/** A sign-in whose server check can be counted and made to reject. */
function signedIn() {
  const calls = { getUser: 0 };
  let reject = false;
  const auth = new DesktopAuth({} as any, { url: "", key: "", service: "" });
  auth.client = {
    auth: {
      getSession: async () => ({ data: { session: { access_token: "t1", user: { id: "u1" } } }, error: null }),
      getUser: async () => { calls.getUser++; return reject ? { data: { user: null }, error: { message: "invalid JWT", status: 401 } } : { data: { user: { id: "u1" } }, error: null }; },
      mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: "aal1", nextLevel: "aal1" }, error: null }) },
    },
  } as any;
  return { auth, calls, age: (ms: number) => { (auth as any).verified.at = Date.now() - ms; }, rejectNext: () => { reject = true; } };
}

test("a chat message reuses a sign-in checked minutes ago and has it checked again beside the answer", async () => {
  const { auth, calls, age, rejectNext } = signedIn();
  assert.equal((await auth.user(true, false, 10 * 60_000))?.id, "u1");
  assert.equal(calls.getUser, 1);
  // Within a minute nothing is asked again.
  await auth.user(true, false, 10 * 60_000);
  assert.equal(calls.getUser, 1);
  // Five minutes later the message goes at once; the server is asked beside it.
  age(5 * 60_000);
  rejectNext();
  assert.equal((await auth.user(true, false, 10 * 60_000))?.id, "u1");
  await new Promise((done) => setTimeout(done, 10));
  assert.equal(calls.getUser, 2);
  // The server rejected the sign-in: the next request is checked again and fails.
  assert.equal(await auth.user(true, false, 10 * 60_000), null);
  assert.equal(calls.getUser, 3);
});

test("other requests still check a sign-in older than a minute before they run", async () => {
  const { auth, calls, age } = signedIn();
  await auth.user();
  age(5 * 60_000);
  await auth.user();
  assert.equal(calls.getUser, 2);
  // A security action always asks the server.
  await auth.user(true, true, 10 * 60_000);
  assert.equal(calls.getUser, 3);
});

test("the email-code proof is kept for its own sign-in session and sent to the account service until it runs out", async () => {
  const store = new Map<string, unknown>();
  const vault = { read: async (k: string, fallback: unknown) => (store.has(k) ? store.get(k) : fallback), write: async (k: string, v: unknown) => { store.set(k, v); } };
  const jwt = (claims: object) => "h." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".s";
  let token = jwt({ session_id: "sess-1" });
  const auth = new DesktopAuth(vault as any, { url: "", key: "", service: "https://accounts.test" });
  auth.client = { auth: {
    getSession: async () => ({ data: { session: { access_token: token, user: { id: "u1" } } }, error: null }),
    getUser: async () => ({ data: { user: { id: "u1" } }, error: null }),
    mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: "aal1", nextLevel: "aal1" }, error: null }) },
  } } as any;
  const sent: (string | null)[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init: { headers: Record<string, string> }) => { sent.push(init.headers["X-Clem-Email-Proof"] ?? null); return Response.json({}); }) as typeof fetch;
  try {
    const soon = Math.floor(Date.now() / 1000) + 3600, proof = soon + "." + "c".repeat(64);
    await auth.keepEmailProof(token, "not a proof");
    await auth.cloud("/sync/notes");
    await auth.keepEmailProof(token, proof);
    await auth.cloud("/sync/notes");
    // Another sign-in (another session) does not carry this session's proof.
    token = jwt({ session_id: "sess-2" });
    await auth.cloud("/sync/notes");
    // An expired proof is not sent.
    token = jwt({ session_id: "sess-1" });
    await auth.keepEmailProof(token, (Math.floor(Date.now() / 1000) - 5) + "." + "d".repeat(64));
    await auth.cloud("/sync/notes");
    assert.deepEqual(sent, [null, proof, null, null]);
    // Signing out forgets it.
    await auth.keepEmailProof(token, proof);
    await auth.forget();
    assert.equal(store.get("email-proof"), null);
  } finally { globalThis.fetch = realFetch; }
});
