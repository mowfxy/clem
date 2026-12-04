// The GUC hub's reads (docs/GUC-VPS-ENGINE.md): every query filters on owner_id, and lists that can grow are paged.
import { comingUp, materialFile, semesterOrder, type HubMail, type HubTerm, type HubAnnouncement, type HubCourse, type HubDeadline, type HubGrade, type HubHit, type HubMaterial, type HubMaterials, type HubSchedule, type Page } from "../../core/guc/hub.ts";
import { normCode, withCode } from "../../core/guc/codes.ts";
import type { GucDeadline, GucSlot, GucSnapshot } from "../../core/guc/types.ts";
import { computePlan, gradePlan, portalFor, type GradePlan, type HubPlan } from "../../core/guc/grade-plan.ts";
import type { Db } from "./db.ts";

export const ANNOUNCEMENT_PAGE = 40;
/** Where a post with no page position (kept before positions were read) sorts: after the ones with one. */
const NO_POSITION = 2147483647;
const ms = (t: Date | string | null) => (t ? new Date(t).getTime() : 0);
/** Rows saved before codes were canonical ("CSEN701") read as "CSEN 701" until the next sync rewrites them. */
const canon = (code: string | null) => (code ? normCode(code) || code : "");
const like = (s: string) => "%" + s.replace(/[\\%_]/g, (c) => "\\" + c) + "%";

export async function counts(db: Db, owner: string) {
  const [row] = await db.query<{ courses: number; unread: number; materials: number; deadlines: number; grades: number }>(`select
    (select count(*)::int from guc_courses where owner_id = $1 and active) as courses,
    (select count(*)::int from guc_announcements where owner_id = $1 and read_at is null) as unread,
    (select count(*)::int from guc_materials where owner_id = $1) as materials,
    (select count(*)::int from guc_deadlines where owner_id = $1 and due >= now()) as deadlines,
    (select count(*)::int from guc_grades where owner_id = $1) as grades`, [owner]);
  return row;
}

/** Active courses first, then by season and code; each with its linked subject, unread and file counts. */
export async function courses(db: Db, owner: string): Promise<HubCourse[]> {
  const rows = await db.query<{ course_key: string; code: string; name: string; season: string; season_id: number; active: boolean; subject_id: string | null; unread: number; materials: number }>(`select c.course_key, c.code, c.name, c.season, c.season_id, c.active, l.subject_id,
      (select count(*)::int from guc_announcements a where a.owner_id = $1 and a.course_key = c.course_key and a.read_at is null) as unread,
      (select count(*)::int from guc_materials m where m.owner_id = $1 and m.course_key = c.course_key) as materials
    from guc_courses c left join subject_links l on l.owner_id = c.owner_id and l.course_key = c.course_key
    where c.owner_id = $1 order by c.active desc, c.season_id desc, c.code`, [owner]);
  return rows.map((r) => ({ key: r.course_key, code: canon(r.code), name: r.name, season: r.season, active: r.active, subjectId: r.subject_id || undefined, unread: r.unread, materials: r.materials }));
}

export async function schedule(db: Db, owner: string, weekStart: string): Promise<HubSchedule> {
  const rows = await db.query<{ slot_id: string; day: string; period: number; starts: string; ends: string; code: string; name: string; kind: string; grp: string; location: string }>(
    "select * from guc_schedule_slots where owner_id = $1 order by period, day", [owner]);
  const slots: GucSlot[] = rows.map((r) => ({ id: r.slot_id, day: r.day, period: r.period, start: r.starts, end: r.ends, code: canon(r.code), name: withCode(r.name), type: r.kind, group: r.grp, location: r.location }));
  return { weekStart, slots };
}

/** Newest first, `ANNOUNCEMENT_PAGE` at a time; posts first seen together keep their order on the course page (then id,
 *  so the order is total). `cursor` is the last row's "<ms>.<position>.<id>" (an older "<ms>.<id>" reads as position 0). */
