// Final grades (owner, 2026-12-23): a subject's evaluation opens when its grade is out, one subject at a time. Clem
// tells the person, fills it the way they say (or always the same way), waits out GUC's errors, and reads the grade.
import assert from "node:assert/strict";
import test from "node:test";
import { rateAll, type EvalForm } from "../core/guc/evaluate.ts";
import { evaluationPages, urls } from "../core/guc/parse.ts";
import { isReadRequest } from "../core/main-thread/once.ts";
import { mergePro, readPro } from "../core/proactivity/settings.ts";
import { Engine } from "../desktop/engine/index.ts";
import { runGucTool } from "../desktop/engine/ai-tools.ts";
import { exportState, mergeState } from "../desktop/engine/organizer-sync.ts";
import { callPath, serveWorker, WorkerClient } from "../desktop/engine/vps/rpc.ts";
import { cairoAt } from "../core/proactivity/settings.ts";
import { fakeEvaluations, fakeGuc, host, site, type FakePage } from "./guc-fake.ts";

const Y = "ctl00$ctl00$ContentPlaceHolderright$ContentPlaceHoldercontent$stdYrLst";
/** GUC at the end of a term. `out`: the subjects whose evaluation is open. `listed`: the others are in the dropdown too
 *  but open to nothing. `fail`: that many requests to the evaluation pages answer with an error first. `down`: all do. */
function finals() {
  const ev = fakeEvaluations(), out = new Set<string>(), staff = new Set<string>(), s = { listed: false, fail: 0, down: false, marks: {} as Record<string, string>, asked: 0 };
  const gate = (kind: "course" | "staff"): FakePage => (r) => {
    if (s.down || s.fail > 0) { s.fail--; throw Object.assign(Error("socket hang up"), { code: "EPIPE" }); }
    const id = Object.entries(r.form || {}).find(([k]) => /IdLst$/.test(k))?.[1] || "", open = kind === "course" ? out : staff;
    if (id && !open.has(id)) return "<html><body><form>Something went wrong.</form></body></html>";
    const html = (ev.pages[evaluationPages[kind]] as (r: any) => string)(r);
    return s.listed ? html : html.replace(/<option [^>]*value="(\d+)">[^<]*<\/option>/g, (o, v) => (open.has(v) ? o : ""));
  };
  const names: Record<string, string> = { 501: "Mathematics III", 502: "Electrical Circuits I" };
  const transcript: FakePage = () => {
    s.asked++;
    const left = [...out].filter((id) => !ev.done.has("course:" + id)).map((id) => names[id]);
    if (left.length) return `<html><body><form>Transcript<select disabled="disabled" name="${Y}"><option value="2026">2026-2027</option></select><div>You have not evaluated the following Courses: ${left.join(", ")}</div></form></body></html>`;
    return `<html><body><form>Transcript<select name="${Y}"><option selected="selected" value="2026">2026-2027</option></select><table><tr><td colspan="5"><strong>Winter 2026</strong></td></tr><tr><th>Course Name</th><th>Numeric</th><th>Grade</th><th>Hours</th></tr>${Object.values(names).map((n) => `<tr><td>${n}</td><td></td><td>${s.marks[n] || ""}</td><td>6</td></tr>`).join("")}</table></form></body></html>`;
  };
  const pages: Record<string, FakePage> = { ...site(), [evaluationPages.course]: gate("course"), [evaluationPages.staff]: gate("staff"), [urls.transcript]: transcript };
  return { ev, out, staff, s, guc: fakeGuc(pages) };
}
type Uni = ReturnType<typeof finals>;
async function person(owner: string, uni: Uni, complete?: (r: { system: string; user: string }) => Promise<string>, clock = { t: cairoAt("2027-01-12", "12:00") }) {
  const h = { ...host(), ...(complete ? { complete } : {}) } as ReturnType<typeof host>;
  const engine = await Engine.open(owner, h, { http: uni.guc.http, sleep: async (ms) => { clock.t += ms; }, memory: true, jobs: false, clock: () => clock.t });
  h.speaker = engine.organizer;
  await engine.connect("student.name", "secret");
  await engine.sync();
  h.briefs.length = 0;
  const run = async (r: Record<string, unknown> = {}) => runGucTool({ engine, owner, subjects: [], now: clock.t }, { action: "guc.evaluate", ...r });
  /** The app's two-minute pulse, for `min` minutes; what was said meanwhile. */
  const pass = async (min: number) => { const n = h.briefs.length; for (let i = 0; i < min; i += 2) { clock.t += 120_000; await engine.evals.tick(); } return h.briefs.slice(n); };
  return { engine, h, clock, run, pass };
}

