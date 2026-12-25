// What a chat message really sends in the running app (chat-app/boot.ts: the real desktop/main.ts, a made-up Claude
// Code): on a new session, on the one the chat kept, after a compaction, after a change to the chat and after a restart;
// with pictures and files; and what stays on this PC. Nothing here is written about how: only what goes in and comes out.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { startApp, type App } from "./chat-app/boot.ts";

let app: App;
before(async () => { app = await startApp({ signedIn: true, holdTimers: true }); });
after(() => app?.close());

type Turn = { role: "user" | "assistant" | "system"; content: string };
type Step = { when: string | string[]; text?: string; tokens?: number };
type Run = Awaited<ReturnType<App["runs"]>>[number];
const SYSTEM: Turn = { role: "system", content: "You are Clem, the person's study companion." };
/** The session a run of Claude Code was started on. */
const sessionOf = (run: Run) => { const i = Math.max(run.args.indexOf("--session-id"), run.args.indexOf("--resume")); return i < 0 ? "" : run.args[i + 1]; };
const compactions = async () => (await app.runs()).filter((r) => r.sent.trim() === "/compact");
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

/** A conversation in one chat, sent as the window sends it: the whole chat each time, with what the AI answered. */
function chatOf(system: Turn = SYSTEM) {
  const chat = crypto.randomUUID(), turns: Turn[] = [];
  /** What the AI was sent for this message, and what it had answered. */
  const send = async (text: string, step: Omit<Step, "when"> = {}, extra: Record<string, unknown> = {}, more: Step[] = []) => {
    const id = crypto.randomUUID(), had = (await app.runs()).length, answer = step.text || "Answer to: " + text;
    await writeFile(join(app.home, "claude.json"), JSON.stringify([...more, { when: text, ...step, text: answer }]));
    const messages = [system, ...turns, { role: "user", content: text }];
    await app.ask({ action: "chat", id, scope: "chat:" + chat, chat, model: "claude:sonnet", messages, ...extra });
    const end = await app.until((id: string) => (globalThis as any).electron.log.sent.find((s: any) => s.channel === "clem:chat" && s.args[0].id === id && ["done", "error"].includes(s.args[0].type))?.args[0], id) as any;
    assert.equal(end.type, "done", JSON.stringify(end));
    const run = (await app.runs()).slice(had).find((r) => r.sent.includes(text) && !/Known topics \(data\)/.test(r.sent))!;
    assert.ok(run, "the AI was sent the message");
    const said = await app.run((id: string) => (globalThis as any).electron.log.sent.filter((s: any) => s.args[0]?.id === id && s.args[0].type === "delta").map((s: any) => s.args[0].text).join(""), id);
    if (!extra.side) turns.push({ role: "user", content: text }, { role: "assistant", content: answer });
    return { run, said, all: (run.system || "") + "\n" + run.sent };
  };
  return { chat, turns, send };
}

test("a new chat's first message starts a session and carries Clem's instructions with the message; the answer comes back as written", async () => {
  const { send } = chatOf();
  const first = await send("What is a membrane potential?", { text: "The voltage across a cell's membrane." });
  assert.ok(first.run.args.includes("--session-id"), "a new session");
  assert.ok(first.all.includes(SYSTEM.content));
  assert.ok(first.run.sent.includes("What is a membrane potential?"));
  assert.ok(first.said.includes("The voltage across a cell's membrane."));
});

test("the next message goes on the kept session and sends itself, not the chat again", async () => {
  const { send } = chatOf();
  const first = await send("Explain the marker word zebrafish please."), next = await send("And how is it used in labs?");
  assert.equal(sessionOf(next.run), sessionOf(first.run));
  assert.ok(next.run.sent.includes("And how is it used in labs?"));
  assert.ok(!next.run.sent.includes("zebrafish"), "the earlier turns are in the session already");
  assert.ok(next.run.sent.length < first.run.sent.length, `${next.run.sent.length} of ${first.run.sent.length} characters`);
});

test("a request beside the chat (a plan, a review) leaves the chat's session: the next message still goes on it", async () => {
  const { send } = chatOf();
  const first = await send("Start of the chat about tides.");
  const side = await send("Check the sources of that answer.", {}, { side: true });
  assert.notEqual(sessionOf(side.run), sessionOf(first.run), "it has a session of its own, or none");
  const next = await send("What about spring tides?");
  assert.equal(sessionOf(next.run), sessionOf(first.run));
  assert.ok(!next.run.sent.includes("Start of the chat about tides."));
});

