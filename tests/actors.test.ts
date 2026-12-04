import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  ActorError,
  challengeAction,
  disputeExit,
  resolveDispute,
  ownerOrder,
  EXIT_TYPES,
  demote,
  exitActor,
  hire,
  isVoluntary,
  promote,
  seatOf,
  seats,
  spawnChild,
  veto,
  vetoOutstanding,
} from '../src/actors.ts';
import { createState } from '../src/state.ts';

const CONVENED = createState({
  session_guid: 'actors',
  protocol: 'majority-vote',
  state: 'CONVENED',
  quorum: { required: 2, present: 2 },
  updated_at: '2026-04-08T14:00:00Z',
});

const SUSPENDED = createState({
  ...CONVENED,
  state: 'SUSPENDED',
  updated_at: '2026-04-08T14:00:00Z',
  suspension: { cause: 'ESCALATION', since: '2026-04-08T14:00:00Z', record_ref: null, escalation_ref: null },
});

const AT = '2026-04-08T15:00:00Z';
const BASE = '# LOG\n\n---\n';
const owner = { at: AT, actor: 'owner', role: 'AUTHORITY', state: CONVENED } as const;

const seated = (): string =>
  hire({ ...owner, subject: 'alpha', seat: 'OPERATOR', reason: 'seated' }, BASE).log;

describe('HIRE', () => {
  it('seats an actor', () => {
    const h = seated();
    assert.equal(seatOf(h, 'alpha')?.role, 'OPERATOR');
  });

  it('refuses a non-AUTHORITY actor', () => {
    assert.throws(
      () => hire({ ...owner, actor: 'alpha', role: 'OPERATOR', subject: 'x', seat: 'MEMBER', reason: 'r' }, BASE),
      /AUTHORITY power/,
    );
  });

  it('refuses to grant AUTHORITY — the owner is constitutional, not appointed', () => {
    assert.throws(
      () => hire({ ...owner, subject: 'x', seat: 'AUTHORITY', reason: 'r' }, BASE),
      /cannot be granted by HIRE/,
    );
  });

  it('refuses to double-seat an actor', () => {
    assert.throws(
      () => hire({ ...owner, subject: 'alpha', seat: 'MEMBER', reason: 'r' }, seated()),
      /already holds a seat/,
    );
  });

  it('refuses while suspended', () => {
    assert.throws(
      () => hire({ ...owner, state: SUSPENDED, subject: 'x', seat: 'MEMBER', reason: 'r' }, BASE),
      ActorError,
    );
  });

  it('refuses a seat that is not a CANON role', () => {
    assert.throws(
      () => hire({ ...owner, subject: 'x', seat: 'WIZARD' as never, reason: 'r' }, BASE),
      (error: unknown) => error instanceof ActorError && /not a CANON role/.test(error.message),
      'a non-CANON seat must never reach the immutable record',
    );
  });
});

describe('PROMOTE and DEMOTE', () => {
  it('promotes upward and the roster reflects it', () => {
    const h = hire({ ...owner, subject: 'back', seat: 'MEMBER', reason: 'r' }, BASE).log;
    const promoted = promote({ ...owner, subject: 'back', to: 'OPERATOR', reason: 'earned' }, h).log;
    assert.equal(seatOf(promoted, 'back')?.role, 'OPERATOR');
  });

  it('demotes downward', () => {
    const demoted = demote({ ...owner, subject: 'alpha', to: 'MEMBER', reason: 'scope' }, seated()).log;
    assert.equal(seatOf(demoted, 'alpha')?.role, 'MEMBER');
  });

  it('refuses a PROMOTE that is really a demotion', () => {
    assert.throws(
      () => promote({ ...owner, subject: 'alpha', to: 'MEMBER', reason: 'r' }, seated()),
      /that is a DEMOTE/,
    );
  });

  it('refuses a DEMOTE that is really a promotion', () => {
    assert.throws(
      () => demote({ ...owner, subject: 'alpha', to: 'DELEGATE', reason: 'r' }, seated()),
      /that is a PROMOTE/,
    );
  });

  it('refuses promotion into AUTHORITY', () => {
    assert.throws(
      () => promote({ ...owner, subject: 'alpha', to: 'AUTHORITY', reason: 'r' }, seated()),
      /may be promoted into AUTHORITY/,
    );
  });

  it('refuses a destination that is not a CANON role', () => {
    assert.throws(
      () => promote({ ...owner, subject: 'alpha', to: 'WIZARD' as never, reason: 'r' }, seated()),
      (error: unknown) => error instanceof ActorError && /not a CANON role/.test(error.message),
    );
  });

  it('refuses to move an actor holding no seat', () => {
    assert.throws(
      () => promote({ ...owner, subject: 'ghost', to: 'OPERATOR', reason: 'r' }, BASE),
      /holds no seat/,
    );
  });
});

