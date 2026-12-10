import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile, safeEval } from '../core/expr.ts';
import { compileVisual, defaultValues, parseVisual, type Pen } from '../core/visual-spec.ts';
import { runChecks, parseChecks } from '../core/checks.ts';
import { review, interval, examPace, isDue, isWeak } from '../core/srs.ts';
import { linkCitations, readCitation, matchSource } from '../core/citations.ts';
import { lineDiff, diffStats, applyEdit, hunks } from '../core/diff.ts';

class CountPen implements Pen {
  readonly w = 800; readonly h = 440; paths = 0; circles = 0; texts: string[] = []; bad = 0;
  path(points: [number, number][]) { this.paths++; if (points.some(p => !p.every(Number.isFinite))) this.bad++; }
  circle(x: number, y: number, r: number) { this.circles++; if (![x, y, r].every(Number.isFinite)) this.bad++; }
  text(x: number, y: number, value: string) { this.texts.push(value); if (![x, y].every(Number.isFinite)) this.bad++; }
}

test('expressions follow arithmetic precedence and never evaluate code', () => {
  assert.equal(compile('2 + 3 * 4 ^ 2')({}), 50);
  assert.equal(compile('-2^2')({}), -4);
  assert.equal(compile('2x + 1', ['x'])({ x: 3 }), 7);
  assert.equal(compile('x > 1 ? 10 : 20', ['x'])({ x: 2 }), 10);
  assert.ok(Math.abs(compile('sin(pi/2) + ln(e)')({}) - 2) < 1e-12);
  assert.equal(compile('mod(-1, 3)')({}), 2);
  assert.throws(() => compile('constructor.constructor("return 1")()'), /Unknown|Unexpected/);
  assert.throws(() => compile('window', ['x']), /Unknown name/);
  assert.throws(() => compile('alert(1)'), /Unknown function/);
  assert.throws(() => compile('x; y', ['x', 'y']), /Unexpected/);
  assert.ok(Number.isNaN(safeEval(compile('1/0 - 1/0'), {})));
  assert.equal(compile('e', ['e'])({ e: 0.5 }), 0.5, 'a slider may shadow a constant');
  assert.equal(compile('k(x-1)', ['k', 'x'])({ k: 2, x: 4 }), 6, 'a variable before ( multiplies');
  assert.equal(compile('A(1-x)^2', ['A', 'x'])({ A: 3, x: -1 }), 12);
  assert.ok(Math.abs(compile('pi(r^2)', ['r'])({ r: 2 }) - 4 * Math.PI) < 1e-12, 'a constant before ( multiplies');
  assert.equal(compile('2sin(x)', ['x', 'sin'])({ x: 0, sin: 5 }), 0, 'known functions still call');
  assert.throws(() => compile('f(x)', ['x']), /Unknown function/);
});

test('model-authored plots compile, animate and draw finite geometry', () => {
  const v = compileVisual({ kind: 'plot', title: 'Travelling wave', params: [{ key: 'A', label: 'Amplitude', min: 0, max: 2, value: 1 }, { key: 'k', label: 'Wave number', min: 0.5, max: 4, value: 1 }], x: { min: 0, max: 10 }, y: { min: -2, max: 2 }, layers: [{ type: 'function', expr: 'A*sin(k*x - 2*t)', label: 'y' }, { type: 'point', x: 't', y: 0 }, { type: 'vector', x: 0, y: 0, dx: 1, dy: 'A' }, { type: 'area', expr: 'A*sin(x)', from: 0, to: 'pi' }], readouts: [{ label: 'Wavelength', expr: '2*pi/k', unit: 'm' }] });
  assert.equal(v.moving, true);
  assert.equal(v.period, Infinity);
  const pen = new CountPen();
  v.draw(pen, defaultValues(v), 1.2);
  assert.equal(pen.bad, 0);
  assert.ok(pen.paths > 10);
  assert.deepEqual(v.readouts(defaultValues(v), 0), [['Wavelength', '6.28 m']]);
});

test('a plot range too narrow for its magnitude draws a bounded grid instead of freezing', () => {
  // At 2e18 a tick step of 100 is below the numbers' precision, so `x += step` never moves.
  const v = compileVisual({ kind: 'plot', title: 'Far from zero', x: { min: 2e18, max: 2e18 + 1024 }, y: { min: 2e18, max: 2e18 + 1024 }, layers: [] });
  const pen = new CountPen();
  v.draw(pen, {}, 0);
  assert.ok(pen.paths < 500);
});

