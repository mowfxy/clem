import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLAUDE_BUILDS, GROK_FILES, GROK_SCRIPT, clis, download, newerOrSame, unverifiedGrokFiles } from "../../desktop/cli-install.ts";

test("every CLI install is pinned to a version and SHA-256 checksums, never a moving 'latest'", () => {
  for (const cli of Object.values(clis)) assert.match(cli.version, /^\d+\.\d+\.\d+$/);
  for (const build of Object.values(CLAUDE_BUILDS)) {
    assert.match(build.sha256, /^[0-9a-f]{64}$/);
    assert.ok(build.url.startsWith(`https://downloads.claude.ai/claude-code-releases/${clis.claude.version}/`));
  }
  assert.match(GROK_SCRIPT.sha256, /^[0-9a-f]{64}$/);
  assert.ok(GROK_SCRIPT.url.startsWith("https://x.ai/"));
  for (const hashes of Object.values(GROK_FILES)) for (const hash of hashes) assert.match(hash, /^[0-9a-f]{64}$/);
});

test("the downloader reports the SHA-256 of exactly what it saved", async () => {
  const dir = await mkdtemp(join(tmpdir(), "clem-cli-"));
  try {
    const fake = (async () => new Response("hello")) as unknown as typeof fetch;
    assert.equal(await download("https://example.test/x", join(dir, "x"), fake), "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824");
    const missing = (async () => new Response("no", { status: 404 })) as unknown as typeof fetch;
    await assert.rejects(download("https://example.test/y", join(dir, "y"), missing), /404/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("Grok files that don't match the pinned build are reported; a missing grok.exe counts, missing helpers don't", async () => {
  const dir = await mkdtemp(join(tmpdir(), "clem-grok-"));
  try {
    assert.deepEqual(await unverifiedGrokFiles(dir), ["grok.exe"]);
    await writeFile(join(dir, "grok.exe"), "not grok");
    await writeFile(join(dir, "grove.exe"), "not grove");
    assert.deepEqual(await unverifiedGrokFiles(dir), ["grok.exe", "grove.exe"]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("version comparison never moves Grok backwards", () => {
  assert.equal(newerOrSame("1.0.105", "1.0.104"), true);
  assert.equal(newerOrSame("1.0.104", "1.0.104"), true);
  assert.equal(newerOrSame("1.0.99", "1.0.104"), false);
  assert.equal(newerOrSame(undefined, "1.0.104"), false);
});
