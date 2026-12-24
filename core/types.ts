export type Provider = 'OpenAI' | 'Anthropic' | 'Google' | 'xAI';
export type Model = { description?:string; isDefault?:boolean; defaultReasoningEffort?:string; reasoningEfforts?:{reasoningEffort:string;description:string}[]; id: string; name: string; provider: Provider; connected: boolean; context: number; specialties: string[]; tools: string[]; evaluation?: { score: number; measuredAt: string } };
export type Subtask = { reasoning?:string; id: string; title: string; instructions: string; output: string; model: string; dependsOn: string[]; status: 'pending' | 'running' | 'complete' | 'failed'; result?: string };
export type Plan = { id: string; goal: string; lead: string; tasks: Subtask[]; approved: boolean; revision: number; kind?: 'long'|'skill'; origin?: 'starter'|'lead'|'skill'; skillId?:string };
/** `when`: the situations Clem should follow it in (core/skill-when.ts). */
export type Skill = { id: string; name: string; description: string; when?: string; category: string; icon: string; steps: string[]; builtin: boolean };
/** A folder made inside Clem to organise a space's files; `parentId` nests it. */
/** `rank`: where the person placed it among its neighbours by dragging its handle (none: the usual order). */
export type SpaceFolder = { id: string; name: string; parentId: string | null; created: number; rank?: number };
export type Space = { id: string; name: string; kind: 'project' | 'subject'; /** The sample subject offered at the end of setup (src/sample-subject.ts); its page offers to delete it. */ sample?: boolean; description: string; memory: string; sources: string[]; examDate?: string; folders?: SpaceFolder[]; drive?: SpaceDrive; /** Other linked Drive folders, read like `drive`, which is the one shown; picking one swaps it in. */ drives?: SpaceDrive[]; /** Files from anywhere in Google Drive (outside the linked folder) this space reads as sources, live. */ driveFiles?: import('./drive-search').DriveRef[]; /** Sidebar mark the model picked for this name (see src/space/SpaceMark.tsx); asked again once the name changes. */ mark?: { key: string; for: string }; /** A project's settings: the model and thinking level of its coordinator and of the subagents it starts (core/coordinator.ts). */ team?: ProjectTeam };
/** An agent a project's coordinator can hand work to: one of the kinds in core/coordinator.ts (or 'custom'), with its own model. */
/** Model and thinking level for the coordinator and for every subagent; unset fields fall back to the coordinator's, then the app's. */
export type ProjectTeam = { coordinatorModel?: string; coordinatorEffort?: string; agentModel?: string; agentEffort?: string };
/** `by`: 'you', 'coordinator' or an agent's id. */
export type Reaction = { emoji: string; by: string; /** When it was given (older reactions have none). */ at?: number };
/** A message in a project's coordinator chat or one of its threads. `from`: 'you', 'coordinator' or an agent's id.
 *  `threads`: threads this coordinator message started; `recalled`: ids of the memory lines it was given. */
/** A file the person sent with a project message: kept in the project's files, named here for the model and the message. */
export type RoomFile = { id: string; name: string; type: string };
export type RoomMessage = { id: string; from: string; content: string; at: number; /** Files the person sent with it. */ files?: RoomFile[]; reactions?: Reaction[]; threads?: string[]; recalled?: string[]; remembered?: number; /** Set on a note a thread sent the coordinator when its work ended: that thread's id. */ report?: string; status?: 'writing' | 'error' | 'stopped'; error?: string };
/** Work the coordinator handed one agent: its brief, the agent's replies, and anything the person added. */
export type ProjectThread = { id: string; /** The subagent's role, as the coordinator named it ("Researcher"); also its `from` on its messages. */ agent: string; title: string; status: 'working' | 'done' | 'failed' | 'stopped'; messages: RoomMessage[]; created: number; updated: number; summary?: string; from?: string };
export type ProjectRoom = { spaceId: string; messages: RoomMessage[]; threads: ProjectThread[] };
/** A Google Drive folder linked to a space. It is read live from Drive whenever it is shown or asked about; nothing is
 *  downloaded. `seen` remembers each file's last modified time so new and changed files can be pointed out; `fresh`
 *  lists them until the person looks. `files`, `lastSync` and `newFiles` are from the older copy-based sync. */
