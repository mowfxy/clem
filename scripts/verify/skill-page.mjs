// Settings → Skills → one skill: its page (when to use it, steps, files), the zip it downloads as, the import of that zip,
// and the "when to use" line an older skill gets by itself. The AI's line is scripted.
import { chromium } from "playwright";
import { mkdir, readFile } from "node:fs/promises";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { openFixture } from "./local-power-fixture.mjs";
import { openMainThread } from "./fixture-chat.mjs";

const out = process.argv[2] || "test-results/skill-page";
await mkdir(out, { recursive: true });
const steps = [
  "Gather all matching materials for the requested chapter from the workspace, linked Google Drive files, and CMS materials (via guc.materials and guc.read when linked): lecture slides, problem sheets, extra sheets, official solutions, formula sheets, and past quizzes, midterms, and finals.",
  "When exam info or a formula sheet is available, open with a short context box stating whether the topic is on the upcoming exam, which formulas are missing from the provided sheet, and any inaccessible sources.",
  "Organize the explanation into sequential topic sections matching the full scope of the lecture and sheets, covering every concept, sub-topic, and problem type without skipping or summarizing away required material.",
  "In each section, lay out core concepts, LaTeX formulas, units, and key sign or assumption rules, and include textbook diagrams as ```kinetra figure blocks placed directly where each concept is discussed.",
  "End with a short self-check."];
