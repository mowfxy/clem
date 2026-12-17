// The GPA with the person's ifs: the grades they expect this term, set in words in the transcript's box or following the
// grade planner, added to what is on the transcript. The GPA so far never counts any of it. Pure and tested
// (tests/guc-gpa.test.ts).
import { z } from "zod";
import { codeKey } from "./codes.ts";
import { GUC_SCALE, headingFor, letterOf, type HubPlan, type Letter } from "./grade-plan.ts";
import { transcriptAverage } from "./hub.ts";

const LETTERS = GUC_SCALE.map((s) => s.letter) as [Letter, ...Letter[]];
const letter = z.string().transform((s) => s.trim().toUpperCase().replace("−", "-")).pipe(z.enum(LETTERS));
/** What the person expects in one course (by course key). "planner": whatever their grade planner leads to, as it changes. */
export const expectation = z.object({ grade: z.union([z.literal("planner"), letter]).optional(), hours: z.number().min(0.5).max(30).optional() });
export type Expectation = z.infer<typeof expectation>;
export type Expected = Record<string, Expectation>;

/** Where one of this term's courses stands: the grade it counts as, and what its planner says. */
export type Standing = { grade?: { letter: Letter; points: number; from: "you" | "planner"; total?: number }; hours?: number; planned: boolean; planner?: { total: number; open: boolean; max: number; ifs: number } };
export function standingOf(e: Expectation | undefined, view: HubPlan | undefined): Standing {
  const r = view?.plan ? view.result : null, heading = r ? headingFor(r) : undefined;
  const base = { planned: !!r, ...(e?.hours ? { hours: e.hours } : {}), ...(r && heading ? { planner: { ...heading, max: r.withIfs?.max ?? r.max, ifs: (r.withIfs?.guesses ?? 0) + (r.withIfs?.whatIfs ?? 0) } } : {}) };
  if (!e?.grade) return base;
  if (e.grade === "planner") { if (!heading) return base; const l = letterOf(heading.total); return { ...base, grade: { letter: l.letter, points: l.points, from: "planner", total: heading.total } }; }
  return { ...base, grade: { letter: e.grade, points: GUC_SCALE.find((s) => s.letter === e.grade)!.points, from: "you" } };
}

/** The GPA with those courses in it, weighted by hours. `official`: the portal's own GPA, used for what is already on the
 *  transcript when it prints one. Undefined when no course of this term counts yet. */
export function gpaWithIfs(past: { numeric: number | null; hours: number | null }[], now: Standing[], official?: number) {
  const before = transcriptAverage(past), mine = now.flatMap((s) => (s.grade && s.hours ? [{ numeric: s.grade.points, hours: s.hours }] : []));
  if (!mine.length) return undefined;
  const all = transcriptAverage([...(before ? [{ numeric: official ?? before.average, hours: before.hours }] : []), ...mine])!;
  return { average: all.average, hours: all.hours, courses: mine.length };
}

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
