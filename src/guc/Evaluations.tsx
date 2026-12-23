// GUC's course and staff evaluations, a page of the GUC hub: the portal keeps the transcript closed until they are in.
// One rating fills every statement, or the student says how it went and the AI drafts the answers; each can be opened and
// changed. Nothing is sent from here before the student presses Send, one GUC refused is tried again after a
// wait, and a sent one is checked with GUC (desktop/engine/evaluate.ts).
import { useEffect, useRef, useState, type FormEvent } from "react";
import { evalKey, fillRating, REMARK_MAX, unanswered, type EvalFill, type EvalForm, type EvalItem, type EvalList } from "../../core/guc/evaluate";
import { Icon } from "../Icons";
import { storageNamespace } from "../store";
import { gucAsk, gucCache } from "./useGuc";

/** Waits before what GUC refused is asked for or sent again: it often errs on the first few of many. */
const AGAIN_MS = [8_000, 20_000];
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
type Row = EvalItem & { form?: EvalForm; error?: string; sending?: boolean };
/** What was filled in and not sent yet, kept while Clem is open, so another page and back loses nothing. */
const drafts = new Map<string, Record<string, EvalFill>>();
const said = (e: unknown) => { const m = String((e as Error)?.message || "").replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, ""); return /^Not allowed|No such method/.test(m) ? "Clem on your VPS is still updating. Try again in a few minutes." : m || "That didn't go through. Try again."; };

