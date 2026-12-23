// What Clem itself sends in a chat, message by message, with the real guides and the real prompt code (desktop/turn-prompt.ts)
// and no model call: `before` sends each message's guides as one text and its context in four, as Clem 0.3.97 did (the main thread's whole, where it cut them); `after` in
// named parts. Tokens are characters / 4. Run:
//   node --no-warnings --experimental-strip-types --import ./vendor/kinetra/scripts/_register.mjs scripts/bench-usage.ts
import { capabilityIndex, clemPlaybookParts } from "../core/clem-skills.ts";
import { answerExtras, coreAnswerInstructions, figureLanguage } from "../core/answer-format.ts";
import { titleInstruction } from "../core/chat-title.ts";
import { cliFileToolsGuide } from "../core/file-tools.ts";
import { TO_MAIN_GUIDE } from "../core/main-thread/handoff.ts";
import { MAIN_THREAD_NOTE } from "../core/main-thread/guide.ts";
import { buildContext } from "../core/main-thread/context.ts";
import { joinParts, partMessages, partOf, type Part } from "../core/message-parts.ts";
import { REACT_NOTE } from "../core/reactions.ts";
import { STUDY_SET_GUIDE } from "../core/study-request.ts";
import { workspaceParts } from "../desktop/ai-workspace.ts";
import { sentAfter } from "../desktop/chat-sessions.ts";
import { renderBlocks, type Block } from "../desktop/context-blocks.ts";
import { kinetraCli, kinetraExtraBlocks, needsKinetra } from "../desktop/kinetra-runtime.ts";
import { turnPrompt } from "../desktop/turn-prompt.ts";

const tok = (s: string) => Math.ceil(s.length / 4);
const ANSWER = "An answer of about five hundred tokens. ".repeat(50);
const files = Array.from({ length: 40 }, (_, i) => `Subjects/Circuits/Week ${1 + (i % 10)}/Lecture ${i + 1}.pdf`);
type Turn = { role: string; content: string; part?: string };
type Chat = { name: string; subject?: boolean; main?: boolean; guc?: boolean; says: string[]; made?: number };
const chats: Chat[] = [
  { name: "subject chat, studying", subject: true, guc: true, says: ["explain thevenin's theorem from lecture 3", "why is the load removed first?", "ok and norton?", "draw the circuit for it", "what is the difference between them", "give me an example with 12 V and two resistors", "solve it another way", "what will the quiz cover?", "make me 10 flashcards on this", "thanks, one more: what is superposition", "show me a diagram of it", "is it in the slides?"] },
  { name: "subject chat, making files", subject: true, guc: true, made: 4, says: ["make a pdf summary of lecture 4", "make the title bigger", "now one for lecture 5", "add a worked example", "what is a phasor?", "make a word version", "is anything missing from it?", "and a slide deck of lecture 6"] },
  { name: "general chat", says: ["help me write a personal statement", "make it shorter", "less formal", "what do you think of the opening?", "change the second paragraph", "good, translate it to german"] },
  { name: "main thread", main: true, guc: true, says: ["what's on today?", "remind me at 6 to call the lab", "what do I need on the final for a B in Circuits?", "plan my week", "any new announcements?", "move the reminder to 7", "how many absences do I have", "thanks"] },
];
const PREFIX = `You are Clem, an environment for thoughtful learning and professional work.\n\n${capabilityIndex}\n\n${figureLanguage}\n\n${coreAnswerInstructions}`;

