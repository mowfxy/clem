// The GUC hub's Grade planner (#/app/guc/planner/<course>): each course this term, how it is graded, every mark so far
// (portal marks read in), the highest total still reachable, what is secured, and what the open work needs for each
// letter. Only portal marks are real; the person's guesses and what-ifs show as "if"s. Under each course a small box
// talks to Clem about that course (it sets guesses and what-ifs through guc.planner), and the reset button clears the
// what-ifs while keeping the guesses. The numbers come from core/guc/grade-plan.ts, worked out by the engine.
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { GUC_SCALE, letterOf, needMark, pct, sameAssessment, upToDatePlans, type Filled, type FilledPart, type HubPlan, type Need, type PlanResult } from "../../core/guc/grade-plan";
import { Icon } from "../Icons";
import { EmptyState } from "../ui/Calm";
import { gucAsk, useGuc } from "./useGuc";
import { plannerAsk } from "./planner-ask";
import { Problem, Skeleton } from "./GucHub";
import type { GucActions } from "./GucCards";

export function GradePlanner({ focus, onConnect, actions }: { focus?: string; onConnect: () => void; actions?: GucActions }) {
  const plans = useGuc<HubPlan[]>({ action: "gucGradePlans" });
  // Worked out again with this version's code: an answer from a worker still on the old version (while Clem updates on
  // the VPS) or a cached one from before the update can lack fields this page reads.
  const list = useMemo(() => (plans.data ? upToDatePlans(plans.data) : undefined), [plans.data]);
  if (!list) return plans.error ? <Problem message={plans.error} onRetry={() => void plans.reload()} onConnect={onConnect} /> : <Skeleton rows={4} tall />;
  if (!list.length) return <EmptyState scene="checklist" line="Your courses for this term show here once GUC lists them." />;
  // Courses Clem knows how to grade first; the ones not set up yet wait at the bottom.
  const shown = [...list].sort((a, b) => Number(!a.plan) - Number(!b.plan));
  const reload = () => void plans.reload();
  return <>
    <p className="gp-lede">The highest grade you can still reach in each course, and what you need on what's left. Only marks posted on the portal count as real; anything you tell Clem you think you got, or ask "what if" about, shows as an <i>if</i>. Ask about a course in the box under it.</p>
    {shown.map((p) => <Course key={p.courseKey} view={p} open={focus === p.courseKey} actions={actions} onChanged={reload} />)}
  </>;
}

