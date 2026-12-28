// Slash commands: typed anywhere in a message as "/name", shown as a chip in the composer and in the sent message. Each one
// becomes an explicit instruction for the model and pulls in the playbooks that do the job (see clem-skills.ts and
// skills.ts), so a command never depends on the model guessing what "/pdf" means. /visual, /flashcards and
// /quiz keep their own handling in the app; for those the text reaches the model as before.
/** The words /report puts before a message. The technical report layout is only ever used when they are there, so
 *  the person gets one by asking with the command, never because they said "report" in passing. */
export const technicalReport = "Make this as a technical report";
/** Whether these words (as typed, or as the model reads them) came with /report. */
export const asksTechnicalReport = (said: string) => said.includes(technicalReport) || readCommand(said)?.command.id === "report";

export type SlashCommand = {
  id: string;
  label: string;
  icon: string;
  description: string;
  /** Composer placeholder once the command is chosen. */
  placeholder: string;
  /** What the model is told, placed before the person's words. Absent for commands the app handles itself. */
  instruction?: (rest: string) => string;
  /** Clem playbooks to include (ids from clem-skills.ts). */
  skills?: string[];
  /** Built-in workflow to include (id from skills.ts). */
  workflow?: string;
  /** Only offered inside a subject. */
  subjectOnly?: boolean;
};

