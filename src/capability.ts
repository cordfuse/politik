/**
 * Actor capability profiles — the three dimensions.
 *
 * A Charter declares what a constituency *requires*; an actor declares what
 * they *are*. This module decides whether the two match, at session opening and again
 * before an agent is spawned.
 *
 * The dimensions (POLITIK-ARCHITECTURE.md § Actor Capability Profile):
 *
 *  1. Role tier — trust and verbs. Already enforced elsewhere.
 *  2. Hard skills — domain competence, `required` and `excluded`.
 *  3. Model / knowledge grade — the underlying intelligence, per seat.
 *
 * Plus the mandate a seat expects. Every dimension here gates seating; a
 * profile field that gated nothing (personality archetypes, soft skills) was
 * removed rather than kept as an unmeasured variable.
 *
 * `excluded` matters as much as `required`, and is the less obvious of the two:
 * an actor working outside its domain does not fail loudly, it produces
 * confident wrong output. Excluding a skill is how a Charter says "not this,
 * even though you could".
 *
 * Attribution: Steve Krisjanovs, Cordfuse
 */

import { parse as parseYaml } from 'yaml';

import { splitFrontmatter, type Constituency } from './charter.ts';
import type { RecordEntry } from './log.ts';
import type { Role } from './canon.ts';

/* -------------------------------------------------------------------------- */
/* Profile                                                                     */
/* -------------------------------------------------------------------------- */

export interface ActorProfile {
  readonly actor: string;
  readonly role: Role;
  readonly hard_skills?: readonly string[];
  readonly model?: string | null;
  /** ISO year-month, e.g. `2025-01`. */
  readonly knowledge_cutoff?: string | null;
  readonly mandate_alignment?: string | null;
}

export interface CapabilityIssue {
  readonly dimension: 'hard_skills' | 'model' | 'knowledge_cutoff' | 'mandate';
  readonly severity: 'fail' | 'warn';
  readonly message: string;
}

export interface CapabilityCheck {
  readonly ok: boolean;
  readonly issues: readonly CapabilityIssue[];
}

/* -------------------------------------------------------------------------- */
/* Model grade                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Does the actor's model satisfy the seat's requirement?
 *
 * Deliberately an exact-match check rather than a capability ranking. Ordering
 * models by "smartness" would mean this module carrying an opinion about every
 * vendor's lineup, going stale the week a new one ships, and silently
 * downgrading a session when it guessed wrong. A Charter that wants to accept
 * several models can name the one it requires and leave `preferred` advisory.
 */
const modelSatisfies = (required: string | null, actual: string | null): boolean => {
  if (required === null) return true;
  if (actual === null) return false;
  // Tolerate vendor suffixes: `claude-opus-4-8[1m]` satisfies `claude-opus-4-8`.
  return actual === required || actual.startsWith(`${required}[`);
};

/** Is the actor's knowledge cutoff at or after the seat's minimum? */
const cutoffSatisfies = (minimum: string | null, actual: string | null): boolean => {
  if (minimum === null) return true;
  if (actual === null) return false;
  return actual >= minimum;
};

/* -------------------------------------------------------------------------- */
/* Check                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Check an actor against the constituency it would be seated in.
 *
 * Hard failures block the seating; warnings are recorded and proceed. The split
 * follows the architecture: the engine "validates model compliance at session opening
 * and refuses to spawn a mismatched model", while a preferred-but-absent model
 * is a configuration gap, not a disqualification.
 */
