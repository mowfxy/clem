// What the source check reads from the CMS (desktop/engine/index.ts sourceExcerpts): the answer's own words pick one
// course, its matching announcements and Coming up items (already in the engine's database, free to read), and at most
// two of its files by title. Only those two are opened, and only their best-matching pages are passed on, so a check
// never walks a course's whole file list.

const STOP = new Set("this that with from have been were will would could should their there these those which while about into than then them they what when where your yours also only just more most some such each other over under very much many make made does done here both between because before after during being same well like even must shall upon onto within without across along among unit units value values equal equals given using used uses".split(" "));
/** "Chapter 18", "Lecture 5", "Quiz 3": the strongest hint of which file or announcement a claim comes from. */
const NUMBERED = /\b(chapter|chap|ch|lecture|lect|lec|quiz|quizze|week|tutorial|tut|assignment|lab|section|sec|midterm|exam)(?:e?s)?\.?\s*[-#]?\s*(\d{1,3}(?:\s*(?:,|&|and|to|-)\s*\d{1,3})*)\b/gi;
/** Each reference a match names: "Chapters 18 and 34" is chapter 18 and chapter 34. */
const refs = (text: string) => [...text.matchAll(NUMBERED)].flatMap((m) => { const k = m[1].toLowerCase(), kind = SHORT[k] || (k === "quizze" ? "quiz" : k); return (m[2].match(/\d{1,3}/g) || []).map((n) => kind + " " + Number(n)); });
const SHORT: Record<string, string> = { chap: "chapter", ch: "chapter", lect: "lecture", lec: "lecture", tut: "tutorial", sec: "section" };

export type Terms = { words: string[]; numbered: string[] };

/** The words a claim is likely to share with its source: the longer content words and numbered references. */
export function termsOf(text: string): Terms {
  const numbered = new Set(refs(text));
  const count = new Map<string, number>();
  for (const w of text.toLowerCase().replace(/[`*_#>[\](){}|\\]/g, " ").match(/[a-z][a-z'-]{3,}/g) || []) {
    const word = w.replace(/'s$|-+$/g, "");
    if (word.length < 4 || STOP.has(word)) continue;
    count.set(word, (count.get(word) || 0) + 1);
  }
  const words = [...count].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length).slice(0, 40).map(([w]) => w);
  return { words, numbered: [...numbered] };
}

/** A text's numbered references in the same form as termsOf's ("chapter 18"). */
const numberedIn = (text: string) => new Set(refs(text));

/** How well a text matches: each distinct word once, a numbered reference five times. */
export function score(text: string, t: Terms) {
  const low = text.toLowerCase(), nums = numberedIn(text);
  let s = 0;
  for (const w of t.words) if (low.includes(w)) s++;
  for (const n of t.numbered) if (nums.has(n)) s += 5;
  return s;
}

/** The best `n` items scoring above `min`, best first. */
export function best<T>(items: T[], text: (x: T) => string, t: Terms, n: number, min = 1) {
  return items.map((x) => ({ x, s: score(text(x), t) })).filter((r) => r.s >= min).sort((a, b) => b.s - a.s).slice(0, n).map((r) => r.x);
}

const clip = (s: string, n: number) => { const t = s.replace(/\s+/g, " ").trim(); return t.length <= n ? t : t.slice(0, n - 1) + "…"; };

/** A file's pages that match best, in page order, within `budget` characters, each labelled with its page. */
export function bestParts(parts: string[], t: Terms, budget: number, unit: string) {
  const ranked = parts.map((text, i) => ({ i, text, s: score(text, t) })).filter((p) => p.s >= 2).sort((a, b) => b.s - a.s);
  const kept: { i: number; text: string }[] = [];
  let used = 0;
  for (const p of ranked) {
    const text = clip(p.text, 1500);
    if (used + text.length > budget) continue;
    kept.push({ i: p.i, text });
    used += text.length;
  }
  return kept.sort((a, b) => a.i - b.i).map((p) => `(${unit} ${p.i + 1}) ${p.text}`).join("\n");
}

export const CMS_BUDGET = 14_000;
export const CMS_FILES = 2;
export { clip as clipText };
