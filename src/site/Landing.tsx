import { useRef, useState } from 'react';
import { Btn, DownloadButton, Label, SitePage, Window, shortNotes, longDate, megabytes, usePageTitle, useRelease, useReleaseNotes, type Shot } from './shell';

/** The home page, in M4 Labs' panel style: one sentence and the download, the real app in a panel you can switch
 *  between views, three plain facts, and the newest release notes. Every picture is a whole window of the real
 *  desktop build (scripts/site/capture.mjs). */
const VIEWS: { id: string; label: string; line: string; shot: Shot; alt: string }[] = [
  { id: 'home', label: 'Home', line: 'What’s due, what’s next, and a box to ask anything.', shot: 'home', alt: 'Clem’s home screen: a greeting to Sam, a message box, study activity, recent chats, the next exam in 12 days and what is up next.' },
  { id: 'clem', label: 'Clem', line: 'It speaks first: your day planned, and what it moved to make it fit.', shot: 'thread', alt: 'Clem’s main thread: plain messages about the student’s day, written by Clem.' },
  { id: 'answers', label: 'Answers', line: 'Answers from your own files, with the page each claim came from.', shot: 'cited', alt: 'Clem explaining why a potato gains mass in pure water, with citations to pages of Lab handout.pdf and the handout open beside it.' },
  { id: 'visuals', label: 'Visuals', line: 'Type /visual for a 3D model, a plot or a diagram you can play with.', shot: 'visual', alt: 'Clem showing a 3D model of methane.' },
  { id: 'subjects', label: 'Subjects', line: 'Each course with its files, flashcards and a plan to the exam.', shot: 'subject', alt: 'The Biology 101 subject in Clem: six cards to review and the midterm plan on track.' },
];

const FACTS: [string, string, React.ReactNode][] = [
  ['01 · your ai', 'Runs on the plan you have.', 'ChatGPT, Claude, Grok or Google AI, signed in on your PC. Nothing new to pay.'],
  ['02 · your files', 'Kept on your PC.', 'Plain files in Documents\\Clem. Nothing in a linked folder changes until you say so.'],
  ['03 · free and open', 'No plan, no trial, no card.', <>MIT licensed. The code is <a href="https://github.com/mowfxy/clem">on GitHub</a>.</>],
];

export function Landing() {
  usePageTitle('Clem: it plans your day before you ask', 'Clem is a free Windows app for studying. It plans your day, keeps the plan on track, and answers from your own files, on the ChatGPT, Claude, Grok or Google AI plan you already have.');
  const release = useRelease(), notes = useReleaseNotes(), [at, setAt] = useState(0), tabs = useRef<HTMLDivElement>(null);
  const go = (i: number) => { const n = (i + VIEWS.length) % VIEWS.length; setAt(n); tabs.current?.querySelectorAll('button')[n].focus(); };
  const latest = notes?.[0];
  return (
    <SitePage route="/" className="cs-landing">
      <section className="cs-hero">
        <Label>Clem · Study app for Windows</Label>
        <h1>It plans your day before you&nbsp;ask.</h1>
        <div className="cs-hero-bottom">
          <p className="cs-lede">Clem is a free study app for Windows. It runs on the AI plan you already pay&nbsp;for, and answers from your own&nbsp;files.</p>
          <div className="cs-actions"><DownloadButton /><Btn href="#/features">What it does</Btn></div>
        </div>
      </section>

      <section className="cs-sec" aria-label="What Clem looks like">
        <div className="cs-panel cs-views">
          <div className="cs-views-bar">
            <div className="cs-tabs" role="tablist" aria-label="Views" ref={tabs} onKeyDown={(e) => { if (e.key === 'ArrowRight') go(at + 1); if (e.key === 'ArrowLeft') go(at - 1); }}>
              {VIEWS.map((v, i) => <button key={v.id} type="button" role="tab" id={`view-${v.id}`} aria-controls="view-panel" aria-selected={at === i} tabIndex={at === i ? 0 : -1} onClick={() => setAt(i)}>{v.label}</button>)}
            </div>
            <p className="cs-view-line">{VIEWS[at].line}</p>
          </div>
          <div className="cs-stack" role="tabpanel" id="view-panel" aria-labelledby={`view-${VIEWS[at].id}`}>
            {VIEWS.map((v, i) => <div key={v.id} className={at === i ? 'is-on' : ''} aria-hidden={at !== i}><Window shot={v.shot} alt={v.alt} eager={i === 0} /></div>)}
          </div>
        </div>
      </section>

      <section className="cs-sec" aria-labelledby="h-know">
        <div className="cs-shead"><Label>Good to know</Label><h2 id="h-know">Yours, not another subscription.</h2></div>
        <div className="cs-grid cs-g3">
          {FACTS.map(([label, title, text], i) => <div className="cs-tile" key={label} data-arrive style={{ '--i': i } as React.CSSProperties}><p className="cs-tlabel">{label}</p><h3>{title}</h3><p>{text}</p></div>)}
        </div>
      </section>

      <section className="cs-sec" aria-labelledby="h-new">
        <div className="cs-shead"><Label>Release notes</Label><h2 id="h-new">What’s new in Clem.</h2><div className="cs-shead-action"><Btn href="#/releases" small>All releases</Btn></div></div>
        <div className="cs-grid cs-g-new">
          <article className="cs-tile cs-new" data-arrive>
            <p className="cs-meta"><span>Release</span>{latest ? <time dateTime={latest.date}>{longDate(latest.date)}</time> : release?.released ? <time dateTime={release.released}>{longDate(release.released)}</time> : null}</p>
            <h3>Clem {latest?.version ?? release?.version ?? ''} for Windows</h3>
            {latest ? <ul className="cs-changes">{shortNotes(latest.version, latest.notes).map((c) => <li key={c}>{c}</li>)}</ul> : <p className="cs-small">{notes ? 'The release notes are on GitHub.' : 'Loading the release notes…'}</p>}
          </article>
          <div className="cs-tile cs-get-tile" data-arrive>
            <p className="cs-tlabel">Download</p>
            <h3>Free on Windows 10 and 11.</h3>
            <p className="cs-small">{release ? `${release.version} · ${megabytes(release.size)} · ` : ''}64-bit · <a href="#/download">Details and checksum</a></p>
            <div className="cs-actions"><DownloadButton /></div>
            <p className="cs-small cs-fine">Screens show an invented student.</p>
          </div>
        </div>
      </section>
    </SitePage>
  );
}
