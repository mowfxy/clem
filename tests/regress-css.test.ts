// A comment left open swallows every rule up to the next comment's end, without an error anywhere.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** What is unbalanced in a stylesheet: comments, strings and brackets, read the way a browser reads them. */
function problems(css: string) {
  const found: string[] = [], open: { mark: string; line: number }[] = [];
  const pair: Record<string, string> = { "}": "{", ")": "(", "]": "[" };
  let line = 1;
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === "\n") line++;
    else if (css.startsWith("/*", i)) {
      const end = css.indexOf("*/", i + 2), inside = css.slice(i + 2, end < 0 ? undefined : end);
      if (end < 0) { found.push(`line ${line}: a comment is never closed`); break; }
      if (inside.includes("/*")) found.push(`line ${line}: a comment runs into the next one`);
      line += inside.split("\n").length - 1;
      i = end + 1;
    } else if (css.startsWith("*/", i)) { found.push(`line ${line}: a comment ends that never began`); i++; }
    else if (c === "\\") i++;
    else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < css.length && css[j] !== c && css[j] !== "\n") j += css[j] === "\\" ? 2 : 1;
      if (css[j] !== c) found.push(`line ${line}: a string is never closed`);
      i = j;
    } else if (/^url\(\s*[^"'\s]/i.test(css.slice(i, i + 12))) i = css.indexOf(")", i);
    else if ("{([".includes(c)) open.push({ mark: c, line });
    else if (pair[c] && open.pop()?.mark !== pair[c]) { found.push(`line ${line}: "${c}" closes nothing`); break; }
  }
  return [...found, ...(found.length ? [] : open.map((o) => `line ${o.line}: "${o.mark}" is never closed`))];
}

test("the check sees a comment left open, and accepts ordinary stylesheets", () => {
  assert.deepEqual(problems("/* fine */ a[href='{']{b:url(data:x;{);c:\"/*\"}\n@media print{a{b:c}}"), []);
  assert.equal(problems("/* old rules\n.a{b:c}").length, 1);
  assert.equal(problems("/* old rules\n.a{b:c}\n/* next */ .d{e:f}").length, 1);
  assert.equal(problems(".a{b:c").length, 1);
  assert.equal(problems(".a{b:c}}").length, 1);
  assert.equal(problems(".a{b:c} */").length, 1);
});

test("no stylesheet has a comment or bracket left open", () => {
  const root = fileURLToPath(new URL("../src", import.meta.url));
  const files = (readdirSync(root, { recursive: true }) as string[]).filter((f) => f.endsWith(".css"));
  assert.ok(files.length > 30);
  assert.deepEqual(files.flatMap((f) => problems(readFileSync(join(root, f), "utf8")).map((p) => `${f}: ${p}`)), []);
});
