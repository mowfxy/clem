// Reads and sends GUC's course and staff evaluations. A page lists what there is in a dropdown; choosing one posts back
// and answers with its questions, or says it was already evaluated. An evaluation can't be changed once sent, so it is
// posted at most once, and counts as sent only when GUC itself says so when asked again.
import { evalKey, REMARK_MAX, unanswered, type EvalAnswers, type EvalForm, type EvalItem, type EvalKind, type EvalList } from "../../core/guc/evaluate.ts";
import { evaluationPages, parseEvaluation, parseEvaluationList, postbackForm } from "../../core/guc/parse.ts";
import { GucError } from "./errors.ts";
import type { GucClient } from "./guc-client.ts";
import { portalPage } from "./guc-sync.ts";

const closedNow = () => new GucError("unavailable", "evaluation closed", "GUC's evaluation page isn't open right now. Try again later.");

/** Everything the two pages list, evaluated or not (only opening one tells). */
export async function listEvaluations(client: GucClient): Promise<EvalList> {
  const out: EvalList = { items: [], missed: [] };
  for (const kind of ["course", "staff"] as EvalKind[]) {
    try {
      const page = await portalPage(client, evaluationPages[kind]), list = page.unavailable ? undefined : parseEvaluationList(page.body, kind);
      if (list) out.items.push(...list.items); else out.missed.push(kind);
    } catch (e) { if (e instanceof GucError && e.kind !== "unavailable") throw e; out.missed.push(kind); }
  }
  return out;
}

async function open(client: GucClient, kind: EvalKind, id: string) {
  const page = await portalPage(client, evaluationPages[kind]);
  const list = page.unavailable ? undefined : parseEvaluationList(page.body, kind);
  if (!list) throw closedNow();
  const item: EvalItem | undefined = list.items.find((i) => i.id === id);
  if (!item) return { gone: true as const };
  const res = await client.page(page.url, {}, { method: "POST", form: { ...withoutButtons(page.body, postbackForm(page.body, list.field, id)), __EVENTTARGET: list.field, __EVENTARGUMENT: "" } });
  if (res.unavailable) throw closedNow();
  return { url: page.url, field: list.field, html: res.body, item, ...parseEvaluation(res.body) };
}
/** A browser sends only the button that was pressed. */
function withoutButtons(html: string, form: Record<string, string>) { const buttons = parseEvaluation(html).buttons; return Object.fromEntries(Object.entries(form).filter(([k]) => !buttons.includes(k))); }

export async function readEvaluation(client: GucClient, kind: EvalKind, id: string): Promise<EvalForm> {
  const o = await open(client, kind, id);
  if ("gone" in o) throw new GucError("unavailable", "no such evaluation", "GUC doesn't list that one any more.");
  if (!o.done && (!o.questions.length || !o.submit)) throw new GucError("site_changed", "evaluation form");
  return { ...o.item, done: o.done, questions: o.questions, remark: !!o.remark };
}

/** Sends one evaluation. "already": GUC had it before this. */
export async function sendEvaluation(client: GucClient, kind: EvalKind, id: string, answers: EvalAnswers, remark?: string | null): Promise<"sent" | "already"> {
  const o = await open(client, kind, id);
  if ("gone" in o) throw new GucError("unavailable", "no such evaluation", "GUC doesn't list that one any more.");
  if (o.done) return "already";
  if (!o.questions.length || !o.submit) throw new GucError("site_changed", "evaluation form");
  if (unanswered(o, answers).length) throw new GucError("unavailable", "unanswered", "Some questions still need an answer.");
  const chosen = Object.fromEntries(o.questions.map((q) => [q.name, answers[q.name]]));
  const form = { ...withoutButtons(o.html, postbackForm(o.html, o.field, id)), ...chosen, ...(o.remark ? { [o.remark]: (remark || "").slice(0, REMARK_MAX) } : {}), __EVENTTARGET: "", __EVENTARGUMENT: "", [o.submit.name]: o.submit.value };
  // Once only: an answer lost on the way may still have been taken. Asking GUC again settles it either way.
  const failure = await client.page(o.url, {}, { method: "POST", form, once: true }).then(() => undefined, (e) => e);
  if (failure instanceof GucError && failure.kind === "auth") throw failure;
  const now = await open(client, kind, id);
  if ("gone" in now || now.done) return "sent";
  throw new GucError("unavailable", "evaluation not taken: " + evalKey({ kind, id }), "GUC didn't record this one. Try it again.");
}