test("each subject's evaluation is told as it opens, once, as its final grade probably being out; nothing is sent unasked", async () => {
  const uni = finals(), p = await person("fg-open", uni);
  try {
    assert.deepEqual(await p.pass(60), [], "nothing out: nothing said");
    uni.out.add("501");
    const said = await p.pass(20);
    assert.equal(said.length, 1);
    assert.match(said[0], /opened the evaluation of: Mathematics III\./);
    assert.match(said[0], /probably out/); assert.match(said[0], /Ask whether you should fill/);
    assert.doesNotMatch(said[0], /Circuits/);
    assert.deepEqual(await p.pass(120), [], "asked once");
    uni.out.add("502");
    assert.match((await p.pass(20))[0], /opened the evaluation of: Electrical Circuits I\./);
    assert.equal(uni.ev.posts.length, 0);
  } finally { await p.engine.close(); }
});

test("a glitch is never news: listed but not opening, or errors, is asked again until GUC shows the questions", async () => {
  const uni = finals(), p = await person("fg-glitch", uni);
  try {
    uni.s.listed = true;
    assert.deepEqual(await p.pass(60), [], "in the dropdown but it opens to nothing");
    uni.out.add("501"); uni.s.down = true;
    assert.deepEqual(await p.pass(60), [], "GUC down");
    uni.s.down = false;
    const said = await p.pass(20);
    assert.equal(said.length, 1); assert.match(said[0], /evaluation of: Mathematics III\./);
  } finally { await p.engine.close(); }
});

