// Looking something up in everything Clem remembers: what it learned, what the person asked it to keep, the notes they
// wrote themselves, and earlier conversation (the main thread, the notes its days were folded into, other chats'
// summaries). It runs over what is there now, with no index kept anywhere, so what is forgotten is never found again.
// The AI chooses the words, several wordings at once; this only finds and says where and when each thing comes from.
import MiniSearch from "minisearch";
import { isTopicKey, liveNotes, isLearned, topicName, type TopicFields } from "./memory-topics.ts";
import { windowOf } from "./main-thread/recall.ts";
import { MEMORY_SEARCH } from "./memory-switches.ts";

export type MemoryDoc = {
  id: string;
  text: string;
  /** Where it is from, in words the AI can pass on. */
  where: string;
  /** The day it was said or last changed. */
  date?: string;
  topic?: string;
  /** What Clem said counts a little less than what the person said or kept. */
  weight?: number;
};
export type SearchRecord = TopicFields & { id: string; updatedAt: string; supersededBy?: string; sharedWith: string[] };
type AnyMessage = { id: string; role: string; content?: string; at?: number; trim?: unknown; digest?: { level?: string; from?: number; into?: unknown }; via?: string };
export type SearchWorkspace = {
  memory?: string;
  spaces?: { id: string; name: string; kind?: string; memory?: string }[];
  chats?: { id: string; kind?: string; title?: string; spaceId?: string | null; summary?: string; updated?: number; temporary?: boolean; messages?: AnyMessage[] }[];
};
const PROFILE = "user:me";
const day = (t?: number | string) => { const at = typeof t === "string" ? Date.parse(t) : t; return at && Number.isFinite(at) && at > 86_400_000 * 366 ? new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(at) : undefined; };

/**
 * What can be looked up from a place. `scope` is where the question is asked: a subject or project sees what is about the
 * person, its own and what is shared with it, as its requests do; a chat outside them, the main thread and Telegram see
 * every subject's. `skip`: the message being answered, which would otherwise match itself.
 */
export function memoryDocs({ records, workspace, scope, skip, now = Date.now() }: { records: SearchRecord[]; workspace?: SearchWorkspace | null; scope: string; skip?: string; now?: number }): MemoryDoc[] {
  const everywhere = scope === PROFILE || scope.startsWith("chat:"), here = scope.replace(/^\w+:/, "");
  const spaces = new Map((workspace?.spaces || []).map((s) => [s.id, s]));
  const placeOf = (at: string) => {
    if (at === PROFILE) return "about the person";
    const [kind, id] = [at.split(":")[0], at.slice(at.indexOf(":") + 1)], name = spaces.get(id)?.name;
    return kind === "chat" ? "from one chat" : name ? `${kind} ${name}` : `a ${kind}`;
  };
  const docs: MemoryDoc[] = [];
  for (const m of records) {
    if (m.supersededBy || (m.expiresAt && Date.parse(m.expiresAt) <= now)) continue;
    if (!(m.scope === PROFILE || m.scope === scope || m.sharedWith.includes(scope) || (everywhere && !m.scope.startsWith("chat:")))) continue;
    const topic = isTopicKey(m.key) ? topicName(m.key) : undefined, place = placeOf(m.scope);
    (topic ? liveNotes(m, now) : [m.text]).forEach((text, i) => docs.push({
      id: `note:${m.id}:${i}`, text, ...(topic ? { topic } : {}), ...(day(m.updatedAt) ? { date: day(m.updatedAt) } : {}),
      where: `memory, ${place}: ${isLearned(text, m.derivedFrom) || !m.confirmed ? "Clem picked it up from what they said" : "they told Clem to keep it"}${topic ? " (the date is when this topic last changed)" : ""}`,
    }));
  }
  const own = (text: string | undefined, id: string, where: string) => (text || "").split(/\n+/).map((l) => l.replace(/^[-•*]\s+/, "").trim()).filter(Boolean)
    .forEach((text, i) => docs.push({ id: `own:${id}:${i}`, text, where }));
  own(workspace?.memory, "me", "notes they wrote themselves");
  for (const s of spaces.values()) if (everywhere || s.id === here) own(s.memory, s.id, `notes they wrote themselves in ${s.name}`);
  for (const chat of workspace?.chats || []) {
    if (chat.temporary) continue;
    if (chat.kind === "main") {
      for (const m of chat.messages || []) {
        const text = m.content?.trim();
        if (!text || m.trim || text === skip || text.includes("```clem-card")) continue;
        docs.push(m.digest
          ? { id: "talk:" + m.id, text, where: "Clem's notes of an earlier part of the main chat", ...(day(m.digest.from ?? m.at) ? { date: day(m.digest.from ?? m.at) } : {}) }
          : { id: "talk:" + m.id, text, where: m.role === "user" ? "they said it in the main chat" : "Clem said it in the main chat", ...(day(m.at) ? { date: day(m.at) } : {}), ...(m.role === "user" ? {} : { weight: 0.7 }) });
      }
    } else if (chat.summary && (everywhere || (chat.spaceId && chat.spaceId === here))) {
      docs.push({ id: "talk:" + chat.id, text: chat.summary, where: `summary of the chat "${(chat.title || "").slice(0, 60)}"${chat.spaceId && spaces.get(chat.spaceId) ? " in " + spaces.get(chat.spaceId)!.name : ""}`, ...(day(chat.updated) ? { date: day(chat.updated) } : {}) });
    }
  }
  return docs;
}

