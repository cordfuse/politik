/**
 * Actor lifecycle — seating, moving and removing actors.
 *
 * Implements the CANON verbs that change who holds what: HIRE, FIRE, PROMOTE,
 * DEMOTE, EXPEL, VETO, SPAWN and EXIT.
 *
 * The design constraint that shapes everything here is RUNTIME.md § Actor
 * Elimination: an immutable record shows *that* an actor was removed but not
 * *why*, or whether the why was legitimate. So every removal must declare an
 * exit type, and the taxonomy deliberately distinguishes forms of leaving that
 * look identical in a naive log — an operator who conceded on the merits and one
 * who was pressured out record differently, on purpose.
 *
 * Pure, like the rest of the governance layer. These functions produce record
 * entries; the caller commits them.
 *
 * Attribution: Steve Krisjanovs, Cordfuse
 */

import { ROLE_PRECEDENCE, isRole, type Role } from './canon.ts';
import { appendEntry, parseEntries, type RecordEntry } from './log.ts';
import { createState } from './state.ts';
import type { SessionStateFile } from './state.ts';
import type { ExitPolicy } from './ballot.ts';

/* -------------------------------------------------------------------------- */
/* Exit taxonomy                                                               */
/* -------------------------------------------------------------------------- */

export const EXIT_TYPES = [
  'EXIT_PERFORMANCE',
  'EXIT_PROTOCOL',
  'EXIT_VOTE',
  'EXIT_VOLUNTARY_CONCESSION',
  'EXIT_VOLUNTARY_STRATEGIC',
  'EXIT_VOLUNTARY_COERCED',
  'EXIT_ELIMINATED',
  'EXIT_OWNER',
  'EXIT_DISPUTED',
] as const;

export type ExitType = (typeof EXIT_TYPES)[number];

export const isExitType = (v: unknown): v is ExitType =>
  typeof v === 'string' && (EXIT_TYPES as readonly string[]).includes(v);

/** Exits an actor declares about themselves. */
const VOLUNTARY: readonly ExitType[] = Object.freeze([
  'EXIT_VOLUNTARY_CONCESSION',
  'EXIT_VOLUNTARY_STRATEGIC',
  'EXIT_VOLUNTARY_COERCED',
]);

export const isVoluntary = (type: ExitType): boolean => VOLUNTARY.includes(type);

export class ActorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ActorError';
  }
}

/* -------------------------------------------------------------------------- */
/* Seat state                                                                  */
/* -------------------------------------------------------------------------- */

export interface Seat {
  readonly actor: string;
  readonly role: Role;
  readonly seated_at: string;
  /** Registry id of the agent that plays this actor; null for a human. */
  readonly agent: string | null;
  /** Model the agent runs, as hired; null for the agent's own default. */
  readonly model: string | null;
}

/** The value a hire entry records when no model was pinned. */
export const AGENT_DEFAULT_MODEL = '(agent default)';

/**
 * Who currently holds a seat, read back from the record.
 *
 * The record is the register: there is no separate roster to fall out of sync
 * with the record. An actor is seated if they were admitted and have not since
 * exited, and their role is whatever the most recent PROMOTE or DEMOTE made it.
 */
export const seats = (log: string): readonly Seat[] => {
  const held = new Map<string, Seat>();

  for (const entry of parseEntries(log)) {
    const subject = entry.fields['Actor affected'];
    if (subject === undefined) continue;

    switch (entry.type) {
      case 'ACTOR_HIRED': {
        const role = entry.fields['Role'];
        if (role !== undefined) {
          const model = entry.fields['Model'];
          held.set(subject, {
            actor: subject,
            role: role as Role,
            seated_at: entry.at,
            agent: entry.fields['Agent'] ?? null,
            model: model === undefined || model === AGENT_DEFAULT_MODEL ? null : model,
          });
        }
        break;
      }
      case 'ACTOR_PROMOTED':
      case 'ACTOR_DEMOTED': {
        const to = entry.fields['To'];
        const existing = held.get(subject);
        if (to !== undefined && existing !== undefined) {
          held.set(subject, { ...existing, role: to as Role });
        }
        break;
      }
      case 'ACTOR_EXITED':
        held.delete(subject);
        break;
      default:
        break;
    }
  }

  return [...held.values()];
};

