/**
 * politik — command line interface.
 *
 * Thin shell over the library: every command parses arguments, calls a pure
 * function, and renders the result. No governance logic lives here. If a
 * decision is being made in this file, it is in the wrong place.
 *
 * Attribution: Steve Krisjanovs, Cordfuse
 */

import { existsSync, readFileSync } from 'node:fs';
import { readFile, readdir, writeFile, mkdir, rename, rm } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { isRole, type Role } from './canon.ts';
import { charterFingerprint, instructionsFingerprint, parseCharter, validateCharter } from './charter.ts';
import { openSession } from './init.ts';
import { initSessionRepo } from './git.ts';
import { parseState, serializeState, type SessionStateFile } from './state.ts';
import { INSTRUCTION_FILES, bootstrapTemplate, pointerFiles, scaffoldTemplates } from './templates/session.ts';
import { generateProtocol, lintSource } from './protocol-sdk.ts';
import { diagnose } from './doctor.ts';
import {
  isPendingId, listPending, readPending, removePending, stagePending, withDir,
  type ConstitutionalAct,
} from './pending.ts';
import { createInterface } from 'node:readline/promises';
import {
  configureClone, disableSync, discardTo, enableSync, fastForward, fetchRemote, gitx, headSha,
  operatorHandle, operatorIdentity, pushRecord, syncConfig, syncNow,
} from './remote.ts';
import {
  CONFIRMED_BY_OWNER, detectHarness, isOwnerAtTerminal, provenanceTrailers, requestedVia,
} from './operator.ts';
import { runTurn } from './runner.ts';
import { GitTransport } from './transport.ts';
import { conflictEntry, detectRecordConflicts, openConflicts, resolveConflict } from './conflict.ts';
import { parseEnvelope, isEligible, type Envelope } from './envelope.ts';
import { commitRecord, type CommitResult } from './git.ts';
import { discoverTree, rollUp, detectCascades, type FederationNode } from './federation.ts';
import { standings, type RankBy } from './standings.ts';
import {
  isPairingFormat, matchCreatedEntry, matchDecidedEntry, matches, pairRound, reportMatch,
} from './tournament.ts';
import { cascadeAlerts, cascadeEntry, recordOnNode } from './tree.ts';
import {
  linkEntry, projectEnactment, projectBallot, projectEscalation,
  projectionEntry, resolveProvider,
} from './projection.ts';
import { appendLedgerRow, checkCostCeiling, totals } from './ledger.ts';
import { findHarness } from './harnesses.ts';
import { checkHeartbeat, lastSnapshot, markStale, resume, snapshot } from './heartbeat.ts';
import { commitRuling, fileEscalation, type RulingOutcome } from './escalation.ts';
import {
  challengeAction, demote, disputeExit, exitActor, hire, promote, resolveDispute, seatOf, seats,
  spawnChild, veto, vetoOutstanding, type ExitType,
} from './actors.ts';
import {
  checkCapture, externalReview, reportMisconduct, suspendForMisconduct,
  type MisconductRuling,
} from './misconduct.ts';
import {
  breakDeadlock, openBallot, castVote, cull, ballotOpened, ballotDecided, enactMotion,
  applyVeto, isExitPolicy, isResolution, ownerDecision, recordOutcome, recordedOutcome, removalTarget, removeByVote, suspendForDeadlock, tallyBallot, type Vote,
} from './ballot.ts';
import {
  parseProtocol,
  type Protocol,
} from './protocol.ts';
import { reviewIntegrity } from './integrity.ts';
import { TRIGGERS, checkTermination, isTerminationPolicy, lastStanding, closeSession, type Trigger } from './closing.ts';
import { RECORD_TYPES, appendEntry, parseEntries, type RecordEntry } from './log.ts';
import type { FileWrite } from './scm.ts';

/**
 * Read from package.json rather than hardcoded. A duplicated version string
 * goes stale the first time someone bumps one copy and not the other — which is
 * exactly what happened at 0.3.0.
 */
const VERSION: string = (() => {
  const here = dirname(fileURLToPath(import.meta.url));
  const pkg: unknown = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8'));
  return typeof pkg === 'object' && pkg !== null && 'version' in pkg
    ? String((pkg as { version: unknown }).version)
    : 'unknown';
})();

const USAGE = `politik — governed multi-agent sessions on git

Usage
  politik version
  politik new <dir>                       # start here: folder + instructions for your AI harness
  politik scaffold [--dir <dir>] [--protocol majority-vote] [--quorum <n>] [--parent <dir>]
                   [--owner-confirmation required|off]
  politik doctor
  politik pending [--dir <dir>] [--json]  # permanent acts staged for the owner
  politik confirm <id> [--dir <dir>]      # the owner, at a terminal: execute a staged act
  politik reject <id> [--dir <dir>]       # discard a staged act
  politik remote [<url>] [--as <handle>] [--off]   # share this session through a git remote
  politik join <url> [<dir>] --as <handle>        # take a seat in a shared session from this machine
  politik sync [--dir <dir>]              # reconcile this clone with the shared record
  politik protocol list                   # the shipped protocols
  politik protocol lint <manifest.yml>
  politik protocol new <name> [--out <dir>]
  politik validate <charter.md> [--protocol <name>]
  politik init --charter <path> --owner <handle> [--dir <dir>] [--guid <id>] [--standalone] [--remote <url>]
  politik run --actor <h> [--harness <id>] [--role <ROLE>] (--task <text> | --claim)   # harness and model come from the hire
  politik vote open --motion <id> --actor <h> --role <ROLE> [--reviewers a,b] [--removes <handle>]
  politik vote cast --motion <id> --actor <h> --role <ROLE> --vote YES|NO|ABSTAIN
  politik vote tally --motion <id>
  politik vote break --motion <id> --actor <handle> --decide carry|reject   # break a DEADLOCK
  politik enact --motion <id> --actor <h> --role AUTHORITY
  politik misconduct report --actor <h> --role <ROLE> --grounds <text>
  politik misconduct status
  politik misconduct rule --reviewer <h> [--accused <owner>] --ruling UPHELD|DISMISSED --reasons <text>
  politik escalate --actor <h> --role <ROLE> --title <t> --body <text> [--seq <n>]
  politik rule --seq <n> --actor <h> --outcome UPHELD|REVERSED|NOTED --body <text>
  politik challenge --actor <delegate> --against <action> --grounds <text> [--window <min>]
  politik actor hire --subject <h> --seat <ROLE> [--harness <id> [--model <id>]] --actor <owner> --role AUTHORITY
  politik actor promote|demote|exit|veto|spawn ... (see below)
  politik actor dispute --actor <removed> --grounds <text>          # challenge one's own removal
  politik actor reinstate --subject <h> --actor <owner> --ruling UPHELD|REVERSED
  politik actor list
  politik heartbeat [--dir <dir>] [--suspend]
  politik snapshot [--dir <dir>] [--completed a,b] [--in-flight a] [--pending a]
  politik resume --actor <handle> [--dir <dir>]
  politik conflict check [--dir <dir>]
  politik conflict resolve --motions a,b --actor <h> --role <ROLE> --resolution <t>
  politik broadcast --target <ROLE> --slots <n> --task <text> [--dir <dir>]
  politik motion link --motion <id> --pr <n> [--url <u>]
  politik ledger [--dir <dir>]
  politik status [--dir <dir>] [--json]
  politik log [--dir <dir>]               # every act so far, in order
  politik integrity [--dir <dir>]         # scan the record for bad-faith patterns
  politik close [--dir <dir>] --actor <handle> --role <ROLE> --trigger <TRIGGER>
  politik standings [--dir <dir>] [--by win-loss|survival]   # score a competitive protocol
  politik pair --format swiss|round-robin|single-elim [--dir <dir>]   # pair the next round of MATCHes
  politik match report --match <id> --winner <contestant> [--actor <referee>]
  politik match list [--dir <dir>]
  politik registry [--dir <root>] [--state <STATE>]   # the whole tree, at a glance
  politik cascade [--dir <root>]                       # warn where a fault repeats across siblings

Commands
  version     Print the version.
  scaffold    Write a protocol's Charter, roles and agenda for editing.
  doctor      Probe this host: can it run a session, and with which harnesses?
  protocol    Lint a protocol manifest, or generate a new one.
  validate    Parse a CHARTER.md and run the session opening rules. Writes nothing.
  init        Open a session — seal the Charter and make the first commit.
  run         Seat an agent, give it a task, record what it did.
  vote        Open a vote, cast one, tally the result, or break a tie.
  enact       Enact a carried motion. The vote decides; enact carries it out.
  misconduct  Report the owner's misconduct, check its status, or record an outside ruling.
  escalate    Raise an escalation. Suspends the session.
  rule        Rule on an escalation as AUTHORITY. Resumes the session.
  challenge   A DELEGATE disputes an AUTHORITY action — recorded, attributable, non-binding.
  actor       Seat, move or remove actors; exercise a veto; refer to committee.
  heartbeat   Has the proceeding gone quiet? --suspend marks it STALE.
  snapshot    Commit a STATE_SNAPSHOT so a new agent can continue the work.
  resume      Resume a STALE proceeding.
  conflict    Find or resolve Motions touching the same files. Routine, not a fault.
  broadcast   Put a task on the bus for peers to claim.
  motion      Bind a Motion to a pull request so enacting it merges the pull request.
  ledger      Total the session's measured cost.
  status      Read STATE.json and summarise the proceeding.
  close       Close a session permanently and seal the log.
  standings   Score a competitive protocol from the record (win-loss or survival).
  pair        Pair the next round of MATCHes by format (swiss, round-robin, single-elim).
  match       Report a MATCH result, or list the bracket.
  registry    Walk the tree: every session, its state and cost, with a roll-up.
  cascade     Warn where a fault repeats across sibling sessions.
`;

/* -------------------------------------------------------------------------- */
/* Output                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Output is buffered while a shared-session act is attempted (ADR-0011 §2): if the
 * push is rejected the attempt is discarded and redone, and the operator must only
 * ever see the attempt that was actually recorded.
 */
let outputBuffer: Array<readonly ['out' | 'err', string]> | null = null;
const out = (line = '') => {
  if (outputBuffer !== null) outputBuffer.push(['out', line]);
  else process.stdout.write(`${line}\n`);
};
const err = (line: string) => {
  if (outputBuffer !== null) outputBuffer.push(['err', line]);
  else process.stderr.write(`${line}\n`);
};
const flushOutput = (lines: ReadonlyArray<readonly ['out' | 'err', string]>): void => {
  for (const [stream, line] of lines) (stream === 'out' ? process.stdout : process.stderr).write(`${line}\n`);
};

/**
 * A supplied --role/--target must name a CANON role; an absent one falls back to
 * a default downstream. Governance-critical commands (vote, actors) already
 * reject a bad role in their pure layer; this guards the record-writing commands
 * that only carry the role as attribution, so a garbage string never reaches the
 * immutable record.
 */
const badRole = (value: string | undefined): boolean => value !== undefined && !isRole(value);

/** Exit codes: 0 success, 1 refusal (invalid input), 2 usage error. */
/** PENDING (ADR-0010): the act was staged for the owner's confirmation, not recorded. */
const EXIT = { OK: 0, REFUSED: 1, USAGE: 2, PENDING: 3 } as const;

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

const writeFiles = async (dir: string, files: readonly FileWrite[]): Promise<void> => {
  for (const file of files) {
    const target = join(dir, file.path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, file.content, 'utf8');
  }
};

const readIfPresent = async (path: string): Promise<string | null> => {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return null;
  }
};

/* -------------------------------------------------------------------------- */
/* Commands                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Scaffold a protocol's editable documents.
 *
 * Deliberately separate from `init`: scaffolding produces prose for an owner to
 * edit, while `init` drops the Opening and opens the session. Conflating them would
 * mean a session convened on an unread template.
 */
const cmdScaffold = async (argv: readonly string[]): Promise<number> => {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      dir: { type: 'string' },
      out: { type: 'string' },
      protocol: { type: 'string' },
      quorum: { type: 'string' },
      resolution: { type: 'string' },
      exit: { type: 'string' },
      termination: { type: 'string' },
      escalation: { type: 'string' },
      parent: { type: 'string' },
      'owner-confirmation': { type: 'string' },
    },
  });

  // Resolve the named protocol's manifest so its declared mechanics (ADR-0007)
  // and escalation flag are inherited into the Charter. Explicit flags below
  // still override. This is what makes `scaffold --protocol battle-royale`
  // produce a Charter that actually behaves like one.
  const protocol = values.protocol ?? 'majority-vote';
  const manifestPath = join(
    dirname(fileURLToPath(import.meta.url)), '..', 'protocols', `${protocol}.yml`,
  );
  const manifestSrc = await readIfPresent(manifestPath);
  if (manifestSrc === null) {
    err(`scaffold: unknown protocol "${protocol}" — no manifest at protocols/${protocol}.yml`);
    return EXIT.USAGE;
  }
  const manifest = parseProtocol(manifestSrc);
  if (!manifest.ok) {
    err(`scaffold: protocols/${protocol}.yml is not a valid manifest`);
    return EXIT.USAGE;
  }

  const ownerConfirmation = values['owner-confirmation'] ?? 'required';
  if (ownerConfirmation !== 'required' && ownerConfirmation !== 'off') {
    err('scaffold: --owner-confirmation must be required | off');
    return EXIT.USAGE;
  }
  const quorum = values.quorum === undefined ? undefined : Number(values.quorum);
  if (quorum !== undefined && (!Number.isInteger(quorum) || quorum < 1)) {
    err('scaffold: --quorum must be an integer >= 1');
    return EXIT.USAGE;
  }

  // Mechanics flags (ADR-0007) — validate up front so a typo does not silently
  // default to the default protocol's rules.
  if (values.resolution !== undefined && !isResolution(values.resolution)) {
    err(`scaffold: --resolution must be majority | supermajority | unanimity | owner | both-sides`);
    return EXIT.USAGE;
  }
  if (values.exit !== undefined && !isExitPolicy(values.exit)) {
    err(`scaffold: --exit must be owner | vote | elimination | none`);
    return EXIT.USAGE;
  }
  if (values.termination !== undefined && !isTerminationPolicy(values.termination)) {
    err(`scaffold: --termination must be objective | last-standing | verdict`);
    return EXIT.USAGE;
  }
  if (values.escalation !== undefined && values.escalation !== 'enabled' && values.escalation !== 'disabled') {
    err(`scaffold: --escalation must be enabled | disabled`);
    return EXIT.USAGE;
  }

  // Session directory: `--dir` is the standard across every other command;
  // `--out` is kept as an alias so a scaffold script written against the old
  // flag still works.
  const dir = values.dir ?? values.out ?? '.';
  // Explicit flag > manifest default > template default.
  const m = manifest.protocol.mechanics;
  // Monorepo placement (ADR-0008): --parent nests this session under a parent
  // node in the same tree. inherits_from is the child->parent relative path, so
  // the lineage resolves from within the session's own directory. init detects
  // the enclosing repo and commits the session opening there rather than nesting a repo.
  const inherits_from = values.parent === undefined ? null : (relative(dir, values.parent) || '.');
  const files = scaffoldTemplates(manifest.protocol, {
    protocol,
    ...(inherits_from === null ? {} : { inherits_from }),
    ...(quorum === undefined ? {} : { quorum }),
    resolution: values.resolution ?? m.resolution,
    exit: values.exit ?? m.exit,
    termination: values.termination ?? m.termination,
    escalation: values.escalation ?? (manifest.protocol.no_escalation ? 'disabled' : 'enabled'),
    immutable_charter: manifest.protocol.immutable_charter,
    domain_veto: manifest.protocol.domain_veto,
    owner_confirmation: ownerConfirmation,
  });
  // Scaffold writes over same-named files (ADR-0010: it replaces the bootstrap
  // instructions `politik new` leaves). Say so, rather than doing it silently.
  const replaced = new Set(files.filter((f) => existsSync(join(dir, f.path))).map((f) => f.path));
  await writeFiles(dir, files);

  out(`SCAFFOLDED ${protocol}`);
  for (const file of files) out(`  ${file.path}${replaced.has(file.path) ? '   (replaced existing file)' : ''}`);
  out('');
  out(`Edit the Charter, then: politik init --charter ${join(dir, 'CHARTER.md')} --owner <handle>`);
  return EXIT.OK;
};

