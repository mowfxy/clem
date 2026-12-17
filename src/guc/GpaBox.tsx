// Under this term's subjects on the transcript: a line to Clem, like the one under a grade planner. The person says what
// they expect ("sync from my grade planner", "a B+ in Math", "Math is 8 hours") and the GPA with it stands beside the real
// one (Transcript.tsx). What they expect is kept on this PC; the reset button clears the grades and keeps the hours.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { clearGrades, readExpected, readGpaBlock, type Expected } from "../../core/guc/gpa";
import { Icon } from "../Icons";
import { storageNamespace } from "../store";
import type { GucActions } from "./GucCards";
import { plannerReply } from "./planner-ask";

const KEY = () => "clem-gpa-ifs:" + storageNamespace();
const load = () => { try { return readExpected(localStorage.getItem(KEY())); } catch { return {}; } };
export function useExpected() {
  const [expected, setExpected] = useState<Expected>(load);
  return [expected, (next: Expected) => { setExpected(next); try { localStorage.setItem(KEY(), JSON.stringify(next)); } catch { /* kept for this visit */ } }] as const;
}

/** `standing`: the page's numbers as the AI reads them. `noHours`: subjects with a grade that can't count yet. */
export function GpaBox({ courses, expected, setExpected, standing, noHours, actions, onChanged }: { courses: { key: string; code: string; name: string }[]; expected: Expected; setExpected: (next: Expected) => void; standing: () => string; noHours: string[]; actions?: GucActions; onChanged: () => void }) {
  const [text, setText] = useState(""), [busy, setBusy] = useState(false), [reply, setReply] = useState<{ text: string; error?: boolean } | null>(null);
  const live = useRef(true), stop = useRef<AbortController | null>(null), history = useRef<{ role: "user" | "assistant"; content: string }[]>([]);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  if (!actions?.askGpa) return null;
  const send = async (e: FormEvent) => {
    e.preventDefault();
    const message = text.trim();
    if (!message || busy) return;
    const stopping = stop.current = new AbortController();
    setBusy(true); setReply(null); setText("");
    try {
      const answer = await actions.askGpa!(message, history.current.slice(-6), standing(), (partial) => { if (live.current && partial) setReply({ text: partial }); }, stopping.signal);
      history.current = [...history.current, { role: "user" as const, content: message }, { role: "assistant" as const, content: answer }].slice(-8);
      // Saved even when the person has moved to another page meanwhile.
      const got = readGpaBlock(answer, courses, load());
      if (got.changed) setExpected(got.expected);
      if (live.current) setReply({ text: plannerReply(answer) || (got.changed ? "Done." : "Nothing changed. Try saying it another way.") });
    } catch (err) {
      if (live.current) { setReply(stopping.signal.aborted ? null : { text: String((err as Error)?.message || "That didn't go through. Try again."), error: true }); setText(message); }
    } finally { onChanged(); if (live.current) setBusy(false); }
  };
  const any = Object.values(expected).some((x) => x.grade);
  return <div className="gs">
    <div className="gp-ask-row">
      <form className={`gp-ask ${busy ? "busy" : ""}`} onSubmit={send}>
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} disabled={busy} placeholder={any ? "Change anything: “make German a B+”" : "“Sync from my grade planner”, or “what if I get an A- in Math?”"} aria-label="Ask Clem about this term's GPA" />
        {busy ? <button type="button" key="stop" className="gp-ask-send working" aria-label="Stop" title="Stop" onClick={() => stop.current?.abort()}><span className="gp-spin" aria-hidden="true" /></button>
          : <button type="submit" key="send" className="gp-ask-send" disabled={!text.trim()} aria-label="Send"><Icon name="send" size={14} /></button>}
      </form>
      {any && <button type="button" className="gp-reset" disabled={busy} aria-label="Clear the grades you expect" title="Clear the grades you expect" onClick={() => { setExpected(clearGrades(expected)); setReply(null); }}><Icon name="restart" size={15} /></button>}
    </div>
    {busy && !reply && <p className="gp-reply working" role="status">Clem is working it out…</p>}
    {reply && <p className={`gp-reply ${reply.error ? "error" : ""}`} role="status"><span>{reply.text}</span><button type="button" aria-label="Dismiss" onClick={() => setReply(null)}><Icon name="close" size={12} /></button></p>}
    {!busy && noHours.length > 0 && <p className="gs-note">{noHours.join(", ")} {noHours.length === 1 ? "isn't" : "aren't"} counted yet. Tell Clem {noHours.length === 1 ? "its" : "their"} credit hours.</p>}
  </div>;
}
