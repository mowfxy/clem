import type { Automation } from "../core/types.ts";
import { nextAutomation } from "../core/automation-schedule.ts";

/** Scheduled tasks as the window runs them, with the rules the VPS keeps (desktop/engine/vps/agent.ts routines): a run
 *  counts once its answer is posted. One that failed is tried again after TASK_AGAIN, one cut off (Clem closed) after
 *  TASK_LEASE. Kept on this PC, apart from the workspace, so closing Clem doesn't forget a run. */
export type TaskRun = { run: number; tries: number; next: number };
export type TaskRuns = Record<string, TaskRun>;
export const TASK_AGAIN = [5, 15, 30].map((m) => m * 60_000), TASK_LEASE = 15 * 60_000;

/** The next task to run now, if any, claimed so that nothing else starts it. */
export function claimTask(automations: Automation[], runs: TaskRuns, now = Date.now()) {
  for (const task of automations) {
    if (!task.enabled || !task.nextRun || task.nextRun > now) continue;
    const was = runs[task.id]?.run === task.nextRun ? runs[task.id] : undefined;
    if (was && was.next > now) continue;
    const run: TaskRun = { run: task.nextRun, tries: (was?.tries ?? 0) + 1, next: now + TASK_LEASE };
    return { task, run, runs: { ...runs, [task.id]: run } };
  }
  return null;
}
/** A long answer keeps its claim. */
export const holdTask = (runs: TaskRuns, id: string, now = Date.now()): TaskRuns => runs[id] ? { ...runs, [id]: { ...runs[id], next: now + TASK_LEASE } } : runs;
export const dropTask = (runs: TaskRuns, id: string): TaskRuns => { const { [id]: _, ...rest } = runs; return rest; };

type Tasks = { automations: Automation[] };
/** Moves a task on to its next time; a time the person changed meanwhile stays theirs. */
export const taskDone = <S extends Tasks>(s: S, id: string, run: TaskRun, error?: string, now = Date.now()): S => ({ ...s, automations: s.automations.map((a) => a.id === id
  ? { ...a, ...(a.nextRun === run.run ? { nextRun: nextAutomation(a.schedule, a.nextRun, now) } : {}), lastRun: now, lastError: error } : a) });
/** After a failure: tried again later with the error shown, or, when it was the last try, moved on. */
export function taskFailed<S extends Tasks>(s: S, runs: TaskRuns, id: string, run: TaskRun, error: string, now = Date.now()): { state: S; runs: TaskRuns } {
  const again = TASK_AGAIN[run.tries - 1];
  return again
    ? { state: { ...s, automations: s.automations.map((a) => a.id === id ? { ...a, lastError: error } : a) }, runs: { ...runs, [id]: { ...run, next: now + again } } }
    : { state: taskDone(s, id, run, error, now), runs: dropTask(runs, id) };
}
/** Writes a failure down. The workspace is changed as it is once the runs were read, never put back as it was before:
 *  what the person did meanwhile stays. */
export async function recordFailure<S extends Tasks>(o: { read: () => Promise<TaskRuns>; write: (runs: TaskRuns) => Promise<unknown>; patch: (change: (s: S) => S) => void }, id: string, run: TaskRun, error: string, now = Date.now()) {
  const kept = await o.read();
  let left = kept;
  o.patch((s) => { const failed = taskFailed(s, kept, id, run, error, now); left = failed.runs; return failed.state; });
  await o.write(left);
}