export const seatOf = (log: string, actor: string): Seat | null =>
  seats(log).find((s) => s.actor === actor) ?? null;

/* -------------------------------------------------------------------------- */
/* Common guards                                                               */
/* -------------------------------------------------------------------------- */

interface ActInput {
  readonly at: string;
  /** Who is performing the act. */
  readonly actor: string;
  readonly role: Role;
  readonly state: SessionStateFile;
}

const requireConvened = (state: SessionStateFile, verb: string): void => {
  if (state.state !== 'CONVENED') {
    throw new ActorError(`cannot ${verb} while the session is ${state.state}`);
  }
};

/**
 * Verbs that move actors between roles are AUTHORITY powers.
 *
 * RUNTIME.md § Constitutional Capture names the abuse directly: AUTHORITY
 * "uses legitimately held powers to remove actors who would check those powers,
 * and promotes actors who will not". Restricting the verb does not prevent
 * that — nothing can, since the power is constitutional — but it keeps every
 * use of it attributed to the one role that can be held responsible.
 */
const requireAuthority = (input: ActInput, verb: string): void => {
  if (input.role !== 'AUTHORITY' && input.role !== 'DELEGATE') {
    throw new ActorError(
      `${verb} is an AUTHORITY power — ${input.actor} is ${input.role}`,
    );
  }
};

const rank = (role: Role): number => ROLE_PRECEDENCE.indexOf(role);

/* -------------------------------------------------------------------------- */
/* HIRE                                                                        */
/* -------------------------------------------------------------------------- */

export interface HireInput extends ActInput {
  readonly subject: string;
  readonly seat: Role;
  readonly reason: string;
  /** Registry id of the agent that will play this actor. Absent for a human. */
  readonly agent?: string;
  /** Model to pin. Needs an agent. Absent means the agent's own default. */
  readonly model?: string;
  /** What the Charter allows in this seat (empty lists allow anything). */
  readonly allowed?: { readonly agents: readonly string[]; readonly models: readonly string[] };
}

/** Bring a new actor into a convened proceeding. */
export const hire = (input: HireInput, log: string): {
  readonly entry: RecordEntry;
  readonly log: string;
} => {
  requireConvened(input.state, 'HIRE');
  requireAuthority(input, 'HIRE');

  if (!isRole(input.seat)) {
    throw new ActorError(`not a CANON role: ${String(input.seat)}`);
  }
  if (input.seat === 'AUTHORITY') {
    throw new ActorError(
      'AUTHORITY cannot be granted by HIRE — the owner is set when the session opens, not appointed',
    );
  }
  if (seatOf(log, input.subject) !== null) {
    throw new ActorError(`${input.subject} already holds a seat`);
  }
  // The agent and model are fixed here, in the log, for as long as the actor
  // holds the seat (ADR-0014). The Charter says which may be chosen.
  if (input.model !== undefined && input.agent === undefined) {
    throw new ActorError('a model needs an agent: hire with --agent <id> --model <id>');
  }
  const allowed = input.allowed ?? { agents: [], models: [] };
  if (input.agent !== undefined && allowed.agents.length > 0 && !allowed.agents.includes(input.agent)) {
    throw new ActorError(`the Charter does not allow agent ${input.agent} in the ${input.seat} seat (allowed: ${allowed.agents.join(', ')})`);
  }
  if (input.agent !== undefined && allowed.models.length > 0) {
    if (input.model === undefined) {
      throw new ActorError(`the ${input.seat} seat requires a pinned model (allowed: ${allowed.models.join(', ')}) — add --model`);
    }
    if (!allowed.models.includes(input.model)) {
      throw new ActorError(`the Charter does not allow model ${input.model} in the ${input.seat} seat (allowed: ${allowed.models.join(', ')})`);
    }
  }

  const entry: RecordEntry = {
    type: 'ACTOR_HIRED',
    at: input.at,
    actor: input.actor,
    role: input.role,
    fields: {
      'Actor affected': input.subject,
      Role: input.seat,
      ...(input.agent === undefined
        ? {}
        : { Agent: input.agent, Model: input.model ?? AGENT_DEFAULT_MODEL }),
      Reason: input.reason,
    },
  };
  return { entry, log: appendEntry(log, entry) };
};

