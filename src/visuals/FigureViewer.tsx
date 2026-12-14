import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../Icons';
import './figure-viewer.css';

/**
 * A figure opened large: any figure in an answer (Kinetra figures, model-drawn visuals, pictures) can be expanded into
 * this view, a sheet centred under the title bar, which zooms and pans like a photo viewer. The wheel or a pinch zooms where the pointer
 * is, a drag moves the figure, a double click zooms in (or back to fit), and +, -, 0 and the arrow keys do the same from
 * the keyboard. It is a modal <dialog>, so it sits in the top layer above every glass surface, keeps focus inside, and
 * Escape closes it. Pictures stay sharp at any zoom: an SVG is redrawn as vectors, never scaled up as a bitmap.
 */
/** `revoke`: the src is a blob URL made for this view, released when it closes. */
export type FigureSource = { svg: string } | { src: string; revoke?: boolean };

const MIN = 0.5, MAX = 10, PAD = 28;
const quiet = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.quiet === 'true';
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** A drawing's own size, from its viewBox (or width and height), so it can be fitted to the window. */
function svgSize(svg: string) {
  const root = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;
  const box = root.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
  if (box?.length === 4 && box[2] > 0 && box[3] > 0) return { w: box[2], h: box[3] };
  const w = parseFloat(root.getAttribute('width') || ''), h = parseFloat(root.getAttribute('height') || '');
  return w > 0 && h > 0 ? { w, h } : { w: 800, h: 500 };
}

type View = { s: number; x: number; y: number };