test('diagrams auto-layout, survive cycles and validate step focus', () => {
  const v = compileVisual({ kind: 'diagram', title: 'Water cycle', nodes: [{ id: 'sea', label: 'Ocean' }, { id: 'cloud', label: 'Clouds' }, { id: 'rain', label: 'Rain', shape: 'pill' }, { id: 'river', label: 'Rivers', shape: 'circle' }], edges: [{ from: 'sea', to: 'cloud', label: 'evaporation', flow: true }, { from: 'cloud', to: 'rain' }, { from: 'rain', to: 'river' }, { from: 'river', to: 'sea' }], steps: [{ title: 'Evaporation', focus: ['sea', 'cloud'] }] });
  assert.equal(v.moving, true);
  const pen = new CountPen();
  v.draw(pen, {}, 0.4, 0);
  assert.equal(pen.bad, 0);
  assert.ok(pen.texts.includes('Ocean') && pen.texts.includes('evaporation'));
  // A step naming a node the diagram lacks just highlights nothing, rather than losing the whole picture.
  assert.deepEqual(compileVisual({ kind: 'diagram', title: 'x', nodes: [{ id: 'a', label: 'A' }], steps: [{ title: 's', focus: ['zzz'] }] }).spec.steps![0].focus, []);
  assert.throws(() => compileVisual({ kind: 'diagram', title: 'x', nodes: [] }), /at least one node/);
});

test('charts accept slider-driven values and reject malformed specs', () => {
  const v = compileVisual({ kind: 'chart', title: 'Savings', params: [{ key: 'r', label: 'Rate', min: 0, max: 10, value: 5, unit: '%' }], chart: { type: 'bar', labels: ['Y1', 'Y2', 'Y3'], series: [{ name: 'Balance', values: [100, '100*(1+r/100)', '100*(1+r/100)^2'] }] } });
  assert.equal(v.moving, false);
  const pen = new CountPen();
  v.draw(pen, defaultValues(v), 1);
  assert.equal(pen.bad, 0);
  assert.ok(pen.texts.includes('110'));
  assert.throws(() => parseVisual('{"kind":"plot"'), /not valid JSON/);
  assert.throws(() => compileVisual({ kind: 'plot', title: 'x', x: { min: 0, max: 1 }, y: { min: 0, max: 1 }, layers: [{ type: 'function', expr: 'process.exit()' }] }), /formula in the visual/);
  assert.throws(() => compileVisual({ kind: 'plot', title: 'x' }), /x and y ranges/);
});

test('checked numbers recompute formulas and flag differences', () => {
  const [ok, wrong, broken] = runChecks({ checks: [
    { label: 'Range', expr: 'v^2*sin(2*theta)/g', vars: { v: 20, theta: 0.5236, g: 9.81 }, claimed: 35.31, unit: 'm' },
    { label: 'Efficiency', expr: '1 - Tc/Th', vars: { Tc: 300, Th: 600 }, claimed: 0.55 },
    { label: 'Bad', expr: 'sqrt(-1)', claimed: 1 },
  ] });
  assert.equal(ok.status, 'ok');
  assert.equal(wrong.status, 'differs');
  assert.equal(wrong.computed, 0.5);
  assert.equal(broken.status, 'error');
  assert.equal(parseChecks('[{"label":"x","expr":"2*3","claimed":6}]')[0].status, 'ok');
  assert.equal(runChecks([{ label: 'unknown', expr: 'a+b', vars: { a: 1 }, claimed: 1 }])[0].status, 'error');
});

test('checked numbers allow for the rounding of the claim as written', () => {
  const status = (expr: string, claimed: number) => runChecks([{ label: 'x', expr, claimed }])[0].status;
  assert.equal(status('40.77', 41), 'ok', 'rounded to an integer');
  assert.equal(status('40.77', 40.8), 'ok');
  assert.equal(status('40.77', 42), 'differs');
  assert.equal(status('0.4', 0), 'differs', 'a claimed zero gets no rounding allowance');
  assert.equal(status('1234', 1200), 'ok', 'trailing zeros read as rounding');
  assert.equal(status('1400', 1000), 'differs', 'but at least two significant digits');
  assert.equal(status('1.54e-7', 1.5e-7), 'ok', 'exponent notation');
  assert.equal(status('1.9e-7', 1.5e-7), 'differs');
});

test('FSRS schedules longer gaps after successful reviews and resets lapses', () => {
  const day = 86_400_000, t0 = Date.UTC(2026, 0, 1);
  const first = review(undefined, 3, t0);
  assert.equal(first.reps, 1);
  assert.ok(first.due - t0 >= 3 * day);
  const second = review(first, 3, first.due);
  assert.ok(second.stability > first.stability);
  assert.ok(second.due - first.due > first.due - t0, 'interval grows');
  const lapse = review(second, 1, second.due);
  assert.equal(lapse.lapses, 1);
  assert.ok(lapse.stability < second.stability);
  assert.ok(lapse.due - second.due < day);
  assert.equal(interval(10), 10, 'at 90% retention the interval equals stability');
  assert.ok(isDue(undefined) && !isDue(second, first.due));
  const pace = examPace([undefined, undefined, undefined, first], '2026-01-04', t0);
  assert.equal(pace.unseen, 3);
  assert.equal(pace.days, 3, 'days on the calendar, as the exam countdown says');
  assert.equal(pace.perDay, 1);
});

