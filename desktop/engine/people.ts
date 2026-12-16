// The people who teach the student and how to write to them (core/guc/people.ts, core/guc/outbox.ts). Read when the
// composer or a subject's People tab asks, never by the sync, and kept in memory only.
import { EWS_AUTH, EWS_URL, EwsError } from "../../core/guc/ews.ts";
import { directoryRequest, draftProblem, parseDirectory, parseSent, sendRequest, type MailDraft } from "../../core/guc/outbox.ts";
import { coursePeople, optionsFor, parseProfile, parseStaffSlots, profileUrl, STAFF_URL, staffCourses, staffForm, type HubPeople, type MailPerson, type StaffSlot } from "../../core/guc/people.ts";
import { samePerson } from "../../core/guc/names.ts";
import { portalBounce } from "../../core/guc/parse.ts";
import type { GucCoursework, GucSlot } from "../../core/guc/types.ts";
import { GucError } from "./errors.ts";
import type { GucClient } from "./guc-client.ts";

type Run = <T>(work: (client: GucClient) => Promise<T>) => Promise<T>;
const DAY = 864e5, RETRY = 2 * 60_000;
const ewsFailure = (e: unknown) => !(e instanceof EwsError) ? e : EWS_AUTH.has(e.code) ? new GucError("auth", e.code) : new GucError("unavailable", e.code);

export class People {
  private run: Run; private now: () => number;
  private taught?: { key: string; at: number; options: { id: string; name: string }[]; slots: StaffSlot[] | null };
  private reading?: { key: string; job: Promise<void> };
  private addresses = new Map<string, MailPerson>();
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

  /** The directory's matches for what was typed. */
  search(query: string): Promise<MailPerson[]> {
    return this.run(async (client) => {
      const res = await client.send({ method: "POST", url: EWS_URL, ...directoryRequest(query), noRedirect: true });
      try { return parseDirectory(res.body); } catch (e) { throw ewsFailure(e); }
    });
  }

  /** One teacher's address: the one on their own portal page, else the single person in the directory with their name.
   *  Null when neither says for sure; it is never worked out from the name. */
  async address(person: { id: string; name: string }): Promise<MailPerson | null> {
    const key = person.id || person.name, had = this.addresses.get(key);
    if (had) return had;
    let found: MailPerson | undefined;
    if (person.id) {
      const email = await this.run(async (client) => {
        let page = await client.page(profileUrl(person.id));
        const bounce = !page.unavailable && portalBounce(page.body, page.url);
        if (bounce) page = await client.page(bounce);
        return page.unavailable ? undefined : parseProfile(page.body);
      }).catch((e) => { if (e instanceof GucError && (e.kind === "auth" || e.kind === "offline")) throw e; return undefined; });
      if (email) found = { name: person.name, email };
    }
    const words = person.name.replace(/^(dr|prof|eng)\.?\s+/i, "").split(/\s+/);
    for (const n of [words.length, 3, 2]) {
      if (found || n > words.length || (n === words.length && words.length < 2)) continue;
      found = samePerson(person.name, await this.search(words.slice(0, n).join(" ")));
    }
    if (found) this.addresses.set(key, { ...found, name: person.name });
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
      let xml: string;
      try { xml = (await client.send({ method: "POST", url: EWS_URL, ...sendRequest(draft), noRedirect: true, once: true })).body; }
      catch (e) {
        if (e instanceof GucError && e.kind === "auth") throw e;
        // No connection was made at all: nothing left this PC.
        if (e instanceof GucError && /^(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH)$/.test(e.detail)) throw new GucError("offline", e.detail, "You're offline, so this wasn't sent. It's still here.");
        throw unsure((e as GucError).detail || "send");
      }
      try { parseSent(xml); } catch (e) {
        if (!(e instanceof EwsError) || e.code === "unconfirmed") throw unsure("unconfirmed");
        if (EWS_AUTH.has(e.code)) throw new GucError("auth", e.code);
        throw new GucError("unavailable", e.code, /Recipient/i.test(e.code) ? "GUC didn't accept one of the addresses, so this wasn't sent." : "GUC refused this email, so it wasn't sent. Try again.");
      }
      return { ok: true as const };
    });
  }
}
