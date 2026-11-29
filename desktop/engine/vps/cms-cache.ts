// Cleaning up the VPS (docs/GUC-VPS-ENGINE.md "Cleaning up the VPS"; owner, 2026-11-29: "make sure that ai knows when
// to cleanup files on vps, like files that are already available on cms. I don't want the space to be 100%"). A CMS
// file the worker saved is only a copy of what the CMS keeps, so its bytes on the VPS can go whenever room is needed:
// its row stays, marked 'cms' (on the CMS only), so checks never download it again and Clem reads it from the CMS when
// it is opened, sent or read. Only files still listed on the CMS are cleared, the least recently saved or used first,
// and never bytes one of the person's own files uses too. The person's own files are never touched here.
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { Db } from "../db.ts";
import { workspaceId } from "../check.ts";
import type { FileStore } from "../storage.ts";

export type Cleared = { files: number; bytes: number; names: string[] };
export type ClearOptions = {
  db: Db; owner: string;
  /** The worker's store (removes a path under its folder). */
  store: Pick<FileStore, "has" | "remove">;
  /** The worker's files folder, where each saved CMS file is also shown as guc_<material>.blob (a hard link). */
  files: string;
  /** Content (sha256) the person's own files on the VPS use: never cleared. */
  inUse: () => Promise<Set<string>>;
  /** Room is free again at once (DiskLimit.freed). */
  freed?: (bytes: number) => void;
  /** Stop once this many bytes are cleared (the automatic cleanup); all of them when left out. */
  need?: number;
  /** Only copies saved or last used more than this many days ago. */
  olderThanDays?: number;
  now?: number;
};

/** Clears copies of CMS files from the VPS, oldest first. Each is cleared at most once and is never downloaded again by
 *  a check (its row keeps its link); a file whose link changes on the CMS is saved again as new. */
export async function clearCmsCopies(o: ClearOptions): Promise<Cleared> {
  const now = o.now ?? Date.now();
  const rows = await o.db.query<{ file_id: string; material_id: string; path: string; sha256: string; size: string; name: string | null; used: Date | string }>(
    `select f.file_id, f.material_id, f.path, f.sha256, f.size, f.name, coalesce(f.last_access, f.saved_at) as used from file_objects f
      where f.owner_id = $1 and f.location = 'vps' and f.file_id like 'guc:%' and f.material_id is not null
        and exists (select 1 from guc_materials m where m.owner_id = f.owner_id and m.material_id = f.material_id and m.url is not null)
      order by coalesce(f.last_access, f.saved_at) asc limit 5000`, [o.owner]);
  const before = o.olderThanDays != null ? now - o.olderThanDays * 864e5 : Infinity;
  const own = await o.inUse().catch(() => new Set<string>());
  const out: Cleared = { files: 0, bytes: 0, names: [] };
  for (const r of rows) {
    if (o.need != null && out.bytes >= o.need) break;
    if (new Date(r.used).getTime() > before) continue;
    if (own.has(r.sha256)) continue;
    // The same bytes under another CMS entry that stays (a file posted twice) are cleared with it only when that one
    // is cleared too: its row would point at a path that's gone.
    const [shared] = await o.db.query("select 1 from file_objects where owner_id = $1 and location = 'vps' and path = $2 and file_id <> $3 limit 1", [o.owner, r.path, r.file_id]);
    // Cleared by another run at the same time (the beat's and one the AI asked for): counted once.
    const done = await o.db.query("update file_objects set location = 'cms', path = $3 where owner_id = $1 and file_id = $2 and location = 'vps' and path = $4 returning 1", [o.owner, r.file_id, "cms:" + r.material_id, r.path]);
    if (!done.length) continue;
    await rm(join(o.files, workspaceId(r.material_id) + ".blob"), { force: true }).catch(() => {});
    out.files++;
    if (out.names.length < 20) out.names.push(r.name || r.material_id);
    if (shared) continue;
    if (await o.store.has(r.path)) {
      await o.store.remove(r.path);
      const size = Number(r.size) || 0;
      out.bytes += size;
      o.freed?.(size);
    }
  }
  return out;
}

/** Plain words for the AI about what was cleared. */
export function clearedNote(c: Cleared) {
  if (!c.files) return { cleared: 0, note: "There were no copies of CMS files to clear on the VPS. Say so plainly." };
  return { cleared: c.files, freedMB: Math.round(c.bytes / 1048576), examples: c.names.slice(0, 8), note: "These were only copies: the files stay on the CMS, and Clem reads them from there when needed. The person's own files weren't touched. Say so in one or two plain sentences." };
}
