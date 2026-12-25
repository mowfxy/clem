// Scoring in plain code: what a run said is matched against what the case expects, flag by flag. No model judges.
import type { Case, Check, Fact, Match, Outcome } from "./case.ts";

const CAIRO = "Africa/Cairo", DAY = 864e5;
const ymd = (t: number) => new Intl.DateTimeFormat("en-CA", { timeZone: CAIRO, year: "numeric", month: "2-digit", day: "2-digit" }).format(t);
const MONTHS = ["jan(?:uary)?", "feb(?:ruary)?", "mar(?:ch)?", "apr(?:il)?", "may", "june?", "july?", "aug(?:ust)?", "sep(?:t(?:ember)?)?", "oct(?:ober)?", "nov(?:ember)?", "dec(?:ember)?"];
const WEEK = ["sun(?:day)?", "mon(?:day)?", "tue(?:s(?:day)?)?", "wed(?:nesday)?", "thu(?:rs?(?:day)?)?", "fri(?:day)?", "sat(?:urday)?"];
/** Macros in a pattern: T(16:00) a time said any usual way, D(2026-12-15) a day (its date, its weekday, or today and
 *  tomorrow as counted from `now`), M(6,10) a mark. */
export function pattern(p: string, now: number) {
  const s = p.replace(/T\((\d\d):(\d\d)\)/g, (_, h: string, m: string) => {
    const H = Number(h), h12 = H % 12 || 12, half = H < 12 ? "a" : "p";
    return `(?<!\\d)(?:0?${H}[:.]${m}|0?${h12}[:.]${m}|${m === "00" ? `${h12}\\s?(?:${half}\\.?m\\b|o'clock)` : `${h12}${m}`}${m === "00" && H === 12 ? "|noon" : ""}${H === 0 && m === "00" ? "|midnight" : ""})`;
  }).replace(/D\((\d{4})-(\d\d)-(\d\d)\)/g, (_, y: string, m: string, d: string) => {
    const day = `${y}-${m}-${d}`, mo = MONTHS[Number(m) - 1], n = Number(d), wd = WEEK[new Date(day + "T12:00:00Z").getUTCDay()];
    const rel = day === ymd(now) ? "|\\btoday\\b|\\btonight\\b|\\bthis (?:morning|afternoon|evening)\\b" : day === ymd(now + DAY) ? "|\\btomorrow\\b" : "";
    return `(?:\\b0?${n}(?:st|nd|rd|th)?(?: of)? ${mo}\\b|\\b${mo} 0?${n}\\b|\\b0?${n}/0?${Number(m)}\\b|\\b${wd}\\b${rel})`;
  }).replace(/M\(([\d.]+),([\d.]+)\)/g, (_, a: string, b: string) => `(?<![\\d.])${a.replace(".", "\\.")}\\s*(?:/|out of|of|on)\\s*${b.replace(".", "\\.")}(?!\\d)`);
  return new RegExp(s, "im");
}
const clean = (s: string) => s.replace(/[’‘]/g, "'").replace(/[*_`]/g, "").replace(/\]\([^)]*\)/g, "]").replace(/\u202f|\u00a0/g, " ");
export const matches = (text: string, m: Match, now: number) => (Array.isArray(m) ? m : [m]).every((p) => pattern(p, now).test(clean(text)));
const fact = (text: string, f: Fact, now: number) => f.any.some((p) => pattern(p, now).test(clean(text)));

/** Checks that fail because something was there that should not be; every other check fails because something is missing. */
export const FALSE_AREAS = new Set(["silent", "once", "keeps out", "wrong", "wrong tool", "extra", "invents"]);
export type Tally = { hit: number; miss: number; false: number; twice: number };
export type Scored = { checks: Check[]; tally: Tally };
export function score(c: Case, o: Outcome): Scored {
  const x = c.expect, now = Date.parse(c.now), checks: Check[] = [], tally: Tally = { hit: 0, miss: 0, false: 0, twice: 0 };
  const add = (area: string, name: string, ok: boolean) => checks.push({ area, name, ok });
  const about = (m: { text: string; at: number }, w: Match) => matches(m.text, w, m.at || now);
  const speaks = c.path === "proactive" || c.path === "reminder" || c.path === "briefing";
  if (speaks) {
    const used = new Set<unknown>();
    for (const t of x.tell || []) {
      const got = o.said.filter((m) => about(m, t.match));
      got.forEach((m) => used.add(m));
      add("tell", t.id, got.length > 0);
      if (got.length) {
        tally.hit++;
        add("once", t.id, got.length === 1);
        if (got.length > 1) tally.twice++;
        for (const f of t.facts || []) add("facts", `${t.id}: ${f.name}`, got.some((m) => fact(m.text, f, m.at)));
        if (t.key && t.level) add("level", t.id, t.level.includes(o.levels[t.key] || ""));
      } else tally.miss++;
    }
    for (const n of x.never || []) { const bad = o.said.filter((m) => about(m, n.match)); add("silent", n.id, !bad.length); }
    // A message that is about nothing this case allows is a false alarm; so is any message in a silent case, and one
    // that only repeats what must not be told.
    const extra = o.said.filter((m) => !used.has(m) && !(x.may || []).some((w) => about(m, w)));
    tally.false += extra.length;
    add("silent", x.silent ? "nothing said" : "nothing else said", !extra.length);
    if (x.max !== undefined) add("once", `at most ${x.max} message${x.max === 1 ? "" : "s"}`, o.said.length <= x.max);
    if (x.reach && o.said.length) add("time", x.reach === "now" ? "reaches them at once" : "waits for the end of quiet hours", x.reach === "now" ? o.pushed.length > 0 && !o.held.length : o.held.length > 0 && !o.pushed.length);
  }
  const answers = (step?: number) => o.answers.filter((a) => step === undefined || a.step === step).map((a) => a.text).join("\n");
  for (const f of x.answer || []) add("answer", f.name, fact(answers(f.step), f, now));
  for (const f of x.notAnswer || []) add("wrong", f.name, !!answers(f.step) && !fact(answers(f.step), f, now));
  const notes = (o.notes || []).join("\n"), digests = (o.digests || []).join("\n");
  for (const f of x.notes || []) { const ok = fact(notes, f, now); add("keeps", f.name, ok); ok ? tally.hit++ : tally.miss++; }
  for (const f of x.notNotes || []) { const bad = fact(notes, f, now); add("keeps out", f.name, !bad); if (bad) tally.false++; }
  if (x.empty) { add("keeps out", "nothing kept", !o.notes?.length); tally.false += o.notes?.length || 0; }
  for (const f of x.digests || []) add("folds", f.name, fact(digests, f, now));
  for (const f of x.notDigests || []) add("wrong", f.name, !!digests && !fact(digests, f, now));
  for (const t of x.tools || []) add("tools", t.id, o.tools.some(({ tool }) => new RegExp(`^(?:${t.action})$`).test(String(tool.action)) && Object.entries(t.fields || {}).every(([k, v]) => pattern(v, now).test(typeof tool[k] === "string" ? tool[k] : JSON.stringify(tool[k]) || ""))));
  for (const n of x.noTools || []) add("wrong tool", `no ${n}`, !o.tools.some(({ tool }) => new RegExp(`^(?:${n})$`).test(String(tool.action))));
  if (x.reader) {
    const got = o.reader || [];
    if (x.reader === "none") { add("extra", "nothing added", o.reader !== null && !got.length); tally.false += got.length; }
    else {
      const used = new Set<unknown>();
      for (const w of x.reader) {
        const d = got.find((g) => !used.has(g) && pattern(w.title, now).test(g.title));
        if (d) { used.add(d); tally.hit++; } else tally.miss++;
        add("reader", w.id, !!d);
        if (d) { add("facts", `${w.id}: when`, Date.parse(d.due) === Date.parse(w.due)); if (w.place) add("facts", `${w.id}: where`, pattern(w.place, now).test(d.place || "")); }
      }
      add("extra", "nothing else added", used.size === got.length);
      tally.false += got.length - used.size;
    }
  }
  return { checks, tally };
}
