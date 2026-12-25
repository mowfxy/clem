// Reading files in a real browser, module by module, with made-up files: an encrypted PDF that opens without a password
// is still seen (as pictures of its pages, or whole), one that needs a password is named as not read and never stops the message, and
// a file that was changed, restored or removed is read again, never from the text kept of its older version.
import { chromium } from "@playwright/test";
import { createServer } from "vite";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

const md5 = (...parts) => { const h = createHash("md5"); for (const p of parts) h.update(p); return h.digest(); };
function rc4(key, data) {
  const s = Array.from({ length: 256 }, (_, i) => i), out = Buffer.alloc(data.length);
  for (let i = 0, j = 0; i < 256; i++) { j = (j + s[i] + key[i % key.length]) & 255; [s[i], s[j]] = [s[j], s[i]]; }
  for (let n = 0, i = 0, j = 0; n < data.length; n++) { i = (i + 1) & 255; j = (j + s[i]) & 255; [s[i], s[j]] = [s[j], s[i]]; out[n] = data[n] ^ s[(s[i] + s[j]) & 255]; }
  return out;
}
/** A three-page PDF under the standard handler (40-bit, revision 2); page 2 is a drawing. `password`: needed to open it. */
function encryptedPdf(password = "") {
  const PAD = Buffer.from("28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A", "hex"), id = md5("clem verify"), perms = Buffer.from([0xfc, 0xff, 0xff, 0xff]);
  const padded = Buffer.concat([Buffer.from(password, "latin1"), PAD]).subarray(0, 32);
  const O = rc4(md5(Buffer.concat([Buffer.from("owner"), PAD]).subarray(0, 32)).subarray(0, 5), padded);
  const key = md5(padded, O, perms, id).subarray(0, 5), U = rc4(key, PAD);
  const drawing = Array.from({ length: 40 }, (_, i) => `${60 + i * 11} 200 m ${80 + i * 9} ${420 + (i % 5) * 30} l S`).join("\n");
  const page = (n) => `BT /F1 20 Tf 60 700 Td (Chapter ${n} of the sealed handbook on osmosis) Tj ET\n${n === 2 ? drawing : ""}`;
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [4 0 R 6 0 R 8 0 R] /Count 3 >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  for (let n = 1; n <= 3; n++) {
    const own = objects.length + 2, text = rc4(md5(key, Buffer.from([own & 255, own >> 8, 0, 0, 0])).subarray(0, 10), Buffer.from(page(n), "latin1"));
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${own} 0 R >>`, Buffer.concat([Buffer.from(`<< /Length ${text.length} >>\nstream\n`), text, Buffer.from("\nendstream")]));
  }
  objects.push(`<< /Filter /Standard /V 1 /R 2 /O <${O.toString("hex")}> /U <${U.toString("hex")}> /P -4 >>`);
  const parts = [Buffer.from("%PDF-1.4\n")], at = [];
  let length = parts[0].length;
  const put = (b) => { parts.push(b); length += b.length; };
  objects.forEach((o, i) => { at.push(length); put(Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), Buffer.from(o), Buffer.from("\nendobj\n")])); });
  const xref = length;
  put(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => String(n).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Encrypt ${objects.length} 0 R /ID [<${id.toString("hex")}> <${id.toString("hex")}>] >>\nstartxref\n${xref}\n%%EOF\n`));
  return Buffer.concat(parts);
}

const server = await createServer({ server: { host: "127.0.0.1", port: 5243, strictPort: true }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.route("**/fixture", (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html><title>files</title>" }));
  await page.goto("http://127.0.0.1:5243/fixture");
  const got = await page.evaluate(async ({ open, locked }) => {
    const store = await import("/src/store.ts"), images = await import("/src/desktop/page-images.ts"), sources = await import("/src/source-context.ts");
    const owner = "fixture-owner";
    store.setStorageNamespace(owner);
    const file = (id, name, size, type = "application/pdf") => ({ id, name, size, type, created: 1, spaceId: null });
    const files = [file("open", "Sealed handbook.pdf", open.length), file("locked", "Exam answers.pdf", locked.length)];
    await store.storeBlob("open", new Blob([new Uint8Array(open)], { type: "application/pdf" }));
    await store.storeBlob("locked", new Blob([new Uint8Array(locked)], { type: "application/pdf" }));
    const text = (f) => sources.cachedFileText(f, owner).catch(() => "");
    const view = async (provider, more) => { const v = await images.pdfView({ files, current: [], earlier: [], prompt: "Explain the drawing on page 2", provider, model: "fixture", text, ...more }); return { files: v.files.map((f) => [f.name, f.data.length]), pictures: v.pictures.map((p) => [p.name, p.data.length > 2000]), notes: v.notes }; };
    const out = {
      codex: await view("codex", { current: ["open"] }),
      claude: await view("claude", { current: ["open"] }),
      // Only its matching pages may go, and those can't be cut out of an encrypted file.
      saved: await view("claude", { related: [{ id: "open", where: "saved in this subject" }], prompt: "What does chapter 2 of the sealed handbook say on osmosis?" }),
      locked: await view("claude", { current: ["locked", "open"] }),
      read: await sources.localSourceContext(files, "osmosis", owner, undefined, { focus: ["open", "locked"] }),
    };
    // The same name, size and time: only the change itself says the kept text is old (an edit and its Undo in one second).
    const note = file("note", "Plan.txt", 9, "text/plain"), write = (s) => store.storeBlob("note", new Blob([s], { type: "text/plain" }));
    out.texts = [];
    for (const words of ["version 1", "version 2", "version 1"]) { await write(words); out.texts.push(await sources.cachedFileText(note, owner), await sources.cachedFileText(note, owner)); }
    await store.deleteBlob("note");
    out.removed = await sources.cachedFileText(note, owner).catch(() => "");
    return out;
  }, { open: [...encryptedPdf()], locked: [...encryptedPdf("secret-word")] });

  // BUG-260
  assert.ok(got.codex.pictures.some(([name, drawn]) => /Sealed handbook\.pdf — page 2 of 3/.test(name) && drawn), "the drawn page is sent as a picture: " + JSON.stringify(got.codex));
  assert.deepEqual(got.claude.files.map(([name]) => name), ["Sealed handbook.pdf"], "Claude gets it whole: " + JSON.stringify(got.claude));
  assert.equal(got.saved.files.length, 0, "never a cut-out that is still encrypted");
  assert.ok(got.saved.pictures.some(([name]) => /page \d of 3/.test(name)), "its matching pages as pictures: " + JSON.stringify(got.saved));
  assert.deepEqual(got.locked.files.map(([name]) => name), ["Sealed handbook.pdf"], "one that can't be opened does not stop the others");
  const read = JSON.stringify(got.read);
  assert.match(read, /Chapter 3 of the sealed handbook/);
  assert.match(read, /Could not read: Exam answers\.pdf/, "the one that needs a password is named as not read: " + read.slice(-300));
  // BUG-372
  assert.deepEqual(got.texts.map((t) => /version \d/.exec(t)?.[0]), ["version 1", "version 1", "version 2", "version 2", "version 1", "version 1"]);
  assert.doesNotMatch(got.removed, /version/, "a removed file is not read from what was kept of it");
  console.log("PASS encrypted PDFs are seen or say why not, and a changed, restored or removed file is read again");
} finally {
  await browser.close();
  await server.close();
}