const when = "Use when asked to explain or teach a lecture, chapter or topic, or when slides are sent to be understood, for an exam or not. Not for a quick definition.";
const old = { id: "lecture", name: "Lecture Explainer", description: "Explains any lecture, chapter, or topic in full by always checking matching problem sheets, extra sheets, past quizzes, midterms, and finals.", category: "Workflow", icon: "gift", steps, builtin: false };
const browser = await chromium.launch();
const { page, errors, close } = await openFixture(browser, { port: 5262, extraState: { skills: [old] }, initScripts: [`window.skillWhen={"Lecture Explainer":${JSON.stringify(when)}}`], unfold: false });
page.setDefaultTimeout(10_000);
let failed = false;
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) failed = true; };
const importFile = (name, bytes) => page.locator('.st-skills-actions input[type=file]').setInputFiles({ name, mimeType: "application/octet-stream", buffer: Buffer.from(bytes) });
try {
  await page.evaluate(() => { location.hash = "/app/skills"; });
  await page.locator(".st-skill", { hasText: "Lecture Explainer" }).click();
  await page.locator(".st-when", { hasText: when }).waitFor({ timeout: 15_000 });
  check(true, "an older skill gets its when-to-use line by itself");
  check(await page.evaluate(() => window.requests.filter((r) => r.action === "skillWhen").length) === 1, "and the AI is asked once");
  await page.waitForTimeout(2500);
  const synced = await page.evaluate(() => window.requests.filter((r) => r.action === "essentialSync").at(-1).skills[0]);
  check(!("when" in synced) && synced.description.endsWith("When to use: " + when), "it syncs inside the description, which every version accepts");
  check(await page.locator("dialog[open]").count() === 1, "the skill opens inside Settings, not in a second window");
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; }); await page.waitForTimeout(700);
  await page.screenshot({ path: out + "/dark.png" });
  const step = page.locator("button.st-step").first(), tall = async () => (await step.boundingBox()).height, was = await tall();
  await step.click(); check(await tall() > was, "a long step opens on a click"); await step.click();
  await page.locator(".st-main").evaluate((e) => e.scrollTo(0, 9999)); await page.screenshot({ path: out + "/dark-end.png" });
  await page.getByRole("tab", { name: /Files/ }).click();
  await page.locator(".st-main").evaluate((e) => e.scrollTo(0, 0)); await page.screenshot({ path: out + "/files.png" });
  const [saved] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download zip" }).click()]);
  const zip = await readFile(await saved.path()), inside = unzipSync(zip);
  check(saved.suggestedFilename() === "lecture-explainer.zip" && Object.keys(inside).join() === "lecture-explainer/SKILL.md", "Download zip gives lecture-explainer.zip with its SKILL.md");
  check(strFromU8(Object.values(inside)[0]).includes(when), "whose description carries it for other apps");
  // The menu's Escape closes the menu; the page's goes back; the list's closes Settings.
  await page.getByRole("button", { name: "Skill options" }).click(); await page.waitForTimeout(250); await page.screenshot({ path: out + "/menu.png" });
  check(await page.locator(".st-skill-head").evaluate((e) => e.offsetHeight) < 70, "the open menu floats over the page");
  await page.keyboard.press("Escape"); await page.waitForTimeout(200);
  check(!(await page.locator(".sp-menu-list").count()) && await page.locator(".st-skill-page").count() === 1, "Escape closes the menu and stays on the skill");
  await page.locator(".st-skill-tile").click(); await page.getByRole("button", { name: "slides icon" }).click();
  await page.getByRole("button", { name: "Your skills" }).click();
  await importFile("lecture-explainer.zip", zip);
  await page.locator(".st-skill-title h1", { hasText: "Lecture Explainer 2" }).waitFor();
  check((await page.locator(".st-when").textContent()).includes(when) && await page.locator(".st-steps li").count() === 5, "the zip imports back with that line and steps, under a free name");
  await page.keyboard.press("Escape"); await page.locator(".st-skill").first().waitFor();
  check(await page.locator(".st-skill").count() === 2, "Escape goes back to the list, which has both");
  await importFile("other.zip", zipSync({ "x/SKILL.md": strToU8("---\nname: study-pdf\ndescription: Makes PDFs\n---\n## One\na\n## Two\nb"), "x/run.py": strToU8("1") }));
  await page.locator(".st-skill-title h1", { hasText: "Study pdf" }).waitFor();
  const toast = page.locator(".st-import-note"); await toast.waitFor(); check(/1 other file was left out/.test(await toast.textContent()), "a skill from elsewhere imports and says what was left out");
  await page.waitForTimeout(700); await page.screenshot({ path: out + "/imported.png" });
  await page.getByRole("button", { name: "Your skills" }).click();
  await importFile("bad.zip", zipSync({ "a.txt": strToU8("x") }));
  await page.getByText("There is no SKILL.md in this zip.").waitFor(); check(true, "a zip without a skill says so");
  await page.locator(".st-skill", { hasText: "Lecture Explainer 2" }).click();
  await page.getByRole("button", { name: "Skill options" }).click(); await page.getByRole("menuitem", { name: /Delete skill/ }).click();
  await page.waitForTimeout(300); await page.screenshot({ path: out + "/delete.png" });
  await page.locator(".app-confirm-ok").click(); await page.locator(".st-skill").first().waitFor();
  check(!(await page.locator(".st-skill", { hasText: "Lecture Explainer 2" }).count()), "deleting asks once and goes back to the list");
  await page.locator(".st-skill", { hasText: "Lecture Explainer" }).click();
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; }); await page.waitForTimeout(400); await page.screenshot({ path: out + "/light.png" });
  await page.setViewportSize({ width: 760, height: 800 }); await page.waitForTimeout(300); await page.screenshot({ path: out + "/narrow.png" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator(".st-close").click(); await openMainThread(page);
  await page.getByLabel("Your message").fill("explain lecture 3"); await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.requests.some((r) => r.action === "chat"));
  const sent = await page.evaluate(() => JSON.stringify(window.requests.filter((r) => r.action === "chat").at(-1).messages));
  check(sent.includes("Lecture Explainer\\nWhen to use: " + when), "a chat tells the AI when to use the skill");
  check(!errors.length, "no page errors " + errors.join("; "));
} catch (e) { check(false, e.message); await page.screenshot({ path: out + "/failed.png" }); }
finally { await close(); await browser.close(); }
process.exit(failed ? 1 : 0);
