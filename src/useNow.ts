import { useEffect, useState } from "react";

/** The time, kept to within `every` ms for what is drawn from it. Nothing is drawn again while the window is hidden; it
 *  is right again the moment the window is seen. */
export function useNow(every = 60_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let last = Date.now();
    const tick = () => { if (!document.hidden) setNow(last = Date.now()); }, seen = () => { if (Date.now() - last >= every) tick(); };
    const timer = setInterval(tick, every);
    document.addEventListener("visibilitychange", seen);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", seen); };
  }, [every]);
  return now;
}
