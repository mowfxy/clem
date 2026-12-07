/**
 * What a selection in an answer says, for the Reply chip. `Selection.toString()` was the wrong reader here: it ran a
 * formula's MathML text, its HTML text and its TeX into one another (so "0 ≤ t ≤ 2π" came out three times over, in
 * pieces), joined list items and paragraphs without breaks, and the quote was then cut at 1500 characters of that, so
 * most of a long selection went missing. This walks the selected part of the page itself: text as shown, each formula
 * once as its TeX source (a formula cut by the selection is taken whole), one line per paragraph, list item and row,
 * and none of the chrome that cannot be selected (buttons, labels, the code block's header).
 */

const ANSWER = ".message.assistant .message-text";
const elementOf = (n: Node | null) => (n instanceof Element ? n : n?.parentElement ?? null);

/** The formula a point sits in: a display formula's whole block, or an inline formula. */
function formulaAt(node: Node) {
  const el = elementOf(node);
  return el?.closest<HTMLElement>(".katex-display") ?? el?.closest<HTMLElement>(".katex") ?? null;
}

/** A formula's TeX: left on it when it was drawn (src/chat/katex-source.ts), else KaTeX's own annotation if any; failing
 *  both, the text it shows. */
function texOf(formula: Element) {
  const tex = formula.getAttribute("data-tex") ?? formula.querySelector("[data-tex]")?.getAttribute("data-tex")
    ?? formula.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
  return tex?.trim() || formula.querySelector(".katex-html")?.textContent?.trim() || formula.textContent?.trim() || "";
}

/** The answer a selection belongs to: where it starts, or failing that where it ends. */
export function answerOf(range: Range) {
  return elementOf(range.startContainer)?.closest<HTMLElement>(ANSWER) ?? elementOf(range.endContainer)?.closest<HTMLElement>(ANSWER) ?? null;
}

/** The range kept to one answer, and widened so it never ends halfway into a formula. */
export function answerRange(range: Range, answer: HTMLElement) {
  const r = range.cloneRange();
  const inside = document.createRange();
  inside.selectNodeContents(answer);
  if (r.compareBoundaryPoints(Range.START_TO_START, inside) < 0) r.setStart(answer, 0);
  if (r.compareBoundaryPoints(Range.END_TO_END, inside) > 0) r.setEnd(answer, answer.childNodes.length);
  const start = formulaAt(r.startContainer), end = formulaAt(r.endContainer);
  if (start) r.setStartBefore(start);
  if (end) r.setEndAfter(end);
  return r;
}

const BLOCK = /^(block|list-item|table|table-row|table-caption|flex|grid|flow-root)$/;

/** The selected part of `range` as plain text, laid out line by line, formulas as `$TeX$` / `$$TeX$$`. */
export function quoteText(range: Range) {
  let out = "";
  // A list item's "- " waits for the item's first words, so an item the selection only passes through (the outer item
  // of a nested list) leaves no empty bullet behind.
  let bullet = "";
  const write = (text: string) => { if (bullet) { out += bullet; bullet = ""; } out += text; };
  const lineStart = () => out === "" || out.endsWith("\n");
  const newline = () => { bullet = ""; out = out.replace(/[ \t]+$/, ""); if (!lineStart()) out += "\n"; };
  const push = (text: string, keepSpace = false) => {
    if (!keepSpace) { text = text.replace(/\s+/g, " "); if (lineStart() || out.endsWith(" ")) text = text.replace(/^ /, ""); }
    if (text) write(text);
  };

  const visit = (node: Node, listDepth: number, pre: boolean) => {
    if (!range.intersectsNode(node)) return;
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node as Text;
      const from = text === range.startContainer ? range.startOffset : 0;
      const to = text === range.endContainer ? range.endOffset : text.length;
      if (to > from) push(text.data.slice(from, to), pre);
      return;
    }
    if (!(node instanceof HTMLElement || node instanceof SVGElement)) return;
    const el = node as Element;
    if (el.classList.contains("katex-display")) { const tex = texOf(el); if (tex) { newline(); write(`$$${tex}$$`); newline(); } return; }
    if (el.classList.contains("katex")) { const tex = texOf(el); if (tex) write(`$${tex}$`); return; }
    const style = getComputedStyle(el);
    if (style.display === "none" || style.userSelect === "none" || el.getAttribute("aria-hidden") === "true") return;
    if (el.tagName === "BR") { newline(); return; }
    const block = BLOCK.test(style.display);
    const inPre = pre || /^pre/.test(style.whiteSpace) && el.tagName === "PRE";
    if (el.tagName === "LI") { newline(); bullet = "  ".repeat(listDepth) + "- "; }
    else if (block) newline();
    if (style.display === "table-cell" && !lineStart()) out = out.replace(/[ \t]+$/, "") + " | ";
    const depth = el.tagName === "LI" ? listDepth + 1 : listDepth;
    for (let child = el.firstChild; child; child = child.nextSibling) visit(child, depth, inPre);
    if (block || el.tagName === "LI") newline();
  };

  const root = range.commonAncestorContainer;
  if (root.nodeType === Node.TEXT_NODE) visit(root, 0, false);
  else for (let child = root.firstChild; child; child = child.nextSibling) visit(child, 0, !!elementOf(root)?.closest("pre"));
  return out.split("\n").map((l) => l.replace(/\s+$/, "")).join("\n").replace(/\n{3,}/g, "\n\n").replace(/^\n+/, "").trimEnd();
}

/** Where the selection was let go: the last line's box when dragged forward, the first line's when dragged back. */
export function selectionEnd(selection: Selection, range: Range) {
  let backward = false;
  if (selection.anchorNode && selection.focusNode) {
    const probe = document.createRange();
    probe.setStart(selection.anchorNode, selection.anchorOffset);
    probe.setEnd(selection.focusNode, selection.focusOffset);
    backward = probe.collapsed && !selection.isCollapsed;
  }
  const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
  const box = (backward ? rects[0] : rects.at(-1)) ?? range.getBoundingClientRect();
  return { box, backward };
}
