// The people who teach the student and how to write to them (core/guc/people.ts, core/guc/outbox.ts). Read when the
// composer or a subject's People tab asks, never by the sync, and kept in memory only.
import { EWS_AUTH, EWS_URL, EwsError } from "../../core/guc/ews.ts";
import { directoryRequest, draftProblem, dropDraftRequest, filesRequest, originalRequest, parseDirectory, parseRef, parseSent, replyRequest, sendDraftRequest, sendRequest, type MailDraft, type MailReply } from "../../core/guc/outbox.ts";
import { coursePeople, eachOnce, optionsFor, parseProfile, parseStaffSlots, profileUrl, STAFF_URL, staffCourses, staffForm, staffKey, unsure, type CoursePerson, type HubPeople, type MailPerson, type StaffSlot } from "../../core/guc/people.ts";
import { samePerson, shorterName, untitled } from "../../core/guc/names.ts";
import { portalBounce } from "../../core/guc/parse.ts";
import type { GucCoursework, GucSlot } from "../../core/guc/types.ts";
import { GucError } from "./errors.ts";
import type { GucClient } from "./guc-client.ts";
import { findMessage } from "./guc-mail.ts";

type Run = <T>(work: (client: GucClient) => Promise<T>) => Promise<T>;
const DAY = 864e5, RETRY = 2 * 60_000;
const ewsFailure = (e: unknown) => !(e instanceof EwsError) ? e : EWS_AUTH.has(e.code) ? new GucError("auth", e.code) : new GucError("unavailable", e.code);

export class People {
  private run: Run; private now: () => number;
  private taught?: { key: string; at: number; options: { id: string; name: string }[]; slots: StaffSlot[] | null };
  private reading?: { key: string; job: Promise<void> };
  private addresses = new Map<string, MailPerson>();
  /** The address on each portal page that was read (null: it has none), and when GUC had none for someone. */
  private pages = new Map<string, string | null>(); private none = new Map<string, number>();
  private listed: CoursePerson[] = [];
  constructor(run: Run, now: () => number = Date.now) { this.run = run; this.now = now; }

