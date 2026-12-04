// The GUC hub's Grade planner (#/app/guc/planner/<course>): each course this term, how it is graded, every mark so far
// (portal marks read in), the highest total still reachable, what is secured, and what the open work needs for each
// letter. Clem sets a course up from the person's words (guc.grading); marks, missed or excused, and what-ifs are edited
// here too. The numbers come from core/guc/grade-plan.ts, worked out by the engine.
import { Fragment, useEffect, useRef, useState, type FormEvent } from "react";
import { GUC_SCALE, letterOf, pct, sameAssessment, type Filled, type FilledPart, type HubPlan, type ItemChange, type Need, type PlanResult } from "../../core/guc/grade-plan";
import { Icon } from "../Icons";
import { EmptyState } from "../ui/Calm";
import type { GucActions } from "./GucCards";
import { gucAsk, gucCache, useGuc } from "./useGuc";
import { Problem, Skeleton } from "./GucHub";

const clean = (e: unknown) => String((e as Error)?.message || e || "").replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, "");

export function GradePlanner({ focus, onConnect, actions, onToast }: { focus?: string; onConnect: () => void; actions?: GucActions; onToast: (m: string) => void }) {
  const plans = useGuc<HubPlan[]>({ action: "gucGradePlans" });
  if (!plans.data) return plans.error ? <Problem message={plans.error} onRetry={() => void plans.reload()} onConnect={onConnect} /> : <Skeleton rows={4} tall />;
  if (!plans.data.length) return <EmptyState scene="checklist" line="Your courses for this term show here once GUC lists them." />;
  const ready = plans.data.filter((p) => p.plan).length;
  return <>
    <p className="gp-lede">{ready ? "The highest grade you can still reach in each course, and what you need on what's left." : "Tell Clem how each course is graded and it works out the highest grade you can still reach, and what you need on what's left."} Marks come in from the portal by themselves.</p>
    {plans.data.map((p) => <Course key={p.courseKey} view={p} open={focus === p.courseKey} actions={actions} onToast={onToast} onChanged={() => void plans.reload().then(() => gucCache.revalidateAll())} />)}
  </>;
}

function Course({ view, open, actions, onToast, onChanged }: { view: HubPlan; open: boolean; actions?: GucActions; onToast: (m: string) => void; onChanged: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => { if (open) ref.current?.scrollIntoView({ block: "start", behavior: "smooth" }); }, [open]);
  const [picked, setPicked] = useState<{ part: string; item: string } | null>(null);
  const edit = async (part: string, item: string, change: ItemChange) => {
    try { await gucAsk({ action: "gucEditGradeItem", courseId: view.courseKey, part, item, change }); onChanged(); }
    catch (e) { onToast(clean(e) || "That didn't save. Try again."); }
  };
  const r = view.result, plan = view.plan;
  const isPicked = (p: string, i: string) => picked?.part === p && picked.item === i;
  const row = (p: FilledPart, i: Filled, single: boolean) => <Fragment key={i.id}>
    <button type="button" className={`gp-row is-${i.state} ${i.whatIf !== undefined && i.state === "pending" ? "is-whatif" : ""} ${single ? "" : "is-sub"}`} aria-expanded={isPicked(p.id, i.id)}
      onClick={() => setPicked(isPicked(p.id, i.id) ? null : { part: p.id, item: i.id })}>
      <span>{single ? <><b>{p.name}</b><small>{pct(p.weight)}%</small></> : i.name}</span>
      {i.source === "portal" && <em>portal</em>}
      <strong>{itemMark(i)}</strong>
    </button>
    {isPicked(p.id, i.id) && <ItemEditor key={i.id} item={i} onChange={(c) => void edit(p.id, i.id, c)} onClose={() => setPicked(null)} />}
  </Fragment>;
  return <section ref={ref} className={`gp-course ${plan ? "" : "is-empty"}`} aria-label={`${view.code} ${view.name}`}>
    <header className="gp-head">
      <span className="gp-title"><b>{view.code}</b><span>{view.name}</span>{!plan && <small>Not set up yet</small>}</span>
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
    <Ask view={view} actions={actions} onToast={onToast} onRemoved={onChanged} />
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
    {r.open.length > 1 && <p className="gp-hint">Click an item and set a what-if (like 100% on a quiz) to see what the rest needs.</p>}
  </aside>;
}

