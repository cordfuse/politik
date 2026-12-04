/**
 * Session repo initializer — the session opening.
 *
 * The owner drops the Opening; this module produces the initial file set that
 * makes a git repository a Politik session. It is pure: it returns files to be
 * written, and performs no I/O itself. The caller commits them through an
 * ScmProvider, so the same initializer serves GitHub, a local scratch repo, or
 * a test.
 *
 * Layout follows POLITIK-ARCHITECTURE.md § SESSION REPO STRUCTURE. Validation
 * is ADR-0002's session opening rules, delegated to the charter module: a Charter
 * that fails opens nothing, and yields an INVALID state file recording why.
 *
 * Attribution: Steve Krisjanovs, Cordfuse
 */

import {
  validateCharter,
  parseCharter,
  charterFingerprint,
  instructionsFingerprint,
  type Charter,
  type CharterIssue,
  type ProtocolContext,
} from './charter.ts';
import { RECORD_TYPES, appendEntry } from './log.ts';
import { LEDGER_HEADER } from './ledger.ts';
import type { FileWrite } from './scm.ts';
import { createState, serializeState, type SessionStateFile } from './state.ts';

/* -------------------------------------------------------------------------- */
/* Inputs and results                                                          */
/* -------------------------------------------------------------------------- */

export interface OpenSessionInput {
  /** Raw CHARTER.md source, as authored by the owner. */
  readonly charter_source: string;
  /** Stable session identifier. Supplied by the caller — this module is pure. */
  readonly session_guid: string;
  /** ISO-8601 UTC timestamp for the Opening. Supplied by the caller. */
  readonly now: string;
  /** Human handle of the AUTHORITY dropping the Opening. */
  readonly owner: string;
  /** Resolved protocol, when available. Enables ADR-0002 rules 2 and 5. */
  readonly protocol?: ProtocolContext;
  /**
   * The session's instruction files present at session opening (ADR-0010 §4). Sealed
   * onto the SESSION_OPENED entry so a later rewrite is detected.
   */
  readonly instruction_files?: ReadonlyArray<{ readonly path: string; readonly content: string }>;
}

export type OpenSessionResult =
  | {
      readonly ok: true;
      readonly charter: Charter;
      readonly state: SessionStateFile;
      readonly files: readonly FileWrite[];
    }
  | {
      readonly ok: false;
      readonly issues: readonly CharterIssue[];
      /** INVALID state file — committed so the failure is on the record. */
      readonly state: SessionStateFile;
      readonly files: readonly FileWrite[];
    };

/* -------------------------------------------------------------------------- */
/* Templates                                                                   */
/* -------------------------------------------------------------------------- */

const openingDoc = (input: OpenSessionInput, charter: Charter | null, guid: string): string => {
  const lines = [
    '# OPENING',
    '',
    'Session identity and session opening record.',
    '',
    `- **Session GUID:** ${guid}`,
    `- **Protocol:** ${charter?.protocol ?? 'unresolved'}`,
    `- **Dropped by:** ${input.owner} (AUTHORITY)`,
    `- **Dropped at:** ${input.now}`,
    `- **Inherits from:** ${charter?.inherits_from ?? 'none (root node)'}`,
    '',
  ];
  return `${lines.join('\n')}\n`;
};

const LOG_PREAMBLE = [
  '# LOG',
  '',
  'Append-only attributed record of this proceeding. The RECORD agent writes;',
  'no actor edits an entry once committed.',
  '',
  '---',
  '',
].join('\n');

const log = (input: OpenSessionInput, charter: Charter, guid: string): string =>
  appendEntry(LOG_PREAMBLE, {
    type: RECORD_TYPES.SESSION_OPENED,
    at: input.now,
    actor: input.owner,
    role: 'AUTHORITY',
    fields: {
      'Charter SHA256': charterFingerprint(input.charter_source),
      'Charter locked': charter.session.immutable_charter ? 'yes' : 'no',
      ...(input.instruction_files === undefined || input.instruction_files.length === 0
        ? {}
        : { 'Instructions SHA256': instructionsFingerprint(input.instruction_files) }),
    },
    body: `Session opened. Session ${guid} convened under the attached Charter.`,
  });

const invalidLog = (
  input: OpenSessionInput,
  guid: string,
  issues: readonly CharterIssue[],
): string =>
  appendEntry(LOG_PREAMBLE, {
    type: RECORD_TYPES.SESSION_INVALID,
    at: input.now,
    actor: input.owner,
    role: 'AUTHORITY',
    body: [
      `session opening failed validation. Session ${guid} never opened.`,
      '',
      ...issues.map(
        (i) =>
          `- \`${i.field}\` — ${i.message}${i.rule === undefined ? '' : ` (ADR-0002 rule ${i.rule})`}`,
      ),
    ].join('\n'),
  });

