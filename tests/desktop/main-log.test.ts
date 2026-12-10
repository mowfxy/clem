import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectDiagnostics, flushMainLog, MAIN_LOG, MAIN_LOG_PREVIOUS, startMainLog } from "../../desktop/diagnostics.ts";

test("routine lines are written off the main thread, the log rotates by renaming, and a crash is on disk at once", async () => {
  const dir = await mkdtemp(join(tmpdir(), "clem-main-log-"));
  const write = process.stderr.write;
  process.stderr.write = (() => true) as any; // the warnings below are for the log, not the test output
  try {
    startMainLog(dir);
    console.warn("first line");
    // Queued, not written in the call: logging never waits on the disk.
    assert.ok(!existsSync(join(dir, MAIN_LOG)) || !readFileSync(join(dir, MAIN_LOG), "utf8").includes("first line"));
    await flushMainLog();
    assert.match(readFileSync(join(dir, MAIN_LOG), "utf8"), /warn first line/);

    // Past 1 MB the log is renamed to main.1.log and a new one starts.
    for (let i = 0; i < 300; i++) console.warn(`filler ${i} ` + "x".repeat(3990));
    await flushMainLog();
    assert.ok(existsSync(join(dir, MAIN_LOG_PREVIOUS)), "rotated");
    assert.match(readFileSync(join(dir, MAIN_LOG_PREVIOUS), "utf8"), /warn first line/);
    console.warn("after rotation");
    await flushMainLog();
    assert.ok(statSync(join(dir, MAIN_LOG)).size < 1_000_000);

    // A crash: what was queued and the error itself are written synchronously, before anything else can run.
    console.warn("just before the crash");
    (process.emit as (...a: unknown[]) => boolean)("uncaughtExceptionMonitor", Error("boom"), "uncaughtException");
    const now = readFileSync(join(dir, MAIN_LOG), "utf8");
    assert.match(now, /warn just before the crash[\s\S]*fatal uncaught: Error: boom/);

    // A report reads across the rotation, newest last.
    const report = await collectDiagnostics({ version: "test", electron: "test", logDir: dir });
    assert.ok(report.indexOf("filler 299") < report.indexOf("fatal uncaught"));
  } finally {
    process.stderr.write = write;
    await rm(dir, { recursive: true, force: true });
  }
});
