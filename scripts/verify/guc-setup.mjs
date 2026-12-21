// A subject's GUC setup against the real App and a real in-memory engine synced from the fixture GUC, in dark and light:
// "Set up in a chat" links a sure match and says so in plain text (no cards, nothing else asked), asks which course an
// unsure subject is and reads the typed answer, the AI changing a setting on request, the subject page's linked view,
// the pinned Setup chat, Settings → GUC, and a new term's courses linked quietly, with nothing posted in the main thread.
// Usage: node scripts/verify/guc-setup.mjs [out-dir]   (screenshots are setup-*.png)
import { chromium } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { openFixture, saved } from "./local-power-fixture.mjs";
import { Engine } from "../../desktop/engine/index.ts";
import { urls } from "../../core/guc/parse.ts";
import { fakeGuc, fixture, host, noWait, site } from "../../tests/guc-fake.ts";

const out = process.argv[2] || process.env.CLEM_SHOTS || "test-results/guc-setup";
await mkdir(out, { recursive: true });
const OWNER = "fixture-owner";
const browser = await chromium.launch();
let failed = false;
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) failed = true; };
const until = async (fn, ms = 6000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await fn()) return true; return false; };
const aiUpdate = 'Done, I stopped saving videos for Embedded Systems.\n\n```clem-card\n{"type":"settings_update","save":{"videos":false}}\n```';

