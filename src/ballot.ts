/**
 * vote and Enactment — deciding a Motion, then enacting it.
 *
 * ADR-0004 draws the line this module implements: **the vote decides, the
 * Enactment enacts.** They are separate verbs held by different roles. A Motion
 * can carry and still not take effect, because carrying is an outcome and
 * enacting is an act.
 *
 * Pure, like the rest of the governance layer: these functions produce record
 * entries and next-states. The caller commits them.
 *
 * Attribution: Steve Krisjanovs, Cordfuse
 */

import { isRole, type Role } from './canon.ts';
import { appendEntry, parseEntries, type RecordEntry } from './log.ts';
import { checkQuorum, type QuorumOverride } from './quorum.ts';
import { createState, type SessionStateFile } from './state.ts';
import { darwinistExit, seatOf } from './actors.ts';

/* -------------------------------------------------------------------------- */
/* Votes                                                                       */
/* -------------------------------------------------------------------------- */

export const VOTES = ['AYE', 'NO', 'ABSTAIN'] as const;

export type Vote = (typeof VOTES)[number];

export const isVote = (v: unknown): v is Vote =>
  typeof v === 'string' && (VOTES as readonly string[]).includes(v);

export interface CastVote {
  readonly actor: string;
  readonly role: Role;
  readonly vote: Vote;
}

export class BallotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BallotError';
  }
}

/* -------------------------------------------------------------------------- */
/* Calling a vote                                                          */
/* -------------------------------------------------------------------------- */

export interface OpenBallotInput {
  readonly motion: string;
  readonly at: string;
  readonly actor: string;
  readonly role: Role;
  readonly reviewers: readonly string[];
  readonly state: SessionStateFile;
}

/** Open a vote on a tabled Motion. */
export const openBallot = (input: OpenBallotInput, log: string): {
  readonly entry: RecordEntry;
  readonly log: string;
} => {
  if (!isRole(input.role)) {
    throw new BallotError(`not a CANON role: ${String(input.role)}`);
  }
  if (input.state.state !== 'CONVENED') {
    throw new BallotError(
      `cannot call a vote while the session is ${input.state.state}`,
    );
  }
  // One vote per Motion. Re-calling would open a second vote on a Motion
  // that may already be decided, letting a settled outcome be overturned. A
  // genuinely new question is a new Motion.
  if (ballotOpened(log, input.motion)) {
    throw new BallotError(`a vote has already been called on ${input.motion}`);
  }

  const entry: RecordEntry = {
    type: 'BALLOT_OPENED',
    at: input.at,
    actor: input.actor,
    role: input.role,
    fields: {
      Motion: input.motion,
      Reviewers: input.reviewers.join(', '),
    },
    body: `A vote is opened on ${input.motion}.`,
  };

  return { entry, log: appendEntry(log, entry) };
};

/* -------------------------------------------------------------------------- */
/* Casting a vote                                                              */
/* -------------------------------------------------------------------------- */

export interface CastVoteInput {
  readonly motion: string;
  readonly at: string;
  readonly actor: string;
  readonly role: Role;
  readonly vote: Vote;
  readonly state: SessionStateFile;
}

/**
 * Record a vote.
 *
 * OBSERVER is refused: the role is defined as read-only with no floor rights. A
 * protocol that wants an observer-class actor to decide something declares a
 * DOMAIN_VETO instead — that is exactly the power inversion CANON models, and
 * it is declared in the Charter rather than smuggled in through a vote.
 */
