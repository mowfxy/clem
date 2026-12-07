import rehypeKatex from 'rehype-katex';

/**
 * rehype-katex, leaving each formula's TeX on it as `data-tex`. Answers render KaTeX as HTML only (no MathML), so once
 * drawn a formula no longer says what it was written as; quoting a selection for Reply (src/chat/selection-quote.ts)
 * reads it back from here instead of the glyph soup KaTeX's HTML is made of.
 */
type Node = { type: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: Node[] };
type Options = Parameters<typeof rehypeKatex>[0];

const classes = (n: Node) => { const c = n.properties?.className; return Array.isArray(c) ? c.map(String) : typeof c === 'string' ? c.split(/\s+/) : []; };
const textOf = (n: Node): string => n.type === 'text' ? n.value || '' : (n.children || []).map(textOf).join('');

/** The math rehype-katex will draw, in document order, the way it reads it. */
function sources(node: Node, out: string[]) {
  if (node.type === 'element') {
    const c = classes(node);
    if (c.includes('language-math') || c.includes('math-display') || c.includes('math-inline')) {
      // ```math in a <pre> is drawn in place of the <pre>; its text is the same either way.
      out.push(textOf(node).trim());
      return;
    }
  }
  for (const child of node.children || []) sources(child, out);
}

/** What rehype-katex drew in their place, in the same order: a display block, an inline formula, or an error. */
function drawn(node: Node, out: Node[]) {
  if (node.type === 'element') {
    const c = classes(node);
    if (c.includes('katex-display') || c.includes('katex') || c.includes('katex-error')) { out.push(node); return; }
  }
  for (const child of node.children || []) drawn(child, out);
}

export default function rehypeKatexSource(options: Options) {
  const draw = (rehypeKatex as unknown as (o: Options) => (tree: Node, file: unknown) => void)(options);
  return (tree: Node, file: unknown) => {
    const tex: string[] = [];
    sources(tree, tex);
    if (!tex.length) return;
    // Formulas the model wrote already drawn (rare) would be counted on the second pass only; then leave it be.
    const before: Node[] = [];
    drawn(tree, before);
    draw(tree, file);
    const after: Node[] = [];
    drawn(tree, after);
    const fresh = after.filter((n) => !before.includes(n));
    if (fresh.length !== tex.length) return;
    fresh.forEach((n, i) => { n.properties = { ...n.properties, dataTex: tex[i] }; });
  };
}
