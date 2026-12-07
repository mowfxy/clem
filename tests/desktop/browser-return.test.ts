import test from "node:test";
import assert from "node:assert/strict";
import {
  rememberDesktopReturn,
  returnToDesktop,
  hasDesktopReturn,
} from "../../src/desktop-signin.ts";
test("browser stores only expiring callback metadata and submits tokens in POST fields, with the email-code proof", async () => {
  const store = new Map<string, string>();
  const callback = "http://127.0.0.1:12345/signin/" + "a".repeat(64);
  const inputs: any[] = [];
  let submitted = false;
  const form: any = {
    append: (input: any) => inputs.push(input),
    submit: () => {
      submitted = true;
    },
  };
  Object.assign(globalThis, {
    location: {
      hash: "#/desktop-signin?callback=" + encodeURIComponent(callback),
    },
    sessionStorage: {
      setItem: (k: string, v: string) => store.set(k, v),
      getItem: (k: string) => store.get(k),
      removeItem: (k: string) => store.delete(k),
    },
    document: {
      createElement: (tag: string) => (tag === "form" ? form : {}),
      body: { append: () => {} },
    },
  });
  const proof = "1900000000." + "b".repeat(64);
  const realFetch = globalThis.fetch;
  let answer: unknown = { proof };
  globalThis.fetch = (async (url: string) => { assert.equal(url, "/api/security/email/proof"); return Response.json(answer); }) as typeof fetch;
  const settle = async () => { for (let i = 0; i < 20 && !submitted; i++) await new Promise((r) => setTimeout(r, 5)); };
  try {
  rememberDesktopReturn();
  assert.ok(hasDesktopReturn());
  assert.ok(
    returnToDesktop({
      access_token: "test-access",
      refresh_token: "test-refresh",
    } as any),
  );
  await settle();
  assert.equal(form.method, "POST");
  assert.equal(form.action, callback);
  assert.ok(submitted);
  assert.deepEqual(
    inputs.map((i) => [i.name, i.value]),
    [["state", "a".repeat(64)], ["access_token", "test-access"], ["refresh_token", "test-refresh"], ["email_proof", proof]],
  );
  assert.equal(store.size, 0);
  assert.equal(hasDesktopReturn(), false);
  (globalThis as any).location.hash =
    "#/desktop-signin?callback=" + encodeURIComponent("https://evil.example/");
  assert.throws(rememberDesktopReturn);
  // Two-step off (or an answer that is not a proof): the sign-in goes without one.
  for (const value of [{ proof: null }, { proof: "javascript:alert(1)" }]) {
    answer = value; inputs.length = 0; submitted = false;
    (globalThis as any).location.hash = "#/desktop-signin?callback=" + encodeURIComponent(callback);
    rememberDesktopReturn();
    assert.ok(returnToDesktop({ access_token: "a", refresh_token: "r" } as any));
    await settle();
    assert.ok(submitted);
    assert.deepEqual(inputs.map((i) => i.name), ["state", "access_token", "refresh_token"]);
  }
  } finally { globalThis.fetch = realFetch; }
});
