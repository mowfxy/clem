import { createContext, useContext, useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import type { StoredFile } from "../../core/types";
import { attachmentProblem, MAX_MAIL_BYTES, MAX_MAIL_FILES, type MailAttachment } from "../../core/guc/mail-files";
import { Icon } from "../Icons";
import { getBlob, sizeLabel, storageNamespace } from "../store";
import { SavedFilePicker } from "../files/SavedFilePicker";
import { CmsFilePicker } from "./CmsFilePicker";
import { DrivePicker } from "../drive/DrivePicker";
import { isGoogleFormat } from "../drive/drive";
import { createPortal } from "react-dom";

export const MailLibrary = createContext<{ files: StoredFile[]; spaceId: string | null; Modal: ComponentType<{ title: string; onClose: () => void; children: ReactNode }> } | null>(null);
type Source = { name: string; id?: string; file?: File };
export function MailAttachments({ files, change }: { files: MailAttachment[]; change: (files: MailAttachment[]) => void }) {
  const library = useContext(MailLibrary);
  const [source, choose] = useState(""), [error, problem] = useState(""), [loading, setLoading] = useState(false);
  const input = useRef<HTMLInputElement>(null), revision = useRef(0);
  useEffect(() => () => { revision.current++; }, []);
  if (!library) return null;
  const { Modal, spaceId } = library;
  const close = () => { revision.current++; choose(""); problem(""); setLoading(false); };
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
    } catch (e) { if (active()) { problem((e as Error).message); setLoading(false); } }
  };
  return <div className="mail-files" onKeyDown={e => { if (source) e.stopPropagation(); }}>
    <button type="button" onClick={() => choose("Upload")}><Icon name="attach" size={15} />Attach files</button>
    {files.map((f, i) => <button type="button" key={i} aria-label={"Remove " + f.name} title={f.name} onClick={() => change(files.filter((_, n) => i !== n))}>
      <span>{f.name}</span><small>{sizeLabel(f.data.length)}</small><Icon name="close" size={13} />
    </button>)}
    {source && createPortal(<Modal title="Attach files" onClose={close}>
      <div onKeyDown={e => e.stopPropagation()}>
        <div className="mail-files sources">{["Upload", "Saved files", "GUC CMS", "Google Drive"].map(s =>
          <button type="button" key={s} aria-pressed={source === s} disabled={loading} onClick={() => { choose(s); problem(""); }}>{s}</button>)}</div>
        <p className="muted" role="status">{loading ? "Adding files…" : "Up to 10 files, 10 MB total"}</p>
        {error && <p className="email-error" role="alert">{error}</p>}
        {!loading && (source === "Upload" ? <>
          <input hidden ref={input} type="file" multiple onChange={e => { void add(Array.from(e.target.files || [], file => ({ name: file.name, file }))); e.target.value = ""; }} />
          <button type="button" className="primary" onClick={() => input.current?.click()}>Choose files on this device</button>
        </> : source === "Saved files" ? <SavedFilePicker files={library.files} spaceId={spaceId} showAll attached={[]} onPick={f => void add([f])} />
          : source === "GUC CMS" ? <CmsFilePicker subjectId={spaceId} onPick={f => void add([{ id: "guc_" + f.id, name: f.name }])} />
          : <DrivePicker confirmLabel="Attach" onFiles={items => void add(items.map(f => ({ id: "drive_" + f.id, name: isGoogleFormat(f.mimeType) && !/\.pdf$/i.test(f.name) ? f.name + ".pdf" : f.name })))} />)}
      </div>
    </Modal>, document.body)}
  </div>;
}