test("told how in the main thread: filled, sent, confirmed by GUC, then the transcript read and the grade told once", async () => {
  const uni = finals(), p = await person("fg-told", uni);
  try {
    uni.out.add("501"); await p.pass(20);
    assert.match(String(await p.run()), /Mathematics III \(course, id course:501\): open, not filled in[\s\S]*asked each time/);
    assert.match(JSON.stringify(await p.run({ all: true })), /Say how to fill them/);
    assert.match(String(await p.run({ rating: "agree" })), /^Nothing was sent: name the ones/);
    assert.match(String(await p.run({ items: ["Biology"], rating: "agree" })), /^Nothing was sent: "Biology" isn't clearly/);
    assert.equal(uni.ev.posts.length, 0);
    assert.match(String(await p.run({ items: ["Math III"], rating: "Strongly Agree" })), /^Sent and confirmed by GUC: Mathematics III\./);
    assert.equal(uni.ev.posts.length, 1);
    const f = uni.ev.posts[0].form;
    assert.deepEqual(Object.entries(f).filter(([k]) => k.endsWith("$grade")).map(([, v]) => v), ["1", "1"], "strongly agree on every statement");
    assert.deepEqual(Object.entries(f).filter(([k]) => /RadioButtonList\d$/.test(k)).map(([, v]) => v), ["3", "3", "3"]);
    assert.deepEqual(await p.pass(20), [], "answered in the chat, so not said again; the grade isn't up yet");
    uni.s.marks["Mathematics III"] = "A-";
    // Told as any new grade by the sync that saw it, or by the evaluations when it was no news to a sync; never both.
    const said = await p.pass(40), events = (await p.engine.db.query("select 1 from guc_events where kind = 'new_grade' and title like 'Grade out:%'")).length;
    assert.equal(said.length + events, 1, JSON.stringify(said));
    const asked = uni.s.asked; await p.pass(120);
    assert.equal(uni.s.asked, asked, "found: the transcript is left alone");
    assert.match(String(await p.run({ all: true, rating: "agree" })), /GUC already has every one/);
    assert.equal(uni.ev.posts.length, 1);
  } finally { await p.engine.close(); }
});

test("always strongly agree: each one is filled and sent as it opens, through GUC's first errors, and told; \"always\":false asks again", async () => {
  const uni = finals(), p = await person("fg-always", uni);
  try {
    assert.match(JSON.stringify(await p.run({ always: true })), /needs/);
    assert.match(String(await p.run({ always: true, rating: "strongly agree" })), /^Saved: from now on/);
    assert.match(String(await p.run()), /filled by themselves as they open: "strongly agree"/);
    uni.out.add("501"); uni.staff.add("9002");
    // Errors just when it is sent: the look sees it open first.
    const read = p.engine.evals.look.bind(p.engine.evals); let armed = true;
    p.engine.evals.look = async (all) => { await read(all); if (armed && (await p.engine.evals.rows()).some((r) => r.state === "open")) { armed = false; uni.s.fail = 20; } };
    const said = await p.pass(30);
    assert.deepEqual(uni.ev.posts.map((x) => x.key), ["course:501", "staff:9002"], "once each");
    assert.equal(said.length, 1, "one message for both, not a question");
    assert.match(said[0], /has sent these evaluations to GUC, filled with "strongly agree" on every statement/);
    await p.run({ always: false });
    uni.out.add("502");
    assert.match((await p.pass(20))[0], /Ask whether you should fill/);
    assert.equal(uni.ev.posts.length, 2);
  } finally { await p.engine.close(); }
});

test("many at once: GUC errs on the first ones, all get in, each exactly once; a long outage goes on by itself and is told once", async () => {
  const uni = finals(), p = await person("fg-bulk", uni);
  try {
    for (const id of ["501", "502"]) uni.out.add(id);
    for (const id of ["9001", "9002"]) uni.staff.add(id);
    await p.pass(20);
    uni.s.fail = 18;
    await p.run({ all: true, rating: "agree" });
    await p.pass(6);
    assert.deepEqual(uni.ev.posts.map((x) => x.key).sort(), ["course:501", "course:502", "staff:9001", "staff:9002"]);
  } finally { await p.engine.close(); }
  const down = finals(), q = await person("fg-down", down);
  try {
    down.out.add("501"); await q.pass(20);
    down.s.down = true;
    assert.match(String(await q.run({ all: true, rating: "agree" })), /None is in yet\.[\s\S]*Not in yet: Mathematics III[\s\S]*don't send them again/);
    const during = await q.pass(180);
    assert.equal(during.length, 1); assert.match(during[0], /keeps answering with errors/);
    down.s.down = false;
    const after = await q.pass(40);
    assert.equal(after.length, 1); assert.match(after[0], /has sent these evaluations/);
    assert.equal(down.ev.posts.length, 1);
  } finally { await q.engine.close(); }
});

test("switched to the VPS or closed while waiting on GUC: it stops at once, posts nothing more, and goes on when it runs again", async () => {
  const uni = finals(), p = await person("fg-switch", uni);
  try {
    uni.out.add("501"); await p.pass(20);
    uni.s.down = true;
    (p.engine.evals as any).d.sleep = () => new Promise(() => {}); // a real wait, that only a wake ends
    const asked = p.run({ all: true, rating: "agree" });
    for (let i = 0; i < 100 && !(await p.engine.evals.rows())[0].tries; i++) await new Promise((r) => setTimeout(r, 20));
    const at = Date.now(); await p.engine.evals.stop(); assert.ok(Date.now() - at < 2000);
    assert.match(String(await asked), /Not in yet/);
    uni.s.down = false; await p.pass(10);
    assert.equal(uni.ev.posts.length, 0, "the other side's to send now");
    p.engine.evals.start(); await p.pass(10);
    assert.equal(uni.ev.posts.length, 1);
  } finally { await p.engine.close(); }
});

test("an answer lost on the way is not sent twice, and one GUC says is done already counts as in", async () => {
  const uni = finals(), p = await person("fg-lost", uni);
  try {
    uni.out.add("501"); await p.pass(20);
    uni.ev.state.lose = true;
    await p.run({ all: true, rating: "agree" }); await p.pass(10);
    assert.equal(uni.ev.posts.length, 1);
    assert.equal((await p.engine.evals.rows())[0].state, "sent");
  } finally { await p.engine.close(); }
});

test("in their own words: the AI answers each question from them, asked once for all, again when it can't be read", async () => {
  const uni = finals(), asks: string[] = [];
  const p = await person("fg-say", uni, async (r) => { if (!/evaluations as a draft/.test(r.system)) return "{}"; asks.push(r.user); return asks.length === 1 ? "sorry" : '{"items":[{"item":1,"answers":[1,5,4,3,3],"remark":"Great lectures."},{"item":2,"answers":[5,2,3,3,3]}]}'; });
  try {
    uni.out.add("501"); uni.out.add("502"); await p.pass(20);
    await p.run({ all: true, rating: "agree", say: "Math had great lectures, circuits was messy" }); await p.pass(4);
    assert.equal(asks.length, 2);
    assert.match(asks[1], /Rate every statement \\?"agree/); assert.match(asks[1], /circuits was messy/);
    assert.equal(uni.ev.posts.length, 2);
  } finally { await p.engine.close(); }
});

test("on the VPS: asked from the PC it runs there; when the PC takes over it sends what is left, never what is in", async () => {
  const uni = finals(), vps = await person("fg-vps", uni), pc = await person("fg-vps", uni);
  const server = await serveWorker({ token: "t", port: 0, handlers: { call: (path: string, args: unknown[]) => (path === "worker.gucTool" ? runGucTool({ engine: vps.engine, owner: "fg-vps", subjects: [], now: vps.clock.t }, args[0] as any) : callPath(vps.engine, path, args)), workspace: async () => {}, lease: async () => { throw Error("no"); }, health: async () => ({}), notices: () => [] } as any });
  try {
    const client = new WorkerClient(`http://127.0.0.1:${(server.address() as any).port}`, "t");
    const ask = (r: Record<string, unknown>) => runGucTool({ engine: pc.engine, owner: "fg-vps", subjects: [], remote: (request, ctx) => client.call("worker.gucTool", [request, ctx]) }, { action: "guc.evaluate", ...r });
    uni.out.add("501"); await vps.pass(20);
    assert.match(String(await ask({ items: ["course:501"], rating: "strongly agree", always: true })), /Saved[\s\S]*Sent and confirmed by GUC: Mathematics III/);
    uni.out.add("502"); await vps.engine.evals.look(); uni.s.down = true;
    assert.match(String(await ask({ items: ["course:502"], rating: "agree" })), /Not in yet: Electrical Circuits I/);
    // The PC takes over with the VPS's state, through JSON as it travels.
    await mergeState(pc.engine.db, "fg-vps", JSON.parse(JSON.stringify(await exportState(vps.engine.db, "fg-vps", vps.clock.t))));
    assert.deepEqual((await pc.engine.evals.rows()).map((r) => [r.name, r.state]), [["Electrical Circuits I", "queued"], ["Mathematics III", "sent"]]);
    assert.equal((await pc.engine.organizer.settings()).evaluate?.rating, "strongly agree", "their standing choice came along");
    uni.s.down = false; pc.clock.t = vps.clock.t;
    await pc.pass(40);
    assert.deepEqual(uni.ev.posts.map((x) => x.key), ["course:501", "course:502"]);
    // And back: the VPS's older "queued" doesn't undo it, nor send it again.
    await mergeState(pc.engine.db, "fg-vps", JSON.parse(JSON.stringify(await exportState(vps.engine.db, "fg-vps", vps.clock.t))));
    assert.ok((await pc.engine.evals.rows()).every((r) => r.state === "sent"));
    await mergeState(vps.engine.db, "fg-vps", JSON.parse(JSON.stringify(await exportState(pc.engine.db, "fg-vps", pc.clock.t))));
    await vps.pass(40);
    assert.equal(uni.ev.posts.length, 2);
  } finally { server.close(); await vps.engine.close(); await pc.engine.close(); }
});

test("the page's own words decide a rating; a page without it is left for the person, not guessed", async () => {
  const q = (labels: string[]) => ({ questions: [{ name: "a", text: "", kind: "agree", options: labels.map((label, i) => ({ value: String(i), label })) }] }) as unknown as EvalForm;
  assert.deepEqual(rateAll(q(["Strongly Disagree", "Disagree", "Agree", "Strongly Agree"]), "strongly agree"), { a: "3" });
  assert.deepEqual(rateAll(q(["Agree", "Disagree"]), "slightly agree"), { a: "0" });
  assert.equal(rateAll(q(["1", "2", "3"]), "strongly agree"), undefined);
  assert.equal(mergePro(readPro({}), { evaluate: { rating: "agree" } }).evaluate?.rating, "agree");
  assert.equal(mergePro(readPro({ evaluate: { rating: "agree" } }), { level: "quiet" }).evaluate?.rating, "agree", "another setting leaves it");
  assert.equal(mergePro(readPro({ evaluate: { rating: "agree" } }), { evaluate: null }).evaluate, undefined);
  assert.ok(isReadRequest({ action: "guc.evaluate" })); assert.ok(!isReadRequest({ action: "guc.evaluate", all: true, rating: "agree" }));
});
