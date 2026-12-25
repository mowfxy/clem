// The made-up student every committed case is about: three courses, a week of classes, settings, and short ways to write
// what GUC posts. Everyone and everything here is invented.
import type { Case, ChatTurn, Rows } from "../case.ts";

/** A Cairo time on a day of the made-up term (winter, UTC+2). */
export const at = (day: string, time = "13:00") => new Date(`${day}T${time}:00+02:00`).toISOString();
export const ms = (day: string, time = "13:00") => Date.parse(at(day, time));
/** Sunday 15 November 2026, 13:00 in Cairo: "now" unless a case says otherwise. */
export const NOW = at("2026-11-15");
export const COURSE = { math: ["45:70", "MATH 301", "Mathematics III"], ds: ["351:70", "CSEN 301", "Data Structures"], circ: ["77:70", "ELCT 301", "Electric Circuits I"] } as const;
export type Subject = keyof typeof COURSE;
const NAMES = { math: "Math 301", ds: "Data Structures", circ: "Circuits" } as const;
const slot = (id: string, day: string, period: number, starts: string, ends: string, s: Subject, kind: string, grp: string, location: string) => ({ slot_id: id, day, period, starts, ends, code: COURSE[s][1], name: COURSE[s][2], kind, grp, location });

export const settings = (patch: Record<string, unknown> = {}) => ({ organizer_settings: [{ settings: { level: "balanced", quiet: { on: true, from: "23:00", to: "07:30" }, deadlineHours: [48, 3], jobs: { morning: { on: false, time: "07:30" }, midday: { on: false, time: "13:30" }, evening: { on: false, time: "21:00" }, weekly: { on: false, day: 5, time: "18:00" } }, ...patch } }] });
export const rows = (...more: Rows[]): Rows => {
  const out: Rows = {
    guc_courses: (Object.keys(COURSE) as Subject[]).map((s) => ({ course_key: COURSE[s][0], course_id: Number(COURSE[s][0].split(":")[0]), season_id: 70, season: "Winter 2026", code: COURSE[s][1], name: COURSE[s][2], active: true })),
    subject_links: (Object.keys(COURSE) as Subject[]).map((s) => ({ subject_id: s, course_key: COURSE[s][0] })),
    guc_schedule_slots: [
      slot("s1", "Monday", 2, "10:00", "11:30", "math", "Lecture", "3MIET L003", "H14"), slot("s2", "Monday", 4, "13:45", "15:15", "math", "Tutorial", "3MIET T029", "C7.301"), slot("s3", "Wednesday", 3, "11:45", "13:15", "math", "Tutorial", "3MIET T029", "C7.301"),
      slot("s4", "Tuesday", 2, "10:00", "11:30", "ds", "Lecture", "3MIET L003", "H12"), slot("s5", "Thursday", 3, "11:45", "13:15", "ds", "Practical", "3MIET P029", "D3.105"), slot("s6", "Sunday", 1, "08:15", "09:45", "circ", "Lecture", "3MIET L003", "H15"),
      slot("s7", "Wednesday", 1, "08:15", "09:45", "circ", "Practical", "3MIET P029", "C3.205"),
    ],
    ...settings(),
  };
  for (const r of more) for (const [t, list] of Object.entries(r)) out[t] = t === "organizer_settings" ? list : [...(out[t] || []), ...list];
  return out;
};
let n = 0;
const event = (key: string, kind: string, s: Subject | null, title: string, detail: string, when: string) => ({ event_key: key, kind, course_key: s && COURSE[s][0], title, detail, created_at: when });
/** What GUC's sync writes for each thing that happens. `when`: when Clem saw it. */
export const guc = {
  mark: (s: Subject, name: string, mark: string, when = NOW, key = `cw:${s}-${name.replace(/\W/g, "").toLowerCase()}:${mark}`): Rows => ({ guc_events: [event(key, "new_grade", s, `New mark in ${COURSE[s][1]}: ${name}`, `${name} · ${mark}`, when)] }),
  post: (s: Subject, id: string, body: string, when = NOW): Rows => ({ guc_events: [event("ann:" + id, "new_announcement", s, `New announcement in ${COURSE[s][1]}`, body, when)], guc_announcements: [{ announcement_id: id, course_key: COURSE[s][0], scope: "course", body, first_seen: when }] }),
  mail: (id: string, subject: string, body: string, o: { from?: string; s?: Subject; all?: boolean; when?: string } = {}): Rows => ({ guc_events: [event(`mail:${o.all ? "all:" : ""}${id}`, "new_mail", o.s || null, `Email from ${o.from || "GUC Notification System (DO NOT REPLY)"}: ${o.from ? subject : `[EXTERNAL EMAIL] - Notification System: ${subject}`}`, body, o.when || NOW)] }),
  file: (s: Subject, title: string, when = NOW): Rows => ({ guc_events: [event("mat:" + ++n, "new_material", s, `New in ${COURSE[s][1]} ${COURSE[s][2]}: ${title}`, "Lecture slides · Week: 2026-11-14", when)] }),
  warning: (s: Subject, level: "First" | "Second" | "Last", absent: number, total: number, when = NOW): Rows => ({ guc_events: [event(`att:${s}:${level}`, "attendance_warning", s, `${level === "Last" ? "Last a" : "A"}ttendance warning: ${COURSE[s][1]}`, `${level === "Last" ? 3 : level === "Second" ? 2 : 1} · absent ${absent} of ${total} sessions`, when)] }),
  seat: (s: Subject, date: string, start: string, end: string, hall: string, seat: string, when = NOW): Rows => ({ guc_events: [event(`exam:${s}`, "exam_posted", s, `Exam seat posted: ${COURSE[s][1]}`, `Normal · ${date} ${start}–${end} · ${hall}, seat ${seat}`, when)] }),
  /** A deadline Clem's reader took from a post: the row, and its news when `news` is set. */
  deadline: (s: Subject, id: string, title: string, due: string, o: { kind?: string; place?: string; covers?: string; news?: "added" | "changed"; words?: string; when?: string; timeKnown?: boolean } = {}): Rows => ({
    guc_deadlines: [{ deadline_id: id, course_key: COURSE[s][0], title, due, source: "announcement", kind: o.kind || "quiz", place: o.place, covers: o.covers, time_known: o.timeKnown ?? true }],
    ...(o.news ? { guc_events: [event(o.news === "added" ? `dl:${id}` : `dl:${id}:${due}`, `deadline_${o.news}`, s, `${COURSE[s][1]} ${title}: ${o.words || due}`, `${COURSE[s][1]} ${COURSE[s][2]}.${o.covers ? ` Covers ${o.covers}.` : ""}`, o.when || NOW)] } : {}),
  }),
  mute: (kind: string, s?: Subject, words?: string[]): Rows => ({ organizer_mutes: [{ mute_key: [kind, s || "*", (words || []).join(",")].join(":"), mute: { kind, ...(s ? { subjectId: s } : {}), ...(words ? { words } : {}) } }] }),
  watch: (text: string, words: string[], o: { kinds?: string[]; repeat?: boolean; s?: Subject } = {}): Rows => ({ organizer_watches: [{ id: "w" + ++n, watch: { id: "w" + n, text, kinds: o.kinds || [], until: "2027-01-30", words, channel: "push", ...(o.repeat ? { repeat: true } : {}), ...(o.s ? { subjectId: o.s } : {}) } }] }),
  /** What the organizer already told, by the event's key. */
  told: (key: string, text: string, when: string, level = "notify"): Rows => ({ organizer_actions: [{ key: "change:" + key, sweep: "event", action: { type: "note", kind: "info", text, level }, text, status: "said", created_at: when, updated_at: when }] }),
  remind: (id: string, text: string, when: string, s?: Subject): Rows => ({ organizer_reminders: [{ id, text, at: when, space_id: s, source: "person" }] }),
};

