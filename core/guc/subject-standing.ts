// Where the student stands in one GUC-linked subject right now, for that subject's chats (src/guc/setup.ts standing):
// the course's coming exams, quizzes and deadlines, and its grade plan (core/guc/grade-plan.ts planText, read through
// gucPlannerRead). Read live from Clem's copy of GUC, never kept in memory: grades and dates change with every sync.
// The AI tutors from it (point at the next exam, spend effort where marks are still open) and never recites it unasked.
import { cairo, type HubDeadline } from "./hub.ts";
import { codeKey } from "./codes.ts";

/** How far ahead "coming up" looks, and how many items it lists. */
export const STANDING_DAYS = 45;
export const STANDING_ITEMS = 5;
/** The most the grade plan may add to every message of the chat. */
export const STANDING_PLAN_CHARS = 1600;

const DAY = 86_400_000;
const dayOf = (iso: string) => new Date(iso).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "Africa/Cairo" });

/** This course's open items due from now to STANDING_DAYS ahead, soonest first. */
export function comingUp(deadlines: HubDeadline[], code: string, now = Date.now()) {
  const key = codeKey(code);
  return deadlines
    .filter((d) => !d.done && codeKey(d.code) === key && Number.isFinite(Date.parse(d.due)) && Date.parse(d.ends || d.due) >= now && Date.parse(d.due) <= now + STANDING_DAYS * DAY)
    .sort((a, b) => Date.parse(a.due) - Date.parse(b.due))
    .slice(0, STANDING_ITEMS);
}

/** The note a linked subject's chat carries; "" when there is nothing to say. */
export function standingNote(o: { code: string; deadlines: HubDeadline[]; planner?: string; now?: number }) {
  const now = o.now ?? Date.now();
  const soon = comingUp(o.deadlines, o.code, now);
  const items = soon.map((d) => {
    // By the calendar in Cairo, as the person counts: a quiz in two hours is today, not "in 1 day".
    const left = Date.parse(d.due) - now, days = Math.round((Date.parse(cairo(Date.parse(d.due)).ymd) - Date.parse(cairo(now).ymd)) / DAY), hours = Math.round(left / 3_600_000);
    const when = days > 1 ? `in ${days} days` : days === 1 ? "tomorrow" : d.timeKnown === false ? "today" : left <= 0 ? "today, already started" : hours < 1 ? "today, in less than an hour" : `today, in ${hours} hour${hours === 1 ? "" : "s"}`;
    return `- ${d.title}${d.kind ? ` (${d.kind})` : ""}: ${dayOf(d.due)}, ${when}${d.covers ? `, covers ${d.covers}` : ""}${d.place ? `, ${d.place}` : ""}`;
  });
  const plan = (o.planner || "").trim();
  // A plan that is only "no plan yet" or an error says nothing worth sending on every message.
  const planned = plan && !/^\s*[{[]/.test(plan) && !/: no grade plan yet\b/i.test(plan.slice(0, 200)) ? (plan.length > STANDING_PLAN_CHARS ? plan.slice(0, STANDING_PLAN_CHARS) + "\n[…more with guc.planner]" : plan) : "";
  if (!items.length && !planned) return "";
  return [
    `Where the student stands in ${o.code} right now (live from GUC; use it to aim the tutoring: point at the next exam or quiz and what it covers, and put effort where marks are still open; never recite it unasked, and read guc.planner again before any grade calculation):`,
    items.length ? "Coming up:\n" + items.join("\n") : `Coming up: nothing in the next ${STANDING_DAYS} days.`,
    planned ? "Grade plan:\n" + planned : "",
  ].filter(Boolean).join("\n");
}
