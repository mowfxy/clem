// Where the person is, for where Clem's own messages go (docs/MAIN-THREAD.md "Where Clem's messages go"). Pure.
// The window reports whether the person is looking at the main thread (the window focused and on screen, and the main
// thread the open view); the desktop's main process adds the window's own state and passes it to whichever engine runs
// Clem's jobs (its own, or the VPS worker's, as an RPC), again every PRESENCE_EVERY_MS while Clem is open.

/** What the desktop last said. `main`: the person is looking at the main thread in the focused window. */
export type Presence = { main: boolean; at: number };
/** Where a message Clem says by itself reaches the person right now:
 *  - "app": they are reading the main thread: it shows there, and nothing else (no toast, no Telegram);
 *  - "away": Clem is open but they are not looking (tray, minimized, another window, another view): Telegram and a toast;
 *  - "closed": no desktop has spoken lately (the PC is off or Clem is closed; the VPS runs): Telegram only. */
export type Reach = "app" | "away" | "closed";
/** How often the desktop repeats where the person is, and how long one report holds. A report older than this means
 *  Clem is closed (or the PC asleep): a toast would only arrive later, all at once. */
export const PRESENCE_EVERY_MS = 20_000;
export const PRESENCE_TTL_MS = 75_000;

export function reach(p: Presence | null | undefined, now: number): Reach {
  if (!p || !(now - p.at < PRESENCE_TTL_MS) || p.at - now > PRESENCE_TTL_MS) return "closed";
  return p.main ? "app" : "away";
}

/** Whether a channel is used for a main-thread message at `r`. `push` is the Windows toast, `telegram` the paired chat. */
export function reaches(r: Reach, channel: "push" | "telegram"): boolean {
  if (r === "app") return false;
  return channel === "telegram" || r === "away";
}

/** The window's part: looking at the main thread means the window has focus, is on screen, and shows the main thread. */
export function onMainThread(w: { focused: boolean; visible: boolean; minimized?: boolean; view: "main" | "other" }) {
  return w.focused && w.visible && !w.minimized && w.view === "main";
}
