// What Clem's background engine needs from whoever hosts it: the desktop app (desktop/main.ts) or, later, worker/.
// The engine never imports electron; secrets, notices and paths come in through here.

export type EngineHost = {
  /** Encrypted at rest (the desktop Vault). Values never reach logs, the window's state or a prompt. */
  secrets: {
    get<T>(key: string): Promise<T | undefined>;
    set(key: string, value: unknown): Promise<void>;
    delete(key: string): Promise<void>;
  };
  /** `open`: where a click goes (a #/app route, or a chat and the message to scroll to). */
  notify(notice: { key: string; title: string; body: string; open?: { route?: string; chat?: string; message?: string } }): void;
  paths: { /** This owner's engine folder. */ data: string; /** desktop/engine/migrations, or its copy beside the bundle. */ migrations: string; /** Where CMS files fetched only for viewing go; the system temp folder when left out. */ temp?: string;
    /** The workspace's Files folder (Accounts/<owner>/Files): saved CMS files are kept under GUC/ and shown there. */ files?: string };
  log(level: "info" | "warn" | "error", message: string): void;
  /** Google Drive for the subject copies (desktop: DriveLive); left out, Drive copies say Drive isn't available. */
  drive?: import("./drive-mirror.ts").DriveMirror;
  /** Something a background check changed (files saved, news): the window refreshes and picks up its inbox. */
  changed?(): void;
  /** The saved workspace (desktop: the window's state.json; a VPS: the snapshot the desktop sends). The organizer reads
   *  a compact snapshot of it (core/proactivity/snapshot.ts); left out, sweeps see GUC only. */
  workspace?(): Promise<unknown>;
  /** One short answer from Clem's organizer model (desktop: answerWith, no tools). Left out, sweeps use rules only. */
  complete?(request: { system: string; user: string; model?: string; reasoning?: string; /** Where the call comes from, for the usage guard (core/usage-guard.ts); worked out from `system` when left out. */ source?: import("../../core/usage-guard.ts").UsageSource }): Promise<string>;
  /** Tests only, which run with no model: the rule extractor reads deadlines when the model doesn't (guc-sync.ts
   *  `rules`). The app never sets it: Coming up is the AI's decision alone. */
  ruleReader?: boolean;
  /** Clem's account service as this owner (desktop: the signed-in Supabase session; a VPS: its own). Telegram's relay
   *  talks to the bot through it; left out, there is no Telegram. */
  account?(path: string, init?: { method?: string; body?: BodyInit; headers?: Record<string, string> }, signal?: AbortSignal, timeout?: number): Promise<Response>;
  /** A Telegram message (or a tap that needs the workspace) answered by the Telegram main thread
   *  (desktop/telegram-thread.ts: the window on the desktop, the worker's agent on a VPS). The reply is Markdown with
   *  clem-cards; Telegram makes no files. */
  converse?(turn: TelegramTurn): Promise<{ text: string }>;
  /** Clem speaking by itself (desktop/telegram-thread.ts ownTurn): a briefing from the organizer for the main thread's AI,
   *  which writes the messages (put in the main thread) and may act first. Throws when no AI could answer. */
  speak?(own: { key: string; brief: string }): Promise<{ messages: { id: string; text: string }[] }>;
  /** The messages a briefing (by its key) already has in the main thread: written before a crash or restart, so they are
   *  notified rather than written again. Absent: the host can't tell, and `speak` answers a known key with none. */
  spoken?(key: string): Promise<{ id: string; text: string }[]>;
  /** Changes in what the AI is asked, or when, that are off until the owner turns them on. `morningNews`: news that
   *  isn't urgent and comes in quiet hours is written when they end, not at night to be sent in the morning. `newsFacts`: the AI that judges and tells
   *  news also gets what Clem already knows about it (core/proactivity/known.ts). */
  switches?: { morningNews?: boolean; newsFacts?: boolean };
  /** Shows a route or a chat's message in Clem (a tap on Open in Clem). */
  open?(o: { route?: string; chat?: string; message?: string }): void;
  /** Where newly saved CMS files go (the VPS store while files live there and it is reachable); left out: this PC. */
  fileStore?(): import("./storage.ts").FileStore | undefined;
  /** Other stores this host can read saved files from, by location (a VPS reachable over SSH; the worker's own disk). */
  fileStores?(): Partial<Record<"vps" | "drive", import("./storage.ts").FileStore>>;
  /** A VPS is connected (subject cards offer "My VPS" for files). */
  vps?(): { files: boolean } | undefined;
  /** Where routines' webhooks are reached from outside (desktop: http://127.0.0.1:7718; a VPS: its address). */
  hookBase?(): string | undefined;
};
// Defined in contracts.ts, which the website build copies on its own (scripts/prepare-deploy.mjs); engine/ is not shipped there.
import type { TelegramTurn } from "../contracts.ts";
export type { TelegramTurn };
