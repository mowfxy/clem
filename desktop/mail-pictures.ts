// The pictures a message in the Mail tab keeps on other sites, fetched when the person presses "Show pictures" and handed
// to the window as data: URLs (its own page may load nothing from the web). https on public hosts only, no cookies, every
// redirect checked the same way, and only real pictures.
import { isIP } from "node:net";

const EACH = 6_000_000;
const publicHost = (h: string) => h.includes(".") && !isIP(h.replace(/^\[|\]$/g, "")) && !/\.(local|localhost|internal|home|lan|test)\.?$/i.test(h);

async function picture(address: string, fetcher: typeof fetch): Promise<string | null> {
  let url = new URL(address);
  for (let hop = 0; hop < 4; hop++) {
    if (url.protocol !== "https:" || !publicHost(url.hostname) || url.username || url.password) return null;
    const r = await fetcher(url, { redirect: "manual", credentials: "omit", signal: AbortSignal.timeout(15_000) });
    const to = r.status >= 300 && r.status < 400 ? r.headers.get("location") : null;
    if (to) { url = new URL(to, url); continue; }
    const type = /^image\/(png|jpe?g|gif|webp|bmp)/i.exec(r.headers.get("content-type") || "")?.[0];
    if (!r.ok || !type || Number(r.headers.get("content-length") || 0) > EACH) return null;
    const bytes = Buffer.from(await r.arrayBuffer());
    return bytes.length > EACH ? null : `data:${type};base64,${bytes.toString("base64")}`;
  }
  return null;
}

/** Address → picture; one that can't be had is left out. */
export async function mailPictures(urls: string[], fetcher: typeof fetch = fetch): Promise<Record<string, string>> {
  const got = await Promise.all([...new Set(urls)].map(async (u) => [u, await picture(u, fetcher).catch(() => null)] as const));
  return Object.fromEntries(got.filter((x): x is [string, string] => !!x[1]));
}
