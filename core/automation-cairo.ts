// The window's routine steps (core/automation-schedule.ts) on the VPS worker, whose own clock is usually UTC: worked
// out on Cairo's clock, so a routine set for 08:00 stays at 08:00 when the clocks change.
import { addDays, cairo } from "./guc/hub.ts";
import { cairoAt } from "./proactivity/settings.ts";

/** The next run strictly after `now`, at the same time in Cairo as `anchor` (its last scheduled run). */
export function nextAutomationCairo(schedule: string, anchor = Date.now(), now = Date.now()) {
  const step = schedule === "weekly" ? 7 : 1, c = cairo(anchor);
  // Far behind (off for months): start near now, on the routine's own weekday.
  let k = Math.max(1, Math.floor((now - anchor) / (step * 864e5))), next = cairoAt(addDays(c.ymd, step * k), c.time);
  while (next <= now) next = cairoAt(addDays(c.ymd, step * ++k), c.time);
  return next;
}
