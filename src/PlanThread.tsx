import { useEffect, useRef } from "react";
import type { Subtask } from "../core/types";
import { stepLine, stepRing, threadLine } from "../core/wobble";
import { still } from "./WobbleMark";

// Seconds: the line running down to a step, its coil being drawn, and the coil flicking into a tick.
const RUN = .36, DRAW = .42, FLICK = .46;
/** Space the line keeps from a step's mark. */
const GAP = 13;
type Status = Subtask["status"];
/** When the pen set off for a step, and when that step ended (seconds on the page's clock; -Infinity: long ago). */
type Times = { from: number; done: number };
const LONG_AGO = -Infinity;
const part = (now: number, from: number, takes: number) => Math.max(0, Math.min(1, (now - from) / takes));
const reached = (status: Status) => status !== "pending";

/** A Long Task's progress as one pen line down the side of its steps: it winds on the step being worked on, flicks into
 *  a tick when that step is done, and runs on to the next. Rests as a still drawing once nothing is running. */
export function PlanThread({ tasks, active }: { tasks: Subtask[]; active: boolean }) {
  const ref = useRef<SVGSVGElement>(null), times = useRef<Map<string, Times>>(new Map()), was = useRef<Map<string, Status> | null>(null);
  const states = tasks.map((t) => t.id + ":" + t.status).join("|");
  useEffect(() => {
    const svg = ref.current!, list = svg.parentElement!;
    const now = performance.now() / 1000, first = !was.current, before = was.current || new Map<string, Status>();
    tasks.forEach((t, i) => {
      const old = before.get(t.id), T = times.current.get(t.id);
      if (!reached(t.status)) times.current.delete(t.id);
      else if (first) times.current.set(t.id, { from: LONG_AGO, done: LONG_AGO });
      else {
        // A step waits for the line to leave the one above it, however fast the steps finish.
        const above = i ? times.current.get(tasks[i - 1].id)?.done ?? LONG_AGO : LONG_AGO;
        const next = !T || !old || !reached(old) ? { from: Math.max(now, above + FLICK * .6), done: LONG_AGO } : { ...T };
        if (t.status === "running") next.done = Infinity;
        else if (old !== t.status) next.done = Math.max(now, next.from + RUN + DRAW);
        times.current.set(t.id, next);
      }
    });
    was.current = new Map(tasks.map((t) => [t.id, t.status]));

    let frame = 0, drawnAt = 0;
    const groups = [...svg.children] as SVGGElement[];
    /** Draws every step; true while something is still moving. */
    const draw = (at: number) => {
      const box = list.getBoundingClientRect(), quiet = still();
      // The list can be mid-entrance (scaled); measure in its own pixels.
      const scale = list.offsetWidth ? box.width / list.offsetWidth : 1;
      const spots = [...list.querySelectorAll(":scope > li .plan-check")].map((c) => { const r = c.getBoundingClientRect(); return [(r.left + r.width / 2 - box.left) / scale, (r.top + r.height / 2 - box.top) / scale]; });
      let moving = false;
      tasks.forEach((t, i) => {
        const [x, y] = spots[i] || [0, 0], T = times.current.get(t.id), [line, ring, mark] = groups[i].children as unknown as SVGPathElement[];
        groups[i].setAttribute("transform", `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
        const run = !T ? 0 : quiet || !i ? +(quiet || at >= T.from) : part(at, T.from, RUN), start = T ? T.from + (i ? RUN : 0) : 0;
        const drawn = !T ? 0 : quiet ? 1 : part(at, start, DRAW), tick = !T || T.done === Infinity ? 0 : quiet ? 1 : part(at, T.done, FLICK);
        const height = i ? y - spots[i - 1][1] - GAP * 2 : 0;
        if (i && run > 0 && height > 2) { line.setAttribute("d", threadLine(height, run, i)); line.setAttribute("transform", `translate(0 ${(-GAP - height).toFixed(1)})`); }
        else line.removeAttribute("d");
        ring.style.opacity = drawn > 0 ? "0" : "";
        if (drawn > 0 && T) {
          // The coil stops winding where the tick takes over, and holds one drawing when nothing should move.
          const clock = quiet || start === LONG_AGO ? (T.done === Infinity && !quiet && active ? at : .9) : Math.min(at, T.done) - start;
          mark.setAttribute("d", stepLine(clock, drawn, t.status === "failed" ? 0 : tick));
        } else mark.removeAttribute("d");
        if (T && !quiet && ((t.status === "running" && active) || run < 1 || drawn < 1 || tick < 1 && T.done !== Infinity)) moving = true;
      });
      return moving;
    };
    const loop = (ms: number) => {
      // About thirty drawings a second is smooth for a mark this small, and half the work.
      if (ms - drawnAt < 30) { frame = requestAnimationFrame(loop); return; }
      drawnAt = ms;
      frame = draw(performance.now() / 1000) ? requestAnimationFrame(loop) : 0;
    };
    const wake = () => { cancelAnimationFrame(frame); frame = 0; if (draw(performance.now() / 1000)) frame = requestAnimationFrame(loop); };
    wake();
    const sizes = new ResizeObserver(wake), quiet = new MutationObserver(wake), motion = matchMedia("(prefers-reduced-motion: reduce)");
    sizes.observe(list);
    quiet.observe(document.documentElement, { attributes: true, attributeFilter: ["data-quiet"] });
    document.addEventListener("visibilitychange", wake);
    motion.addEventListener("change", wake);
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      quiet.disconnect();
      document.removeEventListener("visibilitychange", wake);
      motion.removeEventListener("change", wake);
    };
  }, [states, active]);
  return (
    <svg ref={ref} className="plan-thread" aria-hidden="true">
      {tasks.map((t, i) => <g key={t.id} className={t.status}><path className="thread" /><path className="ring" d={stepRing(i)} /><path className="mark" /></g>)}
    </svg>
  );
}
