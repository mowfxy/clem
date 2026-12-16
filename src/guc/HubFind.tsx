// The hub's find box: type part of a page, a subject, a person, or a file's or announcement's words, and go there.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { coursePath, hubPath, weekLabel, type HubCourse, type HubHit, type HubTab } from "../../core/guc/hub";
import type { StoredFile } from "../../core/types";
import { Icon } from "../Icons";
import { teaches, usePeople } from "./Compose";
import { compose } from "./draft";
import { findPeople, matches } from "./people-match";
import { useGuc } from "./useGuc";

type Row = { key: string; icon: string; title: string; sub?: string; run: () => void };
export function HubFind({ pages, courses, go, onOpenFile }: { pages: { tab: HubTab; label: string; icon: string }[]; courses: HubCourse[]; go: (path: string) => void; onOpenFile: (file: StoredFile) => void }) {
  const id = useId(), [q, setQ] = useState(""), [dq, setDq] = useState(""), [on, setOn] = useState(false), [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null), typed = q.trim();
  useEffect(() => { const t = setTimeout(() => setDq(typed), 180); return () => clearTimeout(t); }, [typed]);
  useEffect(() => setAt(0), [typed]);
  const people = usePeople(on).data?.people;
  const hits = useGuc<HubHit[]>(on && dq.length >= 2 ? { action: "gucSearch", query: dq } : null, { maxAge: 30_000 });
  const groups = useMemo(() => {
    if (!typed) return [];
    const out: { label: string; rows: Row[] }[] = [
      { label: "Pages", rows: pages.filter((p) => matches(typed, p.label)).map((p) => ({ key: p.tab, icon: p.icon, title: p.label, run: () => go(hubPath(p.tab)) })) },
      { label: "Subjects", rows: courses.filter((c) => matches(typed, `${c.code} ${c.name}`)).slice(0, 6).map((c) => ({ key: c.key, icon: "subjects", title: c.name, sub: c.code, run: () => go(coursePath(c.key)) })) },
      { label: "Email someone", rows: findPeople(typed, people || [], courses).slice(0, 5).map((p) => ({ key: p.id + p.name, icon: "mail", title: p.name, sub: `${p.code} · ${teaches(p)}`, run: () => compose(p) })) },
      { label: "Files and announcements", rows: (hits.data || []).slice(0, 12).map((h) => h.type === "material"
        ? { key: "m" + h.id, icon: "files", title: h.title, sub: [h.code, h.snippet.replace(/Week: [\d-]+/, (w) => weekLabel(w, "short"))].filter(Boolean).join(" · "), run: () => onOpenFile({ id: "guc_" + h.id, name: h.name || h.title, type: h.fileType || "", size: 0, created: Date.now(), spaceId: null, remote: true }) }
        : { key: "a" + h.id, icon: "megaphone", title: h.code || h.title, sub: h.snippet, run: () => go(hubPath("announcements", h.id)) }) },
    ];
    return out.filter((g) => g.rows.length);
  }, [typed, people, courses, pages, hits.data]);
  const flat = groups.flatMap((g) => g.rows), sel = Math.min(at, flat.length - 1), waiting = typed !== dq || (dq.length >= 2 && !hits.data && !hits.error);
  useEffect(() => { list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" }); }, [sel]);
  const run = (r: Row) => { setQ(""); setOn(false); input.current?.blur(); r.run(); };
  const key = (e: KeyboardEvent) => {
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && flat.length) { e.preventDefault(); setAt((sel + (e.key === "ArrowDown" ? 1 : -1) + flat.length) % flat.length); }
    else if (e.key === "Enter" && flat[sel]) { e.preventDefault(); run(flat[sel]); }
    else if (e.key === "Escape") { e.preventDefault(); if (q) setQ(""); else input.current?.blur(); }
  };
  let n = -1;
  return <div className="gf">
    <label className="lib-find"><Icon name="search" size={16} /><input ref={input} role="combobox" aria-label="Find in GUC" aria-expanded={on && !!typed} aria-controls={id} aria-activedescendant={on && flat[sel] ? `${id}-${sel}` : undefined} autoComplete="off" spellCheck={false} placeholder="Find in GUC" title="Subjects, pages, people, files and announcements" value={q} onChange={(e) => { setQ(e.target.value); setOn(true); }} onFocus={() => setOn(true)} onBlur={() => setOn(false)} onKeyDown={key} /></label>
    {on && !!typed && <div className="gm-menu gf-menu" id={id} role="listbox" aria-label="Results" ref={list} onMouseDown={(e) => e.preventDefault()}>
      {groups.map((g) => <div key={g.label} role="group" aria-label={g.label}><p>{g.label}</p>{g.rows.map((r) => {
        const i = ++n;
        return <button key={r.key} id={`${id}-${i}`} type="button" role="option" aria-selected={i === sel} tabIndex={-1} onMouseMove={() => setAt(i)} onClick={() => run(r)}><Icon name={r.icon} size={16} /><span><b>{r.title}</b>{r.sub && <small>{r.sub}</small>}</span></button>;
      })}</div>)}
      {!flat.length && <p className="gm-none" role="status">{waiting ? "Looking…" : `Nothing matches “${typed}”.`}</p>}
    </div>}
  </div>;
}
