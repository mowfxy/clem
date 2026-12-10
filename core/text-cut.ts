// Cutting text without splitting an emoji: half of one (a lone surrogate) makes an AI provider refuse the whole request,
// and saved text keeps it for good. Every cut that reaches a prompt or is stored goes through these.

/** A cut at `at` moved off the middle of an emoji (a surrogate pair). */
export function whole(text: string, at: number) {
  const code = text.charCodeAt(at);
  return at > 0 && at < text.length && code >= 0xdc00 && code <= 0xdfff ? at - 1 : at;
}
/** The first `max` characters. */
export const cut = (text: string, max: number) => (text.length <= max ? text : text.slice(0, whole(text, Math.max(0, max))));
/** The last `max` characters. */
export const cutEnd = (text: string, max: number) => {
  if (text.length <= max) return text;
  const at = text.length - Math.max(0, max), code = text.charCodeAt(at);
  return text.slice(code >= 0xdc00 && code <= 0xdfff ? at + 1 : at);
};
/** Any half left by someone else's cut becomes �. */
export const mendHalves = (text: string) => text.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "�");
