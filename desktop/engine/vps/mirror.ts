// The worker's copy of the workspace (docs/GUC-VPS-ENGINE.md "Full agent on the worker"). The desktop owns the
// workspace and sends a mirror of it (core/workspace-ops.ts mirrorOf) whenever it is saved; the worker never edits that
// copy. What its agent changes is queued as ops (workspace_ops), and the workspace it reads is the last mirror with its
// own ops not yet applied by the window put back on top, so later turns see what it did. Text copies of the files the
// desktop sends sit beside it (text/<id>.txt), so the agent reads notes whether or not their bytes are on the VPS.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Db } from "../db.ts";
import { applyOps, workspaceOp, type OpWorkspace, type QueuedOp, type WorkspaceOp } from "../../../core/workspace-ops.ts";

type Mirror = OpWorkspace & { applied?: number; [k: string]: unknown };
const EMPTY: Mirror = { chats: [], spaces: [], files: [], studySets: [], plans: [], memory: "", automations: [], applied: 0 };
const FILE_ID = /^[\w-]{1,100}$/;
const TEXT_CACHE = 64_000_000;

export class WorkspaceMirror {
  private db: Db; private owner: string; private dir: string;
  private cached?: Mirror;
  /** Text copies already read, newest last, kept up to TEXT_CACHE characters: each Telegram turn reads them all. */
  private textCache = new Map<string, string | null>(); private textChars = 0;
  constructor(o: { db: Db; owner: string; dir: string }) { this.db = o.db; this.owner = o.owner; this.dir = o.dir; }
  private get file() { return join(this.dir, "workspace.json"); }

  /** The desktop's latest mirror (an older worker may have kept a snapshot there: read as empty). */
  async base(): Promise<Mirror> {
    if (!this.cached) {
      const raw = JSON.parse(await readFile(this.file, "utf8").catch(() => "null"));
      this.cached = raw && raw.__mirror ? raw : { ...EMPTY };
    }
    return this.cached!;
  }
  /** Stores what the desktop sent (an atomic write). */
  async push(mirror: unknown) {
    if (!mirror || typeof mirror !== "object" || !(mirror as Mirror & { __mirror?: boolean }).__mirror) throw Error("Not a workspace mirror.");
    await mkdir(this.dir, { recursive: true });
    const tmp = this.file + "." + crypto.randomUUID() + ".tmp";
    await writeFile(tmp, JSON.stringify(mirror));
    await rename(tmp, this.file);
    this.cached = mirror as Mirror;
  }
  /** The workspace as the agent sees it: the mirror and, on top, its own ops the window hasn't applied yet. */
  async current(): Promise<Mirror> {
    const base = await this.base();
    // Taken ones too: the window has them, but this mirror is only replaced by its next push.
    const ops = await this.pending(base.applied || 0, true);
    return ops.length ? { ...base, ...applyOps(base, ops.map((o) => o.op)).state } : base;
  }
  /** Queues one op (checked first) and returns its number. */
  async add(op: WorkspaceOp): Promise<number> {
    const checked = workspaceOp.parse(op);
    const [row] = await this.db.query<{ seq: string }>("insert into workspace_ops (owner_id, op) values ($1, $2) returning seq", [this.owner, JSON.stringify(checked)]);
    return Number(row.seq);
  }
  /** Ops after `after` not yet taken by the window (`all`: taken ones too), oldest first. */
  async pending(after = 0, all = false): Promise<QueuedOp[]> {
    const rows = await this.db.query<{ seq: string; op: WorkspaceOp | string; created_at: Date | string }>(`select seq, op, created_at from workspace_ops where owner_id = $1 and seq > $2${all ? "" : " and not taken"} order by seq limit 500`, [this.owner, after]);
    return rows.map((r) => ({ seq: Number(r.seq), op: typeof r.op === "string" ? JSON.parse(r.op) : r.op, at: new Date(r.created_at).getTime() }));
  }
  /** The window applied and saved every op up to `seq`. */
  async ack(seq: number) {
    await this.db.query("update workspace_ops set taken = true where owner_id = $1 and seq <= $2", [this.owner, seq]);
  }
  /** Text copies of the workspace's files, as the desktop extracted them. `null` removes one. */
  async putTexts(texts: Record<string, string | null>) {
    await mkdir(join(this.dir, "text"), { recursive: true });
    for (const [id, text] of Object.entries(texts)) {
      if (!FILE_ID.test(id)) continue;
      const path = join(this.dir, "text", id + ".txt");
      this.forget(id);
      if (text === null) await import("node:fs/promises").then((f) => f.rm(path, { force: true }));
      else await writeFile(path, String(text).slice(0, 2_000_000));
    }
  }
  async text(id: string): Promise<string | null> {
    if (!FILE_ID.test(id)) return null;
    if (this.textCache.has(id)) { const t = this.textCache.get(id)!; this.textCache.delete(id); this.textCache.set(id, t); return t; }
    const t = await readFile(join(this.dir, "text", id + ".txt"), "utf8").catch(() => null);
    this.remember(id, t);
    return t;
  }
  /** Many text copies at once (read side by side, from memory when already read). */
  async texts(ids: string[]): Promise<Map<string, string | null>> {
    const out = new Map<string, string | null>();
    for (let i = 0; i < ids.length; i += 32) {
      const part = ids.slice(i, i + 32);
      const got = await Promise.all(part.map((id) => this.text(id)));
      part.forEach((id, k) => out.set(id, got[k]));
    }
    return out;
  }
  private remember(id: string, t: string | null) {
    this.forget(id);
    this.textCache.set(id, t); this.textChars += t?.length || 0;
    for (const [old, v] of this.textCache) { if (this.textChars <= TEXT_CACHE) break; this.textCache.delete(old); this.textChars -= v?.length || 0; }
  }
  private forget(id: string) { if (!this.textCache.has(id)) return; this.textChars -= this.textCache.get(id)?.length || 0; this.textCache.delete(id); }
}
