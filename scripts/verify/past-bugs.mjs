// Bugs that were fixed once in the chat, reviews and project pages, each checked in the real window (src/App.tsx with a
// scripted bridge): what the person sees and what is sent and kept, never how it is written. Made-up data only.
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
import { openFixture, workspace, fixtureModels, saved } from "./local-power-fixture.mjs";

const out = "test-results/past-bugs";
await mkdir(out, { recursive: true });
let failed = false;
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) failed = true; };
const only = process.argv.slice(2);
const browser = await chromium.launch();
/** One part: its own workspace, so no part leans on what another left behind. */
async function part(name, options, run) {
  if (only.length && !only.includes(name)) return;
  const fixture = await openFixture(browser, { port: 5281, ...options });
  const { page, errors } = fixture;
  page.setDefaultTimeout(12000);
  try { await run(page, fixture); check(!errors.length, `${name}: no page errors ${errors.join(" | ")}`); }
  catch (e) { check(false, `${name}: ${String(e.message).split("\n")[0]}`); await page.screenshot({ path: `${out}/${name}.png` }).catch(() => {}); }
  finally { await fixture.close(); }
}
const kept = (page) => page.evaluate(async () => (await import("/src/store.ts")).loadState());
const openChat = async (page, title) => { await page.locator(".side-chat .history-title", { hasText: title }).first().click(); await page.getByLabel("Your message").waitFor(); };
const ask = async (page, text) => { await page.getByLabel("Your message").fill(text); await page.getByLabel("Your message").press("Enter"); };
const chatRequests = (page) => page.evaluate(() => window.requests.filter((r) => r.action === "chat"));
const chatMenu = async (page, title, item) => {
  await page.getByRole("button", { name: `Chat options for ${title}` }).first().click({ force: true });
  await page.locator("[popover]:popover-open").getByRole("button", { name: item }).or(page.locator("[popover]:popover-open").getByRole("menuitem", { name: item })).first().click();
};
const text = (name, body) => ({ name, mimeType: "text/plain", buffer: Buffer.from(body) });
const chips = (page, name) => page.locator(".composer, .chat-composer").getByText(name).first();

// BUG-181: a file whose bytes can't be read never holds the answer up, attached or open beside the chat.
const lost = { id: "lost", name: "Field notes.txt", size: 40, type: "text/plain", created: Date.now(), spaceId: "bio" };
await part("unreadable-file", {
  replies: ["Here is what I can say without it.", { op: "editOpen", args: { instruction: "Make the title shorter." }, when: "Shorten the title", say: "That file could not be opened." }],
  extraState: { files: [...workspace.files, lost] },
  extraChats: [{ id: "c-lost", title: "Field trip", spaceId: "bio", updated: Date.now(), messages: [{ id: "l1", role: "user", content: "Here are my notes.", attachments: ["lost"] }, { id: "l2", role: "assistant", content: "Thanks." }] }],
}, async (page) => {
  await openChat(page, "Field trip");
  await ask(page, "What did I see on the trip?");
  await page.getByText("Here is what I can say without it.").waitFor();
  const [request] = await chatRequests(page);
  check(/Could not read: [^)]*Field notes\.txt/.test(JSON.stringify(request.messages)), "unreadable file: the AI is told which file was skipped");
  await page.getByRole("button", { name: /Files in this chat/ }).click();
  await page.getByRole("dialog", { name: "Files in this chat" }).getByText("Field notes.txt").click();
  await page.locator(".file-panel.as-modal").getByText("This file is missing from this PC.").waitFor();
  // Then beside a chat of its own.
  await page.locator(".file-panel.as-modal").getByRole("button", { name: "Ask or edit with Clem" }).click();
  await page.locator(".file-panel:not(.as-modal)").getByText("This file is missing from this PC.").waitFor();
  await page.waitForTimeout(500);
  await ask(page, "Shorten the title of this file");
  await page.getByText("That file could not be opened.").waitFor();
  const result = await page.evaluate(() => JSON.stringify(window.toolResults));
  check(/Field notes\.txt couldn't be edited/.test(result), `unreadable file: an edit of the open file ends with a plain reason (${result.slice(0, 120)})`);
});

