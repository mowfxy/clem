// What only the app's start (desktop/main.ts) decides about its windows, run for real with a stand-in for Electron
// (tests/desktop/app/boot.ts): who opens a link, which page is allowed what, a second launch, a crashed page, a wake-up.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { startApp, type App } from "./app/boot.ts";

let app: App;
before(async () => { app = await startApp({ signedIn: true }); });
after(() => app?.close());

/** Every file under a folder with its content. */
async function files(root: string) {
  const out: Record<string, string> = {};
  for (const e of await readdir(root, { recursive: true, withFileTypes: true })) if (e.isFile()) out[join(e.parentPath, e.name).slice(root.length + 1)] = await readFile(join(e.parentPath, e.name), "latin1");
  return out;
}

test("BUG-006: a second launch ends without touching the running Clem's files, session or account", async () => {
  let before: Record<string, string> = {};
  const second = await startApp({ second: true, signedIn: true, seed: async (home) => {
    // What a start clears or moves: copies opened in the browser, old progress files, the browser's key.
    await mkdir(join(home, "temp", "Clem", "view"), { recursive: true });
    await writeFile(join(home, "temp", "Clem", "view", "notes.pdf"), "open in the browser");
    await writeFile(join(home, "userData", "protected", "task-old.bin"), "kept:{}");
    await writeFile(join(home, "session", "Local State"), "key");
    before = await files(home);
  } });
  try {
    assert.deepEqual(await second.run(() => { const { log } = (globalThis as any).electron; return { quits: log.quits, windows: log.windows.length }; }), { quits: 1, windows: 0 });
    assert.deepEqual(await files(second.home), before, "nothing was written, cleared or moved");
    assert.deepEqual(second.asked, [], "the account server was never asked");
  } finally { await second.close(); }
});

test("BUG-007: a link in an answer opens in the browser, never in Clem's window", async () => {
  const got = await app.run((urls: string[]) => {
    const page = (globalThis as any).electron.log.windows[0].webContents, opened = (globalThis as any).electron.log.opened;
    return urls.map((url) => { const n = opened.length, { action } = page.open({ url }); return [url, action, opened.slice(n)]; });
  }, ["https://example.com/paper?x=1", "http://example.com/", "file:///C:/Windows/system.ini", "javascript:alert(1)", "https://user:pw@example.com/", "https://localhost/", "nonsense"]);
  assert.deepEqual(got, [
    ["https://example.com/paper?x=1", "deny", ["https://example.com/paper?x=1"]],
    ["http://example.com/", "deny", []], ["file:///C:/Windows/system.ini", "deny", []], ["javascript:alert(1)", "deny", []],
    ["https://user:pw@example.com/", "deny", []], ["https://localhost/", "deny", []], ["nonsense", "deny", []],
  ]);
});

/** Which addresses a window's page may go to. */
const navigations = (index: number, urls: string[]) => app.run(({ index, urls }: { index: number; urls: string[] }) => {
  const page = (globalThis as any).electron.log.windows[index].webContents;
  return Object.fromEntries(urls.map((url) => { let stopped = false; page.emit("will-navigate", { preventDefault: () => { stopped = true; } }, url); return [url, !stopped]; }));
}, { index, urls });

test("BUG-007: Clem's window stays on Clem's own page", async () => {
  // clem://app has the origin "null" like every custom scheme: the scheme and host are what is compared.
  assert.deepEqual(await navigations(0, ["clem://app/", "clem://app/chat?x=1", "clem://other/", "https://example.com/", "https://app/", "file:///C:/x.html", "data:text/html,hi", "nonsense"]), {
    "clem://app/": true, "clem://app/chat?x=1": true, "clem://other/": false, "https://example.com/": false, "https://app/": false, "file:///C:/x.html": false, "data:text/html,hi": false, nonsense: false,
  });
});

/** What a window's session answers when a page asks for each permission. */
const granted = (permissions: string[], from: { page?: number; url?: string; media?: string[] } = {}) => app.run(({ permissions, from }: any) => {
  const { log, sessionOf } = (globalThis as any).electron, contents = from.page === undefined ? {} : log.windows[from.page].webContents;
  return permissions.filter((p: string) => { let ok = false; sessionOf(from.page === 1 ? "persist:claude-signin" : "default").permission(contents, p, (v: boolean) => { ok = v; }, { requestingUrl: from.url, mediaTypes: from.media }); return ok; });
}, { permissions, from });

