import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {copyFile, mkdtemp, mkdir, readdir, readFile, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {CodexEngine, daily, newer, parseVersion, platformBuild} from '../../desktop/engines.ts';

test('versions compare numerically', () => {
  assert.deepEqual(parseVersion('codex-cli 0.160.0'), [0, 160, 0]);
  assert.equal(newer('0.160.0', '0.155.1'), true);
  assert.equal(newer('0.99.0', '0.155.1'), false);
  assert.equal(newer('0.160.0', '0.160.0'), false);
  assert.equal(newer('1.0.0', ''), true);
});

test('the Windows build is read from the official package manifest only', () => {
  const manifest = {optionalDependencies: {'@openai/codex-win32-x64': 'npm:@openai/codex@0.160.0-win32-x64', '@openai/codex-win32-arm64': 'npm:@openai/codex@0.160.0-win32-arm64'}};
  assert.equal(platformBuild(manifest, 'x64'), '0.160.0-win32-x64');
  assert.equal(platformBuild(manifest, 'arm64'), '0.160.0-win32-arm64');
  assert.equal(platformBuild({optionalDependencies: {'@openai/codex-win32-x64': 'npm:evil@1.0.0-win32-x64'}}, 'x64'), null);
  assert.equal(platformBuild({}, 'x64'), null);
});

test('a downloaded Codex is used only while it is newer than the one shipped with Clem', async () => {
  const root = await mkdtemp(join(tmpdir(), 'clem-engines-'));
  try {
    for (const version of ['0.150.0', '0.160.0']) {
      await mkdir(join(root, 'engines', 'codex', version, 'bin'), {recursive: true});
      await writeFile(join(root, 'engines', 'codex', version, 'bin', 'codex.exe'), '');
    }
    const engine: any = new CodexEngine('bundled.exe', root);
    engine.bundledVersion = '0.155.1'; engine.pick();
    assert.equal(engine.executable(), join(root, 'engines', 'codex', '0.160.0', 'bin', 'codex.exe'));
    engine.bundledVersion = '0.170.0'; engine.pick();
    assert.equal(engine.executable(), 'bundled.exe');
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('daily updates run once a day', async () => {
  const root = await mkdtemp(join(tmpdir(), 'clem-engines-'));
  try {
    let runs = 0;
    assert.equal(await daily(root, 'grok', async () => { runs++; }), true);
    assert.equal(await daily(root, 'grok', async () => { runs++; }), false);
    assert.equal(runs, 1);
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('a damaged stamp file does not stop the daily check for good', async () => {
  const root = await mkdtemp(join(tmpdir(), 'clem-engines-'));
  try {
    await mkdir(join(root, 'engines'), {recursive: true});
    await writeFile(join(root, 'engines', 'tool-checked.json'), '{"at": 17');
    let runs = 0;
    await daily(root, 'tool', async () => { runs++; });
    assert.equal(runs, 1, 'the check runs instead of throwing');
    await daily(root, 'tool', async () => { runs++; });
    assert.equal(runs, 1, 'and its fresh stamp holds for the day');
  } finally { await rm(root, {recursive: true, force: true}); }
});

/** Downloaded builds (the program is any file) in a fresh folder, and what is left in it. */
async function builds(...versions: string[]) {
  const root = await mkdtemp(join(tmpdir(), 'clem-engines-')), at = join(root, 'engines', 'codex');
  const add = async (...names: string[]) => { for (const name of names) { await mkdir(join(at, name, 'bin'), {recursive: true}); await writeFile(join(at, name, 'bin', 'codex.exe'), ''); } };
  await add(...versions);
  return {root, at, add, left: async () => (await readdir(at)).sort(), remove: () => rm(root, {recursive: true, force: true})};
}
const until = async (done: () => Promise<boolean>) => { for (let i = 0; i < 200 && !await done(); i++) await new Promise((r) => setTimeout(r, 25)); };

test('starting Clem leaves one downloaded Codex: the newest, without older builds or an unfinished download', async () => {
  const disk = await builds('0.99.0', '0.150.0', '0.160.0', '.staging-0.170.0');
  try {
    await writeFile(join(disk.at, 'checked.json'), '{"at":1}');
    const engine = new CodexEngine('bundled.exe', disk.root);
    await until(async () => (await disk.left()).length <= 2);
    assert.deepEqual(await disk.left(), ['0.160.0', 'checked.json']);
    assert.equal(engine.executable(), join(disk.at, '0.160.0', 'bin', 'codex.exe'));
  } finally { await disk.remove(); }
});

test('an update leaves the new Codex and the one it replaced, which a chat may still be using', {skip: process.platform !== 'win32' && 'Clem downloads Codex on Windows only'}, async () => {
  // Any small program that says its version stands in for Codex: Windows' own tar, packed the way the package is.
  const program = join(process.env.SystemRoot!, 'System32', 'tar.exe');
  const version = parseVersion(execFileSync(program, ['--version'], {encoding: 'utf8'}))!.join('.');
  const triple = process.arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc';
  const disk = await builds('0.0.3'), realFetch = globalThis.fetch;
  try {
    const engine = new CodexEngine('bundled.exe', disk.root);
    const using = engine.executable();
    await disk.add('0.0.1', '0.0.2');
    const pack = join(disk.root, 'pack'), bin = join(pack, 'package', 'vendor', triple, 'bin');
    await mkdir(bin, {recursive: true});
    await copyFile(program, join(bin, 'codex.exe'));
    execFileSync(program, ['-czf', join(disk.root, 'codex.tgz'), '-C', pack, 'package']);
    const archive = await readFile(join(disk.root, 'codex.tgz'));
    const build = `${version}-win32-${process.arch}`;
    globalThis.fetch = (async (input: any) => {
      const url = String(input);
      if (url.endsWith('/latest')) return Response.json({optionalDependencies: {[`@openai/codex-win32-${process.arch}`]: `npm:@openai/codex@${build}`}});
      if (url.endsWith('/' + build)) return Response.json({dist: {tarball: 'https://registry.npmjs.org/@openai/codex/-/codex.tgz', integrity: 'sha512-' + createHash('sha512').update(archive).digest('base64')}});
      if (url.endsWith('/codex.tgz')) return new Response(archive);
      throw Error('unexpected request ' + url);
    }) as typeof fetch;
    assert.equal(await engine.update(true), true);
    assert.deepEqual(await disk.left(), ['0.0.3', version, 'checked.json'].sort());
    assert.ok(existsSync(using));
    assert.equal(engine.executable(), join(disk.at, version, 'bin', 'codex.exe'));
  } finally { globalThis.fetch = realFetch; await disk.remove(); }
});