// BUG-183: deleting a chat stops its answer, and what still arrives writes nothing back.
await part("deleted-chat", { replies: ["The answer goes on for quite a while. ".repeat(600)] }, async (page) => {
  await openChat(page, "Krebs cycle in plain words");
  await ask(page, "Tell me more");
  await page.getByText("The answer goes on for quite a while.").first().waitFor();
  const [request] = await chatRequests(page);
  // The sidebar's own menu keeps Delete greyed while it answers; the subject's page offers it.
  await page.evaluate(() => { location.hash = "/app/space/bio"; });
  const row = page.locator(".sp-row", { hasText: "Krebs cycle in plain words" });
  await row.waitFor(); await page.waitForTimeout(800); // the page has settled: a scroll closes the menu
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: /Delete chat/ }).click();
  await page.getByRole("button", { name: "Delete conversation", exact: true }).click();
  await page.waitForFunction((id) => window.requests.some((r) => r.action === "cancel" && r.id === id), request.id);
  check(true, "deleted chat: its answer is cancelled");
  await page.waitForTimeout(3000); await saved(page);
  const state = await kept(page);
  check(!state.chats.some((c) => c.id === "c-krebs") && !JSON.stringify(state).includes("goes on for quite a while"), "deleted chat: nothing is written back");
  check(await page.locator(".side-chat .history-title", { hasText: "Krebs cycle" }).count() === 0, "deleted chat: it stays out of the sidebar");
});

// BUG-184: a workspace kept mid-answer opens with that answer marked as stopped, and the box works.
await part("closed-mid-answer", {
  replies: ["Picking up from there."],
  extraChats: [{ id: "c-cut", title: "Cut short", spaceId: "bio", updated: Date.now(), messages: [{ id: "k1", role: "user", content: "Explain diffusion." }, { id: "k2", role: "assistant", content: "" }] }],
}, async (page) => {
  await openChat(page, "Cut short");
  check(await page.getByText(/closed unexpectedly before this answer finished/).isVisible(), "closed mid-answer: the reply says it was cut");
  check(await page.locator(".messages .thinking").count() === 0, "closed mid-answer: nothing is left thinking");
  await ask(page, "Explain diffusion again.");
  await page.getByText("Picking up from there.").waitFor();
  check(true, "closed mid-answer: the box sends");
});

// BUG-192 and BUG-351: a review only takes keys meant for the card. BUG-192: Escape leaves a rename.
await part("review-keys", {}, async (page) => {
  const start = async () => {
    await page.evaluate(() => { location.hash = "/app/space/bio"; });
    await page.getByRole("tab", { name: /Flashcards/ }).click();
    await page.getByRole("button", { name: "Review", exact: true }).click();
    await page.locator(".review-card").waitFor();
  };
  const reps = async () => { await saved(page); return JSON.stringify((await kept(page)).studySets[0].reviews ?? (await kept(page)).studySets[0]); };
  await start();
  await page.locator(".study-back").focus();
  // Watched, as a card revealed and closed in the same moment would leave nothing to look at.
  await page.evaluate(() => { window.revealed = 0; new MutationObserver(() => { if (document.querySelector(".review-answer")) window.revealed++; }).observe(document.body, { childList: true, subtree: true }); });
  await page.keyboard.press("Enter");
  await page.waitForTimeout(400);
  check(await page.locator(".review-mode").count() === 0 && await page.evaluate(() => window.revealed) === 0, "review: Enter on Done closes it and reveals nothing");
  await start();
  const before = await reps();
  await page.keyboard.press("Space");
  await page.locator(".review-answer").waitFor();
  const question = await page.locator(".review-card h4").innerText();
  // Alt+1 is nobody's shortcut, so only the review itself can leave it alone; Ctrl+1 is the app's (Home).
  await page.keyboard.press("Alt+1"); await page.waitForTimeout(400);
  check(await reps() === before && await page.locator(".review-answer").count() === 1, "review: Alt+1 grades nothing");
  await page.keyboard.press("Control+1");
  await page.waitForTimeout(400);
  check(await reps() === before, "review: Ctrl+1 grades nothing");
  if (await page.locator(".review-card").count()) check(await page.locator(".review-card h4").innerText() === question, "review: Ctrl+1 leaves the card where it is");
  // The plain key still grades.
  if (!(await page.locator(".review-answer").count())) { await start(); await page.keyboard.press("Space"); await page.locator(".review-answer").waitFor(); }
  await page.keyboard.press("3");
  check(await reps() !== before, "review: 3 alone grades the card");

  await chatMenu(page, "Osmosis lab write-up", /Rename/);
  const field = page.locator(".history-rename input");
  await field.fill("Something else"); await field.press("Escape");
  await field.waitFor({ state: "detached" }); await saved(page);
  check((await kept(page)).chats.find((c) => c.id === "c-osmosis").title === "Osmosis lab write-up", "rename: Escape keeps the old name");
});