export function Evaluations({ closed }: { closed?: { at: number; said: string } }) {
  const owner = storageNamespace();
  const [rows, setRows] = useState<Row[] | null>(null), [missed, setMissed] = useState<EvalList["missed"]>([]), [error, setError] = useState("");
  const [fills, setFills] = useState<Record<string, EvalFill>>(() => drafts.get(owner) || {}), [shown, setShown] = useState("");
  const [say, setSay] = useState(""), [busy, setBusy] = useState<"" | "ai" | "send" | "transcript">(""), [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const live = useRef(true), run = useRef(0);
  useEffect(() => { live.current = true; return () => { live.current = false; run.current++; }; }, []);
  useEffect(() => { drafts.set(owner, fills); }, [fills, owner]);
  const patch = (key: string, p: Partial<Row>) => { if (live.current) setRows((l) => l && l.map((r) => (evalKey(r) === key ? { ...r, ...p } : r))); };
  const read = async (r: Row, last = true) => {
    patch(evalKey(r), { error: undefined });
    return gucAsk<EvalForm>({ action: "gucEvaluation", kind: r.kind, id: r.id }).then((form) => { patch(evalKey(r), { form }); return true; }, (e) => { if (last) patch(evalKey(r), { error: said(e) }); return false; });
  };
  const load = async () => {
    const mine = ++run.current;
    setError(""); setRows(null);
    try {
      const list = await gucAsk<EvalList>({ action: "gucEvaluations" });
      if (mine !== run.current) return;
      setRows(list.items); setMissed(list.missed);
      let queue: Row[] = [...list.items];
      for (let round = 0; queue.length && mine === run.current; round++) {
        const again: Row[] = [], last = round === AGAIN_MS.length;
        await Promise.all([0, 1].map(async () => { for (let r = queue.shift(); r && mine === run.current; r = queue.shift()) if (!(await read(r, last)) && !last) again.push(r); }));
        queue = again;
        if (queue.length) await pause(AGAIN_MS[round]);
      }
    } catch (e) { if (mine === run.current) setError(said(e)); }
  };
  useEffect(() => { void load(); }, []);

  const list = rows || [], reading = list.filter((r) => !r.form && !r.error).length;
  const todo = list.filter((r): r is Row & { form: EvalForm } => !!r.form && !r.form.done), done = list.filter((r) => r.form?.done).length;
  const ready = todo.filter((r) => !unanswered(r.form, fills[evalKey(r)]?.answers).length);
  const ratings = todo.flatMap((r) => r.form.questions.filter((q) => q.kind === "agree")).reduce<string[]>((best, q) => (q.options.length > best.length ? q.options.map((o) => o.label) : best), []);
  const about = todo.some((r) => r.form.questions.some((q) => q.kind === "scale"));
  const setFill = (key: string, p: Partial<EvalFill>) => setFills((f) => ({ ...f, [key]: { ...(f[key] || { answers: {} }), ...p } }));
  const rate = (at: number) => { setNote(null); setFills((f) => ({ ...f, ...Object.fromEntries(todo.map((r) => [evalKey(r), { ...f[evalKey(r)], answers: fillRating(r.form, at, ratings.length, f[evalKey(r)]?.answers) }])) })); };
  const rated = ratings.findIndex((_, at) => todo.length > 0 && todo.every((r) => { const a = fills[evalKey(r)]?.answers || {}, w = fillRating(r.form, at, ratings.length, a); return r.form.questions.every((q) => q.kind === "scale" || a[q.name] === w[q.name]); }));

  const ask = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !todo.length) return;
    setBusy("ai"); setNote(null);
    try {
      const got = await gucAsk<Record<string, EvalFill>>({ action: "gucEvaluationsFill", items: todo.map(evalKey), say });
      if (!live.current) return;
      setFills((f) => ({ ...f, ...got }));
      const left = todo.filter((r) => unanswered(r.form, got[evalKey(r)]?.answers).length).length;
      setNote({ text: left ? `Filled in, but ${left} still ${left === 1 ? "needs" : "need"} an answer or two.` : "Filled in. Open any of them to check or change it." });
    } catch (err) { if (live.current) setNote({ text: said(err), error: true }); }
    finally { if (live.current) setBusy(""); }
  };
  const transcript = async (left = 0) => {
    setBusy("transcript");
    const opened = await gucAsk<boolean>({ action: "gucTranscriptNow" }).catch(() => false);
    void gucCache.revalidateAll();
    if (!live.current) return;
    setBusy("");
    setNote({ text: !opened ? "GUC hasn't opened your transcript yet. Clem keeps checking." : left ? `Your transcript is open. ${left} still to do.` : "All sent. Your transcript is open." });
  };
  const send = async (these: (Row & { form: EvalForm })[]) => {
    if (busy || !these.length) return;
    setBusy("send"); setNote(null);
    let sent = 0, stopped = "";
    let left = these, again: typeof these = [];
    for (let round = 0; left.length; round++, left = again, again = []) {
    if (round) { setNote({ text: `GUC didn't take ${left.length}. Trying again…` }); await pause(AGAIN_MS[round - 1]); if (!live.current) return; setNote(null); }
    let refused = 0;
    for (const r of left) {
      // Three in a row is GUC itself: the rest wait for the next round too.
      if (refused >= 3) { stopped ||= "GUC isn't answering."; if (round < AGAIN_MS.length) again.push(r); continue; }
      const key = evalKey(r), fill = fills[key];
      patch(key, { sending: true, error: undefined });
      try {
        await gucAsk({ action: "gucEvaluationSend", kind: r.kind, id: r.id, answers: Object.fromEntries(r.form.questions.map((q) => [q.name, fill.answers[q.name]])), ...(fill.remark?.trim() ? { remark: fill.remark.trim() } : {}) });
        sent++; refused = 0;
        patch(key, { sending: false, form: { ...r.form, done: true } });
        const { [key]: _gone, ...rest } = drafts.get(owner) || {};
        drafts.set(owner, rest);
        if (live.current) setFills(rest);
      } catch (err) { refused++; stopped = said(err); if (round < AGAIN_MS.length) again.push(r); patch(key, { sending: false, error: stopped }); }
      // Leaving the page stops after the one being sent.
      if (!live.current) return;
    }
    }
    setBusy("");
    if (sent < these.length) setNote({ text: sent ? `${sent} sent, ${these.length - sent} not.` : stopped, error: true });
    // GUC holds the transcript for the courses, and shows it at most once a minute: no use asking before they are in.
    else if (closed && !todo.some((r) => r.kind === "course" && !these.some((t) => evalKey(t) === evalKey(r)))) await transcript(todo.length - sent);
    else setNote({ text: sent === 1 ? "Sent." : `All ${sent} sent.` });
  };

  const line = !rows ? "Asking GUC…" : reading ? `Reading ${list.length - reading + 1} of ${list.length}…` : todo.length ? `${todo.length} to do${done ? `, ${done} done` : ""}` : list.length && done === list.length ? "All done" : "";
  return <section className="ev" aria-label="Evaluations">
    {closed && (todo.length > 0 || !rows || reading > 0) && <p className="ev-lead">GUC keeps your transcript closed until you evaluate your courses.</p>}
    {error && <p className="gp-reply error"><span>{error}</span><button type="button" className="lib-btn" onClick={() => void load()}>Try again</button></p>}
    {rows && missed.length > 0 && <p className="ev-lead">{missed.length === 2 ? "GUC's evaluation pages aren't open right now." : `GUC's ${missed[0]} evaluations aren't open right now.`} <button type="button" className="gt-link ev-again" onClick={() => void load()}>Check again</button></p>}
    {rows && !missed.length && !rows.length && <p className="ev-lead">There is nothing to evaluate right now.</p>}

    {todo.length > 0 && !reading && <div className="ev-fill">
      {ratings.length > 1 && <div className="gh-seg" role="group" aria-label="Rate everything">{ratings.map((l, i) => <button key={l + i} type="button" disabled={!!busy} aria-pressed={i === rated} onClick={() => rate(i)}>{l}</button>)}</div>}
      <form className={`gp-ask ${busy === "ai" ? "busy" : ""}`} onSubmit={ask}>
        <input value={say} onChange={(e) => setSay(e.target.value)} maxLength={4000} disabled={!!busy} placeholder="Or say how it went: “Math was great, its TA was hard to follow”" aria-label="Tell Clem how your courses went" />
        <button type="submit" className="ev-ai" disabled={!!busy}>{busy === "ai" ? <><span className="gp-spin" aria-hidden="true" />Filling…</> : "Fill with AI"}</button>
      </form>
      {about && rated >= 0 && <p className="gc-note">The questions about you, like attendance and study time, start in the middle. Open a course to change them.</p>}
    </div>}

    {!error && (!rows || list.length > 0) && <h2>Courses and staff<span role="status">{line}</span></h2>}
    {list.length > 0 && <ul className="ev-list">{list.map((r) => {
      const key = evalKey(r), form = r.form, fill = fills[key], left = form && !form.done ? unanswered(form, fill?.answers).length : 0, on = shown === key && !!form && !form.done;
      const state = r.sending ? "Sending…" : r.error ? "Didn't work" : !form ? "Reading…" : form.done ? "Done" : !left ? "Ready" : left === form.questions.length ? "Not filled in" : `${left} left`;
      return <li key={key}>
        <button type="button" className="ev-row" aria-expanded={on} disabled={!r.error && (!form || form.done)} onClick={() => (r.error && !form ? void read(r) : setShown(on ? "" : key))}>
          <span className="ev-name">{r.name}<small>{r.error || [r.kind === "course" ? "Course" : r.about || "Staff", ...(fill?.remark && !form?.done ? [`“${fill.remark}”`] : [])].join(" · ")}</small></span>
          <span className={`ev-state ${form?.done ? "is-done" : !left && form ? "is-ready" : r.error ? "is-error" : ""}`}>{form?.done && <Icon name="check" size={13} />}{state}</span>
        </button>
        {on && <div className="ev-form">
          {form.questions.map((q) => <fieldset key={q.name} disabled={!!busy}>
            <legend>{q.text}</legend>
            <div className="ev-options">{q.low && <small>{q.low}</small>}{q.options.map((o) => <label key={o.value}><input type="radio" name={key + q.name} checked={fill?.answers[q.name] === o.value} onChange={() => setFill(key, { answers: { ...fill?.answers, [q.name]: o.value } })} /><span>{o.label}</span></label>)}{q.high && <small>{q.high}</small>}</div>
          </fieldset>)}
          {form.remark && <textarea value={fill?.remark || ""} maxLength={REMARK_MAX} rows={2} disabled={!!busy} placeholder="A comment for GUC, if you want" aria-label="Comment" onChange={(e) => setFill(key, { remark: e.target.value })} />}
          <button type="button" className="lib-btn" disabled={!!busy || left > 0} onClick={() => void send([{ ...r, form }])}>Send this one</button>
        </div>}
      </li>;
    })}</ul>}

    {note && <p className={`gp-reply ${note.error ? "error" : ""}`} role="status"><span>{note.text}</span></p>}
    {busy === "transcript" && <p className="gp-reply working" role="status">Opening your transcript…</p>}
    {todo.length > 0 && <div className="ev-send">
      <button type="button" className="lib-btn strong" disabled={!!busy || !ready.length || reading > 0} onClick={() => void send(ready)}>{busy === "send" ? "Sending…" : ready.length === 1 ? "Send 1 evaluation" : `Send ${ready.length || ""} evaluations`.replace("  ", " ")}</button>
      <p className="gc-note">GUC doesn't let you change them after.</p>
    </div>}
    {closed && !!list.length && !todo.some((r) => r.kind === "course") && !reading && !busy && <div className="ev-send"><button type="button" className="lib-btn" onClick={() => void transcript(todo.length)}>Open my transcript</button></div>}
  </section>;
}
