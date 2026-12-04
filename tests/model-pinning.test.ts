/**
 * Harness and model pinned at hire (ADR-0014), driven through the real binary.
 *
 * An actor's harness and model are chosen when it is hired and recorded on the
 * ACTOR_HIRED entry. The Charter seat lists the harness/model pairs allowed.
 *
 * Attribution: Steve Krisjanovs, Cordfuse
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/politik.js', import.meta.url));

const run = (args: readonly string[]): Promise<{ code: number; out: string }> =>
  new Promise((resolve) => {
    const child = spawn('node', [BIN, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += String(d); });
    child.stderr.on('data', (d) => { out += String(d); });
    child.on('close', (code) => resolve({ code: code ?? 0, out }));
  });

/** Scaffold, optionally give the OPERATOR seat an allow list, then open the session. */
const open = async (allow?: readonly string[]): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'politik-pin-'));
  await run(['scaffold', '--dir', dir, '--quorum', '1', '--owner-confirmation', 'off']);
  if (allow !== undefined) {
    const path = join(dir, 'CHARTER.md');
    const charter = (await readFile(path, 'utf8'))
      .replace(/^    allow: \[\].*$/m, `    allow:\n${allow.map((a) => `      - ${a}`).join('\n')}`);
    await writeFile(path, charter, 'utf8');
  }
  await run(['init', '--charter', join(dir, 'CHARTER.md'), '--owner', 'steve', '--dir', dir]);
  return dir;
};

const hire = (dir: string, extra: readonly string[]) =>
  run(['actor', 'hire', '--dir', dir, '--actor', 'steve', '--role', 'AUTHORITY',
    '--subject', 'op-1', '--seat', 'OPERATOR', ...extra]);

const log = (dir: string) => readFile(join(dir, 'LOG.md'), 'utf8');

describe('hire records the harness and model', () => {
  it('records both on the hire entry', async () => {
    const dir = await open();
    try {
      const r = await hire(dir, ['--harness', 'codex-cli', '--model', 'gpt-5.5']);
      assert.equal(r.code, 0, r.out);
      const doc = await log(dir);
      assert.match(doc, /\*\*Harness:\*\* codex-cli/);
      assert.match(doc, /\*\*Model:\*\* gpt-5\.5/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('records the harness default when no model is pinned', async () => {
    const dir = await open();
    try {
      await hire(dir, ['--harness', 'claude-code']);
      assert.match(await log(dir), /\*\*Model:\*\* \(harness default\)/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('a human hire carries neither', async () => {
    const dir = await open();
    try {
      await hire(dir, []);
      const doc = await log(dir);
      assert.doesNotMatch(doc, /\*\*Harness:\*\*/);
      assert.doesNotMatch(doc, /\*\*Model:\*\*/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('refuses a model without a harness', async () => {
    const dir = await open();
    try {
      const r = await hire(dir, ['--model', 'gpt-5.5']);
      assert.notEqual(r.code, 0);
      assert.match(r.out, /a model needs a harness/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('refuses a model on a harness with no known model flag', async () => {
    const dir = await open();
    try {
      const r = await hire(dir, ['--harness', 'goose', '--model', 'x']);
      assert.notEqual(r.code, 0);
      assert.match(r.out, /no known model flag/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});

describe('the Charter seat allows harness and model pairs', () => {
  const PAIRS = ['{ harness: claude-code, model: claude-haiku-5-5 }', '{ harness: codex-cli, model: gpt-6-luna }'];

  it('accepts an allowed pair', async () => {
    const dir = await open(PAIRS);
    try {
      const r = await hire(dir, ['--harness', 'codex-cli', '--model', 'gpt-6-luna']);
      assert.equal(r.code, 0, r.out);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('refuses a harness the seat does not list', async () => {
    const dir = await open(PAIRS);
    try {
      const r = await hire(dir, ['--harness', 'gemini-cli', '--model', 'gpt-6-luna']);
      assert.notEqual(r.code, 0);
      assert.match(r.out, /does not allow gemini-cli \+ gpt-6-luna/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('refuses an allowed harness paired with another harness\'s model', async () => {
    const dir = await open(PAIRS);
    try {
      const r = await hire(dir, ['--harness', 'claude-code', '--model', 'gpt-6-luna']);
      assert.notEqual(r.code, 0);
      assert.match(r.out, /does not allow claude-code \+ gpt-6-luna/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('refuses the harness default when the pair names a model', async () => {
    const dir = await open(PAIRS);
    try {
      const r = await hire(dir, ['--harness', 'claude-code']);
      assert.notEqual(r.code, 0);
      assert.match(r.out, /claude-code \+ its default model/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('a pair without a model allows that harness with any model', async () => {
    const dir = await open(['{ harness: claude-code }']);
    try {
      assert.equal((await hire(dir, ['--harness', 'claude-code', '--model', 'claude-opus-5-5'])).code, 0);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});

describe('run uses the hire', () => {
  it('refuses an actor that was never hired', async () => {
    const dir = await open();
    try {
      const r = await run(['run', '--dir', dir, '--actor', 'op-9', '--task', 'x']);
      assert.notEqual(r.code, 0);
      assert.match(r.out, /holds no seat/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('refuses a human seat', async () => {
    const dir = await open();
    try {
      await hire(dir, []);
      const r = await run(['run', '--dir', dir, '--actor', 'op-1', '--task', 'x']);
      assert.notEqual(r.code, 0);
      assert.match(r.out, /hired without a harness/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('refuses a --harness that differs from the hire', async () => {
    const dir = await open();
    try {
      await hire(dir, ['--harness', 'claude-code']);
      const r = await run(['run', '--dir', dir, '--actor', 'op-1', '--harness', 'codex-cli', '--task', 'x']);
      assert.notEqual(r.code, 0);
      assert.match(r.out, /hired on claude-code, not codex-cli/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});