// BUG-194: a batch that fails is said, and the next one still goes in. BUG-196: a dropped file is attached.
await part("uploads", { replies: ["Two short notes."] }, async (page) => {
  await openChat(page, "Osmosis lab write-up");
  const input = page.locator('input[type="file"][multiple]').first();
  await page.evaluate(() => { const real = crypto.randomUUID.bind(crypto); crypto.randomUUID = () => { crypto.randomUUID = real; throw Error("The disk said no."); }; });
  await input.setInputFiles(text("First.txt", "one"));
  await page.locator(".toast").getByText("The disk said no.").waitFor();
  check(true, "uploads: a failed batch is said");
  await input.setInputFiles(text("Second.txt", "two"));
  await chips(page, "Second.txt").waitFor();
  check(true, "uploads: the next batch still goes in");
  const dt = await page.evaluateHandle(() => { const d = new DataTransfer(); d.items.add(new File(["Three cells."], "Dropped.txt", { type: "text/plain" })); return d; });
  for (const type of ["dragenter", "dragover", "drop"]) await page.dispatchEvent(".messages", type, { dataTransfer: dt });
  await chips(page, "Dropped.txt").waitFor();
  check(await page.locator(".drop-overlay").count() === 0, "uploads: the dropped file is attached and the overlay is gone");
  await ask(page, "What is in these?");
  await page.getByText("Two short notes.").waitFor();
  check(/Three cells\./.test(JSON.stringify((await chatRequests(page)).at(-1).messages)), "uploads: the dropped file's text is sent");
});

// BUG-211: eight files in the chat's card stand one under another, and the list scrolls. BUG-334: Select all takes the
// messages, not the app round them.
const eight = Array.from({ length: 8 }, (_, i) => ({ id: "e" + i, name: `Reading ${i + 1}.txt`, size: 40 + i, type: "text/plain", created: Date.now() - i, spaceId: "bio" }));
await part("chat-card", {
  viewport: { width: 1200, height: 520 },
  extraState: { files: [...workspace.files, ...eight] },
  extraChats: [{ id: "c-eight", title: "Eight readings", spaceId: "bio", updated: Date.now(), messages: [{ id: "e1", role: "user", content: "Compare these readings.", attachments: eight.map((f) => f.id) }, { id: "e2", role: "assistant", content: "They agree on membranes." }, { id: "e3", role: "user", content: "And on cells?" }, { id: "e4", role: "assistant", content: "" }] }],
}, async (page) => {
  await openChat(page, "Eight readings");
  await page.getByText("They agree on membranes.").waitFor();
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press("Control+A");
  const picked = await page.evaluate(() => {
    const got = getSelection().toString();
    const chrome = [...document.querySelectorAll(".sidebar button, .chat-view button, .closed-note, [role=status]")].filter((e) => !e.closest(".message-text") && e.checkVisibility()).map((e) => e.innerText?.trim()).filter((t) => t && t.length > 3);
    return { got, held: chrome.filter((t) => got.includes(t)), looked: chrome.length };
  });
  check(picked.got.includes("Compare these readings.") && picked.got.includes("They agree on membranes."), "select all: holds the messages");
  check(picked.looked > 5 && !picked.held.length, `select all: no button or status text of ${picked.looked} (${picked.held.slice(0, 4).join(", ")})`);
  await page.getByRole("button", { name: /Files in this chat/ }).click();
  const card = page.getByRole("dialog", { name: "Files in this chat" });
  await card.waitFor(); await page.waitForTimeout(500);
  const rows = await card.locator(".cf-row").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [r.top, r.bottom]; }));
  check(rows.length === 8 && rows.every(([top, bottom], i) => bottom > top && (!i || top >= rows[i - 1][1] - 0.5)), `chat card: ${rows.length} rows stand clear of each other`);
  const scroll = await card.evaluate((e) => { const el = [e, ...e.querySelectorAll("*")].find((x) => x.scrollHeight > x.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(x).overflowY)); if (!el) return 0; el.scrollTop = 9999; return el.scrollTop; });
  await page.waitForTimeout(100);
  check(scroll > 0 && await card.getByText("Reading 8.txt").evaluate((e) => { const r = e.getBoundingClientRect(); return r.bottom <= innerHeight && e.closest("li,button").contains(document.elementFromPoint(r.x + 4, r.y + r.height / 2)); }), "chat card: the list scrolls to its last file");
});