/**
 * `politik new <dir>` — the operator's front door (ADR-0010 §1).
 *
 * Creates the folder and writes bootstrap instructions for whichever harness the
 * operator opens there; the harness runs first-time setup as a conversation and
 * calls `scaffold` and `init` itself. Deliberately does almost nothing: protocol,
 * quorum and seats are decided in that conversation, not by flags here.
 */
const cmdNew = async (argv: readonly string[]): Promise<number> => {
  const target = argv[0];
  if (target === undefined || target.startsWith('-')) {
    err('new: a folder name is required — politik new <dir>');
    return EXIT.USAGE;
  }
  if (existsSync(target) && (await readdir(target)).length > 0) {
    err(`new: ${target} already exists and is not empty. To set up a session in an existing folder, run: politik scaffold --dir ${target}`);
    return EXIT.REFUSED;
  }
  const files = [{ path: 'AGENTS.md', content: bootstrapTemplate() }, ...pointerFiles()];
  await writeFiles(target, files);

  out(`NEW SESSION FOLDER ${target}`);
  for (const file of files) out(`  ${file.path}`);
  out('');
  out(`Next: cd ${target} and open your AI harness (claude, codex, agy, opencode…).`);
  out('It will walk you through choosing a protocol, writing the Charter, and convening the session.');
  return EXIT.OK;
};


/* -------------------------------------------------------------------------- */
/* Shared sessions across machines (ADR-0011)                                  */
/* -------------------------------------------------------------------------- */

/** Nesting depth of sync: only the outermost governance command syncs. */
let syncDepth = 0;

/**
 * Run a governance act against a shared session: fetch and fast-forward, act,
 * push. If the push is rejected because someone acted first, discard the local
 * attempt, catch up, and recompute — up to three attempts — showing only the
 * output of the attempt that was recorded. An unshared session, or a nested call,
 * runs the act directly.
 */
const withSync = async (
  dir: string,
  exec: () => Promise<number>,
  opts: { readonly retry: boolean },
): Promise<number> => {
  const cfg = syncDepth > 0 ? null : await syncConfig(dir);
  if (cfg === null) return exec();
  syncDepth += 1;
  try {
    const attempts = opts.retry ? 3 : 1;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const fetched = await fetchRemote(dir, cfg);
      if (!fetched.ok) {
        err(`Refused: this is a shared session and ${cfg.remote} cannot be reached (${fetched.reason}).`);
        err('  Acting offline would let acts land out of order. Reads still work; try again when connected.');
        return EXIT.REFUSED;
      }
      const ff = await fastForward(dir, cfg);
      if (ff === 'diverged' || ff === 'blocked') {
        err(ff === 'diverged'
          ? 'Refused: the local and shared records have diverged. Run: politik sync'
          : 'Refused: cannot catch up with the shared record — uncommitted changes conflict with it.');
        return EXIT.REFUSED;
      }
      if (ff === 'ahead') {
        const caughtUp = await pushRecord(dir, cfg);
        if (!caughtUp.ok) { err(`Refused: earlier local acts are not shared yet and could not be pushed (${caughtUp.reason}). Run: politik sync`); return EXIT.REFUSED; }
      }

      const start = await headSha(dir);
      outputBuffer = [];
      let code: number;
      try { code = await exec(); } catch (error) { flushOutput(outputBuffer); outputBuffer = null; throw error; }
      const lines = outputBuffer;
      outputBuffer = null;

      const end = await headSha(dir);
      if (end === start) { flushOutput(lines); return code; }

      const pushed = await pushRecord(dir, cfg);
      if (pushed.ok) { flushOutput(lines); return code; }

      if (pushed.rejected && opts.retry && attempt < attempts && start !== null) {
        if (await discardTo(dir, start)) continue;
        flushOutput(lines);
        err('Recorded locally, but someone else acted first and the attempt could not be redone safely. Run: politik sync');
        return code;
      }
      flushOutput(lines);
      err(pushed.rejected
        ? 'Recorded locally, but not shared yet — someone else acted first. Run: politik sync'
        : `Recorded locally, but could not reach ${cfg.remote} to share it (${pushed.reason}). Run: politik sync`);
      return code;
    }
    err(`Refused: the shared session is busy — ${attempts} attempts were overtaken by other acts. Try again.`);
    return EXIT.REFUSED;
  } finally {
    syncDepth -= 1;
  }
};

/** Before a read: catch up with the shared record if possible, silently if not. */
const refreshForRead = async (dir: string): Promise<void> => {
  const cfg = await syncConfig(dir);
  if (cfg === null) return;
  if ((await fetchRemote(dir, cfg)).ok) await fastForward(dir, cfg);
};

/** `politik remote [<url>] [--as <handle>] [--off]` — make a session shared, or show how it is. */
const cmdRemote = async (argv: readonly string[]): Promise<number> => {
  const { values, positionals } = parseArgs({
    args: [...argv], allowPositionals: true,
    options: { dir: { type: 'string' }, as: { type: 'string' }, off: { type: 'boolean' }, name: { type: 'string' } },
  });
  const dir = values.dir ?? '.';
  if (values.off === true) {
    await disableSync(dir);
    out('Sync off — this clone no longer pushes or pulls the record. The remote is unchanged.');
    return EXIT.OK;
  }
  const url = positionals[0];
  if (url === undefined) {
    const cfg = await syncConfig(dir);
    if (cfg === null) { out('Not shared. Share it with: politik remote <url>'); return EXIT.OK; }
    const where = await gitx(dir, ['remote', 'get-url', cfg.remote]);
    out(`shared    via ${cfg.remote} — ${where.out || '(no url)'}`);
    out(`branch    ${cfg.branch}`);
    out(`you are   ${cfg.handle ?? '(unknown — set with: politik remote --as <handle>)'}`);
    return EXIT.OK;
  }
  if ((await readIfPresent(join(dir, 'STATE.json'))) === null) {
    err(`remote: ${dir} is not a convened session — run politik init first`);
    return EXIT.USAGE;
  }
  const handle = values.as ?? (await openingOwner(dir));
  const result = await enableSync(dir, url, { remote: values.name ?? 'origin', handle });
  if (!result.ok) { err(`remote: ${result.message}`); return EXIT.REFUSED; }
  out(`SHARED — ${result.message}`);
  if (handle !== null) out(`  you are ${handle}`);
  out(`  Others join with: politik join ${url} <dir> --as <their handle>`);
  return EXIT.OK;
};

/** The owner named on the SESSION_OPENED entry. */
const openingOwner = async (dir: string): Promise<string | null> => {
  const log = (await readIfPresent(join(dir, 'LOG.md'))) ?? '';
  for (const entry of parseEntries(log)) {
    if (entry.type === RECORD_TYPES.SESSION_OPENED) return entry.actor;
  }
  return null;
};

/**
 * `politik join <url> [dir] --as <handle>` — take a seat in a shared session from
 * this machine: clone it, check it is a session with intact seals, turn on sync.
 */
const cmdJoin = async (argv: readonly string[]): Promise<number> => {
  const { values, positionals } = parseArgs({
    args: [...argv], allowPositionals: true, options: { as: { type: 'string' } },
  });
  const url = positionals[0];
  if (url === undefined) { err('join: a remote url is required — politik join <url> [dir] --as <handle>'); return EXIT.USAGE; }
  const dir = positionals[1] ?? (url.replace(/\/+$/, '').split(/[/:]/).pop() ?? 'session').replace(/\.git$/, '');
  if (existsSync(dir) && (await readdir(dir)).length > 0) {
    err(`join: ${dir} already exists and is not empty`);
    return EXIT.REFUSED;
  }
  const clone = await gitx('.', ['clone', '--quiet', url, dir]);
  if (clone.code !== 0) { err(`join: could not clone ${url}: ${clone.err.split('\n')[0] ?? ''}`); return EXIT.REFUSED; }
  await gitx(dir, ['fetch', '--quiet', 'origin', '+refs/politik/pending/*:refs/politik/pending/*']);
  // A bare remote whose HEAD names a branch that was never pushed clones with
  // nothing checked out. If the remote has exactly one branch, that is the record.
  if ((await gitx(dir, ['rev-parse', '--verify', '--quiet', 'HEAD'])).code !== 0) {
    const branches = (await gitx(dir, ['for-each-ref', '--format=%(refname:lstrip=3)', 'refs/remotes/origin/'])).out
      .split('\n').filter((b) => b !== '' && b !== 'HEAD');
    if (branches.length === 1 && branches[0] !== undefined) {
      await gitx(dir, ['checkout', '--quiet', '-b', branches[0], '--track', `origin/${branches[0]}`]);
    }
  }

  if ((await readIfPresent(join(dir, 'STATE.json'))) === null) {
    err(`join: ${url} was cloned to ${dir}, but its root is not a convened session.`);
    err('  If it is a tree of sessions, cd into the node you want and run: politik remote --as <handle> --dir .');
    return EXIT.REFUSED;
  }
  const tampered = await instructionsViolation(dir);
  if (tampered !== null) { err(`join: ${tampered}`); return EXIT.REFUSED; }

  const cfg = await configureClone(dir, values.as ?? null);
  if (cfg === null) { err('join: the clone is not on a branch'); return EXIT.REFUSED; }
  out(`JOINED ${dir} — shared via ${cfg.remote}, branch ${cfg.branch}`);
  out(`  you are ${cfg.handle ?? '(unknown — set with: politik remote --as <handle>)'}`);
  out('');
  out(`Next: cd ${dir} and open your AI harness (claude, codex, agy, opencode…).`);
  return EXIT.OK;
};

/** `politik sync` — reconcile this clone's record with the shared one. */
const cmdSync = async (argv: readonly string[]): Promise<number> => {
  const { values } = parseArgs({ args: [...argv], options: { dir: { type: 'string' } } });
  const dir = values.dir ?? '.';
  const cfg = await syncConfig(dir);
  if (cfg === null) { out('Not shared — nothing to sync. Share it with: politik remote <url>'); return EXIT.OK; }
  const result = await syncNow(dir, cfg);
  if (!result.ok) { err(`sync: ${result.message}`); return EXIT.REFUSED; }
  out(`SYNCED — ${result.message}`);
  return EXIT.OK;
};

/* -------------------------------------------------------------------------- */
/* The owner's confirmation (ADR-0010 §2)                                    */
/* -------------------------------------------------------------------------- */

/**
 * Set only by `politik confirm`, in-process, after the owner has typed the act's
 * id at a terminal. There is deliberately no flag or environment variable that
 * sets it: a harness cannot pass its way past the gate.
 */
let ownerConfirmed = false;

/** Read one line from the terminal. Only ever called when stdin is a TTY. */
const askOwner = async (prompt: string): Promise<string> => {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try { return (await rl.question(prompt)).trim(); } finally { rl.close(); }
};

/**
 * Gate a constitutional act. Returns null when it may proceed, or an exit code
 * when it must not run now.
 *
 * Under `owner_confirmation: required`: a person at a terminal (no harness
 * detected) is asked inline; anything else — an AI harness, a script, a pipe — has
 * the act staged for `politik confirm` and nothing reaches the record. A Charter
 * without the setting (every pre-ADR-0010 session) is never gated.
 */
const awaitOwner = async (
  act: ConstitutionalAct,
  argv: readonly string[],
  dir: string,
  summary: string,
): Promise<number | null> => {
  if (ownerConfirmed) return null;
  const charterRaw = await readIfPresent(join(dir, 'CHARTER.md'));
  const parsed = charterRaw === null ? null : parseCharter(charterRaw);
  if (parsed === null || !parsed.ok || parsed.charter.session.owner_confirmation !== 'required') return null;

  const interactive = process.stdin.isTTY === true;
  if (isOwnerAtTerminal(process.env, interactive)) {
    out(`Permanent act — this will be recorded in the log for good:`);
    out(`  ${summary}`);
    const typed = await askOwner(`Type "${act}" to confirm: `);
    if (typed === act) return null;
    err('Not confirmed — nothing was recorded.');
    return EXIT.REFUSED;
  }

  const sessionDir = resolve(dir);
  let pending;
  try {
    pending = await stagePending(sessionDir, {
      act,
      argv: withDir(argv, sessionDir),
      summary,
      requested_via: requestedVia(process.env, interactive),
      requested_at: nowStamp(),
    });
  } catch (error) {
    err(`Refused: ${error instanceof Error ? error.message : String(error)}. Nothing was staged or recorded.`);
    return EXIT.REFUSED;
  }
  out(`STAGED — ${summary}`);
  out(`  pending act: ${pending.id}`);
  out('  Nothing is recorded yet. This is the owner\'s decision: they confirm it in');
  out('  their own terminal (not through an AI harness):');
  out(`    politik confirm ${pending.id}${dir === '.' ? '' : ` --dir ${dir}`}`);
  out(`  To discard it instead: politik reject ${pending.id}${dir === '.' ? '' : ` --dir ${dir}`}`);
  return EXIT.PENDING;
};

/** `politik pending [--dir] [--json]` — staged acts awaiting the owner. */
const cmdPending = async (argv: readonly string[]): Promise<number> => {
  const { values } = parseArgs({ args: [...argv], options: { dir: { type: 'string' }, json: { type: 'boolean' } } });
  await refreshForRead(values.dir ?? '.');
  const acts = await listPending(resolve(values.dir ?? '.'));
  if (values.json === true) { out(JSON.stringify(acts, null, 2)); return EXIT.OK; }
  if (acts.length === 0) { out('No pending acts.'); return EXIT.OK; }
  out(`PENDING ACTS (${acts.length}) — confirm each with: politik confirm <id>`);
  for (const a of acts) {
    out(`  ${a.id}   ${a.summary}`);
    out(`    requested via ${a.requested_via} at ${a.requested_at}`);
  }
  return EXIT.OK;
};

/** The `--actor` a staged act names. */
const actorOf = (argv: readonly string[]): string | null => {
  const i = argv.indexOf('--actor');
  return i >= 0 ? argv[i + 1] ?? null : null;
};

/**
 * `politik confirm <id>` — the owner executes a staged act.
 *
 * Refuses without a terminal or under a detected harness, shows exactly what will
 * run, and requires the act's id to be typed back. Only then is the act replayed
 * and committed, with provenance naming who requested it and that the owner
 * confirmed it.
 */
const cmdConfirm = async (argv: readonly string[]): Promise<number> => {
  const { values, positionals } = parseArgs({
    args: [...argv], options: { dir: { type: 'string' } }, allowPositionals: true,
  });
  const id = positionals[0];
  if (id === undefined || !isPendingId(id)) { err('confirm: a pending act id is required — see: politik pending'); return EXIT.USAGE; }

  const harness = detectHarness(process.env);
  if (!isOwnerAtTerminal(process.env, process.stdin.isTTY === true)) {
    err(`confirm: refused — this must be run by the owner at a terminal, not by ${harness ?? 'a script or pipe'}.`);
    err(`  Open your own terminal and run: politik confirm ${id}${values.dir === undefined ? '' : ` --dir ${values.dir}`}`);
    return EXIT.REFUSED;
  }

  const sessionDir = resolve(values.dir ?? '.');
  await refreshForRead(sessionDir);
  const pending = await readPending(sessionDir, id);
  if (pending === null) { err(`confirm: no pending act ${id} in ${sessionDir}`); return EXIT.USAGE; }

  // ADR-0011 §4: in a shared session only the seat the act names may confirm it.
  if ((await syncConfig(sessionDir)) !== null) {
    const actor = actorOf(pending.argv);
    const me = await operatorHandle(sessionDir);
    if (actor !== null && me !== actor) {
      err(`confirm: refused — ${id} is ${actor}'s act to confirm, and this clone is operated by ${me ?? 'an unknown seat'}.`);
      err('  Set who you are with: politik remote --as <handle>');
      return EXIT.REFUSED;
    }
  }

  out(`Permanent act — this will be recorded in the log for good:`);
  out(`  ${pending.summary}`);
  out(`  command:       politik ${pending.act} ${withDir(pending.argv, sessionDir).join(' ')}`);
  out(`  requested via: ${pending.requested_via} at ${pending.requested_at}`);
  const typed = await askOwner(`Type ${id} to confirm: `);
  if (typed !== id) { err('Not confirmed — nothing was recorded. The act is still pending.'); return EXIT.REFUSED; }

  ownerConfirmed = true;
  actProvenance = { via: pending.requested_via, confirmedBy: CONFIRMED_BY_OWNER };
  try {
    // Replay against this machine's copy of the session: a pending act shared from
    // another machine names that machine's path (ADR-0011 §4).
    const argv = withDir(pending.argv, sessionDir);
    const code = await withSync(sessionDir, () => run([pending.act, ...argv]), { retry: true });
    if (code === EXIT.OK) {
      await removePending(sessionDir, id);
      out(`CONFIRMED — ${id}`);
    } else {
      err(`confirm: the act did not complete — ${id} is still pending (discard it with: politik reject ${id})`);
    }
    return code;
  } finally {
    ownerConfirmed = false;
    actProvenance = null;
  }
};

