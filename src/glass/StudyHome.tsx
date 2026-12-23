import { useEffect, useMemo, useState } from 'react';
import type { Chat, Space, StudySet } from '../../core/types';
import { localDay, type SpacePlan } from '../../core/plans';
import { dueBySubject } from '../../core/study-due';
import { addDays, cairo, hubPath, relativeDue, WEEK_DAYS, type HubDeadline, type HubGrade, type HubOverview, type HubSchedule, type HubTerm } from '../../core/guc/hub';
import type { GucSlot } from '../../core/guc/types';
import { desktop } from '../desktop/bridge';
import { useGuc } from '../guc/useGuc';
import { Icon } from '../Icons';
import { shortWhen } from '../ui/when';
import { TodayPlan } from './TodayPlan';
import type { SpaceTab } from '../space/SpacePage';

/** Home: small panels that each answer one question: what to do today, where to be, what is due, what changed on GUC, what to review,
 *  when the next exam is, and which chat to pick up. All of it comes from the person's own GUC sync, subjects, plans,
 *  cards and chats; a panel with nothing to show says so in a line. */
const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
const KIND: Record<string, string> = { quiz: 'Quiz', exam: 'Exam', assignment: 'Assignment', 'in-class': 'In class', lab: 'Lab', project: 'Project', presentation: 'Presentation' };

/** The opening plays once per launch: the first Home after the app starts. Read without changing it while rendering
 *  (React may render twice), set once Home has mounted. */
let opened = false;

function useNow(every = 60_000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), every); return () => clearInterval(t); }, [every]);
  return now;
}

function Panel({ title, icon, className = '', action, children }: { title: string; icon: string; className?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return <section className={`sw ${className}`} aria-label={title}>
    <h2 className="sw-title"><Icon name={icon} size={15} /><span>{title}</span>{action}</h2>
    {children}
  </section>;
}

/** The classes left today, or tomorrow's once today's are over (Friday has none). */
function classDay(slots: GucSlot[], now: number) {
  const c = cairo(now), mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)), at = mins(c.time);
  const on = (offset: number) => {
    const ymd = addDays(c.ymd, offset), wd = new Date(ymd + 'T12:00Z').getUTCDay(), name = WEEK_DAYS[(wd + 1) % 7];
    return wd === 5 ? [] : slots.filter((s) => s.day.toLowerCase() === name.toLowerCase()).sort((a, b) => a.period - b.period);
  };
  const today = on(0).filter((s) => mins(s.end) > at);
  if (today.length) return { label: 'Today', slots: today, live: today.find((s) => mins(s.start) <= at)?.id };
  for (let i = 1; i <= 2; i++) { const next = on(i); if (next.length) return { label: i === 1 ? 'Tomorrow' : WEEK_DAYS[(new Date(addDays(c.ymd, i) + 'T12:00Z').getUTCDay() + 1) % 7], slots: next }; }
  return { label: 'Classes', slots: [] as GucSlot[] };
}

type Due = { id: string; title: string; due: string; tag?: string; where: string; open: () => void };

