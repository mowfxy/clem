// Clem's jobs when nothing happens (desktop/engine/jobs.ts): few looks at the queues, and every job still starts on time.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Jobs } from "../desktop/engine/jobs.ts";
import { openPglite } from "../desktop/engine/db.ts";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
test("an idle engine rarely looks at its queues; a job added now, set for later or tried again starts at once", async () => {
  const { pg, backend } = await openPglite();
  const jobs = new Jobs(backend);
  try {
    await jobs.start();
    const ran: Record<string, number[]> = {}; const note = (k: string) => (ran[k] ||= []).push(Date.now());
    for (const q of ["a", "b", "c", "d", "e", "f", "g"]) await jobs.queue(q, async (d: { k?: string }) => { note(d.k || q); if (d.k === "fails" && ran.fails.length === 1) throw Error("first try"); }, { retries: 1, delay: 2 });
    await wait(1500);
    let n = 0, looks = 0; const touch = (sql: unknown) => { if (/pgboss/.test(String(sql))) n++; if (/job_common|flow/.test(String(sql)) && /state < 'active'|flow/.test(String(sql))) looks++; };
    const q = pg.query.bind(pg), x = pg.exec.bind(pg);
    (pg as any).query = (sql: string, ...r: unknown[]) => { touch(sql); return (q as any)(sql, ...r); }; (pg as any).exec = (sql: string, ...r: unknown[]) => { touch(sql); return (x as any)(sql, ...r); };
    const SECONDS = Number(process.env.IDLE_S || 20);
    await wait(SECONDS * 1000);
    if (process.env.SHOW) console.log("IDLE", JSON.stringify({ seconds: SECONDS, statements: n, looks }));
    assert.ok(looks <= 8 * Math.ceil(SECONDS / 30), `${looks} looks for work in ${SECONDS} idle seconds`);
    const at = Date.now();
    await jobs.send("a", { k: "now" }); await jobs.send("b", { k: "later" }, { startAfter: 2 }); await jobs.send("c", { k: "fails" });
    await Promise.all([1, 2, 3, 4].map(() => jobs.send("d", { k: "row" })));
    await wait(12_000);
    const late = { now: ran.now[0] - at, later: ran.later[0] - at - 2000, retry: ran.fails[1] - ran.fails[0], fourth: ran.row[3] - at };
    if (process.env.SHOW) console.log("LATE", JSON.stringify(late));
    assert.ok(late.now < 1000 && late.later < 1500 && late.retry < 7000 && late.fourth < 3000, JSON.stringify(late));
  } finally { await jobs.stop(); await backend.close(); }
});
