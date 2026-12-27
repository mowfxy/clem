// The Mail tab's live mailbox: every call asks Exchange now and nothing is written to disk or the database
// (core/guc/mailbox.ts builds the requests and reads the answers). Separate from the sync's mail (guc-mail.ts), which is
// what the AI reads and how new mail is noticed.
import { EWS_AUTH, EWS_URL, EwsError, markReadRequest, parseFind, parseUpdate } from "../../core/guc/ews.ts";
import { cleanMail, filesRequest, foldersRequest, inlineFiles, openRequest, pageRequest, parseDone, parseFiles, parseFolders, parseOpen, parsePage, plainFolders, readAllRequest, readSomeRequest, type MailFolder, type MailOpen, type MailPage } from "../../core/guc/mailbox.ts";
import { GucError } from "./errors.ts";
import type { GucClient } from "./guc-client.ts";
import { findMessage } from "./guc-mail.ts";

/** Pictures inside a message are filled in up to this much in all. */
const INLINE_MAX = 12_000_000;
const PICTURES: Record<string, string> = { png: "image/png", gif: "image/gif", webp: "image/webp", bmp: "image/bmp" };
const pictureType = (f: { name: string; type: string }) => /^image\/(png|jpe?g|gif|webp|bmp)$/i.exec(f.type)?.[0] || PICTURES[f.name.split(".").pop()!.toLowerCase()] || "image/jpeg";
/** No connection or a refused sign-in: asking another way won't help. */
const stops = (e: unknown) => e instanceof GucError && (e.kind === "auth" || e.kind === "offline");
type Run = <T>(work: (client: GucClient) => Promise<T>) => Promise<T>;

export class Mailbox {
  private run: Run;
  /** This server refuses previews in a list: it isn't asked for them again. */
  private plain = false;
  constructor(run: Run) { this.run = run; }

  private ask<T>(request: { headers: Record<string, string>; body: string }, read: (xml: string) => T, large = false): Promise<T> {
    return this.run(async (client) => {
      // A large answer (attachments) is read as bytes, which also gives it two minutes instead of thirty seconds.
      const res = await client.send({ method: "POST", url: EWS_URL, ...request, noRedirect: true, ...(large ? { binary: true } : {}) });
      const xml = res.bytes ? new TextDecoder().decode(res.bytes) : res.body;
      if (res.status !== 200 && !/<(\w+:)?Envelope/.test(xml.slice(0, 2000))) throw new GucError("unavailable", "ews http " + res.status);
      try { return read(xml); } catch (e) {
        if (!(e instanceof EwsError)) throw e;
        if (EWS_AUTH.has(e.code)) throw new GucError("auth", e.code);
        throw new GucError("unavailable", e.code, e.code === "ErrorItemNotFound" ? "That message is no longer in this folder of your GUC mailbox." : undefined);
      }
    });
  }

  async folders(): Promise<MailFolder[]> {
    try { const list = await this.ask(foldersRequest(), parseFolders); return list.some((f) => f.id === "inbox") ? list : plainFolders(); }
    catch (e) { if (stops(e)) throw e; return plainFolders(); }
  }

  async page(o: { folder: string; offset?: number; query?: string }): Promise<MailPage> {
    const read = (xml: string) => parsePage(xml, o.offset || 0);
    if (!this.plain) try { return await this.ask(pageRequest(o), read); } catch (e) { if (stops(e)) throw e; }
    const page = await this.ask(pageRequest({ ...o, preview: false }), read);
    this.plain = true;
    return page;
  }

  /** One message as it was written, marked read on Exchange (a refusal still opens it). `opened`: it was unread. */
  async open(id: string): Promise<MailOpen & { opened: boolean }> {
    const { body, files, ...head } = await this.ask(openRequest(id), parseOpen);
    const pictures = new Map<string, string>();
    let left = INLINE_MAX;
    const fits = inlineFiles(body, files).filter((f) => (left -= f.size) >= 0);
    if (fits.length) {
      const got = await this.ask(filesRequest(fits.map((f) => f.id)), parseFiles, true).catch((e) => { if (stops(e)) throw e; return []; });
      for (const f of fits) { const data = got.find((g) => g.id === f.id)?.data; if (data) pictures.set(f.cid, `data:${pictureType(f)};base64,${data}`); }
    }
    const opened = !head.read;
    if (opened) await this.ask(markReadRequest(id), parseUpdate).catch((e) => { if (stops(e)) throw e; });
    // A picture that couldn't be filled in is still listed, so it can be opened as a file.
    return { ...head, read: true, ...cleanMail(body, pictures), files: files.filter((f) => !pictures.has(f.cid)).map(({ cid: _c, ...f }) => f), opened };
  }

  /** Which message a reply Clem wrote answers, looked up now so its card can say so before Send; null when it is gone. */
  async about(id: string): Promise<{ from: string; subject: string; received: string } | null> {
    const m = await this.run((client) => findMessage(client, id));
    return m ? { from: m.from, subject: m.subject, received: m.received } : null;
  }

  async file(id: string): Promise<{ name: string; type: string; data: string }> {
    const [f] = await this.ask(filesRequest([id]), parseFiles, true);
    if (!f) throw new GucError("unavailable", "no attachment", "That attachment is no longer in your GUC mailbox.");
    return { name: f.name, type: f.type, data: f.data };
  }

  /** Every message in a folder read: in one request, or page by page on a server that won't. */
  async readAll(folder: string) {
    try { await this.ask(readAllRequest(folder), parseDone); return; } catch (e) { if (stops(e)) throw e; }
    for (let i = 0; i < 400; i++) {
      const unread = (await this.ask(pageRequest({ folder, unread: true, preview: false }), parseFind)).items;
      if (!unread.length) return;
      await this.ask(readSomeRequest(unread.map((m) => m.itemId)), parseUpdate);
    }
    throw new GucError("unavailable", "still unread");
  }
}
