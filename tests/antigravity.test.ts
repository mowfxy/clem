import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync, mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {isAbsolute, join} from 'node:path';
import {AntigravityProvider, antigravityModels, antigravityUsage, antigravityVideoPath, antigravityVideoProblem, antigravityWatches, googleSignInUrl, parseAntigravityLevels, parseAntigravityModels, parseUsageReport, replyProblem, ANTIGRAVITY_TOOLS, ANTIGRAVITY_FOLDER_TOOLS, ANTIGRAVITY_VIDEO_BYTES, ANTIGRAVITY_VIDEO_SECONDS} from '../desktop/antigravity.ts';
import {AntigravityEngine, antigravityRelease} from '../desktop/antigravity-engine.ts';
import {Transient, UsageLimit} from '../desktop/kinetra-turn.ts';
import {wellFormed} from '../desktop/well-formed.ts';

const fixture = join(import.meta.dirname, 'fixtures', 'fake-antigravity.mjs');
// Runs the fake agent (tests/fixtures/fake-antigravity.mjs) through node instead of Google's agy_acp_server.exe.
class FakeAgent extends AntigravityProvider {
  mode: string;
  constructor(mode = 'ok') { const root = mkdtempSync(join(tmpdir(), 'agy-')); super(root, new AntigravityEngine(root, fixture)); this.mode = mode; }
  async start(_server: string, env: NodeJS.ProcessEnv, cwd: string) { return spawn(process.execPath, [fixture], {cwd, env: {...env, FAKE_AGY: this.mode, ELECTRON_RUN_AS_NODE: ''}, stdio: 'pipe'}) as any; }
  async prompts() { return (await (this as any).live).acp.request('_test/prompts', {}); }
}
const answer = async (p: AntigravityProvider, prompt: string, model = 'antigravity:gemini-3.1-pro', extra: {session?: {id: string; resume: boolean}; effort?: string; options?: any; images?: string[]} = {}) => {
  const events: any[] = [];
  await p.run('11111111-1111-4111-8111-111111111111', prompt, model, (e) => events.push(e), extra.images, extra.session, extra.effort, extra.options);
  return events;
};

test('Google’s release is taken from the ACP registry only when it is Google’s own Windows download', () => {
  const manifest = {id: 'antigravity-acp', version: '1.4.1', distribution: {binary: {'windows-x86_64': {archive: 'https://dl.google.com/agy-extensions/releases/windows/agy-acp-server-1.4.1-windows-x86_64.zip'}, 'windows-aarch64': {archive: 'https://dl.google.com/agy-extensions/releases/windows/agy-acp-server-1.4.1-windows-arm64.zip'}}}};
  assert.deepEqual(antigravityRelease(manifest, 'x64'), {version: '1.4.1', url: manifest.distribution.binary['windows-x86_64'].archive});
  assert.equal(antigravityRelease(manifest, 'arm64')?.version, '1.4.1');
  // Another host, another version than listed, another agent: nothing is downloaded.
  assert.equal(antigravityRelease({...manifest, distribution: {binary: {'windows-x86_64': {archive: 'https://example.com/agy-acp-server-1.4.1-windows-x86_64.zip'}}}}, 'x64'), null);
  assert.equal(antigravityRelease({...manifest, version: '1.5.0'}, 'x64'), null);
  assert.equal(antigravityRelease({...manifest, id: 'other'}, 'x64'), null);
});

