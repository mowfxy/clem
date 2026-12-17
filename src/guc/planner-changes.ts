// What a turn in the Grade planner's box changed, one note per part (src/guc/GradePlanner.tsx Ask), and the what-ifs
// the reset pop-up lists, also one row per part. Each note or row can be taken back on its own: a note restores its
// items as they were before the turn, a row clears its what-ifs. The text is only the items and their new marks; the
// grades they lead to are already on the planner above.
import { pct, sameAssessment, type Filled, type GradePlan, type HubPlan, type ItemChange, type PlanItem } from "../../core/guc/grade-plan.ts";

/** The stored fields a turn can change on one item. */
export type ItemState = Pick<PlanItem, "score" | "outOf" | "status" | "whatIf">;
export type ChangedItem = { id: string; name: string; mark: string; was: ItemState; now: ItemState };
/** One part's changes (or what-ifs): its name, its items with their marks as the table shows them. */
export type PartNote = { part: string; name: string; items: ChangedItem[] };

export const stateOf = (i: PlanItem): ItemState => ({ score: i.score, outOf: i.outOf, status: i.status, whatIf: i.whatIf });
const same = (a: ItemState, b: ItemState) => a.score === b.score && a.status === b.status && a.whatIf === b.whatIf && (a.score === undefined || a.outOf === b.outOf);

/** An item's mark as its row shows it, in lower case where it is a word ("missed", "open"). */
export function markOf(i: Filled) {
  const of = (share: number) => i.outOf ? `${pct(share * i.outOf)} / ${i.outOf}` : `${pct(share * 100)}%`;
  if (i.whatIf !== undefined) return `if ${of(i.whatIf)}`;
  if (i.state === "graded") return `${pct(i.score!)} / ${i.outOf ?? 100}`;
  if (i.state === "missed") return "missed";
  if (i.state === "excused") return "excused";
  if (i.score !== undefined) return `if ${pct(i.score)} / ${i.outOf ?? 100}`;
  return i.counts === false ? "won't count" : "open";
}

/** Items changed between the plan before a turn and after it, by part, in the plan's order. A plan set up or rebuilt in
 *  the turn (no plan before, or parts renamed) gives notes only for the items both share. */
export function turnChanges(before: GradePlan | null | undefined, after: HubPlan | undefined): PartNote[] {
  if (!before || !after?.plan || !after.result) return [];
  const was = new Map(before.parts.flatMap((p) => p.items.map((i) => [`${p.id}/${i.id}`, stateOf(i)] as const)));
  return after.plan.parts.flatMap((p) => {
    const filled = after.result!.parts.find((x) => x.id === p.id);
    const items = p.items.flatMap((i) => {
      const old = was.get(`${p.id}/${i.id}`), now = stateOf(i), f = filled?.items.find((x) => x.id === i.id);
      // A mark the portal has posted stays as it is, whatever was set on it.
      return old && f && f.state !== "graded" && !same(old, now) ? [{ id: i.id, name: i.name, mark: markOf(f), was: old, now }] : [];
    });
    return items.length ? [{ part: p.id, name: p.name, items }] : [];
  });
}

/** Every what-if in the course, by part: what the reset pop-up lists. */
export function whatIfNotes(view: HubPlan): PartNote[] {
  if (!view.plan || !view.result) return [];
  return view.result.parts.flatMap((p) => {
    const items = p.items.filter((i) => i.whatIf !== undefined).map((i) => ({ id: i.id, name: i.name, mark: markOf(i), was: stateOf(i), now: stateOf(i) }));
    return items.length ? [{ part: p.id, name: p.name, items }] : [];
  });
}

/** A note's items in a line: items with the same mark share it ("Lab 8, Lab 9 if 15 / 15 · Quiz 2 missed"); `names` is
 *  empty for a part that is one assessment. */
export function noteLine(n: PartNote) {
  const byMark = new Map<string, string[]>();
  // A part that is one assessment ("Final exam") is named once.
  for (const i of n.items) byMark.set(i.mark, [...(byMark.get(i.mark) || []), ...(sameAssessment(i.name, n.name) ? [] : [i.name])]);
  return [...byMark].map(([mark, names]) => ({ names: names.join(", "), mark }));
}

/** The edits that take a note's items back to how they were before the turn. */
export const undoEdits = (n: PartNote) => n.items.map((i) => ({ part: n.part, item: i.id, change: { score: i.was.score ?? null, outOf: i.was.outOf ?? null, status: i.was.status ?? null, whatIf: i.was.whatIf ?? null } satisfies ItemChange }));
/** The edits that clear a part's what-ifs, leaving guesses and statuses as they are. */
export const clearEdits = (n: PartNote) => n.items.map((i) => ({ part: n.part, item: i.id, change: { whatIf: null } satisfies ItemChange }));

/** Notes still true of the plan now: a note whose items were changed again since (reset, another turn) goes. */
export function stillTrue(notes: PartNote[], plan: GradePlan | null | undefined) {
  if (!plan) return [];
  const now = new Map(plan.parts.flatMap((p) => p.items.map((i) => [`${p.id}/${i.id}`, stateOf(i)] as const)));
  return notes.filter((n) => n.items.every((i) => { const s = now.get(`${n.part}/${i.id}`); return s && same(s, i.now); }));
}