export const castVote = (input: CastVoteInput, log: string): {
  readonly entry: RecordEntry;
  readonly log: string;
} => {
  if (!isRole(input.role)) {
    throw new BallotError(`not a CANON role: ${String(input.role)}`);
  }
  if (input.state.state !== 'CONVENED') {
    throw new BallotError(`cannot vote while the session is ${input.state.state}`);
  }
  if (input.role === 'OBSERVER') {
    throw new BallotError('OBSERVER holds no floor rights and may not vote');
  }
  if (!isVote(input.vote)) {
    throw new BallotError(`not a valid vote: ${String(input.vote)}`);
  }

  // A vote only exists inside a vote. Without this a vote could be cast on a
  // Motion no vote was ever called on, and enough such phantom votes would
  // let a tally "carry" a Motion that never reached the floor.
  if (!ballotOpened(log, input.motion)) {
    throw new BallotError(`no vote has been opened on ${input.motion}`);
  }
  // A decided vote is closed. Without this a late vote could be cast after
  // the outcome was recorded and a re-tally would overturn a settled decision —
  // the record is append-only, but the decision it carries must be final.
  if (ballotDecided(log, input.motion)) {
    throw new BallotError(`the vote on ${input.motion} has closed — its outcome is on the record`);
  }

  // One vote per actor per Motion. A second vote is not an amendment — it is an
  // attempt to rewrite a record that is append-only by construction.
  const already = votesFor(log, input.motion).find((v) => v.actor === input.actor);
  if (already !== undefined) {
    throw new BallotError(
      `${input.actor} has already voted ${already.vote} on ${input.motion}`,
    );
  }

  const entry: RecordEntry = {
    type: 'VOTE_CAST',
    at: input.at,
    actor: input.actor,
    role: input.role,
    fields: { Motion: input.motion, Vote: input.vote },
  };

  return { entry, log: appendEntry(log, entry) };
};

/** Whether a vote was ever called on this Motion. */
export const ballotOpened = (log: string, motion: string): boolean =>
  parseEntries(log).some(
    (e) => e.type === 'BALLOT_OPENED' && e.fields['Motion'] === motion,
  );

/** Whether a vote on this Motion has been decided — its outcome recorded.
 * A DEADLOCK records MOTION_REJECTED, so it too closes the vote. */
export const ballotDecided = (log: string, motion: string): boolean =>
  parseEntries(log).some(
    (e) =>
      (e.type === 'MOTION_CARRIED' || e.type === 'MOTION_REJECTED') &&
      e.fields['Motion'] === motion,
  );

/**
 * How an actor leaves — the second protocol override point (ADR-0007).
 * `vote` (default) removes an actor only through the normal exit/expel path;
 * `elimination` culls the losing side of a vote; `none` keeps everyone until
 * the session terminates (a Jury cannot lose a member mid-deliberation).
 */
export type ExitPolicy = 'vote' | 'elimination' | 'none';

export const EXIT_POLICIES: readonly ExitPolicy[] = Object.freeze([
  'vote',
  'elimination',
  'none',
]);

export const isExitPolicy = (v: unknown): v is ExitPolicy =>
  typeof v === 'string' && (EXIT_POLICIES as readonly string[]).includes(v);

/**
 * The elimination cull: under `exit: elimination`, the actors on the losing side
 * of a decided vote are removed (EXIT_DARWINIST). The minority is culled; a
 * tie culls no one; abstainers took no side and survive. Only seated actors are
 * culled, so AUTHORITY — which holds no seat in the register — is never touched.
 * Returns the exit entries to append; empty under any other policy.
 */
export const cull = (
  log: string,
  motion: string,
  policy: ExitPolicy,
  at: string,
): readonly RecordEntry[] => {
  if (policy !== 'elimination') return [];
  const votes = votesFor(log, motion);
  const ayes = votes.filter((v) => v.vote === 'AYE');
  const noes = votes.filter((v) => v.vote === 'NO');
  const losers = ayes.length > noes.length ? noes : noes.length > ayes.length ? ayes : [];
  const entries: RecordEntry[] = [];
  for (const loser of losers) {
    const seat = seatOf(log, loser.actor);
    if (seat !== null) entries.push(darwinistExit(loser.actor, seat.role, at));
  }
  return entries;
};

/** Every vote recorded against a Motion, read back from the record. */
export const votesFor = (log: string, motion: string): readonly CastVote[] =>
  parseEntries(log)
    .filter((e) => e.type === 'VOTE_CAST' && e.fields['Motion'] === motion)
    .map((e) => ({
      actor: e.actor,
      role: e.role as Role,
      vote: (e.fields['Vote'] ?? 'ABSTAIN') as Vote,
    }));

/* -------------------------------------------------------------------------- */
/* Outcome                                                                     */
/* -------------------------------------------------------------------------- */

