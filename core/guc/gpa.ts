// The GPA with the person's ifs: the grades they expect this term, set in words in the transcript's box or following the
// grade planner, added to what is on the transcript. The GPA so far never counts any of it. Pure and tested
// (tests/guc-gpa.test.ts).
import { z } from "zod";
import { codeKey } from "./codes.ts";
import { GUC_SCALE, headingFor, letterOf, type HubPlan, type Letter } from "./grade-plan.ts";
import { semesterOrder, transcriptAverage } from "./hub.ts";

// ---------- How GUC works a GPA out ----------
// Checked on 2026-12-17 against the semester GPAs a real transcript prints, with GUC's General Study Regulations:
// points × hours over hours, where English courses count at half the hours printed, German level n counts 2n hours
// whatever is printed, a later German level replaces the ones before it in the cumulative GPA, an F is replaced once the
// course is passed, and two decimals are kept: a semester's are cut, the cumulative one is rounded.
/** A course as the GPA sees it. `counts`: the hours it counts for, when known (this term's, as the person says them). */
export type GpaRow = { name: string; semester?: string; numeric: number | null; hours: number | null; letter?: string; counts?: number };
const LEVEL: Record<string, number> = { "1": 1, i: 1, "2": 2, ii: 2, "3": 3, iii: 3, "4": 4, iv: 4 };
export const germanLevel = (name: string) => LEVEL[/\bgerman\s*(?:language)?\s*([1-4]|iii|ii|iv|i)\b/i.exec(name)?.[1].toLowerCase() ?? ""];
const ENGLISH = /\benglish\b|\bscientific methods\b|\bpresentation skills\b|\bresearch paper\b/i;
/** The hours a course counts for in the GPA; null when they aren't known. */
export function gpaHours(r: Pick<GpaRow, "name" | "hours" | "counts">): number | null {
  if (r.counts) return r.counts;
  const german = germanLevel(r.name);
  if (german) return german * 2;
  return r.hours ? (ENGLISH.test(r.name) ? r.hours / 2 : r.hours) : null;
}
/** FX, ITh, IP: not counted until a passing grade is in. */
const graded = (r: GpaRow) => r.numeric !== null && r.numeric > 0 && !/^(fx|ith|ip|i)$/i.test((r.letter || "").trim());
const flat = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const average = (rows: GpaRow[]) => transcriptAverage(rows.map((r) => ({ numeric: graded(r) ? r.numeric : null, hours: gpaHours(r) })));
/** One semester's GPA: every course graded in it. */
export const semesterGpa = average;
/** The courses that count in the cumulative GPA. `german` "latest": a German level replaces the ones before it. */
function counted(rows: GpaRow[], german: "latest" | "all") {
  const order = (r: GpaRow) => (r.semester ? semesterOrder(r.semester) : Infinity), taken = rows.filter(graded);
  const top = Math.max(0, ...taken.filter((r) => r.numeric! < 5).map((r) => germanLevel(r.name) || 0));
  return taken.filter((r) => !(german === "latest" && (germanLevel(r.name) || top) < top)
    && !(r.numeric! >= 5 && taken.some((o) => o !== r && flat(o.name) === flat(r.name) && (order(o) > order(r) || (order(o) === order(r) && o.numeric! < r.numeric!)))));
}
/** Two decimals the way GUC writes them: a semester's 1.5078 is 1.50, a cumulative 1.5078 is 1.51. */
export const semesterText = (n: number) => (Math.floor(n * 100 + 1e-6) / 100).toFixed(2);
export const gpaText = (n: number) => (Math.round(n * 100 + 1e-6) / 100).toFixed(2);
/** The cumulative GPA. `official` is the one the portal prints: when it fits counting every German level instead of only
 *  the latest, that is how the rest is counted too. `exact`: the rows give the portal's number (or it printed none). */
export function cumulativeGpa(rows: GpaRow[], official?: number) {
  const of = (german: "latest" | "all") => { const a = average(counted(rows, german)); return a && { ...a, german }; };
  const fits = (a: ReturnType<typeof of>) => !!a && official !== undefined && Math.abs(a.average - official) < 0.0051;
  const latest = of("latest"), all = of("all"), best = !fits(latest) && fits(all) ? all : latest;
  return best && { ...best, exact: official === undefined || fits(best) };
}

/** The portal's cumulative GPA doesn't count the newest final grade yet: GUC works it out again later, usually the night
 *  after the grade comes out (owner, 2026-12-28). Since when, and what it comes to with that grade, when Clem's own sum
 *  gave GUC's number exactly before it. */
export type GpaBehind = { at: number; gpa?: number };
/** GUC never took this long: past it the printed number is taken as it is. */
const BEHIND_MS = 3 * 864e5;
/** After this year's page was read: `was` and `now` are the grades and the printed GPA before and after. `known`: the
 *  year was read before, so a grade that wasn't there has just come out. */
export function gpaBehind(was: { rows: GpaRow[]; official?: number; behind?: GpaBehind }, now: { rows: GpaRow[]; official?: number }, at: number, known: boolean): GpaBehind | undefined {
  if (!now.official) return undefined;
  const sum = cumulativeGpa(now.rows, now.official);
  if (!sum || sum.exact) return undefined;
  const marks = (rows: GpaRow[]) => rows.filter(graded).map((r) => [r.semester, r.name, r.numeric].join("|"));
  const had = new Set(marks(was.rows)), out = known && marks(now.rows).some((m) => !had.has(m));
  const sure = (!!was.official && !!cumulativeGpa(was.rows, was.official)?.exact) || was.behind?.gpa !== undefined;
  if (out && (sure || now.official === was.official)) return { at, ...(sure ? { gpa: sum.average } : {}) };
  return was.behind && at - was.behind.at < BEHIND_MS && (sure || now.official === was.official) ? { at: was.behind.at, ...(sure ? { gpa: sum.average } : {}) } : undefined;
}

