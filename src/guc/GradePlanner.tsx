// The GUC hub's Grade planner (#/app/guc/planner/<course>): each course this term, how it is graded, every mark so far
// (portal marks read in), the highest total still reachable, what is secured, and what the open work needs for each
// letter. Only portal marks are real; the person's guesses and what-ifs show as "if"s. Under each course a small box
// talks to Clem about that course (it sets guesses and what-ifs through guc.planner), and the reset button clears the
// what-ifs (one part, or all) while keeping the guesses. The numbers come from core/guc/grade-plan.ts, worked out by the engine.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import type { DesktopRequest } from "../../desktop/contracts";
import { GUC_SCALE, letterOf, needMark, pct, sameAssessment, upToDatePlans, type Filled, type FilledPart, type HubPlan, type Need, type PlanResult } from "../../core/guc/grade-plan";
import { Icon } from "../Icons";
import { EmptyState } from "../ui/Calm";
import { gucAsk, useGuc } from "./useGuc";
import { plannerAsk } from "./planner-ask";
import { clearEdits, markOf, noteLine, stillTrue, turnChanges, undoEdits, whatIfNotes, type PartNote } from "./planner-changes";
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
  const m = markOf(i);
  return /^[a-z]/.test(m) && !m.startsWith("if ") ? m[0].toUpperCase() + m.slice(1) : m;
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

/** The course's own line to Clem: questions, guesses and what-ifs about this course, answered here. A turn that changed
 *  the plan shows what it changed, one note per part, each with its own ×, which takes that part's changes back; a
 *  question that changed nothing gets Clem's answer. The reset button beside the box opens the course's what-ifs, one
 *  row per part to clear on its own, or all at once (guesses stay). */
function Ask({ view, actions, onChanged }: { view: HubPlan; actions?: GucActions; onChanged: () => void }) {
  const [text, setText] = useState(""), [busy, setBusy] = useState(false), [undoing, setUndoing] = useState(false);
  const [reply, setReply] = useState<{ text: string; error?: boolean } | null>(null);
  const [notes, setNotes] = useState<PartNote[]>([]);
  const history = useRef<{ role: "user" | "assistant"; content: string }[]>([]);
  const live = useRef(true), turn = useRef(0), stop = useRef<AbortController | null>(null);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  // A note goes once its items change again (the reset, another turn, a portal mark), so a × never undoes the wrong thing.
  useEffect(() => { setNotes((n) => { if (!n.length) return n; const kept = stillTrue(n, view.plan); return kept.length === n.length ? n : kept; }); }, [view.plan]);
  const whatIfs = view.result?.withIfs?.whatIfs ?? 0;
  const read = async () => (await gucAsk<HubPlan[]>({ action: "gucGradePlans", courseId: view.courseKey }))[0];
  const send = async (e: FormEvent) => {
    e.preventDefault();
    const message = text.trim();
    if (!message || busy || !actions?.askPlanner) return;
    const id = ++turn.current, before = view.plan, stopping = stop.current = new AbortController();
    setBusy(true); setReply(null); setNotes([]); setText("");
    // Clem changes the plan before it answers, so by its first words the change is saved: a turn that changed something
    // shows its notes instead of the answer (the grades it leads to are on the planner already). Until that check is
    // back the answer waits, so it never flashes up and then turns into notes.
    let changed: PartNote[] | undefined, checking: Promise<void> | undefined, latest = "";
    const check = () => checking ??= read().then((after) => { changed = turnChanges(before, after); }, () => { changed = []; }).then(() => {
      if (!live.current || turn.current !== id) return;
      if (changed!.length) setNotes(changed!); else if (latest) setReply({ text: latest });
    });
    try {
      // The reply streams in as Clem writes it; the history keeps what was sent, so the box's kept session is matched.
      const answer = await actions.askPlanner(view, message, history.current.slice(-6), (partial) => {
        if (!live.current || !partial || turn.current !== id) return;
        latest = partial;
        if (changed === undefined) void check(); else if (!changed.length) setReply({ text: partial });
      }, stopping.signal);
      history.current = [...history.current, { role: "user" as const, content: plannerAsk(view, message) }, { role: "assistant" as const, content: answer }].slice(-8);
      // The plan as it is once Clem is done: a change saved after its first words still shows as notes.
      await checking; checking = undefined; latest = answer || "Done."; await check();
    } catch (err) {
      if (live.current && turn.current === id && stopping.signal.aborted) { setReply(null); setText(message); }
      else if (live.current && turn.current === id) { setReply({ text: String((err as Error)?.message || "That didn't go through. Try again."), error: true }); setText(message); }
    } finally {
      onChanged();
      if (live.current && turn.current === id) setBusy(false);
    }
  };
  /** Takes a note's changes back, or clears a pop-up row's what-ifs, or every what-if (`null`). */
  const takeBack = async (edits: { part: string; item: string; change: Record<string, unknown> }[] | null) => {
    setUndoing(true);
    try { await gucAsk(edits ? { action: "gucEditGradeItems", courseId: view.courseKey, edits } as DesktopRequest : { action: "gucClearWhatIfs", courseId: view.courseKey }); onChanged(); }
    catch (err) { actions?.toast(String((err as Error)?.message || "That didn't go back. Try again.")); }
    finally { if (live.current) setUndoing(false); }
  };
  if (!actions?.askPlanner) return null;
  return <div className="gp-ask-wrap">
    <div className="gp-ask-row">
      <form className={`gp-ask ${busy ? "busy" : ""}`} onSubmit={send}>
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} disabled={busy}
          placeholder={view.plan ? `Ask about ${view.code}: “what if I get 10/10 in the next quiz?”` : `How is ${view.code} graded? “Quizzes 10%, best 2 of 3…”`}
          aria-label={`Ask Clem about ${view.code}`} />
        {busy ? <button type="button" key="stop" className="gp-ask-send working" aria-label="Stop" title="Stop" onClick={() => stop.current?.abort()}><span className="gp-spin" aria-hidden="true" /></button>
          : <button type="submit" key="send" className="gp-ask-send" disabled={!text.trim()} aria-label="Send"><Icon name="send" size={14} /></button>}
      </form>
      {whatIfs > 0 && <WhatIfs view={view} disabled={undoing || busy} onClear={(n) => void takeBack(n ? clearEdits(n) : null)} />}
    </div>
    {busy && !reply && !notes.length && <p className="gp-reply working" role="status">Clem is working it out…</p>}
    {notes.length > 0 && <ul className="gp-notes" role="status" aria-label="What changed">
      {notes.map((n) => <li key={n.part} className="gp-note"><Note note={n} /><button type="button" disabled={undoing} aria-label={`Undo the ${n.name} changes`} onClick={() => { setNotes((x) => x.filter((y) => y !== n)); void takeBack(undoEdits(n)); }}><Icon name="close" size={12} /></button></li>)}
    </ul>}
    {reply && !notes.length && <p className={`gp-reply ${reply.error ? "error" : ""}`} role="status"><span>{reply.text}</span><button type="button" aria-label="Dismiss" onClick={() => setReply(null)}><Icon name="close" size={12} /></button></p>}
  </div>;
}