export type SpaceDrive = { folderId: string; folderName: string; saveBack?: boolean; seen?: Record<string, string>; fresh?: import('./drive-search').DriveRef[]; lastSync?: number; error?: string; newFiles?: string[]; files?: Record<string, { fileId: string; modified: string }> };
export type Review = { model: string; content: string; status: 'running' | 'done' | 'error' };
export type ClaimCheck = { claim: string; status: 'supported' | 'partial' | 'unsupported'; source?: string; page?: number | null; quote?: string };
export type Verification = { status: 'running' | 'done' | 'error'; claims?: ClaimCheck[]; error?: string };
export type EditOutcome = { status: 'applied' | 'dismissed' | 'undone' | 'failed'; changeId?: string; error?: string };
export type Message = { id: string; role: 'user' | 'assistant'; content: string; /** When it was sent, or when the answer finished (messages from before this was kept have none). */ at?: number; /** Google Drive files found for this reply (names and ids only; contents are streamed, never stored). */ drive?: import('./drive-search').DriveRef[]; visual?: boolean | string; visualParams?: Record<string, number>; plan?: Plan; attachments?: string[]; /** Files that were open beside the chat when this was sent: read as sources, not shown as attachments. */ context?: string[]; pointers?: { file: string; /** For a quote from an earlier answer: that answer, so pressing the quote scrolls back to it. */ messageId?: string; /** Where in that answer the quote starts, in letters (src/chat/jump.ts). */ place?: number; /** The stored file pointed at, and the spot on its page (fractions of the page), so pressing the pointer opens it there. */ fileId?: string; page?: number; text?: string; area?: boolean; box?: { x: number; y: number; w: number; h: number } }[]; model?: string; review?: Review; verify?: Verification; edits?: Record<string, EditOutcome>; /** On a reply that opened a new topic: the chapter it names, starting at the question before it (see chaptersOf). */ chapter?: string; /** Bookmarked by the person: listed in the chat's top-right corner to jump back to. */ bookmark?: boolean; /** A /compact brief: later requests send the conversation from here on. */ compact?: boolean; /** Clem condensed the older turns of a long chat into a brief to answer this reply. */ condensed?: boolean; /** A reply that used tools: how long the task took, and the notes the AI wrote on the way (shown folded above the answer, never sent back as context). */ work?: { ms: number; notes?: string }; /** The plan's usage limit stopped this reply mid-task (no files were sent): when it resets, and whether Clem continues the task by itself then. */ limit?: { at: number; resetsAt?: number; auto?: boolean; done?: boolean };
  /** Subjects or projects the person @mentioned in this message: the turn's context and tools are scoped to the first. */ mentions?: string[];
  /** On a message the main thread handed to a subject or project chat: a short note of what was said there before. */ carried?: string;
  /** A reply that failed (the AI not signed in, out of usage, an error): Clem's notice, kept in the chat but never sent back to
   *  the AI as something it said (core/chat-turns.ts). */ failed?: boolean;
  /** Files of this main-thread message deleted by the size cap (core/main-thread/trim.ts), shown as a small note. */ removed?: { name: string; size: number; at: number }[];
  /** The size cap's one quiet line (core/main-thread/trim.ts): shown small, never sent back as context. */ trim?: { bytes: number; files: number; messages: number };
  /** A setup question Clem asked in a subject's Setup chat (core/guc/setup-flow.ts), so it is asked once. */ setupStep?: string;
  /** Sent from the person's paired Telegram chat (docs/DESKTOP.md "Telegram"); the answer goes back there too. */ via?: 'telegram';
  /** Reactions on this message (core/reactions.ts): the person ("you") and the AI ("clem"). Absent on older messages. */ reactions?: Reaction[];
  /** Said by Clem by itself, from a briefing of its background engine (desktop/telegram-thread.ts ownTurn): the briefing's key. */ own?: string;
  /** A main-thread message bringing back what a subject or project chat did for a hand-off (core/main-thread/handoff.ts):
   *  that chat's answer and files, with a link to it. */ brought?: { chat: string; space: string; name: string };
  /** A main-thread digest (core/main-thread/fold.ts): a `compact` brief standing in for the messages between `from` and
   *  `to`; `into` names the larger digest it was folded into later. Not shown in the thread. */ digest?: Digest };
