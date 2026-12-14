// GUC CMS videos play inside Clem. A video card's download link is an encrypted upload; its "Watch Video" button
// carries a Dacast content id (core/guc/parse.ts cmsVodId, read with Clem's own GUC login). Dacast's public playback
// API turns that id into an HLS stream (no GUC sign-in needed, seiffhany/guc-cms-downloader), and the window plays it
// with hls.js through /api/guc/stream (playlists rewritten to point there too), so the page's CSP stays closed to outside hosts: only hosts Dacast named for a
// stream (and the hosts its playlists list) are fetched, and only over https.

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
const PLAYBACK = "https://playback.dacast.com/content";
const ID = /^[\w-]{6,200}$/;

/** A Dacast content id's stream: its HLS playlist, or, when Dacast encrypts it with keys only its own player may ask for
 *  ("uspaes"), Dacast's embedded player for it. Clem never works around that protection. A short legacy id
 *  ("123_f_456") is first resolved to the full one ("<account>-vod-<video>"). */
export async function dacastStream(contentId: string, fetcher: Fetch = fetch): Promise<{ hls: string } | { embed: string }> {
  if (!ID.test(contentId)) throw Error("Not a video id.");
  const json = async (url: string) => {
    const r = await fetcher(url, { redirect: "follow", signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw Error("Dacast answered " + r.status);
    return r.json() as Promise<any>;
  };
  let id = contentId;
  if (id.includes("_") && id.length < 50) {
    const full = (await json(`${PLAYBACK}/info?contentId=${encodeURIComponent(id)}&provider=dacast`))?.contentInfo?.contentId;
    if (typeof full === "string" && ID.test(full)) id = full;
  }
  const hls = (await json(`${PLAYBACK}/access?contentId=${encodeURIComponent(id)}&provider=universe`))?.hls;
  if (typeof hls !== "string" || !/^https:\/\//i.test(hls)) throw Error("Dacast gave no stream.");
  if (/\/uspaes\//i.test(new URL(hls).pathname)) {
    const parts = /^([\w-]+?)-vod-([\w-]+)$/.exec(id);
    if (!parts) throw Error("Dacast's player can't be named for this video.");
    return { embed: `https://iframe.dacast.com/vod/${parts[1]}/${parts[2]}` };
  }
  return { hls };
}

/** Where the window fetches a stream part: through the desktop, never from the outside host itself. */
export const streamPath = (url: string) => "/api/guc/stream?u=" + encodeURIComponent(url);

/** A playlist with every link it holds (variants, segments, keys, maps) made absolute and sent through `streamPath`, and
 *  the https addresses it named. A player resolves relative links against the address it fetched, which is Clem's. */
export function rewritePlaylist(text: string, base: string): { text: string; urls: string[] } {
  const urls: string[] = [];
  const through = (u: string) => { try { const url = new URL(u.trim(), base); if (url.protocol !== "https:") return u; urls.push(url.href); return streamPath(url.href); } catch { return u; } };
  const out = text.split(/\r?\n/).map((line) => {
    const l = line.trim();
    if (!l) return line;
    if (!l.startsWith("#")) return through(l);
    return line.replace(/URI="([^"]+)"/g, (_, u) => `URI="${through(u)}"`);
  });
  return { text: out.join("\n"), urls };
}

/** Streams the window may fetch: the hosts of resolved playlists and of what those playlists list. */
export class StreamProxy {
  private hosts = new Set<string>();
  private fetcher: Fetch;
  constructor(fetcher: Fetch = fetch) { this.fetcher = fetcher; }
  allow(url: string) { const u = new URL(url); if (u.protocol === "https:" && !u.username && !u.password) this.hosts.add(u.host); }
  allowed(url: string) { try { const u = new URL(url); return u.protocol === "https:" && !u.username && !u.password && this.hosts.has(u.host); } catch { return false; } }
  /** One request of the player, passed through. A playlist's own links become allowed too. */
  async serve(url: string, range?: string | null): Promise<Response> {
    if (!this.allowed(url)) return new Response("Not a stream Clem opened.", { status: 403 });
    const r = await this.fetcher(url, { redirect: "follow", signal: AbortSignal.timeout(60000), headers: range ? { Range: range } : {} });
    const type = r.headers.get("Content-Type") || "";
    const headers: Record<string, string> = { "Content-Type": type || "application/octet-stream", "Cache-Control": "no-store" };
    for (const h of ["Content-Length", "Content-Range", "Accept-Ranges"]) { const v = r.headers.get(h); if (v) headers[h] = v; }
    const final = r.url || url;
    if (r.ok && (/mpegurl/i.test(type) || /\.m3u8$/i.test(new URL(final).pathname))) {
      const list = rewritePlaylist(await r.text(), final);
      this.allow(final);
      for (const u of list.urls) this.allow(u);
      delete headers["Content-Length"];
      return new Response(list.text, { status: r.status, headers });
    }
    return new Response(r.body, { status: r.status, headers });
  }
}
