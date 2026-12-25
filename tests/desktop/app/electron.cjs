// Stands in for Electron so the app's real start (desktop/main.ts, bundled) runs in a plain Node process: windows,
// sessions and the tray only record what they are told, and the test asks for that through messages (boot.ts).
// Loaded with --require before the bundle. It keeps the run away from this PC: nothing leaves 127.0.0.1, no program is
// started but the test's own stand-ins, and every folder is the test's.
const Module = require("node:module"), { EventEmitter } = require("node:events"), { join } = require("node:path"), fs = require("node:fs"), cp = require("node:child_process");
const home = process.env.CLEM_TEST_HOME, userData = join(home, "userData");

// ---------- No program and no address outside the test ----------
const refused = []; // what the app tried to start or reach
const spawn = cp.spawn, stand = { "fake-claude": join(__dirname, "claude.cjs"), "fake-codex": join(__dirname, "codex.cjs"), "powershell.exe": join(__dirname, "signin.cjs") };
cp.spawn = (file, args, options) => {
  if (stand[file]) return spawn(process.execPath, [stand[file], ...(args || [])], { ...options, env: { ...(options && options.env), CLEM_TEST_HOME: home } });
  if (/taskkill/i.test(file)) return spawn(file, args, options);
  refused.push("spawn " + file);
  return spawn(join(home, "not-installed.exe"), [], options);
};
for (const name of ["execFile", "exec"]) cp[name] = (file, ...rest) => { refused.push(name + " " + file); const done = rest.find((x) => typeof x === "function"); setImmediate(() => done && done(Error("Not in this test."), "", "")); return new EventEmitter(); };
const local = (url) => /^(127\.0\.0\.1|localhost|\[::1\])$/.test(new URL(url).hostname);
// `noon`: the app's clock reads the same day's middle, whenever the test runs (boot.ts).
const shift = Number(process.env.CLEM_TEST_SHIFT) || 0;
if (shift) { const Real = Date; globalThis.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + shift); } static now() { return Real.now() + shift; } }; }
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => { const url = typeof input === "string" ? input : input.url || String(input); if (local(url)) return realFetch(input, init); refused.push("fetch " + new URL(url).origin); return Promise.reject(new TypeError("fetch failed")); };
for (const name of ["node:http", "node:https"]) { const lib = require(name), request = lib.request; lib.request = (first, ...rest) => { const host = typeof first === "object" && !(first instanceof URL) ? first.hostname || first.host || "localhost" : new URL(first).hostname; if (local("http://" + host.replace(/:\d+$/, ""))) return request(first, ...rest); refused.push("request " + host); return request({ hostname: "127.0.0.1", port: 1 }); }; }

// ---------- Time ----------
// `holdTimers`: a wait of 15 seconds or more is written down instead of waited for, and the test ends it (long.shift().fn()).
const long = [];
if (process.env.CLEM_TEST_HOLD === "1") {
  const { setTimeout: set, clearTimeout: clear } = globalThis;
  globalThis.setTimeout = (fn, ms, ...rest) => { if (!(ms >= 15_000)) return set(fn, ms, ...rest); const t = { fn: () => fn(...rest), ms, ref: () => t, unref: () => t, hasRef: () => false }; long.push(t); return t; };
  globalThis.clearTimeout = (t) => { const i = long.indexOf(t); if (i >= 0) long.splice(i, 1); else clear(t); };
}

