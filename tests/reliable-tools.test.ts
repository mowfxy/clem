// Tool requests and generated files that used to fail an answer (or cost it a round trip) when the intent was clear.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseModelJson, parseLenientJson, dropTrailingCommas } from '../core/model-json.ts';
import { moduleName, normalizeCall } from '../desktop/kinetra-call-shape.ts';
import { mendWorkbook, workbookProblems, excelWorkbook } from '../desktop/xlsx-workbook.ts';
import { failureMemory } from '../desktop/repeat-guard.ts';
import { figureProblems } from '../desktop/answer-review.ts';

test('trailing commas are mended, outside strings only', () => {
  assert.deepEqual(parseModelJson('{"a":[1,2,],"b":{"c":"x, ]",},}'), { a: [1, 2], b: { c: 'x, ]' } });
  assert.equal(dropTrailingCommas('{"t":"a,}","n":[1,]}'), '{"t":"a,}","n":[1]}');
  // Valid JSON is read exactly as before.
  assert.deepEqual(parseModelJson('{"a":"1,]"}'), { a: '1,]' });
});

test('a tool request is read leniently as one value: raw line breaks, LaTeX, trailing commas', () => {
  const request = parseLenientJson<any>('{"kinetra":{"action":"pdf","title":"Notes","sections":[{"text":"Line one\nLine two $\\frac{a}{b}$",},]}}');
  assert.equal(request.kinetra.sections[0].text, 'Line one\nLine two $\\frac{a}{b}$');
  assert.equal(request.kinetra.sections.length, 1);
  // A fault that cannot be mended still throws, so the request goes back to the model with the reason.
  assert.throws(() => parseLenientJson('{"kinetra":{"action":"pdf",'));
});

const modules = ['clem', 'diagram/pulley', 'circuit/spice', 'math/calculus'];
const fns: Record<string, string[]> = { clem: ['solveCircuit', 'plot', 'compose'], 'diagram/pulley': ['renderPulley'], 'circuit/spice': ['solveNetlist'], 'math/calculus': ['integrate'] };
const functions = (m: string) => fns[m] ?? [];

test('a module named by its source path is the module', () => {
  assert.equal(moduleName('core/src/diagram/pulley.ts', modules), 'diagram/pulley');
  assert.equal(moduleName('./diagram/pulley.js', modules), 'diagram/pulley');
  assert.equal(moduleName('vendor/kinetra/packages/core/src/Diagram/Pulley', modules), 'diagram/pulley');
  assert.equal(moduleName('Clem', modules), 'clem');
  assert.equal(moduleName('fs', modules), undefined);
  assert.equal(moduleName('__proto__', modules), undefined);
});

test('Kinetra call near-misses are mended before the call runs', () => {
  assert.deepEqual(normalizeCall({ module: 'clem', fn: 'solveCircuit', args: { elements: [] } }, modules, functions).args, [{ elements: [] }]);
  assert.deepEqual(normalizeCall({ fn: 'clem.solveCircuit', args: [1] }, modules, functions), { module: 'clem', fn: 'solveCircuit', args: [1] });
  assert.deepEqual((normalizeCall({ fn: 'renderPulley', args: [] }, modules, functions) as any).module, 'diagram/pulley');
  assert.deepEqual(normalizeCall({ module: 'core/src/circuit/spice.js', fn: 'solveNetlist', args: [] }, modules, functions).module, 'circuit/spice');
  // Unclear calls are left as sent, so the worker's own error (with the choices) goes back.
  assert.equal((normalizeCall({ fn: 'nothing', args: [] }, modules, functions) as any).module, undefined);
  assert.equal((normalizeCall({ module: 'clem', fn: 'plot' }, modules, functions) as any).args, undefined);
  assert.equal(normalizeCall({ module: 'fs', fn: 'readFile', args: [] }, modules, functions).module, 'fs');
});

test('a workbook with slips whose intent is clear is made, and the changes are said', () => {
  const sent = {
    title: 'Budget',
    sheets: [
      { name: 'Q1/Q2 spending by department and month', columns: ['Item', 'Cost'], rows: [{ Item: 'Pens', Cost: 2 }, { item: 'Paper', cost: 5 }] },
      { name: 'Q1-Q2 spending by department and month', columns: [{ header: 'A' }], rows: [[{ value: 1 }]] },
      { name: 'History', columns: [{ header: 'A' }], rows: [] },
    ],
  };
  assert.ok(workbookProblems(sent).length > 0, 'as sent, Excel would refuse it');
  const { spec, changes } = mendWorkbook(sent);
  assert.deepEqual(workbookProblems(spec), []);
  assert.deepEqual(spec.sheets[0].rows, [['Pens', 2], ['Paper', 5]]);
  assert.deepEqual(spec.sheets[1].rows, [[1]]);
  assert.ok(spec.sheets.every((s: any) => s.name.length <= 31));
  assert.notEqual(spec.sheets[0].name.toLowerCase(), spec.sheets[1].name.toLowerCase());
  assert.equal(spec.sheets[2].name, 'History 1');
  assert.ok(changes.some((c) => /renamed/.test(c)) && changes.some((c) => /objects/.test(c)));
  assert.ok(excelWorkbook(spec).byteLength > 500);
});

