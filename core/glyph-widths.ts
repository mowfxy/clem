/**
 * How wide a line of text prints, without a browser: the renderers wrap and place their labels with it and the figure
 * audit (desktop/figure-audit.ts) measures them with it, so what a renderer calls clear the audit calls clear.
 */
/** Advance widths of Clem's faces in hundredths of the type size, as Chromium measures them (letters by their width). The page draws
 *  only serif figures; the sans table comes with what the desktop draws (core/glyph-widths-sans.ts). */
const faces: Record<string, Record<number, string>> = {
  serif: { 19: ' ', 23: '!', 24: '.,:\'·', 25: ';', 26: 'j', 30: 'il', 31: '|', 35: '°₀₁₂', 36: 'fI-', 37: 't?', 38: '[]', 39: '()²³', 40: 'τ', 41: 'r{}/\\', 43: 'J"', 44: 'γ', 46: '1', 47: 'sδ', 48: 'θλ', 50: 'z–πρ', 51: 'cβ', 52: 'α', 53: '2*', 54: '7aeμσ', 55: '_#', 56: '358−×^', 57: 'oq', 58: '69gxφΣ', 59: 'vy<>', 60: 'k', 61: 'bdp', 62: '0uP', 63: '4LS', 64: 'hnFΔ', 65: 'Z+=', 66: 'ω', 67: 'T', 68: 'BE', 71: '→', 73: 'R', 74: 'K&Ω', 75: 'CY', 78: 'X', 79: 'ADUV', 80: 'G', 81: 'OQ', 83: 'wH', 85: 'N', 89: '@', 90: '…', 93: '%½', 94: 'm', 99: 'M', 100: '—', 106: 'W' },
};
const advance: Record<string, Map<string, number>> = {};
export const addFace = (name: string, by: Record<number, string>) => { advance[name] = new Map(Object.entries(by).flatMap(([w, chars]) => [...chars].map(c => [c, Number(w) / 100] as const))); };
for (const [name, by] of Object.entries(faces)) addFace(name, by);
/** The width of a line of text in the face a figure names; the standard faces run a little narrower than Clem's. */
export function glyphsWidth(text: string, size: number, family = '', weight: string | number = '') {
  const serif = /serif|times|georgia|cambria|garamond/i.test(family.replace(/sans-serif/gi, '')), own = /mowafy/i.test(family);
  const table = (serif ? undefined : advance.sans) ?? advance.serif, heavy = Number(weight) >= 600 || weight === 'bold' ? 1.05 : 1;
  return [...text].reduce((w, c) => w + (/[\u0300-\u036f\u20d0-\u20ff\u064b-\u065f]/.test(c) ? 0 : /[\u0600-\u06ff]/.test(c) ? 0.5 : !own && /\d/.test(c) ? (serif ? 0.5 : 0.556) : (table.get(c) ?? (/[\u2e80-\uffff]/.test(c) ? 1 : 0.6)) * (own ? 1 : serif ? 0.88 : 0.96)), 0) * size * heavy;
}
