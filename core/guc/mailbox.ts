// The Mail tab's live view of the person's GUC mailbox, over the same Exchange Web Services the sync reads: folders, a
// page of a folder, a search, one message as it was written, its attachments, and "mark all as read". Nothing here is
// kept: each answer is drawn and forgotten. What the AI reads, and how new mail is noticed, is core/guc/ews.ts and
// desktop/engine/guc-mail.ts, which this only borrows from and never changes.
// Nothing here can send, move, delete or flag a message. Pure: desktop/engine/mailbox.ts does the I/O.
import * as cheerio from "cheerio";
import { ewsFault, ewsRequest, EwsError, parseFind } from "./ews.ts";

/** A folder: one of Exchange's own names ("inbox"), else its id. */
export type MailFolder = { id: string; name: string; unread: number; total: number };
export type MailRow = { id: string; from: string; to?: string; subject: string; received: string; preview: string; attachments: boolean; read: boolean };
export type MailPage = { items: MailRow[]; /** Where the next page starts; absent on the last one. */ next?: number };
export type MailFile = { id: string; name: string; type: string; size: number };
export type MailOpen = { id: string; from: string; to: string[]; cc: string[]; /** Only on what the person sent themself. */ bcc?: string[]; subject: string; received: string; read: boolean; /** Safe to draw in a sandboxed frame (cleanMail). */ html: string; /** Pictures on other sites, not loaded until asked. */ remote: number; files: MailFile[] };

export const PAGE_ROWS = 50;
/** Exchange's own folders, in the order the menu lists them (the person's own go before Junk and Deleted). */
export const MAIN_FOLDERS: [string, string][] = [["inbox", "Inbox"], ["drafts", "Drafts"], ["sentitems", "Sent"], ["junkemail", "Junk"], ["deleteditems", "Deleted"]];
const main = new Map(MAIN_FOLDERS), LAST = new Set(["junkemail", "deleteditems"]);

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
type Op = "FindFolder" | "FindItem" | "GetItem" | "GetAttachment" | "MarkAllItemsAsRead" | "UpdateItem";
/** One of the operations above, in the sync's own envelope and headers. */
const request = (op: Op, body: string) => { const r = ewsRequest("GetItem", body); return { body: r.body, headers: { ...r.headers, SOAPAction: r.headers.SOAPAction.replace(/GetItem$/, op) } }; };
const folderRef = (id: string) => main.has(id) ? `<t:DistinguishedFolderId Id="${id}"/>` : `<t:FolderId Id="${esc(id)}"/>`;
const fields = (names: string[]) => names.map((n) => `<t:FieldURI FieldURI="${n}"/>`).join("");

export const foldersRequest = () => request("FindFolder", `<m:FindFolder Traversal="Deep"><m:FolderShape><t:BaseShape>IdOnly</t:BaseShape>
<t:AdditionalProperties>${fields(["folder:DisplayName", "folder:UnreadCount", "folder:TotalCount", "folder:FolderClass", "folder:DistinguishedFolderId"])}</t:AdditionalProperties></m:FolderShape>
<m:ParentFolderIds><t:DistinguishedFolderId Id="msgfolderroot"/></m:ParentFolderIds></m:FindFolder>`);

/** What the person typed, as Exchange's search reads it. "from:ahmed" and the like work as in Outlook; otherwise
 *  punctuation the search would take as its own syntax is only a space. */
