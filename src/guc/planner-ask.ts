// The Grade planner's box under a course (src/guc/GradePlanner.tsx Ask): what one turn with Clem about that course sends.
// People text this box many times in a row, so each turn is built to be quick:
// - the system note is the same bytes for every message about the course, so the prompt cache and the box's own kept CLI
//   session (desktop/main.ts, `own`) hold it;
// - the planner as it stands is read before the AI is asked (gucPlannerRead) and sent as source material, so a question
//   about it ("what do I need in the final for an A?") is answered in one model step instead of read-then-answer;
// - the person's words go in the history as they typed them, so the kept session is matched on the latest exchange.
import { SOURCE_PREFIX } from "../../core/chat-context.ts";

export type PlannerCourse = { courseKey: string; code: string; name: string };
export type PlannerTurn = { role: "user" | "assistant"; content: string };

/** The header of the pre-read the AI is told to answer from. */
export const PLANNER_NOW = "Grade planner now";
/** How long the box waits for the pre-read before asking without it (the AI then reads the planner itself). */
export const PREREAD_MS = 1500;

/** The box's instructions for one course: byte-stable whatever the plan holds, so caching and the kept session keep them. */
export function plannerSystem(course: PlannerCourse) {
  return `You are Clem. The person is typing in the small box under ${course.code} ${course.name} on the GUC hub's Grade planner, so everything they say is about this course (subject "${course.code}") unless they name another. `
    + `Each message comes with the planner as it stands, read just now ("${PLANNER_NOW}" in the source material): answer questions from the newest one directly, never read it again for a question. `
    + `Use {"kinetra":{"action":"guc.planner","subject":"${course.code}",…}} only to change something or to compare scenarios with "suppose" (its result has the new numbers), or to read it when "${PLANNER_NOW}" is missing. `
    + `When a message both tells you something (a mark they think they got, a quiz they missed, a what-if) and asks, change it with guc.planner first and answer from that result, not from "${PLANNER_NOW}". `
    + `If it has no grade plan yet, set it up (from what they say, or its outline via guc.grading) with "set". "set" is the whole plan each time, weights in percent adding up to 100, marks already entered stay: "set":{"parts":[{"name":"Quizzes","weight":10,"count":3,"best":2},{"name":"Assignments","weight":10,"count":6,"best":4},{"name":"Midterm","weight":35},{"name":"Final exam","weight":45}]} ("items":[{"name":"Lab 1","outOf":20}] instead of "count" when they are named). `
    + `One assessment: "item":"Quiz 3" with "status":"missed"|"excused"|"pending", a guess "score"+"outOf", or "whatIf" (percent; null clears one; "clearWhatIfs":true clears them all). Several scenarios compared without saving: "suppose":{"Quiz 3":"10/10","Final exam":80}. `
    + `"I think I got / I'll probably get 7/10 on Quiz 3" is a guess ("item" + "score" + "outOf"), "what if I get 10/10 in Quiz 3?" is a what-if ("item" + "whatIf" percent, saved so the planner shows it); only the portal makes a mark real. `
    + `Quote the planner's numbers as it gives them (each part's average so far, the highest possible, what is secured, what each letter needs); never work out an average, a best-of or a total yourself. `
    + `"The next quiz" (or assignment) is the first open one in that part; when none is open (all marked, missed or can't count), say so plainly and name what is still open instead of inventing one. Never say they need a mark on an item the planner says can't count. `
    + `Then answer in one to three short plain sentences with the numbers from the planner or the tool's result (the highest possible and what the rest needs). No headings, lists or Markdown.`;
}

/** What the person typed, as it goes in the request and in the box's history. */
export const plannerAsk = (course: PlannerCourse, text: string) => `About ${course.code} (grade planner): ${text}`;

/** The whole request: instructions, the recent exchanges, the planner read just now (when it came in time), the question.
 *  The read's time is in its header, so each message's read is a new source: a kept session sends only sources it hasn't
 *  had (desktop/chat-sessions.ts sourcePrint), and a planner back to an earlier state (a what-if reset) must still go. */
