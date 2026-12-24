import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import type { Skill } from "./types";
import { whenLine } from "./skill-when.ts";

// A skill as a file other apps read too: a zip holding <slug>/SKILL.md, the open Agent Skills layout (Claude, Codex).
// The steps are its numbered list; what only Clem uses (its title, category and icon) sits under `metadata`.

export type SkillDraft = Pick<Skill, "name" | "description" | "steps"> & { when?: string; category?: string; icon?: string };

// The limits of the account's sync and of edit.skill (core/sync.ts, core/workspace-edit.ts).
const MAX_STEPS = 30, MAX_STEP = 12_000, MAX_NAME = 100, MAX_DESCRIPTION = 500;
const MAX_ZIP = 20_000_000, MAX_MD = 500_000, MAX_SKILLS = 20;

export const skillSlug = (name: string) =>
  name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 64).replace(/^-+|-+$/g, "") || "skill";

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

export function skillMarkdown(skill: SkillDraft) {
  const meta = Object.entries({ title: skill.name, when: skill.when, category: skill.category, icon: skill.icon })
    .filter(([, v]) => v).map(([k, v]) => `  ${k}: ${JSON.stringify(oneLine(v!))}`);
  // Other apps decide by the description alone, so when to use it ends it.
  const about = oneLine(skill.description) + (skill.when ? " " + skill.when : "");
  const steps = skill.steps.map((step, i) => {
    const mark = `${i + 1}. `;
    return mark + step.trim().split("\n").map((line, n) => (n && line.trim() ? " ".repeat(mark.length) + line : line)).join("\n");
  });
  return `---\nname: ${skillSlug(skill.name)}\ndescription: ${JSON.stringify(about.trim())}\nmetadata:\n${meta.join("\n")}\n---\n\n# ${oneLine(skill.name)}\n\n${steps.join("\n\n")}\n`;
}

export const skillZip = (skill: SkillDraft) =>
  new Uint8Array(zipSync({ [`${skillSlug(skill.name)}/SKILL.md`]: strToU8(skillMarkdown(skill)) }));

/** The part of YAML a SKILL.md header uses: `key: value`, quoted text, folded blocks, and one level under `metadata`. */
function header(text: string) {
  const out: Record<string, string> = {}, lines = text.split("\n");
  const plain = (v: string) => {
    if (/^".*"$/.test(v)) { try { return String(JSON.parse(v)); } catch { return v.slice(1, -1); } }
    return /^'.*'$/.test(v) ? v.slice(1, -1).replace(/''/g, "'") : v;
  };
  let parent = "";
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)([\w-]+):\s*(.*)$/.exec(lines[i]);
    if (!m) continue;
    if (!m[1]) parent = "";
    const key = (parent && parent + ".") + m[2], value = m[3].trim(), more: string[] = [];
    if (!value && !m[1]) { parent = m[2]; continue; }
    // A block (`>` or `|`), or a plain value carried on over deeper lines.
    while (i + 1 < lines.length && (!lines[i + 1].trim() || /^\s*/.exec(lines[i + 1])![0].length > m[1].length)) more.push(lines[++i].trim());
    out[key] = plain([/^[>|][+-]?$/.test(value) ? "" : value, ...more].filter(Boolean).join(" "));
  }
  return out;
}

/** A numbered list with nothing around it, which is how Clem writes a skill; undefined for anything else. */
function numbered(body: string) {
  const steps: string[] = [];
  let pad = 0;
  for (const line of body.split("\n")) {
    const m = /^(\d+)[.)]\s+/.exec(line);
    if (m) { pad = m[0].length; steps.push(line.slice(pad)); }
    else if (!line.trim()) { if (steps.length) steps[steps.length - 1] += "\n"; }
    else if (steps.length && /^\s{2}/.test(line)) steps[steps.length - 1] += "\n" + line.slice(Math.min(pad, /^\s*/.exec(line)![0].length));
    else return undefined;
  }
  return steps.length > 1 ? steps : undefined;
}

