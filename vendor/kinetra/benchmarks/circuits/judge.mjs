// Judges a finished circuit drawing against a hand-written target. It reads the SVG only: it imports nothing from
// Kinetra and never sees the netlist, so an error shared by the layout and its own checker still shows here.
const near = (a, b, d = 1) => Math.hypot(a.x - b.x, a.y - b.y) <= d;
const num = (s) => Number(s);
export const plain = (s) => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/[\s_{}$]/g, '').replace(/μ/g, 'µ').replace(/[′’]/g, "'");

function attrs(tag) { const o = {}; for (const m of tag.matchAll(/([\w-]+)="([^"]*)"/g)) o[m[1]] = m[2]; return o; }
function polylines(d) {
  const out = []; let cur = null, p = { x: 0, y: 0 };
  for (const m of d.matchAll(/([MLHVAZ])([^MLHVAZ]*)/g)) {
    const v = (m[2].match(/-?\d*\.?\d+(?:e-?\d+)?/g) ?? []).map(num);
    if (m[1] === 'M') { p = { x: v[0], y: v[1] }; cur = [p]; out.push(cur); }
    else if (m[1] === 'Z') cur.closed = true;
    else { p = m[1] === 'L' ? { x: v[0], y: v[1] } : m[1] === 'H' ? { x: v[0], y: p.y } : m[1] === 'V' ? { x: p.x, y: v[0] } : { x: v[5], y: v[6] }; cur.push(p); }
  }
  return out;
}
const width = (t, size) => [...t].reduce((w, c) => w + (/[ilj.,:;'|!()[\]]/.test(c) ? 0.28 : /[frtI ]/.test(c) ? 0.34 : /[mwMWΩ@]/.test(c) ? 0.86 : /[A-Z0-9µ+−=]/.test(c) ? 0.62 : 0.53), 0) * size;

export function parse(svg) {
  const parts = new Map(), wires = [], dots = [], marks = [], heads = [], texts = [], curves = [], frames = [];
  let group = null, depth = 0, wirePath = false;
  for (const m of svg.matchAll(/<text\b([^>]*)>(.*?)<\/text>|<(\/?)(g|path|circle|rect)\b([^>]*?)\/?>/gs)) {
    const inner = m[2], tag = m[4] ?? 'text', end = m[3], a = attrs(m[5] ?? m[1]);
    if (tag === 'g') { if (end) { depth--; if (depth === 0) group = null; } else { depth++; if (a['data-component'] !== undefined) { group = a['data-component']; if (!parts.has(group)) parts.set(group, { lines: [], circles: [], heads: [], marks: [], texts: [] }); } } continue; }
    if (end) continue;
    const part = group === null ? null : parts.get(group);
    if (tag === 'text') { const size = num(a['font-size'] ?? 13), s = inner.replace(/<[^>]+>/g, ''), w = width(plain(s), size), x = num(a.x), y = num(a.y), t = { s: plain(s), box: { x: a['text-anchor'] === 'middle' ? x - w / 2 : a['text-anchor'] === 'end' ? x - w : x, y: y - size * 0.76, w, h: size * 0.8 }, title: a['font-weight'] === '600' && a['font-size'] === '15', size }; (part ? part.texts : texts).push(t); continue; }
    if (tag === 'rect') { if (a.fill !== '#fff') frames.push({ x: num(a.x), y: num(a.y), w: num(a.width), h: num(a.height) }); continue; }
    if (tag === 'circle') {
      const c = { x: num(a.cx), y: num(a.cy), r: num(a.r), solid: a.fill !== '#fff' && a.fill !== 'none' };
      if (part) part.circles.push(c); else if (c.solid) dots.push(c); else if (c.r > 5) (parts.get('?') ?? parts.set('?', { lines: [], circles: [], heads: [], marks: [], texts: [] }).get('?')).circles.push(c);
      continue;
    }
    const plus = /^M(\S+) (\S+) H(\S+) M(\S+) (\S+) V(\S+)$/.exec(a.d), minus = /^M(\S+) (\S+) H(\S+)$/.exec(a.d);
    if ((plus || minus) && a['stroke-width'] === '1.4') { const q = plus ?? minus; (part ? part.marks : marks).push({ plus: !!plus, x: (num(q[1]) + num(q[3])) / 2, y: num(q[2]) }); continue; }
    const lines = polylines(a.d), solid = a.fill && a.fill !== 'none' && a.fill !== '#fff';
    if (solid && lines.length === 1 && lines[0].length === 3) {
      // The tip of an arrowhead is the corner between its two equal sides.
      const p = lines[0], d = (i, j) => Math.hypot(p[i].x - p[j].x, p[i].y - p[j].y), k = [0, 1, 2].map((i) => ({ i, e: Math.abs(d(i, (i + 1) % 3) - d(i, (i + 2) % 3)) })).sort((u, v) => u.e - v.e)[0].i, b = { x: (p[(k + 1) % 3].x + p[(k + 2) % 3].x) / 2, y: (p[(k + 1) % 3].y + p[(k + 2) % 3].y) / 2 };
      (part ? part.heads : heads).push({ tip: p[k], dir: { x: p[k].x - b.x, y: p[k].y - b.y }, x: p[k].x, y: p[k].y });
      if (part) part.lines.push(p);
      continue;
    }
    if (part) {
      part.lines.push(...lines);
      // An outlined triangle is an arrow too (LEDs, photodiodes).
      for (const p of lines) if (p.closed && p.length === 3) { const c = { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 }; part.heads.unshift({ tip: p[2], dir: { x: p[2].x - c.x, y: p[2].y - c.y }, x: p[2].x, y: p[2].y }); }
      continue;
    }
    if (!wirePath && a.stroke && a.fill === 'none' && lines.every((l) => l.length === 2 || a.d.includes('A'))) { wirePath = true; for (const l of lines) wires.push({ a: l[0], b: l[l.length - 1] }); continue; }
    if (lines.some((l) => l.length > 8)) curves.push(...lines);
    else if (a.stroke) (parts.get('earth') ?? parts.set('earth', { lines: [], circles: [], heads: [], marks: [], texts: [] }).get('earth')).lines.push(...lines);
  }
  for (const p of parts.values()) {
    const pts = [...p.lines.flat(), ...p.circles.flatMap((c) => [{ x: c.x - c.r, y: c.y - c.r }, { x: c.x + c.r, y: c.y + c.r }])];
    p.box = pts.length ? { x0: Math.min(...pts.map((q) => q.x)), y0: Math.min(...pts.map((q) => q.y)), x1: Math.max(...pts.map((q) => q.x)), y1: Math.max(...pts.map((q) => q.y)) } : null;
    p.c = p.box && { x: (p.box.x0 + p.box.x1) / 2, y: (p.box.y0 + p.box.y1) / 2 };
  }
  return { parts, wires, dots, marks, heads, texts, curves, frames };
}

const off = (p, s) => { const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y, l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((p.x - s.a.x) * dx + (p.y - s.a.y) * dy) / l)) : 0; return Math.hypot(p.x - s.a.x - dx * t, p.y - s.a.y - dy * t); };
const touches = (part, p, d = 1.6) => part.lines.some((l) => l.length === 1 ? near(l[0], p, d) : l.some((q, i) => i > 0 && off(p, { a: l[i - 1], b: q }) <= d) || (l.closed && off(p, { a: l[l.length - 1], b: l[0] }) <= d)) || part.circles.some((c) => Math.abs(Math.hypot(p.x - c.x, p.y - c.y) - c.r) <= d || (c.r < 4.5 && near(c, p, c.r)));

/** Terminals of every part and the conductor each is on, as a reader of the drawing sees them. */
export function wiring(d, open = []) {
  for (const id of open) if (d.parts.has(id)) d.parts.get(id).open = true;
  const segs = d.wires.filter((s) => !near(s.a, s.b, 0.3)), pts = [], at = (p) => { let i = pts.findIndex((q) => near(p, q, 0.7)); if (i < 0) i = pts.push(p) - 1; return i; };
  for (const s of segs) { at(s.a); at(s.b); }
  // Ground and rail symbols may stand on the middle of a wire: their stem marks the place.
  const single = (id) => /^[GSTN]\d/.test(id), stems = [];
  for (const [id, part] of d.parts) if (single(id) && part.box) for (const l of part.lines) if (segs.some((q) => off(l[0], q) < 0.7)) { at(l[0]); stems.push({ id, p: l[0] }); }
  for (const s of segs) for (const t of segs) if (s !== t) { const r = { x: s.b.x - s.a.x, y: s.b.y - s.a.y }, q = { x: t.b.x - t.a.x, y: t.b.y - t.a.y }, k = r.x * q.y - r.y * q.x; if (Math.abs(k) < 1e-6) continue; const u = ((t.a.x - s.a.x) * q.y - (t.a.y - s.a.y) * q.x) / k, v = ((t.a.x - s.a.x) * r.y - (t.a.y - s.a.y) * r.x) / k; if (u > -1e-6 && u < 1 + 1e-6 && v > -1e-6 && v < 1 + 1e-6) at({ x: s.a.x + r.x * u, y: s.a.y + r.y * u }); }
  const up = [], find = (i) => (up[i] === i ? i : (up[i] = find(up[i]))), join = (a, b) => { up[find(a)] = find(b); }, fresh = () => up.push(up.length) - 1, edges = [];
  for (const s of segs) { const on = pts.map((p, i) => ({ i, d: off(p, s), t: Math.hypot(p.x - s.a.x, p.y - s.a.y) })).filter((q) => q.d < 0.7).sort((a, b) => a.t - b.t); for (let k = 1; k < on.length; k++) edges.push({ u: on[k - 1].i, v: on[k].i, id: fresh() }); }
  const dotted = pts.map((p) => d.dots.some((q) => near(p, q, 1))), rays = pts.map((p, i) => edges.filter((e) => e.u === i || e.v === i).map((e) => { const o = pts[e.u === i ? e.v : e.u], l = Math.hypot(o.x - p.x, o.y - p.y); return { id: e.id, x: (o.x - p.x) / l, y: (o.y - p.y) / l }; }));
  const ways = rays.map((r) => { const w = []; for (const q of r) { const s = w.find((o) => o.x * q.x + o.y * q.y > 0.999); if (s) join(s.id, q.id); else w.push(q); } return w; });
  ways.forEach((w, i) => {
    if (w.length < 4 || dotted[i]) { for (const q of w) join(w[0].id, q.id); return; }
    for (const q of w) for (const o of w) if (q.x * o.x + q.y * o.y < -0.999) join(q.id, o.id);
  });
  const terminals = [], strays = [];
  pts.forEach((p, i) => {
    if (!ways[i].length) return;
    let hit = false;
    for (const [id, part] of d.parts) {
      if (!part.box || !touches(part, p)) continue;
      // A wire that only passes through the point is not a terminal, unless the symbol starts there.
      const through = ways[i].length === 2 && ways[i][0].x * ways[i][1].x + ways[i][0].y * ways[i][1].y < -0.999;
      const ends = segs.some((s) => near(s.a, p, 0.7) || near(s.b, p, 0.7));
      if (through && !ends && !stems.some((q) => q.id === id && near(q.p, p, 0.7))) continue;
      hit = true; terminals.push({ part: id, p, id: ways[i][0].id, ways: ways[i] });
    }
    if (!hit && ways[i].length === 1) strays.push(p);
  });
  // Several points where one wire touches one symbol are one terminal: keep the outermost.
  const byPart = new Map();
  for (const t of terminals) (byPart.get(t.part) ?? byPart.set(t.part, []).get(t.part)).push(t);
  const named = [];
  for (const [id, list] of byPart) {
    const part = d.parts.get(id), two = list.length === 2;
    if (single(id)) { named.push({ part: id, name: id, id: find(list[0].id), p: list[0].p }); continue; }
    // One-terminal symbols, and symbols standing on a wire.
    for (const t of list) {
      const b = part.box, slant = two && Math.min(Math.abs(list[0].p.x - list[1].p.x), Math.abs(list[0].p.y - list[1].p.y)) > 6 && !part.circles.some((c) => c.r < 4.5) && part.lines.every((l) => l.length < 4 || true) && list.every((q) => q.ways.some((w) => Math.min(Math.abs(w.x), Math.abs(w.y)) > 0.05));
      if (slant) { part.slant = true; t.side = t.p.y < part.c.y ? 'top' : 'bottom'; continue; }
      const sideways = (q, x) => q.ways.some((v) => Math.abs(x ? v.x : v.y) > 0.9) && !q.ways.some((v) => Math.abs(x ? v.y : v.x) > 0.9), alongside = two && ((Math.abs(list[0].p.x - list[1].p.x) < 1 && list.every((q) => sideways(q, true))) || (Math.abs(list[0].p.y - list[1].p.y) < 1 && list.every((q) => sideways(q, false))));
      if (two && (!alongside || part.open) && (Math.abs(list[0].p.x - list[1].p.x) < 1 || Math.abs(list[0].p.y - list[1].p.y) < 1)) { t.side = Math.abs(list[0].p.x - list[1].p.x) < 1 ? (t.p.y === Math.min(list[0].p.y, list[1].p.y) ? 'top' : 'bottom') : t.p.x === Math.min(list[0].p.x, list[1].p.x) ? 'left' : 'right'; continue; }
      const cand = [{ s: 'left', x: -1, y: 0, d: t.p.x - b.x0 }, { s: 'right', x: 1, y: 0, d: b.x1 - t.p.x }, { s: 'top', x: 0, y: -1, d: t.p.y - b.y0 }, { s: 'bottom', x: 0, y: 1, d: b.y1 - t.p.y }].map((c) => ({ ...c, d: c.d + (t.ways.some((w) => w.x * c.x + w.y * c.y > 0.9) ? 0 : 30) }));
      t.side = cand.sort((p, q) => p.d - q.d)[0].s;
    }
    for (const s of ['left', 'right', 'top', 'bottom']) { const g = list.filter((t) => t.side === s).sort((a, b) => (s === 'left' || s === 'right' ? a.p.y - b.p.y : a.p.x - b.p.x)); g.forEach((t, i) => named.push({ part: id, name: `${id}.${s}${g.length > 1 ? i + 1 : ''}`, id: find(t.id), p: t.p })); }
  }
  return { named, strays, find };
}

/** A symbol's outline without its polarity dots. */
const boxed = (p) => { const v = p.lines.flat(); return v.length && p.circles.some((c) => c.solid) ? { x0: Math.min(...v.map((q) => q.x)), y0: Math.min(...v.map((q) => q.y)), x1: Math.max(...v.map((q) => q.x)), y1: Math.max(...v.map((q) => q.y)) } : p.box; };
const SIDE = { top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };
const points = (v, way) => { const l = Math.hypot(v.x, v.y) || 1, want = way.split('-').reduce((a, w) => [a[0] + SIDE[w][0], a[1] + SIDE[w][1]], [0, 0]), k = Math.hypot(...want); return (v.x * want[0] + v.y * want[1]) / l / k > (way.includes('-') ? 0.75 : 0.8); };
const gap = (a, b) => Math.hypot(Math.max(0, b.x - a.x - a.w, a.x - b.x - b.w), Math.max(0, b.y - a.y - a.h, a.y - b.y - b.h));
const boxOf = (p) => ({ x: p.box.x0, y: p.box.y0, w: p.box.x1 - p.box.x0, h: p.box.y1 - p.box.y0 });

/** Scores one drawing. Each score is between 0 and 1; `notes` lists everything that is off. */
export function judge(svg, target) {
  const d = parse(svg), w = wiring(d, target.open), notes = [], ratio = (ok, all) => (all ? ok / all : 1);
  const ids = [...new Set([...target.rows, ...(target.ids ?? [])].join(' ').split(/\s+/).filter(Boolean))];
  // Topology: the same terminals, joined the same way. A target net "*gnd ..." is also joined by its symbols.
  let topology = 1;
  const fail = (m) => { topology = 0; notes.push(`topology: ${m}`); };
  for (const id of ids) if (!d.parts.get(id)?.box) fail(`${id} is not drawn`);
  for (const id of d.parts.keys()) if (d.parts.get(id).box && !ids.includes(id) && !(id === 'earth' && target.earth !== false) && id !== '?') fail(`${id} is drawn but not in the picture`);
  const have = new Map(w.named.filter((t) => ids.includes(t.part)).map((t) => [t.name, t])), up = new Map(), find = (k) => (up.has(k) ? find(up.get(k)) : k);
  const wantNet = new Map(); target.nets.forEach((n, i) => n.split(/\s+/).filter(Boolean).forEach((t) => wantNet.set(t, i)));
  for (const t of wantNet.keys()) if (!have.has(t)) fail(`no wire reaches ${t}`);
  for (const t of have.keys()) if (!wantNet.has(t) && !(target.bus ?? []).includes(t.split('.')[0])) fail(`${t} has a wire the picture does not have`);
  // Symbols of one ground or rail are one node by their shape and name.
  for (const g of target.tied ?? []) { const c = g.split(/\s+/).flatMap((id) => w.named.filter((t) => t.part === id)); c.slice(1).forEach((t) => { const a = find(t.id), b = find(c[0].id); if (a !== b) up.set(a, b); }); }
  const netOf = (t) => find(have.get(t).id), seen = new Map(), nets = target.nets.map((n) => n.split(/\s+/).filter(Boolean));
  for (const g of target.tied ?? []) { const c = g.split(/\s+/), i = nets.findIndex((n) => n.includes(c[0])); for (const id of c.slice(1)) { const j = nets.findIndex((n) => n.includes(id)); if (j !== i && j >= 0) nets[i].push(...nets.splice(j, 1)[0]); } }
  nets.map((n) => n.join(' ')).forEach((n) => { const ts = n.split(/\s+/).filter((t) => have.has(t)), roots = new Set(ts.map(netOf)); if (roots.size > 1) fail(`${n} are not all joined`); for (const r of roots) { if (seen.has(r)) fail(`${ts[0]} is joined to ${seen.get(r)}`); seen.set(r, ts[0]); } });
  // Arrangement: each row reads left to right, and stands above the next one.
  let ok = 0, all = 0; const c = (id) => d.parts.get(id)?.c, rel = (good, m) => { all++; if (good) ok++; else notes.push(`arrangement: ${m}`); };
  const rows = target.rows.map((r) => r.split(/\s+/).filter(Boolean));
  for (const r of rows) for (let i = 1; i < r.length; i++) rel(c(r[i - 1]) && c(r[i]) && c(r[i - 1]).x < c(r[i]).x - 4, `${r[i - 1]} is not left of ${r[i]}`);
  for (let i = 1; i < rows.length; i++) for (const a of rows[i - 1]) for (const b of rows[i]) rel(c(a) && c(b) && c(a).y < c(b).y - 4, `${a} is not above ${b}`);
  for (const k of target.cols ?? []) { const q = k.split(/\s+/); for (let i = 1; i < q.length; i++) rel(c(q[i - 1]) && c(q[i]) && Math.abs(c(q[i - 1]).x - c(q[i]).x) < 16, `${q[i - 1]} and ${q[i]} are not in one column`); }
  const arrangement = ratio(ok, all);
  // Labels: printed once, nearer to their own part than to any other.
  ok = 0; all = 0; const used = new Set(), everything = [...d.texts, ...[...d.parts.values()].flatMap((p) => p.texts)];
  for (const [id, text] of Object.entries(target.labels ?? {})) for (const line of String(text).split('|')) {
    all++;
    const s = plain(line), found = everything.filter((t) => t.s === s && !used.has(t)), part = d.parts.get(id);
    if (!found.length) { notes.push(`labels: "${line}" of ${id} is missing`); continue; }
    if (!part?.box) { ok++; continue; }
    const t = found.sort((a, b) => gap(a.box, boxOf(part)) - gap(b.box, boxOf(part)))[0], mine = gap(t.box, boxOf(part)), other = Math.min(Infinity, ...ids.filter((o) => o !== id && d.parts.get(o)?.box).map((o) => gap(t.box, boxOf(d.parts.get(o)))));
    used.add(t);
    if (mine <= other + 3 && mine < 60) ok++; else notes.push(`labels: "${line}" stands nearer to another part than to ${id}`);
  }
  for (const s of target.texts ?? []) { all++; if (everything.some((t) => t.s === plain(s))) ok++; else notes.push(`labels: "${s}" is missing`); }
  const labels = ratio(ok, all);
  // Polarity marks and arrows.
  ok = 0; all = 0;
  for (const [key, want] of Object.entries(target.polarity ?? {})) {
    all++;
    const part = d.parts.get(key), text = part ? null : everything.find((t) => t.s === plain(key)), at = text && { x: text.box.x + text.box.w / 2, y: text.box.y + text.box.h / 2 }, closest = (l) => l.slice().sort((a, b) => Math.hypot(a.x - at.x, a.y - at.y) - Math.hypot(b.x - at.x, b.y - at.y))[0];
    let good = false;
    if (want.startsWith('+')) {
      let plus, minus;
      if (part) {
        plus = part.marks.find((m) => m.plus); minus = part.marks.find((m) => !m.plus) ?? (plus && part.c);
        if (!plus && part.lines.length === 2) { const l = part.lines.map((q) => ({ x: (q[0].x + q[1].x) / 2, y: (q[0].y + q[1].y) / 2, n: Math.hypot(q[0].x - q[1].x, q[0].y - q[1].y) })).sort((a, b) => b.n - a.n); [plus, minus] = l; }
      } else if (at) { plus = closest(d.marks.filter((m) => m.plus)); minus = closest(d.marks.filter((m) => !m.plus)); }
      good = !!plus && !!minus && points({ x: plus.x - minus.x, y: plus.y - minus.y }, want.slice(1));
    } else if (want === 'cw' || want === 'ccw') {
      const l = at && d.curves.map((q) => ({ q, x: (Math.min(...q.map((p) => p.x)) + Math.max(...q.map((p) => p.x))) / 2, y: (Math.min(...q.map((p) => p.y)) + Math.max(...q.map((p) => p.y))) / 2 })).sort((a, b) => Math.hypot(a.x - at.x, a.y - at.y) - Math.hypot(b.x - at.x, b.y - at.y))[0];
      if (l) { const area = l.q.reduce((s, p, i) => { const n = l.q[(i + 1) % l.q.length]; return s + p.x * n.y - n.x * p.y; }, 0); good = area > 0 === (want === 'cw'); }
    } else if (want.startsWith('dots ')) {
      const dots = part?.circles.filter((q) => q.solid) ?? [], w4 = want.slice(5).split(' ');
      good = dots.length === w4.length && w4.every((s) => dots.some((q) => s.split('-').every((k) => (k === 'top' ? q.y < part.c.y : k === 'bottom' ? q.y > part.c.y : k === 'left' ? q.x < part.c.x : q.x > part.c.x))));
    } else {
      const head = part ? part.heads[0] : at && closest(d.heads);
      good = !!head && points(head.dir, want) && (!!part || Math.hypot(head.x - at.x, head.y - at.y) < 70);
    }
    if (good) ok++; else notes.push(`polarity: ${key} is not "${want}"`);
  }
  const polarity = ratio(ok, all);
  // Overlaps: text on wires, on symbols or on text; wires through symbols; wire ends that reach nothing.
  let bad = 0; const hit = (m) => { bad++; notes.push(`overlap: ${m}`); }, outer = d.texts, touch = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h, cut = (b, s) => { const n = Math.ceil(Math.hypot(s.a.x - s.b.x, s.a.y - s.b.y) / 2) || 1; for (let i = 0; i <= n; i++) { const x = s.a.x + ((s.b.x - s.a.x) * i) / n, y = s.a.y + ((s.b.y - s.a.y) * i) / n; if (x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h) return true; } return false; };
  outer.forEach((t, i) => {
    if (d.wires.some((s) => cut(t.box, s))) hit(`"${t.s}" lies on a wire`);
    for (const [id, p] of d.parts) if (p.box && !p.texts.length && p.lines.some((l) => l.some((q, k) => k > 0 && cut(t.box, { a: l[k - 1], b: q })) || (l.closed && cut(t.box, { a: l[l.length - 1], b: l[0] })))) hit(`"${t.s}" lies on ${id}`);
    for (const o of outer.slice(i + 1)) if (touch(t.box, o.box) && Math.abs(t.box.x + t.box.w / 2 - o.box.x - o.box.w / 2) + Math.abs(t.box.y - o.box.y) > 0.1) hit(`"${t.s}" lies on "${o.s}"`);
  });
  for (const [id, p] of d.parts) if (p.box && p.box.x1 - p.box.x0 > 9 && p.box.y1 - p.box.y0 > 9 && !p.slant && !(target.open ?? []).includes(id)) { const o = p.lines.find((l) => l.closed && l.length === 4); if ((id[0] === 'U' && !o) || id[0] === 'C') continue; const q = o ? { x0: Math.min(...o.map((v) => v.x)), x1: Math.max(...o.map((v) => v.x)), y0: Math.min(...o.map((v) => v.y)), y1: Math.max(...o.map((v) => v.y)) } : boxed(p), b = { x: q.x0 + 3, y: q.y0 + 3, w: q.x1 - q.x0 - 6, h: q.y1 - q.y0 - 6 }; for (const s of d.wires) if (cut(b, s) && !(p.lines.length > 4 && ['Q', 'M', 'J', 'T', 'P', 'K', 'S', 'X'].includes(id[0]))) { hit(`a wire runs through ${id}`); break; } }
  // A wire that brushes past a dot of another conductor reads as joined to it.
  for (const q of d.dots) { const s = d.wires.find((v) => { const k = off(q, v); return k > 1.2 && k < 11 && !d.wires.some((u) => off(q, u) < 1 && (near(u.a, v.a, 1) || near(u.a, v.b, 1) || near(u.b, v.a, 1) || near(u.b, v.b, 1))); }); if (s) hit(`a wire passes ${off(q, s).toFixed(1)} px from the dot at ${Math.round(q.x)}, ${Math.round(q.y)}`); }
  // Nothing may stand between a label and its part.
  for (const [id, text] of Object.entries(target.labels ?? {})) { const part = d.parts.get(id); if (!part?.box) continue; for (const line of String(text).split('|')) { const t = outer.filter((q) => q.s === plain(line)).sort((a, b) => gap(a.box, boxOf(part)) - gap(b.box, boxOf(part)))[0]; if (!t) continue; const a = { x: t.box.x + t.box.w / 2, y: t.box.y + t.box.h / 2 }, b = { x: Math.max(part.box.x0 + 1, Math.min(part.box.x1 - 1, a.x)), y: Math.max(part.box.y0 + 1, Math.min(part.box.y1 - 1, a.y)) }, turn = (u, v, o) => (v.x - u.x) * (o.y - u.y) - (v.y - u.y) * (o.x - u.x); if (d.wires.some((s) => turn(a, b, s.a) * turn(a, b, s.b) < 0 && turn(s.a, s.b, a) * turn(s.a, s.b, b) < 0)) hit(`a wire separates "${t.s}" from ${id}`); } }
  for (const p of w.strays) hit(`a wire ends in nothing at ${Math.round(p.x)}, ${Math.round(p.y)}`);
  return { topology, arrangement, labels, polarity, overlaps: bad, notes };
}