const ledger = (charter: Charter): string =>
  [
    '# LEDGER',
    '',
    'Secretarial cost and token ledger for this proceeding.',
    '',
    `- **Visibility:** ${charter.ledger.visibility}`,
    `- **Cost ceiling:** ${charter.session.endurance.max_cost_usd ?? 'none declared'}`,
    `- **Motion ceiling:** ${charter.session.endurance.max_motions ?? 'none declared'}`,
    '',
    LEDGER_HEADER,
    '',
  ].join('\n') + '\n';

/** Placeholder so the directory exists in git, which tracks files not dirs. */
const keep = (purpose: string): string => `${purpose}\n`;

/**
 * Owner notification workflow, per RUNTIME.md § escalation Workflow.
 *
 * Written into the session repo — this is the Clerk automation the escalation
 * flow depends on: a push under `escalations/` emails the owner and tells
 * them where to commit their ruling.
 *
 * The path filter deliberately excludes rulings. A ruling is the owner's
 * answer; notifying them of their own reply would loop.
 *
 * Requires three repository secrets. Absent them the workflow fails loudly
 * rather than silently dropping the notification — an escalation nobody hears
 * is the failure mode this whole flow exists to prevent.
 */
const escalationWorkflow = (): string =>
  `name: escalation — Owner Notification

# Requires repository secrets: MAIL_USERNAME, MAIL_PASSWORD, OWNER_EMAIL
# See RUNTIME.md — the escalation flow

on:
  push:
    paths:
      - 'escalations/[0-9]*.md'

jobs:
  notify-owner:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Read escalation
        id: esc
        run: |
          FILE=$(ls escalations/[0-9]*.md | grep -v ruling | tail -1)
          echo "path=\${FILE}" >> "$GITHUB_OUTPUT"
          {
            echo "content<<POLITIK_EOF"
            cat "\${FILE}"
            echo "POLITIK_EOF"
          } >> "$GITHUB_OUTPUT"

      - name: Email Owner
        uses: dawidd6/action-send-mail@v3
        with:
          server_address: smtp.gmail.com
          server_port: 465
          username: \${{ secrets.MAIL_USERNAME }}
          password: \${{ secrets.MAIL_PASSWORD }}
          to: \${{ secrets.OWNER_EMAIL }}
          from: Politik Clerk
          subject: "escalation — \${{ github.repository }}"
          body: |
            An escalation has been raised.

            \${{ steps.esc.outputs.content }}

            Escalation: \${{ steps.esc.outputs.path }}
            Session:    \${{ github.server_url }}/\${{ github.repository }}

            Commit your ruling to: escalations/ruling-[n].md
            Session is suspended pending your response.
`;


/**
 * Heartbeat workflow — scheduled staleness detection.
 *
 * RUNTIME.md § Session Heartbeat: an hourly job checks the last record commit
 * and suspends the proceeding if nothing has happened within
 * `heartbeat_timeout_hours`.
 *
 * Runs `politik` via npx rather than assuming an install: a GitHub runner is a
 * fresh machine, and a session repo carries no toolchain of its own.
 *
 * Writes back to the repo when it suspends, which is why it needs
 * `contents: write` — a heartbeat that could detect staleness but not record it
 * would be a monitor, not a mechanism.
 */
const heartbeatWorkflow = (): string =>
  `name: Heartbeat — staleness detection

# NOTE — these jobs run \`npx --yes @cordfuse/politik\`, which requires the
# package to be published to npm. Until it is, they will fail on the runner.
# The governance they automate all works from the CLI in the meantime:
#   staleness -> politik heartbeat --suspend
#   rulings   -> politik rule

# A proceeding that goes quiet is not the same as one that was paused. This job
# marks it STALE, which is resumable and loses nothing (\`politik resume\`).

on:
  schedule:
    - cron: '0 * * * *'      # hourly, per RUNTIME.md § Session Heartbeat
  workflow_dispatch:

permissions:
  contents: write

jobs:
  heartbeat:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0     # the heartbeat is the last record commit

      - uses: actions/setup-node@v4
        with:
          node-version: '22'

      - name: Check the heartbeat
        id: beat
        run: npx --yes @cordfuse/politik heartbeat --dir . --suspend || true

      - name: Commit a suspension, if one was recorded
        run: |
          if [ -n "$(git status --porcelain LOG.md STATE.json)" ]; then
            git config user.name  'Politik Clerk'
            git config user.email 'clerk@politik.local'
            git add LOG.md STATE.json
            git commit -m 'SESSION_STALE — heartbeat window elapsed'
            git push
          else
            echo 'still beating; nothing to record'
          fi
`;

