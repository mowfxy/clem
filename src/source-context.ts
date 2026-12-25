import { get, set } from "idb-keyval";
import { extractFiles } from "./documents";
import { OCR_PENDING } from "./desktop/ocr";
import { loadEdits } from "./document-state";
import { fileIndex, sourceExcerpts } from "../core/source-context";
import { distinctNames } from "../core/file-tools";
import type { StoredFile } from "../core/types";
import { contextBudget } from "../core/context-budget";
/** Files being read ahead of a message, by cache key and stamp. */
const reading = new Map<string, Promise<string>>();
const readOnce = new Set<string>();
/** `work`, given up on (not stopped) when `signal` aborts. */
const stoppable = <T,>(work: Promise<T>, signal?: AbortSignal) => !signal ? work : new Promise<T>((done, fail) => {
  const stop = () => fail(signal.reason);
  if (signal.aborted) return stop();
  signal.addEventListener("abort", stop, { once: true });
  work.then(done, fail).finally(() => signal.removeEventListener("abort", stop));
});
/** Reads the files a message being typed will need, one after another, so sending it doesn't wait for them. Each version
 *  of a file is tried once: one that cannot be read, or a scan still being read, is left to the message itself. */
export async function readAhead(files: StoredFile[], owner: string) {
  for (const file of files) try {
    const stamp = await textStamp(file), key = `clem-source:${owner}:${file.id}`, id = key + stamp;
    if (readOnce.has(id)) continue;
    readOnce.add(id);
    if ((await get<{ stamp?: string }>(key))?.stamp === stamp) continue;
    const work = extractFiles([file]).then(async (text) => { if (!text.includes(OCR_PENDING)) await set(key, { stamp, text }); return text; });
    reading.set(id, work);
    await work.finally(() => reading.delete(id));
  } catch { /* the message reads it, and says so when it cannot */ }
}
// "v2": PDFs now carry their bookmarks and keep the text of very long ones, so texts read before are read again.
const textStamp = async (file: StoredFile) => `v2:${(await loadEdits(file)).revision}:${file.size}:${file.updated || file.created}`;
/** The text kept for a file, when it is still that of this version of it. */
const keptText = async (file: StoredFile, owner: string) => {
  const [stamp, kept] = await Promise.all([textStamp(file), get<{ stamp?: string; text: string }>(`clem-source:${owner}:${file.id}`)]);
  return kept?.stamp === stamp ? kept.text : undefined;
};
/** Reads a stored file's text once, then reuses it until the file (or its saved edits) changes.
 *  The cache is keyed on the edit revision and the file's size and update time, so any overwrite of the file refreshes it. */
export async function cachedFileText(file: StoredFile, owner: string, signal?: AbortSignal) {
  const stamp = await textStamp(file),
    key = `clem-source:${owner}:${file.id}`;
  const cached = await get<{ stamp?: string; text: string }>(key);
  if (cached?.stamp === stamp) return cached.text;
  // Being read already, while the message was typed (readAhead): this takes that reading instead of starting it again.
  const started = reading.get(key + stamp);
  if (started) return await stoppable(started, signal);
  const text = await extractFiles([file], signal);
  // A scan still being read (OCR_PENDING) is not kept: the next request reads its next part.
  if (!text.includes(OCR_PENDING)) await set(key, { stamp, text });
  return text;
}
/** Characters of the files a request is not about (earlier in the chat, the rest of the subject): their best passages;
 *  the model reads the rest with its file tools (core/source-context.ts sourceExcerpts). */
export const OTHER_FILES = 24_000;
/** The text of the given files for one request. `focus` (files attached to this message or open beside the
 *  chat) get the largest share when everything cannot be sent whole, then `related` (used earlier in the chat).
 *  `index`: the files as a list only (core/source-context.ts fileIndex), for a request whose model has the file tools. */
export async function localSourceContext(
  files: StoredFile[],
  query: string,
  owner: string,
  signal?: AbortSignal,
  { focus = [], related = [], budget = contextBudget().sources, library, whole = [], others = OTHER_FILES, index = false }: { focus?: string[]; related?: string[]; budget?: number; library?: { name: string; text: string }[]; whole?: string[]; others?: number; index?: boolean } = {},
) {
  const sources: { name: string; text: string; id: string }[] = [], skipped: string[] = [];
  // Texts already kept are fetched together; a file still to be read is read in its turn, as the reading is heavy.
  const kept = await Promise.all(files.map((file) => keptText(file, owner).catch(() => undefined)));
  for (const [i, file] of files.entries()) {
    signal?.throwIfAborted();
    // One unreadable source (a video, a scanned PDF, an oversized file) must not block the others.
    try {
      const text = kept[i] ?? await cachedFileText(file, owner, signal);
      if (!text.trim()) { skipped.push(file.name); continue; }
      sources.push({ name: file.name, text, id: file.id });
    } catch (e) {
      if (signal?.aborted) throw e;
      skipped.push(file.name);
    }
  }
  // Same-named files get distinct names, so the index, citations and file tools can tell them apart.
  const named = distinctNames(sources);
  // The whole text goes along too, so the model can read what did not fit (core/file-tools.ts).
  library?.push(...named.map(({ name, text }) => ({ name, text })));
  if (index) {
    const at = (ids: string[]) => named.flatMap((s, i) => (ids.includes(s.id) ? [i] : []));
    const list = fileIndex(named, at(focus), at(related.filter((id) => !focus.includes(id))));
    return skipped.length ? `${list}\n(Could not read: ${skipped.join(", ")}.)`.trim() : list;
  }
  // PDFs sent to the model whole (`whole`) are read from the files themselves, not from excerpts of their text.
  const excerpted = named.filter((s) => !whole.includes(s.id));
  const at = (ids: string[]) => excerpted.flatMap((s, i) => (ids.includes(s.id) ? [i] : []));
  const text = sourceExcerpts(excerpted.map(({ name, text }) => ({ name, text })), query, budget, at(focus), at(related.filter((id) => !focus.includes(id))), others);
  return skipped.length ? `${text}\n(Could not read: ${skipped.join(", ")}.)`.trim() : text;
}
