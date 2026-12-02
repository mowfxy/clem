import { test } from "node:test";
import assert from "node:assert/strict";
import { parseStudy, studyRequest } from "../core/study.ts";
import {
  archiveLimits,
  onlyArchived,
  packSubject,
  unpackSubject,
  type SubjectArchive,
} from "../core/subject-archive.ts";
import { zipSync, strToU8 } from "fflate";
test("study requests and quiz indices are validated", () => {
  assert.equal(studyRequest("/quiz calculus"), "quiz");
  assert.equal(studyRequest("/flashcards chapter 4"), "flashcards");
  // Asked in words, a study set is the chat AI's call (clem.studySet), never a rule's.
  assert.equal(studyRequest("make flashcards from this"), null);
  assert.equal(studyRequest("Create flashcards to prepare for my quiz on Friday"), null);
  assert.equal(studyRequest("I took a quiz yesterday"), null);
  assert.throws(() =>
    parseStudy(
      '{"title":"Quiz","items":[{"question":"Q","answer":"A","choices":["A","B"],"correct":4}]}',
      "quiz",
    ),
  );
});
test("subject archive includes source bytes and rejects missing files and unsafe entries", async () => {
  const manifest: SubjectArchive = {
    format: "clem-subject",
    version: 1,
    space: {
      id: "subject",
      kind: "subject",
      name: "Calculus",
      description: "",
      memory: "Use examples",
      sources: ["file"],
    },
    files: [
      {
        id: "file",
        name: "notes.txt",
        size: 5,
        type: "text/plain",
        created: 1,
        spaceId: "subject",
      },
    ],
    chats: [],
    studySets: [],
    edits: {},
  };
  const packed = await packSubject(manifest, { file: strToU8("hello") });
  const restored = await unpackSubject(packed);
  assert.equal(restored.manifest.space.memory, "Use examples");
  assert.deepEqual(restored.files.file, strToU8("hello"));
  await assert.rejects(packSubject(manifest, {}));
  await assert.rejects(
    unpackSubject(
      zipSync({
        "../escape": strToU8("bad"),
        "subject.json": strToU8(JSON.stringify(manifest)),
      }),
    ),
  );  // Export refuses what import would reject, with the same limits.
  const saved = { ...archiveLimits };
  try {
    archiveLimits.file = 4;
    await assert.rejects(packSubject(manifest, { file: strToU8("hello") }), /larger than/);
    Object.assign(archiveLimits, saved, { total: 100 });
    await assert.rejects(packSubject(manifest, { file: strToU8("hello") }), /more than/);
    await assert.rejects(unpackSubject(packed), /damaged|unsupported|too large/);
  } finally {
    Object.assign(archiveLimits, saved);
  }
});

test("a subject with Google Drive links not brought in yet still exports: the ZIP names only its own files", async () => {
  // The owner's Data Structures subject (2026-12-03): four "drive:<id>" sources failed the whole export.
  const space = { id: "subject", kind: "subject" as const, name: "DSA", description: "", memory: "", sources: ["file", "drive:1955rmE5FQv3787gECfsxiTuc-cwO6AC3", "gone"] };
  const chats = [{ id: "c", title: "t", spaceId: "subject", updated: 1, messages: [{ id: "m", role: "user" as const, content: "hi", attachments: ["file", "drive:abc"] }, { id: "n", role: "assistant" as const, content: "ok" }] }];
  const kept = onlyArchived(space, chats, (id) => id === "file");
  assert.deepEqual(kept.space.sources, ["file"]);
  assert.deepEqual(kept.chats[0].messages[0].attachments, ["file"]);
  assert.equal("attachments" in kept.chats[0].messages[1], false, "a message without attachments stays without");
  const files = [{ id: "file", name: "notes.txt", size: 5, type: "text/plain", created: 1, spaceId: "subject" }];
  const packed = await packSubject({ format: "clem-subject", version: 1, space: kept.space, files, chats: kept.chats, studySets: [], edits: {} }, { file: strToU8("hello") });
  assert.deepEqual((await unpackSubject(packed)).manifest.space.sources, ["file"]);
});
