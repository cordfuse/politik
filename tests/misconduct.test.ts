import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  MisconductError,
  checkCapture,
  externalReview,
  reportMisconduct,
  filings,
  suspendForMisconduct,
  type WitnessCouncil,
} from '../src/misconduct.ts';
import { createState } from '../src/state.ts';
import { closeSession } from '../src/closing.ts';

const CONVENED = createState({
  session_guid: 'collapse',
  protocol: 'parliamentary',
  state: 'CONVENED',
  quorum: { required: 2, present: 2 },
  updated_at: '2026-04-08T14:00:00Z',
});

const AT = '2026-04-08T15:00:00Z';
const BASE = '# LOG\n\n---\n';

const file = (
  log: string,
  actor: string,
  role: 'OPERATOR' | 'MEMBER' | 'OBSERVER' | 'AUTHORITY' | 'DELEGATE',
  witness: WitnessCouncil | null = null,
) =>
  reportMisconduct(
    {
      at: AT,
      actor,
      role,
      grounds: 'Owner overrode a carried vote.',
      against: 'corrupt-owner',
      state: CONVENED,
      witness,
    },
    log,
  ).log;

describe('standing to file', () => {
  it('lets an OPERATOR file', () => {
    assert.equal(filings(file(BASE, 'alpha', 'OPERATOR')).length, 1);
  });

  it('refuses AUTHORITY filing against itself', () => {
    // Otherwise an owner could suspend at will while appearing to submit to
    // scrutiny — a capture technique, not a defence against one.
    assert.throws(() => file(BASE, 'owner', 'AUTHORITY'), /may not file .* against itself/);
  });

  it('refuses a MEMBER', () => {
    assert.throws(() => file(BASE, 'back', 'MEMBER'), /may not file/);
  });

  it('refuses an OBSERVER with no Witness Council', () => {
    assert.throws(() => file(BASE, 'observer-1', 'OBSERVER'), /may not file/);
  });

  it('lets a designated witness file', () => {
    const witness: WitnessCouncil = {
      enabled: true,
      roles: ['OBSERVER'],
      can_file: 'MISCONDUCT',
    };
    assert.equal(filings(file(BASE, 'observer-1', 'OBSERVER', witness)).length, 1);
  });

  it('refuses a filing with no grounds', () => {
    assert.throws(
      () =>
        reportMisconduct(
          { at: AT, actor: 'a', role: 'OPERATOR', grounds: '  ', against: 's', state: CONVENED },
          BASE,
        ),
      /must state its grounds/,
    );
  });

  it('refuses a second filing from the same actor', () => {
    assert.throws(() => file(file(BASE, 'alpha', 'OPERATOR'), 'alpha', 'OPERATOR'), /already filed/);
  });
});

describe('supermajority threshold', () => {
  it('does not trigger on a single dissenting operator', () => {
    const check = checkCapture(file(BASE, 'alpha', 'OPERATOR'), 2);
    assert.ok(!check.triggered);
    assert.equal(check.required, 2);
  });

  it('triggers when the supermajority concurs', () => {
    let h = file(BASE, 'alpha', 'OPERATOR');
    h = file(h, 'bravo', 'OPERATOR');
    const check = checkCapture(h, 2);
    assert.ok(check.triggered);
    assert.match(check.reason, /2 of 2 OPERATOR actors concur/);
  });

  it('computes 0.75 of a larger bench', () => {
    // ceil(4 * 0.75) = 3
    let h = BASE;
    for (const a of ['a', 'b']) h = file(h, a, 'OPERATOR');
    assert.ok(!checkCapture(h, 4).triggered);
    h = file(h, 'c', 'OPERATOR');
    assert.ok(checkCapture(h, 4).triggered);
  });

  it('lets a single witness bypass the count entirely', () => {
    const witness: WitnessCouncil = {
      enabled: true,
      roles: ['OBSERVER'],
      can_file: 'MISCONDUCT',
    };
    const check = checkCapture(file(BASE, 'observer-1', 'OBSERVER', witness), 8, witness);
    assert.ok(check.triggered, 'a witness must trigger regardless of bench size');
    assert.ok(check.by_witness);
  });

  it('does not trigger when consensus suspension is disabled', () => {
    let h = file(BASE, 'alpha', 'OPERATOR');
    h = file(h, 'bravo', 'OPERATOR');
    const check = checkCapture(h, 2, null, {
      enabled: false,
      threshold: 0.75,
      resume_requires: 'external_review',
    });
    assert.ok(!check.triggered);
  });
});

