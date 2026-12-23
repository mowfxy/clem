/**
 * What the model is told about making files: a short catalog of the file actions (always sent with the full tool
 * guide), and a design skill for each kind of file, sent in full when the request is about that kind of file and
 * otherwise returned by {"action":"skill","name":…}. The skills are about judgement (what a good deck, report or
 * workbook for *this* audience looks like), so files made by Clem are not all alike.
 */
export const FILE_ACTIONS = new Set(["pdf", "docx", "pptx", "xlsx", "file", "image", "editpdf"]);
import { archetypeGuide } from "./deck-design.ts";
import { iconNames } from "./deck-art.ts";
/** Text formats the "file" action writes. Programs and scripts Windows runs on a double-click (.bat, .cmd, .ps1, .vbs, .js,
 *  .exe…) are never made: JavaScript is written as .mjs or .cjs, which Windows does not run, or as .ts/.jsx. */
export const textFormats = /\.(csv|tsv|md|markdown|txt|html?|css|json|jsonl|xml|ya?ml|toml|ini|tex|bib|ics|vcf|srt|vtt|sql|ipynb|py|r|m|jl|mjs|cjs|ts|tsx|jsx|java|kt|c|h|cpp|hpp|cs|go|rs|swift|php|rb|lua|dart|sh|svg|gv|dot|mmd|log|rst|adoc|org|tikz|sty|cls)$/i;
/** Where an appended part goes for each kind of file: sections for documents, slides for decks, sheets for workbooks. */
export const partsKey: Record<string, string> = { pdf: "sections", docx: "sections", pptx: "slides", xlsx: "sheets", editpdf: "ops" };

