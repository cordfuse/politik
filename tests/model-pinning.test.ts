/**
 * Model pinning at hire (ADR-0014), driven through the real binary.
 *
 * An actor's agent and model are chosen when it is hired and recorded on the
 * ACTOR_HIRED entry. The Charter seat says which agents and models are allowed.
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

/** Scaffold, optionally restrict the OPERATOR seat, then open the session. */
const open = async (seat?: { agents?: string; models?: string }): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'politik-pin-'));
  await run(['scaffold', '--dir', dir, '--quorum', '1', '--owner-confirmation', 'off']);
  if (seat !== undefined) {
    const path = join(dir, 'CHARTER.md');
    let charter = await readFile(path, 'utf8');
    if (seat.agents !== undefined) charter = charter.replace(/^    agents: \[\].*$/m, `    agents: ${seat.agents}`);
    if (seat.models !== undefined) charter = charter.replace(/^    models: \[\].*$/m, `    models: ${seat.models}`);
    await writeFile(path, charter, 'utf8');
  }
  await run(['init', '--charter', join(dir, 'CHARTER.md'), '--owner', 'steve', '--dir', dir]);
  return dir;
};

const hire = (dir: string, extra: readonly string[]) =>
  run(['actor', 'hire', '--dir', dir, '--actor', 'steve', '--role', 'AUTHORITY',
    '--subject', 'op-1', '--seat', 'OPERATOR', ...extra]);

const log = (dir: string) => readFile(join(dir, 'LOG.md'), 'utf8');

describe('hire records the agent and model', () => {
  it('records both on the hire entry', async () => {
    const dir = await open();
    try {
      const r = await hire(dir, ['--agent', 'codex-cli', '--model', 'gpt-5.5']);
      assert.equal(r.code, 0, r.out);
      const doc = await log(dir);
      assert.match(doc, /\*\*Agent:\*\* codex-cli/);
      assert.match(doc, /\*\*Model:\*\* gpt-5\.5/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('records the agent default when no model is pinned', async () => {
    const dir = await open();
    try {
      await hire(dir, ['--agent', 'claude-code']);
      assert.match(await log(dir), /\*\*Model:\*\* \(agent default\)/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('a human hire carries neither', async () => {
    const dir = await open();
    try {
      await hire(dir, []);
      const doc = await log(dir);
      assert.doesNotMatch(doc, /\*\*Agent:\*\*/);
      assert.doesNotMatch(doc, /\*\*Model:\*\*/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('refuses a model without an agent', async () => {
    const dir = await open();
    try {
      const r = await hire(dir, ['--model', 'gpt-5.5']);
      assert.notEqual(r.code, 0);
      assert.match(r.out, /a model needs an agent/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('refuses a model on an agent with no known model flag', async () => {
    const dir = await open();
    try {
      const r = await hire(dir, ['--agent', 'goose', '--model', 'x']);
      assert.notEqual(r.code, 0);
      assert.match(r.out, /no known model flag/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});

describe('the Charter seat constrains the hire', () => {
  it('refuses an agent the seat does not allow', async () => {
    const dir = await open({ agents: '[claude-code]' });
    try {
      const r = await hire(dir, ['--agent', 'codex-cli']);
      assert.notEqual(r.code, 0);
      assert.match(r.out, /does not allow agent codex-cli/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('refuses a model the seat does not allow', async () => {
    const dir = await open({ models: '[claude-opus-5-5]' });
    try {
      const r = await hire(dir, ['--agent', 'claude-code', '--model', 'claude-haiku-5-5']);
      assert.notEqual(r.code, 0);
      assert.match(r.out, /does not allow model claude-haiku-5-5/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('requires a pinned model when the seat lists models', async () => {
    const dir = await open({ models: '[claude-opus-5-5]' });
    try {
      const r = await hire(dir, ['--agent', 'claude-code']);
      assert.notEqual(r.code, 0);
      assert.match(r.out, /requires a pinned model/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('accepts an allowed agent and model', async () => {
    const dir = await open({ agents: '[claude-code, codex-cli]', models: '[claude-opus-5-5, gpt-5.5]' });
    try {
      const r = await hire(dir, ['--agent', 'codex-cli', '--model', 'gpt-5.5']);
      assert.equal(r.code, 0, r.out);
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
      assert.match(r.out, /hired without an agent/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('refuses an --agent that differs from the hire', async () => {
    const dir = await open();
    try {
      await hire(dir, ['--agent', 'claude-code']);
      const r = await run(['run', '--dir', dir, '--actor', 'op-1', '--agent', 'codex-cli', '--task', 'x']);
      assert.notEqual(r.code, 0);
      assert.match(r.out, /hired as claude-code, not codex-cli/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});
