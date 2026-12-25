// Loaded into the app's main process before the app (electron -r), so the tree under test runs unmodified. It does
// three things: signs the throwaway profile in with a made-up session, keeps the run off the network and off this PC's
// other programs (only 127.0.0.1 and the harness's stand-ins are reachable), and counts what the app does (IPC, page
// requests, network, programs started). It takes orders from the harness over a local socket. No debugger is attached
// unless the renderer benchmark asks for one.
"use strict";
const electron = require("electron");
const { app, ipcMain, protocol, net, BrowserWindow, safeStorage } = electron;
const { mkdirSync, writeFileSync } = require("node:fs"), { join } = require("node:path");
const nodeNet = require("node:net");
const cfg = JSON.parse(process.env.CLEM_BENCH || "{}");
delete process.env.CLEM_BENCH;

// ---------- counters ----------
let counts = {};
// The moments of each answer, by this PC's clock (the reply benchmark reads them).
let marks = [];
const mark = (what, more) => { if (cfg.marks) marks.push({ at: Date.now(), what, ...more }); };
const count = (group, key, n = 1) => { const g = (counts[group] ||= {}); g[key] = (g[key] || 0) + n; };
const idless = (path) => path.replace(/\/[0-9a-f]{8}-[0-9a-f-]{27}(?=\/|$)/gi, "/:id").replace(/(\/files\/)[\w-]+/, "$1:id").replace(/\/assets\/[^/]+$/, "/assets/*");
const handle = ipcMain.handle.bind(ipcMain), on = ipcMain.on.bind(ipcMain);
const named = (channel, args) => channel + (args[0] && typeof args[0].action === "string" ? " " + args[0].action : "");
ipcMain.handle = (channel, fn) => handle(channel, (event, ...args) => { count("ipc", named(channel, args)); if (args[0]?.action === "chat") mark("asked", { id: args[0].id, side: !!args[0].side }); return fn(event, ...args); });
ipcMain.on = (channel, fn) => on(channel, (event, ...args) => { count("ipc", named(channel, args)); return fn(event, ...args); });
app.on("web-contents-created", (_e, contents) => { const send = contents.send.bind(contents); contents.send = (channel, ...args) => { count("sends", channel); const p = args[0]; if (cfg.marks && channel === "clem:chat" && p) mark("sent", { id: p.id, type: p.type, text: String(p.text || "").slice(0, 40) }); return send(channel, ...args); }; });
const serve = protocol.handle.bind(protocol);
protocol.handle = (scheme, fn) => serve(scheme, (request) => { const u = new URL(request.url); count("page", request.method + " " + idless(u.pathname)); return fn(request); });

const log = console.log.bind(console);
console.log = (...a) => { if (String(a[0]).startsWith("[clem timing]")) mark("line", { text: String(a[0]).slice(0, 600) }); log(...a); };

// ---------- the network and other programs ----------
const guarded = require("./guard.cjs")(cfg, count);
try { net.fetch = guarded(net.fetch.bind(net), "network"); } catch {}
// Nothing of the run shows or reaches outside its own window.
electron.Notification.isSupported = () => false;
electron.globalShortcut.register = () => false;
electron.shell.openExternal = async () => { count("programs", "blocked openExternal"); };


// --background: the window is as visible to Chromium as ever, but off the screen and never in front of the person's work.
if (cfg.background) {
  const P = BrowserWindow.prototype, away = (w) => { const b = w.getBounds(); if (b.x > -9000) w.setPosition(-10000, 0); };
  const quiet = P.showInactive; P.show = function () { away(this); quiet.call(this); away(this); }; P.focus = function () {};
  P.maximize = function () {}; app.focus = () => {};
}

// ---------- the made-up sign-in ----------
// First in line for "ready", and synchronous: the app's own start, which reads the saved session, runs after it.
app.whenReady().then(() => {
  if (!cfg.session) return;
  const dir = join(app.getPath("userData"), "protected"), key = `sb-${new URL(cfg.authUrl).hostname.split(".")[0]}-auth-token`, file = join(dir, "auth-" + Buffer.from(key).toString("hex") + ".bin");
  if (!safeStorage.isEncryptionAvailable()) throw Error("Windows credential protection is unavailable.");
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, safeStorage.encryptString(JSON.stringify(JSON.stringify(cfg.session))));
});