export async function announcements(db: Db, owner: string, o: { courseKey?: string; cursor?: string } = {}): Promise<Page<HubAnnouncement>> {
  const params: unknown[] = [owner, ANNOUNCEMENT_PAGE + 1];
  let where = "a.owner_id = $1";
  if (o.courseKey) { params.push(o.courseKey); where += ` and a.course_key = $${params.length}`; }
  const at = o.cursor && /^(\d{1,15})\.(?:(\d{1,10})\.)?([\w-]{1,100})$/.exec(o.cursor);
  const seenAt = "date_trunc('milliseconds', a.first_seen)", pos = `coalesce(a.position, ${NO_POSITION})`;
  if (at) {
    params.push(new Date(Number(at[1])), Math.min(NO_POSITION, Number(at[2] || 0)), at[3]);
    const [t, p, id] = [params.length - 2, params.length - 1, params.length].map((n) => "$" + n);
    where += ` and (${seenAt} < ${t}::timestamptz or (${seenAt} = ${t}::timestamptz and (${pos} > ${p}::int or (${pos} = ${p}::int and a.announcement_id < ${id}))))`;
  }
  const rows = await db.query<{ announcement_id: string; course_key: string; code: string | null; name: string | null; scope: "course" | "week"; week: string | null; body: string; first_seen: Date; read_at: Date | null; pos: number }>(`select a.announcement_id, a.course_key, c.code, c.name, a.scope, a.week, a.body, ${seenAt} as first_seen, a.read_at, ${pos} as pos
    from guc_announcements a left join guc_courses c on c.owner_id = a.owner_id and c.course_key = a.course_key
    where ${where} order by ${seenAt} desc, ${pos}, a.announcement_id desc limit $2`, params);
  const items = rows.slice(0, ANNOUNCEMENT_PAGE).map((r): HubAnnouncement => ({ id: r.announcement_id, courseKey: r.course_key, code: canon(r.code), course: r.name || "A course", scope: r.scope, week: r.week || undefined, text: r.body, firstSeen: ms(r.first_seen), read: !!r.read_at }));
  const last = items.at(-1), lastPos = rows[ANNOUNCEMENT_PAGE - 1]?.pos;
  return { items, next: rows.length > ANNOUNCEMENT_PAGE && last ? `${last.firstSeen}.${lastPos}.${last.id}` : undefined };
}

export async function markRead(db: Db, owner: string, ids: string[]) {
  const rows = await db.query("update guc_announcements set read_at = now() where owner_id = $1 and announcement_id = any($2::text[]) and read_at is null returning 1", [owner, ids]);
  return { marked: rows.length };
}

/** Every unread announcement, or one course's, marked read ("Mark all read"). */
export async function markAllRead(db: Db, owner: string, courseKey?: string) {
  const rows = await db.query("update guc_announcements set read_at = now() where owner_id = $1 and read_at is null and ($2::text is null or course_key = $2) returning 1", [owner, courseKey ?? null]);
  return { marked: rows.length };
}

const weekDate = (w: string) => /(\d{4}-\d{2}-\d{2})/.exec(w)?.[1];
/** One course's files by week, newest week first, in the CMS's own order inside a week. */
export async function materials(db: Db, owner: string, courseKey: string): Promise<HubMaterials> {
  const rows = await db.query<{ material_id: string; week: string; title: string; kind: string; url: string; first_seen: Date; stored: boolean }>(`select m.material_id, m.week, m.title, m.kind, m.url, m.first_seen,
      exists (select 1 from file_objects f where f.owner_id = m.owner_id and f.file_id = 'guc:' || m.material_id) as stored
    from guc_materials m where m.owner_id = $1 and m.course_key = $2 order by m.material_id`, [owner, courseKey]);
  const weeks = new Map<string, HubMaterial[]>();
  for (const r of rows) {
    const { name, type } = materialFile(r.url, r.title);
    let week = weeks.get(r.week);
    if (!week) weeks.set(r.week, (week = []));
    week.push({ id: r.material_id, courseKey, week: r.week, title: r.title, kind: r.kind, name, type, firstSeen: ms(r.first_seen), stored: r.stored });
  }
  return { courseKey, weeks: [...weeks].map(([week, items]) => ({ week, date: weekDate(week), items })).sort((a, b) => (b.date || "").localeCompare(a.date || "") || a.week.localeCompare(b.week)) };
}

