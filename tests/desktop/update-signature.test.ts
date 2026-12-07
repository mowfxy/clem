import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UPDATE_KEYS, fileSha512, publicKeyOf, signUpdate, updateProblem, updateSignatureProblem } from "../../desktop/update-signature.ts";

const pem = () => generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }) as string;

test("a pinned key is a well-formed Ed25519 public key", () => {
  assert.ok(UPDATE_KEYS.length > 0);
  for (const key of UPDATE_KEYS) assert.equal(Buffer.from(key, "base64").length, 44);
});

test("an update installs only with a valid Clem signature for exactly its version and bytes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "clem-upd-"));
  try {
    const key = pem(), other = pem(), keys = [publicKeyOf(key)];
    const file = join(dir, "Clem-Setup-1.2.3.exe");
    await writeFile(file, "installer bytes");
    const sha512 = await fileSha512(file);
    const signature = signUpdate(key, "1.2.3", sha512);
    const none = Promise.resolve(null);

    assert.equal(await updateProblem(file, { version: "1.2.3", clemSignature: signature }, none, undefined, keys), null);
    assert.match(String(await updateProblem(file, { version: "1.2.3" }, none, undefined, keys)), /no Clem signature/);
    assert.match(String(await updateProblem(file, { version: "1.2.4", clemSignature: signature }, none, undefined, keys)), /not signed by Clem/);
    assert.match(String(await updateProblem(file, { version: "1.2.3", clemSignature: signUpdate(other, "1.2.3", sha512) }, none, undefined, keys)), /not signed by Clem/);
    assert.match(String(await updateProblem(file, { version: "1.2.3", clemSignature: "AAAA" }, none, undefined, keys)), /unreadable/);
    assert.match(String(await updateProblem(file, undefined, none, undefined, keys)), /no valid version/);
    await writeFile(file, "tampered bytes");
    assert.match(String(await updateProblem(file, { version: "1.2.3", clemSignature: signature }, none, undefined, keys)), /not signed by Clem/);
    // No pinned keys at all refuses everything rather than accepting.
    assert.match(String(updateSignatureProblem({ version: "1.2.3", sha512, signature }, [])), /not signed by Clem/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("a code-signed Clem also requires the update to be code-signed by the same publisher", async () => {
  const dir = await mkdtemp(join(tmpdir(), "clem-upd-"));
  try {
    const key = pem(), keys = [publicKeyOf(key)], file = join(dir, "u.exe");
    await writeFile(file, "x");
    const info = { version: "2.0.0", clemSignature: signUpdate(key, "2.0.0", await fileSha512(file)) };
    const running = Promise.resolve("CN=Clem, O=M4 Labs");
    assert.equal(await updateProblem(file, info, running, async () => "CN=Clem, O=M4 Labs", keys), null);
    assert.match(String(await updateProblem(file, info, running, async () => null, keys)), /not code-signed/);
    assert.match(String(await updateProblem(file, info, running, async () => "CN=Someone Else", keys)), /not code-signed/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("sign-update.mjs signs latest.yml with a pinned key and refuses a key that is not pinned", async () => {
  const dir = await mkdtemp(join(tmpdir(), "clem-rel-"));
  try {
    await writeFile(join(dir, "Clem-Setup-9.9.9.exe"), "the installer");
    const sha512 = await fileSha512(join(dir, "Clem-Setup-9.9.9.exe"));
    await writeFile(join(dir, "latest.yml"), `version: 9.9.9\nfiles:\n  - url: Clem-Setup-9.9.9.exe\n    sha512: ${sha512}\n    size: 13\npath: Clem-Setup-9.9.9.exe\nsha512: ${sha512}\nreleaseDate: '2026-12-07T00:00:00.000Z'\n`);
    const keyFile = join(dir, "key.pem");
    await writeFile(keyFile, pem());
    const run = (...args: string[]) => execFileSync(process.execPath, ["--experimental-strip-types", "scripts/sign-update.mjs", ...args], { env: { ...process.env, CLEM_RELEASE_DIR: dir, CLEM_UPDATE_KEY: keyFile }, stdio: "pipe" });
    assert.throws(() => run(), /not one of the keys pinned/);
    assert.doesNotMatch(await readFile(join(dir, "latest.yml"), "utf8"), /clemSignature/);
    assert.throws(() => run("--verify"), /no Clem signature/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("electron-updater still checks downloads through the verifySignature method app-update.ts replaces", async () => {
  const source = await readFile("node_modules/electron-updater/out/NsisUpdater.js", "utf8");
  assert.match(source, /await this\.verifySignature\(destinationFile\)/);
  assert.match(source, /ERR_UPDATER_INVALID_SIGNATURE/);
  assert.match(await readFile("node_modules/electron-updater/out/AppUpdater.js", "utf8"), /this\.updateInfoAndProvider = result/);
});
