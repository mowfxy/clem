import test from "node:test";
import assert from "node:assert/strict";
import { estimate, fingerprint, LIMITS, UsageBlocked, UsageGuard, weigh, type UsageLimits, type UsageSource } from "../core/usage-guard.ts";

const clock = () => { let t = 1_000_000; return { now: () => t, add: (ms: number) => { t += ms; } }; };
const only = (l: Partial<UsageLimits>): Record<UsageSource, UsageLimits> => {
  const base = { perMinute: 1000, perHour: 10_000, tokensPerHour: 1e12, maxRepeats: 1000, ...l };
  return { telegram: base, briefing: base, sweep: base, reader: base, side: base, naming: base, condense: base, job: base };
};
const blocked = (fn: () => unknown, why: string) => assert.throws(fn, (e: unknown) => e instanceof UsageBlocked && e.why === why);

test("a runaway loop of the same request stops after the allowed repeats, and runs again once the window passes", () => {
  const c = clock(), g = new UsageGuard(only({ maxRepeats: 2 }), c.now);
  const key = fingerprint("system", "same prompt");
  g.begin("sweep", key); g.begin("sweep", key);
  blocked(() => g.begin("sweep", key), "repeat");
  // A different request is not a repeat.
  g.begin("sweep", fingerprint("system", "another prompt"));
  c.add(10 * 60_000 + 1);
  g.begin("sweep", key);
});

test("calls per minute and per hour are capped, per source", () => {
  const c = clock(), g = new UsageGuard(only({ perMinute: 3, perHour: 5 }), c.now);
  for (let i = 0; i < 3; i++) g.begin("side");
  blocked(() => g.begin("side"), "rate");
  // Another source has its own count.
  g.begin("telegram");
  c.add(61_000);
  g.begin("side"); g.begin("side");
  blocked(() => g.begin("side"), "rate");
  c.add(3600_000);
  g.begin("side");
});

test("the hour's token budget stops a source until the oldest spending ages out", async () => {
  const c = clock(), g = new UsageGuard(only({ tokensPerHour: 10_000 }), c.now);
  g.begin("briefing"); g.spend("briefing", 6_000);
  c.add(10 * 60_000);
  g.begin("briefing"); g.spend("briefing", 6_000);
  try { g.begin("briefing"); assert.fail("should be blocked"); }
  catch (e) {
    assert.ok(e instanceof UsageBlocked && e.why === "tokens");
    // Free when the first 6k leaves the hour.
    assert.equal(e.retryAt, 1_000_000 + 3600_000);
  }
  c.add(50 * 60_000 + 1);
  g.begin("briefing");
});

test("run counts the call before and its tokens after, estimated from the text when the provider gives none", async () => {
  const g = new UsageGuard(only({}), () => 5);
  const out = await g.run("condense", "x".repeat(4000), async () => "y".repeat(400));
  assert.equal(out, "y".repeat(400));
  assert.deepEqual(g.snapshot(), { condense: { calls: 1, tokens: 1100 } });
  await g.run("side", "ignored", async () => ({ n: 1 }), { count: () => 42 });
  assert.equal(g.snapshot().side?.tokens, 42);
});

test("calls started together share the hour's budget: the ones still running count, and stop counting when they end or fail", async () => {
  const c = clock(), g = new UsageGuard({ ...only({ tokensPerHour: 250 }), telegram: LIMITS.telegram }, c.now), input = "x".repeat(400); // 100 tokens each
  const open: ((failed?: boolean) => void)[] = [];
  const start = () => g.run("side", input, () => new Promise<string>((done, fail) => open.push((failed) => (failed ? fail(Error("offline")) : done("")))));
  const first = start(), second = start(), third = start();
  await assert.rejects(start(), (e: unknown) => e instanceof UsageBlocked && e.why === "tokens" && e.retryAt === c.now() + 60_000);
  // The person's own messages have no budget to share.
  for (let i = 0; i < 20; i++) g.begin("telegram", undefined, 1e9);
  open[0](true); await assert.rejects(first, /offline/);
  const fourth = start();
  open.slice(1).forEach((end) => end());
  await Promise.all([second, third, fourth]);
  assert.equal(g.snapshot().side!.tokens, 300);
});

test("a refused call never runs", async () => {
  const g = new UsageGuard(only({ perMinute: 1 }), () => 0);
  let ran = 0;
  await g.run("job", "a", async () => { ran++; return ""; });
  await assert.rejects(g.run("job", "b", async () => { ran++; return ""; }), UsageBlocked);
  assert.equal(ran, 1);
});