export interface BallotOutcome {
  readonly motion: string;
  readonly ayes: number;
  readonly noes: number;
  readonly abstentions: number;
  /** Did the Motion carry? */
  readonly carried: boolean;
  /** Quorum is counted on votes cast, abstentions excluded. */
  readonly quorum_met: boolean;
  /**
   * The quorum threshold in force when this vote was tallied.
   *
   * Recorded so a vote entry is auditable on its own terms. Without it,
   * "quorum met" only means something to a reader willing to recover the
   * Charter as it stood at that commit — and a record that requires
   * cross-referencing to interpret is doing less work than a record should.
   *
   * Enacted by motion-001 of session clean-001, which observed that the
   * validity of a carried Motion was "unverifiable after the fact".
   */
  readonly quorum_required: number;
  readonly reason: string;
}

/**
 * Tally a vote.
 *
 * Abstentions are recorded but do not count toward quorum: an abstention is a
 * declared non-participation, and counting it would let a vote reach quorum
 * without anyone actually deciding anything.
 *
 * A tie does not carry. Without a majority there is no decision, and a Motion
 * that cannot be decided is a DEADLOCK for AUTHORITY to rule on — not a silent
 * pass.
 */
/**
 * How a vote resolves — the first protocol override point (ADR-0007). The
 * engine is single and shared; a protocol picks which rule decides the outcome.
 * `majority` is the default and reproduces the original behavior exactly.
 */
export type Resolution = 'majority' | 'supermajority' | 'unanimity';

export const RESOLUTIONS: readonly Resolution[] = Object.freeze([
  'majority',
  'supermajority',
  'unanimity',
]);

export const isResolution = (v: unknown): v is Resolution =>
  typeof v === 'string' && (RESOLUTIONS as readonly string[]).includes(v);

/**
 * Each strategy is a pure function of the ballot and nothing else, so the same
 * votes and the same rule always yield the same verdict — the property the
 * record's auditability depends on (ADR-0007).
 */
const RESOLUTION_RULES: Readonly<
  Record<Resolution, (ayes: number, noes: number, abstentions: number) => { carried: boolean; reason: string }>
> = Object.freeze({
  majority: (ayes, noes) =>
    ayes > noes
      ? { carried: true, reason: `carried ${ayes} to ${noes}` }
      : {
          carried: false,
          reason: ayes === noes ? `tied ${ayes} all — no majority, DEADLOCK` : `rejected ${ayes} to ${noes}`,
        },
  supermajority: (ayes, noes) => {
    // Two-thirds of the decisive votes, abstentions excluded.
    const carried = ayes > 0 && ayes * 3 >= (ayes + noes) * 2 && ayes > noes;
    return carried
      ? { carried: true, reason: `carried ${ayes} to ${noes} — two-thirds supermajority met` }
      : { carried: false, reason: `rejected ${ayes} to ${noes} — a two-thirds supermajority was required` };
  },
  unanimity: (ayes, noes, abstentions) => {
    // Every seated voter must enact; a single dissent or abstention hangs it.
    const carried = ayes > 0 && noes === 0 && abstentions === 0;
    if (carried) return { carried: true, reason: `carried unanimously, ${ayes} to 0` };
    return {
      carried: false,
      reason:
        noes > 0
          ? `rejected — unanimity required, ${noes} against`
          : `no verdict — unanimity required, ${abstentions} abstained`,
    };
  },
});

export const tallyBallot = (
  log: string,
  motion: string,
  quorumRequired: number,
  override?: QuorumOverride | null,
  resolution: Resolution = 'majority',
): BallotOutcome => {
  const votes = votesFor(log, motion);
  const ayes = votes.filter((v) => v.vote === 'AYE').length;
  const noes = votes.filter((v) => v.vote === 'NO').length;
  const abstentions = votes.filter((v) => v.vote === 'ABSTAIN').length;

  const quorum = checkQuorum({
    required: quorumRequired,
    present: ayes + noes,
    override,
  });

  if (!quorum.met) {
    return {
      motion,
      ayes,
      noes,
      abstentions,
      carried: false,
      quorum_met: false,
      quorum_required: quorumRequired,
      reason: quorum.reason ?? 'quorum not met',
    };
  }

  const decision = RESOLUTION_RULES[resolution](ayes, noes, abstentions);
  return {
    motion, ayes, noes, abstentions,
    carried: decision.carried,
    quorum_met: true,
    quorum_required: quorumRequired,
    reason:
      decision.carried && quorum.degraded ? `${decision.reason} (degraded quorum)` : decision.reason,
  };
};