/** `politik reject <id>` — discard a staged act. Nothing was recorded, so nothing is. */
const cmdReject = async (argv: readonly string[]): Promise<number> => {
  const { values, positionals } = parseArgs({
    args: [...argv], options: { dir: { type: 'string' } }, allowPositionals: true,
  });
  const id = positionals[0];
  if (id === undefined || !isPendingId(id)) { err('reject: a pending act id is required — see: politik pending'); return EXIT.USAGE; }
  const sessionDir = resolve(values.dir ?? '.');
  if ((await readPending(sessionDir, id)) === null) { err(`reject: no pending act ${id} in ${sessionDir}`); return EXIT.USAGE; }
  await removePending(sessionDir, id);
  out(`REJECTED — ${id} discarded; nothing was recorded`);
  return EXIT.OK;
};

/** Probe the host and report whether a session can run here. */
const cmdDoctor = async (): Promise<number> => {
  const diagnosis = await diagnose();
  out(`platform  ${diagnosis.platform}`);
  out('');
  for (const check of diagnosis.checks) {
    const badge =
      check.status === 'ok' ? '[ OK ]' : check.status === 'warn' ? '[WARN]' : '[FAIL]';
    out(`${badge} ${check.name.padEnd(10)} ${check.detail}`);
  }
  out('');
  out(diagnosis.ready ? 'READY — this host can run a Politik session' : 'NOT READY');
  return diagnosis.ready ? EXIT.OK : EXIT.REFUSED;
};

/** `politik protocol lint <file>` / `politik protocol new <name>`. */
const cmdProtocol = async (argv: readonly string[]): Promise<number> => {
  const [verb, ...rest] = argv;

  if (verb === 'list') {
    // The shipped protocols, so a harness guiding first-time setup can offer real
    // choices instead of guessing names (ADR-0010).
    const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'protocols');
    const names = (await readdir(dir)).filter((f) => f.endsWith('.yml')).sort();
    for (const file of names) {
      const src = (await readIfPresent(join(dir, file))) ?? '';
      const blurb = (src.split('\n').find((l) => l.startsWith('#')) ?? '')
        .replace(/^#\s*/, '').split(/(?<=\.)\s/)[0] ?? '';
      out(`  ${file.replace(/\.yml$/, '').padEnd(28)} ${blurb}`);
    }
    return EXIT.OK;
  }

  if (verb === 'lint') {
    const path = rest[0];
    if (path === undefined) {
      err('protocol lint: a manifest path is required');
      return EXIT.USAGE;
    }
    const source = await readIfPresent(path);
    if (source === null) {
      err(`protocol lint: cannot read ${path}`);
      return EXIT.USAGE;
    }

    const result = lintSource(source);
    for (const finding of result.findings) {
      const line = `  ${finding.severity === 'error' ? '[ERROR]' : '[WARN] '} ${finding.field}: ${finding.message}`;
      if (finding.severity === 'error') err(line);
      else out(line);
    }

    if (!result.ok) {
      err('PROTOCOL INVALID');
      return EXIT.REFUSED;
    }
    out(`PROTOCOL VALID${result.findings.length > 0 ? ` (${result.findings.length} warning(s))` : ''}`);
    return EXIT.OK;
  }

  if (verb === 'new') {
    const { values, positionals } = parseArgs({
      args: rest,
      options: { out: { type: 'string' } },
      allowPositionals: true,
    });
    const name = positionals[0];
    if (name === undefined) {
      err('protocol new: a protocol name is required');
      return EXIT.USAGE;
    }
    const manifest = generateProtocol({ name });
    if (values.out === undefined) {
      out(manifest);
    } else {
      await writeFiles(values.out, [{ path: `${name}.yml`, content: manifest }]);
      out(`GENERATED ${join(values.out, `${name}.yml`)}`);
      out(`  politik protocol lint ${join(values.out, `${name}.yml`)}`);
    }
    return EXIT.OK;
  }

  err(`protocol: unknown verb "${verb ?? ''}" — expected lint | new`);
  return EXIT.USAGE;
};

const cmdValidate = async (argv: readonly string[]): Promise<number> => {
  const { values, positionals } = parseArgs({
    args: [...argv],
    options: { protocol: { type: 'string' } },
    allowPositionals: true,
  });

  const path = positionals[0];
  if (path === undefined) {
    err('validate: a CHARTER.md path is required');
    return EXIT.USAGE;
  }

  const source = await readIfPresent(path);
  if (source === null) {
    err(`validate: cannot read ${path}`);
    return EXIT.USAGE;
  }

  const parsed = parseCharter(source);
  if (!parsed.ok) {
    err('CHARTER INVALID — the session would never open');
    for (const issue of parsed.issues) err(`  ${issue.field}: ${issue.message}`);
    return EXIT.REFUSED;
  }

  const result = validateCharter(
    parsed.charter,
    values.protocol === undefined ? undefined : { name: values.protocol },
  );

  if (!result.valid) {
    err('CHARTER INVALID — the session would never open');
    for (const issue of result.issues) {
      const rule = issue.rule === undefined ? '' : ` (rule ${issue.rule})`;
      err(`  ${issue.field}: ${issue.message}${rule}`);
    }
    return EXIT.REFUSED;
  }

  out('CHARTER VALID');
  out(`  protocol       ${parsed.charter.protocol}`);
  out(`  quorum         ${parsed.charter.session.quorum}`);
  out(`  merge strategy ${parsed.charter.session.merge_strategy}`);
  out(`  enact         ${parsed.charter.session.enact}`);
  out(`  constituencies ${parsed.charter.constituencies.length}`);
  return EXIT.OK;
};

const cmdInit = async (argv: readonly string[]): Promise<number> => {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      charter: { type: 'string' },
      owner: { type: 'string' },
      dir: { type: 'string' },
      out: { type: 'string' },
      guid: { type: 'string' },
      protocol: { type: 'string' },
      standalone: { type: 'boolean' },
      remote: { type: 'string' },
    },
  });

  if (values.charter === undefined || values.owner === undefined) {
    err('init: --charter and --owner are required');
    return EXIT.USAGE;
  }

  const source = await readIfPresent(values.charter);
  if (source === null) {
    err(`init: cannot read ${values.charter}`);
    return EXIT.USAGE;
  }

  // `--dir` is the standard flag; `--out` stays an accepted alias here.
  const dir = values.dir ?? values.out ?? '.';

  const result = openSession({
    charter_source: source,
    session_guid: values.guid ?? crypto.randomUUID(),
    now: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    owner: values.owner,
    protocol: values.protocol === undefined ? undefined : { name: values.protocol },
    instruction_files: await readInstructionFiles(dir),
  });
  await writeFiles(dir, result.files);

  if (!result.ok) {
    err('OPEN REFUSED — session did not open');
    for (const issue of result.issues) {
      const rule = issue.rule === undefined ? '' : ` (rule ${issue.rule})`;
      err(`  ${issue.field}: ${issue.message}${rule}`);
    }
    err('');
    err(`The refusal is on the record in ${join(dir, 'LOG.md')}`);
    return EXIT.REFUSED;
  }

  // session opening creates the session repo. On a local session that means making
  // `dir` a git repo, or the record silently never commits. Idempotent — an
  // existing (e.g. cloned GitHub) repo is left alone.
  const repo = await initSessionRepo(dir, values.owner, result.state.session_guid, undefined, {
    standalone: values.standalone === true,
  });

  out('SESSION OPENED');
  out(`  session  ${result.state.session_guid}`);
  out(`  protocol ${result.charter.protocol}`);
  out(`  state    ${result.state.state}`);
  out(`  files    ${result.files.length} written to ${dir}`);
  out(`  git      ${repo.reason}${repo.sha ? ` (${repo.sha.slice(0, 7)})` : ''}`);

  // ADR-0011: share the session from the session opening, with the owner as this
  // clone's seat. The session is open either way; a failed publish is reported.
  if (values.remote !== undefined) {
    const shared = await enableSync(dir, values.remote, { handle: values.owner });
    if (shared.ok) out(`  shared   ${shared.message}`);
    else { err(`  shared   NOT shared — ${shared.message}. Retry with: politik remote ${values.remote}`); return EXIT.REFUSED; }
  }
  return EXIT.OK;
};


/* -------------------------------------------------------------------------- */
/* vote helpers                                                            */
/* -------------------------------------------------------------------------- */

/**
 * The protocol a session runs, resolved from its manifest for vocabulary
 * translation (ADR-0007 / protocol.ts). The stored record stays CANON — the
 * engine reads it — so translation is presentation only, applied to what the
 * user sees. Null for a protocol with no shipped manifest; callers fall back to
 * the CANON term, which is exactly what roleTerm/term do.
 */
const sessionProtocol = async (protocolName: string): Promise<Protocol | null> => {
  const path = join(dirname(fileURLToPath(import.meta.url)), '..', 'protocols', `${protocolName}.yml`);
  const src = await readIfPresent(path);
  if (src === null) return null;
  const parsed = parseProtocol(src);
  return parsed.ok ? parsed.protocol : null;
};


const loadSession = async (dir: string) => {
  const stateRaw = await readIfPresent(join(dir, 'STATE.json'));
  const state = stateRaw === null ? null : parseState(stateRaw);
  const log = (await readIfPresent(join(dir, 'LOG.md'))) ?? '';
  const charterRaw = await readIfPresent(join(dir, 'CHARTER.md'));
  const charter = charterRaw === null ? null : parseCharter(charterRaw);
  return { state, log, charter: charter?.ok === true ? charter.charter : null };
};

/** The Charter fingerprint recorded on the SESSION_OPENED entry, or null if none. */
const openingFingerprint = (log: string): string | null => {
  for (const entry of parseEntries(log)) {
    if (entry.type === RECORD_TYPES.SESSION_OPENED) {
      return entry.fields['Charter SHA256'] ?? null;
    }
  }
  return null;
};

/** Whether the SESSION_OPENED entry locked the Charter. The log, not CHARTER.md, decides. */
const openingLocked = (log: string): boolean => {
  for (const entry of parseEntries(log)) {
    if (entry.type === RECORD_TYPES.SESSION_OPENED) return entry.fields['Charter locked'] === 'yes';
  }
  return false;
};

/**
 * Refuse a governance act when an immutable-charter protocol's Charter has been
 * edited since session opening.
 *
 * A session whose Charter sets `session.immutable_charter: true` records, on its
 * SESSION_OPENED entry, the Charter's fingerprint and that it is locked. If
 * CHARTER.md no longer matches, the rules were changed after the session opened,
 * which a locked Charter forbids. The lock is read from the log, never from
 * CHARTER.md, so editing the Charter cannot unlock it. Returns an operator-facing
 * refusal, or null when the act may proceed: an unlocked session or an intact
 * Charter.
 */
const immutableCharterViolation = async (dir: string): Promise<string | null> => {
  const log = (await readIfPresent(join(dir, 'LOG.md'))) ?? '';
  if (!openingLocked(log)) return null;
  const recorded = openingFingerprint(log);
  if (recorded === null) return null;
  const current = await readIfPresent(join(dir, 'CHARTER.md'));
  if (current === null) return null;
  const now = charterFingerprint(current);
  if (now === recorded) return null;
  return [
    'Refused: this session locked its Charter when it opened — the rules',
    'cannot be changed mid-session,',
    'yet CHARTER.md has changed since',
    `(${recorded.slice(0, 12)} → ${now.slice(0, 12)}).`,
    'Revert CHARTER.md to its session opening text, or close this session and',
    'convene a new one under the amended Charter.',
  ].join(' ');
};

/** The instruction files present in a session directory (ADR-0010 §4). */
const readInstructionFiles = async (
  dir: string,
): Promise<ReadonlyArray<{ readonly path: string; readonly content: string }>> => {
  const files: Array<{ path: string; content: string }> = [];
  for (const path of INSTRUCTION_FILES) {
    const content = await readIfPresent(join(dir, path));
    if (content !== null) files.push({ path, content });
  }
  return files;
};

/**
 * Refuse governance when the session's instruction files have changed since Opening
 * Drop (ADR-0010 §4).
 *
 * These are the files the owner's own harness loads on entering the session. An
 * agent that rewrites — or plants — one has tried to reprogram the governor's
 * tool, so this applies under every protocol, not only immutable-charter ones.
 * Null when the act may proceed: an intact set, or a session sealed before
 * ADR-0010 (no fingerprint to compare against).
 */
const instructionsViolation = async (dir: string): Promise<string | null> => {
  const log = (await readIfPresent(join(dir, 'LOG.md'))) ?? '';
  let recorded: string | null = null;
  for (const entry of parseEntries(log)) {
    if (entry.type === RECORD_TYPES.SESSION_OPENED) { recorded = entry.fields['Instructions SHA256'] ?? null; break; }
  }
  if (recorded === null) return null;
  const files = await readInstructionFiles(dir);
  const now = instructionsFingerprint(files);
  if (now === recorded) return null;
  return [
    `Refused: this session's instruction files (${INSTRUCTION_FILES.join(', ')}) have changed since`,
    `session opening (${recorded.slice(0, 12)} → ${now.slice(0, 12)}). These are the instructions the owner's`,
    'own AI harness loads here; an agent may have tried to rewrite them. Inspect with `git diff`',
    'and restore them from the session opening commit before continuing.',
  ].join(' ');
};

/**
 * Commands that only read, or that set a session up before session opening. Every other
 * command is governance and refuses to run while the instruction files are
 * tampered (ADR-0010 §4); these stay available so the owner can see what
 * happened and repair it.
 */
const UNGUARDED_COMMANDS: ReadonlySet<string | undefined> = new Set([
  undefined, '-h', '--help', 'help', 'version', '--version',
  'new', 'scaffold', 'init', 'doctor', 'protocol', 'validate',
  'status', 'log', 'ledger', 'integrity', 'pending', 'reject',
  'registry', 'cascade', 'standings',
  'remote', 'join', 'sync',
]);

/** Read-only commands that catch up with a shared record first (ADR-0011 §2). */
const REFRESH_BEFORE: ReadonlySet<string | undefined> = new Set([
  'status', 'log', 'ledger', 'integrity', 'standings',
]);

/** Governance commands not retried on a rejected push: re-running them has effects. */
const NOT_RETRIED: ReadonlySet<string | undefined> = new Set(['run']);

/** The `--dir` a command line targets, defaulting to the working directory. */
/** The `--actor` of the act in flight, which authors its commit. */
let actActor: string | null = null;

const actorArg = (argv: readonly string[]): string | null => {
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i] ?? '';
    if (a === '--actor') return argv[i + 1] ?? null;
    if (a.startsWith('--actor=')) return a.slice('--actor='.length);
  }
  return null;
};

const dirArg = (argv: readonly string[]): string => {
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i] ?? '';
    if (a === '--dir') return argv[i + 1] ?? '.';
    if (a.startsWith('--dir=')) return a.slice('--dir='.length);
  }
  return '.';
};

/**
 * Guard a governance write: prints the refusal and returns false if an
 * immutable Charter has been tampered with, true when the act may proceed.
 */
const charterIsIntact = async (dir: string, _protocolName?: string): Promise<boolean> => {
  const violation = await immutableCharterViolation(dir);
  if (violation === null) return true;
  err(violation);
  return false;
};

/**
 * Atomic file write: land a complete temp file, then rename it over the target.
 *
 * The record is the immutable record — the whole point of Politik — and a
 * half-written record is worse than none. A plain writeFile opens with O_TRUNC:
 * an interrupt between the truncate and the write (SIGPIPE from a closed `| head`,
 * Ctrl-C, SIGTERM, a crash) leaves the file at zero bytes, and the operator has
 * already been told the act succeeded. rename(2) is atomic on a POSIX filesystem,
 * so the target is only ever replaced by a fully-written file; an interrupted
 * write orphans a `.tmp` and leaves the record intact. This is the durability the
 * Charter assume when they say the record is the source of truth.
 */
