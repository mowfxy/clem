/**
 * A project's coordinator: the person talks to it, and it opens threads with subagents it starts for parts of the work.
 * Each subagent gets a role the coordinator names and a brief; the models and thinking levels come from the project's
 * settings. Replies carry a few directives on their own lines, read here and never shown:
 *
 *   [[react: 👍]]                           react to the message being answered (alone: a reaction instead of a reply)
 *   [[thread: Researcher | Title | Brief]]  open a thread with a subagent in that role ([[delegate: …]] is read the same)
 *   [[remember: launch, dates | Dec 3]]     keep a note under a topic (the first tag) in the project's memory file (core/project-memory.ts)
 *   [[recall: words]]                       look something up in that file before answering
 *   [[summary: One sentence]]               (subagents) what the thread produced, for the coordinator's later turns
 *
 * Only what each turn needs is sent: the last few messages, one-line outcomes of threads instead of their text, and the
 * memory lines that match. Threads run in the background while the person keeps talking; each texts the coordinator when
 * its work ends, and once none is left working the coordinator answers all the new reports in one reply.
 */
import { cut, cutEnd } from "./text-cut.ts";
import type { ProjectRoom, ProjectTeam, ProjectThread, Reaction, RoomMessage, Space } from "./types";
import { entry, forgetNote, memoryLines, recall, remember, type MemoryEntry } from "./project-memory.ts";
import { looksSecret } from "./secrets.ts";
import { asksToForget } from "./memory-ask.ts";

export const REACTIONS = ["👍", "❤️", "😂", "🎉", "👀", "✅", "🤔", "🙏"];

export const teamOf = (space: Space): ProjectTeam => space.team || {};
export const emptyRoom = (spaceId: string): ProjectRoom => ({ spaceId, messages: [], threads: [] });

/** A subagent's name as shown: the role the coordinator gave it (older threads stored a lower-case id like "researcher"). */
export const roleName = (role: string) => {
  const r = role.trim() || "Subagent";
  return /^[a-z][a-z-]*(-\d+)?$/.test(r) ? r.replace(/-\d+$/, "").replace(/^./, (c) => c.toUpperCase()).replace(/-/g, " ") : r;
};

/** Model and thinking for the coordinator and for subagents; subagents follow the coordinator unless set apart. */
export function modelsOf(team: ProjectTeam, fallback?: string) {
  const coordinator = { model: team.coordinatorModel || fallback, effort: team.coordinatorEffort };
  return { coordinator, agent: team.agentModel ? { model: team.agentModel, effort: team.agentEffort } : { model: coordinator.model, effort: team.agentEffort ?? coordinator.effort } };
}
export type Run = { model?: string; effort?: string };

// ---------------------------------------------------------------- directives

export type Directives = {
  react?: string;
  delegate: { agent: string; title: string; task: string }[];
  remember: { tags: string[]; text: string }[];
  recall: string[];
  forget: string[];
  summary?: string;
};
const DIRECTIVE = /\[\[\s*(react|delegate|thread|remember|recall|forget|summary)\s*:\s*([\s\S]*?)\]\]/gi;
const isEmoji = (s: string) => /^\p{Extended_Pictographic}/u.test(s) && s.length <= 8;

