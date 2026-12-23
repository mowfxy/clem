// The website's pictures: real captures of the desktop build, photographed with the operating system's capture so
// Windows' caption buttons are in frame. Like scripts/glass-electron.mjs it runs a throwaway copy with its own user data
// folder and never touches an installed Clem or its sign-in. The workspace is a scripted demo; nothing calls a model.
//   npm run desktop:build && node scripts/site/capture.mjs [out] [--part=1|2] [--publish]
import { _electron as electron, chromium } from "@playwright/test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const out = process.argv.slice(2).find((a) => !a.startsWith("--")) || "test-results/site-shots";
// --part=1 (home, chats, visuals) and --part=2 (subjects, files, settings) can run side by side.
const part = process.argv.find((a) => a.startsWith("--part="))?.slice(7), taken = [];
await mkdir(out, { recursive: true });
const userData = await mkdtemp(join(tmpdir(), "clem-site-"));
const DAY = 864e5, now = new Date().setHours(21, 24, 0, 0), morning = new Date().setHours(8, 12, 0, 0), day = (n) => new Date(now + n * DAY).toISOString().slice(0, 10);
const date = (n) => new Date(now + n * DAY).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
let n = 0;
const id = (p) => p + ++n;

// The op-amp story's damping: it falls as the cable lengthens (10 m gives 0.25).
const Z = "(0.75/(1+L/5))", WD = `(2*sqrt(1-${Z}^2))`;
const ringing = {
  kind: "plot", title: "Why a long cable rings", subject: "Electronics",
  caption: "A simplified model: each metre of cable adds capacitance at the output, which eats into the phase margin. Lengthen the cable and the step response starts to ring.",
  params: [{ key: "L", label: "Cable length", min: 0, max: 20, step: 0.5, value: 10, unit: "m" }],
  readouts: [{ label: "Phase margin", expr: `100*${Z}`, unit: "°", digits: 0 }, { label: "Overshoot", expr: `100*exp(-pi*${Z}/sqrt(1-${Z}^2))`, unit: "%", digits: 0 }],
  x: { min: 0, max: 12, label: "time (µs)" }, y: { min: 0, max: 1.9, label: "output (V)" },
  layers: [
    { type: "function", expr: "1", dash: true, color: "ink", label: "input step" },
    { type: "function", expr: `1 - exp(-${Z}*2*x)*(cos(${WD}*x) + ${Z}/sqrt(1-${Z}^2)*sin(${WD}*x))`, color: "blue", width: 3, label: "output" },
  ],
};

// Methane, as the 3D view draws it: carbon at the centre, four hydrogens at the corners of a tetrahedron (C–H 1.09 Å).
const H = 1.09 / Math.sqrt(3);
const methane = {
  kind: "3d", title: "Methane, CH₄", subject: "Chemistry", autoRotate: true, camera: { azimuth: 38, elevation: 20 },
  caption: "Four C–H bonds spread as far apart as they can: a tetrahedron with 109.5° between every pair. Drag to turn it.",
  objects: [{ type: "molecule", labels: true, atoms: [{ el: "C", x: 0, y: 0, z: 0 }, { el: "H", x: H, y: H, z: H }, { el: "H", x: -H, y: -H, z: H }, { el: "H", x: -H, y: H, z: -H }, { el: "H", x: H, y: -H, z: -H }] }],
};

const cards = (items, dueNow) => items.map((_, i) => ({ due: now + (i < dueNow ? -DAY : 6 * DAY), stability: 9, difficulty: 5, reps: 3, lapses: 0, last: now - 7 * DAY }));
const organelles = [
  ["Which organelle makes most of the cell's ATP?", "Mitochondria"], ["What builds proteins?", "Ribosomes"],
  ["What packages and ships proteins?", "The Golgi apparatus"], ["What does selectively permeable mean?", "Only some molecules can cross the membrane freely."],
  ["What is osmosis?", "Diffusion of water across a selectively permeable membrane."], ["What is the rough ER for?", "Folding and modifying proteins for export."],
  ["What does the nucleolus make?", "Ribosomal subunits."], ["What do lysosomes hold?", "Enzymes that break down waste."],
].map(([question, answer]) => ({ question, answer }));

