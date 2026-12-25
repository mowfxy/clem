/**
 * Selecting text in an answer.
 *
 * Formulas: KaTeX builds a formula from many nested spans, each with its own font, size and vertical offset, so the
 * browser painted a selection box per piece at a different height and the highlight jumped up and down along the line.
 * The pieces' own highlight is hidden (src/chat/chat.css) and any formula the selection touches is marked
 * `data-selected`, which paints one band over the whole formula, level with the text around it. How far the band reaches
 * above and below a formula is measured once, while the pointer rests over its message (it needs probe elements in the
 * page), so a press adds and removes nothing; a formula not measured by then is measured when it is first selected.
 *
 * Inline code is treated the same way: its pill is set in a smaller monospace face, so the browser's highlight on it was
 * shorter than the text's on either side and the selected line read as a row of uneven blocks. A selected code span is
 * marked too and painted as one band the height of the line, so a selected line is one even strip.
 *
 * One message at a time: a drag that starts in a message's text keeps to that message. Dragging past an answer's end
 * used to land in the gap between messages, which the browser read as the start of the next one, and the highlight leapt
 * over the whole next question and answer. The selection's end is brought back before the frame is painted. (It was kept
 * in with user-select on the whole chat, which restyled every message on each press and again on release: a double-click
 * did that twice, and in a long chat it took most of a second.)
 */
let marked = new Set<HTMLElement>();
let pending = 0;
/** `wraps`: the piece runs over two lines, so it keeps the browser's own highlight. */
type Reach = { top: number; bottom: number; width: number; wraps?: boolean };
const reach = new WeakMap<HTMLElement, Reach>();

/** The pieces painted as one band: formulas, and code inside a sentence (not code blocks). */
const PIECES = '.katex, .message-text :not(pre) > code';
const isDisplay = (formula: HTMLElement) => !!formula.parentElement?.classList.contains('katex-display');
const isCode = (el: HTMLElement) => el.tagName === 'CODE';

/** How far above and below each inline formula its line reaches, for all of them at once: the probes go in together,
 *  are read in one layout, and come out together. */
function measure(formulas: HTMLElement[]) {
  const todo = formulas.filter((f) => !isDisplay(f) && reach.get(f)?.width !== innerWidth && f.isConnected);
  if (!todo.length) return;
  // A pair of probes on each side: a piece that starts (or ends) a line can have the probes in front of it (or behind
  // it) wrap onto the neighbouring line, and a band measured from there reached a whole line too far, painting a pale
  // block over the line above. Whichever pair sits on the piece's own line is the one read.
  const make = (align: string) => { const p = document.createElement('span'); p.style.cssText = `display:inline-block;width:0;height:0;vertical-align:${align}`; return p; };
  const probes = todo.map((f) => {
    const before = [make('top'), make('bottom')], after = [make('top'), make('bottom')];
    f.before(...before); f.after(...after);
    return { f, before, after };
  });
  for (const { f, before, after } of probes) {
    const boxes = f.getClientRects();
    // A formula wrapped over two lines keeps its own height.
    if (boxes.length !== 1) { reach.set(f, { top: 0, bottom: 0, width: innerWidth, wraps: true }); continue; }
    const box = boxes[0];
    const onLine = ([top, bottom]: HTMLElement[], x: number) => { const t = top.getBoundingClientRect(), b = bottom.getBoundingClientRect(); return Math.abs(t.left - x) < 1.5 && t.top <= box.top + 0.5 && b.top >= box.bottom - 0.5 ? { t: t.top, b: b.top } : null; };
    const line = onLine(before, box.left) ?? onLine(after, box.right);
    // Measured from the piece's border box, so its own padding (a code pill has some) is added back in.
    const own = getComputedStyle(f), padTop = parseFloat(own.paddingTop) || 0, padBottom = parseFloat(own.paddingBottom) || 0;
    reach.set(f, line ? { top: padTop + Math.max(0, box.top - line.t), bottom: padBottom + Math.max(0, line.b - box.bottom), width: innerWidth } : { top: padTop, bottom: padBottom, width: innerWidth });
  }
  for (const { before, after } of probes) for (const p of [...before, ...after]) p.remove();
}

