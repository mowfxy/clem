/** JSON from an address, whole within `ms`: a server that never answers counts as one that can't be reached, so the page
 *  goes on to its saved copy or its "try again" instead of loading for ever. */
export async function loadJson(url: string, init: RequestInit = {}, ms = 10_000) {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
