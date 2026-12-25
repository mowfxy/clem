import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerHooks } from "node:module";
import type { DocumentWork } from "../desktop/document-maker.ts";
import { inflight } from "../desktop/inflight.ts";
import { uncheckedExamples } from "../desktop/markdown-source.ts";

// The app is bundled, so its files name each other without ".ts" and get their window from Electron: neither is needed here.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "electron") return { url: "data:text/javascript,export const BrowserWindow=class{},app={},nativeImage={},session={},dialog={},shell={},ipcMain={},clipboard={}", shortCircuit: true };
    if (!specifier.startsWith(".")) return next(specifier, context);
    try { return next(specifier, context); } catch (error) { if (/\.\w+$/.test(specifier)) throw error; return next(specifier + ".ts", context); }
  },
});
const { documentMaker } = await import("../desktop/document-maker.ts");

const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(" ");

/** One answer's document maker over a folder and a store in memory, counting what is really built. */
async function maker(over: Partial<DocumentWork> = {}) {
  const root = await mkdtemp(join(tmpdir(), "clem-maker-")), store = new Map<string, Buffer>(), built: any[] = [];
  const made = documentMaker({
    request: { id: "r", scope: "subject:s", messages: [{ role: "user", content: "Make me a study guide" }] }, user: { id: "u" },
    blobs: { readFile: async (_o, id) => store.get(id), writeFile: async (_o, id, bytes) => { store.set(id, Buffer.from(bytes)); } },
    work: { root }, library: [], pdfs: [], documents: new Map(), madeNow: new Map(), before: new Map(), delivery: new Map(), figuresSeen: new Set(),
    fileWork: inflight(), savePictures: async () => [], cropIo: {} as any, editHelpers: {} as any, renderPages: async () => [], window: { isDestroyed: () => false },
    makeFile: async (action, spec) => { built.push(spec); return { bytes: new TextEncoder().encode("file"), name: "guide." + action, type: "application/pdf" }; },
    ...over,
  });
  return { ...made, root, built, make: (spec: any) => made.makeOrRevise(spec, () => false) as Promise<any> };
}
const parts = (n: number, figures = 0) => Array.from({ length: n }, (_, i) => ({ heading: `Topic ${i + 1}`, text: words(80), ...(i < figures ? { figure: { asset: "c" + i } } : {}) }));

test("a draft with unchecked worked examples is refused, every line named, before anything is built", async () => {
  const { make, built, root, unfinished } = await maker();
  const example = (n: number) => ["## Topic " + n, words(80), "> [!EXAMPLE] Current", `> $I = V/R = ${n * 4}/4 = ${n}$ A`, ""];
  const text = ["# Guide", "", ...example(1), ...example(2), ...example(3)].join("\n");
  await writeFile(join(root, "guide.md"), text);
  const lines = uncheckedExamples(text);
  assert.equal(lines.length, 3);
  await assert.rejects(make({ action: "pdf", markdown: "guide.md" }), (e: Error) => e.message.includes("3 worked examples") && e.message.includes(`(lines ${lines.join(", ")})`));
  assert.equal(built.length, 0, "nothing was built");
  assert.equal(unfinished(), undefined);
  // The same draft with a check after each one is built, once.
  const check = ["```check", '{"checks":[{"label":"I","expr":"4/4","claimed":1}]}', "```", ""];
  await writeFile(join(root, "guide.md"), ["# Guide", "", ...[1, 2, 3].flatMap((n) => [...example(n).slice(0, -1), ...check])].join("\n"));
  assert.equal((await make({ action: "pdf", markdown: "guide.md" })).created, true);
  assert.equal(built.length, 1);
});

test("a document from the person's files with none of their figures is held until it has them, or its maker says there are none", async () => {
  const sources = { library: [{}] };
  const { make, unfinished } = await maker(sources);
  const first = await make({ action: "pdf", title: "Guide", sections: parts(12) });
  assert.match(first.figures, /no figures for 12 sections/);
  assert.match(unfinished()!, /is not finished: it is made from the person's files but has no figures/);
  // Too few still waits; one for every six sections is enough.
  await make({ action: "pdf", revise: first.file.id, title: "Guide", sections: parts(12, 1) });
  assert.match(unfinished()!, /only 1 figure /);
  await make({ action: "pdf", revise: first.file.id, title: "Guide", sections: parts(12, 2) });
  assert.equal(unfinished(), undefined);

  // "The sources have none" is believed, and not asked again on the next revision.
  const waived = await maker(sources);
  const plain = await waived.make({ action: "pdf", title: "Guide", sections: parts(12), noFigures: "The lecture is text only" });
  assert.equal(plain.figures, undefined);
  await waived.make({ action: "pdf", revise: plain.file.id, title: "Guide", sections: parts(12) });
  assert.equal(waived.unfinished(), undefined);

  // Without sources there is nothing to carry over, and a letter needs no pictures.
  const free = await maker(); await free.make({ action: "pdf", title: "Guide", sections: parts(12) });
  assert.equal(free.unfinished(), undefined);
  const letter = await maker(sources); await letter.make({ action: "pdf", kind: "letter", title: "Letter", sections: parts(2) });
  assert.equal(letter.unfinished(), undefined);
});
