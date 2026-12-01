import { createHash } from "node:crypto";
import { illustratedPdf } from "./illustrated-pdf.ts";
import { wordDocument } from "./docx-document.ts";
import { powerpointDeck } from "./pptx-deck.ts";
import { excelWorkbook, mendWorkbook } from "./xlsx-workbook.ts";
import { kinetraCall } from "./kinetra-runtime.ts";
import { rasterizer } from "./rasterize.ts";
import { unsafeSvg } from "./svg-safety.ts";
import { deckSheets, documentFigures, figureCheck, figurePictures, FIGURES_PER_RESULT, type DrawnFigure } from "./figure-review.ts";
import { resolveAssets, figurePages, type ReadAsset, type CropSpot } from "./pdf-assets.ts";
import { withDesign } from "./pdf-document.ts";
import { editPdf, type EditHelpers } from "./pdf-edit-tools.ts";

/** The tool actions that make a file (desktop/file-guides.ts). Each one also revises a file it made earlier ("revise": id). */
import { textFormats } from "./file-guides.ts";
export { FILE_ACTIONS, partsKey, patchParts, sameFormat } from "./file-guides.ts";
export const MIME: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  png: "image/png", svg: "image/svg+xml",
  csv: "text/csv", tsv: "text/tab-separated-values", md: "text/markdown", txt: "text/plain", html: "text/html", htm: "text/html", css: "text/css",
  json: "application/json", xml: "application/xml", yaml: "text/yaml", yml: "text/yaml", tex: "application/x-tex", bib: "text/x-bibtex",
  ics: "text/calendar", vcf: "text/vcard", srt: "text/plain", vtt: "text/vtt", sql: "application/sql", ipynb: "application/x-ipynb+json",
};
const BOM = String.fromCharCode(0xfeff);
const safeName = (name: string) => name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "").replace(/[. ]+$/, "").trim().slice(0, 120);

/** `previews`: pictures of the file (a deck's slides, the figures drawn in it) for the model to check before it answers (PNG or JPEG). */
/** `spec`: what to keep as the file's source when it differs from the request (an edit list with its files resolved). */
export type Made = { bytes: Uint8Array; name: string; type: string; info?: Record<string, unknown>; previews?: { name: string; image: Uint8Array }[]; spec?: any };
/** Pictures of the changed pages of an edited PDF, at most this many per result. */
const EDIT_PREVIEWS = 6;

/** Where a figure sits across its page, in words. */
function across(s: CropSpot) {
  const mid = (s.rect[0] + s.rect[2]) / 2 / s.sheet[0], share = (s.rect[2] - s.rect[0]) / s.sheet[0];
  return share > 0.62 ? "across the column" : mid < 0.42 ? "at the left" : mid > 0.58 ? "at the right" : "centred";
}
/** What the model is asked to judge on the pages its figures printed on, with where each one landed. */
function placementCheck(spots: CropSpot[], shown: number[]) {
  const where = spots.slice(0, 12).map((s) => `Figure ${s.figure}${s.id === "figure" ? "" : ` (${s.id})`} on page ${s.page}, ${Math.round(s.rect[2] - s.rect[0])} × ${Math.round(s.rect[3] - s.rect[1])} pt, ${across(s)}`).join("; ");
  return `Pictures of page${shown.length === 1 ? "" : "s"} ${shown.join(", ")}, where the figures printed, are attached (${where}). Judge each figure's place as a book designer would, on the page as a whole, and change what does not look right: does it sit well with the text around it (a small figure beside its paragraph with the text wrapping round it, "align":"wrap-right" or "wrap-left"; a large or detailed one across the column; flush "left" or "right" where that suits the page better; "center" centres the drawing as the eye sees it, "box" its picture box); is it the right size next to the text, its labels about the size of the body text ("width": 0.2–1 of the column); is it on the same page as, or right after, the paragraph that discusses it (a figure is placed after its section's text, or before it when beside the text: give it to a section without a heading that splits the text where it belongs); has it been pushed to the next page, leaving an empty gap (make it smaller, put it beside the text, or move it); is its crop clean (nothing from around the original, no old caption or number). Revise the file until every page looks designed ("patch" may carry just the sections that change).`;
}

