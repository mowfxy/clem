import { BRIEF_PREFIX } from "../core/chat-context.ts";
import { goneParts, instructionsPrint, memoryPrints, sourcePrint } from "./chat-sessions.ts";
import { contextPrint, renderBlocks, type Block } from "./context-blocks.ts";
import type { Memory } from "./memory.ts";
import { believed, memoryChanges } from "./memory-changes.ts";
import { attachedSources, composePrompt, standingNote } from "./prompt.ts";

/** Parts that hold only while something is there (a file is open, a folder is linked): a kept session that was sent one is
 *  told when it no longer holds. A guide that merely isn't needed by this message is not among them. */
const PASSING = ["the file open beside the chat", "this folder's files", "attachments", "files made", "linked folders", "other linked folders"];

/**
 * One message's prompt, whole (`fresh`, for a new session) or as what a kept session lacks (`continuation`), and the
 * fingerprints of all it carries (`prints`, what the session has been sent once it answers). Everything that goes with a
 * message is in named parts, each sent once per session and again only when it changes: a guide the session already holds
 * word for word is named, not repeated.
 */
export function turnPrompt({ messages, sources = [], memories = [], memoryScope, name, blocks, rulesInSystem, current }: {
  messages: { role: string; content: string; part?: string }[];
  sources?: { source: string; text: string }[];
  memories?: Omit<Memory, "embedding">[];
  memoryScope?: string;
  name?: string;
  blocks: Block[];
  rulesInSystem?: boolean;
  /** Every note there is now: a kept session is then told which topics it was given have changed (desktop/memory-changes.ts). */
  current?: Omit<Memory, "embedding">[];
}) {
  const memory = memoryPrints(name, memories);
  // Numbered when unnamed, as composePrompt counts them. A brief of the chat's older turns is one part wherever it stands.
  const systems = messages.filter((m) => m.role === "system" && m.content.trim()).map((m, i) => {
    const part = m.part ?? (m.content.startsWith(BRIEF_PREFIX) ? "earlier turns" : i);
    return { name: m.part, part, print: instructionsPrint(m.content.trim(), part) };
  });
  const names = systems.flatMap((s) => (s.name ? [s.name] : [])), here = blocks.map((b) => b.part);
  // Which parts apply is remembered too, so they are named again only when that changes.
  const applies = instructionsPrint(names.join("; "), "applies");
  const prints = [
    ...blocks.map(contextPrint), ...systems.map((s) => s.print), applies,
    ...PASSING.flatMap((part) => [...(here.includes(part) ? [] : [contextPrint({ part, text: "" })]), ...(names.includes(part) ? [] : [instructionsPrint("", part)])]),
    memory.name, ...memory.items, ...[...attachedSources(messages), ...sources].map(sourcePrint),
    ...(current ? believed(memories) : []),
  ];
  const common = { messages, sources, memoryScope, rulesInSystem };
  const continuation = (sent: Set<string>) => {
    // A session that has the conversation needs no brief of its older turns; one just compacted (nothing in `sent`) does.
    const again = systems.flatMap((s, i) => (sent.has(s.print) || sent.size && s.part === "earlier turns" ? [] : [i]));
    const held = again.some((i) => systems[i].name) || !sent.has(applies) ? systems.flatMap((s, i) => (s.name && !again.includes(i) ? [s.name] : [])) : [];
    const gone = [...goneParts(sent, "instructions", PASSING, names), ...goneParts(sent, "context", PASSING, here)];
    const changed = current && memoryChanges(sent, memories, current);
    // What the session holds after this message depends on what it held before.
    if (changed) prints.splice(prints.length - believed(memories).length, Infinity, ...changed.prints);
    return composePrompt({
      ...common,
      ...(changed?.told ? { memoryChanged: changed.told } : {}),
      unsent: (s) => !sent.has(sourcePrint(s)),
      memories: memories.filter((_, i) => !sent.has(memory.items[i])),
      name: sent.has(memory.name) ? undefined : name,
      extra: renderBlocks(blocks.filter((b) => !sent.has(contextPrint(b)))),
      continued: true,
      resendInstructions: again,
      standing: [standingNote(held), gone.length ? `No longer the case: ${gone.join("; ")}.` : ""].filter(Boolean).join(" "),
    });
  };
  return { fresh: composePrompt({ ...common, memories, name, extra: renderBlocks(blocks) }), prints, continuation };
}
