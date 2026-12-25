// The VPS worker's own database is Postgres 16 (worker/docker-compose.yml), and the other tests run on PGlite. This one
// needs a real server: CI gives it one (CLEM_TEST_POSTGRES, .github/workflows/checks.yml); without it, it is skipped.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { migrate, openPostgres } from "../desktop/engine/db.ts";
import { events } from "../desktop/engine/guc-sync.ts";
import { Jobs } from "../desktop/engine/jobs.ts";

const url = process.env.CLEM_TEST_POSTGRES, wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("on real Postgres every migration runs, twice, and events keep the order they were written in", { skip: !url }, async () => {
  const b = await openPostgres(url!), dir = join(import.meta.dirname, "../desktop/engine/migrations");
  try {
    await migrate(b, dir); await migrate(b, dir);
    const list = ["z", "a", "m", "b", "y"].map((k) => ({ key: "order:" + k, kind: "new_grade", courseKey: "c", title: k, detail: "" }));
    await b.db.tx((t) => events(t, "order-test", list as never));
    const rows = await b.db.query<{ title: string }>("select title from guc_events where owner_id = 'order-test' order by created_at, seq");
    assert.deepEqual(rows.map((r) => r.title), ["z", "a", "m", "b", "y"]);
  } finally { await b.close(); }
});

test("on real Postgres a job added now, set for later or tried again starts on time, also after a quiet stretch", { skip: !url }, async () => {
  const b = await openPostgres(url!), jobs = new Jobs(b);
  try {
    await jobs.start();
    const ran: Record<string, number[]> = {};
    for (const q of ["pg-a", "pg-b", "pg-c"]) await jobs.queue(q, async (d: { k: string }) => { (ran[d.k] ||= []).push(Date.now()); if (d.k === "fails" && ran.fails.length === 1) throw Error("first try"); }, { retries: 2, delay: 2 });
    await wait(20_000);
    const at = Date.now();
    await jobs.send("pg-a", { k: "now" }); await jobs.send("pg-b", { k: "later" }, { startAfter: 2 }); await jobs.send("pg-c", { k: "fails" });
    await wait(14_000);
    const late = { now: ran.now?.[0] - at, later: ran.later?.[0] - at - 2000, retry: ran.fails?.[1] - ran.fails?.[0] };
    assert.ok(late.now < 2000 && late.later < 3000 && late.retry < 9000, JSON.stringify(late));
    assert.deepEqual([ran.now.length, ran.later.length, ran.fails.length], [1, 1, 2]);
  } finally { await jobs.stop(); await b.close(); }
});
