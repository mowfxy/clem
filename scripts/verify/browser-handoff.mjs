// Coming back to Clem's website from somewhere else in the browser: the app's own sign-in handed to its local server,
// a Google sign-in started on the admin site, and one started on the way to connecting Google Drive. The website is the
// real one from this checkout, answered under its own addresses; the account service and Google are made up.
//   node scripts/verify/browser-handoff.mjs
import { chromium } from "@playwright/test";
import { browserLogin } from "../../desktop/browser-login.ts";
import assert from "node:assert/strict";
import { createServer } from "vite";
const flow = await browserLogin(
  async (tokens) => assert.equal(tokens.access_token, "fixture-access"),
  () => {},
);
const callback = new URLSearchParams(new URL(flow.url).hash.split("?")[1]).get(
  "callback",
);
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.route("https://clem.m4labs.xyz/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>Handoff test</title>",
    }),
  );
  await page.goto("https://clem.m4labs.xyz/");
  let origin;
  page.on("request", (r) => {
    if (r.url() === callback) origin = r.headers().origin;
  });
  await page.evaluate((callback) => {
    const form = document.createElement("form");
    form.method = "POST";
    form.action = callback;
    for (const [name, value] of Object.entries({
      state: new URL(callback).pathname.split("/").at(-1),
      access_token: "fixture-access",
      refresh_token: "fixture-refresh",
    })) {
      const input = document.createElement("input");
      input.name = name;
      input.value = value;
      form.append(input);
    }
    document.body.append(form);
    form.submit();
  }, callback);
  await page.waitForURL(callback);
  await page.getByText("You’re signed in.").waitFor();
  console.log(JSON.stringify({ origin, success: true }));
} finally {
  flow.stop();
}

