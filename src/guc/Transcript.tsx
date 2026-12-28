// The transcript: the letter for every subject, this semester's first (the ones still to come included), then each
// semester before it, with GUC's GPA when the portal prints it and Clem's own average when it doesn't. Under this
// term's subjects a box takes the grades the person expects, in words; the GPA with them stands beside the real one.
import { semesterOrder, type HubCourse, type HubGrade, type HubTerm } from "../../core/guc/hub";
import { cumulativeGpa, gpaHours, gpaText, gpaWithIfs, semesterGpa, semesterText, standingOf, termGpaWithIfs, type Standing } from "../../core/guc/gpa";
import { GUC_SCALE, letterOf, pct, upToDatePlans, type HubPlan } from "../../core/guc/grade-plan";
import { gradeCourses } from "../../core/guc/match";
import { EmptyState } from "../ui/Calm";
import { useGradesSeen } from "./CourseGrades";
import { GpaBox, useExpected } from "./GpaBox";
import type { GucActions } from "./GucCards";
import { Problem, Skeleton } from "./GucHub";
import { useGuc } from "./useGuc";

/** A final grade's letter; from its number when the portal left the letter out (GUC's points: 0.7 is an A+). */
export const letterFor = (g: Pick<HubGrade, "letter" | "numeric">) => g.letter || GUC_SCALE.find((s) => g.numeric !== null && Math.abs(s.points - g.numeric) < 0.01)?.letter || "";

/** Where a subject stands, in words for the AI. */
const words = (s: Standing) => [
  s.grade ? `expected ${s.grade.letter}${s.grade.from === "planner" ? " (following the planner)" : ""}` : "nothing expected yet",
  s.planner ? `its planner: heading for ${pct(s.planner.total)}% (${letterOf(s.planner.total).letter}) with ${s.planner.ifs} ifs${s.planner.open ? " and the open work like the work so far" : ""}, highest possible ${pct(s.planner.max)}%` : s.planned ? "its planner has no marks or ifs yet" : "no grade plan",
].join("; ");

