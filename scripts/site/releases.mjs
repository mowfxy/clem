// Saves Clem's release notes from GitHub (mowfxy/clem-releases) to public/releases.json, which the site's
// #/releases page and home page read whenever GitHub itself can't be reached from the visitor's browser.
// Runs in build:vercel, so every deploy carries the notes as they were then; if GitHub is unreachable at build
// time the committed copy is kept as it is.
import fs from 'node:fs';

const out = new URL('../../public/releases.json', import.meta.url);
const ask = (headers) => fetch('https://api.github.com/repos/mowfxy/clem-releases/releases?per_page=100', { headers, signal: AbortSignal.timeout(10000) });
try {
  const base = { Accept: 'application/vnd.github+json', 'User-Agent': 'clem-site-build' };
  let res = process.env.GITHUB_TOKEN ? await ask({ ...base, Authorization: `Bearer ${process.env.GITHUB_TOKEN}` }) : await ask(base);
  if (res.status === 401) res = await ask(base);
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const list = (await res.json()).filter((r) => !r.draft && !r.prerelease).map((r) => ({
    tag_name: r.tag_name, published_at: r.published_at, body: r.body || '', html_url: r.html_url,
  }));
  if (!list.length) throw new Error('no releases');
  fs.writeFileSync(out, JSON.stringify(list) + '\n');
  console.log(`Release notes: ${list.length} releases, newest ${list[0].tag_name}`);
} catch (e) {
  console.warn(`Release notes: kept public/releases.json (${e.message})`);
}
