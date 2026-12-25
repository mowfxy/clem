import { memo, useEffect, useRef } from 'react';
import horizon from './horizon.webp?inline';
import { mayMove, onRest, onTick } from './frameClock';

/** The window's backdrop: Earth's limb from orbit, set in type. A small photograph is read one cell at a time and each
 *  cell becomes a character in that cell's colour, over a dimmed copy of the picture that gives the glass above it real
 *  light to bend; the black of space keeps a sparse coloured speckle. It is drawn once
 *  per size, in Mowafy Sans, then only a few cells change: 6 times a second on the home screen, never behind a chat
 *  or page, in quiet mode, or while the window is in the background. The picture is inlined so the canvas can read it. */
const RAMP = ' .··::;;+*#';
const CELL_W = 5, CELL_H = 8.5, MAX_COLS = 430, TWINKLE = 0.012;
const hash = (a: number, b: number) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
const SPECKLE = ['#ff5a36', '#3f8cff', '#37d08c', '#e8c547', '#b27bff'];

/** Glass that lies over the sky on Home. What changes behind it is blurred away, so cells under it are left alone. */
const GLASS = '.sidebar,.sw,.composer';
type Box = { x0: number; y0: number; x1: number; y1: number; r: number };
function covers(): Box[] {
  return [...document.querySelectorAll<HTMLElement>(GLASS)].map((el) => { const b = el.getBoundingClientRect(); return { x0: b.left, y0: b.top, x1: b.right, y1: b.bottom, r: 24 }; });
}
/** Under the glass for certain: its rounded corners show the sky beside them. */
const covered = (boxes: Box[], x: number, y: number, w: number, h: number) => boxes.some((b) => x >= b.x0 && y >= b.y0 && x + w <= b.x1 && y + h <= b.y1
  && !((x < b.x0 + b.r || x + w > b.x1 - b.r) && (y < b.y0 + b.r || y + h > b.y1 - b.r)));

type Cell = { x: number; y: number; c: number; fill: string; alpha: number };

/** The frosted sheet a chat or a page lies on: the backdrop blurred, coloured and tinted by --pane-filter and
 *  --pane-tint, exactly as a backdrop-filter would. Nothing behind it moves while it shows, so it is worked out once per
 *  size and theme; as a live filter the whole window was blurred again for every frame of every scroll above it.
 *  A blur this wide holds no detail, so a quarter of the window's size is enough. */
const PANE_SCALE = 0.25;
function frost(pane: HTMLCanvasElement, field: HTMLCanvasElement, w: number, h: number) {
  const css = getComputedStyle(document.documentElement), read = (name: string) => css.getPropertyValue(name).trim();
  const filter = read('--pane-filter'), radius = Number(/blur\(([\d.]+)px\)/.exec(filter)?.[1] ?? 0);
  const pw = Math.max(1, Math.round(w * PANE_SCALE)), ph = Math.max(1, Math.round(h * PANE_SCALE)), pad = Math.ceil(radius * PANE_SCALE * 3);
  // The backdrop with its edges mirrored outwards, as the browser does it, so they do not fade into nothing.
  const small = document.createElement('canvas'); small.width = pw; small.height = ph;
  const s = small.getContext('2d')!; s.fillStyle = read('--bg'); s.fillRect(0, 0, pw, ph);
  s.imageSmoothingQuality = 'high'; s.drawImage(field, 0, 0, pw, ph);
  const wide = document.createElement('canvas'); wide.width = pw + pad * 2; wide.height = ph + pad * 2;
  const c = wide.getContext('2d')!;
  for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) {
    c.setTransform(x ? -1 : 1, 0, 0, y ? -1 : 1, pad + (x === 0 ? 0 : x < 0 ? 0 : pw * 2), pad + (y === 0 ? 0 : y < 0 ? 0 : ph * 2));
    c.drawImage(small, 0, 0);
  }
  pane.width = pw; pane.height = ph;
  const p = pane.getContext('2d')!;
  p.filter = filter.replace(/blur\([\d.]+px\)/, `blur(${radius * PANE_SCALE}px)`); p.drawImage(wide, -pad, -pad);
  p.filter = 'none'; p.fillStyle = read('--pane-tint'); p.fillRect(0, 0, pw, ph);
}

