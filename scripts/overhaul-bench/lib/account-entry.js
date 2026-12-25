// The account worker under measurement, unchanged, behind a D1 binding that reports what each statement read and wrote.
// Bundled by lib/account-service.mjs with "account-worker-under-test" pointing into the tree; runs in local workerd only.
import worker from "account-worker-under-test";
const log = [];
let current = null;
const note = (sql, meta) => { if (!current) return; current.queries++; current.rowsRead += meta?.rows_read || 0; current.rowsWritten += meta?.rows_written || 0; current.d1Ms += meta?.duration || 0; if (!meta || meta.rows_read === undefined) current.unknown++; };
function counted(DB, entry) {
  const noted = (sql, meta) => { const was = current; current = entry; note(sql, meta); current = was; };
  const wrap = (sql, st) => ({
    __st: st, __sql: sql,
    bind: (...v) => wrap(sql, st.bind(...v)),
    async all() { const r = await st.all(); noted(sql, r.meta); return r; },
    async run() { const r = await st.run(); noted(sql, r.meta); return r; },
    // D1's first() runs the same statement and hands back row one, without the counts: all() gives both.
    async first(column) { const r = await st.all(); noted(sql, r.meta); const row = r.results?.[0] ?? null; return column && row ? row[column] : row; },
    async raw(o) { const r = await st.all(); noted(sql, r.meta); const rows = r.results.map((x) => Object.values(x)); return o?.columnNames ? [Object.keys(r.results[0] || {}), ...rows] : rows; },
  });
  return { prepare: (sql) => wrap(sql, DB.prepare(sql)), async batch(list) { const rs = await DB.batch(list.map((s) => s.__st)); rs.forEach((r, i) => noted(list[i].__sql, r.meta)); return rs; }, exec: (sql) => DB.exec(sql) };
}
const route = (path) => path.replace(/\/[0-9a-f]{8}-[0-9a-f-]{27}(?=\/|$)/gi, "/:id").replace(/\/\d+(?=\/|$)/g, "/:n");
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/__bench/log") return Response.json(log.splice(0));
    if (url.pathname === "/__bench/noop") return new Response("{}");
    if (url.pathname === "/__bench/sql") { const { sql, args } = await request.json(); const r = await env.DB.prepare(sql).bind(...(args || [])).all(); return Response.json(r.results); }
    const e = { at: Date.now(), route: request.method + " " + route(url.pathname), by: (request.headers.get("authorization") || "none").split(" ")[0], queries: 0, rowsRead: 0, rowsWritten: 0, d1Ms: 0, unknown: 0, status: 0, ms: 0 };
    try { const r = await worker.fetch(request, { ...env, DB: counted(env.DB, e) }, ctx); e.status = r.status; return r; }
    catch (error) { e.status = 599; throw error; }
    finally { e.ms = Date.now() - e.at; log.push(e); if (log.length > 20000) log.shift(); }
  },
  async scheduled(event, env, ctx) { const e = { at: Date.now(), route: "CRON hourly", by: "cron", queries: 0, rowsRead: 0, rowsWritten: 0, d1Ms: 0, unknown: 0, status: 200, ms: 0 }; await worker.scheduled(event, { ...env, DB: counted(env.DB, e) }, ctx); e.ms = Date.now() - e.at; log.push(e); },
};