export const slashCommands: SlashCommand[] = [
  { id: "visual", label: "Visual", icon: "visuals", description: "Draw an interactive visual", placeholder: "What should Clem draw?", skills: ["visuals"] },
  { id: "figure", label: "Figure", icon: "visuals", description: "Draw it like a textbook figure", placeholder: "Which circuit, setup or idea should Clem draw?", skills: ["figures", "notation"],
    instruction: () => "Draw this as a textbook figure, like one printed in a textbook, shown in the chat (never as an image file): a ```kinetra block {\"title\",\"caption\",\"module\",\"fn\",\"args\"} from the matching Kinetra figure recipe, with its structure kept and its values changed: a circuit as a schematic (diagram/circuit_schematic renderCircuit, the topology copied exactly and \"layout\" giving every node the position it has in the source figure), a logic circuit, a ray diagram, a free-body diagram, apparatus (clem illustration), a flowchart, cycle, tree, chart or graph for other subjects, or any other engineering or physics figure no recipe covers (beams, trusses, Mohr's circle, P–V, Bode, block diagrams, state machines, datapaths, phasors, op-amps, lab apparatus, molecules, geometry, networks, pedigrees, cells…) composed with {\"module\":\"clem\",\"fn\":\"compose\"} after reading the kinetra-compose skill and composeParts. Make it correct (topology and values from the problem, forces with the right directions and proportional lengths). When the setup has several parts or stages, draw one figure each. Only if I ask for 3D or for something to move, use a ```visual \"3d\" scene or an animated figure instead. Then say in two or three lines what the figure shows." },
  { id: "pdf", label: "PDF", icon: "cmd-pdf", description: "Make a formatted PDF document", placeholder: "What should the document cover?", skills: ["documents"],
    instruction: () => "Make this as a PDF document with the Kinetra pdf action, not as a chat answer. Choose the right kind of document, a specific title and one section per heading." },
  { id: "report", label: "Report", icon: "files", description: "A typeset technical report", placeholder: "What should the report cover?", skills: ["documents"], workflow: "report",
    instruction: () => `${technicalReport} with the Kinetra pdf action and "kind":"report": the technical report layout (abstract, numbered sections, figures, tables and references), not a chat answer.` },
  { id: "research", label: "Research", icon: "research", description: "Search the web and cite every source", placeholder: "What should Clem research?", skills: ["web", "numbers"], workflow: "research",
    instruction: () => "Research this properly: search the web with several specific queries, compare sources, and link every claim to its source. Say what is uncertain or disputed." },
  { id: "explain", label: "Explain", icon: "cmd-explain", description: "Teach it step by step", placeholder: "What should Clem explain?", skills: ["notation"], workflow: "tutor",
    instruction: () => "Teach this step by step as a tutor: start from what I likely know, one idea at a time, one worked example, then one short question to check I understood." },
  { id: "solve", label: "Solve", icon: "cmd-solve", description: "A worked solution with checked numbers", placeholder: "Paste the problem…", skills: ["numbers", "notation"], workflow: "problem-solving",
    instruction: () => "Give a complete worked solution: givens and unknowns, the method and why, every step with units, the answer clearly marked, and a ```check block for the key numbers." },
  { id: "summarize", label: "Summarize", icon: "cmd-summarize", description: "Summarize a file, link or text", placeholder: "What should Clem summarize?", skills: ["files", "video-notes"], workflow: "summary",
    instruction: () => "Summarize this: the main point first in one or two sentences, then the key points in order, then anything I should act on. Work only from the material supplied or linked." },
  { id: "notes", label: "Notes", icon: "cmd-notes", description: "Study notes from a lecture, video or file", placeholder: "Which lecture, video or topic?", skills: ["video-notes", "files"], workflow: "study-guide",
    instruction: () => "Make clear study notes from this: sections that follow the material's own structure, key definitions and formulas, worked examples, and a short recap at the end." },
  { id: "videos", label: "Videos", icon: "play", description: "Find YouTube videos that explain it", placeholder: "What topic?", skills: ["videos"], workflow: "youtube",
    instruction: () => "Find 2–4 real YouTube videos that explain this well, using web search, and link each one so it plays in the chat, with one line on why it fits." },
  { id: "slides", label: "Slides", icon: "slides", description: "A slide deck to export to PowerPoint", placeholder: "What is the presentation about?", skills: ["export"], workflow: "slides",
    instruction: () => "Write this as a slide deck: a title slide, then one # heading per slide with 3–5 short bullets, speaker notes under each slide, ready to export to PowerPoint." },
  { id: "flashcards", label: "Flashcards", icon: "cmd-flashcards", description: "Make a flashcard deck in this subject", placeholder: "Which topic or material?", skills: ["study"], subjectOnly: true },
  { id: "quiz", label: "Quiz", icon: "cmd-quiz", description: "Make a quiz in this subject", placeholder: "Which topic or material?", skills: ["study"], subjectOnly: true },
  { id: "routine", label: "Routine", icon: "cmd-routine", description: "Run something on a schedule", placeholder: "What should run, and when?", skills: ["automations"],
    instruction: () => "Set this up as a Clem routine: propose it in one ```automation block with a clear name, the time and repeat, and the exact prompt it should run." },
  { id: "remember", label: "Remember", icon: "cmd-remember", description: "Save something to memory", placeholder: "What should Clem remember?", skills: ["memory"],
    instruction: () => "Remember that" },
  { id: "outline", label: "Outline", icon: "cmd-outline", description: "Plan an essay, report or talk", placeholder: "What are you writing?", workflow: "essay",
    instruction: () => "Write an outline for this, not the full text: a one-line thesis or aim, then numbered sections with two or three points each and the evidence each point needs. End with what I still need to find out." },
  { id: "feedback", label: "Feedback", icon: "cmd-feedback", description: "Honest feedback on your work", placeholder: "Paste or attach your work…", workflow: "editing",
    instruction: () => "Give honest, specific feedback on this work: what works, the three changes that would improve it most (quote the passage each one is about), then smaller fixes. Keep my voice; don't rewrite it all." },
  { id: "compare", label: "Compare", icon: "compare", description: "Compare options side by side", placeholder: "What should Clem compare?", skills: ["web"], workflow: "decision",
    instruction: () => "Compare these side by side: a table with the criteria that matter as rows, a short note on each real difference, then a clear recommendation and when the other option would win." },
  { id: "plan", label: "Plan", icon: "cmd-plan", description: "A plan Clem keeps up to date", placeholder: "What, and by when?", skills: ["plans"],
    instruction: () => "Make this a Clem plan: work back from the deadlines, put fixed dates (quizzes, exams, submissions) in as milestones, break the work into dated tasks small enough to start today, and propose it with one ```plan block per subject or project. Ask only if a deadline or what has to be done is missing." },
  { id: "variable-plan", label: "Variable plan", icon: "cmd-plan", description: "A course plan that updates itself", placeholder: "Which subject, and how much do you want to study it?", skills: ["variable-plan", "plans"],
    instruction: () => "Set up a variable plan for this subject: the plan for the whole course that you keep up to date yourself from its announcements, files and deadlines. Follow VARIABLE PLANS: look at the course first, then ask me what you need to know in one short message, then make the plan." },
  { id: "mnemonic", label: "Mnemonic", icon: "cmd-mnemonic", description: "A memory trick that sticks", placeholder: "What do you need to remember?", skills: ["notation"],
    instruction: () => "Make this easy to remember: two or three different memory tricks (an acronym, a vivid image or story, a rhyme), then say which one fits best and why. Keep every fact correct." },
  { id: "debate", label: "Debate", icon: "cmd-debate", description: "The strongest case on each side", placeholder: "Which question or claim?", skills: ["web"],
    instruction: () => "Argue both sides of this: the strongest case for, the strongest case against, the evidence each relies on, where they really disagree, and a fair verdict on which is better supported." },
  { id: "translate", label: "Translate", icon: "cmd-translate", description: "Translate and keep the tone", placeholder: "What, and into which language?",
    instruction: () => "Translate this faithfully, keeping its tone and formatting. If no language is named, ask which one. After the translation, note any phrase that has no exact equivalent." },
  { id: "compact", label: "Compact", icon: "cmd-compact", description: "Shrink this chat to a brief and keep going", placeholder: "Anything to keep in focus? (optional)",
    instruction: (rest) => `Compact this conversation into a brief I can continue from: the goal, decisions made, key facts, numbers and sources, what is still open, and where we stopped.${rest.trim() ? " Keep this in focus: " + rest.trim() + "." : ""} Use short headed lists. No preamble.` },
  { id: "handoff", label: "Handoff", icon: "cmd-handoff", description: "Continue in a fresh chat with a brief", placeholder: "What should the next chat do? (optional)",
    instruction: (rest) => `Write a handoff brief so a fresh chat can pick this up with no other context: the goal, what has been done and decided, key facts and sources, open questions, and the next steps.${rest.trim() ? " The next chat will: " + rest.trim() + "." : ""} Address it to the next chat. No preamble.` },
  { id: "skill", label: "Skill", icon: "skills", description: "Clem writes a skill and saves it", placeholder: "What should the skill do?", skills: ["own-skills"], workflow: "create-skill",
    instruction: (rest) => rest.trim()
      ? "Write this as a reusable Clem skill and save it now with edit.skill, then say in a line or two what you saved. Decide the details yourself; ask one short question first only if you can't tell what the skill is for. If this asks to change or delete a skill I have, do that instead."
      : "I want a new Clem skill. If this conversation shows a way of working worth keeping, write it as a skill and save it now with edit.skill; otherwise ask me, in one short question, what it should do, and save it once I answer." },
];

