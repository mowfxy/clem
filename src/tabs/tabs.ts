// The tabs in the top bar, as plain data (no React, no AI): up to five places open at once, one of them on screen.
// The workspace itself still shows one place at a time (src/App.tsx `route`, `chatId`, `spaceId`); a tab remembers
// where it was, and `settle` keeps the tab on screen in step with wherever the person goes.
export const MAX_TABS = 5;

/** A place in the workspace. `chatId` and `spaceId` count on the chat page ("/app"); on any other page they are what the
 *  chat page returns to. */
export type Place = { route: string; chatId: string | null; spaceId: string | null };
/** What else a tab's page shows: a temporary new chat, the subject's or project's section, the page's search words. */
export type View = { temporary: boolean; spaceTab: string; section: string; search: string };
export type Tab = Place & View & { id: string };
export type Tabs = { list: Tab[]; active: string; /** Numbers the next tab, so an id is never used twice. */ next: number };

export const HOME: Place = { route: "/app", chatId: null, spaceId: null };
export const PLAIN_VIEW: View = { temporary: false, spaceTab: "overview", section: "coordinator", search: "" };

export const firstTabs = (): Tabs => ({ list: [{ id: "t1", ...HOME, ...PLAIN_VIEW }], active: "t1", next: 2 });
export const activeTab = (tabs: Tabs): Tab => tabs.list.find((t) => t.id === tabs.active) ?? tabs.list[0];
export const isFull = (tabs: Tabs) => tabs.list.length >= MAX_TABS;

/** What makes two places the same one: the chat, or the page (GUC is one page, whichever part of it is open). Home and
 *  new chats have none, so several can be open. */
export function placeKey({ route, chatId }: Pick<Place, "route" | "chatId">): string | null {
  if (route === "/app") return chatId ? "chat:" + chatId : null;
  return "page:" + (/^\/app\/guc(\/|$)/.test(route) ? "/app/guc" : route);
}

/** The tab, other than the one on screen, that already has this place open. */
export function openElsewhere(tabs: Tabs, place: Pick<Place, "route" | "chatId">): Tab | undefined {
  const key = placeKey(place);
  if (!key || placeKey(activeTab(tabs)) === key) return undefined;
  return tabs.list.find((t) => t.id !== tabs.active && placeKey(t) === key);
}

/** Pages that only open a window over the workspace (settings and its connectors), and the pages outside it. */
const passing = (route: string) => !route.startsWith("/app") || /^\/app\/(settings|account|skills|connectors)(\/|$)/.test(route);

const sameTab = (a: Tab, b: Tab) => a.route === b.route && a.chatId === b.chatId && a.spaceId === b.spaceId && a.temporary === b.temporary && a.spaceTab === b.spaceTab && a.section === b.section && a.search === b.search;

/** The tabs once the workspace shows `here`: the tab on screen follows, unless another tab has that chat or page open.
 *  Then that tab comes to the front and the one left behind keeps its own place, so nothing is ever open twice.
 *  The same object comes back when nothing changed. */
export function settle(tabs: Tabs, here: Place, view: View): Tabs {
  if (passing(here.route)) return tabs;
  const at = openElsewhere(tabs, here)?.id ?? activeTab(tabs).id;
  const next = { id: at, ...here, ...view };
  const was = tabs.list.find((t) => t.id === at)!;
  if (at === tabs.active && sameTab(was, next)) return tabs;
  return { ...tabs, active: at, list: tabs.list.map((t) => (t.id === at ? next : t)) };
}

/** A new tab at the end, on screen. Nothing changes when five are open. */
export function addTab(tabs: Tabs, place: Place = HOME): Tabs {
  if (isFull(tabs)) return tabs;
  const id = "t" + tabs.next;
  return { list: [...tabs.list, { id, ...place, ...PLAIN_VIEW }], active: id, next: tabs.next + 1 };
}

export const showTab = (tabs: Tabs, id: string): Tabs => (id !== tabs.active && tabs.list.some((t) => t.id === id) ? { ...tabs, active: id } : tabs);

/** Without this tab. The one on its right takes its place on screen, or else the one on its left; after the last one,
 *  a fresh Home. */
export function closeTab(tabs: Tabs, id: string): Tabs {
  const at = tabs.list.findIndex((t) => t.id === id);
  if (at < 0) return tabs;
  const list = tabs.list.filter((t) => t.id !== id);
  if (!list.length) return addTab({ ...tabs, list });
  return { ...tabs, list, active: id === tabs.active ? (list[at] ?? list[at - 1]).id : tabs.active };
}

/** The tab `by` steps along, going round at the ends. */
export function stepTab(tabs: Tabs, by: 1 | -1): string {
  const at = tabs.list.findIndex((t) => t.id === tabs.active), n = tabs.list.length;
  return tabs.list[(at + by + n) % n].id;
}

/** Tabs whose chat, subject or project was deleted close. The tab on screen stays: the workspace moves it itself. */
export function withoutDeleted(tabs: Tabs, chat: (id: string) => boolean, space: (id: string) => boolean): Tabs {
  let changed = false;
  const list = tabs.list.flatMap((t) => {
    if (t.id === tabs.active) return [t];
    const chatGone = !!t.chatId && !chat(t.chatId), page = /^\/app\/space\/([\w-]+)$/.exec(t.route)?.[1];
    if ((t.route === "/app" && chatGone) || (page && !space(page))) { changed = true; return []; }
    const spaceGone = !!t.spaceId && !space(t.spaceId);
    if (!chatGone && !spaceGone) return [t];
    changed = true;
    return [{ ...t, chatId: chatGone ? null : t.chatId, spaceId: spaceGone ? null : t.spaceId }];
  });
  return changed ? { ...tabs, list } : tabs;
}

/** Whose message box a tab shows: its chat's, or its own while the chat has not started. */
export const boxKey = (tab: Pick<Tab, "id" | "chatId">) => tab.chatId || "new:" + tab.id;
/** A tab still has this message box, so what is on it must be kept. */
export const holdsBox = (tabs: Tabs, key: string) => tabs.list.some((t) => boxKey(t) === key);