/** Record the outcome of a vote. */
export const recordOutcome = (
  outcome: BallotOutcome,
  at: string,
  actor: string,
  role: Role,
  log: string,
): { readonly entry: RecordEntry; readonly log: string } => {
  const entry: RecordEntry = {
    type: outcome.carried ? 'MOTION_CARRIED' : 'MOTION_REJECTED',
    at,
    actor,
    role,
    fields: {
      Motion: outcome.motion,
      Ayes: String(outcome.ayes),
      Noes: String(outcome.noes),
      Abstentions: String(outcome.abstentions),
      Quorum: `${outcome.quorum_met ? 'met' : 'NOT MET'} (${outcome.quorum_required} required)`,
      Outcome: outcome.reason,
    },
  };
  return { entry, log: appendEntry(log, entry) };
};

/* -------------------------------------------------------------------------- */
/* Enactment                                                                      */
/* -------------------------------------------------------------------------- */

export interface EnactInput {
  readonly motion: string;
  readonly at: string;
  readonly actor: string;
  readonly role: Role;
  /** Role the Charter grants ENACT. Defaults to AUTHORITY (ADR-0004). */
  readonly enact_role: Role;
  readonly outcome: BallotOutcome;
  readonly state: SessionStateFile;
  /**
   * Is a veto standing against this Motion? ADR-0004 makes Enactment invalid while
   * one is outstanding — the fourth condition, and the one a caller is most
   * likely to forget, so it is explicit rather than inferred.
   */
  readonly veto_outstanding?: boolean;
}

/**
 * Grant Enactment — enact a carried Motion.
 *
 * Four conditions, all from ADR-0004. Every one is checked rather than assumed,
 * because Enactment is the moment a decision becomes an effect and it is the last
 * point at which the constitution can refuse.
 */
export const enactMotion = (input: EnactInput, log: string): {
  readonly entry: RecordEntry;
  readonly log: string;
  readonly state: SessionStateFile;
} => {
  if (input.role !== input.enact_role) {
    throw new BallotError(
      `ENACT is held by ${input.enact_role} — ${input.actor} is ${input.role}`,
    );
  }
  if (input.state.state !== 'CONVENED') {
    throw new BallotError(`cannot grant Enactment while the session is ${input.state.state}`);
  }
  if (!input.outcome.carried) {
    throw new BallotError(
      `${input.motion} did not carry (${input.outcome.reason}) — there is nothing to enact`,
    );
  }
  if (alreadyEnacted(log, input.motion)) {
    throw new BallotError(`${input.motion} has already received Enactment`);
  }
  if (input.veto_outstanding === true) {
    throw new BallotError(
      `a veto stands against ${input.motion} — it may not receive Enactment while that veto is outstanding`,
    );
  }

  const entry: RecordEntry = {
    type: 'MOTION_ENACTED',
    at: input.at,
    actor: input.actor,
    role: input.role,
    fields: {
      Motion: input.motion,
      vote: input.outcome.reason,
      Effect: 'enacted',
    },
    body: `Enactment granted. ${input.motion} is enacted.`,
  };

  return {
    entry,
    log: appendEntry(log, entry),
    state: createState({
      session_guid: input.state.session_guid,
      protocol: input.state.protocol,
      state: 'CONVENED',
      quorum: input.state.quorum,
      log_head: input.state.log_head,
      updated_at: input.at,
    }),
  };
};

/** Has this Motion already been enacted? */
export const alreadyEnacted = (log: string, motion: string): boolean =>
  parseEntries(log).some(
    (e) => e.type === 'MOTION_ENACTED' && e.fields['Motion'] === motion,
  );