// A term of study: questions on most weekdays, heavier towards the exam.
const history = [];
for (let d = 170; d > 0; d--) {
  const date = new Date(now - d * DAY), weekend = [0, 6].includes(date.getDay());
  const count = (d * 7919) % 11 < (weekend ? 2 : 6) ? 1 + ((d * 31) % (d < 40 ? 13 : 6)) : 0;
  for (let i = 0; i < count; i++) history.push({ id: id("h"), role: "user", content: "Revision question", at: now - d * DAY });
}

const check = { checks: [{ label: "Mass gained", expr: "4.71 - 4.20", claimed: 0.51, unit: "g" }, { label: "Percentage gain", expr: "(4.71 - 4.20) / 4.20 * 100", claimed: 12.1, unit: "%" }] };
const osmosis = { id: "c-osmosis", title: "Osmosis lab write-up", spaceId: "bio", titled: true, updated: now - 160 * 60e3, model: "claude:sonnet", messages: [
  { id: "o1", role: "user", at: now - 164 * 60e3, content: "Why did the potato gain mass in pure water? Use my lab handout, and check the percentage." },
  { id: "o2", role: "assistant", at: now - 160 * 60e3, model: "claude:sonnet", content: [
    "The potato gained mass because of **osmosis**. Its cells hold more solute than pure water does, so water crosses the selectively permeable membrane into the cells until the pressure inside balances the pull [[Lab handout.pdf, p. 2]].",
    "The cylinder went from 4.20 g to 4.71 g, a gain of 12.1%. That matches the 8 to 15% range the handout expects for a 0 mol/L solution [[Lab handout.pdf, p. 3]].",
    "For your write-up, name the membrane, the direction of water and the concentration gradient in one sentence. The marking scheme gives a point for each [[Lab handout.pdf, p. 4]].",
    "```check\n" + JSON.stringify(check) + "\n```",
  ].join("\n\n"), verify: { status: "done", claims: [
    { claim: "Water crosses the selectively permeable membrane into the cells.", status: "supported", source: "Lab handout.pdf", page: 2 },
    { claim: "A 0 mol/L solution gives an 8 to 15% gain.", status: "supported", source: "Lab handout.pdf", page: 3 },
  ] } },
] };
const cable = { id: "c-cable", title: "Why a long cable rings", spaceId: "report", titled: true, updated: now - 2 * 3600e3, model: "gpt-5.5", messages: [
  { id: "r1", role: "user", at: now - 7300e3, content: "/visual why does my op-amp oscillate with a long cable?" },
  { id: "r2", role: "assistant", at: now - 7200e3, model: "gpt-5.5", content: "Cable capacitance loads the output and eats into the phase margin. Drag the length and watch the overshoot climb.\n\n```visual\n" + JSON.stringify(ringing) + "\n```" },
] };
const ch4 = { id: "c-methane", title: "Why methane is a tetrahedron", spaceId: "chem", titled: true, updated: morning - DAY, model: "claude:sonnet", messages: [
  { id: "m1", role: "user", at: morning - DAY, content: "/visual why is methane shaped like a tetrahedron?" },
  { id: "m2", role: "assistant", at: morning - DAY, model: "claude:sonnet", content: "The four bonding pairs around carbon push each other as far apart as they can, which puts the hydrogens at the corners of a tetrahedron, 109.5° apart. Turn it and look down any bond.\n\n```visual\n" + JSON.stringify(methane) + "\n```" },
] };
// The main thread as Clem writes it now: plain messages, no cards or buttons (a question about one course still leaves
// the link to the chat it continued in). Home is captured in the morning, everything else that evening.
const at = (h, m = 0, plusDays = 0) => { const d = new Date(now + plusDays * DAY); d.setHours(h, m, 0, 0); return d; };
const card = (c) => "```clem-card\n" + JSON.stringify(c) + "\n```";
const said = (h, m, content) => ({ id: id("mt"), role: "assistant", at: +at(h, m), content });
const asked = (h, m, content) => ({ id: id("mt"), role: "user", at: +at(h, m), content });
const mainThread = { id: "main-sam", kind: "main", title: "Clem", titled: true, renamed: true, pinned: true, spaceId: null, updated: +at(8, 5), messages: [
  said(7, 30, "Morning, Sam. Your osmosis write-up is due tomorrow, so it has your free slot at 10. Six Biology cards are due too; that’s about ten minutes."),
  said(8, 2, "You didn’t get to the ratio test problems yesterday, so I moved them to 4 today and kept your evening free."),
  said(8, 5, "Calculus is fifteen days after Biology. I left its revision light until then."),
  asked(18, 2, "remind me to submit the lab report tomorrow at 9"),
  said(18, 2, "Done. I’ll remind you tomorrow at 9:00."),
  asked(18, 40, "why did my potato gain mass in pure water?"),
  said(18, 40, "That’s your osmosis lab, so I’m answering in Biology 101, next to your handout.\n\n" + card({ type: "handoff", spaceId: "bio", spaceName: "Biology 101", spaceKind: "subject", chatId: "c-osmosis", title: "Why did the potato gain mass in pure water?", reason: "match" })),
  said(20, 15, "The practice quiz on respiration is Saturday. Tomorrow is full, so tonight or Friday morning is best for it."),
] };

