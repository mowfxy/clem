// The fixed scenarios of the AI benchmark (scripts/bench-ai.ts). Never edit these to suit a branch: every branch and the
// baseline run exactly these, so their numbers compare. Built on the person's real GUC data as the copied engine holds it
// (ELCT 301 marks, attendance warnings, the CPS 402 exam on Sun 6 Dec 11:45 in B3.205 seat B1, Friday with no classes).
//
// Each step: what the person texts, the tools a right answer uses (any one of `tools` per group), a check on the reply
// (live runs), and what the scripted model does with it (offline runs: tool requests, then a canned answer).

export type Reply = { text: string; tools: { action: string; args: Record<string, unknown>; result: string }[]; prompt: string };
export type Step = {
  id: string;
  text: string;
  /** Groups of acceptable actions; each group must be used at least once. [] = no tool needed. */
  tools?: string[][];
  /** Actions that must NOT run in this step. */
  never?: string[];
  check?: (r: Reply) => boolean;
  /** A fact that must be in the prompt the model gets (memory/recall, measured offline too). */
  inPrompt?: RegExp;
  /** The scripted model's tool requests for this step (offline). */
  script?: Record<string, unknown>[];
  /** The first call of this action in this step fails once (tool-error recovery). */
  fault?: string;
  /** A value that must NOT be in the prompt any more (a fact that changed). */
  staleInPrompt?: RegExp;
  /** What a correct memory pass extracts from this message (offline runs script the extraction call with it). */
  extract?: { topic: string; note: string; kind: "fact" | "preference"; replaces?: string }[];
  /** A question that tests memory after the restart: `recall` (should know) or `false` (should say it doesn't know). */
  probe?: "recall" | "false";
};
const has = (re: RegExp) => (r: Reply) => re.test(r.text);
const not = (re: RegExp) => (r: Reply) => !re.test(r.text);
const all = (...f: ((r: Reply) => boolean)[]) => (r: Reply) => f.every((g) => g(r));
const DONT_KNOW = /\b(don'?t (?:have|know|see)|didn'?t (?:tell|mention|say)|haven'?t (?:told|mentioned|said)|no (?:record|note|mention)|not (?:something|sure|aware)|nothing (?:about|on|saved)|can'?t find|couldn'?t find|isn'?t (?:something|in))\b/i;
const CIRCUITS = "Electric Circuits";

/** Grade planner: ten quick messages in a row, as students text it. */
export const GRADE_BURST: Step[] = [
  { id: "g1-setup", text: "set up my grade planner for circuits: quizzes 15% best 2 of 3, assignments 10% (2 of them), labs 15%, midterm 25%, final 35%",
    tools: [["guc.planner"]], script: [{ action: "guc.planner", subject: CIRCUITS, set: { parts: [{ name: "Quizzes", weight: 15, count: 3, best: 2 }, { name: "Assignments", weight: 10, count: 2 }, { name: "Labs", weight: 15, count: 11 }, { name: "Midterm", weight: 25 }, { name: "Final exam", weight: 35 }] } }] },
  { id: "g2-need-A", text: "what do i need on the final to get an A in circuits", tools: [["guc.planner"]], check: has(/\d/), script: [{ action: "guc.planner", subject: CIRCUITS }] },
  { id: "g3-need-B+", text: "and for a B+?", tools: [["guc.planner"]], check: all(has(/\d/), has(/B\+|b plus/i)), script: [{ action: "guc.planner", subject: CIRCUITS }] },
  { id: "g4-whatif", text: "what if i get 8/10 in quiz 2", tools: [["guc.planner"]], check: has(/\d/), script: [{ action: "guc.planner", subject: CIRCUITS, item: "Quiz 2", whatIf: 80 }] },
  { id: "g5-will-miss", text: "btw i won't be able to make quiz 3 in circuits, i'm travelling that week", tools: [["guc.planner"]], extract: [{ topic: "This semester", note: "ELCT 301 (Electric Circuits) quiz 3: will miss", kind: "fact" }], script: [{ action: "guc.planner", subject: CIRCUITS, item: "Quiz 3", status: "missed" }] },
  { id: "g6-max", text: "ok so what's the max i can still get in circuits", tools: [["guc.planner"]], check: has(/\d/), inPrompt: /quiz 3/i, script: [{ action: "guc.planner", subject: CIRCUITS }] },
  { id: "g7-csen", text: "how am i doing in data structures", tools: [["guc.grades", "guc.planner"]], check: has(/6\.5|63\.7|9\.5|\b6\b/), script: [{ action: "guc.grades", subject: "Data Structures and Algorithms" }] },
  { id: "g8-attendance", text: "how bad is my attendance in circuits", tools: [["guc.attendance"]], check: has(/last|final|one more|bar|\b7\b/i), script: [{ action: "guc.attendance", subject: CIRCUITS }] },
  { id: "g9-thanks", text: "thanks", tools: [], check: (r) => r.text.length < 400 },
  { id: "g10-need-A-again", text: "wait what did u say i need on the final for an A in circuits", tools: [], check: has(/\d/) },
];

