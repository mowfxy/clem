// Who an email goes to: a course (its teachers, the student's own first), a name (a teacher, or anyone in the
// university's directory) or an address. In the hub's composer and in an email Clem wrote in a conversation.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Field } from "../../core/guc/mail-files";
import type { HubCourse } from "../../core/guc/hub";
import type { CoursePerson, HubPeople, MailPerson } from "../../core/guc/people";
import { staffKey } from "../../core/guc/names";
import { Icon } from "../Icons";
import type { Recipient } from "./draft";
import { EMAIL_SHAPE, matchPeople, type Listed, type PeopleGroup } from "./people-match";
import { gucAsk, useGuc } from "./useGuc";
import "./hub.css";

/** Who teaches the student. The engine reads the portal for it at most once a day. */
export const usePeople = (on = true) => useGuc<HubPeople>(on ? { action: "gucPeople" } : null, { maxAge: 10 * 60_000 });
export const teaches = (p: Listed) => [p.role === "Lecturer" ? "Lecturer" : p.teaches.filter((t) => t !== "Lecture").join(" and ") || "TA", p.yours ? "your group" : "", p.also ? "also " + p.also.join(", ") : ""].filter(Boolean).join(" · ");

/** To, with Cc and Bcc once they are asked for or someone is in them. */
export function PeopleFields({ people, onAdd, onChange, autoFocus = true }: { people: Record<Field, Recipient[]>; onAdd: (p: CoursePerson | MailPerson, field: Field) => void; onChange: (field: Field, list: Recipient[]) => void; autoFocus?: boolean }) {
  const [opened, setOpened] = useState<Field[]>([]), row = (field: Field, label: string, focus: boolean, aside?: ReactNode) => <ToField key={field} label={label} to={people[field]} onAdd={(p) => onAdd(p, field)} onChange={(list) => onChange(field, list)} autoFocus={focus} aside={aside} />;
  const extra = ([["cc", "Cc"], ["bcc", "Bcc"]] as const).map(([field, label]) => ({ field, label, on: opened.includes(field) || people[field].length > 0 })), hidden = extra.filter((x) => !x.on);
  return <>
    {row("to", "To", autoFocus, hidden.length > 0 && <span className="gm-more">{hidden.map((x) => <button key={x.field} type="button" aria-label={`Add ${x.label}`} title={x.field === "bcc" ? "Nobody else sees who is in Bcc" : undefined} onClick={() => setOpened((o) => [...o, x.field])}>{x.label}</button>)}</span>)}
    {extra.filter((x) => x.on).map((x) => row(x.field, x.label, opened.includes(x.field)))}
  </>;
}

function ToField({ label, aside, to, onAdd, onChange, autoFocus }: { label: string; aside?: ReactNode; to: Recipient[]; onAdd: (p: CoursePerson | MailPerson) => void; onChange: (to: Recipient[]) => void; autoFocus: boolean }) {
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
    // Someone in the directory who is a teacher listed above is that teacher; one of the same name is not hidden.
    const shown = out.flatMap((g) => g.people as Listed[]), known = new Set(shown.map(staffKey));
    const address = new Map(found.people.flatMap((p) => p.staff ? [[p.staff, p.email] as const] : []));
    for (const g of out) g.people = (g.people as Listed[]).map((p) => p.address || !address.has(staffKey(p)) ? p : { ...p, address: address.get(staffKey(p)) });
    const others = found.q && typed.toLowerCase().startsWith(found.q.toLowerCase()) ? found.people.filter((p) => !p.staff || !known.has(p.staff)).slice(0, 8) : [];
    if (others.length) out.push({ label: "University directory", people: others });
    if (EMAIL_SHAPE.test(typed)) out.unshift({ label: "", people: [{ name: typed, email: typed }] });
    const taken = new Set(to.flatMap((r) => r.email ? [r.key, r.email.toLowerCase()] : [r.key]));
    return out.map((g) => ({ ...g, people: g.people.filter((p) => !("email" in p ? taken.has(p.email.toLowerCase()) : taken.has(staffKey(p)) || taken.has(p.address || ""))) })).filter((g) => g.people.length);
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
    <span id={id + "l"}>{label}</span>
    <div className="gm-people">
      {to.map((r) => <span key={r.key} className={"gm-chip" + (r.missing ? " is-missing" : r.email ? "" : " is-finding")} title={r.email || undefined}>
        <span><b>{r.name}</b>{r.email !== r.name && <small>{r.email || (r.note || r.missing ? r.note || "no address found" : "finding address…")}</small>}</span>
        <button type="button" aria-label={`Remove ${r.name}`} onClick={() => onChange(to.filter((x) => x.key !== r.key))}><Icon name="close" size={11} /></button>
      </span>)}
      <input ref={input} role="combobox" aria-labelledby={id + "l"} aria-expanded={on && flat.length > 0} aria-controls={id} aria-activedescendant={on && flat[sel] ? `${id}-${sel}` : undefined} autoComplete="off" spellCheck={false}
        placeholder={to.length ? "" : "A course, a name or an address"} value={q} onChange={(e) => { setQ(e.target.value); setOn(true); }} onFocus={() => setOn(true)} onClick={() => setOn(true)} onBlur={() => setOn(false)} onKeyDown={key} />
    </div>
    {aside}
    {on && (flat.length > 0 || typed.length > 1 || (!people.data && !people.error)) && <div className="gm-menu" id={id} role="listbox" aria-label="People" ref={list} onMouseDown={(e) => e.preventDefault()}>
      {groups.map((g) => <div key={g.label || "typed"} role="group" aria-label={g.label || "Address"}>
        {g.label && <p>{g.label}</p>}
        {g.people.map((p) => { const i = ++n; return <button key={("email" in p ? p.email : p.id + p.name) + i} id={`${id}-${i}`} type="button" role="option" aria-selected={i === sel} tabIndex={-1} onMouseMove={() => setAt(i)} onClick={() => pick(p)}>
          <b>{p.name}</b><small>{"email" in p ? (p.email === p.name ? "Use this address" : p.title ? `${p.title} · ${p.email}` : p.email) : [teaches(p), p.address].filter(Boolean).join(" · ")}</small>
        </button>; })}
      </div>)}
      {!flat.length && <p className="gm-none" role="status">{looking || !people.data && !people.error ? "Looking…" : `No one found for “${typed}”. Type their full address to use it.`}</p>}
    </div>}
  </div>;
}
