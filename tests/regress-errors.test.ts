// Small things the window says: an error's reason without Electron's wrapping, and the hour's greeting.
import test from "node:test";
import assert from "node:assert/strict";
import { privateParts } from "./private-parts.ts";

// Every page that shows a rejected request has a cleaner of its own; each must leave only the reason.
const cleaners: [file: string, name: string][] = [
  ["src/App.tsx", "cleanError"], ["src/MemoryConversation.tsx", "cleanError"], ["src/chat/KinetraFigure.tsx", "clean"], ["src/drive/drive.ts", "driveError"],
  ["src/files/FilePanel.tsx", "clean"], ["src/guc/draft.ts", "clean"], ["src/guc/EmailCard.tsx", "clean"], ["src/guc/Evaluations.tsx", "said"], ["src/guc/GucCards.tsx", "clean"],
  ["src/guc/GucHub.tsx", "clean"], ["src/guc/GucSettings.tsx", "message"], ["src/guc/Mailbox.tsx", "clean"], ["src/guc/setup.ts", "clean"], ["src/local/FlashcardImport.tsx", "clean"],
  ["src/local/FolderBrowser.tsx", "clean"], ["src/telegram/telegram.ts", "clean"], ["src/vps/VpsSettings.tsx", "message"],
];
for (const [file, name] of cleaners) test(`BUG-193: ${file} shows the reason of a rejected request, not Electron's prefix`, async () => {
  const clean = (await privateParts<Record<string, (e: unknown) => string>>(file, [name]))[name];
  assert.equal(clean(Error("Error invoking remote method 'clem:request': Error: Sign in first.")), "Sign in first.");
  assert.equal(clean(Error("Error invoking remote method 'clem:request': The file is open elsewhere.")), "The file is open elsewhere.");
  assert.equal(clean(Error("That name is taken.")), "That name is taken.", "a plain reason is left alone");
  assert.equal(clean(Error("It said: Error: 5")), "It said: Error: 5", "only the wrapping goes, never words of the reason");
});

test("BUG-368: the greeting goes by the hour, and 2 AM is not morning", async () => {
  const { greeting } = await privateParts<{ greeting: (hour: number) => string }>("src/App.tsx", ["greeting"]);
  assert.deepEqual([0, 2, 4].map(greeting), ["Late night", "Late night", "Late night"]);
  assert.deepEqual([5, 11, 12, 17, 18, 23].map(greeting), ["Morning", "Morning", "Afternoon", "Afternoon", "Evening", "Evening"]);
});
