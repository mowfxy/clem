import type { AccountsData } from "./ModelsSettings";
import { usageWindows } from "../core/account-usage.ts";

/** Every read of an account's usage counts as use of Codex and keeps it running, so it is read when it can have changed
 *  or is being looked at, never on a clock that outruns Codex's own half-hour rest (desktop/codex.ts IDLE_MS). */
export const WATCHED_MS = 10_000, ANSWERING_MS = 30_000, RESTING_MS = 6 * 60 * 60_000;
/** Codex can take a moment past the reset to say so. */
const AFTER_RESET_MS = 5_000;

/** When the accounts are next read: often while they are on screen, now and then while an answer uses them up, and
 *  otherwise when a used-up window comes back (its notice is due then) or after a long rest. */
export function nextAccountRead(accounts: Pick<AccountsData, "accounts"> | undefined, use: { watched: boolean; answering: boolean }, now = Date.now()) {
  const every = use.watched ? WATCHED_MS : use.answering ? ANSWERING_MS : RESTING_MS;
  const resets = (accounts?.accounts || []).filter((a) => a.connected).flatMap((a) => usageWindows(a.usage))
    .filter(({ window }) => !!window.usedPercent && !!window.resetsAt).map(({ window }) => window.resetsAt! * 1000 + AFTER_RESET_MS - now).filter((ms) => ms > 0);
  return Math.min(every, ...resets);
}
