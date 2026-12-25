import { idleEngine } from "./fixture-engine.mjs";
import { chromium } from "@playwright/test";
import { createServer } from "vite";
import assert from "node:assert/strict";
const server = await createServer({
  server: { host: "127.0.0.1", port: 5198, strictPort: true },
});
await server.listen();
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({
    viewport: { width: 1000, height: 720 },
  });
  await page.addInitScript(idleEngine);
  await page.addInitScript(() => {
    let state = {
      configured: true,
      user: { id: "fixture", email: "fixture@example.test", name: "" },
      setup: { step: 0, username: "", displayName: "", memory: true },
      entitlement: { active: true, reason: "free" },
    };
    window.clemDesktop = {
      onAuth: () => () => {},
      onChat: () => () => {},
      onAttachment: () => () => {},
      invoke: async (r) => {
        if (r.action === "status") return structuredClone(state);
        if (r.action === "username") return { valid: true, available: true };
        if (r.action === "setup") {
          state.setup = { ...r };
          return state;
        }
        // Every provider's status comes back empty (a CLI that says nothing, an engine still starting).
        if (/^(claude|grok|antigravity)Status$|^(providerAccounts|aiDetect)$/.test(r.action)) return window.emptyStatus;
        if (r.action === "checkout") throw Error("Clem is free; setup must never open checkout.");
      },
    };
  });
  await page.goto("http://127.0.0.1:5198/");
  const art=page.locator('.setup-idle-art svg');
  assert.equal(await page.getByRole("button",{name:/illustration/i}).count(),0);
  const before=await art.innerHTML();await page.waitForTimeout(900);assert.notEqual(await art.innerHTML(),before);
  await page.getByLabel("Username", { exact: true }).fill("test_name");
  await page.getByText("Available", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByLabel("Display name").fill("Test Person");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("radio", { name: /Start fresh/ }).check();
  await page.getByRole("progressbar", { name: "Step 3 of 4" }).waitFor();
  assert.equal(await page.getByText("$2").count(), 0, "no plan step");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  assert.equal(await page.getByRole("radio", { name: /Remember/ }).isChecked(), false);
  assert.ok(await page.getByRole("radio", { name: /Start fresh/ }).isChecked());
  // The last step connects an AI; the workspace opens only once one is connected.
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("progressbar", { name: "Step 4 of 4" }).waitFor();
  // With nothing known about any AI the step still offers all four; it went blank.
  for (const nothing of [undefined, null, {}]) {
    await page.evaluate((v) => { window.emptyStatus = v; }, nothing);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.locator(".first-ai-row").first().waitFor({ timeout: 5000 }).catch(() => assert.fail(`the AI step is blank when the status is ${nothing}`));
    assert.deepEqual((await page.locator(".first-ai-row h3").allTextContents()).sort(), ["ChatGPT", "Claude", "Gemini", "Grok"]);
    assert.equal(await page.locator(".first-ai-row .first-ai-action button:enabled").count(), 4, "each with its button");
  }
  const finish = page.locator(".setup-finish");
  assert.ok(await finish.isDisabled(), "needs a connected AI first");
  assert.equal(await finish.isVisible(), false, "stays out of sight until an AI is connected");
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(
    await page
      .locator(".setup-card")
      .evaluate((e) => getComputedStyle(e).animationName),
    "none",
  );
  await page.setViewportSize({ width: 420, height: 680 });
  await page.screenshot({path:"artifacts/setup-idle-updated.png"});
  const bounds = await page.locator(".setup-card").boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 420);
  // ---------- The website's sign-in page ----------
  for (const theme of ["dark", "light"]) {
    const context = await browser.newContext({ viewport: { width: 1000, height: 820 }, colorScheme: theme }), site = await context.newPage();
    let refuse = false;
    await site.route("**/api/supabase/config", (r) => r.fulfill({ json: { url: "https://auth.example.test", key: "public-key" } }));
    await site.route("https://auth.example.test/**", (r) => {
      const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
      if (r.request().method() === "OPTIONS") return r.fulfill({ status: 200, headers });
      return refuse ? r.fulfill({ status: 429, headers, json: { code: "over_email_send_rate_limit", message: "Email rate limit exceeded" } }) : r.fulfill({ headers, json: {} });
    });
    await site.addInitScript((t) => { try { localStorage.setItem("clem-theme", t); } catch {} }, theme);
    await site.goto("http://127.0.0.1:5198/#/login");
    // "or" between two rules has nothing painted behind it: a patch there showed as a dark band across the line.
    const or = site.locator(".login-divider span");
    await or.waitFor({ timeout: 15000 });
    const paint = await or.evaluate((e) => [e, e.parentElement].map((x) => { const s = getComputedStyle(x); return [s.backgroundColor, s.backgroundImage, s.backdropFilter, s.boxShadow]; }));
    assert.deepEqual(paint, Array(2).fill(["rgba(0, 0, 0, 0)", "none", "none", "none"]), `${theme}: nothing behind "or"`);
    // A "send it again" that is refused says so beside the button, out loud, and the button offers another try.
    await site.getByRole("button", { name: "Forgot password?" }).click();
    await site.getByLabel("Email").fill("sam@example.test");
    await site.getByRole("button", { name: "Send link" }).click();
    await site.getByRole("heading", { name: "Check your inbox." }).waitFor();
    assert.equal(await site.getByRole("alert").filter({ hasText: /./ }).count(), 0);
    refuse = true;
    await site.getByRole("button", { name: "send it again" }).click();
    const alert = site.getByRole("alert").filter({ hasText: "Couldn’t send it again" });
    await alert.waitFor({ timeout: 5000 }).catch(() => assert.fail(`${theme}: a refused resend says nothing`));
    assert.match(await alert.innerText(), /Email rate limit exceeded/);
    const again = site.getByRole("button", { name: "try again" }), [a, b] = [await alert.boundingBox(), await again.boundingBox()];
    assert.ok(Math.abs(a.y - b.y) < 80, "the error is by the button");
    refuse = false;
    await again.click();
    await site.getByRole("button", { name: "send it again" }).waitFor();
    assert.equal(await site.getByRole("alert").filter({ hasText: /./ }).count(), 0, "gone once it went through");
    await context.close();
  }
  console.log(
    "Setup UI verified with mocked account: four free steps (the last connects an AI), no plan or checkout, saved choice, Back, narrow layout and reduced motion.",
  );
} finally {
  await browser.close();
  await server.close();
}
