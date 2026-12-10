// The document fixes of the December 2026 audit (audit-2026-12-09/documents.md).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spreadText } from "../core/run-text.ts";
import { applyEdit } from "../core/diff.ts";
import { revisedSpec, revisedText, revisedElements, withRetry } from "../core/edit-patch.ts";
import { withHandEdits, handEditsProblem } from "../core/hand-edits.ts";
import { planEdits, type TextItem } from "../core/pdf-edit.ts";
import { Calculator, formulaProblem, parseFormula, type Grid } from "../core/xlsx-formulas.ts";
import { formatNumber } from "../core/numfmt.ts";
import { workbookProblems, excelWorkbook } from "../desktop/xlsx-workbook.ts";
import { htmlDirections, wordDirections } from "../core/rtl.ts";
import { searchFiles } from "../core/file-tools.ts";
import { safeFileName } from "../core/safe-name.ts";

test("a reworded paragraph keeps its other runs", () => {
  assert.deepEqual(spreadText(["The ", "cell", " makes ATP."], "The cell makes energy."), ["The ", "cell", " makes energy."]);
  assert.deepEqual(spreadText(["The ", "cell", " divides"], "The nucleus divides"), ["The ", "nucleus", " divides"]);
  assert.deepEqual(spreadText(["a", "b"], "ab!"), ["a", "b!"]);
  assert.deepEqual(spreadText(["one ", "two ", "three"], "three"), ["", "", "three"]);
  for (const [runs, next] of [[["", "x"], "y"], [["ab", "", "cd"], "azzd"], [["q"], ""], [["😀", "a"], "😁a"], [["", ""], "new"], [["aa", "aa"], "aaa"]] as [string[], string][]) assert.equal(spreadText(runs, next).join(""), next);
});

test("a loose find never lands inside a word", () => {
  assert.throws(() => applyEdit("max  = 10\n", { find: "x = 1", replace: "x = 5" }), /not in the file/);
  assert.equal(applyEdit("max  = 10\nx  = 1\n", { find: "x = 1", replace: "x = 5" }), "max  = 10\nx = 5\n");
  assert.equal(applyEdit("say “hi”  now/then", { find: 'say "hi" now/then', replace: "ok" }), "ok");
});

test("a reply cut off partway is asked for again, and an empty section never wipes one", async () => {
  const spec = { title: "T", sections: [{ heading: "A", text: "alpha" }, { heading: "B", text: "beta" }] };
  assert.throws(() => revisedSpec(spec, "@@@ SECTION 2\n"), /has no text/);
  assert.throws(() => revisedSpec(spec, "@@@ SECTION 2\nbeta te", { whole: true }), /cut off/);
  assert.equal(revisedSpec(spec, "@@@ SECTION 2\nbeta two\n@@@ END", { whole: true }).spec.sections[1].text, "beta two");
  assert.throws(() => revisedText("a b", "@@@ REPLACE\na\n@@@ WITH\n", { whole: true }), /cut off/);
  assert.throws(() => revisedElements("@@@ ELEMENT 1\nx", { whole: true }), /cut off/);
  const asked: string[] = [];
  const out = await withRetry(async (m) => { asked.push(m.at(-1)!.content); return "@@@ ELEMENT 1\nx"; }, [{ role: "user", content: "go" }], (raw, first) => revisedElements(raw, { whole: first }));
  assert.equal(out.edits[0].text, "x", "a model that leaves the line out twice is taken at its word");
  assert.equal(asked.length, 2);
});

test("an edit made in the panel reaches the source, or the next revision is told of it", () => {
  const source = JSON.stringify({ action: "docx", title: "Cells", sections: [{ heading: "Intro", text: "Cells are small.\n\nThey divide often." }] });
  const next = JSON.parse(withHandEdits(source, [{ from: "They divide often.", to: "They divide daily." }]));
  assert.equal(next.sections[0].text, "Cells are small.\n\nThey divide daily.");
  assert.equal(next.handEdits, undefined);
  const held = withHandEdits(source, [{ from: "Not there at all", to: "New" }]);
  assert.match(handEditsProblem(JSON.parse(held), {})!, /handEditsKept/);
  assert.equal(handEditsProblem(JSON.parse(held), { handEditsKept: true }), undefined);
  assert.deepEqual(JSON.parse(withHandEdits(held, [{ from: "New", to: "Newer" }])).handEdits, [{ from: "Not there at all", to: "Newer" }]);
  const sheet = withHandEdits(JSON.stringify({ sheets: [{ rows: [["Total", 4]] }] }), [{ where: "Sheet 1 · A2", from: "Total", to: "Sum" }]);
  assert.equal(JSON.parse(sheet).handEdits.length, 1, "a cell is never guessed from its text");
});

test("a PDF edit stays in its column", () => {
  const item = (str: string, x: number, width: number): TextItem => ({ str, x, y: 700, width, size: 10 });
  const [p] = planEdits([[item("left words", 50, 60), item("right column", 320, 80)]], [{ page: 1, find: "left words", replace: "left words that are longer" }]);
  assert.equal(p.text.trimEnd(), "left words that are longer");
  assert.ok(p.room! <= 270 && p.room! > 200);
  const [q] = planEdits([[item("The cat", 50, 40), item(" sat down", 90, 50)]], [{ page: 1, find: "cat", replace: "elephant" }]);
  assert.equal(q.text, "The elephant sat down", "the rest of the line moves along");
});

