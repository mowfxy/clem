// Checks the variable plan against the real App with scripted replies: /variable-plan in a subject's chat keeps its
// instructions while the person answers, the plan is saved with its settings, the Plan tab says what it goes by, and
// "I'm skipping quiz 1" takes the quiz and its review out.
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
import { openFixture, saved } from "./local-power-fixture.mjs";
import { openSpaceChat } from "./fixture-chat.mjs";

const out = process.argv[2] || "test-results/variable-plan";
await mkdir(out, { recursive: true });
const pad = (n) => String(n).padStart(2, "0");
const D = (offset) => { const d = new Date(); d.setDate(d.getDate() + offset); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const fence = (json) => "```plan\n" + JSON.stringify(json) + "\n```";
const replies = ["How long a day, on which days, and every lecture or only before quizzes?",
  "Your week has three study days.\n\n" + fence({ action: "create", title: "Biology, all semester", goal: "Ready for every quiz without cramming.", variable: { minutes: 60, days: ["sat", "mon", "wed"], total: 120, aim: "every lecture" }, tasks: [
    { id: "q1", title: "Quiz 1", due: D(5), time: "10:00", kind: "milestone" }, { id: "a", title: "Lecture 3: membranes, notes and 5 questions", due: D(0), minutes: 60, group: "Week 1" },
    { id: "b", title: "Review lectures 1 to 3", due: D(4), minutes: 45, for: "q1", group: "Week 1" }, { id: "c", title: "Lecture 4: respiration", due: D(6), minutes: 60, group: "Week 2" }] }),
  "Done, quiz 1 and its review are out of the plan.\n\n" + fence({ action: "update", space: "bio", summary: "Skipping quiz 1", changes: [{ op: "skip", id: "q1" }] })];

const browser = await chromium.launch();
const fixture = await openFixture(browser, { port: 5254, replies });
const { page, errors } = fixture;
let failed = false;
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) failed = true; };
const plan = () => page.evaluate(async () => (await (await fetch("/api/local/state", { headers: { "X-Clem-Owner": "fixture-owner" } })).json())?.plans?.find((p) => p.spaceId === "bio"));
const send = async (text) => { await page.getByLabel("Your message").fill(text); await page.getByLabel("Your message").press("Enter"); };
try {
  await openSpaceChat(page, "Biology 101");
  await page.getByLabel("Your message").fill("/var");
  await page.getByText("/variable-plan", { exact: true }).first().waitFor({ timeout: 5000 });
  await page.screenshot({ path: `${out}/menu.png` });
  await send("/variable-plan for this subject");
  await page.getByText("How long a day").waitFor({ timeout: 15000 });
  await send("An hour, Saturday Monday Wednesday, every lecture. Two hours a day in all.");
  await page.locator(".pl-proposal.draft footer .pl-btn.solid").waitFor({ timeout: 15000 });
  check(await page.getByText(/New variable plan/).count() === 1, "the card says it is a variable plan");
  const kept = await page.evaluate(() => window.requests.filter((r) => r.action === "chat").slice(-1)[0].messages.map((m) => m.content).join("\n"));
  check(/VARIABLE PLANS:/.test(kept) && /WORK ALREADY PLANNED/.test(kept), "its instructions and everyone's days come with the person's answer too");
  await page.locator(".pl-proposal.draft").getByRole("button", { name: "Save plan" }).click();
  await saved(page);
  const p = await plan();
  check(p?.variable?.minutes === 60 && p.variable.total === 120 && p.variable.since > 0, "saved with what the person said");
  // Not the word "quiz": the fixture answers anything that brings the study playbook with its worksheet.
  await send("I'm skipping that first one");
  await page.locator(".pl-proposal.update.applied").waitFor({ timeout: 15000 });
  await saved(page);
  const after = await plan();
  check(after.tasks.map((t) => t.id).join() === "a,c" && after.variable.skipped[0] === "Quiz 1", "skipping the quiz takes its review with it");
  await page.locator(".pl-proposal.update").screenshot({ path: `${out}/skip-card.png` });
  await page.locator(".pl-proposal.update").getByRole("button", { name: "Open" }).click();
  const line = page.locator(".pl-variable");
  await line.waitFor({ timeout: 5000 });
  check(/Variable plan1 h on Mon|Variable plan1 h on Sat/.test(await line.textContent()) && /skipping Quiz 1/.test(await line.textContent()), `the Plan tab says what it goes by (${await line.textContent()})`);
  check(await page.locator(".pl-task small", { hasText: "~1 h" }).count() === 2, "tasks say how long they take");
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${out}/plan-tab.png` });
  await page.getByRole("button", { name: "Delete plan" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete plan" }).click();
  await page.getByRole("button", { name: /Let Clem plan the whole course/ }).waitFor({ timeout: 5000 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${out}/empty.png` });
  check(errors.length === 0, "no page errors " + errors.join("; "));
} catch (e) { failed = true; console.log("FAIL " + e.message); await page.screenshot({ path: `${out}/failed.png` }); }
finally { await fixture.close?.(); await browser.close(); }
process.exit(failed ? 1 : 0);
