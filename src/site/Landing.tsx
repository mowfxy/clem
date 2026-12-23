import { useRef, useState } from 'react';
import { Molecule } from './Molecule';
import { Btn, DownloadButton, SitePage, Window, megabytes, shortNotes, usePageTitle, useRelease, useReleaseNotes, type Shot } from './shell';

/** The home page, kept short: the horizon and one sentence, the real app (scripts/site/capture.mjs), one thing to turn
 *  over in your hands, three plain facts, and the download under the sunrise. */
const VIEWS: { id: string; label: string; line: string; shot: Shot; alt: string }[] = [
  { id: 'home', label: 'Home', line: 'Today’s plan from every subject, the next exam, and the chat you left open.', shot: 'home', alt: 'Clem’s home in the morning, greeting Sam: today’s plan for three courses with times, the next exam in 12 days, chats to pick up and six cards due.' },
  { id: 'clem', label: 'Your day', line: 'One thread where Clem plans, reminds, and says what it moved. Type or talk.', shot: 'thread', alt: 'Clem’s main thread: Sam asks for a reminder, Clem sets it, and carries a biology question on in Biology 101.' },
  { id: 'answers', label: 'Answers', line: 'From your own files, with the page each claim came from open beside it.', shot: 'cited', alt: 'Clem explaining why a potato gains mass in pure water, with citations to Lab handout.pdf and the handout open beside the chat at page 3.' },
  { id: 'visuals', label: 'Visuals', line: 'Plots with sliders, diagrams and 3D models, drawn for your question.', shot: 'ringing', alt: 'A plot in Clem of why a long cable rings, with a cable length slider, phase margin and overshoot.' },
  { id: 'subjects', label: 'Subjects', line: 'Each course with its files, flashcards and a plan to the exam.', shot: 'subject', alt: 'The Biology 101 subject in Clem: six cards to review, the midterm plan on track, recent chats and files.' },
  { id: 'models', label: 'Your AI', line: 'ChatGPT, Claude, Grok and Gemini, side by side on plans you already have.', shot: 'models', alt: 'Clem’s Models settings, with tabs for ChatGPT, Claude, Grok and Gemini.' },
];

const FACTS: [string, React.ReactNode][] = [
  ['No new subscription', 'Clem runs on the ChatGPT, Claude, Grok or Google AI plan you already pay for, signed in on your PC.'],
  ['Your files stay yours', 'Kept as plain files in Documents\\Clem. In a folder you link, nothing changes until you say so.'],
  ['Free, and open', <>No trial and no card. Every line is <a href="https://github.com/mowfxy/clem">on GitHub</a> under the MIT License.</>],
];

export function Landing() {
  usePageTitle('Clem: it plans your day before you ask', 'Clem is a free Windows app for studying. It plans your day, keeps the plan on track, and answers from your own files, on the ChatGPT, Claude, Grok or Google AI plan you already have.');
  const release = useRelease(), notes = useReleaseNotes(), [at, setAt] = useState(0), tabs = useRef<HTMLDivElement>(null);
  const go = (i: number) => { const n = (i + VIEWS.length) % VIEWS.length; setAt(n); tabs.current?.querySelectorAll('button')[n].focus(); };
  const latest = notes?.[0], view = VIEWS[at];
  return (
    <SitePage route="/" className="cs-landing">
      <section className="cs-hero">
        <h1><span>It plans your day</span> <span>before you ask.</span></h1>
        <div className="cs-hero-foot">
          <p className="cs-lede">Clem is a study app for Windows. It keeps your courses, files and deadlines together, and answers from your own notes.</p>
          <div className="cs-actions"><DownloadButton /><Btn href="#/features">What it does</Btn><p className="cs-small">Free for Windows 10 and 11</p></div>
        </div>
      </section>

      <section className="cs-tour" aria-label="Inside Clem">
        <div className="cs-rise"><div role="tabpanel" id="view-panel" aria-labelledby={`view-${view.id}`}><Window shot={view.shot} alt={view.alt} eager /></div></div>
        <div className="cs-tabs" role="tablist" aria-label="Views" ref={tabs} onKeyDown={(e) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d) { e.preventDefault(); go(at + d); } }}>
          {VIEWS.map((v, i) => <button key={v.id} type="button" role="tab" id={`view-${v.id}`} aria-controls="view-panel" aria-selected={at === i} tabIndex={at === i ? 0 : -1} onClick={() => setAt(i)}>{v.label}</button>)}
        </div>
        <p className="cs-tour-line" key={view.id}>{view.line}</p>
      </section>

      <section className="cs-turn" aria-labelledby="h-turn">
        <div className="cs-turn-text"><h2 id="h-turn">Ask why. Then turn it&nbsp;over.</h2><p className="cs-lede">Type /visual and a question, and Clem draws the answer. This one is set in characters. In the app it’s a full 3D model.</p></div>
        <Molecule />
      </section>

      <section className="cs-own" aria-label="Good to know">
        {FACTS.map(([title, text]) => <div key={title} data-arrive><h2>{title}</h2><p>{text}</p></div>)}
        {latest && <div><h2>New in {latest.version}</h2><div className="cs-new"><ul>{shortNotes(latest.version, latest.notes).map((c) => <li key={c}>{c}</li>)}</ul><a href="#/releases">All release notes</a></div></div>}
      </section>

      <section className="cs-dawn">
        <h2 data-dawn>Start tomorrow already&nbsp;planned.</h2>
        <div className="cs-actions"><DownloadButton /></div>
        <p className="cs-small">{release ? `${release.version}, ${megabytes(release.size)}. ` : ''}<a href="#/download">Details and checksum</a></p>
      </section>
    </SitePage>
  );
}
