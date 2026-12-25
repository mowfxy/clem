// Benchmark 7: how long a reply takes, stage by stage, and how much of it is Clem's own. The agent is a stand-in with
// fixed waits (lib/answer.mjs DELAYS), so everything beyond those waits is time Clem adds.
//   node reply.mjs --tree <checkout> --out <folder> [--runs 5] [--path desktop,telegram] [--provider antigravity|codex]
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { startAccount } from "./lib/account-service.mjs";
import { DELAYS } from "./lib/answer.mjs";
import { HOME, launch, newProfile, requireBuild, steps } from "./lib/app.mjs";
import { meta, num, opt, overRuns, save, show, sleep, tree } from "./lib/util.mjs";
import { startVps } from "./lib/vps.mjs";

const dir = tree(), runs = num("runs", 5), paths = opt("path", "desktop,telegram").split(","), provider = opt("provider", "antigravity"), built = requireBuild(dir), about = await meta("reply", dir);
// In the page: when Enter was pressed, and when a text was first painted (the frame after it entered the page).
const WATCH = `(()=>{const w=window.__reply={send:0,want:{},seen:{}};
addEventListener("keydown",e=>{if(e.key==="Enter")w.send=Date.now()},true);
const look=(text)=>{for(const k in w.want)if(!w.seen[k]&&text.includes(w.want[k])){w.seen[k]=-1;requestAnimationFrame(()=>{const c=new MessageChannel();c.port1.onmessage=()=>{w.seen[k]=Date.now()};c.port2.postMessage(0)})}};
new MutationObserver(l=>{for(const m of l){if(m.type==="characterData")look(m.target.parentElement?.closest("p,li,h1,h2,h3,div")?.textContent||m.target.data);else{const b=m.target.closest?.("p,li");if(b)look(b.textContent);for(const n of m.addedNodes)look(n.textContent||"")}}}).observe(document.body,{subtree:true,childList:true,characterData:true});return true})()`;
const lines = (t) => t.split("\n").filter(Boolean).map((l) => JSON.parse(l));

/** The part of [from, to] the agent spent on its own fixed waits: starting, opening the session, settings. */
function agentWait(trace, from, to) {
  const spans = [], open = {};
  for (const e of trace) { const k = e.agent + (e.session || ""); if (/^(start|session|config)$/.test(e.ev)) open[e.ev + k] = e.at; const w = { ready: "start", sessionReady: "session", configDone: "config" }[e.ev]; if (w && open[w + k]) spans.push([open[w + k], e.at, w, e.session, e.agent]); }
  return (of) => { let total = 0, at = from; for (const [a, b] of spans.filter(of).sort((x, y) => x[0] - y[0])) { const s = Math.max(a, at), e = Math.min(b, to); if (e > s) { total += e - s; at = e; } } return total; };
}
/** One answer's stages. Every time is this PC's clock; `clem.*` leaves out the stand-in's fixed waits. */
function staged(tag, send, shown, trace, marks) {
  const p = trace.find((e) => e.ev === "prompt" && e.tag === tag); if (!p) throw Error("The agent never got message " + tag);
  const after = trace.filter((e) => e.agent === p.agent && e.at >= p.at), first = after.find((e) => e.ev === "first" && e.tag === tag), answered = after.find((e) => e.ev === "answered" && e.tag === tag), tool = after.find((e) => e.ev === "tool" && e.tag === tag), toolDone = after.find((e) => e.ev === "toolDone" && e.tag === tag);
  // The next thing the agent waits on for this answer: only this answer's own agent and session, not a spare's.
  const wait = agentWait(trace, send, p.at)(([, , what, session, agent]) => agent === p.agent && (what === "start" || session === p.session));
  const o = { "1 send to request sent": p.at - send, "1a of it, the agent starting or opening": wait, "clem.beforeRequest": p.at - send - wait };
  if (marks) {
    const asked = marks.find((m) => m.what === "asked" && !m.side && m.at >= send), ready = marks.find((m) => m.what === "line" && / prep /.test(m.text) && m.at >= send), out = asked && marks.find((m) => m.what === "sent" && m.id === asked.id && /delta|partial/.test(m.type) && m.text);
    if (asked) o["1b window until the main process is asked"] = asked.at - send;
    if (asked && ready) o["1c context and prompt ready"] = ready.at - asked.at;
    if (ready) o["1d prompt ready to request sent"] = p.at - ready.at;
    if (out && first) o["3a agent's text to the window"] = out.at - first.at;
  }
  if (tool && toolDone) o["2b tool call inside Clem"] = toolDone.at - tool.at;
  if (first) o["2 request to first model text"] = first.at - p.at;
  if (first && shown.start) { o["3 first model text to screen"] = shown.start - first.at; o["total.firstText"] = shown.start - send; o["clem.firstText"] = o["clem.beforeRequest"] + (shown.start - first.at) + (toolDone ? toolDone.at - tool.at : 0); }
  if (answered) { o["4 last model text to final screen"] = shown.end - answered.at; o["total.finalText"] = shown.end - send; }
  o.promptChars = p.chars; return o;
}