for (const [bug, permission, what] of [["BUG-218", "clipboard-sanitized-write", "the Copy buttons may write to the clipboard"], ["BUG-290", "loopback-network", "the video player may reach Clem's own server on this PC"]] as const)
  test(`${bug}: ${what}, on Clem's page only`, async () => {
    assert.deepEqual(await granted([permission], { page: 0, url: "clem://app/" }), [permission]);
    assert.deepEqual(await granted([permission], { page: 0, url: "https://www.youtube-nocookie.com/embed/x" }), [], "a page inside Clem's");
    assert.deepEqual(await granted([permission], { page: 0, url: "clem://application/" }), [], "a look-alike address");
    assert.deepEqual(await granted([permission], { url: "clem://app/" }), [], "another window");
  });

test("Clem's page gets the microphone but never the camera, and nothing else", async () => {
  const asked = ["media", "geolocation", "notifications", "clipboard-read", "display-capture", "openExternal", "midi", "fileSystem"];
  assert.deepEqual(await granted(asked, { page: 0, url: "clem://app/", media: ["audio"] }), ["media"]);
  assert.deepEqual(await granted(asked, { page: 0, url: "clem://app/", media: ["audio", "video"] }), []);
});

test("BUG-045: the Claude sign-in window follows only web pages and gives them no permission", async () => {
  await app.ask({ action: "claudeLogin" });
  const url = await app.until(() => (globalThis as any).electron.log.windows[1]?.webContents.url);
  assert.equal(url, "https://claude.ai/oauth/authorize?client=test");
  assert.deepEqual(await navigations(1, ["https://claude.ai/login", "https://accounts.google.com/", "http://localhost:4545/callback", "http://127.0.0.1:4545/callback", "http://claude.ai/", "claude://login", "file:///C:/x.html", "nonsense"]), {
    "https://claude.ai/login": true, "https://accounts.google.com/": true, "http://localhost:4545/callback": true, "http://127.0.0.1:4545/callback": true, "http://claude.ai/": false, "claude://login": false, "file:///C:/x.html": false, nonsense: false,
  });
  assert.deepEqual(await granted(["media", "geolocation", "notifications", "display-capture", "midi", "midiSysex", "idle-detection", "clipboard-read", "openExternal", "window-management", "fileSystem"], { page: 1, url: "https://claude.ai/login", media: ["audio"] }), []);
});

test("BUG-356: a crashed page is loaded again once and noted; a page that ended by itself is left", async () => {
  const gone = (reason: string) => app.run((reason: string) => { (globalThis as any).electron.log.windows[0].webContents.emit("render-process-gone", {}, { reason, exitCode: 5 }); }, reason);
  const reloads = async () => { await new Promise((r) => setTimeout(r, 1200)); return app.run(() => (globalThis as any).electron.log.windows[0].webContents.reloads); };
  await gone("clean-exit");
  assert.equal(await reloads(), 0);
  await gone("oom");
  assert.equal(await reloads(), 1);
  const logs = Object.values(await files(join(app.home, "userData", "logs"))).join("\n");
  assert.match(logs, /window page stopped: oom exit 5/);
});

test("BUG-394: after a sleep, the plan of the day that was missed is made once, however often the PC woke", async () => {
  const slept = await startApp({ signedIn: true, holdTimers: true, noon: true });
  try {
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
    await slept.fetch("/api/local/state", { method: "PUT", body: JSON.stringify({
      chats: [{ id: "main", kind: "main", title: "Clem", messages: [] }], spaces: [{ id: "phys", name: "Physics", sources: [] }], files: [], skills: [], visuals: [], automations: [], name: "Sam", memory: "", organizer: { model: "claude:sonnet" },
      plans: [{ id: "p1", spaceId: "phys", title: "Physics plan", start: today, created: 1, updated: 1, rev: 1, tasks: [{ id: "t1", title: "Problem set", due: today }] }],
    }) });
    await slept.ask({ action: "proSettings", set: { jobs: { evening: { on: false }, weekly: { on: false }, morning: { on: true, time: "00:00" } } } });
    /** The PC wakes; what waits a minute after that, and how many more waits there are than before. */
    const wake = (events: string[]) => slept.run((events: string[]) => { const { electron, long } = globalThis as any, n = long.length; for (const e of events) electron.powerMonitor.emit(e); return [long.length - n, long.at(-1).ms]; }, events);
    const minutePasses = () => slept.run(() => { (globalThis as any).long.pop().fn(); });
    const plans = async () => (await slept.runs()).filter((r) => r.sent.includes("Sweep: the morning plan")).length;
    assert.deepEqual(await wake(["resume", "unlock-screen", "resume", "resume"]), [1, 60_000], "four wake-ups, one catch-up");
    assert.equal(await plans(), 0, "not before the PC settled");
    await minutePasses();
    for (let i = 0; i < 400 && !(await plans()); i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(await plans(), 1);
    // Awake again the same day: it was already made.
    await wake(["resume"]); await minutePasses(); await new Promise((r) => setTimeout(r, 1500));
    assert.equal(await plans(), 1);
  } finally { await slept.close(); }
});
