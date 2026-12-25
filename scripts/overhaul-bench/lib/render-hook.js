// Runs in the page before the app (benchmark 2 only). React reports each commit to the hook its developer tools use, also
// in a production build; this one only counts: commits, and the components that really ran in them.
(() => {
  const b = (window.__bench = { commits: 0, renders: 0, long: [], events: [] });
  const RUNS = new Set([0, 1, 11, 14, 15]);
  const walk = (fiber, before) => {
    // The same fiber as before: React skipped this whole part.
    for (; fiber; fiber = fiber.sibling) {
      const was = fiber.alternate; if (!before) { if (RUNS.has(fiber.tag)) b.renders++; walk(fiber.child, false); continue; }
      if (RUNS.has(fiber.tag) && fiber.flags & 1) b.renders++;
      if (!was) walk(fiber.child, false); else if (fiber.child !== was.child) walk(fiber.child, true);
    }
  };
  let id = 0;
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = { renderers: new Map(), supportsFiber: true, inject(r) { this.renderers.set(++id, r); return id; }, onScheduleFiberRoot() {}, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {},
    onCommitFiberRoot(_id, root) { b.commits++; const now = root.current, was = now.alternate; if (!was) walk(now.child, false); else if (now.child !== was.child) walk(now.child, true); } };
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) b.long.push(Math.round(e.duration)); }).observe({ type: "longtask" }); } catch {}
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (/^key(down|press)$|^input$/.test(e.name)) b.events.push(Math.round(e.duration)); }).observe({ type: "event", durationThreshold: 16 }); } catch {}
  b.take = () => { const o = { commits: b.commits, renders: b.renders, long: b.long.splice(0), events: b.events.splice(0) }; b.commits = b.renders = 0; return o; };
})();
