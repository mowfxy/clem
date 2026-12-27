// The GUC hub's Mail tab: the person's university mailbox, read live from GUC's Exchange (desktop/engine/mailbox.ts).
// Every folder, every page and the search come from there when asked for, and nothing is saved on this PC: what is on
// screen lives in this file's memory only. What Clem itself reads from mail is the sync's (desktop/engine/guc-mail.ts)
// and has nothing to do with this page.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { del } from "idb-keyval";
import type { MailFile, MailFolder, MailOpen, MailPage, MailRow } from "../../core/guc/mailbox";
import type { HubOverview } from "../../core/guc/hub";
import type { StoredFile } from "../../core/types";
import { desktop } from "../desktop/bridge";
import { Icon } from "../Icons";
import { FileGlyph } from "../files/FileGlyph";
import { download, getBlob, storageNamespace } from "../store";
import { EmptyState } from "../ui/Calm";
import { PickMenu } from "../ui/PickMenu";
import { Problem, scrollerOf, Skeleton, VList } from "./GucHub";
import { compose } from "./draft";
import { gucAsk, gucCache, gucPatch } from "./useGuc";

const ROW = 78, REFRESH_MS = 60_000;
const clean = (e: unknown) => String((e as Error)?.message || e || "").replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, "");
const nameOf = (person: string) => person.replace(/\s*<[^>]+>$/, "");
const size = (n: number) => !n ? "" : n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${(n / 1e6).toFixed(1)} MB`;
/** Today's mail by its time, this year's by its day, older with the year. */
function shortWhen(iso: string) {
  const d = new Date(iso), now = new Date();
  if (!Number.isFinite(d.getTime())) return "";
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return d.toLocaleDateString([], { day: "numeric", month: "short", ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}
const longWhen = (iso: string) => { const d = new Date(iso); return Number.isFinite(d.getTime()) ? d.toLocaleString([], { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : ""; };
/** An attachment for the viewer: its Exchange id, in letters a file id may hold (src/store.ts getBlob). */
const asFile = (f: MailFile): StoredFile => ({ id: "mail_" + f.id.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""), name: f.name, type: f.type, size: f.size, created: Date.now(), spaceId: null, remote: true });

/** The Inbox as last seen, in memory only, so coming back to the tab doesn't start from nothing. */
let seen: { owner: string; folders: MailFolder[]; items: MailRow[]; next?: number } | undefined;

export function Mail({ onConnect, onOpenFile, onToast }: { onConnect: () => void; onOpenFile: (file: StoredFile) => void; onToast: (message: string) => void }) {
  const owner = storageNamespace(), had = seen?.owner === owner ? seen : undefined;
  const [folders, setFolders] = useState<MailFolder[]>(had?.folders || []), [folder, setFolder] = useState("inbox");
  const [typed, setTyped] = useState(""), [query, setQuery] = useState("");
  const [items, setItems] = useState<MailRow[] | null>(had?.items || null), [next, setNext] = useState(had?.next);
  const [error, setError] = useState(""), [more, setMore] = useState(false), [marking, setMarking] = useState(false);
  const [open, setOpen] = useState<MailRow | null>(null);
  const root = useRef<HTMLDivElement>(null), scroll = useRef(0);
  // Which list is on screen: an answer for another folder or search, or an older one, is dropped.
  const list = useRef(0), failed = useRef(false), loadingMore = useRef(false);

  useEffect(() => { const t = setTimeout(() => setQuery(typed.trim().length >= 2 ? typed.trim() : ""), 450); return () => clearTimeout(t); }, [typed]);
  // Versions before 0.3.74 kept the last messages in the window's own storage.
  useEffect(() => { void del("guc-cache:" + owner + '|{"action":"gucMail"}').catch(() => {}); }, [owner]);

  const page = (offset?: number) => gucAsk<MailPage>({ action: "gucMailPage", folder, ...(offset ? { offset } : {}), ...(query ? { query } : {}) });
  const loadFolders = () => gucAsk<MailFolder[]>({ action: "gucMailFolders" }).then(setFolders, () => {});
  /** The newest page. `quiet`: a refresh behind what is shown, keeping the older pages already read. */
  const load = async (quiet = false) => {
    const mine = quiet ? list.current : ++list.current;
    if (!quiet) { setError(""); failed.current = false; }
    try {
      const got = await page();
      if (mine !== list.current) return;
      failed.current = false; setError("");
      const oldest = got.items.at(-1)?.received || "", fresh = new Set(got.items.map((m) => m.id));
      setItems((was) => {
        const older = quiet && got.next ? (was || []).filter((m) => !fresh.has(m.id) && m.received < oldest) : [];
        if (!older.length) setNext(got.next);
        return [...got.items, ...older];
      });
    } catch (e) {
      if (mine !== list.current) return;
      // A refused sign-in or a lost connection isn't asked again until the person does.
      failed.current = true;
      if (!quiet) setError(clean(e) || "Clem couldn’t open your GUC mail.");
    }
  };
  useEffect(() => { void loadFolders(); }, [owner]);
  const first = useRef(true);
  useEffect(() => {
    const quiet = first.current && !!had;
    first.current = false;
    if (!quiet) { setItems(null); setNext(undefined); }
    loadingMore.current = false; setMore(false);
    void load(quiet);
  }, [folder, query, owner]);
  useEffect(() => { if (folder === "inbox" && !query && items) seen = { owner, folders, items, next }; }, [items, next, folders]);
  // New mail shows by itself: every minute while the window is in front, and after each of Clem's own checks.
  const refresh = useRef(() => {}); refresh.current = () => { if (!document.hidden && !failed.current) { void load(true); void loadFolders(); } };
  useEffect(() => {
    const t = setInterval(() => refresh.current(), REFRESH_MS), off = desktop?.onGuc?.((p) => { if (p.phase === "done") refresh.current(); });
    return () => { clearInterval(t); off?.(); };
  }, []);

  const loadMore = async () => {
    if (next === undefined || loadingMore.current) return;
    const mine = list.current;
    loadingMore.current = true; setMore(true);
    try {
      const got = await page(next);
      if (mine !== list.current) return;
      setItems((was) => { const have = new Set((was || []).map((m) => m.id)); return [...(was || []), ...got.items.filter((m) => !have.has(m.id))]; });
      setNext(got.next);
    } catch (e) { if (mine === list.current) onToast(clean(e) || "Clem couldn’t load older messages."); }
    finally { if (mine === list.current) { loadingMore.current = false; setMore(false); } }
  };

  const show = (m: MailRow) => { scroll.current = scrollerOf(root.current)?.scrollTop || 0; setOpen(m); };
  const opened = (m: MailRow) => {
    if (m.read) return;
    setItems((was) => (was || []).map((x) => (x.id === m.id ? { ...x, read: true } : x)));
    setFolders((was) => was.map((f) => (f.id === folder ? { ...f, unread: Math.max(0, f.unread - 1) } : f)));
    void gucCache.revalidateAll((k) => k.includes('"gucOverview"'));
  };
  // Back from a message: the list where it was left. Into one: its top.
  useLayoutEffect(() => { const el = scrollerOf(root.current); if (el) el.scrollTop = open ? Math.min(el.scrollTop, root.current?.offsetTop || 0) : scroll.current; }, [open]);

  const here = folders.find((f) => f.id === folder), label = here?.name || "Inbox";
  const unread = !!here?.unread || !!items?.some((m) => !m.read);
  const readAll = async () => {
    setMarking(true);
    try {
      await gucAsk({ action: "gucMailReadAll", folder });
      setItems((was) => was && was.map((m) => ({ ...m, read: true })));
      setFolders((was) => was.map((f) => (f.id === folder ? { ...f, unread: 0 } : f)));
      if (folder === "inbox") gucPatch<HubOverview>("gucOverview", (o) => ({ ...o, counts: { ...o.counts, mail: 0 } }));
      onToast(`Everything in ${label} is marked read.`);
    } catch (e) { onToast(clean(e) || "GUC didn’t mark them read. Try again."); }
    finally { setMarking(false); }
  };

  if (open) return <div ref={root}><Message row={open} onBack={() => setOpen(null)} onOpened={() => opened(open)} onConnect={onConnect} onOpenFile={onOpenFile} onToast={onToast} /></div>;
  const sent = folder === "sentitems" || folder === "drafts";
  return <div ref={root} className="guc-mailbox">
    <div className="guc-bar">
      <label className="lib-find guc-find"><Icon name="search" size={16} /><input aria-label={`Search ${label}`} placeholder={`Search ${label}`} value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setTyped(""); else if (e.key === "Enter") setQuery(typed.trim()); }} /></label>
      <div className="guc-mail-tools">
        {folders.length > 0 && <PickMenu label="Folder" value={folder} options={folders.map((f) => ({ value: f.id, label: f.name }))} onChange={setFolder} />}
        <button type="button" className="lib-btn" disabled={marking || !unread || !!query} onClick={() => void readAll()}><Icon name="check" size={15} />{marking ? "Marking…" : "Mark all as read"}</button>
      </div>
    </div>
    {error ? <Problem message={error} onRetry={() => { setItems(null); void load(); void loadFolders(); }} onConnect={onConnect} />
      : !items ? <Skeleton rows={7} tall />
      : !items.length ? <EmptyState scene="checklist" line={query ? `Nothing in ${label} matches “${query}”.` : `${label} is empty.`} />
      : <VList key={folder + "\n" + query} label={label} items={items} keyOf={(m) => m.id} estimate={() => ROW} onEnd={() => void loadMore()} render={(m) => <button type="button" className={"guc-mail-row" + (m.read ? "" : " is-unread")} onClick={() => show(m)} aria-label={`${m.read ? "" : "Unread. "}${sent ? "To " + (m.to || "nobody yet") : nameOf(m.from)}: ${m.subject}`}>
        <span className="guc-mail-head"><b>{sent ? "To: " + (m.to || "nobody yet") : nameOf(m.from)}</b><time dateTime={m.received}>{shortWhen(m.received)}</time></span>
        <strong><span>{m.subject}</span>{m.attachments && <Icon name="attach" size={13} />}</strong>
        <small>{m.preview}</small>
      </button>} />}
    {more && <p className="guc-mail-more" role="status">Loading older messages…</p>}
  </div>;
}

function Message({ row, onBack, onOpened, onConnect, onOpenFile, onToast }: { row: MailRow; onBack: () => void; onOpened: () => void; onConnect: () => void; onOpenFile: (file: StoredFile) => void; onToast: (message: string) => void }) {
  const [mail, setMail] = useState<MailOpen | null>(null), [error, setError] = useState(""), [pictures, setPictures] = useState<"held" | "loading" | "shown">("held");
  const frame = useRef<HTMLIFrameElement>(null), back = useRef<HTMLButtonElement>(null), gone = useRef(false);
  const load = () => { setError(""); gucAsk<MailOpen>({ action: "gucMailOpen", id: row.id }).then((m) => { if (!gone.current) setMail(m); onOpened(); }, (e) => { if (!gone.current) setError(clean(e) || "Clem couldn’t open this message."); }); };
  useEffect(() => { gone.current = false; load(); back.current?.focus({ preventScroll: true }); return () => { gone.current = true; }; }, [row.id]);
  useEffect(() => { const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector("[aria-modal=true],dialog[open]")) onBack(); }; addEventListener("keydown", key); return () => removeEventListener("keydown", key); }, [onBack]);
  const showPictures = async () => {
    const held = [...(frame.current?.contentDocument?.querySelectorAll<HTMLImageElement>("img[data-src]") || [])];
    setPictures("loading");
    try {
      const got = await gucAsk<Record<string, string>>({ action: "gucMailPictures", urls: [...new Set(held.map((i) => i.dataset.src!))].slice(0, 60) });
      for (const i of held) if (got[i.dataset.src!]) { i.src = got[i.dataset.src!]; i.removeAttribute("data-src"); }
      if (!Object.keys(got).length) onToast("Those pictures couldn’t be loaded.");
      setPictures("shown");
    } catch (e) { setPictures("held"); onToast(clean(e) || "Those pictures couldn’t be loaded."); }
  };
  const save = async (f: MailFile) => { try { const blob = await getBlob(asFile(f).id); if (blob) download(blob, f.name); } catch (e) { onToast(clean(e) || "This attachment could not be downloaded."); } };
  const sender = /<([^<>\s]+@[^<>\s]+)>$/.exec(mail?.from || "")?.[1];
  return <article className="guc-message" aria-label={row.subject}>
    <div className="guc-bar"><button ref={back} type="button" className="lib-btn guc-message-back" onClick={onBack}><Icon name="arrow" size={15} />Back</button>{sender && <button type="button" className="lib-btn" onClick={() => compose({ name: nameOf(mail!.from), email: sender }, /^re:/i.test(row.subject) ? row.subject : "Re: " + row.subject, { item: row.id, from: nameOf(mail!.from), subject: row.subject })}><Icon name="undo" size={15} />Reply</button>}</div>
    <header>
      <h2>{row.subject}</h2>
      <p><b>{nameOf(mail?.from || row.from)}</b><span>{/<([^>]+)>$/.exec(mail?.from || row.from)?.[1]}</span><time dateTime={row.received}>{longWhen(row.received)}</time></p>
      {mail && <People label="To" people={mail.to} />}{mail && <People label="Cc" people={mail.cc} />}{mail?.bcc && <People label="Bcc" people={mail.bcc} />}
    </header>
    {mail && mail.files.length > 0 && <ul className="guc-message-files" aria-label="Attachments">{mail.files.map((f) => <li key={f.id}>
      <button type="button" onClick={() => onOpenFile(asFile(f))} title={f.name}><FileGlyph file={asFile(f)} size={24} /><span>{f.name}</span><small>{size(f.size)}</small></button>
      <button type="button" className="guc-message-save" aria-label={`Download ${f.name}`} title="Download" onClick={() => void save(f)}><Icon name="download" size={15} /></button>
    </li>)}</ul>}
    {mail && mail.remote > 0 && pictures !== "shown" && <div className="guc-message-held"><span>Pictures from other sites are hidden. Loading them tells the sender you opened this.</span><button type="button" className="lib-btn" disabled={pictures === "loading"} onClick={() => void showPictures()}>{pictures === "loading" ? "Loading…" : "Show pictures"}</button></div>}
    {error ? <Problem message={error} onRetry={load} onConnect={onConnect} /> : !mail ? <Skeleton rows={5} /> : mail.html ? <Body html={mail.html} frame={frame} onToast={onToast} onBack={onBack} /> : <p className="guc-message-none">This message has no text.</p>}
  </article>;
}

/** Who it went to, on one line; a long list opens on a click. */
function People({ label, people }: { label: string; people: string[] }) {
  const [every, setEvery] = useState(false);
  if (!people.length) return null;
  const shown = every ? people : people.slice(0, 4);
  return <p className="guc-message-people"><span>{label}</span><span>{shown.map(nameOf).join(", ")}{people.length > shown.length && <button type="button" onClick={() => setEvery(true)}>and {people.length - shown.length} more</button>}</span></p>;
}

// The message's own page: it may run no scripts (the frame's sandbox), load nothing from the web, and go nowhere. Email
// is written for white paper, so it gets that in both themes, as in Outlook.
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><style>
html{color-scheme:light;background:#fff}body{margin:0;padding:0;overflow-x:auto;overflow-y:hidden}#m{padding:22px 24px;font:15px/1.55 "Segoe UI",system-ui,sans-serif;color:#1f1f1d;overflow-wrap:break-word;box-sizing:border-box}
img{max-width:100%}img:not([width]):not([style*=width]){height:auto}img[data-src]{display:none}a{color:#0b5cad;cursor:pointer}blockquote{margin:0 0 0 4px;padding-left:12px;border-left:2px solid #d8d6cf}pre{white-space:pre-wrap}</style></head><body><div id="m">`;