export function StudyHome({ chats, spaces, studySets, plans, onChat, onSpace, onSubjects, onSearch, onGuc, onConnectGuc, onPlanTask }: {
  chats: Chat[]; spaces: Space[]; studySets: StudySet[]; plans: SpacePlan[];
  onChat: (chat: Chat) => void; onSpace: (id: string, tab?: SpaceTab) => void; onSubjects: () => void; onSearch: () => void;
  onGuc: (path: string) => void; onConnectGuc: () => void; onPlanTask: (planId: string, taskId: string) => void;
}) {
  const now = useNow();
  const [intro] = useState(() => !opened && !matchMedia('(prefers-reduced-motion: reduce)').matches && document.documentElement.dataset.quiet !== 'true');
  useEffect(() => { opened = true; }, []);
  const overview = useGuc<HubOverview>(desktop ? { action: 'gucOverview' } : null).data;
  const linked = !!overview?.connected;
  const week = useGuc<HubSchedule>(linked ? { action: 'gucSchedule', weekStart: addDays(cairo(now).ymd, -((cairo(now).weekday + 1) % 7)) } : null).data;
  const deadlines = useGuc<HubDeadline[]>(linked ? { action: 'gucDeadlines' } : null).data;
  const term = useGuc<HubTerm>(linked ? { action: 'gucTerm' } : null).data;
  const grades = useGuc<HubGrade[]>(linked ? { action: 'gucGrades' } : null).data;

  const data = useMemo(() => {
    const today = localDay(now);
    const due: Due[] = [
      ...(deadlines || []).filter((d) => !d.done && Date.parse(d.ends || d.due) > now)
        .map((d) => ({ id: 'g' + d.id, title: d.title, due: d.due, tag: d.kind ? KIND[d.kind] : undefined, where: [d.code, d.place].filter(Boolean).join(' · '), open: () => onGuc(hubPath('deadlines', d.id)) })),
      ...plans.flatMap((plan) => {
        const space = spaces.find((s) => s.id === plan.spaceId);
        return space ? plan.tasks.filter((t) => !t.done && t.kind !== 'milestone' && t.due && t.due > today) // today's are in Today's plan
          .map((t) => ({ id: 'p' + t.id, title: t.title, due: t.due + 'T23:59', tag: 'Plan', where: space.name, open: () => onSpace(space.id, 'plan') })) : [];
      }),
    ].sort((a, b) => Date.parse(a.due) - Date.parse(b.due));
    // The next exam: a sitting GUC posted, else an exam date set on a subject.
    const gucExam = (deadlines || []).filter((d) => d.kind === 'exam' && Date.parse(d.due) > now).sort((a, b) => Date.parse(a.due) - Date.parse(b.due))[0];
    const subjectExam = spaces.filter((s) => s.kind === 'subject' && s.examDate && s.examDate >= today).sort((a, b) => a.examDate!.localeCompare(b.examDate!))[0];
    const exam = [
      gucExam && { name: gucExam.title, sub: [gucExam.code, gucExam.place].filter(Boolean).join(' · '), at: Date.parse(gucExam.due), open: () => onGuc(hubPath('exams')) },
      subjectExam && { name: subjectExam.name, sub: 'Exam date on the subject', at: Date.parse(subjectExam.examDate + 'T09:00'), open: () => onSpace(subjectExam.id) },
    ].filter((e) => !!e).sort((a, b) => a.at - b.at)[0];
    const examDays = exam ? Math.round((Date.parse(localDay(exam.at) + 'T12:00') - Date.parse(today + 'T12:00')) / 864e5) : 0;
    const cards = dueBySubject({ spaces, studySets }, now);
    return { due, exam, examDays, cards, cardsTotal: cards.reduce((n, d) => n + d.due, 0), recent: [...chats].sort((a, b) => b.updated - a.updated) };
  }, [now, deadlines, plans, spaces, studySets, chats]);

  const classes = useMemo(() => classDay(week?.slots || [], now), [week, now]);
  const news = useMemo(() => {
    const rows: { key: string; icon: string; text: string; path: string }[] = [];
    const c = overview?.counts;
    if (c?.unread) rows.push({ key: 'ann', icon: 'megaphone', text: plural(c.unread, 'new announcement'), path: hubPath('announcements') });
    const finals = (grades || []).filter((g) => g.fresh).length, marked = [...(term?.midterms || []).filter((m) => m.fresh), ...(term?.coursework || []).flatMap((w) => w.entries.filter((e) => e.fresh).map(() => w))].map((x) => x.code), fresh = finals + marked.length;
    if (fresh) rows.push({ key: 'grades', icon: 'analysis', text: plural(fresh, 'new grade'), path: finals ? hubPath('transcript') : hubPath('grades', new Set(marked).size === 1 ? marked[0] : undefined) });
    if (c?.mail) rows.push({ key: 'mail', icon: 'mail', text: plural(c.mail, 'unread email'), path: hubPath('mail') });
    for (const a of (term?.attendance || []).filter((a) => a.warning > 0)) rows.push({ key: 'att-' + a.id, icon: 'alert', text: `${a.code || a.course}: attendance warning ${a.warning}`, path: hubPath('attendance', a.code) });
    return rows;
  }, [overview, grades, term]);

  // Short enough for the column: "Tomorrow 00:25", "Fri 09:25", "In 9 days" (a plan task has no time).
  const when = (d: Due) => {
    const r = relativeDue(d.due, now), label = (d.due.endsWith('T23:59') ? r.label.replace(/ at 23:59$/, '') : r.label).replace(' at ', ' ');
    return { ...r, label: label.charAt(0).toUpperCase() + label.slice(1) };
  };
  const gucMissing = !linked && <p className="sw-empty">{desktop ? <>Connect GUC to see this here. <button type="button" onClick={onConnectGuc}>Connect</button></> : 'GUC works in the Clem desktop app.'}</p>;

  return <div className="study-home" data-intro={intro || undefined}>
    <TodayPlan plans={plans} spaces={spaces} today={localDay(now)} onOpen={(id) => onSpace(id, 'plan')} onToggle={onPlanTask} />
    <Panel title={classes.label} icon="clock" className="sw-today" action={linked ? <button type="button" className="sw-link" onClick={() => onGuc(hubPath('schedule'))}>Week</button> : undefined}>
      {!linked ? gucMissing : classes.slots.length ? <ul className="sw-rows">
        {classes.slots.slice(0, 4).map((s) => <li key={s.id} data-live={s.id === classes.live || undefined}>
          <time>{s.start}</time>
          <span><b>{s.name || s.code}</b><small>{[s.type, s.location].filter(Boolean).join(' · ')}</small></span>
        </li>)}
      </ul> : <p className="sw-empty">No classes in the next few days.</p>}
      {classes.slots.length > 4 && <span className="sw-more">{classes.slots.length - 4} more</span>}
    </Panel>

    <Panel title="Due soon" icon="bell" className="sw-due" action={linked ? <button type="button" className="sw-link" onClick={() => onGuc(hubPath('deadlines'))}>All</button> : undefined}>
      {data.due.length ? <ul className="sw-rows">
        {data.due.slice(0, 4).map((d) => { const w = when(d); return <li key={d.id}><button type="button" onClick={d.open} title={w.date}>
          <time data-tone={w.tone}>{w.label}</time>
          <span><b>{d.title}</b><small>{[d.tag, d.where].filter(Boolean).join(' · ')}</small></span>
        </button></li>; })}
      </ul> : linked || plans.length ? <p className="sw-empty">Nothing due. Quizzes and assignments from GUC and your plans show up here.</p> : gucMissing}
    </Panel>

    <Panel title="Next exam" icon="hourglass" className="sw-exam">
      {data.exam ? <button type="button" className="sw-big" onClick={data.exam.open}>
        <strong>{data.examDays <= 0 ? 'Today' : data.examDays === 1 ? 'Tomorrow' : `${data.examDays} days`}</strong>
        <span>{data.exam.name}</span>
        <small>{data.exam.sub}</small>
      </button> : <p className="sw-empty">No exam dates yet. <button type="button" onClick={onSubjects}>Add one</button></p>}
    </Panel>

    <Panel title="On GUC" icon="guc" className="sw-news" action={linked && overview?.lastSync ? <small className="sw-note">Synced {relativeDue(overview.lastSync, now).label}</small> : undefined}>
      {!linked ? gucMissing : news.length ? <ul className="sw-rows sw-plain">
        {news.slice(0, 4).map((n) => <li key={n.key}><button type="button" onClick={() => onGuc(n.path)}><Icon name={n.icon} size={15} /><b>{n.text}</b></button></li>)}
      </ul> : <p className="sw-empty">Nothing new since you last looked.</p>}
    </Panel>

    <Panel title="Pick up" icon="chat" className="sw-recent" action={data.recent.length > 3 ? <button type="button" className="sw-link" onClick={onSearch}>All</button> : undefined}>
      {data.recent.length ? <ul className="sw-rows sw-plain">
        {data.recent.slice(0, 3).map((chat) => <li key={chat.id}><button type="button" onClick={() => onChat(chat)}>
          <span><b>{chat.title || 'Conversation'}</b><small>{shortWhen(chat.updated)}{chat.spaceId ? ` · ${spaces.find((s) => s.id === chat.spaceId)?.name || ''}` : ''}</small></span>
        </button></li>)}
      </ul> : <p className="sw-empty">Your conversations will gather here.</p>}
    </Panel>

    {data.cardsTotal > 0 && <Panel title="Cards due" icon="card" className="sw-cards">
      <ul className="sw-rows sw-plain sw-counts">
        {data.cards.slice(0, 3).map((c) => <li key={c.spaceId}><button type="button" onClick={() => onSpace(c.spaceId, 'flashcards')}><b>{c.name}</b><em>{c.due}</em></button></li>)}
      </ul>
    </Panel>}
  </div>;
}