// ---------- Words ----------
/** One way of writing for each letter: no vowel marks, أإآ as ا, ى as ي, ة as ه, Arabic digits as 0-9, é as e. */
export const plain = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[\p{M}ـ]/gu, "").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));
const ARABIC = /[\u0621-\u064a]/;
const LITTLE = new Set("the a an and or of for in on at to is are was were be my your their his her its it i im me you we they he she this that these those with from about what when where who which how did do does have has had can could will would should tell said say من في على عن الي إلى هل ما ماذا متى فين ايه هو هي انا انت ده دي كان".split(" ").map(plain));
/** A word as it is compared: itself, and without what Arabic writes onto it (و، ال، ب، ل، … and common endings). */
function forms(word: string): string[] {
  if (!ARABIC.test(word)) return word.length > 4 && /[^s]s$/.test(word) ? [word, word.slice(0, -1)] : [word];
  const out = new Set([word]);
  const bare = word.replace(/^(?:وال|فال|بال|كال|ولل|لل|ال)(?=.{3})/, "");
  out.add(bare);
  if (bare === word) out.add(word.replace(/^[وفبلك](?=.{3})/, ""));
  for (const w of [...out]) out.add(w.replace(/(?<=.{3})(?:ات|ين|ون|ها|هم|نا|ي|ه)$/, ""));
  return [...out];
}
const tokens = (text: string) => plain(text).match(/[\p{L}\p{N}]+/gu) || [];
const useful = (w: string) => /\d/.test(w) || (w.length > 1 && !LITTLE.has(w));

export type Found = { text: string; where: string; topic?: string; date?: string };
/** How many results go back, and how much of a long one. */
const RESULTS = 8, CHARS = 320;
/**
 * The best matches over all the wordings, best first. A wording counts by how many of its words are there, so one shared
 * common word does not pass for an answer. Numbers match only exactly: another date or course code is another thing.
 */
export function searchDocs(docs: MemoryDoc[], queries: string[], most = RESULTS): Found[] {
  const index = new MiniSearch<MemoryDoc>({ fields: ["text", "topic", "where"], tokenize: tokens, processTerm: (t) => (useful(t) ? forms(t) : null) });
  index.addAll(docs);
  const byId = new Map(docs.map((d) => [d.id, d])), best = new Map<string, { score: number; terms: string[] }>();
  for (const query of queries) {
    const words = [...new Set(tokens(query).filter(useful))];
    if (!words.length) continue;
    const got = new Map<string, { score: number; hit: number; terms: string[] }>();
    for (const word of words) {
      const exact = /\d/.test(word);
      let found = index.search(word, { boost: { text: 2, topic: 1.5, where: 0.4 }, prefix: (t) => !exact && t.length > 2, fuzzy: (t) => (exact || t.length < 4 ? false : t.length < 8 ? 1 : 2), combineWith: "OR", weights: { fuzzy: 0.4, prefix: 0.6 } });
      // Nothing under that word: its beginning, for the forms a word takes ("allergy" finds "allergic").
      if (!found.length && !exact && word.length > 5) found = index.search(word.slice(0, -2), { prefix: true, fuzzy: false, processTerm: (t) => t }).map((r) => ({ ...r, score: r.score / 2 }));
      for (const r of found) {
        const id = String(r.id), was = got.get(id) || { score: 0, hit: 0, terms: [] };
        got.set(id, { score: was.score + r.score, hit: was.hit + 1, terms: [...was.terms, ...r.terms] });
      }
    }
    for (const [id, g] of got) {
      const share = g.hit / words.length, score = g.score * share * (byId.get(id)!.weight ?? 1);
      if (share < 0.2) continue;
      if (score > (best.get(id)?.score || 0)) best.set(id, { score, terms: g.terms });
    }
  }
  const ranked = [...best].sort((a, b) => b[1].score - a[1].score), top = ranked[0]?.[1].score || 0;
  return ranked.filter(([, r]) => r.score >= top * 0.25).slice(0, most).map(([id, r]) => {
    const { text, where, topic, date } = byId.get(id)!;
    return { text: windowOf(text, r.terms, CHARS), where, ...(topic ? { topic } : {}), ...(date ? { date } : {}) };
  });
}

// ---------- Given with a message ----------
export type SubjectNote = { space: string; topic: string; text: string; inferred: boolean; at: string };
/**
 * The notes of subjects and projects a message is about, for the main thread and Telegram, which are given only what is
 * about the person: those of a space it names, and notes two of its words are in (or one word few notes hold). Exact words
 * and their forms only, nothing near: these are given without being asked for.
 */