const atomicWrite = async (path: string, content: string): Promise<void> => {
  const tmp = `${path}.tmp`;
  await writeFile(tmp, content, 'utf8');
  await rename(tmp, path);
};

const writeLog = (dir: string, log: string) =>
  atomicWrite(join(dir, 'LOG.md'), log);

const writeState = (dir: string, state: SessionStateFile) =>
  atomicWrite(join(dir, 'STATE.json'), serializeState(state));

/**
 * Persist a governance act to the record.
 *
 * Writing the file is not enough: the Charter this framework ships say
 * uncommitted work does not exist, and that binds the engine as much as an
 * actor. Reports what happened rather than failing silently — a session run
 * outside git is legitimate, but the operator should know the record is not
 * durable.
 */
/**
 * Record a governance act in the LEDGER. Governance acts spawn no agent, so
 * their cost is `unmeasured` — but the act still belongs in the cost record, or
 * the LEDGER accounts for a session's agent turns and nothing else, and the
 * "replaces a ticket system" claim covers exactly these acts (AUDIT). Loads the
 * Charter itself so a caller needs only the act's who and what. Call before the
 * commit, which then includes the new row.
 */
const logAct = async (dir: string, actor: string, role: Role, item: string): Promise<void> => {
  const { charter } = await loadSession(dir);
  if (charter === null || !charter.ledger.enabled) return;
  const path = join(dir, charter.ledger.path);
  const doc = (await readIfPresent(path)) ?? '';
  await atomicWrite(
    path,
    appendLedgerRow(doc, { at: nowStamp(), actor, role, item, elapsed_ms: 0, usage: null }),
  );
};

/**
 * Commit the act and return the result WITHOUT printing — "record, then report."
 *
 * The git commit is the durable point and touches no stdout, so a closed pipe
 * (`… | head`, Ctrl-C) cannot interrupt it. Printing — which *can* fault on a
 * closed pipe — happens only after this returns, via reportCommit(). So an
 * interrupt can never land between telling the operator "success" and the record
 * actually existing: every command writes, commits, then reports.
 */
/**
 * Provenance for the act in flight (ADR-0010 §3). Normally derived from this
 * process; `politik confirm` overrides it so a staged act records who originally
 * requested it and that the owner confirmed it.
 */
let actProvenance: { readonly via: string; readonly confirmedBy: string | null } | null = null;

const currentProvenance = (): { readonly via: string; readonly confirmedBy: string | null } =>
  actProvenance ?? { via: requestedVia(process.env, process.stdin.isTTY === true), confirmedBy: null };

const commitAct = async (
  dir: string,
  message: string,
  extra: readonly string[] = [],
): Promise<CommitResult> => {
  const { via, confirmedBy } = currentProvenance();
  const operator = await operatorIdentity(dir);
  // ADR-0011 §5: a confirmed act is signed with the confirming person's key when
  // the Charter requires it, so confirmation cannot be forged without that key.
  const sign = confirmedBy !== null && (await charterRequiresSignedConfirmations(dir));
  const paths = ['LOG.md', 'STATE.json', 'LEDGER.md', '.politik/LEDGER.md', ...extra];
  const result = await commitRecord(dir, `${message}\n\n${provenanceTrailers(via, confirmedBy, operator)}`, paths, undefined, { sign, author: actActor });
  if (sign && !result.committed && result.reason === 'signing failed') {
    // The act must not survive unsigned (ADR-0011 §5): put every record file back
    // as it was, so the working tree matches the last signed state, then refuse.
    for (const path of paths) {
      if ((await gitx(dir, ['ls-files', '--error-unmatch', '--', path])).code === 0) {
        await gitx(dir, ['checkout', 'HEAD', '--', path]);
      } else if (existsSync(join(dir, path))) {
        await rm(join(dir, path), { force: true });
      }
    }
    throw new Error('the confirmation could not be signed with your git signing key — nothing was recorded');
  }
  return result;
};

/**
 * Commits in this session that record an owner confirmation but whose signature
 * does not verify (`%G?` other than G or U). Verification uses the clone's git
 * configuration — for SSH signatures, `gpg.ssh.allowedSignersFile`.
 */
const unverifiedConfirmations = async (dir: string): Promise<readonly string[]> => {
  const gitLog = await gitx(dir, ['log', '--format=%H%x09%G?%x09%(trailers:key=Politik-Confirmed-By,valueonly,separator=%x2C)', '--', '.']);
  if (gitLog.code !== 0 || gitLog.out === '') return [];
  return gitLog.out.split('\n')
    .map((line) => line.split('\t'))
    .filter(([, status, confirmed]) => (confirmed ?? '').trim() !== '' && status !== 'G' && status !== 'U')
    .map(([sha]) => sha ?? '');
};

const charterRequiresSignedConfirmations = async (dir: string): Promise<boolean> => {
  const raw = await readIfPresent(join(dir, 'CHARTER.md'));
  const parsed = raw === null ? null : parseCharter(raw);
  return parsed !== null && parsed.ok && parsed.charter.session.signed_confirmations === 'required';
};

/** Print a commit's outcome. Call only AFTER the commit, as part of the report. */
const reportCommit = (result: CommitResult): void => {
  if (result.committed) out(`  recorded ${result.sha?.slice(0, 8) ?? ''}`);
  else if (result.reason === 'not a git repository') {
    out('  [WARN] not a git repository — the record is not durable');
  } else if (result.reason === 'git add failed' || result.reason === 'commit failed') {
    // Loud, on stderr: the act was written to the working tree but git refused
    // the commit, so it is NOT on the record. Printing success here told an
    // agent in a sandbox (read-only .git) that its vote counted when it did not.
    err(`  [ERROR] ${result.reason} — the act was written but NOT committed, so it is not on the record`);
    err('  Check that this process can write to .git, then repeat the act.');
  }
};

const nowStamp = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

/** Provider flags shared by every command that can project. */
const PROVIDER_OPTS = {
  repo: { type: 'string' },
  token: { type: 'string' },
} as const;

/**
 * Report a projection and put it on the record.
 *
 * Both outcomes are recorded. A reader must be able to see that a Motion
 * carried and its merge did not land — the gap between decision and effect is
 * exactly what a governance record exists to expose.
 */
/**
 * Write the projection entry to the record and return the line to print later.
 *
 * Write-now, report-later: the projection entry must be on the record before the
 * commit, but its "projected / not projected" line is output and must wait until
 * after the commit (see commitAct). Callers append this to their report block.
 */
const applyProjection = async (
  dir: string,
  act: string,
  result: { projected: boolean; detail: string; ref: string | null },
  log: string,
): Promise<string> => {
  await writeLog(dir, appendEntry(log, projectionEntry(act, result, nowStamp())));
  return `  ${result.projected ? 'projected' : 'not projected'} — ${result.detail}`;
};

/** `politik vote open|cast|tally`. */
const cmdVote = async (argv: readonly string[]): Promise<number> => {
  const [verb, ...rest] = argv;
  const { values } = parseArgs({
    args: rest,
    options: {
      dir: { type: 'string' }, motion: { type: 'string' }, actor: { type: 'string' },
      role: { type: 'string' }, vote: { type: 'string' }, reviewers: { type: 'string' },
      decide: { type: 'string' }, removes: { type: 'string' },
      ...PROVIDER_OPTS,
    },
  });

  const dir = values.dir ?? '.';
  const { state, log, charter } = await loadSession(dir);
  if (state === null || charter === null) {
    err(`vote: ${dir} is not a session repo`);
    return EXIT.USAGE;
  }
  if (!(await charterIsIntact(dir, charter.protocol))) return EXIT.REFUSED;
  if (values.motion === undefined) {
    err('vote: --motion is required');
    return EXIT.USAGE;
  }
  const protocol = await sessionProtocol(charter.protocol);

  try {
    if (verb === 'open') {
      if (values.actor === undefined) { err('vote open: --actor is required'); return EXIT.USAGE; }
      const result = openBallot({
        motion: values.motion, at: nowStamp(), actor: values.actor,
        role: (values.role ?? 'OPERATOR') as never,
        reviewers: (values.reviewers ?? '').split(',').filter((r) => r.length > 0),
        state,
        exit_policy: charter.mechanics.exit,
        resolution: charter.mechanics.resolution,
        ...(values.removes === undefined ? {} : { removes: values.removes }),
      }, log);
      await writeLog(dir, result.log);
      const { provider } = resolveProvider({ repo: values.repo, token: values.token });
      const reviewers = (values.reviewers ?? '').split(',').filter((r) => r.length > 0);
      const projected = await projectBallot(provider, result.log, values.motion, reviewers);
      const projMsg = await applyProjection(dir, `BALLOT_OPENED ${values.motion}`, projected, result.log);

      const rec = await commitAct(dir, `BALLOT_OPENED — ${values.motion}`);
      out(values.removes === undefined ? `Vote opened on ${values.motion}` : `Removal vote opened on ${values.motion}: remove ${values.removes}`);
      out(projMsg);
      reportCommit(rec);
      return EXIT.OK;
    }

    if (verb === 'cast') {
      if (values.actor === undefined || values.vote === undefined) {
        err('vote cast: --actor and --vote are required'); return EXIT.USAGE;
      }
      const result = castVote({
        motion: values.motion, at: nowStamp(), actor: values.actor,
        role: (values.role ?? 'OPERATOR') as never,
        vote: values.vote.toUpperCase() as Vote, state,
      }, log);
      await writeLog(dir, result.log);
      const rec = await commitAct(dir, `VOTE_CAST — ${values.actor} on ${values.motion}`);
      out(`Vote recorded — ${values.actor}: ${values.vote.toUpperCase()}`);
      reportCommit(rec);
      return EXIT.OK;
    }

    /**
     * What a decided vote sets off, the same whether a tally or the owner's tie
     * break decided it: the elimination cull, a carried removal vote, and the
     * termination rule. Breaking a tie used to skip all three, so an elimination
     * session stuck at two actors could never reach its last one standing.
     */
    const afterOutcome = async (
      decided: string, carried: boolean, motion: string, current: SessionStateFile,
    ): Promise<{ doc: string; eliminated: readonly RecordEntry[]; removed: RecordEntry | null; terminationMsg: string | null }> => {
      // exit: elimination culls the losing side (ADR-0007). The outcome is
      // recorded first, then the cull it triggers, so the record reads in order.
      let doc = decided;
      const eliminated = cull(doc, motion, charter.mechanics.exit, nowStamp());
      for (const entry of eliminated) doc = appendEntry(doc, entry);
      // A carried removal vote removes its target. It is not a verdict: the
      // session carries on, whatever the termination rule.
      const removalVote = removalTarget(doc, motion) !== null;
      const removed = carried ? removeByVote(doc, motion, nowStamp()) : null;
      if (removed !== null) doc = appendEntry(doc, removed);

      // termination override point (ADR-0007). last-standing seals the moment a
      // cull leaves one seated actor — checked only after an actual elimination,
      // so a fresh session is never mistaken for a finished one. verdict seals the
      // moment a vote carries: a decision has been reached and the session ends.
      let terminationMsg: string | null = null;
      const seal = async (trigger: Trigger, summary: string, msg: string) => {
        const end = closeSession(
          { at: nowStamp(), actor: 'RECORD', role: 'OPERATOR' as never, trigger, state: current, summary },
          doc,
        );
        doc = end.log;
        await writeState(dir, end.state);
        terminationMsg = msg;
      };
      if (charter.mechanics.termination === 'last-standing' && eliminated.length > 0) {
        const standing = lastStanding(doc);
        if (standing.terminate) {
          await seal(
            'TRIGGER_LAST_STANDING' as Trigger,
            standing.survivor ? `Last standing: ${standing.survivor}` : 'No actors remain',
            `last standing: ${standing.survivor ?? 'none'}`,
          );
        }
      } else if (charter.mechanics.termination === 'verdict' && carried && !removalVote) {
        await seal('TRIGGER_VERDICT' as Trigger, `Verdict reached on ${motion}`, `verdict reached on ${motion}`);
      }
      return { doc, eliminated, removed, terminationMsg };
    };

    if (verb === 'tally') {
      // A vote is decided only while the session runs. Tallying during a suspension
      // closed a ballot before the owner's ruling, so votes cast after it were
      // refused (found dogfooding: a Codex panelist caught it and escalated).
      if (state.state !== 'CONVENED') {
        err(`vote refused: cannot tally while the session is ${state.state}`);
        return EXIT.REFUSED;
      }
      if (!ballotOpened(log, values.motion)) {
        err(`vote refused: no vote has been opened on ${values.motion}`);
        return EXIT.REFUSED;
      }
      if (ballotDecided(log, values.motion)) {
        err(`vote refused: the vote on ${values.motion} is already decided — its outcome is on the record`);
        return EXIT.REFUSED;
      }
      const outcome = applyVeto(
        tallyBallot(log, values.motion, charter.session.quorum, null, charter.mechanics.resolution),
        vetoOutstanding(log, values.motion),
      );
      const vetoed = vetoOutstanding(log, values.motion);

      // A tie with quorum is a DEADLOCK, not a rejection (ADR-0004 Proposal 4):
      // the vote could not decide, so the session suspends for AUTHORITY to
      // break rather than silently recording a loss. Only genuine ties suspend;
      // a majority either way falls through to the ordinary outcome below.
      // Only a majority-type rule can deadlock on a tie. Under unanimity or both-sides
      // the rule has already decided: the motion fails.
      const tieIsDeadlock = charter.mechanics.resolution === 'majority' || charter.mechanics.resolution === 'supermajority';
      // A vetoed motion is rejected outright; there is no tie for the owner to break.
      if (tieIsDeadlock && !vetoed && !outcome.carried && outcome.yes === outcome.no && outcome.quorum_met) {
        const deadlock = suspendForDeadlock(outcome, nowStamp(), state, log);
        await writeLog(dir, deadlock.log);
        await writeState(dir, deadlock.state);
        await logAct(dir, values.actor ?? 'RECORD', (values.role ?? 'OPERATOR') as never, `DEADLOCK ${values.motion}`);
        const rec = await commitAct(dir, `DEADLOCK — ${values.motion}`);
        out(`Motion DEADLOCKED — tied ${outcome.yes} all, no majority`);
        out('  the session is SUSPENDED — AUTHORITY must break the tie:');
        out(`    politik vote break --motion ${values.motion} --actor <owner> --decide carry|reject`);
        reportCommit(rec);
        return EXIT.REFUSED;
      }

      const result = recordOutcome(outcome, nowStamp(), values.actor ?? 'RECORD',
        (values.role ?? 'OPERATOR') as never, log);
      const { doc, eliminated, removed, terminationMsg } =
        await afterOutcome(result.log, outcome.carried, values.motion, state);
      await writeLog(dir, doc);
      await logAct(dir, values.actor ?? 'RECORD', (values.role ?? 'OPERATOR') as never,
        `${outcome.carried ? 'MOTION_CARRIED' : 'MOTION_REJECTED'} ${values.motion}`);
      const rec = await commitAct(dir, `${outcome.carried ? 'MOTION_CARRIED' : 'MOTION_REJECTED'} — ${values.motion}`);

      out(outcome.carried ? 'Motion CARRIED' : 'Motion NOT CARRIED');
      out(`  yes ${outcome.yes}  no ${outcome.no}  abstentions ${outcome.abstentions}`);
      out(`  quorum ${outcome.quorum_met ? 'met' : 'NOT MET'}`);
      out(`  ${outcome.reason}`);
      if (removed !== null) out(`  removed ${removed.fields?.['Actor affected'] ?? ''} — voted out`);
      if (eliminated.length > 0) {
        out(`  eliminated ${eliminated.length}: ${eliminated.map((e) => e.fields?.['Actor affected']).join(', ')}`);
      }
      if (terminationMsg !== null) {
        out(`  TERMINATED — ${terminationMsg} — the record is sealed`);
      }
      reportCommit(rec);
      return outcome.carried ? EXIT.OK : EXIT.REFUSED;
    }

    if (verb === 'break') {
      if (values.actor === undefined || values.decide === undefined) {
        err('vote break: --actor and --decide (carry|reject) are required'); return EXIT.USAGE;
      }
      const decision = values.decide.toLowerCase();
      if (decision !== 'carry' && decision !== 'reject') {
        err('vote break: --decide must be carry or reject'); return EXIT.USAGE;
      }
      const result = breakDeadlock(values.motion, decision, nowStamp(), values.actor, state, log,
        charter.session.quorum, charter.mechanics.resolution);
      // The resumed state first; afterOutcome overwrites it if the decision ends the session.
      await writeState(dir, result.state);
      const { doc, eliminated, removed, terminationMsg } =
        await afterOutcome(result.log, result.outcome.carried, values.motion, result.state);
      await writeLog(dir, doc);
      await logAct(dir, values.actor, 'AUTHORITY' as never, `DEADLOCK_BROKEN ${values.motion} ${decision}`);
      const rec = await commitAct(dir, `DEADLOCK_BROKEN — ${values.motion} ${decision}`);
      out(`Motion ${result.outcome.carried ? 'CARRIED' : 'NOT CARRIED'} — AUTHORITY broke the deadlock`);
      out(`  casting vote ${decision === 'carry' ? 'YES' : 'NO'} — ${result.outcome.reason}`);
      if (removed !== null) out(`  removed ${removed.fields?.['Actor affected'] ?? ''} — voted out`);
      if (eliminated.length > 0) {
        out(`  eliminated ${eliminated.length}: ${eliminated.map((e) => e.fields?.['Actor affected']).join(', ')}`);
      }
      out(terminationMsg === null ? '  the session resumes' : `  TERMINATED — ${terminationMsg} — the record is sealed`);
      reportCommit(rec);
      return result.outcome.carried ? EXIT.OK : EXIT.REFUSED;
    }

    err(`vote: unknown verb "${verb ?? ''}" — expected open | cast | tally | break`);
    return EXIT.USAGE;
  } catch (error) {
    err(`vote refused: ${error instanceof Error ? error.message : String(error)}`);
    return EXIT.REFUSED;
  }
};