/* -------------------------------------------------------------------------- */
/* PROMOTE / DEMOTE                                                            */
/* -------------------------------------------------------------------------- */

export interface MoveInput extends ActInput {
  readonly subject: string;
  readonly to: Role;
  readonly reason: string;
}

const move = (
  input: MoveInput,
  log: string,
  direction: 'PROMOTE' | 'DEMOTE',
): { readonly entry: RecordEntry; readonly log: string } => {
  requireConvened(input.state, direction);
  requireAuthority(input, direction);

  const seat = seatOf(log, input.subject);
  if (seat === null) throw new ActorError(`${input.subject} holds no seat`);

  if (!isRole(input.to)) {
    throw new ActorError(`not a CANON role: ${String(input.to)}`);
  }
  if (input.to === 'AUTHORITY') {
    throw new ActorError('no actor may be promoted into AUTHORITY');
  }
  if (seat.role === input.to) {
    throw new ActorError(`${input.subject} already sits as ${input.to}`);
  }

  const higher = rank(input.to) < rank(seat.role);
  if (direction === 'PROMOTE' && !higher) {
    throw new ActorError(`${input.to} is not above ${seat.role} — that is a DEMOTE`);
  }
  if (direction === 'DEMOTE' && higher) {
    throw new ActorError(`${input.to} is not below ${seat.role} — that is a PROMOTE`);
  }

  const entry: RecordEntry = {
    type: direction === 'PROMOTE' ? 'ACTOR_PROMOTED' : 'ACTOR_DEMOTED',
    at: input.at,
    actor: input.actor,
    role: input.role,
    fields: {
      'Actor affected': input.subject,
      From: seat.role,
      To: input.to,
      Reason: input.reason,
    },
  };
  return { entry, log: appendEntry(log, entry) };
};

export const promote = (input: MoveInput, log: string) => move(input, log, 'PROMOTE');
export const demote = (input: MoveInput, log: string) => move(input, log, 'DEMOTE');

/* -------------------------------------------------------------------------- */
/* EXIT — removal and withdrawal                                               */
/* -------------------------------------------------------------------------- */

export interface ExitInput extends ActInput {
  readonly subject: string;
  readonly exit_type: ExitType;
  readonly reason: string;
  /** True when the Charter requires a concession statement for voluntary exits. */
  readonly require_concession?: boolean;
  /** The Charter's exit policy. Absent means `owner`: the owner may remove alone. */
  readonly exit_policy?: ExitPolicy;
}

/**
 * Remove an actor, or record one withdrawing.
 *
 * Every removal declares an exit type. The taxonomy is the point: FIRE and
 * EXPEL both end a seat, but `EXIT_PERFORMANCE` and `EXIT_PROTOCOL` say
 * different things about why, and a reader of the record months later can tell
 * them apart.
 *
 * A voluntary exit may only be declared by the actor leaving. Letting a third
 * party record someone else's resignation is precisely the "voluntold" pattern
 * RUNTIME.md calls the most dangerous exit type — it produces the outcome of an
 * expulsion while generating none of the evidence one would leave.
 */
