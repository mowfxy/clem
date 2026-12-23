import { useEffect, useRef, useState } from 'react';

/** A molecule set in characters that turns under your hand: real bond lengths and angles, lit by the page's own sunrise.
 *  Each cell looks straight into the scene and takes the nearest ball or bond, so it is a true 3D picture in type. */
type Atom = [el: 'C' | 'H' | 'O', x: number, y: number, z: number];
const q = 1.09 / Math.sqrt(3), ring = (r: number, el: 'C' | 'H'): Atom[] => Array.from({ length: 6 }, (_, i) => [el, r * Math.cos((i * Math.PI) / 3), r * Math.sin((i * Math.PI) / 3), 0]);
const MOLECULES: { name: string; note: string; atoms: Atom[]; bonds: [number, number][]; zoom: number }[] = [
  { name: 'Methane', note: 'CH₄. Four bonds as far apart as they can get: 109.5° between every pair.', zoom: 1.72, atoms: [['C', 0, 0, 0], ['H', q, q, q], ['H', -q, -q, q], ['H', -q, q, -q], ['H', q, -q, -q]], bonds: [[0, 1], [0, 2], [0, 3], [0, 4]] },
  { name: 'Water', note: 'H₂O. Two lone pairs push the hydrogens together, down to 104.5°.', zoom: 1.4, atoms: [['O', 0, 0.2, 0], ['H', 0.757, -0.386, 0], ['H', -0.757, -0.386, 0]], bonds: [[0, 1], [0, 2]] },
  { name: 'Benzene', note: 'C₆H₆. Six equal bonds of 1.39 Å, flat as a coin. Turn it edge-on.', zoom: 3.15, atoms: [...ring(1.39, 'C'), ...ring(2.48, 'H')], bonds: [0, 1, 2, 3, 4, 5].flatMap((i): [number, number][] => [[i, (i + 1) % 6], [i, i + 6]]) },
];
const SIZE = { C: 0.42, O: 0.44, H: 0.29 }, TONE = { C: [150, 176, 206], O: [236, 92, 48], H: [246, 214, 160] }, BOND = [120, 156, 210];
const RAMP = '.·:;+*#%@';