/** One item: its mark (when the portal hasn't one), missed or excused, or a what-if for open work. */
function ItemEditor({ item, onChange, onClose }: { item: Filled; onChange: (c: ItemChange) => void; onClose: () => void }) {
  const [mark, setMark] = useState(item.source === "typed" ? `${item.score} / ${item.outOf ?? 100}` : "");
  const [whatIf, setWhatIf] = useState(item.whatIf !== undefined ? String(Math.round(item.whatIf * 1000) / 10) : "");
  const saveMark = (e: FormEvent) => {
    e.preventDefault();
    const m = /^\s*(\d+(?:[.,]\d+)?)\s*(?:\/\s*(\d+(?:[.,]\d+)?))?\s*$/.exec(mark);
    if (!m) return;
    const n = (s: string) => Number(s.replace(",", "."));
    onChange({ score: n(m[1]), outOf: m[2] ? n(m[2]) : item.outOf ?? 100, status: "graded" });
    onClose();
  };
  const saveWhatIf = (e: FormEvent) => { e.preventDefault(); const n = Number(whatIf.replace(",", ".")); if (whatIf.trim() && Number.isFinite(n)) onChange({ whatIf: Math.max(0, Math.min(100, n)) / 100 }); };
  return <div className="gp-editor" role="group" aria-label={item.name}>
    <div className="gp-editor-row">
            <div className="gp-seg" role="radiogroup" aria-label="Status">
        {(["pending", "missed", "excused"] as const).map((s) => <button key={s} type="button" role="radio" aria-checked={item.state === s || (s === "pending" && item.state === "graded")} className={item.state === s || (s === "pending" && item.state === "graded") ? "on" : ""}
          onClick={() => onChange({ status: s === "pending" ? null : s, ...(s !== "pending" ? { whatIf: null } : {}) })}>{s === "pending" ? (item.state === "graded" ? "Marked" : "Open") : s === "missed" ? "Missed" : "Excused"}</button>)}
      </div>
      <button type="button" className="icon-button gp-close" aria-label="Close" onClick={onClose}><Icon name="close" size={14} /></button>
    </div>
    {item.source === "portal" ? <p className="gp-editor-note">{pct(item.score!)} / {item.outOf} from the GUC portal.</p>
      : <form className="gp-editor-row" onSubmit={saveMark}>
        <label>Mark<input value={mark} onChange={(e) => setMark(e.target.value)} placeholder={`8 / ${item.outOf ?? 10}`} inputMode="decimal" aria-label="Mark, like 8 / 10" /></label>
        <button type="submit" className="lib-btn" disabled={!mark.trim()}>Save mark</button>
        {item.source === "typed" && <button type="button" className="lib-btn" onClick={() => { onChange({ score: null, status: null }); onClose(); }}>Clear</button>}
      </form>}
    {item.state === "pending" && <form className="gp-editor-row" onSubmit={saveWhatIf}>
      <label>What if<input value={whatIf} onChange={(e) => setWhatIf(e.target.value)} placeholder="100" inputMode="decimal" aria-label="What-if percent" /><span>%</span></label>
      <button type="submit" className="lib-btn" disabled={!whatIf.trim()}>Try it</button>
      {item.whatIf !== undefined && <button type="button" className="lib-btn" onClick={() => { setWhatIf(""); onChange({ whatIf: null }); }}>Clear</button>}
    </form>}
  </div>;
}

/** Set up or change a course in words: it goes to Clem in the main thread, which saves it with guc.grading. */
function Ask({ view, actions, onToast, onRemoved }: { view: HubPlan; actions?: GucActions; onToast: (m: string) => void; onRemoved: () => void }) {
  const [text, setText] = useState("");
  const send = (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t || !actions?.askMain) return;
    actions.askMain(`${view.plan ? "Update" : "Set up"} the grade plan for ${view.code} ${view.name}: ${t}`);
    setText("");
  };
  const [armed, setArmed] = useState(false);
  useEffect(() => { if (!armed) return; const t = setTimeout(() => setArmed(false), 4000); return () => clearTimeout(t); }, [armed]);
  const remove = async () => {
    if (!armed) { setArmed(true); return; }
    setArmed(false);
    try { await gucAsk({ action: "gucSaveGradePlan", courseId: view.courseKey, plan: null }); onRemoved(); onToast(`Removed ${view.code}'s grade plan.`); }
    catch (e) { onToast(clean(e) || "That didn't save. Try again."); }
  };
  return <form className="gp-ask" onSubmit={send}>
    <input value={text} onChange={(e) => setText(e.target.value)} aria-label={`How ${view.code} is graded`}
      placeholder={view.plan ? "Change it, e.g. “assignments are best 3 of 4”" : "How is it graded? e.g. “quizzes 15% best 2 of 3, midterm 25%, final 45%…”"} />
    <button type="submit" className="lib-btn strong" disabled={!text.trim() || !actions?.askMain}><Icon name="send" size={14} />{view.plan ? "Ask Clem" : "Set up with Clem"}</button>
    {view.plan && <button type="button" className={`lib-btn gp-remove ${armed ? "is-armed" : ""}`} onClick={() => void remove()} title="Remove this course's plan">{armed ? "Remove plan?" : "Remove"}</button>}
  </form>;
}
