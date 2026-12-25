// Changes to memory that change what an AI is sent, each off until its measurements say it is better. A switch is an
// environment variable set to 1 where Clem runs on the PC; the PC tells the VPS worker which ones are on.
export const MEMORY_SWITCHES = {
  /** The learning AI sees each topic's newest notes, not its first 300 characters. */
  known: "CLEM_MEMORY_KNOWN",
  /** The AI can look things up in everything Clem remembers (memory.search), everywhere it answers. */
  search: "CLEM_MEMORY_SEARCH",
  /** "Remember this" and "forget this" take effect at once on Telegram (memory.remember, memory.forget). */
  telegram: "CLEM_MEMORY_TELEGRAM",
  /** A chat's kept session is told when a note it was sent is corrected or forgotten. */
  changes: "CLEM_MEMORY_CHANGES",
  /** The VPS worker chooses the notes for each message, as the PC does, from the notes themselves. */
  vps: "CLEM_MEMORY_VPS",
  /** The main thread and Telegram are given the notes of a subject the message is about. */
  subjects: "CLEM_MEMORY_SUBJECTS",
  /** The organizer's sweeps and plan reviews are given what the person told Clem ("I dropped that course"). */
  sweep: "CLEM_MEMORY_SWEEP",
  /** The learning AI reads every message and what it keeps is kept: no word list decides before or after it. */
  learnAll: "CLEM_MEMORY_LEARN_ALL",
} as const;
export type MemorySwitch = keyof typeof MEMORY_SWITCHES;
export type MemorySwitches = Partial<Record<MemorySwitch, boolean>>;
/** The AI's own memory actions, each there only while its switch is on (desktop/memory-tools.ts runs them). */
export const MEMORY_SEARCH = "memory.search";
export const MEMORY_REMEMBER = "memory.remember", MEMORY_FORGET = "memory.forget";
/** `telegram`: on Telegram, where the AI's answers hold no memory blocks (desktop/memory.ts) to do it with. */
export const memoryActions = (on: MemorySwitches, telegram = false) => [...(on.search ? [MEMORY_SEARCH] : []), ...(on.telegram && telegram ? [MEMORY_REMEMBER, MEMORY_FORGET] : [])];
/** The switches that are on. */
export function memorySwitches(env: Record<string, string | undefined> = globalThis.process?.env ?? {}): MemorySwitches {
  return Object.fromEntries(Object.entries(MEMORY_SWITCHES).flatMap(([name, key]) => (env[key] === "1" ? [[name, true]] : [])));
}