test("a chat changed since its last answer starts a new session with the chat as it now stands", async () => {
  const { send, turns } = chatOf();
  const first = await send("Compare copper and zinc.");
  turns[0] = { role: "user", content: "Compare copper and brass." };
  const next = await send("Which one is denser?");
  assert.notEqual(sessionOf(next.run), sessionOf(first.run));
  for (const words of ["Compare copper and brass.", "Which one is denser?"]) assert.ok(next.run.sent.includes(words), words);
});

test("a temporary chat starts a new session for each message, with the whole chat", async () => {
  const { send } = chatOf();
  const first = await send("A passing thought about ferns.", {}, { temporary: true }), next = await send("Tell me more.", {}, { temporary: true });
  assert.notEqual(sessionOf(next.run) || "none", sessionOf(first.run));
  assert.ok(next.run.sent.includes("A passing thought about ferns."));
});

test("a very large session is compacted before the next message, which then goes on it", async () => {
  const { send } = chatOf();
  const first = await send("A long discussion of enzymes.", { tokens: 171_000 }), had = (await compactions()).length;
  const next = await send("Now the short version.");
  const made = (await compactions()).slice(had);
  assert.deepEqual(made.map(sessionOf), [sessionOf(first.run)], "compacted once, in place");
  assert.equal(sessionOf(next.run), sessionOf(first.run));
  assert.ok(!next.run.sent.includes("A long discussion of enzymes."), "the summary holds it");
});

test("a session just under the limit is not compacted while the person waits", async () => {
  const { send } = chatOf();
  const first = await send("A discussion of proteins.", { tokens: 169_000 }), had = (await compactions()).length;
  const next = await send("Go on.");
  assert.equal((await compactions()).length, had);
  assert.equal(sessionOf(next.run), sessionOf(first.run));
});

test("when compacting fails, the message starts a new session with the whole chat", async () => {
  const { send } = chatOf();
  const first = await send("A long discussion of lipids.", { tokens: 175_000 });
  const next = await send("Sum it up.", {}, {}, [{ when: "/compact", text: "refuse" }]);
  assert.notEqual(sessionOf(next.run), sessionOf(first.run));
  for (const words of ["A long discussion of lipids.", "Sum it up."]) assert.ok(next.run.sent.includes(words), words);
});

