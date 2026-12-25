// What one case of the evaluation is (docs/overhaul/EVALUATION.md). A case is data only: the state Clem had at one
// moment, what happens then, and what the right outcome is. Real cases are JSON files outside git; made-up ones are in
// cases/. The same case runs on any version of Clem.

/** Database rows as the engine keeps them, by table, without owner_id. A column a version doesn't have is left out. */
export type Rows = Record<string, Record<string, unknown>[]>;
export type ChatTurn = { role: "user" | "assistant"; content: string; at: number; own?: string; via?: string; id?: string };
export type Step =
  /** GUC events that arrive now (guc_events rows), then a sweep of this kind (default: event). */
  | { do: "sweep"; kind?: "event" | "morning" | "midday" | "evening" | "weekly" }
  /** The ten-minute check: reminders, deadline reminders, what quiet hours held. */
  | { do: "tick" }
  | { do: "advance"; minutes: number }
  | { do: "insert"; rows: Rows }
  | { do: "say"; turns: ChatTurn[] }
  /** The person writes: on Telegram (`vps`: answered by the worker, which holds memory as the PC last sent it, not
   *  chosen for this message), in the app's main thread, or in a subject's chat (`space`; one new chat a case). */
  | { do: "telegram"; text: string; vps?: boolean } | { do: "app"; text: string } | { do: "subject"; space: string; text: string }
  /** The deadline reader on one course's texts (core/guc/deadline-ai.ts ReaderInput, `now` filled in). */
  | { do: "reader"; input: Record<string, unknown> }
  /** The memory pass on one message, and folding what is due. */
  | { do: "learn"; text: string; previous?: string; space?: string } | { do: "fold" };

/** All of these must be found in one message (regular expressions, any case; macros in score.ts: T(16:00), D(2026-12-15),
 *  M(6,10)). */
export type Match = string | string[];
export type Fact = { name: string; any: string[] };
export type Expect = {
  /** Each must be told, in exactly one message. `level`: the levels that are right for `key` (an event key). */
  tell?: { id: string; match: Match; facts?: Fact[]; key?: string; level?: string[] }[];
  /** Nothing may be said at all. */
  silent?: boolean;
  /** These may be told or not: neither counts. */
  may?: Match[];
  /** These must not be said, whatever else is (a fact that is wrong, another group's row, an old item in a new batch). */
  never?: { id: string; match: Match }[];
  /** At most this many messages. */
  max?: number;
  /** When they reach the person: at once, or held for the end of quiet hours. */
  reach?: "now" | "held";
  /** Requests that must be made (action, and fields as regular expressions), and ones that must not. */
  tools?: { id: string; action: string; fields?: Record<string, string> }[];
  noTools?: string[];
  /** What the answers hold, or must not (Telegram, app, a subject's chat). `step`: that step's answer alone. */
  answer?: (Fact & { step?: number })[]; notAnswer?: (Fact & { step?: number })[];
  /** What memory holds at the end, or must not. `empty`: nothing at all was kept. */
  notes?: Fact[]; notNotes?: Fact[]; empty?: boolean;
  /** The same for the notes days were folded into. */
  digests?: Fact[]; notDigests?: Fact[];
  /** What the deadline reader must return; `none`: nothing. */
  reader?: { id: string; title: string; due: string; place?: string }[] | "none";
};
export type Case = {
  id: string;
  /** "held": only ever run to compare. Its answers are not read while a change is being made, and nothing is tuned on it. */
  set: "dev" | "held";
  /** Which AI path it is about. */
  path: "proactive" | "reminder" | "telegram" | "app" | "reader" | "briefing" | "memory" | "fold";
  /** The kind of situation (duplicate, several grades, moved deadline, …). */
  type: string;
  source: "real" | "made-up";
  now: string;
  /** The saved workspace (spaces, plans, chats, memory…). */
  workspace: Record<string, unknown> & { chats: { id: string; kind: string; messages: ChatTurn[] }[] };
  rows: Rows;
  /** What memory already holds, in the engine's own form of a learned item (desktop/memory.ts Learned), and when. */
  memory?: { key: string; text: string; kind?: "fact" | "preference"; space?: string; kept?: boolean; until?: string; at: string }[];
  /** The newest event already looked at; later ones are news. Default: every row in `rows` is old. */
  seenUntil?: string;
  steps: Step[];
  expect: Expect;
  label: { evidence: string; confidence: "high" | "medium" | "low"; /** Set when Clem was wrong in real life. */ known?: string };
  /** Scripted replies for the offline mode, by call source (default ones otherwise), so tools' results are covered too. */
  script?: Record<string, string[]>;
};

export type Said = { step: number; at: number; text: string; own?: string };
export type ToolUse = { step: number; tool: Record<string, any>; result: string };
export type CallRow = { source: string; user: string; system: string; answer: string; input: number; cached: number; output: number; reasoning: number; chars: number; /** From starting the call to its end, without any time spent waiting for its turn. */ ms: number; /** To the first words. */ first: number };
/** What Clem did in one run of a case: everything scoring needs, so an expectation can change without a new run. */
export type Outcome = {
  said: Said[]; answers: { step: number; text: string }[]; tools: ToolUse[];
  levels: Record<string, string>; pushed: { at: number; key: string }[]; held: { due: number; key: string }[];
  reader?: { id?: string; title: string; due: string; place?: string }[] | null; notes?: string[]; digests?: string[]; /** What the engine warned about: an AI that could not speak, a sync that failed. */ warned?: string[];
};
export type Check = { area: string; name: string; ok: boolean };
