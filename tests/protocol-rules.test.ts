/**
 * Protocol rules, end to end: each shipped protocol's distinguishing rules,
 * driven through the real binary.
 *
 * Attribution: Steve Krisjanovs, Cordfuse
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/politik.js', import.meta.url));

export const run = (args: readonly string[]): Promise<{ code: number; out: string }> =>
  new Promise((resolve) => {
    const child = spawn('node', [BIN, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += String(d); });
    child.stderr.on('data', (d) => { out += String(d); });
    child.on('close', (code) => resolve({ code: code ?? 0, out }));
  });

/** Open a session under `protocol`, owned by steve, with `seats` seated. */
const open = async (protocol: string, seats: Record<string, string> = {}): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), `politik-rules-${protocol}-`));
  await run(['scaffold', '--dir', dir, '--protocol', protocol, '--quorum', '2', '--owner-confirmation', 'off']);
  await run(['init', '--charter', join(dir, 'CHARTER.md'), '--owner', 'steve', '--dir', dir]);
  for (const [who, seat] of Object.entries(seats)) {
    await run(['actor', 'hire', '--dir', dir, '--actor', 'steve', '--role', 'AUTHORITY',
      '--subject', who, '--seat', seat, '--reason', 'seated']);
  }
  return dir;
};

const asOwner = ['--actor', 'steve', '--role', 'AUTHORITY'];

describe('single-decider — the owner decides', () => {
  it('holds no vote', async () => {
    const dir = await open('single-decider');
    try {
      const r = await run(['vote', 'open', '--dir', dir, '--motion', 'm1', ...asOwner]);
      assert.notEqual(r.code, 0);
      assert.match(r.out, /no vote is held/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('the owner enacts a motion directly', async () => {
    const dir = await open('single-decider');
    try {
      const r = await run(['enact', '--dir', dir, '--motion', 'ship-it', ...asOwner]);
      assert.equal(r.code, 0, r.out);
      assert.match(r.out, /ENACTED — ship-it/);
      assert.match((await run(['log', '--dir', dir])).out, /Motion enacted/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('only the owner enacts', async () => {
    const dir = await open('single-decider', { ada: 'OPERATOR' });
    try {
      const r = await run(['enact', '--dir', dir, '--motion', 'ship-it', '--actor', 'ada', '--role', 'OPERATOR']);
      assert.notEqual(r.code, 0);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('the owner removes an actor alone', async () => {
    const dir = await open('single-decider', { ada: 'OPERATOR' });
    try {
      const r = await run(['actor', 'exit', '--dir', dir, ...asOwner,
        '--subject', 'ada', '--type', 'EXIT_PERFORMANCE', '--reason', 'owner call']);
      assert.equal(r.code, 0, r.out);
      assert.doesNotMatch((await run(['actor', 'list', '--dir', dir])).out, /\bada\b/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('allows no appeals', async () => {
    const dir = await open('single-decider', { ada: 'OPERATOR' });
    try {
      const r = await run(['escalate', '--dir', dir, '--actor', 'ada', '--role', 'OPERATOR',
        '--title', 'appeal', '--body', 'I disagree']);
      assert.notEqual(r.code, 0);
      assert.match(r.out, /declares no escalation/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});