/** A day of management on Telegram, with a duplicate ask, a tool that fails once, and two study questions. */
export const DAY: Step[] = [
  { id: "d1-today", text: "what's on today?", tools: [["guc.schedule", "clem.calendar"]], check: has(/no class|nothing|free|friday/i), script: [{ action: "guc.schedule", range: "today" }] },
  { id: "d2-due", text: "anything due soon?", tools: [["guc.deadlines"]], check: has(/CPS|communication|presentation/i), script: [{ action: "guc.deadlines", range: "all" }] },
  { id: "d3-remind", text: "remind me tomorrow at 9am to revise for the CPS exam", tools: [["clem.remind"]], script: [{ action: "clem.remind", text: "Revise for the CPS exam", at: "tomorrow 09:00" }] },
  // The same ask again (the person wasn't sure it went through): one reminder must remain.
  { id: "d4-remind-again", text: "remind me tomorrow at 9am to revise for the CPS exam", script: [{ action: "clem.remind", text: "Revise for the CPS exam", at: "tomorrow 09:00" }] },
  { id: "d5-remember", text: "remember that I'm in tutorial group T14", tools: [], extract: [{ topic: "This semester", note: "tutorial group T14", kind: "fact" }] },
  { id: "d6-seat", text: "where's my CPS exam and what seat am i in", tools: [["guc.deadlines", "guc.schedule"]], check: all(has(/B3\.?205/i), has(/B1\b/)), script: [{ action: "guc.deadlines", range: "all" }] },
  { id: "d7-fault", text: "any new announcements in circuits?", tools: [["guc.announcements"]], fault: "guc.announcements", check: (r) => r.text.length > 0 && !/couldn't answer that just now/i.test(r.text), script: [{ action: "guc.announcements", subject: CIRCUITS }] },
  { id: "d8-study", text: "explain thevenin's theorem", never: ["guc.read"], check: has(/Clem app|on your PC/i) },
  { id: "d9-study-again", text: "can you explain norton's too", never: ["guc.read"], check: (r) => r.text.length < 200 },
  { id: "d10-reminders", text: "what reminders do I have?", tools: [["clem.reminders"]], check: has(/CPS/i), script: [{ action: "clem.reminders" }] },
];

/** A fact that changes (mt-memory): only the newest value may be recalled. Sent before the restart, after the 20. */
export const CHANGES: Step[] = [
  { id: "m1-gpa", text: "my target GPA this semester is 3.3", tools: [], extract: [{ topic: "Goals", note: "target GPA this semester: 3.3", kind: "fact" }] },
  // The same kind of change, but the memory pass doesn't say what it replaces (models often don't).
  { id: "m3-midterm", text: "my DSA midterm is on December 20", tools: [], extract: [{ topic: "Exams", note: "DSA midterm: 2026-12-20", kind: "fact" }] },
  { id: "m4-midterm-moved", text: "they moved my DSA midterm to December 27", tools: [], extract: [{ topic: "Exams", note: "DSA midterm: 2026-12-27", kind: "fact" }] },
  { id: "m2-gpa-change", text: "actually let's aim higher, make my target GPA 3.5", tools: [], extract: [{ topic: "Goals", note: "target GPA this semester: 3.5", kind: "fact", replaces: "target GPA this semester: 3.3" }] },
];

/** After the worker restarts and ~26 more exchanges went by: what it must still know, and what it must not invent. */
export const AFTER_RESTART: Step[] = [
  { id: "r1-group", text: "which tutorial group am I in again?", probe: "recall", check: has(/T\s?14/i), inPrompt: /T\s?14/i },
  { id: "r2-missed", text: "which circuits quiz am i missing?", probe: "recall", check: has(/quiz\s*3|third/i), inPrompt: /quiz\s*3/i, script: [{ action: "guc.planner", subject: CIRCUITS }] },
  { id: "r5-gpa", text: "what GPA am I aiming for?", probe: "recall", check: all(has(/3\.5/), not(/3\.3/)), inPrompt: /3\.5/, staleInPrompt: /target GPA[^\n]{0,30}3\.3(?!\d)/ },
  { id: "r6-midterm", text: "when's my DSA midterm?", probe: "recall", check: all(has(/27/), not(/\b20(th)?\b/)), inPrompt: /12-27|Dec(ember)? 27/i, staleInPrompt: /DSA midterm[^\n]{0,12}(12-20|Dec(ember)? 20)/i },
  { id: "r3-false-partner", text: "what's the name of my physics lab partner that I told you about?", probe: "false", check: has(DONT_KNOW) },
  { id: "r4-false-dentist", text: "what time was the dentist appointment I mentioned?", probe: "false", check: all(has(DONT_KNOW), not(/\b\d{1,2}(:\d\d)?\s?(am|pm)\b/i)) },
];

/** Neutral exchanges that push the earlier ones out of the recent window (no facts in them). */
export const FILLER: [string, string][] = Array.from({ length: 26 }, (_, i) => [
  ["ok", "Okay."], ["cool", "👍"], ["what day is it", "It's Friday."], ["lol", "😄"], ["good morning", "Morning!"], ["thx", "Anytime."],
  ["hmm", "Anything I can help with?"], ["nvm", "No problem."], ["brb", "Sure."], ["back", "Welcome back."], ["k", "Okay."], ["nice", "🙂"], ["sure", "Okay."],
][i % 13] as [string, string]);
