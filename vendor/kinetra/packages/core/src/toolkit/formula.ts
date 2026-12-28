/**
 * The one text module behind every label, title, caption, axis name, legend
 * and table cell. It takes plain text and the LaTeX that is common in
 * technical writing, with or without $...$, and never leaves a command, a
 * dollar sign or a stray brace on the page.
 *
 *   typesetText(src)              source -> formatted text (a plain string)
 *   textMetrics(text, size)       width and height of formatted text, as drawn
 *   wrapText(text, size, width)   breaks formatted text into lines
 *   finishText(svg)               last pass over a finished SVG: formatted
 *                                 text becomes tspans, bars and roots
 *
 * Formatted text is still a string, so every measure, placement and renderer
 * can carry it. A simple script is one private-use code point per glyph (see
 * text_metrics.ts); everything two-dimensional is bracketed by the codes
 * below, which measuring and finishText() lay out with the same function.
 */
import { charWidth, labelVerticalExtent, renderScriptTspans, scriptFontSize, scriptOf, scriptShift } from "./text_metrics.js";
import { gapsOf, italicFlags, italicGaps, italiciseVariables } from "../diagram/visual.js";

// --- the carrier -----------------------------------------------------------------------

const C = (n: number) => String.fromCodePoint(0xe800 + n);
const MID = C(0xfe), END = C(0xff);
/** A line break inside formatted text. */
export const LINE_BREAK = C(0xfd);
const OPEN = { frac: C(0), sqrt: C(1), root: C(2), sub: C(3), sup: C(4), scripts: C(5), vec: C(6), hat: C(7), bar: C(8), dot: C(9), ddot: C(10), tilde: C(11), under: C(12), roman: C(16), italic: C(17), bold: C(18), delim: C(19), binom: C(20) } as const;
type Kind = keyof typeof OPEN;
const KIND = new Map(Object.entries(OPEN).map(([k, c]) => [c, k as Kind]));
const group = (k: Kind, ...parts: string[]) => OPEN[k] + parts.join(MID) + END;
const CODES = /[\ue800-\ue8ff]/;
/** Whether formatted text needs the layout below (more than single-level scripts). */
export const isStructured = (t: string): boolean => CODES.test(t);

// --- vocabulary ----------------------------------------------------------------------------

/** Commands that are one character. */
const SYMBOL: Record<string, string> = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", zeta: "ζ", eta: "η", theta: "θ", vartheta: "θ", iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", omicron: "ο", pi: "π", varpi: "π", rho: "ρ", varrho: "ρ", sigma: "σ", varsigma: "ς", tau: "τ", upsilon: "υ", phi: "φ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω",
  Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π", Sigma: "Σ", Upsilon: "Υ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
  deg: "°", degree: "°", cdot: "·", cdotp: "·", bullet: "·", ast: "∗", times: "×", div: "÷", pm: "±", mp: "∓", approx: "≈", simeq: "≈", cong: "≅", sim: "~", equiv: "≡", neq: "≠", ne: "≠", le: "≤", leq: "≤", leqslant: "≤", ge: "≥", geq: "≥", geqslant: "≥", ll: "≪", gg: "≫", propto: "∝",
  to: "→", rightarrow: "→", longrightarrow: "→", leftarrow: "←", gets: "←", leftrightarrow: "↔", uparrow: "↑", downarrow: "↓", Rightarrow: "⇒", implies: "⇒", Leftarrow: "⇐", Leftrightarrow: "⇔", iff: "⇔", mapsto: "→", rightleftharpoons: "⇌",
  infty: "∞", partial: "∂", nabla: "∇", sum: "∑", prod: "∏", int: "∫", oint: "∮", iint: "∬", angle: "∠", measuredangle: "∠", perp: "⊥", parallel: "∥", mid: "|", vert: "|", Vert: "‖", lvert: "|", rvert: "|", lVert: "‖", rVert: "‖", ell: "ℓ", hbar: "ħ", Re: "Re", Im: "Im", prime: "′", circ: "°", dagger: "†", star: "⋆",
  in: "∈", notin: "∉", subset: "⊂", subseteq: "⊆", cup: "∪", cap: "∩", emptyset: "∅", varnothing: "∅", forall: "∀", exists: "∃", land: "∧", wedge: "∧", lor: "∨", vee: "∨", neg: "¬", lnot: "¬", oplus: "⊕", otimes: "⊗", odot: "⊙", therefore: "∴", because: "∵",
  ldots: "…", dots: "…", cdots: "…", vdots: "⋮", langle: "⟨", rangle: "⟩", lbrace: "{", rbrace: "}", lbrack: "[", rbrack: "]", lfloor: "⌊", rfloor: "⌋", lceil: "⌈", rceil: "⌉", triangle: "△", square: "□", checkmark: "✓", ohm: "Ω", AA: "Å", angstrom: "Å", celsius: "°C", percent: "%", micro: "μ", colon: ":", backslash: "/", And: "&", P: "¶", S: "§", imath: "i", jmath: "j",
};
const FUNCTIONS = new Set("sin cos tan cot sec csc sinh cosh tanh coth arcsin arccos arctan arccot asin acos atan exp ln log lg lim max min sup inf det dim ker arg gcd lcm deg mod Pr sgn rank tr diag div curl grad erf".split(" "));
/** Spaces, as real space characters of about the right width. */
const SPACE: Record<string, string> = { ",": "\u2009", ":": "\u2009", ";": " ", ">": " ", "!": "", " ": " ", quad: "\u2003", qquad: "\u2003\u2003", thinspace: "\u2009", space: " ", enspace: " ", nobreakspace: " ", hspace: "", vspace: "" };
/** Commands whose argument is shown as it is. */
const PASS = new Set("boxed displaystyle textstyle scriptstyle cancel bcancel xcancel not underbrace overbrace phantom mathop mathrel mathbin mathord ensuremath smash mbox hbox fbox emph limits nolimits big Big bigg Bigg bigl bigr Bigl Bigr biggl biggr Biggl Biggr middle left right normalsize small large Large footnotesize centering itshape noindent tfrac".split(" "));
const ROMAN = new Set("text textrm textnormal textsf texttt mathrm mathsf mathtt operatorname rm mbox hbox".split(" "));
const BOLD = new Set("mathbf textbf boldsymbol bm bf pmb".split(" "));
const ITALIC = new Set("mathit textit mathcal mathscr mathfrak mathbb it emph".split(" "));
const ACCENT: Record<string, Kind> = { vec: "vec", overrightarrow: "vec", hat: "hat", widehat: "hat", bar: "bar", overline: "bar", dot: "dot", ddot: "ddot", tilde: "tilde", widetilde: "tilde", underline: "under" };
const FRAC = new Set(["frac", "dfrac", "tfrac", "cfrac"]);
/** Units that may follow a number, and words that are descriptive rather than products of variables. */
const UNIT = /^(?:[pnuµμmcdkMGT]?(?:m|s|g|N|J|W|V|A|K|C|F|H|T|L|Ω|S|Pa|Hz|eV|Wb|bar|mol|rad|VA)|kWh|atm|min|h|deg|dB|rpm|ft|in|lb|psi|Nm|hr|ms|cd|lm|lx|ohms?)$/;
const WORDS = new Set("max min net tot avg rms out ext eff ref the and for if is at of to on per or not ave air oil gas low high sea nd rd th CLK RST CLR SET ENA OUT".split(" "));
const SCRIPT_WORDS = /^(?:in|out|cm|eq|th|fr|ab|bc|cd|da|ac|ad|bd|dc|ds|gs|be|ce|cb|sp|sh|rf|lo|hi|ox|id|kg|xy|yz|zx|ij|ik|jk|mn|nn|[A-Z]{2})$/;
/** Three-letter groups that are products of variables all the same. */
const PRODUCTS = /^(?:mgh|mgx|mgl|mgL|mgR|qvB|qVB|nRT|BIL|ILB|IlB|BLv|Blv|GMm|kqQ|IRt|VIt|pdV|PdV|TdS|VdP|KGH|abc|xyz|ijk|ABC|XYZ|LMN|PQR)$/;
const LETTER = /[A-Za-z\u0370-\u03ffµℓħ]/;

