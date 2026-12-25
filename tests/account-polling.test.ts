import assert from "node:assert/strict";
import { test } from "node:test";
import { nextAccountRead, ANSWERING_MS, RESTING_MS, WATCHED_MS } from "../src/account-polling.ts";

const now = Date.UTC(2026, 9, 5, 9, 0), rest = { watched: false, answering: false };
const account = (usedPercent: number, inMinutes: number, connected = true) => ({ accounts: [{ id: "a", connected, usage: { rateLimits: { primary: { usedPercent, windowDurationMins: 300, resetsAt: now / 1000 + inMinutes * 60 } } } }] });

test("accounts nobody looks at are read rarely enough for Codex to rest (it closes after half an hour unused)", () => {
  assert.equal(nextAccountRead(undefined, rest, now), RESTING_MS);
  assert.ok(RESTING_MS > 2 * 30 * 60_000);
});
test("on screen, or while an answer uses them up, they are read often", () => {
  assert.equal(nextAccountRead(undefined, { watched: true, answering: true }, now), WATCHED_MS);
  assert.equal(nextAccountRead(undefined, { watched: false, answering: true }, now), ANSWERING_MS);
});
test("a used window is read just after it comes back, so its notice is on time", () => {
  assert.equal(nextAccountRead(account(80, 42), rest, now), 42 * 60_000 + 5000);
});
test("a window not used, already back, or of a signed-out account wakes nothing", () => {
  assert.equal(nextAccountRead(account(0, 42), rest, now), RESTING_MS);
  assert.equal(nextAccountRead(account(80, -1), rest, now), RESTING_MS);
  assert.equal(nextAccountRead(account(80, 42, false), rest, now), RESTING_MS);
});