export const exitActor = (input: ExitInput, log: string): {
  readonly entry: RecordEntry;
  readonly log: string;
} => {
  requireConvened(input.state, 'EXIT');

  const seat = seatOf(log, input.subject);
  if (seat === null) throw new ActorError(`${input.subject} holds no seat`);
  if (!isExitType(input.exit_type)) {
    throw new ActorError(`not a CANON exit type: ${String(input.exit_type)}`);
  }
  if (seat.role === 'AUTHORITY') {
    throw new ActorError(
      'AUTHORITY cannot be removed from within the session — that is a misconduct, not an exit',
    );
  }

  const selfDeclared = input.actor === input.subject;

  if (isVoluntary(input.exit_type) && !selfDeclared) {
    throw new ActorError(
      `a voluntary exit may only be declared by the actor leaving — ${input.actor} cannot record it for ${input.subject}`,
    );
  }
  if (!isVoluntary(input.exit_type) && !selfDeclared) {
    requireAuthority(input, 'removal');
  }

  // The exit policy decides who can remove an actor. Leaving voluntarily is
  // always allowed: no policy can force someone to stay.
  if (!isVoluntary(input.exit_type)) {
    const policy = input.exit_policy ?? 'owner';
    if (policy === 'none') {
      throw new ActorError(
        'this session removes no one (exit: none) — an actor may only leave voluntarily',
      );
    }
    if (policy === 'elimination') {
      throw new ActorError(
        'under exit: elimination only the cull after a vote removes actors — an actor may otherwise only leave voluntarily',
      );
    }
    if (policy === 'vote') {
      throw new ActorError(
        `under exit: vote only a carried vote removes an actor — politik vote open --motion <id> --removes ${input.subject}`,
      );
    }
  }
  if (input.require_concession === true && isVoluntary(input.exit_type) && input.reason.trim() === '') {
    throw new ActorError(
      'this Charter requires a concession statement for a voluntary exit',
    );
  }
  if (input.reason.trim() === '') {
    throw new ActorError('an exit must state its reason — an unexplained removal is not attributable');
  }

  const entry: RecordEntry = {
    type: 'ACTOR_EXITED',
    at: input.at,
    actor: input.actor,
    role: input.role,
    fields: {
      'Actor affected': input.subject,
      'Seat held': seat.role,
      'Exit type': input.exit_type,
      Declared: selfDeclared ? 'by the actor' : `by ${input.actor} (${input.role})`,
      Reason: input.reason,
      Appealable: input.exit_type === 'EXIT_DISPUTED' ? 'under appeal' : 'yes — escalate',
    },
  };
  return { entry, log: appendEntry(log, entry) };
};

/**
 * An elimination exit, declared by the engine rather than an actor (ADR-0007,
 * exit: elimination). A Battle Royale culls the losing side of a vote; the
 * cull is EXIT_ELIMINATED and final, so it does not pass through the guarded
 * exit() path — no actor is declaring it and there is nothing to appeal.
 * AUTHORITY is never culled: the owner holds no seat in the register, so a
 * caller can never reach this with one.
 */
export const eliminationExit = (subject: string, seat: Role, at: string): RecordEntry => ({
  type: 'ACTOR_EXITED',
  at,
  actor: subject,
  role: seat,
  fields: {
    'Actor affected': subject,
    'Seat held': seat,
    'Exit type': 'EXIT_ELIMINATED',
    Declared: 'by the protocol — elimination',
    Reason: 'eliminated: backed the losing side of a vote under an elimination protocol',
    Appealable: 'no — elimination is final',
  },
});

/* -------------------------------------------------------------------------- */
/* VETO                                                                        */
/* -------------------------------------------------------------------------- */

export interface VetoInput extends ActInput {
  readonly motion: string;
  readonly reason: string;
  /** Roles the Charter grants DOMAIN_VETO. */
  readonly domain_veto: readonly Role[];
}

