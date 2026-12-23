// How smooth Clem is on a real graphics card: frames while scrolling a chat, typing, and moving between pages, in a
// window as sharp as a laptop's own screen (1440x900 at 2x). perf.mjs times the code; this times the drawing, which a
// headless run cannot see. The window opens off-screen. Prints numbers only: they depend on the PC and its GPU.
// Usage: node scripts/verify/smooth.mjs [--css "extra css to try"] [--profile]
import { chromium } from "playwright";
import { execFile } from "node:child_process";
import { openFixture } from "./local-power-fixture.mjs";

const arg = (name) => { const i = process.argv.indexOf(name); return i < 0 ? "" : process.argv[i + 1]; };
const css = arg("--css"), profile = process.argv.includes("--profile"), port = Number(arg("--port")) || 5261, now = Date.now();
const body = (i) => `## Block ${i}\n\nReview your notes for **twenty minutes**, then do two practice questions with $x^2 + ${i}x = 4$.\n\n- One\n- Two\n- Three\n\n| Topic | Time |\n|---|---|\n| Cells | 20 |\n| Osmosis | 30 |\n\n\`\`\`js\nconst block = ${i};\n\`\`\``;
const messages = (n, tag) => Array.from({ length: n }, (_, i) => ({ id: `${tag}-${i}`, role: i % 2 ? "assistant" : "user", content: i % 2 ? body(i) : `What should I do in block ${i}?`, at: now - (n - i) * 6e5 }));
const extraChats = [
  { id: "main-fixture", kind: "main", title: "Clem", titled: true, renamed: true, pinned: true, spaceId: null, updated: now - 36e5, messages: messages(400, "mt") },
  { id: "long", title: "Long chat", titled: true, renamed: true, spaceId: "bio", updated: now, messages: messages(60, "l") },
  ...Array.from({ length: 60 }, (_, i) => ({ id: "c" + i, title: "Chat " + i, spaceId: null, updated: now - i * 36e5, messages: messages(4, "c" + i) })),
];
const browser = await chromium.launch({ headless: false, args: ["--window-position=-4000,0", "--disable-features=CalculateNativeWinOcclusion", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"] });
const sys = await browser.newBrowserCDPSession();
const gpuCpu = async () => { const { processInfo } = await sys.send("SystemInfo.getProcessInfo"); return processInfo.filter((p) => p.type === "GPU" || p.type === "gpu-process").reduce((n, p) => n + p.cpuTime, 0); };
const gpuPid = (await sys.send("SystemInfo.getProcessInfo")).processInfo.find((p) => /gpu/i.test(p.type))?.id;
/** The graphics card's 3D load from this browser alone, averaged over a few seconds (Windows only). */
const gpuLoad = (seconds) => new Promise((ok) => process.platform !== "win32" ? ok(null) : execFile("powershell", ["-NoProfile", "-Command", `$s=(Get-Counter '\\GPU Engine(pid_${gpuPid}_*engtype_3D)\\Utilization Percentage' -SampleInterval 1 -MaxSamples ${seconds}).CounterSamples; [math]::Round(($s|Measure-Object CookedValue -Sum).Sum/${seconds},1)`], (e, out) => ok(e ? null : Number(out.trim()))));
try {
  const fx = await openFixture(browser, { port, viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, extraChats, initScripts: [`try{localStorage.setItem("clem-theme","dark")}catch{}`] });
  const { page, errors } = fx, cdp = await page.context().newCDPSession(page);
  if (css) await page.addStyleTag({ content: css });
  await page.evaluate(() => {
    window.__frames = async (ms, step) => { const at = []; const from = performance.now(); let last = from; await new Promise((done) => { const f = (t) => { at.push(t - last); last = t; step?.(t - from); t - from < ms ? requestAnimationFrame(f) : done(); }; requestAnimationFrame((t) => { last = t; requestAnimationFrame(f); }); }); at.sort((a, b) => a - b); const sum = at.reduce((a, b) => a + b, 0); return { fps: Math.round(1000 * at.length / sum), p95: +at[Math.floor(at.length * .95)].toFixed(1), worst: +at.at(-1).toFixed(1) }; };
  });
  page.setDefaultTimeout(8000);
  const log = (name, v) => console.log(name.padEnd(34), typeof v === "string" ? v : JSON.stringify(v));
  await page.waitForTimeout(1500);
  log("home, idle: GPU %", { gpu: await gpuLoad(4) });
  const go = (sel, text, until) => page.evaluate(async ([sel, text, until]) => {
    const from = performance.now(); [...document.querySelectorAll(sel)].find((b) => b.textContent.trim().startsWith(text)).click();
    const sync = performance.now() - from;
    await new Promise((done, fail) => { const tick = () => document.querySelector(until) ? requestAnimationFrame(() => requestAnimationFrame(done)) : performance.now() - from > 6000 ? fail(Error("never drew " + until)) : requestAnimationFrame(tick); tick(); });
    return { ms: Math.round(performance.now() - from), sync: Math.round(sync) };
  }, [sel, text, until]);
  if (profile) { await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: 200 }); }
  const profiled = async (name, run) => {
    if (!profile) return run();
    await cdp.send("Profiler.start"); const out = await run(); const { profile: p } = await cdp.send("Profiler.stop");
    const self = new Map(), dt = p.timeDeltas; p.samples.forEach((id, i) => self.set(id, (self.get(id) || 0) + dt[i]));
    const by = new Map(), byId = new Map(p.nodes.map((n) => [n.id, n])), total = (n, seen) => (self.get(n.id) || 0) + (n.children || []).reduce((s, c) => s + total(byId.get(c)), 0);
    const inc = new Map(); const walk = (n, open) => { const key = n.callFrame.functionName + " " + n.callFrame.url.split("/").at(-1).split("?")[0] + ":" + n.callFrame.lineNumber; by.set(key, (by.get(key) || 0) + (self.get(n.id) || 0)); const nested = open.has(key); if (!nested) inc.set(key, (inc.get(key) || 0) + total(n)); const next = nested ? open : new Set(open).add(key); (n.children || []).forEach((c) => walk(byId.get(c), next)); };
    walk(p.nodes[0], new Set());
    const top = (m, n) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `      ${(v / 1000).toFixed(1)} ms  ${k}`).join("\n");
    console.log(`   -- ${name}: self\n${top(by, 12)}\n   -- ${name}: inclusive (app code)\n${top(new Map([...inc].filter(([k]) => /\.tsx?:/.test(k))), 22)}`);
    return out;
  };
  log("home → long chat", await profiled("open chat", () => go(".side-chat .history-title", "Long chat", ".chat-view .message-body, .chat-view .message")));
  await page.waitForTimeout(1200);
  if (arg("--shot")) await page.screenshot({ path: arg("--shot") });
  log("chat, idle: GPU %", { gpu: await gpuLoad(3) });
  const scroll = (ms) => page.evaluate((ms) => { const el = document.querySelector(".workspace"); const max = el.scrollHeight - el.clientHeight; return window.__frames(ms, (t) => { el.scrollTop = max * (0.5 + 0.5 * Math.cos(t / 1200)); }); }, ms);
  const [load, frames] = await Promise.all([gpuLoad(4), scroll(6500)]);
  log("chat, scrolling", { ...frames, gpu: load });
  const typing = async () => {
    const box = page.locator(".composer textarea, .composer [contenteditable]").first(); await box.focus();
    await page.evaluate(() => { window.__keys = []; window.__keyer ||= (document.addEventListener("keydown", () => { const t = performance.now(); requestAnimationFrame(() => { const m = new MessageChannel(); m.port1.onmessage = () => window.__keys.push(performance.now() - t); m.port2.postMessage(0); }); }, true), 1); });
    await page.keyboard.type("what should I revise tonight for", { delay: 45 }); await page.waitForTimeout(250);
    const k = (await page.evaluate(() => window.__keys)).sort((a, b) => a - b);
    await box.fill(""); return { median: +k[k.length >> 1].toFixed(1), p95: +k[Math.floor(k.length * .95)].toFixed(1) };
  };
  log("chat, typing (ms per key)", await profiled("typing", typing));
  log("long chat → main thread", await profiled("main thread", () => go(".sidebar .nav-item", "Clem", ".main-thread .mt-row")));
  await page.waitForTimeout(800);
  log("main thread, typing", await typing());
  log("main thread, scrolling", await scroll(2500));
  for (const [name, until] of [["Files", ".files-page"], ["Subjects", ".page.lib:not(.files-page)"]]) { try { log("→ " + name, await go(".sidebar .nav-item", name, until)); } catch (e) { log("→ " + name, "not there"); } await page.waitForTimeout(400); }
  log("→ Home", await go(".sidebar .nav-item", "Home", ".greeting-row"));
  await page.waitForTimeout(700);
  await page.keyboard.press("Control+,"); const st = await page.evaluate(async () => { const from = performance.now(); await new Promise((d) => { const t = () => document.querySelector(".st-dialog") || performance.now() - from > 6000 ? d() : requestAnimationFrame(t); t(); }); return window.__frames(900).then((f) => ({ wait: Math.round(performance.now() - from - 900), ...f })); });
  log("Settings opening", st);
  if (errors.length) console.log("page errors: " + errors.join("; "));
  await fx.close();
} catch (e) { console.log("stopped: " + String(e).slice(0, 300)); process.exitCode = 1; } finally { await browser.close(); }
process.exit();
