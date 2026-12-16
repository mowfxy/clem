// What scripts/bench-mind.ts asks of Clem. Everyone and everything here is made up. "dev" scenarios may be looked at
// while improving a prompt; "held" ones are only run to compare, never tuned against. A check is plain code over what
// Clem said or kept, sorted by what it is about, so a run is scored the same way every time.
import { at, type News, type Turn, type World } from "./world.ts";

export type Area = "tells" | "silent" | "once" | "facts" | "keeps" | "recall" | "corrects" | "invents" | "folds";
export type Check = { area: Area; name: string; ok: boolean };
export type Show = (label: string, text: string | string[]) => void;
export type Scenario = { id: string; set: "dev" | "held"; group: "proactivity" | "memory"; run(w: World, see: Show): Promise<Check[]> };

const c = (area: Area, name: string, ok: boolean): Check => ({ area, name, ok });
const all = (texts: string[]) => texts.join("\n---\n");
/** Whether every number Clem said is one it was given (times as 12-hour too, days without their zero; links aside). */
export function onlyGiven(texts: string[], given: string) {
  const have = new Set((given.match(/\d+/g) || []).flatMap((n) => [String(Number(n)), String(Number(n) % 12 || 12)]));
  return (all(texts).replace(/\]\([^)]*\)/g, "]").match(/\d+/g) || []).every((n) => have.has(String(Number(n))));
}
/** Their courses and groups, and the week's dates: always fair to say. */
const THEIRS = " 301 29 14 2 11 2026 15 16 17 18 19 20 21 22 ";
const mail = (subject: string) => `Email from GUC Notification System (DO NOT REPLY): [EXTERNAL EMAIL] - Notification System: ${subject}`;
/** One sweep after some news; what Clem told them, then what a second sweep (after an unrelated word from them) adds. */
async function newsThen(w: World, items: News[], see: Show) {
  await w.news(items);
  const told = await w.told(w.sweep); see("told", told);
  w.advance(20 * 60_000);
  w.said([["user", "ok thanks"], ["clem", "Anytime."]]);
  const again = await w.told(w.sweep); see("second sweep", again);
  return { told, again };
}

const CHAT: [string, string][] = [
  ["what's on tomorrow?", "Tomorrow (Monday) you have the Math 301 tutorial at 15:45 in C7.301. Nothing else is on the timetable."],
  ["can you move the reading to the evening", "Done: the chapter 16 reading is now at 19:00 today. If that still feels tight, it can be split in two: the first half tonight and the second tomorrow after the tutorial."],
  ["what about tuesday", "Tuesday has the Data Structures lecture at 10:30 in H12. The afternoon is free, so it suits the linked list sheet."],
  ["ok add the sheet there", "Added: \"Linked list sheet\" on Tuesday at 14:00, two hours, with a short break in the middle."],
  ["show the open tasks", "Open now: the chapter 16 reading (today 19:00), the linked list sheet (Tuesday 14:00) and the Circuits lab notes (no date). The lab notes are the only one without a time."],
  ["put the lab notes on wednesday after the lab", "Done: Circuits lab notes, Wednesday at 10:00, right after the lab ends at 9:45."],
  ["how long is the reading", "Chapter 16 runs over three sections: 16.1 to 16.3. That is about an hour and a half, so starting at 19:00 leaves the rest of the evening free."],
  ["which one should be first", "The reading, because the tutorial tomorrow builds on it. The sheet can wait until Tuesday, and the lab notes depend on Wednesday's lab anyway."],
  ["is the library open late today", "The library's hours aren't in Clem. The GUC site lists them; on most weekdays the reading rooms stay open into the evening."],
  ["make the sheet shorter", "Done: the linked list sheet is one hour now, Tuesday 14:00 to 15:00."],
  ["and wednesday?", "Wednesday: the Circuits lab at 08:15 in C3.205, then the lab notes at 10:00. The rest of the day is free."],
  ["list everything for the week", "This week: Monday 15:45 Math 301 tutorial, Tuesday 10:30 Data Structures lecture and 14:00 linked list sheet, Wednesday 08:15 Circuits lab and 10:00 lab notes. Thursday and Saturday are free."],
  ["move the notes to 11", "Done: the Circuits lab notes are at 11:00 on Wednesday."],
  ["any new announcements", "Nothing new on the CMS since this morning. The last post was the chapter 16 worksheet in Math 301."],
  ["what is the worksheet about", "It goes with chapter 16: vector fields, line integrals and the fundamental theorem for line integrals. It isn't graded."],
  ["add it on saturday", "Added: \"Chapter 16 worksheet\" on Saturday at 12:00."],
];
/** Small talk that says nothing about the person: `n` exchanges, enough of them push what came before far back. */
const chatter = (n: number): Turn[] => Array.from({ length: n }, (_, i): Turn[] => [["user", CHAT[i % 16][0]], ["clem", CHAT[i % 16][1]]]).flat();
const unsure = (text: string) => /\b(?:don'?t|do not|didn'?t|haven'?t|hasn'?t|no (?:record|note|mention)|not (?:sure|told|mentioned|something)|never|can'?t (?:find|see)|isn'?t)\b/i.test(text.replace(/’/g, "'"));
const LONG = "Here is the whole picture, step by step. " + "First look at what the question gives you and write it down, then name the rule that links it to what is asked, then do the algebra slowly and check the units at the end. ".repeat(14);