/* -------------------------------------------------------------------------- */
/* Deadlock                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Suspend a proceeding on an undecidable vote.
 *
 * ADR-0004 Proposal 4 adds `DEADLOCK` to the suspension causes: a vote that
 * yields no valid outcome is a governance failure, not a silent pass. Until
 * this existed the tally wrote the word "DEADLOCK" into free text and the
 * session carried on as though nothing had happened.
 *
 * Suspends rather than rejects, because a tie is not a decision against the
 * Motion — it is the absence of one, and only AUTHORITY can supply what the
 * House could not.
 */
export const suspendForDeadlock = (
  outcome: BallotOutcome,
  at: string,
  state: SessionStateFile,
  log: string,
): {
  readonly entry: RecordEntry;
  readonly log: string;
  readonly state: SessionStateFile;
} => {
  if (outcome.carried || outcome.ayes !== outcome.noes || !outcome.quorum_met) {
    throw new BallotError(
      `${outcome.motion} is not deadlocked — ${outcome.reason}`,
    );
  }
  if (state.state !== 'CONVENED') {
    throw new BallotError(`cannot declare a deadlock while the session is ${state.state}`);
  }

  const entry: RecordEntry = {
    type: 'DEADLOCK',
    at,
    actor: 'RECORD',
    role: 'OPERATOR',
    fields: {
      Motion: outcome.motion,
      vote: outcome.reason,
      'Session status': 'SUSPENDED — no valid vote outcome',
      Resolution: 'AUTHORITY must rule; the House could not decide',
    },
  };

  return {
    entry,
    log: appendEntry(log, entry),
    state: createState({
      session_guid: state.session_guid,
      protocol: state.protocol,
      state: 'SUSPENDED',
      quorum: state.quorum,
      log_head: state.log_head,
      updated_at: at,
      suspension: {
        cause: 'DEADLOCK',
        since: at,
        record_ref: 'LOG.md',
        escalation_ref: null,
      },
    }),
  };
};

/**
 * AUTHORITY breaks a DEADLOCK with a casting vote.
 *
 * The tie suspended the sitting because the House could not decide; only
 * AUTHORITY can supply the decision it could not reach (suspendForDeadlock:
 * "AUTHORITY must rule; the House could not decide"). The casting vote decides
 * the Motion — carried or rejected — and the sitting resumes. Refuses unless the
 * session is actually deadlocked, so a casting vote can never override a vote
 * the House did decide.
 */
export const breakDeadlock = (
  motion: string,
  decision: 'carry' | 'reject',
  at: string,
  authority: string,
  state: SessionStateFile,
  log: string,
  quorumRequired: number,
  resolution: Resolution = 'majority',
): {
  /** The casting vote, then the outcome it produces. */
  readonly entries: readonly RecordEntry[];
  readonly log: string;
  readonly outcome: BallotOutcome;
  readonly state: SessionStateFile;
} => {
  if (state.state !== 'SUSPENDED' || state.suspension?.cause !== 'DEADLOCK') {
    throw new BallotError('the session is not deadlocked — there is no tie for a casting vote to break');
  }

  // The casting vote is a real vote: AYE to carry, NO to reject. It flows through
  // the ordinary tally, so every downstream reader (Enactment included) sees a
  // decided vote, not a special case only this command understands.
  const casting: RecordEntry = {
    type: 'VOTE_CAST',
    at,
    actor: authority,
    role: 'AUTHORITY',
    fields: {
      Motion: motion,
      Vote: decision === 'carry' ? 'AYE' : 'NO',
      Note: 'AUTHORITY casting vote to break a DEADLOCK',
    },
  };
  const withVote = appendEntry(log, casting);
  const outcome = tallyBallot(withVote, motion, quorumRequired, null, resolution);
  const recorded = recordOutcome(outcome, at, authority, 'AUTHORITY', withVote);

  return {
    entries: [casting, recorded.entry],
    log: recorded.log,
    outcome,
    state: createState({
      session_guid: state.session_guid,
      protocol: state.protocol,
      state: 'CONVENED',
      quorum: state.quorum,
      log_head: state.log_head,
      updated_at: at,
      updated_by: authority,
      suspension: null,
    }),
  };
};
