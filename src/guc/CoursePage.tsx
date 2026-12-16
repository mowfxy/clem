// One subject in the GUC hub: its files, announcements, what is coming up, grades, attendance, and who teaches it.
import { useMemo } from "react";
import { coursePath, PERIOD_TIMES, weekStart, type CourseView, type HubCourse, type HubGrade, type HubSchedule, type HubTerm } from "../../core/guc/hub";
import { sameCode } from "../../core/guc/codes";
import type { CoursePerson } from "../../core/guc/people";
import type { Space, StoredFile } from "../../core/types";
import { Icon } from "../Icons";
import { teaches, usePeople } from "./Compose";
import { CourseGrades, freshMarks } from "./CourseGrades";
import { compose } from "./draft";
import type { GucActions } from "./GucCards";
import { Announcements, Attendance, CourseFiles, CourseSubject, Deadlines, Segments, Skeleton } from "./GucHub";
import { useGuc } from "./useGuc";

const VIEWS: [CourseView, string][] = [["files", "Files"], ["announcements", "Announcements"], ["upcoming", "Coming up"], ["grades", "Grades"], ["attendance", "Attendance"], ["people", "Teachers"]];

export function CoursePage({ course, view, material, go, onOpenFile, onConnect, onToast, actions, subjects }: { course: HubCourse; view: CourseView; material?: string; go: (path: string) => void; onOpenFile: (file: StoredFile) => void; onConnect: () => void; onToast: (message: string) => void; actions?: GucActions; subjects: Space[] }) {
  const term = useGuc<HubTerm>({ action: "gucTerm" }).data, finals = useGuc<HubGrade[]>({ action: "gucGrades" }).data;
  const warning = (term?.attendance || []).find((a) => sameCode(a.code || a.course, course.code))?.warning || 0;
  return <div className="gc">
    <div className="gc-bar">
      <Segments label={course.code} value={view} options={VIEWS.map(([id, label]) => ({ value: id, label, count: id === "announcements" ? course.unread : id === "grades" ? freshMarks(course, term, finals) : 0, warn: id === "attendance" ? warning : 0 }))} onChange={(v) => go(coursePath(course.key, v))} />
      {(view === "files" || course.subjectId) && <div className="guc-course-subject"><CourseSubject course={course} subjects={subjects} actions={actions} onToast={onToast} /></div>}
    </div>
    <div key={course.key + view} className="gc-view">
      {view === "files" ? <CourseFiles courseKey={course.key} material={material} linked={!!course.subjectId} onOpenFile={onOpenFile} onConnect={onConnect} onToast={onToast} />
        : view === "announcements" ? <Announcements only={course.key} onConnect={onConnect} />
        : view === "upcoming" ? <Deadlines courseKey={course.key} onConnect={onConnect} />
        : view === "grades" ? <CourseGrades course={course} onConnect={onConnect} actions={actions} />
        : view === "attendance" ? <Attendance code={course.code} onConnect={onConnect} />
        : <Teachers course={course} />}
    </div>
  </div>;
}

const ORDER = ["saturday", "sunday", "monday", "tuesday", "wednesday", "thursday", "friday"];
function Teachers({ course }: { course: HubCourse }) {
  const people = usePeople(), week = useGuc<HubSchedule>({ action: "gucSchedule", weekStart: weekStart(Date.now()) });
  const slots = useMemo(() => (week.data?.slots || []).filter((s) => sameCode(s.code, course.code)).sort((a, b) => ORDER.indexOf(a.day.toLowerCase()) - ORDER.indexOf(b.day.toLowerCase()) || a.period - b.period), [week.data, course.code]);
  const mine = (people.data?.people || []).filter((p) => p.courseKey === course.key), yours = mine.filter((p) => p.yours), others = mine.filter((p) => !p.yours);
  const row = (p: CoursePerson) => <li key={p.id + p.name}>
    <span><b>{p.name}</b><small>{teaches({ ...p, yours: false })}</small></span>
    <button type="button" className="lib-btn" onClick={() => compose(p)} aria-label={`Email ${p.name}`}><Icon name="mail" size={15} />Email</button>
  </li>;
  return <div className="gc-people">
    <section aria-label="Your classes"><h2>Your classes</h2>
      {!week.data ? <Skeleton rows={2} /> : slots.length ? <ul className="guc-classes">{slots.map((s) => <li key={s.id}><b>{s.day.slice(0, 3)}</b><span>{s.start || PERIOD_TIMES[s.period - 1]?.[0]}–{s.end || PERIOD_TIMES[s.period - 1]?.[1]}</span><span>{s.type || "Class"}</span><small>{[s.location, s.group].filter(Boolean).join(" · ")}</small></li>)}</ul>
        : <p className="go-none">No {course.code} classes on your schedule yet.</p>}
    </section>
    {!people.data ? <section aria-label="Teachers"><h2>Teachers</h2>{people.error ? <p className="go-none">Clem couldn't read who teaches this just now. <button type="button" className="go-link" onClick={() => void people.reload()}>Try again</button></p> : <Skeleton rows={3} />}</section> : <>
      <section aria-label="Your teachers"><h2>{yours.length || !others.length ? "Your teachers" : "Teachers"}</h2>
        {yours.length ? <ul className="gc-list">{yours.map(row)}</ul> : others.length ? <ul className="gc-list">{others.map(row)}</ul> : <p className="go-none">GUC doesn't list who teaches {course.code} yet.</p>}
        {!people.data.complete && mine.length > 0 && <p className="gc-note">From the names on your marks. The portal's staff list didn't open this time, so someone may be missing.</p>}
      </section>
      {yours.length > 0 && others.length > 0 && <section aria-label="Other groups"><h2>Other groups</h2><ul className="gc-list">{others.map(row)}</ul></section>}
    </>}
  </div>;
}
