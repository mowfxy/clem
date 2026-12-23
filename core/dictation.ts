// Transcribe in the message box (src/chat/Transcribe.tsx): where the spoken words go, and how a long recording is cut.

/** `words` in place of the selection, with a space where they would run into the text around them. `before` and `after`
 *  are what stands around the words, spaces included; `caret` ends after them. */
export function placeWords(value: string, start: number, end: number, words: string) {
  const said = words.trim();
  if (!said) return { value, caret: end, before: value.slice(0, start), said, after: value.slice(end) };
  let before = value.slice(0, start), after = value.slice(end);
  if (before && !/[\s([{“‘"«]$/.test(before)) before += " ";
  if (after && !/^[\s.,;:!?)\]}”’"»،؛؟]/.test(after)) after = " " + after;
  // The space written after the words belongs to the caret's side of them only when there is text to keep apart.
  return { value: before + said + after, caret: (before + said).length + (after.startsWith(" ") && !/^\s/.test(value.slice(end)) ? 1 : 0), before, said, after };
}

/** Two written-down stretches of one recording, one after the other. Chinese and Japanese take no space. */
export const joinSaid = (a: string, b: string) => {
  const one = a.trim(), two = b.trim();
  return one && two && !/[\u3000-\u30ff\u3400-\u9fff\uff00-\uffef]$/.test(one) ? `${one} ${two}` : one + two;
};

/** The quietest moment between two steps of a recording: where it is cut, so no word is split. */
export function quietest(levels: number[], from: number, to: number) {
  let best = from, least = Infinity;
  for (let i = from; i < to; i++) {
    const around = (levels[i - 1] ?? levels[i]) + levels[i] * 2 + (levels[i + 1] ?? levels[i]);
    if (around <= least) { least = around; best = i; }
  }
  return best;
}
