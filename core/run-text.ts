import { whole } from "./text-cut.ts";

/** New text for a paragraph laid into its existing runs: only the runs the change touches get new words, so a bold word,
 *  a link or a colour elsewhere in the paragraph stays as it is. */
export function spreadText(runs: string[], next: string): string[] {
  const before = runs.join("");
  if (!runs.length || before === next) return [...runs];
  let head = 0;
  while (head < before.length && head < next.length && before[head] === next[head]) head++;
  head = whole(before, head);
  let tail = 0;
  while (tail < before.length - head && tail < next.length - head && before[before.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
  if (tail) { const at = before.charCodeAt(before.length - tail); if (at >= 0xdc00 && at <= 0xdfff) tail--; }
  const from = head, to = before.length - tail, put = next.slice(head, next.length - tail);
  const out: string[] = [];
  let at = 0, placed = false;
  // The new words go in the run the change starts in; one right at a run's end (added after its last word) stays with it.
  for (const run of runs) {
    const start = at, end = (at += run.length);
    const keepHead = run.slice(0, Math.max(0, from - start)), keepTail = run.slice(Math.min(run.length, Math.max(0, to - start)));
    if (!placed && (from < end || (from === end && (to === from || end === before.length)))) { out.push(keepHead + put + keepTail); placed = true; }
    else out.push(start >= to ? run : end <= from ? run : keepHead + keepTail);
  }
  return out;
}
