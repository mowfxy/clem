// The worker's text copies of the person's files (desktop/engine/vps/mirror.ts): read together and kept in memory.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorkspaceMirror } from "../desktop/engine/vps/mirror.ts";

test("file texts are read in one go, kept between turns, and replaced when the desktop sends new ones", async () => {
  const dir = await mkdtemp(join(tmpdir(), "clem-mirror-"));
  try {
    const m = new WorkspaceMirror({ db: {} as never, owner: "u1", dir });
    await m.putTexts({ a: "alpha", b: "beta" });
    const got = await m.texts(["a", "b", "c", "../x"]);
    assert.deepEqual([...got], [["a", "alpha"], ["b", "beta"], ["c", null], ["../x", null]]);
    // Kept: a change on disk behind its back isn't read again...
    await writeFile(join(dir, "text", "a.txt"), "changed");
    assert.equal(await m.text("a"), "alpha");
    // ...but what the desktop sends replaces it.
    await m.putTexts({ a: "new", b: null });
    assert.equal(await m.text("a"), "new");
    assert.equal(await m.text("b"), null);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