test('one sheet sent without "sheets" is that sheet; a correct workbook is left as it is', () => {
  const { spec, changes } = mendWorkbook({ title: 'Marks', columns: [{ header: 'Name' }], rows: [['Ali']] });
  assert.deepEqual(workbookProblems(spec), []);
  assert.equal(spec.sheets[0].name, 'Marks');
  assert.equal(changes.length, 1);
  const good = { sheets: [{ name: 'Data', columns: [{ header: 'A' }], rows: [[1]] }] };
  assert.deepEqual(mendWorkbook(good), { spec: good, changes: [] });
});

test('a file request whose error promises a fallback may be sent again unchanged', () => {
  const memory = failureMemory();
  const spec = { action: 'pdf', title: 'T' };
  memory.failed(spec, undefined, 'Section 2 figure failed: boom. No PDF was created. Fix these problems and send the pdf action again (if the figures still fail after 1 more attempt, the document is made without them).');
  assert.equal(memory.repeated(spec), undefined);
  memory.failed(spec, undefined, 'Section 1 is empty.');
  assert.match(memory.repeated(spec)!, /same as one that just failed/);
});

test('a chat figure the chat can draw is not sent back for a rewrite', () => {
  // A raw line break and a LaTeX backslash in the caption: the chat reads it (parseModelJson), so the review must too.
  const answer = '```kinetra\n{"title":"Pulley","caption":"Two masses\non a pulley, $\\theta = 30^\\circ$","module":"clem","fn":"illustration","args":[{"items":[]}]}\n```';
  assert.deepEqual(figureProblems(answer), []);
  assert.deepEqual(figureProblems('```kinetra\n{"module":"core/src/diagram/pulley.ts","fn":"renderPulley","args":[{}]}\n```'), []);
  assert.match(figureProblems('```kinetra\n{"module":"nope","fn":"x","args":[]}\n```')[0], /no module "nope"/);
  assert.match(figureProblems('```kinetra\n{"module":"clem",\n```')[0], /not valid JSON/);
});

test('a read or search that names its file as "name" or "path" runs', async () => {
  const { fileTool } = await import('../core/file-tools.ts');
  const files = [{ name: 'Lecture 3.pdf', text: 'Kirchhoff current law: currents into a node sum to zero.' }];
  assert.match(String((fileTool(files, { action: 'read', path: 'Lecture 3.pdf' }) as any).text), /Kirchhoff/);
  assert.match(String((fileTool(files, { action: 'read', name: 'lecture 3.pdf' }) as any).text), /Kirchhoff/);
  const found: any = fileTool(files, { action: 'search', q: 'Kirchhoff node' });
  assert.ok(!found.error, JSON.stringify(found));
  assert.ok((fileTool(files, { action: 'read', file: 'missing.pdf' }) as any).error);
});

test('figures that keep failing go back a bounded number of times, then the file is made without them', async () => {
  const { figureRetries, withoutFigure } = await import('../desktop/figure-retry.ts');
  const retry = figureRetries(3, 'deck');
  assert.match(retry.settle('Talk', 1, 0, true).note, /after 2 more attempts, the deck is made without them/);
  assert.match(retry.settle('talk ', 1, 0, true).note, /after 1 more attempt,/);
  assert.deepEqual(retry.settle('Talk', 1, 0, true), { leaveOut: true, note: '' });
  // Counting starts again after that, and a success clears it.
  assert.equal(retry.settle('Talk', 1, 0, true).leaveOut, false);
  retry.settle('Talk', 0, 0, true);
  assert.match(retry.settle('Talk', 1, 0, true).note, /2 more attempts/);
  // Other problems, or no way to tell the model, always go back.
  const strict = figureRetries(2);
  strict.settle('Doc', 1, 1, true);
  assert.equal(strict.settle('Doc', 1, 1, true).leaveOut, false);
  assert.equal(strict.settle('Doc', 1, 0, false).leaveOut, false);
  assert.equal(strict.settle('Doc', 1, 0, false).note, '');
  // The slide keeps its title and words.
  assert.deepEqual(withoutFigure({ layout: 'figure', title: 'RC circuit', caption: 'Charging curve', bullets: ['τ = RC'] } as any), { layout: 'bullets', title: 'RC circuit', bullets: ['τ = RC', 'Charging curve'] });
  assert.deepEqual((withoutFigure({ layout: 'image' } as any) as any).bullets, ['(figure not available)']);
});
