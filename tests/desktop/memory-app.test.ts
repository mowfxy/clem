// How memory behaves in the real app today, start to end (app/boot.ts): what a message teaches, what a correction
// changes, what is forgotten, and what the next request to the AI then holds. The AI's answers are made up and scripted.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { startApp, type App } from "./app/boot.ts";

let app: App;
before(async () => { app = await startApp({ signedIn: true }); });
after(() => app?.close());

type Step = { when: string | string[]; text: string };
const LEARNING = "Known topics (data)"; // only the learning pass's request holds these words
/** What the learning pass over a message holding `words` answers. */
const learns = (words: string, ...memories: object[]): Step => ({ when: [LEARNING, words], text: JSON.stringify({ memories }) });
const block = (o: object) => "Done.\n\n```memory\n" + JSON.stringify(o) + "\n```";

/** One message in a chat with the AI's scripted answers: what the AI was sent for it, and the end of the turn. */
async function say(text: string, o: { chat?: string; scope?: string; temporary?: boolean; script?: Step[]; model?: string } = {}) {
  const chat = o.chat || crypto.randomUUID(), id = crypto.randomUUID(), had = (await app.runs()).length;
  await writeFile(join(app.home, "claude.json"), JSON.stringify(o.script || []));
  await app.ask({ action: "chat", id, scope: o.scope || "chat:" + chat, chat, temporary: o.temporary, model: "claude:sonnet", messages: [{ role: "user", content: text }] });
  const end = await app.until((id: string) => (globalThis as any).electron.log.sent.find((s: any) => s.channel === "clem:chat" && s.args[0].id === id && ["done", "error"].includes(s.args[0].type))?.args[0], id) as any;
  assert.equal(end.type, "done", JSON.stringify(end));
  const run = (await app.runs()).slice(had).find((r) => r.sent.includes(text) && !r.sent.includes(LEARNING))!;
  assert.ok(run, "the AI was sent the message");
  return { id, prompt: (run.system || "") + "\n" + run.sent };
}
/** The memory part of a request, or "" when there is none. */
const recalled = (prompt: string) => /<clem-memory[^>]*>\n([\s\S]*?)\n<\/clem-memory>/.exec(prompt)?.[1] || "";
const notes = async () => (await app.ask({ action: "memoryAll" })).records.map((r: any) => r.text).join(" | ") as string;
const settled = async (want: (all: string) => boolean) => { let all = ""; for (let i = 0; i < 100; i++) { all = await notes(); if (want(all)) return all; await new Promise((r) => setTimeout(r, 100)); } throw Error("Memory stayed: " + all); };
/** How many learning passes read these words of the person's. */
const passesOn = async (words: string) => (await app.runs()).filter((r) => r.sent.includes(LEARNING) && r.sent.split("User's latest message").at(-1)!.includes(words)).length;

test("memory, learn: what a message says about the person is learned after the answer, and the next chat's request holds it", async () => {
  const first = await say("I'm a second-year physics student and I prefer short answers.", { script: [
    learns("physics student", { topic: "Studies", note: "second-year physics student", kind: "fact", about: "user" }, { topic: "Answer style", note: "short answers", kind: "preference", about: "user" }),
  ] });
  assert.doesNotMatch(recalled(first.prompt), /physics/, "nothing was known before");
  await settled((all) => /physics/.test(all) && /short answers/.test(all));
  const told = await app.until((id: string) => (globalThis as any).electron.log.sent.find((s: any) => s.args[0]?.id === id && s.args[0].type === "memory")?.args[0], first.id) as any;
  assert.match(told.text, /physics/, "the chat shows what was learned");
  const memory = recalled((await say("What should I read about physics this week?")).prompt);
  assert.match(memory, /Studies: .*second-year physics student/);
  assert.match(memory, /How the user wants answers[^\n]*:\n- Answer style: .*short answers/);
});

test("memory, ask: what the AI writes down because the person asked is kept as said, without a second pass", async () => {
  await say("Remember that my DSA midterm is on 22 October.", { script: [{ when: "Remember that my DSA", text: block({ remember: [{ topic: "Exams", text: "DSA midterm: Oct 22", about: "user" }] }) }] });
  await settled((all) => all.includes("DSA midterm: Oct 22"));
  const memory = recalled((await say("When is my DSA midterm?")).prompt);
  assert.match(memory, /Exams: DSA midterm: Oct 22/);
  assert.doesNotMatch(memory, /inferred: DSA/, "the person's own words are not marked as a guess");
  assert.equal(await passesOn("Remember that my DSA"), 0);
});

