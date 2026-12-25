// What Clem already knows about a sweep's news, as facts for the AI that judges it (docs/MAIN-THREAD.md "Proactivity"):
// what it told them lately, what they finished or removed, an exam that is over, a mail from their own address, and how
// long Clem has not looked. Facts only: nothing here drops an item or sets its level; the AI decides. Behind the
// `newsFacts` switch (desktop/engine/host.ts). Pure.
import { cairo, examWhen } from "../guc/hub.ts";
import { dayText } from "./actions.ts";
import type { Change } from "./attention.ts";

export type Settled = { title: string; due: string; code?: string; /** `over`: its time passed. */ how?: "done" | "removed" | "over" };
export type Known = { told: string[]; settled: string[]; notes: Map<string, string>; away?: string };
/** How far back what Clem said goes, and how many messages: a term's news comes round again within weeks. */
const TOLD_DAYS = 21, TOLD_MAX = 40;
const AWAY_MS = 12 * 3600e3;
const line = (s: string, n: number) => { const t = s.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };
const day = (at: number) => dayText(cairo(at).ymd);
const words = (s: string) => s.toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 3);

/** "Sunday 18 - October - 2026 12:15:00 PM–12:55:00 PM" in an exam seat's detail: when it ends. */
function seatEnds(detail: string) {
  const m = /(\d{1,2}\s*-\s*[A-Za-z]+\s*-\s*\d{4})\s+(\d{1,2}:\d{2}(?::\d{2})?\s*[AP]M)(?:\s*–\s*(\d{1,2}:\d{2}(?::\d{2})?\s*[AP]M))?/i.exec(detail), when = m && examWhen({ date: m[1], start: m[2], end: m[3] || "" });
  return when ? Date.parse(when.end || when.start) : NaN;
}

export function knownOf(o: { now: number; changes: Change[]; /** The main thread, as saved. */ messages: { role?: string; content?: unknown; at?: number; own?: string }[]; settled: Settled[]; /** The GUC sign-in name ("first.last"). */ username?: string; /** When Clem last looked here. */ lastAt?: number }): Known {
  const told = o.messages.filter((m) => m.role === "assistant" && m.own && typeof m.content === "string" && Number(m.at) > o.now - TOLD_DAYS * 864e5 && Number(m.at) <= o.now)
    .slice(-TOLD_MAX).map((m) => `${day(Number(m.at))}: ${line(m.content as string, 180)}`);
  const settled = [...o.settled].sort((a, b) => Date.parse(b.due) - Date.parse(a.due)).slice(0, 30).map((s) => `${s.code ? s.code + " " : ""}${s.title} (${day(Date.parse(s.due))}): ${s.how === "removed" ? "they removed it" : s.how === "over" ? "over" : "done"}`);
  const me = words((o.username || "").replace(/^.*\\/, "").replace(/@.*$/, "")), notes = new Map<string, string>();
  for (const c of o.changes) {
    if (c.kind === "exam_posted") { const end = seatEnds(c.detail); if (end <= o.now) notes.set(c.key, `this exam was on ${day(end)}: it is over`); }
    if (c.kind === "new_mail" && me.length >= 2) {
      const from = new Set(words(/^Email from (.*?):\s/.exec(c.title)?.[1] || ""));
      if (me.every((w) => from.has(w))) notes.set(c.key, "the sender has their own name: they most likely wrote and sent it themselves");
    }
  }
  const gap = o.lastAt ? o.now - o.lastAt : 0;
  return { told, settled, notes, ...(gap > AWAY_MS ? { away: `Clem last looked from this machine on ${day(o.lastAt!)}, ${gap > 36 * 3600e3 ? `${Math.round(gap / 864e5)} days` : `${Math.round(gap / 3600e3)} hours`} ago. Everything since then arrives at once, and some of it may be old or already told.` } : {}) };
}

/** The facts as text; "" when there are none. */
export function knownText(k: Known | undefined, o: { told?: boolean } = {}): string {
  if (!k) return "";
  return [k.away || "", k.settled.length ? "Finished, removed by them, or over:\n" + k.settled.map((s) => "- " + s).join("\n") : "",
    o.told !== false && k.told.length ? "What Clem already told them by itself (newest last):\n" + k.told.map((s) => "- " + s).join("\n") : ""].filter(Boolean).join("\n\n");
}
