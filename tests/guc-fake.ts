// A fake GUC for engine tests and scripts/verify/guc-hub.mjs: the saved pages in tests/fixtures/guc, an NTLM password
// check, ETags, files for download, and a log of every request.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { EWS_URL } from "../core/guc/ews.ts";
import { evaluationPages, portalUrls, stableId, urls } from "../core/guc/parse.ts";
import type { Http, HttpRequest } from "../desktop/engine/guc-client.ts";
import type { EngineHost } from "../desktop/engine/host.ts";

// Line endings are normalized: a Windows checkout turns the saved pages to CRLF, and tests edit them by LF text.
export const fixture = (name: string) => readFileSync(new URL(`./fixtures/guc/${name}.html`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
export const migrations = fileURLToPath(new URL("../desktop/engine/migrations/", import.meta.url));
export const noWait = async () => {};

/** A page is its HTML, or a function of the request (a postback, an EWS call). */
export type FakePage = string | ((r: HttpRequest) => string);
export function fakeGuc(pages: Record<string, FakePage>, o: { password?: string; domain?: string; etags?: boolean; files?: Record<string, Uint8Array> } = {}) {
  const log: { url: string; method: string; domain?: string; conditional: boolean; binary?: boolean }[] = [];
  const http: Http = async (r, c) => {
    log.push({ url: r.url, method: r.method, domain: c.domain, conditional: !!r.headers?.["If-None-Match"], binary: r.binary });
    if (c.password !== (o.password ?? "secret") || (o.domain !== undefined && c.domain !== o.domain)) return { status: 401, headers: {}, body: "<h1>401 - Unauthorized: Access is denied due to invalid credentials.</h1>" };
    const file = o.files?.[r.url];
    if (r.method === "HEAD") return file ? { status: 200, headers: { "content-length": String(file.length) }, body: "" } : { status: 404, headers: {}, body: "" };
    // A mail attachment is asked for as bytes too, but of the mail server, which answers by what was asked.
    if (r.binary && r.url === EWS_URL) { const page = pages[r.url]; return { status: 200, headers: {}, body: "", bytes: new TextEncoder().encode(typeof page === "function" ? page(r) : page) }; }
    if (r.binary) return file ? { status: 200, headers: { "content-type": "application/pdf" }, body: "", bytes: file } : { status: 404, headers: {}, body: "", bytes: new Uint8Array() };
    // The transcript's 2024-2025 year, posted back, is a year before the student started: its dropdown and no semesters.
    if (r.url === urls.transcript && r.method === "POST" && Object.values(r.form || {}).includes("2024"))
      return { status: 200, headers: {}, body: '<html><body>Transcript<select name="ctl00$ctl00$ContentPlaceHolderright$ContentPlaceHoldercontent$stdYrLst"><option selected="selected" value="2024">2024-2025</option><option value="2025">2025-2026</option></select></body></html>' };
    const page = pages[r.url], body = typeof page === "function" ? page(r) : page;
    if (body === undefined) return { status: 404, headers: {}, body: "Not found" };
    const etag = '"' + stableId(body) + '"';
    if (o.etags && r.headers?.["If-None-Match"] === etag) return { status: 304, headers: { etag }, body: "" };
    return { status: 200, headers: o.etags ? { etag } : {}, body };
  };
  return { http, log };
}

/** The main thread's AI as these tests stand it in (EngineHost.speak): it says each draft of a briefing as it is, through
 *  the organizer's posts, so a test reads what was said in the inbox. `briefs` keeps every briefing it was given. */
export type Speaker = { announce(content: string, key: string): Promise<string | undefined> };
export const draftsOf = (brief: string): string[] => { const m = /^Drafts \(JSON, facts only\): (.*)$/m.exec(brief); return m ? JSON.parse(m[1]) : []; };
export function host(o: { temp?: string; files?: string; drive?: EngineHost["drive"] } = {}): EngineHost & { notices: string[]; store: Map<string, unknown>; changes: number; speaker?: Speaker; briefs: string[] } {
  const store = new Map<string, unknown>(), notices: string[] = [], briefs: string[] = [];
  return {
    store, notices, briefs,
    async speak(this: { speaker?: Speaker }, own: { key: string; brief: string }) {
      briefs.push(own.brief);
      if (!this.speaker) throw Error("No AI in this test.");
      const messages: { id: string; text: string }[] = [];
      for (const [i, text] of draftsOf(own.brief).entries()) { const id = await this.speaker.announce(text, `${own.key}:${i}`); if (id) messages.push({ id, text }); }
      return { messages };
    },
    secrets: { get: async (k) => store.get(k) as any, set: async (k, v) => { store.set(k, v); }, delete: async (k) => { store.delete(k); } },
    notify: (n) => notices.push(n.body),
    paths: { data: "", migrations, temp: o.temp, files: o.files },
    drive: o.drive,
    changes: 0,
    changed() { this.changes++; },
    // These tests run with no model: the rule extractor reads deadlines (desktop/engine/guc-sync.ts `rules`).
    ruleReader: true,
    log: () => {},
  };
}

/** CheckGrade_01.aspx: the midterms, and one course's coursework after its postback. `mid701`: CSEN 701's midterm. */
export const checkGrade = (o: { mid701?: string; quiz701?: string } = {}): FakePage => (r) => {
  const chosen = Object.entries(r.form || {}).find(([k]) => k.endsWith("smCrsLst"))?.[1];
  const work = chosen === "17011" ? `<table id="ContentPlaceHolderright_ContentPlaceHoldercontent_nttTr"><tr><th>Assessment</th><th>Element</th><th>Grade</th><th>Instructor</th></tr>
    <tr><td>Quiz 1</td><td>Quiz 1</td><td>${o.quiz701 ?? "8 / 10"}</td><td>Dr. A</td></tr>
    <tr><td>Assignment 1</td><td>Part A</td><td>4 / 5</td><td>Dr. A</td></tr>
    <tr><td></td><td>Part B</td><td>5 / 5</td><td>Dr. A</td></tr></table>`
    : chosen === "17021" ? `<table id="ContentPlaceHolderright_ContentPlaceHoldercontent_nttTr"><tr><th>Assessment</th><th>Element</th><th>Grade</th><th>Instructor</th></tr><tr><td>Quiz 1</td><td>Quiz 1</td><td>6 / 10</td><td></td></tr></table>` : "";
  return fixture("checkgrade").replace("{{STATE}}", chosen || "").replace("{{MID701}}", o.mid701 ?? "").replace("{{COURSEWORK}}", work);
};
export const examSeats = (hall = "C7.301") => fixture("exam-seats").replace("{{HALL}}", hall);
/** ClassAttendance_ViewStudentAttendance_001.aspx: `level701` is CSEN 701's row in the absence report (none: no row),
 *  `absent701` how many of its 6 sessions were missed. A course's sessions show only after its dropdown's own postback
 *  (__EVENTTARGET naming it), as on GUC. */
export const attendance = (o: { level701?: string; absent701?: number } = {}): FakePage => (r) => {
  const field = "ctl00$ctl00$ContentPlaceHolderright$ContentPlaceHoldercontent$DDL_Courses";
  const chosen = r.form?.__EVENTTARGET === field ? r.form[field] : undefined;
  const absent = o.absent701 ?? 1;
  const rows = chosen === "31701" ? Array.from({ length: 6 }, (_, i) => `<tr><td>${i + 1}</td><td>${i < absent ? "Absent" : "Attended"}</td><td>CSEN701 - Lecture - Week ${i + 1}</td></tr>`)
    : chosen === "31702" ? [`<tr><td>1</td><td>Attended</td><td>CSEN702 - Tutorial T14 - Week 1</td></tr>`] : [];
  const sessions = rows.length ? `<table cellspacing="0" rules="all" border="1" id="DG_StudentCourseAttendance"><tr><td>#</td><td>Attendance</td><td>Session Description</td></tr>${rows.join("")}</table>` : "";
  const report = o.level701 ? `<tr><td>Winter 2026</td><td>CSEN701</td><td>Embedded Systems</td><td>${o.level701}</td></tr>` : "";
  return fixture("attendance").replace("{{STATE}}", chosen || "").replace("{{REPORT}}", report).replace("{{SESSIONS}}", sessions)
    .replace("{{SEL701}}", chosen === "31701" ? 'selected="selected" ' : "").replace("{{SEL702}}", chosen === "31702" ? 'selected="selected" ' : "");
};

/** A fake Exchange: FindItem lists `inbox` (oldest first), GetItem answers bodies, UpdateItem marks a message read (and
 *  is logged in `o.updates`; `o.refuse` answers it with an error, as a server that won't take the change); any other
 *  write is a fault. */
export function fakeEws(inbox: { id: string; subject: string; from: string; at: string; body?: string; read?: boolean }[], o: { refuse?: boolean; updates?: string[] } = {}): FakePage {
  return (r) => {
    const op = /messages\/(\w+)$/.exec(r.headers?.SOAPAction || "")?.[1];
    const env = (b: string) => `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>${b}</s:Body></s:Envelope>`;
    if (op === "FindItem") {
      const order = /Order="Descending"/.test(r.body || "") ? [...inbox].reverse() : inbox;
      const offset = Number(/Offset="(\d+)"/.exec(r.body || "")?.[1] || 0), page = order.slice(offset, offset + 100), last = offset + page.length >= inbox.length;
      return env(`<m:FindItemResponse xmlns:m="http://schemas.microsoft.com/exchange/services/2006/messages" xmlns:t="http://schemas.microsoft.com/exchange/services/2006/types"><m:ResponseMessages><m:FindItemResponseMessage ResponseClass="Success"><m:ResponseCode>NoError</m:ResponseCode>
        <m:RootFolder IndexedPagingOffset="${offset + page.length}" TotalItemsInView="${inbox.length}" IncludesLastItemInRange="${last}"><t:Items>${page.map((m) => `<t:Message><t:ItemId Id="${m.id}" ChangeKey="x"/><t:Subject>${m.subject}</t:Subject><t:DateTimeReceived>${m.at}</t:DateTimeReceived><t:HasAttachments>false</t:HasAttachments><t:From><t:Mailbox><t:Name>${m.from}</t:Name><t:EmailAddress>${m.from.toLowerCase().replace(/\s+/g, ".")}@guc.edu.eg</t:EmailAddress></t:Mailbox></t:From><t:IsRead>${m.read ? "true" : "false"}</t:IsRead></t:Message>`).join("")}</t:Items></m:RootFolder>
        </m:FindItemResponseMessage></m:ResponseMessages></m:FindItemResponse>`);
    }
    if (op === "GetItem") {
      const ids = [...(r.body || "").matchAll(/ItemId Id="([^"]+)"/g)].map((m) => m[1]);
      return env(`<m:GetItemResponse xmlns:m="http://schemas.microsoft.com/exchange/services/2006/messages" xmlns:t="http://schemas.microsoft.com/exchange/services/2006/types"><m:ResponseMessages>${ids.map((id) => `<m:GetItemResponseMessage ResponseClass="Success"><m:ResponseCode>NoError</m:ResponseCode><m:Items><t:Message><t:ItemId Id="${id}" ChangeKey="x"/><t:Body BodyType="Text">${inbox.find((m) => m.id === id)?.body || ""}</t:Body></t:Message></m:Items></m:GetItemResponseMessage>`).join("")}</m:ResponseMessages></m:GetItemResponse>`);
    }
    if (op === "UpdateItem") {
      o.updates?.push(r.body || "");
      const id = /ItemId Id="([^"]+)"/.exec(r.body || "")?.[1], m = inbox.find((x) => x.id === id);
      const code = o.refuse ? "ErrorAccessDenied" : m ? "NoError" : "ErrorItemNotFound";
      if (code === "NoError" && /<t:IsRead>true<\/t:IsRead>/.test(r.body || "")) m!.read = true;
      return env(`<m:UpdateItemResponse xmlns:m="http://schemas.microsoft.com/exchange/services/2006/messages"><m:ResponseMessages><m:UpdateItemResponseMessage ResponseClass="${code === "NoError" ? "Success" : "Error"}"><m:ResponseCode>${code}</m:ResponseCode></m:UpdateItemResponseMessage></m:ResponseMessages></m:UpdateItemResponse>`);
    }
    return env(`<s:Fault><faultstring>not allowed</faultstring></s:Fault>`);
  };
}