/** What the model is told about figures a document was made without, so it says so rather than claiming them. */
export function figuresLeftOutNote(count: number) {
  return `The file was made without ${count === 1 ? "this figure" : `these ${count} figures`}, which still failed after several attempts; every other part is in it. Tell the person in one sentence which figure${count === 1 ? " is" : "s are"} missing and why, never claim ${count === 1 ? "it is" : "they are"} there. Fix ${count === 1 ? "it" : "them"} later with "revise" only if the person asks.`;
}

/** Pictures of the figures the model has not seen yet in this answer, and the note asking it to check them against their source.
 *  The pictures are a check, not part of the file: when they cannot be made (the picture window fails), the file made
 *  stays made and goes back without them, rather than turning a finished document into an error. */
async function withFigures(made: Made, figures: DrawnFigure[], seen: Set<string>, limit: number): Promise<Made> {
  // Crops were shown to the model when it cut them.
  figures = figures.filter((f) => typeof (f.figure as any)?.asset !== "string");
  if (!figures.length || limit <= 0) return made;
  let window: Raster;
  try { window = await rasterizer(); } catch { return made; }
  try {
    const { pictures, more } = await figurePictures(figures, seen, window, limit);
    const check = figureCheck(pictures.map((p) => p.name), more);
    return { ...made, previews: [...(made.previews || []), ...pictures], ...(check ? { info: { ...made.info, figureCheck: check } } : {}) };
  } catch {
    return made;
  } finally {
    try { window.close(); } catch { /* already closed */ }
  }
}
type Raster = Awaited<ReturnType<typeof rasterizer>>;

/** Whether this picture is new to the model in this answer (and marks it seen): the same picture is never sent twice. */
function fresh(seen: Set<string>, kind: string, image: Uint8Array) {
  const key = kind + ":" + createHash("sha256").update(image).digest("hex");
  if (seen.has(key)) return false;
  seen.add(key);
  return true;
}

/** The file name for a request: its own name or title, with the extension of what it is. */
export function fileName(action: string, spec: any, fallback = "Clem file") {
  if (action === "file" || action === "image") {
    const name = safeName(String(spec?.name || ""));
    if (action === "image") return (name.replace(/\.(png|svg)$/i, "") || "Figure") + (String(spec?.format || (/\.svg$/i.test(name) ? "svg" : "png")) === "svg" ? ".svg" : ".png");
    return name;
  }
  return (safeName(String(spec?.title || "")) || fallback) + "." + action;
}

/** Makes the file a tool request describes. Throws with every problem at once when the request cannot be made.
 *  `preview`: also return pictures of the result for the model to look at (decks: contact sheets of the slides; pdf,
 *  docx and pptx: the figures drawn in it that are not in `seen`, the figures already shown in this answer).
 *  `assets` reads the crops that pdf, docx and pptx figures may name ({"asset":"crop-…"}, desktop/pdf-assets.ts). */