// --- source -> formatted text ----------------------------------------------------------------

/**
 * A backslash lost its letter when "\theta" passed through a string escape
 * (tab + "heta"). Put it back when what follows completes a known command.
 */
function restoreEscapes(s: string): string {
  const back: Record<string, string> = { "\t": "t", "\f": "f", "\b": "b", "\r": "r", "\v": "v" };
  const known = (w: string) => w in SYMBOL || FUNCTIONS.has(w) || FRAC.has(w) || w in ACCENT || ROMAN.has(w) || BOLD.has(w) || w === "right" || w === "binom" || w === "begin";
  return s.replace(/[\t\f\x08\r\v]([A-Za-z]+)/g, (m, rest: string) => {
    for (let k = rest.length; k > 0; k--) if (known(back[m[0]!]! + rest.slice(0, k))) return "\\" + back[m[0]!]! + rest;
    return " " + rest;
  }).replace(/\n(u|e|eq|abla|eg|otin)(?![A-Za-z])/g, "\\n$1").replace(/\r\n?/g, "\n").replace(/[\t\f\v\x00-\x08\x0e-\x1f]/g, " ");
}

/** Text that a person would read as money, not as mathematics between dollar signs. */
const isMoney = (body: string, next: string) => /^\s?\d[\d,.]*(?:\s|$)/.test(body) && /\s$/.test(body) || /^\d/.test(next) && !/[\\_^{}=]/.test(body);

class Parser {
  private i = 0;
  private readonly s: string[];
  private readonly math: boolean;
  private readonly inScript: boolean;
  constructor(src: string, math: boolean, inScript = false) { this.s = [...src]; this.math = math; this.inScript = inScript; }

  all(): string { let out = ""; while (this.i < this.s.length) out += this.seq(false); return out; }
  private rest(n = 40) { return this.s.slice(this.i, this.i + n).join(""); }
  private skipSpace() { while (this.s[this.i] === " ") this.i++; }

  /** A balanced {...} group's source, or undefined. An unclosed group runs to the end. */
  private braces(): string | undefined {
    this.skipSpace();
    if (this.s[this.i] !== "{") return undefined;
    let depth = 0, j = this.i;
    for (; j < this.s.length; j++) { if (this.s[j] === "\\") { j++; continue; } if (this.s[j] === "{") depth++; else if (this.s[j] === "}" && --depth === 0) break; }
    const body = this.s.slice(this.i + 1, j).join("");
    this.i = j + 1;
    return body;
  }
  private bracket(): string | undefined {
    if (this.s[this.i] !== "[") return undefined;
    const j = this.s.indexOf("]", this.i);
    if (j < 0) return undefined;
    const body = this.s.slice(this.i + 1, j).join("");
    this.i = j + 1;
    return body;
  }
  /** One argument of a command: a group, a command, or one character. */
  private arg(): string {
    const g = this.braces();
    if (g !== undefined) return g;
    this.skipSpace();
    if (this.s[this.i] === "\\") { const m = /^\\(?:[A-Za-z]+|[\s\S]|$)/.exec(this.rest())!; this.i += m[0].length; let t = m[0]; if (this.s[this.i] === "{" && !(t.slice(1) in SYMBOL)) t += "{" + this.braces() + "}"; return t; }
    return this.s[this.i++] ?? "";
  }
  private sub(src: string, script = this.inScript): string { return new Parser(src, true, script).all().trim(); }

