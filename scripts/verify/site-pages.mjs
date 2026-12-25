// The public site's pages: signed out, the download page (and every address that ends on it) shows no account controls;
// with the release details unreachable it says so, offers Try again and still links the download; and on a phone the Menu
// button holds all four links. Leaving the window drops a button's focus, never a field's.
import { chromium } from "@playwright/test";
import { createServer } from "vite";
import assert from "node:assert/strict";

const server = await createServer({ server: { host: "127.0.0.1", port: 5244, strictPort: true }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch();
const release = { version: "9.9.9", url: "https://example.com/Clem-9.9.9.exe", signed: false, sha256: "a".repeat(64), size: 123_400_000, released: "2026-12-01" };
const open = async (hash, { up = true, width = 1280 } = {}) => {
  const page = await browser.newPage({ viewport: { width, height: 860 } }), state = { up, asked: 0 };
  await page.route("**/desktop-release.json", (r) => { state.asked++; return state.up ? r.fulfill({ json: release }) : r.fulfill({ status: 503, body: "" }); });
  await page.route("**/api/**", (r) => r.fulfill({ status: 401, json: { error: "Sign in." } }));
  await page.goto("http://127.0.0.1:5244/" + hash);
  return { page, state };
};
try {
  // BUG-036
  for (const hash of ["#/download", "#/app", "#/desktop-return", "#/nothing-here"]) {
    const { page } = await open(hash);
    await page.locator(".cs-facts").getByText("9.9.9 preview").waitFor({ timeout: 30000 });
    await page.waitForTimeout(500);
    assert.equal(await page.getByText("Checking your sign-in…").count(), 0);
    assert.equal(await page.locator("input[type=password], .cs-account-panel").count(), 0, hash + " shows no account controls");
    assert.doesNotMatch(await page.locator("#cs-main").innerText(), /password|sessions|two-factor|authenticator|sign out|delete (my|your) account/i, hash);
    await page.close();
  }

  // BUG-352
  const { page, state } = await open("#/download", { up: false });
  const said = page.locator(".cs-fetch-error");
  await said.waitFor({ timeout: 30000 });
  assert.match(await said.innerText(), /couldn’t load the details/);
  const link = page.locator(".cs-page-head a", { hasText: "Download for Windows" });
  assert.equal(await link.getAttribute("href"), "/download/windows", "the download does not wait for its details");
  assert.ok(await link.isVisible());
  assert.match(await said.locator("a").getAttribute("href"), /^https:\/\/github\.com\/.+\/releases$/);
  const before = state.asked;
  await said.getByRole("button", { name: "Try again" }).click();
  await page.waitForTimeout(400);
  assert.ok(state.asked > before, "asked again"); await said.waitFor();
  state.up = true;
  await said.getByRole("button", { name: "Try again" }).click();
  await page.locator(".cs-facts").getByText("9.9.9 preview").waitFor();
  assert.equal(await said.count(), 0);
  await page.close();

  // BUG-354
  const phone = (await open("#/", { width: 375 })).page;
  const menu = phone.getByRole("button", { name: "Menu" }), nav = phone.locator("#cs-site-nav");
  await menu.waitFor({ timeout: 30000 });
  assert.equal(await nav.isVisible(), false, "folded until asked for");
  await menu.click();
  await phone.waitForTimeout(500);
  const links = nav.getByRole("link");
  assert.deepEqual(await links.allInnerTexts(), ["Features", "Releases", "About", "Support"]);
  for (const one of await links.all()) {
    const box = await one.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= 375 && box.height > 0, "inside the phone's screen: " + (await one.innerText()));
    assert.ok(await one.evaluate((el) => { const b = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)); }), "not covered");
  }
  await links.last().click();
  await phone.waitForFunction(() => location.hash === "#/support");
  assert.equal(await nav.isVisible(), false, "closed again on the page it opened");
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  // BUG-333: leaving the window drops the focus a click left on a button (Chromium would ring it on return); a field
  // keeps it, and the keyboard still shows where it is.
  const window_ = (await open("#/login")).page;
  await window_.locator("input").first().waitFor({ timeout: 30000 });
  const focused = () => window_.evaluate(() => document.activeElement?.tagName);
  const leave = () => window_.evaluate(() => { window.dispatchEvent(new Event("blur")); window.dispatchEvent(new Event("focus")); });
  await window_.locator("input").first().click(); await leave();
  assert.equal(await focused(), "INPUT", "typing goes on where it was");
  await window_.evaluate(() => document.querySelector("button:not([disabled]), a[href]").focus()); await leave();
  assert.equal(await focused(), "BODY"); assert.equal(await window_.locator(":focus-visible").count(), 0, "no ring on the last button");
  await window_.keyboard.press("Tab");
  const ring = await window_.evaluate(() => { const el = document.querySelector(":focus-visible"), s = el && getComputedStyle(el); return el && { tag: el.tagName, shown: (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== "none" }; });
  assert.ok(ring?.shown, "Tab still shows a ring: " + JSON.stringify(ring));
  await window_.close();
  console.log("PASS focus after leaving the window, signed-out download page, unreachable release details, phone menu");
} finally {
  await browser.close();
  await server.close();
}
