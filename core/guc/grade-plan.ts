// The grade planner (GUC hub → Grade planner, the AI's guc.planner): how one course is graded (its parts, their
// weights, "best 2 of 3"), each assessment's mark, and from that the highest total still reachable, what is already
// secured, and the score the open work needs for each GUC letter. Only the portal's marks are real: a mark the person
// says they think they got is a guess, and a "what if" is a scenario; both are "if"s, counted only in the ifs view. Pure and tested
// (tests/grade-plan.test.ts); the engine stores one plan per course (migration 023) and reads the portal's marks in.
import { z } from "zod";
import { normCode } from "./codes.ts";
import type { GucCoursework, GucMidterm } from "./types.ts";

/** GUC's scale: the lowest percentage of each letter, and its German-scale grade point (lower is better). */
export const GUC_SCALE = [
  { letter: "A+", min: 94, points: 0.7 }, { letter: "A", min: 90, points: 1.0 }, { letter: "A-", min: 86, points: 1.3 },
  { letter: "B+", min: 82, points: 1.7 }, { letter: "B", min: 78, points: 2.0 }, { letter: "B-", min: 74, points: 2.3 },
  { letter: "C+", min: 70, points: 2.7 }, { letter: "C", min: 65, points: 3.0 }, { letter: "C-", min: 60, points: 3.3 },
  { letter: "D+", min: 55, points: 3.7 }, { letter: "D", min: 50, points: 4.0 }, { letter: "F", min: 0, points: 5.0 },
] as const;
export type Letter = (typeof GUC_SCALE)[number]["letter"];
/** The letter a total earns. GUC's bands are 90 – 93.9 and so on: a total is compared as given, never rounded up. */
export function letterOf(total: number) { return GUC_SCALE.find((s) => total >= s.min - 1e-9) || GUC_SCALE[GUC_SCALE.length - 1]; }

/** `graded`: has a mark. `pending`: not sat or not marked yet. `missed`: counts as zero. `excused`: left out of its part
 *  (the part's other items carry it; best-of counts only what is left). */
export const ITEM_STATUS = ["graded", "pending", "missed", "excused"] as const;
export type ItemStatus = (typeof ITEM_STATUS)[number];
const name = z.string().trim().min(1).max(80);
const mark = z.number().min(0).max(1000);
export const planItem = z.object({
  id: z.string().regex(/^[\w-]{1,40}$/),
  name,
  /** The person's own guess at a mark the portal hasn't posted ("I think I got 2/10"): shown as "if 2 / 10", never
   *  counted as secured, kept by the planner's reset, and replaced by the portal's mark as soon as it is posted. */
  score: mark.optional(),
  outOf: z.number().positive().max(1000).optional(),
  status: z.enum(ITEM_STATUS).optional(),
  /** "What if I get…": a scenario, as a share of full marks (0–1). Wins over a guess or a posted mark in the ifs view;
   *  the planner's reset clears every one. */
  whatIf: z.number().min(0).max(1).optional(),
  /** The portal assessment it is ("Quiz 1", or "midterm"), when its name differs. */
  portal: z.string().trim().max(80).optional(),
});
export const planPart = z.object({
  id: z.string().regex(/^[\w-]{1,40}$/),
  name,
  /** Percent of the course total. */
  weight: z.number().min(0).max(100),
  /** Only the best N items count (best 2 of 3 quizzes); none: all of them. */
  best: z.number().int().min(1).max(50).optional(),
  items: z.array(planItem).min(1).max(50),
});
export const gradePlan = z.object({
  courseKey: z.string().min(1).max(100),
  code: z.string().max(40),
  name: z.string().max(200),
  parts: z.array(planPart).min(1).max(20),
  /** What the person said about it, in a line ("final is 40%, best 2 of 3 quizzes"). */
  note: z.string().trim().max(500).optional(),
  updatedAt: z.string().max(40),
  by: z.enum(["you", "clem"]),
});
export type PlanItem = z.infer<typeof planItem>;
export type PlanPart = z.infer<typeof planPart>;
export type GradePlan = z.infer<typeof gradePlan>;