const LETTERS = GUC_SCALE.map((s) => s.letter) as [Letter, ...Letter[]];
const letter = z.string().transform((s) => s.trim().toUpperCase().replace("−", "-")).pipe(z.enum(LETTERS));
/** What the person expects in one course (by course key). "planner": whatever their grade planner leads to, as it changes. */
export const expectation = z.object({ grade: z.union([z.literal("planner"), letter]).optional(), hours: z.number().min(0.5).max(30).optional() });
export type Expectation = z.infer<typeof expectation>;
export type Expected = Record<string, Expectation>;

/** Where one of this term's courses stands: the grade it counts as, and what its planner says. */
export type Standing = { name?: string; grade?: { letter: Letter; points: number; from: "you" | "planner"; total?: number }; hours?: number; planned: boolean; planner?: { total: number; open: boolean; max: number; ifs: number } };
export function standingOf(e: Expectation | undefined, view: HubPlan | undefined): Standing {
  const r = view?.plan ? view.result : null, heading = r ? headingFor(r) : undefined;
  const base = { planned: !!r, ...(e?.hours ? { hours: e.hours } : {}), ...(r && heading ? { planner: { ...heading, max: r.withIfs?.max ?? r.max, ifs: (r.withIfs?.guesses ?? 0) + (r.withIfs?.whatIfs ?? 0) } } : {}) };
  if (!e?.grade) return base;
  if (e.grade === "planner") { if (!heading) return base; const l = letterOf(heading.total); return { ...base, grade: { letter: l.letter, points: l.points, from: "planner", total: heading.total } }; }
  return { ...base, grade: { letter: e.grade, points: GUC_SCALE.find((s) => s.letter === e.grade)!.points, from: "you" } };
}

/** This term's courses that can count: a grade and the hours it counts for (a German level has its own). */
const expectedRows = (now: Standing[]): GpaRow[] => now.flatMap((s) => {
  const counts = gpaHours({ name: s.name || "", hours: null, counts: s.hours });
  return s.grade && counts ? [{ name: s.name || "", numeric: s.grade.points, hours: counts, counts }] : [];
});
/** The cumulative GPA with those courses in it. `official`: the portal's own, which decides how the past is counted, and
 *  stands for it when the rows don't give that number. Undefined when no course of this term counts yet, or when the
 *  portal has a GPA but the courses behind it aren't read: this term alone is not the cumulative GPA. */
export function gpaWithIfs(past: GpaRow[], now: Standing[], official?: number) {
  const before = cumulativeGpa(past, official), mine = expectedRows(now);
  if (!mine.length || (official !== undefined && !before)) return undefined;
  const all = before && !before.exact ? transcriptAverage([{ numeric: official!, hours: before.hours }, ...mine])!
    : average(counted([...past, ...mine], before?.german ?? "latest"))!;
  return { average: all.average, hours: all.hours, courses: mine.length };
}
/** This term's own GPA: the grades already out and the ones expected. */
export const termGpaWithIfs = (out: GpaRow[], now: Standing[]) => { const mine = expectedRows(now); return mine.length ? average([...out, ...mine]) : undefined; };

const BLOCK = /```gpa[^\n]*\n([\s\S]*?)```/g;
const change = z.object({ grade: z.union([z.literal("planner"), z.number().min(0).max(110).transform((n) => letterOf(n).letter), letter]).nullish(), hours: z.number().min(0.5).max(30).nullish() });
/** What Clem's answer changes: its ```gpa blocks put into what is expected now. A course that isn't one of this term's,
 *  or a value that can't be read, is left out and the rest still counts. `changed`: how many courses it set or cleared. */
export function readGpaBlock(answer: string, courses: { key: string; code: string }[], had: Expected): { expected: Expected; changed: number } {
  const expected = { ...had }; let changed = 0;
  for (const [, body] of answer.matchAll(BLOCK)) {
    let list: unknown; try { list = (JSON.parse(body) as { courses?: unknown }).courses; } catch { continue; }
    if (!list || typeof list !== "object") continue;
    for (const [code, value] of Object.entries(list)) {
      const c = courses.find((x) => x.key === code || codeKey(x.code) === codeKey(code)), v = change.safeParse(value);
      if (!c || !v.success) continue;
      const next: Expectation = { ...expected[c.key] };
      for (const k of ["grade", "hours"] as const) { const x = v.data[k]; if (x === null) delete next[k]; else if (x !== undefined) (next as Record<string, unknown>)[k] = x; }
      if (Object.keys(next).length) expected[c.key] = next; else delete expected[c.key];
      changed++;
    }
  }
  return { expected, changed };
}
/** The reset button: no more expected grades; the credit hours stay. */
export const clearGrades = (had: Expected): Expected => Object.fromEntries(Object.entries(had).flatMap(([k, e]) => (e.hours ? [[k, { hours: e.hours }]] : [])));
export const readExpected = (text: string | null): Expected => { try { return z.record(z.string(), expectation).parse(JSON.parse(text || "{}")); } catch { return {}; } };