/** Text is highlighted over its whole line box; an inline formula's band is padded out to the same height. */
function mark(formula: HTMLElement) {
  if (isDisplay(formula)) { formula.setAttribute('data-selected', ''); return; }
  const r = reach.get(formula);
  if (!r) return;
  // Code that wraps keeps the browser's highlight, which follows each line; a formula is always banded.
  if (r.wraps && isCode(formula)) return;
  formula.setAttribute('data-selected', '');
  formula.style.paddingTop = r.top + 'px';
  formula.style.paddingBottom = r.bottom + 'px';
}

function unmark(formula: HTMLElement) {
  formula.removeAttribute('data-selected');
  formula.style.removeProperty('padding-top');
  formula.style.removeProperty('padding-bottom');
}

/** Whether the selection takes in the whole of a code span (one cut partway keeps the browser's letter-by-letter highlight). */
function covers(range: Range, el: HTMLElement) {
  const whole = document.createRange();
  whole.selectNodeContents(el);
  return range.compareBoundaryPoints(Range.START_TO_START, whole) <= 0 && range.compareBoundaryPoints(Range.END_TO_END, whole) >= 0;
}

/** The message text the pointer was pressed in, while it is held down. */
let pressed: HTMLElement | null = null;
/** Brings the end of a drag that left the message it began in back to that message's edge. */
function keepInside() {
  const selection = document.getSelection();
  if (!pressed || !selection?.focusNode || !pressed.contains(selection.anchorNode)) return;
  const inside = document.createRange();
  inside.selectNodeContents(pressed);
  const side = inside.comparePoint(selection.focusNode, selection.focusOffset);
  if (side) selection.extend(pressed, side > 0 ? pressed.childNodes.length : 0);
}

function update() {
  pending = 0;
  keepInside();
  const selection = document.getSelection();
  const next = new Set<HTMLElement>();
  if (selection && !selection.isCollapsed) {
    for (let i = 0; i < selection.rangeCount; i++) {
      const range = selection.getRangeAt(i);
      const common = range.commonAncestorContainer;
      const scope = common instanceof Element ? common : common.parentElement;
      if (!scope) continue;
      const within = scope.closest<HTMLElement>(PIECES);
      // A selection inside one code span is part of a word: the browser's own highlight shows exactly which letters.
      if (within) { if (!isCode(within)) next.add(within); continue; }
      for (const piece of scope.querySelectorAll<HTMLElement>(PIECES)) if (range.intersectsNode(piece) && (!isCode(piece) || covers(range, piece))) next.add(piece);
    }
  }
  for (const formula of marked) if (!next.has(formula)) unmark(formula);
  const added = [...next].filter((formula) => !marked.has(formula));
  measure(added);
  added.forEach(mark);
  marked = next;
}

const soon = () => { if (!pending) pending = requestAnimationFrame(update); };
document.addEventListener('selectionchange', soon);

document.addEventListener('pointerdown', (e) => {
  // Shift-click extends a selection made earlier, wherever it is.
  pressed = e.button === 0 && !e.shiftKey && e.target instanceof Element ? e.target.closest<HTMLElement>('.messages .message .message-text') : null;
}, true);
// The browser moves the selection's end right after this event, and the frame's own callbacks run before it is painted.
document.addEventListener('pointermove', () => { if (pressed) soon(); }, { capture: true, passive: true });
const release = () => { keepInside(); pressed = null; };
addEventListener('pointerup', release, true);
addEventListener('pointercancel', release, true);
addEventListener('blur', release);

// A message's formulas and code are measured while the pointer is over it and nothing else is going on.
let over: Element | null = null, resting = 0;
document.addEventListener('pointerover', (e) => {
  const message = e.target instanceof Element ? e.target.closest('.messages .message') : null;
  if (!message || message === over) return;
  over = message;
  cancelIdleCallback(resting);
  resting = requestIdleCallback(() => { if (!pressed && message.isConnected) measure([...message.querySelectorAll<HTMLElement>('.message-text .katex, .message-text :not(pre) > code')]); });
}, { capture: true, passive: true });
