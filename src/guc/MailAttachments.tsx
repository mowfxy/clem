import { createContext, useContext, useId, useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import type { StoredFile } from "../../core/types";
import { attachmentProblem, mailName, MAX_MAIL_BYTES, MAX_MAIL_FILES, type MailAttachment } from "../../core/guc/mail-files";
import { Icon } from "../Icons";
import { getBlob, sizeLabel, storageNamespace } from "../store";
import { SavedFilePicker } from "../files/SavedFilePicker";
import { CmsFilePicker } from "./CmsFilePicker";
import { DrivePicker } from "../drive/DrivePicker";
import { isGoogleFormat } from "../drive/drive";
import { createPortal } from "react-dom";

export const MailLibrary = createContext<{ files: StoredFile[]; spaceId: string | null; Modal: ComponentType<{ title: string; onClose: () => void; children: ReactNode }> } | null>(null);
type Source = { name: string; id?: string; file?: File };
type Selection = { files: MailAttachment[]; change: (files: MailAttachment[]) => void; loading: boolean };

export function MailFileChip({ file, source, disabled, rename, remove }: {
  file: MailAttachment; source?: string; disabled: boolean; rename: (name: string) => void; remove: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const original = file.originalName || file.name;
  return <div className="mail-chip">
    {editing ? <input autoFocus aria-label={"Rename " + file.name} defaultValue={file.name} maxLength={255}
      onFocus={e => e.target.setSelectionRange(0, file.name.lastIndexOf(".") > 0 ? file.name.lastIndexOf(".") : file.name.length)}
      onKeyDown={e => {
        e.stopPropagation();
        if (e.key === "Escape") { e.preventDefault(); e.currentTarget.value = file.name; setEditing(false); }
        if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); }
      }}
      onChange={e => e.target.setCustomValidity(mailName(original, e.target.value) ? "" : "Use a valid filename and keep the original extension.")}
      onBlur={e => {
        const name = mailName(original, e.target.value);
        if (name === null) { e.target.value = file.name; e.target.reportValidity(); setEditing(false); return; }
        setEditing(false);
        if (name !== file.name) rename(name);
      }} /> :
      <button type="button" disabled={disabled} title={"Rename " + file.name} aria-label={"Rename " + file.name} onClick={() => setEditing(true)}>
        <span>{file.name}</span><Icon name="rename" size={13} />
      </button>}
    <small title={original}>{[source, original !== file.name ? original : "", sizeLabel(file.data.length)].filter(Boolean).join(" / ")}</small>
    <button type="button" disabled={disabled} title="Remove" aria-label={"Remove " + file.name} onClick={remove}><Icon name="close" size={13} /></button>
  </div>;
}

export function MailFiles({ files, change, loading }: Selection) {
  if (!files.length && !loading) return null;
  return <div className="mail-files">
    {files.map((file, i) => <MailFileChip key={i} file={file} disabled={loading}
      rename={name => change(files.map((f, n) => i === n ? { ...f, originalName: f.originalName || f.name, name } : f))}
      remove={() => change(files.filter((_, n) => i !== n))} />)}
    {loading && <small role="status">Adding files…</small>}
  </div>;
}

