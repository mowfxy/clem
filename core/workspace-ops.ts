// Workspace changes made away from the window (docs/MAIN-THREAD.md "Where workspace data comes from"): the VPS worker
// answers Telegram with the full agent while the desktop is off, and every change it makes to the workspace is an
// intent, an op, not a copy of the state. The window stays the owner of the workspace: when it opens it pulls the ops
// and applies them with these same pure appliers on its latest state, and the worker applies them to its own mirror so
// its later turns see what it did. Applied to the latest state, an op never undoes an edit made by hand meanwhile.
import { z } from "zod";
import { applyAction, proAction } from "./proactivity/actions.ts";
import { applyUpdate, newPlan, readPlanBlock, resolveSpace, type PlanBlock, type SpacePlan } from "./plans.ts";
import { mainThreadOf } from "./main-thread/migrate.ts";
import { applyEdit } from "./workspace-edit.ts";
import type { Automation, Chat, EditOutcome, Message, Space, StoredFile, StudySet } from "./types.ts";

const id = z.string().trim().min(1).max(100);
const message = z.object({
  id, role: z.enum(["user", "assistant"]), content: z.string().max(200_000), at: z.number().optional(),
  via: z.literal("telegram").optional(), attachments: z.array(id).max(50).optional(),
  work: z.object({ ms: z.number(), notes: z.string().max(100_000).optional() }).optional(),
}).passthrough();
const item = z.object({ question: z.string().min(1).max(2000), answer: z.string().min(1).max(4000), choices: z.array(z.string().max(1000)).max(6).optional(), correct: z.number().int().optional() });

export const workspaceOp = z.discriminatedUnion("type", [
  /** Messages added to the main thread (a Telegram turn and its answer), in order. */
  z.object({ type: z.literal("chat_turn"), messages: z.array(message).min(1).max(20) }),
  /** A new flashcard deck or quiz in a subject. */
  z.object({ type: z.literal("study_set"), set: z.object({ id, spaceId: id, kind: z.enum(["flashcards", "quiz"]), title: z.string().min(1).max(150), items: z.array(item).min(1).max(60), chatId: id.optional() }) }),
  /** A ```plan block from an answer: `here` is the space the turn was about, `messageId`/`key` where its outcome is noted. */
  z.object({ type: z.literal("plan_block"), code: z.string().max(100_000), here: id.nullable(), messageId: id.optional(), key: z.string().max(100).optional() }),
  /** A new subject or project (the same name and kind is never made twice). */
  z.object({ type: z.literal("space"), space: z.object({ id, name: z.string().trim().min(1).max(100), kind: z.enum(["subject", "project"]), description: z.string().max(400).optional(), examDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }) }),
  /** A file made on the VPS: its bytes are in the VPS store under `hash`.`ext` (desktop/engine/vps/store.ts). */
  z.object({ type: z.literal("file_add"), file: z.object({ id, name: z.string().min(1).max(300), type: z.string().max(200), size: z.number().int().min(0), spaceId: id.nullable(), chatId: id.optional(), made: z.boolean().optional() }), hash: z.string().regex(/^[a-f0-9]{64}$/), ext: z.string().regex(/^[a-z0-9]{1,5}$/) }),
  /** Work the VPS can't do (a PDF, a deck, pictures: they need the PC's renderer): asked in the main thread when the window opens. */
  z.object({ type: z.literal("make_later"), prompt: z.string().trim().min(1).max(4000), spaceId: id.nullable().optional() }),
  /** One of the organizer's own actions (core/proactivity/actions.ts), applied by its applier. */
  z.object({ type: z.literal("pro"), action: proAction }),
  /** A change the person asked for in words (core/workspace-edit.ts edit.*): a file renamed, moved or deleted, a folder,
   *  a subject or project, plan tasks. `here`: the subject or project the turn was about. */
  z.object({ type: z.literal("edit"), request: z.record(z.string(), z.unknown()), here: id.nullable().optional() }),
]);
export type WorkspaceOp = z.infer<typeof workspaceOp>;
/** An op as it is stored and sent: numbered in the order it was made. */
export type QueuedOp = { seq: number; op: WorkspaceOp; at: number };

export type OpWorkspace = { chats: Chat[]; spaces: Space[]; files: StoredFile[]; studySets: StudySet[]; plans?: SpacePlan[]; memory: string; automations: Automation[] };
/** What applying an op did: the new state, a line for the person when something could not be done as asked, and what
 *  the window still has to do itself (ask a prompt in the main thread, register a file's place on the VPS). */
export type OpResult<W> = { state: W; note?: string; ask?: { prompt: string; spaceId?: string | null }; vpsFile?: { id: string; hash: string; ext: string; size: number }; /** Files an edit deleted: the window removes their bytes. */ gone?: StoredFile[] };

const uidOf = (o: { uid?: () => string }) => o.uid || (() => crypto.randomUUID());
const norm = (s: string) => s.trim().toLowerCase();