/**
 * Veto a Motion.
 *
 * Two sources of the power: AUTHORITY holds it constitutionally, and a Charter
 * may grant DOMAIN_VETO to a lower-trust role — the Jury in a Criminal Trial,
 * a statistical reviewer in Peer Review. The second is a declared inversion of
 * the trust hierarchy, never inferred from it.
 */
export const veto = (input: VetoInput, log: string): {
  readonly entry: RecordEntry;
  readonly log: string;
} => {
  requireConvened(input.state, 'VETO');

  const constitutional = input.role === 'AUTHORITY';
  const domain = input.domain_veto.includes(input.role);
  if (!constitutional && !domain) {
    throw new ActorError(
      `${input.role} holds no veto — AUTHORITY, or a role granted DOMAIN_VETO by the Charter`,
    );
  }
  if (input.reason.trim() === '') {
    throw new ActorError('a veto must state its grounds');
  }

  const entry: RecordEntry = {
    type: 'VETO_EXERCISED',
    at: input.at,
    actor: input.actor,
    role: input.role,
    fields: {
      Motion: input.motion,
      Basis: constitutional ? 'owner (AUTHORITY)' : 'DOMAIN_VETO granted by Charter',
      Grounds: input.reason,
      Effect: 'the Motion may not receive Enactment while this veto stands',
    },
  };
  return { entry, log: appendEntry(log, entry) };
};

/** Is there an outstanding veto against this Motion? (ADR-0004 Enactment condition.) */
export const vetoOutstanding = (log: string, motion: string): boolean =>
  parseEntries(log).some(
    (e) => e.type === 'VETO_EXERCISED' && e.fields['Motion'] === motion,
  );

/* -------------------------------------------------------------------------- */
/* SPAWN                                                                       */
/* -------------------------------------------------------------------------- */

export interface SpawnInput extends ActInput {
  /** Identifier of the child proceeding. */
  readonly child: string;
  readonly mandate: string;
}

/**
 * Refer business to a sub-session.
 *
 * Records the referral only. Creating the child repo is the caller's job — this
 * layer never performs I/O — but the parent's record carries the referral so
 * the chain from parent to child is on the record at both ends.
 */
export const spawnChild = (input: SpawnInput, log: string): {
  readonly entry: RecordEntry;
  readonly log: string;
} => {
  requireConvened(input.state, 'SPAWN');
  if (input.role === 'MEMBER' || input.role === 'OBSERVER') {
    throw new ActorError(`${input.role} may not refer business to a committee`);
  }
  if (input.mandate.trim() === '') {
    throw new ActorError('a referral must state the committee mandate');
  }

  const entry: RecordEntry = {
    type: 'COMMITTEE_SPAWNED',
    at: input.at,
    actor: input.actor,
    role: input.role,
    fields: {
      Child: input.child,
      Mandate: input.mandate,
      Parent: input.state.session_guid,
    },
  };
  return { entry, log: appendEntry(log, entry) };
};

/* -------------------------------------------------------------------------- */
/* Owner order                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Suspend the session by Owner order.
 *
 * The plainest of the suspension causes and, until now, unreachable: AUTHORITY
 * halting proceedings for a stated reason. Distinct from an escalation (an
 * actor asks) and from staleness (nobody acted) — here the owner decides, and
 * the record should say so rather than borrowing another cause's label.
 */
export const ownerOrder = (
  at: string,
  actor: string,
  role: Role,
  reason: string,
  state: SessionStateFile,
  log: string,
): {
  readonly entry: RecordEntry;
  readonly log: string;
  readonly state: SessionStateFile;
} => {
  if (role !== 'AUTHORITY') {
    throw new ActorError(`only AUTHORITY may suspend the session — ${actor} is ${role}`);
  }
  if (state.state !== 'CONVENED') {
    throw new ActorError(`the session is already ${state.state}`);
  }
  if (reason.trim() === '') {
    throw new ActorError('an owner order must state its reason');
  }

  const entry: RecordEntry = {
    type: 'OWNER_ORDER',
    at,
    actor,
    role,
    fields: {
      Reason: reason,
      'Session status': 'SUSPENDED — by order of the owner',
      Resolution: 'the owner resumes the session',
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
        cause: 'OWNER_ORDER',
        since: at,
        record_ref: 'LOG.md',
        escalation_ref: null,
      },
    }),
  };
};