/** A mark as GUC writes it: "8 / 10", "17/20", "81.5" (a percentage), "/ 10" (not marked yet: no score). */
export function readMark(text: string | undefined): { score?: number; outOf?: number } | null {
  const t = String(text || "").replace(/,/g, ".").trim();
  if (!t) return null;
  const pair = /^(\d+(?:\.\d+)?)?\s*\/\s*(\d+(?:\.\d+)?)$/.exec(t);
  if (pair) return { ...(pair[1] !== undefined ? { score: Number(pair[1]) } : {}), outOf: Number(pair[2]) };
  const one = /^(\d+(?:\.\d+)?)\s*%?$/.exec(t);
  return one ? { score: Number(one[1]), outOf: 100 } : null;
}

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\b(no|number|#)\b/g, "").replace(/\s+/g, " ").trim();
/** "Quiz 1", "quiz #1", "Quiz No. 1" are one assessment; "Quiz 1" is not "Quiz 10". */
export const sameAssessment = (a: string, b: string) => !!a && words(a) === words(b);

/** A part's item filled in from the portal: the portal assessment it names (or its name), the parts' marks added up
 *  ("Part A 4/5" + "Part B 5/5" is 9/10). Only a posted mark makes it graded; a typed mark stays a guess (pending,
 *  source "typed") until then. `counts: false`: open, and its part's best-of is already filled with full marks. */
const MIDTERM = /mid[\s-]?term/i;
export type Filled = PlanItem & { state: ItemStatus; source?: "portal" | "typed"; counts?: boolean };
export type FilledPart = Omit<PlanPart, "items"> & { items: Filled[] };
export function fillItem(item: PlanItem, portal: { work?: GucCoursework; midterm?: GucMidterm; isMidterm: boolean }): Filled {
  if (item.status === "excused") return { ...item, state: "excused" };
  const want = item.portal || item.name;
  const entry = portal.work?.entries.find((e) => sameAssessment(e.name, want)) || portal.work?.entries.find((e) => e.elements.length === 1 && sameAssessment(e.elements[0].name, want));
  // A bonus adds its points and no full marks ("66 / 70" with a bonus of 2 / 3.5 is 68 / 70); it isn't waited for.
  const elements = entry?.elements || [], extra = elements.filter((x) => /\bbonus\b/i.test(x.name)), main = elements.filter((x) => !extra.includes(x));
  const marks = (main.length ? main : elements).map((x) => readMark(x.grade)).filter((m): m is NonNullable<typeof m> => !!m);
  const bonus = main.length ? extra.reduce((n, x) => n + (readMark(x.grade)?.score ?? 0), 0) : 0;
  const portalOutOf = marks.reduce((n, m) => n + (m.outOf || 0), 0) || undefined;
  if (portal.midterm && (portal.isMidterm || MIDTERM.test(want))) {
    const m = readMark(portal.midterm.grade);
    if (m?.score !== undefined) return { ...item, score: m.score, outOf: m.outOf, state: "graded", source: "portal" };
  }
  if (entry && portalOutOf) {
    if (marks.length && marks.every((m) => m.score !== undefined)) return { ...item, score: marks.reduce((n, m) => n + m.score!, bonus), outOf: portalOutOf, state: "graded", source: "portal" };
  }
  if (item.status === "missed") return { ...item, state: "missed" };
  // Not posted: a typed mark is a guess, with the portal's full marks ("/ 10") when it has none of its own.
  const outOf = item.outOf ?? portalOutOf;
  return { ...item, ...(outOf ? { outOf } : {}), state: "pending", ...(item.score !== undefined ? { source: "typed" as const } : {}) };
}
/** The item's "if": a what-if, else the person's guess (share of full marks); undefined when it has none. */
export function ifOf(i: Filled): number | undefined {
  if (i.whatIf !== undefined) return i.whatIf;
  if (i.state === "pending" && i.score !== undefined) return clamp(i.score / (i.outOf || 100));
  return undefined;
}
const clamp = (x: number) => Math.max(0, Math.min(1, x));
/** Open with no if: what the needs are solved over. */
const isFree = (i: Filled) => i.state === "pending" && ifOf(i) === undefined;

/** The share of full marks an item counts as, or null when it is left out (excused). `open`: what an open item counts as.
 *  `ifs`: what-ifs and guesses count (the ifs view); without it only what is posted does. */
function share(i: Filled, open: (i: Filled) => number, ifs: boolean): number | null {
  if (ifs) { const x = ifOf(i); if (x !== undefined) return x; }
  if (i.state === "excused") return null;
  if (i.state === "missed") return 0;
  if (i.state === "graded") return clamp(i.score! / (i.outOf || 100));
  return open(i);
}
/** A part's share of its weight: the best N of what counts, averaged. Null when nothing in it counts. */
function partShare(p: FilledPart, open: (i: Filled) => number, ifs = false) {
  const counted = p.items.map((i) => share(i, open, ifs)).filter((x): x is number => x !== null).sort((a, b) => b - a);
  if (!counted.length) return null;
  const n = Math.min(p.best ?? counted.length, counted.length);
  return counted.slice(0, n).reduce((a, b) => a + b, 0) / n;
}
/** The course total (0–100+) with open items counted as `open` says. A part with nothing that counts gives its weight
 *  to the others, in proportion; weights that don't add up to 100 are read as shares of what they add up to. */
export function totalWith(parts: FilledPart[], open: (i: Filled) => number, ifs = false) {
  let sum = 0, weight = 0;
  for (const p of parts) { const s = partShare(p, open, ifs); if (s === null) continue; sum += p.weight * s; weight += p.weight; }
  return weight ? (sum / weight) * 100 : 0;
}

/** Where a course is heading: posted marks, guesses and what-ifs as they are, and the rest like the work so far (its own
 *  part's average, else the whole course's). Never the highest possible. Undefined with nothing to go by. */
export function headingFor(r: PlanResult): { total: number; open: boolean } | undefined {
  const known = r.parts.map((p) => ({ p, share: partShare({ ...p, items: p.items.filter((i) => !isFree(i)) }, () => 0, true) })).filter((x): x is { p: PlanResult["parts"][number]; share: number } => x.share !== null && x.p.weight > 0);
  const weight = known.reduce((n, x) => n + x.p.weight, 0);
  if (!weight) return undefined;
  const all = known.reduce((n, x) => n + x.share * x.p.weight, 0) / weight, of = new Map<Filled, number>(known.flatMap((x) => x.p.items.map((i) => [i, x.share] as const)));
  return { total: totalWith(r.parts, (i) => of.get(i) ?? all, true), open: r.open.length > 0 };
}

export type Need = { letter: Letter; min: number; points: number; /** Share of full marks the open work needs (0–1); "secured" or "out of reach" instead. */ need: number | "secured" | "out of reach" };
export type PlanResult = {
  parts: (FilledPart & { /** The part's share so far, from marked items only (null: none yet). */ sofar: number | null })[];
  /** Weights add up to this (100 when set up right). */
  weightSum: number;
  /** Everything still open at full marks: only posted marks, never an if. */
  max: number;
  /** Everything still open at zero: what is already earned (posted marks only). */
  secured: number;
  /** When any item has an if (a guess or a what-if): the highest total and the floor with the ifs counted. */
  withIfs?: { max: number; min: number; guesses: number; whatIfs: number };
  /** Open items with no if that can still change the total: what the needs are solved over. */
  open: { part: string; item: string; outOf?: number }[];
  /** Open items with no if that can't count any more (their part's best N already have full marks). */
  ignored: { part: string; item: string; best: number }[];
  /** Per letter, from A+ down: the same share needed on every open item (ifs counted). */
  needs: Need[];
  /** Nothing open is left: the final total. */
  final?: number;
  /** Portal marks no item reads ("Quiz 4 (7 / 10)"): Clem links them (items[].portal) or adds them to the plan. */
  unlinked: string[];
};

/** A what-if was for a mark that wasn't out: once the portal posts it, the real mark is the one that counts. */
const real = (i: Filled): Filled => { if (i.state !== "graded" || i.whatIf === undefined) return i; const { whatIf: _w, ...rest } = i; return rest; };
/** Everything the planner shows for one course. `portal`: this course's coursework and midterm from the portal.
 *  `suppose`: working out a scenario, where a what-if stands in for a posted mark too. */
export function computePlan(plan: Pick<GradePlan, "parts">, portal: { work?: GucCoursework; midterm?: GucMidterm } = {}, suppose = false): PlanResult {
  const filled = plan.parts.map((p) => {
    const isMid = MIDTERM.test(p.name) && p.items.length === 1;
    return { ...p, items: p.items.map((i) => { const f = fillItem(i, { ...portal, isMidterm: isMid }); return suppose ? f : real(f); }) };
  });
  return resultOf(filled, unlinkedMarks(plan, portal));
}

/** What filled parts (marks already read in) work out to: computePlan's second half, also used by upToDate. */
function resultOf(filledParts: FilledPart[], unlinked: string[]): PlanResult {
  const parts = filledParts.map((p) => {
    const filled = p.items;
    // An open item can't count when its part counts only the best N and N of the others are already full marks (posted,
    // or an if): best 4 of 6 with five 2/2s leaves the sixth nothing to change, whatever it gets.
    const fixed = (i: Filled) => i.state !== "excused" && !isFree(i) ? share(i, () => 0, true) : null;
    const items = filled.map((i) => !isFree(i) ? i : { ...i, counts: !(p.weight === 0 || (p.best !== undefined && filled.filter((o) => o !== i && (fixed(o) ?? 0) >= 1 - 1e-9).length >= p.best)) });
    const marked = items.filter((i) => i.state === "graded" || i.state === "missed");
    return { ...p, items, sofar: marked.length ? partShare({ ...p, items: marked }, () => 0) : null };
  });
  // What is earned and the true ceiling count only what is posted; the ifs view and the needs count the ifs too (they
  // answer "if I get that, what then?").
  const max = totalWith(parts, () => 1), secured = totalWith(parts, () => 0);
  const all = parts.flatMap((p) => p.items.map((i) => ({ p, i })));
  const guesses = all.filter(({ i }) => i.whatIf === undefined && i.state === "pending" && i.score !== undefined).length, whatIfs = all.filter(({ i }) => i.whatIf !== undefined).length;
  const withIfs = guesses + whatIfs ? { max: totalWith(parts, () => 1, true), min: totalWith(parts, () => 0, true), guesses, whatIfs } : undefined;
  const open = all.filter(({ i }) => isFree(i) && i.counts !== false).map(({ p, i }) => ({ part: p.name, item: i.name, ...(i.outOf ? { outOf: i.outOf } : {}) }));
  const ignored = all.filter(({ i }) => isFree(i) && i.counts === false).map(({ p, i }) => ({ part: p.name, item: i.name, best: p.best ?? p.items.length }));
  const at = (x: number) => totalWith(parts, () => x, true);
  const needs: Need[] = GUC_SCALE.filter((s) => s.min > 0).map((s) => {
    if (secured >= s.min - 1e-9) return { letter: s.letter, min: s.min, points: s.points, need: "secured" };
    // Reached by the what-ifs alone: nothing more is needed on the rest.
    if (at(0) >= s.min - 1e-9) return { letter: s.letter, min: s.min, points: s.points, need: 0 };
    if (!open.length || at(1) < s.min - 1e-9) return { letter: s.letter, min: s.min, points: s.points, need: "out of reach" };
    // The total only grows as the open share does, so halving finds the least share that reaches the letter.
    let lo = 0, hi = 1;
    for (let k = 0; k < 50; k++) { const mid = (lo + hi) / 2; if (at(mid) >= s.min - 1e-9) hi = mid; else lo = mid; }
    // Rounded up, never down: 0.92981 is shown as 93%, so getting what is shown always reaches the letter.
    return { letter: s.letter, min: s.min, points: s.points, need: Math.min(1, Math.ceil(hi * 1000 - 1e-6) / 1000) };
  });
  const anyOpen = parts.some((p) => p.items.some((i) => i.state === "pending"));
  return { parts, weightSum: filledParts.reduce((n, p) => n + p.weight, 0), max, secured, ...(withIfs ? { withIfs } : {}), open, ignored, needs, unlinked, ...(anyOpen ? {} : { final: max }) };
}

/** A planner view as this version draws it, whoever worked it out. While Clem updates, the worker on the VPS still runs
 *  the old version (and the window's cache holds the old version's answers), whose results can lack fields this one
 *  reads (`ignored`, `withIfs`…). The marks it read in (each item's state, score and full marks) are all that's needed,
 *  so the numbers are worked out again here; a view too broken for that shows as not set up instead of crashing. */
export function upToDate(view: HubPlan): HubPlan {
  const r = view?.result as Partial<PlanResult> | null | undefined;
  if (!r) return { ...view, result: null };
  try {
    const parts = r.parts as FilledPart[] | undefined;
    if (!Array.isArray(parts) || !parts.length || parts.some((p) => !p || typeof p.weight !== "number" || !Array.isArray(p.items) || !p.items.length || p.items.some((i) => !i || typeof i.state !== "string"))) throw Error("unreadable");
    const clean: FilledPart[] = parts.map(({ sofar: _sofar, ...p }: FilledPart & { sofar?: unknown }) => ({ ...p, items: p.items.map(({ counts: _counts, ...i }) => real(i)) }));
    return { ...view, result: resultOf(clean, Array.isArray(r.unlinked) ? r.unlinked.filter((x) => typeof x === "string") : []) };
  } catch {
    try { return { ...view, result: view.plan ? computePlan(view.plan) : null }; } catch { return { ...view, result: null }; }
  }
}
/** A gucGradePlans answer as this version draws it: always a list, each view up to date (see upToDate). */
export function upToDatePlans(data: unknown): HubPlan[] {
  return Array.isArray(data) ? data.filter((v): v is HubPlan => !!v && typeof v === "object" && typeof (v as HubPlan).courseKey === "string").map(upToDate) : [];
}

/** The portal's marks for a course that no item of the plan reads. */
export function unlinkedMarks(plan: Pick<GradePlan, "parts"> | null, portal: { work?: GucCoursework; midterm?: GucMidterm }) {
  const wants = plan ? plan.parts.flatMap((p) => p.items.map((i) => i.portal || i.name)) : [];
  const out = (portal.work?.entries || []).filter((e) => !wants.some((w) => sameAssessment(e.name, w) || (e.elements.length === 1 && sameAssessment(e.elements[0].name, w))))
    .map((e) => `${e.name} (${e.elements.map((x) => `${x.name !== e.name ? x.name + " " : ""}${x.grade || "no mark"}`).join(", ")})`);
  if (portal.midterm?.grade && !(plan?.parts.some((p) => MIDTERM.test(p.name) || p.items.some((i) => MIDTERM.test(i.portal || i.name))))) out.push(`Midterm (${portal.midterm.grade})`);
  return out;
}

/** One course's portal marks: its coursework and midterm, matched by course code. */
export function portalFor(code: string, term: { coursework?: GucCoursework[]; midterms?: GucMidterm[] }) {
  const c = normCode(code) || code;
  const same = (x: string) => (normCode(x) || x).replace(/\s+/g, "") === c.replace(/\s+/g, "");
  return { work: term.coursework?.find((w) => same(w.code)), midterm: term.midterms?.find((m) => same(m.code)) };
}

export const pct = (n: number) => (Math.round(n * 10) / 10).toFixed(1).replace(/\.0$/, "");
/** A needed mark in an item's own units, rounded up to the tenth so it is never shown below what is needed. */
export const needMark = (share: number, outOf: number) => (Math.ceil(share * outOf * 10 - 1e-6) / 10).toFixed(1).replace(/\.0$/, "");
/** "Needs 78% on what's open (Final exam 62.4 / 80)". */
export function needText(n: Need, open: PlanResult["open"]) {
  if (n.need === "secured") return "secured";
  if (n.need === "out of reach") return "out of reach";
  const x = n.need;
  if (x === 0) return "reached by the ifs alone";
  return `needs ${pct(x * 100)}% on ${open.length === 1 ? open[0].item : "each open item"}${open.length === 1 && open[0].outOf ? ` (${needMark(x, open[0].outOf)} / ${open[0].outOf})` : ""}`;
}

/** The plan as the AI reads it (guc.planner). */
export function planText(plan: GradePlan, r: PlanResult, link: string) {
  const item = (i: Filled) => `${i.name}${i.state === "graded" ? ` ${pct(i.score!)}/${i.outOf ?? 100} (portal)` : i.state === "pending" ? (i.score !== undefined ? ` guess ${pct(i.score)}/${i.outOf ?? 100} (their estimate, not posted)` : i.counts === false ? " open, can't count (best-of already full)" : " open") : " " + i.state}${i.whatIf !== undefined ? ` · what-if ${pct(i.whatIf * 100)}%` : ""}`;
  // Each part's average so far (its best N of what is marked) and the points of the total it has earned: the AI quotes
  // these, never its own average ("best 2 of 3" with 9/10, 11/15 and a missed quiz is 81.7%, not 56.7%).
  const scale = r.weightSum > 0 ? 100 / r.weightSum : 1;
  const sofar = (p: (typeof r.parts)[number]) => p.sofar === null ? "" : `, ${pct(p.sofar * 100)}% so far${p.best ? ` (best ${Math.min(p.best, p.items.filter((i) => i.state === "graded" || i.state === "missed").length)} of what is marked)` : ""}${p.items.some((i) => i.state === "pending" && i.counts !== false) ? "" : ` = ${pct(p.sofar * p.weight * scale)} of its ${pct(p.weight * scale)} points, final`}`;
  const lines = r.parts.map((p) => `- ${p.name} ${pct(p.weight)}%${p.best ? ` (best ${p.best} of ${p.items.length})` : ""}${sofar(p)}: ${p.items.map(item).join("; ")}`);
  const reach = r.needs.filter((n) => n.need !== "out of reach").slice(0, 6).map((n) => `${n.letter} (${n.min}+): ${needText(n, r.open)}`);
  return [
    `${plan.code} ${plan.name} — grade plan ${link}${plan.note ? ` · said: "${plan.note}"` : ""}`,
    ...lines,
    r.weightSum !== 100 ? `Weights add up to ${pct(r.weightSum)}%, not 100: totals are read as shares of that. Ask the person which part is off.` : "",
    r.final !== undefined ? `Final total: ${pct(r.final)} → ${letterOf(r.final).letter}.` : `Highest possible: ${pct(r.max)} (${letterOf(r.max).letter}). Secured: ${pct(r.secured)} (posted marks only).`,
    r.withIfs ? `With the ifs (${r.withIfs.guesses} guess${r.withIfs.guesses === 1 ? "" : "es"}, ${r.withIfs.whatIfs} what-if${r.withIfs.whatIfs === 1 ? "" : "s"}): highest ${pct(r.withIfs.max)} (${letterOf(r.withIfs.max).letter}), at least ${pct(r.withIfs.min)}.` : "",
    r.ignored.length ? `Can't count whatever they get (best-of already full marks): ${r.ignored.map((o) => o.item).join(", ")}. Never say they need anything on these.` : "",
    r.unlinked.length ? `On the portal but in no item (link each with "portal" on an item, or add it to the plan, then tell the person): ${r.unlinked.join("; ")}.` : "",
    r.open.length ? `Open, without an if: ${r.open.map((o) => `${o.part} › ${o.item}`).join(", ")}.` : "",
    reach.length ? "Per letter (the same share on every open item without an if, ifs counted):\n" + reach.map((x) => "  " + x).join("\n") : "No letter above F is reachable any more.",
  ].filter(Boolean).join("\n");
}

const slug = (s: string, used: Set<string>) => { const base = s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "x"; let id = base, n = 2; while (used.has(id)) id = `${base}-${n++}`; used.add(id); return id; };
/** The AI's (or a person's) description of a course's grading as a plan: ids made, items named when only a count is given
 *  ("count": 3 → Quiz 1–3), marks kept from the plan it replaces when the same item is still there. */
export const planInput = z.object({
  parts: z.array(z.object({
    name, weight: z.number().min(0).max(100), best: z.number().int().min(1).max(50).optional(), count: z.number().int().min(1).max(50).optional(),
    items: z.array(z.object({ name, score: mark.optional(), outOf: z.number().positive().max(1000).optional(), status: z.enum(ITEM_STATUS).optional(), whatIf: z.number().min(0).max(1).optional(), portal: z.string().trim().max(80).optional() })).max(50).optional(),
  })).min(1).max(20),
  note: z.string().trim().max(500).optional(),
});
export type PlanInput = z.infer<typeof planInput>;
const singular = (s: string) => s.replace(/(ies)$/i, "y").replace(/(zzes)$/i, "z").replace(/(s)$/i, "");
export function buildPlan(input: PlanInput, course: { courseKey: string; code: string; name: string }, was: GradePlan | null, by: GradePlan["by"], now = new Date().toISOString()): GradePlan {
  const partIds = new Set<string>();
  const parts = input.parts.map((p) => {
    const old = was?.parts.find((x) => sameAssessment(x.name, p.name));
    // "best 2" with no count still means separate items (Quiz 1, Quiz 2), never two items named "Quizzes".
    const n = p.count ?? p.best ?? 1;
    const listed = p.items?.length ? p.items : Array.from({ length: n }, (_, k) => ({ name: n > 1 ? `${singular(p.name)} ${k + 1}` : p.name }));
    const itemIds = new Set<string>();
    const items = listed.map((i) => {
      const prev = old?.items.find((x) => sameAssessment(x.name, i.name)) || was?.parts.flatMap((x) => x.items).find((x) => sameAssessment(x.name, i.name));
      const keep = prev ? { ...(prev.score !== undefined ? { score: prev.score } : {}), ...(prev.outOf ? { outOf: prev.outOf } : {}), ...(prev.status ? { status: prev.status } : {}), ...(prev.whatIf !== undefined ? { whatIf: prev.whatIf } : {}), ...(prev.portal ? { portal: prev.portal } : {}) } : {};
      const set = Object.fromEntries(Object.entries(i).filter(([k, v]) => k !== "name" && v !== undefined));
      // A mark sent now replaces an earlier "missed" or "excused", and a what-if it no longer needs.
      if ("score" in set && !("status" in set)) { delete (keep as Record<string, unknown>).status; delete (keep as Record<string, unknown>).whatIf; }
      return { id: slug(i.name, itemIds), name: i.name, ...keep, ...set } as PlanItem;
    });
    const best = p.best && p.best < items.length ? p.best : undefined;
    return { id: slug(p.name, partIds), name: p.name, weight: p.weight, ...(best ? { best } : {}), items };
  });
  return gradePlan.parse({ courseKey: course.courseKey, code: course.code, name: course.name, parts, ...(input.note ? { note: input.note } : was?.note ? { note: was.note } : {}), updatedAt: now, by });
}

/** One item changed (its mark, status or what-if): the planner's own edits and the AI's guc.planner "set". `null` clears. */
export type ItemChange = { score?: number | null; outOf?: number | null; status?: ItemStatus | null; whatIf?: number | null };
export function changeItem(plan: GradePlan, part: string, item: string, change: ItemChange, by: GradePlan["by"], now = new Date().toISOString()): GradePlan | { error: string } {
  const p = plan.parts.find((x) => x.id === part || sameAssessment(x.name, part));
  const i = p?.items.find((x) => x.id === item || sameAssessment(x.name, item)) || (!p ? plan.parts.flatMap((x) => x.items).find((x) => x.id === item || sameAssessment(x.name, item)) : undefined);
  if (!i) return { error: `No "${item}" in ${plan.code}'s plan. Items: ${plan.parts.flatMap((x) => x.items.map((y) => y.name)).join(", ")}.` };
  const next: PlanItem = { ...i };
  for (const k of ["score", "outOf", "status", "whatIf"] as const) {
    if (!(k in change)) continue;
    const v = change[k];
    if (v === null || v === undefined) delete next[k]; else (next as any)[k] = v;
  }
  if (next.status === "graded" && next.score === undefined) delete next.status;
  const parsed = planItem.safeParse(next);
  if (!parsed.success) return { error: `That isn't a valid mark: ${parsed.error.issues[0].path.join(".")} ${parsed.error.issues[0].message.toLowerCase()}.` };
  return { ...plan, by, updatedAt: now, parts: plan.parts.map((x) => ({ ...x, items: x.items.map((y) => (y === i ? parsed.data : y)) })) };
}

/** The planner's view of one course: the plan (if any) and what it works out to. */
export type HubPlan = { courseKey: string; code: string; name: string; plan: GradePlan | null; result: PlanResult | null };
