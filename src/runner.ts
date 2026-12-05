/**
 * Session runner — the engine loop.
 *
 * Everything else in this framework is a component: parse a Charter, elect a
 * broadcaster, compose a prompt, spawn an agent, append a record. This module
 * is what asks them to happen in order, and it is the difference between a
 * framework that is tested and a framework that has run.
 *
 *     broadcast -> elect -> compose -> spawn -> capture -> record -> settle
 *
 * The loop is deliberately thin. Every decision it makes has already been made
 * somewhere pure and testable; the runner's job is sequencing and I/O, not
 * governance. If a governance question is being answered here, it is in the
 * wrong place.
 *
 * Attribution: Steve Krisjanovs, Cordfuse
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { findHarness, composePrompt, type HarnessSpec } from './harnesses.ts';
import { ROLE_VERBS, type Role, type Verb } from './canon.ts';
import { parseCharter, type Charter } from './charter.ts';
import { parseEnvelope, claimSlot, type Envelope } from './envelope.ts';
import { standForElection, bowOut, type ElectionOptions } from './election.ts';
import { nodeLockFs } from './lockfs.ts';
import { appendEntry, parseEntries, type RecordEntry } from './log.ts';
import { spawnAgent, type SpawnResult } from './spawn.ts';
import {
  appendLedgerRow, codexThreadId, opencodeSessionId, parseCodexSessionModels, parseOpencodeExportModels,
  parseResultText, parseUsage, type Usage,
} from './ledger.ts';
import { createState, parseState, serializeState, type SessionStateFile } from './state.ts';
import { HARNESS_DEFAULT_MODEL, seatOf } from './actors.ts';
import { breachEntry, checkContainment } from './containment.ts';
import {
  DEFAULT_FAULT_HANDLING, autoResolvedRecord, classify, faultRecord, shouldRetry,
  type Classification,
} from './fault.ts';

/* -------------------------------------------------------------------------- */
/* Inputs                                                                      */
/* -------------------------------------------------------------------------- */

export interface RunOptions {
  /** Session repo working directory. Agents run here and may not go above it. */
  readonly dir: string;
  /**
   * Registry id of the harness, e.g. `claude-code`. Optional: the harness is the
   * one the actor was hired with (ADR-0014). When given, it must match.
   */
  readonly harness?: string;
  /** Handle of a seated actor; its harness and model come from its hire entry. */
  readonly actor: string;
  /** The actor's seat. Optional; when given, it must be the seat it holds. */
  readonly role?: Role;
  /** The business — becomes the envelope prompt. */
  readonly task: string;
  /** ISO-8601 UTC. Supplied by the caller; the runner reads no clock. */
  readonly now: string;
  /** Verbs the Charter grants this role. */
  readonly verbs?: readonly Verb[];
  readonly timeout_ms?: number;
  /**
   * Ask the agent for structured output so the LEDGER can record real tokens
   * and cost. On by default: an unmeasured turn is a hole in the cost record.
   */
  readonly measure?: boolean;
  /** Directory for constituency lockfiles. Defaults to the session's .politik. */
  readonly lock_dir?: string;
  /** Injectable for tests. */
  readonly spawnFn?: typeof spawn;
  /**
   * Wait between retries. Injectable so tests do not sleep for minutes.
   *
   * A synchronous CLI blocking for the documented five minutes is a real cost;
   * an operator who wants control passes `--retry-delay 0` or sets it in the
   * Charter. The alternative — scheduling the retry — needs a daemon this
   * architecture deliberately does not have.
   */
  readonly sleepFn?: (ms: number) => Promise<void>;
  /**
   * A broadcast received from the bus.
   *
   * When absent the runner synthesizes an envelope from `task` — the direct
   * invocation path. When present the session is genuinely broadcast-driven:
   * the envelope came off the transport and carries the slot count the
   * broadcaster published, not one this process invented.
   */
  readonly envelope?: Envelope;
}

export type RunOutcome =
  | {
      readonly ok: true;
      readonly result: SpawnResult;
      readonly entry: RecordEntry;
      readonly files_touched: readonly string[];
      /** The turn completed but the agent filed an escalation, so the session is now suspended. */
      readonly suspended?: boolean;
    }
  | { readonly ok: false; readonly reason: string; readonly entry?: RecordEntry };

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * The harness's own version line (`<command> --version`), or null if it gives
 * none within ten seconds. Never fatal: an unknown version is recorded as such.
 */
