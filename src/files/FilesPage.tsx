import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Space, StoredFile } from "../../core/types";
import { Icon } from "../Icons";
import { YouTubeLogo } from "../BrandLogos";
import { PageHead, EmptyState } from "../ui/Calm";
import { PickMenu } from "../ui/PickMenu";
import { shortWhen, daysAgo } from "../ui/when";
import { sizeLabel } from "../store";
import { FileGlyph } from "./FileGlyph";
import { RenameField, PencilIcon } from "./RenameField";
import { StorageSummary, kinds, kindOf, type FileKind } from "./StorageSummary";
import { VideoThumb } from "./SaveVideo";
import { captionsLabel, durationLabel, readsLive, shownName, watchUrl } from "./saved-video";
import "./files-page.css";

type Sort = "newest" | "oldest" | "name" | "size";
type View = "list" | "grid";
/** Files drawn at once; more come as the list is scrolled. */
const PAGE = 120;
const remembered = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => { try { const v = localStorage.getItem(key) as T; return allowed.includes(v) ? v : fallback; } catch { return fallback; } };
const remember = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch {} };
const when = (f: StoredFile) => f.updated || f.created;

/** "Today", "Yesterday", "Earlier this week", then each month: the headings newest-first files fall under. */
export function period(t: number, now = Date.now()) {
  const days = daysAgo(t, now);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return "Earlier this week";
  const d = new Date(t), n = new Date(now);
  if (d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth()) return "Earlier this month";
  return d.toLocaleDateString(undefined, { month: "long", ...(d.getFullYear() !== n.getFullYear() ? { year: "numeric" } : {}) });
}

export type FilesPageActions = {
  onUpload: () => void;
  onSaveVideo: () => void;
  onOpen: (file: StoredFile) => void;
  onRename: (file: StoredFile, name: string) => void;
  onDownload: (file: StoredFile) => void;
  onDelete: (file: StoredFile) => void;
  /** Deletes several files after asking once (`all`: every file, the Clear all button); true when they went. */
  onDeleteMany: (files: StoredFile[], all?: boolean) => Promise<boolean>;
  /** Starts a chat with the file attached, in its subject or project. */
  onAsk: (file: StoredFile) => void;
};