export const checkCapability = (
  profile: ActorProfile,
  constituency: Constituency,
): CapabilityCheck => {
  const issues: CapabilityIssue[] = [];
  const held = new Set(profile.hard_skills ?? []);

  for (const required of constituency.hard_skills.required) {
    if (!held.has(required)) {
      issues.push({
        dimension: 'hard_skills',
        severity: 'fail',
        message: `missing required hard skill: ${required}`,
      });
    }
  }

  for (const excluded of constituency.hard_skills.excluded) {
    if (held.has(excluded)) {
      // Not a warning: an actor working an excluded domain produces confident
      // wrong output, which is worse than producing nothing.
      issues.push({
        dimension: 'hard_skills',
        severity: 'fail',
        message: `holds excluded skill: ${excluded} — this seat excludes that domain`,
      });
    }
  }

  if (!modelSatisfies(constituency.model.required, profile.model ?? null)) {
    issues.push({
      dimension: 'model',
      severity: 'fail',
      message: `model ${profile.model ?? 'unknown'} does not satisfy required ${constituency.model.required}`,
    });
  }

  if (
    constituency.model.preferred !== null &&
    profile.model !== null &&
    profile.model !== undefined &&
    !modelSatisfies(constituency.model.preferred, profile.model)
  ) {
    issues.push({
      dimension: 'model',
      severity: 'warn',
      message: `model ${profile.model} is not the preferred ${constituency.model.preferred}`,
    });
  }

  if (!cutoffSatisfies(constituency.model.knowledge_cutoff_minimum, profile.knowledge_cutoff ?? null)) {
    issues.push({
      dimension: 'knowledge_cutoff',
      severity: 'fail',
      message: `knowledge cutoff ${profile.knowledge_cutoff ?? 'unknown'} is before the required ${constituency.model.knowledge_cutoff_minimum}`,
    });
  }

  if (
    constituency.mandate_alignment !== null &&
    profile.mandate_alignment !== constituency.mandate_alignment
  ) {
    issues.push({
      dimension: 'mandate',
      severity: 'warn',
      message: `mandate ${profile.mandate_alignment ?? 'unstated'} does not match the seat's ${constituency.mandate_alignment}`,
    });
  }


  return { ok: !issues.some((i) => i.severity === 'fail'), issues };
};

/* -------------------------------------------------------------------------- */
/* Skill mismatch                                                              */
/* -------------------------------------------------------------------------- */

export interface MismatchInput {
  readonly at: string;
  readonly actor: string;
  readonly role: Role;
  /** What the actor produced that fell outside its competence. */
  readonly observed: string;
  readonly excluded_domain: string;
  /** Charter setting for this constituency. */
  readonly auto_demotion: boolean;
}

/**
 * Record a SKILL_MISMATCH fault.
 *
 * Fires when record performance reveals a mismatch that session opening did not
 * catch — output in an excluded domain, or repeated failure on required domain
 * work. Consequence depends on the Charter: auto-demote where permitted,
 * otherwise escalate to the owner.
 *
 * The record is permanent either way. Future sessions plan against it, which is
 * the point of keeping actor performance history at all.
 */
export const skillMismatch = (input: MismatchInput): RecordEntry => ({
  type: 'FAULT_ACTOR',
  at: input.at,
  actor: 'RECORD',
  role: 'OPERATOR',
  fields: {
    Subtype: 'SKILL_MISMATCH',
    'Actor affected': input.actor,
    'Seat held': input.role,
    'Excluded domain': input.excluded_domain,
    Observed: input.observed,
    Consequence: input.auto_demotion
      ? 'auto-demotion (permitted by Charter)'
      : 'escalated to the owner — auto_demotion is false',
    Record: 'permanent — future sessions plan against this',
  },
});

/* -------------------------------------------------------------------------- */
/* Loading                                                                     */
/* -------------------------------------------------------------------------- */

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

/**
 * Parse an actor profile from `actors/<handle>.md`.
 *
 * Same shape as a Charter: YAML frontmatter the engine reads, prose the humans
 * read. An actor file with no frontmatter is not an error — it is a profile
 * that declares nothing, which a Charter requiring nothing will accept.
 */
export const parseProfile = (source: string, fallbackActor: string): ActorProfile | null => {
  const split = splitFrontmatter(source);
  if (split === null) return null;

  let raw: unknown;
  try {
    raw = parseYaml(split.yaml);
  } catch {
    return null;
  }
  if (!isObject(raw)) return null;

  const model = isObject(raw['model']) ? raw['model'] : {};
  return {
    actor: typeof raw['actor'] === 'string' ? raw['actor'] : fallbackActor,
    role: (typeof raw['role'] === 'string' ? raw['role'] : 'MEMBER') as Role,
    hard_skills: strings(raw['hard_skills']),
    model: typeof model['name'] === 'string' ? model['name'] : (typeof raw['model'] === 'string' ? raw['model'] : null),
    knowledge_cutoff:
      typeof model['knowledge_cutoff'] === 'string' ? model['knowledge_cutoff'] : null,
    mandate_alignment:
      typeof raw['mandate_alignment'] === 'string' ? raw['mandate_alignment'] : null,
  };
};
