// The GPA GUC works out a night after a final grade comes out (owner, 2026-12-28): "refresh" said 2.08 while the website
// already said 2.04. Which page is read, what is said until GUC's number follows, and how soon Clem looks again.
import assert from "node:assert/strict";
import test from "node:test";
import { gpaBehind, type GpaRow } from "../core/guc/gpa.ts";
import { urls } from "../core/guc/parse.ts";
import { runGucTool } from "../desktop/engine/ai-tools.ts";
import { Engine } from "../desktop/engine/index.ts";
import { cairoAt } from "../core/proactivity/settings.ts";
import { fakeGuc, host, site, type FakePage } from "./guc-fake.ts";

const noWait = async () => {};
const Y = "ctl00$ctl00$ContentPlaceHolderright$ContentPlaceHoldercontent$stdYrLst";
const PAUSED = "<div>Your request to refresh the transcript page has been temporarily paused due to server overload.</div>";
/** Two study years; the German grade and the printed GPA change apart, as on GUC. */
function uni() {
  const s = { german: false, gpa: "2.00", paused: false, posted: [] as string[] };
  const page: FakePage = (r) => {
    if (s.paused) return PAUSED;
    const year = Object.values(r.form || {}).find((v) => /^202\d$/.test(String(v)));
    if (year) s.posted.push(String(year));
    const select = `<select name="${Y}"><option value="0">Choose</option>${["2026", "2025"].map((y) => `<option value="${y}"${y === year ? ' selected="selected"' : ""}>${y}-${Number(y) + 1}</option>`).join("")}</select>`;
    const table = (label: string, rows: string[][]) => `<table><tr><td><strong>${label}</strong></td></tr><tr><th>Course Name</th><th>Numeric</th><th>Grade</th><th>Hours</th></tr>${rows.map((x) => `<tr>${x.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</table>`;
    const body = year === "2025" ? table("Winter 2025", [["Mathematics I", "1.70", "B+", "8"], ["Physics I", "2.30", "C+", "8"]])
      : year === "2026" ? table("Winter 2026", [["Basic German 3", s.german ? "1.00" : "", s.german ? "A" : "", "4"], ["Mathematics III", "", "", "8"]]) : "";
    return `<html><body><form>Transcript${select}${body}${year ? `<span id="x_cmGpaLbl">${s.gpa}</span>` : ""}</form></body></html>`;
  };
  return { s, guc: fakeGuc({ ...site(), [urls.transcript]: page }) };
}
async function student(owner: string) {
  const u = uni(), clock = { t: cairoAt("2026-12-27", "10:00") };
  const engine = await Engine.open(owner, host(), { http: u.guc.http, sleep: noWait, memory: true, jobs: false, clock: () => clock.t });
  await engine.connect("student.name", "secret");
  for (let i = 0; i < 4; i++) await engine.sync();
  const ask = async (action: string) => String(await runGucTool({ engine, owner, subjects: [], now: clock.t }, { action }));
  return { ...u, clock, engine, ask };
}

test("one refresh gives the GPA the website shows, whichever year was read last", async () => {
  const { s, engine } = await student("gpa-refresh");
  try {
    assert.equal((await engine.term()).gpa?.cumulative, 2);
    s.german = true; await engine.sync();
    // Out in the morning: GUC still prints the GPA without it.
    assert.deepEqual([(await engine.term()).gpa?.cumulative, (await engine.term()).gpaBehind?.gpa?.toFixed(2)], [2, "1.73"]);
    // Last year read since, as a pulse does once a day.
    await engine.db.query("update guc_snapshots set seen = jsonb_set(jsonb_set(seen, '{transcript,at,2025-2026}', '1'), '{transcript,at,2026-2027}', '2')");
    s.gpa = "1.73"; s.posted.length = 0;
    await engine.resync();
    assert.deepEqual(s.posted, ["2026"], "this year's page, the only one whose GPA counts");
    assert.equal((await engine.term()).gpa?.cumulative, 1.73);
    assert.equal((await engine.term()).gpaBehind, undefined);
  } finally { await engine.close(); }
});

test("until GUC counts the grade, the answer is the GPA with it, and says GUC's follows", async () => {
  const { s, clock, engine, ask } = await student("gpa-behind");
  try {
    assert.match(await ask("guc.grades"), /GPA on the transcript: 2\.00$/);
    s.german = true; await engine.sync();
    const now = await ask("guc.grades");
    assert.match(now, /GPA: 1\.73 with every final grade above/);
    assert.match(now, /still prints 2\.00, which does NOT count the newest final grade/);
    // The person doesn't have to ask: Clem looks again every half hour, at night too, and not in between.
    clock.t = cairoAt("2026-12-28", "01:30");
    await engine.db.query("update guc_snapshots set seen = jsonb_set(seen, '{lastRead}', $1::jsonb)", [JSON.stringify(Object.fromEntries(["mail", "pages", "catalog", "grades", "exams", "attendance", "courses", "schedule", "transcript"].map((p) => [p, clock.t - 5 * 60_000])))]);
    s.gpa = "1.73"; s.posted.length = 0;
    await engine.pulse();
    assert.deepEqual(s.posted, [], "five minutes later: not yet");
    clock.t += 26 * 60_000;
    await engine.pulse();
    assert.deepEqual(s.posted, ["2026"]);
    assert.match(await ask("guc.grades"), /GPA on the transcript: 1\.73$/);
  } finally { await engine.close(); }
});

test("a refresh GUC wouldn't answer says so, and the next pulse reads this year's page", async () => {
  const { s, engine, ask } = await student("gpa-paused");
  try {
    s.german = true; s.gpa = "1.73"; s.paused = true;
    assert.match(await ask("guc.resync"), /couldn't read .*transcript/);
    s.paused = false; s.posted.length = 0;
    await engine.pulse();
    assert.deepEqual(s.posted, ["2026"]);
    assert.equal((await engine.term()).gpa?.cumulative, 1.73);
  } finally { await engine.close(); }
});

test("a refresh during a pulse reads everything after it, not just what the pulse was reading", async () => {
  const { s, engine } = await student("gpa-joined");
  try {
    await engine.db.query("update guc_snapshots set seen = jsonb_set(seen, '{lastRead,mail}', '0')");
    s.german = true; s.gpa = "1.73"; s.posted.length = 0;
    const pulse = engine.pulse(), both = [engine.resync(), engine.resync()];
    await pulse; await Promise.all(both);
    assert.equal((await engine.term()).gpa?.cumulative, 1.73);
    assert.deepEqual(s.posted, ["2026"], "two refreshes at once are one");
  } finally { await engine.close(); }
});

test("behind: only for a grade that just came out, and never for good", () => {
  const row = (name: string, numeric: number | null, semester = "Winter 2025"): GpaRow => ({ name, numeric, hours: 8, semester });
  const was = [row("Maths", 2)], now = [...was, row("Physics", 1, "Winter 2026")], DAY = 864e5;
  assert.deepEqual(gpaBehind({ rows: was, official: 2 }, { rows: now, official: 2 }, 5, true), { at: 5, gpa: 1.5 });
  assert.equal(gpaBehind({ rows: was, official: 2 }, { rows: now, official: 1.5 }, 5, true), undefined, "GUC counted it at once");
  assert.equal(gpaBehind({ rows: was, official: 2 }, { rows: now, official: 2 }, 5, false), undefined, "a year read for the first time is no news");
  assert.deepEqual(gpaBehind({ rows: was, official: 3 }, { rows: now, official: 3 }, 5, true), { at: 5 }, "a sum that never matched GUC's gives no number of its own");
  assert.equal(gpaBehind({ rows: now, official: 3 }, { rows: now, official: 3 }, 5, true), undefined, "a sum that doesn't match is no sign of a new grade");
  const behind = { at: 5, gpa: 1.5 };
  assert.deepEqual(gpaBehind({ rows: now, official: 2, behind }, { rows: now, official: 2 }, 5 + DAY, true), behind);
  assert.equal(gpaBehind({ rows: now, official: 2, behind }, { rows: now, official: 2 }, 5 + 3 * DAY, true), undefined);
});