/** File names and announcements across courses; every word must appear. */
export async function search(db: Db, owner: string, query: string, limit = 40): Promise<HubHit[]> {
  const terms = query.toLowerCase().split(/\s+/).filter((t) => t.length > 1 || /\d/.test(t)).slice(0, 6);
  if (!terms.length) return [];
  const params: unknown[] = [owner, ...terms.map(like)];
  const all = (expr: string) => terms.map((_, i) => `${expr} ilike $${i + 2}`).join(" and ");
  params.push(limit);
  const lim = `$${params.length}`;
  const [files, notes] = await Promise.all([
    db.query<{ material_id: string; course_key: string; code: string | null; title: string; kind: string; week: string; url: string }>(`select m.material_id, m.course_key, c.code, m.title, m.kind, m.week, m.url
      from guc_materials m left join guc_courses c on c.owner_id = m.owner_id and c.course_key = m.course_key
      where m.owner_id = $1 and ${all("(m.title || ' ' || m.kind || ' ' || coalesce(c.code, ''))")} order by m.first_seen desc limit ${lim}`, params),
    db.query<{ announcement_id: string; course_key: string; code: string | null; name: string | null; body: string; week: string | null }>(`select a.announcement_id, a.course_key, c.code, c.name, a.body, a.week
      from guc_announcements a left join guc_courses c on c.owner_id = a.owner_id and c.course_key = a.course_key
      where a.owner_id = $1 and ${all("a.body")} order by a.first_seen desc limit ${lim}`, params),
  ]);
  const snippet = (text: string) => { const at = Math.max(0, text.toLowerCase().indexOf(terms[0]) - 50); return (at ? "…" : "") + text.slice(at, at + 160).replace(/\s+/g, " "); };
  return [
    ...files.map((m): HubHit => { const f = materialFile(m.url, m.title); return { type: "material", id: m.material_id, courseKey: m.course_key, code: canon(m.code), title: m.title, snippet: [m.kind, m.week].filter(Boolean).join(" · "), week: m.week, name: f.name, fileType: f.type }; }),
    ...notes.map((a): HubHit => ({ type: "announcement", id: a.announcement_id, courseKey: a.course_key, code: canon(a.code), title: a.name || "Announcement", snippet: snippet(a.body), week: a.week || undefined })),
  ];
}

/** Grade and exam-seat events from the last two weeks that the person hasn't seen in the Grades tab yet. */
async function unseenGradeEvents(db: Db, owner: string) {
  const [events, row] = await Promise.all([
    db.query<{ event_key: string }>("select event_key from guc_events where owner_id = $1 and kind in ('new_grade', 'exam_posted') and created_at > now() - interval '14 days'", [owner]),
    latest(db, owner),
  ]);
  const seen = new Set(row?.seen?.gradesSeen || []);
  return events.map((e) => e.event_key).filter((k) => !seen.has(k));
}
/** The person looked at their grades: every grade new until now stops showing as new. Kept in the latest snapshot's
 *  `seen`, which each sync carries forward. */
export const KEEP_GRADES_SEEN = 500;
export async function markGradesSeen(db: Db, owner: string) {
  const unseen = await unseenGradeEvents(db, owner);
  if (!unseen.length) return 0;
  await db.tx(async (t) => {
    const [row] = await t.query<{ id: number; seen: { gradesSeen?: string[] } | null }>("select id, seen from guc_snapshots where owner_id = $1 order by id desc limit 1", [owner]);
    if (!row) return;
    const all = [...new Set([...(row.seen?.gradesSeen || []), ...unseen])].slice(-KEEP_GRADES_SEEN);
    await t.query("update guc_snapshots set seen = $2 where id = $1", [row.id, { ...row.seen, gradesSeen: all }]);
  });
  return unseen.length;
}
/** Newest semester first; `fresh` when a grade came out in the last two weeks and hasn't been seen in the Grades tab. `courseKey` keeps one course's code. */
export async function grades(db: Db, owner: string, courseKey?: string): Promise<HubGrade[]> {
  const params: unknown[] = [owner];
  let where = "g.owner_id = $1";
  if (courseKey) { params.push(courseKey); where += ` and replace(g.code, ' ', '') = (select replace(code, ' ', '') from guc_courses where owner_id = $1 and course_key = $2)`; }
  const [rows, events] = await Promise.all([
    db.query<{ grade_id: string; semester: string; code: string; name: string; hours: number | null; numeric_grade: number | null; letter: string }>(`select * from guc_grades g where ${where}`, params),
    unseenGradeEvents(db, owner),
  ]);
  const fresh = new Set(events.filter((k) => k.startsWith("grade:")).map((k) => k.split(":")[1]));
  const latest = Math.max(0, ...rows.map((r) => semesterOrder(r.semester)));
  return rows.map((r): HubGrade => ({ id: r.grade_id, semester: r.semester, code: canon(r.code), name: r.name, hours: r.hours, numeric: r.numeric_grade, letter: r.letter, latest: semesterOrder(r.semester) === latest, fresh: fresh.has(r.grade_id) }))
    .sort((a, b) => semesterOrder(b.semester) - semesterOrder(a.semester) || Number(b.fresh) - Number(a.fresh) || a.code.localeCompare(b.code));
}

