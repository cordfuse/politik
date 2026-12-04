/**
 * Regression: enact uses the outcome the tally recorded, never a recompute.
 *
 * enact used to recompute the vote with the default majority rule, so under
 * unanimous-vote a 2–1 motion — recorded NOT CARRIED — could still be enacted.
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

const run = (args: readonly string[]): Promise<{ code: number; out: string }> =>
  new Promise((resolve) => {
    const child = spawn('node', [BIN, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += String(d); });
    child.stderr.on('data', (d) => { out += String(d); });
    child.on('close', (code) => resolve({ code: code ?? 0, out }));
  });

const session = async (protocol: string): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), `politik-enact-${protocol}-`));
  await run(['scaffold', '--dir', dir, '--protocol', protocol, '--quorum', '2', '--owner-confirmation', 'off']);
  await run(['init', '--charter', join(dir, 'CHARTER.md'), '--owner', 'steve', '--dir', dir]);
  return dir;
};

const enact = (dir: string, motion: string) =>
  run(['enact', '--dir', dir, '--motion', motion, '--actor', 'steve', '--role', 'AUTHORITY']);

describe('enact follows the recorded outcome', () => {
  it('refuses a motion that failed unanimity, even though a majority voted YES', async () => {
    const dir = await session('unanimous-vote');
    try {
      await run(['vote', 'open', '--dir', dir, '--motion', 'm1', '--actor', 'steve', '--role', 'AUTHORITY']);
      for (const [who, v] of [['ada', 'YES'], ['bo', 'YES'], ['cy', 'NO']]) {
        await run(['vote', 'cast', '--dir', dir, '--motion', 'm1', '--actor', who!, '--role', 'MEMBER', '--vote', v!]);
      }
      const tally = await run(['vote', 'tally', '--dir', dir, '--motion', 'm1']);
      assert.match(tally.out, /NOT CARRIED/);
      const r = await enact(dir, 'm1');
      assert.notEqual(r.code, 0, 'a motion rejected under unanimity must not be enacted');
      assert.match(r.out, /did not carry/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('refuses a motion that was never tallied', async () => {
    const dir = await session('majority-vote');
    try {
      await run(['vote', 'open', '--dir', dir, '--motion', 'm1', '--actor', 'steve', '--role', 'AUTHORITY']);
      const r = await enact(dir, 'm1');
      assert.notEqual(r.code, 0);
      assert.match(r.out, /has been tallied/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});