const harnessVersion = async (command: string, spawnFn: typeof spawn): Promise<string | null> => {
  const out = await capture(command, ['--version'], undefined, spawnFn, 10_000);
  const line = out?.trim().split('\n')[0]?.trim() ?? '';
  return line !== '' ? line.slice(0, 80) : null;
};

/** A short helper process's stdout, or null on failure, non-zero exit or timeout. */
const capture = (
  command: string,
  args: readonly string[],
  cwd: string | undefined,
  spawnFn: typeof spawn,
  timeoutMs: number,
): Promise<string | null> =>
  new Promise((resolve) => {
    let out = '';
    let done = false;
    const finish = (v: string | null): void => { if (!done) { done = true; resolve(v); } };
    try {
      const child = spawnFn(command, [...args], { shell: false, stdio: ['ignore', 'pipe', 'ignore'], ...(cwd ? { cwd } : {}) });
      const timer = setTimeout(() => { child.kill(); finish(null); }, timeoutMs);
      child.stdout?.on('data', (c: Buffer) => { out += c.toString(); });
      child.on('close', (code: number | null) => {
        clearTimeout(timer);
        finish(code === 0 ? out : null);
      });
      child.on('error', () => { clearTimeout(timer); finish(null); });
    } catch {
      finish(null);
    }
  });

const readIf = async (path: string): Promise<string | null> => {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return null;
  }
};

