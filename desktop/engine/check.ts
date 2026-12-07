// Saving a subject's CMS files (docs/GUC-VPS-ENGINE.md → Checks and saved files): after the course page is read (only
// when it changed), every file its save rules keep that isn't saved yet, or whose link changed, is downloaded once,
// hashed, stored once per content and shown in the subject's Files. Nothing else is downloaded.
import { materialFile } from "../../core/guc/hub.ts";
import { materialKind, matches, weekNumbers, type SaveRules } from "../../core/guc/rules.ts";
import type { Db } from "./db.ts";
import { GucError } from "./errors.ts";
import { fetchFile, fileSize, type GucClient } from "./guc-client.ts";
import { sha256, type FileStore } from "./storage.ts";

/** `failed`: files downloaded but not stored (a storage error, not a broken link); `storeError` says the first one's. */
export type SaveStats = { requests: number; bytes: number; saved: number; skipped: number; deduped: number; ms: number; failed: number; storeError?: string };
export const noStats = (): SaveStats => ({ requests: 0, bytes: 0, saved: 0, skipped: 0, deduped: 0, ms: 0, failed: 0 });
const GUC_HOST = /^https:\/\/([\w-]+\.)*guc\.edu\.eg\//;
/** The workspace file id a saved CMS file shows under in Files ("guc_<material>"); the viewer and the AI read it there. */
export const workspaceId = (materialId: string) => "guc_" + materialId.replace(/[^\w-]/g, "_").slice(0, 96);

/** Downloads what `rules` keep from the course and isn't saved yet. Two at a time (the client's per-host limit). */
export async function saveFiles(o: { db: Db; owner: string; subjectId: string; courseKey: string; rules: SaveRules; client: () => GucClient; store: FileStore }): Promise<SaveStats> {
  const { db, owner, store } = o, started = Date.now();
  const stats = noStats();
  const materials = await db.query<{ material_id: string; week: string; title: string; kind: string; url: string }>("select material_id, week, title, kind, url from guc_materials where owner_id = $1 and course_key = $2", [owner, o.courseKey]);
  if (!materials.length) return { ...stats, ms: Date.now() - started };
  const saved = new Map((await db.query<{ file_id: string; url: string | null }>("select file_id, url from file_objects where owner_id = $1 and file_id = any($2::text[])", [owner, materials.map((m) => "guc:" + m.material_id)])).map((r) => [r.file_id, r.url]));
  // Files a size rule turned away after downloading (GUC didn't say the size up front): not asked for again.
  // Skipped only while still over the limit it has now: a raised or removed limit saves them.
  const limit = o.rules.maxMB ? o.rules.maxMB * 1024 * 1024 : 0;
  const tooBig = new Map((await db.query<{ material_id: string; url: string; size: string | number }>("select material_id, url, size from guc_too_big where owner_id = $1", [owner])).map((r) => [r.material_id + "|" + r.url, Number(r.size)]));
  const refused = (m: { material_id: string; url: string }) => { const size = tooBig.get(m.material_id + "|" + m.url); return !!limit && size !== undefined && size > limit; };
  const weeks = weekNumbers(materials.map((m) => m.week));
  const wanted = materials.filter((m) => {
    const keep = m.url && GUC_HOST.test(m.url) && materialKind(m) !== "links" && matches(o.rules, m, { week: weeks.get(m.week) }) && saved.get("guc:" + m.material_id) !== m.url && !refused(m);
    if (!keep) stats.skipped++;
    return keep;
  });
  let client: GucClient | undefined, writing: Promise<void> = Promise.resolve();
  const queue = [...wanted];
  const one = async () => {
    for (let m = queue.shift(); m; m = queue.shift()) {
      client ||= o.client();
      const before = client.requests;
      let file: { bytes: Uint8Array; type: string };
      try {
        if (limit) { const size = await fileSize(client, m.url); if (size && size > limit) { stats.skipped++; continue; } }
        file = await fetchFile(client, m.url);
        stats.bytes += file.bytes.length;
        if (limit && file.bytes.length > limit) {
          stats.skipped++;
          await db.query("insert into guc_too_big (owner_id, material_id, url, size) values ($1, $2, $3, $4) on conflict (owner_id, material_id, url) do update set size = excluded.size, seen_at = now()", [owner, m.material_id, m.url, file.bytes.length]);
          continue;
        }
      } catch (e) {
        if (e instanceof GucError && (e.kind === "auth" || e.kind === "offline")) throw e;
        stats.skipped++; // a broken link on CMS: tried again next check
        continue;
      } finally { stats.requests += client.requests - before; }
      // Downloads overlap; storing is one at a time, so the same bytes fetched twice at once are still kept once. A
      // file that couldn't be stored (disk full, a store offline) is counted apart from broken links and tried again
      // next check; it never stops the ones after it.
      const done = writing.then(() => keep(o, m, file, stats));
      writing = done.catch(() => {});
      try { await done; }
      catch (e) { stats.failed++; stats.storeError ||= (e as Error)?.message || String(e); }
    }
  };
  await Promise.all([one(), one()]);
  return { ...stats, ms: Date.now() - started };
}