/** Every file the person keeps, in one place: find one by name, kind or where it lives, as a list or as cards. */
export function FilesPage({ files, spaces, folders, actions }: { files: StoredFile[]; spaces: Space[]; folders?: ReactNode; actions: FilesPageActions }) {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<FileKind | "all">(() => remembered("clem-file-kind", ["all", ...kinds.map((k) => k.id)] as (FileKind | "all")[], "all"));
  const [sort, setSort] = useState<Sort>(() => remembered("clem-file-sort", ["newest", "oldest", "name", "size"] as const, "newest"));
  const [view, setView] = useState<View>(() => remembered("clem-file-view", ["list", "grid"] as const, "list"));
  const [place, setPlace] = useState("all");
  const [renaming, setRenaming] = useState<string | null>(null);
  useEffect(() => remember("clem-file-sort", sort), [sort]);
  useEffect(() => remember("clem-file-kind", kind), [kind]);
  useEffect(() => remember("clem-file-view", view), [view]);

  const spaceName = (f: StoredFile) => spaces.find((s) => s.id === f.spaceId)?.name || "Personal";
  const counts = useMemo(() => { const c = new Map<FileKind, number>(); for (const f of files) { const k = kindOf(f); c.set(k, (c.get(k) || 0) + 1); } return c; }, [files]);
  // Places that hold files, for the "Where" menu; a place whose files are all gone resets to everywhere.
  const places = useMemo(() => [...new Set(files.map((f) => f.spaceId || ""))].map((id) => ({ value: id || "personal", label: id ? spaces.find((s) => s.id === id)?.name || "Personal" : "Personal" })).sort((a, b) => a.label.localeCompare(b.label)), [files, spaces]);
  const shownKind = kind !== "all" && counts.has(kind) ? kind : "all";
  const shownPlace = place === "all" || places.some((p) => p.value === place) ? place : "all";
  const q = query.trim().toLowerCase();
  const shown = files
    .filter((f) => (shownKind === "all" || kindOf(f) === shownKind) && (shownPlace === "all" || (f.spaceId || "personal") === shownPlace))
    .filter((f) => !q || f.name.toLowerCase().includes(q) || spaceName(f).toLowerCase().includes(q) || (f.video?.channel || "").toLowerCase().includes(q) || (f.video?.playlist?.title || "").toLowerCase().includes(q))
    .sort((a, b) => sort === "name" ? shownName(a).localeCompare(shownName(b), undefined, { numeric: true, sensitivity: "base" }) : sort === "size" ? b.size - a.size : sort === "oldest" ? when(a) - when(b) : when(b) - when(a));
  // By date, files fall under "Today", "Yesterday"…; by name or size they are one list.
  const groups = useMemo(() => {
    if (sort === "name" || sort === "size") return [{ label: "", files: shown }];
    const out: { label: string; files: StoredFile[] }[] = [];
    for (const f of shown) { const label = period(when(f)); const last = out[out.length - 1]; if (last?.label === label) last.files.push(f); else out.push({ label, files: [f] }); }
    return out;
  }, [shown, sort]);
  // A semester of files is drawn a screenful at a time: the rest follow as the end of the list comes near.
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => setLimit(PAGE), [q, sort, shownKind, shownPlace, view]);
  const end = useRef<HTMLDivElement>(null), more = shown.length > limit;
  useEffect(() => {
    if (!more || !end.current) return;
    const seen = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) setLimit((n) => n + PAGE); }, { rootMargin: "800px" });
    seen.observe(end.current);
    return () => seen.disconnect();
  }, [more, limit]);
  let room = limit;
  const drawn = groups.map((g) => { const files = g.files.slice(0, Math.max(0, room)); room -= g.files.length; return { label: g.label, total: g.files.length, files }; });

  // Select mode: pressing a file ticks it. Only files the filters show count, so nothing out of sight is deleted.
  const [selecting, setSelecting] = useState(false), [picked, setPicked] = useState<Set<string>>(new Set());
  const chosen = selecting ? shown.filter((f) => picked.has(f.id)) : [], allChosen = shown.length > 0 && chosen.length === shown.length;
  const stopSelecting = () => { setSelecting(false); setPicked(new Set()); };
  const pick = (f: StoredFile) => setPicked((p) => { const next = new Set(p); if (!next.delete(f.id)) next.add(f.id); return next; });
  const open = (f: StoredFile) => selecting ? pick(f) : actions.onOpen(f);
  const removeMany = async (list: StoredFile[], all?: boolean) => { if (await actions.onDeleteMany(list, all)) stopSelecting(); };
  const tick = (f: StoredFile) => selecting && <input type="checkbox" className="fx-tick" aria-label={`Select ${shownName(f)}`} checked={picked.has(f.id)} onChange={() => pick(f)} />;

  const rename = (f: StoredFile, name: string) => { setRenaming(null); actions.onRename(f, f.video && !/\.md$/i.test(name) ? name + ".md" : name); };
  const meta = (f: StoredFile) => <>
    <span className="fx-place">{spaceName(f)}</span>
    {f.video ? <>
      {f.video.channel && <span>{f.video.channel}</span>}
      <span className={`fx-captions ${f.video.captions}`}>{captionsLabel(f.video)}</span>
    </> : <span>{sizeLabel(f.size)}</span>}
    <time dateTime={new Date(when(f)).toISOString()} title={new Date(when(f)).toLocaleString()}>{f.updated ? "edited " : ""}{shortWhen(when(f))}</time>
  </>;
  const tools = (f: StoredFile) => <div className="fx-tools">
    {f.video && <a className="icon-button" href={watchUrl(f.video.id)} target="_blank" rel="noreferrer" aria-label={`Watch ${shownName(f)} on YouTube`} title="Watch on YouTube"><Icon name="external" size={17} /></a>}
    <button className="icon-button" aria-label={`Ask about ${shownName(f)}`} title="Ask about it" onClick={() => actions.onAsk(f)}><Icon name="chat" size={17} /></button>
    <button className="icon-button" aria-label={`Rename ${shownName(f)}`} title="Rename" onClick={() => setRenaming(f.id)}><PencilIcon size={16} /></button>
    <button className="icon-button" aria-label={`Download ${shownName(f)}`} title={f.video && !readsLive(f.video) ? "Download transcript" : "Download"} onClick={() => actions.onDownload(f)}><Icon name="download" size={18} /></button>
    <button className="icon-button" aria-label={`Delete ${shownName(f)}`} title="Delete" onClick={() => actions.onDelete(f)}><Icon name="trash" size={17} /></button>
  </div>;
  const name = (f: StoredFile) => renaming === f.id
    ? <RenameField name={shownName(f)} onSave={(n) => rename(f, n)} onCancel={() => setRenaming(null)} />
    : <button className="fx-name" onClick={() => open(f)} title={shownName(f)}>{shownName(f)}</button>;

  return <div className="page lib files-page">
    <PageHead title="Files" line="Everything you’ve added, kept on this PC.">
      <button className="lib-btn fx-youtube" aria-label="Save from YouTube" title="Save from YouTube" onClick={actions.onSaveVideo}><YouTubeLogo size={18} /></button>
      <button className="lib-btn strong" onClick={actions.onUpload}><Icon name="plus" size={16} />Upload</button>
    </PageHead>
    {files.length > 0 && <StorageSummary files={files} />}
    {folders}
    {files.length > 0 && <>
      <div className="fx-bar">
        <label className="fx-find">
          <Icon name="research" size={17} />
          <input aria-label="Search files" placeholder="Find a file, subject or channel…" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape" && query) { e.preventDefault(); setQuery(""); } }} />
        </label>
        {places.length > 1 && <span className="fx-pick"><PickMenu label="Where" value={shownPlace} onChange={setPlace} options={[{ value: "all", label: "Everywhere" }, ...places]} /></span>}
        <span className="fx-pick"><PickMenu label="Sort files" value={sort} onChange={setSort} options={[{ value: "newest", label: "Newest first" }, { value: "oldest", label: "Oldest first" }, { value: "name", label: "Name" }, { value: "size", label: "Largest first" }]} /></span>
        <span className="fx-views" role="group" aria-label="View">
          <button type="button" className="icon-button" aria-label="List" aria-pressed={view === "list"} onClick={() => setView("list")}><Icon name="list" size={17} /></button>
          <button type="button" className="icon-button" aria-label="Cards" aria-pressed={view === "grid"} onClick={() => setView("grid")}><Icon name="grid" size={17} /></button>
        </span>
        <span className="fx-views" role="group" aria-label="Manage files">
          <button type="button" className="icon-button" aria-label="Select files" title="Select files" aria-pressed={selecting} onClick={() => { if (selecting) stopSelecting(); else { setRenaming(null); setSelecting(true); } }}><Icon name="select" size={17} /></button>
          <button type="button" className="icon-button" aria-label="Clear all files" title="Clear all files" onClick={() => void removeMany(files, true)}><Icon name="trash" size={17} /></button>
        </span>
      </div>
      {selecting && <div className="fx-picked" role="toolbar" aria-label="Selected files">
        <strong role="status">{chosen.length} selected</strong>
        <button type="button" className="lib-btn" disabled={!shown.length} onClick={() => setPicked(allChosen ? new Set() : new Set(shown.map((f) => f.id)))}>{allChosen ? "Select none" : "Select all"}</button>
        <button type="button" className="lib-btn" disabled={!chosen.length} onClick={() => void removeMany(chosen)}><Icon name="trash" size={15} />Delete</button>
        <button type="button" className="lib-btn" onClick={stopSelecting}>Cancel</button>
      </div>}
      {counts.size > 1 && <div className="files-kinds" role="group" aria-label="Show">
        <button type="button" aria-pressed={shownKind === "all"} onClick={() => setKind("all")}>All<small>{files.length}</small></button>
        {kinds.filter((k) => counts.has(k.id)).map((k) => <button type="button" key={k.id} aria-pressed={shownKind === k.id} onClick={() => setKind(k.id)}>{k.id === "video" && <YouTubeLogo size={13} />}{k.label}<small>{counts.get(k.id)}</small></button>)}
      </div>}
      {!shown.length && <p className="files-none" role="status">No files match{q ? ` “${query.trim()}”` : ""}{shownKind !== "all" ? ` in ${kinds.find((k) => k.id === shownKind)?.label}` : ""}.<button type="button" onClick={() => { setQuery(""); setKind("all"); setPlace("all"); }}>Show all files</button></p>}
      {drawn.filter((g) => g.files.length).map((g) => <section key={g.label || "all"} className="fx-group" aria-label={g.label || "Files"}>
        {g.label && <h2 className="fx-group-title">{g.label}<span>{g.total}</span></h2>}
        {view === "list" ? <div className="fx-list">
          {g.files.map((f) => <div className={`fx-row${f.video ? " is-video" : ""}${selecting && picked.has(f.id) ? " picked" : ""}`} key={f.id}>
            {tick(f)}<button className="fx-lead" tabIndex={-1} aria-hidden="true" onClick={() => open(f)}>{f.video ? <VideoThumb id={f.video.id} duration={durationLabel(f.video.durationSec)} /> : <FileGlyph file={f} size={32} />}</button>
            <div className="fx-main">{name(f)}<small className="fx-meta">{meta(f)}</small></div>
            {!selecting && tools(f)}
          </div>)}
        </div> : <div className="fx-grid">
          {g.files.map((f) => <article className={`fx-card${f.video ? " is-video" : ""}${selecting && picked.has(f.id) ? " picked" : ""}`} key={f.id}>
            {tick(f)}<button className="fx-cover" onClick={() => open(f)} aria-label={`${selecting ? "Select" : "Open"} ${shownName(f)}`}>{f.video ? <VideoThumb id={f.video.id} duration={durationLabel(f.video.durationSec)} /> : <FileGlyph file={f} size={46} />}</button>
            <div className="fx-main">{name(f)}<small className="fx-meta">{meta(f)}</small></div>
            {!selecting && tools(f)}
          </article>)}
        </div>}
      </section>)}
      {more && <div ref={end} className="fx-more" aria-hidden="true" />}
    </>}
    {!files.length && <EmptyState scene="folder" line="No files yet. Upload a file, or save a YouTube video to ask Clem about.">
      <button className="lib-btn fx-youtube" aria-label="Save from YouTube" title="Save from YouTube" onClick={actions.onSaveVideo}><YouTubeLogo size={18} /></button>
      <button className="lib-btn strong" onClick={actions.onUpload}><Icon name="plus" size={16} />Upload files</button>
    </EmptyState>}
  </div>;
}
