// The composer's + → "From GUC CMS": pick a course's file (or search every course) and it is added to the message like
// an uploaded file, so the AI reads it whole. Uses the hub's cached lists (src/guc/useGuc.ts), so it opens at once.
import { useEffect, useMemo, useState } from "react";
import { weekLabel, type HubCourse, type HubHit, type HubMaterials } from "../../core/guc/hub";
import { Icon } from "../Icons";
import { PickMenu } from "../ui/PickMenu";
import { gucPrefetch, useGuc } from "./useGuc";

export type CmsPick = { id: string; name: string; type: string };
const ext = (name: string) => (name.includes(".") ? name.split(".").pop()!.toUpperCase().slice(0, 4) : "FILE");

/** `subjectId`: the subject the chat is in, whose linked course is shown first. `busy`: the file being added now. */
export function CmsFilePicker({ subjectId, busy, onPick }: { subjectId?: string | null; busy?: string; onPick: (file: CmsPick) => void }) {
  const courses = useGuc<HubCourse[]>({ action: "gucCourses" });
  const list = useMemo(() => (courses.data || []).filter((c) => c.active), [courses.data]);
  const [course, setCourse] = useState("");
  const key = course || list.find((c) => subjectId && c.subjectId === subjectId)?.key || list.find((c) => c.materials)?.key || list[0]?.key || "";
  const mats = useGuc<HubMaterials>(key ? { action: "gucMaterials", courseId: key } : null);
  const [q, setQ] = useState(""), [dq, setDq] = useState("");
  useEffect(() => { const t = setTimeout(() => setDq(q.trim()), 180); return () => clearTimeout(t); }, [q]);
  const hits = useGuc<HubHit[]>(dq.length >= 2 ? { action: "gucSearch", query: dq } : null, { maxAge: 30_000 });
  // Warmed on hover, as in the hub, so adding it waits on a download already under way.
  const warm = (id: string) => gucPrefetch({ action: "gucFile", materialId: id }, 10 * 60_000);

  const row = (f: CmsPick, sub: string) => <button key={f.id} type="button" role="option" aria-selected={busy === f.id} disabled={!!busy} onPointerEnter={() => warm(f.id)} onFocus={() => warm(f.id)} onClick={() => onPick(f)}>
    <span className="saved-ext">{ext(f.name)}</span>
    <span className="saved-name">{f.name}</span>
    <small>{busy === f.id ? "Adding…" : sub}</small>
  </button>;

  const searching = dq.length >= 2;
  const files = searching
    ? (hits.data || []).filter((h) => h.type === "material").map((h) => row({ id: h.id, name: h.name || h.title, type: h.fileType || "" }, [h.code, h.week && weekLabel(h.week)].filter(Boolean).join(" · ")))
    : (mats.data?.weeks || []).flatMap((w) => w.items.map((m) => row({ id: m.id, name: m.name, type: m.type }, weekLabel(w.week))));
  const loading = searching ? !hits.data : !!key && !mats.data;
  const failed = courses.error || (searching ? hits.error : mats.error);

  return <div className="saved-picker cms-picker">
    <div className="saved-search"><Icon name="research" size={15} /><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search every course's files" aria-label="Search CMS files" onKeyDown={(e) => { if (e.key === "Escape" && q) { e.stopPropagation(); setQ(""); } }} /></div>
    {!searching && list.length > 1 && <PickMenu label="Course" value={key} options={list.map((c) => ({ value: c.key, label: c.code ? `${c.code} · ${c.name}` : c.name }))} onChange={(k) => k && setCourse(k)} />}
    <div className="saved-list" role="listbox" aria-label="CMS files" aria-busy={loading || undefined}>
      {files}
      {!files.length && <p className="saved-empty">{failed ? failed : loading || !courses.data ? "Loading the CMS…" : searching ? `No files match “${dq}”.` : !list.length ? "No courses this term yet. They show up after your next GUC check." : "No files in this course yet."}</p>}
    </div>
  </div>;
}