/** A part's name, then its items and their marks, items with the same mark sharing it. */
function Note({ note }: { note: PartNote }) {
  return <span className="gp-note-text"><b>{note.name}</b><span>{noteLine(note).map((x, k) => <span key={k}>{x.names && <>{x.names} </>}<em>{x.mark}</em></span>)}</span></span>;
}

/** The reset button and its pop-up: the course's what-ifs, one row per part with its own ×, and "Clear all". */
function WhatIfs({ view, disabled, onClear }: { view: HubPlan; disabled: boolean; onClear: (n: PartNote | null) => void }) {
  const id = useId(), pop = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null);
  const rows = whatIfNotes(view), count = rows.reduce((k, n) => k + n.items.length, 0);
  const place = () => {
    const el = pop.current, b = button.current?.getBoundingClientRect();
    if (!el || !b) return;
    el.style.left = `${Math.max(8, Math.min(b.right - el.offsetWidth, window.innerWidth - el.offsetWidth - 8))}px`;
    // Below the button, or above it when the window ends first.
    el.style.top = `${b.bottom + 6 + el.offsetHeight > window.innerHeight - 8 ? Math.max(8, b.top - 6 - el.offsetHeight) : b.bottom + 6}px`;
  };
  // Placed once it is open (it stays hidden until then, so it never shows in the corner first), and again when rows go.
  useLayoutEffect(() => { if (pop.current?.matches(":popover-open")) place(); });
  useEffect(() => {
    const el = pop.current;
    if (!el) return;
    const toggled = (e: Event) => { if ((e as ToggleEvent).newState === "open") { place(); el.dataset.placed = ""; } else delete el.dataset.placed; };
    el.addEventListener("toggle", toggled);
    return () => { el.removeEventListener("toggle", toggled); try { el.hidePopover(); } catch { /* already closed */ } };
  }, []);
  return <>
    <button ref={button} type="button" className="gp-reset" popoverTarget={id} disabled={disabled}
      aria-label={`Your ${count} what-if${count === 1 ? "" : "s"} in ${view.code}`}><Icon name="restart" size={15} /></button>
    {createPortal(<div id={id} ref={pop} popover="auto" className="gp-whatifs" role="dialog" aria-label={`What-ifs in ${view.code}`}
>
      <p className="gp-whatifs-head">What-ifs</p>
      <ul>{rows.map((n) => <li key={n.part} className="gp-note"><Note note={n} /><button type="button" disabled={disabled} aria-label={`Clear the ${n.name} what-ifs`} onClick={() => onClear(n)}><Icon name="close" size={12} /></button></li>)}</ul>
      <button type="button" className="gp-whatifs-all" disabled={disabled} onClick={() => { pop.current?.hidePopover(); onClear(null); }}>Clear all</button>
    </div>, document.body)}
  </>;
}