const byId = new Map(slashCommands.map((c) => [c.id, c]));
// There were two commands for skills until 0.3.96; the old name still works in messages already sent.
byId.set("skill-creator", byId.get("skill")!);
byId.set("variable", byId.get("variable-plan")!);

/** The first command in a message ("/name" at the start or after a space) and the message without it, or null. */
export function readCommand(text: string): { command: SlashCommand; rest: string } | null {
  // Code the message quotes is not a command: ``` blocks and `inline` code keep their length, so places still match.
  const read = text.replace(/```[\s\S]*?(?:```|$)|`[^`\n]+`/g, (code) => ".".repeat(code.length));
  for (const m of read.matchAll(/(^|\s)\/([a-z]+(?:-[a-z]+)*)(?=\s|$)/gi)) {
    const command = byId.get(m[2].toLowerCase());
    if (!command) continue;
    const start = m.index + m[1].length, end = start + m[2].length + 1;
    const before = text.slice(0, start).replace(/[ \t]+$/, ""), after = text.slice(end).replace(/^[ \t]+/, "");
    return { command, rest: (before && after && !before.endsWith("\n") ? before + " " + after : before + after).replace(/^\s+/, "") };
  }
  return null;
}

/** A message with its command moved to the front, as "/name rest", so the chip always sits before the words. */
export function leadingCommand(text: string) {
  const found = readCommand(text);
  return found ? `/${found.command.id} ${found.rest}` : text;
}

/** Commands matching what has been typed after "/" (before any space), best matches first. */
export function commandsFor(typed: string, inSubject: boolean) {
  const q = typed.toLowerCase();
  return slashCommands
    .filter((c) => (inSubject || !c.subjectOnly) && (c.id.startsWith(q) || c.label.toLowerCase().includes(q) || (q.length > 1 && c.description.toLowerCase().includes(q))))
    .sort((a, b) => Number(!a.id.startsWith(q)) - Number(!b.id.startsWith(q)));
}

/** What the model reads for a message: the command's instruction, then the person's words. */
export function expandCommand(text: string) {
  const found = readCommand(text);
  if (!found?.command.instruction) return text;
  const instruction = found.command.instruction(found.rest);
  return found.command.id === "remember" ? `${instruction} ${found.rest.replace(/^that\s+/i, "")}` : `${instruction}\n\n${found.rest}`;
}
