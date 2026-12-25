/** How often a page on screen refreshes itself. */
export const SYNC_MS=30_000;
/** Calls `sync` every SYNC_MS while the tab is on screen, and at once when it is shown, focused or back online after a
 *  pause. A hidden tab asks nothing: nobody sees the answer, each one reads the whole portal page from the database, and
 *  it catches up the moment it is shown. Returns what stops it. */
export function keepFresh(sync:()=>void,page:Document=document,win:Window=window){
  let last=Date.now();
  const run=()=>{last=Date.now();sync();};
  const timer=setInterval(()=>{if(page.visibilityState==='visible')run();},SYNC_MS);
  const wake=()=>{if(page.visibilityState==='visible'&&Date.now()-last>3000)run();};
  page.addEventListener('visibilitychange',wake);win.addEventListener('focus',wake);win.addEventListener('online',wake);
  return()=>{clearInterval(timer);page.removeEventListener('visibilitychange',wake);win.removeEventListener('focus',wake);win.removeEventListener('online',wake);};
}
