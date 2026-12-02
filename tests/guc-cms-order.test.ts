// The CMS tab lists a course's files as GUC does (owner, 2026-12-02: "oct 12 is in the middle of nov"): the CMS writes
// "Week: 2026-11-2", which a two-digit date pattern missed, so those weeks sorted last and October landed between
// November weeks; and files inside a week came by id, not in GUC's order. Real CSEN 301 data, 2026-12-01.
import { test } from "node:test";
import assert from "node:assert/strict";
import { migrate, openPglite } from "../desktop/engine/db.ts";
import { materials } from "../desktop/engine/guc-read.ts";
import { weekLabel } from "../core/guc/hub.ts";
import { migrations } from "./guc-fake.ts";

// As GUC's course page lists them: newest week first, and its own order inside a week (282430 before 280933).
const PAGE: [string, string, string][] = [
  ["2026-12-1", "288895", "Week 11 - Hash Tables"], ["2026-11-23", "287853", "Week 10 Lecture slides - Yomna"], ["2026-11-23", "288263", "Lecture 10 - PPT"],
  ["2026-11-16", "286492", "Slides PDF Trees 1"], ["2026-11-16", "286769", "Midterm Solution"], ["2026-11-9", "285081", "Week 8 PDF"], ["2026-11-2", "284297", "Week 7 slides"],
  ["2026-10-12", "282430", "Midterm Exams"], ["2026-10-12", "280933", "Week 6 - Slides"], ["2026-10-5", "279970", "Week 5 - Queues"], ["2026-9-6", "272270", "Course outline"], ["2026-9-6", "287255", "Late file"],
];

test("CMS weeks are newest first and never interleave; files keep GUC's order inside their week", async () => {
  const { backend } = await openPglite();
  await migrate(backend, migrations);
  const db = backend.db, owner = "o1", course = "351:70";
  const rows = [...PAGE, ["2026-11-9", "999999", "Not in the snapshot yet"] as [string, string, string]];
  // Inserted out of order, as the table holds them.
  for (const [week, id, title] of [...rows].sort((a, b) => a[1].localeCompare(b[1])))
    await db.query("insert into guc_materials (owner_id, material_id, course_key, week, title, kind, url) values ($1, $2, $3, $4, $5, 'Lecture slides', $6)", [owner, id, course, "Week: " + week, title, `https://cms.guc.edu.eg/Uploads/${id}.pdf`]);
  const data = { materials: [{ id: "x1", courseKey: "other", week: "Week: 2026-12-1", title: "", kind: "", url: "" }, ...PAGE.map(([week, id, title]) => ({ id, courseKey: course, week: "Week: " + week, title, kind: "Lecture slides", url: "" }))] };
  await db.query("insert into guc_snapshots (owner_id, pages, data, seen, stats) values ($1, '{}', $2, '{}', '{}')", [owner, data]);

  const m = await materials(db, owner, course);
  assert.deepEqual(m.weeks.map((w) => w.date), ["2026-12-01", "2026-11-23", "2026-11-16", "2026-11-09", "2026-11-02", "2026-10-12", "2026-10-05", "2026-09-06"]);
  assert.deepEqual(m.weeks.find((w) => w.date === "2026-10-12")!.items.map((i) => i.id), ["282430", "280933"], "GUC's order, not id order");
  assert.deepEqual(m.weeks.find((w) => w.date === "2026-11-09")!.items.map((i) => i.id), ["285081", "999999"], "a file the snapshot doesn't hold yet comes after");
  assert.deepEqual(m.weeks.find((w) => w.date === "2026-09-06")!.items.map((i) => i.id), ["272270", "287255"], "each file in the week GUC lists it under");
  // No snapshot at all (an old database): still by date, files by id.
  await db.query("delete from guc_snapshots");
  assert.deepEqual((await materials(db, owner, course)).weeks.map((w) => w.date)[4], "2026-11-02");
  await backend.close?.();
});

test("week labels read single-digit CMS dates", () => {
  assert.match(weekLabel("Week: 2026-11-2", "short"), /^Week of (Nov 2|2 Nov)$/);
  assert.match(weekLabel("Week: 2026-11-07"), /^Week of (November 7|7 November)$/);
  assert.equal(weekLabel("General"), "General");
});
