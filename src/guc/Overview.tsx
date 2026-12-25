// The GUC hub's first page: the day as GUC runs it, period by period with the clock moving through it, then what is
// coming up and what changed. Only what the sync already read; nothing here asks the AI or GUC.
import { useMemo, type ReactNode } from "react";
import { coursePath, hubDay, hubPath, isMarked, markText, relativeDue, weekStart, type HubAnnouncement, type HubCourse, type HubDay, type HubDeadline, type HubGrade, type HubOverview, type HubSchedule, type HubTerm, type Page } from "../../core/guc/hub";
import { sameCode } from "../../core/guc/codes";
import type { GucSlot } from "../../core/guc/types";
import { Icon } from "../Icons";
import { gucPrefetch, useGuc } from "./useGuc";
import { Problem, Skeleton } from "./GucHub";
import { useNow } from "../useNow";

type Go = (path: string) => void;
/** Today's schedule from the copy the Schedule page uses. */
export function useHubDay(on = true) {
  const now = useNow(30_000), week = useGuc<HubSchedule>(on ? { action: "gucSchedule", weekStart: weekStart(now) } : null);
  return { week, now, day: useMemo(() => hubDay(week.data?.slots || [], now), [week.data, now]) };
}
const dayName = (d: HubDay) => d.in === 0 ? "Today" : d.in === 1 ? "Tomorrow" : d.name;
/** "Next: CSEN 301 at 11:45 in H15", for the page's line. */
export function dayLine(day: HubDay | undefined) {
  if (!day) return "";
  const where = (s: GucSlot) => s.location ? ` in ${s.location}` : "";
  if (day.live) return `${day.live.code} now${where(day.live)}, until ${day.periods[day.live.period - 1].end}.`;
  if (!day.next) return "";
  const at = `${day.next.code} at ${day.periods[day.next.period - 1].start}${where(day.next)}.`;
  return day.in === 0 ? "Next: " + at : `${day.in === 1 ? "No more classes today. Tomorrow starts" : `No classes until ${day.name}. It starts`} with ${at}`;
}

function Day({ day, courses, go }: { day: HubDay; courses: HubCourse[]; go: Go }) {
  const otherWeek = weekStart(Date.parse(day.date + "T12:00:00Z")) !== weekStart(Date.now());
  return <section className="go-day" aria-label={`${dayName(day)}'s classes`}>
    <header className="go-head"><h2>{dayName(day)}</h2><button type="button" className="go-link" onClick={() => go(hubPath("schedule", otherWeek ? day.date : undefined))}>Whole week</button></header>
    <div className="go-track-wrap"><ol className="go-track" style={{ gridTemplateColumns: `repeat(${day.periods.length}, minmax(112px, 1fr))` }}>
      {day.periods.map((p) => <li key={p.n} className={`is-${p.state}${p.slots.length ? "" : " is-free"}`}>
        {p.slots.length ? p.slots.map((s) => {
          const c = courses.find((x) => sameCode(x.code, s.code));
          return <button type="button" key={s.id} className={`go-class kind-${(s.type || "class").toLowerCase()}`} disabled={!c} title={s.name} onClick={() => c && go(coursePath(c.key))} onPointerEnter={() => c && gucPrefetch({ action: "gucMaterials", courseId: c.key })}>
            <b>{s.code}</b><span>{s.type || "Class"}</span><small>{s.location}</small>
          </button>;
        }) : <span className="go-free">Free</span>}
        <time>{p.start}</time>
      </li>)}
      {day.clock !== undefined && <i className="go-clock" aria-hidden="true" style={{ ["--at" as string]: day.clock }} />}
    </ol></div>
  </section>;
}

function Panel({ title, more, onMore, children }: { title: string; more?: string; onMore?: () => void; children: ReactNode }) {
  return <section className="go-panel" aria-label={title}>
    <header className="go-head"><h2>{title}</h2>{more && <button type="button" className="go-link" onClick={onMore}>{more}</button>}</header>
    {children}
  </section>;
}

const KINDS: Record<string, string> = { quiz: "Quiz", exam: "Exam", assignment: "Assignment", "in-class": "In class", lab: "Lab", project: "Project", presentation: "Presentation" };
/** "Today 14:00", "Sun 10:00"; a day without a time keeps only the day. */
export function shortDue(d: HubDeadline, now: number) {
  const r = relativeDue(d.due, now), label = (d.timeKnown === false ? r.label.replace(/ at .*$/, "") : r.label).replace(" at ", " ");
  return { ...r, label: label.charAt(0).toUpperCase() + label.slice(1) };
}
export const ahead = (list: HubDeadline[], now: number) => list.filter((d) => !d.done && Date.parse(d.ends || d.due) > now).sort((a, b) => Date.parse(a.due) - Date.parse(b.due));