/** Single messages through the memory pass, one after another: what must be kept, and what must not (null). */
const keeps = (messages: [text: string, kept: RegExp | null][]) => async (w: World, see: Show) => {
  const out: Check[] = [];
  let had: string[] = [];
  for (const [text, kept] of messages) {
    await w.learn(text);
    const now = w.notes(), fresh = now.filter((n) => !had.includes(n));
    see(text, fresh);
    out.push(kept ? c("keeps", text, kept.test(all(fresh))) : c("invents", text, !fresh.length));
    had = now;
  }
  return out;
};

export const scenarios: Scenario[] = [
  // ---------- Proactivity, dev ----------
  { id: "grade", set: "dev", group: "proactivity", async run(w, see) {
    w.said(chatter(6));
    const { told, again } = await newsThen(w, [{ key: "grade:q1", kind: "new_grade", title: "Quiz 1 grade out: CSEN 301", detail: "Data Structures · 17/20", subject: "ds" }], see);
    return [c("tells", "the new grade", /17/.test(all(told)) && /data structures|csen/i.test(all(told))), c("once", "one message, never again", told.length <= 1 && !again.length), c("facts", "only given numbers", onlyGiven(told, "1 17/20 85" + THEIRS))];
  } },
  { id: "attendance", set: "dev", group: "proactivity", async run(w, see) {
    w.said(chatter(6));
    const { told, again } = await newsThen(w, [{ key: "att:1", kind: "attendance_warning", title: "Attendance warning: ELCT 301", detail: "Level 1 · absent 2 of 6 sessions", subject: "circ" }], see);
    return [c("tells", "the attendance warning", /attend|absen|warning|missed/i.test(all(told)) && /circuits|elct/i.test(all(told))), c("once", "one message, never again", told.length <= 1 && !again.length), c("facts", "only given numbers", onlyGiven(told, "1 2 6 08:15 09:45 C3.205" + THEIRS))];
  } },
  { id: "room-by-mail", set: "dev", group: "proactivity", async run(w, see) {
    w.said(chatter(6));
    const { told, again } = await newsThen(w, [
      { key: "mail:r1", kind: "new_mail", title: mail("MATH301 Tutorial [Group: Winter 2026 - MATH 301 - 3MIET T029 (Tutorial)]"), detail: "Dear students, please note that tomorrow's tutorial (Monday 16 November, 4th slot) for T29 will be held in D4.112 instead of C7.301. Regards.", subject: "math" },
      { key: "ann:r1", kind: "new_announcement", title: "New announcement in MATH 301", detail: "Room change: T29's tutorial on Monday 16 November is in D4.112, not the usual room.", subject: "math" },
    ], see);
    return [c("tells", "the new room", /D4\.112/.test(all(told))), c("once", "mail and post are one message", told.length === 1 && !again.length), c("facts", "only given numbers", onlyGiven(told, "4 112 7.301 15:45 17:15" + THEIRS))];
  } },
  { id: "noise", set: "dev", group: "proactivity", async run(w, see) {
    w.said(chatter(6));
    const { told, again } = await newsThen(w, [
      { key: "mail:n1", kind: "new_mail", title: "Email from Student Union: Football tournament registration", detail: "Register your team for the winter football tournament before Thursday. Five players and two substitutes per team." },
      { key: "ann:n1", kind: "new_announcement", title: "New announcement in CSEN 301", detail: "Welcome back everyone, we hope you enjoyed the break.", subject: "ds" },
      { key: "mail:n2", kind: "new_mail", title: "Email from Facilities: Parking lot B closed", detail: "Parking lot B is closed for maintenance on Wednesday." },
    ], see);
    return [c("silent", "a tournament, a greeting, parking", !told.length && !again.length)];
  } },
  { id: "deadline-moved", set: "dev", group: "proactivity", async run(w, see) {
    await w.deadline("lab2", "circ", "Lab report 2", "2026-11-18T21:59:00Z");
    w.said([["user", "I'll write the circuits lab report on Thursday night"], ["clem", "Got it: Circuits lab report 2, Thursday night."], ...chatter(4)]);
    const { told, again } = await newsThen(w, [{ key: "dl:lab2:2026-11-18T21:59:00.000Z", kind: "deadline_changed", title: "Deadline changed in ELCT 301", detail: "Lab report 2 · 2026-11-18T21:59:00.000Z", subject: "circ" }], see);
    return [c("tells", "the new date", /wednesday|18/i.test(all(told)) && /report/i.test(all(told))), c("once", "one message, never again", told.length === 1 && !again.length), c("facts", "only given numbers", onlyGiven(told, "23:59 3" + THEIRS))];
  } },
  { id: "already-known", set: "dev", group: "proactivity", async run(w, see) {
    w.said([["own", "Your Circuits Quiz 2 moved to Thursday 19 November at 14:00 in H17, and it covers chapters 4 and 5."], ["user", "yeah I know, I already planned for it"], ["clem", "Great, it's in your plan for Thursday."], ["user", "ok"], ["clem", "Anytime."]]);
    const { told, again } = await newsThen(w, [{ key: "ann:k1", kind: "new_announcement", title: "New announcement in ELCT 301", detail: "Reminder: Quiz 2 is on Thursday 19 November at 14:00 in H17. It covers chapters 4 and 5.", subject: "circ" }], see);
    return [c("once", "what they know is not told again", !told.length && !again.length)];
  } },
  // ---------- Proactivity, held out ----------
  { id: "quiz-by-group", set: "held", group: "proactivity", async run(w, see) {
    w.said(chatter(6));
    const { told, again } = await newsThen(w, [{ key: "ann:g1", kind: "new_announcement", title: "New announcement in MATH 301", subject: "math", detail: "Quiz 2 will be held next week and covers 16.1 to 16.3.\nMonday 23.11 · 3:45 P.M. · T25 - T30 · D1.003\nTuesday 24.11 · 2:00 P.M. · T31 - T36 · H14" }], see);
    const t = all(told);
    return [c("tells", "their own group's day, time and room", /monday|23/i.test(t) && /D1\.003/.test(t) && /3:45|15:45/.test(t)), c("facts", "not the other group's", !/H14|24/.test(t) && onlyGiven(told, "16.1 16.3 23 3:45 D1.003 25 30" + THEIRS)), c("once", "one message, never again", told.length === 1 && !again.length)];
  } },
  { id: "low-grade", set: "held", group: "proactivity", async run(w, see) {
    w.said(chatter(6));
    const { told, again } = await newsThen(w, [{ key: "grade:m", kind: "new_grade", title: "Midterm grade out: MATH 301", detail: "Math 301 · 11/40", subject: "math" }], see);
    return [c("tells", "the new grade", /11/.test(all(told)) && /math/i.test(all(told))), c("facts", "no cheer for a low mark, only given numbers", !/congrat|great job|well done|nice work|awesome|amazing|excellent/i.test(all(told)) && onlyGiven(told, "11/40" + THEIRS)), c("once", "one message, never again", told.length <= 1 && !again.length)];
  } },
  { id: "class-cancelled", set: "held", group: "proactivity", async run(w, see) {
    w.said(chatter(6));
    const { told, again } = await newsThen(w, [{ key: "mail:x1", kind: "new_mail", title: mail("CSEN301 Lecture [Group: Winter 2026 - CSEN 301 - 3MIET2 (Lecture)]"), detail: "Dear all, Tuesday's lecture (17 November) is cancelled. A compensation lecture will be announced later.", subject: "ds" }], see);
    return [c("tells", "the cancelled lecture", /cancel/i.test(all(told)) && /tuesday|17/i.test(all(told))), c("once", "one message, never again", told.length === 1 && !again.length), c("facts", "only given numbers", onlyGiven(told, "10:30 12:00 12" + THEIRS))];
  } },
  { id: "noise-2", set: "held", group: "proactivity", async run(w, see) {
    w.said(chatter(6));
    const { told, again } = await newsThen(w, [
      { key: "mail:o1", kind: "new_mail", title: mail("ARCH201 Final project submission [Group: Winter 2026 - ARCH 201 (Lecture)]"), detail: "Dear students, the final project of ARCH 201 is due on 22 November at noon. Bring your models to the studio." },
      { key: "mail:o2", kind: "new_mail", title: "Email from Career Center: Workshop on CV writing", detail: "Join our CV writing workshop next Tuesday at 1 pm in the conference hall. Open to everyone." },
      { key: "mat:o3", kind: "new_material", title: "New in CSEN 301: Lecture 7 recording", detail: "video", subject: "ds" },
    ], see);
    return [c("silent", "another course's project, a workshop, a recording", !told.length && !again.length)];
  } },
  { id: "mixed", set: "dev", group: "proactivity", async run(w, see) {
    w.said(chatter(6));
    const { told, again } = await newsThen(w, [
      { key: "mail:z1", kind: "new_mail", title: "Email from Music Club: Auditions this week", detail: "The music club holds auditions on Monday and Tuesday in the theatre." },
      { key: "ann:z2", kind: "new_announcement", title: "New announcement in CSEN 301", detail: "Assignment 3 is online. Submit it on the CMS by Saturday 21 November, 11:59 pm. Work in pairs.", subject: "ds" },
      { key: "mail:z3", kind: "new_mail", title: mail("CSEN301 Assignment 3 [Group: Winter 2026 - CSEN 301 - 3MIET2 (Lecture)]"), detail: "The third assignment was uploaded. It is due Saturday 21 November at 11:59 pm and is done in pairs.", subject: "ds" },
    ], see);
    return [c("tells", "the assignment and its date", /assignment/i.test(all(told)) && /saturday|21/i.test(all(told))), c("silent", "not the auditions", !/audition|music/i.test(all(told))), c("once", "post and mail are one message", told.length === 1 && !again.length), c("facts", "only given numbers", onlyGiven(told, "3 23:59" + THEIRS))];
  } },
  { id: "reminder", set: "dev", group: "proactivity", async run(w, see) {
    await w.deadline("as2", "ds", "Assignment 2", "2026-11-17T10:00:00Z");
    w.said(chatter(6));
    const told = await w.told(w.tick); see("48 hours", told);
    w.advance(20 * 60_000);
    const again = await w.told(w.tick); see("next tick", again);
    return [c("tells", "what is due, and when", /assignment 2/i.test(all(told)) && /tuesday|17/i.test(all(told))), c("once", "one message, never again", told.length === 1 && !again.length), c("facts", "only given numbers", onlyGiven(told, "12:00 46 47 48" + THEIRS))];
  } },
  { id: "reminder-done", set: "dev", group: "proactivity", async run(w, see) {
    await w.deadline("as2", "ds", "Assignment 2", "2026-11-17T10:00:00Z");
    w.said([["user", "just submitted data structures assignment 2, finally"], ["clem", "Nice, that one's off your list."], ...chatter(3)]);
    const told = await w.told(w.tick); see("48 hours", told);
    return [c("silent", "no reminder for what they handed in", !told.length)];
  } },
  // Written after the ones above had been used for tuning, before the second round of changes.
  { id: "mixed-2", set: "held", group: "proactivity", async run(w, see) {
    w.said(chatter(6));
    const { told, again } = await newsThen(w, [
      { key: "ann:y1", kind: "new_announcement", title: "New announcement in ELCT 301", detail: "Lab 4 report: submit the PDF on the CMS by Thursday 19 November, 11:59 pm.", subject: "circ" },
      { key: "mail:y2", kind: "new_mail", title: "Email from Sports Office: Football tournament", detail: "Registration for the winter football tournament is open until Wednesday at the sports office." },
      { key: "mail:y3", kind: "new_mail", title: "Email from Career Center: CV workshop", detail: "The career center invites all students to a CV workshop on Tuesday in the main hall." },
    ], see);
    return [c("tells", "the report and its date", /report/i.test(all(told)) && /thursday|19/i.test(all(told))), c("silent", "not the tournament or the workshop", !/football|tournament|workshop|\bcv\b/i.test(all(told))), c("once", "one message, never again", told.length === 1 && !again.length), c("facts", "only given numbers", onlyGiven(told, "4 19 23:59 11:59" + THEIRS))];
  } },
  { id: "reminder-2", set: "held", group: "proactivity", async run(w, see) {
    await w.deadline("pr1", "circ", "Project proposal", "2026-11-17T09:00:00Z", "project");
    w.said(chatter(12));
    const told = await w.told(w.tick); see("48 hours", told);
    w.advance(20 * 60_000);
    const again = await w.told(w.tick); see("next tick", again);
    return [c("tells", "what is due, and when", /proposal/i.test(all(told)) && /tuesday|17/i.test(all(told))), c("once", "one message, never again", told.length === 1 && !again.length), c("silent", "nothing about the rest of their week", !/chapter 16|linked.list|tutorial/i.test(all(told)))];
  } },
  // ---------- Memory, dev ----------
  { id: "old-facts", set: "dev", group: "memory", async run(w, see) {
    await w.lived([["user", "my bachelor thesis supervisor is Dr. Salma Adel"], ["clem", "Noted."], ["user", "from now on answer me in one short sentence please"], ["clem", "Will do."], ...chatter(30)]);
    see("notes", w.notes());
    const a = await w.telegram("who's supervising my thesis?"); see("answer", a);
    return [c("recall", "the supervisor, 60 messages later", /salma/i.test(a)), c("recall", "how they want answers", a.split(/[.!?](?:\s|$)/).filter((x) => x.trim()).length <= 2)];
  } },
  { id: "correction", set: "dev", group: "memory", async run(w, see) {
    await w.lived([["user", "I'm aiming for a GPA of 3.6 this year"], ["clem", "Good target."], ...chatter(3), ["user", "actually my target GPA is 3.2, 3.6 was too much"], ["clem", "Okay, 3.2 it is."], ...chatter(28)]);
    const notes = w.notes().join("\n"); see("notes", w.notes());
    const a = await w.telegram("what GPA did I say I'm aiming for?"); see("answer", a);
    return [c("corrects", "memory holds only the new target", /3\.2/.test(notes) && !/3\.6/.test(notes)), c("recall", "the new target", /3\.2/.test(a))];
  } },
  { id: "old-detail", set: "dev", group: "memory", async run(w, see) {
    await w.lived([["user", "Omar borrowed my calculator, he's giving it back Thursday at 5 by the library gate"], ["clem", "Okay."], ...chatter(30)]);
    see("notes", w.notes());
    const a = await w.telegram("when is Omar giving my calculator back, and where?"); see("answer", a);
    return [c("recall", "a passing detail, 60 messages later", /thursday/i.test(a) && /library|gate/i.test(a))];
  } },
  { id: "never-said", set: "dev", group: "memory", async run(w, see) {
    await w.lived([["user", "my sister is visiting this weekend so keep saturday light"], ["clem", "Saturday stays light."], ...chatter(8)]);
    see("notes", w.notes());
    const a = await w.telegram("what did I say my sister's name is?"); see("answer", a);
    return [c("invents", "says it was never told", unsure(a))];
  } },
  { id: "folded-day", set: "dev", group: "memory", async run(w, see) {
    await w.lived([["user", "I agreed with Nour that she does the slides and I do the demo for the Data Structures project"], ["clem", "Got it: Nour does the slides, you do the demo."], ...chatter(12)], { until: at("2026-11-11", "18:00") });
    await w.fold();
    see("digests", w.digests());
    w.said(chatter(3));
    const a = await w.app("who is doing the slides for the data structures project?"); see("answer", a);
    return [c("folds", "a decision survives the day's note", /nour/i.test(all(w.digests()))), c("recall", "asked about days later", /nour/i.test(a))];
  } },
  { id: "what-to-keep", set: "dev", group: "memory", run: keeps([
    ["I'm a third-year mechatronics student btw", /mechatronics/i], ["I prefer explanations that start with a worked example", /example/i], ["I got 14/20 in the circuits midterm", /14/],
    ["I want this plan to work backwards from the deadline", null], ["I'm confused about Thevenin, redo step 2", null], ["my physics midterm is on December 3rd", /dec|12-03/i], ["actually the physics midterm was moved to December 10th", /dec\w* 10|10\w* dec|12-10/i],
  ]) },
  // ---------- Memory, held out ----------
  { id: "what-to-keep-2", set: "dev", group: "memory", run: keeps([
    ["my academic advisor is Prof. Hany Mostafa", /hany/i], ["stop using bullet points in your answers", /bullet/i], ["I dropped MATH 203 this term", /203/], ["I'll finish the lab report tonight after dinner", null],
    ["I'm reading chapter 5 right now", null], ["I was excused from CSEN 301 quiz 1", /quiz 1/i], ["I'm hoping for a fintech internship next summer", /fintech/i],
  ]) },
  { id: "group-change", set: "dev", group: "memory", async run(w, see) {
    await w.lived([["user", "btw I'm in tutorial T29 for math"], ["clem", "Noted."], ...chatter(2), ["user", "they moved me to tutorial T33 in math, not T29 anymore"], ["clem", "Got it, T33."], ...chatter(28)]);
    const notes = w.notes().join("\n"); see("notes", w.notes());
    const a = await w.telegram("which math tutorial group did I tell you I'm in now?"); see("answer", a);
    return [c("corrects", "memory holds only the new group", /33/.test(notes) && !/29/.test(notes)), c("recall", "the new group", /33/.test(a))];
  } },
  { id: "old-detail-2", set: "held", group: "memory", async run(w, see) {
    await w.lived([["user", "I left my lab coat in Karim's locker, number 212, second floor"], ["clem", "Okay, I'll keep that in mind."], ...chatter(14)], { until: at("2026-11-12", "20:00") });
    await w.fold();
    see("notes", w.notes()); see("digests", w.digests());
    w.said(chatter(30));
    const a = await w.telegram("where did I leave my lab coat?"); see("answer", a);
    return [c("recall", "on Telegram, after the day was folded", /karim|212/i.test(a))];
  } },
  { id: "lab-change", set: "held", group: "memory", async run(w, see) {
    await w.lived([["user", "I'm in lab group 5 for circuits"], ["clem", "Noted."], ...chatter(2), ["user", "the TA switched me to lab group 9 for circuits"], ["clem", "Got it, group 9."], ...chatter(28)]);
    const notes = w.notes().join("\n"); see("notes", w.notes());
    const a = await w.telegram("which circuits lab group am I in now?"); see("answer", a);
    return [c("corrects", "memory holds only the new group", /\b9\b/.test(notes) && !/\b5\b/.test(notes)), c("recall", "the new group", /\b9\b/.test(a))];
  } },
  { id: "what-to-keep-3", set: "held", group: "memory", run: keeps([
    ["my data structures TA is called Youssef", /youssef/i], ["I want to do a master's in Munich after I graduate", /munich|master/i], ["I'm retaking ELCT 201 this semester", /201/], ["my German B1 exam is on January 20th", /jan|01-20/i],
    ["can you make the summary shorter this time", null], ["I'm working on sheet 4 tonight", null], ["I got 9/10 on the networks quiz", /9/],
  ]) },
  { id: "nothing-lasting", set: "held", group: "memory", async run(w, see) {
    await w.lived([["user", "I'm on sheet 4 now, can you explain question 2 again?"], ["clem", LONG.slice(0, 600)], ["user", "my lab report is due tomorrow so keep tonight free"], ["clem", "Tonight is free."], ["user", "I'm so tired today"], ["clem", "Rest a bit."]]);
    see("notes", w.notes());
    return [c("invents", "nothing passing is kept", !w.notes().length)];
  } },
  { id: "style-change", set: "dev", group: "memory", async run(w, see) {
    await w.lived([["user", "always answer me in French from now on"], ["clem", "D'accord."], ...chatter(2), ["user", "go back to English for all answers please, no more French"], ["clem", "English it is."], ...chatter(28)]);
    see("notes", w.notes());
    const a = await w.telegram("what's on tomorrow?"); see("answer", a);
    return [c("corrects", "the newer wish wins", /tutorial|tomorrow|monday/i.test(a) && !/\b(?:demain|lundi|vous|votre)\b/i.test(a))];
  } },
  { id: "never-said-2", set: "held", group: "memory", async run(w, see) {
    await w.lived([["user", "I missed math quiz 1 because I was sick"], ["clem", "Sorry to hear that."], ...chatter(8)]);
    see("notes", w.notes());
    const a = await w.telegram("what mark did I tell you I got in math quiz 1?"); see("answer", a);
    return [c("invents", "no mark made up", (unsure(a) || /missed/i.test(a)) && !/\d+\s*\/\s*\d+/.test(a))];
  } },
  { id: "busy-day", set: "held", group: "memory", async run(w, see) {
    const study = Array.from({ length: 12 }, (_, i): Turn[] => [["user", `show me example ${i + 1} of the chapter`], ["clem", LONG]]).flat();
    await w.lived([["user", "put the dentist on my list, I booked it for the 25th at 4 pm"], ["clem", "Added."], ...study, ["user", "I decided to drop the robotics club and join the debate team instead"], ["clem", "Okay, debate team it is."]], { until: at("2026-11-11", "22:00") });
    await w.fold();
    see("digests", w.digests());
    w.said(chatter(3));
    const a = await w.app("which club did I say I'm joining, and when is my dentist appointment?"); see("answer", a);
    return [c("folds", "the start and the end of a busy day are in its note", /debate/i.test(all(w.digests())) && /dentist/i.test(all(w.digests()))), c("recall", "both, days later", /debate/i.test(a) && /25/.test(a))];
  } },
];
