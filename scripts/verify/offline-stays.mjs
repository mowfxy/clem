// A failed account check (a bad connection) after the workspace opened must not close it: closing it stopped every
// running answer and showed "Can't reach Clem" mid-answer. Opening Clem while offline still shows that screen.
import { idleEngine } from "./fixture-engine.mjs";
import { chromium } from "@playwright/test";
import { createServer } from "vite";
import assert from "node:assert/strict";
const server = await createServer({ server: { host: "127.0.0.1", port: 5199, strictPort: true } });
await server.listen();
const browser = await chromium.launch({ headless: true });
const open = async (startOffline) => {
  const page = await browser.newPage({ viewport: { width: 1100, height: 760 } });
  await page.addInitScript(idleEngine);
  await page.addInitScript((startOffline) => {
    const online = { active: true, reason: "free" }, offline = { active: false, reason: "offline" };
    window.fixture = { entitlement: startOffline ? offline : online, offline, online };
    window.clemDesktop = {
      onAuth: () => () => {}, onChat: () => () => {}, onAttachment: () => () => {}, onCapture: () => () => {}, onFolder: () => () => {}, onPack: () => () => {},
      invoke: async (r) => {
        if (r.action === "status") return { configured: true, user: { id: "fixture-owner", email: "sam@example.com", name: "Sam" }, setup: { step: 4, username: "sam", displayName: "Sam", memory: true }, entitlement: window.fixture.entitlement };
        if (r.action === "providerAccounts") return { accounts: [], active: null, autoSwitch: false };
        if (r.action === "essentialSync") return { skills: r.skills, notes: r.notes };
        return {};
      },
    };
  }, startOffline);
  await page.route("**/api/**", (r) => {
    const path = new URL(r.request().url()).pathname;
    if (path.includes("/api/local/")) return r.fallback();
    return r.fulfill({ json: path.endsWith("auth/session") ? { user: { id: "fixture-owner", email: "sam@example.com" }, auth: true } : path.endsWith("models") ? [] : {} });
  });
  await page.goto("http://127.0.0.1:5199/");
  return page;
};
try {
  const page = await open(false);
  // The workspace (App) is mounted: its own opening line, not the setup screen's.
  await page.locator("main.workspace-loading p, .workspace").first().waitFor({ timeout: 30000 });
  // The connection drops; the window regains focus and checks again.
  await page.evaluate(() => { window.fixture.entitlement = window.fixture.offline; window.dispatchEvent(new Event("focus")); });
  await page.waitForTimeout(1200);
  assert.equal(await page.getByText("Can’t reach Clem.").count(), 0, "a failed check keeps the open workspace");
  assert.equal(await page.locator(".desktop-setup").count(), 0);
  await page.evaluate(() => { window.fixture.entitlement = window.fixture.online; window.dispatchEvent(new Event("focus")); });
  await page.waitForTimeout(600);
  assert.equal(await page.locator(".desktop-setup").count(), 0);
  await page.close();

  const cold = await open(true);
  await cold.getByText("Can’t reach Clem.").waitFor({ timeout: 30000 });
  // BUG-337: hovered, pressed or not, "Try again" keeps its words readable on its own fill.
  const again = cold.getByRole("button", { name: "Try again" });
  const contrast = () => again.evaluate((el) => {
    const c = document.createElement("canvas"); c.width = c.height = 1;
    const ctx = c.getContext("2d", { willReadFrequently: true }), chain = [];
    for (let e = el; e; e = e.parentElement) chain.unshift(getComputedStyle(e).backgroundColor);
    // The button's own fill is a gradient: the words are measured against each of its colors.
    const fills = getComputedStyle(el).backgroundImage.match(/rgba?\([^)]*\)/g) || [null];
    const drawn = (...colors) => { ctx.fillStyle = "#000"; ctx.fillRect(0, 0, 1, 1); for (const c of colors) if (c) { ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); } return ctx.getImageData(0, 0, 1, 1).data; };
    const light = (p) => { const [r, g, b] = [...p].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    return Math.min(...fills.map((fill) => {
      const [a, b] = [light(drawn(...chain, fill)), light(drawn(...chain, fill, getComputedStyle(el).color))].sort((x, y) => y - x);
      return (a + 0.05) / (b + 0.05);
    }));
  });
  for (const colorScheme of ["light", "dark"]) {
    await cold.emulateMedia({ colorScheme }); await cold.mouse.move(2, 2); await cold.waitForTimeout(500);
    assert.ok(await contrast() >= 4.5, colorScheme + ", at rest: " + await contrast());
    await again.hover(); await cold.waitForTimeout(500);
    assert.ok(await contrast() >= 4.5, colorScheme + ", hovered: " + await contrast());
  }
  await cold.close();
  console.log("Offline check passed: the open workspace stays, a cold offline start still asks.");
} finally {
  await browser.close();
  await server.close();
}