export function Molecule() {
  const ref = useRef<HTMLCanvasElement>(null), [at, setAt] = useState(0), pick = useRef(0), turn = useRef({ x: 0.45, y: 0.6, vx: 0, vy: 0.0055, held: false });
  pick.current = at;
  useEffect(() => {
    const canvas = ref.current!, ctx = canvas.getContext('2d')!, still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let raf = 0, last = 0, seen = false, drawn = '';
    const draw = () => {
      const w = canvas.clientWidth, h = canvas.clientHeight, dpr = Math.min(2, devicePixelRatio || 1), m = MOLECULES[pick.current], a = turn.current;
      const key = [w, h, pick.current, a.x.toFixed(4), a.y.toFixed(4)].join();
      if (key === drawn || !w) return;
      drawn = key;
      if (canvas.width !== Math.round(w * dpr)) canvas.width = Math.round(w * dpr);
      if (canvas.height !== Math.round(h * dpr)) canvas.height = Math.round(h * dpr);
      const cw = Math.max(6, w / 96), ch = cw * 1.5, scale = (Math.min(w, h) / 2) / m.zoom, cx = Math.cos(a.x), sx = Math.sin(a.x), cy = Math.cos(a.y), sy = Math.sin(a.y);
      const atoms = m.atoms.map(([el, x, y, z]) => { const x1 = x * cy + z * sy, z1 = z * cy - x * sy; return { el, x: x1, y: y * cx - z1 * sx, z: y * sx + z1 * cx, r: SIZE[el] }; });
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h); ctx.font = `600 ${cw * 1.95}px 'Mowafy Sans', sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (let gy = ch / 2; gy < h; gy += ch) for (let gx = cw / 2; gx < w; gx += cw) {
        const x = (gx - w / 2) / scale, y = -(gy - h / 2) / scale;
        let z = -99, nx = 0, ny = 0, nz = 0, tone = BOND;
        for (const s of atoms) { const dx = x - s.x, dy = y - s.y, k = s.r * s.r - dx * dx - dy * dy; if (k > 0 && s.z + Math.sqrt(k) > z) { z = s.z + Math.sqrt(k); nx = dx / s.r; ny = dy / s.r; nz = Math.sqrt(k) / s.r; tone = TONE[s.el]; } }
        for (const [i, j] of m.bonds) {
          const p = atoms[i], o = atoms[j], bx = o.x - p.x, by = o.y - p.y, len = bx * bx + by * by, k = len ? Math.max(0, Math.min(1, ((x - p.x) * bx + (y - p.y) * by) / len)) : 0;
          const dx = x - p.x - bx * k, dy = y - p.y - by * k, e = 0.0121 - dx * dx - dy * dy;
          if (e > 0) { const bz = p.z + (o.z - p.z) * k + Math.sqrt(e); if (bz > z) { z = bz; nx = dx / 0.11; ny = dy / 0.11; nz = Math.sqrt(e) / 0.11; tone = BOND; } }
        }
        if (z < -50) continue;
        // A warm sun from the lower left, the blue of the atmosphere along the far edge.
        const sun = Math.max(0, -nx * 0.55 - ny * 0.25 + nz * 0.8), rim = Math.pow(1 - nz, 2) * Math.max(0, nx * 0.8 + ny * 0.6), lit = 0.3 + sun * 1.05, near = 0.9 + z * 0.12;
        const c = Math.min(RAMP.length - 1, Math.max(0, Math.round((lit * 0.72 + rim * 0.9) * near * (RAMP.length - 1))));
        ctx.fillStyle = `rgb(${Math.min(255, (tone[0] * lit + 40 * rim) * near) | 0},${Math.min(255, (tone[1] * lit + 130 * rim) * near) | 0},${Math.min(255, (tone[2] * lit + 300 * rim) * near) | 0})`;
        ctx.fillText(RAMP[c], gx, gy);
      }
    };
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (!seen || now - last < 32) return;
      last = now;
      const a = turn.current;
      if (!a.held && !still) { a.x += a.vx; a.y += a.vy; a.vx *= 0.95; a.vy += (0.0055 - a.vy) * 0.04; }
      draw();
    };
    const eye = new IntersectionObserver(([e]) => { seen = e.isIntersecting; }); eye.observe(canvas);
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); eye.disconnect(); };
  }, []);
  const from = useRef({ x: 0, y: 0 });
  const spin = (dx: number, dy: number) => { const a = turn.current; a.y += dx; a.x += dy; a.vy = dx; a.vx = dy; };
  const KEYS: Record<string, [number, number]> = { ArrowLeft: [-0.12, 0], ArrowRight: [0.12, 0], ArrowUp: [0, -0.12], ArrowDown: [0, 0.12] };
  return (
    <div className="cs-mol">
      <canvas ref={ref} tabIndex={0} role="img" aria-label={`${MOLECULES[at].name}, drawn in 3D with characters. Drag it, or use the arrow keys, to turn it.`}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); turn.current.held = true; from.current = { x: e.clientX, y: e.clientY }; }}
        onPointerMove={(e) => { if (!turn.current.held) return; spin((e.clientX - from.current.x) * 0.009, (e.clientY - from.current.y) * 0.009); from.current = { x: e.clientX, y: e.clientY }; }}
        onPointerUp={() => { turn.current.held = false; }} onPointerCancel={() => { turn.current.held = false; }}
        onKeyDown={(e) => { const k = KEYS[e.key]; if (k) { e.preventDefault(); spin(...k); } }} />
      <div className="cs-mol-side">
        <div className="cs-pick" role="group" aria-label="Molecule">{MOLECULES.map((m, i) => <button key={m.name} type="button" aria-pressed={at === i} onClick={() => setAt(i)}>{m.name}</button>)}</div>
        <p aria-live="polite">{MOLECULES[at].note}</p>
      </div>
    </div>
  );
}
