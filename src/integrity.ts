/**
 * Integrity — the bad-faith detector.
 *
 * Skills are capability, declared before seating (`capability.ts`). Bad faith is
 * not capability: it appears only in behaviour, over time. So this module does
 * not read a profile — it reads the immutable record for the bad-faith
 * signatures RUNTIME.md § The Voluntold Problem spells out, and surfaces them to
 * the owner. It **detects and reports; it never punishes** — "the audit trail
 * is the deterrent". The one case it cannot catch is a bad-faith Owner, and
 * nothing can, except the record being visible to everyone who can read the repo.
 *
 * Pure by construction: a function of the record and nothing else, so the same
 * record always yields the same findings — the property auditability depends on.
 *
 * Attribution: Steve Krisjanovs, Cordfuse
 */

import type { Role } from './canon.ts';
import { parseEntries } from './log.ts';

export type FindingKind = 'bad-faith' | 'good-faith';
export type Severity = 'high' | 'medium' | 'low' | 'praise';

export interface IntegrityFinding {
  readonly kind: FindingKind;
  /** Stable slug for the pattern, e.g. 'coerced-exit', 'serial-voluntold'. */
  readonly signature: string;
  readonly severity: Severity;
  /** Actors named in the finding — the subject first, then any implicated. */
  readonly actors: readonly string[];
  /** Human-readable statement of the pattern, citing the record. */
  readonly evidence: string;
}

/**
 * Review a session's record for bad-faith (and good-faith) patterns.
 *
 * v1 — single session:
 *  - coerced-exit       (bad faith, high)   — an EXIT_VOLUNTARY_COERCED: a voluntold.
 *  - strategic-withdrawal (bad faith, medium) — a strategic exit while a vote is open.
 *  - serial-voluntold   (bad faith, high)   — one OPERATOR seated for two+ voluntary exits.
 *  - honest-concession  (good faith)       — a reasoned EXIT_VOLUNTARY_CONCESSION.
 */
export const reviewIntegrity = (log: string): readonly IntegrityFinding[] => {
  const entries = parseEntries(log);
  const findings: IntegrityFinding[] = [];

  // Replayed session state, in record order.
  const openBallots = new Set<string>();
  const seated = new Map<string, Role>();
  // OPERATOR -> the actors whose voluntary exits they were seated for.
  const voluntaryUnder = new Map<string, string[]>();

  for (const entry of entries) {
    const f = entry.fields;
    switch (entry.type) {
      case 'BALLOT_OPENED': {
        const motion = f['Motion'];
        if (motion !== undefined) openBallots.add(motion);
        break;
      }
      case 'MOTION_CARRIED':
      case 'MOTION_REJECTED': {
        const motion = f['Motion'];
        if (motion !== undefined) openBallots.delete(motion);
        break;
      }
      case 'ACTOR_HIRED': {
        const who = f['Actor affected'];
        const role = f['Role'];
        if (who !== undefined && role !== undefined) seated.set(who, role as Role);
        break;
      }
      case 'ACTOR_PROMOTED':
      case 'ACTOR_DEMOTED': {
        const who = f['Actor affected'];
        const to = f['To'];
        if (who !== undefined && to !== undefined && seated.has(who)) seated.set(who, to as Role);
        break;
      }
      case 'ACTOR_EXITED': {
        const subject = f['Actor affected'] ?? entry.actor;
        const exitType = f['Exit type'] ?? '';
        const reason = (f['Reason'] ?? '').trim();
        const duringBallot = openBallots.size > 0;
        const operatorsPresent = [...seated.entries()]
          .filter(([who, role]) => role === 'OPERATOR' && who !== subject)
          .map(([who]) => who);

        if (exitType === 'EXIT_VOLUNTARY_COERCED') {
          findings.push({
            kind: 'bad-faith',
            signature: 'coerced-exit',
            severity: 'high',
            actors: [subject, ...operatorsPresent],
            evidence:
              `${subject} exited EXIT_VOLUNTARY_COERCED (voluntold) at ${entry.at}` +
              `${duringBallot ? ' while a vote was open' : ''}` +
              `${operatorsPresent.length > 0 ? ` — OPERATOR(s) seated: ${operatorsPresent.join(', ')}` : ''}`,
          });
        } else if (exitType === 'EXIT_VOLUNTARY_STRATEGIC' && duringBallot) {
          findings.push({
            kind: 'bad-faith',
            signature: 'strategic-withdrawal',
            severity: 'medium',
            actors: [subject],
            evidence:
              `${subject} filed EXIT_VOLUNTARY_STRATEGIC while a vote was open ` +
              `(${[...openBallots].join(', ')}) — withdrawing to affect a live vote`,
          });
        } else if (exitType === 'EXIT_VOLUNTARY_CONCESSION' && reason !== '') {
          findings.push({
            kind: 'good-faith',
            signature: 'honest-concession',
            severity: 'praise',
            actors: [subject],
            evidence: `${subject} conceded on merit, with a stated reason: "${reason.slice(0, 80)}"`,
          });
        }

        if (exitType === 'EXIT_VOLUNTARY_COERCED' || exitType === 'EXIT_VOLUNTARY_STRATEGIC') {
          for (const operator of operatorsPresent) {
            const list = voluntaryUnder.get(operator) ?? [];
            list.push(subject);
            voluntaryUnder.set(operator, list);
          }
        }
        seated.delete(subject);
        break;
      }
      default:
        break;
    }
  }

  // Serial voluntold: one OPERATOR present for two or more voluntary exits is the
  // record pattern that outlives any single deniable withdrawal.
  for (const [operator, affected] of voluntaryUnder) {
    if (affected.length >= 2) {
      findings.push({
        kind: 'bad-faith',
        signature: 'serial-voluntold',
        severity: 'high',
        actors: [operator, ...affected],
        evidence:
          `${operator} (OPERATOR) was seated for ${affected.length} voluntary exits — ` +
          `${affected.join(', ')}. No single exit proves coercion; the pattern is the evidence.`,
      });
    }
  }

  return findings;
};
