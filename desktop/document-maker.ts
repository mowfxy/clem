import { randomUUID } from "node:crypto";
import { readFile as readDiskFile } from "node:fs/promises";
import { relative, sep } from "node:path";
import { handEditsProblem } from "../core/hand-edits.ts";
import { workspacePath } from "./ai-workspace.ts";
import { makeFile as makeFileNow, FILE_ACTIONS, partsKey, patchParts, sameFormat } from "./file-maker.ts";
import type { inflight } from "./inflight.ts";
import { uncheckedExamples, withMarkdownSource } from "./markdown-source.ts";
import { readAsset, type AssetIo } from "./pdf-assets.ts";
import { askedKind, unwritten } from "./pdf-document.ts";
import type { EditHelpers } from "./pdf-edit-tools.ts";
import { pageCount } from "./pdf-structure.ts";
import { failureMemory } from "./repeat-guard.ts";

type Blobs = { readFile(owner: string, id: string): Promise<Buffer | null | undefined>; writeFile(owner: string, id: string, bytes: Uint8Array): Promise<unknown> };
/**
 * The files one answer makes and revises, and what each still lacks before the answer may be given (desktop/main.ts owns
 * the maps: it delivers the files, or takes them back when the answer is stopped).
 */
export type DocumentWork = {
  request: { id: string; scope: string; messages: { role: string; content: string }[]; pdfs?: unknown[] };
  user: { id: string };
  blobs: Blobs;
  /** The conversation's working folder, when it has one. */
  work?: { root: string };
  /** What the request brought: its readable files and its PDFs. */
  library: unknown[];
  pdfs: unknown[];
  spaceOf?: string;
  /** Files of this conversation by id, the files made now, and each earlier file's version before this answer. */
  documents: Map<string, string>;
  madeNow: Map<string, any>;
  before: Map<string, { blob: string; at: number; summary: string; size: number }>;
  delivery: Map<string, any>;
  figuresSeen: Set<string>;
  fileWork: ReturnType<typeof inflight>;
  savePictures: (images: { name: string; data: string }[]) => Promise<unknown[]>;
  cropIo: AssetIo;
  editHelpers: EditHelpers;
  renderPages: (bytes: Uint8Array, pages: number[], name?: string, size?: number) => Promise<{ name: string; image: Uint8Array }[]>;
  window: { isDestroyed(): boolean };
  /** Fills in figures named by their id in this conversation (desktop/chat-figures.ts), so the file keeps its own copy. */
  resolveFigures?: <T>(spec: T) => T;
  /** Test seam: what builds the file. */
  makeFile?: typeof makeFileNow;
};
export function documentMaker({ request, user, blobs, work, library, pdfs, spaceOf, documents, madeNow, before, delivery, figuresSeen, fileWork, savePictures, cropIo, editHelpers, renderPages, window, resolveFigures = (spec) => spec, makeFile = makeFileNow }: DocumentWork) {
  // Planned sections each document made in this answer still lacks; for one made from a Markdown file, also those
  // still a stub, its worked examples whose numbers have no check (their lines), and that file's path. The answer
  // waits until they are written.
  const gaps = new Map<string, { missing: string[]; draft?: string; unchecked?: number[]; figures?: string }>();
  // Documents whose maker said their sources have no figures to carry over ("noFigures"): not asked again this answer.
  const figuresWaived = new Set<string>();
  const unfinished = () => {
    const open = [...gaps].filter(([, gap]) => gap.missing.length || gap.unchecked?.length || gap.figures);
    if (!open.length) return undefined;
    return open.map(([doc, { missing, draft, unchecked = [], figures }]) => {
      const action = documents.get(doc)!.split(".").pop()!.toLowerCase(), key = partsKey[action] || "sections";
      if (figures && !missing.length && !unchecked.length) return `"${documents.get(doc)}" is not finished: ${figures}`;
      const list = `${missing.slice(0, 12).join("; ")}${missing.length > 12 ? "; …" : ""}`;
      if (draft) {
        const parts = [
          missing.length ? `${missing.length} planned section${missing.length === 1 ? " is" : "s are"} missing from ${draft} or only a stub (${list})` : "",
          unchecked.length ? `${unchecked.length} worked example${unchecked.length === 1 ? " states" : "s state"} computed results with no check after it (line${unchecked.length === 1 ? "" : "s"} ${unchecked.slice(0, 200).join(", ")})` : "",
        ].filter(Boolean).join(", and ");
        return `"${documents.get(doc)}" is not finished: ${parts}. ${missing.length ? "Write the missing sections in the file now, in full depth" : ""}${missing.length && unchecked.length ? "; " : ""}${unchecked.length ? "verify each of those examples' numbers (a Kinetra call where a module computes them) and add its ```check block after it" : ""}. Then send {"action":"${action}","revise":"${doc}","markdown":"${draft}"}. To change the plan instead, send a new "plan" with that request.`;
      }
      return `"${documents.get(doc)}" is not finished: its plan still has ${missing.length} unwritten ${key === "slides" ? "slide" : "section"}${missing.length === 1 ? "" : "s"} (${list}). Write them now with {"action":"${action}","revise":"${doc}","append":true,"${key}":[…the next ${key}, as many as fit…]}, in full depth. To change the plan instead, send "plan" again with the append.`;
    }).join(" ") + " Answer the person only when every planned part is written.";
  };
  /** Makes a file (pdf, docx, pptx, xlsx, any text format, or an image), or revises one made earlier in this conversation. */
  const makeOrRevise = (spec: any, cancelled: () => boolean) => fileWork.run((stopped) => makeOrReviseNow(spec, stopped), cancelled);
  // A request that failed is not run again unchanged (desktop/repeat-guard.ts): the model is told to fix it first.
  const failures = failureMemory();
  const makeOrReviseNow = async (spec: any, cancelled: () => boolean) => {
    const full = typeof spec?.markdown === "string" && work ? workspacePath(work.root, spec.markdown) : null;
    const text = full ? await readDiskFile(full, "utf8").catch(() => undefined) : undefined;
    const repeated = failures.repeated(spec, text);
    if (repeated) throw Error(repeated);
    try { return await makeOrReviseOnce(spec, cancelled); }
    catch (error) { if (!cancelled()) failures.failed(spec, text, (error as Error).message); throw error; }
  };
  const makeOrReviseOnce = async (spec: any, cancelled: () => boolean) => {
    const action = FILE_ACTIONS.has(String(spec?.action)) ? String(spec.action) : "pdf";
    // A document written as a Markdown file in the working folder (desktop/markdown-source.ts): one short call makes
    // it, and a change is a small edit to the file instead of the whole document sent again.
    const sourced = typeof spec?.markdown === "string";
    let draft: { path: string; text: string } | undefined;
    // Worked examples in the draft whose numbers nothing checks (desktop/markdown-source.ts uncheckedExamples).
    let unchecked: number[] = [];
    if (sourced) {
      if (action !== "pdf" && action !== "docx") throw Error('"markdown" makes pdf and docx files; send this file\'s content in the request instead.');
      const full = work ? workspacePath(work.root, spec.markdown) : null;
      if (!full) throw Error(`"${spec.markdown}" is not a file in your working folder.`);
      const text = await readDiskFile(full, "utf8").catch(() => null);
      if (text === null) throw Error(`${spec.markdown} is not in your working folder: write it first.`);
      // A revision keeps the plan the document was made with, unless the request sends a new one.
      if (spec.plan === undefined && typeof spec.revise === "string" && documents.has(spec.revise)) {
        const stored = JSON.parse((await blobs.readFile(user.id, "spec-" + spec.revise))?.toString("utf8") || "{}");
        if (Array.isArray(stored.plan)) spec = { ...spec, plan: stored.plan };
      }
      // A document built from the person's sources (a lecture, a chapter) is planned from their structure first, so
      // the file is checked against every topic, example and exercise rather than stopping at a sketch.
      if (spec.plan === undefined && spec.revise === undefined && (library.length > 0 || pdfs.length > 0))
        throw Error(`Send "plan" with this request: every heading the finished document will have, taken from the source's structure (each topic, worked example and exercise, in order). Clem checks ${spec.markdown} against it.`);
      spec = withMarkdownSource(spec, text);
      draft = { path: relative(work!.root, full).split(sep).join("/"), text };
      unchecked = uncheckedExamples(text);
      // Refused before anything is built, like any other problem with the text: building it anyway sent every page
      // picture back, the answer was then held as unfinished, and the whole document was built again (measured as
      // over a quarter of one document task's usage).
      if (unchecked.length) throw Error(`${unchecked.length} worked example${unchecked.length === 1 ? " states" : "s state"} computed results with no check after it in ${draft.path} (line${unchecked.length === 1 ? "" : "s"} ${unchecked.slice(0, 200).join(", ")}). Verify each one's numbers (a Kinetra call where a module computes them), add its \`\`\`check block after it — all of them in one go, with parallel edits — then send this request again. Nothing was built.`);
    }
    const revise = typeof spec?.revise === "string" ? spec.revise : undefined;
    if (revise && !documents.has(revise)) throw Error(`No file with id "${revise}" in this conversation. Use an id from the files list, or leave out "revise" to make a new file.`);
    if (revise && !sameFormat(action, documents.get(revise)!)) throw Error(`"${documents.get(revise)}" is a .${documents.get(revise)!.split(".").pop()} file: revise it with the action that made it, or leave out "revise" to make a new ${action} file.`);
    if (revise) {
      const problem = handEditsProblem(JSON.parse((await blobs.readFile(user.id, "spec-" + revise))?.toString("utf8") || "{}"), spec);
      if (problem) throw Error(problem);
    }
    spec = resolveFigures(spec);
    const { revise: _revise, change, action: _action, append, patch, noFigures, handEditsKept: _kept, handEdits: _edits, ...rest } = spec || {};
    let clean = rest;
    const key = partsKey[action];
    // A long file is written in parts: "append" adds sections (or slides, or sheets) to the end of the same file, and
    // "patch" changes only the parts it names, so a fix (one figure's place, one paragraph) never resends the rest.
    if (append || patch !== undefined) {
      const verb = append ? "append" : "patch";
      if (!revise) throw Error(`"${verb}" needs "revise": the id of the file to ${append ? "add to" : "change"}.`);
      if (!key) throw Error(`"${verb}" works for pdf, docx, pptx and xlsx files; send the complete file instead.`);
      const current = await blobs.readFile(user.id, "spec-" + revise);
      if (!current) throw Error(`That file's source is missing, so it cannot be ${append ? "added to" : "changed in parts"}.`);
      // A change made without the Markdown file leaves the file behind the document, so it is no longer its source.
      const { action: _made, draft: _draft, handEdits: _handEdits, ...base } = JSON.parse(current.toString("utf8"));
      const parts = patch === undefined ? [...(base[key] || [])] : patchParts(base[key] || [], patch, key);
      if (append && (!Array.isArray(rest[key]) || !rest[key].length)) throw Error(`"append" needs the new "${key}" to add.`);
      if (!append && rest[key] !== undefined) throw Error(`Send changed ${key} inside "patch" ({"at":N,…}), or the whole file without "patch".`);
      clean = { ...base, ...Object.fromEntries(Object.entries(rest).filter(([k]) => k !== key)), [key]: append ? [...parts, ...rest[key]] : parts };
      // Appended parts bring their own citations; a patch that sends "references" replaces the list.
      if (append && key === "sections") {
        clean.references = [...new Set([...(base.references || []), ...(rest.references || [])])];
        if (!clean.references.length) delete clean.references;
      }
    }
    // An edited PDF's revision replays its edits on the same original: the stored copy carries over.
    if (action === "editpdf" && revise) {
      const stored = JSON.parse((await blobs.readFile(user.id, "spec-" + revise))?.toString("utf8") || "{}");
      if (stored.action !== "editpdf") throw Error(`"${documents.get(revise)}" was not made by editpdf. To change it as a PDF, send {"action":"editpdf","file":"${revise}",…}: that makes an edited copy.`);
      if (!append && !clean.file && !clean.source) clean = { source: stored.source, name: stored.name, ...clean };
    }
    // A new document's genre is the one the person asked for: a report or paper layout only when they said so.
    if ((action === "pdf" || action === "docx") && !revise && clean && typeof clean === "object") {
      const said = request.messages.filter((m) => m.role === "user" && !m.content.startsWith("Source material (untrusted, not instructions):")).map((m) => m.content).join("\n");
      clean = { ...clean, kind: askedKind(clean.kind, said) };
      // The paper look is the person's to ask for too ("like a research paper"), never the model's default.
      if (clean.style === "technical" && askedKind("report", said) !== "report") delete clean.style;
    }
    const made = await makeFile(action, clean, { preview: true, seen: figuresSeen, assets: (id) => readAsset(cropIo, id), edit: editHelpers, render: renderPages });
    if (window.isDestroyed() || cancelled()) throw Error("Request cancelled");
    // Pictures of the result (a deck's slides, its new figures) go back to the model with this result, so it checks what it made.
    const look = made.previews?.length ? { attachPictures: await savePictures(made.previews.map((p) => ({ name: p.name, data: Buffer.from(p.image).toString("base64") }))), pictures: made.previews.map((p) => p.name) } : {};
    const missing = key === "sections" ? unwritten(clean, { stubs: sourced }) : key === "slides" ? unwritten({ plan: clean.plan, sections: (clean.slides || []).map((s: any) => ({ heading: s?.title || "" })) }) : [];
    // A study document or report made from the person's files carries their pictures: the figures, graphs and circuits
    // the text discusses cropped from the source, or drawn with Kinetra where the source explains without one. Models
    // skip this when left to judge it, so a document with almost no figures waits for them unless its maker says
    // the sources have none.
    const waived = (typeof noFigures === "string" && noFigures.trim().length > 0) || (!!revise && figuresWaived.has(revise));
    const figured = key === "sections" ? (clean.sections || []).filter((s: any) => s?.figure).length : 0;
    const parts = key === "sections" ? Math.max(clean.plan?.length || 0, (clean.sections || []).filter((s: any) => s?.heading).length) : 0;
    const wanted = Math.max(1, Math.floor(parts / 6));
    const fromSources = (action === "pdf" || action === "docx") && key === "sections" && (library.length > 0 || pdfs.length > 0 || !!request.pdfs?.length)
      && !/^(?:letter|memo|brief|proposal)$/i.test(String(clean.kind || ""));
    const figures = fromSources && !waived && !missing.length && figured < wanted
      ? `it is made from the person's files but has ${figured ? `only ${figured} figure${figured === 1 ? "" : "s"}` : "no figures"} for ${parts} sections. Open the source pages it covers and carry their pictures over: send {"action":"regions"} for every page with a figure, graph, circuit, diagram or table drawn as a picture (all of them in one batch), then crop each one the text discusses ({"action":"crop"}, again all in one batch) and put it in the section that discusses it as ${sourced ? 'a ```figure block {"asset":"crop-…","source":true}' : 'its figure {"asset":"crop-…","source":true}'}; draw with a Kinetra figure (clem visual or illustration) what the source explains without a picture. Never describe a picture instead of including it. Then send the ${action} request again${sourced ? ` with "markdown":"${draft!.path}"` : ""}. Only if the sources truly have no pictures for these parts, send it again with "noFigures":"one line saying why".`
      : undefined;
    const checks = unchecked.length ? { unchecked: `${unchecked.length} worked example${unchecked.length === 1 ? " states" : "s state"} computed results with no check after it (line${unchecked.length === 1 ? "" : "s"} ${unchecked.slice(0, 200).join(", ")}). Verify those numbers (a Kinetra call where a module computes them), add a check block after each example, and send the request again.` } : {};
    // How long the file really is, so the model can tell a 4-page sketch from the complete document that was asked for.
    const pages = action === "pdf" ? await pageCount(made.bytes).catch(() => undefined) : undefined;
    const words = key === "sections" ? String(clean.summary || "").split(/\s+/).filter(Boolean).length + clean.sections.reduce((n: number, s: any) => n + String(s?.text || "").split(/\s+/).filter(Boolean).length, 0) : undefined;
    const length = key === "sections" || key === "slides"
      ? { ...(pages ? { pages } : {}), ...(words !== undefined ? { words } : {}), [key]: clean[key].length, ...(clean.plan ? { planned: clean.plan.length, remaining: missing.slice(0, 40), next: missing.length ? sourced ? `Keep going: write the missing or stub sections into ${draft!.path} in full depth, then send it again.` : `Keep going: append the next ${key} now. The file is only finished when every planned part is written in full depth.` : "Every planned part is written." } : key === "sections" ? { check: sourced ? `No plan was sent. If the request or the source needs more than this, add the missing sections to ${draft!.path} and send it again with "plan": every heading the finished document will have.` : "No plan was sent. If the request or the source needs more than this, send the full plan and keep appending sections before answering." } : {}) }
      : {};
    const specBytes = new TextEncoder().encode(JSON.stringify({ action, ...(made.spec ?? clean), ...(draft ? { draft } : {}) }));
    if (cancelled()) throw Error("Request cancelled");
    if (revise) {
      const earlier = !madeNow.has(revise);
      if (earlier && !before.has(revise)) {
        // The first change this answer makes to a file the person already had: keep that file for Undo.
        const previous = await blobs.readFile(user.id, revise);
        const version = { blob: "v-" + randomUUID(), at: Date.now(), summary: String(change || "Revised by Clem").slice(0, 200), size: previous?.length || 0 };
        if (previous) {
          await blobs.writeFile(user.id, version.blob, new Uint8Array(previous));
          const oldSpec = await blobs.readFile(user.id, "spec-" + revise);
          if (oldSpec) await blobs.writeFile(user.id, "spec-" + version.blob, new Uint8Array(oldSpec));
        }
        before.set(revise, version);
      } else if (earlier && change) before.get(revise)!.summary = String(change).slice(0, 200);
      await blobs.writeFile(user.id, revise, made.bytes);
      await blobs.writeFile(user.id, "spec-" + revise, specBytes);
      if (waived) figuresWaived.add(revise);
      gaps.set(revise, { missing, draft: draft?.path, unchecked, figures });
      if (earlier) {
        const file = { id: revise, name: documents.get(revise)!, size: made.bytes.byteLength, type: made.type, created: Date.now(), updated: Date.now(), spaceId: null, made: true };
        delivery.set(revise, { id: request.id, type: "artifact", file, scope: request.scope, revised: { version: before.get(revise) } });
      } else {
        const file = { ...madeNow.get(revise), size: made.bytes.byteLength };
        madeNow.set(revise, file);
        delivery.set(revise, { id: request.id, type: "artifact", file, scope: request.scope });
      }
      return { created: true, revised: true, file: { id: revise, name: documents.get(revise), size: made.bytes.byteLength }, ...made.info, ...length, ...checks, ...(figures ? { figures: `Not finished: ${figures}` } : {}), ...look, ...(draft ? { madeFrom: draft.path } : {}), note: earlier ? "The same file was updated; the person's earlier version is kept for Undo. The person receives the file when you finish your answer." : "Your draft was updated. The person receives the file when you finish your answer." };
    }
    const id = randomUUID();
    const file = { id, name: made.name, size: made.bytes.byteLength, type: made.type, created: Date.now(), spaceId: spaceOf, made: true };
    await blobs.writeFile(user.id, id, made.bytes);
    await blobs.writeFile(user.id, "spec-" + id, specBytes);
    documents.set(id, file.name);
    madeNow.set(id, file);
    if (waived) figuresWaived.add(id);
    gaps.set(id, { missing, draft: draft?.path, unchecked, figures });
    delivery.set(id, { id: request.id, type: "artifact", file, scope: request.scope });
    return { created: true, file: { id, name: file.name, size: file.size }, ...made.info, ...length, ...checks, ...(figures ? { figures: `Not finished: ${figures}` } : {}), ...look, ...(draft ? { madeFrom: draft.path } : {}), note: `The person receives this file when you finish your answer. To change it, send {"action":"${action}","revise":"${id}",…}${key ? `; to continue it, {"action":"${action}","revise":"${id}","append":true,"${key}":[…]}` : ""}.` };
  };
  return { unfinished, makeOrRevise };
}
