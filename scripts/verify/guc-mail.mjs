// The GUC hub's Mail tab against the real App and the real engine over a fake Exchange (tests/guc-fake.ts), under the
// app's own rules for frames and pictures (desktop/csp.ts): a designed message keeps its look, its links reach the
// browser, attachments open in the viewer, search and older pages come from the server, mark all works, and nothing of
// it is saved in the window's storage.
// Usage: node scripts/verify/guc-mail.mjs [out-dir]   (screenshots are mail-*.png)
import { chromium } from "@playwright/test";
import { createServer } from "vite";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { mockLocalStorage } from "./fixture-local-storage.mjs";
import { handoutPdf } from "./fixture-docs.mjs";
import { contentSecurityPolicy } from "../../desktop/csp.ts";
import { EWS_URL } from "../../core/guc/ews.ts";
import { Engine } from "../../desktop/engine/index.ts";
import { fakeGuc, fakeMailbox, host, noWait, site } from "../../tests/guc-fake.ts";

const out = process.argv[2] || process.env.CLEM_SHOTS || "test-results/guc-mail";
await mkdir(out, { recursive: true });
const OWNER = "fixture-owner", PORT = 5234;
const browser = await chromium.launch();
const pdf = Buffer.from(await handoutPdf(browser)).toString("base64");
const logo = await browser.newPage({ viewport: { width: 560, height: 90 } });
await logo.setContent('<body style="margin:0;background:#12355b;color:#fff;font:600 26px Georgia;display:grid;place-items:center;height:90px">German University in Cairo</body>');
const banner = (await logo.screenshot()).toString("base64"); await logo.close();

const html = `<html><head><style>p.MsoNormal{margin:0 0 10pt;font-family:Calibri,sans-serif;font-size:11pt}td{font-family:Calibri,sans-serif;font-size:11pt;padding:6px 10px}</style></head><body bgcolor="#ffffff">
<img src="cid:banner@guc" width="560"><p class="MsoNormal"><br>Dear students,</p><p class="MsoNormal">Kindly note that <b>CSEN 701 Quiz 2</b> is held as follows. The sheet is attached and on the <a href="https://cms.guc.edu.eg/apps/student/HomePageStn.aspx">CMS page</a>.</p>
<table border="1" cellspacing="0" style="border-collapse:collapse;border-color:#b9c4d0"><tr bgcolor="#dfe8f2"><td><b>Group</b></td><td><b>Hall</b></td><td><b>Time</b></td></tr><tr><td>T1 to T7</td><td>H14</td><td>10:00</td></tr><tr><td>T8 to T16</td><td>H18</td><td>11:45</td></tr></table>
<p class="MsoNormal"><br>Questions: <a href="mailto:salma@guc.edu.eg">salma@guc.edu.eg</a> or http://www.guc.edu.eg/contact.</p><script>parent.hacked = true</script><img src="https://example.com/footer.png" width="300" height="40"><p class="MsoNormal">Best regards,<br>Dr. Salma Hassan</p></body></html>`;
const now = Date.now(), at = (h) => new Date(now - h * 36e5).toISOString();
const inbox = [...Array.from({ length: 118 }, (_, i) => ({ id: "OLD" + i, subject: ["Library opening hours", "Career fair registration", "Bus schedule update", "Sports day sign-up"][i % 4] + " " + (118 - i), from: ["Student Affairs", "GUC Library", "Transportation Office"][i % 3], at: at(30 + (118 - i) * 9), body: "Dear students, please find the details of this announcement below and follow the instructions.", read: i < 112 })),
  { id: "NEW1", subject: "Room change for tomorrow's tutorial", from: "Omar Adel", at: at(3), body: "The tutorial moves to C7.203 tomorrow." },
  { id: "QUIZ", subject: "CSEN 701 Quiz 2: halls and timing", from: "Salma Hassan", at: at(1), html, preview: "Dear students, Kindly note that CSEN 701 Quiz 2 is held as follows.", files: [{ id: "F/1+xY==", name: "Quiz 2 revision sheet.pdf", type: "application/pdf", data: pdf }, { id: "F2", name: "banner.png", type: "image/png", data: banner, cid: "banner@guc" }] }];
const pages = site();
pages[EWS_URL] = fakeMailbox(inbox, { folders: { sentitems: [{ id: "S1", subject: "Medical excuse", from: "Student Name", at: at(50), body: "Attached.", read: true }] } });
const engine = await Engine.open(OWNER, host(), { http: fakeGuc(pages).http, sleep: noWait, memory: true, jobs: false });
await engine.connect("student.name", "secret");