type Say = [who: "user" | "clem" | "own", text: string];
/** A stretch of the main thread, `minutes` apart, ending just before `until`. */
export function chat(turns: Say[], until = NOW, minutes = 3): ChatTurn[] {
  const end = Date.parse(until);
  return turns.map(([who, content], i) => ({ id: `c${end % 1e9}-${i}`, role: who === "user" ? "user" : "assistant", content, at: end - (turns.length - i) * minutes * 60_000, ...(who === "own" ? { own: "sweep:event:" + (end - i) } : {}) }));
}
/** Days of ordinary talk that say nothing about the person, so what came before is far back. */
export function smallTalk(from: string, days: number, a = 0): ChatTurn[] {
  const lines: [string, string][] = [["what's on tomorrow?", "Tomorrow you have one class before noon; the rest of the day is free."], ["move the reading to the evening", "Done: the reading is at 19:00."], ["any new announcements", "Nothing new on the CMS since this morning."], ["show the open tasks", "Open now: the worksheet and the lab notes."],
    ["is the library open late today", "Clem doesn't have the library's hours; the GUC site lists them."], ["make that shorter", "Done: one hour instead of two."], ["what was the last post about", "It was the worksheet for this week. It isn't graded."], ["put the sheet on thursday", "Added on Thursday at 16:00."]];
  return Array.from({ length: days }, (_, d) => chat(Array.from({ length: 4 }, (_, i) => lines[(d * 3 + i + a) % lines.length]).flatMap(([u, c]): Say[] => [["user", u], ["clem", c]]), new Date(Date.parse(from) + d * 864e5).toISOString())).flat();
}
type Part = Pick<Case, "id" | "type" | "path" | "steps" | "expect"> & Partial<Omit<Case, "workspace" | "source" | "label">> & { said?: ChatTurn[]; notes?: string; plans?: unknown[]; why: string; known?: string };
/** A made-up case: this student, with what the case adds. The label is right by construction; `why` says how. */
export function made({ said = [], notes, plans = [], why, known, ...c }: Part): Case {
  return {
    set: "dev", now: NOW, rows: rows(), ...c, id: "m-" + c.id, source: "made-up",
    workspace: {
      spaces: (Object.keys(COURSE) as Subject[]).map((id) => ({ id, name: NAMES[id], kind: "subject", description: COURSE[id][1], memory: "", sources: [] })),
      plans, files: [], studySets: [], automations: [], ...(notes ? { memory: notes } : {}), chats: [{ id: "main", kind: "main", messages: said }],
    },
    label: { evidence: why, confidence: "high", ...(known ? { known } : {}) },
  };
}