export function Overview({ go, onConnect }: { go: Go; onConnect: () => void }) {
  const { week, day, now } = useHubDay();
  const o = useGuc<HubOverview>({ action: "gucOverview" }).data;
  const courses = (useGuc<HubCourse[]>({ action: "gucCourses" }).data || []).filter((c) => c.active);
  const due = useGuc<HubDeadline[]>({ action: "gucDeadlines" }), next = ahead(due.data || [], now);
  const posts = useGuc<Page<HubAnnouncement>>({ action: "gucAnnouncements" }).data;
  const term = useGuc<HubTerm>({ action: "gucTerm" });
  const grades = useGuc<HubGrade[]>({ action: "gucGrades" }).data;

  const news = useMemo(() => {
    const rows: { key: string; icon: string; title: string; sub: string; path: string; warn?: boolean }[] = [];
    // Warnings in one row, the worst subjects named first, so they don't push everything else away.
    const warned = (term.data?.attendance || []).filter((a) => a.warning > 0).sort((a, b) => b.warning - a.warning), codes = (l: typeof warned) => l.map((a) => a.code || a.course).join(", "), last = warned.filter((a) => a.warning >= 3);
    if (last.length) rows.push({ key: "last", icon: "alert", warn: true, title: `Last attendance warning: ${codes(last)}`, sub: last.map((a) => a.total ? `Absent ${a.absent} of ${a.total}` : "").filter(Boolean).join(", "), path: hubPath("attendance", last[0].code) });
    const rest = warned.filter((a) => a.warning < 3);
    if (rest.length) rows.push({ key: "warned", icon: "alert", warn: true, title: rest.length === 1 ? `Attendance warning: ${codes(rest)}` : `Attendance warnings in ${rest.length} ${last.length ? "more " : ""}subjects`, sub: rest.length === 1 ? `Absent ${rest[0].absent} of ${rest[0].total}` : codes(rest), path: hubPath("attendance", rest[0].code) });
    for (const m of (term.data?.midterms || []).filter((m) => m.fresh && m.grade)) rows.push({ key: "m" + m.id, icon: "analysis", title: `${m.code} midterm: ${markText(m.grade)}`, sub: "New mark", path: hubPath("grades", m.code) });
    for (const w of term.data?.coursework || []) { const e = w.entries.filter((e) => e.fresh); if (e.length) rows.push({ key: "w" + w.id, icon: "analysis", title: e.length === 1 ? `${w.code} ${e[0].name}: ${e[0].elements.filter((x) => isMarked(x.grade)).map((x) => markText(x.grade)).join(", ")}` : `${e.length} new marks in ${w.code}`, sub: e.length === 1 ? "New mark" : e.map((x) => x.name).join(", "), path: hubPath("grades", w.code) }); }
    for (const g of (grades || []).filter((g) => g.fresh)) rows.push({ key: "g" + g.id, icon: "analysis", title: `${g.code || g.name}: ${g.letter || markText(g.numeric)}`, sub: "New on your transcript", path: hubPath("transcript") });
    if (o?.counts.mail) rows.push({ key: "mail", icon: "mail", title: `${o.counts.mail} unread email${o.counts.mail === 1 ? "" : "s"}`, sub: "In your GUC inbox", path: hubPath("mail") });
    for (const a of (posts?.items || []).filter((a) => !a.read).slice(0, Math.max(1, 5 - rows.length))) rows.push({ key: a.id, icon: "megaphone", title: a.code || a.course, sub: a.text.replace(/\s+/g, " ").slice(0, 160), path: hubPath("announcements", a.id) });
    return rows.slice(0, 6);
  }, [term.data, grades, o, posts]);

  return <div className="go">
    {!week.data ? (week.error ? <Problem message={week.error} onRetry={() => void week.reload()} onConnect={onConnect} /> : <div className="go-day"><Skeleton rows={1} tall /></div>)
      : day ? <Day day={day} courses={courses} go={go} /> : <p className="go-none">No classes on your schedule yet. They show here once the portal publishes them.</p>}
    <div className="go-two">
      <Panel title="Coming up" more="See all" onMore={() => go(hubPath("deadlines"))}>
        {!due.data ? (due.error ? <p className="go-none">Clem couldn't read this just now.</p> : <Skeleton rows={4} />) : next.length ? <ul className="go-rows">{next.slice(0, 5).map((d) => {
          const w = shortDue(d, now);
          return <li key={d.id}><button type="button" title={w.date} onClick={() => go(hubPath("deadlines", d.id))}>
            <time data-tone={w.tone}>{w.label}</time><span><b>{d.title}</b><small>{[d.code, KINDS[d.kind || ""], d.place].filter(Boolean).join(" · ")}</small></span>
          </button></li>;
        })}</ul> : <p className="go-none">Nothing due. Quizzes, assignments and exams show here as soon as they're posted.</p>}
      </Panel>
      <Panel title="New for you" more={o?.counts.unread ? "All announcements" : undefined} onMore={() => go(hubPath("announcements"))}>
        {!o || (!term.data && !term.error) ? <Skeleton rows={4} /> : news.length ? <ul className="go-rows is-news">{news.map((n) => <li key={n.key}><button type="button" onClick={() => go(n.path)} className={n.warn ? "is-warn" : ""}>
          <Icon name={n.icon} size={16} /><span><b>{n.title}</b><small>{n.sub}</small></span>
        </button></li>)}</ul> : <p className="go-none">You've seen everything.</p>}
      </Panel>
    </div>
  </div>;
}
