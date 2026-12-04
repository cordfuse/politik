/**
 * Exit policy, end to end: who can remove an actor, driven through the real binary.
 *
 * - exit: vote — only a carried removal vote (`vote open --removes`) removes an
 *   actor; the engine removes them on the carry, and a removal vote is never a
 *   verdict, so it does not close a session that closes at its verdict.
 * - exit: none — nobody can be removed.
 *
 * Attribution: Steve Krisjanovs, Cordfuse
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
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
    child.on('error', () => resolve({ code: -1, out }));
  });

/** Open a session under `protocol` with ada, bo and cy seated as OPERATORs. */
const open = async (protocol: string): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), `politik-exit-${protocol}-`));
  await run(['scaffold', '--dir', dir, '--protocol', protocol, '--quorum', '2', '--owner-confirmation', 'off']);
  await run(['init', '--charter', join(dir, 'CHARTER.md'), '--owner', 'steve', '--dir', dir]);
  for (const who of ['ada', 'bo', 'cy']) {
    await run(['actor', 'hire', '--dir', dir, '--actor', 'steve', '--role', 'AUTHORITY',
      '--subject', who, '--seat', 'OPERATOR', '--reason', 'seated']);
  }
  return dir;
};

const vote = async (dir: string, motion: string, votes: Record<string, 'YES' | 'NO'>, removes?: string) => {
  await run(['vote', 'open', '--dir', dir, '--motion', motion, '--actor', 'steve', '--role', 'AUTHORITY',
    ...(removes === undefined ? [] : ['--removes', removes])]);
  for (const [who, v] of Object.entries(votes)) {
    await run(['vote', 'cast', '--dir', dir, '--motion', motion, '--actor', who, '--role', 'OPERATOR', '--vote', v]);
  }
  return run(['vote', 'tally', '--dir', dir, '--motion', motion]);
};

const state = async (dir: string): Promise<string> =>
  (JSON.parse(await readFile(join(dir, 'STATE.json'), 'utf8')) as { state: string }).state;

const seated = async (dir: string): Promise<string> => (await run(['actor', 'list', '--dir', dir])).out;

describe('exit: vote', () => {
  it('a carried removal vote removes the actor', async () => {
    const dir = await open('majority-vote');
    try {
      const tally = await vote(dir, 'remove-cy', { ada: 'YES', bo: 'YES', cy: 'NO' }, 'cy');
      assert.match(tally.out, /removed cy — voted out/);
      assert.doesNotMatch(await seated(dir), /\bcy\b/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('a rejected removal vote removes no one', async () => {
    const dir = await open('majority-vote');
    try {
      await vote(dir, 'remove-cy', { ada: 'NO', bo: 'NO', cy: 'NO' }, 'cy');
      assert.match(await seated(dir), /\bcy\b/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('the owner cannot remove an actor without a vote', async () => {
    const dir = await open('majority-vote');
    try {
      const r = await run(['actor', 'exit', '--dir', dir, '--actor', 'steve', '--role', 'AUTHORITY',
        '--subject', 'cy', '--type', 'EXIT_PERFORMANCE', '--reason', 'unilateral']);
      assert.notEqual(r.code, 0);
      assert.match(r.out, /only a carried vote removes an actor/);
      assert.match(await seated(dir), /\bcy\b/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('panel-review: a removal vote is not a verdict — the session stays open', async () => {
    const dir = await open('panel-review');
    try {
      await vote(dir, 'remove-cy', { ada: 'YES', bo: 'YES', cy: 'NO' }, 'cy');
      assert.equal(await state(dir), 'CONVENED', 'a removal vote must not close the session');
      // An ordinary carried motion is the verdict, and closes it.
      await vote(dir, 'accept-paper', { ada: 'YES', bo: 'YES' });
      assert.equal(await state(dir), 'CLOSED');
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});

describe('exit: none', () => {
  it('unanimous-vote removes no one, and refuses a removal vote', async () => {
    const dir = await open('unanimous-vote');
    try {
      const fire = await run(['actor', 'exit', '--dir', dir, '--actor', 'steve', '--role', 'AUTHORITY',
        '--subject', 'cy', '--type', 'EXIT_PERFORMANCE', '--reason', 'r']);
      assert.notEqual(fire.code, 0);
      assert.match(fire.out, /removes no one/);
      const removal = await run(['vote', 'open', '--dir', dir, '--motion', 'remove-cy',
        '--actor', 'steve', '--role', 'AUTHORITY', '--removes', 'cy']);
      assert.notEqual(removal.code, 0);
      assert.match(removal.out, /needs exit: vote/);
      assert.match(await seated(dir), /\bcy\b/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});