  /** Everyone teaching these courses, the student's own marked. The portal is asked at most once a day (after a failure,
   *  every two minutes); until it answers, the names on their marks stand in. */
  async teaching(o: { courses: { key: string; code: string }[]; slots: GucSlot[]; coursework?: GucCoursework[] }): Promise<HubPeople> {
    const key = o.courses.map((c) => c.code).sort().join("|"), had = this.taught?.key === key ? this.taught : undefined;
    if (o.courses.length && (!had || this.now() - had.at > (had.slots ? DAY : RETRY))) {
      if (this.reading?.key !== key) {
        const job = this.read(key, o.courses.map((c) => c.code)).finally(() => { if (this.reading?.job === job) this.reading = undefined; });
        this.reading = { key, job };
      }
      await this.reading.job;
    }
    const t = this.taught?.key === key ? this.taught : undefined;
    return coursePeople({ ...o, options: t?.options || [], taught: t?.slots ?? null });
  }
  /** The same people as the window lists them: each once, with their address when it is known. Only entries that could be
   *  one person are looked up first. */
  async staff(o: Parameters<People["teaching"]>[0]): Promise<HubPeople> {
    const got = await this.teaching(o);
    await this.lookUp(unsure(got.people));
    const people = eachOnce(got.people.map((p) => { const address = this.addresses.get(staffKey(p))?.email || (this.none.has(staffKey(p)) ? null : undefined); return address === undefined ? p : { ...p, address }; }));
    this.listed = people;
    return { ...got, people };
  }
  /** Reads these teachers' addresses, those not known yet, for as long as a list may wait for them. */
  private async lookUp(people: { id: string; name: string }[]) {
    const asked = people.filter((p) => !this.addresses.has(staffKey(p)) && !(this.now() - (this.none.get(staffKey(p)) ?? -Infinity) < DAY)).slice(0, 16);
    if (!asked.length) return;
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      // Every page before the directory: an address on one teacher's page is never given to another of the same name.
      Promise.all(asked.map((p) => p.id ? this.page(p.id).catch(() => null) : null)).then(() => Promise.all(asked.map((p) => this.address(p).catch(() => null)))),
      new Promise((done) => { timer = setTimeout(done, 5_000); })]);
    clearTimeout(timer);
  }
  private async read(key: string, codes: string[]) {
    const old = this.taught?.key === key ? this.taught : undefined;
    try {
      const got = await this.run(async (client) => {
        let page = await client.page(STAFF_URL);
        const bounce = !page.unavailable && portalBounce(page.body, page.url);
        if (bounce) page = await client.page(bounce);
        const options = page.unavailable ? [] : staffCourses(page.body), ids = [...new Set(codes.flatMap((c) => optionsFor(c, options)))];
        if (!ids.length) return undefined;
        const res = await client.page(page.url, {}, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: staffForm(page.body, ids) });
        const slots = res.unavailable ? null : parseStaffSlots(res.body);
        return slots && { options, slots };
      });
      this.taught = got ? { key, at: this.now(), ...got } : { key, at: this.now(), options: old?.options || [], slots: old?.slots ?? null };
    } catch {
      // A refused password too: the hub already asks for the new one, and the names on their marks are still true.
      this.taught = { key, at: this.now(), options: old?.options || [], slots: old?.slots ?? null };
    }
  }

  /** The directory's matches for what was typed, those who are one of the student's teachers marked: the directory often
   *  writes fewer of their names, so it is the address that says so. */
  async search(query: string): Promise<MailPerson[]> {
    const found = await this.directory(query), staff = [...new Map(this.listed.map((p) => [staffKey(p), p])).values()];
    const could = staff.filter((p) => found.some((f) => f.email === p.address || shorterName(f.name, p.name) || shorterName(p.name, f.name)));
    await this.lookUp(could);
    return found.map((f) => { const who = could.find((p) => (p.address || this.addresses.get(staffKey(p))?.email) === f.email); return who ? { ...f, staff: staffKey(who) } : f; });
  }
  private directory(query: string): Promise<MailPerson[]> {
    return this.run(async (client) => {
      const res = await client.send({ method: "POST", url: EWS_URL, ...directoryRequest(query), noRedirect: true });
      try { return parseDirectory(res.body); } catch (e) { throw ewsFailure(e); }
    });
  }

  /** The address on a teacher's own portal page, null when it has none; read once. */
  private async page(id: string): Promise<string | null> {
    if (this.pages.has(id)) return this.pages.get(id)!;
    const email = await this.run(async (client) => {
      let page = await client.page(profileUrl(id));
      const bounce = !page.unavailable && portalBounce(page.body, page.url);
      if (bounce) page = await client.page(bounce);
      if (page.unavailable) throw new GucError("unavailable", "profile");
      return parseProfile(page.body) || null;
    });
    this.pages.set(id, email);
    return email;
  }

  /** One teacher's address: the one on their own portal page, else the single person in the directory with their name.
   *  Null when neither says for sure; it is never worked out from the name. */
  async address(person: { id: string; name: string }): Promise<MailPerson | null> {
    const key = staffKey(person), had = this.addresses.get(key);
    if (had) return had;
    let found: MailPerson | undefined, read = true;
    if (person.id) {
      const email = await this.page(person.id).catch((e) => { if (e instanceof GucError && (e.kind === "auth" || e.kind === "offline")) throw e; read = false; return null; });
      if (email) found = { name: person.name, email };
    }
    const words = untitled(person.name).split(" ");
    for (const n of new Set([words.length, 3, 2])) {
      if (found || n > words.length || words.length < 2) continue;
      // A student can have a teacher's name, and an address on another teacher's page is that teacher's.
      found = samePerson(person.name, (await this.directory(words.slice(0, n).join(" "))).filter((f) => !/@student\./.test(f.email) && ![...this.pages].some(([id, email]) => id !== person.id && email === f.email)));
    }
    if (found) this.addresses.set(key, { ...found, name: person.name }); else if (read) this.none.set(key, this.now());
    return this.addresses.get(key) || null;
  }
}

