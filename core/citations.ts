/** Inline source citations. Models write [[File name.pdf, p. 3]] (page optional);
 *  Clem turns each into a link the chat renders as a chip that opens the source. */
// A model sometimes adds the file's address after the citation, [[notes.pdf, p. 4]](#/app/guc/cms/…), as if it were a
// link; it is not printed after the chip. When it is a CMS file's, its id stays with the citation: files of different
// courses share names, and the id says which one was read.
const pattern = /\[\[([^\]\n]{1,160}?)(?:\s*[,·|]\s*(?:p\.?|pp\.?|page)\s*(\d{1,4})(?:\s*[-–]\s*\d{1,4})?)?\]\](?:\(((?:#|\/|https?:|source:)[^\s()]*)\))?/gi;

export type Citation = { name: string; page?: number; /** The CMS file's id, when the answer gave its address. */ cms?: string };

/** Rewrites citations outside code fences into `source:` links. */
export function linkCitations(markdown: string) {
  return markdown.split(/(```[\s\S]*?(?:```|$))/g).map((part, i) => i % 2 ? part : part.replace(pattern, (_, name: string, page?: string, address?: string) => {
    const cms = /\/app\/guc\/cms\/[^/]+\/([\w-]+)/.exec(address || '')?.[1], hash = [page && 'p=' + page, cms && 'cms=' + cms].filter(Boolean).join('&');
    const clean = name.trim().replace(/^source:\s*/i, '');
    return `[${clean.replace(/[[\]]/g, '')}${page ? ` · p. ${page}` : ''}](source:${encodeURIComponent(clean)}${hash ? '#' + hash : ''})`;
  })).join('');
}

export function readCitation(href: string): Citation | null {
  if (!href.startsWith('source:')) return null;
  const [name, hash = ''] = href.slice(7).split('#');
  let decoded: string;
  try { decoded = decodeURIComponent(name); } catch { return null; }
  const page = Number(/(?:^|&)p=(\d+)/.exec(hash)?.[1]), cms = /(?:^|&)cms=([\w-]+)/.exec(hash)?.[1];
  return { name: decoded, page: Number.isFinite(page) && page > 0 ? page : undefined, ...(cms ? { cms } : {}) };
}

/** Finds the stored file a citation names: exact, then case-insensitive, then by stem. */
export function matchSource<T extends { name: string }>(files: T[], name: string): T | undefined {
  const lower = name.toLowerCase(), stem = (s: string) => s.toLowerCase().replace(/\.[a-z0-9]{1,5}$/, '');
  // "notes.pdf (2)" is how a second file of the same name is shown to the model (core/file-tools.ts).
  const copy = name.match(/^(.+) \((\d+)\)$/);
  if (copy && !files.some(f => f.name === name)) return files.filter(f => f.name.toLowerCase() === copy[1].toLowerCase())[Number(copy[2]) - 1] || matchSource(files, copy[1]);
  // The same name with another ending: the same kind of file first (notes.doc for notes.docx), another kind (slides for a
  // cited PDF) only when it is the one file it can be.
  const kind = (s: string) => { const e = /\.([a-z0-9]{1,5})$/i.exec(s)?.[1].toLowerCase() || ''; return /^docx?$/.test(e) ? 'doc' : /^pptx?$/.test(e) ? 'ppt' : /^xls[xm]?$/.test(e) ? 'xls' : /^jpe?g$/.test(e) ? 'jpg' : /^(md|txt|markdown)$/.test(e) ? 'txt' : e; };
  const near = files.filter(f => stem(f.name) === stem(name)), kindred = near.find(f => !kind(name) || !kind(f.name) || kind(f.name) === kind(name));
  return files.find(f => f.name === name) || files.find(f => f.name.toLowerCase() === lower) || kindred || (near.length === 1 ? near[0] : undefined) || files.find(f => f.name.toLowerCase().endsWith('/' + lower) || f.name.toLowerCase().endsWith('\\' + lower));
}

/** Where a citation's file is looked for, in order: the CMS file it gave the id of; then the conversation's own subject,
 *  its files before its course's CMS files; and only then the person's other files and courses. Subjects have files of the
 *  same name, so a name alone never opens another subject's while this one has it. `cms` is asked only when needed. */
export async function findCited<F extends { id: string; name: string }, H extends { id: string; name: string; courseKey: string }>(c: Citation, d: { own: F[]; all: F[]; cms?: () => Promise<{ hits: H[]; courseKey?: string }> }): Promise<{ file: F } | { hit: H } | undefined> {
  const saved = c.cms ? d.all.find(f => f.id === 'guc_' + c.cms) : undefined;
  if (saved) return { file: saved };
  const own = c.cms ? undefined : matchSource(d.own, c.name);
  if (own) return { file: own };
  const { hits, courseKey } = await d.cms?.().catch(() => undefined) || { hits: [] as H[], courseKey: undefined };
  const exact = c.cms ? hits.find(h => h.id === c.cms) : undefined;
  if (exact) return { hit: exact };
  const file = c.cms ? matchSource(d.own, c.name) : undefined;
  if (file) return { file };
  const here = courseKey ? matchSource(hits.filter(h => h.courseKey === courseKey), c.name) : undefined;
  if (here) return { hit: here };
  const other = matchSource(d.all, c.name);
  if (other) return { file: other };
  const hit = matchSource(hits, c.name);
  return hit && { hit };
}

export const citationInstructions = 'When you use supplied sources, cite them inline as [[exact file name, p. N]] right after the claim (omit the page when unknown). Only cite files that appear in the supplied sources.';
