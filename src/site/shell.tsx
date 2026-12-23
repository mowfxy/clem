import { useEffect, useRef, useState, type ReactNode } from 'react';
import { MARK_PATH } from '../../core/mark';
import { applyTheme } from '../theme/theme';
import { Sky } from './Sky';
import { BUGS, SUMMARIES } from './release-summaries';
import './site.css';

/** The public site's frame: Clem's own horizon (Sky.tsx) behind everything, glass over it, Mowafy Serif Display for
 *  headlines. Always night, as the app looks after dark, whatever the system's setting. */

export type Release = { version: string; url: string; signed: boolean; sha256: string; size: number; released?: string };

let releaseOnce: Promise<Release> | undefined;
/** What /desktop-release.json says about the current Windows installer, fetched once per visit. A failed fetch is
 *  forgotten, so trying again asks the server afresh. */
function loadRelease() {
  releaseOnce ??= fetch('/desktop-release.json', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : Promise.reject(Error(`HTTP ${r.status}`))))
    .then((r: Release) => (r?.version && r.url ? r : Promise.reject(Error('No release listed'))))
    .catch((e) => { releaseOnce = undefined; throw e; });
  return releaseOnce;
}

/** The current release, whether fetching it failed, and a way to try again. */
export function useReleaseStatus() {
  const [state, setState] = useState<{ release: Release | null; failed: boolean }>({ release: null, failed: false }), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setState((s) => (s.failed ? { release: null, failed: false } : s));
    loadRelease().then((release) => { if (live) setState({ release, failed: false }); }, () => { if (live) setState({ release: null, failed: true }); });
    return () => { live = false; };
  }, [attempt]);
  return { ...state, retry: () => setAttempt((n) => n + 1) };
}

export function useRelease() {
  return useReleaseStatus().release;
}

export const megabytes = (bytes: number) => `${Math.round(bytes / 1e5) / 10} MB`;

export function usePageTitle(title: string, description?: string) {
  useEffect(() => {
    document.title = title;
    if (description) document.querySelector('meta[name="description"]')?.setAttribute('content', description);
    window.scrollTo(0, 0);
  }, [title, description]);
}

/** Things that arrive once as they come into view. Without IntersectionObserver, or with reduced motion, they are simply there. */
export function useArrivals(root: React.RefObject<HTMLElement | null>, key = '') {
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const items = [...el.querySelectorAll<HTMLElement>('[data-arrive]')];
    if (!('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) { items.forEach((i) => i.classList.add('is-in')); return; }
    const seen = new IntersectionObserver((entries) => entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('is-in'); seen.unobserve(e.target); } }), { rootMargin: '0px 0px -12% 0px' });
    items.forEach((i) => seen.observe(i));
    return () => seen.disconnect();
  }, [root, key]);
}

export function Mark({ size = 22 }: { size?: number }) {
  return <svg className="cs-mark" width={size} height={size} viewBox="0 0 100 100" aria-hidden="true"><path d={MARK_PATH} fill="currentColor" fillRule="evenodd" /></svg>;
}

export const Chev = () => <svg className="cs-chev" viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><path d="M3.5 1.5 7 5l-3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>;

/** A labelled button with the chevron every M4 Labs button carries. */
export function Btn({ href, children, kind = '', small = false }: { href: string; children: ReactNode; kind?: '' | 'primary'; small?: boolean }) {
  return <a className={'cs-btn' + (kind ? ' is-' + kind : '') + (small ? ' is-small' : '')} href={href}><span>{children}</span><Chev /></a>;
}

export function DownloadButton({ label = 'Download for Windows', small = false }: { label?: string; small?: boolean }) {
  return <Btn href="/download/windows" kind="primary" small={small}>{label}</Btn>;
}

const NAV: [string, string][] = [['#/features', 'Features'], ['#/releases', 'Releases'], ['#/about', 'About'], ['#/support', 'Support']];

