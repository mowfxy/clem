import { randomUUID } from "node:crypto";
import type { TelegramTurn } from "./contracts.ts";
import { ownSaid } from "./telegram-thread.ts";

type Said = { messages: { id: string; text: string }[] };
/** What waits for the window's answer to a turn, by the turn's id. */
export type Waits = Map<string, { owner: string; resolve: (reply: { text: string }) => void; reject: (error: Error) => void }>;
/** Kept back from the window's share of the wait: to save what it wrote and send it back. */
export const REPLY_MARGIN_MS = 15_000;

/**
 * Clem speaking by itself on this PC (EngineHost.speak and spoken): the window's main thread AI writes the messages
 * (desktop/telegram-thread.ts ownTurn), puts them in the main thread and sends them back to be notified.
 *
 * The wait ends after `limit`, and a briefing nobody could say in time is asked again later or said another way. So the
 * window is told until when it may write (`until`): past that it writes nothing, and nothing is said twice. What it did
 * write in time is found in the main thread by its key even when its reply never came, and is only notified.
 */
export function windowSpeak(o: { owner: string; waits: Waits; closed: () => boolean; send: (turn: TelegramTurn) => void; state: () => Promise<unknown>; limit: number; clock?: () => number }) {
  const clock = o.clock || Date.now;
  const spoken = async (key: string) => ownSaid(await o.state(), key);
  const speak = (own: { key: string; brief: string }) => new Promise<Said>((resolve, reject) => {
    if (o.closed()) return reject(Error("Clem's window is closed."));
    const id = "own-" + randomUUID();
    const timer = setTimeout(() => {
      if (!o.waits.delete(id)) return;
      void spoken(own.key).catch(() => []).then((messages) => messages.length ? resolve({ messages }) : reject(Error("timeout")));
    }, o.limit);
    timer.unref?.();
    o.waits.set(id, { owner: o.owner, reject: (error) => { clearTimeout(timer); reject(error); }, resolve: (reply) => {
      clearTimeout(timer);
      try { const said = JSON.parse(reply.text); if (!Array.isArray(said?.messages)) throw Error(); resolve(said); }
      catch { reject(Error(reply.text || "The AI didn't answer.")); }
    } });
    o.send({ id, own: { ...own, until: clock() + o.limit - Math.min(REPLY_MARGIN_MS, o.limit / 4) } });
  });
  return { speak, spoken };
}