export function FigureViewer({ title, kind, caption, paper = true, source, live = false, onClose, actions }: {
  title: string;
  kind?: string;
  caption?: string;
  /** Drawn on white paper (textbook figures, pictures); otherwise on the visual's own dark ground. */
  paper?: boolean;
  /** What to show; read again every frame while `live` (an animation that is playing). */
  source: () => FigureSource | Promise<FigureSource>;
  live?: boolean;
  onClose: () => void;
  actions?: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null), stage = useRef<HTMLDivElement>(null), art = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<FigureSource | null>(null), [error, setError] = useState('');
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<View>({ s: 1, x: 0, y: 0 });
  const [dragging, setDragging] = useState(false), [hint, setHint] = useState(true);
  const viewRef = useRef(view); viewRef.current = view;
  const close = useRef(onClose); close.current = onClose;

  // Opens as a modal, and gives focus back to whatever opened it when it closes.
  useLayoutEffect(() => {
    const d = dialog.current, opener = document.activeElement as HTMLElement | null;
    d?.showModal();
    return () => { if (d?.open) d.close(); opener?.focus?.({ preventScroll: true }); };
  }, []);

  // The figure itself: read once, or every frame while it plays.
  useEffect(() => {
    let on = true, frame = 0, url = '';
    Promise.resolve().then(source).then((got) => {
      if (!on) return;
      if ('src' in got && got.revoke) url = got.src;
      if ('svg' in got) setNatural(svgSize(got.svg));
      setShown(got);
      if (live && 'svg' in got && !quiet()) {
        const tick = () => { if (!on) return; try { const next = source(); if (!(next instanceof Promise) && 'svg' in next && art.current) art.current.innerHTML = next.svg; } catch { /* keeps the last frame */ } frame = requestAnimationFrame(tick); };
        frame = requestAnimationFrame(tick);
      }
    }).catch((e) => { if (on) setError(String((e as Error)?.message || e) || 'This figure could not be shown.'); });
    return () => { on = false; cancelAnimationFrame(frame); if (url) URL.revokeObjectURL(url); };
  }, []);
  useLayoutEffect(() => { if (shown && 'svg' in shown && art.current && !art.current.firstChild) art.current.innerHTML = shown.svg; }, [shown, natural]);

  // The room the figure has, followed as the window changes size.
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const measure = () => setRoom({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  // At scale 1 the figure fits the window with a margin; zoom is counted from there.
  const fitScale = natural && room.w ? Math.min((room.w - PAD * 2) / natural.w, (room.h - PAD * 2) / natural.h, shown && 'src' in shown ? 2 : Infinity) : 0;
  const base = natural ? { w: natural.w * fitScale, h: natural.h * fitScale } : { w: 0, h: 0 };
  /** Keeps the figure on screen: centred on an axis where it is smaller than the window, else never pulled past its edges. */
  const settle = useCallback((v: View): View => {
    const w = base.w * v.s, h = base.h * v.s;
    const x = w <= room.w ? (room.w - w) / 2 : clamp(v.x, room.w - w - PAD, PAD);
    const y = h <= room.h ? (room.h - h) / 2 : clamp(v.y, room.h - h - PAD, PAD);
    return { s: v.s, x, y };
  }, [base.w, base.h, room.w, room.h]);
  const fit = useCallback(() => setView(settle({ s: 1, x: 0, y: 0 })), [settle]);
  // Fitted again whenever the window or the figure's size changes, unless the person has zoomed in.
  useLayoutEffect(() => { setView((v) => settle(v.s === 1 ? { s: 1, x: 0, y: 0 } : v)); }, [settle]);

  /** Zooms to `s`, keeping the point under (px, py) where it is (the centre when no point is given). */
  const zoomTo = useCallback((s: number, px = room.w / 2, py = room.h / 2) => {
    const v = viewRef.current, next = clamp(s, MIN, MAX);
    setView(settle({ s: next, x: px - (px - v.x) * next / v.s, y: py - (py - v.y) * next / v.s }));
    setHint(false);
  }, [room.w, room.h, settle]);

  // Wheel and trackpad pinch zoom where the pointer is. A listener of our own: React's wheel handler cannot prevent the default.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect(), rate = e.ctrlKey ? 0.012 : 0.0022, dy = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY;
      zoomTo(viewRef.current.s * Math.exp(-dy * rate), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [zoomTo]);

  // Dragging moves the figure; two fingers pinch.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ x: number; y: number; v: View; d?: number } | null>(null);
  const down = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    stage.current?.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...pointers.current.values()];
    const mid = pts.length === 2 ? { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 } : pts[0];
    gesture.current = { x: mid.x, y: mid.y, v: viewRef.current, d: pts.length === 2 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : undefined };
    setDragging(true); setHint(false);
  };
  const move = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId) || !gesture.current) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current, pts = [...pointers.current.values()];
    if (pts.length === 2 && g.d) {
      const r = stage.current!.getBoundingClientRect(), mid = { x: (pts[0].x + pts[1].x) / 2 - r.left, y: (pts[0].y + pts[1].y) / 2 - r.top };
      const s = clamp(g.v.s * Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) / g.d, MIN, MAX);
      const ox = g.x - r.left, oy = g.y - r.top;
      setView(settle({ s, x: mid.x - (ox - g.v.x) * s / g.v.s, y: mid.y - (oy - g.v.y) * s / g.v.s }));
    } else setView(settle({ s: g.v.s, x: g.v.x + e.clientX - g.x, y: g.v.y + e.clientY - g.y }));
  };
  const up = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    const left = [...pointers.current.values()][0];
    gesture.current = left ? { x: left.x, y: left.y, v: viewRef.current } : null;
    if (!left) setDragging(false);
  };
  const doubleClick = (e: React.MouseEvent) => {
    const r = stage.current!.getBoundingClientRect();
    if (viewRef.current.s > 1.05) fit(); else zoomTo(2.5, e.clientX - r.left, e.clientY - r.top);
  };

  const key = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input,textarea,select')) return;
    const v = viewRef.current, step = 80;
    const k = e.key;
    if (k === '+' || k === '=') zoomTo(v.s * 1.25);
    else if (k === '-' || k === '_') zoomTo(v.s / 1.25);
    else if (k === '0') fit();
    else if (k.startsWith('Arrow')) setView(settle({ s: v.s, x: v.x + (k === 'ArrowLeft' ? step : k === 'ArrowRight' ? -step : 0), y: v.y + (k === 'ArrowUp' ? step : k === 'ArrowDown' ? -step : 0) }));
    else return;
    e.preventDefault();
  };

  useEffect(() => { if (!hint) return; const t = setTimeout(() => setHint(false), 3200); return () => clearTimeout(t); }, [hint]);
  const percent = Math.round(view.s * 100);

  // In the body, not in the message it came from: the answer's text styles and its selection handling stay out of it.
  return createPortal(<dialog ref={dialog} className={`figure-viewer ${paper ? 'paper' : 'ground'}`} aria-label={`${kind ? kind + ': ' : ''}${title}`}
    onCancel={(e) => { e.preventDefault(); close.current(); }} onKeyDown={key}
    onClick={(e) => { if (e.target === dialog.current) close.current(); }}>
    <header className="fv-bar">
      <div className="fv-title">{kind && <span>{kind}</span>}<strong>{title}</strong></div>
      <div className="fv-tools" role="toolbar" aria-label="Zoom">
        <button type="button" className="fv-icon" aria-label="Zoom out" title="Zoom out (−)" disabled={view.s <= MIN + 0.001} onClick={() => zoomTo(view.s / 1.25)}><Icon name="zoom-out" size={18} /></button>
        <button type="button" className="fv-zoom-level" aria-label={`Zoom ${percent}%. Fit to window`} title="Fit to window (0)" onClick={fit}>{percent}%</button>
        <button type="button" className="fv-icon" aria-label="Zoom in" title="Zoom in (+)" disabled={view.s >= MAX - 0.001} onClick={() => zoomTo(view.s * 1.25)}><Icon name="zoom-in" size={18} /></button>
        <button type="button" className="fv-icon" aria-label="Fit to window" title="Fit to window (0)" disabled={Math.abs(view.s - 1) < 0.001} onClick={fit}><Icon name="fit" size={18} /></button>
        {actions && <span className="fv-sep" aria-hidden="true" />}
        {actions}
        <span className="fv-sep" aria-hidden="true" />
        <button type="button" className="fv-icon" aria-label="Close" title="Close (Esc)" onClick={() => close.current()} autoFocus><Icon name="close" size={18} /></button>
      </div>
    </header>
    <div ref={stage} className={`fv-stage ${dragging ? 'dragging' : ''}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={doubleClick}>
      {error ? <p className="fv-note" role="alert">{error}</p>
        : !shown || !natural ? <p className="fv-note" role="status">Opening the figure…</p>
        : <div className="fv-sheet" style={{ width: base.w, height: base.h, transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})` }}>
          {'svg' in shown ? <div ref={art} className="fv-art" role="img" aria-label={caption || title} />
            : <img className="fv-art" src={shown.src} alt={caption || title} draggable={false} />}
        </div>}
      {shown && 'src' in shown && <img hidden src={shown.src} alt="" onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth || 800, h: e.currentTarget.naturalHeight || 500 })} />}
      <p className={`fv-hint ${hint && natural ? '' : 'gone'}`} aria-hidden="true">Scroll or pinch to zoom · drag to move · double-click to zoom in</p>
    </div>
    {caption && <footer className="fv-caption">{caption}</footer>}
  </dialog>, document.body);
}

/** The Expand button a figure shows in its corner on hover. */
export function ExpandButton({ onClick }: { onClick: () => void }) {
  return <button type="button" className="figure-expand" aria-label="Expand figure" title="Expand" onClick={(e) => { e.stopPropagation(); onClick(); }}><Icon name="expand" size={14} /></button>;
}
