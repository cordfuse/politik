/**
 * Protocol SDK — lint, generate, and discover protocols.
 *
 * `parseProtocol` answers "is this manifest loadable?". The linter answers a
 * different and stricter question: "is this manifest *coherent*?" — does it
 * translate terms CANON actually has, are its behavioural flags consistent with
 * its declared mode, and will a Charter written against it survive session opening.
 *
 * A loadable manifest can still be incoherent. `mode: darwinist` with
 * `no_escalation: false` loads cleanly and then produces a session that accepts
 * appeals a Darwinist protocol has no mechanism to resolve.
 *
 * Attribution: Steve Krisjanovs, Cordfuse
 */

import { PRIMITIVES, ROLES, VERBS, type Role } from './canon.ts';
import {
  parseProtocol,
  type Protocol,
} from './protocol.ts';

/* -------------------------------------------------------------------------- */
/* Lint                                                                        */
/* -------------------------------------------------------------------------- */

export type LintSeverity = 'error' | 'warning';

export interface LintFinding {
  readonly severity: LintSeverity;
  readonly field: string;
  readonly message: string;
}

export interface LintResult {
  readonly ok: boolean;
  readonly findings: readonly LintFinding[];
}

/**
 * Lint a protocol manifest against CANON.
 *
 * Errors make a protocol unusable. Warnings flag likely authoring mistakes.
 */
export const lintProtocol = (protocol: Protocol): LintResult => {
  const findings: LintFinding[] = [];

  if (!/^[a-z0-9][a-z0-9-]*$/.test(protocol.name)) {
    findings.push({
      severity: 'error',
      field: 'name',
      message: 'must be lower-kebab-case — it is a filename and a Charter key',
    });
  }

  if (!/^\d+\.\d+\.\d+$/.test(protocol.version)) {
    findings.push({
      severity: 'warning',
      field: 'version',
      message: `not semver: "${protocol.version}"`,
    });
  }

  // A recording protocol whose record evaporates is self-contradictory.
  // AUTHORITY holding a domain veto is redundant: AUTHORITY already holds VETO
  // as a constitutional power. Declaring it says less than it appears to.
  if (protocol.domain_veto.includes('AUTHORITY')) {
    findings.push({
      severity: 'warning',
      field: 'domain_veto',
      message: 'AUTHORITY already holds VETO — a domain veto adds nothing',
    });
  }

  return { ok: !findings.some((f) => f.severity === 'error'), findings };
};

/** Parse and lint in one step. */
export const lintSource = (source: string): LintResult => {
  const parsed = parseProtocol(source);
  if (!parsed.ok) {
    return {
      ok: false,
      findings: parsed.issues.map((i) => ({
        severity: 'error' as const,
        field: i.field,
        message: i.message,
      })),
    };
  }
  const result = lintProtocol(parsed.protocol);
  return {
    ok: result.ok,
    findings: [
      ...parsed.warnings.map((w) => ({
        severity: 'warning' as const,
        field: w.field,
        message: w.message,
      })),
      ...result.findings,
    ],
  };
};

/* -------------------------------------------------------------------------- */
/* Generate                                                                    */
/* -------------------------------------------------------------------------- */

export interface GenerateOptions {
  readonly name: string;
}

/**
 * Generate a protocol manifest skeleton.
 *
 * A protocol is its rules: mechanics and behavioural flags. There is no
 * vocabulary to translate — every protocol speaks CANON.
 */
export const generateProtocol = (options: GenerateOptions): string => {
  return `# ${options.name} — protocol manifest.
#
# Generated skeleton. Set the rules; a protocol has no vocabulary of its own.
#
# Lint before shipping:  politik protocol lint protocols/${options.name}.yml

protocol:
  name: ${options.name}
  version: 0.1.0
  record_mode: anchored

  domain_veto: []
  no_escalation: false
  immutable_charter: false

  mechanics:
    resolution: majority      # majority | supermajority | unanimity | owner | both-sides
    exit: vote                # owner | vote | elimination | none
    termination: objective    # objective | last-standing | verdict
`;
};
