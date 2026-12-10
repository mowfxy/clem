// A file Clem made (Word, PowerPoint, Excel) has a source it is made again from when the chat revises it. An edit made in
// the file panel changes the file itself, so the source must learn of it, or the next revision would quietly undo it.

/** One text the person changed in the panel: what it was, what it is, and where ("Sheet 1 · B4"). */
export type HandEdit = { where?: string; from: string; to: string };

/** Settings and names in a source that are never the document's words. */
const NOT_WORDS = new Set(["action", "draft", "plan", "kind", "style", "design", "font", "headingFont", "theme", "format", "asset", "handEdits", "figure", "layout", "type"]);

/** The source with each edit made in it where its old text stands exactly once as plain words; the others (a text
 *  Markdown or a formula wrote, a spreadsheet's cell, a file made from a Markdown draft) are listed as `handEdits`. */
export function withHandEdits(source: string, edits: HandEdit[]): string {
  const spec = JSON.parse(source) as Record<string, unknown>, left: HandEdit[] = Array.isArray(spec.handEdits) ? [...spec.handEdits as HandEdit[]] : [];
  const places = (from: string) => {
    const found: { holder: any; key: string | number }[] = [];
    const walk = (v: unknown) => {
      if (!v || typeof v !== "object") return;
      for (const [key, x] of Array.isArray(v) ? v.map((x, i) => [i, x] as const) : Object.entries(v)) {
        if (typeof key === "string" && NOT_WORDS.has(key)) continue;
        if (typeof x === "string") { for (let at = x.indexOf(from); at >= 0; at = x.indexOf(from, at + 1)) found.push({ holder: v, key }); }
        else walk(x);
      }
    };
    walk(spec);
    return found;
  };
  const simple = !spec.draft && !Array.isArray(spec.sheets);
  for (const edit of edits) {
    const at = simple && edit.from.trim().length >= 4 && !/[*_$`#|[\]\\<>]/.test(edit.to) && !/\n/.test(edit.to) ? places(edit.from) : [];
    if (at.length === 1) at[0].holder[at[0].key] = (at[0].holder[at[0].key] as string).replace(edit.from, () => edit.to);
    else {
      // Changed twice: one entry, from what the source says to what the file says now.
      const before = left.find((l) => l.to === edit.from && l.where === edit.where);
      if (before) before.to = edit.to; else left.push({ ...edit });
    }
  }
  if (left.length) spec.handEdits = left.slice(-200); else delete spec.handEdits;
  return JSON.stringify(spec);
}

/** What a revision is told when the file has edits its source does not: undefined when there are none or it says it kept them. */
export function handEditsProblem(source: unknown, request: { handEditsKept?: unknown }): string | undefined {
  const edits = (source as { handEdits?: HandEdit[] } | null)?.handEdits;
  if (!Array.isArray(edits) || !edits.length || request.handEditsKept === true) return undefined;
  const clip = (s: string) => (s.length > 600 ? s.slice(0, 600) + "…" : s);
  return `The person changed this file by hand after it was made, and its source does not have those changes, so this would undo them. Put each one in what you send (in its section, slide or cell, unless the request changes that very text), then send the request again with "handEditsKept":true. Nothing was built. Their changes: ${JSON.stringify(edits.slice(-60).map((e) => ({ ...(e.where ? { where: e.where } : {}), from: clip(e.from), to: clip(e.to) })))}`;
}