test("memory, correct: a corrected value takes the old one's place in the next request", async () => {
  await say("Actually my DSA midterm was moved, it's on the 25th.", { script: [learns("was moved", { topic: "Exams", note: "DSA midterm: Oct 25", replaces: "DSA midterm: Oct 22", kind: "fact", about: "user" })] });
  await settled((all) => all.includes("Oct 25"));
  const memory = recalled((await say("When is my DSA midterm now?")).prompt);
  assert.match(memory, /DSA midterm: Oct 25/);
  assert.doesNotMatch(memory, /Oct 22/);
});

test("memory, forget: what the person asks to forget is in no later request", async () => {
  await say("Forget my DSA midterm please.", { script: [{ when: "Forget my DSA", text: block({ forget: ["DSA midterm: Oct 25"] }) }] });
  await settled((all) => !/DSA/.test(all));
  const memory = recalled((await say("When is my DSA midterm, again?")).prompt);
  assert.doesNotMatch(memory, /Oct 2/);
  assert.match(memory, /physics/, "the rest stays");
});

test("memory, places: a subject's note goes with that subject's requests and no other's", async () => {
  await app.ask({ action: "memorySave", scope: "subject:optics", text: "Weak spots: thin lens sign convention", kind: "fact", sharedWith: [] });
  assert.match(recalled((await say("Quiz me on lenses.", { scope: "subject:optics" })).prompt), /thin lens sign convention/);
  assert.doesNotMatch(recalled((await say("Quiz me on lenses.", { scope: "subject:algebra" })).prompt), /thin lens/);
});

test("memory, Telegram: a Telegram turn is given the same notes about the person, and none of a subject's", async () => {
  const memory = await app.ask({ action: "tgMemory", text: "what am I studying?" });
  assert.match(memory, /second-year physics student/);
  assert.match(memory, /short answers/);
  assert.doesNotMatch(memory, /thin lens/);
});

test("memory, Telegram: a message sent there is learned from once, however often the workspace is saved", async () => {
  const state = (...messages: object[]) => ({ chats: [{ id: "main", kind: "main", title: "Clem", messages }], organizer: { model: "claude:sonnet" } });
  const put = async (body: object) => assert.equal((await app.fetch("/api/local/state", { method: "PUT", body: JSON.stringify(body) })).status, 200);
  const old = { id: "t1", role: "user", content: "I'm allergic to early lectures.", via: "telegram", at: 1 }, fresh = { id: "t2", role: "user", content: "I'm in tutorial group T-07 for optics.", via: "telegram", at: 2 };
  await writeFile(join(app.home, "claude.json"), JSON.stringify([learns("T-07", { topic: "This semester", note: "Optics tutorial group: T-07", kind: "fact", about: "user" })]));
  await put(state(old)); // the first time, what is there already is only marked
  await app.until(async (owner: string) => { const g = globalThis as any; return g.fs.readdirSync(g.join(g.home, "userData", "protected")).some((f: string) => f.startsWith("tg-learned-")); });
  await put(state(old, fresh)); await put(state(old, fresh));
  await settled((all) => all.includes("T-07"));
  assert.equal(await passesOn("T-07 for optics"), 1);
  assert.equal(await passesOn("early lectures"), 0);
  assert.match(recalled((await say("Hello")).prompt), /T-07/, "this term's notes go with every request");
});

test("memory, temporary chat: it uses what is known and teaches nothing", async () => {
  const had = await notes();
  const { prompt } = await say("I'm thinking of switching to chemistry, I prefer labs.", { temporary: true, script: [learns("chemistry", { topic: "Studies", note: "switching to chemistry", kind: "fact", about: "user" })] });
  assert.match(recalled(prompt), /physics/);
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal(await passesOn("chemistry"), 0);
  assert.equal(await notes(), had);
});

