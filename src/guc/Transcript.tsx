// The transcript: the letter for every subject, this semester's first (the ones still to come included), then each
// semester before it, with GUC's GPA when the portal prints it and Clem's own average when it doesn't.
import { semesterOrder, transcriptAverage, type HubCourse, type HubGrade, type HubTerm } from "../../core/guc/hub";
import { GUC_SCALE } from "../../core/guc/grade-plan";
import { gradeCourses } from "../../core/guc/match";
import { EmptyState } from "../ui/Calm";
import { useGradesSeen } from "./CourseGrades";
import { Problem, Skeleton } from "./GucHub";
import { useGuc } from "./useGuc";

/** A final grade's letter; from its number when the portal left the letter out (GUC's points: 0.7 is an A+). */
export const letterFor = (g: Pick<HubGrade, "letter" | "numeric">) => g.letter || GUC_SCALE.find((s) => g.numeric !== null && Math.abs(s.points - g.numeric) < 0.01)?.letter || "";

type Row = { key: string; name: string; code: string; hours: number | null; numeric: number | null; letter: string; fresh?: boolean; to?: string };
export function Transcript({ onConnect, onCourse }: { onConnect: () => void; onCourse: (key: string) => void }) {
  const grades = useGuc<HubGrade[]>({ action: "gucGrades" }), all = useGuc<HubCourse[]>({ action: "gucCourses" }).data || [], gpa = useGuc<HubTerm>({ action: "gucTerm" }).data?.gpa;
  useGradesSeen({ transcript: true });
  if (!grades.data) return grades.error ? <Problem message={grades.error} onRetry={() => void grades.reload()} onConnect={onConnect} /> : <Skeleton rows={6} />;
  const rows = grades.data, current = all.filter((c) => c.active), done = new Set(rows.flatMap((g) => gradeCourses(g, current).map((c) => c.key)));
  // Each semester's subjects; the ones taken now wait in theirs until their grade is out.
  const semesters = new Map<string, { label: string; rows: Row[]; now: boolean }>();
  const of = (label: string) => { const k = label.trim().toLowerCase(); if (!semesters.has(k)) semesters.set(k, { label, rows: [], now: false }); return semesters.get(k)!; };
  for (const g of rows) of(g.semester).rows.push({ key: g.id, name: g.name, code: g.code, hours: g.hours, numeric: g.numeric, letter: letterFor(g), fresh: g.fresh, to: gradeCourses(g, current)[0]?.key });
  for (const c of current) { const s = of(c.season); s.now = true; if (!done.has(c.key)) s.rows.push({ key: c.key, name: c.name, code: c.code, hours: null, numeric: null, letter: "", to: c.key }); }
  if (!semesters.size) return <EmptyState scene="checklist" line="Nothing on your transcript yet. Final grades show here once the portal posts them." />;
  const list = [...semesters.values()].sort((a, b) => semesterOrder(b.label) - semesterOrder(a.label) || b.label.localeCompare(a.label)), total = transcriptAverage(rows);
  const official = gpa?.cumulative, gpaOf = (label: string) => Object.entries(gpa?.semesters || {}).find(([k]) => k.trim().toLowerCase() === label.trim().toLowerCase())?.[1];
  return <div className="gt">
    {(official || total) && <header className="gt-total">
      <strong>{(official ?? total!.average).toFixed(2)}</strong>
      {official ? <p><b>Your GPA</b><span>As your transcript on the portal says it. Lower is better: 0.7 is an A+.</span></p>
        : <p><b>Your GPA so far, over {total!.hours} credit hours</b><span>Worked out by Clem from the {total!.courses} grades below, weighted by their hours. GUC can count a repeated course differently. Lower is better: 0.7 is an A+.</span></p>}
    </header>}
    {list.map((s) => {
      const avg = transcriptAverage(s.rows), said = gpaOf(s.label), waiting = s.rows.filter((r) => !r.letter && r.numeric === null).length;
      return <section key={s.label} className="gt-sem" aria-label={s.label}>
        <h2>{s.label}<span>{said ? `GPA ${said.toFixed(2)}` : avg ? `GPA ${avg.average.toFixed(2)} over ${avg.hours} hours` : s.now ? "Grades come out after the finals" : ""}</span></h2>
        <table>
          <thead><tr><th scope="col">Subject</th><th scope="col" className="is-num">Hours</th><th scope="col" className="is-num">Points</th><th scope="col" className="is-num">Grade</th></tr></thead>
          <tbody>{s.rows.map((r) => <tr key={r.key} className={r.fresh ? "is-fresh" : ""}>
            <td>{r.to ? <button type="button" className="gt-link" onClick={() => onCourse(r.to!)}>{r.name}</button> : r.name}{r.fresh && <span className="guc-tag">New</span>}</td>
            <td className="is-num">{r.hours ?? ""}</td><td className="is-num">{r.numeric !== null ? r.numeric.toFixed(1) : ""}</td>
            <td className={"is-num " + (r.letter ? "is-mark" : "is-open")}>{r.letter || (r.numeric !== null ? r.numeric.toFixed(1) : "Not out")}</td>
          </tr>)}</tbody>
        </table>
        {s.now && waiting > 0 && waiting < s.rows.length && <p className="gc-note">{waiting} still to come.</p>}
      </section>;
    })}
  </div>;
}
