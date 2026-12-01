import { useRef, useState } from 'react';
import { Btn, DownloadButton, Label, Mark, SitePage, Window, longDate, megabytes, shortNotes, usePageTitle, useRelease, useReleaseNotes, type Shot } from './shell';

/** The home page. Its centre is a page from Clem's own planner: today, already planned, with the one thing Clem moved
 *  and why. Below it, the real app (scripts/site/capture.mjs), three plain facts, what's new, and the download. */

/** An invented student's day, as Clem plans it. The screenshots show the same invented student. */
const DAY: { at: string; what: string; note?: string; moved?: boolean; done?: boolean }[] = [
  { at: '08:30', what: 'Biology 101 lecture', note: 'Hall C', done: true },
  { at: '10:00', what: 'Review 6 flashcards', note: 'Midterm in 12 days' },
  { at: '13:00', what: 'Practice quiz on respiration', note: 'From your lab handout' },
  { at: '15:30', what: 'Osmosis lab write-up', note: 'Moved from 11:00', moved: true },
  { at: '19:00', what: 'Calculus II problem set', note: 'Due tomorrow' },
];

const VIEWS: { id: string; label: string; line: string; shot: Shot; alt: string }[] = [
  { id: 'home', label: 'Home', line: 'What’s due, what’s next, and a box to ask anything.', shot: 'home', alt: 'Clem’s home screen: a greeting to Sam, a message box, study activity, recent chats, the next exam in 12 days and what is up next.' },
  { id: 'clem', label: 'Your day', line: 'Clem speaks first: your day planned, and what it moved to make it fit.', shot: 'thread', alt: 'Clem’s main thread: plain messages about the student’s day, written by Clem.' },
  { id: 'answers', label: 'Answers', line: 'Answers from your own files, with the page each claim came from.', shot: 'cited', alt: 'Clem explaining why a potato gains mass in pure water, with citations to pages of Lab handout.pdf and the handout open beside it.' },
  { id: 'visuals', label: 'Visuals', line: 'Type /visual for a 3D model, a plot or a diagram you can play with.', shot: 'visual', alt: 'Clem showing a 3D model of methane.' },
  { id: 'subjects', label: 'Subjects', line: 'Each course with its files, flashcards and a plan to the exam.', shot: 'subject', alt: 'The Biology 101 subject in Clem: six cards to review and the midterm plan on track.' },
];

const FACTS: [string, string, React.ReactNode][] = [
  ['Your AI', 'Runs on the plan you already pay for.', 'ChatGPT, Claude, Grok or Google AI, signed in on your PC. Nothing new to pay.'],
  ['Your files', 'Kept on your PC, as plain files.', 'In Documents\\Clem. Nothing in a linked folder changes until you say so.'],
  ['Free and open', 'No plan, no trial, no card.', <>MIT licensed, with every line <a href="https://github.com/mowfxy/clem">on GitHub</a>.</>],
];

function Today() {
  const today = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  return (
    <figure className="cs-today" aria-label="An example day, planned by Clem">
      <header><span className="cs-today-date">{today}</span><span className="cs-today-tag">Planned by Clem</span></header>
      <ol>
        {DAY.map((d, i) => (
          <li key={d.at} className={(d.moved ? 'is-moved ' : '') + (d.done ? 'is-done' : '')} style={{ '--i': i } as React.CSSProperties}>
            <time>{d.at}</time><span><b>{d.what}</b>{d.note && <small>{d.note}</small>}</span>
          </li>
        ))}
      </ol>
      <figcaption className="cs-today-note" style={{ '--i': DAY.length } as React.CSSProperties}>
        <Mark size={16} />
        <p>Your lab ran long, so I moved the write-up to 15:30. Say “undo” to put it back.</p>
      </figcaption>
    </figure>
  );
}

