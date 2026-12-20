import { useContext, useEffect, useState } from "react";
import type { EmailCard } from "../../core/guc/cards";
import type { HubFile } from "../../core/guc/hub";
import { attachmentProblem, mailName, MAX_MAIL_BYTES, type MailAttachment } from "../../core/guc/mail-files";
import { getBlob, storageNamespace } from "../store";
import { MailLibrary } from "./MailAttachments";
import { gucAsk } from "./useGuc";

type Reference = NonNullable<EmailCard["attachments"]>[number];
type Result = { file: MailAttachment } | { error: string };

// Only IDs and optional outgoing names survive in the conversation. Resolve names and bytes through the current account, never through a
// model-supplied path, URL or display name. A missing or oversized attachment must never silently drop out.
export function useEmailFiles(refs: Reference[]) {
  const library = useContext(MailLibrary);
  const owner = storageNamespace();
  const [attempt, retry] = useState(0);
  const key = JSON.stringify([owner, attempt, refs.map(r => [r.source, r.id])]);
  const [loaded, setLoaded] = useState<{ key: string; results: Result[] }>();
  useEffect(() => {
    if (!refs.length) { setLoaded(undefined); return; }
    let cancelled = false;
    const active = () => !cancelled && owner === storageNamespace();
    void (async () => {
      const results: Result[] = [], seen = new Set<string>();
      let remaining = MAX_MAIL_BYTES;
      for (const ref of refs) {
        if (!active()) return;
        try {
          const cms = ref.source === "cms";
          const id = cms ? "guc_" + ref.id : ref.id;
          if (seen.has(id)) throw Error("Duplicate attachment");
          seen.add(id);
          const meta = cms ? await gucAsk<HubFile>({ action: "gucFile", materialId: ref.id }) : library?.files.find(f => f.id === id);
          if (!active()) return;
          if (!meta) throw Error("File unavailable");
          if (meta.size > remaining) throw Error("Attachments exceed 10 MB");
          const blob = await getBlob(id);
          if (!active()) return;
          if (!blob) throw Error("File unavailable");
          if (blob.size > remaining) throw Error("Attachments exceed 10 MB");
          const file = { name: meta.name, type: meta.type || blob.type, data: new Uint8Array(await blob.arrayBuffer()) };
          const problem = attachmentProblem([file]);
          if (problem) throw Error(problem);
          remaining -= blob.size;
          results.push({ file });
        } catch (e) {
          results.push({ error: (e as Error).message || "File unavailable" });
        }
      }
      if (active()) setLoaded({ key, results });
    })();
    return () => { cancelled = true; };
  }, [key]);
  const results = (loaded?.key === key ? loaded.results : []).map((result, i) => {
    if ("error" in result) return result;
    const originalName = result.file.name;
    const name = mailName(originalName, refs[i].name);
    return { file: { ...result.file, originalName, name: name || originalName }, invalid: !name };
  });
  const files = results.flatMap(r => "file" in r ? [r.file] : []);
  return { results, files, ready: files.length === refs.length && !results.some(r => "invalid" in r && r.invalid), retry: () => retry(n => n + 1) };
}