try {
  for (const theme of ["dark", "light"]) {
    const pages = site(), guc = fakeGuc(pages);
    const engine = await Engine.open(OWNER, host(), { http: guc.http, sleep: noWait, memory: true, jobs: false });
    await engine.connect("student.name", "secret");
    const call = {
      gucStatus: () => engine.status(), gucSync: () => engine.status(), gucOverview: () => engine.overview(), gucCourses: () => engine.courses(),
      gucSchedule: (r) => engine.schedule(r.weekStart), gucAnnouncements: (r) => engine.announcements({ courseKey: r.courseId, cursor: r.cursor }), gucMarkRead: (r) => engine.markRead(r.ids),
      gucMaterials: (r) => engine.materials(r.courseId), gucSearch: (r) => engine.search(r.query), gucGrades: (r) => engine.grades(r.courseId), gucDeadlines: () => engine.deadlines(),
      gucFile: async () => { throw Error("Not in this check."); },
      gucLinks: () => engine.links(), gucLink: (r) => engine.link(r.subjectId, r.courseId), gucUnlink: (r) => engine.unlink(r.subjectId), gucSubject: (r) => engine.subject(r.subjectId),
      gucSetSettings: (r) => engine.setSettings(r.subjectId, r.patch), gucCheckNow: (r) => engine.checkNow(r.subjectId), gucForgetSubject: (r) => engine.forgetSubject(r.subjectId),
      gucNewCourses: () => engine.newCourses(), gucAckNewCourses: (r) => engine.ackNewCourses(r.keys),
    };
    const fx = await openFixture(browser, {
      port: 5234, viewport: { width: 1360, height: 900 },
      initScripts: [`try{localStorage.setItem("clem-theme",${JSON.stringify(theme)})}catch{}`],
      extraSpaces: [{ id: "embedded", name: "Embedded Systems", kind: "subject", description: "", memory: "", sources: [] }, ...["Robotics lab", "Chess club", "Computer Graphics"].map((name) => ({ id: name.toLowerCase().replace(" ", "-"), name, kind: "subject", description: "", memory: "", sources: [] }))],
      replies: [aiUpdate], guc: (r) => call[r.action](r),
    });
    const { page, errors } = fx;
    const shot = async (name, el) => { await page.waitForTimeout(500); await (el ? page.locator(el).last() : page).screenshot({ path: join(out, `setup-${name}-${theme}.png`) }); };
    const settings = async () => (await engine.subject("embedded")).settings;
    const card = (title) => page.locator(".guc-card", { hasText: title }).last();
    try {
      check(await page.locator("html").getAttribute("data-theme") === theme, `${theme}: theme applied`);
      // The subject's CMS tab before linking: the likeliest course first.
      await page.locator(".side-space .history-title", { hasText: "Embedded Systems" }).click();
      await page.getByRole("tab", { name: "CMS" }).click();
      await page.locator(".guc-link-pick li.is-best", { hasText: "CSEN 701" }).waitFor({ timeout: 6000 });
      check(true, `${theme}: an unlinked subject offers CSEN 701 as its best match`);
      await shot("subject-unlinked");

      // A sure match: nothing to ask. Clem links it and says what it does, as plain text.
      const setUp = async (name) => {
        await page.locator(".side-space .history-title", { hasText: name }).click();
        await page.getByRole("tab", { name: "CMS" }).click();
        await page.getByRole("button", { name: "Set up in a chat" }).click();
        await page.locator(".chat-view").waitFor();
      };
      const box = page.locator(".composer textarea"), said = page.locator(".message.assistant");
      const type = async (text) => { await box.fill(text); await box.press("Enter"); };
      await page.getByRole("button", { name: "Set up in a chat" }).click();
      await said.filter({ hasText: "I found Embedded Systems on CMS as CSEN 701 (Embedded Systems Architecture) and linked it." }).waitFor({ timeout: 6000 });
      check(await said.count() === 1 && /I watch it on CMS every few minutes/.test(await said.first().textContent()), `${theme}: a sure match is linked and said in one message`);
      check(await page.locator(".guc-card").count() === 0, `${theme}: setup speaks in plain text, without cards`);
      check((await engine.links()).some((l) => l.subjectId === "embedded" && l.courseKey === "1201:64"), `${theme}: linking writes the engine's link`);
      check((await settings()).setup?.finished === true, `${theme}: setup finishes and is saved in the engine`);
      await shot("done");

      // Clem can't tell: it asks which course it is, and reads the typed answer.
      await setUp("Robotics lab");
      await said.filter({ hasText: "Which CMS course is Robotics lab?" }).waitFor({ timeout: 6000 });
      check(/This term on CMS you have: .*DMET 901 Computer Vision/.test(await said.last().textContent()), `${theme}: the question lists this term's free courses`);
      check(!/CSEN 701/.test(await said.last().textContent()), `${theme}: a course another subject has is not offered`);
      await shot("ask");
      await type("it's DMET 901");
      await said.filter({ hasText: "Robotics lab is linked to DMET 901 (Computer Vision)." }).waitFor({ timeout: 6000 });
      check((await engine.links()).some((l) => l.subjectId === "robotics-lab" && l.courseKey === "1203:64"), `${theme}: a typed answer links the course`);
      await setUp("Chess club");
      await said.filter({ hasText: "Which CMS course is Chess club?" }).waitFor({ timeout: 6000 });
      await type("it isn't on CMS");
      await said.filter({ hasText: "Okay, Chess club stays off CMS." }).waitFor({ timeout: 6000 });
      check(!(await engine.links()).some((l) => l.subjectId === "chess-club") && (await engine.subject("chess-club")).settings.setup?.finished === true, `${theme}: "it isn't on CMS" ends setup without a link`);
      check(!(await page.evaluate(() => window.requests.some((r) => r.action === "chat"))), `${theme}: no AI call for answers the local parser reads`);
      await page.locator(".side-space .history-title", { hasText: "Embedded Systems" }).click();
      await page.getByRole("tab", { name: "Chats" }).click();
      await page.locator(".sp-chat", { hasText: "Setup" }).first().click();
      await box.waitFor();

      // Telling the AI: its settings_update block is applied once the answer ends.
      await engine.setSettings("embedded", { save: { kinds: { videos: true } } });
      await type("stop saving videos");
      check(await until(async () => (await settings()).save.kinds.videos === false, 12000), `${theme}: "stop saving videos" in the chat changes the rule`);
      const sent = await page.evaluate(() => window.requests.filter((r) => r.action === "chat").at(-1));
      check(!!sent && sent.messages.some((m) => m.role === "system" && m.content.includes("settings_update") && m.content.includes("CSEN 701")), `${theme}: the subject chat's AI is told the settings and how to change them`);
      await page.locator(".guc-updated", { hasText: "Stopped saving videos" }).waitFor({ timeout: 6000 }).then(() => check(true, `${theme}: the change shows as a card`), () => check(false, `${theme}: the change shows as a card`));
      await shot("ai-update");

      // The subject page once linked: the course's views and the same setting cards; the Setup chat pinned first.
      await page.locator(".side-space .history-title", { hasText: "Embedded Systems" }).click();
      await page.getByRole("tab", { name: "Chats" }).click();
      check(await page.locator(".sp-chat strong").first().textContent() === "Setup", `${theme}: the Setup chat is pinned at the top of the subject's chats`);
      await page.getByRole("tab", { name: "CMS" }).click();
      await page.locator(".guc-subject .guc-file").first().waitFor({ timeout: 6000 });
      check(await page.locator(".guc-subject .guc-week").count() === 2, `${theme}: the linked subject shows its course's files by week`);
      await shot("subject-linked");
      await page.locator(".guc-subject").getByRole("tab", { name: "Announcements" }).click();
      await page.locator(".guc-subject .guc-ann").first().waitFor();
      check(await page.locator(".guc-subject .guc-ann header b").evaluateAll((bs) => bs.every((b) => b.textContent === "CSEN 701")), `${theme}: only this course's announcements`);
      await page.locator(".guc-subject").getByRole("tab", { name: "Classes" }).click();
      check(await page.locator(".guc-classes li").count() === 2, `${theme}: the course's classes from the schedule`);
      check(await page.locator(".guc-subject").getByRole("tab", { name: "Settings" }).count() === 0, `${theme}: the subject's CMS tab has no Settings (they are said in a chat: guc.settings)`);

      // Settings → Connectors → GUC lists linked subjects with their settings.
      await page.evaluate(() => { location.hash = "/app/guc"; });
      await page.keyboard.press("Control+,");
      await page.getByRole("button", { name: /Connectors/ }).first().click();
      await page.locator(".st-row", { hasText: "GUC" }).getByRole("button", { name: "Manage" }).click();
      await page.locator(".guc-manage", { hasText: "GUC is connected" }).waitFor({ timeout: 6000 });
      check(await page.locator(".guc-manage li", { hasText: "2 linked to subjects" }).count() === 1, `${theme}: Settings → GUC says how many subjects are linked`);
      await shot("settings-dialog", "dialog[open]");
      await page.keyboard.press("Escape"); await page.keyboard.press("Escape");

      // A new semester: a course that is clearly one of the subjects is linked quietly; the rest wait in the CMS tab.
      const before = await page.evaluate(async () => (await (await import("/src/store.ts")).loadState()).chats.filter((c) => c.kind === "main").flatMap((c) => c.messages).length);
      check(!(await engine.links()).some((l) => l.subjectId === "computer-graphics"), `${theme}: Computer Graphics has no course this term`);
      pages[urls.home] = fixture("cms-home").replace("Season : 64, Title: Winter 2026", "Season : 65, Title: Spring 2027")
        .replace("(|CSEN702|) Microprocessors (1202)", "(|CSEN802|) Software Engineering (1302)")
        .replace("(|DMET901|) Computer Vision (1203)", "(|DMET902|) Computer Graphics (1303)");
      await engine.sync();
      await page.evaluate(() => { window.toasts = []; new MutationObserver(() => { const t = document.querySelector(".toast-text")?.textContent; if (t && window.toasts.at(-1) !== t) window.toasts.push(t); }).observe(document.body, { childList: true, subtree: true, characterData: true }); });
      await page.evaluate(() => window.fireGuc({ phase: "done", done: 1, total: 1, label: "Up to date" }));
      const told = () => page.evaluate(() => window.toasts);
      check(await until(async () => (await told()).includes("Linked CSEN 701, DMET 902 on CMS to the subjects you already have.")), `${theme}: a toast says what was linked (${(await told()).join(" | ")})`);
      check((await engine.links()).some((l) => l.subjectId === "embedded" && l.courseKey === "1201:65"), `${theme}: a subject whose course runs again moves to this term's`);
      check((await engine.links()).some((l) => l.subjectId === "computer-graphics" && l.courseKey === "1303:65"), `${theme}: the new term's course joins the subject that is clearly its own`);
      check(!(await engine.links()).some((l) => l.courseKey === "1302:65"), `${theme}: a course no subject has is left alone`);
      check(await until(async () => (await engine.newCourses()).length === 0), `${theme}: the new courses are looked at once`);
      await page.locator(".sidebar .nav-item:has(.nav-mark)").click();
      await page.locator(".chat-view.main-thread").waitFor();
      await saved(page);
      const after = await page.evaluate(async () => (await (await import("/src/store.ts")).loadState()).chats.filter((c) => c.kind === "main").flatMap((c) => c.messages).length);
      check(after === before && await page.locator(".guc-card").count() === 0, `${theme}: nothing is posted in the main thread`);
      await shot("new-semester");
      check(!errors.length, `${theme}: no page errors` + (errors.length ? ": " + errors.join("; ") : ""));
    } catch (e) { check(false, `${theme}: ${e.message.split("\n")[0]}`); await shot("failure").catch(() => {}); }
    finally { await fx.close(); await engine.close(); }
  }
} finally { await browser.close(); }
console.log(failed ? "GUC setup check failed." : "GUC setup verified; screenshots in " + out);
process.exit(failed ? 1 : 0);
