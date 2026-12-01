/**
 * Bounded retries for figures in a file Clem makes (PDF, Word, PowerPoint). A figure that fails sends the file back to the
 * model with Kinetra's error, which usually fixes it in one step. But a figure the model cannot get right used to hold the
 * whole file back on every attempt, and an answer could end with no file at all. Now, once a file (by its title) has gone
 * back `attempts − 1` times for its figures alone, the next attempt makes it without them, and the result says which.
 */
export const FIGURE_ATTEMPTS = 3;

export function figureRetries(attempts = FIGURE_ATTEMPTS, kind = "document") {
  const failures = new Map<string, number>();
  return {
    /**
     * After the figures were drawn: `faults` that failed, `others` the number of other problems, `canLeaveOut` whether
     * the caller can tell the model about figures left out. Returns "made" to go ahead (nothing failed, or the figures
     * are given up on), or the sentence to end the error with.
     */
    settle(title: unknown, faults: number, others: number, canLeaveOut: boolean): { leaveOut: boolean; note: string } {
      const key = String(title ?? "").trim().toLowerCase();
      if (!faults) { failures.delete(key); return { leaveOut: false, note: "" }; }
      const tries = (failures.get(key) ?? 0) + 1;
      failures.delete(key);
      if (!others && canLeaveOut && tries >= attempts) return { leaveOut: true, note: "" };
      failures.set(key, tries);
      if (failures.size > 200) failures.delete(failures.keys().next().value!);
      const left = attempts - tries;
      return { leaveOut: false, note: canLeaveOut && left > 0 ? ` (if the figures still fail after ${left} more attempt${left === 1 ? "" : "s"}, the ${kind} is made without them)` : "" };
    },
  };
}

type SlideLike = { layout: string; title?: string; caption?: string; text?: string; notes?: string; bullets?: (string | { text: string; sub?: string[] })[] };
/** A figure slide whose drawing could not be made, as a plain slide with its title and words, so the deck still exists. */
export function withoutFigure<S extends SlideLike>(slide: S): S {
  const words = [...(slide.bullets || []), ...(slide.text ? [slide.text] : []), ...(slide.caption ? [slide.caption] : [])];
  return { layout: "bullets", title: slide.title || slide.caption || "Figure", bullets: words.length ? words : ["(figure not available)"], ...(slide.notes ? { notes: slide.notes } : {}) } as unknown as S;
}