/** Instructions written as a document: one step per section. Headings inside code fences don't count. */
function sections(body: string) {
  const parts: string[] = [""];
  let fenced = false;
  for (const line of body.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    if (!fenced && /^##? /.test(line)) parts.push("");
    parts[parts.length - 1] += line + "\n";
  }
  const found = parts.map((p) => p.trim()).filter(Boolean);
  return found.length > 1 ? found : body.split(/\n\s*\n/);
}

/** Fits any number of parts into a skill's limits without dropping a word: long ones are cut, short neighbours joined. */
function fit(parts: string[]) {
  const steps = parts.map((p) => p.trim()).filter(Boolean).flatMap((p) => {
    const cut: string[] = [];
    while (p.length > MAX_STEP) {
      const at = p.lastIndexOf("\n", MAX_STEP), end = at > MAX_STEP / 2 ? at : MAX_STEP;
      cut.push(p.slice(0, end).trim()); p = p.slice(end).trim();
    }
    return [...cut, p].filter(Boolean);
  });
  while (steps.length > MAX_STEPS) {
    let best = 0;
    for (let i = 1; i < steps.length - 1; i++) if (steps[i].length + steps[i + 1].length < steps[best].length + steps[best + 1].length) best = i;
    steps.splice(best, 2, steps[best] + "\n\n" + steps[best + 1]);
    if (steps[best].length > MAX_STEP) throw Error("This skill is too long for Clem.");
  }
  if (steps.length < 2) throw Error("A skill needs a name and at least two steps.");
  return steps;
}

function draft(name: string, description: string, parts: string[], more: Pick<SkillDraft, "when" | "category" | "icon"> = {}): SkillDraft {
  name = oneLine(name).slice(0, MAX_NAME);
  if (!name) throw Error("A skill needs a name and at least two steps.");
  return { name, description: oneLine(description).slice(0, MAX_DESCRIPTION), steps: fit(parts), ...(whenLine(more.when) ? { when: whenLine(more.when) } : {}), category: more.category?.slice(0, 100) || undefined, icon: more.icon };
}

export function readSkillMarkdown(text: string): SkillDraft {
  const m = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)([\s\S]*)$/.exec(text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"));
  if (!m) throw Error("This SKILL.md has no name and description at the top.");
  const head = header(m[1]), body = m[2].trim().replace(/^# .*(\n|$)/, "").trim();
  const slug = (head.name || "").replace(/[-_]+/g, " ").trim();
  const when = head["metadata.when"], about = " " + (head.description || "");
  return draft(head["metadata.title"] || slug.charAt(0).toUpperCase() + slug.slice(1), when && about.endsWith(" " + when) ? about.slice(0, -when.length) : about,
    numbered(body) || sections(body), { when, category: head["metadata.category"], icon: head["metadata.icon"] });
}

function readSkillJson(text: string): SkillDraft {
  let s: Partial<SkillDraft>;
  try { s = JSON.parse(text); } catch { throw Error("This file could not be read as a skill."); }
  if (typeof s?.name !== "string" || typeof s.description !== "string" || !Array.isArray(s.steps) || s.steps.some((x) => typeof x !== "string"))
    throw Error("Use a name, description, and at least two text steps.");
  return draft(s.name, s.description, s.steps, { when: s.when });
}

/** Reads the skills in a file from anywhere: a zip (one skill or several), a SKILL.md, or Clem's older JSON.
 *  `left` counts the zip's other files, such as scripts, which Clem has no use for. The file is untrusted, so its size is bounded. */
export function readSkillFile(fileName: string, bytes: Uint8Array): { skills: SkillDraft[]; left: number } {
  if (bytes.length > MAX_ZIP) throw Error("Keep skill files under 20 MB.");
  if (!(bytes[0] === 0x50 && bytes[1] === 0x4b)) {
    if (/\.(zip|skill)$/i.test(fileName)) throw Error("This zip is damaged.");
    if (bytes.length > MAX_MD) throw Error("This skill is too long for Clem.");
    const text = strFromU8(bytes);
    return { skills: [/\.json$/i.test(fileName) ? readSkillJson(text) : readSkillMarkdown(text)], left: 0 };
  }
  let left = 0, found = 0, big = false, entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes, { filter: (f) => {
      if (f.name.endsWith("/") || /(^|\/)(__MACOSX\/|\.)/.test(f.name)) return false;
      if (!/(^|\/)SKILL\.md$/i.test(f.name)) { left++; return false; }
      if (f.originalSize > MAX_MD) big = true;
      return !big && ++found <= MAX_SKILLS;
    } });
  } catch { throw Error("This zip is damaged."); }
  if (big) throw Error("This skill is too long for Clem.");
  if (!found) throw Error("There is no SKILL.md in this zip.");
  if (found > MAX_SKILLS) throw Error(`Import up to ${MAX_SKILLS} skills at a time.`);
  return { skills: Object.values(entries).map((b) => readSkillMarkdown(strFromU8(b))), left };
}
