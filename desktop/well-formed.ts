/** Half of a character: a high surrogate with no low one after it, or a low one with no high one before it. */
const HALF = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * A JSON.stringify replacer that makes every string valid Unicode before it goes to an AI's process. Half of an emoji
 * (a lone surrogate, left where some text was cut mid-character) makes Antigravity's agent fail the whole request with
 * "Internal error", since it cannot encode it, every time until that text leaves the conversation; Claude's API refuses
 * it too. The half becomes �, and the log says what came before it so its source can be found.
 */
export function wellFormed(_key: string, value: unknown) {
  if (typeof value !== "string") return value;
  HALF.lastIndex = 0;
  const found = HALF.exec(value);
  if (!found) return value;
  console.warn("[ai] replaced half of a character after:", JSON.stringify(value.slice(Math.max(0, found.index - 60), found.index)));
  return value.replace(HALF, "�");
}
