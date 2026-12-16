// One subject's grades: the midterm and the final grade, every coursework mark the portal lists, and what the student
// can still reach (its planner). In the GUC hub's subject page and in the subject's own GUC tab.
import { useEffect } from "react";
import { isMarked, markText, type HubCourse, type HubGrade, type HubTerm } from "../../core/guc/hub";
import { sameCode } from "../../core/guc/codes";
import { gradeCourses } from "../../core/guc/match";
import { desktop } from "../desktop/bridge";
import { GradePlanner } from "./GradePlanner";
import type { GucActions } from "./GucCards";
import { Problem, Skeleton } from "./GucHub";
import { letterFor } from "./Transcript";
import { gucAsk, gucCache, useGuc } from "./useGuc";

/** Looking at grades for a moment marks the new ones there seen: they keep their New tag for this visit, and drop it
 *  everywhere from the next one. `courseId`: one subject's; `transcript`: the final grades. */
export function useGradesSeen(of: { courseId?: string; transcript?: boolean }) {
  useEffect(() => {
    if (!desktop) return;
    let marked = false;
    const t = setTimeout(() => { marked = true; void gucAsk({ action: "gucGradesSeen", ...of }).catch(() => {}); }, 1500);
    return () => { clearTimeout(t); if (marked) void gucCache.revalidateAll(); };
  }, [of.courseId, of.transcript]);
}
/** How many of a subject's marks the person hasn't seen yet. */
export function freshMarks(course: HubCourse, term: HubTerm | undefined, finals: HubGrade[] | undefined) {
  const mine = (x: { code: string }) => sameCode(x.code, course.code);
  return (term?.midterms || []).filter((m) => m.fresh && mine(m)).length + (term?.coursework || []).filter(mine).reduce((n, w) => n + w.entries.filter((e) => e.fresh).length, 0)
    + (finals || []).filter((g) => g.fresh && gradeCourses(g, [course]).length).length;
}

const waiting = (grade: string) => { const max = /^\s*\/\s*(\d.*?)\s*$/.exec(grade)?.[1]; return max ? `Not marked yet, out of ${markText(max)}` : "Not marked yet"; };
const New = () => <span className="guc-tag">New</span>;

export function CourseGrades({ course, onConnect, actions }: { course: HubCourse; onConnect: () => void; actions?: GucActions }) {
  const term = useGuc<HubTerm>({ action: "gucTerm" }), finals = useGuc<HubGrade[]>({ action: "gucGrades" });
  useGradesSeen({ courseId: course.key });
  if (!term.data) return term.error ? <Problem message={term.error} onRetry={() => void term.reload()} onConnect={onConnect} /> : <Skeleton rows={5} />;
  const mine = (x: { code: string }) => sameCode(x.code, course.code);
  const midterm = term.data.midterms.find(mine), work = term.data.coursework.filter(mine).flatMap((w) => w.entries);
  const final = (finals.data || []).find((g) => gradeCourses(g, [course]).length), letter = final && letterFor(final);
  return <div className="cg">
    <section className="gt-sem" aria-label="Exams">
      <table className="cg-main"><tbody>
        <tr className={midterm?.fresh ? "is-fresh" : ""}><th scope="row">Midterm{midterm?.fresh && <New />}</th>
          <td className={midterm && isMarked(midterm.grade) ? "is-mark" : "is-open"}>{midterm && isMarked(midterm.grade) ? /^[\d.]+$/.test(midterm.grade.trim()) ? markText(midterm.grade) + "%" : markText(midterm.grade) : "Not out yet"}</td></tr>
        <tr className={final?.fresh ? "is-fresh" : ""}><th scope="row">Final grade{final?.fresh && <New />}</th>
          <td className={letter ? "is-mark" : "is-open"}>{letter ? <>{final!.numeric !== null && <small>{final!.numeric!.toFixed(1)}</small>}{letter}</> : "Not out yet"}</td></tr>
      </tbody></table>
    </section>
    <section className="gt-sem" aria-label="Coursework">
      <h2>Coursework{work.length > 0 && <span>{work.filter((e) => e.elements.some((x) => isMarked(x.grade))).length} of {work.length} marked</span>}</h2>
      {work.length ? <table><tbody>{work.map((e, i) => {
        const one = e.elements.length <= 1;
        return <tr key={e.name + i} className={e.fresh ? "is-fresh" : ""}><th scope="row">{e.name}{e.fresh && <New />}</th>
          {one ? <td className={isMarked(e.elements[0]?.grade) ? "is-mark" : "is-open"}>{isMarked(e.elements[0]?.grade) ? markText(e.elements[0].grade) : waiting(e.elements[0]?.grade || "")}</td>
            : <td className="is-mark"><span className="cg-parts">{e.elements.map((x, j) => <span key={j}><small>{x.name}</small>{isMarked(x.grade) ? markText(x.grade) : <em>{waiting(x.grade)}</em>}</span>)}</span></td>}
        </tr>;
      })}</tbody></table> : <p className="go-none">No {course.code} coursework on the portal yet. Quizzes, assignments and labs show here as soon as they're listed.</p>}
    </section>
    <GradePlanner course={course} onConnect={onConnect} actions={actions} />
  </div>;
}