function Body({ html, frame, onToast, onBack }: { html: string; frame: RefObject<HTMLIFrameElement | null>; onToast: (message: string) => void; onBack: () => void }) {
  const [height, setHeight] = useState(160), watch = useRef<ResizeObserver | null>(null);
  useEffect(() => () => watch.current?.disconnect(), []);
  const ready = () => {
    const doc = frame.current?.contentDocument, body = doc?.getElementById("m");
    if (!doc || !body) return;
    // As tall as the message, so the page has one scroll; a wide table scrolls sideways inside it.
    const fit = () => setHeight(Math.ceil(Math.max(body.getBoundingClientRect().height, body.scrollHeight)) + (doc.body.scrollWidth > doc.body.clientWidth ? 16 : 0));
    fit(); watch.current?.disconnect(); watch.current = new ResizeObserver(fit); watch.current.observe(body);
    // A link opens in the person's browser (an address in their mail app); one within the message scrolls to its place.
    const follow = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a[href],area[href]"), to = a?.getAttribute("href");
      if (!to || (e.type === "auxclick" && e.button !== 1)) return;
      e.preventDefault();
      if (to.startsWith("#")) { const at = decodeURIComponent(to.slice(1)); (doc.getElementById(at) || doc.getElementsByName(at)[0])?.scrollIntoView({ block: "start" }); return; }
      gucAsk({ action: "gucMailLink", url: to }).catch((x) => onToast(clean(x) || "This link couldn’t be opened."));
    };
    doc.addEventListener("click", follow); doc.addEventListener("auxclick", follow);
    doc.addEventListener("keydown", (e) => { if (e.key === "Escape") onBack(); });
  };
  return <iframe ref={frame} className="guc-message-body" title="Message" sandbox="allow-same-origin" srcDoc={PAGE + html + "</div></body></html>"} style={{ height }} onLoad={ready} />;
}