/** The latest snapshot's portal parts and Inbox (kept in the snapshot, not in tables of their own). */
async function latest(db: Db, owner: string) {
  const [row] = await db.query<{ data: Partial<GucSnapshot>; stats: { missed?: string[] } | null; seen: { mailRead?: string[]; attendance?: boolean; gradesSeen?: string[] } | null }>("select data, stats, seen from guc_snapshots where owner_id = $1 order by id desc limit 1", [owner]);
  return row;
}

/** Messages the person opened in the hub (ids, hashed), kept so they show read even before Exchange says so. */
export const KEEP_MAIL_READ = 500;
/** Mail with what the person opened shown read. */
export const withOpened = <T extends { id: string; read: boolean }>(items: T[], opened: string[] | undefined) => { const o = new Set(opened || []); return items.map((m) => (!m.read && o.has(m.id) ? { ...m, read: true } : m)); };
/** The person opened a message in the hub: it is read from now on, whatever Exchange says or when the next sync runs.
 *  Kept in the latest snapshot (its row in the list, and `seen.mailRead`, which the sync carries forward). */
export async function markMailOpened(db: Db, owner: string, id: string) {
  await db.tx(async (t) => {
    const [row] = await t.query<{ id: number; data: Partial<GucSnapshot>; seen: { mailRead?: string[] } }>("select id, data, seen from guc_snapshots where owner_id = $1 order by id desc limit 1", [owner]);
    if (!row) return;
    const opened = [...(row.seen?.mailRead || []).filter((x) => x !== id), id].slice(-KEEP_MAIL_READ);
    await t.query("update guc_snapshots set data = $2, seen = $3 where id = $1", [row.id, { ...row.data, mail: withOpened(row.data.mail || [], [id]) }, { ...row.seen, mailRead: opened }]);
  });
}
export async function term(db: Db, owner: string): Promise<HubTerm> {
  const row = await latest(db, owner), d = row?.data || {};
  const fresh = new Set(await unseenGradeEvents(db, owner));
  const freshMid = new Set([...fresh].filter((k) => k.startsWith("mid:")).map((k) => k.split(":")[1]));
  return { midterms: (d.midterms || []).map((m) => ({ ...m, fresh: freshMid.has(m.id) })), coursework: d.coursework || [], exams: d.exams || [], attendance: d.attendance || [], attendanceRead: !!row?.seen?.attendance };
}
export async function mail(db: Db, owner: string): Promise<HubMail> {
  const row = await latest(db, owner);
  return { items: withOpened(row?.data.mail || [], row?.seen?.mailRead), missed: !!row?.stats?.missed?.includes("mail") };
}

/** Coming up: the tracked items (read from posts, week notes and course mail) and the portal's exam seats as one list,
 *  upcoming soonest first, then what is done (newest first) until it is removed 14 days after (core/guc/hub.ts
 *  comingUp). The hub, the AI's guc.deadlines, the Now card and the organizer all read this. */
export async function deadlines(db: Db, owner: string, now = Date.now()): Promise<HubDeadline[]> {
  const [rows, row, courses] = await Promise.all([
    db.query<{ deadline_id: string; course_key: string; code: string | null; title: string; due: Date; source: string; note: string | null; kind: string | null; place: string | null; covers: string | null; time_known: boolean | null; either: string | null }>(`select d.deadline_id, d.course_key, c.code, d.title, d.due, d.source, d.note, d.kind, d.place, d.covers, d.time_known, d.either
      from guc_deadlines d left join guc_courses c on c.owner_id = d.owner_id and c.course_key = d.course_key where d.owner_id = $1 order by d.due`, [owner]),
    latest(db, owner),
    db.query<{ course_key: string; code: string; season_id: number }>("select course_key, code, season_id from guc_courses where owner_id = $1", [owner]),
  ]);
  const tracked = rows.map((r) => ({ id: r.deadline_id, courseKey: r.course_key, code: canon(r.code), title: r.title, due: new Date(r.due).toISOString(), source: r.source,
    ...(r.note ? { note: r.note } : {}), ...(r.kind ? { kind: r.kind } : {}), ...(r.place ? { place: r.place } : {}), ...(r.covers ? { covers: r.covers } : {}), ...(r.time_known !== null ? { timeKnown: r.time_known } : {}), ...(r.either ? { either: r.either } : {}) }));
  return comingUp(tracked, row?.data.exams || [], courses.map((c) => ({ key: c.course_key, code: canon(c.code), seasonId: c.season_id })), now);
}

