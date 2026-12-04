// The GUC hub's Grade planner (#/app/guc/planner/<course>): each course this term, how it is graded, every mark so far
// (portal marks read in), the highest total still reachable, what is secured, and what the open work needs for each
// letter. Read only: marks come from the portal, and Clem (guc.grading, main thread) sets up and changes everything else.
// The numbers come from core/guc/grade-plan.ts, worked out by the engine.
import { useEffect, useRef } from "react";
import { GUC_SCALE, letterOf, pct, sameAssessment, type Filled, type FilledPart, type HubPlan, type Need, type PlanResult } from "../../core/guc/grade-plan";
import { Icon } from "../Icons";
import { EmptyState } from "../ui/Calm";
import { useGuc } from "./useGuc";
import { Problem, Skeleton } from "./GucHub";

export function GradePlanner({ focus, onConnect }: { focus?: string; onConnect: () => void }) {
  const plans = useGuc<HubPlan[]>({ action: "gucGradePlans" });
  if (!plans.data) return plans.error ? <Problem message={plans.error} onRetry={() => void plans.reload()} onConnect={onConnect} /> : <Skeleton rows={4} tall />;
  if (!plans.data.length) return <EmptyState scene="checklist" line="Your courses for this term show here once GUC lists them." />;
  return <>
    <p className="gp-lede">The highest grade you can still reach in each course, and what you need on what's left. Marks come in from the portal by themselves; to set up a course or fix anything, tell Clem in the main thread.</p>
    {plans.data.map((p) => <Course key={p.courseKey} view={p} open={focus === p.courseKey} />)}
  </>;
}

function Course({ view, open }: { view: HubPlan; open: boolean }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => { if (open) ref.current?.scrollIntoView({ block: "start", behavior: "smooth" }); }, [open]);
  const r = view.result, plan = view.plan;
  const row = (p: FilledPart, i: Filled, single: boolean) => <div key={i.id} className={`gp-row is-${i.state} ${i.whatIf !== undefined && i.state === "pending" ? "is-whatif" : ""} ${single ? "" : "is-sub"}`}>
    <span>{single ? <><b>{p.name}</b><small>{pct(p.weight)}%</small></> : i.name}</span>
    <strong>{itemMark(i)}</strong>
  </div>;
  return <section ref={ref} className={`gp-course ${plan ? "" : "is-empty"}`} aria-label={`${view.code} ${view.name}`}>
    <header className="gp-head">
      <span className="gp-title"><b>{view.code}</b><span>{view.name}</span>{!plan && <small>Not set up yet. Tell Clem how it's graded.</small>}</span>
      {r && <Headline r={r} />}
    </header>
    {r && <Range r={r} />}
    {plan && r && <div className="gp-body">
      <div className="gp-table">
        <div className="gp-pane-head"><span>Breakdown</span><span>Mark</span></div>
        {r.parts.map((p) => {
          const single = p.items.length === 1 && sameAssessment(p.items[0].name, p.name);
          return <div key={p.id} className="gp-group">
            {single ? row(p, p.items[0], true) : <>
              <div className="gp-group-head"><b>{p.name}</b><small>{pct(p.weight)}%{p.best ? ` · best ${p.best} of ${p.items.length}` : ""}</small>{p.sofar !== null && <em>{pct(p.sofar * 100)}% so far</em>}</div>
              {p.items.map((i) => row(p, i, false))}
            </>}
          </div>;
        })}
      </div>
      <Needs r={r} />
    </div>}
    {r && r.weightSum !== 100 && <p className="gp-warn"><Icon name="alert" size={14} />The parts add up to {pct(r.weightSum)}%, not 100%. Tell Clem what's missing.</p>}
  </section>;
}

const itemMark = (i: Filled) => i.state === "graded" ? `${pct(i.score!)} / ${i.outOf ?? 100}` : i.state === "missed" ? "Missed" : i.state === "excused" ? "Excused" : i.whatIf !== undefined ? `if ${pct(i.whatIf * 100)}%` : "Open";

function Headline({ r }: { r: PlanResult }) {
  const top = r.final ?? r.max, l = letterOf(top);
  return <span className="gp-headline">
    <small>{r.final !== undefined ? "Final grade" : "Highest possible"}</small>
    <strong>{pct(top)}</strong><span className={`gp-letter l-${l.letter[0]}`}>{l.letter}</span>
    {r.final === undefined && <small className="gp-secured">{pct(r.secured)} secured</small>}
  </span>;
}

/** 0–100 with what is secured filled, what is still reachable lighter, and GUC's letter lines named underneath. */
function Range({ r }: { r: PlanResult }) {
  const w = (n: number) => `${Math.max(0, Math.min(100, n))}%`;
  const lines = GUC_SCALE.filter((s) => s.min >= 50), named = ["D", "C", "B", "A"];
  const best = letterOf(r.final ?? r.max).letter;
  return <div className="gp-scale">
    <div className="gp-range" role="img" aria-label={`Secured ${pct(r.secured)}, highest possible ${pct(r.max)} out of 100`}>
      <span className="gp-reach" style={{ left: w(r.secured), width: w(r.max - r.secured) }} />
      <span className="gp-have" style={{ width: w(r.secured) }} />
      {lines.map((s) => <i key={s.letter} style={{ left: w(s.min) }} title={`${s.letter} from ${s.min}`} />)}
    </div>
    <div className="gp-marks" aria-hidden="true">{lines.filter((s) => named.includes(s.letter)).map((s) => <span key={s.letter} className={best[0] === s.letter ? "on" : ""} style={{ left: w(s.min) }}>{s.letter}</span>)}</div>
  </div>;
}

/** Each letter: secured, out of reach, or the share every open item needs. The best one still in reach leads. */
function Needs({ r }: { r: PlanResult }) {
  if (r.final !== undefined) { const l = letterOf(r.final); return <aside className="gp-needs"><div className="gp-pane-head"><span>Result</span></div><p className="gp-final">Every mark is in: {pct(r.final)}, a {l.letter}.</p></aside>; }
  const reach = r.needs.filter((n) => n.need !== "out of reach");
  if (!reach.length) return <aside className="gp-needs"><div className="gp-pane-head"><span>To get</span></div><p className="gp-none">No letter above F is in reach any more.</p></aside>;
  const top = reach[0], shown = r.needs.filter((n) => n.min <= top.min).slice(0, 6);
  const one = r.open.length === 1 ? r.open[0] : null;
  const value = (n: Need) => n.need === "secured" ? "Secured" : n.need === 0 ? "Reached" : typeof n.need === "number" ? (one?.outOf ? `${pct(n.need * one.outOf)} / ${one.outOf}` : `${pct(n.need * 100)}%`) : n.need;
  return <aside className="gp-needs">
    <div className="gp-pane-head"><span>To get</span><span>You need</span></div>
    <p className="gp-needs-head">{!r.open.length ? "Your what-ifs already settle it." : one ? <>on <b>{one.item}</b></> : <>on each of <b>{r.open.map((o) => o.item).join(", ")}</b></>}</p>
    <ol>{shown.map((n) => <li key={n.letter} className={n.need === "secured" ? "is-secured" : n === top ? "is-top" : ""}>
      <span className={`gp-letter l-${n.letter[0]}`}>{n.letter}</span><small>{n.min}+</small><span>{value(n)}</span>
    </li>)}</ol>
    {r.open.length > 1 && <p className="gp-hint">Ask Clem “what if I get full marks in the next quiz?” to see what the rest needs.</p>}
  </aside>;
}