type Row = { key: string; name: string; code: string; hours: number | null; numeric: number | null; letter: string; fresh?: boolean; to?: string; /** Taken now: where the planner has it. */ now?: Standing };
export function Transcript({ onConnect, onCourse, onEvaluate, actions }: { onConnect: () => void; onCourse: (key: string) => void; onEvaluate: () => void; actions?: GucActions }) {
  const grades = useGuc<HubGrade[]>({ action: "gucGrades" }), all = useGuc<HubCourse[]>({ action: "gucCourses" }).data || [], term = useGuc<HubTerm>({ action: "gucTerm" }).data, gpa = term?.gpa;
  const plans = useGuc<HubPlan[]>({ action: "gucGradePlans" }), [expected, setExpected] = useExpected();
  useGradesSeen({ transcript: true });
  if (!grades.data) return grades.error ? <Problem message={grades.error} onRetry={() => void grades.reload()} onConnect={onConnect} /> : <Skeleton rows={6} />;
  const rows = grades.data, current = all.filter((c) => c.active), done = new Set(rows.flatMap((g) => gradeCourses(g, current).map((c) => c.key)));
  const views = plans.data ? upToDatePlans(plans.data) : [];
  // Each semester's subjects; the ones taken now wait in theirs until their grade is out.
  const semesters = new Map<string, { label: string; rows: Row[]; now: boolean }>();
  const of = (label: string) => { const k = label.trim().toLowerCase(); if (!semesters.has(k)) semesters.set(k, { label, rows: [], now: false }); return semesters.get(k)!; };
  for (const g of rows) of(g.semester).rows.push({ key: g.id, name: g.name, code: g.code, hours: g.hours, numeric: g.numeric, letter: letterFor(g), fresh: g.fresh, to: gradeCourses(g, current)[0]?.key });
  for (const c of current) { const s = of(c.season); s.now = true; if (!done.has(c.key)) s.rows.push({ key: c.key, name: c.name, code: c.code, hours: null, numeric: null, letter: "", to: c.key, now: ((x) => ({ ...x, name: c.name, hours: gpaHours({ name: c.name, hours: null, counts: x.hours }) ?? undefined }))(standingOf(expected[c.key], views.find((v) => v.courseKey === c.key))) }); }
  const closed = term?.evaluate && <p className="ev-lead gt-closed">GUC keeps your transcript closed until you evaluate your courses. {semesters.size ? "Your saved grades stay here. " : ""}<button type="button" className="gt-link ev-again" onClick={onEvaluate}>Evaluate them</button></p>;
  if (!semesters.size) return closed ? <div className="gt">{closed}</div> : <EmptyState scene="checklist" line="Nothing on your transcript yet. Final grades show here once the portal posts them." />;
  const list = [...semesters.values()].sort((a, b) => semesterOrder(b.label) - semesterOrder(a.label) || b.label.localeCompare(a.label));
  // GUC counts a new grade in the GPA a night later: until then the one worked out with it stands (core/guc/gpa.ts).
  const behind = gpa?.cumulative ? term?.gpaBehind : undefined, official = behind?.gpa ?? gpa?.cumulative, total = cumulativeGpa(rows, official), gpaOf = (label: string) => Object.entries(gpa?.semesters || {}).find(([k]) => k.trim().toLowerCase() === label.trim().toLowerCase())?.[1];
  const waiting = list.flatMap((s) => s.rows).filter((r) => r.now), ifs = gpaWithIfs(rows, waiting.map((r) => r.now!), official);
  const guessed = waiting.filter((r) => r.now!.grade?.from === "planner" && r.now!.planner?.open).map((r) => r.code || r.name);
  const standing = () => [
    `GPA so far: ${official || total ? gpaText(official ?? total!.average) : "none yet"}${total ? ` over ${total.hours} hours` : ""}. With the ifs: ${ifs ? `${gpaText(ifs.average)} over ${ifs.hours} hours` : "nothing counts yet"}.`,
    "This term:", ...waiting.map((r) => `- ${r.code} ${r.name}: ${words(r.now!)}; ${r.now!.hours ? r.now!.hours + " hours" : "credit hours not known"}`),
    "Earlier courses' counted hours: " + (rows.filter((g) => g.hours).map((g) => `${g.name} ${gpaHours(g)}`).join("; ") || "none") + ".",
  ].join("\n");
  return <div className="gt">
    {(official || total || ifs) && <div className="gt-totals">{(official || total) && <header className="gt-total">
      <strong>{gpaText(official ?? total!.average)}</strong>
      {behind ? <p><b>Your GPA</b><span>{behind.gpa !== undefined ? `With your newest grade. GUC still shows ${gpaText(gpa!.cumulative!)} and usually updates it that night.` : "Without your newest grade yet: GUC usually updates it that night."} Lower is better: 0.7 is an A+.</span></p>
        : official ? <p><b>Your GPA</b><span>As your transcript on the portal says it. Lower is better: 0.7 is an A+.</span></p>
        : <p><b>Your GPA so far, over {total!.hours} counted hours</b><span>Worked out GUC's way until the portal's own is read: English counts half its hours, and only your latest German counts. Lower is better: 0.7 is an A+.</span></p>}
    </header>}
    {ifs && <header className="gt-total is-if" aria-label="GPA with your ifs">
      <strong>{gpaText(ifs.average)}</strong>
      <p><b>{"With your ifs"}</b><span>If {ifs.courses === 1 ? "1 subject goes" : `${ifs.courses} subjects go`} the way it says below, over {ifs.hours} counted hours.</span></p>
    </header>}</div>}
    {official && !ifs && !rows.length && waiting.some((r) => r.now!.grade) && <p className="gc-note">Your GPA with these grades shows once your earlier courses are read{term?.evaluate ? ", when GUC opens your transcript again" : ""}.</p>}
    {closed}
    {list.map((s) => {
      const avg = semesterGpa(s.rows), said = gpaOf(s.label), open = s.rows.filter((r) => !r.letter && r.numeric === null).length;
      const expectedTerm = s.now ? termGpaWithIfs(s.rows, s.rows.flatMap((r) => r.now || [])) : undefined;
      return <section key={s.label} className="gt-sem" aria-label={s.label}>
        <h2>{s.label}<span>{expectedTerm ? `GPA ${semesterText(expectedTerm.average)} with your ifs` : said ? `GPA ${semesterText(said)}` : avg ? `GPA ${semesterText(avg.average)} over ${avg.hours} hours` : s.now ? "Grades come out after the finals" : ""}</span></h2>
        <table>
          <thead><tr><th scope="col">Subject</th><th scope="col" className="is-num">Hours</th><th scope="col" className="is-num">Points</th><th scope="col" className="is-num">Grade</th></tr></thead>
          <tbody>{s.rows.map((r) => { const x = r.now, on = x?.grade; return <tr key={r.key} className={r.fresh ? "is-fresh" : ""}>
            <td>{r.to ? <button type="button" className="gt-link" onClick={() => onCourse(r.to!)}>{r.name}</button> : r.name}{r.fresh && <span className="guc-tag">New</span>}</td>
            <td className="is-num" title={r.hours && gpaHours(r) !== r.hours ? `Counts as ${gpaHours(r)} in your GPA` : undefined}>{r.hours ?? x?.hours ?? ""}</td><td className="is-num">{r.numeric !== null ? r.numeric.toFixed(1) : on ? on.points.toFixed(1) : ""}</td>
            <td className={"is-num " + (r.letter ? "is-mark" : on ? "is-if" : "is-open")} title={on ? (on.from === "planner" ? `From your grade planner: ${pct(on.total!)}%` : "What you said you expect") : undefined}>{r.letter || (r.numeric !== null ? r.numeric.toFixed(1) : on ? <><small>if</small>{on.letter}</> : "Not out")}</td>
          </tr>; })}</tbody>
        </table>
        {s.now && open > 0 && open < s.rows.length && <p className="gc-note">{open} still to come.</p>}
        {s.now && guessed.length > 0 && <p className="gc-note">{guessed.join(", ")} {guessed.length === 1 ? "still has" : "still have"} open work, counted like the work so far. The grade can change.</p>}
        {s === list.find((x) => x.rows.some((r) => r.now)) && <GpaBox courses={waiting.map((r) => ({ key: r.key, code: r.code, name: r.name }))} expected={expected} setExpected={setExpected} standing={standing} actions={actions} onChanged={() => void plans.reload()}
          noHours={waiting.filter((r) => r.now!.grade && !r.now!.hours).map((r) => r.code || r.name)} />}
      </section>;
    })}
  </div>;
}
