import { Activity, Fragment, useRef, type ReactNode } from "react";

/**
 * The page of each tab. A page left for another tab stays as it was (what was typed, open and loaded), hidden and with
 * its effects stopped, so nothing in it runs or asks for anything until its tab is shown again. Conversations share one
 * place instead: the workspace holds their messages, drafts and scroll by chat, and a running answer is never in a page.
 */
export function TabPages({ ids, active, chat, children }: { ids: string[]; active: string; /** The tab on screen shows a conversation or Home. */ chat: boolean; children: ReactNode }) {
  const pages = useRef(new Map<string, ReactNode>()).current;
  if (chat) pages.delete(active); else pages.set(active, children);
  for (const id of pages.keys()) if (!ids.includes(id)) pages.delete(id);
  return <>
    {chat && <Fragment key="chat">{children}</Fragment>}
    {[...pages].map(([id, page]) => <Activity key={id} mode={id === active ? "visible" : "hidden"}>{page}</Activity>)}
  </>;
}
