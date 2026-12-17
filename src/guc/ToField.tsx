// Who an email goes to: a course (its teachers, the student's own first), a name (a teacher, or anyone in the
// university's directory) or an address. In the hub's composer and in an email Clem wrote in a conversation.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { HubCourse } from "../../core/guc/hub";
import type { CoursePerson, HubPeople, MailPerson } from "../../core/guc/people";
import { Icon } from "../Icons";
import type { Recipient } from "./draft";
import { EMAIL_SHAPE, matchPeople, type PeopleGroup } from "./people-match";
import { gucAsk, useGuc } from "./useGuc";
import "./hub.css";

/** Who teaches the student. The engine reads the portal for it at most once a day. */
export const usePeople = (on = true) => useGuc<HubPeople>(on ? { action: "gucPeople" } : null, { maxAge: 10 * 60_000 });
export const teaches = (p: CoursePerson) => [p.role === "Lecturer" ? "Lecturer" : p.teaches.filter((t) => t !== "Lecture").join(" and ") || "TA", p.yours ? "your group" : ""].filter(Boolean).join(" · ");

export function ToField({ to, onAdd, onChange, autoFocus = true }: { to: Recipient[]; onAdd: (p: CoursePerson | MailPerson) => void; onChange: (to: Recipient[]) => void; autoFocus?: boolean }) {
  const id = useId(), [q, setQ] = useState(""), [on, setOn] = useState(false), [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null);
  const people = usePeople(), courses = useGuc<HubCourse[]>({ action: "gucCourses" }).data || [];
  const [found, setFound] = useState<{ q: string; people: MailPerson[] }>({ q: "", people: [] });
  const typed = q.trim();
  useEffect(() => { if (autoFocus && !to.length) input.current?.focus(); }, []);
  // The university's directory, once the person pauses.
  useEffect(() => {
    if (typed.length < 3 || EMAIL_SHAPE.test(typed)) return;
    let gone = false;
    const t = setTimeout(() => void gucAsk<MailPerson[]>({ action: "gucDirectory", query: typed }).then((p) => { if (!gone) setFound({ q: typed, people: p }); }, () => { if (!gone) setFound({ q: typed, people: [] }); }), 350);
    return () => { gone = true; clearTimeout(t); };
  }, [typed]);
  const groups = useMemo(() => {
    const out: PeopleGroup[] = matchPeople(typed, people.data?.people || [], courses);
    const known = new Set(out.flatMap((g) => g.people.map((p) => p.name.toLowerCase())));
    const others = found.q && typed.toLowerCase().startsWith(found.q.toLowerCase()) ? found.people.filter((p) => !known.has(p.name.toLowerCase())).slice(0, 8) : [];
    if (others.length) out.push({ label: "University directory", people: others });
    if (EMAIL_SHAPE.test(typed)) out.unshift({ label: "", people: [{ name: typed, email: typed }] });
    const taken = new Set(to.map((r) => r.key));
    return out.map((g) => ({ ...g, people: g.people.filter((p) => !taken.has("email" in p ? p.email.toLowerCase() : p.id || p.name)) })).filter((g) => g.people.length);
  }, [typed, people.data, courses, found, to]);
  const flat = groups.flatMap((g) => g.people), sel = Math.min(at, flat.length - 1);
  useEffect(() => setAt(0), [typed]);
  useEffect(() => { list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" }); }, [sel]);
  const pick = (p: CoursePerson | MailPerson) => { onAdd(p); setQ(""); input.current?.focus(); setOn(false); };
  const key = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setOn(true); if (flat.length) setAt((sel + (e.key === "ArrowDown" ? 1 : -1) + flat.length) % flat.length); }
    else if ((e.key === "Enter" || (e.key === "Tab" && typed) || ((e.key === "," || e.key === ";") && EMAIL_SHAPE.test(typed))) && on && flat[sel]) { e.preventDefault(); pick(flat[sel]); }
    else if (e.key === "Enter") e.preventDefault();
    else if (e.key === "Backspace" && !q && to.length) onChange(to.slice(0, -1));
    else if (e.key === "Escape" && on && (typed || flat.length)) { e.preventDefault(); e.stopPropagation(); if (q) setQ(""); setOn(false); }
  };
  const looking = typed.length >= 3 && !EMAIL_SHAPE.test(typed) && found.q !== typed;
  let n = -1;
  return <div className="gm-row gm-to" onMouseDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); input.current?.focus(); } }}>
    <span id={id + "l"}>To</span>
    <div className="gm-people">
      {to.map((r) => <span key={r.key} className={"gm-chip" + (r.missing ? " is-missing" : r.email ? "" : " is-finding")} title={r.email || undefined}>
        <span><b>{r.name}</b>{r.email !== r.name && <small>{r.email || (r.missing ? "no address found" : "finding address…")}</small>}</span>
        <button type="button" aria-label={`Remove ${r.name}`} onClick={() => onChange(to.filter((x) => x.key !== r.key))}><Icon name="close" size={11} /></button>
      </span>)}
      <input ref={input} role="combobox" aria-labelledby={id + "l"} aria-expanded={on && flat.length > 0} aria-controls={id} aria-activedescendant={on && flat[sel] ? `${id}-${sel}` : undefined} autoComplete="off" spellCheck={false}
        placeholder={to.length ? "" : "A course, a name or an address"} value={q} onChange={(e) => { setQ(e.target.value); setOn(true); }} onFocus={() => setOn(true)} onClick={() => setOn(true)} onBlur={() => setOn(false)} onKeyDown={key} />
    </div>
    {on && (flat.length > 0 || typed.length > 1 || (!people.data && !people.error)) && <div className="gm-menu" id={id} role="listbox" aria-label="People" ref={list} onMouseDown={(e) => e.preventDefault()}>
      {groups.map((g) => <div key={g.label || "typed"} role="group" aria-label={g.label || "Address"}>
        {g.label && <p>{g.label}</p>}
        {g.people.map((p) => { const i = ++n; return <button key={("email" in p ? p.email : p.id + p.name) + i} id={`${id}-${i}`} type="button" role="option" aria-selected={i === sel} tabIndex={-1} onMouseMove={() => setAt(i)} onClick={() => pick(p)}>
          <b>{p.name}</b><small>{"email" in p ? (p.email === p.name ? "Use this address" : p.title ? `${p.title} · ${p.email}` : p.email) : teaches(p)}</small>
        </button>; })}
      </div>)}
      {!flat.length && <p className="gm-none" role="status">{looking || !people.data && !people.error ? "Looking…" : `No one found for “${typed}”. Type their full address to use it.`}</p>}
    </div>}
  </div>;
}
