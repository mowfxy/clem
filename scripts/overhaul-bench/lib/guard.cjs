// Keeps a benchmarked process (the desktop app's main process, or the VPS worker) on this PC: every network call but
// 127.0.0.1 is refused, and no other program starts except the harness's stand-ins for the AI CLIs. The real CLIs are
// never started, changed or read. It counts what was asked for.
"use strict";
const cp = require("node:child_process"), nodeNet = require("node:net"), util = require("node:util");
const idless = (path) => path.replace(/\/[0-9a-f]{8}-[0-9a-f-]{27}(?=\/|$)/gi, "/:id");
module.exports = (cfg, count) => {
const LOCAL = /^(127\.\d+\.\d+\.\d+|localhost|::1|\[::1\])$/;
const elsewhere = (method, url) => {
  count("blocked", method + " " + url.hostname + idless(url.pathname));
  // Clem's site answers as it does for someone without Google Drive; anything else is unreachable.
  if (url.hostname === "clem.m4labs.xyz") return url.pathname.startsWith("/api/drive/") ? Response.json({ error: "Google Drive is not connected.", connected: false }, { status: 409 }) : Response.json({});
  throw new TypeError("fetch failed");
};
const guarded = (was, group) => async (input, init) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url), method = (init?.method || input.method || "GET").toUpperCase();
  if (url.protocol === "file:" || url.protocol === "data:") return was(input, init);
  if (!LOCAL.test(url.hostname)) return elsewhere(method, url);
  count(group, method + " " + (url.port === String(cfg.authPort) ? "supabase" : url.port === String(cfg.servicePort) ? "account" : "local") + idless(url.pathname));
  return was(input, init);
};
globalThis.fetch = guarded(globalThis.fetch.bind(globalThis), "network");
const connect = nodeNet.Socket.prototype.connect;
nodeNet.Socket.prototype.connect = function (...args) {
  const o = Array.isArray(args[0]) ? args[0][0] : args[0], host = o && typeof o === "object" ? (o.path ? null : o.host || "localhost") : typeof args[1] === "string" ? args[1] : "localhost";
  if (host && !LOCAL.test(host)) { count("blocked", "TCP " + host); process.nextTick(() => this.destroy(Object.assign(Error("blocked by the benchmark"), { code: "ECONNREFUSED" }))); return this; }
  return connect.apply(this, args);
};

// ---------- other programs: none of this PC's ----------
const base = (command) => String(command).split(/[\\/]/).pop().toLowerCase();
const swap = (command, args) => {
  const name = base(command);
  if (name === "overhaul-bench-codex.exe") { count("programs", "stand-in codex " + (args || []).filter((a) => /^(app-server|login|status|exec)$/.test(a)).join(" ")); return [cfg.node, [cfg.codex, cfg.trace || "", JSON.stringify(cfg.delays || {}), ...(args || [])]]; }
  if (name === "overhaul-bench-agy.exe") { count("programs", "stand-in antigravity"); return [cfg.node, [cfg.agy, cfg.trace || "", JSON.stringify(cfg.delays || {})]]; }
  if (name === "taskkill.exe") { count("programs", name); return [command, args]; }
  count("programs", "blocked " + name); return ["overhaul-bench-blocked.exe", args];
};
const spawn = cp.spawn, execFile = cp.execFile, fork = cp.fork;
cp.spawn = (command, args, options) => { if (!Array.isArray(args)) { options = args; args = []; } const [c, a] = swap(command, args); return spawn(c, a, { ...options, shell: false }); };
cp.execFile = (command, args, options, done) => { if (!Array.isArray(args)) { done = options; options = args; args = []; } if (typeof options === "function") { done = options; options = {}; } const [c, a] = swap(command, args); return execFile(c, a, { ...options, shell: false }, done); };
cp.execFile[util.promisify.custom] = (command, args, options) => { if (!Array.isArray(args)) { options = args; args = []; } const [c, a] = swap(command, args); return util.promisify(execFile)(c, a, { ...options, shell: false }); };
cp.exec = (command, options, done) => { if (typeof options === "function") done = options; count("programs", "blocked shell"); return execFile("overhaul-bench-blocked.exe", [], {}, done); };
cp.exec[util.promisify.custom] = () => { count("programs", "blocked shell"); return Promise.reject(Object.assign(Error("blocked by the benchmark"), { code: "ENOENT" })); };
cp.fork = (...a) => { count("programs", "fork " + base(a[0])); return fork(...a); };
return guarded;
};
