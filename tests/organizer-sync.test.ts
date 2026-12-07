import test from "node:test";
import assert from "node:assert/strict";
import { Engine } from "../desktop/engine/index.ts";
import { exportState, mergeReminder, mergeState } from "../desktop/engine/organizer-sync.ts";
import { host } from "./guc-fake.ts";

const open = async (clock: { t: number }) => {
  const h = host();
  h.workspace = async () => ({ spaces: [], plans: [], chats: [{ id: "main", kind: "main", messages: [] }], files: [], studySets: [], automations: [] });
  const e = await Engine.open("owner-1", h, { memory: true, jobs: false, clock: () => clock.t });
  h.speaker = e.organizer;
  return { e, h };
};

test("organizer state: the laptop that takes over rings the VPS's reminders, and nothing is said twice", async () => {
  const clock = { t: Date.parse("2026-12-07T10:00:00Z") };
  const vps = await open(clock), pc = await open(clock);
  try {
    // Set on Telegram while the VPS ran Clem: one for 11:00, one cancelled, one that already rang at 10:00.
    const due = await vps.e.organizer.remind({ text: "Call the lab", at: Date.parse("2026-12-07T11:00:00Z") });
    const gone = await vps.e.organizer.remind({ text: "Old thing", at: Date.parse("2026-12-07T12:00:00Z") });
    await vps.e.organizer.cancelReminder(gone.id);
    const rang = await vps.e.organizer.remind({ text: "Submit sheet", at: Date.parse("2026-12-07T09:59:00Z") });
    assert.equal(await vps.e.organizer.ring(), 1, "rang on the VPS");
    const vpsSaid = vps.h.briefs.length;
    // Connected: the two exchange their state (the PC set one of its own earlier, while it ran alone).
    const mine = await pc.e.organizer.remind({ text: "Buy charger", at: Date.parse("2026-12-07T11:30:00Z") });
    const theirs = await exportState(vps.e.db, "owner-1", clock.t), ours = await exportState(pc.e.db, "owner-1", clock.t);
    assert.ok(await mergeState(pc.e.db, "owner-1", theirs) > 0);
    await mergeState(vps.e.db, "owner-1", ours);
    assert.equal(await mergeState(pc.e.db, "owner-1", theirs), 0, "merging again changes nothing");
    assert.deepEqual((await pc.e.organizer.reminders()).map((r) => r.text), ["Call the lab", "Buy charger"]);
    assert.deepEqual((await vps.e.organizer.reminders()).map((r) => r.text), ["Call the lab", "Buy charger"]);
    // The VPS is out of reach; the PC runs Clem. What rang there doesn't ring again; what is due rings once, here.
    assert.equal(await pc.e.organizer.ring(), 0, "Submit sheet rang on the VPS already");
    clock.t = Date.parse("2026-12-07T11:01:00Z");
    assert.equal(await pc.e.organizer.ring(), 1);
    assert.equal(pc.h.briefs.filter((b) => /Call the lab/.test(b)).length, 1);
    assert.equal(pc.h.briefs.some((b) => /Old thing|Submit sheet/.test(b)), false);
    // Back in reach: the VPS learns it rang, and doesn't ring it too.
    await mergeState(vps.e.db, "owner-1", await exportState(pc.e.db, "owner-1", clock.t));
    assert.equal(await vps.e.organizer.ring(), 0);
    assert.equal(vps.h.briefs.length, vpsSaid);
    void due; void rang; void mine;
  } finally { await vps.e.close(); await pc.e.close(); }
});

test("organizer state: two copies of a reminder merge the same either way", () => {
  const base = { id: "r1", text: "x", space_id: null, repeat: "daily", source: "person", created_at: "2026-12-01T00:00:00.000Z" };
  const a = { ...base, at: "2026-12-07T08:00:00.000Z", fired_at: null, cancelled: false };
  const moved = { ...base, at: "2026-12-08T08:00:00.000Z", fired_at: null, cancelled: false };
  const firedHere = { ...a, fired_at: "2026-12-07T08:00:01.000Z" };
  assert.deepEqual(mergeReminder(a, moved), moved, "a repeating one that moved on keeps its next time");
  assert.deepEqual(mergeReminder(moved, a), moved);
  assert.equal(mergeReminder(a, firedHere).fired_at, firedHere.fired_at, "rung on either side counts");
  assert.equal(mergeReminder({ ...a, cancelled: true }, moved).cancelled, true, "cancelled stays cancelled");
});