export function plannerMessages(course: PlannerCourse, text: string, history: PlannerTurn[], snapshot?: string, at = Date.now()) {
  return [
    { role: "system", content: plannerSystem(course) },
    ...history,
    ...(snapshot?.trim() ? [{ role: "user", content: `${SOURCE_PREFIX}\n[${PLANNER_NOW}: ${course.code}, read with guc.planner at ${new Date(at).toISOString()}, just before this message]\n${snapshot.trim()}` }] : []),
    { role: "user", content: plannerAsk(course, text) },
  ];
}

/** The header of what the transcript's box knows when a message is sent. */
export const GPA_NOW = "GPA now";
/** The box under this term's subjects on the transcript (src/guc/GpaBox.tsx): the grades the person expects, set freely
 *  or taken from the grade planner. The ```gpa block is read by core/guc/gpa.ts readGpaBlock. */
export const GPA_SYSTEM = `You are Clem. The person is typing in the small box under this term's subjects on their GUC transcript. The page shows their GPA so far and, beside it, the GPA if this term goes the way they say. Each message comes with everything as it stands ("${GPA_NOW}" in the source material): answer from the newest one without reading it again. GUC's points: lower is better, 0.7 is an A+. `
  + `Change what the page expects with ONE fenced block whose info string is gpa, holding strict JSON with only the courses that change: {"courses":{"MATH 301":{"grade":"B+","hours":8},"DE 303":{"grade":"planner"}}}. "grade": a letter; a percent as a number (82); "planner" to follow that course's grade planner from now on (its marks, guesses and what-ifs, with the rest like their work so far); or null to clear it. "hours": the hours the course counts for in the GPA: its credit hours, except an English course (English, Scientific Methods, Presentation Skills, Research Paper Writing) counts half of them, and German level n counts 2n (German 3 is 6), which the page already knows. Use the course codes exactly as listed. `
  + `Do whatever they say, however unlikely: these are their own ifs, for any course, whether or not it has a grade plan, and never real marks. "Sync from my grade planner" is "planner" for every course that has something to go by there; name the ones that don't. Asked to guess for them, choose sensible grades from the numbers you have and say so. "Reset" is null for all. `
  + `A course counts only once it has credit hours, and the portal gives none for this term. Whenever you set a grade for a course without hours, add its hours in the same block if you can support them: what they told you, or the same course one level earlier in the list of earlier courses (Mathematics I for Mathematics III; that list gives counted hours), saying in a few words which you took that way. Parts of one course, like Physics III (t) and (P), share its hours between them. Ask for the ones you can't support; never make a number up. `
  + `To change marks inside a course (a quiz, the final), use {"kinetra":{"action":"guc.planner","subject":"<course code>",…}} and set that course to "planner". `
  + `The page works out the new GPA itself after your answer, so don't state one you would have to calculate. Besides the block, answer in one to three short plain sentences. No headings, lists or Markdown.`;
export function gpaMessages(text: string, history: PlannerTurn[], standing: string, at = Date.now()) {
  return [
    { role: "system", content: GPA_SYSTEM }, ...history,
    { role: "user", content: `${SOURCE_PREFIX}\n[${GPA_NOW}, at ${new Date(at).toISOString()}, just before this message]\n${standing}` },
    { role: "user", content: text },
  ];
}

/** The reply as the box shows it: no code blocks (tool requests), trimmed, short. While streaming, `work` (where the notes
 *  before a tool end and the answer begins) leaves those notes out. */
export function plannerReply(text: string, work?: number) {
  return (work !== undefined ? text.slice(work) : text).replace(/```[\s\S]*?(```|$)/g, "").trim().slice(0, 900);
}

/** `p`'s value, or undefined after `ms` (or when it fails): a slow pre-read never holds the question up. */
export function soon<T>(p: Promise<T>, ms = PREREAD_MS): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p.catch(() => undefined), new Promise<undefined>((done) => { timer = setTimeout(() => done(undefined), ms); })]).finally(() => clearTimeout(timer));
}
