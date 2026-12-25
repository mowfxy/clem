// Sending an email from the GUC mailbox, and finding who to send it to. The only place in Clem that can build a send:
// it is reached by one request from the window (gucMailSend, when the person presses Send) and by nothing the AI can
// call, so an email never goes by itself. Pure; desktop/engine/outbox.ts does the I/O.
import { attachmentProblem, MAX_PEOPLE, onlyOnce, type MailAttachment } from "./mail-files.ts";
import * as cheerio from "cheerio";
import { ewsFault, ewsRequest, EwsError } from "./ews.ts";
import { EMAIL, type MailPerson } from "./people.ts";

export type MailDraft = { to: string[]; cc?: string[]; /** Told to nobody else on the email. */ bcc?: string[]; subject: string; body: string; attachments?: MailAttachment[] };
export const MAX_SUBJECT = 255, MAX_BODY = 20_000;

/** Characters XML can't hold are dropped: one in a pasted text would have Exchange refuse the whole message. */
const esc = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const request = (op: "CreateItem" | "ResolveNames", body: string) => { const r = ewsRequest("GetItem", body); return { body: r.body, headers: { ...r.headers, SOAPAction: r.headers.SOAPAction.replace(/GetItem$/, op) } }; };

/** What is wrong with a draft, in words for the person; undefined when it can go. */
export function draftProblem(d: MailDraft): string | undefined {
  const who = onlyOnce(d, (p) => p), open = [...who.to, ...who.cc], people = [...open, ...who.bcc];
  if (!people.length) return "Add someone to send it to.";
  if (people.length > MAX_PEOPLE) return `An email can go to ${MAX_PEOPLE} people at most.`;
  const bad = open.find((p) => !EMAIL.test(p));
  if (bad) return `“${bad}” isn't an email address.`;
  // Not named: what this returns can end up in a log.
  if (who.bcc.some((p) => !EMAIL.test(p))) return "Someone in Bcc doesn't have a valid email address.";
  if (!d.body.trim()) return "Write something first.";
  return attachmentProblem(d.attachments || []);
}
const boxes = (tag: string, list: string[]) => list.length ? `<t:${tag}>${list.map((e) => `<t:Mailbox><t:EmailAddress>${esc(e)}</t:EmailAddress></t:Mailbox>`).join("")}</t:${tag}>` : "";
/** One plain-text message, sent now with a copy in Sent. */
export function sendRequest(d: MailDraft) {
  const wrong = draftProblem(d);
  if (wrong) throw Error(wrong);
  const who = onlyOnce(d, (p) => p);
  const files = (d.attachments || []).map(f => {
    const type = /^[\w.+-]+\/[\w.+-]+$/.test(f.type) ? f.type : "application/octet-stream";
    return `<t:FileAttachment><t:Name>${esc(f.name)}</t:Name><t:ContentType>${type}</t:ContentType><t:Content>${Buffer.from(f.data).toString("base64")}</t:Content></t:FileAttachment>`;
  }).join("");
  return request("CreateItem", `<m:CreateItem MessageDisposition="SendAndSaveCopy"><m:SavedItemFolderId><t:DistinguishedFolderId Id="sentitems"/></m:SavedItemFolderId>
<m:Items><t:Message><t:Subject>${esc(d.subject.replace(/\s+/g, " ").trim().slice(0, MAX_SUBJECT))}</t:Subject><t:Body BodyType="Text">${esc(d.body.slice(0, MAX_BODY))}</t:Body>${files ? "<t:Attachments>" + files + "</t:Attachments>" : ""}${boxes("ToRecipients", who.to)}${boxes("CcRecipients", who.cc)}${boxes("BccRecipients", who.bcc)}</t:Message></m:Items></m:CreateItem>`);
}
/** Throws unless Exchange said it took the message. */
export function parseSent(xml: string) {
  const fault = ewsFault(xml);
  if (fault) throw new EwsError(fault);
  if (!/CreateItemResponseMessage/.test(xml) || !/ResponseCode>NoError</.test(xml)) throw new EwsError("unconfirmed");
}

/** The university's directory, by name or the start of an address. */
export const directoryRequest = (query: string) => request("ResolveNames", `<m:ResolveNames ReturnFullContactData="true" SearchScope="ActiveDirectory"><m:UnresolvedEntry>${esc(query)}</m:UnresolvedEntry></m:ResolveNames>`);
const local = (n: unknown) => ((n as { name?: string } | undefined)?.name || "").replace(/^\w+:/, "");
/** Several matches come as a warning and none as an error; both are answers. */
export function parseDirectory(xml: string): MailPerson[] {
  const fault = ewsFault(xml);
  if (fault === "ErrorNameResolutionNoResults") return [];
  if (fault && fault !== "ErrorNameResolutionMultipleResults") throw new EwsError(fault);
  const $ = cheerio.load(xml, { xml: { xmlMode: true, decodeEntities: true } });
  const out = new Map<string, MailPerson>();
  $("*").filter((_, n) => local(n) === "Resolution").each((_, r) => {
    const text = (name: string) => $(r).find("*").filter((_, n) => local(n) === name).first().text().replace(/\s+/g, " ").trim();
    // Exchange can name a mailbox by its internal path ("/o=…"); the person's own entry then has the address.
    const said = [text("EmailAddress"), ...$(r).find("*").filter((_, n) => local(n) === "Entry").toArray().map((n) => $(n).text().trim()).sort((a, b) => Number(/^SMTP:/.test(b)) - Number(/^SMTP:/.test(a)))];
    const email = (said.map((s) => s.replace(/^smtp:/i, "")).find((s) => EMAIL.test(s)) || "").toLowerCase(), name = text("Name") || text("DisplayName"), title = text("JobTitle");
    if (EMAIL.test(email) && !out.has(email)) out.set(email, { name: name || email, email, ...(title ? { title } : {}) });
  });
  return [...out.values()];
}