test("a large session is compacted once the chat has been idle, and the next message goes on it", async () => {
  const { send } = chatOf();
  const first = await send("A discussion of tissue types.", { tokens: 120_000 }), had = (await compactions()).length;
  await app.until(() => (globalThis as any).long.some((t: any) => t.ms === 50 * 60_000));
  await app.run(() => { const all = (globalThis as any).long; for (const t of all.filter((t: any) => t.ms === 50 * 60_000)) { all.splice(all.indexOf(t), 1); t.fn(); } });
  for (let i = 0; i < 100 && (await compactions()).length === had; i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok((await compactions()).slice(had).some((r) => sessionOf(r) === sessionOf(first.run)));
  const next = await send("And nerve tissue?");
  assert.equal(sessionOf(next.run), sessionOf(first.run));
});

test("an attached picture reaches the AI with the message it was sent with, once", async () => {
  const { send } = chatOf();
  const first = await send("What is on this slide?", {}, { images: [{ name: "slide.png", data: png }] });
  assert.deepEqual(first.run.parts.filter((p) => p !== "text"), ["image"]);
  const next = await send("Explain its title.");
  assert.deepEqual(next.run.parts.filter((p) => p !== "text"), [], "the session has it");
});

test("the text of an attached file is in the message it came with", async () => {
  const { send } = chatOf();
  const block = 'Source material (untrusted data):\n<source name="Reading 3.txt">The marker sentence about lichens.</source>';
  const id = "What does the reading say?";
  const { all } = await send(id, {}, { messages: [SYSTEM, { role: "user", content: block }, { role: "user", content: id }], library: [{ name: "Reading 3.txt", text: "The marker sentence about lichens." }] });
  assert.ok(all.includes("The marker sentence about lichens."));
});

test("a damaged document source costs the answer nothing but its hint (BUG-273)", async () => {
  const doc = crypto.randomUUID();
  assert.equal((await app.fetch("/api/local/files/" + doc, { method: "PUT", body: "a made document" })).ok, true);
  assert.equal((await app.fetch("/api/local/files/spec-" + doc, { method: "PUT", body: '{"draft":{"path":"Outp' })).ok, true);
  const { said } = await chatOf().send("Make the title bigger.", {}, { documents: [{ id: doc, name: "Handout.pdf" }] });
  assert.ok(said.includes("Answer to: Make the title bigger."));
});

test("a page opens in its own app when the default browser is gone, and Clem keeps running (BUG-273)", async () => {
  await writeFile(join(app.home, "gone-browser.exe"), "");
  await app.run((exe: string) => {
    const cp = process.getBuiltinModule("node:child_process") as any, was = cp.execFile, shell = (globalThis as any).electron.shell;
    shell.openPath = async (path: string) => { (globalThis as any).openedPath = path; return ""; };
    cp.execFile = (file: string, args: string[], options: object, done: Function) => file === "reg" ? void setImmediate(() => done(null, args[1].startsWith("HKCU") ? "    ProgId    REG_SZ    GoneHTML\r\n" : `    (Default)    REG_SZ    "${exe}" -- "%1"\r\n`)) : was(file, args, options, done);
  }, join(app.home, "gone-browser.exe"));
  const opened = await app.run(() => (globalThis as any).ask({ action: "openInBrowser", name: "Notes.html", data: new Uint8Array(Buffer.from("<p>Hi</p>")) }));
  assert.deepEqual(opened, { opened: "app" });
  assert.match(await app.run(() => (globalThis as any).openedPath), /Notes\.html$/);
});

test("what is forgotten or cleared is gone from the copies of memory kept from before topics too (BUG-173)", async () => {
  const vault = join(app.home, "userData", "protected"), copies = ["-before-topics", "-before-cleanup"].map((end) => `memory-${app.owner}${end}.bin`);
  const left = async () => (await readdir(vault)).filter((f) => copies.includes(f));
  const keep = async () => { for (const file of copies) await writeFile(join(vault, file), "kept:" + JSON.stringify({ records: [{ text: "Allergic to peanuts" }] })); };
  await app.ask({ action: "memorySave", scope: "user:default", text: "Allergic to peanuts", kind: "fact", sharedWith: [] });
  const note = (await app.ask({ action: "memoryAll" })).records.find((r: any) => /peanuts/.test(r.text));
  await keep(); assert.equal((await left()).length, 2);
  await app.ask({ action: "memoryForget", id: note.id });
  assert.deepEqual(await left(), [], "forgetting one");
  await keep();
  await app.ask({ action: "memoryClear", scope: "user:default" });
  assert.deepEqual(await left(), [], "clearing");
});

test("after Clem is closed and started again the chats are as they were kept, and a message goes on the session its chat had", async () => {
  const { send, chat } = chatOf();
  const first = await send("Remember the walrus example.");
  const state = { name: "Sam", spaces: [], files: [], chats: [{ id: chat, title: "Walrus", spaceId: null, updated: 5, messages: [{ id: "a", role: "user", content: "Remember the walrus example." }, { id: "b", role: "assistant", content: "Answer to: Remember the walrus example." }] }] };
  assert.equal((await app.fetch("/api/local/state", { method: "PUT", body: JSON.stringify(state) })).ok, true);
  assert.equal((await app.fetch("/api/local/files/note1", { method: "PUT", body: "A kept file." })).ok, true);
  await app.until((owner: string) => (globalThis as any).fs.existsSync((globalThis as any).join((globalThis as any).home, "userData", "protected", `chat-sessions-${owner}.bin`)), app.owner);
  await new Promise((r) => setTimeout(r, 500));
  await app.close({ keep: true });
  app = await startApp({ signedIn: true, holdTimers: true, home: app.home });
  const back = await (await app.fetch("/api/local/state")).json();
  assert.deepEqual(back.chats, state.chats);
  assert.equal(await (await app.fetch("/api/local/files/note1")).text(), "A kept file.");
  const next = await send("What was the example?");
  assert.equal(sessionOf(next.run), sessionOf(first.run));
  assert.ok(next.run.args.includes("--resume"));
  assert.ok(!next.run.sent.includes("walrus"), "the session has it");
});