/** `pane`: also draws the frosted sheet over it (.glass-pane), for the workspace. */
export const HorizonField = memo(function HorizonField({ live, pane = false }: { live: boolean; pane?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null), paneRef = useRef<HTMLCanvasElement>(null), liveRef = useRef(live);
  liveRef.current = live;
  const syncRef = useRef(() => {});
  useEffect(() => syncRef.current(), [live]);
  useEffect(() => {
    const canvas = ref.current!, ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;
    let gone = false, photo: HTMLImageElement | null = null, daylit: HTMLCanvasElement | null = null, base: HTMLCanvasElement | null = null, pixels: Uint8ClampedArray | null = null, imgW = 0, imgH = 0, cells: Cell[] = [], cw = CELL_W, ch = CELL_H, dpr = 1, stop: (() => void) | null = null, resize = 0, nap = 0, asleep = false;
    const paint = (cell: Cell, char: string) => {
      const x = Math.floor(cell.x * dpr), y = Math.floor(cell.y * dpr), width = Math.ceil(cw * dpr) + 1, height = Math.ceil(ch * dpr) + 1;
      ctx.globalAlpha = 1; ctx.clearRect(x, y, width, height);
      if (base) ctx.drawImage(base, x, y, width, height, x, y, width, height);
      if (char === ' ') return;
      ctx.globalAlpha = cell.alpha; ctx.fillStyle = cell.fill;
      ctx.fillText(char, (cell.x + cw / 2) * dpr, (cell.y + ch / 2) * dpr);
    };
    const draw = () => {
      if (!pixels) return;
      // Hidden (in the tray, or started there): drawn when the window is seen again, not into memory no one looks at.
      if (document.hidden) { asleep = true; return; }
      asleep = false;
      const w = window.innerWidth, h = window.innerHeight, light = document.documentElement.dataset.theme === 'light';
      dpr = Math.min(2, window.devicePixelRatio || 1);
      cw = Math.max(CELL_W, w / MAX_COLS); ch = cw * (CELL_H / CELL_W);
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      ctx.font = `400 ${(cw * 1.7 * dpr).toFixed(1)}px 'Mowafy Sans', sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      // Cover the window: the picture is scaled to fill it and centred.
      const scale = Math.max(w / imgW, h / imgH), ox = (imgW - w / scale) / 2, oy = (imgH - h / scale) / 2;
      const cols = Math.ceil(w / cw), rows = Math.ceil(h / ch);
      cells = [];
      for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
        const x = Math.min(imgW - 1, Math.floor(ox + ((col + 0.5) * cw) / scale)), y = Math.min(imgH - 1, Math.floor(oy + ((row + 0.5) * ch) / scale)), at = (y * imgW + x) * 4;
        const r = pixels[at], g = pixels[at + 1], b = pixels[at + 2], lum = (0.3 * r + 0.59 * g + 0.11 * b) / 255, grain = hash(col, row);
        const cell: Cell = { x: col * cw, y: row * ch, c: 0, fill: '', alpha: 1 };
        if (lum < 0.05) {
          // Space: most cells stay empty, the rest are faint specks of colour, like a sensor in the dark.
          if (grain > 0.62) continue;
          cell.c = grain < 0.2 ? 2 : 1; cell.fill = SPECKLE[Math.floor(hash(row, col) * SPECKLE.length)]; cell.alpha = light ? 0.2 : 0.1 + grain * 0.2;
        } else {
          // Colour is pushed a little past the photograph, and density follows brightness with some grain in it.
          const mean = (r + g + b) / 3, push = 1.4, cr = mean + (r - mean) * push, cg = mean + (g - mean) * push, cb = mean + (b - mean) * push;
          const dim = light ? 0.86 : 0.8;
          cell.fill = `rgb(${Math.min(255, cr * dim) | 0},${Math.min(255, cg * dim) | 0},${Math.min(255, cb * dim) | 0})`;
          cell.c = Math.max(1, Math.min(RAMP.length - 1, Math.round((Math.sqrt(lum) * 0.92 + (grain - 0.5) * 0.2) * (RAMP.length - 1))));
          cell.alpha = light ? Math.min(1, 0.45 + lum * 0.9) : 0.26 + lum * 0.42;
        }
        cells.push(cell);
      }
      // The picture itself, dimmed, under the characters.
      base = document.createElement('canvas'); base.width = canvas.width; base.height = canvas.height;
      const under = base.getContext('2d')!;
      under.globalAlpha = light ? 0.42 : 0.46; under.imageSmoothingQuality = 'high';
      if (light && !daylit) {
        // On the light theme space is simply not there: the picture's black turns see-through instead of grey.
        daylit = document.createElement('canvas'); daylit.width = imgW; daylit.height = imgH;
        const lit = daylit.getContext('2d')!, copy = new ImageData(new Uint8ClampedArray(pixels), imgW, imgH);
        for (let i = 0; i < copy.data.length; i += 4) copy.data[i + 3] = Math.min(255, (0.3 * copy.data[i] + 0.59 * copy.data[i + 1] + 0.11 * copy.data[i + 2]) * 3);
        lit.putImageData(copy, 0, 0);
      }
      under.drawImage(light ? daylit! : photo!, ox, oy, w / scale, h / scale, 0, 0, base.width, base.height);
      ctx.globalAlpha = 1; ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.drawImage(base, 0, 0);
      // Grouped by colour, so a large window costs a few milliseconds rather than a colour change per character.
      for (const cell of [...cells].sort((a, b) => (a.fill < b.fill ? -1 : 1))) {
        ctx.globalAlpha = cell.alpha; ctx.fillStyle = cell.fill;
        ctx.fillText(RAMP[cell.c], (cell.x + cw / 2) * dpr, (cell.y + ch / 2) * dpr);
      }
      ctx.globalAlpha = 1;
      if (paneRef.current) frost(paneRef.current, canvas, w, h);
    };
    const twinkle = () => {
      if (!cells.length) return;
      const boxes = covers();
      for (let n = Math.round(cells.length * TWINKLE); n > 0; n--) {
        const cell = cells[Math.floor(Math.random() * cells.length)], shift = Math.random() < 0.5 ? -1 : 1;
        if (covered(boxes, cell.x, cell.y, cw, ch)) continue;
        paint(cell, RAMP[Math.max(1, Math.min(RAMP.length - 1, cell.c + shift))]);
      }
      ctx.globalAlpha = 1;
    };
    const image = new Image();
    image.onload = () => {
      if (gone) return;
      photo = image; imgW = image.naturalWidth; imgH = image.naturalHeight;
      const read = document.createElement('canvas'); read.width = imgW; read.height = imgH;
      const c = read.getContext('2d', { willReadFrequently: true })!;
      c.drawImage(image, 0, 0); pixels = c.getImageData(0, 0, imgW, imgH).data;
      void document.fonts.load("400 10px 'Mowafy Sans'").catch(() => {}).then(() => { if (!gone) draw(); });
    };
    image.src = horizon;
    const onResize = () => { clearTimeout(resize); resize = window.setTimeout(draw, 160); };
    window.addEventListener('resize', onResize);
    window.addEventListener('clem-theme', draw);
    // Six times a second: every other tick, in the same frames as the profile picture.
    const sync = () => {
      if (liveRef.current && mayMove()) stop ??= onTick((tick) => { if (!mayMove()) sync(); else if (tick % 2 === 0) twinkle(); });
      else { stop?.(); stop = null; }
    };
    const awake = onRest(sync); syncRef.current = sync; sync();
    // Half a minute out of sight (closed to the tray, minimised) lets go of the full-window bitmaps, two at up to twice
    // the window's pixels; they are drawn again, in a few milliseconds, when the window comes back.
    const seen = () => {
      clearTimeout(nap);
      if (!document.hidden) { if (asleep) draw(); return; }
      nap = window.setTimeout(() => { if (!document.hidden || gone) return; asleep = true; cells = []; base = null; daylit = null; canvas.width = canvas.height = 0; if (paneRef.current) paneRef.current.width = paneRef.current.height = 0; }, 30_000);
    };
    document.addEventListener('visibilitychange', seen);
    return () => { gone = true; stop?.(); awake(); clearTimeout(resize); clearTimeout(nap); window.removeEventListener('resize', onResize); window.removeEventListener('clem-theme', draw); document.removeEventListener('visibilitychange', seen); };
  }, []);
  return <>
    <canvas ref={ref} className="horizon-field" aria-hidden="true" />
    {pane && <div className="glass-pane" aria-hidden="true"><canvas ref={paneRef} /></div>}
  </>;
});