const seed = (title, spaceId, ago, question, answer) => ({ id: id("c"), title, spaceId, titled: true, updated: now - ago * DAY, messages: [{ id: id("m"), role: "user", content: question, at: now - ago * DAY }, { id: id("m"), role: "assistant", content: answer, at: now - ago * DAY }] });
const workspace = {
  name: "Sam",
  spaces: [
    { id: "bio", name: "Biology 101", kind: "subject", description: `Cells, genetics and evolution. Midterm on ${date(12)}.`, memory: "", sources: ["handout", "syllabus", "slides"], examDate: day(12) },
    { id: "calc", name: "Calculus II", kind: "subject", description: "Series, integrals and polar coordinates.", memory: "", sources: [], examDate: day(27) },
    { id: "chem", name: "Chemistry 102", kind: "subject", description: "Bonding, shape and reactions.", memory: "", sources: [] },
    { id: "circuits", name: "Circuits", kind: "subject", description: "Networks, theorems and first-order response.", memory: "", sources: [] },
    { id: "report", name: "Op-amp stability report", kind: "project", description: "Final-year lab report on cable loading.", memory: "", sources: [] },
  ],
  files: [
    { id: "handout", name: "Lab handout.pdf", size: 412e3, type: "application/pdf", created: now - 9 * DAY, spaceId: "bio" },
    { id: "syllabus", name: "Biology 101 syllabus.txt", size: 1800, type: "text/plain", created: now - 30 * DAY, spaceId: "bio" },
    { id: "slides", name: "Week 6 membranes.pptx", size: 8.4e6, type: "application/vnd.openxmlformats-officedocument.presentationml.presentation", created: now - 4 * DAY, spaceId: "bio" },
    { id: "bench", name: "Bench measurements.xlsx", size: 96e3, type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", created: now - 6 * DAY, spaceId: "report" },
    { id: "draft", name: "Stability report draft.docx", size: 240e3, type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", created: now - 2 * DAY, spaceId: "report" },
  ],
  chats: [
    mainThread, ch4, osmosis, cable,
    seed("Krebs cycle in plain words", "bio", 1, "Explain the Krebs cycle simply.", "The Krebs cycle runs inside mitochondria and strips energy from acetyl-CoA."),
    seed("Ratio test or root test?", "calc", 2, "When do I use the ratio test?", "Reach for it when factorials or exponentials appear."),
    seed("Phase margin against load", "report", 3, "How much margin is enough?", "Aim for about 60 degrees."),
    { id: "c-history", title: "Week 6 revision", spaceId: "bio", titled: true, updated: now - 4 * DAY, messages: [...history, { id: "h-a", role: "assistant", content: "Good. Next, membranes.", at: now - 4 * DAY }] },
  ],
  studySets: [
    { id: "set-cells", spaceId: "bio", kind: "flashcards", title: "Cell organelles", created: now - 8 * DAY, attempts: [], items: organelles, cards: cards(organelles, 6) },
    { id: "set-quiz", spaceId: "bio", kind: "quiz", title: "Membranes quiz", created: now - 5 * DAY, attempts: [{ at: now - 2 * DAY, correct: 8, total: 10 }], items: [{ question: "Water moves toward the side with…", answer: "more solute", choices: ["more solute", "less solute"], correct: 0 }] },
  ],
  plans: [
    { id: "plan-bio", spaceId: "bio", title: "Midterm plan", goal: `Ready for the midterm on ${date(12)}`, start: day(-6), created: now - 6 * DAY, updated: now - DAY, rev: 3, history: [], tasks: [
      { id: "t0", title: "Label the cell diagram", due: day(-4), done: true, group: "This week" },
      { id: "t1", title: "Reread membranes and transport", due: day(-2), done: true, group: "This week" },
      { id: "t2", title: "Review 6 flashcards", due: day(0), time: "07:45", done: true, group: "This week" },
      { id: "t3", title: "Osmosis lab write-up", due: day(0), time: "10:00", group: "This week" },
      { id: "t4", title: "Practice quiz on respiration", due: day(3), group: "This week" },
      { id: "t5", title: "Genetics problem set", due: day(6), group: "Next week" },
    ] },
    { id: "plan-calc", spaceId: "calc", title: "Series plan", goal: "Comfortable with convergence tests", start: day(-6), created: now - 6 * DAY, updated: now - DAY, rev: 2, history: [], tasks: [
      { id: "k1", title: "Ratio test problems", due: day(0), time: "16:00", group: "This week" },
      { id: "k2", title: "Notes on power series", due: day(0), time: "17:00", group: "This week" },
      { id: "k3", title: "Alternating series", due: day(2), group: "This week" },
    ] },
    { id: "plan-report", spaceId: "report", title: "Report plan", goal: "Report handed in", start: day(-6), created: now - 6 * DAY, updated: now - DAY, rev: 2, history: [], tasks: [
      { id: "p1", title: "Plot overshoot against cable length", due: day(0), time: "18:30", group: "This week" },
      { id: "p2", title: "Write the method section", due: day(4), group: "Next week" },
    ] },
  ],
  visuals: [{ id: "v0", chatId: "c-methane", title: methane.title, created: now - 1800e3, spec: methane }, { id: "v1", chatId: "c-cable", title: ringing.title, created: now - 2 * 3600e3, spec: ringing }],
  skills: [], automations: [], memory: "", quiet: false,
};

/** The workspace as it stands at `t`: later messages in the main thread aren't there yet. */
const upTo = (t) => ({ ...workspace, chats: workspace.chats.map((c) => c.kind === "main" ? { ...c, messages: c.messages.filter((m) => m.at <= t) } : { ...c, updated: Math.min(c.updated, t - 9 * 3600e3) }) });

// A real PDF for the citation to open: the lab handout the demo chat quotes.
const printer = await chromium.launch(), sheet = await printer.newPage();
await sheet.setContent(`<style>body{font:15px/1.6 Georgia,serif;color:#111;margin:0}section{page-break-after:always;padding:64px 72px;height:900px;box-sizing:border-box}h1{font-size:26px;margin:0 0 6px}h2{font-size:17px;margin:26px 0 6px}small{color:#555}table{border-collapse:collapse;margin-top:10px;width:100%}td,th{border:1px solid #999;padding:6px 10px;text-align:left}</style>
<section><h1>Lab 4: Osmosis in potato tissue</h1><small>Biology 101, Week 6</small><h2>Aim</h2><p>Measure how the mass of potato cylinders changes in sucrose solutions of different concentration, and estimate the concentration of the cell sap.</p><h2>Equipment</h2><p>Cork borer, scalpel, balance to 0.01 g, boiling tubes, sucrose solutions from 0 to 1.0 mol/L, paper towel.</p></section>
<section><h1>Background</h1><p>Plant cell membranes are selectively permeable: water crosses freely, while most solutes cannot. In pure water the cell sap holds more solute than its surroundings, so water enters the cells by osmosis.</p><p>Entry continues until the pressure of the cell wall balances the pull of the solute. The tissue becomes turgid and gains mass.</p></section>
<section><h1>Expected results</h1><table><tr><th>Solution (mol/L)</th><th>Expected change in mass</th></tr><tr><td>0</td><td>+8 to +15%</td></tr><tr><td>0.2</td><td>+2 to +6%</td></tr><tr><td>0.4</td><td>-2 to -6%</td></tr><tr><td>0.8</td><td>-12 to -20%</td></tr></table></section>
<section><h1>Marking scheme</h1><p>One point each for naming the membrane, the direction of water movement, and the concentration gradient. Two points for a correctly calculated percentage change.</p></section>`);
const handout = await sheet.pdf({ format: "A4" });
await printer.close();

const app = await electron.launch({ args: [resolve("desktop-dist/main.cjs"), "--user-data-dir=" + userData, "--force-device-scale-factor=2"], timeout: 30000 });
const log = [];
try {
  const page = await app.firstWindow();
  page.on("pageerror", (e) => log.push("page error: " + e.message));
  const capture = async (name) => {
    taken.push(name);
    await page.mouse.move(900, 820).catch(() => {});
    await page.waitForTimeout(1500);
    const png = await app.evaluate(async ({ BrowserWindow, desktopCapturer }) => {
      const win = BrowserWindow.getAllWindows().find((w) => w.isVisible()) || BrowserWindow.getAllWindows()[0];
      win.focus();
      const [w, h] = win.getSize(), sources = await desktopCapturer.getSources({ types: ["window"], thumbnailSize: { width: w * 2, height: h * 2 } });
      const me = sources.find((s) => s.id === win.getMediaSourceId());
      return me ? me.thumbnail.toPNG().toString("base64") : null;
    });
    if (png) await writeFile(`${out}/${name}.png`, Buffer.from(png, "base64"));
    else { log.push("window capture unavailable for " + name); await page.screenshot({ path: `${out}/${name}.png` }); }
  };
  await page.getByRole("heading", { name: "Welcome to Clem." }).waitFor();
  await app.evaluate(async ({ app: electronApp, ipcMain, net, protocol, BrowserWindow }, { workspace, handout }) => {
    const { join } = process.getBuiltinModule("path"), { pathToFileURL } = process.getBuiltinModule("url");
    const root = join(electronApp.getAppPath(), "..", "dist"), user = { id: "tour", email: "sam@example.com", name: "Sam" };
    const status = { configured: true, user, setup: { step: 4, username: "sam", displayName: "Sam", memory: true }, entitlement: { active: true, reason: "" } };
    const models = [{ id: "gpt-5.5", name: "GPT-5.5", provider: "OpenAI", connected: true, context: 32000, specialties: [], tools: [], isDefault: true }, { id: "claude:sonnet", name: "Claude Sonnet", provider: "Anthropic", connected: true, context: 32000, specialties: [], tools: [] }];
    const account = (id, plan) => ({ id, connected: true, installed: true, email: "sam@example.com", plan });
    globalThis.siteState = workspace;
    ipcMain.removeHandler("clem:request");
    ipcMain.handle("clem:request", (_event, r) => {
      if (r.action === "status") return status;
      if (r.action === "essentialSync") return { skills: r.skills, notes: r.notes };
      if (r.action === "providerAccounts") return { accounts: [account("openai", "Plus")], active: "openai", autoSwitch: true };
      if (r.action === "cliAccounts") return { active: "a", accounts: [account("a", "Pro")], autoSwitch: true };
      if (["claudeStatus", "grokStatus", "antigravityStatus"].includes(r.action)) return { installed: true, connected: r.action !== "grokStatus", loggedIn: r.action !== "grokStatus", email: "sam@example.com" };
      if (r.action === "models") return models;
      if (r.action === "memoryAll") return { enabled: true, records: [] };
      if (r.action === "folders" || r.action === "foldersAll" || r.action === "folderChanges") return [];
      // The engine, as scripts/verify/fixture-engine.mjs answers it.
      if (r.action === "proStatus") return Object.fromEntries((r.keys || []).map((k) => [k, /^change:/.test(k) ? "said" : "applied"]));
      if (r.action === "proInbox") return { posts: [], apply: [] };
      if (r.action === "proReminders") { const d = new Date(Date.now() + 864e5); d.setHours(9, 0, 0, 0); return [{ id: "r-lab", text: "Submit the lab report", at: +d, spaceId: "bio" }]; }
      if (["proLog", "proWatches", "proMutes"].includes(r.action)) return [];
      if (r.action === "gucStatus" || r.action === "gucOverview") return { connected: false, syncing: false, courses: 0, linked: 0, counts: { courses: 0, unread: 0, materials: 0, deadlines: 0, grades: 0 } };
      if (["gucInbox", "gucNewCourses", "gucLinks", "gucCourses"].includes(r.action)) return [];
      if (r.action === "tgStatus") return { configured: true, paired: { username: "sam" } };
      if (r.action === "vpsStatus") return { connected: false, storage: { mode: "device", device: 0, vps: 0, cache: 0, cap: 2 * 1024 ** 3, pinned: 0, files: { device: 0, vps: 0 } }, worker: { enabled: false, installed: false, runner: "desktop", model: "none" }, passwordAllowed: false };
      return {};
    });
    protocol.unhandle("clem");
    protocol.handle("clem", async (request) => {
      const url = new URL(request.url);
      if (url.pathname === "/api/auth/session") return Response.json({ user, database: false, auth: true, storage: false, drive: true, scheduler: false });
      if (url.pathname === "/api/models") return Response.json(models);
      if (url.pathname === "/api/local/state") { if (request.method === "PUT") { globalThis.siteState = await request.json(); return Response.json({ ok: true }); } return Response.json(globalThis.siteState); }
      if (url.pathname.endsWith("/files/handout")) return new Response(Buffer.from(handout, "base64"), { headers: { "Content-Type": "application/pdf" } });
      if (url.pathname.startsWith("/api/local/files/")) return new Response("Biology 101 covers cells, membranes, osmosis and genetics.");
      if (url.pathname.startsWith("/api/")) return Response.json({});
      return net.fetch(pathToFileURL(join(root, decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname))).toString());
    });
    BrowserWindow.getAllWindows()[0].webContents.reload();
  }, { workspace: upTo(morning), handout: handout.toString("base64") });
  await page.locator(".greeting-row").waitFor({ timeout: 20000 }).catch((e) => log.push("workspace did not open: " + String(e.message).split("\n")[0]));

  const nav = (label) => page.locator(".sidebar .nav-item", { hasText: label }).click({ timeout: 4000 }).catch((e) => log.push(String(e.message).split("\n")[0]));
  const open = (title) => page.locator(".history-title", { hasText: title }).first().click({ timeout: 4000 }).catch((e) => log.push(String(e.message).split("\n")[0]));
  // Two of Home's panels belong to one university's portal, which the site doesn't show; the rest close up around them.
  const settle = async (clock) => {
    await app.evaluate((_, w) => { globalThis.siteState = w; }, upTo(clock));
    await page.clock.setFixedTime(clock);
    await page.evaluate(() => { localStorage.setItem("clem-theme", "dark"); localStorage.setItem("clem-sidebar-open", JSON.stringify(["bio", "chem", "report"])); location.reload(); });
    await page.waitForTimeout(1200);
    await page.locator(".study-home").waitFor({ timeout: 12000 }).catch(() => log.push("no home"));
    await page.addStyleTag({ content: ".sw-today,.sw-due,.sw-news{display:none!important}.study-home .sw-recent{grid-column:span 6}" });
  };
  const click = (locator, what) => locator.first().click({ timeout: 4000 }).catch(() => log.push("not found: " + what));
  // Home in the morning, with the day ahead; everything else that evening.
  if (part !== "2") { await settle(morning); await capture("home"); }
  await settle(now);
  if (part !== "2") {
  await nav("Clem");
  await page.locator(".chat-view.main-thread").waitFor({ timeout: 6000 }).catch(() => log.push("no main thread"));
  for (let i = 0; i < 4; i++) { await page.locator(".workspace").evaluate((el) => { el.scrollTop = el.scrollHeight; }).catch(() => {}); await page.waitForTimeout(250); }
  await capture("thread");
  await open("Osmosis lab");
  await page.waitForTimeout(700);
  await click(page.getByText("Source check"), "source check");
  await capture("chat");
  await click(page.locator("main a, main button").filter({ hasText: /Lab handout\.pdf.*p\. 3/ }), "citation");
  await page.waitForTimeout(2500);
  await capture("cited");
  await page.keyboard.press("Escape");
  await open("Why a long cable");
  await capture("ringing");
  await open("Why methane");
  await page.waitForTimeout(2500);
  await capture("visual");
  }
  if (part !== "1") {
  await nav("Subjects");
  await capture("subjects");
  await click(page.locator("main").getByText("Biology 101", { exact: true }), "Biology 101");
  await capture("subject");
  await click(page.getByRole("tab", { name: /Flashcards/ }), "Flashcards tab");
  await capture("flashcards");
  await click(page.getByRole("tab", { name: /Plan/ }), "Plan tab");
  await capture("plan");
  await nav("Files");
  await capture("files");
  await click(page.locator(".profile-settings"), "Settings");
  await page.waitForTimeout(600);
  await click(page.getByRole("button", { name: /^Models$/ }), "Models");
  await capture("models");
  }
} finally {
  console.log(log.length ? log.slice(0, 30).join("\n") : "no problems logged");
  await app.close().catch(() => {});
  await rm(userData, { recursive: true, force: true }).catch(() => {});
}
// `--publish` also writes the site's two sizes to public/shots.
if (process.argv.includes("--publish")) {
  const { readFile } = await import("node:fs/promises");
  await mkdir("public/shots", { recursive: true });
  const browser = await chromium.launch(), page = await browser.newPage();
  for (const name of taken) {
    const png = (await readFile(`${out}/${name}.png`)).toString("base64");
    for (const [width, quality] of [[1440, 0.84], [2878, 0.78]]) {
      const webp = await page.evaluate(async ([png, width, quality]) => {
        const image = new Image(); image.src = "data:image/png;base64," + png; await image.decode();
        const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = Math.round((image.height * width) / image.width);
        const ctx = canvas.getContext("2d"); ctx.imageSmoothingQuality = "high"; ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL("image/webp", quality).split(",")[1];
      }, [png, width, quality]);
      await writeFile(`public/shots/${name}-${width}.webp`, Buffer.from(webp, "base64"));
    }
  }
  await browser.close();
}