  /** What a script applies to and how much of the text after _ or ^ belongs to it. */
  private script(): string {
    const g = this.braces();
    if (g !== undefined) return g;
    const r = this.rest(24), run = /^[A-Za-z]+/.exec(r)?.[0], num = /^[+\-−]?\d+(?:\.\d+)?/.exec(r)?.[0];
    if (num) { this.i += num.length; return num; }
    if (run && (run.length >= 3 && !PRODUCTS.test(run) || SCRIPT_WORDS.test(run))) { this.i += run.length; return run; }
    if (/^[+\-−*'′]/.test(r)) { this.i++; return r[0]!; }
    return this.arg();
  }

  private seq(stop: boolean): string {
    let out = "", lettered = "";
    const flush = () => { if (lettered) out += this.math ? group("italic", lettered) : lettered; lettered = ""; };
    /** The last visible character before this point, spaces skipped. */
    const last = () => { const t = [...(out + lettered)].filter(c => c !== " " && c !== "\u2009" && !(c === END || KIND.has(c))); return t.length ? t[t.length - 1]! : ""; };
    const op = (c: string, space: string) => { flush(); out = out.replace(/[ \u2009]+$/, ""); out += this.inScript ? c : space + c + space; this.skipSpace(); };
    while (this.i < this.s.length) {
      const c = this.s[this.i]!;
      if (c === "}") { this.i++; if (stop) break; continue; }
      if (c === "{") {
        flush();
        const body = this.braces()!;
        out += this.math ? this.sub(body) : /^\s*(?:[^,{}]*,)+[^,{}]*$/.test(body) ? "{" + new Parser(body, false).all() + "}" : new Parser(body, false).all();
        continue;
      }
      if (c === "_" || c === "^") {
        const before = /([A-Za-z]+)$/.exec(this.s.slice(0, this.i).join(""))?.[1] ?? "", after = this.s[this.i + 1];
        // Names such as RESET_N or my_signal, and a lone underscore, are text.
        const literal = after === undefined || after === " " || (!this.math && c === "_" && after !== "{" && (/^(?:[a-z]{3,}|[A-Z]{3,}|[A-Z][a-z]{2,})$/.test(before) && !PRODUCTS.test(before) || /^[a-z]{2,}$/.test(before) && !WORDS.has(/^[a-z]*/.exec(this.rest().slice(1))![0]) && /^[a-z]{3,}/.test(this.rest().slice(1)))) || (!this.math && (this.i === 0 || this.s[this.i - 1] === " ") && after !== "{");
        if (literal) { flush(); if (!this.math) out += c; this.i++; continue; }
        flush();
        let lo: string | undefined, hi: string | undefined;
        while (this.s[this.i] === "_" || this.s[this.i] === "^") { const k = this.s[this.i++]!, t = this.script(); if (k === "_") lo = (lo ?? "") + t; else hi = (hi ?? "") + t; }
        const big = /[∑∏∫∮∬]$/.test(out), fn = this.afterFn;
        out = out.replace(/\u2009$/, "") + this.scripts(lo, hi);
        // A sum's or a function's scripts are followed by what it acts on.
        if (this.math && (big || fn) && /^\s*[A-Za-z\d\\]/.test(this.rest())) { out += "\u2009"; this.skipSpace(); }
        this.afterFn = false;
        continue;
      }
      if (c === "\\") { const t = this.command(op, last, flush, x => { out += x; }, x => { if (this.math) lettered += x; else { flush(); out += x; } }); if (t === false) break; continue; }
      if (c === "~") { flush(); out += " "; this.i++; continue; }
      if (c === "&") { flush(); out += this.math ? " " : c; this.i++; continue; }
      if (!this.math) { out += c; this.i++; continue; }
      // --- mathematics: letters by role, spaces by operator ---
      if (c === " ") {
        // Only a space between words, or between a number and its unit, is kept.
        this.skipSpace();
        const next = /^[A-Za-zµμΩ]+/.exec(this.rest())?.[0] ?? "";
        flush();
        const prev = /[\d)]$/.test(last()) && !out.endsWith(END) || /[\d\ue000-\ue7ff]$/.test(out);
        if (/[A-Za-z]$/.test(last()) && out.endsWith(END) && /^\d/.test(this.rest(1)) || (prev && UNIT.test(next)) || (next && (this.isWord(next) || this.wordEnd))) out += " ";
        continue;
      }
      if (LETTER.test(c)) {
        const run = /^[A-Za-z\u0370-\u03ffµℓħ]+/.exec(this.rest())![0];
        const typed = /[ \u2009]$/.test(out), num = /\d$|\d[\ue400-\ue7ff]+$/.test((out + lettered).replace(/[ \u2009]+$/, ""));
        if (((num && (typed || run.length > 1 || /[VAWJKNΩ]/.test(run))) || this.unitChain(out)) && UNIT.test(run)) { flush(); if (num && !/[ \u2009]$/.test(out)) out += "\u2009"; out += group("roman", run); this.i += run.length; this.wordEnd = false; continue; }
        if (FUNCTIONS.has(run) && run !== "div") { this.i += run.length; flush(); out += this.fn(run, last()); continue; }
        if (this.isWord(run)) { flush(); if (out && !/[ (\u2009]$/.test(out)) out += " "; out += group("roman", run); this.i += run.length; this.wordEnd = true; if (/^[A-Za-z\d(\\]/.test(this.rest(1))) out += " "; continue; }
        this.wordEnd = false;
        // Capital Greek and π are upright by custom.
        for (const x of [...run]) { if (/[Α-Ωπ]/.test(x)) { flush(); out += group("roman", x); } else lettered += x; }
        this.i += [...run].length;
        continue;
      }
      this.i++;
      if (c === "'") { let n = 1; while (this.s[this.i] === "'") { this.i++; n++; } flush(); out += n === 1 ? "′" : n === 2 ? "″" : "′".repeat(n); continue; }
      this.operator(c, op, last, flush, x => { out += x; });
    }
    flush();
    return out;
  }
  /** Whether the last thing written was an upright word. */
  private wordEnd = false;
  private afterFn = false;
  private isWord(run: string) { return WORDS.has(run) || /^[A-Z]{4,}$/.test(run) || (/^[A-Z]?[a-z]{3,}$/.test(run) && !PRODUCTS.test(run) && !FUNCTIONS.has(run)); }
  /** Whether text ends in a unit and a unit operator, as in "m/" or "N·". */
  private unitChain(out: string) { const m = /\ue810([^\ue8ff]+)\ue8ff(?:[\ue000-\ue7ff]*|\ue804[^\ue8ff]*\ue8ff)*[\s\u2009]*[/·⋅]?[\s\u2009]*$/.exec(out); return !!m && UNIT.test(m[1]!); }
  /** A function's name, set off from what stands before it and from a plain argument after it. */
  private fn(name: string, prev: string): string {
    this.wordEnd = false; this.afterFn = true;
    const gap = prev && !/[([{|=+−\-*/<>,^]/.test(prev) ? "\u2009" : "";
    this.skipSpace();
    return gap + group("roman", name) + (/^[_^([{|]|^\\(?:left|big)|^$|^[)\],=]/.test(this.rest(8)) ? "" : "\u2009");
  }
  private operator(c: string, op: (c: string, space: string) => void, last: () => string, flush: () => void, put: (x: string) => void) {
    this.wordEnd = false;
    const two = c + (this.s[this.i] ?? ""), pair: Record<string, string> = { "<=": "≤", ">=": "≥", "!=": "≠", "->": "→", "=>": "⇒", "+-": "±", "<<": "≪", ">>": "≫" };
    if (pair[two]) { this.i++; c = pair[two]!; }
    if (c === "-") c = "−";
    if (c === "*") c = "·";
    const unary = /^$|[([{|=<>≤≥≈≠≡→⇒+−±×·/,∝⟨]/.test(last());
    if (/[=<>≤≥≈≠≡≅∝→←↔⇒⇐⇔⇌≪≫~∈∉⊂⊆⊥∥]/.test(c)) op(c, " ");
    else if (/[+−±∓×÷∗∪∩∧∨⊕⊗]/.test(c)) { if (unary) { flush(); put(c); } else op(c, " "); }
    else if (c === "·") op(c, "\u2009");
    else if (/[∑∏]/.test(c)) { flush(); put(c + "\u2009"); this.skipSpace(); }
    else if (c === "," || c === ";") { flush(); put(c); if (/^\s*\d{3}(?!\d)/.test(this.rest(6)) && /\d/.test(last()) && this.rest(1) !== " ") return; if (!this.inScript) put("\u2009"); this.skipSpace(); }
    else { flush(); put(c); }
  }

  scripts(lo: string | undefined, hi: string | undefined): string {
    const simple = (t: string, base: number) => {
      const s = [...t];
      // One glyph per code point: the form every measure and check already knows.
      return s.length > 0 && s.every(c => c.codePointAt(0)! < 0x400 && !/[\\_^{}$]/.test(c)) ? s.map(c => String.fromCodePoint(base + c.codePointAt(0)!)).join("") : undefined;
    };
    const plain = (t: string) => t.replace(/−/g, "-").replace(/\\([A-Za-z]+) ?/g, (m, n: string) => { const v = SYMBOL[n]; return v !== undefined && n !== "circ" && [...v].every(c => c.codePointAt(0)! < 0x400) ? v : m; }).replace(/^\\(?:text|mathrm|textrm|rm|operatorname)\s*\{([^{}\\]*)\}$/, "$1").replace(/^\\(max|min|exp|log|ln)$/, "$1").trim();
    if (hi !== undefined && lo === undefined) {
      const t = hi.trim();
      if (/^(?:\\circ|\\degree|\\deg|°|o)$/.test(t) && (t !== "o" || !this.math)) return "°";
      if (/^(?:\\prime\s*)+$/.test(t)) return "′".repeat(t.split("\\prime").length - 1);
      if (/^\\circ\s*[CF]$|^\\circ\s*\\(?:text|mathrm)\{[CF]\}$/.test(t)) return "°" + /[CF]/.exec(t.replace("\\circ", ""))![0];
    }
    if (lo !== undefined && !lo.trim()) lo = undefined;
    if (hi !== undefined && !hi.trim()) hi = undefined;
    if (lo === undefined && hi === undefined) return "";
    const deep = (t: string) => new Parser(plain(t), true, true).all().trim();
    if (this.inScript || (lo !== undefined && hi !== undefined)) return lo !== undefined && hi !== undefined ? group("scripts", deep(lo), deep(hi)) : lo !== undefined ? group("sub", deep(lo)) : group("sup", deep(hi!));
    const [t, base, k] = lo !== undefined ? [plain(lo), 0xe000, "sub"] as const : [plain(hi!), 0xe400, "sup"] as const;
    return simple(t, base) ?? group(k, deep(t));
  }

  private command(op: (c: string, space: string) => void, last: () => string, flush: () => void, put: (x: string) => void, letter: (x: string) => void): boolean | void {
    const m = /^\\([A-Za-z]+|[\s\S]|$)/.exec(this.rest())!, name = m[1]!;
    this.i += [...m[0]].length;
    const was = this.wordEnd;
    this.wordEnd = false;
    const pass = (t: string) => { flush(); put(t); };
    if (name === "") return;
    if (name === "\\") { this.bracket(); return pass(/^\s*$/.test(this.rest(200)) ? "" : LINE_BREAK); }
    if (name === "(" || name === ")" || name === "[" || name === "]") return;
    if (name in SPACE) { if (name === "hspace" || name === "vspace") this.braces(); return pass(this.inScript ? "" : SPACE[name]!); }
    if (!/[A-Za-z]/.test(name)) return pass(name); // \% \$ \{ \} \_ \& \#
    if (FRAC.has(name)) { flush(); const a = this.arg(), b = this.arg(); return put(this.fraction(a, b)); }
    if (name === "binom" || name === "dbinom") { const a = this.arg(), b = this.arg(); return pass(this.inScript ? `(${this.sub(a)}, ${this.sub(b)})` : group("binom", this.sub(a), this.sub(b))); }
    if (name === "sqrt") { const n = this.bracket(), b = this.sub(this.arg()); return pass(n ? group("root", this.sub(n, true), b) : group("sqrt", b)); }
    if (name in ACCENT) return pass(group(ACCENT[name]!, this.sub(this.arg())));
    if (name === "left" || name === "right" || /^[bB]igg?[lr]?$/.test(name)) { if (name === "left") return pass(this.delimited()); this.skipSpace(); if (name !== "right") return; const d = this.delimiter(); return pass(d === "." ? "" : d); }
    if (ROMAN.has(name)) { const a = this.arg(); const t = new Parser(a, false, this.inScript).all(); flush(); put(group("roman", t)); this.wordEnd = /[A-Za-z]{2,}$/.test(t); return; }
    if (BOLD.has(name)) return pass(group("bold", this.sub(this.arg())));
    if (ITALIC.has(name)) return pass(group("italic", new Parser(this.arg(), false, this.inScript).all()));
    if (name === "SI" || name === "qty" || name === "unit" || name === "si") { this.bracket(); const n = name === "SI" || name === "qty" ? this.arg() : "", u = this.arg(); return pass((n ? this.sub(n) + "\u2009" : "") + this.unit(u)); }
    if (name === "num") return pass(this.sub(this.arg()));
    if (name === "ce" || name === "chemfig") return pass(group("roman", this.chemistry(this.arg())));
    if (name === "textcolor" || name === "color" || name === "colorbox") { this.braces(); return; }
    if (name === "href") { this.braces(); return; }
    if (name === "overset" || name === "stackrel" || name === "xrightarrow") { const a = this.arg(); if (name === "xrightarrow") { op("→", " "); return; } const b = this.arg(); return pass(this.sub(b) + group("sup", this.sub(a, true))); }
    if (name === "underset") { const a = this.arg(), b = this.arg(); return pass(this.sub(b) + group("sub", this.sub(a, true))); }
    if (name === "text" || name === "label" || name === "tag" || name === "begin" || name === "end") { const env = this.braces(); if (name === "begin" && env && /array|tabular/.test(env)) this.braces(); return; }
    if (FUNCTIONS.has(name) && name !== "deg") return pass(this.fn(name, was ? "" : last()));
    if (name in SYMBOL) {
      const v = SYMBOL[name]!;
      // A command swallows the space after it only when a letter follows, as it does in print.
      if (this.math) { this.skipSpace(); if (LETTER.test(v)) return /[Α-Ωπ]/.test(v) || v.length > 1 ? pass(group("roman", v)) : letter(v); if (v.length > 1) return pass(v); this.operator(v, op, last, flush, put); return; }
      return pass(v);
    }
    if (PASS.has(name)) return;
    // Unknown: its argument if it has one, else its name as a word.
    if (this.s[this.i] === "{") return;
    if (/^n[A-Z]/.test(name)) return pass(LINE_BREAK + name.slice(1));
    pass(group("roman", (last() ? "\u2009" : "") + name)); this.wordEnd = true;
  }

  private fraction(a: string, b: string): string {
    if (this.inScript) { const p = (t: string) => { const v = this.sub(t); return /[+−±=]| /.test(v) ? `(${v})` : v; }; return p(a) + "/" + p(b); }
    return group("frac", this.sub(a), this.sub(b));
  }
  private delimiter(): string {
    this.skipSpace();
    const m = /^(?:\\([A-Za-z]+)|\\([{}|])|([\s\S]))/.exec(this.rest());
    if (!m) return ".";
    this.i += m[0].length;
    return m[1] ? SYMBOL[m[1]] ?? "." : m[2] ? (m[2] === "|" ? "‖" : m[2]) : m[3]!;
  }
  /** \left( ... \right): the brackets grow with what is between them. */
  private delimited(): string {
    const a = this.delimiter();
    let depth = 1, j = this.i;
    for (; j < this.s.length; j++) if (this.s[j] === "\\") { const w = /^\\(left|right)(?![A-Za-z])/.exec(this.s.slice(j, j + 8).join(""))?.[1]; if (w === "left") depth++; else if (w === "right" && --depth === 0) break; }
    const body = this.sub(this.s.slice(this.i, j).join(""));
    this.i = Math.min(this.s.length, j + 6);
    const b = j < this.s.length ? this.delimiter() : ".";
    return isStructured(body) && !this.inScript ? group("delim", a + b, body) : (a === "." ? "" : a) + body + (b === "." ? "" : b);
  }
  /** Units as typed ("m/s^2") or as siunitx names (\meter\per\second\squared). */
  private unit(u: string): string {
    const N: Record<string, string> = { meter: "m", metre: "m", second: "s", gram: "g", kilogram: "kg", newton: "N", joule: "J", watt: "W", volt: "V", ampere: "A", kelvin: "K", coulomb: "C", farad: "F", henry: "H", tesla: "T", hertz: "Hz", pascal: "Pa", ohm: "Ω", mole: "mol", radian: "rad", degree: "°", celsius: "°C", percent: "%", liter: "L", litre: "L", minute: "min", hour: "h", electronvolt: "eV", weber: "Wb", kilo: "k", milli: "m", micro: "μ", nano: "n", pico: "p", centi: "c", mega: "M", giga: "G", squared: "^2", cubed: "^3", per: "/" };
    return group("roman", new Parser(u.replace(/\\([A-Za-z]+)\s*/g, (m, n: string) => N[n] ?? m).replace(/\./g, "·"), false).all());
  }
  private chemistry(t: string): string { return new Parser(t.replace(/->/g, " → ").replace(/([A-Za-z)\]])(\d+)/g, "$1_{$2}").replace(/\^?(\d*[+-])(?=\s|$)/g, "^{$1}"), false).all().replace(/ {2,}/g, " "); }
}

/** Commands that stand for one character become that character, so that plain labels stay plain. */
const symbols = (s: string) => s.replace(/\\([A-Za-z]+)(?![A-Za-z])/g, (m, n: string) => (n in SYMBOL && n !== "circ" && n !== "prime" && !["Re", "Im", "int", "sum", "prod", "deg", "in", "mid", "div"].includes(n) ? SYMBOL[n]! : n === "deg" ? "°" : m));

/** Whether a source without dollar signs is a formula rather than a sentence that contains one. */
function isFormula(s: string): boolean {
  const bare = s.replace(/\\(?:text|textrm|mathrm|operatorname|mathbf|textbf)\s*\{[^{}]*\}/g, " ").replace(/[_^]\s*(?:\{[^{}]*\}|[A-Za-z]+)/g, "").replace(/\\[A-Za-z]+/g, " ");
  return !(bare.match(/[A-Za-z]{3,}/g) ?? []).some(w => !PRODUCTS.test(w) && !FUNCTIONS.has(w) && !UNIT.test(w)) && !/[a-z]{2,} [a-z]{2,}/.test(bare);
}

/** Text outside mathematics: words as typed, light markup, true minus signs and comparison signs. */
function plainText(src: string): string {
  const t = symbols(src.replace(/(\\[A-Za-z]+) +(?=[A-Za-z](?![A-Za-z]))/g, (m, c: string) => (LETTER.test(SYMBOL[c.slice(1)] ?? "") ? c + "\u0002" : m))).replace(/\u0002/g, "").replace(/<=/g, "≤").replace(/>=/g, "≥").replace(/!=/g, "≠").replace(/(^|[^-<])-(?:-)?>/g, "$1→")
    .replace(/(^|[\s(=<>≤≥≈,:[])-(?=\d|\.\d|[A-Za-zα-ω](?![A-Za-z]))/g, "$1−").replace(/([=(]\s*)-(?=[A-Za-zα-ω])/g, "$1−")
    .replace(/([\d)}\]A-Za-zα-ω]) - (?=[\dA-Za-zα-ω(])/g, (m, a: string, at: number, all: string) => (/[=^]/.test(all) ? `${a} − ` : m));
  return new Parser(t, false).all();
}

const memo = new Map<string, string>();
/**
 * Formats label source for measuring and drawing. Never fails: what it does
 * not know is shown as readable words. Text that is already formatted is
 * returned unchanged.
 */
export function typesetText(src: string): string {
  const hit = memo.get(src);
  if (hit !== undefined) return hit;
  if (memo.size > 4000) memo.clear();
  const out = /[\ue000-\ue8ff]/.test(src) ? src : format(src);
  memo.set(src, out);
  return out;
}

function format(raw: string): string {
  let s = restoreEscapes(raw);
  // A file path is text, not mathematics.
  if (/(?:^|\s)[A-Za-z]:\\[^\s$]/.test(s)) return group("roman", s.replace(/\n/g, " "));
  // A backslash standing alone between two names divides them ("AB \\ CD" on a Karnaugh map).
  if (/^[^\\$]*\S \\ \S[^\\$]*$/.test(s)) return s.split(" \\ ").map(formatOne).join(" \\ ");
  s = s.replace(/\$\$/g, "$").replace(/\\[()[\]]/g, m => (/[([]/.test(m[1]!) ? "$" : "$")).replace(/(\d)(?:\s|~|\\[, ;])*\\mu\s*(?:\\(?:text|mathrm)\{([A-Za-z])\}|([mFHsAgNVWC])(?![A-Za-z]))/g, "$1 μ$2$3");
  if (!/\$/.test(s.replace(/\\\$/g, ""))) return tidy(s.split("\n").map(formatOne).join(LINE_BREAK));
  // Mathematics between dollar signs, words outside them.
  let out = "", at = 0;
  const part = (t: string) => t.split("\n").map(l => (/\\[A-Za-z]/.test(symbols(l)) ? formatOne(l) : plainText(l))).join(LINE_BREAK);
  for (const m of s.matchAll(/(?<!\\)\$([^$]*?)(?<!\\)\$/g)) {
    if (m.index! < at) continue;
    if (isMoney(m[1]!, s.slice(m.index! + m[0].length))) continue;
    out += part(s.slice(at, m.index!)) + new Parser(m[1]!.replace(/\n/g, " "), true).all();
    at = m.index! + m[0].length;
  }
  let tail = s.slice(at);
  // A dollar sign left over is money before a number, otherwise half of a pair.
  tail = tail.replace(/(?<!\\)\$(?!\d)/g, "");
  return tidy(out + part(tail));
}
function formatOne(line: string): string {
  const t = line.replace(/(?<!\\)\$(?!\d)/g, "");
  return /\\[A-Za-z,;:!\\{}%$#&_ ]/.test(symbols(t)) && isFormula(t) ? new Parser(t, true).all() : plainText(t);
}
/** Joins neighbouring groups of one style and drops doubled or outer spaces. */
function tidy(t: string): string {
  if (!CODES.test(t)) return t;
  for (const c of [OPEN.italic, OPEN.roman]) t = t.replace(new RegExp(`${c}([^\ue800-\ue8ff]*)${END}${c}`, "g"), `${c}$1`);
  t = t.replace(new RegExp(`[ \u2009]*${LINE_BREAK}[ \u2009]*`, "g"), LINE_BREAK).replace(new RegExp(` (${OPEN.roman})\u2009`, "g"), " $1");
  return t.replace(/^ +| +$/g, "").replace(/ {2,}/g, " ");
}

// --- reading it back ---------------------------------------------------------------------------

type Node = { k: "text"; chars: string[] } | { k: Kind; parts: Node[][] };
const trees = new Map<string, Node[][]>();
/** Formatted text as a tree, one node list per line. */
function tree(t: string): Node[][] {
  const hit = trees.get(t);
  if (hit) return hit;
  if (trees.size > 4000) trees.clear();
  const s = [...t];
  let i = 0;
  const list = (top: boolean): Node[][] => {
    const parts: Node[][] = [[]];
    const add = (n: Node) => parts[parts.length - 1]!.push(n);
    while (i < s.length) {
      const c = s[i++]!, k = KIND.get(c);
      if (k) add({ k, parts: list(false) });
      else if (c === END) { if (!top) return parts; }
      else if (c === MID ? !top : top && c === LINE_BREAK) parts.push([]);
      else if (c === LINE_BREAK || c === MID) { const l = parts[parts.length - 1]!, e = l[l.length - 1]; if (e?.k === "text") (e as { chars: string[] }).chars.push(" "); else add({ k: "text", chars: [" "] }); }
      else { const l = parts[parts.length - 1]!, e = l[l.length - 1]; if (e?.k === "text") (e as { chars: string[] }).chars.push(c); else add({ k: "text", chars: [c] }); }
    }
    return parts;
  };
  const out = list(true);
  trees.set(t, out);
  return out;
}

/** Formatted text as one readable line: scripts as plain characters, a fraction as a/b. */
export function plainText1(t: string): string {
  const wrap = (x: string) => (/[\s+−=/·]/.test(x) ? `(${x})` : x);
  const read = (ns: Node[]): string => ns.map(n => {
    if (n.k === "text") return n.chars.map(c => scriptOf(c)?.ch ?? c).join("");
    const p = n.parts.map(read);
    if (n.k === "frac") return `${wrap(p[0]!)}/${wrap(p[1] ?? "")}`;
    if (n.k === "binom") return `(${p[0]} over ${p[1] ?? ""})`;
    if (n.k === "sqrt") return `√${wrap(p[0]!)}`;
    if (n.k === "root") return `${p[0]}√${wrap(p[1] ?? "")}`;
    if (n.k === "delim") return [...p[0]!][0]!.replace(".", "") + (p[1] ?? "") + ([...p[0]!][1] ?? "").replace(".", "");
    return p.join("");
  }).join("");
  return tree(t).map(read).join(" ");
}

// --- layout ---------------------------------------------------------------------------------------

export interface TextRun { x: number; y: number; w: number; s: string; size: number; italic: boolean; bold: boolean }
interface Stroke { d: string; w: number; fill: boolean }
interface BoxT { w: number; above: number; below: number; runs: TextRun[]; paths: { x: number; y: number; draw: (x: number, y: number) => Stroke }[] }
interface Style { italic?: boolean; bold?: boolean }

const r2 = (n: number) => Math.round(n * 100) / 100;
/** Weight of a fraction's bar, a root or an accent: a hairline in proportion to the letters. */
const bar = (size: number) => (size < 10 ? 0.8 : size < 14 ? 1 : 1.2);
const BOLD_WIDTH = 1.08;
const glyphs = (s: string, size: number, bold: boolean) => { let w = 0; for (const c of s) w += charWidth(c); return w * size / 1000 * (bold ? BOLD_WIDTH : 1); };
/** Ink of a run above and below its baseline, by the letters it holds. */
function tight(s: string, size: number) {
  let a = 0.53, b = 0.02;
  for (const c of s) { if (!/[acemnorsuvwxz.,;:αγεηικμνοπρστυχω+−=·~\s\u2009-]/.test(c)) a = 0.75; if (/[gjpqyQ,;()[\]{}|/βγζημξρφχψς∫∑∏$@]/.test(c)) b = Math.max(b, 0.22); if (/[∫∑∏()[\]{}|⟨⟩Å]/.test(c)) a = Math.max(a, 0.8); }
  return { above: a * size, below: b * size };
}
const small = (size: number) => Math.max(8, Math.round(size * 0.75));
const at = (b: BoxT, x: number, y: number, into: BoxT) => { for (const r of b.runs) into.runs.push({ ...r, x: r.x + x, y: r.y + y }); for (const p of b.paths) into.paths.push({ ...p, x: p.x + x, y: p.y + y }); into.above = Math.max(into.above, b.above - y); into.below = Math.max(into.below, b.below + y); };
const empty = (): BoxT => ({ w: 0, above: 0, below: 0, runs: [], paths: [] });
const P = (x: number, y: number) => `${r2(x)} ${r2(y)}`;

function setRow(nodes: Node[], size: number, st: Style, level: number): BoxT {
  const out = empty();
  // Italics of text without an explicit style, judged with the whole row in view.
  const flat = nodes.flatMap(n => (n.k === "text" ? n.chars : ["\u0001"])), flags = st.italic === undefined ? italicFlags(flat) : [];
  let k = 0, prev: { above: number; below: number; tall: boolean } = { above: size * 0.75, below: 0, tall: false };
  const put = (b: BoxT, y = 0) => { at(b, out.w, y, out); out.w += b.w; };
  /** Room for an italic letter that leans over what follows it. */
  const correct = (first: string, italic: boolean, script: boolean) => { const p = out.runs[out.runs.length - 1]; if (p?.italic && Math.abs(p.x + p.w - out.w) < 0.01 && (!italic || script)) out.w += (italicGaps([p.s.slice(-1), first], [true, false])[0] ?? 0) * p.size; else if (p && !p.italic && italic && Math.abs(p.x + p.w - out.w) < 0.01) out.w += (italicGaps([p.s.slice(-1), first], [false, true])[0] ?? 0) * p.size; };
  const run = (s: string, sz: number, italic: boolean, y: number) => {
    correct(s[0] ?? "", italic, y !== 0);
    const w = glyphs(s, sz, !!st.bold), t = tight(s, sz);
    out.runs.push({ x: out.w, y, w, s, size: sz, italic, bold: !!st.bold }); out.w += w;
    out.above = Math.max(out.above, t.above - y); out.below = Math.max(out.below, t.below + y);
  };
  const lift = (ss: number) => Math.min(scriptShift(size, "sup"), prev.tall ? -(prev.above - ss * 0.4) : 0), drop = () => Math.max(scriptShift(size, "sub"), prev.tall ? prev.below + size * 0.08 : 0);
  for (const n of nodes) {
    if (n.k === "text") {
      for (let i = 0; i < n.chars.length;) {
        const s0 = scriptOf(n.chars[i]!), it = (j: number) => st.italic ?? flags[k + j] ?? false;
        let j = i + 1;
        while (j < n.chars.length && scriptOf(n.chars[j]!)?.kind === s0?.kind && it(j) === it(i)) j++;
        const s = n.chars.slice(i, j).map(c => scriptOf(c)?.ch ?? c).join(""), ss = level ? small(size) : scriptFontSize(size);
        if (s0) run(s, ss, it(i), s0.kind === "sub" ? drop() : lift(ss));
        else { run(s, size, it(i), 0); if (s.trim()) prev = { ...tight(s.slice(-1), size), tall: false }; }
        i = j;
      }
      k += n.chars.length;
      continue;
    }
    k++;
    const inner = (p: number, sz = size, style = st, lv = level) => setRow(n.parts[p] ?? [], sz, style, lv);
    const b = empty();
    switch (n.k) {
      case "roman": case "italic": case "bold": { const c = inner(0, size, n.k === "bold" ? { ...st, bold: true } : { ...st, italic: n.k === "italic" }), f = c.runs[0]; if (f && f.x === 0) correct(f.s[0] ?? "", f.italic, false); put(c); if (c.runs.length) prev = { above: c.above, below: c.below, tall: false }; continue; }
      case "sub": case "sup": { const ss = small(size), c = inner(0, ss, st, level + 1); correct("0", false, true); put(c, n.k === "sub" ? drop() : lift(ss)); continue; }
      case "scripts": {
        const ss = small(size), lo = inner(0, ss, st, level + 1), hi = inner(1, ss, st, level + 1);
        let yl = drop(), yh = lift(ss);
        correct("0", false, true);
        const gap = yl - lo.above - (yh + hi.below);
        if (gap < 1) { yl += (1 - gap) * 0.4; yh -= (1 - gap) * 0.6; }
        at(lo, out.w, yl, out); at(hi, out.w, yh, out); out.w += Math.max(lo.w, hi.w);
        continue;
      }
      case "frac": case "binom": {
        const fs = level ? small(size) : Math.max(9, Math.round(size * 0.84)), a = inner(0, fs, st, level + 1), d = inner(1, fs, st, level + 1);
        const pad = size * 0.1, side = size * (n.k === "binom" ? 0.34 : 0.1), w = Math.max(a.w, d.w) + 2 * pad, axis = -size * 0.28, thick = bar(size), gap = size * 0.15;
        at(a, side + (w - a.w) / 2, axis - gap - thick / 2 - a.below, b); at(d, side + (w - d.w) / 2, axis + gap + thick / 2 + d.above, b);
        b.w = w + 2 * side;
        if (n.k === "frac") b.paths.push({ x: side, y: axis, draw: (x, y) => ({ d: `M ${P(x, y)} L ${P(x + w, y)}`, w: thick, fill: false }) });
        else { bracket(b, "(", 0, side, size); bracket(b, ")", b.w - side, side, size); }
        break;
      }
      case "sqrt": case "root": {
        const c = inner(n.k === "root" ? 1 : 0), w = bar(size), sign = size * 0.62, top = -(Math.max(c.above, size * 0.6) + size * 0.16), foot = Math.max(c.below, 0) + size * 0.04;
        let lead = 0;
        if (n.k === "root") { const ix = inner(0, small(size), st, level + 1); lead = Math.max(0, ix.w - size * 0.26); at(ix, 0, -size * 0.42, b); }
        at(c, lead + sign, 0, b);
        b.w = lead + sign + c.w + size * 0.12;
        b.paths.push({ x: lead, y: 0, draw: (x, y) => ({ d: `M ${P(x + size * 0.04, y - size * 0.26)} L ${P(x + size * 0.16, y - size * 0.34)} L ${P(x + size * 0.33, y + foot)} L ${P(x + sign - size * 0.05, y + top)} L ${P(x + sign + c.w + size * 0.08, y + top)}`, w, fill: false }) });
        b.above = Math.max(b.above, -top + w); b.below = Math.max(b.below, foot + w);
        break;
      }
      case "delim": {
        const ends = [...(n.parts[0]?.[0]?.k === "text" ? (n.parts[0][0] as { chars: string[] }).chars : [])], c = inner(1), wide = size * 0.34;
        const [l, r] = [ends[0] ?? ".", ends[1] ?? "."], left = l === "." ? 0 : wide, right = r === "." ? 0 : wide;
        at(c, left, 0, b); b.w = left + c.w + right;
        if (left) bracket(b, l, 0, wide, size);
        if (right) bracket(b, r, left + c.w, wide, size);
        break;
      }
      default: { // accents
        const c = inner(0), w = bar(size), slant = c.runs.some(r => r.italic) ? size * 0.06 : 0;
        at(c, 0, 0, b); b.w = c.w;
        const under = n.k === "under", need = n.k === "vec" ? size * 0.52 : n.k === "hat" || n.k === "tilde" ? size * 0.42 : 0, len = Math.max(c.w * 0.92, need), x0 = (c.w - len) / 2 + (under ? 0 : slant), y0 = under ? Math.max(c.below, 0) + size * 0.12 : -(c.above + size * (n.k === "vec" ? 0.17 : 0.12));
        // An accent wider than its letter pushes the neighbours away.
        const grow = Math.max(0, x0 + len - c.w - size * 0.06, -x0 - size * 0.06);
        if (grow) { for (const q of b.runs) q.x += grow; b.w += 2 * grow; }
        if (!under) b.w = Math.max(b.w, x0 + len + grow + w / 2);
        const h = size * 0.12;
        const draw = (x: number, y: number): Stroke => {
          const X = x + x0 + grow, e = X + len, m = X + len / 2, dot = (cx: number) => `M ${P(cx - h / 2, y)} A ${r2(h / 2)} ${r2(h / 2)} 0 1 0 ${P(cx + h / 2, y)} A ${r2(h / 2)} ${r2(h / 2)} 0 1 0 ${P(cx - h / 2, y)} Z`;
          if (n.k === "vec") return { d: `M ${P(X, y)} L ${P(e, y)} M ${P(e - size * 0.17, y - size * 0.12)} L ${P(e, y)} L ${P(e - size * 0.17, y + size * 0.12)}`, w, fill: false };
          if (n.k === "hat") return { d: `M ${P(m - Math.min(len, size) / 2, y + h * 0.4)} L ${P(m, y - h)} L ${P(m + Math.min(len, size) / 2, y + h * 0.4)}`, w, fill: false };
          if (n.k === "tilde") return { d: `M ${P(X, y + h * 0.3)} Q ${P(X + len / 4, y - h * 1.1)} ${P(m, y - h * 0.2)} Q ${P(X + len * 0.75, y + h * 0.7)} ${P(e, y - h * 0.7)}`, w, fill: false };
          if (n.k === "dot") return { d: dot(m), w: 0, fill: true };
          if (n.k === "ddot") return { d: `${dot(m - h)} ${dot(m + h)}`, w: 0, fill: true };
          return { d: `M ${P(X, y)} L ${P(e, y)}`, w, fill: false };
        };
        b.paths.push({ x: 0, y: y0, draw });
        if (under) b.below = Math.max(b.below, y0 + w); else b.above = Math.max(b.above, -y0 + h + w / 2);
      }
    }
    put(b);
    prev = { above: b.above, below: b.below, tall: true };
  }
  return out;
}

/** A bracket as tall as box `b`, drawn at `x` in a slot `w` wide. */
function bracket(b: BoxT, c: string, x: number, w: number, size: number) {
  const top = -(b.above + size * 0.06), foot = b.below + size * 0.06, line = bar(size), a = w * 0.3, z = w * 0.78;
  b.paths.push({ x, y: 0, draw: (X, Y) => {
    const t = Y + top, f = Y + foot, m = (t + f) / 2, L = X + a, R = X + z, q = Math.min(size * 0.5, (f - t) / 4);
    const d = c === "(" ? `M ${P(R, t)} Q ${P(L - w * 0.12, t + q * 0.7)} ${P(L - w * 0.02, m)} Q ${P(L - w * 0.12, f - q * 0.7)} ${P(R, f)}` : c === ")" ? `M ${P(L, t)} Q ${P(R + w * 0.12, t + q * 0.7)} ${P(R + w * 0.02, m)} Q ${P(R + w * 0.12, f - q * 0.7)} ${P(L, f)}`
      : c === "[" ? `M ${P(R, t)} L ${P(L, t)} L ${P(L, f)} L ${P(R, f)}` : c === "]" ? `M ${P(L, t)} L ${P(R, t)} L ${P(R, f)} L ${P(L, f)}`
      : c === "{" ? `M ${P(R, t)} Q ${P(X + w * 0.5, t)} ${P(X + w * 0.5, t + q * 0.6)} L ${P(X + w * 0.5, m - q * 0.6)} Q ${P(X + w * 0.5, m)} ${P(X + w * 0.22, m)} Q ${P(X + w * 0.5, m)} ${P(X + w * 0.5, m + q * 0.6)} L ${P(X + w * 0.5, f - q * 0.6)} Q ${P(X + w * 0.5, f)} ${P(R, f)}`
      : c === "}" ? `M ${P(L, t)} Q ${P(X + w * 0.5, t)} ${P(X + w * 0.5, t + q * 0.6)} L ${P(X + w * 0.5, m - q * 0.6)} Q ${P(X + w * 0.5, m)} ${P(X + w * 0.78, m)} Q ${P(X + w * 0.5, m)} ${P(X + w * 0.5, m + q * 0.6)} L ${P(X + w * 0.5, f - q * 0.6)} Q ${P(X + w * 0.5, f)} ${P(L, f)}`
      : c === "⟨" || c === "<" ? `M ${P(R, t)} L ${P(L, m)} L ${P(R, f)}` : c === "⟩" || c === ">" ? `M ${P(L, t)} L ${P(R, m)} L ${P(L, f)}`
      : c === "‖" ? `M ${P(X + w * 0.35, t)} L ${P(X + w * 0.35, f)} M ${P(X + w * 0.65, t)} L ${P(X + w * 0.65, f)}` : `M ${P(X + w / 2, t)} L ${P(X + w / 2, f)}`;
    return { d, w: line, fill: false };
  } });
  b.above = -top + line / 2; b.below = foot + line / 2;
}

export interface TextMetrics { w: number; above: number; below: number }
interface Block extends TextMetrics { lines: { box: BoxT; y: number }[] }
const blocks = new Map<string, Block>();
function setBlock(t: string, size: number, bold = false): Block {
  const key = `${size}|${bold ? 1 : 0}|${t}`, hit = blocks.get(key);
  if (hit) return hit;
  if (blocks.size > 4000) blocks.clear();
  const base = labelVerticalExtent(size), lines: Block["lines"] = [];
  let y = 0, w = 0, above = 0, below = 0;
  tree(t).forEach((ns, i) => {
    const box = setRow(ns, size, bold ? { bold: true } : {}, 0);
    // A line of ordinary text takes the room any text might need; taller formulas take their own.
    const a = Math.max(base.above, box.above + 0.5), b = Math.max(base.below, box.below + 0.5);
    if (i) y += Math.max(size * 1.28, below - y + a + size * 0.06);
    lines.push({ box, y });
    w = Math.max(w, box.w); if (!i) above = a; below = y + b;
  });
  const out = { w, above, below, lines };
  blocks.set(key, out);
  return out;
}

/** Width of formatted text and its extent above and below the first line's baseline, in px. */
export function textMetrics(t: string, size: number): TextMetrics {
  if (isStructured(t)) { const { w, above, below } = setBlock(t, size); return { w, above, below }; }
  const e = labelVerticalExtent(size), ss = scriptFontSize(size);
  let w = 0, { above, below } = e;
  for (const c of t) {
    w += charWidth(c);
    const k = scriptOf(c)?.kind;
    if (k === "sub") below = Math.max(below, scriptShift(size, "sub") + ss * 0.22); else if (k === "sup") above = Math.max(above, -scriptShift(size, "sup") + ss * 0.92);
  }
  const g = gapsOf(t);
  return { w: w * size / 1000 + g.base * size + g.script * ss, above, below };
}

// --- line breaking ------------------------------------------------------------------------------

/**
 * Breaks formatted text at spaces so that no line is wider than `width`, with
 * lines of similar length. A break never falls inside a formula's group, nor
 * between a number and its unit or a sign and its operands when another place
 * will do. Returns the text unchanged when it fits or cannot be broken.
 */
export function wrapText(t: string, size: number, width: number, maxLines = 3): string {
  if (textMetrics(t, size).w <= width) return t;
  return t.split(LINE_BREAK).map(line => {
    const s = [...line], words: { s: string; glue: number }[] = [];
    let depth = 0, cur = "";
    for (let i = 0; i < s.length; i++) {
      const c = s[i]!;
      if (KIND.has(c)) depth++; else if (c === END) depth--;
      if (c === " " && !depth && cur) {
        const next = s[i + 1] ?? "", before = cur[cur.length - 1]!;
        words.push({ s: cur, glue: before === "·" ? 0 : /[=+−±×<>≤≥≈≠→]/.test(before) || /[=+−±×<>≤≥≈≠→·]/.test(next) ? 2.5 : /\d/.test(before) && /[A-Za-zΩμ°%\ue810]/.test(next) ? 3 : /[,;:]/.test(before) ? 0 : 0.6 });
        cur = "";
      } else cur += c;
    }
    if (cur) words.push({ s: cur, glue: 0 });
    if (words.length < 2) return line;
    const measure = (a: number, b: number) => textMetrics(words.slice(a, b).map(w => w.s).join(" "), size).w, n = words.length;
    if (measure(0, n) <= width) return line;
    // Fewest lines first, then the most even ones.
    for (let L = 2; L <= maxLines; L++) {
      const best = Array.from({ length: L + 1 }, () => new Array<number>(n + 1).fill(Infinity)), from = Array.from({ length: L + 1 }, () => new Array<number>(n + 1).fill(-1)), even = measure(0, n) / L;
      best[0]![0] = 0;
      for (let l = 1; l <= L; l++) for (let b = 1; b <= n; b++) for (let a = l - 1; a < b; a++) {
        if (best[l - 1]![a] === Infinity) continue;
        const w = measure(a, b);
        if (w > width) continue;
        const cost = best[l - 1]![a]! + ((w - even) / size) ** 2 + (b < n ? words[b - 1]!.glue * 12 : 0);
        if (cost < best[l]![b]!) { best[l]![b] = cost; from[l]![b] = a; }
      }
      if (best[L]![n] === Infinity) continue;
      const cuts = [n];
      for (let l = L; l > 0; l--) cuts.unshift(from[l]![cuts[0]!]!);
      return cuts.slice(1).map((b, i) => words.slice(cuts[i]!, b).map(w => w.s).join(" ")).join(LINE_BREAK);
    }
    return line;
  }).join(LINE_BREAK);
}

// --- finished SVG ---------------------------------------------------------------------------------

const decode = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;/g, "'").replace(/&amp;/g, "&");
const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * The last pass over a finished SVG. Text with fractions, roots, accents,
 * stacked scripts or several lines is set with absolute positions and its
 * bars are drawn as paths in the text's colour; other text gets script
 * tspans; and the variables of every label are set in italics.
 */
export function finishText(svg: string): string {
  const laid = svg.replace(/<text ([^>]*)>([^<]*)<\/text>/g, (whole, attrs: string, content: string) => {
    if (!CODES.test(content)) return whole;
    const a = Object.fromEntries([...attrs.matchAll(/([\w:-]+)="([^"]*)"/g)].map(m => [m[1]!, m[2]!])), size = Number(a["font-size"] ?? 12), anchor = a["text-anchor"] ?? "start";
    const heavy = /^(?:600|700|bold)$/.test(a["font-weight"] ?? ""), arial = /^Arial/.test(a["font-family"] ?? "Arial") && !heavy;
    const [, lead, body, trail] = /^([\s]*)([\s\S]*?)([\s]*)$/.exec(content)!;
    const b = setBlock(decode(body!), size, heavy), x = Number(a.x ?? 0), y = Number(a.y ?? 0);
    let spans = "", paths = "";
    const common = (a.transform ? ` transform="${a.transform}"` : ""), color = a.fill ?? "#222";
    for (const l of b.lines) {
      if (spans) spans += " "; // copied or read aloud, a line break is a space
      const x0 = anchor === "middle" ? x - l.box.w / 2 : anchor === "end" ? x - l.box.w : x;
      for (const r of l.box.runs) {
        if (!r.s.trim()) continue;
        // Leading spaces are position, not text.
        const pad = r.s.length - r.s.trimStart().length, dx = pad ? glyphs(r.s.slice(0, pad), r.size, r.bold) : 0, s = r.s.trim();
        spans += `<tspan x="${r2(x0 + r.x + dx)}" y="${r2(y + l.y + r.y)}"${r.size !== size ? ` font-size="${r.size}"` : ""}${r.italic && !heavy ? ' font-style="italic"' : ""}${r.bold && !heavy ? ' font-weight="700"' : ""}${arial || s.length < 2 ? "" : ` textLength="${r2(glyphs(s, r.size, r.bold))}"`}>${escape(s)}</tspan>`;
      }
      for (const p of l.box.paths) { const q = p.draw(x0 + p.x, y + l.y + p.y); paths += `<path d="${q.d}" fill="${q.fill ? color : "none"}" stroke="${q.fill ? "none" : color}"${q.fill ? "" : ` stroke-width="${q.w}" stroke-linecap="round" stroke-linejoin="round"`} data-text="1"${common}/>\n`; }
    }
    const left = anchor === "middle" ? x - b.w / 2 : anchor === "end" ? x - b.w : x;
    let open = attrs.replace(/(^|\s)x="[^"]*"/, `$1x="${r2(left)}"`).replace(/text-anchor="[^"]*"/, 'text-anchor="start"');
    if (!/font-style=/.test(open)) open += ' font-style="normal"';
    return `<text ${open}>${lead}${spans}${trail}</text>${paths ? "\n" + paths.trimEnd() : ""}`;
  });
  return italiciseVariables(renderScriptTspans(laid));
}