export type BoxMail = { id: string; subject: string; from: string; at: string; html?: string; body?: string; read?: boolean; preview?: string; files?: { id: string; name: string; type: string; data: string; cid?: string; mail?: boolean }[] };
/** The same Exchange with what the Mail tab asks of it (core/guc/mailbox.ts): folders, 50 a page, search, HTML bodies,
 *  attachments and "mark all". Everything else is fakeEws's, over the same messages. `folders`: the other folders' mail.
 *  `old`: a server without previews and without MarkAllItemsAsRead. `ops` logs each operation. */
export function fakeMailbox(inbox: BoxMail[], o: { folders?: Record<string, BoxMail[]>; old?: boolean; refuse?: boolean; updates?: string[]; ops?: string[] } = {}): FakePage {
  const basic = fakeEws(inbox, o) as (r: HttpRequest) => string;
  const x = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const ns = 'xmlns:m="http://schemas.microsoft.com/exchange/services/2006/messages" xmlns:t="http://schemas.microsoft.com/exchange/services/2006/types"';
  const env = (op: string, inner: string, code = "NoError") => `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><m:${op}Response ${ns}><m:ResponseMessages><m:${op}ResponseMessage><m:ResponseCode>${code}</m:ResponseCode>${inner}</m:${op}ResponseMessage></m:ResponseMessages></m:${op}Response></s:Body></s:Envelope>`;
  const box = (f: string) => (f === "inbox" ? inbox : o.folders?.[f] || []);
  const everything = () => [...inbox, ...Object.values(o.folders || {}).flat()];
  const person = (n: string) => `<t:Mailbox><t:Name>${x(n)}</t:Name><t:EmailAddress>${x(n.toLowerCase().replace(/\s+/g, "."))}@guc.edu.eg</t:EmailAddress></t:Mailbox>`;
  return (r) => {
    const op = /messages\/(\w+)$/.exec(r.headers?.SOAPAction || "")?.[1] || "", body = r.body || "";
    o.ops?.push(op);
    const folder = /FolderId Id="([^"]+)"/.exec(body)?.[1] || "inbox";
    if (op === "FindFolder") return env(op, `<m:RootFolder><t:Folders>${[["inbox", "IPF.Note"], ...Object.keys(o.folders || {}).map((f) => [f, "IPF.Note"]), ["calendar", "IPF.Appointment"]].map(([f, c]) => `<t:Folder><t:FolderId Id="${f === "inbox" ? "AAinbox" : f}"/><t:FolderClass>${c}</t:FolderClass><t:DisplayName>${f}</t:DisplayName><t:TotalCount>${box(f).length}</t:TotalCount><t:UnreadCount>${box(f).filter((m) => !m.read).length}</t:UnreadCount><t:DistinguishedFolderId>${f}</t:DistinguishedFolderId></t:Folder>`).join("")}</t:Folders></m:RootFolder>`);
    if (op === "FindItem" && /MaxEntriesReturned="50"/.test(body)) {
      if (o.old && /item:Preview/.test(body)) return env(op, "", "ErrorInvalidPropertyRequest");
      const q = /<m:QueryString>([^<]*)</.exec(body)?.[1].toLowerCase(), offset = Number(/Offset="(\d+)"/.exec(body)?.[1] || 0);
      const list = [...box(folder)].sort((a, b) => b.at.localeCompare(a.at)).filter((m) => (!/<m:Restriction>/.test(body) || !m.read) && (!q || `${m.subject} ${m.from} ${m.html || m.body || ""}`.toLowerCase().includes(q)));
      const page = list.slice(offset, offset + 50);
      return env(op, `<m:RootFolder IndexedPagingOffset="${offset + page.length}" TotalItemsInView="${list.length}" IncludesLastItemInRange="${offset + page.length >= list.length}"><t:Items>${page.map((m) => `<t:Message><t:ItemId Id="${m.id}" ChangeKey="x"/><t:Subject>${x(m.subject)}</t:Subject><t:DateTimeReceived>${m.at}</t:DateTimeReceived><t:HasAttachments>${!!m.files?.some((f) => !f.cid)}</t:HasAttachments>${/item:Preview/.test(body) ? `<t:Preview>${x(m.preview ?? m.body ?? "")}</t:Preview>` : ""}<t:DisplayTo>Student Name</t:DisplayTo><t:From>${person(m.from)}</t:From><t:IsRead>${!!m.read}</t:IsRead></t:Message>`).join("")}</t:Items></m:RootFolder>`);
    }
    if (op === "GetItem" && /<t:BodyType>HTML</.test(body)) {
      const m = everything().find((y) => y.id === /ItemId Id="([^"]+)"/.exec(body)?.[1]);
      if (!m) return env(op, "", "ErrorItemNotFound");
      return env(op, `<m:Items><t:Message><t:ItemId Id="${m.id}" ChangeKey="x"/><t:Subject>${x(m.subject)}</t:Subject><t:Body BodyType="HTML">${x(m.html ?? `<html><body>${m.body || ""}</body></html>`)}</t:Body>${m.files?.length ? `<t:Attachments>${m.files.map((f) => f.mail ? `<t:ItemAttachment><t:AttachmentId Id="${f.id}"/><t:Name>${x(f.name)}</t:Name><t:Size>900</t:Size></t:ItemAttachment>` : `<t:FileAttachment><t:AttachmentId Id="${f.id}"/><t:Name>${x(f.name)}</t:Name><t:ContentType>${f.type}</t:ContentType>${f.cid ? `<t:ContentId>${f.cid}</t:ContentId>` : ""}<t:Size>${Math.round(f.data.length * 0.75)}</t:Size></t:FileAttachment>`).join("")}</t:Attachments>` : ""}<t:DateTimeReceived>${m.at}</t:DateTimeReceived><t:ToRecipients>${person("Student Name")}</t:ToRecipients><t:From>${person(m.from)}</t:From><t:IsRead>${!!m.read}</t:IsRead></t:Message></m:Items>`);
    }
    if (op === "GetAttachment") {
      const files = everything().flatMap((m) => m.files || []).filter((f) => body.includes(`Id="${f.id}"`));
      return files.length ? env(op, `<m:Attachments>${files.map((f) => f.mail ? `<t:ItemAttachment><t:AttachmentId Id="${f.id}"/><t:Name>${x(f.name)}</t:Name><t:Message><t:MimeContent CharacterSet="UTF-8">${f.data}</t:MimeContent></t:Message></t:ItemAttachment>` : `<t:FileAttachment><t:AttachmentId Id="${f.id}"/><t:Name>${x(f.name)}</t:Name><t:ContentType>${f.type}</t:ContentType><t:Content>${f.data}</t:Content></t:FileAttachment>`).join("")}</m:Attachments>`) : env(op, "", "ErrorItemNotFound");
    }
    if (op === "MarkAllItemsAsRead") {
      if (o.old) return env(op, "", "ErrorInvalidOperation");
      for (const m of box(folder)) m.read = true;
      return env(op, "");
    }
    if (op === "UpdateItem" && (body.match(/<t:ItemChange>/g) || []).length > 1) {
      o.updates?.push(body);
      for (const [, id] of body.matchAll(/ItemId Id="([^"]+)"/g)) everything().find((m) => m.id === id)!.read = true;
      return env(op, "");
    }
    return basic(r);
  };
}