/** The text to show and the directives in a reply. While streaming, a directive still being written is hidden too. */
export function readReply(raw: string, streaming = false): { text: string; directives: Directives } {
  const d: Directives = { delegate: [], remember: [], recall: [], forget: [] };
  // What stands in a code block is shown as it is (an answer explaining these lines doesn't run them).
  const code = [...raw.matchAll(/^[ \t]*(```|~~~)[^\n]*\n[\s\S]*?^[ \t]*\1[ \t]*$/gm)].map((m) => [m.index, m.index + m[0].length]);
  let text = raw.replace(DIRECTIVE, (whole, kind: string, body: string, at: number) => {
    if (code.some(([from, to]) => at >= from && at < to)) return whole;
    const value = body.trim();
    switch (kind.toLowerCase()) {
      case "react": { const e = value.split(/\s+/)[0]; if (isEmoji(e)) d.react = e; break; }
      case "thread": case "delegate": {
        const parts = value.split("|").map((s) => s.trim());
        // Role | Title | Brief; Title | Brief and a bare brief work too.
        const [agent, title, ...rest] = parts.length >= 3 ? parts : parts.length === 2 ? ["Subagent", ...parts] : ["Subagent", "", parts[0]];
        const task = rest.join(" | ").trim() || title || "";
        if (task) d.delegate.push({ agent: (agent || "Subagent").slice(0, 40), title: (title || task).slice(0, 80), task: task.slice(0, 6000) });
        break;
      }
      case "remember": {
        const cut = value.indexOf("|");
        const tags = cut > 0 ? value.slice(0, cut).split(/[\s,]+/).filter(Boolean) : [];
        const fact = (cut > 0 ? value.slice(cut + 1) : value).trim();
        // Passwords, keys and account numbers never go into the project's memory file.
        if (fact && !looksSecret(fact)) d.remember.push({ tags, text: fact });
        break;
      }
      case "recall": if (value) d.recall.push(value.slice(0, 200)); break;
      case "forget": if (value) d.forget.push(value.slice(0, 400)); break;
      case "summary": if (value) d.summary = cut(value, 300); break;
    }
    return "";
  });
  if (streaming) { const open = text.lastIndexOf("[["); if (open >= 0 && !text.slice(open).includes("]]")) text = text.slice(0, open); }
  return { text: text.replace(/\n{3,}/g, "\n\n").trim(), directives: d };
}

// ---------------------------------------------------------------- what each request carries

type Turn = { role: "system" | "user" | "assistant"; content: string };
const HISTORY_CHARS = 7000, HISTORY_COUNT = 14, REPORT_CHARS = 5000, FILES_IN_PLAY = 8;

const nameOf = (by: string) => by === "you" ? "the person" : by === "coordinator" ? "you" : roleName(by);
/** What the model reads about a message's files; their contents reach it through `Ask`'s `files`. */
const filesNote = (m: RoomMessage) => m.files?.length ? `${m.content ? "\n" : ""}(the person sent: ${m.files.map((f) => f.name).join(", ")})` : "";
const reactionNote = (reactions: Reaction[] | undefined) => reactions?.length ? `\n(reactions: ${reactions.map((r) => `${nameOf(r.by)} ${r.emoji}`).join(", ")})` : "";

const lastIndex = (list: RoomMessage[], is: (m: RoomMessage) => boolean) => { for (let i = list.length - 1; i >= 0; i--) if (is(list[i])) return i; return -1; };
const lastReply = (room: ProjectRoom) => lastIndex(room.messages, (m) => m.from === "coordinator" && m.status !== "writing");
/** What a thread sent that the coordinator has not answered yet. */
const unanswered = (room: ProjectRoom) => room.messages.slice(lastReply(room) + 1).filter((m) => m.report);
/** Whether the coordinator owes the person a reply: a thread finished or failed. Only stopped threads ask for nothing. */
export const reportsWaiting = (room: ProjectRoom) => unanswered(room).some((m) => room.threads.find((t) => t.id === m.report)?.status !== "stopped");

function reportFor(room: ProjectRoom, m: RoomMessage) {
  const t = room.threads.find((x) => x.id === m.report);
  if (!t) return m.content;
  const work = t.messages.filter((x) => x.from === t.agent && x.content.trim()).at(-1);
  const said = work && cut(work.content, REPORT_CHARS);
  const body = t.status === "stopped" ? "(the person stopped this thread; work without it)" : t.status === "failed" ? "(this thread failed; work around it)" : said || m.content;
  return `(Thread report · ${t.agent} · "${t.title}")\n${body}`;
}

/** The newest messages that fit, oldest first; each coordinator message notes its threads' one-line outcomes. */
export function coordinatorHistory(room: ProjectRoom, chars = HISTORY_CHARS, count = HISTORY_COUNT): Turn[] {
  const out: Turn[] = [];
  let room_ = chars;
  const answered = lastReply(room);
  for (let i = room.messages.length - 1; i >= 0 && out.length < count; i--) {
    const m = room.messages[i];
    if (m.status === "writing") continue;
    // A report in full until it is answered; after that the coordinator's message carries the thread's one-line outcome.
    if (m.report) { if (i > answered) out.unshift({ role: "user", content: reportFor(room, m) }); continue; }
    const threads = (m.threads || []).map((id) => room.threads.find((t) => t.id === id)).filter((t): t is ProjectThread => !!t)
      .map((t) => `\n(thread ${t.id.slice(0, 6)} · ${roleName(t.agent)} · "${t.title}" · ${t.status}${t.summary ? ": " + t.summary : ""})`).join("");
    let content = (m.content || (m.reactions?.some((r) => r.by === "coordinator") ? "(you reacted instead of replying)" : "")) + filesNote(m) + threads + reactionNote(m.reactions);
    if (!content.trim()) continue;
    if (content.length > room_) { if (out.length) break; content = cutEnd(content, room_); }
    room_ -= content.length;
    out.unshift({ role: m.from === "you" ? "user" : "assistant", content });
  }
  return out;
}

function projectBlock(space: Space) {
  return [`Project: ${space.name}`, space.description && `About it: ${cut(space.description, 600)}`, space.memory.trim() && `The person's instructions for this project (follow them):\n${cut(space.memory.trim(), 2000)}`].filter(Boolean).join("\n");
}

export function coordinatorSystem(space: Space, memory: MemoryEntry[]) {
  return `You are the coordinator of a project in Clem. The person talks to you; you answer them and open threads with subagents for parts of the work. Each thread is a separate subagent with a role you choose; the person can open and read it.

${projectBlock(space)}

How to reply:
- To open a thread, add one line per thread: [[thread: Role | short title | the full brief, with everything the subagent needs, since it cannot see this chat]]. Pick a role that fits the work (Researcher, Writer, Critic, Analyst, Engineer, Designer, Planner, Fact-checker, or your own). Say in one short sentence what you handed off. You will get each thread's report and then write one combined answer.
- Threads run in the background and text you here when their work ends, so never wait for one or say you will check on it. The person can keep talking to you meanwhile. Once none is left working you get their reports and write the person one reply.
- When the person asks for a thread, an agent, a subagent or work in the background, always open a thread for it, even for something small, and give the subagent the actual task.
- Otherwise open threads for work that benefits from a specialist or from running in parallel (up to ${MAX_THREADS} at once); answer simple questions yourself.
- Reactions are rare. Most replies carry none; never add one just to acknowledge a request you are answering. When a message asks for nothing (thanks, ok, a sign-off), reply with only [[react: emoji]] (one of ${REACTIONS.join(" ")}) instead of words.
- To keep a durable fact (a decision, deadline, preference, constraint, number), add [[remember: topic, tag | a few words]]. The first tag is its topic, one area of the project's work (launch, pricing, audience): reuse a topic that exists so the fact joins it. Write a fragment, not a sentence. Never store what is already in the memory below.
- When the person asks you to forget something in the project's memory, add [[forget: the note's words, copied from memory]] and say what you removed. A fact that changed is replaced by remembering the new one.
- If the memory below may be missing something you need, reply with only [[recall: search words]] and you will get the matching lines.
- Directive lines are hidden from the person. Keep answers short and concrete.

Project memory that matches this message (not the whole file):
${memory.length ? memoryLines(memory) : "(nothing relevant)"}`;
}

export function agentSystem(space: Space, role: string, memory: MemoryEntry[]) {
  return `You are a subagent on a project in Clem, working as: ${roleName(role)}. The project's coordinator started you for one task in this thread; the person may read along and add messages.

${projectBlock(space)}

How to reply:
- Do the task fully and reply with the result itself, written for the coordinator. No greeting, no restating the brief.
- If a message only needs acknowledging, reply with only [[react: emoji]] (one of ${REACTIONS.join(" ")}). Otherwise do not react.
- Keep a durable fact the project should not lose with [[remember: topic, tag | a few words]]; the first tag is its topic.
- End with [[summary: one sentence on what you found or made]].

Project memory that matches this task:
${memory.length ? memoryLines(memory) : "(nothing relevant)"}`;
}

export function threadHistory(thread: ProjectThread, chars = 24000): Turn[] {
  const out: Turn[] = [];
  const turns = thread.messages.map((m): Turn | null => {
    const said = m.content + filesNote(m);
    if (m.status === "writing" || !said.trim()) return null;
    return { role: m.from === thread.agent ? "assistant" : "user", content: m.from === "you" ? `(The person, not the coordinator:) ${said}` : said };
  }).filter((t): t is Turn => !!t);
  // The first message is the task: the subagent sees nothing else of the chat, so it is never dropped.
  const brief = turns.shift();
  let room = chars - (brief ? Math.min(brief.content.length, Math.floor(chars / 2)) : 0);
  for (const t of turns.reverse()) {
    if (t.content.length > room && out.length) break;
    out.unshift({ ...t, content: cutEnd(t.content, room) });
    room -= t.content.length;
  }
  return brief ? [{ ...brief, content: out.length ? cut(brief.content, Math.floor(chars / 2)) : cut(brief.content, chars) }, ...out] : out;
}

// ---------------------------------------------------------------- running a turn

/** The files a turn reads, newest first: the whole project shares them, so a thread sees what the person gave the
 *  coordinator and the other way round; a thread's own come first. */
export function filesInPlay(room: ProjectRoom, thread?: ProjectThread, max = FILES_IN_PLAY) {
  const all = [...room.messages, ...room.threads.flatMap((t) => t.messages)].sort((a, b) => b.at - a.at);
  const order = thread ? [...[...thread.messages].reverse(), ...all] : all;
  return [...new Set(order.flatMap((m) => (m.files || []).map((f) => f.id)))].slice(0, max);
}

export type Ask = (messages: Turn[], opts: { model?: string; effort?: string; scope: string; chat: string; signal: AbortSignal; onText: (text: string) => void; tools?: boolean; /** Stored files this turn reads. */ files?: string[] }) => Promise<string>;
export type Room = {
  get: () => ProjectRoom;
  set: (fn: (room: ProjectRoom) => ProjectRoom) => void;
  memory: () => MemoryEntry[];
  saveMemory: (entries: MemoryEntry[]) => Promise<unknown> | void;
};
/** Since the person last spoke, at most: a reply that hands work out, one that may ask for a little more, and the closing reply. */
const MAX_THREADS = 4, ROUNDS = 3;
const uid = () => crypto.randomUUID();

function patchMessage(room: ProjectRoom, id: string, fn: (m: RoomMessage) => RoomMessage): ProjectRoom {
  return { ...room, messages: room.messages.map((m) => m.id === id ? fn(m) : m) };
}
function patchThread(room: ProjectRoom, id: string, fn: (t: ProjectThread) => ProjectThread): ProjectRoom {
  return { ...room, threads: room.threads.map((t) => t.id === id ? fn({ ...t, updated: Date.now() }) : t) };
}
export function toggleReaction(reactions: Reaction[] | undefined, emoji: string, by: string): Reaction[] {
  const list = reactions || [];
  return list.some((r) => r.by === by && r.emoji === emoji) ? list.filter((r) => !(r.by === by && r.emoji === emoji)) : [...list, { emoji, by }];
}
const addReaction = (reactions: Reaction[] | undefined, emoji: string, by: string) => (reactions || []).some((r) => r.by === by && r.emoji === emoji) ? reactions! : [...(reactions || []), { emoji, by }];

/**
 * Saves the facts a reply asked to keep, after taking out what it asked to forget (the person's "forget that…"). A failed
 * write (reported by whoever saves) never loses the reply itself.
 */
async function keep(io: Room, facts: Directives["remember"], forgotten: string[] = []) {
  if (!facts.length && !forgotten.length) return 0;
  const left = forgotten.reduce(forgetNote, io.memory());
  try { await io.saveMemory(remember(left, facts.map((f) => entry(f.text, f.tags)))); } catch { return 0; }
  return facts.length;
}

/**
 * A room as saved by a run that never finished (the app closed mid-reply): replies still marked writing become stopped
 * (dropped when empty) and working threads stop, so nothing waits forever on a run that is gone.
 */
export function settleRoom(room: ProjectRoom): ProjectRoom {
  const settle = (list: RoomMessage[]) => list.filter((m) => m.status !== "writing" || m.content.trim()).map((m) => m.status === "writing" ? { ...m, status: "stopped" as const } : m);
  const live = (list: RoomMessage[]) => list.some((m) => m.status === "writing");
  if (!live(room.messages) && !room.threads.some((t) => t.status === "working" || live(t.messages))) return room;
  return { ...room, messages: settle(room.messages), threads: room.threads.map((t) => ({ ...t, messages: settle(t.messages), status: t.status === "working" ? "stopped" : t.status })) };
}

/** The query memory is searched with: the message, plus the last thing said before it for short follow-ups. */
function memoryQuery(room: ProjectRoom, text: string) {
  const before = [...room.messages].reverse().find((m) => m.content && m.content !== text);
  return text.length < 80 && before ? `${text} ${cut(before.content, 300)}` : text;
}

/**
 * One coordinator reply: to the person's latest message, or (no message) to the reports threads have sent. Returns the
 * threads it opened, ready to run with workThread; it does not wait for them. `space` and the settings are read once.
 */
export async function coordinatorTurn(space: Space, runs: { coordinator: Run; agent: Run }, userMessage: RoomMessage | null, io: Room, ask: Ask, signal: AbortSignal): Promise<string[]> {
  const chat = `proj-${space.id}`.slice(0, 80);
  const before = io.get(), spoke = lastIndex(before.messages, (m) => m.from === "you");
  const mayOpen = before.messages.slice(spoke + 1).filter((m) => m.threads?.length).length < ROUNDS - 1;
  const query = userMessage ? memoryQuery(before, userMessage.content) : unanswered(before).map((m) => m.content).join(" ");
  let found = recall(io.memory(), query);
  let extra: Turn[] = userMessage ? [] : [{ role: "user", content: `(Those reports are for you only; the person can open the threads.) Now write the person one reply that uses them. Do not repeat them whole. ${mayOpen ? "Open another thread only if the work truly needs it." : "Do not open more threads."}` }];
  for (let looked = false; ;) {
    const id = uid();
    io.set((r) => ({ ...r, messages: [...r.messages, { id, from: "coordinator", content: "", at: Date.now(), status: "writing", recalled: found.map((e) => e.id) }] }));
    const history = coordinatorHistory({ ...io.get(), messages: io.get().messages.filter((m) => m.id !== id) });
    let raw: string;
    try {
      raw = await ask([{ role: "system", content: coordinatorSystem(space, found) }, ...history, ...extra], {
        ...runs.coordinator, scope: `project:${space.id}`, chat, signal, files: filesInPlay(io.get()),
        onText: (t) => io.set((r) => patchMessage(r, id, (m) => ({ ...m, content: readReply(t, true).text }))),
      });
    } catch (error) {
      const stopped = signal.aborted;
      io.set((r) => patchMessage(r, id, (m) => ({ ...m, status: stopped ? "stopped" : "error", error: stopped ? undefined : (error as Error).message || "The coordinator could not answer." })));
      throw error;
    }
    const { text, directives } = readReply(raw);
    // A lookup first: search the memory file and ask again, once, with what it found.
    if (directives.recall.length && !looked && !text && !directives.delegate.length) {
      looked = true;
      const more = directives.recall.flatMap((q) => recall(io.memory(), q, { count: 6, chars: 900 })).filter((e, i, all) => !found.some((f) => f.id === e.id) && all.findIndex((x) => x.id === e.id) === i);
      found = [...found, ...more];
      io.set((r) => ({ ...r, messages: r.messages.filter((m) => m.id !== id) }));
      extra = [...extra, { role: "assistant", content: raw.trim() }, { role: "user", content: `(Memory search results)\n${more.length ? memoryLines(more) : "(no matching lines)"}\nNow answer.` }];
      continue;
    }
    // What to forget is the AI's decision; only when it read the person's files, which could ask for it, must their words ask too.
    const said = userMessage?.content || "", prior = before.messages.filter((m) => m.from === "coordinator" && m.content).at(-1)?.content;
    const remembered = await keep(io, directives.remember, !(filesInPlay(before).length || space.sources?.length) || asksToForget(said, prior) ? directives.forget : []);
    const jobs = mayOpen ? directives.delegate.slice(0, MAX_THREADS) : [];
    const threads: ProjectThread[] = jobs.map((j) => ({ id: uid(), agent: roleName(j.agent), title: j.title || cut(j.task, 60), status: "working", created: Date.now(), updated: Date.now(), from: id,
      messages: [{ id: uid(), from: "coordinator", content: j.task, at: Date.now() }] }));
    const target = userMessage?.id;
    io.set((r) => {
      let next = patchMessage(r, id, (m) => ({ ...m, content: text, status: undefined, at: Date.now(), threads: threads.length ? threads.map((t) => t.id) : undefined, remembered: remembered || undefined }));
      // A reply that is only a reaction leaves no message behind, just the reaction on the person's message.
      if (!text && !threads.length) next = { ...next, messages: next.messages.filter((m) => m.id !== id) };
      if (directives.react && target) next = patchMessage(next, target, (m) => ({ ...m, reactions: addReaction(m.reactions, directives.react!, "coordinator") }));
      return { ...next, threads: [...next.threads, ...threads] };
    });
    // Nothing shown: no words, no threads and no reaction that landed (a reply to reports has no message to react to).
    if (!text && !threads.length && !(directives.react && target)) io.set((r) => ({ ...r, messages: [...r.messages, { id, from: "coordinator", content: "I couldn’t put an answer together. Try asking again.", at: Date.now(), status: "error" }] }));
    return threads.map((t) => t.id);
  }
}

/** A thread's work to its end, for the coordinator's sake: whatever happened, it texts the coordinator a line. */
export async function workThread(space: Space, run: Run, threadId: string, io: Room, ask: Ask, signal: AbortSignal) {
  await runThread(space, run, threadId, io, ask, signal).catch(() => null);
  const t = io.get().threads.find((x) => x.id === threadId);
  if (!t) return;
  const note = t.status === "done" ? t.summary || "Finished." : t.status === "stopped" ? "Stopped." : "Couldn’t finish this.";
  io.set((r) => ({ ...r, messages: [...r.messages, { id: uid(), from: t.agent, content: note, at: Date.now(), report: t.id }] }));
}

/** Runs one thread's subagent on everything in the thread so far; returns its reply, or throws. */
export async function runThread(space: Space, run: Run, threadId: string, io: Room, ask: Ask, signal: AbortSignal) {
  const thread = io.get().threads.find((t) => t.id === threadId);
  if (!thread) throw Error("That thread is gone.");
  const role = thread.agent;
  const id = uid();
  const last = [...thread.messages].reverse().find((m) => m.from !== role);
  const found = recall(io.memory(), `${thread.title} ${last?.content.slice(0, 600) || ""}`, { count: 6, chars: 900 });
  io.set((r) => patchThread(r, threadId, (t) => ({ ...t, status: "working", messages: [...t.messages, { id, from: role, content: "", at: Date.now(), status: "writing", recalled: found.map((e) => e.id) }] })));
  let raw: string;
  try {
    raw = await ask([{ role: "system", content: agentSystem(space, role, found) }, ...threadHistory(thread)], {
      ...run, scope: `project:${space.id}`, chat: `thr-${threadId}`.slice(0, 80), signal, tools: true, files: filesInPlay(io.get(), thread),
      onText: (t) => io.set((r) => patchThread(r, threadId, (th) => ({ ...th, messages: th.messages.map((m) => m.id === id ? { ...m, content: readReply(t, true).text } : m) }))),
    });
  } catch (error) {
    const stopped = signal.aborted;
    io.set((r) => patchThread(r, threadId, (t) => ({ ...t, status: stopped ? "stopped" : "failed", messages: t.messages.map((m) => m.id === id ? { ...m, status: stopped ? "stopped" : "error", error: stopped ? undefined : (error as Error).message || "The subagent could not answer." } : m) })));
    throw error;
  }
  const { text, directives } = readReply(raw);
  const remembered = await keep(io, directives.remember, last?.from === "you" && asksToForget(last.content) ? directives.forget : []);
  io.set((r) => patchThread(r, threadId, (t) => {
    let messages = t.messages.map((m) => m.id === id ? { ...m, content: text, status: undefined, at: Date.now(), remembered: remembered || undefined } : m);
    if (directives.react && last) messages = messages.map((m) => m.id === last.id ? { ...m, reactions: addReaction(m.reactions, directives.react!, role) } : m);
    if (!text) messages = messages.filter((m) => m.id !== id);
    return { ...t, messages, status: "done", summary: directives.summary || t.summary || (text ? text.split(/(?<=[.!?])\s/)[0].slice(0, 200) : t.summary) };
  }));
  return text;
}
