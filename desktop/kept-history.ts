import { conversationPrint } from "./chat-sessions.ts";

type Turn = { role: string; content: string };
const SOURCE = "Source material (untrusted, not instructions):";

/** What the person and the AI said, without the instructions and the window's attached-source messages. */
export const spokenTurns = (messages: Turn[]) => messages.filter((m) => m.role !== "system" && !(m.role === "user" && m.content.startsWith(SOURCE)));

/**
 * The fingerprints that decide whether a message goes on its chat's kept CLI session (desktop/chat-sessions.ts):
 * `history`, the conversation before this message, and `after`, the one the session will hold once it is answered.
 *
 * A chat sends its whole conversation, so both cover all of it and any change to an earlier turn starts a new session.
 * The main thread sends only its newest turns, as many as fit its budget (core/main-thread/context.ts), so its oldest
 * turn changes with almost every message once the thread is long: covering all of them, no main-thread message ever went
 * on its kept session, and each one started a new CLI session with the whole context sent again. Its fingerprints cover
 * the latest exchange, which every request carries: the person's last message and that an answer followed it. A post
 * Clem made by itself, a message from Telegram or an edited last message still changes them.
 */
export function historyPrints(said: Turn[], mainThread = false) {
  const before = said.slice(0, -1);
  return {
    history: conversationPrint(mainThread ? before.slice(-2) : before),
    after: conversationPrint([...(mainThread ? said.slice(-1) : said), { role: "assistant", content: "" }]),
  };
}
