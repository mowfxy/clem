/**
 * Text on a figure, as an AI writes it ("$F_N = mg\cos\theta$", "x_{max}", "\frac{1}{2}mv^2"), read once here for every
 * renderer Clem owns, so no label prints its markup. The one place to switch when Kinetra's shared text module is
 * vendored: everything else asks `figureText` for runs, or `plainFigureText` where a script cannot be set.
 */
/** A piece of a line: on it (0), below it as a subscript (1), or above it (−1). */
export type TextRun = { text: string; shift: -1 | 0 | 1; /** A vector: printed bold, since no face Clem uses has the arrow over it. */ bold?: true };

const words: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'θ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', upsilon: 'υ', phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  cdot: '·', times: '×', div: '÷', pm: '±', mp: '∓', leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', ne: '≠', approx: '≈', sim: '~', propto: '∝', equiv: '≡', infty: '∞', perp: '⊥', parallel: '∥', angle: '∠', degree: '°', circ: '°', prime: '′', partial: '∂', nabla: '∇', sum: 'Σ', prod: 'Π', int: '∫', oint: '∮', in: '∈',
  to: '→', rightarrow: '→', Rightarrow: '⇒', leftarrow: '←', leftrightarrow: '↔', uparrow: '↑', downarrow: '↓', ohm: 'Ω', ldots: '…', dots: '…', cdots: '…', quad: ' ', qquad: ' ', hbar: 'ħ', ell: 'ℓ', oplus: '⊕', neg: '¬', land: '∧', lor: '∨', cup: '∪', cap: '∩',
};
/** Names set upright, apart from what they act on. */
const functions = /^(?:sin|cos|tan|cot|sec|csc|sinh|cosh|tanh|arcsin|arccos|arctan|log|ln|exp|lim|max|min|det|mod|gcd)$/;
/** Marks over a letter, as combining characters. */
const marks: Record<string, string> = { vec: '\u20d7', overrightarrow: '\u20d7', hat: '\u0302', widehat: '\u0302', bar: '\u0304', overline: '\u0304', tilde: '\u0303', dot: '\u0307', ddot: '\u0308', underline: '\u0332' };
const fractions: Record<string, string> = { '1/2': '½', '1/3': '⅓', '2/3': '⅔', '1/4': '¼', '3/4': '¾', '1/5': '⅕', '1/6': '⅙', '1/8': '⅛', '3/8': '⅜', '5/8': '⅝', '7/8': '⅞' };

/** The braces that open at `i`: what they hold and where they end; a single character when there are none. */
function group(s: string, i: number): [string, number] {
  while (s[i] === ' ') i++;
  if (s[i] === '\\') { const m = /^\\(?:[A-Za-z]+|.)/.exec(s.slice(i)); if (m) return [m[0], i + m[0].length]; }
  if (s[i] !== '{') return [s[i] ?? '', i + 1];
  let depth = 0;
  for (let k = i; k < s.length; k++) { if (s[k] === '{') depth++; else if (s[k] === '}' && --depth === 0) return [s.slice(i + 1, k), k + 1]; }
  return [s.slice(i + 1), s.length];
}
const flat = (s: string) => s.replace(/[_^]\{([^{}]*)\}/g, '$1');
/** A part of a fraction written on one line keeps its meaning in brackets. */
const side = (s: string) => (/[\s+−\-/=·×]/.test(s.trim()) && !/^\(.*\)$/.test(s) ? `(${s.trim()})` : s.trim());