function Course({ view, open, actions, onChanged }: { view: HubPlan; open: boolean; actions?: GucActions; onChanged: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => { if (open) ref.current?.scrollIntoView({ block: "start", behavior: "smooth" }); }, [open]);
  const r = view.result, plan = view.plan;
  const row = (p: FilledPart, i: Filled, single: boolean) => <div key={i.id} className={`gp-row is-${i.state} ${i.whatIf !== undefined ? "is-whatif" : i.source === "typed" && i.state === "pending" ? "is-guess" : ""} ${i.counts === false ? "is-void" : ""} ${single ? "" : "is-sub"}`}>
    <span>{single ? <><b>{p.name}</b><small>{pct(p.weight)}%</small></> : i.name}</span>
    <strong title={markTitle(i, p)}>{itemMark(i)}</strong>
  </div>;
  return <section ref={ref} className={`gp-course ${plan ? "" : "is-empty"}`} aria-label={`${view.code} ${view.name}`}>
    <header className="gp-head">
      <span className="gp-title"><b>{view.code}</b><span>{view.name}</span>{!plan && <small>Not set up yet. Tell Clem how it's graded in the box below.</small>}</span>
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
    <Ask view={view} actions={actions} onChanged={onChanged} />
  </section>;
}

/** What an item shows: a posted mark as it is; a guess or a what-if as "if …"; open work that can't count as such. */
function itemMark(i: Filled) {
  const of = (share: number) => i.outOf ? `${pct(share * i.outOf)} / ${i.outOf}` : `${pct(share * 100)}%`;
  if (i.whatIf !== undefined) return `if ${of(i.whatIf)}`;
  if (i.state === "graded") return `${pct(i.score!)} / ${i.outOf ?? 100}`;
  if (i.state === "missed") return "Missed";
  if (i.state === "excused") return "Excused";
  if (i.score !== undefined) return `if ${pct(i.score)} / ${i.outOf ?? 100}`;
  return i.counts === false ? "Won't count" : "Open";
}
function markTitle(i: Filled, p: FilledPart) {
  if (i.whatIf !== undefined) return "A what-if. The reset button clears it.";
  if (i.state === "pending" && i.score !== undefined) return "Your guess. It stays until the portal posts the real mark.";
  if (i.counts === false) return `Your best ${p.best} already have full marks, so this one can't change your grade.`;
  return undefined;
}

function Headline({ r }: { r: PlanResult }) {
  if (r.final !== undefined) { const l = letterOf(r.final); return <span className="gp-headline"><small>Final grade</small><strong>{pct(r.final)}</strong><span className={`gp-letter l-${l.letter[0]}`}>{l.letter}</span></span>; }
  // With ifs in play the headline answers "if these hold, how high can I still go?"; without them, the true ceiling.
  const top = r.withIfs ? r.withIfs.max : r.max, l = letterOf(top);
  return <span className="gp-headline">
    <small>{r.withIfs ? "Highest possible, with your ifs" : "Highest possible"}</small>
    <strong>{pct(top)}</strong><span className={`gp-letter l-${l.letter[0]}`}>{l.letter}</span>
    <small className="gp-secured">{pct(r.secured)} secured{r.withIfs && Math.abs(r.withIfs.max - r.max) > 0.05 ? ` · ${pct(r.max)} without ifs` : ""}</small>
  </span>;
}

/** 0–100 with what is secured filled, what is still reachable lighter, and GUC's letter lines named underneath. */
function Range({ r }: { r: PlanResult }) {
  const w = (n: number) => `${Math.max(0, Math.min(100, n))}%`;
  const lines = GUC_SCALE.filter((s) => s.min >= 50), named = ["D", "C", "B", "A"];
  const top = r.final ?? r.withIfs?.max ?? r.max, best = letterOf(top).letter;
  return <div className="gp-scale">
    <div className="gp-range" role="img" aria-label={`Secured ${pct(r.secured)}, highest possible ${pct(top)} out of 100`}>
      <span className="gp-reach" style={{ left: w(r.secured), width: w(top - r.secured) }} />
      <span className="gp-have" style={{ width: w(r.secured) }} />
      {lines.map((s) => <i key={s.letter} style={{ left: w(s.min) }} title={`${s.letter} from ${s.min}`} />)}
    </div>
    <div className="gp-marks" aria-hidden="true">{lines.filter((s) => named.includes(s.letter)).map((s) => <span key={s.letter} className={best[0] === s.letter ? "on" : ""} style={{ left: w(s.min) }}>{s.letter}</span>)}</div>
  </div>;
}

/** Each letter: secured, out of reach, or the share every open item that can still count needs. The best one in reach leads. */
function Needs({ r }: { r: PlanResult }) {
  if (r.final !== undefined) { const l = letterOf(r.final); return <aside className="gp-needs"><div className="gp-pane-head"><span>Result</span></div><p className="gp-final">Every mark is in: {pct(r.final)}, a {l.letter}.</p></aside>; }
  const reach = r.needs.filter((n) => n.need !== "out of reach");
  if (!reach.length) return <aside className="gp-needs"><div className="gp-pane-head"><span>To get</span></div><p className="gp-none">No letter above F is in reach any more{r.withIfs ? " with these ifs" : ""}.</p></aside>;
  const top = reach[0], shown = r.needs.filter((n) => n.min <= top.min).slice(0, 6);
  const one = r.open.length === 1 ? r.open[0] : null;
  const value = (n: Need) => n.need === "secured" ? "Secured" : n.need === 0 ? "Reached" : typeof n.need === "number" ? (one?.outOf ? `${needMark(n.need, one.outOf)} / ${one.outOf}` : `${pct(n.need * 100)}%`) : n.need;
  return <aside className="gp-needs">
    <div className="gp-pane-head"><span>To get</span><span>You need</span></div>
    <p className="gp-needs-head">{!r.open.length ? (r.withIfs ? "Your ifs already settle it." : "Nothing left can change it.") : one ? <>on <b>{one.item}</b></> : <>on each of <b>{r.open.map((o) => o.item).join(", ")}</b></>}</p>
    <ol>{shown.map((n) => <li key={n.letter} className={n.need === "secured" ? "is-secured" : n === top ? "is-top" : ""}>
      <span className={`gp-letter l-${n.letter[0]}`}>{n.letter}</span><small>{n.min}+</small><span>{value(n)}</span>
    </li>)}</ol>
    {r.ignored.length > 0 && <p className="gp-hint">{r.ignored.map((o) => o.item).join(", ")} can't count: your best {r.ignored[0].best} {r.ignored[0].part.toLowerCase()} already have full marks.</p>}
  </aside>;
}

/** The course's own line to Clem: questions, guesses and what-ifs about this course, answered here. The reset button
 *  beside it clears the what-ifs and keeps the guesses. */
function Ask({ view, actions, onChanged }: { view: HubPlan; actions?: GucActions; onChanged: () => void }) {
  const [text, setText] = useState(""), [busy, setBusy] = useState(false), [resetting, setResetting] = useState(false);
  const [reply, setReply] = useState<{ text: string; error?: boolean } | null>(null);
  const history = useRef<{ role: "user" | "assistant"; content: string }[]>([]);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const whatIfs = view.result?.withIfs?.whatIfs ?? 0;
  const send = async (e: FormEvent) => {
    e.preventDefault();
    const message = text.trim();
    if (!message || busy || !actions?.askPlanner) return;
    setBusy(true); setReply(null); setText("");
    try {
      // The reply streams in as Clem writes it; the history keeps what was sent, so the box's kept session is matched.
      const answer = await actions.askPlanner(view, message, history.current.slice(-6), (partial) => { if (live.current && partial) setReply({ text: partial }); });
      history.current = [...history.current, { role: "user" as const, content: plannerAsk(view, message) }, { role: "assistant" as const, content: answer }].slice(-8);
      if (live.current) setReply({ text: answer || "Done." });
    } catch (err) {
      if (live.current) { setReply({ text: String((err as Error)?.message || "That didn't go through. Try again."), error: true }); setText(message); }
    } finally {
      onChanged();
      if (live.current) setBusy(false);
    }
  };
  const reset = async () => {
    setResetting(true);
    try { await gucAsk({ action: "gucClearWhatIfs", courseId: view.courseKey }); onChanged(); }
    catch (err) { actions?.toast(String((err as Error)?.message || "That didn't reset. Try again.")); }
    finally { if (live.current) setResetting(false); }
  };
  if (!actions?.askPlanner) return null;
  return <div className="gp-ask-wrap">
    <div className="gp-ask-row">
      <form className={`gp-ask ${busy ? "busy" : ""}`} onSubmit={send}>
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} disabled={busy}
          placeholder={view.plan ? `Ask about ${view.code}: “what if I get 10/10 in the next quiz?”` : `How is ${view.code} graded? “Quizzes 10%, best 2 of 3…”`}
          aria-label={`Ask Clem about ${view.code}`} />
        <button type="submit" className="gp-ask-send" disabled={!text.trim() || busy} aria-label="Send">{busy ? <span className="gp-spin" aria-hidden="true" /> : <Icon name="send" size={14} />}</button>
      </form>
      {whatIfs > 0 && <button type="button" className="gp-reset" onClick={() => void reset()} disabled={resetting || busy}
        aria-label={`Clear ${whatIfs} what-if${whatIfs === 1 ? "" : "s"}; your guesses stay`} title="Back to the normal view: clears the what-ifs, keeps your guesses"><Icon name="restart" size={15} /></button>}
    </div>
    {busy && !reply && <p className="gp-reply working" role="status">Clem is working it out…</p>}
    {reply && <p className={`gp-reply ${reply.error ? "error" : ""}`} role="status"><span>{reply.text}</span><button type="button" aria-label="Dismiss" onClick={() => setReply(null)}><Icon name="close" size={12} /></button></p>}
  </div>;
}
