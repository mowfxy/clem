import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../Icons';
import { desktop } from '../desktop/bridge';
import { downloadMade } from '../store';
import { standardFonts } from '../../core/print-fonts';
import { parseModelJson } from '../../core/model-json';
import { figureText, plainFigureText } from '../../core/figure-text';
import { paintSvg } from '../visuals/record';
import { figurePng } from '../visuals/png-export';
import { ExpandButton, FigureViewer } from '../visuals/FigureViewer';
import '../visuals/visuals.css';

/**
 * A ```kinetra block in an answer: a textbook figure drawn by Kinetra (circuit schematics, logic circuits, ray diagrams,
 * free-body diagrams, apparatus, graphs) from {"title","caption","module","fn","args"}, the same figure spec a PDF
 * section takes. The desktop app draws it in the Kinetra worker (desktop/main.ts "kinetraFigure"); the chat shows it on
 * paper like the ```visual textbook figures, with the same downloads.
 */
export type KinetraBlock = { title: string; caption?: string; module: string; fn: string; args: unknown[] };

export function readKinetraBlock(body: string): KinetraBlock | null {
  let value: any;
  try { value = parseModelJson(body); } catch { return null; }
  const figure = value?.figure && typeof value.figure === 'object' ? { ...value.figure, ...value, figure: undefined } : value;
  if (typeof figure?.module !== 'string' || typeof figure?.fn !== 'string' || !Array.isArray(figure?.args)) return null;
  const title = typeof figure.title === 'string' && figure.title.trim() ? figure.title.trim() : '';
  // A visual named beside its arguments instead of in them takes that name.
  const args = title && /(?:^|\.)visual$/.test(figure.fn) && figure.args[0] && typeof figure.args[0] === 'object' && !Array.isArray(figure.args[0]) && !figure.args[0].title ? [{ ...figure.args[0], title: title.slice(0, 80) }, ...figure.args.slice(1)] : figure.args;
  return { title, caption: typeof figure.caption === 'string' ? figure.caption : undefined, module: figure.module, fn: figure.fn, args };
}

/** A title or caption with its maths set as the figure's own labels are. */
const Words = ({ text }: { text: string }) => <>{figureText(text).map((r, i) => r.shift === 1 ? <sub key={i}>{r.text}</sub> : r.shift ? <sup key={i}>{r.text}</sup> : r.bold ? <b key={i}>{r.text}</b> : r.text)}</>;

/** What the card's eyebrow calls the figure, from the Kinetra function that draws it. */
function kindOf(block: KinetraBlock) {
  const id = (block.module + '/' + block.fn).toLowerCase();
  if (id === 'clem/compose') return 'Technical figure';
  if (id.includes('logic')) return 'Logic circuit';
  if (id.includes('circuit')) return 'Circuit';
  if (id.includes('optics')) return 'Ray diagram';
  if (id.includes('freebody') || id.includes('fbd')) return 'Free-body diagram';
  if (/plot|field/.test(id)) return 'Graph';
  return 'Textbook figure';
}

/** Each figure is drawn once per session, however often the message renders; the ones used longest ago are let go. */
const drawn = new Map<string, Promise<string>>(), DRAWN_MAX = 120;
/** A specification Kinetra refuses is refused again, so it is not asked on every render; anything else is tried again. */
const passing = /timed out|worker stopped|out of memory|desktop app/i;
function draw(block: KinetraBlock) {
  const figure = JSON.stringify({ module: block.module, fn: block.fn, args: block.args });
  const known = drawn.get(figure);
  if (known) { drawn.delete(figure); drawn.set(figure, known); }
  else {
    const job = desktop ? desktop.invoke({ action: 'kinetraFigure', figure }).then((r: { svg: string }) => r.svg) : Promise.reject(Error('Kinetra figures are drawn by the Clem desktop app.'));
    job.catch((e) => { if (passing.test(String(e?.message || e))) drawn.delete(figure); });
    drawn.set(figure, job);
    if (drawn.size > DRAWN_MAX) drawn.delete(drawn.keys().next().value!);
  }
  return drawn.get(figure)!;
}