export const site = (): Record<string, FakePage> => ({
  [urls.home]: fixture("cms-home"),
  [urls.schedule]: fixture("schedule"),
  [urls.transcript]: fixture("transcript"),
  [urls.course(1201, 64)]: fixture("cms-course"),
  [urls.course(1202, 64)]: fixture("cms-course").replaceAll("900", "800").replaceAll("Embedded Systems", "Microprocessors"),
  [urls.course(1203, 64)]: fixture("cms-course").replaceAll("900", "700"),
  [portalUrls.grades]: checkGrade(),
  [portalUrls.exams]: examSeats(),
  [portalUrls.attendance]: attendance(),
  [EWS_URL]: fakeEws([{ id: "AAMk1", subject: "Welcome back", from: "Student Affairs", at: "2026-09-01T08:00:00Z", body: "Classes start Saturday." }]),
});

/** GUC's evaluations as the portal lays them out: a dropdown that posts back, the statements (a repeater whose values run
 *  1,2,3,6,5,4), three questions about the student for a course, a comment and Post. The transcript stays closed until
 *  every course is evaluated. `posts` logs each evaluation taken; `drop`: GUC takes nothing; `lose`: it takes it but the
 *  answer is an error. */
export function fakeEvaluations(o: { open?: FakePage; drop?: boolean; lose?: boolean } = {}) {
  const P = "ctl00$ctl00$ContentPlaceHolderright$ContentPlaceHoldercontent$", I = "ContentPlaceHolderright_ContentPlaceHoldercontent_";
  const names = { course: [["501", "Mathematics III"], ["502", "Electrical Circuits I"]], staff: [["9001", "Dr. Galal Example"], ["9002", "Nader Fekry"], ["9002", "Nader Fekry"]] };
  const said = { course: ["The course was well organised.", "The pace was too fast."], staff: ["Explains clearly."] };
  const done = new Set<string>(), posts: { key: string; form: Record<string, string> }[] = [], state = { ...o };
  const page = (kind: "course" | "staff"): FakePage => (r) => {
    const field = P + (kind === "course" ? "crsIdLst" : "stfIdLst"), f = r.form || {}, id = f[field] || "", key = kind + ":" + id;
    const grades = said[kind].map((_, i) => `${P}objRptr$ctl0${i}$grade`), scales = kind === "course" ? [1, 2, 3].map((n) => `${P}RadioButtonList${n}`) : [];
    if (r.method === "POST" && f.__VIEWSTATE !== "VS" + kind + (f.__EVENTTARGET ? "" : id)) throw Error("view state");
    if (r.method === "POST" && !f.__EVENTTARGET && f[P + "pstEvalBtn"] && [...grades, ...scales].every((g) => f[g]) && grades.every((g, i) => f[g.replace(/\$grade$/, "$evalObjId")] === String(70 + i)) && !done.has(key) && !state.drop) {
      done.add(key); posts.push({ key, form: f });
      if (state.lose) throw Error("ECONNRESET");
    }
    const shows = r.method === "POST" && names[kind].some(([v]) => v === id), taken = done.has(key);
    const labels = ["Strongly Agree", "Agree", "Slightly Agree", "Slightly Disagree", "Disagree", "Strongly Disagree"], values = [1, 2, 3, 6, 5, 4];
    const form = shows && !taken ? `<table>${said[kind].map((q, i) => `<tr><td><span id="${I}objRptr_evalObjLbl_${i}">${q}</span><input type="hidden" name="${P}objRptr$ctl0${i}$evalObjId" value="${70 + i}" /></td><td>${labels.map((l, k) => `<input id="${I}objRptr_grade_${i}_${k}_${i}" type="radio" name="${grades[i]}" value="${values[k]}" /><label for="${I}objRptr_grade_${i}_${k}_${i}">${l}</label>`).join("")}</td></tr>`).join("")}</table>
      ${kind === "course" ? `<table id="${I}Table1">${["How often did you attend?", "How much did you study?", "How was the amount of work?"].map((q, i) => `<tr><td><span id="${I}lb_q${i + 1}">${q}</span></td><td><span id="${I}Label${i * 2 + 1}">Little</span></td><td><table id="${I}RadioButtonList${i + 1}"><tr>${[1, 2, 3, 4, 5].map((v) => `<td><input id="${I}RadioButtonList${i + 1}_${v - 1}" type="radio" name="${scales[i]}" value="${v}" /><label for="${I}RadioButtonList${i + 1}_${v - 1}">${v}</label></td>`).join("")}</tr></table></td><td><span id="${I}Label${i * 2 + 2}">A lot</span></td></tr>`).join("")}</table>` : ""}
      <textarea name="${P}rmrk" id="${I}rmrk"></textarea><input type="submit" name="${P}pstEvalBtn" value="Post Evaluation" />` : "";
    return `<html><body><form method="post"><input type="hidden" name="__EVENTTARGET" value="" /><input type="hidden" name="__VIEWSTATE" value="VS${kind}${shows ? id : ""}" />
      <select name="${field}" id="${I}x"><option value="">Choose ${kind === "course" ? "Course" : "Staff Member"}</option>${names[kind].map(([v, n]) => `<option ${v === id ? 'selected="selected" ' : ""}value="${v}">${n}</option>`).join("")}</select>
      <span id="${I}msgLbl">${taken ? "You have already evaluated this one." : ""}</span>${form}</form></body></html>`;
  };
  const transcript: FakePage = (r) => names.course.every(([v]) => done.has("course:" + v)) ? (typeof o.open === "function" ? o.open(r) : o.open || fixture("transcript"))
    : `<html><head><script>var m = "x";</script></head><body><form>Transcript<select disabled="disabled" name="${P}stdYrLst"><option value="0">Choose a study year</option><option value="2025">2025-2026</option></select><div><span id="${I}msgLbl">You have not evaluated the following Courses: Mathematics III, Electrical Circuits I</span></div></form></body></html>`;
  return { pages: { [evaluationPages.course]: page("course"), [evaluationPages.staff]: page("staff"), [urls.transcript]: transcript } as Record<string, FakePage>, done, posts, state };
}
