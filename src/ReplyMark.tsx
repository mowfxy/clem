import { useEffect, useRef } from "react";
import { replyLine } from "../core/wobble";
import { still } from "./WobbleMark";

const BEND = 620;

/** A reply you haven't read, in the sidebar: the working ring uncurls into a pen line and rests. `landed` is when the
 *  reply finished, so a row drawn again later (scrolled back into view) shows the line already at rest. */
export function ReplyMark({ landed }: { landed: number }) {
  const ref = useRef<SVGPathElement>(null);
  useEffect(() => {
    let frame = 0;
    const draw = () => {
      const x = still() ? 1 : Math.max(0, Math.min(1, (Date.now() - landed) / BEND));
      ref.current?.setAttribute("d", replyLine(x));
      if (x < 1) frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [landed]);
  return <svg className="history-new" viewBox="0 0 100 100" role="img" aria-label="New reply"><path ref={ref} /></svg>;
}
