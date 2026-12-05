/**
 * Committing the record.
 *
 * The record is the session, and this framework's own Charter tell
 * every actor "commit your result; uncommitted work does not exist". That rule
 * binds the engine too: a governance act written to a file but never committed
 * has, by the framework's own definition, not happened.
 *
 * On a GitHub-backed session `ScmProvider.commit()` lands these writes. Local
 * sessions had no equivalent, so the vote and Enactment cycle sat dirty in the
 * working tree — a record that did not exist. This module closes that gap.
 *
 * Attribution: Steve Krisjanovs, Cordfuse
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export interface CommitResult {
  readonly committed: boolean;
  /** Populated when a commit was made. */
  readonly sha: string | null;
  readonly reason: string;
}

const git = (
  dir: string,
  args: readonly string[],
  spawnFn: typeof spawn,
): Promise<{ code: number; out: string }> =>
  new Promise((resolve) => {
    const child = spawnFn('git', [...args], {
      cwd: dir,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout?.on('data', (c: Buffer) => {
      output += c.toString();
    });
    child.on('close', (code) => resolve({ code: code ?? 1, out: output.trim() }));
    child.on('error', () => resolve({ code: 1, out: '' }));
  });

/**
 * Commit the session record.
 *
 * Deliberately narrow: only the files named are staged. A governance command
 * must never sweep up whatever else happens to be dirty in the working tree —
 * an actor's half-finished work is not part of the record of a vote, and
 * committing it under the owner's name would misattribute it.
 *
 * Silent no-ops rather than failures when the directory is not a git
 * repository: a session can legitimately be exercised outside git (tests,
 * dry runs), and the caller decides whether that matters.
 */
/** The git identity of a Politik actor: `op-1 <op-1@politik.local>`. */
export const actorIdentity = (actor: string): string => `${actor} <${actor}@politik.local>`;

export const commitRecord = async (
  dir: string,
  message: string,
  paths: readonly string[] = ['LOG.md', 'STATE.json'],
  spawnFn: typeof spawn = spawn,
  opts: { readonly sign?: boolean; readonly author?: string | null } = {},
): Promise<CommitResult> => {
  const isRepo = await git(dir, ['rev-parse', '--is-inside-work-tree'], spawnFn);
  if (isRepo.code !== 0) {
    return { committed: false, sha: null, reason: 'not a git repository' };
  }

  // `git add` fails outright if any pathspec matches nothing, which would mean
  // a session that has not yet written STATE.json commits nothing at all.
  // Filter to what exists so one absent file cannot suppress the whole record.
  const present: string[] = [];
  for (const path of paths) {
    if (existsSync(join(dir, path))) present.push(path);
  }
  if (present.length === 0) {
    return { committed: false, sha: null, reason: 'no record files present' };
  }

  const add = await git(dir, ['add', '--', ...present], spawnFn);
  if (add.code !== 0) {
    // Not "nothing to stage": an empty change is caught below. A failing
    // `git add` means git could not write the index (a read-only .git in a
    // sandboxed harness, a held index.lock) and the act is not on the record.
    return { committed: false, sha: null, reason: 'git add failed' };
  }

  const staged = await git(dir, ['diff', '--cached', '--name-only'], spawnFn);
  if (staged.out === '') {
    return { committed: false, sha: null, reason: 'no changes to record' };
  }

  // The author is the actor who acted; the committer stays the clone's own
  // identity (the owner). Git authorship is a claim, not proof — it makes the
  // history read true, while LOG.md remains the record.
  const author = opts.author ? [`--author=${actorIdentity(opts.author)}`] : [];
  const commit = await git(dir, ['commit', ...(opts.sign === true ? ['-S'] : []), ...author, '-m', message], spawnFn);
  if (commit.code !== 0) {
    // A required signature that cannot be made must not degrade to an unsigned
    // record (ADR-0011 §5): unstage, so nothing half-done is left behind.
    if (opts.sign === true) await git(dir, ['reset', '--quiet', '--', ...present], spawnFn);
    return { committed: false, sha: null, reason: opts.sign === true ? 'signing failed' : 'commit failed' };
  }

  const sha = await git(dir, ['rev-parse', 'HEAD'], spawnFn);
  return { committed: true, sha: sha.out || null, reason: 'recorded' };
};

/**
 * Make a session's directory record-bearing. session opening "creates the session
 * repo"; without a repo, `commitRecord` silently no-ops and no act is recorded.
 *
 * Two shapes, auto-detected (ADR-0008 — a session is a git-tracked *directory*,
 * standalone repo or subtree of one):
 *  - **Standalone**: the directory is not yet in a repo → `git init` it and land
 *    the session opening, attributed to the owner.
 *  - **Monorepo**: the directory already sits inside a repo (a parent tree, or a
 *    clone) → commit the session opening *to that repo* rather than nesting a new one.
 *    Per-commit identity, so the enclosing repo's own config is untouched;
 *    no-ops if there is nothing to commit (e.g. a re-run on a clone).
 *
 * Best-effort: a host without git degrades to a plain directory.
 */
export const initSessionRepo = async (
  dir: string,
  owner: string,
  guid: string,
  spawnFn: typeof spawn = spawn,
  opts: { readonly standalone?: boolean } = {},
): Promise<CommitResult> => {
  const isRepo = await git(dir, ['rev-parse', '--is-inside-work-tree'], spawnFn);
  // Default is auto-detect (monorepo when already inside a repo). `standalone`
  // is the explicit opt-out (ADR-0008 phase 3): give this session its own repo
  // even inside an enclosing tree — for per-session GitHub projection or a
  // per-node permission boundary, the two cases standalone mode exists for.
  if (isRepo.code === 0 && opts.standalone !== true) {
    // Monorepo: land the session opening in the enclosing repo. `add .` stages only
    // this session's subtree; the per-commit identity attributes it to the
    // Owner without rewriting the parent repo's config. Exclude `*.tmp` — an
    // atomic write interrupted mid-flight can orphan one, and it must never enter
    // the record.
    await git(dir, ['add', '.', ':(exclude)*.tmp', ':(exclude).politik/pending'], spawnFn);
    const commit = await git(
      dir,
      ['-c', `user.name=${owner}`, '-c', `user.email=${owner}@politik.local`,
        'commit', '-m', `open: session ${guid}`],
      spawnFn,
    );
    if (commit.code !== 0) {
      return { committed: false, sha: null, reason: 'existing repository — nothing to commit' };
    }
    const sha = await git(dir, ['rev-parse', 'HEAD'], spawnFn);
    return { committed: true, sha: sha.out || null, reason: 'session opening committed to the enclosing repo' };
  }
  // A forced standalone inside an enclosing repo nests a fresh repo here — a
  // deliberate isolation boundary, not the accidental nested `.git` the
  // auto-detect exists to avoid. Name it so the operator knows it was on purpose.
  const nested = isRepo.code === 0;
  if ((await git(dir, ['init', '-q'], spawnFn)).code !== 0) {
    return { committed: false, sha: null, reason: 'git unavailable — local directory only' };
  }
  await git(dir, ['config', 'user.name', owner], spawnFn);
  await git(dir, ['config', 'user.email', `${owner}@politik.local`], spawnFn);
  await git(dir, ['add', '-A', '.', ':(exclude)*.tmp', ':(exclude).politik/pending'], spawnFn);
  const commit = await git(dir, ['commit', '-m', `open: session ${guid}`], spawnFn);
  if (commit.code !== 0) return { committed: false, sha: null, reason: 'repo initialized, nothing to commit' };
  const sha = await git(dir, ['rev-parse', 'HEAD'], spawnFn);
  return {
    committed: true,
    sha: sha.out || null,
    reason: nested ? 'standalone repo initialized (isolated inside an enclosing tree)' : 'session repo initialized',
  };
};
