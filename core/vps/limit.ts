// How much of the VPS disk Clem may use (docs/GUC-VPS-ENGINE.md "Storage limit"). The disk as a whole must never pass
// 82% full because of Clem: whatever else is on the server counts first, and Clem writes only while the disk stays
// at or under 82% after the write. Pure; the measuring is in desktop/engine/vps/limit.ts.

/** The share of the VPS disk that may be full once Clem has written. */
export const DISK_SHARE = 0.82;
/** How long a measurement is trusted before `df` runs again (writes in between are counted as they happen). */
export const MEASURE_MS = 5 * 60_000;
export type DiskSize = { total: number; free: number };

/** Bytes Clem may still write: the free space above the 18% of the disk that must stay free. Never negative (and a
 *  share like 0.82 that floats a hair off doesn't cost a byte). */
export const roomOn = (d: DiskSize, share = DISK_SHARE) => Math.max(0, Math.floor(d.free - (1 - share) * d.total + 1e-6));
/** Whether `bytes` more fit: at the limit exactly still fits; one byte over doesn't. */
export const fits = (d: DiskSize, bytes: number, share = DISK_SHARE) => bytes <= roomOn(d, share);

/** Past this share of the disk full, the worker clears copies of CMS files (they stay on the CMS) until it is back
 *  under CLEAN_TO, so the VPS never fills up with files the CMS already keeps. */
export const CLEAN_AT = 0.75, CLEAN_TO = 0.65;
/** Bytes to clear now (0 while the disk is at or under CLEAN_AT). */
export const cleanNeed = (d: DiskSize) => {
  const used = d.total - d.free;
  return d.total > 0 && used > CLEAN_AT * d.total ? Math.ceil(used - CLEAN_TO * d.total) : 0;
};

/** `df -Pk <path>`'s last line: total and available in KiB. Null when it can't be read. */
export function parseDf(stdout: string): DiskSize | null {
  const line = stdout.trim().split("\n").filter((l) => /\d/.test(l)).pop() || "";
  const cols = line.trim().split(/\s+/);
  // Filesystem 1024-blocks Used Available Capacity Mounted-on (the filesystem's name may hold no spaces with -P).
  const nums = cols.map((c) => (/^\d+$/.test(c) ? Number(c) : NaN));
  const at = nums.findIndex((n) => Number.isFinite(n));
  if (at < 0 || !Number.isFinite(nums[at + 2])) return null;
  const total = nums[at] * 1024, free = nums[at + 2] * 1024;
  return total > 0 ? { total, free } : null;
}

/** What Settings shows ("Using X of Y on your VPS; the rest stays on this PC"): `used` is Clem's files there, `max`
 *  what Clem may use in all (its files plus the room left). */
export type LimitView = { used: number; max: number; diskTotal: number; diskFree: number; measuredAt: number };
export const limitView = (d: DiskSize, used: number, measuredAt: number): LimitView => ({ used, max: used + roomOn(d), diskTotal: d.total, diskFree: d.free, measuredAt });