export const searchWords = (q: string) => (/\b(from|to|cc|subject|body|received|sent|hasattachments?|attachment|category|importance):\S/i.test(q) ? q : q.replace(/["():<>=]/g, " ")).replace(/\s+/g, " ").trim();

/** One page of a folder, newest first, or of what matches `query` in it. `preview: false` for a server that won't give
 *  previews in a list. `unread`: only unread messages. */
export function pageRequest(o: { folder: string; offset?: number; query?: string; preview?: boolean; unread?: boolean }) {
  const words = searchWords(o.query || "");
  return request("FindItem", `<m:FindItem Traversal="Shallow"><m:ItemShape><t:BaseShape>IdOnly</t:BaseShape><t:AdditionalProperties>
${fields(["item:Subject", "item:DateTimeReceived", "item:HasAttachments", "item:DisplayTo", ...(o.preview === false ? [] : ["item:Preview"]), "message:From", "message:Sender", "message:IsRead"])}</t:AdditionalProperties></m:ItemShape>
<m:IndexedPageItemView MaxEntriesReturned="${PAGE_ROWS}" Offset="${Math.max(0, Math.floor(o.offset || 0))}" BasePoint="Beginning"/>
${o.unread ? '<m:Restriction><t:IsEqualTo><t:FieldURI FieldURI="message:IsRead"/><t:FieldURIOrConstant><t:Constant Value="false"/></t:FieldURIOrConstant></t:IsEqualTo></m:Restriction>' : ""}
<m:SortOrder><t:FieldOrder Order="Descending"><t:FieldURI FieldURI="item:DateTimeReceived"/></t:FieldOrder></m:SortOrder>
<m:ParentFolderIds>${folderRef(o.folder)}</m:ParentFolderIds>${words ? `<m:QueryString>${esc(words)}</m:QueryString>` : ""}</m:FindItem>`);
}

export const openRequest = (id: string) => request("GetItem", `<m:GetItem><m:ItemShape><t:BaseShape>IdOnly</t:BaseShape><t:BodyType>HTML</t:BodyType>
<t:AdditionalProperties>${fields(["item:Subject", "item:DateTimeReceived", "item:Body", "item:Attachments", "message:From", "message:Sender", "message:ToRecipients", "message:CcRecipients", "message:BccRecipients", "message:IsRead"])}</t:AdditionalProperties></m:ItemShape>
<m:ItemIds><t:ItemId Id="${esc(id)}"/></m:ItemIds></m:GetItem>`);

/** Attachments' bytes; one that is itself an email comes as its .eml text. */
export const filesRequest = (ids: string[]) => request("GetAttachment", `<m:GetAttachment><m:AttachmentShape><t:IncludeMimeContent>true</t:IncludeMimeContent></m:AttachmentShape>
<m:AttachmentIds>${ids.map((id) => `<t:AttachmentId Id="${esc(id)}"/>`).join("")}</m:AttachmentIds></m:GetAttachment>`);

/** Every message of one folder read, at once. No read receipts go to the senders: nobody opened them. */
export const readAllRequest = (folder: string) => request("MarkAllItemsAsRead", `<m:MarkAllItemsAsRead><m:ReadFlag>true</m:ReadFlag><m:SuppressReadReceipts>true</m:SuppressReadReceipts>
<m:FolderIds>${folderRef(folder)}</m:FolderIds></m:MarkAllItemsAsRead>`);
/** The same for some messages, for a server that won't do a whole folder. */
export const readSomeRequest = (ids: string[]) => request("UpdateItem", `<m:UpdateItem MessageDisposition="SaveOnly" ConflictResolution="AlwaysOverwrite" SuppressReadReceipts="true"><m:ItemChanges>${ids.map((id) => `<t:ItemChange><t:ItemId Id="${esc(id)}"/>
<t:Updates><t:SetItemField><t:FieldURI FieldURI="message:IsRead"/><t:Message><t:IsRead>true</t:IsRead></t:Message></t:SetItemField></t:Updates></t:ItemChange>`).join("")}</m:ItemChanges></m:UpdateItem>`);

type Node = Parameters<cheerio.CheerioAPI>[0];
const local = (n: unknown) => ((n as { name?: string } | undefined)?.name || "").replace(/^\w+:/, "");
const xmlDoc = (xml: string) => cheerio.load(xml, { xml: { xmlMode: true, decodeEntities: true } });
const all = ($: cheerio.CheerioAPI, name: string) => $("*").filter((_, n) => local(n) === name);
const kid = ($: cheerio.CheerioAPI, el: Node, name: string) => $(el).children().filter((_, n) => local(n) === name).first();
const answer = (xml: string) => {
  const fault = ewsFault(xml);
  if (fault) throw new EwsError(fault);
  if (!/ResponseCode>NoError</.test(xml)) throw new EwsError("invalid_response");
  return xml;
};
export const parseDone = (xml: string) => { answer(xml); };

export function parseFolders(xml: string): MailFolder[] {
  const $ = xmlDoc(answer(xml));
  const list = all($, "Folders").first().children().toArray().flatMap((el) => {
    const text = (n: string) => kid($, el, n).text().trim(), id = kid($, el, "FolderId").attr("Id") || "", known = text("DistinguishedFolderId");
    // Calendars, contacts and the like are folders too; only mail is listed, and an empty folder isn't worth a row.
    if (!id || known === "outbox" || (text("FolderClass") && !/^IPF\.Note/i.test(text("FolderClass")))) return [];
    const total = Number(text("TotalCount")) || 0;
    if (!total && !main.has(known)) return [];
    return [{ id: main.has(known) ? known : id, name: main.get(known) || text("DisplayName") || "Folder", unread: Number(text("UnreadCount")) || 0, total }];
  });
  const rank = (f: MailFolder) => { const at = MAIN_FOLDERS.findIndex(([id]) => id === f.id); return at < 0 ? 50 : LAST.has(f.id) ? 90 + at : at; };
  return list.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}
/** The folders every mailbox has, when Exchange won't list them. */
export const plainFolders = (): MailFolder[] => MAIN_FOLDERS.map(([id, name]) => ({ id, name, unread: 0, total: 0 }));

export function parsePage(xml: string, offset = 0): MailPage {
  const page = parseFind(xml), $ = xmlDoc(xml), previews = new Map<string, string>();
  all($, "Preview").each((_, p) => { const id = kid($, $(p).parent(), "ItemId").attr("Id"); if (id) previews.set(id, $(p).text().replace(/\s+/g, " ").trim()); });
  const next = Number.isFinite(page.next) && page.next > offset ? page.next : offset + page.items.length;
  return { items: page.items.map(({ itemId, changeKey: _c, ...m }) => ({ id: itemId, ...m, preview: previews.get(itemId) || "" })), ...(page.last || !page.items.length ? {} : { next }) };
}

type Attached = MailFile & { cid: string };
/** An attached email is named like the file it opens as. */
const fileName = (name: string, mail: boolean) => !mail ? name || "Attachment" : /\.eml$/i.test(name) ? name : (name || "Attached email") + ".eml";
export function parseOpen(xml: string) {
  const $ = xmlDoc(answer(xml)), el = all($, "Items").first().children().first();
  const id = kid($, el, "ItemId").attr("Id");
  if (!id) throw new EwsError("ErrorItemNotFound");
  const person = (box: Node) => { const name = kid($, box, "Name").text().trim(), email = kid($, box, "EmailAddress").text().trim(); return name && /@/.test(email) && name !== email ? `${name} <${email}>` : name || email; };
  const people = (n: string) => kid($, el, n).children().toArray().map(person).filter(Boolean);
  const files: Attached[] = kid($, el, "Attachments").children().toArray().flatMap((a) => {
    const at = kid($, a, "AttachmentId").attr("Id"), mail = local(a) === "ItemAttachment";
    return at ? [{ id: at, name: fileName(kid($, a, "Name").text().trim(), mail), type: mail ? "message/rfc822" : kid($, a, "ContentType").text().trim(), size: Number(kid($, a, "Size").text()) || 0, cid: kid($, a, "ContentId").text().trim().replace(/^<|>$/g, "") }] : [];
  });
  const body = kid($, el, "Body"), text = body.text();
  return {
    id, from: people("From")[0] || people("Sender")[0] || "Unknown sender", to: people("ToRecipients"), cc: people("CcRecipients"), ...(people("BccRecipients").length ? { bcc: people("BccRecipients") } : {}),
    subject: kid($, el, "Subject").text().trim() || "(no subject)", received: kid($, el, "DateTimeReceived").text().trim(), read: /^true$/i.test(kid($, el, "IsRead").text().trim()),
    body: /^text$/i.test(body.attr("BodyType") || "") ? `<div style="white-space:pre-wrap">${esc(text)}</div>` : text, files,
  };
}
const contentId = (s: string) => { try { return decodeURIComponent(s).toLowerCase(); } catch { return s.toLowerCase(); } };
/** The pictures the message draws inside itself (`cid:`): attachments too, but part of the text. */
export function inlineFiles(body: string, files: Attached[]) {
  const used = new Set([...body.matchAll(/cid:([^"'\s>)]+)/gi)].map((m) => contentId(m[1])));
  return files.filter((f) => f.cid && used.has(f.cid.toLowerCase()));
}

/** GetAttachment → each attachment's name, type and base64. The bytes are lifted out before the XML is read, so a 20 MB
 *  file isn't walked as text. */
export function parseFiles(xml: string): { id: string; name: string; type: string; data: string }[] {
  const held: string[] = [];
  const light = answer(xml.replace(/<((?:\w+:)?(?:Mime)?Content)(?:\s[^>]*)?>([^<]*)</g, (_, tag: string, data: string) => `<${tag}>${held.push(data.replace(/&#x?[0-9a-f]+;|\s+/gi, "")) - 1}<`));
  const $ = xmlDoc(light);
  return all($, "Attachments").children().toArray().flatMap((a) => {
    const id = kid($, a, "AttachmentId").attr("Id"), mail = local(a) === "ItemAttachment";
    const at = mail ? $(a).find("*").filter((_, n) => local(n) === "MimeContent").first().text() : kid($, a, "Content").text();
    return id ? [{ id, name: fileName(kid($, a, "Name").text().trim(), mail), type: mail ? "message/rfc822" : kid($, a, "ContentType").text().trim(), data: at === "" ? "" : held[Number(at)] || "" }] : [];
  });
}

/** Where a link in a message may lead: a web page or a new email. */
export function mailLink(href: string): string | null {
  try {
    const u = new URL(href.trim());
    if (u.protocol === "mailto:") return u.href;
    return (u.protocol === "https:" || u.protocol === "http:") && u.hostname.includes(".") && !u.username && !u.password ? u.href : null;
  } catch { return null; }
}

const DROP = "script,noscript,iframe,frame,frameset,object,embed,applet,base,meta,link,title,svg,math,audio,video,source,template,input,button,select,textarea,canvas,dialog";
const KEEP_ATTR = new Set(["style", "class", "align", "valign", "width", "height", "bgcolor", "color", "face", "size", "border", "cellpadding", "cellspacing", "colspan", "rowspan", "dir", "lang", "alt", "title", "type", "start", "id", "name", "nowrap", "hspace", "vspace", "href", "src"]);
const css = (s: string) => s.replace(/@import[^;]*;?/gi, "").replace(/url\s*\([^)]*\)?/gi, "none");
const dot = (v?: string) => /^[01](px)?$/.test((v || "").trim());

/** A message's HTML with only its look left: no scripts, forms or embeds; its own pictures filled in from `inline`
 *  (content id → data: URL); pictures on other sites held back in `data-src`, since loading one tells its sender the
 *  message was opened; links only to the web or a new email. It is drawn in a frame that runs no scripts either way. */
export function cleanMail(html: string, inline: Map<string, string> = new Map()): { html: string; remote: number } {
  const $ = cheerio.load(html), pictures = new Map([...inline].map(([k, v]) => [k.toLowerCase(), v]));
  let remote = 0;
  $(DROP).remove();
  $("form").each((_, f) => { $(f).replaceWith($(f).contents()); });
  $("*").contents().filter((_, n) => n.type === "comment" || n.type === "directive").remove();
  const styles = $("style").toArray().map((s) => `<style>${css($(s).text()).replace(/<\//g, "")}</style>`).join("");
  $("style").remove();
  $("body, body *").each((_, node) => {
    const el = $(node), attrs = { ...(node as { attribs?: Record<string, string> }).attribs };
    for (const [name, value] of Object.entries(attrs)) {
      if (!KEEP_ATTR.has(name.toLowerCase())) el.removeAttr(name);
      else if (name === "style") el.attr("style", css(value));
    }
    const tag = local(node);
    if (tag !== "a" && tag !== "area") el.removeAttr("href");
    else if (attrs.href !== undefined) {
      const to = /^#./.test(attrs.href) ? attrs.href : mailLink(attrs.href);
      // The title shows where it really leads, whatever its words say.
      if (to) el.attr("href", to).attr("title", to); else el.removeAttr("href");
    }
    if (tag !== "img") { el.removeAttr("src"); return; }
    const src = (attrs.src || "").trim(), cid = /^cid:(.+)$/i.exec(src)?.[1];
    if (cid) { const data = pictures.get(contentId(cid)); if (data) el.attr("src", data); else el.remove(); }
    else if (/^data:image\/(png|jpe?g|gif|webp|bmp);/i.test(src)) return;
    // A 1-pixel picture is there only to report that the message was opened.
    else if (!/^(https?:)?\/\//i.test(src) || dot(attrs.width) || dot(attrs.height)) el.remove();
    else { el.removeAttr("src").attr("data-src", src.replace(/^(http:)?\/\//i, "https://")); remote++; }
  });
  // Web addresses written as plain text become links.
  $("body, body *").contents().each((_, n) => {
    if (n.type !== "text") return;
    const text = (n as unknown as { data: string }).data;
    if (!/https?:\/\//i.test(text) || $(n).closest("a").length) return;
    $(n).replaceWith(text.split(/(https?:\/\/[^\s<>"']*[^\s<>"'.,;:!?)\]])/i).map((part, i) => { const to = i % 2 ? mailLink(part) : null; return to ? `<a href="${esc(to)}" title="${esc(to)}">${esc(part)}</a>` : esc(part); }).join(""));
  });
  const body = $("body"), look = ["style", "bgcolor", "class", "dir"].flatMap((a) => body.attr(a) ? [`${a}="${esc(body.attr(a)!)}"`] : []).join(" ");
  const inner = body.html() || "";
  return { html: body.text().trim() || /<img/i.test(inner) ? `${styles}<div ${look}>${inner}</div>` : "", remote };
}
