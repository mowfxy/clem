import type { Chat, StoredFile } from '../types.ts';
import type { FoldJob } from './fold.ts';
import { mainThreadSize } from './trim.ts';

/**
 * Settings → Data & privacy → "Clear main thread": its messages and digests go, with the files only they used (the same
 * files the size cap counts as the thread's own). The thread itself stays, empty, under the same id. Everything else in
 * the workspace comes back untouched: memory, routines, plans, subjects, other chats and the files they use.
 */
export function clearMainThread<W extends { chats: Chat[]; files: StoredFile[] }>(ws: W, now = Date.now()): { state: W; files: StoredFile[] } {
  const { main, own } = mainThreadSize(ws as W & Record<string, unknown>);
  if (!main) return { state: ws, files: [] };
  const gone = new Set(own.map((f) => f.id));
  const { summary: _summary, ...rest } = main;
  return {
    state: { ...ws, files: ws.files.filter((f) => !gone.has(f.id)), chats: ws.chats.map((c) => (c === main ? { ...rest, messages: [], updated: now } : c)) },
    files: own,
  };
}

/** Whether a fold's messages are still in the thread: one summarized while the thread was cleared is not put back. */
export const foldStillThere = (messages: { id: string }[], job: Pick<FoldJob, 'ids'>) => messages.some((m) => job.ids.includes(m.id));
