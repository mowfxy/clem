import { Btn, DownloadButton, Label, SitePage, shortNotes, longDate, usePageTitle, useRelease, useReleaseNotes } from './shell';

/** #/releases: every Clem release, newest first, read live from github.com/mowfxy/clem-releases. Nothing here is
 *  typed by hand, so the page is as current as the newest published release. */
export function Releases() {
  usePageTitle('Release notes: Clem', 'Every Clem release for Windows, newest first, with what changed in each.');
  const notes = useReleaseNotes(), release = useRelease();
  return (
    <SitePage route="/releases" className="cs-releases">
      <header className="cs-page-head">
        <Label>Release notes</Label>
        <h1>What changed, release by release.</h1>
        <p className="cs-lede">Every version of Clem for Windows, newest first, in short. {release ? <>The download is {release.version}.</> : null} The full notes are <a href="https://github.com/mowfxy/clem-releases/releases">on GitHub</a>.</p>
        <div className="cs-actions"><DownloadButton /><Btn href="https://github.com/mowfxy/clem-releases/releases">On GitHub</Btn></div>
      </header>
      <section className="cs-sec cs-sec-tight">
        {notes === null ? <p className="cs-small">Loading the release notes…</p>
          : notes.length === 0 ? <p className="cs-small">GitHub could not be reached just now. The notes are at <a href="https://github.com/mowfxy/clem-releases/releases">github.com/mowfxy/clem-releases</a>.</p>
          : <ol className="cs-log">
            {notes.map((n, i) => (
              <li key={n.version} id={`v${n.version}`}>
                <p className="cs-meta"><span>{i === 0 ? 'Latest' : 'Release'}</span><time dateTime={n.date}>{longDate(n.date)}</time></p>
                <div>
                  <h2><a href={n.url}>Clem {n.version}</a></h2>
                  <ul className="cs-changes">{shortNotes(n.version, n.notes).map((c) => <li key={c}>{c}</li>)}</ul>
                </div>
              </li>
            ))}
          </ol>}
      </section>
    </SitePage>
  );
}
