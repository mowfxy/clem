import { createHash } from "node:crypto";
import { parseModelJson } from "../core/model-json.ts";
import { holds, warningText } from "./figure-audit.ts";
import { FIGURE_ATTEMPTS } from "./figure-retry.ts";
import type { FigureCall } from "./figure-edit.ts";
import type { PlacedFigure } from "./figure-draw.ts";
import { mapText, toWorld, type Placement } from "./figure-placement.ts";

/**
 * The figures of one conversation, as the AI works on them: every drawing it asks for comes back with a picture, a short
 * map of where everything went and what is wrong; a correction names the part to move ({"action":"figure"}) rather than
 * sending the model again; the answer shows a figure by its id; and no figure reaches the person unchecked. Pictures and
 * the map go through the tool result, so every provider gets them, by the native tool or by the text protocol.
 */
type Raster = { svg: (svg: string, options: { maxWidth?: number; maxHeight?: number; background?: string; pixelRatio?: number }) => Promise<{ png: Uint8Array }>; close: () => void };
type Entry = FigureCall & { id: string; title: string; caption?: string; /** A ```visual block: shown as one, so its sliders keep working. */ visual?: boolean; good?: FigureCall; svg?: string; placement?: Placement; /** Drawings that still had faults. */ tries: number; /** A circuit in plain facts, and how often it was sent to be compared with its source. */ readback?: string; compared?: number; /** What a best attempt could not do as asked. */ imperfect?: string[] };
type Draw = (request: FigureCall & { place: true; edits?: unknown; best?: boolean }) => Promise<PlacedFigure>;

/** Longest side of the picture the AI sees: labels stay readable, at a few hundred tokens. */
export const PICTURE_PIXELS = 720;
const PICTURE_BYTES = 1_500_000, PICTURE_WAIT = 15_000;
/** Warnings listed with a drawing; the rest are counted. */
const WARNINGS = 8;
/** Comparisons of a copied circuit with its picture before the AI answers with what still differs. */
const COMPARISONS = 4;
const isCircuit = (f: FigureCall) => /^render(?:Circuit|Schematic)$/.test(f.fn);
/** Figures whose parts the AI places itself: only the AI can tell that one is in the wrong place. Templates and plots place their own. */
const placedByHand = ({ fn, args }: FigureCall) => {
  const m: any = args[0];
  return /^(?:compose|illustration|renderScene2D)$/.test(fn) || (fn === "visual" && m?.kind === "figure") || (isCircuit({ module: "", fn, args }) && (!!m?.layout || (Array.isArray(m?.elements) && m.elements.some((e: any) => e?.at))));
};
/** Pictures of figures nobody looked at, sent back with one answer. */
const LOOKS = 6;
const FENCE = /^([ \t]*)```(kinetra|visual)[^\n]*\n([\s\S]*?)\n[ \t]*```/gm;
const specOf = (f: FigureCall) => JSON.stringify([f.module, f.fn, f.args]);
/** The key figure-review.ts knows a drawing by, so a figure seen here is not sent again when a file is made with it. */
const seenKey = (svg: string) => createHash("sha256").update(svg).digest("hex");

