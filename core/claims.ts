// What an answer says it did, checked against what its tools did (desktop/kinetra-turn.ts). A model that writes "I've
// updated your Coming up section" without the action, or after the action failed, is sent back once to do it or to
// say plainly that nothing changed. Pure, so the window, Telegram and the VPS worker hold the same line.

import { gucAction } from "./guc/ai-tools.ts";
import { clemAction } from "./proactivity/tools.ts";

type Step = { request: any; result: any };
/** The action a request named, read through the aliases a model may use ("guc.fix" is guc.correct). */
const actionOf = (r: any) => { const a = String(r?.action || ""); return gucAction(a) || clemAction(a) || a; };
const ok = (r: unknown) => r !== undefined && r !== null && !(typeof r === "object" && "error" in (r as object));
const did = (history: Step[], actions: RegExp) => history.some((h) => actions.test(actionOf(h.request)) && ok(h.result));

const CLAIMS: { said: RegExp; backed: RegExp; what: string; how: string }[] = [
  {
    // "I've updated your Coming up section", "added ELCT 301 Quiz 2 to Coming up", "Coming up now shows…"
    said: /\b(?:updated|added|moved|changed|removed|deleted|corrected|set|put|scheduled|marked)\b[^.\n]{0,90}\bcoming[ -]up\b|\bcoming[ -]up\b[^.\n]{0,60}\b(?:updated|now (?:shows|has|says|lists)|is now|has been)\b/i,
    backed: /^guc\.(?:correct|uncorrect|learn|resync|reread|rebuild)$/,
    what: "Coming up",
    how: 'Read {"kinetra":{"action":"guc.deadlines","range":"all"}}, then send guc.correct ("edit" for an item that is there, "add" for one that isn\'t)',
  },
  {
    // "I've set reminders for…", "reminder set for 8 pm"
    said: /\b(?:i(?:'ve| have)?|i'll)\s+(?:set|added|scheduled|created|made)\b[^.\n]{0,50}\breminders?\b|\breminders?\b[^.\n]{0,20}\b(?:is|are|has been|have been) set\b/i,
    backed: /^clem\.(?:remind|study|routine)$/,
    what: "a reminder",
    how: 'Send {"kinetra":{"action":"clem.remind",…}}',
  },
];

// A sentence that denies or offers claims nothing ("Nothing was added to Coming up", "If you like, I'll set reminders").
// Only what leads up to the claim counts: "I've moved it in Coming up, so it's not on Monday" is still a claim.
const DENIES = /\b(?:not|never|nothing|none|no|without|cannot|unable|if|unless|should i|shall i|can i|could i|may i|would you|do you|want me|like me)\b|n['’]t\b/i;
const OFFERS = /\bi['’]?ll\b.*\b(?:if|once|when(?:ever)?) you\b|\bi['’]?ll\b.*\?\s*$/i;
const sentences = (text: string) => text.match(/(?:[^.!?\n]|\.(?=\S))+[.!?]*/g) || [];
const claims = (said: RegExp, sentence: string) => {
  const s = sentence.replace(/^\W*(?:no|not a problem)\b[,.: ]*(?:problem|worries)?/i, ""), m = said.exec(s);
  return !!m && !DENIES.test(s.slice(0, m.index + m[0].length)) && !OFFERS.test(s);
};

/** What the answer claims without a tool having done it, as the note it goes back with; undefined when it holds. */
export function unbackedClaim(answer: string, history: Step[]): string | undefined {
  for (const c of CLAIMS) {
    if (!sentences(answer).some((s) => claims(c.said, s)) || did(history, c.backed)) continue;
    const failed = history.some((h) => c.backed.test(actionOf(h.request)) && !ok(h.result));
    return `Your answer says you changed ${c.what}, but ${failed ? "the action failed, so" : "no action did it in this answer, so"} nothing changed yet. If the person asked for this change: ${c.how} now and answer from its result. If they didn't ask for it, don't do it: take the claim out, or offer it. If it can't be done, say plainly that it wasn't changed and why. Never say something changed unless a result says so.`;
  }
  return undefined;
}
