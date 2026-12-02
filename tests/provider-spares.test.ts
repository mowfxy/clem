import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {GrokProvider} from '../desktop/grok.ts';
import {AntigravityProvider} from '../desktop/antigravity.ts';
import {AntigravityEngine} from '../desktop/antigravity-engine.ts';
import {Transient, UsageLimit} from '../desktop/kinetra-turn.ts';

// How each provider gets its next answer going sooner and keeps a failure of the moment from ending it.

const answered = {code: 0, out: '{"type":"result","subtype":"success","is_error":false,"result":"Hello."}\n', err: ''};
const failed = (message: string) => ({code: 1, out: JSON.stringify({type: 'result', subtype: 'error_during_execution', is_error: true, result: message}) + '\n', err: ''});
function grok() {
  const g: any = new GrokProvider(mkdtempSync(join(tmpdir(), 'clem-grok-')), 'fixture');
  g.statusCache = {at: Date.now(), value: {installed: true, connected: true, models: ['grok-4.6']}};
  return g;
}

test('Grok runs without its cross-session memory, and an older Grok that refuses the flag still answers', async () => {
  const g = grok();
  const runs: string[][] = [];
  g.attempt = async (_id: string, args: string[]) => { runs.push(args); return runs.length === 1 ? {code: 2, out: '', err: "error: unexpected argument '--no-memory' found\n\nUsage: grok --no-memory --tools <TOOLS>"} : answered; };
  await g.run('t1', 'hi', 'grok:grok-4.6', () => {});
  assert.ok(runs[0].includes('--no-memory'));
  assert.ok(!runs[1].includes('--no-memory'));
  assert.equal(g.noToolList, false, 'only the refused flag is dropped');
  await g.run('t2', 'hi', 'grok:grok-4.6', () => {});
  assert.ok(!runs[2].includes('--no-memory'), 'remembered for later answers');
});

test('a Grok run that fails at once on a sign-in being renewed is run again before the person is told', async () => {
  const g = grok();
  let n = 0;
  g.attempt = async () => (++n === 1 ? failed('401 Unauthorized') : answered);
  const events: any[] = [];
  await g.run('t1', 'hi', 'grok:grok-4.6', (e: any) => events.push(e));
  assert.equal(n, 2);
  assert.ok(events.some((e) => e.type === 'delta' && e.text === 'Hello.'));
});

test('an empty plan is not run again, and a dropped connection twice over is a transient failure', async () => {
  const g = grok();
  let n = 0;
  g.attempt = async () => { n++; return failed('Rate limit exceeded for your plan'); };
  await assert.rejects(g.run('t1', 'hi', 'grok:grok-4.6', () => {}), UsageLimit);
  assert.equal(n, 1);
  n = 0;
  g.attempt = async () => { n++; return failed('connection reset by peer'); };
  await assert.rejects(g.run('t2', 'hi', 'grok:grok-4.6', () => {}), Transient);
  assert.equal(n, 2);
  // A run that already showed text is never run again unseen.
  n = 0;
  g.attempt = async () => { n++; return {...failed('connection reset by peer'), shown: true}; };
  await assert.rejects(g.run('t3', 'hi', 'grok:grok-4.6', () => {}), (error: Error) => !(error instanceof Transient));
  assert.equal(n, 1);
});

test('no Grok check starts beside a running answer when one is known', async () => {
  const g = grok();
  g.statusCache.at = Date.now() - 60_000;
  let checks = 0;
  g.readStatus = async () => { checks++; return g.statusCache.value; };
  g.active.set('running', {kill() {}});
  assert.equal((await g.status()).connected, true);
  g.prepare(true);
  assert.equal(checks, 0);
  g.active.clear();
  await g.status();
  assert.equal(checks, 1);
});

const fixture = join(import.meta.dirname, 'fixtures', 'fake-antigravity.mjs');
class FakeAgent extends AntigravityProvider {
  constructor() { const root = mkdtempSync(join(tmpdir(), 'agy-')); super(root, new AntigravityEngine(root, fixture)); }
  async start(_server: string, env: NodeJS.ProcessEnv, cwd: string) { return spawn(process.execPath, [fixture], {cwd, env: {...env, FAKE_AGY: 'ok', ELECTRON_RUN_AS_NODE: ''}, stdio: 'pipe'}) as any; }
}
const wait = async (until: () => boolean, ms = 15_000) => { const end = Date.now() + ms; while (!until()) { if (Date.now() > end) throw Error('timed out'); await new Promise((r) => setTimeout(r, 50)); } };

test('Gemini’s spare session waits on the last answer’s model, and is opened again when its agent stops on its own', async () => {
  const p: any = new FakeAgent();
  const root = mkdtempSync(join(tmpdir(), 'agy-work-'));
  const chat = {system: 'RULES', workspace: {root}, native: async () => ({result: {}, pictures: []})};
  try {
    await p.run('11111111-1111-4111-8111-111111111111', 'Hi', 'antigravity:gemini-3.5-flash', () => {}, [], {id: 'a', resume: false}, 'low', chat);
    await wait(() => !!p.spare);
    const first = p.spare;
    const id = await first.session;
    assert.equal(first.live.sessions.get(id).model, 'gemini-3.5-flash', 'switched while it waits');
    assert.equal(first.live.sessions.get(id).effort, 'low');
    // The next message takes it and goes straight to its prompt.
    const events: any[] = [];
    await p.run('22222222-2222-4222-8222-222222222222', 'Hi', 'antigravity:gemini-3.5-flash', (e: any) => events.push(e), [], {id: 'b', resume: false}, 'low', chat);
    assert.ok(events.some((e) => e.type === 'stage' && e.stage === 'spare' && e.spare === true));
    await wait(() => !!p.spare);
    const live = p.spare.live;
    live.child.kill();
    await wait(() => !!p.spare && p.spare.live !== live);
    assert.equal(p.spare.live.acp.closed, false, 'a new agent holds the next spare');
  } finally { p.stop(); }
});
