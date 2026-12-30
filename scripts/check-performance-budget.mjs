// The JavaScript budget, read from Vite's build manifest (dist/.vite/manifest.json, `build.manifest` in vite.config.ts).
//   node scripts/check-performance-budget.mjs          → fails when a budget is exceeded
//   node scripts/check-performance-budget.mjs --json   → the same numbers as JSON, for comparing two builds
// Initial: the entry and every chunk it imports statically, which the page loads (or modulepreloads) before it can show
// anything. Lazy: chunks reached only through import(), loaded when a feature is opened; tracked on their own so a
// heavy feature cannot slip into the first load unnoticed, and a single lazy chunk cannot grow without anyone seeing it.
import fs from 'node:fs';
import path from 'node:path';
import {gzipSync} from 'node:zlib';

// Initial is what the first screen waits for. A lazy chunk is capped one by one (App.tsx, the workspace the desktop
// window opens right after the entry, is the largest at about 610 KB in 0.3.71), and all JavaScript together is capped
// so splitting a chunk cannot hide growth. Raise a number only in the change that needs it, and say why there.
// total 1_850_000 → 1_950_000 in 0.3.77: hls.js (about 187 KB, a lazy chunk loaded only when a GUC CMS video opens) plays
// Dacast's streams; its light build can't, because Dacast sends the audio as a separate track (alternate audio).
// 1_950_000 → 1_960_000 in the December 2026 website rebuild: its live sky, molecule and window transition (about 6 KB, in
// the site's own lazy chunks, never loaded by the app) took the last of the room.
// largestLazy 650_000 → 655_000 in 0.3.98: App was at 647.6 KB; variable plans (their plan code and the AI's playbook for them)
// and the empty Home's drawing add 6 KB that a chat or Home needs at once, so they can't wait in a chunk of their own.
// 1_960_000 → 1_970_000 for skills as files: their page, and reading and writing their zips (about 5 KB, in lazy chunks
// loaded when a skill is opened or imported).
// largestLazy 655_000 → 660_000 and total 1_970_000 → 1_975_000 in 0.4.0: App keeps scheduled tasks' failures from putting back an
// older workspace, starts the AI while the person types and sends Cc and Bcc (about 4 KB, needed on the first screen).
// total 1_975_000 → 1_977_000 for figures that never overlap or print LaTeX: placing every label clear of lines and setting
// its maths (about 7 KB, in the visuals' own chunk; App itself is 37 KB smaller, as that chunk now loads with the first visual).
// 1_977_000 → 1_983_000 in 0.4.5 for solid 3D graphs: lit, height-coloured surfaces, their numbered box and hidden lines, live
// and as stills (about 4.6 KB, in the visuals' own lazy chunks).
const BUDGET = {initial: 145_000, largestLazy: 660_000, total: 1_983_000};
const manifestPath = path.join('dist', '.vite', 'manifest.json');
if (!fs.existsSync(manifestPath)) throw Error(`No build manifest at ${manifestPath}. Run the build first (npm run build).`);
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const gzip = (file) => gzipSync(fs.readFileSync(path.join('dist', file))).length;

const entries = Object.entries(manifest).filter(([, chunk]) => chunk.isEntry && chunk.file.endsWith('.js'));
if (!entries.length) throw Error('The build manifest has no JavaScript entry.');
const names = Object.fromEntries(Object.entries(manifest).map(([key, chunk]) => [chunk.file, chunk.src || chunk.name || key]));
const initial = new Set();
const walk = (key) => {
  const chunk = manifest[key];
  if (!chunk || initial.has(chunk.file)) return;
  initial.add(chunk.file);
  for (const next of chunk.imports || []) walk(next);
};
for (const [key] of entries) walk(key);

const lazy = new Set(Object.values(manifest).map((chunk) => chunk.file).filter((file) => file.endsWith('.js') && !initial.has(file)));
const sized = (files) => [...files].map((file) => ({file, source: names[file], gzip: gzip(file)})).sort((a, b) => b.gzip - a.gzip);
const initialChunks = sized(initial), lazyChunks = sized(lazy);
const sum = (list) => list.reduce((n, c) => n + c.gzip, 0);
const report = {
  initial: {gzip: sum(initialChunks), budget: BUDGET.initial, chunks: initialChunks},
  lazy: {gzip: sum(lazyChunks), largest: lazyChunks[0] || null, budgetLargest: BUDGET.largestLazy, count: lazyChunks.length, chunks: lazyChunks},
  total: {gzip: sum(initialChunks) + sum(lazyChunks), budget: BUDGET.total},
};

if (process.argv.includes('--json')) console.log(JSON.stringify(report, null, 2));
else {
  const kb = (n) => `${(n / 1000).toFixed(1)} KB`;
  console.log(`Initial JavaScript: ${kb(report.initial.gzip)} gzip in ${initialChunks.length} chunks (budget ${kb(BUDGET.initial)}).`);
  for (const c of initialChunks) console.log(`  ${kb(c.gzip).padStart(9)}  ${c.file}  ${c.source}`);
  console.log(`Lazy JavaScript: ${kb(report.lazy.gzip)} gzip in ${lazyChunks.length} chunks; largest ${report.lazy.largest ? `${kb(report.lazy.largest.gzip)} (${report.lazy.largest.source})` : 'none'} (budget ${kb(BUDGET.largestLazy)} each).`);
  for (const c of lazyChunks.slice(0, 10)) console.log(`  ${kb(c.gzip).padStart(9)}  ${c.file}  ${c.source}`);
  console.log(`All JavaScript: ${kb(report.total.gzip)} gzip (budget ${kb(BUDGET.total)}).`);
}
const failures = [];
if (report.initial.gzip > BUDGET.initial) failures.push(`Initial JavaScript exceeds the ${BUDGET.initial} byte gzip budget: ${report.initial.gzip} bytes (${initialChunks.map((c) => c.file).join(', ')})`);
for (const c of lazyChunks) if (c.gzip > BUDGET.largestLazy) failures.push(`Lazy chunk ${c.file} (${c.source}) exceeds the ${BUDGET.largestLazy} byte gzip budget: ${c.gzip} bytes`);
if (report.total.gzip > BUDGET.total) failures.push(`All JavaScript together exceeds the ${BUDGET.total} byte gzip budget: ${report.total.gzip} bytes`);
if (failures.length) { console.error(failures.join('\n')); process.exit(1); }
