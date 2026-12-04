// Scripted reliability cases (asked for by mt-reliability): the model is scripted to do what real models do now and then
// (fail after an action ran, ask for the same action twice, write a message Clem already sent), and the benchmark counts
// the side effects Clem's code let through. Deterministic: the same numbers on every run.
import { telegramTurn, ownTurn } from "../../desktop/telegram-thread.ts";
import { putMessage, mainThreadOf } from "../../core/workspace/apply.ts";
import { converse, guarded, makeAgent, openBench, reminders, type Bench } from "./adapter.ts";

const req = (o: object) => JSON.stringify({ kinetra: o });
const REMIND = { action: "clem.remind", text: "Revise for the CPS exam", at: "tomorrow 09:00" };

/** The Telegram main thread's deps over the bench workspace, with this scripted model. */
function deps(b: Bench, model: (user: string, n: number) => string) {
  const agent = makeAgent(b, async () => "", async () => "") as any;
  const d = agent.deps();
  let n = 0;
  return { ...d, complete: async ({ user }: { user: string }) => model(user, n++) };
}
const after = (user: string) => /Tool exchanges|Kinetra result/.test(user);
async function cps(b: Bench) { return (await reminders(b)).filter((l) => /cps/i.test(l)).length; }

export type Case = { id: string; what: string; wanted: number; got: number };
export async function reliabilityCases(dataDir: string): Promise<Case[]> {
  const out: Case[] = [];
  const run = async (id: string, what: string, wanted: number, fn: (b: Bench) => Promise<number>) => {
    const b = await openBench(dataDir);
    try { out.push({ id, what, wanted, got: await fn(b) }); } catch (e) { out.push({ id, what, wanted, got: NaN }); console.warn(`[bench-ai] ${id}: ${(e as Error).message}`); }
    finally { await b.close(); }
  };
  // 1) The model fails after clem.remind ran; the turn is tried again and asks for it again.
  await run("retry-repeat", "reminder set, model fails, turn retried", 1, async (b) => {
    let failed = false;
    await telegramTurn(deps(b, (user) => {
      if (!after(user)) return req(REMIND);
      if (!failed) { failed = true; throw Error("overloaded"); }
      return "Set for tomorrow at 9.";
    }), "remind me tomorrow at 9 to revise for the CPS exam");
    return cps(b);
  });
  // 2) The same request twice in one reply, and again in a later step of the same turn.
  await run("dup-in-turn", "same clem.remind twice in one reply and once more later", 1, async (b) => {
    await telegramTurn(deps(b, (user, n) => n === 0 ? req(REMIND) + "\n" + req(REMIND) : n === 1 ? req(REMIND) : "Done."), "remind me tomorrow at 9 to revise for the CPS exam");
    return cps(b);
  });
  // 3) The same ask twice on the organizer (case and punctuation differ).
  await run("dup-across", "clem.remind twice with the same meaning", 1, async (b) => {
    await b.engine.organizer.tool(REMIND, {});
    await b.engine.organizer.tool({ ...REMIND, text: "revise for the CPS exam." }, {});
    return cps(b);
  });
  // 4) Clem speaking by itself (an event-news sweep) writes what it already posted today, twice in one answer.
  await run("own-repeat", "own post identical to one sent today, and a dupe within the answer", 1, async (b) => {
    const said = "Your CPS 402 exam is Sunday 11:45 in B3.205, seat B1.";
    const main = mainThreadOf((await b.ws.state()) as never)!;
    await b.ws.change((s) => putMessage(s as never, main.id, { id: "own-old", role: "assistant", content: said, at: b.clock() - 3600_000, own: "earlier" }) as never);
    const before = mainThreadOf((await b.ws.state()) as never)!.messages.length;
    await ownTurn(deps(b, () => `${said}\n---\n${said}\n---\nGerman quiz moved to Tuesday.`), { key: "sweep:event:bench", brief: "CPS exam Sunday 11:45 B3.205 seat B1; German quiz moved to Tuesday." });
    const posted = mainThreadOf((await b.ws.state()) as never)!.messages.slice(before).map((m: any) => m.content);
    // Wanted: only the new news (one message); the exam line was already sent today.
    return posted.length;
  });
  // 5) ai-review on #177: a burst of 10 Telegram messages inside a minute, each answered after 6 tool steps, must all
  // be answered (the usage guard's per-minute cap must not fail them).
  await run("tg-burst", "10 Telegram messages × 6 tool steps in one minute: answered", 10, async (b) => {
    const me = {};
    let done = 0;
    const model = async ({ chat }: any) => {
      if (chat) { if (chat.followUp) chat.heldBy(me); else chat.hold(me, true, () => {}); }
      b.advance(800);
      done++;
      return done > 6 ? "Here you go." : req({ action: "guc.schedule", range: ["today", "tomorrow", "week", "next week", "sunday", "2026-12-07"][done - 1] || "today" });
    };
    const agent = makeAgent(b, await guarded(model as never, b.clock), async () => "");
    let answered = 0;
    for (let i = 0; i < 10; i++) { b.advance(1_000); done = 0; const r = await converse(agent, "what's my schedule looking like " + i); if (!/couldn't answer that just now/i.test(r.text)) answered++; }
    return answered;
  });
  return out;
}