// ---------- The website, under its own addresses ----------
const PORT = Number(process.env.CLEM_CHECK_PORT) || 5243, AUTH = "https://auth.example.test";
const server = await createServer({ server: { host: "127.0.0.1", port: PORT, strictPort: true, hmr: false }, logLevel: "silent", optimizeDeps: { entries: ["src/main.tsx"] } });
await server.listen();
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url"), hour = Math.floor(Date.now() / 1000) + 3600;
const user = { id: "u1", aud: "authenticated", email: "sam@example.test", factors: [], app_metadata: {}, user_metadata: {} };
const session = { access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: "u1", exp: hour, aal: "aal1", session_id: "s1" })}.c2ln`, refresh_token: "r1", token_type: "bearer", expires_in: 3600, expires_at: hour, user };
/** A browser profile of its own. `asked`: what reached the account service, the site's API and Google's page. */
async function profile() {
  const context = await browser.newContext(), asked = [];
  await context.route("https://*.m4labs.xyz/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith("/api/")) {
      asked.push(url.host + url.pathname + url.search);
      if (url.pathname === "/api/supabase/config") return route.fulfill({ json: { url: AUTH, key: "public-key" } });
      if (url.pathname === "/api/supabase/session") return route.fulfill({ json: { ok: true } });
      if (url.pathname === "/api/drive/connect") return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Google Drive</title>" });
      return route.fulfill({ status: 404, json: { error: "Not in this check." } });
    }
    const page = await route.fetch({ url: `http://127.0.0.1:${PORT}${url.pathname}${url.search}`, headers: { ...route.request().headers(), host: `127.0.0.1:${PORT}` } });
    return route.fulfill({ response: page });
  });
  await context.route(AUTH + "/**", (route) => {
    const url = new URL(route.request().url());
    asked.push(url.host + url.pathname + url.search);
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 200, headers: cors });
    if (url.pathname.endsWith("/authorize")) return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Google</title>" });
    if (url.pathname.endsWith("/token")) return route.fulfill({ headers: cors, json: session });
    return route.fulfill({ headers: cors, json: user });
  });
  return { context, asked, exchanges: () => asked.filter((a) => a.includes("/token?grant_type=pkce")).length };
}
try {
  // The dev server prepares the site's packages on the first visit, on its own address.
  { const warm = await browser.newPage(); for (const at of ["#/login", "#/admin"]) { await warm.goto(`http://127.0.0.1:${PORT}/${at}`); await warm.waitForTimeout(6000); await warm.reload(); await warm.waitForTimeout(1500); } await warm.close(); }

  // A sign-in started on admin.m4labs.xyz that Google returned to the main site goes back to the admin site, code and
  // all: only the admin site can use it, so neither client on the main site may spend it (it ended on "This link has expired").
  {
    const { context, asked, exchanges } = await profile(), page = await context.newPage();
    await context.addCookies([{ name: "m4labs_admin_oauth", value: "1", domain: ".m4labs.xyz", path: "/", secure: true, sameSite: "Lax" }]);
    await page.goto("https://clem.m4labs.xyz/?code=admin-code");
    await page.waitForURL((u) => u.host === "admin.m4labs.xyz", { timeout: 15000 });
    await page.waitForTimeout(3000);
    assert.equal(exchanges(), 0, "the code was not spent on the way: " + asked.join(" "));
    assert.equal(await page.getByText("This link has expired").count(), 0, "no expired-link page");
    assert.ok(!(await context.cookies()).some((c) => c.name === "m4labs_admin_oauth"), "handed over once");
    await context.close();
  }
  // A ?code= that lands on the admin site itself is the admin client's: started there, it is exchanged there and signs in.
  {
    const { context, asked, exchanges } = await profile(), page = await context.newPage();
    await page.goto("https://admin.m4labs.xyz/");
    await page.getByRole("button", { name: /Google/ }).click();
    await page.waitForURL(AUTH + "/**");
    await page.goto("https://admin.m4labs.xyz/?code=admin-code");
    for (let i = 0; i < 100 && !exchanges(); i++) await page.waitForTimeout(100);
    await page.waitForTimeout(1000);
    // Once in the built site; React's development mode, used here, mounts the page twice.
    assert.ok([1, 2].includes(exchanges()), "exchanged by the admin client: " + asked.join(" "));
    assert.equal(await page.getByText("This link has expired").count(), 0, "no expired-link page");
    assert.ok(!asked.some((a) => a.includes("/api/supabase/session")), "the app's own client stayed out of it");
    await context.close();
  }
  // Without the admin cookie a code on the main site is the main site's own.
  {
    const { context } = await profile(), page = await context.newPage();
    await page.goto("https://clem.m4labs.xyz/?code=other-code");
    await page.waitForTimeout(3000);
    assert.equal(new URL(page.url()).host, "clem.m4labs.xyz");
    await context.close();
  }
  // Connecting Drive while signed out: sign in with Google, come back in a tab that never saw the first page, and Drive
  // opens for the same account (it stopped at "You're in.").
  for (const pick of ["", "&pick=files&request=pick-request-0001"]) {
    const { context, asked } = await profile(), account = "11111111-1111-4111-8111-111111111111", first = await context.newPage();
    await first.goto(`https://clem.m4labs.xyz/#/drive-connect?account=${account}${pick}`);
    await first.getByRole("button", { name: "Continue with Google" }).click();
    await first.waitForURL(AUTH + "/**");
    await first.close();
    const back = await context.newPage();
    await back.goto("https://clem.m4labs.xyz/?code=drive-code");
    await back.waitForURL((u) => u.pathname === "/api/drive/connect", { timeout: 15000 }).catch(() => assert.fail("Drive never opened; the page says: " + asked.join(" ")));
    assert.equal(new URL(back.url()).search, `?desktop=1&account=${account}${pick}`);
    // Used once: signing in again later goes to the app, not back to Drive.
    assert.equal(await back.evaluate(() => localStorage.getItem("clem-drive-return")), null);
    await context.close();
  }
  console.log("browser handoff: admin sign-ins go back to the admin site, and a Drive connection survives signing in");
} finally {
  await browser.close();
  await server.close();
}
