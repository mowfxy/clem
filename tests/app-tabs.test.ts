// The tabs in the top bar (src/tabs/tabs.ts): each keeps its own place, nothing is open twice, and five is the most.
import test from "node:test";
import assert from "node:assert/strict";
import { MAX_TABS, PLAIN_VIEW, activeTab, addTab, boxKey, closeTab, firstTabs, holdsBox, isFull, openElsewhere, settle, showTab, stepTab, withoutDeleted, type Place, type Tabs, type View } from "../src/tabs/tabs.ts";

const chat = (id: string, spaceId: string | null = null): Place => ({ route: "/app", chatId: id, spaceId });
const page = (route: string): Place => ({ route, chatId: null, spaceId: null });
const go = (tabs: Tabs, place: Place, view: Partial<View> = {}) => settle(tabs, place, { ...PLAIN_VIEW, ...view });
const places = (tabs: Tabs) => tabs.list.map((t) => t.chatId ?? t.route);

test("Clem starts with one tab, on Home", () => {
  const tabs = firstTabs();
  assert.equal(tabs.list.length, 1);
  assert.deepEqual([activeTab(tabs).route, activeTab(tabs).chatId], ["/app", null]);
});

test("the tab on screen follows where the person goes; the others stay put", () => {
  let tabs = go(firstTabs(), page("/app/guc"));
  tabs = go(addTab(tabs), chat("a"));
  assert.deepEqual(places(tabs), ["/app/guc", "a"]);
  tabs = go(tabs, chat("b"));
  assert.deepEqual(places(tabs), ["/app/guc", "b"]);
  // Nothing changed: the same object, so nothing draws again.
  assert.equal(go(tabs, chat("b")), tabs);
});

test("a chat already open in a tab is gone to, never opened twice", () => {
  let tabs = go(firstTabs(), chat("a"));
  tabs = go(addTab(tabs), chat("b"));
  const before = tabs.active;
  tabs = go(tabs, chat("a"));
  assert.notEqual(tabs.active, before);
  assert.deepEqual(places(tabs), ["a", "b"], "the tab left behind keeps its chat");
});

test("GUC is one page whichever part is open, and Home can be open more than once", () => {
  let tabs = go(firstTabs(), page("/app/guc/mail"));
  tabs = addTab(tabs);
  assert.equal(openElsewhere(tabs, page("/app/guc"))?.route, "/app/guc/mail");
  assert.equal(openElsewhere(addTab(tabs), page("/app")), undefined);
  // A link to another part of it takes that tab there.
  tabs = go(tabs, page("/app/guc/grades"));
  assert.deepEqual(places(tabs), ["/app/guc/grades", "/app"]);
  assert.equal(tabs.active, tabs.list[0].id);
});

test("five is the most", () => {
  let tabs = firstTabs();
  for (let i = 0; i < 8; i++) tabs = addTab(tabs);
  assert.equal(tabs.list.length, MAX_TABS);
  assert.equal(MAX_TABS, 5);
  assert.ok(isFull(tabs));
  assert.equal(addTab(tabs), tabs);
  assert.equal(new Set(tabs.list.map((t) => t.id)).size, 5);
});

test("closing shows the neighbour, and closing the last one leaves Home", () => {
  let tabs = go(firstTabs(), chat("a"));
  tabs = go(addTab(tabs), chat("b"));
  tabs = go(addTab(tabs), chat("c"));
  tabs = showTab(tabs, tabs.list[1].id);
  tabs = closeTab(tabs, tabs.active);
  assert.equal(activeTab(tabs).chatId, "c");
  tabs = closeTab(tabs, tabs.active);
  assert.equal(activeTab(tabs).chatId, "a");
  const last = tabs.active;
  tabs = closeTab(tabs, last);
  assert.equal(tabs.list.length, 1);
  assert.deepEqual([activeTab(tabs).route, activeTab(tabs).chatId], ["/app", null]);
  assert.notEqual(tabs.active, last, "a fresh tab, not the old one's unsent words");
});

test("closing a tab that is not on screen leaves the screen alone", () => {
  let tabs = go(firstTabs(), chat("a"));
  tabs = go(addTab(tabs), chat("b"));
  const on = tabs.active;
  tabs = closeTab(tabs, tabs.list[0].id);
  assert.equal(tabs.active, on);
  assert.deepEqual(places(tabs), ["b"]);
});

test("a deleted chat or subject closes its tab; the tab on screen is moved by the workspace", () => {
  let tabs = go(firstTabs(), chat("a"));
  tabs = go(addTab(tabs), page("/app/space/bio"));
  tabs = go(addTab(tabs), { route: "/app/files", chatId: "a", spaceId: "bio" });
  tabs = go(addTab(tabs), chat("b"));
  const all = () => true, not = (gone: string) => (id: string) => id !== gone;
  assert.equal(withoutDeleted(tabs, all, all), tabs);
  assert.deepEqual(places(withoutDeleted(tabs, not("a"), all)), ["/app/space/bio", "/app/files", "b"], "Files stays, and forgets the chat under it");
  assert.equal(withoutDeleted(tabs, all, not("bio")).list.length, 3);
  assert.equal(withoutDeleted(tabs, not("b"), all).list.length, 4);
});

test("settings open over the page and never become a tab's place", () => {
  const tabs = go(firstTabs(), chat("a"));
  for (const route of ["/app/settings", "/app/account", "/app/connectors/guc", "/app/skills", "/"]) assert.equal(go(tabs, page(route)), tabs);
});

test("a tab keeps its section, search and temporary chat", () => {
  let tabs = go(firstTabs(), page("/app/space/bio"), { spaceTab: "plan" });
  tabs = go(addTab(tabs), page("/app"), { temporary: true });
  assert.equal(tabs.list[0].spaceTab, "plan");
  assert.equal(activeTab(tabs).temporary, true);
});

test("two new chats have a message box each; a started chat keeps one wherever it opens", () => {
  const tabs = addTab(firstTabs());
  assert.notEqual(boxKey(tabs.list[0]), boxKey(tabs.list[1]));
  const started = go(tabs, chat("a"));
  assert.ok(holdsBox(started, "a"));
  assert.ok(!holdsBox(closeTab(started, started.active), "a"));
});

test("stepping goes round", () => {
  const tabs = addTab(addTab(firstTabs()));
  assert.equal(stepTab(tabs, 1), tabs.list[0].id);
  assert.equal(stepTab(tabs, -1), tabs.list[1].id);
});

test("the tabs ask no AI and send nothing: no request, no model, no prompt", async () => {
  const { readFile } = await import("node:fs/promises");
  for (const file of ["src/tabs/tabs.ts", "src/tabs/TabStrip.tsx", "src/tabs/TabPages.tsx"]) {
    const code = (await readFile(file, "utf8")).replace(/\/\/.*|\/\*[\s\S]*?\*\//g, "");
    assert.doesNotMatch(code, /\bfetch\(|\.invoke\(|desktopChat|streamChat|bridge/, file);
  }
});