const fileName = (title: string) => plainFigureText(title).replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim().slice(0, 60) || 'figure';
const clean = (e: unknown) => String((e as Error)?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

export function KinetraFigure({ body, streaming }: { body: string; streaming: boolean }) {
  // While it streams the JSON is incomplete, so nothing is drawn until the whole block has arrived.
  const parsed = useMemo(() => readKinetraBlock(body), [body]);
  const [svg, setSvg] = useState(''), [error, setError] = useState(''), [note, setNote] = useState('');
  // Downloads live behind one icon in the heading, like the interactive visuals; the menu closes on a click elsewhere or Escape.
  const [menu, setMenu] = useState(false), menuHost = useRef<HTMLDivElement>(null);
  // Opened large (src/visuals/FigureViewer.tsx), from the corner button only.
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (!menu) return;
    const away = (e: PointerEvent) => { if (!menuHost.current?.contains(e.target as Node)) setMenu(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false); };
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
  }, [menu]);
  const key = parsed ? JSON.stringify([parsed.module, parsed.fn, parsed.args]) : '';
  useEffect(() => {
    if (!parsed) return;
    let live = true;
    setError('');
    draw(parsed).then((out) => { if (live) setSvg(out); }, (e) => { if (live) setError(clean(e)); });
    return () => { live = false; };
  }, [key]);
  if (streaming && !parsed) return <div className="visual-drafting line" role="status"><span className="drafting-text">Drawing the figure…</span></div>;
  if (!parsed) return <details className="block-error"><summary><Icon name="visuals" size={15} />This figure could not be read.</summary><pre>{body.slice(0, 4000)}</pre></details>;
  if (error) return <details className="block-error"><summary><Icon name="visuals" size={15} />This figure could not be drawn. {error}</summary><pre>{body.slice(0, 4000)}</pre></details>;
  const title = parsed.title || kindOf(parsed);
  const failed = (e: unknown) => setNote(clean(e) || 'That could not be saved.');
  const png = () => {
    setNote('');
    // The figure's PNG, drawn as every Image download is (src/visuals/png-export.ts).
    void figurePng(svg).then((b) => downloadMade(b, `${fileName(title)}.png`)).catch(failed);
  };
  return <div className="visual-frame">
    <section className="visual-engine v2 spec-visual no-side kinetra-figure" aria-label={`${kindOf(parsed)}: ${plainFigureText(title)}`}>
      <header className="visual-heading">
        <div className="visual-title"><span className="visual-subject">{kindOf(parsed)}</span><strong dir="auto"><Words text={title} /></strong></div>
        {svg && <div className="visual-transport"><div className="visual-menu-host" ref={menuHost}>
          <button className="visual-icon" aria-label="Download" aria-description="Download" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}><Icon name="download" size={16} /></button>
          {menu && <div className="visual-menu" role="menu" onClick={() => setMenu(false)}>
            <button role="menuitem" onClick={png}>Image <span>PNG</span></button>
            <button role="menuitem" onClick={() => { setNote(''); void downloadMade(new Blob([standardFonts(svg)], { type: 'image/svg+xml' }), `${fileName(title)}.svg`).catch(failed); }}>Vector <span>SVG</span></button>
            <button role="menuitem" onClick={() => { setNote(''); void import('../visual-pdf').then((m) => m.exportDiagramPdf(standardFonts(svg), `${fileName(title)}.pdf`)).catch(failed); }}>Document <span>PDF</span></button>
          </div>}
        </div></div>}
      </header>
      <div className={`visual-stage ${svg ? 'figure-expandable' : ''}`}>
        {svg ? <div className="visual-figure" role="img" aria-label={plainFigureText(parsed.caption || title)} dangerouslySetInnerHTML={{ __html: svg }} />
          : <div className="visual-figure kinetra-pending" role="status"><span>Drawing the figure…</span></div>}
        {svg && <ExpandButton onClick={() => setExpanded(true)} />}
      </div>
      {parsed.caption && <footer className="visual-caption"><span dir="auto"><Words text={parsed.caption} /></span></footer>}
      {note && <div className="visual-exports visual-status"><span className="visual-note" role="status">{note}</span></div>}
    </section>
    {expanded && <FigureViewer title={plainFigureText(title)} kind={kindOf(parsed)} caption={parsed.caption && plainFigureText(parsed.caption)} source={() => ({ svg })} onClose={() => setExpanded(false)}
      actions={<button type="button" className="fv-icon" aria-label="Download PNG" title="Download PNG" onClick={png}><Icon name="download" size={18} /></button>} />}
  </div>;
}