export function MailAttachments({ files, change, loading, setLoading, disabled, onError }: Selection & {
  setLoading: (loading: boolean) => void; disabled: boolean; onError: (message: string) => void;
}) {
  const library = useContext(MailLibrary);
  const [source, choose] = useState(""), [error, problem] = useState("");
  const id = useId(), menu = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null), revision = useRef(0);
  useEffect(() => () => { revision.current++; setLoading(false); }, [setLoading]);
  if (!library) return null;
  const { Modal, spaceId } = library;
  const close = () => { revision.current++; choose(""); problem(""); setLoading(false); };
  const select = (title?: string) => {
    menu.current?.hidePopover();
    if (title) choose(title);
    else input.current?.click();
  };
  // Native popovers stay above the clipped chat card and dismiss on Escape or a click outside.
  const place = () => {
    const el = menu.current, box = trigger.current?.getBoundingClientRect();
    if (!el || !box || el.matches(":popover-open")) return;
    el.style.visibility = "hidden"; el.style.display = "block";
    const width = el.offsetWidth, height = el.offsetHeight;
    el.style.visibility = el.style.display = "";
    el.style.left = Math.max(8, Math.min(box.left, innerWidth - width - 8)) + "px";
    el.style.top = (box.top > height + 14 ? box.top - height - 6 : box.bottom + 6) + "px";
  };
  const add = async (items: Source[]) => {
    if (loading || !items.length) return;
    const job = ++revision.current, owner = storageNamespace();
    const active = () => job === revision.current && owner === storageNamespace();
    setLoading(true); problem("");
    try {
      if (items.length + files.length > MAX_MAIL_FILES) throw Error("Attach up to 10 files.");
      const next = [...files];
      let total = files.reduce((n, f) => n + f.data.length, 0);
      for (const item of items) {
        if (!active()) return;
        const blob = item.file || await getBlob(item.id!);
        if (!blob) throw Error("Could not open " + item.name);
        if ((total += blob.size) > MAX_MAIL_BYTES) throw Error("Attachments must total 10 MB or less.");
        next.push({ name: item.name, type: blob.type, data: new Uint8Array(await blob.arrayBuffer()) });
      }
      const wrong = attachmentProblem(next);
      if (wrong) throw Error(wrong);
      if (active()) { change(next); close(); }
    } catch (e) {
      if (!active()) return;
      setLoading(false);
      const message = (e as Error).message || "That file could not be attached.";
      if (source) problem(message);
      else onError(message);
    }
  };
  return <>
    <button type="button" ref={trigger} className="gm-icon icon-button mail-add" aria-label="Add attachment" title="Add attachment"
      disabled={disabled || loading} popoverTarget={id} onClick={place}
      onKeyDown={e => { if (e.key === "Escape" && menu.current?.matches(":popover-open")) e.stopPropagation(); }}>
      <Icon name="plus" size={19} />
    </button>
    <input hidden ref={input} type="file" multiple onChange={e => { void add(Array.from(e.target.files || [], file => ({ name: file.name, file }))); e.target.value = ""; }} />
    {createPortal(<div id={id} ref={menu} popover="auto" className="chat-options history-filter-menu mail-add-menu"
      onToggle={e => { if (e.currentTarget.matches(":popover-open")) e.currentTarget.querySelector("button")?.focus({ preventScroll: true }); }}
      onKeyDown={e => e.stopPropagation()}>
      <button type="button" onClick={() => select()}>Upload files</button>
      <button type="button" onClick={() => select("Add from Drive")}>Add from Drive</button>
      <button type="button" onClick={() => select("Add from GUC CMS")}>Add from GUC CMS</button>
      <button type="button" onClick={() => select("Choose a saved file")}>Choose a saved file</button>
    </div>, document.body)}
    {source && createPortal(<Modal title={source} onClose={close}>
      <div onKeyDown={e => e.stopPropagation()}>
        {error && <p className="email-error" role="alert">{error}</p>}
        {loading ? <p role="status">Adding files…</p> : source === "Choose a saved file" ? <SavedFilePicker files={library.files} spaceId={spaceId} showAll attached={[]} onPick={f => void add([f])} />
          : source === "Add from GUC CMS" ? <CmsFilePicker subjectId={spaceId} onPick={f => void add([{ id: "guc_" + f.id, name: f.name }])} />
          : <DrivePicker confirmLabel="Attach" onFiles={items => void add(items.map(f => ({ id: "drive_" + f.id, name: isGoogleFormat(f.mimeType) && !/\.pdf$/i.test(f.name) ? f.name + ".pdf" : f.name })))} />}
      </div>
    </Modal>, document.body)}
  </>;
}