test("weights: cache reads count a tenth; estimates are about four characters a token", () => {
  assert.equal(weigh({ input: 100, cacheRead: 10_000, cacheWrite: 50, output: 20 }), 1170);
  assert.equal(estimate("abcd", "efgh1"), 3);
  assert.notEqual(fingerprint("a", "b"), fingerprint("ab", ""));
});

test("the default limits leave room for real use: a busy Telegram evening and a day of sweeps pass", () => {
  const c = clock(), g = new UsageGuard(LIMITS, c.now);
  // 40 Telegram messages of 4 steps each over two hours, ~6k tokens a step.
  for (let m = 0; m < 40; m++) { for (let s = 0; s < 4; s++) { g.begin("telegram", fingerprint("tg", String(m), String(s))); g.spend("telegram", 6_000); } c.add(3 * 60_000); }
  // Four sweeps a day, plus event sweeps every 20 minutes for an hour.
  for (let i = 0; i < 4; i++) { g.begin("sweep", fingerprint("sweep", String(i))); g.spend("sweep", 8_000); c.add(20 * 60_000); }
});

test("the VPS worker's model: a loop is held back before it reaches the AI, and each source is told apart by its rules", async () => {
  const { guardedComplete, sourceOf } = await import("../desktop/engine/vps/headless.ts");
  const { telegramGuide, ownGuide } = await import("../core/telegram/thread.ts");
  const { ORGANIZER_GUIDE } = await import("../core/proactivity/sweep.ts");
  assert.equal(sourceOf(telegramGuide()), "telegram");
  assert.equal(sourceOf(ownGuide()), "briefing");
  assert.equal(sourceOf(ORGANIZER_GUIDE), "sweep");
  assert.equal(sourceOf("Complete this user-scheduled task. Do not claim…"), "job");
  let calls = 0;
  const guard = new UsageGuard(LIMITS, () => 0);
  const complete = guardedComplete(async () => { calls++; return "{}"; }, guard);
  await complete({ system: ORGANIZER_GUIDE, user: "Sweep: the morning plan" });
  await complete({ system: ORGANIZER_GUIDE, user: "Sweep: the morning plan" });
  await assert.rejects(complete({ system: ORGANIZER_GUIDE, user: "Sweep: the morning plan" }), UsageBlocked);
  assert.equal(calls, 2);
  // The rules are counted once per conversation: a kept conversation's follow-up costs only what it adds.
  const before = guard.snapshot().sweep!.tokens;
  assert.ok(before >= 2 * Math.ceil(ORGANIZER_GUIDE.length / 4));
});

test("the person's Telegram messages are never capped by rate or budget: a burst of ten tool-heavy messages in a minute goes through", () => {
  const c = clock(), g = new UsageGuard(LIMITS, c.now);
  for (let m = 0; m < 10; m++) for (let s = 0; s < 6; s++) { g.begin("telegram", fingerprint("tg", String(m), String(s))); g.spend("telegram", 40_000); c.add(900); }
  // A whole evening of heavy use: still nothing refused.
  for (let i = 0; i < 2000; i++) { g.begin("telegram", fingerprint("evening", String(i))); g.spend("telegram", 20_000); c.add(3000); }
  // The same step sent again and again is still a loop.
  const key = fingerprint("tg", "stuck");
  for (let i = 0; i < 3; i++) g.begin("telegram", key);
  blocked(() => g.begin("telegram", key), "repeat");
});

test("naming a folder of dropped files at once is not refused", () => {
  const g = new UsageGuard(LIMITS, () => 0);
  for (let i = 0; i < 60; i++) g.begin("naming", fingerprint("name", String(i)));
});

test("ai-bench's Telegram burst through the VPS wrapper: 10 messages, 7 model calls each 0.8 s apart, all answered", async () => {
  const { guardedComplete } = await import("../desktop/engine/vps/headless.ts");
  const { telegramGuide } = await import("../core/telegram/thread.ts");
  const c = clock(), complete = guardedComplete(async () => { c.add(800); return "ok"; }, new UsageGuard(LIMITS, c.now));
  let calls = 0;
  for (let m = 0; m < 10; m++) { c.add(1000); for (let s = 0; s < 7; s++) { await complete({ system: telegramGuide(), user: `message ${m} step ${s}` }); calls++; } }
  assert.equal(calls, 70);
});