const git = (dir: string, args: readonly string[], spawnFn: typeof spawn): Promise<string> =>
  new Promise((resolve) => {
    const child = spawnFn('git', [...args], {
      cwd: dir,
      shell: false,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    let output = '';
    child.stdout?.on('data', (c: Buffer) => {
      output += c.toString();
    });
    // trimEnd, not trim: `git status --porcelain` lines start with a status
    // column that may be a space (" M file"). Trimming the front stripped it
    // from the first line, so the first unstaged file lost its first letter
    // ("ANSARD.md") and a hand edit of the record went unflagged.
    child.on('close', () => resolve(output.trimEnd()));
    child.on('error', () => resolve(''));
  });

/** Uncommitted work in the tree. */
const dirtyFiles = async (dir: string, spawnFn: typeof spawn): Promise<string[]> =>
  (await git(dir, ['status', '--porcelain'], spawnFn))
    .split('\n')
    .map((l) => l.slice(3).trim())
    .filter((l) => l.length > 0);

/** Current HEAD, or empty on a repo with no commits. */
const head = (dir: string, spawnFn: typeof spawn): Promise<string> =>
  git(dir, ['rev-parse', 'HEAD'], spawnFn);

/** Every local branch and the commit it points to. */
const branchTips = async (dir: string, spawnFn: typeof spawn): Promise<Map<string, string>> =>
  new Map(
    (await git(dir, ['for-each-ref', '--format=%(refname:short) %(objectname)', 'refs/heads'], spawnFn))
      .split('\n')
      .filter((l) => l.includes(' '))
      .map((l) => l.split(' ') as [string, string]),
  );

const changedBetween = async (
  dir: string,
  from: string,
  to: string,
  spawnFn: typeof spawn,
): Promise<string[]> =>
  (await git(dir, ['diff', '--name-only', `${from}..${to}`], spawnFn))
    .split('\n')
    .filter((l) => l.length > 0);

/** What a turn changed: files, and the branches other than the current one it moved. */
interface Touched {
  readonly files: readonly string[];
  /** Branches, other than the one checked out, that the turn created or moved. */
  readonly branches: readonly string[];
  /** Files changed on those branches. */
  readonly branchFiles: readonly string[];
}

/**
 * Files the agent touched — committed *or* left in the tree.
 *
 * Both halves are necessary. The Charter tell agents "commit your
 * result; uncommitted work does not exist", so a well-behaved agent leaves a
 * clean tree and a new commit — and a working-tree diff alone would report that
 * it did nothing. The first live session did exactly this: the agent wrote and
 * committed a Motion, and the runner recorded "files touched: none".
 *
 * Asking git rather than tracking writes ourselves, because the agent is an
 * opaque process and the repository is the authority on what changed.
 */
const filesTouched = async (
  dir: string,
  beforeHead: string,
  beforeDirty: readonly string[],
  beforeTips: ReadonlyMap<string, string>,
  spawnFn: typeof spawn,
): Promise<Touched> => {
  const afterHead = await head(dir, spawnFn);
  const committed =
    afterHead !== '' && beforeHead !== '' && afterHead !== beforeHead
      ? await changedBetween(dir, beforeHead, afterHead, spawnFn)
      : [];

  const afterDirty = await dirtyFiles(dir, spawnFn);
  const newlyDirty = afterDirty.filter((f) => !beforeDirty.includes(f));

  // An agent may commit its work on another branch and switch back — a
  // dogfood run did, reading "a motion is a pull request" as "make a branch".
  // Comparing only the checked-out branch then recorded "files touched: none".
  // So every branch is compared: one that is new, or that moved, holds work.
  // A new branch is compared with where the turn started.
  const branches: string[] = [];
  const branchFiles: string[] = [];
  for (const [name, tip] of await branchTips(dir, spawnFn)) {
    const before = beforeTips.get(name);
    if (tip === afterHead || before === tip) continue;
    const from = before ?? beforeHead;
    if (from === '') continue;
    branches.push(name);
    branchFiles.push(...(await changedBetween(dir, from, tip, spawnFn)));
  }

  return {
    files: [...new Set([...committed, ...newlyDirty, ...branchFiles])],
    branches,
    branchFiles: [...new Set(branchFiles)],
  };
};

/**
 * The models a Codex turn ran with, from Codex's own session file.
 *
 * Codex's JSON output names no model, but it writes each session to
 * `$CODEX_HOME/sessions/YYYY/MM/DD/rollout-<time>-<thread id>.jsonl` (local
 * date), and that file records the model it sent each request with. Today's and
 * yesterday's folders are searched, for a turn that crossed midnight. Any
 * failure — no thread id, no file, an unfamiliar format — returns no models, so
 * the pin is recorded as unverified, exactly as before.
 */
const codexSessionModels = async (stdout: string): Promise<string[]> => {
  const thread = codexThreadId(stdout);
  if (thread === null) return [];
  const base = join(process.env['CODEX_HOME'] ?? join(homedir(), '.codex'), 'sessions');
  const day = (d: Date): string =>
    join(String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
  const now = new Date();
  for (const d of [now, new Date(now.getTime() - 86_400_000)]) {
    const dir = join(base, day(d));
    const name = (await readdir(dir).catch(() => [] as string[])).find((f) => f.endsWith(`-${thread}.jsonl`));
    if (name === undefined) continue;
    return parseCodexSessionModels(await readFile(join(dir, name), 'utf8').catch(() => ''));
  }
  return [];
};

/**
 * The models that answered an OpenCode turn, from `opencode export <session>`.
 *
 * OpenCode's JSON output names no model (1.18), but every event carries the
 * session id, and the documented `export` command lists each assistant
 * message's provider and model. Any failure returns no models: unverified.
 */
const opencodeModels = async (
  command: string,
  stdout: string,
  dir: string,
  spawnFn: typeof spawn,
): Promise<string[]> => {
  const session = opencodeSessionId(stdout);
  if (session === null) return [];
  const out = await capture(command, ['export', session], dir, spawnFn, 30_000);
  return out === null ? [] : parseOpencodeExportModels(out);
};

/** Last N entries of the record, as context for a stateless agent. */
const recentRecord = (log: string, entries = 3): string => {
  const parts = log.split(/^## /m).slice(1);
  return parts
    .slice(-entries)
    .map((p) => `## ${p.trim()}`)
    .join('\n\n');
};

/* -------------------------------------------------------------------------- */
/* Run                                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Run one turn of a session: seat an agent, give it the business, record what
 * it did.
 *
 * Refuses rather than proceeds when the session is not CONVENED. Every actor
 * reads STATE.json before acting; a runner that ignored it would be the one
 * participant in the session exempt from its own governance.
 */
export const runTurn = async (options: RunOptions): Promise<RunOutcome> => {
  const spawnFn = options.spawnFn ?? spawn;

  const stateRaw = await readIf(join(options.dir, 'STATE.json'));
  const state: SessionStateFile | null = stateRaw === null ? null : parseState(stateRaw);
  if (state === null) {
    return { ok: false, reason: `no readable STATE.json in ${options.dir}` };
  }
  if (state.state !== 'CONVENED') {
    return {
      ok: false,
      reason: `session is ${state.state}${
        state.suspension === null ? '' : ` (${state.suspension.cause})`
      } — agents act only while CONVENED`,
    };
  }

  const charterRaw = await readIf(join(options.dir, 'CHARTER.md'));
  if (charterRaw === null) return { ok: false, reason: 'no CHARTER.md — not a session repo' };
  const parsed = parseCharter(charterRaw);
  if (!parsed.ok) return { ok: false, reason: 'CHARTER.md does not parse' };
  const charter: Charter = parsed.charter;

  // The actor must be seated, and runs on the harness and model it was hired with.
  // Both live in the log, so nothing outside the record can swap the model.
  const log = (await readIf(join(options.dir, 'LOG.md'))) ?? '';
  const seat = seatOf(log, options.actor);
  if (seat === null) {
    return { ok: false, reason: `${options.actor} holds no seat — hire it first: politik actor hire --subject ${options.actor} --seat <ROLE> --harness <id> [--model <id>]` };
  }
  if (seat.harness === null) {
    return { ok: false, reason: `${options.actor} was hired without a harness (a human seat) — hire an actor with --harness to give it turns` };
  }
  if (options.harness !== undefined && options.harness !== seat.harness) {
    return { ok: false, reason: `${options.actor} was hired on ${seat.harness}, not ${options.harness}` };
  }
  if (options.role !== undefined && options.role !== seat.role) {
    return { ok: false, reason: `${options.actor} holds the ${seat.role} seat, not ${options.role}` };
  }
  const role: Role = seat.role;
  const agent: HarnessSpec | null = findHarness(seat.harness);
  if (agent === null) {
    return { ok: false, reason: `unknown harness: ${seat.harness}` };
  }
  if (seat.model !== null && agent.model_flag === undefined) {
    return { ok: false, reason: `${agent.id} has no known model flag, so model ${seat.model} cannot be pinned` };
  }


  // Slots available for this constituency, per the Charter.
  const slots = charter.constituencies
    .filter((c) => c.role === role)
    .reduce((total, c) => total + c.slots, 0);
  if (slots === 0) {
    return { ok: false, reason: `Charter seats no ${role} constituency` };
  }

  // A received broadcast is authoritative over anything this process would
  // synthesize: it carries the slot count the broadcaster published, and
  // inventing our own would let two peers disagree about how many seats remain.
  const envelopeSource = [
    `# [${state.session_guid}]`,
    `## target-actor: ${role}`,
    `## slots-remaining: ${slots}`,
    `## protocol: ${charter.protocol}`,
    '## prompt: |',
    ...options.task.split('\n').map((l) => `  ${l}`),
    '',
  ].join('\n');

  // The engine "refuses to spawn a mismatched model regardless of operator
  // assignment": the hire was checked against the Charter, and it is checked
  // again here, before anything is spawned.
  const allow = charter.constituencies.filter((c) => c.role === role).flatMap((c) => c.allow);
  if (allow.length > 0 && !allow.some((a) => a.harness === agent.id && (a.model === null || a.model === seat.model))) {
    return { ok: false, reason: `the Charter does not allow ${agent.id} + ${seat.model ?? HARNESS_DEFAULT_MODEL} in the ${role} seat` };
  }

  let envelope: Envelope;
  if (options.envelope !== undefined) {
    envelope = options.envelope;
    if (envelope.target_actor !== role) {
      return {
        ok: false,
        reason: `broadcast targets ${envelope.target_actor}, this agent stands for ${role}`,
      };
    }
  } else {
    const envelopeResult = parseEnvelope(envelopeSource);
    if (!envelopeResult.ok) {
      return { ok: false, reason: 'failed to build a valid broadcast envelope' };
    }
    envelope = envelopeResult.envelope;
  }

  // Elect into the constituency. Local scope only — the record commit is the
  // global arbiter, and this lock merely grants the right to attempt it.
  const election: ElectionOptions = {
    fs: nodeLockFs,
    lockDir: options.lock_dir ?? join(options.dir, '.politik', 'locks'),
    staleAfterMs: 60 * 60 * 1000,
  };

  const outcome = await standForElection(
    envelope,
    options.actor,
    role,
    election,
    options.now,
  );

  if (!outcome.elected) {
    return {
      ok: false,
      reason:
        outcome.reason === 'DEFERRED'
          ? `constituency held by ${outcome.holder?.agent ?? 'another agent'}`
          : outcome.reason,
    };
  }

  try {
    const log = (await readIf(join(options.dir, 'LOG.md'))) ?? '';

    const prompt = composePrompt({
      envelope,
      actor: options.actor,
      role: role,
      // The role's own verbs, minus ESCALATE where the protocol allows no appeals.
      // A fixed READ/WRITE/ESCALATE list here told voting roles they could not vote.
      // A role the Charter gives a domain veto also holds VETO.
      verbs: options.verbs ?? [
        ...(ROLE_VERBS[role] ?? ['READ'])
          .filter((v) => v !== 'ESCALATE' || charter.session.escalation !== 'disabled'),
        ...(charter.domain_veto.includes(role) && !(ROLE_VERBS[role] ?? []).includes('VETO')
          ? (['VETO'] as const) : []),
      ],
      protocol: charter.protocol,
      charter: charter.body,
      log_excerpt: recentRecord(log),
      escalation_enabled: charter.session.escalation !== 'disabled',
    });

    // What actually ran is part of the record: the harness version, as the
    // harness itself reports it, beside the model (ADR-0014).
    const version = await harnessVersion(agent.command, spawnFn);
    const beforeHead = await head(options.dir, spawnFn);
    const beforeDirty = await dirtyFiles(options.dir, spawnFn);
    const beforeTips = await branchTips(options.dir, spawnFn);

    const measure = options.measure !== false && agent.json_args !== undefined;

    // Per-turn grants for harnesses that sandbox their own shell (harnesses.ts    // session_args): the session's git directory, which an enclosing repo may
    // own, and where this CLI runs from, so the agent can act through it.
    const gitDir =
      (await git(options.dir, ['rev-parse', '--absolute-git-dir'], spawnFn)) ||
      join(resolve(options.dir), '.git');
    const politikRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
    // Where the agent will find `politik`: the directory it was invoked from and
    // the one holding it on PATH (a global npm bin often lives under $HOME,
    // which a sandbox hides). Read-only grants, deduplicated.
    const invokedFrom = process.argv[1] === undefined ? null : dirname(resolve(process.argv[1]));
    const onPath = (process.env['PATH'] ?? '')
      .split(':')
      .find((d) => d !== '' && existsSync(join(d, 'politik')));
    const readPaths = [...new Set([politikRoot, invokedFrom, onPath === undefined ? null : resolve(onPath)])]
      .filter((p): p is string => p !== null)
      // A path inside the CLI's own install is already covered by politikRoot.
      .filter((p) => p === politikRoot || !p.startsWith(`${politikRoot}/`));
    const sessionArgs = agent.session_args?.({ git_dir: gitDir, read_paths: readPaths }) ?? [];
    // The pinned model goes through the agent's own flag (ADR-0014).
    const modelArgs = seat.model !== null && agent.model_flag !== undefined
      ? [agent.model_flag, seat.model]
      : [];
    const turnArgs = [...(measure ? (agent.json_args ?? []) : []), ...modelArgs, ...sessionArgs];
    const sleepFn = options.sleepFn ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
    const policy = {
      auto_retry_max: charter.fault_handling.auto_retry_max,
      auto_retry_delay_minutes: charter.fault_handling.auto_retry_delay_minutes,
      auto_recoverable: DEFAULT_FAULT_HANDLING.auto_recoverable,
    };

    // PATH_A: a transient fault retries without waking anyone. Every attempt is
    // recorded, so a session that succeeded on the third try does not read as
    // one that succeeded cleanly.
    // Every commit the agent makes in its turn — its own, or through the
    // politik CLI — is authored by the agent, without the agent having to do
    // anything. The committer stays the clone's identity.
    const agentEnv = {
      ...process.env,
      GIT_AUTHOR_NAME: options.actor,
      GIT_AUTHOR_EMAIL: `${options.actor}@politik.local`,
    };
    let result = await spawnAgent(agent, prompt, {
      cwd: options.dir,
      timeout_ms: options.timeout_ms,
      spawnFn,
      extraArgs: turnArgs,
      env: agentEnv,
    });

    let attempts = 1;
    let classification: Classification | null = null;
    const faultEntries: RecordEntry[] = [];

    while (!result.ok) {
      classification = classify(result);
      const decision = shouldRetry(classification, attempts, policy);

      faultEntries.push(
        faultRecord({
          at: options.now,
          actor: options.actor,
          role: role,
          action: `spawn ${agent.id}`,
          classification,
          ...(decision.retry ? { attempt: attempts, of: policy.auto_retry_max } : {}),
        }),
      );

      if (!decision.retry) break;

      await sleepFn(decision.delay_ms);
      attempts += 1;
      result = await spawnAgent(agent, prompt, {
        cwd: options.dir,
        timeout_ms: options.timeout_ms,
        spawnFn,
        extraArgs: turnArgs,
        env: agentEnv,
      });
    }

    if (result.ok && attempts > 1) {
      faultEntries.push(
        autoResolvedRecord(options.now, options.actor, role, attempts),
      );
    }

    // Structured output carries the answer inside a JSON envelope; unwrap it so
    // the record shows what the agent said, not how it was transported.
    const usage: Usage | null = measure ? parseUsage(agent.id, result.stdout) : null;
    const answer = (measure ? parseResultText(agent.id, result.stdout) : null) ?? result.stdout;

    const changed = await filesTouched(options.dir, beforeHead, beforeDirty, beforeTips, spawnFn);
    const touched = changed.files;

    // Files the RECORD agent owns exclusively (POLITIK-ARCHITECTURE.md
    // § File Sovereignty Rules). An actor writing to them is a Charter
    // violation, and it must be recorded rather than silently tolerated —
    // a record an actor can write is not a record.
    //
    // An agent may also act *through the CLI* during its turn — cast a vote,
    // open a vote — and those acts write and commit these same files. The
    // record must keep them. So the files are read again after the turn, and a
    // change to them is lawful only when it reached the record the way the CLI
    // writes it: committed (nothing left dirty) and, for the record, purely
    // appended. Anything else is a hand edit: a violation, and the record is
    // restored from the pre-turn copy rather than carrying the edit forward.
    const OWNED_BY_RECORD = ['LOG.md', 'STATE.json', 'LEDGER.md'];
    const dirtyAfter = await dirtyFiles(options.dir, spawnFn);
    const logAfter = (await readIf(join(options.dir, 'LOG.md'))) ?? '';
    const logAppended =
      logAfter.startsWith(log) && !dirtyAfter.includes('LOG.md');
    // A record file changed on another branch is a hand edit waiting to be
    // merged: the CLI only ever writes the record on the checked-out branch.
    const violations = touched.filter(
      (f) =>
        OWNED_BY_RECORD.includes(f) &&
        (dirtyAfter.includes(f) || (f === 'LOG.md' && !logAppended) || changed.branchFiles.includes(f)),
    );
    // Entries the CLI appended during the turn — votes, votes — kept as
    // the base the turn's own entry is appended to.
    const recordBase = logAppended ? logAfter : log;
    const actsDuringTurn = logAppended
      ? parseEntries(logAfter).length - parseEntries(log).length
      : 0;
    // The same rule for STATE.json: a committed CLI act may have moved it (a
    // tally that deadlocks suspends the session), and the turn must not undo it.
    const stateAfterRaw = dirtyAfter.includes('STATE.json')
      ? null
      : await readIf(join(options.dir, 'STATE.json'));
    const stateBase =
      (stateAfterRaw === null ? null : parseState(stateAfterRaw)) ?? state;

    // An agent that hits a decision above its authority is told (composePrompt,
    // Rules of the Floor) to escalate instead of proceeding. On a
    // hosted session the escalation workflow catches the pushed file and
    // suspends; a local session has no such watcher, so the runner closes the
    // loop: a new file under escalations/ — a ruling excepted, since that is the
    // owner's own reply — is an agent-filed escalation, and the session
    // suspends pending a ruling exactly as the CLI `escalate` path does.
    const escalationFiles = touched.filter(
      (f) => f.startsWith('escalations/') && !f.slice('escalations/'.length).startsWith('ruling'),
    );
    // A protocol declaring no escalation (ADR-0006) has no mechanism to resolve a
    // escalation, so an agent's escalation file is recorded but does not
    // suspend — suspending would deadlock the session in a state it cannot lift.
    const escalationDisabled = charter.session.escalation === 'disabled';
    const agentEscalated = escalationFiles.length > 0 && !escalationDisabled;
    const escalationIgnored = escalationFiles.length > 0 && escalationDisabled;

    // Hard Containment Rule. Checked after the turn because it is detection,
    // not prevention — a spawned process runs with the OS's permissions and
    // nothing here can stop it. The record shows what happened, which is the
    // framework's answer to most of what it cannot prevent.
    const containment = checkContainment(options.dir, touched, `${result.stdout}\n${answer}`);

    // Work is any file the turn touched other than the record and escalations.
    const producedWork = touched.some(
      (f) => !OWNED_BY_RECORD.includes(f) && !f.startsWith('escalations/'),
    );

    // Did the pinned model actually run? Only the agent's own report can say.
    // An agent that reports no model leaves the pin unverified — never assumed.
    // OpenCode's own output gives at most a bare model id, while a pin is
    // `provider/model` (what `-m` takes); its export gives both, so only the
    // export counts.
    const fromOutput = agent.id === 'opencode' && seat.model !== null
      ? await opencodeModels(agent.command, result.stdout, options.dir, spawnFn)
      : usage === null ? [] : (usage.models ?? (usage.model === null ? [] : [usage.model]));
    // Codex names no model in its output; its session file records the model it
    // requested. That is weaker than a harness reporting what ran, so the record
    // says which kind of check it was.
    const sessionModels = fromOutput.length === 0 && agent.id === 'codex-cli' && seat.model !== null
      ? await codexSessionModels(result.stdout)
      : [];
    const fromSessionFile = sessionModels.length > 0;
    const reported = fromSessionFile ? sessionModels : fromOutput;
    const modelCheck: 'verified' | 'unverified' | 'mismatch' | 'default' =
      seat.model === null ? 'default'
        : reported.length === 0 ? 'unverified'
          : reported.includes(seat.model) ? 'verified'
            : 'mismatch';
    const modelField =
      modelCheck === 'default'
        ? `${HARNESS_DEFAULT_MODEL}${reported.length > 0 ? ` — ran ${reported.join(', ')}` : ''}`
        : modelCheck === 'verified'
          ? `${seat.model ?? ''} (verified${fromSessionFile ? ' from the Codex session file' : ''})`
          : modelCheck === 'unverified'
            ? `${seat.model ?? ''} (unverified — ${agent.id} does not report its model)`
            : `${seat.model ?? ''} pinned, but ${reported.join(', ')} ran`;

    const entry: RecordEntry = {
      // A turn that produced work tabled a motion. A turn that only read, or acted
      // through the CLI (a vote, an escalation), tabled nothing: recording it as
      // MOTION_TABLED misread every review as a proposal.
      type: !result.ok ? 'SESSION_FAULT' : producedWork ? 'MOTION_TABLED' : 'AGENT_TURN',
      at: options.now,
      actor: options.actor,
      role: role,
      fields: {
        Harness: agent.id,
        'Harness version': version ?? 'unknown — the harness gave no --version line',
        Model: modelField,
        Outcome: result.timed_out
          ? 'TIMED OUT'
          : result.ok
            ? 'completed'
            : `exit ${String(result.exit_code)}`,
        'Elapsed ms': String(result.elapsed_ms),
        'Files touched': touched.length > 0 ? touched.join(', ') : 'none',
        ...(changed.branches.length > 0
          ? { 'Other branches': `${changed.branches.join(', ')} — work committed off the checked-out branch` }
          : {}),
        ...(actsDuringTurn > 0
          ? { 'Acts during turn': `${String(actsDuringTurn)} recorded through the CLI` }
          : {}),
        ...(violations.length > 0
          ? {
              'Charter violation': `actor wrote to ${violations.join(', ')} — owned by RECORD`,
            }
          : {}),
        ...(agentEscalated
          ? {
              'escalation': `actor filed ${escalationFiles.join(', ')} — the session is suspended pending an owner ruling`,
            }
          : {}),
        ...(escalationIgnored
          ? {
              'escalation': `actor filed ${escalationFiles.join(', ')} — ignored: this protocol declares no escalation`,
            }
          : {}),
      },
      body: result.ok
        ? answer.trim().slice(0, 2000)
        : `Agent failed.\n\n${result.stderr.trim().slice(0, 1000)}`,
    };

    // Faults are recorded before the turn's own entry: they happened first, and
    // a reader should see the retries that led to the outcome.
    let record = recordBase;
    for (const fault of faultEntries) record = appendEntry(record, fault);
    record = appendEntry(record, entry);

    // A model other than the hired one did the turn. Its acts stand in the log,
    // flagged by this entry; the turn itself counts as failed.
    if (modelCheck === 'mismatch') {
      record = appendEntry(record, {
        type: 'MODEL_MISMATCH',
        at: options.now,
        actor: 'RECORD',
        role: 'MEMBER',
        fields: {
          'Actor affected': options.actor,
          Harness: agent.id,
          Pinned: seat.model ?? '',
          Ran: reported.join(', '),
          ...(fromSessionFile ? { Source: 'the Codex session file (the model Codex requested)' } : {}),
          Consequence: 'the turn counts as failed; acts recorded during it stand, flagged by this entry',
        },
      });
    }

    // A breach suspends the session: logged immediately, escalated to the
    // Owner, paused pending a ruling (POLITIK-ARCHITECTURE.md § Hard
    // Containment Rule). The escalation flow already does exactly that, so
    // the breach reuses it rather than inventing a parallel path.
    if (!containment.contained) {
      record = appendEntry(
        record,
        breachEntry(containment, options.now, options.actor, role),
      );
    }

    await writeFile(join(options.dir, 'LOG.md'), record, 'utf8');

    // The Clerk appends after every act. A turn that produced no ledger row
    // would be work the session cannot account for.
    if (charter.ledger.enabled) {
      const ledgerPath = join(options.dir, charter.ledger.path);
      const ledger = (await readIf(ledgerPath)) ?? '';
      await writeFile(
        ledgerPath,
        appendLedgerRow(ledger, {
          at: options.now,
          actor: options.actor,
          role: role,
          item: touched.length > 0 ? touched.join(' ') : entry.type,
          elapsed_ms: result.elapsed_ms,
          usage,
        }),
        'utf8',
      );
    }

    // The slot is consumed by the record commit, not by winning the lock.
    claimSlot(envelope);

    // Quorum is carried forward untouched. A turn is not a vote, and
    // `present` counts actors eligible to vote — it was previously being
    // overwritten with the leftover broadcast slot count, which is a different
    // quantity entirely and made the figure meaningless.
    // The session suspends on a containment breach or an agent-filed
    // escalation — both pause pending an owner ruling, and both carry the same
    // ESCALATION cause. A breach names no escalation file; an agent's
    // escalation does, so its path is recorded as the escalation reference.
    const suspend = !containment.contained || agentEscalated;
    // Built on the post-turn state, so a suspension or quorum change an act
    // made during the turn survives; the turn only adds its own suspension.
    const nextState = createState({
      session_guid: stateBase.session_guid,
      protocol: stateBase.protocol,
      state: suspend ? 'SUSPENDED' : stateBase.state,
      ...(suspend
        ? {
            suspension: {
              cause: 'ESCALATION' as const,
              since: options.now,
              record_ref: 'LOG.md',
              escalation_ref: agentEscalated ? (escalationFiles[0] ?? null) : null,
            },
          }
        : stateBase.suspension !== null
          ? { suspension: stateBase.suspension }
          : {}),
      quorum: stateBase.quorum,
      log_head: stateBase.log_head,
      updated_at: options.now,
    });
    await writeFile(join(options.dir, 'STATE.json'), serializeState(nextState), 'utf8');

    if (!containment.contained) {
      return {
        ok: false,
        reason: `containment breach — ${containment.breaches.map((b) => b.evidence).join(', ')}; the session is suspended pending an owner ruling`,
        entry,
      };
    }

    if (modelCheck === 'mismatch') {
      return {
        ok: false,
        reason: `model mismatch — ${options.actor} was hired with ${seat.model ?? ''}, but ${reported.join(', ')} ran. Pin the full model id the agent reports, not an alias (matching is exact).`,
        entry,
      };
    }

    return result.ok
      ? { ok: true, result, entry, files_touched: touched, ...(agentEscalated ? { suspended: true } : {}) }
      : { ok: false, reason: `agent failed: exit ${String(result.exit_code)}`, entry };
  } finally {
    // Always release, including on a throw — a lock held by a dead turn would
    // strand the constituency until the stale window expires.
    await bowOut(envelope, options.actor, role, election);
  }
};
