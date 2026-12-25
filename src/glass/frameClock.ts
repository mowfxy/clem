/** One clock for the small things that never stop moving (the sky's twinkle, the profile picture): twelve ticks a second.
 *  Every frame the window shows costs the same however little of it changed, so they change in the same frames, and
 *  the clock stops when nothing listens. */
export const TICKS_PER_SECOND = 12;
const listeners = new Set<(tick: number) => void>();
let timer = 0, last = -1;
/** The tick `now` (ms) falls in. */
export const tickAt = (now: number) => Math.floor((now * TICKS_PER_SECOND) / 1000 + 1e-6);
/** How long until the next tick starts. */
export const untilNext = (now: number) => Math.max(1, ((tickAt(now) + 1) * 1000) / TICKS_PER_SECOND - now);
const run = () => {
  timer = 0;
  const tick = tickAt(performance.now());
  // A timer that fires a hair early must not give the same tick twice.
  if (tick !== last) { last = tick; for (const fn of [...listeners]) fn(tick); }
  if (listeners.size) timer = window.setTimeout(run, untilNext(performance.now()));
};
export function onTick(fn: (tick: number) => void) {
  listeners.add(fn);
  if (!timer) timer = window.setTimeout(run, untilNext(performance.now()));
  return () => { listeners.delete(fn); if (!listeners.size) { clearTimeout(timer); timer = 0; } };
}

/** Calls `sync` whenever small motion may have to start or rest: focus, visibility, quiet mode, reduced motion. */
export function onRest(sync: () => void) {
  const media = matchMedia("(prefers-reduced-motion: reduce)"), quiet = new MutationObserver(sync);
  quiet.observe(document.documentElement, { attributes: true, attributeFilter: ["data-quiet"] });
  document.addEventListener("visibilitychange", sync); media.addEventListener("change", sync);
  window.addEventListener("focus", sync); window.addEventListener("blur", sync);
  return () => { quiet.disconnect(); document.removeEventListener("visibilitychange", sync); media.removeEventListener("change", sync); window.removeEventListener("focus", sync); window.removeEventListener("blur", sync); };
}
/** False while the window is hidden, another one has focus, or motion is turned off. */
export const mayMove = () => !document.hidden && document.hasFocus() && document.documentElement.dataset.quiet !== "true" && !matchMedia("(prefers-reduced-motion: reduce)").matches;
