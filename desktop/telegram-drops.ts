// Send to computer (docs/DESKTOP.md "Telegram"): what the person sends the bot with /send (screenshots, PDFs, zips, any
// file) is pulled here, on this PC only, and put in the composer of the thread open in Clem's window, as a paste would.
// Once the window has it, Clem's server deletes those messages from the Telegram chat (cloudflare/telegram.js drops).
// It runs whoever answers Telegram (this PC or the VPS): the files are for the screen the person sits at.

export type DropFile = { name: string; type: string; bytes: Uint8Array };
type Item = { id: string; name: string; type: string; size: number };
type Fetch = (path: string, init?: { method?: string; body?: BodyInit; headers?: Record<string, string> }, signal?: AbortSignal, timeout?: number) => Promise<Response>;

/** How long to wait before looking again when Telegram isn't paired or set up (one cheap request). */
const IDLE_MS = 2 * 60_000;

export class TelegramDrops {
  private fetch: Fetch; private deliver: (files: DropFile[]) => Promise<boolean>; private signedIn: () => Promise<boolean>; private log: (m: string) => void;
  private stopped = true; private abort?: AbortController; private loop?: Promise<void>;
  constructor(o: { fetch: Fetch; deliver: (files: DropFile[]) => Promise<boolean>; signedIn: () => Promise<boolean>; log?: (m: string) => void }) {
    this.fetch = o.fetch; this.deliver = o.deliver; this.signedIn = o.signedIn; this.log = o.log || ((m) => console.warn(m));
  }
  start() {
    if (!this.stopped) return;
    this.stopped = false;
    const before = this.loop;
    this.loop = (async () => {
      await before?.catch(() => {});
      let backoff = 15_000;
      while (!this.stopped) {
        try {
          if (!(await this.signedIn())) { await this.nap(30_000); continue; }
          const waited = await this.pullOnce(50);
          if (waited === "idle") await this.nap(IDLE_MS);
          backoff = 15_000;
        } catch (e) {
          if (this.stopped) break;
          this.log("[telegram] laptop: " + String((e as Error)?.message || e));
          await this.nap(backoff); backoff = Math.min(backoff * 2, 120_000);
        }
      }
    })();
  }
  async stop() { this.stopped = true; this.abort?.abort(); await this.loop?.catch(() => {}); }
  /** Looks again now (signed in, or Telegram paired, just now). */
  wake() { this.abort?.abort(); }
  private nap(ms: number) {
    this.abort = new AbortController();
    const signal = this.abort.signal;
    return new Promise<void>((resolve) => { const t = setTimeout(resolve, ms); t.unref?.(); signal.addEventListener("abort", () => { clearTimeout(t); resolve(); }); });
  }
  private async post(path: string, ids: string[]) {
    await this.fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids }) }).catch(() => {});
  }
  /** One pull: the files waiting, fetched, handed to the window together (an album pastes as one), then acknowledged.
   *  "idle": Telegram isn't paired or set up for this account. */
  async pullOnce(wait = 0): Promise<number | "idle"> {
    this.abort = new AbortController();
    const r = await this.fetch(`/telegram/drops?wait=${wait}`, undefined, this.abort.signal, (wait + 15) * 1000);
    if (r.status === 503 || r.status === 403 || r.status === 404) return "idle";
    const json = await r.json().catch(() => ({})) as { paired?: boolean; items?: Item[]; error?: string };
    if (!r.ok) throw Error(json.error || `HTTP ${r.status}`);
    if (!json.paired) return "idle";
    const items = json.items || [];
    if (!items.length) return 0;
    const files: DropFile[] = [], got: string[] = [], gone: string[] = [], failed: string[] = [];
    for (const item of items) {
      const f = await this.fetch(`/telegram/drops/file?id=${encodeURIComponent(item.id)}`, undefined, undefined, 180_000).catch(() => null);
      if (f?.status === 410) { gone.push(item.id); continue; }
      if (!f?.ok) { failed.push(item.id); continue; }
      const bytes = new Uint8Array(await f.arrayBuffer());
      files.push({ name: item.name || "file", type: item.type || "application/octet-stream", bytes });
      got.push(item.id);
    }
    if (gone.length) await this.post("/telegram/drops/ack", gone);
    if (files.length) {
      if (await this.deliver(files).catch(() => false)) await this.post("/telegram/drops/ack", got);
      else failed.push(...got);
    }
    // Not taken (the window is closed, a download failed): handed out again on a later pull.
    if (failed.length) { await this.post("/telegram/drops/release", failed); await this.nap(15_000); }
    return items.length;
  }
}