/** Maths markup resolved to letters and signs, leaving only the scripts "_{…}" and "^{…}". `strict`: written between dollars, where a script without braces is one character. */
function resolve(s: string, strict: boolean): string {
  let out = '', i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '\\') {
      const name = /^\\([A-Za-z]+)/.exec(s.slice(i))?.[1];
      if (!name) { const next = s[i + 1] ?? ''; out += /[,;:! ]/.test(next) ? ' ' : next === '\\' ? ' ' : next; i += 2; continue; }
      i += name.length + 1;
      if (/^[dt]?frac$/.test(name)) { const [a, j] = group(s, i), [b, k] = group(s, j); i = k; const top = resolve(a, strict), under = resolve(b, strict), known = fractions[`${top.trim()}/${under.trim()}`]; out += known ?? `${side(top)}/${side(under)}`; continue; }
      if (name === 'sqrt') { let root = '√'; if (s[i] === '[') { const e = s.indexOf(']', i); if (e > 0) { root = s.slice(i + 1, e) === '3' ? '∛' : s.slice(i + 1, e) === '4' ? '∜' : '√'; i = e + 1; } } const [a, j] = group(s, i); i = j; const body = resolve(a, strict).trim(); out += root + (/^(?:\d+|.)(?:[_^]\{[^{}]*\})?$/u.test(body) ? body : `(${body})`); continue; }
      if (marks[name]) { const [a, j] = group(s, i); i = j; const body = resolve(a, strict), long = /overline|underline/.test(name); out += long ? [...body].map(ch => ch + marks[name]).join('') : [...body].slice(0, 1).join('') + marks[name] + [...body].slice(1).join(''); continue; }
      if (/^(?:text|mathrm|mathbf|mathit|mathsf|mathcal|mathbb|operatorname|boldsymbol|bm|textbf|textit|rm|bf|ce|pu|si)$/.test(name)) { if (s[i] === '{') { const [a, j] = group(s, i); i = j; out += /text|operatorname/.test(name) ? a : resolve(a, strict); } else while (s[i] === ' ') i++; continue; }
      if (/^(?:left|right|big|Big|bigg|Bigg|displaystyle|limits)$/.test(name)) { if (s[i] === '.') i++; continue; }
      if (functions.test(name)) { out += (/[\p{L}\p{N})}]$/u.test(out) ? ' ' : '') + name; while (s[i] === ' ') i++; if (/[\p{L}\p{N}\\]/u.test(s[i] ?? '')) out += ' '; continue; }
      // Without dollars an unknown command is left as it is: it may be a path.
      out += words[name] ?? (strict ? name : '\\' + name);
      // The space that only ended a command ("\Delta x") goes; one a reader wants ("4 \Omega") stands before it.
      if (words[name] && s[i] === ' ' && /[\p{L}\p{N}]/u.test(s[i + 1] ?? '')) i++;
      continue;
    }
    if ((c === '_' || c === '^') && i + 1 < s.length && s[i + 1] !== ' ' && (s[i + 1] === '{' || c === '^' || script(out, s, i, strict))) {
      let body: string;
      if (s[i + 1] === '{' || s[i + 1] === '\\' || strict) [body, i] = group(s, i + 1);
      // Written without dollars "F_net" and "10^-6" mean the whole word or number.
      else { const m = /^(?:[+−-]?\d+|\p{L}+|.)/u.exec(s.slice(i + 1))!; body = m[0]; i += 1 + body.length; }
      body = flat(resolve(body, strict)).trim().replace(/\s+/g, '\u00a0').replace(/^-(?=[\d\p{L}])/u, '−');
      if (body) out += body === '°' ? body : `${c}{${body}}`;
      continue;
    }
    if (strict && (c === '{' || c === '}')) { i++; continue; }
    if (strict && c === '-') { out += '−'; i++; continue; }
    out += c; i++;
  }
  return out;
}
/** Whether an underscore without dollars or braces starts a subscript: after a lone letter ("v_0", "x_max"), not in a name ("user_id"). */
const script = (before: string, s: string, i: number, strict: boolean) => strict || (/(?:^|[^A-Za-z_])[\p{L}∫Σ∮][\u0300-\u036f\u20d0-\u20ff]?$|\}$/u.test(before) && /^(?:\d+|\p{L}+)(?![\p{L}\p{N}_])|^\d/u.test(s.slice(i + 1)));

