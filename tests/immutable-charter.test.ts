/**
 * Regression: an immutable-charter protocol refuses acts under an edited Charter.
 *
 * A protocol whose mechanics forbid mid-session amendment (ADR-0007
 * `immutable_charter` — adversarial-review, elimination-rounds) fixes
 * its Charter at session opening. The engine records the Charter's fingerprint
 * on the SESSION_OPENED entry; if CHARTER.md is edited afterwards, a governance act
 * must be refused, because the whole point of this protocol class is that the
 * constitution cannot change once the session opens. A mutable protocol
 * (majority-vote) must be unaffected — amendment is legitimate there — and
 * close stays available so a tampered session can still be ended.
 *
 * This drives the real binary end to end.
 *
 * Attribution: Steve Krisjanovs, Cordfuse
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, appendFile, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/politik.js', import.meta.url));

const run = (args: readonly string[]): Promise<number> =>
  new Promise((resolve) => {
    const child = spawn('node', [BIN, ...args], { stdio: 'ignore' });
    child.on('close', (code) => resolve(code ?? 0));
    child.on('error', () => resolve(-1));
  });

const convene = async (dir: string, protocol: string): Promise<void> => {
  // Scripted acts below; the owner-confirmation gate (ADR-0010) is covered in operator-interface.test.ts.
  await run(['scaffold', '--dir', dir, '--protocol', protocol, '--quorum', '2', '--owner-confirmation', 'off']);
  await run(['init', '--charter', join(dir, 'CHARTER.md'), '--owner', 'steve', '--dir', dir]);
};

describe('immutable Charter enforcement', () => {
  it('refuses a governance act once an immutable Charter is edited', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'politik-immutable-'));
    try {
      await convene(dir, 'elimination-rounds');

      // Intact Charter — the act proceeds.
      assert.equal(
        await run(['vote', 'open', '--dir', dir, '--motion', 'm1', '--actor', 'steve', '--role', 'AUTHORITY']),
        0,
        'an intact immutable Charter must permit acts',
      );

      // Amend CHARTER.md after session opening — forbidden for this protocol class.
      await appendFile(join(dir, 'CHARTER.md'), '\n# sneaky mid-session edit\n');

      assert.equal(
        await run(['vote', 'open', '--dir', dir, '--motion', 'm2', '--actor', 'steve', '--role', 'AUTHORITY']),
        1,
        'a tampered immutable Charter must refuse the act (EXIT.REFUSED)',
      );

      // Close remains available — a compromised session can still be closed.
      assert.equal(
        await run(['close', '--dir', dir, '--actor', 'steve', '--role', 'AUTHORITY',
          '--trigger', 'objective_met', '--summary', 'closing a tampered session']),
        0,
        'close must stay available even when the immutable Charter was edited',
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('leaves a mutable protocol unaffected by a Charter edit', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'politik-mutable-'));
    try {
      await convene(dir, 'majority-vote');
      await appendFile(join(dir, 'CHARTER.md'), '\n# a legitimate amendment\n');

      assert.equal(
        await run(['vote', 'open', '--dir', dir, '--motion', 'm1', '--actor', 'steve', '--role', 'AUTHORITY']),
        0,
        'majority-vote permits amendment — an edited Charter must not block acts',
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it('cannot be unlocked by editing the lock setting in CHARTER.md', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'politik-unlock-'));
    try {
      await convene(dir, 'elimination-rounds');
      const charter = await readFile(join(dir, 'CHARTER.md'), 'utf8');
      assert.match(charter, /immutable_charter: true/, 'scaffold must copy the lock from the protocol');
      await writeFile(join(dir, 'CHARTER.md'), charter.replace('immutable_charter: true', 'immutable_charter: false'));

      assert.equal(
        await run(['vote', 'open', '--dir', dir, '--motion', 'm1', '--actor', 'steve', '--role', 'AUTHORITY']),
        1,
        'the lock is read from the SESSION_OPENED entry — flipping it in CHARTER.md must not unlock the session',
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('scaffold copies the protocol domain veto into the Charter', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'politik-veto-'));
    try {
      await run(['scaffold', '--dir', dir, '--protocol', 'panel-review']);
      const charter = await readFile(join(dir, 'CHARTER.md'), 'utf8');
      assert.match(charter, /^domain_veto: \[OPERATOR\]$/m);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