/** One CMS file the person asked for by name ("download this lecture", "save the sheet and solve it"), whatever the
 *  save rules say; the AI's guc.save. `subjectId` is the subject it shows under in Files (the course's linked one), or
 *  null. Saved before and unchanged: nothing is downloaded again. */
export async function saveOne(o: { db: Db; owner: string; subjectId: string | null; materialId: string; client: () => GucClient; store: FileStore }) {
  const { db, owner } = o;
  const [m] = await db.query<{ material_id: string; course_key: string; week: string; title: string; url: string }>("select material_id, course_key, week, title, url from guc_materials where owner_id = $1 and material_id = $2", [owner, o.materialId]);
  if (!m?.url) throw new GucError("unavailable", "no such file", "This file is no longer on the CMS.");
  if (!GUC_HOST.test(m.url)) throw new GucError("unavailable", "not a GUC file", "That item is a link to another site, not a CMS file Clem can save.");
  const { name } = materialFile(m.url, m.title);
  const [was] = await db.query<{ url: string | null }>("select url from file_objects where owner_id = $1 and file_id = $2", [owner, "guc:" + m.material_id]);
  if (was?.url === m.url) return { name, saved: false, already: true };
  const stats = noStats();
  const file = await fetchFile(o.client(), m.url);
  await keep({ db, owner, subjectId: o.subjectId as string, courseKey: m.course_key, store: o.store }, m, file, stats);
  return { name, saved: true, already: false, size: file.bytes.length };
}

async function keep(o: { db: Db; owner: string; subjectId: string; courseKey: string; store: FileStore }, m: { material_id: string; week: string; title: string; url: string }, file: { bytes: Uint8Array; type: string }, stats: SaveStats) {
  const { db, owner, store } = o, hash = sha256(file.bytes), { name, type } = materialFile(m.url, m.title);
  const mime = type === "application/octet-stream" && file.type ? file.type : type, ext = /\.([a-z0-9]{1,5})$/i.exec(name)?.[1]?.toLowerCase() || "";
  // The same bytes saved before (another entry, or the same file posted again): no second copy.
  const [twin] = await db.query<{ path: string }>("select path from file_objects where owner_id = $1 and sha256 = $2 and location = $3 limit 1", [owner, hash, store.location]);
  const path = twin && await store.has(twin.path) ? twin.path : await store.put(hash, ext, file.bytes, { item: "cms:" + m.material_id, name });
  if (twin?.path === path) stats.deduped++;
  const [was] = await db.query<{ path: string; sha256: string }>("select path, sha256 from file_objects where owner_id = $1 and file_id = $2", [owner, "guc:" + m.material_id]);
  if (was?.sha256 === hash && was.path === path) {
    // A new link to the same bytes: nothing new to show.
    await db.query("update file_objects set url = $3 where owner_id = $1 and file_id = $2", [owner, "guc:" + m.material_id, m.url]);
    return;
  }
  await store.expose(workspaceId(m.material_id), path);
  await db.tx(async (t) => {
    await t.query(`insert into file_objects (owner_id, file_id, location, path, sha256, size, material_id, subject_id, url, name, mime, saved_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now())
      on conflict (owner_id, file_id) do update set location = excluded.location, path = excluded.path, sha256 = excluded.sha256, size = excluded.size, subject_id = excluded.subject_id, url = excluded.url, name = excluded.name, mime = excluded.mime, saved_at = now()`,
      [owner, "guc:" + m.material_id, store.location, path, hash, file.bytes.length, m.material_id, o.subjectId, m.url, name, mime]);
    await t.query("insert into guc_events (owner_id, event_key, kind, course_key, title, detail) values ($1, $2, 'file_saved', $3, $4, $5) on conflict do nothing",
      [owner, `file:${m.material_id}:${hash.slice(0, 16)}`, o.courseKey, name, JSON.stringify({ id: m.material_id, size: file.bytes.length, week: m.week, type: mime, subjectId: o.subjectId })]);
  });
  stats.saved++;
  // The bytes this file held before, when nothing else uses them any more.
  if (was && was.path !== path) {
    const [used] = await db.query("select 1 from file_objects where owner_id = $1 and path = $2 limit 1", [owner, was.path]);
    if (!used) await store.remove(was.path);
  }
}
