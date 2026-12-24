import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeSync, syncSchemas } from "../core/sync.ts";
import { ownSkillsText, packWhen, parseWhen, unpackWhen } from "../core/skill-when.ts";
import { applyEssentials, essentials } from "../src/essential-state.ts";

const skill = (o: object = {}) => ({ id: "a", name: "Lecture Explainer", description: "Explains lectures", category: "Workflow", icon: "gift", steps: ["one", "two"], builtin: false as const, ...o });

test("a request says when to use each skill, or its description until it has one", () => {
  assert.equal(ownSkillsText([]), "");
  assert.match(ownSkillsText([skill({ when: "explain a lecture" })]), /Lecture Explainer\nWhen to use: explain a lecture\n1\. one\n2\. two/);
  assert.match(ownSkillsText([skill()]), /When to use: Explains lectures/);
});

test("a line syncs through accounts and Clems that don't know the field", () => {
  for (const s of [skill({ when: "explain a lecture" }), skill({ description: "", when: "x" }), skill()]) {
    const state = { skills: [s], spaces: [], memory: "" } as any, sent = essentials(state).skills;
    assert.ok(syncSchemas.skills.safeParse(sent).success);
    assert.deepEqual(applyEssentials(state, { skills: sent as any, notes: [] }).skills, [s]);
  }
  assert.deepEqual(essentials({ skills: [skill()], spaces: [], memory: "" } as any).skills, [skill()], "a skill without one is sent exactly as before");
});

test("lines written on two PCs never make two of a skill, and an edit elsewhere is kept", () => {
  const p = (o: object) => packWhen(skill(o)) as any, base = p({});
  const one = (l: any, r: any) => { const m = mergeSync([base], [l], [r]) as any[]; assert.equal(m.length, 1); return unpackWhen(m[0]) as any; };
  assert.equal(one(p({ when: "mine" }), p({ when: "theirs" })).when, "theirs");
  const l = one(p({ when: "mine" }), p({ steps: ["new", "steps"] }));
  assert.deepEqual([l.when, l.steps], ["mine", ["new", "steps"]]);
  const r = one(p({ steps: ["new", "steps"] }), p({ when: "theirs" }));
  assert.deepEqual([r.when, r.steps], ["theirs", ["new", "steps"]]);
  assert.equal(mergeSync([base], [p({ steps: ["x", "y"] })], [p({ steps: ["p", "q"] })]).length, 2, "two real edits are both kept");
  assert.equal(mergeSync([{ id: "n", text: "a" }], [{ id: "n", text: "b" }], [{ id: "n", text: "c" }]).length, 2, "notes as before");
});

test("lines are taken only when there is one per skill", () => {
  assert.deepEqual(parseWhen('Here:\n```json\n["explain a lecture"," mark\\nan essay "]\n```', 2), ["explain a lecture", "mark an essay"]);
  assert.deepEqual(parseWhen('["one"]', 2), []);
  assert.deepEqual(parseWhen("sorry", 1), []);
});