export async function makeFile(action: string, spec: any, { preview = false, seen = new Set<string>(), assets, edit, render }: { preview?: boolean; seen?: Set<string>; assets?: ReadAsset; edit?: EditHelpers; render?: (bytes: Uint8Array, pages: number[], name?: string, size?: number) => Promise<{ name: string; image: Uint8Array }[]> } = {}): Promise<Made> {
  // A document's design is worked out from what it is about when nobody described one (desktop/pdf-design.ts) and
  // kept with the file, so every revision and every appended part looks the same. A malformed design is left for the
  // document maker to report.
  const designed = (action === "pdf" || action === "docx") && typeof spec?.title === "string" && Array.isArray(spec.sections) && (spec.design === undefined || (spec.design && typeof spec.design === "object" && !Array.isArray(spec.design))) ? withDesign(spec) : undefined;
  if (designed) spec = designed;
  // Crop figures get their drawing and caption here; the spec as sent (and stored) keeps only their ids.
  let vectors = new Map<string, Uint8Array>();
  if ((action === "pdf" || action === "docx" || action === "pptx") && JSON.stringify(spec?.sections || spec?.slides || []).includes('"asset"')) {
    const resolved = await resolveAssets(spec, assets || (async () => undefined));
    spec = resolved.spec;
    vectors = resolved.vectors;
  }
  switch (action) {
    case "pdf":
    case "docx": {
      let drawn: (string | undefined)[] = [], spots: CropSpot[] = [];
      const keep = (figures: (string | undefined)[]) => { drawn = figures; };
      // Figures that kept failing (desktop/pdf-document.ts renderFigures) or could not be printed: the file is made without them.
      const leftOut: string[] = [];
      const leaveOut = (failed: string[]) => { leftOut.push(...failed); };
      const made: Made = action === "pdf"
        ? { bytes: await illustratedPdf(spec, { drawn: keep, vectors, placed: (s) => { spots = s; }, leaveOut }), name: fileName("pdf", spec), type: MIME.pdf }
        : { bytes: await wordDocument(spec, { drawn: keep, leaveOut }), name: fileName("docx", spec), type: MIME.docx };
      if (designed) {
        const { css: _css, ...design } = designed.design;
        made.spec = designed;
        made.info = { design: { font: designed.font, headingFont: designed.headingFont, ...design }, designNote: 'Worked out for this document from its subject, kind and length where not given, and kept with the file. Change any part with "font", "headingFont" or "design" only when the person asks for a different look.' };
      }
      if (leftOut.length) made.info = { ...made.info, figuresLeftOut: leftOut, figuresNote: figuresLeftOutNote(leftOut.length) };
      // The pages the figures printed on, so the model sees how each sits in the document, not only the figure itself.
      // Sent with every result, at full size: text appended or reflowed round a figure changes how its page looks even
      // when the figure itself has not moved.
      // A page that looks exactly as one already shown in this answer is not sent again: it stays in the model's context
      // anyway, and re-sending it with every revision only made each later step read it once more.
      if (preview && render && spots.length) {
        const pages = figurePages(spots);
        type Page = { name: string; image: Uint8Array };
        const rendered: Page[] = await render(made.bytes, pages, made.name).catch(() => []);
        const same: number[] = [], shown: number[] = [], pictures: Page[] = [];
        rendered.forEach((p, i) => {
          const page = Number(/page (\d+) of/.exec(p.name)?.[1]) || pages[i];
          if (fresh(seen, "page", p.image)) { pictures.push(p); shown.push(page); } else same.push(page);
        });
        if (pictures.length) { made.previews = [...(made.previews || []), ...pictures]; made.info = { ...made.info, placementCheck: placementCheck(spots, shown) + (same.length ? ` Page${same.length === 1 ? "" : "s"} ${same.join(", ")} look exactly as in the pictures already attached in this answer.` : "") }; }
        else if (same.length) made.info = { ...made.info, placementCheck: `Page${same.length === 1 ? "" : "s"} ${same.join(", ")}, where the figures printed, look exactly as in the pictures already attached in this answer.` };
      }
      return preview ? withFigures(made, documentFigures(spec, drawn), seen, FIGURES_PER_RESULT) : made;
    }
    case "pptx": {
      const leftOut: string[] = [];
      const deck = await powerpointDeck(spec, { preview, leaveOut: (failed) => { leftOut.push(...failed); } });
      const sheets = preview && deck.sheets.length ? deckSheets(deck, seen) : { shown: deck.sheets, note: "" };
      const made: Made = {
        bytes: deck.bytes, name: fileName("pptx", spec), type: MIME.pptx,
        info: { slides: deck.slides, design: deck.design, ...(deck.review.length ? { review: deck.review, next: "Fix what matters in the review with a revise (\"patch\" for the slides concerned) before answering." } : { review: "The slides were drawn, measured and checked: nothing to fix." }) },
        // A contact sheet the model already saw in this answer, unchanged, is not sent again: the changed ones go first.
        previews: sheets.shown.map((s) => ({ name: `${fileName("pptx", spec)} — ${s.name}`, image: s.jpeg })),
      };
      if (sheets.note) made.info = { ...made.info, sheets: sheets.note };
      if (leftOut.length) made.info = { ...made.info, figuresLeftOut: leftOut, figuresNote: figuresLeftOutNote(leftOut.length).replace("The file was made without", "The deck was made with plain slides in place of") };
      // The contact sheets show every slide small; the figures come close up as well, within the same picture budget.
      return preview ? withFigures(made, deck.figures, seen, Math.max(2, FIGURES_PER_RESULT + 2 - Math.min(4, deck.sheets.length))) : made;
    }
    case "editpdf": {
      // An edit of a PDF the person sent (desktop/pdf-edit-tools.ts); the result is a new PDF, the original untouched.
      if (!edit) throw Error("PDFs can only be edited in a chat.");
      const result = await editPdf(spec, edit);
      const base = safeName(String(result.spec.name || spec?.title || "Edited").replace(/\.pdf$/i, "")).replace(/ \(edited\)$/i, "") || "Edited";
      const show = (result.changed.length ? result.changed : Array.from({ length: Math.min(4, result.pages) }, (_, i) => i + 1)).slice(0, EDIT_PREVIEWS);
      const previews = preview && render ? await render(result.bytes, show).catch(() => []) : [];
      const more = result.changed.length - show.length;
      return {
        bytes: result.bytes, name: base + " (edited).pdf", type: MIME.pdf, spec: result.spec, previews,
        info: { pages: result.pages, edits: result.done, ...(result.changed.length ? { changedPages: result.changed.slice(0, 200) } : {}), ...(previews.length ? { check: `Pictures of ${result.changed.length ? "the changed" : "the first"} pages are attached${more > 0 ? ` (${more} more changed page${more === 1 ? "" : "s"} not shown)` : ""}. Look at them: every edit where it should be and nothing else changed; if not, send the edits again with "revise".` } : {}) },
      };
    }
    case "xlsx": {
      // Slips whose intent is clear (a sheet name Excel refuses, rows as objects) are mended and said, not sent back.
      const { spec: book, changes } = mendWorkbook(spec);
      return {
        bytes: excelWorkbook(book), name: fileName("xlsx", { title: book?.title || book?.sheets?.[0]?.name }), type: MIME.xlsx,
        ...(changes.length ? { spec: book } : {}),
        info: { sheets: book.sheets.map((s: any) => ({ name: s.name, rows: s.rows.length, headerRow: s.title ? 3 : 1, firstDataRow: s.title ? 4 : 2 })), ...(changes.length ? { adjusted: changes } : {}) },
      };
    }
    case "file": {
      const name = fileName("file", spec);
      if (/\.jse?$/i.test(name)) throw Error('Windows runs a .js file as a program when it is opened, so Clem does not make them: name JavaScript .mjs (a module) or .cjs, which open as text.');
      if (!name || !textFormats.test(name)) throw Error('"name" must be a file name with a text extension such as .csv, .md, .html, .json, .txt, .tex, .ics, .py or .svg. Use docx, pptx, xlsx or pdf for those formats.');
      if (typeof spec.content !== "string") throw Error('"content" must be the complete file text.');
      if (spec.content.length > 20_000_000) throw Error("The file is too large (20 MB of text at most).");
      if (/\.svg$/i.test(name) && unsafeSvg.test(spec.content)) throw Error("SVG files cannot contain scripts, embedded documents, event handlers, or links and url() references outside the drawing (embed pictures as data: URLs).");
      const ext = name.split(".").pop()!.toLowerCase();
      // Excel reads a CSV as UTF-8 only when it starts with a byte-order mark.
      const text = (ext === "csv" || ext === "tsv") && !spec.content.startsWith(BOM) ? BOM + spec.content : spec.content;
      return { bytes: new TextEncoder().encode(text), name, type: MIME[ext] || "text/plain" };
    }
    case "image": {
      let svg: string;
      if (spec?.figure) {
        const drawn = await kinetraCall(spec.figure);
        if (typeof drawn !== "string" || !drawn.includes("<svg")) throw Error(`${spec.figure.module}.${spec.figure.fn} returned data, not a drawing. Use a render function (see the figure recipes).`);
        svg = drawn;
      } else if (typeof spec?.svg === "string" && spec.svg.includes("<svg")) svg = spec.svg;
      else throw Error('An image needs "figure" (a Kinetra figure spec) or "svg" (a complete SVG drawing).');
      if (unsafeSvg.test(svg)) throw Error("The drawing contains scripts, embedded documents, event handlers, or links and url() references outside the drawing, which are not allowed (embed pictures as data: URLs).");
      const name = fileName("image", spec);
      if (name.endsWith(".svg")) return { bytes: new TextEncoder().encode(svg), name, type: MIME.svg };
      const raster = await rasterizer();
      try {
        const shot = await raster.svg(svg, { maxWidth: Math.min(2400, Math.max(200, Number(spec.width) || 1200)), background: spec.transparent ? "transparent" : "#ffffff" });
        return { bytes: shot.png, name, type: MIME.png, info: { width: shot.width, height: shot.height } };
      } finally {
        raster.close();
      }
    }
  }
  throw Error(`Unknown file action "${action}".`);
}