// BUG-325: an empty project's box draws no veil. BUG-353: a name of only spaces makes nothing. BUG-358: Escape closes one
// thing at a time.
await part("projects", { extraSpaces: [{ id: "garden", name: "Garden plan", kind: "project", description: "", memory: "", sources: [], folders: [] }] }, async (page) => {
  await page.evaluate(() => { location.hash = "/app/space/garden"; });
  await page.locator(".pj-composer").waitFor();
  const veil = await page.locator(".pj-composer").evaluate((e) => { const s = getComputedStyle(e, "::before"); return s.content === "none" || s.display === "none" ? "" : s.background; });
  check(!veil, `empty project: no veil behind the message box ${veil.slice(0, 80)}`);
  await page.evaluate(() => { location.hash = "/app/projects"; });
  await page.getByRole("button", { name: "New project" }).last().click();
  const name = page.locator('.space-create input[name="name"]');
  await name.fill("    "); await name.press("Enter");
  check((await page.locator("#space-create-name-error").innerText()) === "Give your project a name." && await name.evaluate((e) => e === document.activeElement), "new project: spaces alone show the hint by the field");
  await saved(page);
  check((await kept(page)).spaces.length === 2, "new project: nothing is made");
  await page.keyboard.press("Escape"); await name.waitFor({ state: "detached" });

  await page.keyboard.press("Control+,");
  const settings = page.locator("dialog.st-dialog[open]");
  await settings.waitFor();
  await page.locator(".st-nav button").filter({ hasText: /AI|Models/ }).first().click();
  await page.getByRole("button", { name: "Model for background tasks" }).click();
  await page.locator(".model-pop").waitFor();
  await page.keyboard.press("Escape"); await page.waitForTimeout(300);
  check(await page.locator(".model-pop").count() === 0 && await settings.count() === 1, "settings: Escape in its model menu closes the menu only");
  await page.waitForTimeout(300);
  await page.keyboard.press("Escape"); await settings.waitFor({ state: "detached" });
  check(true, "settings: the next Escape closes Settings");
});

// BUG-347: the pointer crossing messages moves nothing, and an answer that is still coming doesn't pull the text from
// under a selection: the chat catches up once the button is let go.
const chatter = Array.from({ length: 12 }, (_, i) => ({ id: "h" + i, role: i % 2 ? "assistant" : "user", content: i % 2 ? "A paragraph about membranes and how they let small molecules through. ".repeat(6) : `Question ${i / 2 + 1}?` }));
await part("steady-chat", { viewport: { width: 1200, height: 700 }, replies: ["Another line of the answer, and one more after it. ".repeat(160)], extraChats: [{ id: "c-long", title: "Long talk", spaceId: "bio", updated: Date.now(), messages: chatter }] }, async (page) => {
  await openChat(page, "Long talk"); await page.waitForTimeout(1000);
  const view = () => page.evaluate(() => { let el = document.querySelector(".messages"); while (el && !/(auto|scroll)/.test(getComputedStyle(el).overflowY)) el = el.parentElement; return { top: Math.round(el.scrollTop), height: el.scrollHeight }; });
  const before = await view();
  let moved = 0;
  for (let y = 120; y < 560; y += 40) { await page.mouse.move(620, y); await page.waitForTimeout(80); if (JSON.stringify(await view()) !== JSON.stringify(before)) moved++; }
  check(!moved, "steady chat: the pointer over the messages changes neither its height nor its place");
  await ask(page, "Go on at length");
  await page.getByText("Another line of the answer").first().waitFor(); await page.waitForTimeout(1500);
  const spot = await page.locator(".message.assistant .message-text p").last().boundingBox();
  await page.mouse.move(spot.x + 40, Math.max(150, spot.y + 12)); await page.mouse.down(); await page.mouse.move(spot.x + 240, Math.max(160, spot.y + 14), { steps: 4 });
  await page.waitForTimeout(150);
  const held = await view(); await page.waitForTimeout(1500); const still = await view();
  check(still.height > held.height && still.top === held.top, `steady chat: ${still.height - held.height}px of answer came in and the text under the pointer stayed (${still.top - held.top}px)`);
  await page.mouse.up(); await page.waitForTimeout(700);
  check((await view()).top >= still.top, "steady chat: letting go never jumps back up");
});

