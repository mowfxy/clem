import test from "node:test";
import assert from "node:assert/strict";
import { keepFresh, SYNC_MS } from "../src/admin/fresh.ts";

test("the staff portal refreshes while it is on screen, asks nothing while hidden, and catches up when shown", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"] });
  const page = Object.assign(new EventTarget(), { visibilityState: "visible" }), win = new EventTarget();
  let asked = 0;
  const stop = keepFresh(() => { asked++; }, page as unknown as Document, win as unknown as Window);
  t.mock.timers.tick(SYNC_MS * 2);
  assert.equal(asked, 2);
  page.visibilityState = "hidden"; page.dispatchEvent(new Event("visibilitychange"));
  t.mock.timers.tick(SYNC_MS * 120);
  assert.equal(asked, 2, "an hour in a hidden tab");
  page.visibilityState = "visible"; page.dispatchEvent(new Event("visibilitychange")); win.dispatchEvent(new Event("focus"));
  assert.equal(asked, 3, "shown again: once, at once");
  stop();
  t.mock.timers.tick(SYNC_MS * 4); win.dispatchEvent(new Event("online"));
  assert.equal(asked, 3);
});
