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
  type ProtocolMode,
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
 * Behavioural expectations implied by each mode.
 *
 * These are *warnings*, not errors: the architecture describes modes as
 * families, not as constraints, and a protocol author may have a reason. But a
 * mismatch is nearly always a mistake, and silently shipping one produces
 * sessions that behave unlike every sibling protocol in their family.
 */
const MODE_EXPECTATIONS: Readonly<
  Record<ProtocolMode, { no_escalation?: boolean; no_record?: boolean; immutable_charter?: boolean }>
> = Object.freeze({
  constitutional: { no_escalation: false, no_record: false },
  authoritarian: { no_record: false },
  darwinist: { no_record: false },
  ephemeral: { no_record: true },
  immutable: { immutable_charter: true },
});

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

  const expectations = MODE_EXPECTATIONS[protocol.mode];
  for (const [flag, expected] of Object.entries(expectations)) {
    const actual = protocol[flag as 'no_escalation' | 'no_record' | 'immutable_charter'];
    if (actual !== expected) {
      findings.push({
        severity: 'warning',
        field: flag,
        message: `${protocol.mode} protocols normally set ${flag}: ${String(expected)}`,
      });
    }
  }

  // A recording protocol whose record evaporates is self-contradictory.
  if (protocol.record_mode === 'ephemeral' && !protocol.no_record) {
    findings.push({
      severity: 'error',
      field: 'record_mode',
      message: 'ephemeral record_mode requires no_record: true — the record cannot both persist and not',
    });
  }

  if (protocol.no_record && protocol.record_mode !== 'ephemeral') {
    findings.push({
      severity: 'warning',
      field: 'no_record',
      message: `no_record: true with record_mode: ${protocol.record_mode} — expected ephemeral`,
    });
  }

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
  readonly mode?: ProtocolMode;
}

/**
 * Generate a protocol manifest skeleton.
 *
 * A protocol is its rules: mechanics and behavioural flags. There is no
 * vocabulary to translate — every protocol speaks CANON.
 */
export const generateProtocol = (options: GenerateOptions): string => {
  const mode = options.mode ?? 'constitutional';
  const expectations = MODE_EXPECTATIONS[mode];

  return `# ${options.name} — protocol manifest.
#
# Generated skeleton. Set the rules; a protocol has no vocabulary of its own.
#
# Lint before shipping:  politik protocol lint protocols/${options.name}.yml

protocol:
  name: ${options.name}
  version: 0.1.0
  mode: ${mode}
  record_mode: anchored

  domain_veto: []
  no_escalation: ${expectations.no_escalation ?? false}
  no_record: ${expectations.no_record ?? false}
  immutable_charter: ${expectations.immutable_charter ?? false}
`;
};
