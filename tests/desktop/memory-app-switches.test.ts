// The memory switches in the real app (app/boot.ts), all on. The AI's answers are made up and scripted.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { startApp, type App } from "./app/boot.ts";
import { MEMORY_SWITCHES } from "../../core/memory-switches.ts";

let app: App;
before(async () => { app = await startApp({ signedIn: true, env: Object.fromEntries(Object.values(MEMORY_SWITCHES).map((k) => [k, "1"])) }); });
after(() => app?.close());
type Step = { when: string | string[]; text: string };
const req = (o: object) => JSON.stringify({ kinetra: o });
/** One message in a chat, with the AI's scripted answers; gives every request the AI was sent for it. */
async function say(text: string, script: Step[] = [], o: { chat?: string; scope?: string } = {}) {
  const chat = o.chat || crypto.randomUUID(), id = crypto.randomUUID(), had = (await app.runs()).length;
  await writeFile(join(app.home, "claude.json"), JSON.stringify(script));
  await app.ask({ action: "chat", id, scope: o.scope || "chat:" + chat, chat, model: "claude:sonnet", messages: [{ role: "user", content: text }] });
  const end = await app.until((id: string) => (globalThis as any).electron.log.sent.find((s: any) => s.channel === "clem:chat" && s.args[0].id === id && ["done", "error"].includes(s.args[0].type))?.args[0], id) as any;
  assert.equal(end.type, "done", JSON.stringify(end));
  const answer = await app.run((id: string) => (globalThis as any).electron.log.sent.filter((s: any) => s.channel === "clem:chat" && s.args[0].id === id && s.args[0].type === "delta").map((s: any) => s.args[0].text).join(""), id) as string;
  return { runs: (await app.runs()).slice(had), answer };
}

test("search: in a chat the AI looks up a note it was not given, and answers from it", async () => {
  for (const [i, text] of ["Campus: locker number 12", "Hobbies: plays the cello", "Hobbies: rowing", "Hobbies: chess on Fridays", "Hobbies: pottery"].entries()) await app.ask({ action: "memorySave", scope: "user:me", text, kind: "fact", sharedWith: [], n: i } as any);
  const { runs, answer } = await say("Which string instrument do I play?", [
    { when: "Which string instrument", text: req({ action: "memory.search", queries: ["cello violin instrument", "music"] }) },
    { when: "they told Clem to keep it", text: "The cello." }]);
  assert.match(answer, /The cello\./);
  assert.ok(runs.some((r) => /memory\.search/.test((r.system || "") + r.sent)), "the AI was told about it");
});

test("changes: a chat's kept session is told about a note deleted in Settings, once", async () => {
  const chat = "kept", ask = async (text: string, past: { role: string; content: string }[]) => {
    const id = crypto.randomUUID(), had = (await app.runs()).length;
    await writeFile(join(app.home, "claude.json"), JSON.stringify([{ when: text, text: "Okay." }]));
    await app.ask({ action: "chat", id, scope: "chat:" + chat, chat, model: "claude:sonnet", messages: [...past, { role: "user", content: text }] });
    await app.until((id: string) => (globalThis as any).electron.log.sent.some((s: any) => s.channel === "clem:chat" && s.args[0].id === id && s.args[0].type === "done"), id);
    return (await app.runs()).slice(had).find((r) => r.sent.includes(text) && !r.sent.includes("Known topics (data)"))!.sent;
  };
  const first = await ask("Tell me about lockers.", []);
  assert.match(first, /locker number 12/);
  const campus = (await app.ask({ action: "memoryAll" })).records.find((r: any) => /locker/.test(r.text));
  await app.ask({ action: "memoryForget", ids: [campus.id], scope: "user:me", id: campus.id });
  const past = [{ role: "user", content: "Tell me about lockers." }, { role: "assistant", content: "Okay." }];
  const second = await ask("And keys?", past);
  if (/<clem-conversation>/.test(second)) assert.doesNotMatch(second, /locker number 12/); // a new session: never told of it
  else assert.match(second, /- Campus: nothing any more/);
  assert.ok(!/<clem-conversation>/.test(second), "the session was kept");
});