/* -------------------------------------------------------------------------- */
/* Disputed exit                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Dispute one's own removal.
 *
 * RUNTIME.md § Actor Elimination: an actor may challenge their removal, and the
 * challenge suspends the session pending an owner ruling. Only the removed
 * actor may file — a third party disputing on someone's behalf would be the
 * mirror image of the voluntold problem, manufacturing a grievance the actor
 * never raised.
 */
export const disputeExit = (
  at: string,
  actor: string,
  grounds: string,
  state: SessionStateFile,
  log: string,
): {
  readonly entry: RecordEntry;
  readonly log: string;
  readonly state: SessionStateFile;
} => {
  const removal = parseEntries(log)
    .filter((e) => e.type === 'ACTOR_EXITED' && e.fields['Actor affected'] === actor)
    .at(-1);

  if (removal === undefined) {
    throw new ActorError(`${actor} has no recorded exit to dispute`);
  }
  if (removal.actor === actor) {
    throw new ActorError('an actor cannot dispute a departure they declared themselves');
  }
  if (grounds.trim() === '') {
    throw new ActorError('a disputed exit must state its grounds');
  }

  const entry: RecordEntry = {
    type: 'EXIT_DISPUTED',
    at,
    actor,
    role: (removal.fields['Seat held'] ?? 'MEMBER') as Role,
    fields: {
      'Actor affected': actor,
      'Removed by': removal.actor,
      'Original exit type': removal.fields['Exit type'] ?? 'unknown',
      Grounds: grounds,
      'Session status': 'SUSPENDED — awaiting an owner ruling on the removal',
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
        cause: 'DISPUTED_EXIT',
        since: at,
        record_ref: 'LOG.md',
        escalation_ref: null,
      },
    }),
  };
};

/**
 * AUTHORITY rules on a disputed exit, and the session resumes.
 *
 * The dispute suspended the session pending a ruling; this supplies it. UPHELD
 * overturns the removal and reinstates the actor to the seat they held; REVERSED
 * lets the removal stand. Either way the ruling lifts the suspension — the record
 * carries the decision and the session goes back to work. Only AUTHORITY rules
 * (the CLI gates the role); a bad-faith ruling is visible to everyone who can
 * read the repo, which is the only check on a captured chair the framework claims.
 */
