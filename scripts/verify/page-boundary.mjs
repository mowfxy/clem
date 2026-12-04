// A page that throws while drawing costs that page only (src/PageBoundary.tsx): the GUC hub is handed an answer in a
// shape it can't draw (as an older or half-updated engine might send), and the window keeps its sidebar, says so
// plainly, and is whole again on the next page. No engine, no sign-in: every request is answered here.
// Usage: node scripts/verify/page-boundary.mjs [out-dir]   (screenshot: page-boundary.png)
import { chromium } from "@playwright/test";
import { createServer } from "vite";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { mockLocalStorage } from "./fixture-local-storage.mjs";

const out = process.argv[2] || process.env.CLEM_SHOTS || "test-results/page-boundary";
await mkdir(out, { recursive: true });
const OWNER = "fixture-owner";
const server = await createServer({ server: { host: "127.0.0.1", port: 5236, strictPort: true }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch();
let failed = false;
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) failed = true; };
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 880 } });
  await page.addInitScript(() => {
    window.clemDesktop = {
      onAuth: () => () => {}, onChat: () => () => {}, onGuc: () => () => {},
      invoke: async (r) => {
        // The hub's overview in a shape it can't draw: no counts.
        if (r.action === "gucOverview") return { connected: true, counts: null, lastSync: Date.now() };
        if (r.action.startsWith("guc")) return null;
        if (r.action === "folders") return [];
        if (r.action === "memoryList") return { enabled: true, records: [] };
        if (r.action === "essentialSync") return { skills: r.skills, notes: r.notes };
        if (r.action === "providerAccounts") return { accounts: [], active: null, autoSwitch: false };
        return {};
      },
    };
  });
  await page.route("**/fixture", (r) => r.fulfill({ contentType: "text/html", body: '<!doctype html><div class="desktop-titlebar"></div><div class="desktop-content"><div id="root"></div></div><link rel="stylesheet" href="/src/type.css"><link rel="stylesheet" href="/src/style.css"><link rel="stylesheet" href="/src/revamp.css"><link rel="stylesheet" href="/src/production.css"><link rel="stylesheet" href="/src/popups.css"><link rel="stylesheet" href="/src/desktop/desktop.css">' }));
  await page.route("**/api/**", (r) => {
    const path = new URL(r.request().url()).pathname;
    return r.fulfill({ json: path.endsWith("auth/session") ? { user: { id: OWNER, email: "sam@example.com" }, auth: true } : path.endsWith("models") ? [] : {} });
  });
  await mockLocalStorage(page);
  await page.goto("http://127.0.0.1:5236/fixture");
  await page.evaluate(async () => {
    const { default: RefreshRuntime } = await import("/@react-refresh");
    RefreshRuntime.injectIntoGlobalHook(window);
    window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => (t) => t; window.__vite_plugin_react_preamble_installed__ = true;
    const store = await import("/src/store.ts");
    store.setStorageNamespace("fixture-owner");
    await store.saveState({ ...store.emptyState, chats: [{ id: "c1", title: "Interrupt latency", updated: Date.now(), messages: [{ id: "m1", role: "user", content: "How fast is an ISR?" }] }] });
    location.hash = "/app/guc";
    const { default: React } = await import("/node_modules/.vite/deps/react.js");
    const { default: ReactDOM } = await import("/node_modules/.vite/deps/react-dom_client.js");
    const { default: App } = await import("/src/App.tsx");
    ReactDOM.createRoot(document.getElementById("root")).render(React.createElement(App));
  });
  const fallback = page.getByText("This page couldn’t be shown.");
  await fallback.waitFor({ timeout: 20_000 }).catch(() => {});
  check(await fallback.isVisible(), "the broken page says it couldn't be shown");
  check(await page.locator(".sidebar").isVisible(), "the sidebar stays");
  await page.screenshot({ path: join(out, "page-boundary.png") });
  await page.getByRole("button", { name: "Back to your workspace" }).click();
  await page.waitForTimeout(600);
  check(!(await fallback.isVisible()), "the next page draws again");
  check(await page.locator(".workspace").isVisible(), "the workspace is back");
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
