// Google Drive details, behind a scripted Drive: a double click on a folder in the picker opens it once; files dropped
// from the PC are read from the drag's files, whatever text comes with them, and a folder is refused in words; a file
// changed in Drive replaces the copy here and keeps what was here as a version to go back to.
import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saved, openFixture, workspace } from "./local-power-fixture.mjs";

const FOLDER = "application/vnd.google-apps.folder", then = new Date(Date.now() - 5 * 864e5).toISOString(), now = new Date().toISOString();
workspace.spaces[0].drive = { folderId: "drive-folder-0001", folderName: "Biology (Drive)", saveBack: true };
workspace.files[0] = { ...workspace.files[0], driveId: "drive-txt-000001", driveModified: then };
const driveScript = ({ FOLDER, now }) => {
  const items = [{ id: "drive-txt-000001", name: "Biology 101 syllabus.txt", mimeType: "text/plain", size: 20, modified: now }];
  const inside = { access: [{ id: "drive-f1", name: "Semester 3", mimeType: FOLDER }], "drive-f1": [{ id: "drive-f2", name: "Physics", mimeType: FOLDER }], "drive-f2": [] };
  window.driveCalls = [];
  let real;
  Object.defineProperty(window, "clemDesktop", { configurable: true, get: () => real, set: (bridge) => {
    const invoke = bridge.invoke;
    real = { ...bridge, invoke: async (r) => {
      if (!String(r.action).startsWith("drive")) return invoke(r);
      window.driveCalls.push({ ...r, data: r.data ? new TextDecoder().decode(r.data) : undefined });
      if (r.action === "driveStatus") return { connected: true, checked: true };
      if (r.action === "driveList") { await new Promise((ok) => setTimeout(ok, 400)); return { connected: true, files: inside[r.folder] || [] }; } // as long as Drive takes: the second click lands on the old list
      if (r.action === "driveFolder") return { items: items.map((i) => ({ ...i })), hits: [], checked: Date.now() };
      if (r.action === "driveUpload") { const id = "drive-new-" + window.driveCalls.length; items.push({ id, name: r.name, mimeType: r.type, size: 1, modified: now }); return { id, name: r.name, modifiedTime: now }; }
      return {};
    } };
  } });
};
const browser = await chromium.launch();
const dir = await mkdtemp(join(tmpdir(), "clem-drive-drop-"));
const { page, context, errors, close } = await openFixture(browser, { port: 5245, initScripts: [{ content: `(${driveScript})(${JSON.stringify({ FOLDER, now })})` }] });
try {
  await page.route("**/api/drive/live/**", (r) => r.fulfill({ body: "Changed in Drive: the midterm is on 27 October.", contentType: "text/plain" }));

  // BUG-304: opening the subject's files lists the folder, which brings the newer file in.
  await page.evaluate(() => { location.hash = "/app/space/bio"; });
  await page.getByRole("tab", { name: /^Files/ }).click();
  const drive = page.locator(".gd-space");
  await drive.waitFor();
  const kept = () => page.evaluate(async () => {
    const store = await import("/src/store.ts"), f = (await store.loadState()).files.find((x) => x.id === "syllabus"), text = async (id) => (await store.getBlob(id))?.text();
    return { now: await text("syllabus"), modified: f.driveModified, versions: await Promise.all((f.versions || []).map(async (v) => [v.summary, await text(v.blob)])) };
  });
  let file;
  for (let i = 0; i < 20 && !file?.versions.length; i++) { await saved(page); file = await kept(); }
  assert.equal(file.now, "Changed in Drive: the midterm is on 27 October.");
  assert.equal(file.modified, now);
  assert.equal(file.versions.length, 1, "one version: " + JSON.stringify(file.versions));
  assert.equal(file.versions[0][0], "Changed in Google Drive");
  assert.match(file.versions[0][1], /Midterm on 20 October/, "with what was here before");

  // BUG-292
  await page.getByRole("button", { name: "Google Drive folder options" }).click();
  await page.getByRole("menuitem", { name: "Link another folder" }).click();
  const picker = page.locator(".gd-picker"), trail = () => picker.locator(".gd-trail .gd-crumb").allInnerTexts();
  await picker.locator(".gd-row", { hasText: "Semester 3" }).locator(".gd-open").dblclick();
  await picker.locator(".gd-row", { hasText: "Physics" }).waitFor();
  assert.deepEqual(await trail(), ["Shared with Clem", "Semester 3"]);
  await picker.locator(".gd-row", { hasText: "Physics" }).locator(".gd-open").dblclick();
  await picker.locator(".gd-empty").waitFor();
  assert.deepEqual(await trail(), ["Shared with Clem", "Semester 3", "Physics"]);
  await page.keyboard.press("Escape");
  await picker.waitFor({ state: "detached" });

  // BUG-297: a drop from Windows, as the system makes it: text entries first, then a folder and two files.
  await mkdir(join(dir, "Old notes")); await writeFile(join(dir, "Old notes", "inside.txt"), "not this one");
  await writeFile(join(dir, "Genetics.txt"), "Genetics: dominant and recessive."); await writeFile(join(dir, "Ecology.txt"), "Ecology: food webs.");
  const cdp = await context.newCDPSession(page), head = await drive.locator(".gd-space-head").boundingBox();
  const at = { x: head.x + 200, y: head.y + head.height / 2 };
  const data = { items: [{ mimeType: "text/plain", data: "three things" }, { mimeType: "text/uri-list", data: "https://example.com/" }], files: [join(dir, "Genetics.txt"), join(dir, "Old notes"), join(dir, "Ecology.txt")], dragOperationsMask: 1 };
  for (const type of ["dragEnter", "dragOver", "drop"]) await cdp.send("Input.dispatchDragEvent", { type, ...at, data });
  await page.waitForFunction(() => window.driveCalls.filter((c) => c.action === "driveUpload").length >= 2, null, { timeout: 8000 });
  await page.waitForTimeout(600);
  const sent = await page.evaluate(() => window.driveCalls.filter((c) => c.action === "driveUpload").map((c) => [c.name, c.data]));
  assert.deepEqual(sent.sort(), [["Ecology.txt", "Ecology: food webs."], ["Genetics.txt", "Genetics: dominant and recessive."]]);
  const refused = drive.getByText("Folders are not copied to Drive yet");
  assert.equal(await refused.count(), 1, "a folder dropped together with files is said to be left out");
  // The files saved beside it have the folder read again a moment later, which must not take the message away.
  await page.waitForTimeout(2000);
  assert.equal(await refused.count(), 1, "the message is still there after the folder is read again");
  // The next drop with nothing left out clears it.
  for (const type of ["dragEnter", "dragOver", "drop"]) await cdp.send("Input.dispatchDragEvent", { type, ...at, data: { ...data, files: [join(dir, "Ecology.txt")] } });
  await refused.waitFor({ state: "detached", timeout: 2000 });
  await page.waitForFunction(() => window.driveCalls.filter((c) => c.action === "driveUpload").length === 3, null, { timeout: 8000 });
  for (const type of ["dragEnter", "dragOver", "drop"]) await cdp.send("Input.dispatchDragEvent", { type, ...at, data: { ...data, files: [join(dir, "Old notes")] } });
  await refused.waitFor({ timeout: 2000 });
  assert.equal(await page.evaluate(() => window.driveCalls.filter((c) => c.action === "driveUpload").length), 3, "nothing of the folder is sent");

  assert.deepEqual(errors, []);
  console.log("PASS a changed Drive file keeps a version, a mixed drop sends only its files, a double click opens a folder once");
} finally { await close(); await browser.close(); await rm(dir, { recursive: true, force: true }); }