/** A label with its markup resolved: letters, signs, and scripts as "_{…}" and "^{…}" only. Resolving it again changes nothing. */
export function tidyFigureText(raw: string): string {
  const parts = String(raw ?? '').split(/(\$\$?[^$\n]+\$\$?)/);
  return parts.map(p => { const m = /^\$\$?([^$\n]+?)\$\$?$/.exec(p); return m && !/^\s|\s$/.test(m[1]) ? resolve(m[1], true) : resolve(p, false); }).join('').replace(/ {2,}/g, ' ');
}
/** A label as runs, in order. */
export function figureText(raw: string): TextRun[] {
  const out: TextRun[] = [];
  let at = 0;
  const s = tidyFigureText(raw), add = (text: string, shift: -1 | 0 | 1) => {
    for (const p of text.split(/([\p{L}\p{N}]\u20d7)/u)) if (p) out.push(p.endsWith('\u20d7') ? { text: p.slice(0, -1), shift, bold: true } : { text: p, shift });
  };
  for (const m of s.matchAll(/([_^])\{([^{}]*)\}/g)) { add(s.slice(at, m.index), 0); add(m[2], m[1] === '_' ? 1 : -1); at = m.index! + m[0].length; }
  add(s.slice(at), 0);
  return out;
}
const upper: Record<string, string> = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '+': '⁺', '-': '⁻', '−': '⁻', n: 'ⁿ', i: 'ⁱ' };
const lower: Record<string, string> = { '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉' };
/** A label as one plain string, for a title bar or a file name: digits keep their scripts, letters come down to the line. */
export const plainFigureText = (raw: string) => figureText(raw).map(r => { const set = r.shift === 1 ? lower : upper; return r.shift && [...r.text].every(c => set[c]) ? [...r.text].map(c => set[c]).join('') : r.text; }).join('');
/** Whether printed text still shows markup a reader should never see. */
export const rawMarkup = (text: string) => /(?<![:\w\\])\\[A-Za-z]{2,}|\$[^$\s](?:[^$]*[^$\s])?\$|[_^]\{|(?:^|[^\p{L}\p{N}_])\p{L}[_^]\p{L}(?![\p{L}\p{N}_])|\p{N}\^[−-]?\p{N}/u.test(text);
/**
 * Kinetra's text module, once the vendored toolkit has it (desktop/figure-text-engine.ts turns it on): it draws stacked
 * fractions, roots and accents. Clem asks it only for labels that need one of those, and finishes each as it is written:
 * its half-made text holds private characters, so it never leaves `setLabel`. Without it they are set on one line.
 */
export type TextEngine = { typesetText(src: string): string; isStructured(text: string): boolean; textMetrics(text: string, size: number): { w: number; above: number; below: number }; finishText(svg: string): string };
let engine: TextEngine | null = null;
export const useTextEngine = (e: TextEngine | null) => { engine = e; };
const needs = /\\(?:[dt]?frac|sqrt|vec|overrightarrow|hat|widehat|bar|overline|tilde|dot|ddot)(?![A-Za-z])/;
const structure = (raw: string) => { if (!engine || !needs.test(raw)) return null; const t = engine.typesetText(raw); return engine.isStructured(t) ? t : null; };
/** The size of a label only the engine can set, or null for one Clem sets itself. */
export function builtSize(raw: string, size: number) { const t = structure(raw); return t === null ? null : engine!.textMetrics(t, size); }
/** That label as finished SVG, centred on `y`; `attrs` are the text element's own (font, fill, anchor, outline). */
export function setLabel(raw: string, x: number, y: number, size: number, attrs: string): string | null {
  const t = structure(raw);
  if (t === null) return null;
  const { above, below } = engine!.textMetrics(t, size);
  return engine!.finishText(`<text x="${n(x)}" y="${n(y + (above - below) / 2)}" font-size="${n(size)}" ${attrs}>${esc(t)}</text>`)
    // Kinetra measures in its own face: in another, letters are fitted to that width rather than pushed onto each other.
    .replace(/ textLength=/g, ' lengthAdjust="spacingAndGlyphs" textLength=');
}
/** The size of a script against its line, and how far it is shifted, in shares of the type size. */
export const SCRIPT_SIZE = 0.7, SCRIPT_DROP = 0.24, SCRIPT_RISE = 0.36;
/** The dy that sets each run where it belongs, following the one before it. */
export function runOffsets(runs: TextRun[], size: number) {
  let was = 0;
  return runs.map(r => { const at = r.shift === 1 ? size * SCRIPT_DROP : r.shift ? -size * SCRIPT_RISE : 0, dy = at - was; was = at; return dy; });
}
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const n = (v: number) => (Math.round(v * 100) / 100).toString();
/** A label's runs as tspans, its scripts lower or higher; plain text stays plain. */
export function scripted(value: string, size: number) {
  const runs = figureText(value), dy = runOffsets(runs, size);
  return runs.length === 1 && !runs[0].shift && !runs[0].bold ? esc(runs[0].text) : runs.map((r, k) => `<tspan${dy[k] ? ` dy="${n(dy[k])}"` : ''}${r.shift ? ` font-size="${n(size * SCRIPT_SIZE)}"` : ''}${r.bold ? ' font-weight="700"' : ''}>${esc(r.text)}</tspan>`).join('');
}
/** A drawing from a renderer that prints labels as they come, with any that still show their markup set properly. */
export const setRawMarkup = (svg: string) => svg.replace(/(<text\b[^>]*>)([^<]*)(<\/text>)/g, (whole, open: string, body: string, close: string) => {
  const raw = body.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  return rawMarkup(raw) ? open + scripted(raw.trim(), Number.parseFloat(/font-size="([\d.]+)/.exec(open)?.[1] ?? '12')) + close : whole;
});
/** A model whose words carry LaTeX the toolkit does not read, with them resolved first. */
export function plainWords<T>(v: T, key = ''): T {
  if (typeof v === 'string') return (/^(?:label|text|title|caption|xLabel|yLabel|name)$/.test(key) && /\\(?!theta\b)[A-Za-z]|\$/.test(v) ? tidyFigureText(v).replace(/\u20d7/g, '') : v) as T;
  if (Array.isArray(v)) return v.map((x) => plainWords(x, key)) as T;
  return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'vars' || k === 'checks' ? x : plainWords(x, k)])) as T : v;
}