/** A tracked item corrected in chat (the AI's guc.fix): its row, and its copy in the latest snapshot, which the next
 *  sync starts from, so the correction stays until a newer post about the item says otherwise. Null: no such item
 *  (exam seats come from the portal and aren't tracked items). */
export async function editDeadline(db: Db, owner: string, id: string, edit: (d: GucDeadline) => GucDeadline): Promise<GucDeadline | null> {
  return db.tx(async (t) => {
    const [r] = await t.query<{ course_key: string; title: string; due: Date; source: string; note: string | null; kind: string | null; place: string | null; covers: string | null; time_known: boolean | null; either: string | null }>(
      "select course_key, title, due, source, note, kind, place, covers, time_known, either from guc_deadlines where owner_id = $1 and deadline_id = $2", [owner, id]);
    if (!r) return null;
    const [snap] = await t.query<{ id: number; list: GucDeadline[] | null }>("select id, data->'deadlines' as list from guc_snapshots where owner_id = $1 order by id desc limit 1", [owner]);
    const list = snap?.list || [];
    const was: GucDeadline = list.find((d) => d.id === id) || { id, courseKey: r.course_key, title: r.title, due: new Date(r.due).toISOString(), source: r.source,
      ...(r.note ? { note: r.note } : {}), ...(r.kind ? { kind: r.kind } : {}), ...(r.place ? { place: r.place } : {}), ...(r.covers ? { covers: r.covers } : {}), ...(r.time_known !== null ? { timeKnown: r.time_known } : {}), ...(r.either ? { either: r.either } : {}) };
    // A correction is the person's: the reader never changes it again (desktop/engine/guc-sync.ts).
    const d = { ...edit(was), source: "you" };
    await t.query("update guc_deadlines set title = $3, due = $4, kind = $5, place = $6, note = $7, time_known = $8, either = $9, covers = $10 where owner_id = $1 and deadline_id = $2",
      [owner, id, d.title, d.due, d.kind ?? null, d.place ?? null, d.note ?? null, d.timeKnown ?? null, d.either ?? null, d.covers ?? null]);
    if (snap && list.some((x) => x.id === id)) await t.query("update guc_snapshots set data = jsonb_set(data, '{deadlines}', $3::jsonb) where owner_id = $1 and id = $2", [owner, snap.id, JSON.stringify(list.map((x) => (x.id === id ? d : x)))]);
    return d;
  });
}

/** A Coming up item the person asked for in chat (the AI's guc.add): theirs, so the reader never changes it. */
export async function addDeadline(db: Db, owner: string, d: GucDeadline): Promise<GucDeadline> {
  const item = { ...d, source: "you" };
  return db.tx(async (t) => {
    await t.query(`insert into guc_deadlines (owner_id, deadline_id, course_key, title, due, source, note, kind, place, covers, time_known, either) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      on conflict (owner_id, deadline_id) do update set course_key = excluded.course_key, title = excluded.title, due = excluded.due, source = excluded.source, note = excluded.note, kind = excluded.kind, place = excluded.place, covers = excluded.covers, time_known = excluded.time_known, either = excluded.either`,
      [owner, item.id, item.courseKey, item.title, item.due, item.source, item.note ?? null, item.kind ?? null, item.place ?? null, item.covers ?? null, item.timeKnown ?? null, item.either ?? null]);
    const [snap] = await t.query<{ id: number; list: GucDeadline[] | null; removed: string[] | null }>("select id, data->'deadlines' as list, seen->'deadlines'->'removed' as removed from guc_snapshots where owner_id = $1 order by id desc limit 1", [owner]);
    if (snap) {
      await t.query("update guc_snapshots set data = jsonb_set(data, '{deadlines}', $3::jsonb) where owner_id = $1 and id = $2", [owner, snap.id, JSON.stringify([...(snap.list || []).filter((x) => x.id !== item.id), item])]);
      if (snap.removed?.includes(item.id)) await t.query("update guc_snapshots set seen = jsonb_set(seen, '{deadlines,removed}', $3::jsonb) where owner_id = $1 and id = $2", [owner, snap.id, JSON.stringify(snap.removed.filter((x) => x !== item.id))]);
    }
    return item;
  });
}