test('models, thinking levels, plan usage and failed turns are read from the agent’s own formats', () => {
  const setup = {configOptions: [{id: 'model', category: 'model', type: 'select', currentValue: 'gemini-3.1-pro', options: [{value: 'gemini-3.1-pro', name: 'Gemini 3.1 Pro'}, {group: 'Other', options: [{value: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6'}]}]}]};
  assert.deepEqual(parseAntigravityModels(setup), {models: [{id: 'gemini-3.1-pro', name: 'Gemini 3.1 Pro'}, {id: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6'}], current: 'gemini-3.1-pro'});
  assert.deepEqual(parseAntigravityModels({models: {currentModelId: 'a', availableModels: [{modelId: 'a', name: 'A'}]}}), {models: [{id: 'a', name: 'A'}], current: 'a'});
  assert.deepEqual(parseAntigravityLevels([{id: 'thinking_level', category: 'thought_level', type: 'select', currentValue: 'high', options: [{value: 'xhigh'}, {value: 'low'}, {value: 'high'}]}]), {levels: ['low', 'high', 'xhigh'], current: 'high'});
  const listed = antigravityModels({models: [{id: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6'}, {id: 'gemini-3.1-pro', name: 'Gemini 3.1 Pro'}], defaultModel: 'gemini-3.1-pro', efforts: {'gemini-3.1-pro': {levels: ['low', 'high'], default: 'high'}}});
  assert.deepEqual(listed.map((m) => [m.id, m.provider, m.defaultReasoningEffort]), [['antigravity:gemini-3.1-pro', 'Google', 'high'], ['antigravity:claude-sonnet-4-6', 'Google', '']]);
  const report = parseUsageReport('### Session Usage\n- **Session total:** 1,500 tokens (prompt: 1,200, completion: 200, thinking: 100, cached: 800)\n\n### Quota Limits\n- **Gemini Models**\n  - **5-hour Limit:** 80% remaining (resets Oct 02, 2026, 10:00 UTC)\n  - **Weekly Limit:** 91% remaining (resets Oct 05, 2026)\n- **Claude and GPT models**\n  - **Weekly Limit:** 100% remaining\n');
  assert.deepEqual(report.tokens, {prompt: 1200, completion: 200, thinking: 100, cached: 800, total: 1500});
  assert.equal(report.quotas.length, 3);
  assert.deepEqual(antigravityUsage(report.quotas), {rateLimits: {primary: {usedPercent: 20, windowDurationMins: 300, resetsAt: Date.UTC(2026, 9, 2, 10, 0) / 1000}, secondary: {usedPercent: 9, windowDurationMins: 10080, resetsAt: Date.UTC(2026, 9, 5) / 1000}}});
  assert.equal(replyProblem('Usage Limit Reached\n\nYou have reached your current quota for this period. Your quota resets in 2 hours.')?.kind, 'limit');
  assert.ok(replyProblem('Usage Limit Reached\n\nYour quota resets in 2 hours.')!.resetsAt! > Date.now() + 7_000_000);
  assert.equal(replyProblem('Agent execution error: 503 UNAVAILABLE')?.kind, 'transient');
  assert.equal(replyProblem('Agent connection was lost and could not be re-established: x')?.kind, 'transient');
  assert.equal(replyProblem('Here is your answer.'), null);
  // An unknown model error is retried, and says the agent's own reason.
  const odd = replyProblem('Agent execution error: MALFORMED_FUNCTION_CALL\nmore');
  assert.equal(odd?.kind, 'transient');
  assert.match(odd!.message, /\(MALFORMED_FUNCTION_CALL\)/);
  // Only Google's own sign-in page, returning to this PC, is ever opened.
  assert.ok(googleSignInUrl('https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=http%3A%2F%2F127.0.0.1%3A57464%2F&state=s'));
  assert.equal(googleSignInUrl('https://accounts.google.com.evil.example/o/oauth2/v2/auth?redirect_uri=http%3A%2F%2F127.0.0.1%3A57464%2F'), null);
  assert.equal(googleSignInUrl('https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=https%3A%2F%2Fexample.com%2F'), null);
});

test('status: signed in with the account’s models, thinking levels, plan and usage', async () => {
  const p = new FakeAgent('ok');
  try {
    const s = await p.status(true);
    assert.equal(s.installed, true); assert.equal(s.connected, true);
    assert.deepEqual(s.models.map((m) => m.id), ['gemini-3.1-pro', 'gemini-3.5-flash', 'claude-sonnet-4-6']);
    assert.equal(s.defaultModel, 'gemini-3.1-pro');
    assert.deepEqual(s.efforts, {'gemini-3.1-pro': {levels: ['low', 'high'], default: 'high'}, 'gemini-3.5-flash': {levels: ['low', 'high'], default: 'high'}});
    assert.equal(s.plan, 'Google AI Pro');
    assert.equal(s.usage?.rateLimits?.primary?.usedPercent, 20);
  } finally { p.stop(); }
});

test('reading the models again reuses the probe session: no new session (and helper process) every few minutes', async () => {
  const p = new FakeAgent('ok');
  try {
    const first = await p.status(true);
    const live = await (p as any).live;
    const opened = live.opened;
    (p as any).modelsAt = 0;
    const again = await p.status(true);
    assert.equal(live.opened, opened);
    assert.deepEqual(again.models, first.models);
    assert.equal(again.defaultModel, first.defaultModel);
    assert.deepEqual(again.efforts, first.efforts);
  } finally { p.stop(); }
});

test('after a restart the last chat’s session is reopened ahead once, and its next message goes straight in', async () => {
  const p = new FakeAgent('ok'), id = '22222222-2222-4222-8222-222222222222', agent = '00000000-0000-4000-8000-000000000077';
  const root = mkdtempSync(join(tmpdir(), 'agy-work-'));
  const native = async () => ({result: {}, pictures: []});
  const spec = {cwd: root, system: 'rules', folder: true, native: true};
  try {
    p.adopt(id, agent);
    await p.status(true);
    const live = await (p as any).live, asked: any[] = [], request = live.acp.request.bind(live.acp);
    live.acp.request = (method: string, params: any, ms: number) => { if (method === 'session/resume') asked.push(params); return request(method, params, ms); };
    p.prepare(true, spec, id); p.prepare(true, spec, id);
    // The message arrives while it is being reopened: it waits for that one instead of opening a second.
    await answer(p, 'Go on', undefined, {session: {id, resume: true}, options: {system: 'rules', workspace: {root}, native}});
    await answer(p, 'And on', undefined, {session: {id, resume: true}, options: {system: 'rules', workspace: {root}, native}});
    assert.deepEqual(asked.map((a) => a.sessionId), [agent]);
    // Reopened as the message itself would have.
    const alone = new FakeAgent('ok');
    try {
      alone.adopt(id, agent); await alone.status(true);
      const other = await (alone as any).live, ask = other.acp.request.bind(other.acp);
      other.acp.request = (method: string, params: any, ms: number) => { if (method === 'session/resume') asked.push(params); return ask(method, params, ms); };
      await answer(alone, 'Go on', undefined, {session: {id, resume: true}, options: {system: 'rules', workspace: {root}, native}});
    } finally { alone.stop(); }
    const same = (a: any) => JSON.stringify(a).replace(/:\d{4,5}\/mcp/g, '').replace(/[0-9a-f]{64}/g, 'TOKEN');
    assert.equal(asked.length, 2);
    assert.equal(same(asked[0]), same(asked[1]));
  } finally { p.stop(); }
});

test('reading the account neither keeps an idle agent running nor makes one stay as long as a message does', async (t) => {
  t.mock.timers.enable({apis: ['setTimeout', 'Date'], now: Date.now()});
  const minutes = async (n: number) => { for (let i = 0; i < n; i++) t.mock.timers.tick(60_000); await new Promise((done) => setImmediate(done)); };
  const p = new FakeAgent('ok');
  try {
    // Settings read the account while no agent ran: the one started for it closes within minutes.
    await p.status(true);
    const first = await (p as any).live;
    await minutes(4);
    assert.equal(first.killed, true);
    await new Promise((done) => first.child.on('close', done));
    // A message keeps it for the usual while, and looking at Settings meanwhile does not add to that.
    await answer(p, 'Hi');
    const second = await (p as any).live;
    for (let i = 0; i < 5; i++) { await minutes(10); await p.status(true); }
    assert.equal(second.killed, undefined);
    await minutes(6);
    assert.equal(second.killed, true);
  } finally { p.stop(); }
});

test('signed out: the check says so at once and never opens a sign-in page', async () => {
  const p = new FakeAgent('signed-out');
  try {
    const s = await p.status(true);
    assert.equal(s.installed, true); assert.equal(s.connected, false); assert.equal(s.error, undefined);
    let opened = '';
    await p.login((url) => { opened = url; });
    for (let i = 0; i < 100 && !opened; i++) await new Promise((r) => setTimeout(r, 50));
    assert.match(opened, /^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?/);
  } finally { p.stop(); }
});

test('not installed: the status says so', async () => {
  const root = mkdtempSync(join(tmpdir(), 'agy-'));
  const p = new AntigravityProvider(root, new AntigravityEngine(root, join(root, 'missing.exe')));
  assert.deepEqual(await p.status(true), {installed: false, connected: false, models: []});
});

test('half of an emoji (text cut mid-character) never reaches the agent, which fails a request carrying one', async () => {
  const p = new FakeAgent('ok');
  try {
    const events = await answer(p, 'Notes cut here \ud83d', 'antigravity:gemini-3.1-pro', {options: {system: 'CLEM RULES \ude00 end'}});
    assert.equal(events.filter((e) => e.type === 'delta').map((e) => e.text).join(''), 'Hello from gemini-3.1-pro.');
    const [sent] = await p.prompts();
    assert.match(sent.text, /Notes cut here �/);
    assert.match(sent.system, /^CLEM RULES � end/);
    // Whole emoji pass untouched.
    assert.equal(wellFormed('', 'ok 😀'), 'ok 😀');
  } finally { p.stop(); }
});

test('an answer streams, picks the model and thinking level, and carries Clem’s rules and tool list', async () => {
  const p = new FakeAgent('ok');
  try {
    const events = await answer(p, 'Hi', 'antigravity:gemini-3.5-flash', {effort: 'low', options: {system: 'CLEM RULES'}});
    assert.equal(events.filter((e) => e.type === 'delta').map((e) => e.text).join(''), 'Hello from gemini-3.5-flash at low.');
    assert.ok(events.some((e) => e.type === 'partial' && e.text === 'Hello ' && e.fresh));
    assert.ok(events.some((e) => e.type === 'status' && e.text === 'Thinking it through…'));
    assert.ok(events.some((e) => e.type === 'context' && e.tokens === 4321));
    assert.equal(events.at(-1).type, 'done');
    const [sent] = await p.prompts();
    assert.match(sent.system, /^CLEM RULES/);
    assert.deepEqual(sent.tools, ANTIGRAVITY_TOOLS);
    // A level the model does not list is left to the agent's default rather than failing the request.
    const other = await answer(p, 'Hi', 'antigravity:claude-sonnet-4-6', {effort: 'low'});
    assert.equal(other.filter((e) => e.type === 'delta').map((e) => e.text).join(''), 'Hello from claude-sonnet-4-6.');
    await assert.rejects(answer(p, 'Hi', 'antigravity:not-a-model'), /not available on your plan/);
  } finally { p.stop(); }
});

test('the reply is what the agent writes after its last tool, and tool steps are counted', async () => {
  const p = new FakeAgent('tools');
  try {
    const events = await answer(p, 'Read my notes');
    assert.equal(events.filter((e) => e.type === 'delta').map((e) => e.text).join(''), 'Hello from gemini-3.1-pro.');
    assert.ok(events.some((e) => e.type === 'status' && /^Reading .*notes\.md…$/.test(e.text)));
    assert.deepEqual(events.find((e) => e.type === 'toolsteps'), {id: '11111111-1111-4111-8111-111111111111', type: 'toolsteps', steps: 1, calls: 1});
  } finally { p.stop(); }
});

test('permissions follow the answer’s rules: no writing outside the folder, no commands, never trusting a folder', async () => {
  const p = new FakeAgent('permission');
  try {
    const folder = mkdtempSync(join(tmpdir(), 'agy-work-'));
    const events = await answer(p, 'Edit', 'antigravity:gemini-3.1-pro', {options: {workspace: {root: folder}}});
    assert.equal(events.filter((e) => e.type === 'delta').map((e) => e.text).join(''), 'outside=deny shell=deny web=allow trust=deny');
    assert.deepEqual((await p.prompts())[0].tools, ANTIGRAVITY_FOLDER_TOOLS);
  } finally { p.stop(); }
});

test('an exhausted plan is a usage limit, so Clem can move to another account', async () => {
  const p = new FakeAgent('limit');
  try {
    await assert.rejects(answer(p, 'Hi'), (error: unknown) => error instanceof UsageLimit && !!(error as UsageLimit).resetsAt);
  } finally { p.stop(); }
});

test('an agent failing with its own "Internal error" is replaced: the person sees the reason, and the retry runs on a fresh agent', async () => {
  const p = new FakeAgent('internal');
  const warned: string[] = [];
  const warn = console.warn;
  console.warn = (...args: unknown[]) => { warned.push(args.join(' ')); };
  try {
    const stuck = await (p as any).ready();
    await assert.rejects(answer(p, 'Hi', undefined, {session: {id: '22222222-2222-4222-8222-222222222222', resume: false}}), (error: unknown) =>
      error instanceof Transient && /Internal error/.test(error.message) && error.note === 'Gemini hit an error (Internal error); restarting it and trying again…');
    // What the agent wrote just before failing is in the log, to see why next time.
    assert.ok(warned.some((line) => /prompt failed: Internal error/.test(line) && /lost its language server/.test(line)));
    // The next try (main.ts steady) starts a fresh agent, which answers.
    const events = await answer(p, 'Hi', undefined, {session: {id: '33333333-3333-4333-8333-333333333333', resume: false}});
    assert.equal(events.filter((e) => e.type === 'delta').map((e) => e.text).join(''), 'Hello from gemini-3.1-pro.');
    assert.notEqual(await (p as any).ready(), stuck);
    // The stuck agent (and the helpers it started) is ended once no answer uses it.
    assert.equal(stuck.killed, true);
  } finally { console.warn = warn; p.stop(); }
});

for (const ahead of [false, true]) test(`an agent that cannot open a conversation is replaced too, and the message is tried again (${ahead ? 'the conversation opened ahead' : 'a new conversation'})`, async () => {
  const p = new FakeAgent('stuck');
  const warned: string[] = [];
  const warn = console.warn;
  console.warn = (...args: unknown[]) => { warned.push(args.join(' ')); };
  try {
    await p.status();
    const stuck = await (p as any).ready();
    const requests: string[] = [];
    const request = stuck.acp.request.bind(stuck.acp);
    stuck.acp.request = (method: string, ...rest: any[]) => { requests.push(method); return request(method, ...rest); };
    const options = {workspace: {root: mkdtempSync(join(tmpdir(), 'agy-work-'))}};
    if (ahead) { (p as any).fillSpare({cwd: options.workspace.root, system: undefined, folder: true, native: false}); await new Promise((done) => setTimeout(done, 20)); assert.ok((p as any).spare); }
    await assert.rejects(answer(p, 'Hi', undefined, {options}), (error: unknown) =>
      error instanceof Transient && /could not complete this request \(Internal error\)/.test(error.message) && error.note === 'Gemini hit an error (Internal error); restarting it and trying again…');
    assert.ok(warned.some((line) => /opening a conversation failed: Internal error/.test(line) && /could not open a conversation/.test(line)));
    // The stuck agent is asked once, not a second time after the conversation opened ahead failed.
    assert.equal(requests.filter((method) => method === 'session/new').length, 1);
    const events = await answer(p, 'Hi', undefined, {options});
    assert.equal(events.filter((e) => e.type === 'delta').map((e) => e.text).join(''), 'Hello from gemini-3.1-pro.');
    assert.equal(stuck.killed, true);
  } finally { console.warn = warn; p.stop(); }
});

test('a stream Google breaks off partway is carried on in the same conversation, and its error is never the answer', async () => {
  const p = new FakeAgent('cut');
  try {
    const events = await answer(p, 'Solve the sheet');
    assert.equal(events.filter((e) => e.type === 'delta').map((e) => e.text).join(''), 'The whole answer.');
    assert.ok(!events.some((e) => /invalid argument/i.test(e.text || '')), 'the error never reaches the screen');
    assert.equal(events.filter((e) => e.type === 'retract').length, 1, 'the half reply leaves the screen');
    assert.ok(events.some((e) => e.type === 'status' && /picking up where it stopped/.test(e.text)));
    const sent = await p.prompts();
    assert.equal(sent.length, 2);
    assert.match(sent[1].text, /Carry on from where you stopped/);
    assert.ok(sent.every((r: any) => !r.resumed));
  } finally { p.stop(); }
});

test('a stream that keeps breaking off is a passing failure with the reason, never an answer', async () => {
  const p = new FakeAgent('cut-off');
  try {
    await assert.rejects(answer(p, 'Solve the sheet'), (error: unknown) => error instanceof Transient && /could not complete this request \(Request contains an invalid argument\)/.test(error.message));
    assert.equal((await p.prompts()).length, 3);
  } finally { p.stop(); }
});

test('Google’s bare errors are told apart from an answer that talks about them', () => {
  assert.equal(replyProblem('Request contains an invalid argument.')?.kind, 'transient');
  assert.equal(replyProblem('Error 400, Message: Request contains an invalid argument., Status: INVALID_ARGUMENT, Details: []')?.kind, 'transient');
  assert.equal(replyProblem('Error 503, Message: The model is overloaded. Please try again later., Status: UNAVAILABLE, Details: []')?.note, 'Gemini is busy; trying again in a moment…');
  assert.equal(replyProblem('Resource has been exhausted (e.g. check quota).')?.kind, 'limit');
  assert.equal(replyProblem('Request contains an invalid argument. means the API rejected a field you sent.'), null);
  assert.equal(replyProblem('Internal error encountered.\n\nThat message comes from Google; here is how to fix it.'), null);
});

test('every retried Gemini failure says what happened, not just "busy"', () => {
  assert.equal(replyProblem('Agent execution error: UNAVAILABLE: model overloaded')?.note, 'Gemini is busy; trying again in a moment…');
  assert.equal(replyProblem('Agent connection was lost. Retrying did not help.')?.note, 'Gemini lost its connection to Google; trying again…');
  assert.equal(replyProblem('Agent execution error: malformed function call\nat step 3')?.note, 'Gemini hit an error (malformed function call); trying again…');
});

test('a kept session goes on in the same agent session, and its tokens come from the agent’s /usage', async () => {
  const p = new FakeAgent('ok');
  try {
    await answer(p, 'First', 'antigravity:gemini-3.1-pro', {session: {id: 'chat-1', resume: false}});
    await answer(p, 'Second', 'antigravity:gemini-3.1-pro', {session: {id: 'chat-1', resume: true}});
    const sent = await p.prompts();
    assert.deepEqual(sent.map((x: any) => x.text), ['First', 'Second']);
    assert.deepEqual(await p.sessionTokens('chat-1'), {input: 400, cacheRead: 800, cacheWrite: 0, output: 300});
    // A session Clem never started cannot be resumed: the loop resends everything instead.
    await assert.rejects(answer(p, 'Third', 'antigravity:gemini-3.1-pro', {session: {id: 'unknown', resume: true}}), /no longer has this session/);
  } finally { p.stop(); }
});

test('pictures go as images and PDFs as attached files, each PDF once per session', async () => {
  const p = new FakeAgent('ok');
  try {
    const dir = mkdtempSync(join(tmpdir(), 'agy-pic-'));
    const picture = join(dir, 'a.png');
    writeFileSync(picture, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const pdf = {name: 'Week 3.pdf', data: new Uint8Array([0x25, 0x50, 0x44, 0x46])};
    await answer(p, 'Look', 'antigravity:gemini-3.1-pro', {images: [picture], session: {id: 'chat-2', resume: false}, options: {pdfs: [pdf]}});
    await answer(p, 'Again', 'antigravity:gemini-3.1-pro', {session: {id: 'chat-2', resume: true}, options: {pdfs: [pdf]}});
    const [first, second] = await p.prompts();
    assert.deepEqual(first.blocks.map((b: any) => b.type), ['text', 'image', 'resource_link']);
    assert.equal(first.blocks[1].mimeType, 'image/png');
    // A plain path: the agent turns a file:// address into "\C:\…", which it cannot open.
    assert.ok(isAbsolute(first.blocks[2].uri) && !first.blocks[2].uri.startsWith('file:'), first.blocks[2].uri);
    assert.match(first.blocks[2].uri, /Week 3\.pdf$/);
    assert.deepEqual(second.blocks.map((b: any) => b.type), ['text']);
  } finally { p.stop(); }
});

test('a video Gemini watches is saved in its folder for the turn, attached once per session, and removed after', async () => {
  const p = new FakeAgent('ok');
  try {
    const folder = mkdtempSync(join(tmpdir(), 'agy-video-'));
    let writes = 0;
    const video = {name: 'Lecture 4.mov', mime: 'video/quicktime', write: async (path: string) => { writes++; writeFileSync(path, Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70])); }};
    await answer(p, 'Summarise it', 'antigravity:gemini-3.1-pro', {session: {id: 'chat-v', resume: false}, options: {videos: [video], workspace: {root: folder}}});
    await answer(p, 'And the end?', 'antigravity:gemini-3.1-pro', {session: {id: 'chat-v', resume: true}, options: {videos: [video], workspace: {root: folder}}});
    const [first, second] = await p.prompts();
    assert.deepEqual(first.blocks.map((b: any) => b.type), ['text', 'resource_link']);
    assert.equal(first.blocks[1].mimeType, 'video/quicktime');
    assert.match(first.blocks[1].uri, /^file:\/\/.*\.videos-11111111-1111-4111-8111-111111111111\/1-Lecture%204\.mov$/);
    assert.match(first.blocks[0].text, /^Summarise it\n\nVIDEOS ATTACHED .*"Lecture 4\.mov" \(\.videos-.*\/1-Lecture 4\.mov\)\. Open each with view_file/);
    // The same turn's file is reused, and a kept session isn't handed the same video twice.
    assert.equal(writes, 1);
    assert.deepEqual(second.blocks.map((b: any) => b.type), ['text']);
    assert.equal(second.blocks[0].text, 'And the end?');
    const saved = join(folder, antigravityVideoPath('11111111-1111-4111-8111-111111111111', 0, video.name, video.mime));
    assert.ok(existsSync(saved));
    await p.dropVideos('11111111-1111-4111-8111-111111111111', folder);
    assert.ok(!existsSync(saved));
  } finally { p.stop(); }
});

test('only videos the agent can hand to Gemini, and that fit, go as the video itself', () => {
  assert.ok(antigravityWatches('video/mp4') && antigravityWatches('video/webm') && !antigravityWatches('video/x-matroska') && !antigravityWatches('audio/mpeg'));
  assert.equal(antigravityVideoProblem({mime: 'video/mp4', size: 20_000_000, durationSec: 600}), '');
  assert.match(antigravityVideoProblem({mime: 'video/mp4', size: ANTIGRAVITY_VIDEO_BYTES + 1}), /larger/);
  assert.match(antigravityVideoProblem({mime: 'video/mp4', size: 1000, durationSec: ANTIGRAVITY_VIDEO_SECONDS + 1}), /longer/);
  assert.match(antigravityVideoProblem({mime: 'video/mp4', size: 0}), /size/);
  assert.match(antigravityVideoProblem({mime: 'video/x-matroska', size: 1000}), /kind/);
  assert.equal(antigravityVideoPath('t', 1, 'a/b:c?.MP4', 'video/mp4'), '.videos-t/2-a_b_c_.mp4');
});

test('Kinetra is a native MCP tool of the session, reached over this answer’s own endpoint', async () => {
  const p = new FakeAgent('native');
  try {
    const calls: any[] = [];
    const events = await answer(p, 'Use Kinetra', 'antigravity:gemini-3.1-pro', {options: {native: async (request: any) => { calls.push(request); return {result: {guide: 'KINETRA GUIDE'}, pictures: []}; }}});
    assert.deepEqual(calls, [{action: 'help'}]);
    assert.match(events.filter((e) => e.type === 'delta').map((e) => e.text).join(''), /KINETRA GUIDE/);
    assert.ok(events.some((e) => e.type === 'status' && /Kinetra/.test(e.text)));
  } finally { p.stop(); }
});

test('a turn that ends right after a tool call is asked once for its reply, on the same conversation', async () => {
  const p = new FakeAgent('silent');
  try {
    const events = await answer(p, 'Tidy my notes');
    assert.equal(events.filter((e) => e.type === 'delta').map((e) => e.text).join(''), 'I tidied your notes.');
    assert.equal(events.at(-1).type, 'done');
    const result = await p.prompts();
    assert.equal(result.length, 2, 'the message, then one request for the reply');
    assert.match(result[1].text, /write your reply to the person/);
    assert.ok(result.every((r: any) => !r.resumed));
  } finally { p.stop(); }
});

test('an agent that stays silent when asked for its reply fails with a plain sentence, and is not asked again', async () => {
  const p = new FakeAgent('mute');
  try {
    await assert.rejects(answer(p, 'Tidy my notes'), (error: Error) => !(error instanceof Transient) && /ended without a reply/.test(error.message));
    assert.equal((await p.prompts()).length, 2);
  } finally { p.stop(); }
});
