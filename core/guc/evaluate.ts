// GUC's end-of-term evaluations (EvaluateCourse.aspx, EvaluateStaff.aspx): the questions as Clem shows them, one rating
// for all of them, and what the AI is asked when it fills them in. Pure: the pages are read in parse.ts, sent by
// desktop/engine/evaluate.ts. One is sent only when the student presses Send, tells Clem to in the main thread, or has
// told it to fill each one that opens (evaluate-auto.ts).
import { parseModelJson } from "../model-json.ts";
import { nameKey } from "./names.ts";

export type EvalKind = "course" | "staff";
/** `about`: what a member of staff teaches the student ("TA, Mathematics III"), when the portal's schedule says. */
export type EvalItem = { kind: EvalKind; id: string; name: string; about?: string };
/** `name`: the form field. "agree": a statement rated from strongly agree to strongly disagree. "scale": a question about
 *  the student or the workload, between `low` and `high`. Options are in the page's order. */
export type EvalQuestion = { name: string; text: string; kind: "agree" | "scale"; options: { value: string; label: string }[]; low?: string; high?: string };
export type EvalForm = EvalItem & { done: boolean; questions: EvalQuestion[]; remark: boolean };
export type EvalList = { items: EvalItem[]; /** A page that couldn't be read or isn't open now. */ missed: EvalKind[] };
/** Field name → option value. */
export type EvalAnswers = Record<string, string>;
export type EvalFill = { answers: EvalAnswers; remark?: string };
/** How the student wants them filled: one rating on every statement, or in their words (the AI answers). */
export const EVAL_RATINGS = ["strongly agree", "agree", "slightly agree", "slightly disagree", "disagree", "strongly disagree"] as const;
export type EvalHow = { rating?: string; say?: string };
/** The same for every evaluation that opens; `only`: courses or staff alone. */
export type EvalChoice = EvalHow & { only?: EvalKind };
export const evalKey = (i: Pick<EvalItem, "kind" | "id">) => i.kind + ":" + i.id;
export const REMARK_MAX = 1000;

/** Every question that has no answer the page offers. */
export const unanswered = (f: Pick<EvalForm, "questions">, a: EvalAnswers = {}) => f.questions.filter((q) => !q.options.some((o) => o.value === a[q.name]));
/** One rating on every statement: the option at `at`, the same place on a shorter or longer row. The questions about the
 *  student keep what they had, else the middle, which the page says and the student can change. */
export function fillRating(f: Pick<EvalForm, "questions">, at: number, of: number, had: EvalAnswers = {}): EvalAnswers {
  const out: EvalAnswers = {};
  for (const q of f.questions) {
    const n = q.options.length;
    if (!n) continue;
    if (q.kind === "scale") { out[q.name] = q.options.some((o) => o.value === had[q.name]) ? had[q.name] : q.options[Math.floor((n - 1) / 2)].value; continue; }
    out[q.name] = q.options[n === of ? Math.min(at, n - 1) : Math.round((at / Math.max(1, of - 1)) * (n - 1))].value;
  }
  return out;
}

/** `rating` on every statement, by the page's own words, whatever their order: an evaluation can't be taken back, so a page
 *  that doesn't offer it gives nothing, never a guess. The questions about the student are in the middle. */
export function rateAll(f: Pick<EvalForm, "questions">, rating: string): EvalAnswers | undefined {
  const flat = (s: string) => s.toLowerCase().replace(/[^a-z]+/g, " ").trim(), want = flat(rating), plain = want.replace(/^slightly /, "");
  const out = fillRating(f, 0, 1);
  for (const q of f.questions) if (q.kind === "agree") {
    const o = q.options.find((x) => flat(x.label) === want) || q.options.find((x) => flat(x.label) === plain);
    if (!o) return undefined;
    out[q.name] = o.value;
  }
  return out;
}

