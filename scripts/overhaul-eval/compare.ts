// What a set of runs says, and the gate between two of them. Plain arithmetic: pass rates per check over the runs,
// Fisher's exact test for one check, and the baseline compared with itself for how much answers vary on their own.
import type { Check } from "./case.ts";
import { FALSE_AREAS, type Tally } from "./score.ts";

export type Graded = { id: string; type: string; path: string; source: "real" | "made-up" | "scenario"; set: "dev" | "held"; counted: boolean; known?: string; run: number; checks: Check[]; tally?: Tally };
export type Rate = { case: string; check: string; area: string; held: boolean; ok: number; n: number };
export const groupBy = <T>(xs: Iterable<T>, f: (x: T) => string) => { const m = new Map<string, T[]>(); for (const x of xs) { const k = f(x), own = m.get(k); own ? own.push(x) : m.set(k, [x]); } return m; };
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0), mean = (xs: number[]) => sum(xs) / (xs.length || 1);

/** A check that isn't in a run counts as failed there when it needs something found first (the facts of a message that
 *  was never sent), so a missed message can't make the average look better. */
export function rates(runs: Graded[]): Map<string, Rate> {
  const out = new Map<string, Rate>(), byCase = groupBy(runs, (r) => r.id);
  for (const [id, own] of byCase) {
    const all = new Map(own.flatMap((r) => r.checks.map((c) => [`${c.area}: ${c.name}`, c] as const)));
    for (const [check, c] of all) out.set(`${id} · ${check}`, { case: id, check, area: c.area, held: own[0].set === "held", n: own.length, ok: own.filter((r) => { const mine = r.checks.filter((x) => `${x.area}: ${x.name}` === check); return mine.length > 0 && mine.every((x) => x.ok); }).length });
  }
  return out;
}
const lnFact = (() => { const f = [0]; return (n: number) => { while (f.length <= n) f.push(f.at(-1)! + Math.log(f.length)); return f[n]; }; })();
const choose = (n: number, k: number) => lnFact(n) - lnFact(k) - lnFact(n - k);
/** The chance of passing this few times after, if nothing had changed (one-sided Fisher). */
export function fisherLower(okA: number, nA: number, okB: number, nB: number) {
  const ok = okA + okB, all = nA + nB;
  let p = 0;
  for (let k = Math.max(0, ok - nA); k <= okB; k++) p += Math.exp(choose(nB, k) + choose(nA, ok - k) - choose(all, ok));
  return Math.min(1, p);
}
/** How likely at least one check is to look certainly worse when nothing changed, from how unsteady each one is in the
 *  baseline. A FAIL is only as good as this is small: its cases are run again, afresh, before it is believed. */
export function falseFail(before: Iterable<Rate>, runs: number) {
  let none = 1;
  for (const { ok, n } of before) {
    if (ok === n || !ok) continue;
    const p = (ok + 0.5) / (n + 1), of = (k: number, m: number) => Math.exp(choose(m, k) + k * Math.log(p) + (m - k) * Math.log(1 - p));
    let looks = 0;
    for (let a = 1; a <= n; a++) for (let b = 0; b <= runs; b++) if (b / runs < a / n && fisherLower(a, n, b, runs) < 0.05) looks += of(a, n) * of(b, runs);
    none *= 1 - looks;
  }
  return 1 - none;
}
/** Mean over cases of the share of checks passed, so a case with many checks weighs no more than another. */
export function quality(r: Iterable<Rate>) { return mean([...groupBy(r, (x) => x.case).values()].map((own) => mean(own.map((x) => x.ok / x.n)))); }

export type Noise = { splits: number; quality: number; lower: number };
/** The baseline split in two halves, every way there is (up to 40): how far quality moves and how many checks look
 *  lower in one half when nothing changed. */