describe('EXIT', () => {
  it('records every CANON exit type', () => {
    assert.equal(EXIT_TYPES.length, 9);
  });

  it('removes the actor from the roster', () => {
    const h = exitActor(
      { ...owner, subject: 'alpha', exit_type: 'EXIT_PERFORMANCE', reason: 'missed criteria' },
      seated(),
    ).log;
    assert.equal(seatOf(h, 'alpha'), null);
    assert.equal(seats(h).length, 0);
  });

  it('refuses a third party recording a voluntary exit — the voluntold pattern', () => {
    // The most dangerous exit type in the taxonomy: it produces the outcome of
    // an expulsion while generating none of the evidence one would leave.
    for (const type of EXIT_TYPES.filter(isVoluntary)) {
      assert.throws(
        () => exitActor({ ...owner, subject: 'alpha', exit_type: type, reason: 'he agreed' }, seated()),
        /only be declared by the actor leaving/,
        `${type} must be self-declared`,
      );
    }
  });

  it('lets an actor declare their own withdrawal', () => {
    const h = exitActor(
      {
        at: AT, actor: 'alpha', role: 'OPERATOR', state: CONVENED,
        subject: 'alpha', exit_type: 'EXIT_VOLUNTARY_CONCESSION',
        reason: 'I accept the evidence went against me.',
      },
      seated(),
    ).log;
    assert.equal(seatOf(h, 'alpha'), null);
  });

  it('refuses an involuntary removal by a non-AUTHORITY actor', () => {
    assert.throws(
      () =>
        exitActor(
          { at: AT, actor: 'bravo', role: 'OPERATOR', state: CONVENED, subject: 'alpha', exit_type: 'EXIT_PROTOCOL', reason: 'r' },
          seated(),
        ),
      /AUTHORITY power/,
    );
  });

  it('refuses an exit with no stated reason', () => {
    assert.throws(
      () => exitActor({ ...owner, subject: 'alpha', exit_type: 'EXIT_PERFORMANCE', reason: '  ' }, seated()),
      /must state its reason/,
    );
  });

  it('enforces a Charter concession requirement', () => {
    assert.throws(
      () =>
        exitActor(
          {
            at: AT, actor: 'alpha', role: 'OPERATOR', state: CONVENED, subject: 'alpha',
            exit_type: 'EXIT_VOLUNTARY_STRATEGIC', reason: '', require_concession: true,
          },
          seated(),
        ),
      ActorError,
    );
  });

  it('records who declared the exit', () => {
    const result = exitActor(
      { ...owner, subject: 'alpha', exit_type: 'EXIT_PROTOCOL', reason: 'violated Charter' },
      seated(),
    );
    assert.match(result.entry.fields?.['Declared'] ?? '', /owner \(AUTHORITY\)/);
    assert.equal(result.entry.fields?.['Exit type'], 'EXIT_PROTOCOL');
  });
});

describe('VETO', () => {
  it('lets AUTHORITY veto as the owner', () => {
    const result = veto({ ...owner, motion: 'm1', reason: 'irreversible', domain_veto: [] }, BASE);
    assert.match(result.entry.fields?.['Basis'] ?? '', /owner \(AUTHORITY\)/);
    assert.ok(vetoOutstanding(result.log, 'm1'));
  });

  it('honours a Charter-granted DOMAIN_VETO on a lower-trust role', () => {
    const result = veto(
      { at: AT, actor: 'jury', role: 'OBSERVER', state: CONVENED, motion: 'm1', reason: 'not proven', domain_veto: ['OBSERVER'] },
      BASE,
    );
    assert.match(result.entry.fields?.['Basis'] ?? '', /DOMAIN_VETO/);
  });

  it('refuses a role holding no veto', () => {
    assert.throws(
      () => veto({ at: AT, actor: 'x', role: 'MEMBER', state: CONVENED, motion: 'm1', reason: 'r', domain_veto: [] }, BASE),
      /holds no veto/,
    );
  });

  it('requires stated grounds', () => {
    assert.throws(
      () => veto({ ...owner, motion: 'm1', reason: '  ', domain_veto: [] }, BASE),
      /must state its grounds/,
    );
  });

  it('reports no outstanding veto against an unvetoed Motion', () => {
    const h = veto({ ...owner, motion: 'm1', reason: 'r', domain_veto: [] }, BASE).log;
    assert.ok(!vetoOutstanding(h, 'm2'));
  });
});

