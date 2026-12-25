// A protected file (memory, sign-ins) is replaced whole, also while something has the old copy open for a moment.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

registerHooks({ resolve: (name, context, next) => name === "electron" ? { url: "data:text/javascript," + encodeURIComponent('export const safeStorage = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s), decryptString: (b) => b.toString() };'), shortCircuit: true, format: "module" } : next(name, context) });
const { Vault } = await import("../../desktop/vault.ts");

test("writes and reads at the same time all succeed, and the last value stands", async () => {
  const dir = await mkdtemp(join(tmpdir(), "clem-vault-")), vault = new Vault(dir);
  try {
    await vault.write("memory-a", { n: 0, text: "x".repeat(300_000) });
    const reads: Promise<unknown>[] = [];
    for (let n = 1; n <= 40; n++) { reads.push(vault.read("memory-a", null), vault.read("memory-a", null)); await vault.write("memory-a", { n, text: "x".repeat(300_000) }); }
    for (const r of await Promise.all(reads) as { n: number }[]) assert.equal(typeof r.n, "number", "never half a file");
    assert.equal((await vault.read("memory-a", null) as any).n, 40);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("a copy held open by another program for a moment does not lose the write", { skip: process.platform !== "win32" }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "clem-vault-")), vault = new Vault(dir);
  try {
    await vault.write("memory-a", { n: 1 });
    const holder = spawn("powershell", ["-NoProfile", "-Command", `$f=[IO.File]::Open('${join(dir, "memory-a.bin")}','Open','Read','Read'); 'held'; Start-Sleep -Milliseconds 400; $f.Close()`]);
    await new Promise((done) => holder.stdout.once("data", done));
    await vault.write("memory-a", { n: 2 });
    assert.deepEqual(await vault.read("memory-a", null), { n: 2 });
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
});
