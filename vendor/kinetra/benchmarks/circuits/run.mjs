// Scores every circuit of the replication benchmark. Usage:
//   node --experimental-strip-types --import ./scripts/_register.mjs benchmarks/circuits/run.mjs [--engine <repo root>] [--out dir] [--json file] [--only text]
// --engine points at another checkout, whose netlists are first cut down to what that engine accepts ("before").
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { list } from './cases/index.mjs';
import { judge } from './judge.mjs';

const arg = (n) => { const i = process.argv.indexOf(n); return i < 0 ? undefined : process.argv[i + 1]; };
/** A netlist in the words the engine had before named terminals: two-terminal parts, node positions and an earth flag. */
export function oldForm(n) {
  const keep = ['id', 'kind', 'from', 'to', 'label', 'value', 'unit', 'current', 'currentAt', 'voltage', 'closed', 'via'];
  const elements = n.elements.filter((e) => e.from !== undefined || (e.terminals && Object.keys(e.terminals).length > 1)).map((e) => ({ ...Object.fromEntries(keep.filter((k) => e[k] !== undefined).map((k) => [k, e[k]])), ...(n.layout && e.at ? { at: e.at } : {}) }));
  const nodes = [...new Set(elements.flatMap((e) => [e.from, e.to]))], simple = (v) => Array.isArray(v) && (typeof v[0] === 'number' || v.every((p) => Array.isArray(p) && typeof p[0] === 'number'));
  const layout = n.layout && nodes.every((x) => simple(n.layout[x])) ? Object.fromEntries(nodes.map((x) => [x, n.layout[x]])) : undefined, ground = n.elements.find((e) => /ground$/.test(e.kind))?.node ?? n.ground;
  return { title: n.title, elements: layout ? elements : elements.map(({ at, via, ...e }) => e), ...(layout ? { layout } : {}), ...(ground && nodes.includes(ground) ? { ground } : {}), dots: n.dots, nodeLabels: n.nodeLabels, earth: n.earth ?? (ground ? true : undefined) };
}
export async function score(engine) {
  const root = resolve(engine ?? new URL('../../', import.meta.url).pathname), { renderCircuit } = await import(pathToFileURL(`${root}/packages/core/src/diagram/circuit_schematic.ts`).href);
  return list.map((c) => {
    const target = { ...c.target, rows: c.target.rows }, start = performance.now();
    let svg = null, r;
    try { svg = renderCircuit(engine ? oldForm(structuredClone(c.netlist)) : structuredClone(c.netlist)); r = judge(svg, target); }
    catch (e) { r = { topology: 0, arrangement: 0, labels: 0, polarity: 0, overlaps: 0, notes: [`not drawn: ${e.message}`], failed: true }; }
    return { name: c.name, category: c.category, ...r, ms: performance.now() - start, svg };
  });
}
export function summary(results) {
  const mean = (k, l) => l.reduce((s, r) => s + r[k], 0) / (l.length || 1), row = (name, l) => ({ name, circuits: l.length, drawn: l.filter((r) => !r.failed).length, topology: mean('topology', l), polarity: mean('polarity', l), arrangement: mean('arrangement', l), labels: mean('labels', l), clean: l.filter((r) => !r.failed && !r.overlaps).length / l.length, overlaps: l.reduce((s, r) => s + r.overlaps, 0) });
  return [...[...new Set(results.map((r) => r.category))].map((c) => row(c, results.filter((r) => r.category === c))), row('all', results)];
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const only = arg('--only'), results = (await score(arg('--engine'))).filter((r) => !only || r.name.includes(only) || r.category.includes(only)), out = arg('--out'), pct = (v) => `${(v * 100).toFixed(1)}%`.padStart(7);
  if (out) { mkdirSync(out, { recursive: true }); results.forEach((r, i) => r.svg && writeFileSync(`${out}/${String(i + 1).padStart(3, '0')}-${r.name.replace(/[^\w]+/g, '-')}.svg`, r.svg)); }
  for (const r of results) if (r.notes.length) console.log(`${r.name}\n${r.notes.map((n) => `    ${n}`).join('\n')}`);
  console.log(`${'category'.padEnd(22)} circuits drawn topology polarity arrange. labels   clean overlaps`);
  const table = summary(results);
  for (const s of table) console.log(`${s.name.padEnd(22)} ${String(s.circuits).padStart(8)} ${String(s.drawn).padStart(5)} ${pct(s.topology)}  ${pct(s.polarity)}  ${pct(s.arrangement)} ${pct(s.labels)} ${pct(s.clean)} ${String(s.overlaps).padStart(6)}`);
  if (arg('--json')) writeFileSync(arg('--json'), JSON.stringify({ summary: table, circuits: results.map(({ svg, ...r }) => r) }, null, 1));
}