describe('SPAWN', () => {
  it('records a referral to committee', () => {
    const result = spawnChild({ ...owner, child: 'politik-cttee-1', mandate: 'Examine the schema question.' }, BASE);
    assert.equal(result.entry.type, 'COMMITTEE_SPAWNED');
    assert.equal(result.entry.fields?.['Parent'], 'actors');
  });

  it('refuses a MEMBER or OBSERVER', () => {
    for (const role of ['MEMBER', 'OBSERVER'] as const) {
      assert.throws(
        () => spawnChild({ at: AT, actor: 'x', role, state: CONVENED, child: 'c', mandate: 'm' }, BASE),
        /may not refer business/,
      );
    }
  });

  it('requires a mandate', () => {
    assert.throws(() => spawnChild({ ...owner, child: 'c', mandate: ' ' }, BASE), /must state the committee mandate/);
  });
});

describe('Owner order — the plainest suspension', () => {
  it('suspends with cause OWNER_ORDER', () => {
    const result = ownerOrder(AT, 'owner', 'AUTHORITY', 'Recess.', CONVENED, BASE);
    assert.equal(result.state.state, 'SUSPENDED');
    assert.equal(result.state.suspension?.cause, 'OWNER_ORDER');
  });

  it('refuses anyone but AUTHORITY', () => {
    assert.throws(
      () => ownerOrder(AT, 'alpha', 'OPERATOR', 'r', CONVENED, BASE),
      /only AUTHORITY may suspend/,
    );
  });

  it('requires a stated reason', () => {
    assert.throws(() => ownerOrder(AT, 'owner', 'AUTHORITY', '  ', CONVENED, BASE), ActorError);
  });
});

describe('disputed exit', () => {
  const removed = () =>
    exitActor(
      { ...owner, subject: 'alpha', exit_type: 'EXIT_PROTOCOL', reason: 'alleged violation' },
      seated(),
    ).log;

  it('suspends the session with cause DISPUTED_EXIT', () => {
    const result = disputeExit(AT, 'alpha', 'The violation is not in the record.', CONVENED, removed());
    assert.equal(result.state.suspension?.cause, 'DISPUTED_EXIT');
    assert.equal(result.entry.type, 'EXIT_DISPUTED');
    assert.equal(result.entry.fields?.['Removed by'], 'owner');
  });

  it('refuses a dispute from an actor with no recorded exit', () => {
    assert.throws(() => disputeExit(AT, 'ghost', 'g', CONVENED, seated()), /no recorded exit/);
  });

  it('refuses disputing a departure the actor declared themselves', () => {
    // The mirror image of the voluntold problem: manufacturing a grievance the
    // actor never raised.
    const own = exitActor(
      { at: AT, actor: 'alpha', role: 'OPERATOR', state: CONVENED, subject: 'alpha', exit_type: 'EXIT_VOLUNTARY_CONCESSION', reason: 'I concede.' },
      seated(),
    ).log;
    assert.throws(() => disputeExit(AT, 'alpha', 'g', CONVENED, own), /declared themselves/);
  });

  it('requires stated grounds', () => {
    assert.throws(() => disputeExit(AT, 'alpha', '  ', CONVENED, removed()), ActorError);
  });

  describe('AUTHORITY rules on the dispute', () => {
    const filed = () => disputeExit(AT, 'alpha', 'no cause was given', CONVENED, removed());

    it('UPHELD reinstates the actor to their seat and resumes', () => {
      const d = filed();
      const r = resolveDispute(AT, 'owner', 'UPHELD', 'alpha', d.state, d.log);
      assert.equal(r.reinstated, true);
      assert.equal(r.state.state, 'CONVENED');
      assert.equal(r.state.suspension, null);
      assert.equal(r.entries[0]?.type, 'EXIT_RULING');
      assert.equal(r.entries[1]?.type, 'ACTOR_HIRED');
      // the actor is seated again, at the seat they held
      assert.ok(seats(r.log).some((s) => s.actor === 'alpha'));
    });

    it('UPHELD reinstates the actor with the harness and model it was hired with', () => {
      const pinned = hire({ ...owner, subject: 'alpha', seat: 'OPERATOR', reason: 'seated',
        harness: 'codex-cli', model: 'gpt-5.5' }, BASE).log;
      const out = exitActor({ ...owner, subject: 'alpha', exit_type: 'EXIT_PROTOCOL', reason: 'alleged' }, pinned).log;
      const d = disputeExit(AT, 'alpha', 'no cause was given', CONVENED, out);
      const r = resolveDispute(AT, 'owner', 'UPHELD', 'alpha', d.state, d.log);
      const back = seatOf(r.log, 'alpha');
      assert.equal(back?.harness, 'codex-cli');
      assert.equal(back?.model, 'gpt-5.5');
    });

    it('REVERSED lets the removal stand and resumes', () => {
      const d = filed();
      const r = resolveDispute(AT, 'owner', 'REVERSED', 'alpha', d.state, d.log);
      assert.equal(r.reinstated, false);
      assert.equal(r.state.state, 'CONVENED');
      assert.equal(r.entries.length, 1);
      assert.equal(seats(r.log).some((s) => s.actor === 'alpha'), false);
    });

    it('refuses when the session is not under a disputed exit', () => {
      assert.throws(() => resolveDispute(AT, 'owner', 'UPHELD', 'alpha', CONVENED, removed()), ActorError);
    });
  });
});