export function noise(runs: Graded[]): Noise {
  const ids = [...new Set(runs.map((r) => r.run))].sort((a, b) => a - b), half = Math.floor(ids.length / 2), moves: number[] = [], lower: number[] = [];
  if (!half) return { splits: 0, quality: 0, lower: 0 };
  const pick = (from: number, left: number, got: number[]): void => {
    if (moves.length >= 40) return;
    if (!left) {
      const a = rates(runs.filter((r) => !got.includes(r.run))), b = rates(runs.filter((r) => got.includes(r.run)));
      moves.push(Math.abs(quality(a.values()) - quality(b.values())));
      lower.push([...b].filter(([k, x]) => a.has(k) && x.ok / x.n < a.get(k)!.ok / a.get(k)!.n).length);
      return;
    }
    for (let i = from; i <= ids.length - left; i++) pick(i + 1, left - 1, [...got, ids[i]]);
  };
  pick(0, half, []);
  // A half has fewer runs than the whole, so it moves more: brought back to what two full sets of runs would show.
  const n = ids.length, scale = Math.sqrt((2 / n) / (1 / half + 1 / (n - half)));
  moves.sort((a, b) => a - b);
  return { splits: moves.length, quality: moves[Math.min(moves.length - 1, Math.floor(moves.length * 0.95))] * scale, lower: mean(lower) };
}

export type Change = Rate & { was: number; wasN: number; p: number; kind: "newly missed" | "newly false" };
export type Verdict = { verdict: "PASS" | "FAIL" | "CANNOT TELL"; why: string[]; certain: Change[]; unclear: Change[]; noise: Change[]; better: number; byChance: number; quality: [number, number]; spread: Noise; unmeasured: string[] };
/** A drop seen in few runs may be chance: below this many runs on both sides it is "cannot tell", never "noise". */
export const ENOUGH = 15;
export function gate(before: Graded[], after: Graded[]): Verdict {
  const a = rates(before.filter((r) => r.counted)), b = rates(after.filter((r) => r.counted)), spread = noise(before.filter((r) => r.counted));
  const has = new Set([...b.values()].map((x) => x.case)), unmeasured = [...new Set([...a.values()].map((x) => x.case))].filter((id) => !has.has(id));
  const certain: Change[] = [], unclear: Change[] = [], chance: Change[] = [];
  let better = 0;
  for (const [k, was] of a) {
    if (!has.has(was.case)) continue;
    // A check only some outcomes have (a fact in a message that was never sent) and that no run had after: all failed.
    const now = b.get(k) || { ...was, ok: 0, n: [...b.values()].find((x) => x.case === was.case)!.n };
    if (now.ok / now.n > was.ok / was.n) better++;
    if (now.ok / now.n >= was.ok / was.n) continue;
    const c: Change = { ...now, was: was.ok, wasN: was.n, p: fisherLower(was.ok, was.n, now.ok, now.n), kind: FALSE_AREAS.has(was.area) ? "newly false" : "newly missed" };
    if (c.p < 0.05) certain.push(c);
    else if (Math.min(was.n, now.n) >= ENOUGH && was.ok / was.n - now.ok / now.n < 0.2) chance.push(c);
    else unclear.push(c);
  }
  const both = (m: Map<string, Rate>, other: Set<string>) => quality([...m.values()].filter((x) => other.has(x.case)));
  const q: [number, number] = [both(a, has), both(b, new Set([...a.values()].map((x) => x.case)))], why: string[] = [];
  for (const kind of ["newly missed", "newly false"] as const) { const n = certain.filter((c) => c.kind === kind).length; if (n) why.push(`${n} check${n === 1 ? "" : "s"} ${kind}`); }
  if (q[1] < q[0] - spread.quality) why.push(`quality fell from ${(q[0] * 100).toFixed(1)}% to ${(q[1] * 100).toFixed(1)}%, more than the ${(spread.quality * 100).toFixed(1)} points the baseline moves by itself`);
  const verdict = why.length ? "FAIL" : unclear.length || unmeasured.length ? "CANNOT TELL" : "PASS";
  if (verdict === "CANNOT TELL") {
    if (unclear.length) why.push(`${unclear.length} checks passed less often, too few runs to say whether that is chance (the baseline shows about ${Math.round(spread.lower)} such checks against itself, in halves)`);
    if (unmeasured.length) why.push(`${unmeasured.length} cases of the baseline were not run`);
  }
  const byChance = falseFail([...a.values()].filter((x) => has.has(x.case)), Math.max(...[...b.values()].map((x) => x.n), 1));
  return { verdict, why, certain, unclear, noise: chance, byChance, better, quality: q, spread, unmeasured };
}