/** The drawing on a ruled margin with its id: the picture and the map then speak of the same coordinates. */
export function ruled(svg: string, id: string, p?: Placement) {
  const open = /<svg\b[^>]*>/.exec(svg)?.[0] || "", box = /viewBox\s*=\s*"([^"]+)"/.exec(open)?.[1], W = p?.canvas.width || Number.parseFloat(/\swidth\s*=\s*"([\d.]+)/.exec(open)?.[1] ?? "") || 800, H = p?.canvas.height || Number.parseFloat(/\sheight\s*=\s*"([\d.]+)/.exec(open)?.[1] ?? "") || 450;
  // A drawing cropped to its content keeps its canvas's coordinates: it is put back where it stands on the canvas, or the rulers would lie.
  const [, , bw, bh] = (box ?? "").split(/[\s,]+/).map(Number), whole = !box || (Math.abs(bw - W) > 1 || Math.abs(bh - H) > 1) ? `0 0 ${W} ${H}` : box;
  const z = Math.max(1, Math.max(W, H) / PICTURE_PIXELS), left = 40 * z, top = 22 * z, size = 11 * z, world = p && toWorld(p), k = p?.canvas.pxPerWorldUnit;
  const inner = svg.replace(/^<\?xml[^>]*>\s*/, "").replace(open, open.replace(/\s(?:width|height|x|y|viewBox|preserveAspectRatio)\s*=\s*"[^"]*"/g, "").replace("<svg", `<svg x="${left}" y="${top}" width="${W}" height="${H}" viewBox="${whole}"`));
  const frame = world ? world({ x0: 0, y0: 0, x1: W, y1: H }) : null, ticks = (from: number, to: number) => { const raw = Math.abs(to - from) / 8, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw)!; const out: number[] = []; for (let v = Math.ceil(from / step) * step; v <= to + step * 1e-6; v += step) out.push(+v.toPrecision(12)); return out; };
  const [x0, x1, y0, y1] = frame ? [frame.x0, frame.x1, frame.y0, frame.y1] : [0, W, 0, H], scale = frame && k ? k : 1, show = (v: number) => (Math.abs(v) >= 1e5 || (v && Math.abs(v) < 1e-3) ? v.toExponential(1) : String(+v.toFixed(3)));
  const text = (x: number, y: number, t: string, anchor = "middle", weight = 400) => `<text x="${x}" y="${y}" font-family="Arial, sans-serif" font-size="${size}" font-weight="${weight}" fill="#a02060" text-anchor="${anchor}" dominant-baseline="middle">${t}</text>`;
  const marks = [
    ...ticks(x0, x1).map((v) => { const x = left + (v - x0) * scale; return `<path d="M${x} ${top - 5 * z}V${top}" stroke="#a02060" stroke-width="${z}"/>` + (x > left + 28 * z ? text(x, top - 11 * z, show(v)) : ""); }),
    ...ticks(y0, y1).map((v) => { const y = top + (frame ? y1 - v : v - y0) * scale; return `<path d="M${left - 5 * z} ${y}H${left}" stroke="#a02060" stroke-width="${z}"/>` + text(left - 7 * z, y, show(v), "end"); }),
  ].join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W + left} ${H + top}" width="${W + left}" height="${H + top}"><rect width="100%" height="100%" fill="#ffffff"/>${inner}${marks}${text(3 * z, 10 * z, id, "start", 700)}</svg>`;
}

const within = <T,>(work: Promise<T>, ms: number) => { let timer: ReturnType<typeof setTimeout>; return Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error("The picture took too long.")), ms); })]).finally(() => clearTimeout(timer)); };