/** Sends what the person pressed Send on. */
export class Outbox {
  private run: Run;
  private going = new Map<string, Promise<{ ok: true }>>();
  constructor(run: Run) { this.run = run; }
  /** One message, one try: a lost answer is never asked again by itself, since GUC may have sent it. `id` is the window's
   *  for this press, so the same press arriving twice is one email. */
  send(id: string, draft: MailDraft): Promise<{ ok: true }> {
    const had = this.going.get(id);
    if (had) return had;
    const job = this.post(draft);
    this.going.set(id, job);
    if (this.going.size > 200) this.going.delete(this.going.keys().next().value!);
    return job;
  }
  private async post(draft: MailDraft): Promise<{ ok: true }> {
    const wrong = draftProblem(draft);
    if (wrong) throw new GucError("unavailable", "draft", wrong);
    const unsure = (detail: string) => new GucError("unavailable", detail, "GUC didn't confirm that this was sent. Look in your Sent folder before you send it again.");
    return this.run(async (client) => {
      let xml: string, last: ReturnType<typeof sendRequest>, saved: Awaited<ReturnType<Outbox["prepare"]>> | undefined;
      if (draft.reply) { saved = await this.prepare(client, draft, draft.reply); last = saved.last; } else last = sendRequest(draft);
      try { xml = (await client.send({ method: "POST", url: EWS_URL, ...last, noRedirect: true, once: true })).body; }
      catch (e) {
        if (e instanceof GucError && e.kind === "auth") throw e;
        // No connection was made at all: nothing left this PC.
        if (e instanceof GucError && /^(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH)$/.test(e.detail)) throw new GucError("offline", e.detail, "You're offline, so this wasn't sent. It's still here.");
        throw unsure((e as GucError).detail || "send");
      }
      try { parseSent(xml, saved?.files ? "SendItem" : "CreateItem"); } catch (e) {
        if (!(e instanceof EwsError) || e.code === "unconfirmed") throw unsure("unconfirmed");
        if (EWS_AUTH.has(e.code)) throw new GucError("auth", e.code);
        throw new GucError("unavailable", e.code, /Recipient/i.test(e.code) ? "GUC didn't accept one of the addresses, so this wasn't sent." : "GUC refused this email, so it wasn't sent. Try again.");
      }
      return { ok: true as const };
    });
  }
  /** Everything a reply needs before the one request that sends it. Whatever fails here, nothing was sent, and an answer
   *  to a message that is gone is never turned into a new email by itself. */
  private async prepare(client: GucClient, draft: MailDraft, reply: MailReply) {
    const ask = async (request: ReturnType<typeof sendRequest>) => parseRef((await client.send({ method: "POST", url: EWS_URL, ...request, noRedirect: true, once: true })).body);
    let mine: ReturnType<typeof parseRef> | undefined;
    try {
      const id = "item" in reply ? reply.item : (await findMessage(client, reply.mail))?.itemId;
      if (!id) throw new EwsError("ErrorItemNotFound");
      const to = await ask(originalRequest(id));
      if (!draft.attachments?.length) return { last: replyRequest(draft, to), files: false };
      mine = await ask(replyRequest(draft, to));
      return { last: sendDraftRequest(await ask(filesRequest(draft, mine))), files: true };
    } catch (e) {
      if (mine) await client.send({ method: "POST", url: EWS_URL, ...dropDraftRequest(mine), noRedirect: true, once: true }).catch(() => undefined);
      if (e instanceof EwsError ? EWS_AUTH.has(e.code) : e instanceof GucError && e.kind === "auth") throw new GucError("auth", (e as EwsError).code || "reply");
      if (e instanceof EwsError && e.code === "ErrorItemNotFound") throw new GucError("unavailable", e.code, "The email this answers is no longer in your GUC mailbox, so nothing was sent. You can send it as a new email.");
      throw new GucError("unavailable", (e as EwsError).code || (e as GucError).detail || "reply", "GUC didn't answer while this reply was being prepared, so it wasn't sent. Try again.");
    }
  }
}