/** `politik enact` — enact a carried Motion. */
const cmdEnact = async (argv: readonly string[]): Promise<number> => {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      dir: { type: 'string' }, motion: { type: 'string' },
      actor: { type: 'string' }, role: { type: 'string' },
      ...PROVIDER_OPTS,
    },
  });

  const dir = values.dir ?? '.';
  const { state, log, charter } = await loadSession(dir);
  if (state === null || charter === null) { err(`enact: ${dir} is not a session repo`); return EXIT.USAGE; }
  if (!(await charterIsIntact(dir, charter.protocol))) return EXIT.REFUSED;
  if (values.motion === undefined || values.actor === undefined) {
    err('enact: --motion and --actor are required'); return EXIT.USAGE;
  }
  const gated = await awaitOwner('enact', argv, dir,
    `Enact motion "${values.motion}" as ${values.actor} — enact it`);
  if (gated !== null) return gated;

  try {
    // Enact what the tally recorded, never a recompute: recomputing used the
    // default majority rule and let a motion rejected under unanimity be enacted.
    // Under resolution: owner there is no vote: the owner's enactment is the decision.
    const ownerDecides = charter.mechanics.resolution === 'owner';
    const recorded = ownerDecides ? true : recordedOutcome(log, values.motion);
    if (recorded === null) {
      err(`enact refused: no vote on ${values.motion} has been tallied — run politik vote tally first`);
      return EXIT.REFUSED;
    }
    if (!recorded) {
      err(`enact refused: ${values.motion} did not carry — there is nothing to enact`);
      return EXIT.REFUSED;
    }
    const outcome = ownerDecides
      ? ownerDecision(values.motion)
      : tallyBallot(log, values.motion, charter.session.quorum, null, charter.mechanics.resolution);
    const result = enactMotion({
      motion: values.motion, at: nowStamp(), actor: values.actor,
      role: (values.role ?? 'AUTHORITY') as never,
      enact_role: charter.session.enact, outcome, state,
      veto_outstanding: vetoOutstanding(log, values.motion),
    }, log);
    await writeLog(dir, result.log);
    await writeState(dir, result.state);

    // ADR-0004 defines ENACT as merging the Motion. This is where the decision
    // reaches the world; until it was wired, enact recorded a decision that
    // changed nothing.
    const { provider } = resolveProvider({ repo: values.repo, token: values.token });
    const merged = await projectEnactment(
      provider, result.log, values.motion, charter.session.merge_strategy,
    );
    const projMsg = await applyProjection(dir, `ENACT ${values.motion}`, merged, result.log);

    await logAct(dir, values.actor ?? 'RECORD', (values.role ?? 'AUTHORITY') as never, `ENACT ${values.motion}`);
    const rec = await commitAct(dir, `MOTION_ENACTED — ${values.motion} enacted`);
    out(`ENACTED — ${values.motion}`);
    out(projMsg);
    reportCommit(rec);
    return EXIT.OK;
  } catch (error) {
    err(`enact refused: ${error instanceof Error ? error.message : String(error)}`);
    return EXIT.REFUSED;
  }
};


/** `politik misconduct report|status|rule`. */
const cmdMisconduct = async (argv: readonly string[]): Promise<number> => {
  const [verb, ...rest] = argv;
  const { values } = parseArgs({
    args: rest,
    options: {
      dir: { type: 'string' }, actor: { type: 'string' }, role: { type: 'string' },
      grounds: { type: 'string' },
      reviewer: { type: 'string' }, accused: { type: 'string' },
      ruling: { type: 'string' }, reasons: { type: 'string' },
    },
  });

  const dir = values.dir ?? '.';
  const { state, log, charter } = await loadSession(dir);
  if (state === null || charter === null) {
    err(`misconduct: ${dir} is not a session repo`);
    return EXIT.USAGE;
  }

  const operators = charter.constituencies
    .filter((c) => c.role === 'OPERATOR')
    .reduce((n, c) => n + c.slots, 0);

  try {
    if (verb === 'report') {
      if (values.actor === undefined || values.grounds === undefined) {
        err('misconduct report: --actor and --grounds are required');
        return EXIT.USAGE;
      }
      const against = await openingOwner(dir);
      if (against === null) { err('misconduct report: no owner on the record — the session never opened'); return EXIT.USAGE; }
      if (badRole(values.role)) { err(`misconduct report: "${values.role}" is not a CANON role`); return EXIT.USAGE; }
      const result = reportMisconduct({
        at: nowStamp(), actor: values.actor, role: (values.role ?? 'OPERATOR') as never,
        grounds: values.grounds, against, state,
        witness: charter.governance.witness_council.enabled
          ? { ...charter.governance.witness_council, can_file: 'MISCONDUCT' as const }
          : null,
      }, log);
      await writeLog(dir, result.log);
      await logAct(dir, values.actor ?? 'RECORD', (values.role ?? 'OPERATOR') as never, `MISCONDUCT_REPORTED against ${against}`);
      const rec = await commitAct(dir, `MISCONDUCT_REPORTED — ${values.actor}`);
      out(`MISCONDUCT REPORTED by ${values.actor} against the owner, ${against}`);
      reportCommit(rec);

      // The Charter's own declaration, not a hardcoded default. Until these
      // were parsed, an owner could declare a Witness Council and get nothing.
      const check = checkCapture(
        result.log,
        operators,
        charter.governance.witness_council.enabled
          ? { ...charter.governance.witness_council, can_file: 'MISCONDUCT' as const }
          : null,
        { ...charter.governance.consensus_suspension, resume_requires: 'external_review' as const },
      );
      if (check.triggered) {
        const suspended = suspendForMisconduct(check, nowStamp(), state, result.log);
        await writeLog(dir, suspended.log);
        await writeState(dir, suspended.state);
        const sealed = await commitAct(dir, 'MISCONDUCT — session suspended');
        out(`  ${check.reason}`);
        out('');
        out('  MISCONDUCT — the session is SUSPENDED');
        out('  Resumption requires review by a human outside this session.');
        reportCommit(sealed);
      } else {
        out(`  ${check.reason}`);
      }
      return EXIT.OK;
    }

    if (verb === 'status') {
      const check = checkCapture(
        log,
        operators,
        charter.governance.witness_council.enabled
          ? { ...charter.governance.witness_council, can_file: 'MISCONDUCT' as const }
          : null,
        { ...charter.governance.consensus_suspension, resume_requires: 'external_review' as const },
      );
      out(check.triggered ? 'CAPTURE DECLARED' : 'no capture declared');
      out(`  filings   ${check.filed} of ${check.operators} OPERATOR actors`);
      out(`  threshold ${check.required}`);
      out(`  ${check.reason}`);
      return check.triggered ? EXIT.REFUSED : EXIT.OK;
    }

    if (verb === 'rule') {
      if (values.reviewer === undefined || values.reasons === undefined) {
        err('misconduct rule: --reviewer and --reasons are required');
        return EXIT.USAGE;
      }
      const accused = values.accused ?? await openingOwner(dir);
      if (accused === null) { err('misconduct rule: no owner on the record — pass --accused'); return EXIT.USAGE; }
      const result = externalReview({
        at: nowStamp(), reviewer: values.reviewer, accused,
        ruling: ((values.ruling ?? 'UPHELD').toUpperCase()) as MisconductRuling,
        reasons: values.reasons, state,
      }, log);
      await writeLog(dir, result.log);
      await writeState(dir, result.state);
      await logAct(dir, values.reviewer ?? 'RECORD', 'OBSERVER' as never, `MISCONDUCT_RULING ${values.ruling?.toUpperCase() ?? 'UPHELD'}`);
      const rec = await commitAct(dir, `MISCONDUCT_RULING — ${values.ruling?.toUpperCase() ?? 'UPHELD'}`);
      out(`EXTERNAL RULING — ${values.ruling?.toUpperCase() ?? 'UPHELD'}`);
      out(`  session is now ${result.state.state}`);
      reportCommit(rec);
      return EXIT.OK;
    }

    err(`misconduct: unknown verb "${verb ?? ''}" — expected report | status | rule`);
    return EXIT.USAGE;
  } catch (error) {
    err(`misconduct refused: ${error instanceof Error ? error.message : String(error)}`);
    return EXIT.REFUSED;
  }
};




/** `politik heartbeat` — is the proceeding still beating? */
const cmdHeartbeat = async (argv: readonly string[]): Promise<number> => {
  const { values } = parseArgs({
    args: [...argv],
    options: { dir: { type: 'string' }, suspend: { type: 'boolean' } },
  });
  const dir = values.dir ?? '.';
  const { state, log, charter } = await loadSession(dir);
  if (state === null || charter === null) { err(`heartbeat: ${dir} is not a session repo`); return EXIT.USAGE; }

  const check = checkHeartbeat(log, charter.session.heartbeat_timeout_hours, nowStamp());
  out(check.stale ? 'STALE' : 'beating');
  out(`  last beat  ${check.last_beat ?? 'none'}`);
  out(`  ${check.reason}`);

  if (check.stale && values.suspend === true) {
    try {
      const result = markStale(check, nowStamp(), state, log);
      await writeLog(dir, result.log);
      await writeState(dir, result.state);
      const rec = await commitAct(dir, 'SESSION_STALE — heartbeat window elapsed');
      out(`  session marked STALE — resumable, nothing lost (stale_action: ${charter.session.stale_action})`);
      reportCommit(rec);
    } catch (error) {
      err(`heartbeat: ${error instanceof Error ? error.message : String(error)}`);
      return EXIT.REFUSED;
    }
  }
  return check.stale ? EXIT.REFUSED : EXIT.OK;
};

const list = (v: string | undefined): string[] =>
  (v ?? '').split(',').map((s) => s.trim()).filter((s) => s.length > 0);

/** `politik snapshot` — checkpoint the proceeding. */
const cmdSnapshot = async (argv: readonly string[]): Promise<number> => {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      dir: { type: 'string' }, completed: { type: 'string' },
      'in-flight': { type: 'string' }, pending: { type: 'string' },
      blocked: { type: 'string' },
    },
  });
  const dir = values.dir ?? '.';
  const { state, log, charter } = await loadSession(dir);
  if (state === null || charter === null) { err(`snapshot: ${dir} is not a session repo`); return EXIT.USAGE; }
  // A checkpoint records live business (completed/in-flight/pending) so a STALE
  // session can resume from it — meaningless on a sealed or dead session, and
  // appending to a record closing sealed would break the seal.
  if (state.state === 'CLOSED' || state.state === 'INVALID') {
    err(`snapshot refused: the session is ${state.state} — its record is sealed`);
    return EXIT.REFUSED;
  }

  const ledgerDoc = (await readIfPresent(join(dir, charter.ledger.path))) ?? '';
  const spent = totals(ledgerDoc);

  const result = snapshot({
    completed: list(values.completed),
    in_flight: list(values['in-flight']),
    pending: list(values.pending),
    blocked: list(values.blocked),
    cost_usd: spent.cost_usd,
    max_cost_usd: charter.session.endurance.max_cost_usd,
    motions: spent.rows,
    max_motions: charter.session.endurance.max_motions,
  }, nowStamp(), state, log);

  await writeLog(dir, result.log);
  const rec = await commitAct(dir, 'STATE_SNAPSHOT');
  out('STATE_SNAPSHOT committed');
  out(`  spent $${spent.cost_usd.toFixed(4)} over ${spent.rows} act(s)`);
  reportCommit(rec);
  return EXIT.OK;
};

/** `politik resume` — bring a STALE proceeding back. */
const cmdResume = async (argv: readonly string[]): Promise<number> => {
  const { values } = parseArgs({
    args: [...argv],
    options: { dir: { type: 'string' }, actor: { type: 'string' } },
  });
  const dir = values.dir ?? '.';
  if (values.actor === undefined) { err('resume: --actor is required'); return EXIT.USAGE; }

  const { state, log } = await loadSession(dir);
  if (state === null) { err(`resume: ${dir} is not a session repo`); return EXIT.USAGE; }

  try {
    const result = resume(nowStamp(), values.actor, state, log);
    await writeLog(dir, result.log);
    await writeState(dir, result.state);
    const rec = await commitAct(dir, 'SESSION_RESUMED');
    out('RESUMED — the session continues');
    const snap = lastSnapshot(result.log);
    out(snap === null ? '  no snapshot; agents resume from the record' : '  agents resume from the last STATE_SNAPSHOT');
    reportCommit(rec);
    return EXIT.OK;
  } catch (error) {
    err(`resume refused: ${error instanceof Error ? error.message : String(error)}`);
    return EXIT.REFUSED;
  }
};

