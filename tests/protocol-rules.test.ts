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

describe('adversarial-review — both sides must accept', () => {
  const sides = { pro1: 'OPERATOR', pro2: 'OPERATOR', con1: 'DELEGATE' };
  const decide = async (dir: string, motion: string, votes: Record<string, [string, 'YES' | 'NO']>) => {
    await run(['vote', 'open', '--dir', dir, '--motion', motion, ...asOwner]);
    for (const [who, [role, v]] of Object.entries(votes)) {
      await run(['vote', 'cast', '--dir', dir, '--motion', motion, '--actor', who, '--role', role, '--vote', v]);
    }
    return run(['vote', 'tally', '--dir', dir, '--motion', motion]);
  };

  it('carries when both sides accept', async () => {
    const dir = await open('adversarial-review', sides);
    try {
      const r = await decide(dir, 'm1', { pro1: ['OPERATOR', 'YES'], con1: ['DELEGATE', 'YES'] });
      assert.match(r.out, /Motion CARRIED/);
      assert.match(r.out, /both sides accept/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('the proposing side cannot outvote the opposing side', async () => {
    const dir = await open('adversarial-review', sides);
    try {
      // 2-1 overall: carries under majority-vote, but the opposing side said no.
      const r = await decide(dir, 'm1', {
        pro1: ['OPERATOR', 'YES'], pro2: ['OPERATOR', 'YES'], con1: ['DELEGATE', 'NO'],
      });
      assert.match(r.out, /NOT CARRIED/);
      assert.match(r.out, /the opposing side does not accept/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('does not carry until the opposing side has voted', async () => {
    const dir = await open('adversarial-review', sides);
    try {
      const r = await decide(dir, 'm1', { pro1: ['OPERATOR', 'YES'], pro2: ['OPERATOR', 'YES'] });
      assert.match(r.out, /NOT CARRIED/);
      assert.match(r.out, /opposing side \(DELEGATE\) has not voted/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('a tie is a rejection, not a deadlock — the session stays open', async () => {
    const dir = await open('adversarial-review', sides);
    try {
      const r = await decide(dir, 'm1', { pro1: ['OPERATOR', 'YES'], con1: ['DELEGATE', 'NO'] });
      assert.match(r.out, /NOT CARRIED/);
      assert.doesNotMatch(r.out, /DEADLOCK/);
      assert.match((await run(['status', '--dir', dir])).out, /CONVENED/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});

/**
 * The distinctness rule: a protocol ships only if it behaves differently.
 *
 * One scenario runs under every protocol in protocols/. Its observable result —
 * how a 2-1 vote resolves and what follows, whether the owner can remove an
 * actor alone, whether an escalation is accepted, whether the Charter is locked — is the protocol's fingerprint. Every pair of fingerprints must
 * differ. A new protocol that behaves like an existing one fails here.
 */
describe('distinctness — every protocol behaves differently', () => {
  const scenario = async (protocol: string): Promise<string> => {
    const dir = await open(protocol, { ada: 'OPERATOR', bo: 'OPERATOR', cy: 'DELEGATE' });
    try {
      // 1. A 2-1 vote: both OPERATORs for, the DELEGATE against.
      const opened = await run(['vote', 'open', '--dir', dir, '--motion', 'm1', ...asOwner]);
      let vote = 'no vote held';
      if (opened.code === 0) {
        for (const [who, role, v] of [['ada', 'OPERATOR', 'YES'], ['bo', 'OPERATOR', 'YES'], ['cy', 'DELEGATE', 'NO']]) {
          await run(['vote', 'cast', '--dir', dir, '--motion', 'm1', '--actor', who!, '--role', role!, '--vote', v!]);
        }
        const tally = await run(['vote', 'tally', '--dir', dir, '--motion', 'm1']);
        vote = [
          /Motion CARRIED/.test(tally.out) ? 'carried' : 'rejected',
          /eliminated/.test(tally.out) ? 'loser eliminated' : 'nobody eliminated',
          /TERMINATED/.test(tally.out) ? 'session closed' : 'session open',
        ].join(', ');
      }
      // 2. The owner removes an actor without a vote.
      const fire = await run(['actor', 'exit', '--dir', dir, ...asOwner,
        '--subject', 'bo', '--type', 'EXIT_PERFORMANCE', '--reason', 'owner call']);
      // 3. An escalation (before the Charter edit, so the lock cannot mask it).
      const esc = await run(['escalate', '--dir', dir, '--actor', 'ada', '--role', 'OPERATOR',
        '--title', 't', '--body', 'b']);
      // 4. An act after the Charter is edited. The lock is checked before the
      // session state, so this detects it even in a suspended or closed session.
      const { appendFile } = await import('node:fs/promises');
      await appendFile(join(dir, 'CHARTER.md'), '\n# edited mid-session\n');
      const afterEdit = await run(['enact', '--dir', dir, '--motion', 'after-edit', ...asOwner]);
      const locked = /locked its Charter/.test(afterEdit.out);
      return [
        `vote: ${vote}`,
        `owner removes alone: ${fire.code === 0 ? 'yes' : 'no'}`,
        `escalation: ${esc.code === 0 ? 'accepted' : 'refused'}`,
        `charter locked: ${locked ? 'yes' : 'no'}`,
      ].join(' | ');
    } finally { await rm(dir, { recursive: true, force: true }); }
  };

  it('no two protocols share a fingerprint', async () => {
    const { readdirSync } = await import('node:fs');
    const protocols = readdirSync(fileURLToPath(new URL('../protocols/', import.meta.url)))
      .filter((f) => f.endsWith('.yml'))
      .map((f) => f.replace(/\.yml$/, ''))
      .sort();
    const prints = new Map<string, string>();
    for (const p of protocols) prints.set(p, await scenario(p));
    const report = [...prints].map(([p, f]) => `  ${p.padEnd(20)} ${f}`).join('\n');
    const seen = new Map<string, string>();
    for (const [p, f] of prints) {
      const twin = seen.get(f);
      assert.equal(twin, undefined, `${p} behaves exactly like ${twin}:\n${report}`);
      seen.set(f, p);
    }
    // Print the table so a reader of the test output sees how each protocol differs.
    console.log(`\nprotocol fingerprints:\n${report}\n`);
  });
});

describe('elimination-rounds — a broken tie still eliminates', () => {
  it('reaches its last one standing when the owner breaks a two-actor tie', async () => {
    const dir = await open('elimination-rounds', { ada: 'OPERATOR', bo: 'OPERATOR' });
    try {
      await run(['vote', 'open', '--dir', dir, '--motion', 'final', ...asOwner]);
      await run(['vote', 'cast', '--dir', dir, '--motion', 'final', '--actor', 'ada', '--role', 'OPERATOR', '--vote', 'YES']);
      await run(['vote', 'cast', '--dir', dir, '--motion', 'final', '--actor', 'bo', '--role', 'OPERATOR', '--vote', 'NO']);
      assert.match((await run(['vote', 'tally', '--dir', dir, '--motion', 'final'])).out, /DEADLOCKED/);
      const broken = await run(['vote', 'break', '--dir', dir, '--motion', 'final', ...asOwner, '--decide', 'carry']);
      assert.match(broken.out, /eliminated 1: bo/);
      assert.match(broken.out, /last standing: ada/);
      assert.match((await run(['status', '--dir', dir])).out, /CLOSED/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});

describe('panel-review — a panel veto rejects the motion', () => {
  it('a vetoed motion does not carry, so it cannot close the session as a verdict', async () => {
    const dir = await open('panel-review', { ada: 'OPERATOR', bo: 'OPERATOR' });
    try {
      await run(['vote', 'open', '--dir', dir, '--motion', 'paper', ...asOwner]);
      const veto = await run(['actor', 'veto', '--dir', dir, '--actor', 'bo', '--role', 'OPERATOR',
        '--motion', 'paper', '--reason', 'no method']);
      assert.equal(veto.code, 0, veto.out);
      for (const who of ['ada', 'bo']) {
        await run(['vote', 'cast', '--dir', dir, '--motion', 'paper', '--actor', who, '--role', 'OPERATOR', '--vote', 'YES']);
      }
      const tally = await run(['vote', 'tally', '--dir', dir, '--motion', 'paper']);
      assert.match(tally.out, /NOT CARRIED/);
      assert.match(tally.out, /vetoed/);
      assert.match((await run(['status', '--dir', dir])).out, /CONVENED/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});

describe('a suspended session decides nothing', () => {
  it('refuses to tally a vote while suspended', async () => {
    const dir = await open('majority-vote', { ada: 'OPERATOR' });
    try {
      await run(['vote', 'open', '--dir', dir, '--motion', 'm1', ...asOwner]);
      await run(['escalate', '--dir', dir, '--actor', 'ada', '--role', 'OPERATOR', '--title', 't', '--body', 'b']);
      assert.match((await run(['status', '--dir', dir])).out, /SUSPENDED/);
      const tally = await run(['vote', 'tally', '--dir', dir, '--motion', 'm1']);
      assert.notEqual(tally.code, 0);
      assert.match(tally.out, /cannot tally while the session is SUSPENDED/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});

describe('adversarial-review — the opposing side has a seat', () => {
  it('scaffolds a DELEGATE constituency, so an opposing agent can take its turn', async () => {
    const { readFile } = await import('node:fs/promises');
    const dir = await mkdtemp(join(tmpdir(), 'politik-adv-seat-'));
    try {
      await run(['scaffold', '--dir', dir, '--protocol', 'adversarial-review']);
      const charter = await readFile(join(dir, 'CHARTER.md'), 'utf8');
      assert.match(charter, /- role: DELEGATE/);
      assert.match(charter, /^ {2}DELEGATE: 1$/m);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});

describe('close', () => {
  it('refuses a trigger that does not exist', async () => {
    const dir = await open('majority-vote');
    try {
      const r = await run(['close', '--dir', dir, ...asOwner, '--trigger', 'TRIGGER_MADE_UP']);
      assert.notEqual(r.code, 0);
      assert.match(r.out, /--trigger must be one of/);
      assert.match((await run(['status', '--dir', dir])).out, /CONVENED/);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});