export const resolveDispute = (
  at: string,
  ruler: string,
  ruling: 'UPHELD' | 'REVERSED',
  subject: string,
  state: SessionStateFile,
  log: string,
): {
  readonly entries: readonly RecordEntry[];
  readonly log: string;
  readonly reinstated: boolean;
  readonly state: SessionStateFile;
} => {
  if (state.state !== 'SUSPENDED' || state.suspension?.cause !== 'DISPUTED_EXIT') {
    throw new ActorError('the session is not under a disputed exit — there is nothing to rule on');
  }
  const entries = parseEntries(log);
  const dispute = entries
    .filter((e) => e.type === 'EXIT_DISPUTED' && e.fields['Actor affected'] === subject)
    .at(-1);
  if (dispute === undefined) {
    throw new ActorError(`${subject} has no disputed exit on the record`);
  }
  const removal = entries
    .filter((e) => e.type === 'ACTOR_EXITED' && e.fields['Actor affected'] === subject)
    .at(-1);
  const seat = (removal?.fields['Seat held'] ?? 'MEMBER') as Role;
  // A reinstated actor returns as it was hired: same agent, same model.
  const hired = entries
    .filter((e) => e.type === 'ACTOR_HIRED' && e.fields['Actor affected'] === subject)
    .at(-1);
  const hiredAgent = hired?.fields['Agent'];
  const agentFields: Record<string, string> = hiredAgent === undefined
    ? {}
    : { Agent: hiredAgent, Model: hired?.fields['Model'] ?? AGENT_DEFAULT_MODEL };
  const upheld = ruling === 'UPHELD';

  const rulingEntry: RecordEntry = {
    type: 'EXIT_RULING',
    at,
    actor: ruler,
    role: 'AUTHORITY',
    fields: {
      'Actor affected': subject,
      Ruling: ruling,
      Seat: seat,
      Outcome: upheld
        ? `the removal is overturned — ${subject} is reinstated to ${seat}`
        : `the removal stands — ${subject} remains out`,
      'Session status': 'CONVENED — the session resumes',
    },
  };

  const out: RecordEntry[] = [rulingEntry];
  if (upheld) {
    // Re-seat with a fresh ACTOR_HIRED so seats() counts the actor again. Not
    // the hire() helper — that requires a CONVENED session, and we are resolving
    // the suspension; the ruling itself is what lifts it.
    out.push({
      type: 'ACTOR_HIRED',
      at,
      actor: ruler,
      role: seat,
      fields: {
        'Actor affected': subject,
        Role: seat,
        ...agentFields,
        Reason: 'reinstated after a disputed exit was upheld',
      },
    });
  }

  let doc = log;
  for (const entry of out) doc = appendEntry(doc, entry);

  return {
    entries: out,
    log: doc,
    reinstated: upheld,
    state: createState({
      session_guid: state.session_guid,
      protocol: state.protocol,
      state: 'CONVENED',
      quorum: state.quorum,
      log_head: state.log_head,
      updated_at: at,
      updated_by: ruler,
      suspension: null,
    }),
  };
};

/* -------------------------------------------------------------------------- */
/* DELEGATE challenge                                                          */
/* -------------------------------------------------------------------------- */

/**
 * A DELEGATE formally challenges an AUTHORITY action (RUNTIME.md § DELEGATE
 * Challenge Verb).
 *
 * The point is attribution, not obstruction: AUTHORITY still prevails, but the
 * dissent is on the permanent record and names who objected and why. That is the
 * framework's whole answer to a bad-faith chair — the record is visible to
 * everyone who can read the repo. It does not suspend or overturn; it records.
 *
 * The `window_minutes` a Charter may set is a *pause* a hosted deployment with a
 * scheduler can enforce; the local engine has no daemon (by design), so the
 * durable mechanism here is the recorded, attributable challenge — the window is
 * carried on the entry as the declared intent, not enforced by this function.
 * Only a DELEGATE may challenge: it is their specific check on AUTHORITY.
 */
export const challengeAction = (
  at: string,
  challenger: string,
  challengerRole: Role,
  against: string,
  grounds: string,
  windowMinutes: number,
  log: string,
): {
  readonly entry: RecordEntry;
  readonly log: string;
} => {
  if (challengerRole !== 'DELEGATE') {
    throw new ActorError('only a DELEGATE may challenge an AUTHORITY action');
  }
  if (against.trim() === '') {
    throw new ActorError('a challenge must name the AUTHORITY action it disputes');
  }
  if (grounds.trim() === '') {
    throw new ActorError('a challenge must state its grounds');
  }

  const entry: RecordEntry = {
    type: 'DELEGATE_CHALLENGE',
    at,
    actor: challenger,
    role: 'DELEGATE',
    fields: {
      Against: against,
      Grounds: grounds,
      Window: `${windowMinutes} minutes`,
      Effect: 'the AUTHORITY action stands; this dissent is on the permanent record and attributable',
    },
  };

  return { entry, log: appendEntry(log, entry) };
};