/** Who each member of staff is to the student, by their name as the portal's schedule writes it. */
export function staffAbout(name: string, people: { name: string; role: string; courseKey: string; yours: boolean }[], courseName: (key: string) => string): string | undefined {
  const same = people.filter((p) => nameKey(p.name) === nameKey(name)), theirs = same.some((p) => p.yours) ? same.filter((p) => p.yours) : same;
  const roles = new Map<string, string[]>();
  for (const p of theirs) roles.set(p.role, [...new Set([...(roles.get(p.role) || []), courseName(p.courseKey)])]);
  return [...roles].map(([role, courses]) => [role, ...courses.filter(Boolean)].join(", ")).join("; ") || undefined;
}

const RULES = `You fill in a university student's end-of-term course and staff evaluations as a draft. The student checks it and sends it themself.
Answer every question of every item with the number of one of its options.
What the student said decides the answers: apply it to the course or person it is about, and match a course to the staff who teach it by what is written beside their names; "the doctor" is a lecturer, "the TA" a TA. Rate a person on what was said about them or their teaching, not on what was said about the course itself. Read each statement's direction: a negative one ("the pace was too fast") is agreed with when it was bad.
Where the student said nothing about an item, follow the overall tone they gave; with no tone at all, answer mildly positive. Vary the answers only where what they said gives a reason to.
Questions about the student (attendance, study time, workload): use their words first, then their attendance record when given, else the middle.
"remark": only what the student said about that item, in their voice, one or two plain sentences; leave it out when they said nothing about it. Never invent an event, a complaint or praise. Be respectful.
Reply with JSON only: {"items":[{"item":1,"answers":[1,2,…],"remark":"…"}]}, the answers in the order of that item's questions.`;
export function fillPrompt(forms: EvalForm[], say: string, attendance = ""): { system: string; user: string } {
  // Every course has the same questions, and so does every member of staff: each set is written once.
  const sets: { sig: string; text: string }[] = [], items: string[] = [];
  forms.forEach((f, i) => {
    const sig = JSON.stringify(f.questions.map((q) => [q.text, q.options.map((o) => o.label), q.low, q.high]));
    let at = sets.findIndex((s) => s.sig === sig);
    if (at < 0) at = sets.push({ sig, text: f.questions.map((q, n) => `${n + 1}. ${q.text || "(no text)"}${q.low || q.high ? ` [from "${q.low || ""}" to "${q.high || ""}"]` : ""} Options: ${q.options.map((o, k) => `${k + 1}=${o.label}`).join(", ")}`).join("\n") }) - 1;
    items.push(`${i + 1}. ${f.kind === "course" ? "Course" : "Staff"}: ${f.name}${f.about ? ` [${f.about}]` : ""} (questions ${String.fromCharCode(65 + at)})`);
  });
  return { system: RULES, user: [`The student said: ${say.trim() ? JSON.stringify(say.trim()) : "(nothing)"}`, "Items:\n" + items.join("\n"), ...sets.map((s, i) => `Questions ${String.fromCharCode(65 + i)}:\n${s.text}`), ...(attendance ? ["Their attendance:\n" + attendance] : [])].join("\n\n") };
}
/** The AI's answers as form values, by evalKey; an answer that isn't one of the options is left open for the student. */
export function readFill(raw: string, forms: EvalForm[]): Record<string, EvalFill> {
  const got = parseModelJson(raw) as { items?: { item?: unknown; answers?: unknown; remark?: unknown }[] } | null, out: Record<string, EvalFill> = {};
  for (const row of Array.isArray(got?.items) ? got!.items : []) {
    const f = forms[Number(row?.item) - 1];
    if (!f || !Array.isArray(row.answers)) continue;
    const answers: EvalAnswers = {};
    f.questions.forEach((q, i) => { const o = q.options[Number((row.answers as unknown[])[i]) - 1]; if (o) answers[q.name] = o.value; });
    const remark = f.remark && typeof row.remark === "string" ? row.remark.trim().slice(0, REMARK_MAX) : "";
    out[evalKey(f)] = { answers, ...(remark ? { remark } : {}) };
  }
  return out;
}