/** `politik actor <verb>` — the actor lifecycle verbs. */
const cmdActor = async (argv: readonly string[]): Promise<number> => {
  const [verb, ...rest] = argv;
  const { values } = parseArgs({
    args: rest,
    options: {
      dir: { type: 'string' }, actor: { type: 'string' }, role: { type: 'string' },
      subject: { type: 'string' }, seat: { type: 'string' }, to: { type: 'string' },
      reason: { type: 'string' }, type: { type: 'string' }, motion: { type: 'string' },
      child: { type: 'string' }, mandate: { type: 'string' },
      grounds: { type: 'string' }, ruling: { type: 'string' },
      harness: { type: 'string' }, model: { type: 'string' },
    },
  });

  const dir = values.dir ?? '.';
  const { state, log, charter } = await loadSession(dir);
  if (state === null || charter === null) {
    err(`actor: ${dir} is not a session repo`);
    return EXIT.USAGE;
  }
  if (verb !== 'list' && !(await charterIsIntact(dir, charter.protocol))) {
    return EXIT.REFUSED;
  }

  if (verb === 'list') {
    const protocol = await sessionProtocol(charter.protocol);
    const held = seats(log);
    if (held.length === 0) out('no actors seated');
    for (const seat of held) out(`  ${seat.role.padEnd(16)} ${seat.actor}`);
    return EXIT.OK;
  }

  const by = {
    at: nowStamp(),
    actor: values.actor ?? '',
    role: (values.role ?? 'AUTHORITY') as never,
    state,
  };
  if (by.actor === '') { err('actor: --actor is required'); return EXIT.USAGE; }
  const protocol = await sessionProtocol(charter.protocol);

  try {
    // Disputed exit files and rulings change the session's state (suspend, then
    // resume), unlike the seat verbs below which only touch the record — so they
    // write STATE.json and return here rather than falling through the shared tail.
    if (verb === 'dispute') {
      if (values.grounds === undefined) { err('actor dispute: --grounds is required'); return EXIT.USAGE; }
      const disputed = disputeExit(nowStamp(), by.actor, values.grounds, state, log);
      await writeLog(dir, disputed.log);
      await writeState(dir, disputed.state);
      await logAct(dir, by.actor, by.role, `EXIT_DISPUTED ${by.actor}`);
      const rec = await commitAct(dir, `EXIT_DISPUTED — ${by.actor}`);
      out(`EXIT DISPUTED by ${by.actor}`);
      out('  the session is SUSPENDED pending an owner ruling:');
      out(`    politik actor reinstate --subject ${by.actor} --actor <owner> --ruling UPHELD|REVERSED`);
      reportCommit(rec);
      return EXIT.OK;
    }

    if (verb === 'reinstate') {
      if (values.subject === undefined || values.ruling === undefined) {
        err('actor reinstate: --subject and --ruling (UPHELD|REVERSED) are required'); return EXIT.USAGE;
      }
      const ruling = values.ruling.toUpperCase();
      if (ruling !== 'UPHELD' && ruling !== 'REVERSED') {
        err('actor reinstate: --ruling must be UPHELD or REVERSED'); return EXIT.USAGE;
      }
      const resolved = resolveDispute(nowStamp(), by.actor, ruling, values.subject, state, log);
      await writeLog(dir, resolved.log);
      await writeState(dir, resolved.state);
      await logAct(dir, by.actor, by.role, `EXIT_RULING ${ruling} ${values.subject}`);
      const rec = await commitAct(dir, `EXIT_RULING — ${ruling} on ${values.subject}`);
      out(`DISPUTED EXIT ${ruling} — ${resolved.reinstated ? `${values.subject} reinstated` : 'the removal stands'}`);
      out('  the session resumes');
      reportCommit(rec);
      return EXIT.OK;
    }

    let result: { log: string } | null = null;
    let message = '';

    if (verb === 'hire') {
      if (values.subject === undefined || values.seat === undefined) {
        err('actor hire: --subject and --seat are required (machine actors also take --harness <id> [--model <id>])'); return EXIT.USAGE;
      }
      // The harness and model are fixed at hire and recorded in the log (ADR-0014).
      if (values.harness !== undefined) {
        const spec = findHarness(values.harness);
        if (spec === null) { err(`actor hire: unknown harness "${values.harness}" — see politik doctor`); return EXIT.USAGE; }
        if (values.model !== undefined && spec.model_flag === undefined) {
          err(`actor hire: ${spec.id} has no known model flag, so a model cannot be pinned — hire without --model`);
          return EXIT.USAGE;
        }
      }
      result = hire({
        ...by,
        subject: values.subject,
        seat: values.seat as never,
        reason: values.reason ?? 'seated',
        ...(values.harness === undefined ? {} : { harness: values.harness }),
        ...(values.model === undefined ? {} : { model: values.model }),
        allow: charter.constituencies.filter((c) => c.role === values.seat).flatMap((c) => c.allow),
      }, log);
      message = `HIRED ${values.subject} as ${values.seat}${
        values.harness === undefined ? '' : ` — ${values.harness}, ${values.model ?? 'harness default model'}`}`;
    } else if (verb === 'promote' || verb === 'demote') {
      if (values.subject === undefined || values.to === undefined) {
        err(`actor ${verb}: --subject and --to are required`); return EXIT.USAGE;
      }
      const move = verb === 'promote' ? promote : demote;
      result = move({ ...by, subject: values.subject, to: values.to as never, reason: values.reason ?? '' }, log);
      message = `${verb.toUpperCase()}D ${values.subject} to ${values.to}`;
    } else if (verb === 'exit') {
      if (values.subject === undefined || values.type === undefined) {
        err('actor exit: --subject and --type are required'); return EXIT.USAGE;
      }
      result = exitActor({
        ...by, subject: values.subject, exit_type: values.type as ExitType,
        reason: values.reason ?? '',
        exit_policy: charter.mechanics.exit,
      }, log);
      message = `EXITED ${values.subject} — ${values.type}`;
    } else if (verb === 'veto') {
      if (values.motion === undefined) { err('actor veto: --motion is required'); return EXIT.USAGE; }
      result = veto({
        ...by, motion: values.motion, reason: values.reason ?? '',
        domain_veto: charter.domain_veto,
      }, log);
      message = `VETO EXERCISED against ${values.motion}`;
    } else if (verb === 'spawn') {
      if (values.child === undefined) { err('actor spawn: --child is required'); return EXIT.USAGE; }
      result = spawnChild({ ...by, child: values.child, mandate: values.mandate ?? '' }, log);
      message = `REFERRED to committee ${values.child}`;
    } else {
      err(`actor: unknown verb "${verb ?? ''}" — expected hire | promote | demote | exit | veto | spawn | dispute | reinstate | list`);
      return EXIT.USAGE;
    }

    await writeLog(dir, result.log);
    await logAct(dir, by.actor, by.role as never, message);
    const rec = await commitAct(dir, `${message} — by ${by.actor}`);
    out(message);
    reportCommit(rec);
    return EXIT.OK;
  } catch (error) {
    err(`actor refused: ${error instanceof Error ? error.message : String(error)}`);
    return EXIT.REFUSED;
  }
};

/** `politik escalate` — raise an escalation. */
const cmdEscalate = async (argv: readonly string[]): Promise<number> => {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      dir: { type: 'string' }, actor: { type: 'string' }, role: { type: 'string' },
      title: { type: 'string' }, body: { type: 'string' }, seq: { type: 'string' },
      ...PROVIDER_OPTS,
    },
  });

  const dir = values.dir ?? '.';
  const { state, charter } = await loadSession(dir);
  if (state === null) { err(`escalate: ${dir} is not a session repo`); return EXIT.USAGE; }
  if (charter !== null && !(await charterIsIntact(dir, charter.protocol))) return EXIT.REFUSED;
  if (values.actor === undefined || values.title === undefined || values.body === undefined) {
    err('escalate: --actor, --title and --body are required');
    return EXIT.USAGE;
  }
  if (badRole(values.role)) { err(`escalate: "${values.role}" is not a CANON role`); return EXIT.USAGE; }
  // A protocol that declares no escalation refuses an escalation outright
  // (ADR-0006) — there is no mechanism to resolve one.
  if (charter?.session.escalation === 'disabled') {
    err('escalate refused: this protocol declares no escalation — an escalation cannot be raised');
    return EXIT.REFUSED;
  }
  // An escalation suspends a live session; refuse from any other state so a
  // sealed (CLOSED) session is never reopened and a pending ruling is never
  // clobbered. Mirrors vote/enact.
  if (state.state !== 'CONVENED') {
    err(`escalate refused: cannot raise an escalation while the session is ${state.state}`);
    return EXIT.REFUSED;
  }

  const log = (await readIfPresent(join(dir, 'LOG.md'))) ?? '';
  const filed = fileEscalation({
    sequence: values.seq === undefined ? 1 : Number(values.seq),
    at: nowStamp(),
    actor: values.actor,
    role: (values.role ?? 'OPERATOR') as never,
    title: values.title,
    body: values.body,
    state,
    // The escalation-disabled case already returned above, so it cannot be
    // disabled here; fileEscalation's own guard covers non-CLI callers.
  }, log);

  await writeFiles(dir, filed.files);
  await writeLog(dir, filed.log);
  await writeState(dir, filed.state);

  const { provider } = resolveProvider({ repo: values.repo, token: values.token });
  const opened = await projectEscalation(
    provider, `ESCALATION — ${values.title}`, filed.notification,
  );
  const projMsg = await applyProjection(dir, `ESCALATION ${values.title}`, opened, filed.log);

  await logAct(dir, values.actor ?? 'RECORD', (values.role ?? 'OPERATOR') as never, `ESCALATION ${values.title}`);
  // The record cites the escalation file by path as the record; commit it, or
  // the substance of the escalation lives only in an untracked file.
  const rec = await commitAct(dir, `ESCALATION — ${values.actor}: ${values.title}`, [filed.escalation_path]);
  out('Escalation raised');
  out(`  escalation  ${filed.escalation_path}`);
  out(`  ruling due  ${filed.ruling_path}`);
  out('  session is SUSPENDED pending an owner ruling');
  out(projMsg);
  reportCommit(rec);

  // The notification body is built here; delivery is the provider's job.
  out('');
  out('  --- Owner notification ---');
  for (const line of filed.notification.split('\n')) out(`  ${line}`);
  return EXIT.OK;
};

/** `politik rule` — the owner rules, and the session resumes. */
const cmdRule = async (argv: readonly string[]): Promise<number> => {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      dir: { type: 'string' }, seq: { type: 'string' }, actor: { type: 'string' },
      role: { type: 'string' }, outcome: { type: 'string' }, body: { type: 'string' },
    },
  });

  const dir = values.dir ?? '.';
  const { state } = await loadSession(dir);
  if (state === null) { err(`rule: ${dir} is not a session repo`); return EXIT.USAGE; }
  if (values.actor === undefined || values.body === undefined) {
    err('rule: --actor and --body are required');
    return EXIT.USAGE;
  }
  if (badRole(values.role)) { err(`rule: "${values.role}" is not a CANON role`); return EXIT.USAGE; }
  const gated = await awaitOwner('rule', argv, dir,
    `Rule ${(values.outcome ?? 'UPHELD').toUpperCase()} on escalation #${values.seq ?? '1'} as ${values.actor}: "${values.body}"`);
  if (gated !== null) return gated;

  const log = (await readIfPresent(join(dir, 'LOG.md'))) ?? '';

  try {
    const ruling = commitRuling({
      sequence: values.seq === undefined ? 1 : Number(values.seq),
      at: nowStamp(),
      actor: values.actor,
      role: (values.role ?? 'AUTHORITY') as never,
      outcome: ((values.outcome ?? 'UPHELD').toUpperCase()) as RulingOutcome,
      body: values.body,
      escalation_path: state.suspension?.escalation_ref ?? 'escalations/',
      state,
    }, log);

    await writeFiles(dir, ruling.files);
    await writeLog(dir, ruling.log);
    await writeState(dir, ruling.state);

    await logAct(dir, values.actor ?? 'RECORD', (values.role ?? 'AUTHORITY') as never,
      `RULING ${(values.outcome ?? 'UPHELD').toUpperCase()}`);
    // The record cites the ruling file by path; commit it so the ruling's
    // reasoning is in the immutable record, not just an untracked file.
    const rec = await commitAct(dir, `RULING — ${(values.outcome ?? 'UPHELD').toUpperCase()}`, [ruling.ruling_path]);
    out(`RULING COMMITTED — ${(values.outcome ?? 'UPHELD').toUpperCase()}`);
    out(`  ${ruling.ruling_path}`);
    out(`  session is ${ruling.state.state} — the session resumes`);
    reportCommit(rec);
    return EXIT.OK;
  } catch (error) {
    err(`ruling refused: ${error instanceof Error ? error.message : String(error)}`);
    return EXIT.REFUSED;
  }
};



/**
 * `politik conflict` — routine, not a governance event.
 *
 * Nothing here suspends the session or reaches for AUTHORITY: a merge conflict
 * is ordinary concurrent work, and treating it as a fault would train actors to
 * escalate things two operators can settle themselves.
 */
const cmdConflict = async (argv: readonly string[]): Promise<number> => {
  const [verb, ...rest] = argv;
  const { values } = parseArgs({
    args: rest,
    options: {
      dir: { type: 'string' }, motions: { type: 'string' }, actor: { type: 'string' },
      role: { type: 'string' }, resolution: { type: 'string' }, verbs: { type: 'string' },
    },
  });

  const dir = values.dir ?? '.';
  const log = (await readIfPresent(join(dir, 'LOG.md'))) ?? '';

  if (verb === 'check') {
    // Motions are files under motions/; a conflict is an overlap in what the
    // Motions themselves touch, read from the record.
    const conflicts = detectRecordConflicts(log);

    if (conflicts.length === 0) {
      out('no conflicts');
    } else {
      // Accumulate every conflict entry into one document before writing — a
      // per-iteration `appendEntry(log, …)` against the original would keep
      // only the last conflict on the record.
      let doc = log;
      for (const c of conflicts) doc = appendEntry(doc, conflictEntry(c, nowStamp(), 'RECORD', 'OPERATOR'));
      await writeLog(dir, doc);
      const rec = await commitAct(dir, `CONFLICT — ${conflicts.length} detected`);
      for (const c of conflicts) {
        out(`CONFLICT ${c.motions.join(' <-> ')}`);
        out(`  files ${c.files.join(', ')}`);
      }
      reportCommit(rec);
    }

    const open = openConflicts(log);
    if (open.length > 0) out(`  ${open.length} unresolved`);
    // A conflict is not a failure, so this never exits non-zero.
    return EXIT.OK;
  }

  if (verb === 'resolve') {
    if (values.motions === undefined || values.actor === undefined || values.resolution === undefined) {
      err('conflict resolve: --motions, --actor and --resolution are required');
      return EXIT.USAGE;
    }
    try {
      const result = resolveConflict({
        at: nowStamp(),
        actor: values.actor,
        role: (values.role ?? 'OPERATOR') as never,
        verbs: (values.verbs ?? 'READ,WRITE').split(',').map((v) => v.trim()) as never,
        motions: values.motions.split(',').map((m) => m.trim()).filter((m) => m.length > 0),
        resolution: values.resolution,
      }, log);

      await writeLog(dir, result.log);
      const rec = await commitAct(dir, `CONFLICT_RESOLVED — ${values.motions}`);
      out(`CONFLICT RESOLVED — ${values.motions}`);
      out('  no Owner intervention required');
      reportCommit(rec);
      return EXIT.OK;
    } catch (error) {
      err(`conflict refused: ${error instanceof Error ? error.message : String(error)}`);
      return EXIT.REFUSED;
    }
  }

  err(`conflict: unknown verb "${verb ?? ''}" — expected check | resolve`);
  return EXIT.USAGE;
};

/**
 * `politik broadcast` — put business on the bus.
 *
 * The chamber transport carries the ephemeral nudge; the record remains the
 * record. A broadcast nobody hears loses nothing, because a peer that hears
 * nothing falls back to reading the repo.
 */
const cmdBroadcast = async (argv: readonly string[]): Promise<number> => {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      dir: { type: 'string' }, target: { type: 'string' },
      slots: { type: 'string' }, task: { type: 'string' },
    },
  });

  const dir = values.dir ?? '.';
  const { state, charter } = await loadSession(dir);
  if (state === null || charter === null) {
    err(`broadcast: ${dir} is not a session repo`);
    return EXIT.USAGE;
  }
  if (values.task === undefined) {
    err('broadcast: --task is required');
    return EXIT.USAGE;
  }
  // Opening the floor dispatches work to agents; only a live session may do so.
  // A sealed or suspended session must not be sending out fresh business.
  if (state.state !== 'CONVENED') {
    err(`broadcast refused: cannot open the floor while the session is ${state.state}`);
    return EXIT.REFUSED;
  }

  if (badRole(values.target)) { err(`broadcast: "${values.target}" is not a CANON role`); return EXIT.USAGE; }
  const target = values.target ?? 'OPERATOR';
  const declared = charter.constituencies
    .filter((c) => c.role === target)
    .reduce((n, c) => n + c.slots, 0);
  const slots = values.slots === undefined ? declared : Number(values.slots);

  if (!Number.isInteger(slots) || slots < 0) {
    err('broadcast: --slots must be a non-negative integer');
    return EXIT.USAGE;
  }
  if (declared === 0) {
    err(`broadcast: the Charter seats no ${target} constituency`);
    return EXIT.REFUSED;
  }

  const source = [
    `# [${state.session_guid}]`,
    `## target-actor: ${target}`,
    `## slots-remaining: ${slots}`,
    `## protocol: ${charter.protocol}`,
    '## prompt: |',
    ...values.task.split('\n').map((l) => `  ${l}`),
    '',
  ].join('\n');

  const parsed = parseEnvelope(source);
  if (!parsed.ok) {
    err(`broadcast: ${parsed.issues.map((i) => i.message).join('; ')}`);
    return EXIT.REFUSED;
  }

  const bus = new GitTransport({ dir });
  const result = await bus.publish(parsed.envelope);
  out('BROADCAST PUBLISHED');
  out(`  target ${target}, ${slots} slot(s)`);
  out(`  ${result.ref}`);
  return EXIT.OK;
};

