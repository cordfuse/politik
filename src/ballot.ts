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
import { eliminationExit, seatOf } from './actors.ts';

/* -------------------------------------------------------------------------- */
/* Votes                                                                       */
/* -------------------------------------------------------------------------- */

export const VOTES = ['YES', 'NO', 'ABSTAIN'] as const;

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
  /**
   * A removal vote: the actor this vote would remove if it carries. Only under
   * `exit: vote`, and never the owner.
   */
  readonly removes?: string;
  /** The Charter's exit policy; required to open a removal vote. */
  readonly exit_policy?: ExitPolicy;
  /** The Charter's resolution rule. Under `owner` no vote can be opened. */
  readonly resolution?: Resolution;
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
      `cannot open a vote while the session is ${input.state.state}`,
    );
  }
  // One vote per Motion. Re-calling would open a second vote on a Motion
  // that may already be decided, letting a settled outcome be overturned. A
  // genuinely new question is a new Motion.
  if (ballotOpened(log, input.motion)) {
    throw new BallotError(`a vote has already been opened on ${input.motion}`);
  }
  if (input.resolution === 'owner') {
    throw new BallotError(
      'no vote is held in this session — the owner decides (resolution: owner); the owner enacts a motion directly with politik enact',
    );
  }
  if (input.removes !== undefined) {
    if (input.exit_policy !== 'vote') {
      throw new BallotError(
        `a removal vote needs exit: vote — this session runs exit: ${input.exit_policy ?? 'owner'}`,
      );
    }
    const seat = seatOf(log, input.removes);
    if (seat === null) throw new BallotError(`${input.removes} holds no seat — there is no one to remove`);
    if (seat.role === 'AUTHORITY') {
      throw new BallotError('the owner cannot be voted out — report misconduct instead');
    }
  }

  const entry: RecordEntry = {
    type: 'BALLOT_OPENED',
    at: input.at,
    actor: input.actor,
    role: input.role,
    fields: {
      Motion: input.motion,
      Reviewers: input.reviewers.join(', '),
      ...(input.removes === undefined ? {} : { Removes: input.removes }),
    },
    body: input.removes === undefined
      ? `A vote is opened on ${input.motion}.`
      : `A vote is opened on ${input.motion}: remove ${input.removes}.`,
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
/**
 * The outcome the tally recorded for a motion: true carried, false rejected,
 * null if no tally is on the record. The record is the authority — a later
 * recompute could apply a different rule than the one the tally used.
 */
/** The owner's decision under `resolution: owner`: enacting a motion is the decision. */
export const ownerDecision = (motion: string): BallotOutcome => ({
  motion, yes: 0, no: 0, abstentions: 0, carried: true,
  quorum_met: true, quorum_required: 0,
  reason: 'decided by the owner (resolution: owner)',
});

export const recordedOutcome = (log: string, motion: string): boolean | null => {
  for (const e of parseEntries(log)) {
    if (e.fields['Motion'] !== motion) continue;
    if (e.type === 'MOTION_CARRIED') return true;
    if (e.type === 'MOTION_REJECTED') return false;
  }
  return null;
};

export const ballotDecided = (log: string, motion: string): boolean =>
  parseEntries(log).some(
    (e) =>
      (e.type === 'MOTION_CARRIED' || e.type === 'MOTION_REJECTED') &&
      e.fields['Motion'] === motion,
  );

/**
 * Who can remove an actor — the second protocol override point (ADR-0007).
 * Under every policy an actor may still leave voluntarily.
 *
 * - `owner`: the owner removes an actor alone.
 * - `vote` (default): only a carried vote removes an actor; the owner records the
 *   removal as EXIT_VOTE, citing the motion.
 * - `elimination`: only the cull after each vote removes actors.
 * - `none`: nobody can be removed until the session closes.
 */
export type ExitPolicy = 'owner' | 'vote' | 'elimination' | 'none';

export const EXIT_POLICIES: readonly ExitPolicy[] = Object.freeze([
  'owner',
  'vote',
  'elimination',
  'none',
]);

export const isExitPolicy = (v: unknown): v is ExitPolicy =>
  typeof v === 'string' && (EXIT_POLICIES as readonly string[]).includes(v);

/** The actor a removal vote would remove, or null for an ordinary vote. */
export const removalTarget = (log: string, motion: string): string | null => {
  for (const e of parseEntries(log)) {
    if (e.type === 'BALLOT_OPENED' && e.fields['Motion'] === motion) return e.fields['Removes'] ?? null;
  }
  return null;
};

/**
 * A carried removal vote removes its target (EXIT_VOTE). Declared by the engine,
 * like the elimination cull: the vote decided, so no actor needs to record it.
 */
export const removeByVote = (log: string, motion: string, at: string): RecordEntry | null => {
  const target = removalTarget(log, motion);
  if (target === null) return null;
  const seat = seatOf(log, target);
  if (seat === null) return null;
  return {
    type: 'ACTOR_EXITED',
    at,
    actor: 'RECORD',
    role: 'OPERATOR',
    fields: {
      'Actor affected': target,
      'Seat held': seat.role,
      'Exit type': 'EXIT_VOTE',
      Motion: motion,
      Declared: 'by the vote',
      Reason: `voted out on ${motion}`,
      Appealable: 'yes — escalate',
    },
  };
};

/**
 * The elimination cull: under `exit: elimination`, the actors on the losing side
 * of a decided vote are removed (EXIT_ELIMINATED). The minority is culled; a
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
  const yes = votes.filter((v) => v.vote === 'YES');
  const no = votes.filter((v) => v.vote === 'NO');
  const losers = yes.length > no.length ? no : no.length > yes.length ? yes : [];
  const entries: RecordEntry[] = [];
  for (const loser of losers) {
    const seat = seatOf(log, loser.actor);
    if (seat !== null) entries.push(eliminationExit(loser.actor, seat.role, at));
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
  readonly yes: number;
  readonly no: number;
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
 * `majority` is the default. `owner` holds no vote at all: the owner decides,
 * by enacting a motion directly. `both-sides` needs each of two opposing sides —
 * OPERATOR proposes, DELEGATE opposes — to vote and to carry it among themselves.
 */
export type Resolution = 'majority' | 'supermajority' | 'unanimity' | 'owner' | 'both-sides';

export const RESOLUTIONS: readonly Resolution[] = Object.freeze([
  'majority',
  'supermajority',
  'unanimity',
  'owner',
  'both-sides',
]);

export const isResolution = (v: unknown): v is Resolution =>
  typeof v === 'string' && (RESOLUTIONS as readonly string[]).includes(v);

/**
 * Each strategy is a pure function of the ballot and nothing else, so the same
 * votes and the same rule always yield the same verdict — the property the
 * record's auditability depends on (ADR-0007).
 */
const RESOLUTION_RULES: Readonly<
  Record<Resolution, (yes: number, no: number, abstentions: number) => { carried: boolean; reason: string }>
> = Object.freeze({
  // Never reached through the CLI — no vote can be opened under `owner` — but a
  // tally of stray votes must not carry anything.
  owner: () => ({ carried: false, reason: 'no vote is held — the owner decides (resolution: owner)' }),
  // Needs the voters' roles, so tallyBallot decides it before reaching this table.
  'both-sides': () => ({ carried: false, reason: 'both-sides is decided per side' }),
  majority: (yes, no) =>
    yes > no
      ? { carried: true, reason: `carried ${yes} to ${no}` }
      : {
          carried: false,
          reason: yes === no ? `tied ${yes} all — no majority, DEADLOCK` : `rejected ${yes} to ${no}`,
        },
  supermajority: (yes, no) => {
    // Two-thirds of the decisive votes, abstentions excluded.
    const carried = yes > 0 && yes * 3 >= (yes + no) * 2 && yes > no;
    return carried
      ? { carried: true, reason: `carried ${yes} to ${no} — two-thirds supermajority met` }
      : { carried: false, reason: `rejected ${yes} to ${no} — a two-thirds supermajority was required` };
  },
  unanimity: (yes, no, abstentions) => {
    // Every seated voter must enact; a single dissent or abstention hangs it.
    const carried = yes > 0 && no === 0 && abstentions === 0;
    if (carried) return { carried: true, reason: `carried unanimously, ${yes} to 0` };
    return {
      carried: false,
      reason:
        no > 0
          ? `rejected — unanimity required, ${no} against`
          : `no verdict — unanimity required, ${abstentions} abstained`,
    };
  },
});

/**
 * `both-sides`: the proposing side (OPERATOR) and the opposing side (DELEGATE)
 * must each vote, and each must carry the motion by a majority of its own votes.
 * Neither side can win by outnumbering the other.
 */
const bothSides = (votes: readonly CastVote[]): { carried: boolean; reason: string } => {
  const side = (role: Role) => {
    const own = votes.filter((v) => v.role === role);
    return {
      yes: own.filter((v) => v.vote === 'YES').length,
      no: own.filter((v) => v.vote === 'NO').length,
    };
  };
  const pro = side('OPERATOR');
  const con = side('DELEGATE');
  if (pro.yes + pro.no === 0) return { carried: false, reason: 'the proposing side (OPERATOR) has not voted' };
  if (con.yes + con.no === 0) return { carried: false, reason: 'the opposing side (DELEGATE) has not voted' };
  const proCarries = pro.yes > pro.no;
  const conCarries = con.yes > con.no;
  const tally = `proposing ${pro.yes}-${pro.no}, opposing ${con.yes}-${con.no}`;
  if (proCarries && conCarries) return { carried: true, reason: `both sides accept — ${tally}` };
  return {
    carried: false,
    reason: `${!proCarries && !conCarries ? 'neither side accepts' : proCarries ? 'the opposing side does not accept' : 'the proposing side does not accept'} — ${tally}`,
  };
};

export const tallyBallot = (
  log: string,
  motion: string,
  quorumRequired: number,
  override?: QuorumOverride | null,
  resolution: Resolution = 'majority',
): BallotOutcome => {
  const votes = votesFor(log, motion);
  const yes = votes.filter((v) => v.vote === 'YES').length;
  const no = votes.filter((v) => v.vote === 'NO').length;
  const abstentions = votes.filter((v) => v.vote === 'ABSTAIN').length;

  const quorum = checkQuorum({
    required: quorumRequired,
    present: yes + no,
    override,
  });

  if (!quorum.met) {
    return {
      motion,
      yes,
      no,
      abstentions,
      carried: false,
      quorum_met: false,
      quorum_required: quorumRequired,
      reason: quorum.reason ?? 'quorum not met',
    };
  }

  const decision = resolution === 'both-sides'
    ? bothSides(votes)
    : RESOLUTION_RULES[resolution](yes, no, abstentions);
  return {
    motion, yes, no, abstentions,
    carried: decision.carried,
    quorum_met: true,
    quorum_required: quorumRequired,
    reason:
      decision.carried && quorum.degraded ? `${decision.reason} (degraded quorum)` : decision.reason,
  };
};

/**
 * A standing veto rejects the motion, whatever the votes. Without this, a vetoed
 * motion still carried; under a protocol that closes at its verdict the session
 * then ended on a vetoed decision, and the veto — panel-review's defining
 * safeguard — did nothing (found dogfooding).
 */
export const applyVeto = (outcome: BallotOutcome, vetoed: boolean): BallotOutcome =>
  vetoed && outcome.carried
    ? { ...outcome, carried: false, reason: `vetoed — a veto stands against ${outcome.motion} (${outcome.reason})` }
    : outcome;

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
      Yes: String(outcome.yes),
      No: String(outcome.no),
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
 * vote could not.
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
  if (outcome.carried || outcome.yes !== outcome.no || !outcome.quorum_met) {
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
      Resolution: 'AUTHORITY must rule; the vote could not decide',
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
 * The tie suspended the session because the vote could not decide; only
 * AUTHORITY can supply the decision it could not reach (suspendForDeadlock:
 * "AUTHORITY must rule; the vote could not decide"). The casting vote decides
 * the Motion — carried or rejected — and the session resumes. Refuses unless the
 * session is actually deadlocked, so a casting vote can never override a vote
 * the vote did decide.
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

  // The casting vote is a real vote: YES to carry, NO to reject. It flows through
  // the ordinary tally, so every downstream reader (Enactment included) sees a
  // decided vote, not a special case only this command understands.
  const casting: RecordEntry = {
    type: 'VOTE_CAST',
    at,
    actor: authority,
    role: 'AUTHORITY',
    fields: {
      Motion: motion,
      Vote: decision === 'carry' ? 'YES' : 'NO',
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