async function desktop(run) {
  const account = await startAccount(dir), profile = await newProfile({ provider }); let app, tag = 0, usable = 0; const out = {};
  const traced = async () => lines(await readFile(join(profile.dir, "trace.jsonl"), "utf8").catch(() => ""));
  const marks = [];
  const ask = async (name, words = "") => {
    await app.order("window", { to: "show" }); tag++; const text = `BENCH-ASK-${tag} ${words}how is the thevenin voltage found`;
    await steps.focusBox(app); await steps.type(app, text, 5); await sleep(name === "cold" ? 0 : 400);
    // Until the AI's sign-in is checked, the window refuses a message ("Connect an AI"): the first one goes the moment it can.
    if (name === "cold") out.start = { "window usable to AI usable": (await app.until("document.querySelector('.composer-bottom')?.textContent.includes('Bench model')", 60000)) - usable };
    await app.js(`Object.assign(window.__reply,{send:0,want:{start:"BENCH-START-${tag}",end:"BENCH-END-${tag}"},seen:{}})`);
    await steps.type(app, "\n", 0); await app.until("window.__reply.seen.end>0", 60000).catch(async (e) => { throw Error(`${name}: ${e.message}: ` + await app.js("JSON.stringify(window.__reply)+document.visibilityState")); });
    const seen = await app.js("({send:window.__reply.send,...window.__reply.seen})"); await app.undisturbed(name); await sleep(200); marks.push(...(await app.order("marks")));
    out[name] = staged(tag, seen.send, seen, await traced(), marks);
    // Until the next message's session is open and Clem has done what follows an answer.
    await sleep(6000);
  };
  try {
    app = await launch(dir, profile, { marks: true }); usable = await app.until(HOME, 60000); await app.js(WATCH); await steps.unfold(app);
    // The first message after opening Clem.
    await steps.chat(app, "Bench chat 3"); await ask("cold");
    await steps.chat(app, "Bench chat 1"); await sleep(3000); await ask("subject.new"); await ask("subject.kept"); await ask("subject.kept.tool", "BENCH-TOOL ");
    await steps.mainThread(app); await sleep(3000); await ask("main.new"); await ask("main.kept"); await ask("main.kept.tool", "BENCH-TOOL ");
    // Agent processes started over the whole visit.
    for (const who of ["antigravity", "codex"]) out.start[who + " started (count)"] = (await traced()).filter((e) => e.ev === "start" && e.who === who).length;
    return out;
  } catch (e) { console.error(app?.output().slice(-3000)); throw e; }
  finally { await app?.quit().catch(() => {}); await account.stop(); await sleep(500); await profile.remove(); }
}
async function telegram(run) {
  const account = await startAccount(dir, { telegram: true }); let vps, tag = 0, update = 50; const out = {};
  const ask = async (name, words = "") => {
    tag++; const began = account.outside.length, send = Date.now();
    await account.telegram({ update_id: ++update, message: { message_id: update, date: Math.floor(send / 1000), text: `BENCH-ASK-${tag} ${words}how is the thevenin voltage found` } });
    const end = Date.now() + 120000; let reply;
    while (!(reply = account.outside.slice(began).find((x) => /sendMessage/.test(x.route) && x.body.includes("BENCH-END-" + tag)))) { if (Date.now() > end) throw Error("Telegram got no answer: " + vps.output().slice(-3000)); await sleep(5); }
    // Telegram gets the whole answer at once, so its first text is its final text.
    const trace = await vps.traced(), o = staged(tag, send, { end: reply.at }, trace, null), typing = account.outside.slice(began).find((x) => /sendChatAction/.test(x.route)), prompts = trace.filter((e) => e.ev === "prompt" && e.tag === tag);
    if (typing) o["typing shown after"] = typing.at - send;
    o["clem.total"] = o["clem.beforeRequest"] + o["4 last model text to final screen"]; o.modelSteps = prompts.length;
    if (prompts[1]) { const did = trace.find((e) => e.ev === "tool" && e.tag === tag); o["2b tool step inside Clem"] = prompts[1].at - did.at; o["clem.total"] += o["2b tool step inside Clem"]; }
    out[name] = o; const said = vps.lines.filter((l) => l.at >= send).map((l) => l.text); (out.log ||= []).push(...said); await sleep(6000);
  };
  try {
    vps = await startVps(dir, account); await sleep(8000);
    // Clem looks at the inbox once a second, so messages arrive at evenly spread moments over the runs.
    await sleep(((run - 1) / runs) * 1000); await ask("telegram.new"); await ask("telegram.kept"); await ask("telegram.kept.tool", "BENCH-TOOL ");
    return out;
  } finally { await vps?.stop(); await account.stop(); await sleep(300); }
}
const results = [];
for (let run = 1; run <= runs; run++) {
  const r = {}; if (paths.includes("desktop")) Object.assign(r, await desktop(run)); if (paths.includes("telegram")) Object.assign(r, await telegram(run));
  results.push(r); if (process.env.BENCH_VERBOSE) console.log(JSON.stringify(r)); console.log(`run ${run}: ` + Object.entries(r).filter(([k]) => k !== "log" && k !== "start").map(([k, v]) => `${k} ${v["clem.firstText"] ?? v["clem.total"]}`).join("  "));
}
const names = [...new Set(results.flatMap((r) => Object.keys(r)))].filter((k) => k !== "log");
const summary = Object.fromEntries(names.map((n) => [n, overRuns(results.map((r) => r[n]).filter(Boolean), (k) => (/Chars|Steps|count/.test(k) ? "" : "ms"))]));
await save("reply" + (provider === "antigravity" ? "" : "-" + provider), { ...about, build: built, options: { runs, paths, provider, delays: DELAYS }, summary, runs: results });
for (const n of names) show(n, summary[n]);
process.exit(0);