test("memory off: nothing is recalled or learned, asking to remember says so, and turning it on brings the notes back", async () => {
  await app.ask({ action: "memoryToggle", enabled: false });
  const { id, prompt } = await say("Remember that I'm left-handed.", { script: [{ when: "left-handed", text: block({ remember: [{ topic: "Background", text: "left-handed", about: "user" }] }) }] });
  assert.doesNotMatch(recalled(prompt), /physics|short answers/);
  const told = await app.until((id: string) => (globalThis as any).electron.log.sent.find((s: any) => s.args[0]?.id === id && s.args[0].type === "memory")?.args[0], id) as any;
  assert.equal(told.off, true);
  assert.equal(await app.ask({ action: "tgMemory", text: "physics" }), "");
  assert.equal(await passesOn("left-handed"), 0);
  await app.ask({ action: "memoryToggle", enabled: true });
  const memory = recalled((await say("Tell me about physics.")).prompt);
  assert.match(memory, /physics student/);
  assert.doesNotMatch(memory, /left-handed/);
});

test("memory, deleted chat: what was only learned from it goes with it; what the person asked to keep stays", async () => {
  const chat = "c-gone";
  await say("I'm part of the rowing club.", { chat, script: [learns("rowing", { topic: "Background", note: "rowing club member", kind: "fact", about: "user" })] });
  await settled((all) => /rowing/.test(all));
  await say("Remember that my locker is number 12.", { chat, script: [{ when: "my locker", text: block({ remember: [{ topic: "Campus", text: "locker number 12", about: "user" }] }) }] });
  await settled((all) => /locker/.test(all));
  await app.ask({ action: "memoryForgetChat", chats: [chat] });
  const all = await notes();
  assert.doesNotMatch(all, /rowing/);
  assert.match(all, /locker number 12/);
});

test("memory, failed learning: the message stays on disk, a Telegram message is not marked as learned, and Clem learns both after it starts again", async () => {
  const kept = (name: string) => app.run(({ name, owner }) => { const g = globalThis as any; try { return JSON.parse(g.fs.readFileSync(g.join(g.home, "userData", "protected", name + owner + ".bin"), "utf8").replace(/^kept:/, "")); } catch { return undefined; } }, { name, owner: app.owner }) as Promise<any>;
  const until = async (ok: () => Promise<boolean>) => { for (let i = 0; i < 150; i++) { if (await ok()) return; await new Promise((r) => setTimeout(r, 100)); } throw Error("never happened"); };
  const told = { id: "t9", role: "user", content: "I'm moving to tutorial group T-12 for optics.", via: "telegram", at: 9 };
  await say("I'm learning Spanish on weekends.", { script: [{ when: [LEARNING, "Spanish on weekends"], text: "Something went wrong." }] });
  await until(async () => (await kept("memory-learn-"))?.[0]?.tries === 1);
  await app.fetch("/api/local/state", { method: "PUT", body: JSON.stringify({ chats: [{ id: "main", kind: "main", title: "Clem", messages: [told] }], organizer: { model: "claude:sonnet" } }) });
  await until(async () => (await kept("memory-learn-"))?.length === 2);
  assert.ok(!(await kept("tg-learned-")).includes("t9"));
  assert.doesNotMatch(await notes(), /Spanish/);
  // Asking to remember something never waits for the ones that do.
  await say("Remember that my bus is line 7.", { script: [{ when: "my bus", text: block({ remember: [{ topic: "Campus", text: "bus line 7", about: "user" }] }) }] });
  await settled((all) => /bus line 7/.test(all));

  const files: Record<string, any> = {};
  for (const name of ["memory-learn-", "tg-learned-", "memory-"]) files[name + app.owner] = await kept(name);
  // Started again later than the next try was due.
  files["memory-learn-" + app.owner].forEach((job: any) => { job.next = 0; });
  await app.close();
  app = await startApp({
    signedIn: true,
    claude: [learns("Spanish on weekends", { topic: "Background", note: "learning Spanish", kind: "fact", about: "user" }), learns("T-12", { topic: "This semester", note: "Optics tutorial group: T-12", kind: "fact", about: "user" })],
    seed: async (home) => { for (const [key, value] of Object.entries(files)) await writeFile(join(home, "userData", "protected", key + ".bin"), "kept:" + JSON.stringify(value)); },
  });
  await settled((all) => /Spanish/.test(all) && /T-12/.test(all) && /bus line 7/.test(all));
  await until(async () => (await kept("memory-learn-"))?.length === 0 && (await kept("tg-learned-")).includes("t9"));
  assert.equal(await passesOn("Spanish on weekends"), 1);
  assert.equal(await passesOn("T-12 for optics"), 1);
});