const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** `change` laid over `base`: objects merge field by field (a figure's "align" alone), anything else replaces, null removes. */
function merged(base: unknown, change: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = plain(base) ? { ...base } : {};
  for (const [k, v] of Object.entries(change)) {
    if (v === null) delete out[k];
    else out[k] = plain(v) && plain(out[k]) ? merged(out[k], v) : v;
  }
  return out;
}
/**
 * A file's parts (sections, slides or sheets) with `patch` applied: each entry names a part by "at" (counting from 1,
 * as the parts stand before the patch) and either changes the fields it sends, "remove":true drops the part, or
 * "insert":[…] puts new parts before it ("at" one past the last part adds them at the end). Throws on a bad entry.
 */
export function patchParts(parts: unknown[], patch: unknown, key: string): unknown[] {
  const example = `"patch":[{"at":3,…only the fields to change…}]`;
  if (!Array.isArray(patch) || !patch.length) throw Error(`"patch" is a list of changes, such as ${example} ("at" counts the ${key} from 1).`);
  const changed = [...parts], removed = new Set<number>(), before = new Map<number, unknown[]>();
  for (const entry of patch) {
    const at = Number((entry as any)?.at);
    if (!plain(entry) || !Number.isInteger(at) || at < 1 || at > parts.length + (Array.isArray(entry.insert) ? 1 : 0)) throw Error(`Each "patch" entry needs "at": the number of one of the ${parts.length} ${key} (from 1), as in ${example}.`);
    const { at: _at, remove, insert, ...fields } = entry;
    if (Array.isArray(insert)) { before.set(at - 1, [...(before.get(at - 1) || []), ...insert]); continue; }
    if (remove === true) { removed.add(at - 1); continue; }
    if (!Object.keys(fields).length) throw Error(`The "patch" entry for ${key} ${at} changes nothing: send the fields to change, "remove":true, or "insert":[…].`);
    changed[at - 1] = merged(changed[at - 1], fields);
  }
  const out: unknown[] = [];
  for (let i = 0; i <= changed.length; i++) {
    out.push(...(before.get(i) || []));
    if (i < changed.length && !removed.has(i)) out.push(changed[i]);
  }
  return out;
}
/** Whether `action` can revise the file called `name` (a revision keeps the file's format). */
export function sameFormat(action: string, name: string) {
  const ext = name.split(".").pop()!.toLowerCase();
  if (action === "image") return ext === "png" || ext === "svg";
  if (action === "file") return textFormats.test(name);
  if (action === "editpdf") return ext === "pdf";
  return ext === action;
}

export const fileCatalog = `FILES: Clem makes real files the person can download, open and edit. The "title" (or "name") becomes the file name, so make it say what this file contains, specifically: "Nodal Analysis – Lecture 3 Notes", "Thevenin Practice Problems", "Op Amps Revision Sheet"; never just the subject, project or course it belongs to ("Electric Circuits Notes"), since every file there shares that. Use the format the person names; when they name none, choose the one that fits (PDF for a finished document to read or print, Word for a document they will edit, PowerPoint for a talk, Excel for data and calculations, CSV/Markdown/HTML/JSON/ICS and other text formats when that is what they asked for). Never paste a whole file into the chat instead of making it, and never claim a file exists unless the action returned created:true.
- {"action":"docx",…the same specification as pdf…} makes an editable Word document: real Heading styles, numbered sections, native Word equations from the $LaTeX$, Word tables, Kinetra figures, framed definitions/theorems, footnotes ([^1]), references, running head and page numbers. Same kinds, styles, fonts and design options as pdf; same plan-and-append for long documents.
- {"action":"pptx","title":T,"subtitle"?,"author"?,"archetype":A,"brief":{audience,purpose,message,tone,minutes},"brand"?:{…},"theme"?:{…overrides},"aspect"?:"16:9"|"4:3","plan"?:[every slide title],"slides":[{"layout":L,…,"notes"?:speaker notes}]} designs a PowerPoint deck for its audience and purpose (native editable text, charts, tables and diagrams; icons, illustrations and generated art). Read the SLIDES skill before the first deck in a conversation if it is not below.
- {"action":"xlsx","title"?,"theme"?:{"accent":"#hex","font":F},"sheets":[{"name","title"?,"columns":[{"header","format"?,"width"?}],"rows":[[…]],"totals"?,"charts"?,"freeze"?,"filter"?,"notes"?}]} builds an Excel workbook with live formulas. Read the SPREADSHEETS skill if it is not below.
- {"action":"file","name":"plan.csv","content":"…the complete file…"} writes any text format: csv, tsv, md, txt, html, css, json, xml, yaml, tex, bib, ics (calendar), vcf, srt/vtt, sql, svg, ipynb, py, mjs (never .js: Windows runs it), ts, java, c, cpp, go, rs and other source files. Write the complete, valid file (an .ics with VCALENDAR/VEVENT, an .html page with its own <style>, a .tex that compiles). Programs Windows runs on a double-click (.exe, .bat, .ps1, .vbs) are never made.
- {"action":"image","name":N,"figure":{Kinetra figure spec}} or {"action":"image","name":N,"svg":"<svg…>","format"?:"png"|"svg","width"?:px} saves a diagram or drawing as a PNG (or SVG) image file, only when an image file is asked for.
- Every file action accepts "revise":ID (with "change":"one short sentence") to replace a file made earlier in this conversation with a corrected or changed version: always revise instead of making a second file for a change. pdf, docx, pptx and xlsx also take "append":true to add sections, slides or sheets to the same file in parts. To change only some parts, send {"action":<same>,"revise":ID,"change":…,"patch":[{"at":N,…only the fields that change…}]}: "at" counts the sections, slides or sheets from 1; objects such as a figure merge field by field ({"at":4,"figure":{"align":"wrap-right","width":0.45}}), "remove":true drops a part and "insert":[…new parts…] puts parts before it. Every part not named stays exactly as it was, so a fix never needs the whole file sent again; send the complete file only when most of it changes.
- Draft, check and correct as much as needed: the person receives only the finished files, once, when you give your final answer, and a file you correct within one answer counts as one version. In the final answer, say in one or two sentences what each file contains; do not repeat its content.`;

const slides = `SLIDES SKILL (PowerPoint decks). Design each deck for its talk; never a generic template.
1. BRIEF FIRST. Before any slide, decide: who the audience is, what the deck must achieve, the setting (live talk, reading deck, class, pitch meeting), how long, and the ONE message they should leave with. Use what you know: the person's files (their slides, reports, brand guides, logos, data), the conversation, their memory (organisation, school, role, preferred colours). Put it in "brief":{"audience","purpose","setting","message","tone","minutes"} and any brand in "brand":{"name","primary":"#hex","secondary":"#hex","colors":[…],"headingFont","bodyFont"}. Brand colours and fonts named in the files or memory are used exactly.
2. ARCHETYPE. Pick the kind of deck; it sets the storyline and the visual language (cover, decoration, generated art, icon style, type scale, palette harmony):
${archetypeGuide}
Send "archetype":"…". Adapt the storyline to the material; do not pad it.
3. STORYLINE. Write every slide title in "plan" first, as the story: each title is the point of its slide, a full sentence the audience could repeat ("Error falls 18% on disrupted days"), not a topic label ("Results"); title, section, agenda and closing slides are the exception. One message per slide. Pacing: about one slide a minute; open with a hook (a question, a striking number, a picture), never with background; change layout at least every two slides; give the audience a breather (statement, big-number, image or section slide) every four to six slides; long decks get section slides between parts and an agenda; end on the takeaway, the ask or next steps, never on "Questions?" alone. Lecture and course decks cover all of the material in the source's order, appended in parts against the plan as with long documents.
4. LAYOUTS. Choose the layout that shows the content, never bullets by default:
 title {title?,subtitle?,kicker?} · section {title,subtitle?,number?} · agenda {title,items[]} · statement {statement,text?,kicker?}: one sentence, large · bullets {title,bullets:[text or {text,sub:[…]}],takeaway?} · text {title,text} · two-column {title,left:{heading?,bullets? or text?},right:{…}} · before-after {title,before:{heading?,points[] or text,icon?},after:{…}} · comparison {title,columns:[{heading,points[]}] 2–4} · cards {title,items:[{title,text,icon?}] 2–8} · icons {title,items:[{icon,title,text?}] 2–8} · stats {title,stats:[{value,label,detail?,icon?}] 1–4,takeaway?} · big-number {title?,value:"73%",label,text?,source?} · chart {title,chart:{type:bar|column|line|area|pie|doughnut|scatter|radar,labels[],series:[{name,values[]}],unit?,stacked?},takeaway?,source?} · table {title,table:{header[],rows[[…]]} ≤18 rows,takeaway?} · figure {title,figure:{Kinetra figure},caption?,bullets?} · image {title,image:{figure}|{svg}|{art:true}|{icon},side?:"left"|"right"|"full",text? or bullets?,kicker?,caption?} · diagram {title,diagram:{type:cycle|hub|pyramid|funnel|venn|layers,items:[{title,text?}] 2–6 (venn 2–3),center?}} · equation {title,math:LaTeX,bullets? or text?} · timeline {title,steps:[{label,title,text}] 2–7} · process {title,steps:[{title,text}] 2–6} · roadmap {title,phases:[{label,title?,items[]}] 2–6,now?:index} · matrix {title,quadrants:[{title,text? or items?}] ×4 (top-left, top-right, bottom-left, bottom-right),x?:{label,low,high},y?:{label,low,high},highlight?:index,points?:[{label,x:0–1,y:0–1}]} · team {title,people:[{name,role?,text?,icon?}] 1–8} · quote {quote,by} · closing {title?,subtitle?,text?}.
 Which to use: a striking figure → big-number; several figures → stats; trends and comparisons of numbers → chart (real values only, computed with Kinetra when derived); a claim to land → statement; parallel ideas → icons (light) or cards (with text); options or trade-offs → comparison, two-column or matrix; positioning and risk → matrix (points for competitors); change → before-after; sequences → process, timeline, roadmap (plans with "now"); systems and relationships → diagram (cycle for loops, hub for an ecosystem, pyramid for hierarchies, funnel for conversion, venn for overlaps, layers for stacks); people → team; physical or scientific things (apparatus, circuits, graphs, molecules, maps) → figure or image with a Kinetra recipe; formulas → equation.
5. VISUALS. Icons (built in, drawn in the deck's colours): ${iconNames.join(", ")}. Image-led slides take a Kinetra figure, generated art in the deck's style ({"art":true}), a large icon on art, or your own illustration as "svg": a complete flat drawing with a viewBox, 2–5 colours from the deck's palette (the result's "design" lists them), simple shapes, no text, scripts or outside links. Kids' and workshop decks want a picture on most slides; reports want charts and tables; pitches want big numbers and few words.
6. DESIGN. Leave "theme" out to have the palette, fonts, cover and decoration derived for this deck from the brand, the subject, the archetype and "brief.tone" (calm, formal, bold, playful, dark, light…). Override only what the person asked for: "theme":{"accent":"#hex","accent2":"#hex","accent3":"#hex","background":"#hex","headingFont":F,"bodyFont":F,"cover":"left"|"band"|"full"|"center"|"panel","decor":"rule"|"bar"|"tracker"|"topband"|"block"|"dots"|"none"|"corner"|"frame"|"grid","art":"orbits"|"waves"|"blocks"|"contours"|"confetti"|"grid"|"rays"|"leaves"|"stripes"|"none","icons":"line"|"solid"|"badge","dark":bool}, or start from a named preset ("preset": editorial, midnight, boardroom, academic, studio, classroom, minimal, earth, noir, lab). Fonts must be installed Windows/Office fonts (Segoe UI, Calibri, Cambria, Georgia, Arial, Bahnschrift, Constantia, Corbel, Candara, Garamond, Palatino Linotype, Trebuchet MS, Franklin Gothic, Century Gothic, Gill Sans MT, Rockwell, Segoe Print, Consolas); never Clem's own fonts. Text stays readable whatever colours are asked for.
7. WRITING. At most 6 bullets of about 12 words (kids' decks: 15 words a slide); detail and the spoken explanation go in "notes" (always write notes for a deck that will be presented). **bold** marks the key word; $…$ maths shows as plain symbols on slides, so use an equation slide for anything bigger. Chemistry is written \\ce{6CO2 + 6H2O ->[light] C6H12O6 + 6O2} (or with \\mathrm{} formulas) so elements are upright; labelled arrows (\\xrightarrow{…}) are drawn as wide as their label. Table values are shown exactly as given: pass formatted strings ("4.00", "12%").
8. REVIEW. Every deck is drawn, measured with the real fonts and checked before you get the result: text that overflowed was shrunk, and "review" lists what is left (low contrast, overlapping or crowded slides, topic-label titles, pacing, missing notes or ending). Pictures of the slides are attached to the result: look at them as the audience would. If anything looks wrong, cramped, unbalanced or generic, fix those slides with {"action":"pptx","revise":ID,"patch":[{"at":N,…the corrected fields…}]} (the whole corrected deck only when most slides change) before you answer.`;

const word = `WORD SKILL (docx): Same specification as pdf, so everything about kinds, sections, figures, tables, maths, environments, plan-and-append and design applies. The file is meant to be edited: write real headings (they become Word's Heading styles and the navigation pane), real Markdown lists and tables (they become Word lists and tables), $…$ and $$…$$ maths (native Word equations; chemistry as \\ce{…} or \\mathrm{} formulas, so elements are upright), footnotes as [^n] with their [^n]: text, and citations [n] with "references". Choose the kind for the purpose (report, paper, notes, brief, proposal, memo, letter, manual, handout, worksheet) and a design that suits the reader: a formal report keeps the technical design, a company proposal the business design with the organisation's accent colour, lecture notes the notes design. CVs, cover letters and letters: kind "letter" (no section numbers), the person's own facts only, [ADD] where something is missing.`;

const spreadsheets = `SPREADSHEETS SKILL (xlsx): Build workbooks that calculate, not pasted numbers.
- One sheet per table of data; name sheets for what they hold. Put inputs and assumptions on their own rows or sheet, and derive everything else with formulas so the person can change an input and see the result.
- Formulas start with "=" and may use {row} (this row), {first}/{last} (first and last data row) and [Header]{row} (a column by its header): "=[Price]{row}*[Qty]{row}", "=SUM(D{first}:D{last})", "=IF(C{row}>0,B{row}/C{row},0)". Plain A1 references work too: the header is row 1, data starts at row 2 (row 3 and 4 when the sheet has a "title"). Cross-sheet: ='Inputs'!B2.
- "format" per column: integer, number, percent (0.25 → 25%), currency/usd, eur, gbp, date (ISO "2026-03-01" values become real dates), datetime, time, text, or an Excel format code ("0.000", "#,##0 \\"kg\\"").
- "totals":{"label":"Total","columns":{"Revenue":"sum","Margin":"average"}} adds a totals row; "charts":[{"type":"column|bar|line|area|pie|doughnut|scatter","title","categories":header,"series":[headers]}] adds native Excel charts beside the table; "notes":[…] adds notes under it. Headers are styled, rows banded, the header frozen and filtered by default.
- Use real data from the conversation or files; when you must assume numbers, say so in "notes" and in the answer. For CSV output use the file action instead.`;

const files = `FILE FORMATS SKILL: For a "file" action write a complete, standards-valid file: CSV with a header row and quoted fields that contain commas; Markdown with headings and tables; HTML as one self-contained page (inline <style>, no external scripts) that looks designed, not default; ICS calendars with BEGIN:VCALENDAR, VERSION:2.0, PRODID, and a VEVENT per event with UID, DTSTAMP, DTSTART/DTEND (and RRULE for repeats); JSON that parses; LaTeX that compiles with standard packages; SVG with a viewBox and no scripts or external links. For a drawing, prefer {"action":"image","figure":…} with a Kinetra recipe; write your own SVG only for illustrations no recipe covers.`;

/** A described look for a pdf or docx: in the compact guide this is one line, and the whole skill comes when a look is described. */
const design = `DESIGN SKILL (pdf and docx looks): without a described look, study documents (notes, guides, handouts, worksheets) print in Clem's house style (titleStyle "study": a centred title in a teal accent, numbered accent headings, Computer Modern for text and maths, grey note boxes, METHOD cards, tinted ANSWER boxes, no running head) and other genres get a design worked out by rules for the document (typefaces for the genre, an accent from the subject, a title block and headings that suit it); either way the design comes back with the result and is kept with the file so every revision looks the same. The house style is only the default: the person's words always win, and any look they describe replaces any part of it. When a look is described (colours, fonts, columns, spacing, page size, title placement, headers, numbering, "modern", "minimal", "like a magazine", "like an IEEE paper"), build it exactly: "style" for the nearest base, "font"/"headingFont" for typefaces, and "design":{"accent":"#hex","fontSize":pt,"lineHeight":n,"columns":1|2,"pageSize":"A4"|"Letter"|"Legal"|"A5","margin":side margins in mm,"titleAlign":"left"|"center","titleStyle":"ruled"|"center"|"left" (technical) or "study"|"rule"|"bar"|"band"|"plain"|"center" (notes; any but "study" leaves the house style) or "bar"|"band"|"plain"|"rule" (business),"headingStyle":"plain"|"rule"|"accent"|"smallcaps"|"bar","textAlign":"justify"|"left","numbered":bool,"contents":bool,"runningHead":bool,"css":"any further CSS"} (page classes: .doc-head, h1, .doc-subtitle, .doc-meta, .doc-summary, .doc-toc, main, section, h2, h3, .num, p, table, th, td, caption, figure, figcaption, .env, .env-definition, .env-example, .env-box, .doc-references); anything not described stays as Clem works it out. Rules for any design you set: at most two typefaces (a text face for reading at length, a heading face that contrasts in weight or class); one accent colour, two at most, on headings, rules or links, never on body text; body text 9.5–12 pt (larger for children), about 65–95 characters a line (wider margins or two columns otherwise); hierarchy by size, weight and space before colour; text near-black on white and every colour readable (contrast at least 4.5:1). Keep the design in every revision. Font presets: serif, sans, times, georgia, garamond, palatino, cambria, calibri, arial, helvetica, segoe ui, verdana, or any installed font name. Clem's own app fonts (Mowafy Serif, Mowafy Sans) are never used in documents or files, even when asked: use the closest standard face and say so.`;

export const fileGuides = { slides, word, spreadsheets, files, design, docx: word, pptx: slides, xlsx: spreadsheets, excel: spreadsheets, powerpoint: slides };

const wants = {
  slides: /\b(pptx|powerpoint|power point|slides?|slide ?deck|deck|presentation|keynote|pitch)\b/i,
  word: /\b(docx|word (?:doc|document|file)|ms word|in word|\.doc\b|editable document|cv|r[eé]sum[eé]|cover letter)\b/i,
  spreadsheets: /\b(xlsx|excel|spreadsheet|workbook|sheet|budget|financial model|tracker|gradebook|table of (?:data|numbers)|pivot|formulas?)\b/i,
  files: /\b(csv|tsv|markdown|\.md\b|html|web ?page|json|xml|yaml|ics|calendar file|vcf|subtitles?|srt|latex|\.tex\b|svg|png|image file|code file|script|notebook|ipynb|download)\b/i,
};
/** Requests that are about making a file of some kind. */
export const fileIntent = new RegExp([wants.slides, wants.word, wants.spreadsheets, wants.files].map((r) => r.source).join("|"), "i");
/** The design skills the request needs, in full. */
export const fileGuidesFor = (request: string) => fileGuideParts(request).map((p) => p.text).join("\n\n");
/** The same, one part per guide. */
export function fileGuideParts(request: string) {
  const look = describedLook.test(request) && lookFor.test(request);
  return [...(Object.keys(wants) as (keyof typeof wants)[]).filter((k) => wants[k].test(request)).map((k) => ({ part: k + " guide", text: fileGuides[k] })), ...(look ? [{ part: "design guide", text: design }] : [])];
}
/** A described look ("in Garamond", "two columns", "a navy accent", "like an IEEE paper")… */
const describedLook = /\b(fonts?|typefaces?|serif|sans[- ]serif|garamond|times new roman|georgia|palatino|cambria|calibri|arial|helvetica|colou?rs?|accent|navy|columns?|margins?|spacing|line height|page size|a4|a5|letter size|us letter|landscape|title page|running head|header|footer|numbered headings|modern|minimal(?:ist)?|elegant|classic|magazine|ieee|apa style|like an? [a-z]+ (?:paper|journal|report|magazine|book|textbook)|look(?:s)? like|styled? (?:like|as))\b/i;
/** …for a document (a pdf or docx), so "what colour is the sky" does not bring it. */
const lookFor = /\b(pdfs?|docx|word|documents?|reports?|papers?|notes|handouts?|worksheets?|essays?|letters?|memos?|briefs?|proposals?|manuals?|guides?|cheat ?sheets?|summar(?:y|ies)|theses|thesis)\b/i;