// ---------- Electron ----------
/** Anything not written out here is a function that does nothing. */
const soft = (base) => new Proxy(base, { get: (t, k) => (k in t || typeof k === "symbol" || k === "then" ? t[k] : (t[k] = () => undefined)) });
const log = { opened: [], sent: [], quits: 0, windows: [], notices: [], shortcuts: [] };
const sessions = new Map();
const sessionOf = (name) => { if (!sessions.has(name)) sessions.set(name, soft({ name, permission: undefined, setPermissionRequestHandler(f) { this.permission = f; }, webRequest: soft({}), clearCache: async () => {}, clearCodeCaches: async () => {}, clearStorageData: async () => {} })); return sessions.get(name); };
class Contents extends EventEmitter {
  constructor(options) { super(); this.id = log.windows.length + 1; this.session = sessionOf(options.webPreferences?.partition || "default"); this.url = ""; this.reloads = 0; this.open = undefined; this.mainFrame = { url: "" }; }
  setWindowOpenHandler(f) { this.open = f; }
  send(channel, ...args) { log.sent.push({ channel, args }); }
  async loadURL(url) { this.url = this.mainFrame.url = url; }
  reload() { this.reloads++; }
  isLoading() { return false; }
  getUserAgent() { return "Mozilla/5.0 Chrome/140.0.0.0 Electron/40.0.0 Clem/0.0.0 Safari/537.36"; }
  setUserAgent(value) { this.agent = value; }
  async executeJavaScript() { return "[]"; }
}
class BrowserWindow extends EventEmitter {
  constructor(options = {}) { super(); this.options = options; this.webContents = soft(new Contents(options)); this.destroyed = false; this.shown = 0; log.windows.push(this); return soft(this); }
  static getAllWindows() { return log.windows; }
  loadURL(url) { return this.webContents.loadURL(url); }
  isDestroyed() { return this.destroyed; }
  close() { this.destroyed = true; }
  isMinimized() { return false; }
  show() { this.shown++; }
}
const paths = { userData, sessionData: join(home, "session"), documents: join(home, "Documents"), temp: join(home, "temp"), home: join(home, "user"), logs: join(home, "logs"), appData: home };
const app = soft(Object.assign(new EventEmitter(), {
  isPackaged: false, requestSingleInstanceLock: () => process.env.CLEM_TEST_SECOND !== "1", quit: () => { log.quits++; }, getPath: (name) => paths[name], setPath: (name, value) => { paths[name] = value; }, getVersion: () => "0.0.0",
  getAppPath: () => home, whenReady: () => Promise.resolve(), commandLine: soft({ hasSwitch: (name) => name === "user-data-dir" }),
}));
const handlers = new Map(), powerMonitor = new EventEmitter(), picture = soft({ isEmpty: () => true, resize: () => picture, toPNG: () => Buffer.alloc(0) });
const electron = {
  app, BrowserWindow, powerMonitor, sessionOf, log, handlers,
  ipcMain: soft(Object.assign(new EventEmitter(), { handle: (name, f) => handlers.set(name, f) })),
  protocol: soft({ handlers: new Map(), registerSchemesAsPrivileged() {}, handle(scheme, f) { this.handlers.set(scheme, f); } }),
  shell: soft({ openExternal: async (url) => { log.opened.push(url); } }), session: soft({ defaultSession: sessionOf("default"), fromPartition: sessionOf }),
  // Kept readable, so a test can seed what an earlier run saved.
  safeStorage: { isEncryptionAvailable: () => true, encryptString: (text) => Buffer.from("kept:" + text), decryptString: (bytes) => bytes.toString().slice(5) },
  net: soft({ fetch: (...args) => globalThis.fetch(...args), isOnline: () => true }), nativeImage: soft({ createFromPath: () => picture, createFromBuffer: () => picture, createEmpty: () => picture }),
  Menu: soft({ buildFromTemplate: () => soft({}) }), Tray: class extends EventEmitter { constructor() { super(); return soft(this); } },
  Notification: Object.assign(class extends EventEmitter { constructor(o) { super(); this.o = o; } show() { log.notices.push(this.o); } close() {} }, { isSupported: () => true }),
  dialog: soft({}), screen: soft({}), globalShortcut: soft({ register: (key) => { log.shortcuts.push(key); return true; } }), nativeTheme: soft(new EventEmitter()), clipboard: soft({}), desktopCapturer: soft({}), autoUpdater: soft(new EventEmitter()),
};
const load = Module._load;
Module._load = function (request, ...rest) { return request === "electron" ? electron : load.call(this, request, ...rest); };

// ---------- The test's side ----------
/** One request from the window, as the page sends it. */
globalThis.ask = (request) => { const page = log.windows[0].webContents; return handlers.get("clem:request")({ sender: page, senderFrame: page.mainFrame }, request); };
globalThis.electron = electron; globalThis.refused = refused; globalThis.long = long; globalThis.fs = fs; globalThis.home = home; globalThis.join = join;
process.on("message", async ({ id, code, arg }) => {
  try { process.send({ id, value: await (0, eval)("(" + code + ")")(arg) }); } catch (error) { process.send({ id, error: String((error && error.stack) || error) }); }
});
process.on("disconnect", () => process.exit());
process.on("unhandledRejection", (error) => { console.error("unhandled:", error); });