describe('DELEGATE challenge', () => {
  it('records an attributed, non-binding dissent against an AUTHORITY action', () => {
    const r = challengeAction(AT, 'dep', 'DELEGATE', 'the removal of bob', 'no cause was stated', 30, BASE);
    assert.equal(r.entry.type, 'DELEGATE_CHALLENGE');
    assert.equal(r.entry.actor, 'dep');
    assert.equal(r.entry.fields?.['Against'], 'the removal of bob');
    assert.match(r.entry.fields?.['Effect'] ?? '', /stands/);
  });

  it('only a DELEGATE may challenge', () => {
    assert.throws(() => challengeAction(AT, 'bob', 'MEMBER', 'x', 'y', 30, BASE), /only a DELEGATE/);
    assert.throws(() => challengeAction(AT, 'steve', 'AUTHORITY', 'x', 'y', 30, BASE), /only a DELEGATE/);
  });

  it('requires the action named and grounds stated', () => {
    assert.throws(() => challengeAction(AT, 'dep', 'DELEGATE', '  ', 'y', 30, BASE), ActorError);
    assert.throws(() => challengeAction(AT, 'dep', 'DELEGATE', 'x', '  ', 30, BASE), ActorError);
  });
});

describe('exit policy — who can remove an actor', () => {
  const leave = {
    at: AT, actor: 'alpha', role: 'OPERATOR', state: CONVENED,
    subject: 'alpha', exit_type: 'EXIT_VOLUNTARY_CONCESSION', reason: 'stepping down',
  } as const;

  it('owner: the owner may remove alone', () => {
    const h = exitActor(
      { ...owner, subject: 'alpha', exit_type: 'EXIT_PERFORMANCE', reason: 'missed criteria', exit_policy: 'owner' },
      seated(),
    ).log;
    assert.equal(seatOf(h, 'alpha'), null);
  });

  it('none: refuses every removal', () => {
    assert.throws(
      () => exitActor({ ...owner, subject: 'alpha', exit_type: 'EXIT_PERFORMANCE', reason: 'r', exit_policy: 'none' }, seated()),
      /removes no one/,
    );
  });

  it('elimination: refuses a manual removal', () => {
    assert.throws(
      () => exitActor({ ...owner, subject: 'alpha', exit_type: 'EXIT_PROTOCOL', reason: 'r', exit_policy: 'elimination' }, seated()),
      /only the cull/,
    );
  });

  it('every policy still lets an actor leave voluntarily', () => {
    for (const exit_policy of ['owner', 'vote', 'elimination', 'none'] as const) {
      assert.equal(seatOf(exitActor({ ...leave, exit_policy }, seated()).log, 'alpha'), null, exit_policy);
    }
  });

  it('vote: refuses a manual removal and points at the removal vote', () => {
    assert.throws(
      () => exitActor({ ...owner, subject: 'alpha', exit_type: 'EXIT_PERFORMANCE', reason: 'r', exit_policy: 'vote' }, seated()),
      /--removes alpha/,
    );
  });
});