// BUG-362: a key press draws the message box, and a streamed word its own answer: never the whole chat again. Counted from
// React's own commits (the hook its developer tools use), as a drawing that changes nothing leaves no trace on the page.
const countDraws = () => {
  const hook = { renderers: new Map(), supportsFiber: true, inject: () => 1, onScheduleFiberRoot() {}, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {}, onCommitFiberRoot(_id, root) {
    const walk = (now, was) => {
      if (now === was) return;
      const name = typeof now.type === "function" && now.type.name;
      if (name && was && now.flags & 1) { const key = name + (/^MessageRow/.test(name) ? ":" + now.memoizedProps.deps[0].id : ""); window.draws[key] = (window.draws[key] || 0) + 1; }
      if (!was || now.child !== was.child) for (let c = now.child; c; c = c.sibling) walk(c, c.alternate);
    };
    walk(root.current, root.current.alternate);
  } };
  window.draws = {}; window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = hook;
};
await part("redraws", { initScripts: [countDraws], replies: ["One word after another, for quite a while. ".repeat(40)] }, async (page) => {
  await openChat(page, "Krebs cycle in plain words");
  const box = page.getByLabel("Your message");
  await box.focus(); await page.waitForTimeout(800);
  await page.evaluate(() => { window.draws = {}; });
  await page.keyboard.type("what makes ATP", { delay: 40 }); await page.waitForTimeout(300);
  const typing = await page.evaluate(() => window.draws), rows = (d) => Object.entries(d).filter(([k]) => k.startsWith("MessageRow"));
  check(typing.DraftText >= 14, `redraws: the count sees the box drawn for each key (${typing.DraftText})`);
  // Something else may draw the window once meanwhile (a sync, a notice), never once a key.
  check((typing.Workspace || 0) <= 3 && rows(typing).every(([, n]) => n <= 3), `redraws: fourteen keys don't draw the window (${typing.Workspace || 0}) or a message (${rows(typing).map(([, n]) => n)}) each time`);
  await box.press("Enter");
  await page.getByText("One word after another").first().waitFor();
  await page.evaluate(() => { window.draws = {}; });
  await page.waitForTimeout(1000);
  const streaming = rows(await page.evaluate(() => window.draws));
  const busy = streaming.filter(([, n]) => n > 1);
  check(busy.length === 1 && busy[0][1] > 3, `redraws: while an answer streams only its own message is drawn again (${streaming.map(([, n]) => n).join(", ")} times)`);
});

// BUG-373: the model's name shows whole letters (the tails of g, y and p are not cut off), and a file card's icon stays put
// whatever its file is called.
const made = ["A.txt", "A very long name for a worksheet about membranes, osmosis and transport.txt"].map((name, i) => ({ id: "made" + i, name, size: 40, type: "text/plain", created: Date.now(), spaceId: "bio", made: true }));
await part("model-name", {
  models: [{ ...fixtureModels[0], name: "Gypsy quip" }], extraState: { files: [...workspace.files, ...made] },
  extraChats: [{ id: "c-made", title: "Two files", spaceId: "bio", updated: Date.now(), messages: [{ id: "d1", role: "user", content: "Make two." }, { id: "d2", role: "assistant", content: "Here they are.", attachments: made.map((f) => f.id) }] }],
}, async (page) => {
  await openChat(page, "Two files");
  const icons = await page.locator(".document-card").evaluateAll((els) => els.map((e) => Math.round(e.querySelector(".document-card-icon").getBoundingClientRect().left - e.getBoundingClientRect().left)));
  check(icons.length === 2 && icons[0] === icons[1] && icons[0] < 30, `file cards: the icon stands at the same place in both (${icons})`);
  const name = page.locator(".picker-trigger-name").first();
  await name.waitFor(); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(500);
  const cut = await name.evaluate((e) => {
    const s = getComputedStyle(e), g = document.createElement("canvas").getContext("2d"); g.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    const m = g.measureText(e.textContent), r = document.createRange(); r.selectNodeContents(e);
    // The text's own box is centred on its line; its letters reach this far down in it.
    const text = r.getBoundingClientRect(), base = text.top + text.height * m.fontBoundingBoxAscent / (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent);
    return base + m.actualBoundingBoxDescent - e.getBoundingClientRect().bottom;
  });
  check(cut <= 0.5, `model name: its letters end inside the box that clips them (${cut.toFixed(1)} px past it)`);
});

// BUG-328: a model the pickers can't offer is never preselected.
await part("no-model", { models: [{ ...fixtureModels[1], id: "anthropic", name: "Anthropic", isDefault: true }] }, async (page) => {
  await openChat(page, "Osmosis lab write-up");
  const picker = page.locator(".picker-trigger").first();
  await picker.waitFor(); await page.waitForTimeout(500);
  const shown = await picker.innerText();
  check(/Choose model/.test(shown), `no model: the box asks to choose one ("${shown.trim()}")`);
});

await browser.close();
process.exit(failed ? 1 : 0);