const links = [], read = {
  gucOverview: () => engine.overview(), gucCourses: () => engine.courses(), gucTerm: () => engine.term(), gucLinks: () => engine.links(), gucNewCourses: () => engine.newCourses(), gucStatus: () => engine.status(),
  gucMailFolders: () => engine.mailbox.folders(), gucMailPage: (r) => engine.mailbox.page(r),
  gucMailOpen: async (r) => { const m = await engine.mailbox.open(r.id); if (m.opened) await engine.mailSeen([r.id]); return m; },
  gucMailReadAll: async (r) => { await engine.mailbox.readAll(r.folder); await engine.mailSeen("inbox"); return { ok: true }; },
  gucMailPictures: (r) => Object.fromEntries(r.urls.map((u) => [u, "data:image/png;base64," + banner])), gucMailLink: (r) => { links.push(r.url); return { ok: true }; },
};
const server = await createServer({ server: { host: "127.0.0.1", port: PORT, strictPort: true, fs: { strict: false } }, logLevel: "error" });
await server.listen();
let failed = false;
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) failed = true; };
// The app's policy, with scripts let in only as the dev server needs them.
const csp = contentSecurityPolicy("/").replace("script-src 'self'", "script-src 'self' 'unsafe-inline' 'unsafe-eval'").replace("connect-src 'self'", "connect-src 'self' ws:");