/** A Coming up item the person asked to remove (the AI's guc.remove): gone, and remembered, so no later read of the
 *  same post brings it back. Null: no such tracked item. */
export async function removeDeadline(db: Db, owner: string, id: string): Promise<GucDeadline | null> {
  return db.tx(async (t) => {
    const [r] = await t.query<{ course_key: string; title: string; due: Date; source: string }>("select course_key, title, due, source from guc_deadlines where owner_id = $1 and deadline_id = $2", [owner, id]);
    if (!r) return null;
    await t.query("delete from guc_deadlines where owner_id = $1 and deadline_id = $2", [owner, id]);
    const [snap] = await t.query<{ id: number; list: GucDeadline[] | null; removed: string[] | null; has: boolean }>("select id, data->'deadlines' as list, seen->'deadlines'->'removed' as removed, (seen ? 'deadlines') as has from guc_snapshots where owner_id = $1 order by id desc limit 1", [owner]);
    if (snap) {
      await t.query("update guc_snapshots set data = jsonb_set(data, '{deadlines}', $3::jsonb) where owner_id = $1 and id = $2", [owner, snap.id, JSON.stringify((snap.list || []).filter((x) => x.id !== id))]);
      if (snap.has) await t.query("update guc_snapshots set seen = jsonb_set(seen, '{deadlines,removed}', $3::jsonb) where owner_id = $1 and id = $2", [owner, snap.id, JSON.stringify([...(snap.removed || []).filter((x) => x !== id), id].slice(-300))]);
    }
    return { id, courseKey: r.course_key, title: r.title, due: new Date(r.due).toISOString(), source: r.source };
  });
}

// ---------- The grade planner (core/guc/grade-plan.ts) ----------
/** Every course of the current term (the active ones; else the latest season's), each with its plan and what it works
 *  out to against the portal's marks in the latest snapshot. `courseKey`: one course. */
export async function gradePlans(db: Db, owner: string, courseKey?: string): Promise<HubPlan[]> {
  const [rows, plans, row] = await Promise.all([
    db.query<{ course_key: string; code: string; name: string; season_id: number; active: boolean }>("select course_key, code, name, season_id, active from guc_courses where owner_id = $1 order by code", [owner]),
    db.query<{ course_key: string; plan: GradePlan }>("select course_key, plan from guc_grade_plans where owner_id = $1", [owner]),
    latest(db, owner),
  ]);
  const top = Math.max(0, ...rows.map((r) => r.season_id));
  const term = rows.some((r) => r.active) ? rows.filter((r) => r.active) : rows.filter((r) => r.season_id === top);
  const list = courseKey ? rows.filter((r) => r.course_key === courseKey) : term;
  const byKey = new Map(plans.map((p) => [p.course_key, p.plan]));
  const d = row?.data || {};
  return list.map((c) => {
    const parsed = byKey.has(c.course_key) ? gradePlan.safeParse(byKey.get(c.course_key)) : null;
    const plan = parsed?.success ? parsed.data : null, code = canon(c.code);
    return { courseKey: c.course_key, code, name: c.name, plan, result: plan ? computePlan(plan, portalFor(code, d)) : null };
  });
}
export async function getGradePlan(db: Db, owner: string, courseKey: string): Promise<GradePlan | null> {
  const [r] = await db.query<{ plan: GradePlan }>("select plan from guc_grade_plans where owner_id = $1 and course_key = $2", [owner, courseKey]);
  const p = r ? gradePlan.safeParse(r.plan) : null;
  return p?.success ? p.data : null;
}
/** A course's plan saved (checked first), or removed with `null`. */
export async function setGradePlan(db: Db, owner: string, courseKey: string, plan: GradePlan | null) {
  if (!plan) { await db.query("delete from guc_grade_plans where owner_id = $1 and course_key = $2", [owner, courseKey]); return null; }
  const p = gradePlan.parse({ ...plan, courseKey });
  await db.query(`insert into guc_grade_plans (owner_id, course_key, plan, updated_at) values ($1, $2, $3, now())
    on conflict (owner_id, course_key) do update set plan = excluded.plan, updated_at = now()`, [owner, courseKey, p]);
  return p;
}
