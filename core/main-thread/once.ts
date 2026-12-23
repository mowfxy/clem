// Each thing the main thread does is done once (docs/MAIN-THREAD.md "Exactly once"). Within one turn the AI may ask for
// the same action twice: in one reply, in a later step after forgetting it already did, or because a Telegram turn that
// failed part-way is tried again from the start. A reminder set twice rang twice, an undo asked twice undid two changes,
// and a file asked twice was sent twice. Pure: the loops (desktop/telegram-thread.ts, desktop/main.ts) wrap their tool
// runner in `onceEach`.

/** Actions that only read: asking again in the same turn gives the answer already given, until something changes. */
export const READ_ACTIONS = new Set([
  "clem.calendar", "clem.reminders", "clem.routines", "clem.watches", "clem.mutes", "clem.threads",
  "guc.schedule", "guc.announcements", "guc.materials", "guc.read", "guc.grades", "guc.grading", "guc.planner", "guc.attendance",
  "guc.deadlines", "guc.search", "guc.mail", "guc.help", "guc.corrections", "guc.evaluate",
  "vps.waiting", "vps.service_status", "vps.read_file", "ws.subjects", "ws.files",
]);
export const isReadAction = (action: unknown) => READ_ACTIONS.has(String(action || ""));
/** Fields that make a read action change something: guc.planner with "set", "item" (a mark, missed, a what-if),
 *  "remove" or "clearWhatIfs" saves to the planner ("suppose" alone only works it out). */
const WRITE_FIELDS: Record<string, string[]> = { "guc.planner": ["set", "item", "remove", "clearWhatIfs"], "guc.evaluate": ["rating", "say", "items", "all", "always"] };
/** Whether a request only reads: its action is a read and it carries none of the fields that make that action write. */
export function isReadRequest(request: unknown) {
  const r = (request && typeof request === "object" ? request : {}) as Record<string, unknown>;
  const action = String(r.action || "");
  return isReadAction(action) && !writes(r);
}
const writes = (r: Record<string, unknown>) => (WRITE_FIELDS[String(r.action || "")] || []).some((k) => r[k] !== undefined && r[k] !== null && r[k] !== false);
/** A change that puts something into a given state (a planner what-if, a mark, a whole plan) rather than adding one more
 *  (a reminder, an undo): asked again right away it is the same, but after another change it must run again ("what if
 *  10/10", "clear it", "what if 10/10" leaves the what-if there). */
export const isSetRequest = (request: unknown) => !!request && typeof request === "object" && writes(request as Record<string, unknown>);

/** Text as it is compared for "the same": case, spacing and punctuation at the edges don't make it different. */
export function sameText(text: unknown) {
  return String(text ?? "").normalize("NFKC").toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim().replace(/^[\s"'“”.,!?;:]+|[\s"'“”.,!?;:]+$/g, "");
}

/** A request as a stable key: keys sorted, strings compared as `sameText`. */
export function requestKey(request: unknown): string {
  const norm = (v: unknown): unknown => {
    if (typeof v === "string") return sameText(v);
    if (Array.isArray(v)) return v.map(norm);
    if (v && typeof v === "object") return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, norm((v as Record<string, unknown>)[k])]));
    return v;
  };
  return JSON.stringify(norm(request));
}

/** What a request that already ran in this turn answers: its first result, said to be that. */
export function alreadyDone(result: unknown) {
  return { already: "This exact request already ran in this turn, so it was not run again: use its result. If the person wants it done again on purpose (undo two changes, two reminders), ask for the next one by what makes it different (its id, words or time).", result };
}

const failed = (r: unknown) => !!r && typeof r === "object" && "error" in (r as object) && !!(r as { error?: unknown }).error;

/**
 * A tool runner that does each request once per turn. A change (anything not in READ_ACTIONS) asked again gets its first
 * result back, marked `alreadyDone`, without running. A read asked again gets the same answer until a change runs, which
 * makes every read run fresh again (and every change that sets a state, `isSetRequest`, runnable again). A request that failed (threw, or answered `{error}`) is forgotten, so trying it again
 * really tries. Identical requests sent side by side share one run. Keep one per turn, across its retries. `changed()`
 * says something outside it changed (a file made by another tool), so the next read runs fresh.
 */
export function onceEach<R>(run: (request: Record<string, any>) => Promise<R>, o: { reads?: (request: Record<string, any>) => boolean; sets?: (request: Record<string, any>) => boolean } = {}) {
  const reads = o.reads ?? isReadRequest, sets = o.sets ?? isSetRequest;
  const done = new Map<string, { read: boolean; set?: boolean; result: Promise<R> }>();
  const forgetReads = () => { for (const [k, v] of done) if (v.read || v.set) done.delete(k); };
  const once = async (request: Record<string, any>): Promise<R | ReturnType<typeof alreadyDone>> => {
    const key = requestKey(request), read = reads(request);
    const was = done.get(key);
    if (was) {
      const r = await was.result.catch(() => undefined);
      if (r !== undefined && !failed(r)) return was.read ? r : alreadyDone(r);
    }
    // A change: what was read before it may be different now.
    if (!read) forgetReads();
    const result = run(request);
    done.set(key, { read, ...(!read && sets(request) ? { set: true } : {}), result });
    try {
      const r = await result;
      if (failed(r)) done.delete(key);
      return r;
    } catch (e) {
      done.delete(key);
      throw e;
    }
  };
  return Object.assign(once, { changed: forgetReads });
}