try {
  for (const theme of ["dark", "light"]) {
    for (const m of inbox) m.read = m.id.startsWith("OLD") && Number(m.id.slice(3)) < 112;
    const context = await browser.newContext({ viewport: { width: 1360, height: 900 } }), page = await context.newPage(), errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.exposeFunction("__guc", async (json) => { const r = JSON.parse(json); return JSON.stringify((await read[r.action]?.(r)) ?? null); });
    await page.addInitScript(({ theme }) => {
      try { localStorage.setItem("clem-theme", theme); } catch {}
      window.clemDesktop = {
        onAuth: () => () => {}, onChat: () => () => {}, onGuc: () => () => {},
        invoke: async (r) => r.action.startsWith("guc") ? JSON.parse(await window.__guc(JSON.stringify(r))) : r.action === "folders" ? [] : r.action === "memoryList" ? { enabled: true, records: [] } : r.action === "essentialSync" ? { skills: r.skills, notes: r.notes } : r.action === "providerAccounts" ? { accounts: [], active: null, autoSwitch: false } : {},
      };
    }, { theme });
    await page.route("**/fixture", (r) => r.fulfill({ contentType: "text/html", headers: { "Content-Security-Policy": csp }, body: '<!doctype html><div class="desktop-titlebar"></div><div class="desktop-content"><div id="root"></div></div>' + ["type", "style", "revamp", "production", "popups", "desktop/desktop"].map((f) => `<link rel="stylesheet" href="/src/${f}.css">`).join("") }));
    await page.route("**/api/**", (r) => { const path = new URL(r.request().url()).pathname; return path.includes("/api/local/") ? r.fallback() : r.fulfill({ json: path.endsWith("auth/session") ? { user: { id: OWNER, email: "sam@example.com" }, auth: true } : path.endsWith("models") ? [] : {} }); });
    await mockLocalStorage(page);
    await page.route("**/api/local/guc/mail-file/*", async (r) => { const id = r.request().url().split("/").at(-1).replace(/-/g, "+").replace(/_/g, "/"); const f = await engine.mailbox.file(id + "=".repeat((4 - id.length % 4) % 4)); return r.fulfill({ body: Buffer.from(f.data, "base64"), contentType: f.type }); });
    await page.goto(`http://127.0.0.1:${PORT}/fixture`);
    await page.evaluate(async () => {
      const { default: RefreshRuntime } = await import("/@react-refresh");
      RefreshRuntime.injectIntoGlobalHook(window);
      window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => (t) => t; window.__vite_plugin_react_preamble_installed__ = true;
      const store = await import("/src/store.ts"); store.setStorageNamespace("fixture-owner"); await store.saveState({ ...store.emptyState });
      location.hash = "/app/guc/mail";
      const { default: React } = await import("/node_modules/.vite/deps/react.js"), { default: ReactDOM } = await import("/node_modules/.vite/deps/react-dom_client.js"), { default: App } = await import("/src/App.tsx");
      ReactDOM.createRoot(document.getElementById("root")).render(React.createElement(App));
    });
    const shot = async (name) => { await page.waitForTimeout(500); await page.screenshot({ path: join(out, `mail-${name}-${theme}.png`) }); };
    const rows = page.locator(".guc-mail-row"), row = (text) => page.locator(".guc-mail-row", { hasText: text });
    await row("Quiz 2").waitFor({ timeout: 60_000 });
    await shot("list");

    // Older mail than the sync keeps, by scrolling.
    const scroller = await page.evaluateHandle(() => { let el = document.querySelector(".guc-mailbox"); while (el && !/(auto|scroll)/.test(getComputedStyle(el).overflowY)) el = el.parentElement; return el || document.scrollingElement; });
    for (let i = 0; i < 40 && !(await row("Library opening hours 118").count()); i++) { await scroller.evaluate((el) => { el.scrollTop = el.scrollHeight; }); await page.waitForTimeout(120); }
    check(await row("Library opening hours 118").count() === 1, `${theme}: scrolling reaches the oldest message`);
    const before = await scroller.evaluate((el) => el.scrollTop);
    await row("Library opening hours 118").click(); await page.locator(".guc-message iframe").waitFor();
    await page.locator(".guc-message-back").click(); await rows.first().waitFor(); await page.waitForTimeout(150);
    check(Math.abs(await scroller.evaluate((el) => el.scrollTop) - before) < 4, `${theme}: Back returns to the same place in the list`);
    await scroller.evaluate((el) => { el.scrollTop = 0; });

    await row("Quiz 2").click();
    const frame = page.frameLocator(".guc-message iframe");
    await frame.locator("table").waitFor();
    check(await frame.locator("img").first().evaluate((i) => i.complete && i.naturalWidth > 100), `${theme}: the message's own picture shows`);
    check(await page.evaluate(() => window.hacked === undefined), `${theme}: the message runs no scripts`);
    const fit = await page.locator(".guc-message iframe").evaluate((f) => [f.clientHeight, f.contentDocument.getElementById("m").scrollHeight]);
    check(fit[0] >= fit[1], `${theme}: the whole message is shown (${fit})`);
    await shot("open");
    links.length = 0;
    await frame.locator("a", { hasText: "CMS page" }).click(); await frame.locator("a", { hasText: "salma@" }).click(); await frame.locator("a", { hasText: "guc.edu.eg/contact" }).click();
    await page.waitForTimeout(200);
    check(links.join() === "https://cms.guc.edu.eg/apps/student/HomePageStn.aspx,mailto:salma@guc.edu.eg,http://www.guc.edu.eg/contact", `${theme}: links open (${links})`);
    await page.getByRole("button", { name: "Show pictures" }).click();
    await frame.locator("img").nth(1).waitFor();
    check(await frame.locator("img").nth(1).evaluate((i) => i.naturalWidth > 100), `${theme}: pictures from other sites show when asked`);
    await page.locator(".guc-message-files button", { hasText: "revision sheet" }).click();
    await page.locator(".file-panel canvas").first().waitFor({ timeout: 30_000 });
    check(true, `${theme}: the PDF attachment opens in the viewer`);
    await shot("attachment");
    await page.getByRole("button", { name: "Close file" }).click();
    await page.locator(".guc-message-back").click();
    check(!(await row("Quiz 2").evaluate((e) => e.classList.contains("is-unread"))), `${theme}: an opened message shows read`);

    await page.locator(".guc-mailbox input").fill("career fair registration 117");
    await page.waitForFunction(() => document.querySelectorAll(".guc-mail-row").length === 1, null, { timeout: 10_000 });
    check(await row("Career fair registration 117").count() === 1, `${theme}: search finds an old message`);
    await page.locator(".guc-mailbox input").fill(""); await row("Room change").waitFor();
    await page.getByRole("button", { name: "Mark all as read" }).click();
    await page.waitForFunction(() => !document.querySelector(".guc-mail-row.is-unread"));
    check(inbox.every((m) => m.read), `${theme}: mark all as read reaches the university's mailbox`);
    check(!(await page.locator(".guc-tabs [role=tab]", { hasText: "Mail" }).locator(".guc-count").count()), `${theme}: the tab's count clears`);
    await shot("read");
    await page.locator(".pick-trigger", { hasText: "Inbox" }).click(); await page.getByRole("menuitemradio", { name: "Sent" }).click();
    await row("Medical excuse").waitFor(); check(true, `${theme}: other folders open`);
    const saved = await page.evaluate(async () => { const found = []; for (const { name } of await indexedDB.databases()) { const db = await new Promise((d) => { const q = indexedDB.open(name); q.onsuccess = () => d(q.result); }); for (const s of db.objectStoreNames) { const st = db.transaction(s).objectStore(s); const [k, v] = await Promise.all(["getAllKeys", "getAll"].map((m) => new Promise((d) => { const q = st[m](); q.onsuccess = () => d(q.result); }))); k.forEach((key, i) => { if (/Career fair|halls and timing|Medical excuse/.test(JSON.stringify(v[i]) || "")) found.push(key); }); } } return found; });
    check(!saved.length, `${theme}: no mail is saved in the window (${saved})`);
    check(!errors.length, `${theme}: no page errors ${errors.join(" | ")}`);
    await page.setViewportSize({ width: 560, height: 800 }); await page.locator(".guc-mailbox").waitFor(); await shot("narrow");
    await context.close();
  }
} catch (e) { failed = true; console.log("FAIL " + e.message); }
finally { await browser.close(); await server.close(); await engine.close(); }
process.exit(failed ? 1 : 0);
