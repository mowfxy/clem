import { useEffect, useRef } from "react";
import { pressLine } from "../core/wobble";
import { Icon } from "./Icons";
import { still } from "./WobbleMark";

const SIZE = 16, ON = 1050, OFF = 620;

/** The composer's Long task button. Pressed, the icon rolls along the words, laying its line under them, and rolls home;
 *  pressed again it plays backwards. A press midway turns it round from where it is. */
export function LongToggle({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  const button = useRef<HTMLButtonElement>(null), pen = useRef<SVGPathElement>(null), label = useRef<HTMLSpanElement>(null);
  const at = useRef(on ? 1 : 0);
  useEffect(() => {
    const target = on ? 1 : 0;
    const rest = () => {
      at.current = target;
      button.current?.classList.remove("drawing");
      pen.current?.removeAttribute("d");
      // Off, the words stay covered while their space closes.
      if (label.current) label.current.style.clipPath = on ? "" : "inset(0 100% 0 0)";
    };
    if (at.current === target || still()) { rest(); return; }
    button.current!.classList.add("drawing");
    // The words' own width; hidden in narrow windows, where the line ripples under the icon alone.
    const unit = 32 / SIZE, words = label.current!.scrollWidth * unit, left = words ? (SIZE + 7) * unit : 2, reach = words || 28;
    let frame = 0, last = performance.now();
    const draw = (now: number) => {
      const step = Math.max(0, now - last) / (on ? ON : OFF);
      last = now;
      at.current = on ? Math.min(1, at.current + step) : Math.max(0, at.current - step);
      if (at.current === target || still()) { rest(); return; }
      const { d, tip } = pressLine(at.current, left, reach);
      pen.current!.setAttribute("d", d);
      // Words appear behind the roll and stay once it has passed; going off, it takes them back.
      const shown = at.current > .5 ? 1 : Math.max(0, Math.min(1, (tip - left) / reach));
      label.current!.style.clipPath = `inset(-4px ${((1 - shown) * 100).toFixed(1)}% -4px 0)`;
      frame = requestAnimationFrame(draw);
    };
    draw(last);
    return () => cancelAnimationFrame(frame);
  }, [on]);
  return (
    <button
      ref={button}
      type="button"
      className={`mode-button long-toggle ${on ? "selected" : ""}`}
      aria-pressed={on}
      aria-label="Long task"
      aria-description="Long task: Clem drafts a step-by-step plan you can edit, then runs each step and keeps the results."
      onClick={onToggle}
    >
      <i className="long-icon">
        <Icon name="long" size={SIZE} />
        <svg className="long-pen" width={SIZE} height={SIZE} viewBox="0 0 32 32" aria-hidden="true"><path ref={pen} /></svg>
      </i>
      <span ref={label} className="long-label">Long task</span>
    </button>
  );
}