/** Applies a plan block the way the window does (src/App.tsx commitPlan), for an answer given away from the window:
 *  an update applies; a new plan is made when the space has none (asked for in a message, so there is no card to
 *  confirm); a "create" for a space that has a plan by now adds its tasks instead of replacing it; replacing or
 *  deleting a plan stays a draft in the message, for the person to confirm in the app. */
export function commitPlanBlock<W extends OpWorkspace>(w: W, block: PlanBlock, here: string | null, o: { now?: number; uid?: () => string } = {}): { state: W; outcome: EditOutcome } {
  const now = o.now ?? Date.now(), uid = uidOf(o);
  let state = w, spaceId = resolveSpace(block, w.spaces, here);
  const plans = () => state.plans || [];
  const missing = block.space ? `There’s no subject or project called “${block.space}”.` : "Clem didn’t say which subject or project this plan is for.";
  if (block.action === "replace" || block.action === "delete") return { state, outcome: { status: "failed", error: "Waiting for you to confirm in Clem." } };
  let update: Extract<PlanBlock, { action: "update" }>;
  if (block.action === "create") {
    if (!spaceId && block.create && !block.space) {
      const space: Space = { id: uid(), name: block.create.name, description: "", kind: block.create.kind, memory: "", sources: [] };
      state = { ...state, spaces: [space, ...state.spaces] };
      spaceId = space.id;
    }
    if (!spaceId) return { state, outcome: { status: "failed", error: missing } };
    const existing = plans().find((p) => p.spaceId === spaceId);
    if (!existing) {
      const plan = newPlan(spaceId, block, now, uid());
      return { state: { ...state, plans: [...plans(), plan] }, outcome: { status: "applied", changeId: plan.id } };
    }
    // Made by hand (or by the window) since: the new tasks join it.
    update = { action: "update", summary: `Added from “${block.title}”`, changes: block.tasks.map((t) => ({ op: "add" as const, task: { ...t, id: "" } })) };
  } else update = block as Extract<PlanBlock, { action: "update" }>;
  if (!spaceId) return { state, outcome: { status: "failed", error: missing } };
  const plan = plans().find((p) => p.spaceId === spaceId);
  if (!plan) {
    // An update to a plan that isn't there: its added tasks start one.
    const adds = update.changes.flatMap((c) => (c.op === "add" ? [c.task] : []));
    if (!adds.length) return { state, outcome: { status: "failed", error: `${state.spaces.find((s) => s.id === spaceId)?.name || "This space"} has no plan to update.` } };
    const name = state.spaces.find((s) => s.id === spaceId)?.name || "Study";
    const made = newPlan(spaceId, { title: update.title || `${name} plan`, tasks: [] }, now, uid());
    const r = applyUpdate(made, { action: "update", summary: update.summary, changes: adds.map((task) => ({ op: "add" as const, task: { ...task, id: "" } })) }, now, uid());
    return { state: { ...state, plans: [...plans(), r.plan] }, outcome: { status: "applied", changeId: made.id } };
  }
  const r = applyUpdate(plan, update, now, uid());
  if (!r.applied && !update.title && !update.goal) return { state, outcome: { status: "failed", error: "None of those tasks are in the plan any more." } };
  return {
    state: { ...state, plans: plans().map((p) => (p.id === plan.id ? r.plan : p)) },
    outcome: { status: "applied", changeId: r.snapshot, ...(r.missing.length ? { error: `${r.missing.length} change${r.missing.length === 1 ? "" : "s"} skipped (task not found)` } : {}) },
  };
}