// ---------- orders from the harness ----------
const window = () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getTitle() !== "bench") || null;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let debugging = null, touched = 0;
let opened = null;
app.on("browser-window-created", (_e, w) => {
  // Windows can start a program's first window minimised when its parent runs without a window, as a script does. A person
  // opening Clem never sees that, so it is put right at once, and said (openedAs).
  setImmediate(() => { if (w.isDestroyed()) return; opened ??= { minimized: w.isMinimized(), visible: w.isVisible() }; if (opened.visible || opened.minimized) { if (w.isMinimized()) w.restore(); if (cfg.background) { w.setPosition(-10000, 0); w.blur(); } } });
  for (const what of ["minimize", "restore", "hide"]) w.on(what, () => { touched++; });
});
const orders = {
  created: () => process.getCreationTime(),
  versions: () => ({ electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node, app: app.getVersion() }),
  metrics: () => app.getAppMetrics().map((m) => ({ pid: m.pid, type: m.type, name: m.name || m.serviceName || "" })),
  take: () => { const c = counts; counts = {}; return c; },
  marks: () => { const m = marks; marks = []; return m; },
  state: async () => { const w = window(); return w && { visible: w.isVisible(), minimized: w.isMinimized(), focused: w.isFocused(), bounds: w.getBounds(), page: await w.webContents.executeJavaScript("document.visibilityState") }; },
  /** Whether the window was minimised, hidden or restored by anyone since the last look: the harness's own doing is left out. */
  disturbed: () => { const n = touched; touched = 0; return n; },
  window: async ({ to }) => { const w = window(); if (to === "minimize") w.minimize(); else if (to === "hide") w.hide(); else { if (w.isMinimized()) { if (cfg.background) w.showInactive(); w.restore(); } w.show(); w.focus(); w.webContents.focus(); } await wait(300); touched = 0; },
  size: ({ width, height }) => { const w = window(); if (w.isMaximized()) w.unmaximize(); w.setSize(width, height); w.center(); },
  js: ({ code }) => window().webContents.executeJavaScript(code, true),
  /** Resolves when `test` (an expression in the page) first holds, with the wall clock. Looked at each frame. */
  until: async ({ test, ms }) => {
    const end = Date.now() + ms;
    for (;;) {
      const w = window();
      if (w && !w.webContents.isLoadingMainFrame() && w.webContents.getURL()) {
        const at = await Promise.race([w.webContents.executeJavaScript(`new Promise(ok=>{const end=Date.now()+${Math.max(1, end - Date.now())};const look=()=>{let y=false;try{y=!!(${test})}catch{}if(y)ok(Date.now());else if(Date.now()>end)ok(0);else setTimeout(look,16)};look()})`).catch(() => null), wait(Math.max(1, end - Date.now()) + 2000).then(() => 0)]);
        if (at) return at; if (at === 0) throw Error("never came true: " + test);
      }
      if (Date.now() > end) throw Error("never came true: " + test);
      await wait(10);
    }
  },
  key: async ({ text, each }) => { const c = window().webContents; for (const ch of text) { if (ch === "\n") { c.sendInputEvent({ type: "keyDown", keyCode: "Enter" }); c.sendInputEvent({ type: "char", keyCode: "\r" }); c.sendInputEvent({ type: "keyUp", keyCode: "Enter" }); } else { c.sendInputEvent({ type: "keyDown", keyCode: ch }); c.sendInputEvent({ type: "char", keyCode: ch }); c.sendInputEvent({ type: "keyUp", keyCode: ch }); } await wait(each); } },
  wheel: async ({ x, y, delta, times, each }) => { const c = window().webContents; c.sendInputEvent({ type: "mouseMove", x, y }); for (let i = 0; i < times; i++) { c.sendInputEvent({ type: "mouseWheel", x, y, deltaX: 0, deltaY: delta, canScroll: true }); await wait(each); } },
  /** The renderer benchmark only: a script that runs before the page's own on every load from now on. */
  inject: async ({ code }) => { const d = window().webContents.debugger; if (!debugging) { d.attach("1.3"); debugging = d; } await d.sendCommand("Page.enable"); await d.sendCommand("Performance.enable"); await d.sendCommand("Page.addScriptToEvaluateOnNewDocument", { source: code }); },
  cdp: ({ method, params }) => debugging.sendCommand(method, params || {}),
  reload: () => { window().webContents.reload(); },
  openedAs: () => opened,
  heap: () => process.memoryUsage(),
  quit: () => { setTimeout(() => app.quit(), 20); },
};
const link = nodeNet.connect({ host: "127.0.0.1", port: cfg.port }), say = (o) => link.write(JSON.stringify(o) + "\n");
let held = "";
link.on("data", (d) => {
  held += d; let at;
  while ((at = held.indexOf("\n")) >= 0) {
    const m = JSON.parse(held.slice(0, at)); held = held.slice(at + 1);
    Promise.resolve().then(() => orders[m.order](m)).then((value) => say({ id: m.id, value: value ?? null }), (e) => say({ id: m.id, error: String(e?.message || e) }));
  }
});
link.on("error", () => {}); link.on("close", () => app.exit(1));
link.setNoDelay(true); say({ hello: cfg.secret, pid: process.pid });