export function runChat(chat: Chat, separate: boolean) {
  const turns: Turn[] = [], rows: { sent: number; prompt: string; fresh: string }[] = [];
  let sent: Set<string> | undefined, session = 0, reread = 0;
  for (const [i, say] of chat.says.entries()) {
    turns.push({ role: "user", content: say });
    const recent = turns.slice(-5).map((t) => t.content);
    const playbooks = clemPlaybookParts(say, { cli: true, subject: !!chat.subject, guc: !!chat.guc, main: !!chat.main, documents: !!chat.made && i > 0 });
    const extras = partOf("visuals and videos", answerExtras([say, ...recent]));
    let messages: Turn[];
    if (chat.main) {
      const instructions = [...extras, ...playbooks];
      messages = buildContext({ prefix: [PREFIX + "\n\n" + MAIN_THREAD_NOTE + "\n\n" + REACT_NOTE], profile: "Studies engineering at GUC, tutorial T14. Likes short answers.", now: `Today: 2026-12-20\nUnread: ${3 + (i >> 1)}`, guides: separate ? instructions : partOf("guides", joinParts(instructions)), messages: turns.slice(0, -1).map((t, n) => ({ id: "m" + n, at: n, role: t.role as "user", content: t.content })), current: say, recall: i % 2 ? [{ id: "x" + i, source: "Main thread", text: `Something said about this before, number ${i}.` }] : [] }).messages;
      if (!separate) messages = messages.map(({ role, content }) => ({ role, content }));
    } else {
      const parts: Part[] = [...extras, ...playbooks, ...partOf("the user's memory", "User-authorized memory for this scope: tutorial T14; likes worked examples."), ...(chat.subject ? [...partOf("saving study sets", STUDY_SET_GUIDE), ...partOf("passing things to the main thread", TO_MAIN_GUIDE)] : []), ...partOf("the title and summary markers", titleInstruction(i ? "Circuits" : null, undefined, i ? ["Start"] : []))];
      messages = [{ role: "system", content: PREFIX }, ...partMessages(parts, separate), ...partMessages(partOf("reactions", REACT_NOTE), separate), ...turns];
    }
    const madeHere = Array.from({ length: Math.min(chat.made || 0, i) }, (_, n) => `Made/chat/Summary ${n + 1}.pdf`);
    const note = workspaceParts("C:/work/clem", [...files, ...madeHere], [], { lane: "chat", here: chat.subject ? "Subjects/Circuits" : "" });
    const made = madeHere.length ? "FILES IN THIS CONVERSATION (made by Clem; change them in place, never as a new file):\n" + madeHere.map((f) => "- " + f).join("\n") : "";
    const needs = needsKinetra(say, madeHere.length > 0), context = turns.map((t) => t.content).join("\n");
    const recipes = kinetraExtraBlocks(say, madeHere.length > 0, { context }), tools = cliFileToolsGuide().trim();
    const guide = partOf("Kinetra guide", needs ? kinetraCli : "");
    const blocks: Block[] = separate
      ? [...note, ...guide, ...partOf("files made in this conversation", made), ...partOf("file tools", tools), ...recipes]
      : [...partOf("note", joinParts(note)), ...guide, ...partOf("file notes", [made, tools].filter(Boolean).join("\n\n")), ...partOf("extras", renderBlocks(recipes))];
    const turn = turnPrompt({ messages, blocks, rulesInSystem: true });
    const prompt = sent ? turn.continuation(sent) : turn.fresh;
    sent = sentAfter(sent || [], turn.prints);
    session += tok(prompt);
    reread += session;
    session += tok(ANSWER);
    rows.push({ sent: tok(prompt), prompt, fresh: turn.fresh });
    turns.push({ role: "assistant", content: ANSWER });
  }
  // `sent`: new input over the chat; `later`: what each message after the first adds; `session`: what a cold cache re-reads
  // at the end; `read`: everything read over the chat at one step a message (a tool step reads the session once more).
  return { rows, sent: rows.reduce((n, r) => n + r.sent, 0), later: Math.round(rows.slice(1).reduce((n, r) => n + r.sent, 0) / (rows.length - 1)), session, read: reread };
}
export { chats };

if (process.argv[1]?.endsWith("bench-usage.ts")) {
  const cut = (a: number, b: number) => `${a.toLocaleString("en")} → ${b.toLocaleString("en")} (${Math.round((100 * (b - a)) / a)}%)`;
  console.log("| Chat | messages | new input, whole chat | each later message | session at the end | read in all |\n|---|---|---|---|---|---|");
  for (const chat of chats) {
    const a = runChat(chat, false), b = runChat(chat, true);
    const same = a.rows.every((r, i) => r.fresh === b.rows[i].fresh);
    console.log(`| ${chat.name} | ${chat.says.length} | ${cut(a.sent, b.sent)} | ${cut(a.later, b.later)} | ${cut(a.session, b.session)} | ${cut(a.read, b.read)} |${same ? "" : " FRESH PROMPT DIFFERS"}`);
    if (process.argv.includes("--turns")) console.log(a.rows.map((r, i) => `   ${i + 1}: ${r.sent} → ${b.rows[i].sent}`).join("\n"));
  }
  process.exit(0);
}
