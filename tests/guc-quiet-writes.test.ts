// What a GUC sync writes when little changed (desktop/engine/guc-sync.ts): only the part that did. The server counted
// about a million rewrites of 557 file rows in 33 days. Made-up site, scripts/bench-guc-engine.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { portalUrls } from "../core/guc/parse.ts";
import { Engine } from "../desktop/engine/index.ts";
import { bigSite } from "../scripts/bench-guc-engine.ts";
import { checkGrade, examSeats, fakeGuc, host, noWait } from "./guc-fake.ts";

const TABLES = ["guc_courses", "guc_schedule_slots", "guc_grades", "guc_deadlines", "guc_announcements", "guc_materials"];
/** Every row's own version: a rewritten row, even with the same values, gets another. */
const versions = async (e: Engine) => new Map((await Promise.all(TABLES.map(async (t) => (await e.db.query<{ v: string }>(`select ctid::text || '/' || xmin::text as v from ${t}`)).map((r) => t + r.v)))).flat().map((v) => [v, true]));
const rows = async (e: Engine) => JSON.stringify(await Promise.all(TABLES.map((t) => e.db.query(`select * from ${t}`))));
const written = (a: Map<string, true | boolean>, b: Map<string, true | boolean>) => [...b.keys()].filter((k) => !a.has(k)).length;

test("a sync that finds one small change writes that part alone; one that finds nothing writes no rows", async () => {
  let pages: any = { ...bigSite(), [portalUrls.exams]: examSeats(), [portalUrls.grades]: checkGrade() };
  const http = (r: any, c: any) => fakeGuc(pages, { etags: true }).http(r, c);
  const engine = await Engine.open("writes", host(), { http, sleep: noWait, memory: true, jobs: false, clock: () => Date.UTC(2026, 10, 14, 10, 0) });
  try {
    await engine.connect("student.name", "secret"); await engine.sync();
    let was = await versions(engine); const all = was.size, same = await rows(engine);
    await engine.sync();
    let now = await versions(engine); const nothing = written(was, now); was = now;
    pages = { ...pages, [portalUrls.exams]: examSeats("C3.110") };
    await engine.sync();
    now = await versions(engine); const seat = written(was, now); was = now;
    if (process.env.SHOW) console.log("WRITES", JSON.stringify({ all, nothing, seat }));
    assert.ok(all > 500);
    assert.equal(nothing, 0); assert.equal(seat, 0, "an exam seat is in the snapshot, not in these tables");
    assert.equal(await rows(engine), same, "the same rows in the same order");
    pages = { ...bigSite({ extra: true }), [portalUrls.exams]: examSeats("C3.110"), [portalUrls.grades]: checkGrade() };
    await engine.sync();
    assert.equal((await engine.db.query("select 1 from guc_materials")).length, 505, "a new file arrives");
    // A table that lost rows is put right by the next sync that saves.
    await engine.db.query("delete from guc_grades where grade_id in (select grade_id from guc_grades limit 1)");
    await engine.db.query("update guc_schedule_slots set location = 'nowhere'");
    pages = { ...pages, [portalUrls.exams]: examSeats("C4.001") };
    await engine.sync();
    assert.equal((await engine.db.query("select 1 from guc_schedule_slots where location = 'nowhere'")).length, 0);
    assert.equal((await engine.db.query("select 1 from guc_grades")).length, 4);
  } finally { await engine.close(); }
});

test("a pulse with nothing due reads a few times, never the snapshot", async () => {
  let t = Date.UTC(2026, 10, 14, 10, 0);
  const engine = await Engine.open("pulse", host(), { http: fakeGuc(bigSite(), { etags: true }).http, sleep: noWait, memory: true, jobs: false, clock: () => t });
  try {
    await engine.connect("student.name", "secret"); await engine.sync(); await engine.pulse(); t = Date.now();
    await engine.db.query("update guc_snapshots set seen = jsonb_set(seen, '{lastRead}', $1::jsonb)", [JSON.stringify(Object.fromEntries(["mail", "pages", "catalog", "grades", "exams", "attendance", "courses", "schedule", "transcript"].map((p) => [p, t])))]);
    await engine.db.query("update guc_snapshots set seen = jsonb_set(seen, '{evaluate}', '{\"at\":1,\"said\":\"closed\"}')");
    const sent: string[] = [], query = engine.db.query.bind(engine.db); (engine.db as any).query = (sql: string, p?: unknown[]) => { sent.push(sql); return query(sql, p); };
    await engine.pulse();
    assert.deepEqual(sent.filter((s) => /select data|data, pages/.test(s)), []);
  } finally { await engine.close(); }
});

test("a portal that answers too slowly loses its own part only: the rest is saved, and it is read again next time", async () => {
  const guc = fakeGuc({ ...bigSite(), [portalUrls.exams]: examSeats(), [portalUrls.grades]: checkGrade() }); let slow = false, posts = 0;
  const http = async (r: any, c: any) => { if (slow && r.method === "POST" && r.url.includes("CheckGrade")) { posts++; await new Promise((ok) => setTimeout(ok, 60)); } return guc.http(r, c); };
  const engine = await Engine.open("slow", host(), { http, sleep: noWait, memory: true, jobs: false, clock: () => Date.UTC(2026, 10, 14, 10, 0) });
  try {
    await engine.connect("student.name", "secret");
    slow = true; (engine as any).partMs = 20;
    const status = await engine.sync();
    assert.equal(posts, 1, "it stops after the page that ran past the limit");
    assert.ok(!status.error);
    assert.ok(status.stats?.missed?.includes("grades"), JSON.stringify(status.stats));
    assert.ok((await engine.db.query("select 1 from guc_materials")).length > 500);
  } finally { await engine.close(); }
});