describe('suspension', () => {
  const captured = () => {
    let h = file(BASE, 'alpha', 'OPERATOR');
    h = file(h, 'bravo', 'OPERATOR');
    return h;
  };

  it('suspends with cause MISCONDUCT', () => {
    const h = captured();
    const result = suspendForMisconduct(checkCapture(h, 2), AT, CONVENED, h);
    assert.equal(result.state.state, 'SUSPENDED');
    assert.equal(result.state.suspension?.cause, 'MISCONDUCT');
  });

  it('refuses to suspend below the threshold', () => {
    const h = file(BASE, 'alpha', 'OPERATOR');
    assert.throws(() => suspendForMisconduct(checkCapture(h, 2), AT, CONVENED, h), MisconductError);
  });

  it('attributes the suspension to RECORD, not to a participant', () => {
    const h = captured();
    const result = suspendForMisconduct(checkCapture(h, 2), AT, CONVENED, h);
    assert.equal(result.entry.actor, 'RECORD');
  });

  it('cannot be closed away — the receipts must survive', () => {
    const h = captured();
    const suspended = suspendForMisconduct(checkCapture(h, 2), AT, CONVENED, h);
    assert.throws(
      () =>
        closeSession(
          { at: AT, actor: 'corrupt-owner', role: 'AUTHORITY', trigger: 'TRIGGER_OWNER', state: suspended.state },
          suspended.log,
        ),
      /cannot be closed/,
    );
  });
});

describe('external review', () => {
  const suspended = () => {
    let h = file(BASE, 'alpha', 'OPERATOR');
    h = file(h, 'bravo', 'OPERATOR');
    return suspendForMisconduct(checkCapture(h, 2), AT, CONVENED, h);
  };

  const base = {
    at: AT,
    accused: 'corrupt-owner',
    reasons: 'The filings are made out on the record.',
  } as const;

  it('refuses the accused ruling on their own misconduct', () => {
    const s = suspended();
    assert.throws(
      () =>
        externalReview(
          { ...base, reviewer: 'corrupt-owner', ruling: 'DISMISSED', state: s.state },
          s.log,
        ),
      /subject of this misconduct and may not rule on it/,
    );
  });

  it('keeps the session suspended when the misconduct is UPHELD', () => {
    const s = suspended();
    const result = externalReview(
      { ...base, reviewer: 'external', ruling: 'UPHELD', state: s.state },
      s.log,
    );
    assert.equal(result.state.state, 'SUSPENDED');
    assert.equal(result.state.suspension?.cause, 'MISCONDUCT');
  });

  it('resumes the session only when DISMISSED', () => {
    const s = suspended();
    const result = externalReview(
      { ...base, reviewer: 'external', ruling: 'DISMISSED', state: s.state },
      s.log,
    );
    assert.equal(result.state.state, 'CONVENED');
    assert.equal(result.state.suspension, null);
  });

  it('requires stated reasons', () => {
    const s = suspended();
    assert.throws(
      () =>
        externalReview(
          { ...base, reviewer: 'external', ruling: 'UPHELD', reasons: '   ', state: s.state },
          s.log,
        ),
      /must state its reasons/,
    );
  });

  it('refuses to review a session that is not in misconduct', () => {
    assert.throws(
      () =>
        externalReview(
          { ...base, reviewer: 'external', ruling: 'UPHELD', state: CONVENED },
          BASE,
        ),
      /not in misconduct/,
    );
  });
});
