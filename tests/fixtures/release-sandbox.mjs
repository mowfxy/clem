// Loaded ahead of a release script (`node --import`) by tests/release-scripts.test.ts, so the script itself runs, unchanged,
// with nothing real behind it: every request is answered from CLEM_TEST_REPLIES and logged to CLEM_TEST_LOG, and no other
// program is started. A request the test did not prepare for fails like a lost connection.
import fs from 'node:fs';
import child from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';

const replies = JSON.parse(process.env.CLEM_TEST_REPLIES || '[]');
const log = (entry) => fs.appendFileSync(process.env.CLEM_TEST_LOG, JSON.stringify(entry) + '\n');
let lastPatch = '{}';

globalThis.fetch = async (input, init = {}) => {
  const url = String(input), method = init.method || 'GET', body = typeof init.body === 'string' ? init.body : undefined;
  log({ url, method, body });
  if (method === 'PATCH') lastPatch = body;
  const hit = replies.find((r) => r.url === url && (!r.method || r.method === method));
  if (!hit) throw new Error('no connection in this test');
  return new Response(method === 'HEAD' ? null : hit.echo ? lastPatch : hit.body || '', { status: hit.status || 200, headers: hit.headers || {} });
};
child.spawnSync = (_program, args, options) => { log({ spawn: args, input: options?.input }); return { status: 0, stdout: '', stderr: '' }; };
for (const name of ['spawn', 'exec', 'execFile', 'execFileSync', 'execSync', 'fork'])
  // esbuild starts its own service; nothing else may start.
  child[name] = ((real) => (...args) => { if (!/esbuild/.test(JSON.stringify(args))) throw new Error('a release script tried to start ' + args[0]); return real(...args); })(child[name]);
// npm sits elsewhere on some machines; sync-env only looks whether it is there.
const exists = fs.existsSync;
fs.existsSync = (path) => /npx-cli\.js$/.test(String(path)) || exists(path);
syncBuiltinESMExports();
