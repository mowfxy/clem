/**
 * Selecting text in an answer.
 *
 * Formulas: KaTeX builds a formula from many nested spans, each with its own font, size and vertical offset, so the
 * browser painted a selection box per piece at a different height and the highlight jumped up and down along the line.
 * The pieces' own highlight is hidden (src/chat/chat.css) and any formula the selection touches is marked
 * `data-selected`, which paints one band over the whole formula, level with the text around it. How far the band reaches
 * above and below a formula is measured before a drag starts (it needs probe elements in the page), so nothing in the
 * answer is added or removed while the pointer is moving; that used to change the page under the selection every frame.
 *
 * One message at a time: a drag that starts in a message's text keeps to that message (`data-selecting`, chat.css).
 * Dragging past an answer's end used to land in the gap between messages, which the browser read as the start of the
 * next one, and the highlight leapt over the whole next question and answer.
 */
let marked = new Set<HTMLElement>();
let pending = 0;
type Reach = { top: number; bottom: number; width: number };
const reach = new WeakMap<HTMLElement, Reach>();

const isDisplay = (formula: HTMLElement) => !!formula.parentElement?.classList.contains('katex-display');

/** How far above and below each inline formula its line reaches, for all of them at once: the probes go in together,
 *  are read in one layout, and come out together. */
function measure(formulas: HTMLElement[]) {
  const todo = formulas.filter((f) => !isDisplay(f) && reach.get(f)?.width !== innerWidth && f.isConnected);
  if (!todo.length) return;
  const probes = todo.map((f) => {
    const make = (align: string) => { const p = document.createElement('span'); p.style.cssText = `display:inline-block;width:0;height:0;vertical-align:${align}`; return p; };
    const top = make('top'), bottom = make('bottom');
    f.before(top, bottom);
    return { f, top, bottom };
  });
  for (const { f, top, bottom } of probes) {
    const boxes = f.getClientRects();
    // A formula wrapped over two lines keeps its own height.
    if (boxes.length !== 1) { reach.set(f, { top: 0, bottom: 0, width: innerWidth }); continue; }
    reach.set(f, { top: Math.max(0, boxes[0].top - top.getBoundingClientRect().top), bottom: Math.max(0, bottom.getBoundingClientRect().top - boxes[0].bottom), width: innerWidth });
  }
  for (const { top, bottom } of probes) { top.remove(); bottom.remove(); }
}

/** Text is highlighted over its whole line box; an inline formula's band is padded out to the same height. */
function mark(formula: HTMLElement) {
  formula.setAttribute('data-selected', '');
  if (isDisplay(formula)) return;
  if (reach.get(formula)?.width !== innerWidth) measure([formula]); // not measured before the drag (keyboard selection)
  const r = reach.get(formula);
  if (!r) return;
  formula.style.paddingTop = r.top + 'px';
  formula.style.paddingBottom = r.bottom + 'px';
}

function unmark(formula: HTMLElement) {
  formula.removeAttribute('data-selected');
  formula.style.removeProperty('padding-top');
  formula.style.removeProperty('padding-bottom');
}

/** A formula the selection may paint: not in a message locked out of the current drag. */
const selectable = (formula: HTMLElement) => !formula.closest('.messages[data-selecting] .message:not([data-selecting])');

function update() {
  pending = 0;
  const selection = document.getSelection();
  const next = new Set<HTMLElement>();
  if (selection && !selection.isCollapsed) {
    for (let i = 0; i < selection.rangeCount; i++) {
      const range = selection.getRangeAt(i);
      const common = range.commonAncestorContainer;
      const scope = common instanceof Element ? common : common.parentElement;
      if (!scope) continue;
      const within = scope.closest<HTMLElement>('.katex');
      if (within) { next.add(within); continue; }
      for (const formula of scope.querySelectorAll<HTMLElement>('.katex')) if (range.intersectsNode(formula) && selectable(formula)) next.add(formula);
    }
  }
  for (const formula of marked) if (!next.has(formula)) unmark(formula);
  for (const formula of next) if (!marked.has(formula)) mark(formula);
  marked = next;
}

document.addEventListener('selectionchange', () => { if (!pending) pending = requestAnimationFrame(update); });

let locked: HTMLElement | null = null;
function unlock() {
  if (!locked) return;
  locked.removeAttribute('data-selecting');
  locked.closest('.messages')?.removeAttribute('data-selecting');
  locked = null;
}
document.addEventListener('pointerdown', (e) => {
  unlock();
  if (e.button !== 0 || e.shiftKey) return; // shift-click extends a selection made earlier, wherever it is
  const target = e.target instanceof Element ? e.target : null;
  const message = target?.closest<HTMLElement>('.messages .message');
  if (!message || !target?.closest('.message-text')) return;
  measure([...message.querySelectorAll<HTMLElement>('.message-text .katex')]);
  locked = message;
  message.setAttribute('data-selecting', '');
  message.closest('.messages')?.setAttribute('data-selecting', '');
}, true);
addEventListener('pointerup', unlock, true);
addEventListener('pointercancel', unlock, true);
addEventListener('blur', unlock);