export function Landing() {
  usePageTitle('Clem: it plans your day before you ask', 'Clem is a free Windows app for studying. It plans your day, keeps the plan on track, and answers from your own files, on the ChatGPT, Claude, Grok or Google AI plan you already have.');
  const release = useRelease(), notes = useReleaseNotes(), [at, setAt] = useState(0), tabs = useRef<HTMLDivElement>(null);
  const go = (i: number) => { const n = (i + VIEWS.length) % VIEWS.length; setAt(n); tabs.current?.querySelectorAll('button')[n].focus(); };
  const latest = notes?.[0];
  return (
    <SitePage route="/" className="cs-landing">
      <section className="cs-hero">
        <div className="cs-hero-text">
          <Label>A study app for Windows</Label>
          <h1>It plans your day before you&nbsp;ask.</h1>
          <p className="cs-lede">Clem keeps your courses, files and deadlines in one place, plans each day around your classes, and answers from your own notes, on the AI plan you already pay&nbsp;for.</p>
          <div className="cs-actions"><DownloadButton /><Btn href="#/features">What it does</Btn></div>
          <p className="cs-small cs-hero-meta">Free · Windows 10 and 11{release ? ` · ${release.version}` : ''}</p>
        </div>
        <Today />
      </section>

      <section className="cs-sec cs-tour" aria-labelledby="h-tour">
        <div className="cs-shead"><Label>Inside Clem</Label><h2 id="h-tour">One window for the whole term.</h2></div>
        <div className="cs-tour-in">
          <div className="cs-tabs" role="tablist" aria-label="Views" aria-orientation="vertical" ref={tabs} onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); go(at + 1); } if (e.key === 'ArrowUp') { e.preventDefault(); go(at - 1); } }}>
            {VIEWS.map((v, i) => <button key={v.id} type="button" role="tab" id={`view-${v.id}`} aria-controls="view-panel" aria-selected={at === i} tabIndex={at === i ? 0 : -1} onClick={() => setAt(i)}><b>{v.label}</b><span>{v.line}</span></button>)}
          </div>
          <div className="cs-stack" role="tabpanel" id="view-panel" aria-labelledby={`view-${VIEWS[at].id}`}>
            {VIEWS.map((v, i) => <div key={v.id} className={at === i ? 'is-on' : ''} aria-hidden={at !== i}><Window shot={v.shot} alt={v.alt} eager={i === 0} /></div>)}
          </div>
        </div>
        <p className="cs-small cs-fine">Screens show an invented student.</p>
      </section>

      <section className="cs-sec" aria-labelledby="h-know">
        <div className="cs-shead"><Label>Good to know</Label><h2 id="h-know">Yours, not another subscription.</h2></div>
        <div className="cs-facts-row">
          {FACTS.map(([label, title, text], i) => <div className="cs-card" key={label} data-arrive style={{ '--i': i } as React.CSSProperties}><p className="cs-card-label">{label}</p><h3>{title}</h3><p>{text}</p></div>)}
        </div>
      </section>

      <section className="cs-sec" aria-labelledby="h-new">
        <div className="cs-shead"><Label>What’s new</Label><h2 id="h-new">Clem {latest?.version ?? release?.version ?? ''}</h2><div className="cs-shead-action"><Btn href="#/releases" small>All release notes</Btn></div></div>
        <div className="cs-card cs-new" data-arrive>
          <p className="cs-small">{latest ? longDate(latest.date) : release?.released ? longDate(release.released) : ''}</p>
          {latest ? <ul className="cs-changes">{shortNotes(latest.version, latest.notes).map((c) => <li key={c}>{c}</li>)}</ul> : <p className="cs-small">{notes ? 'The release notes are on GitHub.' : 'Loading…'}</p>}
        </div>
      </section>

      <section className="cs-sec">
        <div className="cs-band" data-arrive>
          <div><h2>Start tomorrow already planned.</h2><p>Install Clem, connect the AI you have, add a course. Clem takes it from there.</p></div>
          <div className="cs-band-cta"><DownloadButton /><p className="cs-small">{release ? `${release.version} · ${megabytes(release.size)} · ` : ''}<a href="#/download">Details and checksum</a></p></div>
        </div>
      </section>
    </SitePage>
  );
}