test("whole columns, huge ranges, long chains and loops calculate", () => {
  const cells = new Map<string, any>();
  for (let r = 1; r <= 5000; r++) cells.set(`${r},1`, r === 5000 ? { value: 1 } : { formula: `A${r + 1}+1` });
  cells.set("1,2", { formula: "SUM(A:A)" }); cells.set("2,2", { formula: "COUNT($A$1:XFD1048576)" }); cells.set("3,2", { formula: "COUNTBLANK(C1:C10)" }); cells.set("4,2", { formula: "SUM(5000:5000)" });
  cells.set("1,5", { formula: "E2" }); cells.set("2,5", { formula: "E1" });
  for (let r = 1; r <= 400; r++) cells.set(`${r},6`, { formula: `F${(r % 400) + 1}` });
  const grid: Grid = new Map([["S", cells]]), calc = new Calculator(grid);
  assert.equal(calc.value("S", 1, 1), 5000);
  assert.equal(calc.value("S", 1, 2), (5000 * 5001) / 2);
  assert.equal(calc.value("S", 4, 2), 1);
  assert.equal(calc.value("S", 3, 2), 10);
  assert.deepEqual(calc.value("S", 1, 5), { error: "#REF!" });
  assert.deepEqual(calc.value("S", 1, 6), { error: "#REF!" }, "a loop longer than one calculation follows");
  assert.equal((parseFormula("=Data!B:B") as any).sheet, "Data");
});

test("a formula Excel would delete goes back to the model; real ones pass", () => {
  for (const f of ["SUM(B2:B5", "B2×2", "B2*", 'IF(A1="x,1,2)', "{col}*2", "A1)"]) assert.ok(formulaProblem(f), f);
  for (const f of ["SUM(B2:B5)", "{1,2}*A1", "XLOOKUP(A1,Table1[Name],Table1[Grade])", "'It''s (x'!A1+1", 'IF(A1="(",1,2)', "50%", "A1#", "SUM(A:A)", "-B2"]) assert.equal(formulaProblem(f), undefined, f);
  const book = { name: "b", sheets: [{ name: "S", columns: [{ header: "A" }, { header: "B" }], rows: [[1, "=A{row}*2"], [2, "=SUM(A{first}:A{last}"]] }] } as any;
  assert.match(workbookProblems(book).join(), /row 2 .*not closed/);
  book.sheets[0].rows[1][1] = "=SUM(A{first}:A{last})";
  assert.ok(excelWorkbook(book).length > 100);
});

test("fractions and tested sections show as Excel writes them", () => {
  assert.equal(formatNumber(0.5, "# ?/?").trim(), "1/2");
  assert.equal(formatNumber(2.25, "# ?/?"), "2 1/4");
  assert.equal(formatNumber(3, "# ??/??"), "3");
  assert.equal(formatNumber(0.375, "# ?/8"), "3/8");
  assert.equal(formatNumber(150, '[>=100]"big";"small"'), "big");
  assert.equal(formatNumber(5, '[>=100]"big";"small"'), "small");
  assert.equal(formatNumber(5, '"$"0.00_);("$"0.00)'), "$5.00 ");
  assert.equal(formatNumber(60, "m/d/yyyy"), "2/29/1900");
  assert.equal(formatNumber(45000, "m/d/yyyy"), "3/15/2023");
});

test("Arabic paragraphs run right to left; everything else is untouched", () => {
  const latin = "<p>Hello</p><ul><li>a</li></ul>";
  assert.equal(htmlDirections(latin), latin);
  assert.equal(htmlDirections("<p>مرحبا 3.</p><p>Hi مرحبا</p><ul>\n<li>أول</li></ul>"), '<p dir="rtl">مرحبا 3.</p><p>Hi مرحبا</p><ul dir="rtl">\n<li dir="rtl">أول</li></ul>');
  const p = (inner: string) => `<w:body>${inner}</w:body>`;
  assert.equal(wordDirections(p("<w:p><w:r><w:t>Hi</w:t></w:r></w:p>")), p("<w:p><w:r><w:t>Hi</w:t></w:r></w:p>"));
  assert.equal(wordDirections(p('<w:p><w:pPr><w:keepNext/><w:spacing w:after="1"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>مرحبا</w:t></w:r></w:p>')), p('<w:p><w:pPr><w:keepNext/><w:bidi/><w:spacing w:after="1"/></w:pPr><w:r><w:rPr><w:b/><w:rtl/></w:rPr><w:t>مرحبا</w:t></w:r></w:p>'));
});

test("Arabic words are found however their letters were typed; results keep the file's own text", () => {
  const files = [{ name: "a.pdf", text: "هذه المحاضرة الأولى عن الدوائر الكهربائية" }, { name: "b.pdf", text: "Nothing here" }];
  const out = searchFiles(files as any, { query: "المحاضره الاولي" }) as any;
  assert.equal(out.results[0].file, "a.pdf");
  assert.match(out.results[0].text, /الأولى/);
});

test("names are safe for Windows", () => {
  assert.equal(safeFileName("Con.pdf"), "_Con.pdf");
  assert.equal(safeFileName("Week 1. "), "Week 1");
});