function Top({ route }: { route: string }) {
  // On a phone the four links fold into one Menu button, so none of them (Support included) drops off the bar.
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [route]);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); document.querySelector<HTMLElement>('.cs-menu')?.focus(); } };
    const away = (e: PointerEvent) => { if (!(e.target as Element).closest?.('.cs-top')) setOpen(false); };
    addEventListener('keydown', key); addEventListener('pointerdown', away);
    return () => { removeEventListener('keydown', key); removeEventListener('pointerdown', away); };
  }, [open]);
  return (
    <header className="cs-top">
      <a className="cs-brand" href="#/" aria-label="Clem, home"><Mark size={22} /><span className="cs-wordmark">clem</span></a>
      <button type="button" className="cs-menu" aria-expanded={open} aria-controls="cs-site-nav" onClick={() => setOpen((o) => !o)}>Menu<Chev /></button>
      <nav id="cs-site-nav" aria-label="Site" className={open ? 'is-open' : undefined} onClick={(e) => { if ((e.target as Element).closest('a')) setOpen(false); }}>
        {NAV.map(([href, label]) => <a key={href} href={href} className={'cs-nav' + (route.startsWith(href.slice(1)) ? ' is-here' : '')} aria-current={route.startsWith(href.slice(1)) ? 'page' : undefined}>{label}</a>)}
      </nav>
      <div className="cs-top-cta"><DownloadButton label="Download" small /></div>
    </header>
  );
}

function Foot() {
  return (
    <footer className="cs-foot">
      <div className="cs-foot-top">
        <div className="cs-foot-brand">
          <a className="cs-brand" href="#/" aria-label="Clem, home"><Mark size={22} /><span className="cs-wordmark">clem</span></a>
          <p>A study app for Windows that plans your day. Made by <a href="https://m4labs.xyz">M4 Labs</a>.</p>
        </div>
        <div className="cs-foot-cols">
          <div><h2>Clem</h2><ul><li><a href="#/features">Features</a></li><li><a href="#/download">Download</a></li><li><a href="#/releases">Release notes</a></li></ul></div>
          <div><h2>Help</h2><ul><li><a href="#/support">Support</a></li><li><a href="https://github.com/mowfxy/clem/issues">Report a problem</a></li><li><a href="mailto:support@m4labs.xyz">support@m4labs.xyz</a></li></ul></div>
          <div><h2>Source</h2><ul><li><a href="https://github.com/mowfxy/clem">GitHub</a></li><li><a href="https://github.com/mowfxy/clem-releases/releases">Installers</a></li></ul></div>
          <div><h2>M4 Labs</h2><ul><li><a href="https://m4labs.xyz">m4labs.xyz</a></li><li><a href="https://m4labs.xyz/projects">Products</a></li><li><a href="https://m4labs.xyz/updates">Updates</a></li></ul></div>
        </div>
      </div>
      <div className="cs-foot-base"><span>© 2026 M4 Labs</span><span><a href="https://m4labs.xyz/privacy">Privacy Policy</a><a href="https://m4labs.xyz/terms">Terms of Service</a></span></div>
    </footer>
  );
}

/** Every public page sits in this frame. */
export function SitePage({ route, children, className = '' }: { route: string; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null), [solid, setSolid] = useState(false);
  useArrivals(ref, route);
  useEffect(() => {
    document.documentElement.dataset.theme = 'dark';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#000000');
    return () => applyTheme();
  }, []);
  useEffect(() => {
    const on = () => setSolid(scrollY > 8);
    on(); addEventListener('scroll', on, { passive: true });
    return () => removeEventListener('scroll', on);
  }, []);
  return (
    <div className={'cs ' + (solid ? 'is-scrolled ' : '') + className} ref={ref}>
      <Sky />
      <a className="cs-skip" href="#cs-main" onClick={(e) => { e.preventDefault(); document.getElementById('cs-main')?.focus(); }}>Skip to content</a>
      <Top route={route} />
      <main id="cs-main" tabIndex={-1}>{children}</main>
      <Foot />
    </div>
  );
}