/**
 * Ruling workflow — resume on a committed ruling.
 *
 * RUNTIME.md § escalation: "GitHub Actions detects ruling commit → session
 * resumes". An owner who commits \`escalations/ruling-NNN.md\` directly, rather
 * than through the CLI, should not also have to remember to resume the session.
 *
 * The path filter matches only rulings. Matching the whole \`escalations/\`
 * directory would fire on the escalation that caused the suspension and resume
 * a session nobody had ruled on.
 */
const rulingWorkflow = (): string =>
  `name: Ruling — resume the session

# NOTE — these jobs run \`npx --yes @cordfuse/politik\`, which requires the
# package to be published to npm. Until it is, they will fail on the runner.
# The governance they automate all works from the CLI in the meantime:
#   staleness -> politik heartbeat --suspend
#   rulings   -> politik rule

on:
  push:
    paths:
      - 'escalations/ruling-*.md'

permissions:
  contents: write

jobs:
  resume:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-node@v4
        with:
          node-version: '22'

      - name: Resume, if the session is suspended for an escalation
        run: |
          STATE=$(node -e "console.log(JSON.parse(require('fs').readFileSync('STATE.json','utf8')).state)")
          CAUSE=$(node -e "const s=JSON.parse(require('fs').readFileSync('STATE.json','utf8'));console.log(s.suspension?.cause ?? '')")

          # Only an escalation resumes this way. A misconduct
          # requires external review, and an owner order is the owner's to
          # lift — resuming around either would route past the governance that
          # stopped the session.
          if [ "$STATE" = "SUSPENDED" ] && [ "$CAUSE" = "ESCALATION" ]; then
            npx --yes @cordfuse/politik rule \\
              --dir . --actor "$GITHUB_ACTOR" --role AUTHORITY \\
              --outcome NOTED \\
              --body "Ruling committed to the repository. Recorded by the Clerk workflow."

            git config user.name  'Politik Clerk'
            git config user.email 'clerk@politik.local'
            git add LOG.md STATE.json escalations/
            git commit -m 'RULING — session resumes' || true
            git push
          else
            echo "state=$STATE cause=$CAUSE — nothing to resume"
          fi
`;

/* -------------------------------------------------------------------------- */
/* session opening                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Execute the session opening.
 *
 * On pass: the full session file set with `STATE.json.state = CONVENED`
 * (ADR-0002 rule 8). On failure: an INVALID state file plus a record entry
 * naming every violated rule, so the refusal is itself on the record.
 */
export const openSession = (input: OpenSessionInput): OpenSessionResult => {
  const parsed = parseCharter(input.charter_source);

  const invalid = (issues: readonly CharterIssue[], charter: Charter | null): OpenSessionResult => {
    const state = createState({
      session_guid: input.session_guid,
      protocol: charter?.protocol ?? '',
      state: 'INVALID',
      quorum: { required: charter?.session.quorum ?? 0, present: 0 },
      updated_at: input.now,
    });
    return {
      ok: false,
      issues,
      state,
      files: [
        { path: 'CHARTER.md', content: input.charter_source },
        { path: 'STATE.json', content: serializeState(state) },
        { path: 'LOG.md', content: invalidLog(input, input.session_guid, issues) },
        { path: 'OPENING.md', content: openingDoc(input, charter, input.session_guid) },
      ],
    };
  };

  if (!parsed.ok) return invalid(parsed.issues, null);

  const charter = parsed.charter;
  const validation = validateCharter(charter, input.protocol);
  if (!validation.valid) return invalid(validation.issues, charter);

  const state = createState({
    session_guid: input.session_guid,
    protocol: charter.protocol,
    state: 'CONVENED',
    quorum: { required: charter.session.quorum, present: 0 },
    updated_at: input.now,
  });

  const files: FileWrite[] = [
    { path: 'CHARTER.md', content: input.charter_source },
    { path: 'STATE.json', content: serializeState(state) },
    { path: 'LOG.md', content: log(input, charter, input.session_guid) },
    { path: 'OPENING.md', content: openingDoc(input, charter, input.session_guid) },
    { path: 'roles/.gitkeep', content: keep('Role capability definitions.') },
    { path: 'actors/.gitkeep', content: keep('Actor profiles — who plays each role.') },
    { path: 'motions/.gitkeep', content: keep('Tabled business.') },
    { path: 'escalations/.gitkeep', content: keep('escalations and rulings.') },
    { path: '.github/workflows/escalation.yml', content: escalationWorkflow() },
    { path: '.github/workflows/heartbeat.yml', content: heartbeatWorkflow() },
    { path: '.github/workflows/ruling.yml', content: rulingWorkflow() },
  ];

  if (charter.ledger.enabled) {
    files.push({ path: charter.ledger.path, content: ledger(charter) });
  }

  return { ok: true, charter, state, files };
};