/** Applies one op to the workspace. Never throws: an op that can't apply any more comes back with a note. */
export function applyOp<W extends OpWorkspace>(w: W, op: WorkspaceOp, o: { now?: number; uid?: () => string } = {}): OpResult<W> {
  const now = o.now ?? Date.now();
  switch (op.type) {
    case "chat_turn": {
      const main = mainThreadOf(w.chats);
      if (!main) return { state: w, note: "The main thread isn't there yet." };
      const have = new Set(main.messages.map((m) => m.id));
      const add = op.messages.filter((m) => !have.has(m.id)) as Message[];
      if (!add.length) return { state: w };
      return { state: { ...w, chats: w.chats.map((c) => (c === main ? { ...c, messages: [...c.messages, ...add], updated: Math.max(c.updated, ...add.map((m) => m.at ?? now)) } : c)) } };
    }
    case "study_set": {
      if (w.studySets.some((s) => s.id === op.set.id)) return { state: w };
      if (!w.spaces.some((s) => s.id === op.set.spaceId)) return { state: w, note: `“${op.set.title}” wasn’t added: its subject is gone.` };
      const set: StudySet = { ...op.set, items: op.set.items.map((i) => ({ ...i })), created: now, attempts: [] };
      return { state: { ...w, studySets: [...w.studySets, set] } };
    }
    case "plan_block": {
      const block = readPlanBlock(op.code);
      if (!block) return { state: w, note: "A plan change couldn’t be read." };
      // Already applied (the worker's mirror, or a pull repeated after a lost ack): its outcome is on the message.
      if (op.messageId && op.key && messageEdits(w, op.messageId)?.[op.key]) return { state: w };
      const r = commitPlanBlock(w, block, op.here, o);
      const state = op.messageId && op.key ? withEdit(r.state, op.messageId, op.key, r.outcome) : r.state;
      return { state, ...(r.outcome.status === "failed" && block.action !== "replace" && block.action !== "delete" ? { note: r.outcome.error } : {}) };
    }
    case "space": {
      if (w.spaces.some((s) => s.id === op.space.id || (s.kind === op.space.kind && norm(s.name) === norm(op.space.name)))) return { state: w };
      const space: Space = { id: op.space.id, name: op.space.name, kind: op.space.kind, description: op.space.description || "", memory: "", sources: [], ...(op.space.examDate ? { examDate: op.space.examDate } : {}) };
      return { state: { ...w, spaces: [space, ...w.spaces] } };
    }
    case "file_add": {
      if (w.files.some((f) => f.id === op.file.id)) return { state: w };
      const spaceId = op.file.spaceId && w.spaces.some((s) => s.id === op.file.spaceId) ? op.file.spaceId : null;
      const file: StoredFile = { ...op.file, spaceId, created: now };
      return { state: { ...w, files: [file, ...w.files] }, vpsFile: { id: file.id, hash: op.hash, ext: op.ext, size: op.file.size } };
    }
    case "make_later":
      return { state: w, ask: { prompt: op.prompt, spaceId: op.spaceId ?? null } };
    case "pro": {
      const r = applyAction(w, op.action, o);
      return "error" in r ? { state: w, note: r.error } : { state: r.state };
    }
    case "edit": {
      const r = applyEdit(w, op.request, { ...o, here: op.here ?? null });
      return "error" in r ? { state: w, note: r.error } : { state: r.state, ...(r.gone?.length ? { gone: r.gone } : {}) };
    }
  }
}

/** Applies ops in order (the worker's mirror after a push from the desktop: its own ops not yet taken go back on top). */
export function applyOps<W extends OpWorkspace>(w: W, ops: WorkspaceOp[], o: { now?: number; uid?: () => string } = {}) {
  let state = w;
  const notes: string[] = [], asks: NonNullable<OpResult<W>["ask"]>[] = [], files: NonNullable<OpResult<W>["vpsFile"]>[] = [], gone: StoredFile[] = [];
  for (const op of ops) {
    const r = applyOp(state, op, o);
    state = r.state;
    if (r.note) notes.push(r.note);
    if (r.ask) asks.push(r.ask);
    if (r.vpsFile) files.push(r.vpsFile);
    if (r.gone) gone.push(...r.gone);
  }
  return { state, notes, asks, files, gone };
}

function messageEdits(w: OpWorkspace, messageId: string) {
  for (const c of w.chats) { const m = c.messages.find((x) => x.id === messageId); if (m) return m.edits || {}; }
  return undefined;
}
function withEdit<W extends OpWorkspace>(w: W, messageId: string, key: string, outcome: EditOutcome): W {
  return { ...w, chats: w.chats.map((c) => (c.messages.some((m) => m.id === messageId) ? { ...c, messages: c.messages.map((m) => (m.id === messageId ? { ...m, edits: { ...m.edits, [key]: outcome } } : m)) } : c)) };
}

/** How many of the main thread's latest messages the worker's mirror keeps (its context is built from them). */
export const MIRROR_MESSAGES = 200;
/** What the desktop sends its VPS worker of the saved workspace (src/store.ts State): everything the agent reads and
 *  the ops change, with the main thread's recent messages only and no other chat's (they stay on the PC). `applied` is
 *  the last op the window has applied and saved, so the worker puts back on top only the ops after it. */
export function mirrorOf(state: unknown, applied = 0): OpWorkspace & { __mirror: true; applied: number; name?: string; organizer?: unknown; rooms?: unknown } {
  const s = (state && typeof state === "object" ? state : {}) as Record<string, any>;
  const arr = (v: unknown) => (Array.isArray(v) ? v : []);
  const main = mainThreadOf(arr(s.chats));
  return {
    __mirror: true, applied: Math.max(applied, Number(s.vpsOpsApplied) || 0),
    chats: main ? [{ ...main, messages: main.messages.slice(-MIRROR_MESSAGES) }] : [],
    spaces: arr(s.spaces).map(({ drive: _d, drives: _ds, driveFiles: _df, ...x }) => x),
    files: arr(s.files).map(({ versions: _v, ...f }) => f),
    studySets: arr(s.studySets), plans: arr(s.plans), memory: typeof s.memory === "string" ? s.memory : "", automations: arr(s.automations),
    ...(typeof s.name === "string" ? { name: s.name } : {}), ...(s.organizer ? { organizer: s.organizer } : {}), ...(s.rooms ? { rooms: s.rooms } : {}),
  };
}