export function chatFigures<P>({ draw, raster, save, messages = [], seen = new Set<string>(), sources }: {
  draw: Draw;
  /** Opens the drawing window (desktop/rasterize.ts). Without it, or when it fails, the map goes alone. */
  raster?: () => Promise<Raster>;
  save?: (pictures: { name: string; data: string }[]) => Promise<P[]>;
  /** The conversation so far: the figures shown in its answers can be changed in this one. */
  messages?: { role: string; content: string }[];
  /** The pictures this answer works from (the person's own, and pages or crops looked at since): a circuit copied from one is compared with it. */
  sources?: () => P[];
  /** Drawings already pictured in this answer (shared with desktop/figure-review.ts). */
  seen?: Set<string>;
}) {
  const entries = new Map<string, Entry>();
  /** Specifications sent back once for their faults: sent again as they are, they are shown. */
  const accepted = new Set<string>();
  let last = 0, told = false, shownSources = 0;
  const nextId = () => { while (entries.has(`fig-${++last}`)); return `fig-${last}`; };
  const parse = (body: string): (Partial<FigureCall> & { id?: unknown; title?: unknown; caption?: unknown; figure?: unknown }) | null => {
    let v: any; try { v = parseModelJson(body); } catch { return null; }
    return v && typeof v === "object" && !Array.isArray(v) ? (v.figure && typeof v.figure === "object" ? { ...v.figure, ...v, figure: undefined } : v) : null;
  };
  const isCall = (v: any): v is FigureCall => typeof v?.module === "string" && typeof v?.fn === "string" && Array.isArray(v?.args);
  const callOf = (kind: string, v: any): FigureCall | null => (kind === "visual" ? (typeof v?.figure === "string" ? null : { module: "clem", fn: "visual", args: [v] }) : isCall(v) ? { module: v.module, fn: v.fn, args: v.args } : null);
  const register = (call: FigureCall, about: Partial<Entry> = {}) => { const e: Entry = { ...call, title: "", tries: 0, ...about, id: about.id ?? nextId() }; entries.set(e.id, e); return e; };

  // Figures of earlier answers: the ones that carry an id keep it, the others are numbered in the order they were shown.
  const earlier: { kind: string; v: any; call: FigureCall }[] = [];
  for (const m of messages) if (m.role === "assistant") for (const [, , kind, body] of m.content.matchAll(FENCE)) { const v = parse(body), call = v && callOf(kind, v); if (v && call) earlier.push({ kind, v, call }); }
  const words = (v: unknown) => (typeof v === "string" ? v : "");
  const adopt = ({ kind, v, call }: (typeof earlier)[number], id?: string) => register(call, { ...(id ? { id } : {}), title: words(v.title), caption: words(v.caption) || undefined, visual: kind === "visual", good: call });
  for (const f of earlier) if (typeof f.v.id === "string" && /^fig-\d{1,5}$/.test(f.v.id)) adopt(f, f.v.id);
  for (const f of earlier) if (!(typeof f.v.id === "string" && /^fig-\d{1,5}$/.test(f.v.id))) adopt(f);
  const known = new Set(entries.keys());

  async function picture(e: Entry): Promise<{ attachPictures?: P[]; picture?: string }> {
    if (!raster || !save || !e.svg) return {};
    const key = seenKey(e.svg);
    if (seen.has(key)) return { picture: "unchanged since the picture already attached" };
    let window: Raster | undefined;
    try {
      const work = (async () => { window = await raster(); return window.svg(ruled(e.svg!, e.id, e.placement), { maxWidth: PICTURE_PIXELS, maxHeight: PICTURE_PIXELS, background: "#ffffff", pixelRatio: 1 }); })();
      const { png } = await within(work, PICTURE_WAIT);
      if (png.byteLength > PICTURE_BYTES) return {};
      const attachPictures = await save([{ name: `${e.id}.png`, data: Buffer.from(png).toString("base64") }]);
      seen.add(key);
      return { attachPictures };
    } catch {
      // The picture is a check, not the figure: the map and the warnings still go.
      return { picture: "not available this time: judge by the map" };
    } finally { try { window?.close(); } catch { /* already closed */ } }
  }
  /** What the AI gets for a drawing: its id, the map, what is wrong, and the picture. */
  async function report(e: Entry, { detail = false, only }: { detail?: boolean; only?: string[] } = {}) {
    const p = e.placement, warnings = p?.warnings || [], faulty = warnings.some((w) => holds(w, e)), pic = await picture(e);
    const tired = faulty && e.tries >= FIGURE_ATTEMPTS;
    const show = `{"figure":"${e.id}","title":…,"caption":…}`;
    const note = told ? `Show it with ${show}.` : `Look at the picture and the map (ruled in the same units). Change parts by id with {"action":"figure","id":"${e.id}","edits":[{"op":"move","id":PART,"dx":1},{"op":"label","id":PART,"label":{"position":"below"}}]}; never send the model again. In the answer show it as a \`\`\`kinetra block holding only ${show}; in a file, as "figure":"${e.id}".`;
    told = true;
    // A circuit is compared with the picture it copies, part by part: the pictures go once, side by side with the drawing.
    let compare: string | undefined;
    if (e.readback && !detail) {
      const from = sources?.() ?? [];
      if (from.length && pic.attachPictures) {
        const fresh = from.slice(shownSources).slice(-2);
        shownSources = from.length;
        pic.attachPictures = [...fresh, ...pic.attachPictures];
        e.compared = (e.compared ?? 0) + 1;
        compare = e.compared >= COMPARISONS ? "This circuit has been compared several times. Show it now; if anything still differs from the source, say exactly what in the answer, and never call it the same circuit."
          : `${fresh.length ? `The first ${fresh.length === 1 ? "picture is" : `${fresh.length} pictures are`} the source, the last is ${e.id}. ` : ""}If this copies a circuit from a picture, compare "asDrawn" with the source part by part before answering: every part and its kind, what each node joins, the order along each branch, polarities, arrow directions, values, labels, and the arrangement. Correct each difference with edits. If one remains, say what differs.`;
      } else if (known.size || messages.length > 1) compare = "If this copies a picture that is no longer in view, look at that picture again (look, crop, or open the file) and compare part by part before answering; if anything differs, correct it or say what differs.";
    }
    return {
      rendered: true, figure: e.id, ...(p ? { map: mapText(p, { full: detail, only }) } : {}),
      ...(warnings.length ? { warnings: [...warnings.slice(0, WARNINGS).map(warningText), ...(warnings.length > WARNINGS ? [`${warnings.length - WARNINGS} more`] : [])] } : {}),
      ...pic,
      ...(e.readback ? { asDrawn: e.readback.slice(0, 6000) } : {}), ...(compare ? { compare } : {}),
      ...(e.imperfect?.length ? { imperfect: e.imperfect } : {}),
      note: e.imperfect?.length ? `The layout still failed after ${e.tries} attempts, so this is the best that could be drawn: ${e.imperfect.join("; ")}. Show it with ${show} and say in one plain sentence what is imperfect, or try a simpler layout.` : tired ? `This figure still has faults after ${e.tries} drawings. Stop correcting it: simplify it (fewer parts, shorter labels) or show it as it is.` : faulty ? `Fix the warnings with edits before showing it. ${note}` : warnings.length ? `The warnings are advice on tidiness: take the ones that help, in one request. ${note}` : note,
    };
  }
  const keep = (e: Entry, r: PlacedFigure) => {
    Object.assign(e, { module: r.figure.module, fn: r.figure.fn, args: r.figure.args });
    if (r.svg) Object.assign(e, { good: r.figure, svg: r.svg, placement: r.placement, readback: r.readback, imperfect: r.imperfect });
    if (r.failed || r.placement?.warnings.some((w) => holds(w, e))) e.tries++;
  };
  /** After the bounded attempts, the best drawing there is, when only the layout is at fault (desktop/figure-draw.ts bestAttempt). */
  const settle = async (e: Entry, r: PlacedFigure): Promise<PlacedFigure> => {
    if (!r.failed || e.tries < FIGURE_ATTEMPTS || e.fn !== "compose") return r;
    const best = await draw({ module: e.module, fn: e.fn, args: e.args, place: true, best: true }).catch(() => r);
    if (!best.svg) return r;
    Object.assign(e, { good: best.figure, svg: best.svg, placement: best.placement, imperfect: best.imperfect });
    return best;
  };
  /** A drawing that failed keeps its model, so it is mended by edits too. */
  const failed = (e: Entry, r: PlacedFigure) => ({ error: r.failed, figure: e.id, ...(r.placement ? { map: mapText(r.placement) } : {}), note: e.tries >= FIGURE_ATTEMPTS ? `It failed ${e.tries} times: draw a simpler figure from basic shapes instead (clem compose with rect, circle, polygon, polyline, arrow and text).` : `Its model is kept as ${e.id}: correct only what is named, with {"action":"figure","id":"${e.id}","edits":[{"op":"move"|"set"|"add"|"remove"|"label"|"canvas"|"vars",…}]}.${e.good ? " Until then the answer shows the last version that drew." : ""}` });

  async function run(tool: any): Promise<unknown> {
    if (tool.action === "call") {
      let r = await draw({ module: tool.module, fn: tool.fn, args: tool.args, place: true });
      if (!r.svg && !r.failed) return r.value;
      const spec = specOf(r.figure), same = [...entries.values()].find((e) => specOf(e) === spec), e = same ?? register(r.figure, { title: words((r.figure.args[0] as any)?.title) });
      keep(e, r);
      r = await settle(e, r);
      return r.failed ? failed(e, r) : report(e);
    }
    if (tool.id === undefined && tool.figure === undefined) return { figures: [...entries.values()].map((e) => ({ id: e.id, title: e.title || undefined, drawn: `${e.module} ${e.fn}` })) };
    const id = String(tool.id ?? tool.figure), e = entries.get(id);
    if (!e) return { error: `There is no figure "${id}" in this conversation${entries.size ? ` (figures: ${[...entries.keys()].join(", ")})` : ""}.` };
    if (typeof tool.title === "string") e.title = tool.title;
    if (tool.show === "model") return { figure: id, module: e.module, fn: e.fn, args: e.args };
    if (tool.edits === undefined && e.svg) return report(e, { detail: true, only: Array.isArray(tool.parts) ? tool.parts.map(String) : undefined });
    let r = await draw({ module: e.module, fn: e.fn, args: e.args, place: true, ...(tool.edits === undefined ? {} : { edits: tool.edits }) });
    if (!r.svg && !r.failed) return { error: `${e.module} ${e.fn} returned data, not a drawing.` };
    keep(e, r);
    r = await settle(e, r);
    return r.failed ? failed(e, r) : report(e, { detail: tool.edits === undefined, only: Array.isArray(tool.parts) ? tool.parts.map(String) : undefined });
  }

  /** One block of an answer with its figure in full, so the chat, its history and every export hold the drawing itself. */
  const written = (indent: string, kind: string, body: string, whole: string) => {
    const v = parse(body), id = typeof v?.figure === "string" ? v.figure : undefined, e = id ? entries.get(id) : undefined;
    if (!v || !e) return whole;
    const f = e.good ?? e, title = words(v.title) || e.title, caption = words(v.caption) || e.caption;
    if (e.visual || (kind === "visual" && f.fn === "visual")) return `${indent}\`\`\`visual\n${JSON.stringify({ ...(f.args[0] as object), ...(title ? { title } : {}), ...(caption ? { caption } : {}) })}\n${indent}\`\`\``;
    return `${indent}\`\`\`kinetra\n${JSON.stringify({ id: e.id, ...(title ? { title } : {}), ...(caption ? { caption } : {}), module: f.module, fn: f.fn, args: f.args })}\n${indent}\`\`\``;
  };
  const expand = (text: string) => text.replace(FENCE, (whole, indent, kind, body) => written(indent, kind, body, whole));

  /**
   * An answer as it streams, with references filled in on the way: only a figure block that may still be a reference is
   * held back, and only until it closes; one that carries its own model streams as it is written.
   */
  function stream(put: (text: string) => void) {
    let held = "", raw = false, lineStart = true;
    const send = (text: string) => { if (!text) return; lineStart = text.endsWith("\n"); put(text); };
    const step = (end: boolean): boolean => {
      if (raw) {
        const close = /\n[ \t]*```(?=\s|$)/.exec(held);
        if (!close) { const cut = end ? held.length : Math.max(0, held.lastIndexOf("\n")); send(held.slice(0, cut)); held = held.slice(cut); return false; }
        const at = close.index + close[0].length; send(held.slice(0, at)); held = held.slice(at); raw = false; return true;
      }
      const open = /(^|\n)([ \t]*)```(kinetra|visual)[^\n`]*\n/g;
      let m = open.exec(held);
      if (m && m[1] === "" && !lineStart) m = open.exec(held);
      if (!m) {
        // The last line may still become the start of a figure block.
        const nl = held.lastIndexOf("\n"), tail = held.slice(nl + 1), maybe = (nl >= 0 || lineStart) && /^[ \t]*(?:`{1,2}|```(?:[kv][a-z]*[^\n`]*)?)?$/.test(tail) && (tail.trim() === "" || ["```kinetra", "```visual"].some((f) => f.startsWith(tail.trim()) || tail.trim().startsWith(f)));
        const cut = end || !maybe ? held.length : nl + 1;
        send(held.slice(0, cut)); held = held.slice(cut); return false;
      }
      const from = m.index + m[1].length, start = m.index + m[0].length, close = /\n[ \t]*```(?=\s|$)/.exec(held.slice(start - 1));
      send(held.slice(0, from)); held = held.slice(from);
      if (close) { const at = start - 1 + close.index + close[0].length - from; send(expand(held.slice(0, at))); held = held.slice(at); return true; }
      const body = held.slice(start - from);
      if (end || body.length > 1200 || /"(?:module|args|kind|items|elements|nodes)"\s*:/.test(body)) { raw = true; return true; }
      return false;
    };
    return {
      push(text: string) { held += text; while (step(false)); },
      flush() { while (step(true) && held); },
      reset() { held = ""; raw = false; lineStart = true; },
    };
  }

  /**
   * The answer's figures checked before the person sees them, whichever renderer draws them: one that does not draw, or
   * whose text overlaps, is crossed or is cut off, goes back once with what is wrong, where, and the edit that fixes it.
   * One the AI placed by hand and wrote straight into the answer goes back once too, with its picture and map: a part in
   * the wrong place breaks no rule, so only the AI, looking, can see it. The same figure sent again is shown as it is, so
   * an answer neither hangs nor loses its figure. `keep`: the answer with its figures as they then stand, shown when the
   * AI replies KEEP, so a figure that is right, or was put right by an edit, costs no second writing of the answer.
   * `rewrite`: the answer must be written again anyway, for something else in it.
   */
  async function review(text: string, rewrite = false): Promise<{ problem: string; attachPictures: P[]; keep?: string } | undefined> {
    const answer = expand(text), problems: { at: number; text: string }[] = [], looks: { at: number; e: Entry }[] = [], held = new Map<number, string>();
    let n = 0, wrong = false;
    const fault = (at: number, text: string) => { wrong = true; problems.push({ at, text }); };
    const blocks = [...answer.matchAll(FENCE)].slice(0, 16).flatMap(([, , kind, body]) => { n++; const v: any = parse(body); if (!v) return []; const at = n; if (typeof v.figure === "string") { fault(at, `Figure ${at} names "${v.figure}", which is not a figure of this conversation${entries.size ? ` (${[...entries.keys()].join(", ")})` : ""}.`); return []; } const call = callOf(kind, v); return call ? [{ at, v, kind, call }] : []; });
    await Promise.all(blocks.map(async ({ at, v, kind, call }) => {
      const spec = specOf(call);
      if (accepted.has(spec)) return;
      let e = (typeof v.id === "string" ? entries.get(v.id) : undefined) ?? [...entries.values()].find((x) => specOf(x) === spec);
      const same = !!e && specOf(e.good ?? e) === spec;
      if (same && e!.tries >= FIGURE_ATTEMPTS) return;
      let r: PlacedFigure;
      if (same && e!.svg) r = { figure: e!.good!, svg: e!.svg, placement: e!.placement, readback: e!.readback };
      else try { r = await draw({ ...call, place: true }); } catch (error) { r = { figure: call, failed: String((error as Error)?.message || error) }; }
      if (!r.svg && !r.failed) r.failed = "it returned data, not a drawing.";
      const faults = r.failed ? [] : (r.placement?.warnings || []).filter((w) => holds(w, call));
      // Seen: drawn by a call of this answer, or shown by an earlier one. A circuit is also compared with the picture it may copy.
      const compare = !r.failed && isCircuit(call) && !!sources?.().length && !e?.compared, unseen = !r.failed && (compare || (placedByHand(call) && !(same && (e!.svg || known.has(e!.id)))));
      if (!r.failed && !faults.length && !unseen) return;
      accepted.add(spec);
      if (e) Object.assign(e, call); else e = register(call, { title: words(v.title), caption: words(v.caption) || undefined, visual: kind === "visual" });
      if (r.svg) Object.assign(e, { good: r.figure, svg: r.svg, placement: r.placement, readback: r.readback });
      held.set(at, JSON.stringify({ figure: e.id, ...(words(v.title) ? { title: v.title } : {}), ...(words(v.caption) ? { caption: v.caption } : {}) }));
      const name = `Figure ${at} (${e.id}, ${call.module} ${call.fn})`;
      if (unseen) looks.push({ at, e });
      if (compare) { e.compared = 1; problems.push({ at, text: `${name} is a circuit you have not compared with the picture it may copy. As drawn: ${(r.readback || "").slice(0, 3000)} Compare it part by part with the source: every part and its kind, what each node joins, polarities, arrows, values and labels.` }); }
      else if (unseen) problems.push({ at, text: `${name} was never drawn for you to see. ${r.placement ? `Its map: ${mapText(r.placement)}` : ""}` });
      if (r.failed || faults.length) fault(at, `${name}: ${r.failed ? `did not draw: ${r.failed.slice(0, 1500)}` : faults.slice(0, 6).map(warningText).join(" ")}`);
    }));
    if (!problems.length) return undefined;
    problems.sort((a, b) => a.at - b.at);
    looks.sort((a, b) => a.at - b.at);
    const pictured = (await Promise.all(looks.slice(0, LOOKS).map(async ({ e }) => ({ e, pictures: (await picture(e)).attachPictures ?? [] })))).filter((x) => x.pictures.length);
    const from = pictured.some(({ e }) => e.compared) ? (sources?.() ?? []).slice(shownSources).slice(-2) : [];
    if (from.length) shownSources = sources!().length;
    const attached = pictured.length ? ` Attached${from.length ? `: ${from.length === 1 ? "the source" : `${from.length} source pictures`}, then` : ":"} ${pictured.map(({ e }) => e.id).join(", ")}, ruled in the map's units.` : "";
    n = 0;
    return {
      problem: `${wrong ? "Your answer's figures need correcting before the person sees them." : "Look at your answer's figures before the person sees them: is every part where you meant it, joined to the right things and pointing the right way?"}${attached} ${problems.map((p) => p.text).join(" ")} Correct ${wrong ? "each one" : "what is wrong"} in place, changing only what is named: {"action":"figure","id":"fig-…","edits":[{"op":"move"|"set"|"add"|"remove"|"label",…}]} returns its new picture and map. ${rewrite ? "Then write your whole answer again, with each figure" : `${wrong ? "Then" : "Then, or at once if nothing is wrong,"} reply with only the word KEEP: the person gets your answer as you wrote it, with the figures as they then stand. Only if its words must change, write your whole answer again, with each figure`} as a \`\`\`kinetra block holding only {"figure":"fig-…","title":…,"caption":…}.`,
      attachPictures: [...from, ...pictured.flatMap((x) => x.pictures)],
      keep: rewrite ? undefined : answer.replace(FENCE, (whole, indent) => { const ref = held.get(++n); return ref ? `${indent}\`\`\`kinetra\n${ref}\n${indent}\`\`\`` : whole; }),
    };
  }

  /** A file's sections or slides may name a figure of the conversation: it is filled in, so the file holds its own copy. */
  function resolve<T>(spec: T): T {
    const visit = (v: any): any => {
      if (Array.isArray(v)) return v.map(visit);
      if (!v || typeof v !== "object") return v;
      const out = Object.fromEntries(Object.entries(v).map(([k, x]) => {
        const id = k === "figure" ? (typeof x === "string" ? x : x && typeof x === "object" && typeof (x as any).figure === "string" && !(x as any).module ? (x as any).figure : undefined) : undefined;
        if (id === undefined) return [k, k === "args" ? x : visit(x)];
        const e = entries.get(id), f = e?.good ?? e;
        if (!f) throw Error(`There is no figure "${id}" in this conversation${entries.size ? ` (figures: ${[...entries.keys()].join(", ")})` : ""}.`);
        const { figure: _id, ...more } = typeof x === "object" ? (x as any) : {};
        return [k, { module: f.module, fn: f.fn, args: f.args, ...more }];
      }));
      return out;
    };
    return visit(spec);
  }
  /** The figures earlier answers showed, and how to change one: it goes with a message only when there are any. */
  function note() {
    if (!known.size) return "";
    const list = [...known].slice(-12).map((id) => { const e = entries.get(id)!; return `${id} ${e.title ? `“${e.title.slice(0, 60)}”` : `(${e.fn})`}`; });
    return `\n\nFIGURES IN THIS CONVERSATION: ${list.join("; ")}. To change one, edit it by part with the Kinetra request {"action":"figure","id":"fig-…","edits":[{"op":"move","id":PART,"dx":1,"dy":0},{"op":"label","id":PART,"label":"new text"},{"op":"set","id":PART,"props":{…}},{"op":"add","element":{…}},{"op":"remove","id":PART}]} and show it with a \`\`\`kinetra block holding only {"figure":"fig-…"}. {"action":"figure","id":"fig-…"} returns its map (part ids and positions) and picture.`;
  }
  // Read as kinetraTool reads it: "Call", or a call without its "action", is the call it means.
  const actionOf = (tool: any) => (typeof tool?.action === "string" ? tool.action.trim().toLowerCase() : tool?.action === undefined && typeof tool?.fn === "string" ? "call" : "");
  return { handles: (tool: any) => ["call", "figure"].includes(actionOf(tool)), run: (tool: any) => run({ ...tool, action: actionOf(tool) }), expand, stream, review, resolve, note, get: (id: string) => entries.get(id) };
}
export type ChatFigures = ReturnType<typeof chatFigures>;