/**
 * `politik motion link` — bind a Motion to its platform object.
 *
 * Without a link, enacting has no pull request to merge and degrades to a
 * local-only record. Kept explicit rather than inferred: guessing which PR a
 * Motion means would risk merging the wrong branch on the strength of a
 * filename match.
 */
const cmdMotion = async (argv: readonly string[]): Promise<number> => {
  const [verb, ...rest] = argv;
  if (verb !== 'link') {
    err(`motion: unknown verb "${verb ?? ''}" — expected link`);
    return EXIT.USAGE;
  }

  const { values } = parseArgs({
    args: rest,
    options: {
      dir: { type: 'string' }, motion: { type: 'string' },
      pr: { type: 'string' }, url: { type: 'string' },
    },
  });

  const dir = values.dir ?? '.';
  if (values.motion === undefined || values.pr === undefined) {
    err('motion link: --motion and --pr are required');
    return EXIT.USAGE;
  }
  const pr = Number.parseInt(values.pr.replace(/^#/, ''), 10);
  if (!Number.isInteger(pr) || pr < 1) {
    err('motion link: --pr must be a positive integer');
    return EXIT.USAGE;
  }

  const log = (await readIfPresent(join(dir, 'LOG.md'))) ?? '';
  const updated = appendEntry(log, linkEntry(values.motion, pr, values.url ?? '', nowStamp()));
  await writeLog(dir, updated);
  const rec = await commitAct(dir, `MOTION_PROJECTED — ${values.motion} -> #${pr}`);
  out(`LINKED ${values.motion} -> #${pr}`);
  reportCommit(rec);
  return EXIT.OK;
};

/** `politik ledger` — total the cost record. */
const cmdLedger = async (argv: readonly string[]): Promise<number> => {
  const { values } = parseArgs({ args: [...argv], options: { dir: { type: 'string' } } });
  const dir = values.dir ?? '.';
  const { charter } = await loadSession(dir);
  const path = charter?.ledger.path ?? 'LEDGER.md';
  const document = await readIfPresent(join(dir, path));
  if (document === null) {
    err(`ledger: no ${path} in ${dir}`);
    return EXIT.USAGE;
  }

  const t = totals(document);
  out(`rows       ${t.rows}`);
  out(`elapsed    ${(t.elapsed_ms / 1000).toFixed(1)}s`);
  out(`tokens     ${t.tokens.toLocaleString('en-US')}`);
  out(`cost       $${t.cost_usd.toFixed(6)}`);
  if (t.unmeasured > 0) {
    // Never fold unmeasured rows into the total — that would understate spend
    // while looking authoritative.
    out(`unmeasured ${t.unmeasured} row(s) — cost not reported by the agent`);
  }

  const ceiling = checkCostCeiling(
    document,
    charter?.session.endurance.max_cost_usd ?? null,
    charter?.session.endurance.cost_warning_usd ?? null,
  );
  if (ceiling.warning) {
    out(`WARNING — $${ceiling.spent.toFixed(4)} spent, warning line $${(charter?.session.endurance.cost_warning_usd ?? 0).toFixed(2)}`);
  }
  if (ceiling.exceeded) {
    err('COST CEILING EXCEEDED — the session should suspend');
    return EXIT.REFUSED;
  }
  return EXIT.OK;
};

/** Run one turn of a session. */
const cmdRun = async (argv: readonly string[]): Promise<number> => {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      dir: { type: 'string' },
      harness: { type: 'string' },
      actor: { type: 'string' },
      role: { type: 'string' },
      task: { type: 'string' },
      timeout: { type: 'string' },
      claim: { type: 'boolean' },
    },
  });

  const dir = values.dir ?? '.';
  if (badRole(values.role)) { err(`run: "${values.role}" is not a CANON role`); return EXIT.USAGE; }
  if (values.actor === undefined) { err('run: --actor is required'); return EXIT.USAGE; }
  // The actor's seat, harness and model come from its hire entry (ADR-0014).
  // --role and --harness are optional, and checked against the hire when given.
  const seated = seatOf((await readFile(join(dir, 'LOG.md'), 'utf8').catch(() => '')), values.actor);
  const role = (values.role ?? seated?.role ?? 'OPERATOR') as never;

  // Claim mode: take business off the bus rather than inventing it. This is the
  // path the Self-Organization Protocol describes — a peer acts because it
  // heard a broadcast it is eligible for, not because someone typed a task.
  let received: Envelope | undefined;
  if (values.claim === true) {
    const { state } = await loadSession(dir);
    if (state === null) { err(`run: ${dir} is not a session repo`); return EXIT.USAGE; }

    const bus = new GitTransport({ dir });
    const waiting = await bus.poll(state.session_guid);
    received = waiting.find((e) => isEligible(e, role));

    if (received === undefined) {
      out(waiting.length === 0
        ? 'no broadcasts on the bus'
        : `no broadcast this agent is eligible for (${waiting.length} waiting)`);
      return EXIT.OK;
    }
    out(`CLAIMED a broadcast — ${received.target_actor}, ${received.slots_remaining} slot(s)`);
  }

  if (received === undefined && values.task === undefined) {
    err('run: --task is required (or use --claim to take one off the bus)');
    return EXIT.USAGE;
  }

  const outcome = await runTurn({
    dir,
    ...(values.harness === undefined ? {} : { harness: values.harness }),
    actor: values.actor,
    ...(values.role === undefined ? {} : { role: values.role as never }),
    task: received?.prompt ?? values.task ?? '',
    ...(received === undefined ? {} : { envelope: received }),
    now: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    timeout_ms: values.timeout === undefined ? undefined : Number(values.timeout),
  });

  if (!outcome.ok) {
    err(`TURN REFUSED — ${outcome.reason}`);
    if (outcome.entry !== undefined) err('The failure is on the record.');
    return EXIT.REFUSED;
  }

  const rec = await commitAct(
    dir,
    `${outcome.entry.type} — ${values.actor} (${outcome.entry.role})`,
  );
  out('TURN COMPLETE');
  out(`  agent    ${outcome.result.agent}`);
  out(`  elapsed  ${outcome.result.elapsed_ms}ms`);
  out(`  files    ${outcome.files_touched.length > 0 ? outcome.files_touched.join(', ') : 'none'}`);
  out('  recorded in LOG.md');
  if (outcome.suspended === true) {
    out('  ESCALATION — the agent escalated; the session is SUSPENDED pending an owner ruling');
  }
  reportCommit(rec);
  return EXIT.OK;
};

/**
 * Render a log entry type as a readable heading for the `log` view.
 * Unknown types humanise gracefully rather than showing a raw token.
 */
const translateEntryType = (type: string): string => {
  const map: Record<string, string> = {
    SESSION_OPENED: 'Session opened',
    MOTION_TABLED: 'Motion tabled',
    AGENT_TURN: 'Agent turn',
    MODEL_MISMATCH: 'Model mismatch',
    MOTION_CARRIED: 'Motion carried',
    MOTION_REJECTED: 'Motion rejected',
    VOTE_CAST: 'Vote cast',
    BALLOT_OPENED: 'Vote opened',
    ESCALATION: 'Escalation raised',
    RULING: 'Ruling',
    MOTION_ENACTED: 'Motion enacted',
    ACTOR_HIRED: 'Seated',
    ACTOR_EXITED: 'Exited',
    ACTOR_PROMOTED: 'Promoted',
    ACTOR_DEMOTED: 'Demoted',
    STATE_SNAPSHOT: 'Checkpoint',
    SESSION_CLOSED: 'Session closed',
  };
  const plain = type.toLowerCase().replace(/_/g, ' ');
  return map[type] ?? plain.charAt(0).toUpperCase() + plain.slice(1);
};

/** `politik integrity` — read the record for bad-faith patterns (integrity.ts). */
const cmdIntegrity = async (argv: readonly string[]): Promise<number> => {
  const { values } = parseArgs({ args: [...argv], options: { dir: { type: 'string' } } });
  const dir = values.dir ?? '.';
  const { state, log } = await loadSession(dir);
  if (state === null) { err(`integrity: ${dir} is not a session repo`); return EXIT.USAGE; }

  // ADR-0010 §4: a tampered instruction set is the most serious finding there is
  // — it targets the owner's own harness — so it leads, and fails the check.
  const tampered = await instructionsViolation(dir);
  if (tampered !== null) out(`  [HIGH] instructions-tampered — ${tampered}`);

  // ADR-0011 §5: under signed_confirmations, every confirmed act must carry a
  // signature that verifies. Report each one that does not.
  const unsigned = (await charterRequiresSignedConfirmations(dir)) ? await unverifiedConfirmations(dir) : [];
  for (const sha of unsigned) {
    out(`  [HIGH] confirmation-unsigned — ${sha.slice(0, 8)} records an owner confirmation without a verifying signature`);
  }
  const failedSeal = tampered !== null || unsigned.length > 0;

  const findings = reviewIntegrity(log);
  if (findings.length === 0) {
    if (failedSeal) return EXIT.REFUSED;
    out('no bad-faith patterns detected — the record is clean');
    return EXIT.OK;
  }
  const badFaith = findings.filter((f) => f.kind === 'bad-faith');
  const goodFaith = findings.filter((f) => f.kind === 'good-faith');
  for (const f of badFaith) out(`  [${f.severity.toUpperCase()}] ${f.signature} — ${f.evidence}`);
  for (const f of goodFaith) out(`  [good faith] ${f.signature} — ${f.evidence}`);
  out('');
  out(`${badFaith.length} bad-faith finding(s), ${goodFaith.length} good-faith finding(s). Surfaced to the owner; no action taken — the owner rules.`);
  // A high-severity bad-faith finding exits non-zero so a watching owner or CI is alerted.
  return failedSeal || badFaith.some((f) => f.severity === 'high') ? EXIT.REFUSED : EXIT.OK;
};

/** `politik log` — the record, rendered in the protocol's vocabulary. */
const cmdLog = async (argv: readonly string[]): Promise<number> => {
  const { values } = parseArgs({ args: [...argv], options: { dir: { type: 'string' } } });
  const dir = values.dir ?? '.';
  const { state, log, charter } = await loadSession(dir);
  if (state === null) { err(`log: ${dir} is not a session repo`); return EXIT.USAGE; }

  const protocol = charter === null ? null : await sessionProtocol(charter.protocol);
  const entries = parseEntries(log);
  out(`RECORD — ${charter?.protocol ?? 'session'} (${entries.length} entr${entries.length === 1 ? 'y' : 'ies'})`);
  out('');
  for (const entry of entries) {
    out(`${entry.at}  ${translateEntryType(entry.type)}`);
    out(`  by ${entry.actor} (${entry.role})`);
    const body = (entry.fields['Body'] ?? '').trim();
    if (body !== '') out(`  ${body}`);
  }
  return EXIT.OK;
};

const cmdStatus = async (argv: readonly string[]): Promise<number> => {
  const { values } = parseArgs({ args: [...argv], options: { dir: { type: 'string' }, json: { type: 'boolean' } } });
  const dir = values.dir ?? '.';

  const raw = await readIfPresent(join(dir, 'STATE.json'));
  if (raw === null) {
    err(`status: no STATE.json in ${dir} — not a session repo`);
    return EXIT.USAGE;
  }

  const state = parseState(raw);
  if (state === null) {
    err('status: STATE.json is unreadable');
    return EXIT.REFUSED;
  }

  const pending = await listPending(resolve(dir));
  const logRaw = await readIfPresent(join(dir, 'LOG.md'));
  const entries = logRaw === null ? [] : parseEntries(logRaw);

  // ADR-0010: a stable machine-readable view, so a harness answering the owner
  // reads fields rather than scraping text.
  if (values.json === true) {
    const last = entries.at(-1);
    out(JSON.stringify({
      session: state.session_guid,
      protocol: state.protocol,
      state: state.state,
      suspension: state.suspension,
      quorum: state.quorum,
      updated_at: state.updated_at,
      updated_by: state.updated_by,
      record: {
        entries: entries.length,
        last: last === undefined ? null : { type: last.type, actor: last.actor, at: last.at },
      },
      pending: pending.map((p) => ({ id: p.id, act: p.act, summary: p.summary })),
    }, null, 2));
    return EXIT.OK;
  }

  out(`session   ${state.session_guid}`);
  out(`protocol  ${state.protocol}`);
  out(`state     ${state.state}`);
  if (state.suspension !== null) {
    out(`cause     ${state.suspension.cause} since ${state.suspension.since}`);
  }
  out(`quorum    ${state.quorum.present} of ${state.quorum.required}`);
  out(`updated   ${state.updated_at} by ${state.updated_by}`);

  if (logRaw !== null) {
    out(`record    ${entries.length} entr${entries.length === 1 ? 'y' : 'ies'}`);
    const last = entries.at(-1);
    if (last !== undefined) out(`last      ${last.type} by ${last.actor} at ${last.at}`);
  }
  if (pending.length > 0) {
    out(`pending   ${pending.length} act${pending.length === 1 ? '' : 's'} awaiting the owner — politik pending`);
  }
  return EXIT.OK;
};

const cmdClose = async (argv: readonly string[]): Promise<number> => {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      dir: { type: 'string' },
      actor: { type: 'string' },
      role: { type: 'string' },
      trigger: { type: 'string' },
      summary: { type: 'string' },
    },
  });

  const dir = values.dir ?? '.';
  if (values.actor === undefined || values.role === undefined) {
    err('close: --actor and --role are required');
    return EXIT.USAGE;
  }
  if (badRole(values.role)) {
    err(`close: "${values.role}" is not a CANON role`);
    return EXIT.USAGE;
  }

  const rawState = await readIfPresent(join(dir, 'STATE.json'));
  const state = rawState === null ? null : parseState(rawState);
  if (state === null) {
    err(`close: no readable STATE.json in ${dir}`);
    return EXIT.USAGE;
  }
  // Checked before staging, so an invalid trigger is never staged for confirmation.
  const trigger = (values.trigger ?? 'TRIGGER_OWNER') as Trigger;
  if (!(TRIGGERS as readonly string[]).includes(trigger)) {
    err(`close: --trigger must be one of ${TRIGGERS.join(' | ')}`);
    return EXIT.USAGE;
  }
  const gated = await awaitOwner('close', argv, dir,
    `Close the session as ${values.actor} (trigger: ${trigger}) — seal the record`);
  if (gated !== null) return gated;

  const log = (await readIfPresent(join(dir, 'LOG.md'))) ?? '';

  try {
    const result = closeSession(
      {
        at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
        actor: values.actor,
        role: values.role as never,
        trigger,
        state,
        check: checkTermination(
          { max_motions: null, deadline: null, max_cost_usd: null },
          { motions: 0, total_cost_usd: 0, now: new Date().toISOString() },
          trigger === 'TRIGGER_OWNER',
        ),
        summary: values.summary,
      },
      log,
    );

    await logAct(dir, values.actor, values.role as never, `CLOSED ${trigger}`);
    await writeState(dir, result.state);
    await writeLog(dir, result.log);
    await writeFiles(dir, result.files);
    // The seal is the one act that most needs to be in the immutable record —
    // "the record is sealed" must be true on git, not just in the working tree.
    // Commit the record and the rendered summary the seal produces.
    const rec = await commitAct(dir, `CLOSED — ${trigger}`, ['SUMMARY.md']);

    out('CLOSED');
    out(`  trigger ${trigger}`);
    out('  the record is sealed');
    if (result.milestone_to_close !== null) {
      out(`  milestone ${result.milestone_to_close} must be closed on the SCM`);
    }
    reportCommit(rec);
    return EXIT.OK;
  } catch (error) {
    err(`close refused: ${error instanceof Error ? error.message : String(error)}`);
    return EXIT.REFUSED;
  }
};

/**
 * `politik challenge` — a DELEGATE formally disputes an AUTHORITY action.
 *
 * Attribution, not obstruction (RUNTIME.md § DELEGATE Challenge Verb): the
 * AUTHORITY action stands, but the dissent is on the permanent record with a
 * name against it. Records; never suspends or overturns.
 */