export function notesFor(records: SearchRecord[], spaces: { id: string; name: string }[], message: string, { now = Date.now(), chars = 700 } = {}): SubjectNote[] {
  const said = new Set(tokens(message).filter(useful).flatMap(forms));
  if (!said.size) return [];
  const names = new Map(spaces.map((s) => [s.id, s.name]));
  const wordsOf = (text: string) => tokens(text).filter(useful).map(forms);
  const notes = records.flatMap((m) => {
    const name = names.get(m.scope.slice(m.scope.indexOf(":") + 1));
    if (!name || !/^(?:subject|project):/.test(m.scope) || m.supersededBy || !isTopicKey(m.key) || (m.expiresAt && Date.parse(m.expiresAt) <= now)) return [];
    return liveNotes(m, now).map((text) => ({ space: name, topic: topicName(m.key), text, inferred: isLearned(text, m.derivedFrom), at: m.updatedAt, words: [...wordsOf(text), ...wordsOf(topicName(m.key))] }));
  });
  const holds = (n: (typeof notes)[number], w: string) => n.words.some((f) => f.includes(w));
  const rare = new Map([...said].map((w) => [w, notes.filter((n) => holds(n, w)).length]));
  const named = new Set([...names.values()].filter((name) => { const w = wordsOf(name); return w.length > 0 && w.every((f) => f.some((x) => said.has(x))); }));
  const ranked = notes.map((n) => {
    const hits = n.words.filter((f) => f.some((w) => said.has(w))), one = hits.length === 1 && hits[0].some((w) => w.length > 3 && said.has(w) && rare.get(w)! <= 2);
    return { n, score: (named.has(n.space) ? 1 : 0) + (hits.length >= 2 || one ? hits.length : 0) };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score || b.n.at.localeCompare(a.n.at));
  let size = 0;
  return ranked.flatMap(({ n }) => {
    const add = n.space.length + n.topic.length + n.text.length + 6;
    if (size + add > chars) return [];
    size += add;
    const { words: _w, ...note } = n;
    return [note];
  });
}
/** Those notes as the AI reads them, one line for each topic. */
export function notesForText(notes: SubjectNote[]) {
  const lines = new Map<string, string[]>();
  for (const n of notes) { const at = `${n.space}, ${n.topic}`; lines.set(at, [...(lines.get(at) || []), n.text + (n.inferred ? " (inferred)" : "")]); }
  return lines.size ? `From their subjects' own notes, possibly about this message (use what fits, quietly):\n${[...lines].map(([at, texts]) => `- ${at}: ${texts.join("; ")}`).join("\n")}` : "";
}

// ---------- The action ----------
export const MEMORY_SEARCH_GUIDE = `Looking things up in memory: what you were given about the person and earlier conversation is only the part that seemed to match. {"kinetra":{"action":"${MEMORY_SEARCH}","queries":["…","…"]}} looks through all of it: what Clem learned about them, notes they wrote themselves, and earlier conversation. Use it when the answer depends on something they told you before and it is not already in front of you ("what did I say about…", "which group am I in?"); never for what is already here, for general knowledge, or for GUC data. Give 2 to 5 short wordings at once: other words for the same thing, a likely other spelling, and both Arabic and English. {"action":"${MEMORY_SEARCH}","topic":"<topic name>"} gives one topic whole. Each result says where it is from and its date; the newest wins when two disagree. A result can be about something else: use only what really answers, and when nothing does, say you don't have it.`;
/** What the AI gets back: matches, or when nothing matches the names of the topics there are, to open one by name. */
export function searchMemory(docs: MemoryDoc[], tool: { queries?: unknown; query?: unknown; topic?: unknown }) {
  const topics = [...new Set(docs.flatMap((d) => d.topic || []))];
  if (typeof tool.topic === "string" && tool.topic.trim()) {
    const want = tokens(tool.topic).join(" "), of = (t: string) => tokens(t).join(" ");
    const named = topics.filter((t) => of(t) === want), names = named.length ? named : topics.filter((t) => want.length > 2 && of(t).includes(want));
    const inside = docs.filter((d) => d.topic && names.includes(d.topic));
    if (inside.length) return { results: inside.slice(-60).map(({ text, where, topic, date }) => ({ text, where, topic, ...(date ? { date } : {}) })) };
    if (!tool.queries && !tool.query) return { results: [], topics: topics.slice(0, 60), note: "No topic has that name." };
  }
  const queries = [tool.queries ?? tool.query ?? []].flat().filter((q): q is string => typeof q === "string" && !!q.trim()).map((q) => q.slice(0, 200)).slice(0, 8);
  if (!queries.length) return { error: `${MEMORY_SEARCH} needs "queries": 2 to 5 short wordings, or "topic": a topic's name.` };
  const results = searchDocs(docs, queries);
  if (results.length) return { results };
  return { results: [], ...(topics.length ? { topics: topics.slice(0, 60) } : {}), note: "Nothing matched these words. Try other wordings or open a topic that could hold it; otherwise say you don't have it." };
}
