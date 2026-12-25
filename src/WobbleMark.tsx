import { memo, useEffect, useRef } from "react";
import { loadingArrow, penWidth, thinkingLine } from "../core/wobble";

/** Clem's working marks (core/wobble.ts), drawn on twos: twelve drawings a second, from one shared clock so every
 *  mark on screen moves together. Motion off, quiet mode or a hidden window holds the first drawing. */
type Draw = (seconds: number) => void;
const marks = new Set<Draw>();
let timer = 0, elapsed = 0, last = 0;
export const still = () =>
  matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.quiet === "true" || document.hidden;
function tick() {
  const now = performance.now();
  if (last) elapsed += Math.min(now - last, 100) / 1000;
  last = now;
  const cel = Math.floor(elapsed * 12);
  marks.forEach((draw) => draw(cel / 12));
  timer = window.setTimeout(tick, Math.max(1, ((cel + 1) / 12 - elapsed) * 1000));
}
function sync() {
  clearTimeout(timer);
  timer = 0;
  last = 0;
  if (!marks.size) return;
  if (still()) marks.forEach((draw) => draw(0));
  else tick();
}
let watching = false;
function watch() {
  if (watching) return;
  watching = true;
  document.addEventListener("visibilitychange", sync);
  matchMedia("(prefers-reduced-motion: reduce)").addEventListener("change", sync);
  new MutationObserver(sync).observe(document.documentElement, { attributes: true, attributeFilter: ["data-quiet"] });
}

export const WobbleMark = memo(function WobbleMark({ size, kind = "thinking", label }: { size: number; kind?: "thinking" | "loading"; label: string }) {
  const ref = useRef<SVGPathElement>(null);
  useEffect(() => {
    const line = kind === "loading" ? loadingArrow : thinkingLine;
    const draw: Draw = (seconds) => ref.current?.setAttribute("d", line(seconds));
    draw(still() ? 0 : elapsed);
    marks.add(draw);
    watch();
    if (marks.size === 1) sync();
    return () => {
      marks.delete(draw);
      if (!marks.size) sync();
    };
  }, [kind]);
  return (
    <svg className="clem-mark clem-wobble" width={size} height={size} viewBox="0 0 100 100" role="img" aria-label={label}>
      <path ref={ref} fill="none" stroke="currentColor" strokeWidth={penWidth(size)} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
});