test('FSRS: first-time misses are not lapses and weakness follows recent reviews', () => {
  const t0 = Date.UTC(2026, 0, 1);
  let card = review(undefined, 1, t0);
  assert.equal(card.lapses, 0, 'a new card graded Again is not a lapse');
  assert.equal(isWeak(card), false, 'one first-time miss is not "keeps slipping"');
  card = review(card, 1, card.due);
  assert.equal(card.lapses, 0, 'misses during learning steps are not lapses');
  assert.equal(isWeak(card), true, 'missing it again is slipping');
  card = review(card, 3, card.due);
  assert.equal(isWeak(card), false, 'recalled now, never lapsed');
  card = review(card, 3, card.due);
  card = review(card, 1, card.due);
  assert.equal(card.lapses, 1, 'forgetting a review card is a lapse');
  assert.equal(isWeak(card), true);
  let reviews = 0;
  while (isWeak(card) && reviews < 10) { card = review(card, 3, card.due); reviews++; }
  assert.ok(reviews <= 6, `recovers after a few correct reviews (took ${reviews})`);
  assert.equal(card.lapses, 1);
  assert.equal(isWeak(undefined), false);
});

test('citations link outside code and resolve to stored files', () => {
  const md = linkCitations('Entropy rises [[Lecture 4 notes.pdf, p. 12]] and [[data.csv]].\n```\n[[not a citation]]\n```');
  assert.match(md, /\[Lecture 4 notes\.pdf · p\. 12\]\(source:Lecture%204%20notes\.pdf#p=12\)/);
  assert.match(md, /\(source:data\.csv\)/);
  assert.match(md, /\[\[not a citation\]\]/);
  assert.deepEqual(readCitation('source:Lecture%204%20notes.pdf#p=12'), { name: 'Lecture 4 notes.pdf', page: 12 });
  assert.equal(readCitation('https://example.com'), null);
  assert.equal(matchSource([{ name: 'Lecture 4 Notes.PDF' }], 'lecture 4 notes.pdf')?.name, 'Lecture 4 Notes.PDF');
});

test('file changes diff by line and require a unique match', () => {
  const lines = lineDiff('a\nb\nc\nd', 'a\nB\nc\nd\ne');
  assert.deepEqual(diffStats(lines), { added: 2, removed: 1 });
  assert.ok(hunks(lines, 0).some(h => h.kind === 'gap'));
  assert.equal(applyEdit('x = 1\ny = 2', { find: 'y = 2', replace: 'y = 3' }), 'x = 1\ny = 3');
  assert.throws(() => applyEdit('a a', { find: 'a', replace: 'b' }), /more than once/);
  assert.throws(() => applyEdit('abc', { find: 'zzz', replace: 'b' }), /not in the file as it is now/);
  assert.equal(applyEdit('old', { content: 'new' }), 'new');
  assert.deepEqual(lineDiff('a\nb\nc', 'a\nB\nc').map(l => l.kind), ['same', 'remove', 'add', 'same'], 'removals before additions');
  assert.deepEqual(lineDiff('', 'x\ny'), [{ kind: 'add', text: 'x', b: 1 }, { kind: 'add', text: 'y', b: 2 }], 'a new file has no phantom removed line');
  assert.deepEqual(diffStats(lineDiff('x', '')), { added: 0, removed: 1 });
  assert.deepEqual(lineDiff('', ''), []);
});

test('FSRS grows stability from the difficulty the card had before the answer', () => {
  const DAY = 86_400_000, now = 1_800_000_000_000;
  const card = { due: now, stability: 10, difficulty: 5, reps: 3, lapses: 0, last: now - 10 * DAY };
  const r = Math.pow(1 + (19 / 81) * 10 / 10, -0.5);
  // Hard (2) lowers the next difficulty, but this answer's growth uses difficulty 5.
  const expected = 10 * (1 + Math.exp(1.6474) * (11 - 5) * Math.pow(10, -0.1367) * (Math.exp(1.0461 * (1 - r)) - 1) * 0.2272);
  const next = review(card, 2, now);
  assert.ok(Math.abs(next.stability - expected) < 1e-9, `${next.stability} vs ${expected}`);
  assert.ok(next.difficulty > 5);
});