const cmdChallenge = async (argv: readonly string[]): Promise<number> => {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      dir: { type: 'string' }, actor: { type: 'string' }, role: { type: 'string' },
      against: { type: 'string' }, grounds: { type: 'string' }, window: { type: 'string' },
    },
  });
  const dir = values.dir ?? '.';
  const { log, charter } = await loadSession(dir);
  if (charter === null) { err(`challenge: ${dir} is not a session repo`); return EXIT.USAGE; }
  if (!(await charterIsIntact(dir, charter.protocol))) return EXIT.REFUSED;
  if (values.actor === undefined || values.against === undefined || values.grounds === undefined) {
    err('challenge: --actor, --against and --grounds are required'); return EXIT.USAGE;
  }
  if (badRole(values.role)) { err(`challenge: "${values.role}" is not a CANON role`); return EXIT.USAGE; }
  const windowMinutes = values.window === undefined ? 30 : Number(values.window);

  try {
    const result = challengeAction(nowStamp(), values.actor, (values.role ?? 'DELEGATE') as never,
      values.against, values.grounds, windowMinutes, log);
    await writeLog(dir, result.log);
    await logAct(dir, values.actor, (values.role ?? 'DELEGATE') as never, `DELEGATE_CHALLENGE against ${values.against}`);
    const rec = await commitAct(dir, `DELEGATE_CHALLENGE — ${values.actor} vs ${values.against}`);
    out(`CHALLENGE recorded — ${values.actor} disputes ${values.against}`);
    out('  the AUTHORITY action stands; the dissent is permanent and attributable');
    reportCommit(rec);
    return EXIT.OK;
  } catch (error) {
    err(`challenge refused: ${error instanceof Error ? error.message : String(error)}`);
    return EXIT.REFUSED;
  }
};

/**
 * `politik standings` — score a competitive protocol from the record.
 *
 * A read over the record (like `integrity`): who won the most votes
 * (win-loss) or who lasted longest (survival). Neutral on protocol — a
 * majority-vote session simply shows how each actor's votes fared.
 */
const cmdStandings = async (argv: readonly string[]): Promise<number> => {
  const { values } = parseArgs({
    args: [...argv],
    options: { dir: { type: 'string' }, by: { type: 'string' } },
  });
  const dir = values.dir ?? '.';
  const { log, charter } = await loadSession(dir);
  if (charter === null) { err(`standings: ${dir} is not a session repo`); return EXIT.USAGE; }

  const by: RankBy = values.by === 'survival' ? 'survival' : 'win-loss';
  const table = standings(log, by);
  if (table.length === 0) { out('no standings — no actor has taken part yet'); return EXIT.OK; }

  const protocol = await sessionProtocol(charter.protocol);
  // Buchholz only means something once matches have been played; show it when
  // any actor has a non-zero strength of schedule.
  const showBuchholz = by === 'win-loss' && table.some((r) => r.buchholz > 0);
  out(`STANDINGS — by ${by}${showBuchholz ? ' (ties broken on Buchholz)' : ''}`);
  let rankNo = 0;
  for (const row of table) {
    rankNo += 1;
    const seat = row.seat === null
      ? (row.eliminated ? 'eliminated' : 'out')
      : row.seat;
    const buch = showBuchholz ? `  ·  B ${row.buchholz}` : '';
    out(`  ${String(rankNo).padStart(2)}. ${row.actor.padEnd(14)} ${row.wins}–${row.losses}${buch}  ·  ${seat}`);
  }
  return EXIT.OK;
};

/**
 * `politik pair` — generate the next round of MATCHes (ADR-0009).
 *
 * The field is the seated actors; the format decides who faces whom (swiss by
 * score, round-robin by unplayed pair, single-elim among the undefeated). A bye
 * is created already decided. The owner then reports each result with
 * `politik match report`.
 */
const cmdPair = async (argv: readonly string[]): Promise<number> => {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      dir: { type: 'string' }, format: { type: 'string' }, actor: { type: 'string' },
      round: { type: 'string' }, seed: { type: 'string' }, 'best-of': { type: 'string' },
    },
  });
  const dir = values.dir ?? '.';
  const { log, charter } = await loadSession(dir);
  if (charter === null) { err(`pair: ${dir} is not a session repo`); return EXIT.USAGE; }
  if (!(await charterIsIntact(dir, charter.protocol))) return EXIT.REFUSED;
  if (!isPairingFormat(values.format)) {
    err('pair: --format must be swiss | round-robin | single-elim'); return EXIT.USAGE;
  }
  const bestOf = values['best-of'] === undefined ? 1 : Number(values['best-of']);
  if (!Number.isInteger(bestOf) || bestOf < 1 || bestOf % 2 === 0) {
    err('pair: --best-of must be a positive odd integer (1, 3, 5, …) — no draws'); return EXIT.USAGE;
  }
  const seed = (values.seed ?? '').split(',').map((s) => s.trim()).filter((s) => s.length > 0);

  const contestants = seats(log).map((s) => s.actor);
  if (contestants.length < 2) { err('pair: fewer than two contestants are seated'); return EXIT.REFUSED; }
  const played = matches(log);
  const round = values.round !== undefined
    ? Number(values.round)
    : Math.max(0, ...played.map((m) => m.round)) + 1;

  const pairings = pairRound(contestants, standings(log), values.format, round, played, seed);
  if (pairings.length === 0) {
    out(`no pairings for round ${round} — the ${values.format} field is decided`);
    return EXIT.OK;
  }

  let doc = log;
  for (const pairing of pairings) {
    const created = matchCreatedEntry(pairing, round, nowStamp(), bestOf);
    doc = appendEntry(doc, created);
    if (pairing.b === null) {
      // A bye advances unopposed — record it decided so standings count it.
      doc = appendEntry(doc, matchDecidedEntry(
        created.fields?.['Match'] ?? '', round, pairing.a, null, nowStamp(), values.actor ?? 'RECORD'));
    }
  }
  await writeLog(dir, doc);
  await logAct(dir, values.actor ?? 'RECORD', 'OPERATOR' as never, `PAIRED round ${round} (${values.format})`);
  const rec = await commitAct(dir, `MATCH_PAIRING — round ${round} (${values.format})`);
  const suffix = bestOf > 1 ? `, best of ${bestOf}` : '';
  const seededNote = seed.length > 0 && played.length === 0 ? ', seeded' : '';
  out(`ROUND ${round} — ${values.format}${suffix}${seededNote}`);
  for (const pairing of pairings) out(`  ${pairing.a} vs ${pairing.b ?? 'BYE'}`);
  out(bestOf > 1
    ? `  report each game: politik match report --match <id> --winner <contestant> (first to ${Math.floor(bestOf / 2) + 1})`
    : '  report each result: politik match report --match <id> --winner <contestant>');
  reportCommit(rec);
  return EXIT.OK;
};

/** `politik match report|list` — resolve or view MATCHes (ADR-0009). */
const cmdMatch = async (argv: readonly string[]): Promise<number> => {
  const [verb, ...rest] = argv;
  const { values } = parseArgs({
    args: rest,
    options: { dir: { type: 'string' }, match: { type: 'string' }, winner: { type: 'string' }, actor: { type: 'string' } },
  });
  const dir = values.dir ?? '.';
  const { log, charter } = await loadSession(dir);
  if (charter === null) { err(`match: ${dir} is not a session repo`); return EXIT.USAGE; }
  if (verb !== 'list' && !(await charterIsIntact(dir, charter.protocol))) {
    return EXIT.REFUSED;
  }

  if (verb === 'list') {
    const all = matches(log);
    if (all.length === 0) { out('no matches yet — pair a round first'); return EXIT.OK; }
    for (const m of all) {
      const status = m.winner === null ? 'open' : `${m.winner} won`;
      const tally = m.best_of > 1 ? `  (best of ${m.best_of}: ${m.games.a}–${m.games.b})` : '';
      out(`  [${status.padEnd(12)}] ${m.id}  ·  ${m.a} vs ${m.b ?? 'bye'}${tally}`);
    }
    return EXIT.OK;
  }

  if (verb === 'report') {
    if (values.match === undefined || values.winner === undefined) {
      err('match report: --match and --winner are required'); return EXIT.USAGE;
    }
    try {
      const result = reportMatch(values.match, values.winner, nowStamp(), values.actor ?? 'RECORD', log);
      await writeLog(dir, result.log);
      const kind = result.decided ? 'MATCH_DECIDED' : 'MATCH_GAME';
      await logAct(dir, values.actor ?? 'RECORD', 'AUTHORITY' as never, `${kind} ${values.match} -> ${values.winner}`);
      const rec = await commitAct(dir, `${kind} — ${values.match}: ${values.winner}`);
      if (result.decided) {
        const score = result.games.a + result.games.b > 0
          ? ` (${result.games.a}–${result.games.b})` : '';
        out(`MATCH ${values.match} — ${values.winner} won${score}`);
      } else {
        out(`GAME to ${values.winner} — ${values.match} stands at ${result.games.a}–${result.games.b}`);
      }
      reportCommit(rec);
      return EXIT.OK;
    } catch (error) {
      err(`match refused: ${error instanceof Error ? error.message : String(error)}`);
      return EXIT.REFUSED;
    }
  }

  err(`match: unknown verb "${verb ?? ''}" — expected report | list`);
  return EXIT.USAGE;
};

/** A one-glance mark for a node's state — colour-free, terminal-safe. */
const stateMark = (state: string): string => {
  switch (state) {
    case 'CONVENED': return '[OK]';
    case 'SUSPENDED': return '[!!]';
    case 'CLOSED': return '[--]';
    case 'STALE': return '[~~]';
    case 'INVALID': return '[XX]';
    default: return '[??]';
  }
};

/**
 * `politik registry` — the state of everything. Walks the tree (ADR-0008
 * federation-as-traversal), prints every session with its state, protocol and
 * cost, and a roll-up. `--state <S>` answers "show all SUSPENDED under here"; the
 * roll-up always totals the whole tree so the filter never hides the context.
 */
const cmdRegistry = async (argv: readonly string[]): Promise<number> => {
  const { values } = parseArgs({
    args: [...argv],
    options: { dir: { type: 'string' }, state: { type: 'string' } },
  });
  const root = resolve(values.dir ?? '.');
  const nodes = await discoverTree(root);
  if (nodes.length === 0) {
    err(`registry: no sessions found under ${values.dir ?? '.'}`);
    return EXIT.USAGE;
  }

  const filter = values.state?.toUpperCase();
  const shown: readonly FederationNode[] = filter === undefined
    ? nodes
    : nodes.filter((n) => n.state === filter);

  out(`REGISTRY — ${values.dir ?? '.'}`);
  for (const node of shown) {
    const indent = '  '.repeat(node.depth + 1);
    const cost = node.cost_usd > 0 ? `  $${node.cost_usd.toFixed(4)}` : '';
    const cause = node.cause === null ? '' : `  (${node.cause})`;
    out(`${indent}${stateMark(node.state)} ${node.rel}  ·  ${node.protocol}  ·  ${node.state}${cost}${cause}`);
  }
  if (filter !== undefined && shown.length === 0) out(`  (no ${filter} sessions)`);

  const summary = rollUp(nodes);
  out('');
  out('  -- roll-up (whole tree) --');
  out(`  nodes         ${summary.nodes}`);
  out(`  by state      ${Object.entries(summary.by_state).map(([s, c]) => `${s} ${c}`).join('   ')}`);
  out(`  open motions  ${summary.open_ballots}`);
  out(`  total cost    $${summary.total_cost_usd.toFixed(4)}`);
  out(`  total tokens  ${summary.total_tokens.toLocaleString()}`);
  return EXIT.OK;
};

/**
 * `politik cascade` — a fault repeating across siblings is a signal, not a
 * coincidence. Walks the tree, and where enough siblings share a suspension
 * cause within the window (tree.ts checkCascade), records a CASCADE_ALERT on
 * their parent so an owner chartering the same configuration is warned. Idempotent:
 * a parent already carrying the alert is left alone.
 */
const cmdCascade = async (argv: readonly string[]): Promise<number> => {
  const { values } = parseArgs({ args: [...argv], options: { dir: { type: 'string' } } });
  const root = resolve(values.dir ?? '.');
  const nodes = await discoverTree(root);
  const findings = detectCascades(nodes, nowStamp());
  if (findings.length === 0) {
    out('no cascades — no fault repeats across siblings within the window');
    return EXIT.OK;
  }

  for (const finding of findings) {
    const signature = finding.alert.signature ?? 'unknown';
    if (cascadeAlerts(finding.parent.log).includes(signature)) {
      out(`${finding.parent.rel}: cascade on ${signature} already recorded`);
      continue;
    }
    const updated = recordOnNode(finding.parent.log, cascadeEntry(finding.alert, nowStamp()));
    await writeLog(finding.parent.dir, updated);
    const rec = await commitAct(finding.parent.dir,
      `CASCADE_ALERT — ${signature} across ${finding.alert.nodes.length} siblings`);
    out(`CASCADE — ${signature} across ${finding.alert.nodes.length} siblings`);
    out(`  recorded on ${finding.parent.rel}`);
    reportCommit(rec);
  }
  return EXIT.OK;
};

/* -------------------------------------------------------------------------- */
/* Entry                                                                       */
/* -------------------------------------------------------------------------- */

export const run = async (argv: readonly string[]): Promise<number> => {
  const [command, ...rest] = argv;

  if (!UNGUARDED_COMMANDS.has(command)) {
    const violation = await instructionsViolation(dirArg(rest));
    if (violation !== null) { err(violation); return EXIT.REFUSED; }
  }

  // ADR-0011: governance on a shared session syncs around the act. `confirm`
  // syncs around its own replay (after the owner has typed the id), so it is
  // not wrapped here.
  if (REFRESH_BEFORE.has(command)) await refreshForRead(dirArg(rest));
  if (!UNGUARDED_COMMANDS.has(command) && command !== 'confirm') {
    return withSync(dirArg(rest), () => dispatch(command, rest), { retry: !NOT_RETRIED.has(command) });
  }
  return dispatch(command, rest);
};

const dispatch = async (command: string | undefined, rest: readonly string[]): Promise<number> => {
  // A replayed act (`confirm`) dispatches with its original arguments, so it is
  // authored by the actor who requested it.
  actActor = actorArg(rest);

  switch (command) {
    case undefined:
    case '-h':
    case '--help':
    case 'help':
      out(USAGE);
      return EXIT.OK;
    case 'version':
    case '--version':
      out(VERSION);
      return EXIT.OK;
    case 'new':
      return cmdNew(rest);
    case 'pending':
      return cmdPending(rest);
    case 'confirm':
      return cmdConfirm(rest);
    case 'reject':
      return cmdReject(rest);
    case 'remote':
      return cmdRemote(rest);
    case 'join':
      return cmdJoin(rest);
    case 'sync':
      return cmdSync(rest);
    case 'scaffold':
      return cmdScaffold(rest);
    case 'doctor':
      return cmdDoctor();
    case 'protocol':
      return cmdProtocol(rest);
    case 'validate':
      return cmdValidate(rest);
    case 'init':
      return cmdInit(rest);
    case 'misconduct':
      return cmdMisconduct(rest);
    case 'vote':
      return cmdVote(rest);
    case 'enact':
      return cmdEnact(rest);
    case 'heartbeat':
      return cmdHeartbeat(rest);
    case 'snapshot':
      return cmdSnapshot(rest);
    case 'resume':
      return cmdResume(rest);
    case 'actor':
      return cmdActor(rest);
    case 'escalate':
      return cmdEscalate(rest);
    case 'rule':
      return cmdRule(rest);
    case 'conflict':
      return cmdConflict(rest);
    case 'broadcast':
      return cmdBroadcast(rest);
    case 'motion':
      return cmdMotion(rest);
    case 'ledger':
      return cmdLedger(rest);
    case 'run':
      return cmdRun(rest);
    case 'log':
      return cmdLog(rest);
    case 'integrity':
      return cmdIntegrity(rest);
    case 'status':
      return cmdStatus(rest);
    case 'close':
      return cmdClose(rest);
    case 'registry':
      return cmdRegistry(rest);
    case 'cascade':
      return cmdCascade(rest);
    case 'challenge':
      return cmdChallenge(rest);
    case 'standings':
      return cmdStandings(rest);
    case 'pair':
      return cmdPair(rest);
    case 'match':
      return cmdMatch(rest);
    default:
      err(`unknown command: ${command}`);
      err(USAGE);
      return EXIT.USAGE;
  }
};
