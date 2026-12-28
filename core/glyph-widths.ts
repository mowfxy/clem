/**
 * How wide a line of text prints, without a browser: the renderers wrap and place their labels with it and the figure
 * audit (desktop/figure-audit.ts) measures them with it, so what a renderer calls clear the audit calls clear.
 */
/** Advance widths of Clem's faces in hundredths of the type size, as Chromium measures them (letters by their width). */
const faces: Record<string, Record<number, string>> = {
  sans: { 21: ' \'', 24: '.,:;!', 25: 'ijl|', 26: '₁', 27: 'I', 29: '·', 32: '()', 33: '[]', 34: '{}', 36: '-', 37: '1"', 38: '₂²', 39: '₀³', 40: 'r', 42: 'ft', 45: '°*', 46: '/\\', 49: 'τ', 50: 'z', 51: 's–_', 52: 'γλ', 53: '7', 54: 'J?', 55: 'ac', 56: '358v', 57: '69gkxyΣ', 58: '2eoLT', 59: 'uSθδ', 60: '0hnFρ', 61: '4Pβσ', 62: 'bdpqα', 63: 'μ', 64: 'EΔ', 65: '−+=<>×^π', 66: 'BZ', 67: 'X', 68: 'RY&#', 69: 'K', 72: 'Ω', 73: 'Uφ', 74: 'ADHV', 75: '…', 76: 'C→', 79: 'GN', 80: 'ω', 82: 'wOQ½', 87: 'm%', 91: '@', 94: 'M', 101: 'W', 102: '—' },
  'sans bold': { 20: ' ', 23: '\'', 28: 'ijl.,:;|!', 29: 'I₁', 31: '·', 36: '()-', 37: '[]{}', 40: '₂²³', 41: '*"₀', 42: '1', 43: 'r', 45: 'ft', 47: '°', 49: '/\\', 51: '–_τ', 53: 'sz', 56: '7', 57: 'a?', 58: 'cJ', 59: '35689LT', 60: 'gouγδ', 61: '02evyFβ', 62: 'k', 63: 'hnSθμρ', 64: '4bdpqPπ', 65: 'xE−+=<>×^σ', 67: 'B', 68: 'Zλ', 69: 'αΣ', 70: 'R', 72: 'Y', 73: 'U', 74: 'KX→#Δ', 75: '&', 76: 'ADHV', 78: 'CΩ', 79: 'N', 80: 'φ', 81: 'G', 82: 'OQ', 83: 'ω', 85: '…', 87: 'w½', 91: 'm', 92: 'M', 93: '%', 94: '@', 102: '—', 106: 'W' },
  serif: { 19: ' ', 23: '!', 24: '.,:\'·', 25: ';', 26: 'j', 30: 'il', 31: '|', 35: '°₀₁₂', 36: 'fI-', 37: 't?', 38: '[]', 39: '()²³', 40: 'τ', 41: 'r{}/\\', 43: 'J"', 44: 'γ', 46: '1', 47: 'sδ', 48: 'θλ', 50: 'z–πρ', 51: 'cβ', 52: 'α', 53: '2*', 54: '7aeμσ', 55: '_#', 56: '358−×^', 57: 'oq', 58: '69gxφΣ', 59: 'vy<>', 60: 'k', 61: 'bdp', 62: '0uP', 63: '4LS', 64: 'hnFΔ', 65: 'Z+=', 66: 'ω', 67: 'T', 68: 'BE', 71: '→', 73: 'R', 74: 'K&Ω', 75: 'CY', 78: 'X', 79: 'ADUV', 80: 'G', 81: 'OQ', 83: 'wH', 85: 'N', 89: '@', 90: '…', 93: '%½', 94: 'm', 99: 'M', 100: '—', 106: 'W' },
  'serif bold': { 18: ' ', 23: ',;', 25: '.:·', 26: '\'!', 29: 'j', 30: '₀₁₂', 32: 'il|', 34: '°', 36: '-', 37: '{}', 38: '[]', 39: 'I()?²³', 40: 'f', 41: 't', 44: 'r', 46: '/\\τ', 47: 'γ', 48: 'J', 49: '"λ', 50: '1–', 51: 's', 52: '*θδ', 53: 'cβ', 54: 'zρσ', 55: 'eπ', 56: 'α', 57: 'a_μ', 58: '2o−×^', 59: '357', 60: 'g#', 61: 'qvy', 62: 'xφ', 63: '8Δ', 64: 'bdp<>', 65: '69kΣ', 66: 'uSZ', 67: 'hn+=', 68: '4FL', 69: 'P', 70: '0', 71: '→', 72: 'E', 73: 'Tω', 75: 'C', 76: 'B&', 78: 'Y', 79: 'U', 80: 'AGKORVΩ', 81: 'Q', 83: 'DN', 84: 'X', 85: 'H', 86: 'w', 91: '…', 92: '@', 96: '½', 98: '%', 100: 'M—', 101: 'm', 109: 'W' },
};
const advance = Object.fromEntries(Object.entries(faces).map(([face, by]) => [face, new Map(Object.entries(by).flatMap(([w, chars]) => [...chars].map(c => [c, Number(w) / 100] as const)))]));
/** The width of a line of text in the face a figure names; the standard faces run a little narrower than Clem's. */
export function glyphsWidth(text: string, size: number, family = '', weight: string | number = '') {
  const serif = /serif|times|georgia|cambria|garamond/i.test(family.replace(/sans-serif/gi, '')), own = /mowafy/i.test(family);
  const table = advance[(serif ? 'serif' : 'sans') + (Number(weight) >= 600 || weight === 'bold' ? ' bold' : '')];
  return [...text].reduce((w, c) => w + (/[\u0300-\u036f]/.test(c) ? 0 : !own && /\d/.test(c) ? (serif ? 0.5 : 0.556) : (table.get(c) ?? (/[\u2e80-\uffff]/.test(c) ? 1 : 0.6)) * (own ? 1 : serif ? 0.88 : 0.96)), 0) * size;
}