/** Captured from the desktop app by scripts/site/capture.mjs. */
export type Shot = 'home' | 'thread' | 'chat' | 'cited' | 'visual' | 'ringing' | 'subjects' | 'subject' | 'flashcards' | 'plan' | 'files' | 'models';
const file = (shot: Shot, width: number) => `/shots/${shot}-${width}.webp`;
/** The captures' height at 1440 wide (all windows are captured at one size). */
export const SHOT_HEIGHT = 853;
const GLYPHS = '.·:;+*#';

/** The new picture arrives as type: a front sweeps across, each cell turns into a character in the new picture's colour,
 *  then clears to the picture itself. `from` is what stood there before, or nothing the first time. */
function resolveInto(canvas: HTMLCanvasElement, next: HTMLImageElement, from: HTMLImageElement | null) {
  const W = 1440, H = SHOT_HEIGHT, cols = 120, cw = W / cols, ch = cw * 1.6, rows = Math.ceil(H / ch), ctx = canvas.getContext('2d')!;
  canvas.width = W; canvas.height = H; canvas.style.visibility = 'visible';
  const small = document.createElement('canvas'); small.width = cols; small.height = rows;
  const read = small.getContext('2d', { willReadFrequently: true })!; read.drawImage(next, 0, 0, cols, rows);
  const px = read.getImageData(0, 0, cols, rows).data, stage = new Uint8Array(cols * rows);
  if (from) ctx.drawImage(from, 0, 0, W, H); else { ctx.fillStyle = '#04060c'; ctx.fillRect(0, 0, W, H); }
  ctx.font = `600 ${cw * 1.6}px 'Mowafy Sans', sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const start = performance.now(), length = from ? 620 : 1300; let raf = 0;
  const step = (now: number) => {
    const t = (now - start) / length * 1.5;
    for (let i = 0; i < stage.length; i++) {
      const x = i % cols, y = (i / cols) | 0, noise = Math.abs(Math.sin(x * 12.99 + y * 78.23) * 43758.5) % 1, at = (x / cols) * 0.55 + (y / rows) * 0.25 + noise * 0.25;
      if (stage[i] === 0 && t > at) {
        const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2], lum = Math.sqrt((0.3 * r + 0.59 * g + 0.11 * b) / 255);
        stage[i] = 1; ctx.fillStyle = '#04060c'; ctx.fillRect(x * cw, y * ch, cw + 1, ch + 1);
        ctx.fillStyle = `rgb(${Math.min(255, r * 1.7 + 14)},${Math.min(255, g * 1.7 + 18)},${Math.min(255, b * 1.7 + 28)})`; ctx.fillText(GLYPHS[Math.min(GLYPHS.length - 1, (lum * GLYPHS.length) | 0)], (x + 0.5) * cw, (y + 0.5) * ch);
      } else if (stage[i] === 1 && t > at + 0.38) { stage[i] = 2; ctx.clearRect(x * cw, y * ch, cw + 1, ch + 1); }
    }
    if (t < 1.5) raf = requestAnimationFrame(step); else canvas.style.visibility = 'hidden';
  };
  step(start); raf = requestAnimationFrame(step);
  return () => { cancelAnimationFrame(raf); canvas.style.visibility = 'hidden'; };
}

/** A real capture of the desktop app: always the whole window, never cropped. */
export function Window({ shot, alt, caption, eager = false }: { shot: Shot; alt: string; caption?: ReactNode; eager?: boolean }) {
  const pane = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), before = useRef<HTMLImageElement | null>(null), [seen, setSeen] = useState(false);
  // On a phone the window keeps a readable size and slides; it starts on its content, not on the sidebar.
  useEffect(() => { const el = pane.current; if (el && el.scrollWidth > el.clientWidth + 8) el.scrollLeft = (el.scrollWidth - el.clientWidth) * 0.66; }, [shot]);
  useEffect(() => {
    if (!('IntersectionObserver' in window)) return;
    const eye = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setSeen(true); eye.disconnect(); } }, { rootMargin: '0px 0px -6% 0px' });
    eye.observe(pane.current!);
    return () => eye.disconnect();
  }, []);
  useEffect(() => {
    if (!seen || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const next = new Image(); let stop: (() => void) | undefined, gone = false;
    next.src = file(shot, 1440);
    next.decode().then(() => { if (gone) return; stop = resolveInto(canvas.current!, next, before.current); before.current = next; }).catch(() => {});
    return () => { gone = true; stop?.(); };
  }, [shot, seen]);
  return (
    <figure className="cs-window">
      <div className="cs-pane" ref={pane}><div className="cs-glass">
        <img key={shot} src={file(shot, 1440)} srcSet={`${file(shot, 1440)} 1440w, ${file(shot, 2878)} 2878w`} sizes="(min-width: 1400px) 1320px, (min-width: 641px) 94vw, 780px" width={1440} height={SHOT_HEIGHT} alt={alt} loading={eager ? 'eager' : 'lazy'} decoding="async" />
        <canvas ref={canvas} aria-hidden="true" />
      </div></div>
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}

/** One entry of Clem's release notes, as published on github.com/mowfxy/clem-releases. */
export type ReleaseNote = { version: string; date: string; notes: string; url: string };

const RELEASES_API = 'https://api.github.com/repos/mowfxy/clem-releases/releases?per_page=100';
let notesOnce: Promise<ReleaseNote[] | null> | undefined;
/** Clem's release notes, read live from GitHub, so they are never older than the newest release.
 *  null while loading; [] when GitHub could not be reached. */
export function useReleaseNotes() {
  const [notes, setNotes] = useState<ReleaseNote[] | null>(null);
  useEffect(() => {
    let live = true;
    const get = (url: string) => fetch(url, { headers: { Accept: 'application/vnd.github+json' } }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))));
    // GitHub first; the copy saved with the last deploy (scripts/site/releases.mjs) if GitHub can't be reached.
    notesOnce ??= get(RELEASES_API).catch(() => get('/releases.json'))
      .then((list: { tag_name?: string; published_at?: string; body?: string; html_url: string; draft?: boolean; prerelease?: boolean }[]) =>
        list.filter((r) => !r.draft && !r.prerelease).map((r) => ({
          version: String(r.tag_name || '').replace(/^v/, ''),
          date: String(r.published_at || '').slice(0, 10),
          notes: String(r.body || '').trim().replace(/^Clem [\d.]+( for Windows)?\.\s*/, ''),
          url: r.html_url,
        })))
      .catch(() => { notesOnce = undefined; return []; });
    void notesOnce.then((n) => { if (live) setNotes(n); });
    return () => { live = false; };
  }, []);
  return notes;
}

/** A release's notes, short: a line per new feature and "Squashed some bugs" for everything else.
 *  Releases worded by hand in release-summaries.ts use that wording. For any other release, a change the GitHub
 *  notes start with "New:" becomes a feature line (its first clause); the rest is bugs (docs/SHIPPING.md). */
export function shortNotes(version: string, notes: string): string[] {
  if (SUMMARIES[version]) return SUMMARIES[version];
  const items = notes.split(/;\s+|\n+\s*-\s*|\.\s+(?=[A-Z-])/).map((c) => c.trim().replace(/^-\s*/, ''));
  const features = items.filter((c) => /^new:/i.test(c)).map((c) => {
    const line = c.replace(/^new:\s*/i, '').replace(/\s*\([^)]*\)/g, '').split(/[,:.;]\s+|\s+—\s+/)[0].replace(/\.$/, '');
    return line[0].toUpperCase() + line.slice(1);
  });
  return features.length < items.filter(Boolean).length ? [...features, BUGS] : features;
}

export const longDate = (iso: string) => new Date(iso + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
