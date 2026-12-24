import { test } from "node:test";
import assert from "node:assert/strict";
import { strToU8, unzipSync, zipSync, strFromU8 } from "fflate";
import { readSkillFile, readSkillMarkdown, skillMarkdown, skillSlug, skillZip } from "../core/skill-file.ts";

const skill = { name: "Grade: my \"essays\"", description: "When I send an essay: mark it", when: "Use when: an essay is sent", category: "Writing", icon: "long",
  steps: ["Read it\n\n- against the rubric\n  1. nested\n2. looks like a step", ...Array.from({ length: 9 }, (_, i) => `Step ${i + 2}`), "Tenth plus\n```js\n## not a heading\n```"] };

test("a skill downloads as <slug>/SKILL.md and comes back the same", () => {
  const zip = skillZip(skill);
  assert.deepEqual(Object.keys(unzipSync(zip)), ["grade-my-essays/SKILL.md"]);
  assert.match(strFromU8(Object.values(unzipSync(zip))[0]), /^---\nname: grade-my-essays\ndescription: "When I send an essay: mark it Use when: an essay is sent"/);
  assert.deepEqual(readSkillFile("x.zip", zip), { skills: [skill], left: 0 });
  assert.equal(skillSlug("شرح"), "skill");
});

test("a SKILL.md written elsewhere becomes one step per section, nothing dropped", () => {
  const s = readSkillMarkdown("\uFEFF---\r\nname: study-pdf\r\ndescription: >\r\n  Turn notes\r\n  into a PDF\r\nlicense: MIT\r\n---\r\n# Study PDF\r\nIntro.\r\n## One\r\n```\r\n## in code\r\n```\r\n## Two\r\ntext");
  assert.equal(s.name, "Study pdf"); assert.equal(s.description, "Turn notes into a PDF");
  assert.deepEqual(s.steps, ["Intro.", "## One\n```\n## in code\n```", "## Two\ntext"]);
  const many = readSkillMarkdown("---\nname: a\ndescription: b\n---\n" + Array.from({ length: 50 }, (_, i) => `## H${i}\nbody${i}`).join("\n"));
  assert.equal(many.steps.length, 30);
  for (let i = 0; i < 50; i++) assert.ok(many.steps.join("\n").includes(`body${i}`));
  assert.ok(readSkillMarkdown("---\nname: a\ndescription: b\n---\n" + "word ".repeat(6000)).steps.every((x) => x.length <= 12_000));
});

test("a zip may hold several skills and other files; bad files say why", () => {
  const md = (n: string) => strToU8(skillMarkdown({ ...skill, name: n }));
  const r = readSkillFile("p.zip", zipSync({ "p/skills/a/SKILL.md": md("A"), "p/skills/b/SKILL.md": md("B"), "p/run.py": strToU8("x"), "__MACOSX/p/._SKILL.md": strToU8("x") }));
  assert.deepEqual([r.skills.map((s) => s.name), r.left], [["A", "B"], 1]);
  assert.throws(() => readSkillFile("a.zip", zipSync({ "a.txt": strToU8("x") })), /no SKILL\.md/);
  assert.throws(() => readSkillFile("a.zip", strToU8("nope")), /damaged/);
  assert.throws(() => readSkillFile("a.zip", skillZip(skill).slice(0, 60)), /damaged/);
  assert.throws(() => readSkillFile("a.zip", zipSync({ "SKILL.md": new Uint8Array(600_000) })), /too long/);
  assert.throws(() => readSkillFile("a.md", strToU8("no header")), /name and description/);
  assert.throws(() => readSkillFile("a.json", strToU8('{"name":"a","description":"","steps":["one"]}')), /at least two/);
  assert.equal(readSkillFile("a.json", strToU8('{"name":"a","description":"","steps":["one","two"]}')).skills[0].steps.length, 2);
});
