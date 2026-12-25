import { SessionLost, Transient } from "./kinetra-turn.ts";

/** How long each new try waits after a service failed for a moment. */
export const RETRY_WAITS = [5_000, 15_000, 40_000];

/** Waits, and ends early (true) once `cancelled`: a Stop pressed while waiting ends the answer then, not up to 40 seconds later. */
export async function pause(ms: number, cancelled: () => boolean, every = 200) {
  for (const end = Date.now() + ms; ;) {
    if (cancelled()) return true;
    const left = end - Date.now();
    if (left <= 0) return false;
    await new Promise((done) => setTimeout(done, Math.min(every, left)));
  }
}

/**
 * Runs a step, and when its service fails for a moment after the step already changed something (`acted` counts the changes), says the
 * session is lost instead of trying the same request again: the answer then goes on in a new session that is sent
 * everything done so far, so nothing is done twice (AI switch `resume-after-action`).
 */
export async function resumable<T>(once: () => Promise<T>, acted: () => number): Promise<T> {
  const before = acted();
  try { return await once(); } catch (error) {
    if (error instanceof Transient && acted() > before) throw new SessionLost(error.message);
    throw error;
  }
}

/**
 * One step of an answer. A service that failed for a moment before the step wrote anything (overloaded, a dropped
 * connection: `Transient`) is tried again after a short wait, as Claude Code itself retries, instead of ending the task.
 * `again` runs before each new try.
 */
export async function steadily<T>(once: () => Promise<T>, o: { cancelled: () => boolean; waiting: (error: Transient) => void; again: () => void; waits?: number[] }): Promise<T> {
  const waits = o.waits ?? RETRY_WAITS;
  for (let attempt = 0; ; attempt++) {
    try { return await once(); } catch (error) {
      if (!(error instanceof Transient) || o.cancelled() || attempt >= waits.length) throw error;
      o.waiting(error);
      if (await pause(waits[attempt], o.cancelled)) throw error;
      o.again();
    }
  }
}
