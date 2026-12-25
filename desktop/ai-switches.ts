/**
 * Changes to what a model is given that are built and tested but not switched on: each is OFF unless its name is in
 * CLEM_AI_SWITCHES (comma separated), so Clem's AI works as before until the owner decides.
 *
 * - `keep-after-reaction`: a reaction on the person's message no longer ends the chat's kept session.
 * - `keep-codex-after-restart`: ChatGPT chats go on their own thread after Clem restarts, as the other AIs' chats do.
 * - `resume-after-action`: an answer whose service failed after it had already changed something goes on with what it
 *   did, instead of being asked the same request again from the start.
 */
export const AI_SWITCHES = ["keep-after-reaction", "keep-codex-after-restart", "resume-after-action"] as const;
export type AiSwitch = (typeof AI_SWITCHES)[number];
export const aiSwitch = (name: AiSwitch, on = process.env.CLEM_AI_SWITCHES || "") => on.split(",").some((s) => s.trim() === name);
