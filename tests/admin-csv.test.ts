// The people export of the admin site (src/admin/Users.tsx): names are typed by people, so none may run as a formula
// when staff open the file in a spreadsheet.
import test from "node:test";
import assert from "node:assert/strict";
import { privateParts } from "./private-parts.ts";

const { toCsv } = await privateParts<{ toCsv: (rows: object[]) => string }>("src/admin/Users.tsx", ["toCsv"]);
const person = (o: object) => ({ id: "u1", email: "sam@example.test", products: "clem", username: "sam", display_name: "Sam", setup_step: 4, suspended: false, created_at: "2026-01-01", cases: 0, ...o });
/** The cells of the second line: the export quotes every one. */
const cells = (csv: string) => [...csv.slice(csv.indexOf("\n") + 1).matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1].replace(/""/g, '"'));

test("BUG-003: no cell of the people export starts as a spreadsheet formula", () => {
  for (const start of ["=", "+", "-", "@", "\t", "\r"]) {
    const typed = `${start}HYPERLINK("http://x.test","hi")`, row = cells(toCsv([person({ display_name: typed, username: typed })]));
    assert.equal(row[4], "'" + typed, `a name starting with ${JSON.stringify(start)} is text, and still readable whole`);
    assert.equal(row[3], "'" + typed);
    for (const c of row) assert.doesNotMatch(c, /^[=+\-@\t\r]/);
  }
});

test("BUG-003: ordinary values are exported as they are, one line per person", () => {
  const csv = toCsv([person({ display_name: 'Ana "Nia" M., PhD' }), person({ id: "u2", username: null })]), lines = csv.split("\n");
  assert.equal(lines.length, 3);
  assert.equal(lines[0], "id,email,products,username,display_name,setup_step,suspended,created_at,last_sign_in_at,first_seen_at,last_seen_at,cases");
  assert.equal(cells(csv)[4], 'Ana "Nia" M., PhD');
  assert.match(lines[2], /^"u2","sam@example\.test","clem","",/);
});