/** One fold of the main thread's history: a day of messages, a week of day digests, a month of week digests. */
export type Digest = { level: 'day' | 'week' | 'month'; from: number; to: number; into?: string };
/** `titled`: the title was chosen by the model from the conversation (see core/chat-title.ts), not cut from the first message. */
export type Chat = { /** The main thread: one per owner, pinned, never deleted or renamed (core/main-thread/migrate.ts). */ kind?: 'main'; /** A subject's pinned "Setup" chat (src/guc/setup.ts): its replies go to the setup flow until setup is done. */ setup?: true; /** A chat from before every chat lived in a subject or project: read-only in Settings → Data & privacy until moved. */ archived?: 'earlier'; /** The person named this chat themselves; the model never renames it. */ renamed?: boolean; /** A temporary chat: never saved, never remembered; it disappears when the person leaves it unless they save it. */ temporary?: boolean; titled?: boolean; /** One sentence on what the whole chat covers, from the model (see core/chat-title.ts). */ summary?: string; model?: string; reasoning?: string; pinned?: boolean; id: string; title: string; spaceId: string | null; messages: Message[]; updated: number };
/** An earlier version of an edited file, kept on this PC so the edit can be undone. */
export type FileVersion = { blob: string; at: number; summary: string; size: number };
/** `made` marks PDFs Clem generated; their source is kept beside them so edits re-typeset the page. */
export type StoredFile = { remote?:boolean; /** The chat it was sent in or made in, so deleting that chat deletes it (core/chat-files.ts). */ chatId?: string; /** Where the person placed it in its folder by dragging its handle (none: newest first). */ rank?: number; id: string; name: string; size: number; type: string; created: number; spaceId: string | null; folderId?: string | null; made?: boolean; versions?: FileVersion[]; updated?: number; /** Its copy in the Google Drive folder linked to its subject or project, kept in step after approved edits. */ driveId?: string;
  /** The Drive folder it is being saved into (a file dropped into Drive shows there while it uploads). */ driveFolder?: string;
  /** Drive's modified time of the copy this file matches, so a change made in Drive is fetched again. */ driveModified?: string;
  /** Changed here since its Drive copy was saved; goes to Drive once the change is approved. */ drivePending?: boolean;
  /** A saved YouTube video. The file itself is its transcript as Markdown (src/files/saved-video.ts), so it is read as a
   *  source like any text file; this only drives how it is shown. */ video?: SavedVideo };
export type SavedVideo = { id: string; channel?: string; durationSec?: number; /** 'live': no transcript is kept; Clem reads the captions when the video is opened or asked about (src/files/saved-video.ts). Older saves kept one: the video's own captions, YouTube's automatic ones, or none could be read. */ captions: 'live' | 'own' | 'auto' | 'none'; language?: string; /** Why there is no transcript, in words the person can act on. */ error?: string; playlist?: { id: string; title: string } };
export type VisualRecord = { id: string; chatId: string; title: string; created: number; scene?: string; params?: Record<string, number>; spec?: unknown };
export type Automation = {model?:string;nextRun?:number;lastRun?:number;lastError?:string; id: string; name: string; prompt: string; schedule: string; enabled: boolean; spaceId: string | null };

export type StudyItem={question:string;answer:string;choices?:string[];correct?:number};
export type CardState={due:number;stability:number;difficulty:number;reps:number;lapses:number;last:number};
export type StudySet={id:string;spaceId:string;chatId?:string;kind:'quiz'|'flashcards';title:string;items:StudyItem[];created:number;attempts:{at:number;correct:number;total:number}[];cards?:(CardState|null)[]};
