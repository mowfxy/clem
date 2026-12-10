/** Reads the JSON object a model wrote in reply. Models wrap it in code fences or a sentence, and inside strings
 *  they often put a raw line break or tab ("Bad control character in string literal") or a lone backslash from
 *  LaTeX such as \alpha or \sum ("Bad escaped character"). Those are mended inside strings only, so the text
 *  means what the model meant; anything else that is broken still throws. */

// After a backslash, a letter run that is a LaTeX command rather than a JSON escape. \f and \b are never wanted in a
// document (form feed, backspace), so \frac, \beta, \bar… keep their backslash; \n, \t and \r stay escapes unless the
// word is a common command (\nabla, \theta, \rho…), because "\nThe" is a new line far more often than a command.
const LATEX = /^(?:f[a-z]|b[a-z]|n(?:abla|eq|eg|u|leq|geq|subset|exists|parallel|ewline)(?![a-zA-Z])|t(?:heta|au|imes|ext|frac|o|ilde|op|riangle|herefore)(?![a-zA-Z])|r(?:ho|ight|angle|ceil|floor|ightarrow|m)(?![a-zA-Z]))/;

// "\nu", "\neg", "\neq"…: a command, or a new line before "u = 5", "e.g.", "exists". A command only in mathematics: between
// dollar signs or \( \), at the very start of the text, or with something LaTeX hangs on it.
const EITHER = /^n(?:u|eg|eq|exists|parallel|subset)(?![a-zA-Z])/;
function inMath(said: string, rest: string) {
  if (!said.trim() || /^[a-z]+\s*[{^\\]/.test(rest)) return true;
  const open = said.replace(/\\\\?\$/g, ''), dollars = (open.match(/\$/g) || []).length;
  return dollars % 2 === 1 || Math.max(said.lastIndexOf('\\('), said.lastIndexOf('\\[')) > Math.max(said.lastIndexOf('\\)'), said.lastIndexOf('\\]'));
}

/** Escapes what JSON does not allow inside strings, leaving everything outside strings alone. */
export function mendJsonStrings(text: string, { quotes = false } = {}) {
  let out = '', inString = false, began = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (!inString) { out += c; if (c === '"') { inString = true; began = i + 1; } continue; }
    // With `quotes`, a quote ends the string only where JSON could go on after it; any other is a quote in the text
    // ("the "inconclusive" case") that the model forgot to escape.
    if (c === '"' && quotes && !closes(text, i + 1)) { out += '\\"'; continue; }
    if (c === '"') { out += c; inString = false; continue; }
    if (c === '\\') {
      const next = text[i + 1] ?? '';
      const rest = text.slice(i + 1, i + 16);
      if (/[bfnrt]/.test(next) && LATEX.test(rest) && (!EITHER.test(rest) || inMath(text.slice(began, i), rest))) { out += '\\\\'; continue; }
      if (/["\\/bfnrt]/.test(next)) { out += c + next; i++; continue; }
      if (next === 'u' && /^[0-9a-fA-F]{4}$/.test(text.slice(i + 2, i + 6))) { out += c + next; i++; continue; }
      out += '\\\\'; continue; // a lone backslash: keep it as a character
    }
    const code = c.charCodeAt(0);
    if (code < 0x20) out += c === '\n' ? '\\n' : c === '\r' ? '\\r' : c === '\t' ? '\\t' : '\\u' + code.toString(16).padStart(4, '0');
    else out += c;
  }
  return out;
}

/** Whether what follows a quote is what can follow the end of a JSON string: , : } ] or the end. After a comma, the next
 *  thing must start a value or key, so "a "b", c" keeps its inner quotes as text. */
function closes(text: string, at: number) {
  const rest = /^\s*([\s\S]?)/.exec(text.slice(at, at + 200))!, c = rest[1];
  if (c === '' || c === '}' || c === ']' || c === ':') return true;
  if (c !== ',') return false;
  return /^\s*,\s*(?:["{[\]}\d-]|true|false|null)/.test(text.slice(at, at + 200));
}

/** The outermost {…} (or […]) of a model's reply, parsed, mending strings when the plain parse fails or would turn LaTeX into
 *  control characters. */
export function parseModelJson<T = any>(raw: string, missing = 'The reply held no JSON.'): T {
  const text = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  // An object, or a list when the reply is one (calculation checks are lists); a [ in a sentence before the object
  // ("see [1]") does not count.
  const brace = text.indexOf('{'), bracket = text.indexOf('[');
  const spans = [[brace, text.lastIndexOf('}')], [bracket, text.lastIndexOf(']')]].filter(([s, e]) => s >= 0 && e > s);
  if (!spans.length) throw Error(missing);
  if (spans.length > 1 && text.startsWith('[')) spans.reverse();
  let failure: unknown;
  for (const [start, end] of spans) { try { return readBody(text.slice(start, end + 1)); } catch (error) { failure ??= error; } }
  // Words after the JSON that hold a brace of their own ("Note {x}"): the first object that closes is the answer.
  for (const [start] of spans) { const end = closing(text, start); if (end > start) try { return readBody(text.slice(start, end + 1)); } catch { /* the first error says more */ } }
  throw failure;
}
/** Where the bracket at `start` closes, strings skipped; -1 when it doesn't. */
function closing(text: string, start: number) {
  let depth = 0, inString = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) { if (c === '\\') i++; else if (c === '"') inString = false; continue; }
    if (c === '"') inString = true;
    else if (c === '{' || c === '[') depth++;
    else if ((c === '}' || c === ']') && --depth === 0) return i;
  }
  return -1;
}

/** Drops the commas models leave before a closing } or ] ({"a":1,} or [1,2,]), outside strings only. */
export function dropTrailingCommas(text: string) {
  let out = '', inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) { out += c; if (c === '\\') { out += text[i + 1] ?? ''; i++; } else if (c === '"') inString = false; continue; }
    if (c === '"') { inString = true; out += c; continue; }
    if (c === ',' && /^\s*[}\]]/.test(text.slice(i + 1, i + 200))) continue;
    out += c;
  }
  return out;
}

/**
 * One JSON value exactly as given (no searching for the outermost object), read the way parseModelJson reads one: raw
 * line breaks and tabs inside strings, LaTeX backslashes, unescaped quotes and trailing commas are mended. For a tool
 * request ({"kinetra":…}), where each of those used to cost the answer a round trip to have the model send it again.
 */
export function parseLenientJson<T = any>(text: string): T {
  return readBody(text.trim());
}

function readBody(body: string) {
  // A strict parse would accept "\frac" as a form feed followed by "rac", so mend first whenever such an escape is there.
  if (!/\\[bfnrt]/.test(body)) { try { return JSON.parse(body); } catch { /* mend below */ } }
  try { return JSON.parse(mendJsonStrings(body)); }
  catch (error) {
    // Then trailing commas ({"a":1,}), which are never meant; then quotes the model left unescaped inside strings, with and
    // without those commas. The first error is kept when nothing helps, since it points at the real fault.
    const commas = dropTrailingCommas(mendJsonStrings(body));
    for (const attempt of [() => commas, () => mendJsonStrings(body, { quotes: true }), () => dropTrailingCommas(mendJsonStrings(body, { quotes: true }))]) {
      try { return JSON.parse(attempt()); } catch { /* next */ }
    }
    throw error;
  }
}
