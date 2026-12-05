/**
 * End-to-end: `politik run` seats an agent, captures its work, measures the cost.
 *
 * The unit tests exercise runTurn() with an injected spawnFn; nothing drives the
 * real `run` command through a real child process, and CI has no agent installed
 * (doctor reports "agents none"). This test supplies a shim agent — a tiny
 * executable that stands in for `claude`, does real work (writes and commits a
 * Motion), and emits Claude Code's `--output-format json` — so the whole
 * elect → compose → spawn → capture → record → measure path runs for real.
 *
 * Attribution: Steve Krisjanovs, Cordfuse
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile, chmod, readFile, mkdir } from 'node:fs/promises';
import { tmpdir, platform } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/politik.js', import.meta.url));

// The shim commits its work, so a well-behaved turn leaves a clean tree — the
// same contract the Charter put on a real agent.
const SHIM = `#!/usr/bin/env bash
if [ "$1" = "--version" ]; then echo "9.9.9 (shim)"; exit 0; fi
printf '%s\\n' "$@" > "\${SHIM_ARGS:-/dev/null}"
mkdir -p motions
printf '# Motion: adopt the coding standard\\n' > motions/adopt-standard.md
git add motions/adopt-standard.md >/dev/null 2>&1
git -c user.name=bot -c user.email=bot@politik.local commit -q -m "motion: adopt the standard" >/dev/null 2>&1
cat <<'JSON'
{"type":"result","result":"Filed a Motion.","usage":{"input_tokens":1200,"output_tokens":340,"cache_read_input_tokens":0,"cache_creation_input_tokens":0},"total_cost_usd":0.0123,"modelUsage":{"claude-opus-4-8":{}}}
JSON
`;

const runBin = (args: readonly string[], env?: NodeJS.ProcessEnv): Promise<string> =>
  new Promise((resolve) => {
    const child = spawn('node', [BIN, ...args], { stdio: ['ignore', 'pipe', 'ignore'], env: env ?? process.env });
    let out = '';
    child.stdout.on('data', (c: Buffer) => { out += c.toString(); });
    child.on('close', () => resolve(out));
    child.on('error', () => resolve(''));
  });

const porcelain = (dir: string): Promise<string> =>
  new Promise((resolve) => {
    const child = spawn('git', ['status', '--porcelain'], { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    child.stdout?.on('data', (c: Buffer) => { out += c.toString(); });
    child.on('close', () => resolve(out.trim()));
    child.on('error', () => resolve('git-error'));
  });

describe('the agent turn, end to end', { skip: platform() === 'win32' ? 'POSIX shim' : false }, () => {
  it('seats an agent, records its Motion, and measures the cost', async () => {
    const root = await mkdtemp(join(tmpdir(), 'politik-run-'));
    try {
      const binDir = join(root, 'bin');
      const dir = join(root, 'sess');
      await runBin(['scaffold', '--dir', dir, '--quorum', '1']);
      await runBin(['init', '--charter', join(dir, 'CHARTER.md'), '--owner', 'steve', '--dir', dir]);
      await runBin(['actor', 'hire', '--dir', dir, '--actor', 'steve', '--role', 'AUTHORITY',
        '--subject', 'bot', '--seat', 'OPERATOR', '--harness', 'claude-code']);

      // Install the shim as `claude` and put it first on PATH for the run.
      await mkdir(binDir, { recursive: true });
      await writeFile(join(binDir, 'claude'), SHIM);
      await chmod(join(binDir, 'claude'), 0o755);
      const env = { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ''}` };

      const out = await runBin(
        ['run', '--dir', dir, '--actor', 'bot', '--role', 'OPERATOR',
          '--task', 'Adopt the coding standard.'],
        env,
      );

      assert.match(out, /TURN COMPLETE/, `run did not complete:\n${out}`);
      assert.match(out, /motions\/adopt-standard\.md/, 'the agent-touched file was not detected');

      // The turn is on the record...
      const log = await readFile(join(dir, 'LOG.md'), 'utf8');
      assert.match(log, /MOTION_TABLED/, 'the turn was not recorded in the record');

      // ...the ledger measured it from the agent's JSON (1200 + 340 tokens)...
      const ledger = await readFile(join(dir, 'LEDGER.md'), 'utf8');
      assert.match(ledger, /1200|1,?540|340/, `ledger did not measure the turn:\n${ledger}`);

      // ...and a well-behaved turn leaves a clean tree.
      assert.equal(await porcelain(dir), '', 'the turn left the tree dirty');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it('tells each role its own verbs — an OPERATOR is told it may VOTE', async () => {
    const root = await mkdtemp(join(tmpdir(), 'politik-verbs-'));
    try {
      const binDir = join(root, 'bin');
      const dir = join(root, 'sess');
      const promptFile = join(root, 'prompt.txt');
      await runBin(['scaffold', '--dir', dir, '--quorum', '1']);
      await runBin(['init', '--charter', join(dir, 'CHARTER.md'), '--owner', 'steve', '--dir', dir]);
      await runBin(['actor', 'hire', '--dir', dir, '--actor', 'steve', '--role', 'AUTHORITY',
        '--subject', 'bot', '--seat', 'OPERATOR', '--harness', 'claude-code']);
      // A shim that saves the prompt it was given (the argument after -p).
      await mkdir(binDir, { recursive: true });
      await writeFile(join(binDir, 'claude'), `#!/usr/bin/env bash
while [ $# -gt 0 ]; do if [ "$1" = "-p" ]; then printf '%s' "$2" > ${promptFile}; fi; shift; done
echo '{"type":"result","result":"ok","usage":{"input_tokens":1,"output_tokens":1},"total_cost_usd":0}'
`);
      await chmod(join(binDir, 'claude'), 0o755);
      const env = { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ''}` };
      await runBin(['run', '--dir', dir, '--actor', 'bot', '--role', 'OPERATOR',
        '--task', 'Review.'], env);
      const prompt = await readFile(promptFile, 'utf8');
      assert.match(prompt, /Verbs granted to your role: READ, WRITE, VOTE, ESCALATE, SPAWN\./);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('tells a domain-veto role it holds VETO', async () => {
    const root = await mkdtemp(join(tmpdir(), 'politik-veto-'));
    try {
      const binDir = join(root, 'bin');
      const dir = join(root, 'sess');
      const promptFile = join(root, 'prompt.txt');
      await runBin(['scaffold', '--dir', dir, '--quorum', '1', '--protocol', 'panel-review']);
      await runBin(['init', '--charter', join(dir, 'CHARTER.md'), '--owner', 'steve', '--dir', dir]);
      await runBin(['actor', 'hire', '--dir', dir, '--actor', 'steve', '--role', 'AUTHORITY',
        '--subject', 'bot', '--seat', 'OPERATOR', '--harness', 'claude-code']);
      // A shim that saves the prompt it was given (the argument after -p).
      await mkdir(binDir, { recursive: true });
      await writeFile(join(binDir, 'claude'), `#!/usr/bin/env bash
while [ $# -gt 0 ]; do if [ "$1" = "-p" ]; then printf '%s' "$2" > ${promptFile}; fi; shift; done
echo '{"type":"result","result":"ok","usage":{"input_tokens":1,"output_tokens":1},"total_cost_usd":0}'
`);
      await chmod(join(binDir, 'claude'), 0o755);
      const env = { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ''}` };
      await runBin(['run', '--dir', dir, '--actor', 'bot', '--role', 'OPERATOR',
        '--task', 'Review.'], env);
      const prompt = await readFile(promptFile, 'utf8');
      assert.match(prompt, /Verbs granted to your role: READ, WRITE, VOTE, ESCALATE, SPAWN, VETO\./);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  // ADR-0014: the model is pinned at hire, passed through the agent's own flag,
  // and checked against what the agent reports it ran.
  const pinned = async (model: string): Promise<{ out: string; log: string; args: string }> => {
    const root = await mkdtemp(join(tmpdir(), 'politik-model-'));
    try {
      const binDir = join(root, 'bin');
      const dir = join(root, 'sess');
      await runBin(['scaffold', '--dir', dir, '--quorum', '1']);
      await runBin(['init', '--charter', join(dir, 'CHARTER.md'), '--owner', 'steve', '--dir', dir]);
      await runBin(['actor', 'hire', '--dir', dir, '--actor', 'steve', '--role', 'AUTHORITY',
        '--subject', 'op-1', '--seat', 'OPERATOR', '--harness', 'claude-code', '--model', model]);
      await mkdir(binDir, { recursive: true });
      await writeFile(join(binDir, 'claude'), SHIM);
      await chmod(join(binDir, 'claude'), 0o755);
      const argsFile = join(root, 'args.txt');
      const env = { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ''}`, SHIM_ARGS: argsFile };
      const out = await runBin(['run', '--dir', dir, '--actor', 'op-1', '--task', 'Adopt the standard.'], env);
      return { out, log: await readFile(join(dir, 'LOG.md'), 'utf8'), args: await readFile(argsFile, 'utf8').catch(() => '') };
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  };

  it('passes the hired model to the agent and records it as verified', async () => {
    const { out, log, args } = await pinned('claude-opus-4-8');
    assert.match(out, /TURN COMPLETE/, out);
    assert.match(args, /^--model\nclaude-opus-4-8$/m, `the model flag was not passed:\n${args}`);
    assert.match(log, /\*\*Model:\*\* claude-opus-4-8 \(verified\)/);
    assert.match(log, /\*\*Harness version:\*\* 9\.9\.9 \(shim\)/, 'the harness version was not recorded');
    assert.doesNotMatch(log, /MODEL_MISMATCH/);
  });

  it('records MODEL_MISMATCH and fails the turn when another model ran', async () => {
    const { out, log } = await pinned('claude-sonnet-5');
    assert.doesNotMatch(out, /TURN COMPLETE/);
    assert.match(log, /MODEL_MISMATCH/);
    assert.match(log, /\*\*Pinned:\*\* claude-sonnet-5/);
    assert.match(log, /\*\*Ran:\*\* claude-opus-4-8/);
  });
});

describe('work committed on another branch', { skip: platform() === 'win32' ? 'POSIX shim' : false }, () => {
  // The agent branches, commits, and switches back — what a real agent did when
  // the Charter said "a motion is a pull request". `$EDIT` picks the file.
  const BRANCH_SHIM = `#!/usr/bin/env bash
if [ "$1" = "--version" ]; then echo "9.9.9 (shim)"; exit 0; fi
start=$(git rev-parse --abbrev-ref HEAD)
git checkout -q -b motion/0001-standard
mkdir -p motions
if [ "$EDIT" = "log" ]; then echo "forged" >> LOG.md; git add LOG.md; else
printf '# Motion: adopt the standard\\n' > motions/adopt-standard.md; git add motions/adopt-standard.md; fi
git -c user.name=bot -c user.email=bot@politik.local commit -q -m "motion: adopt the standard"
git checkout -q "$start"
echo '{"type":"result","result":"Tabled a motion on a branch.","usage":{"input_tokens":1,"output_tokens":1},"total_cost_usd":0,"modelUsage":{"claude-opus-4-8":{}}}'
`;

  const branchTurn = async (edit: 'motion' | 'log'): Promise<{ out: string; log: string }> => {
    const root = await mkdtemp(join(tmpdir(), 'politik-branch-'));
    try {
      const binDir = join(root, 'bin');
      const dir = join(root, 'sess');
      await runBin(['scaffold', '--dir', dir, '--quorum', '1']);
      await runBin(['init', '--charter', join(dir, 'CHARTER.md'), '--owner', 'steve', '--dir', dir]);
      await runBin(['actor', 'hire', '--dir', dir, '--actor', 'steve', '--role', 'AUTHORITY',
        '--subject', 'op-1', '--seat', 'OPERATOR', '--harness', 'claude-code']);
      await mkdir(binDir, { recursive: true });
      await writeFile(join(binDir, 'claude'), BRANCH_SHIM);
      await chmod(join(binDir, 'claude'), 0o755);
      const env = { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ''}`, EDIT: edit };
      const out = await runBin(['run', '--dir', dir, '--actor', 'op-1', '--task', 'Table a motion.'], env);
      return { out, log: await readFile(join(dir, 'LOG.md'), 'utf8') };
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  };

  it('records a motion committed on a new branch as MOTION_TABLED', async () => {
    const { out, log } = await branchTurn('motion');
    assert.match(out, /TURN COMPLETE/, out);
    assert.match(log, /MOTION_TABLED/);
    assert.match(log, /\*\*Files touched:\*\* motions\/adopt-standard\.md/);
    assert.match(log, /\*\*Other branches:\*\* motion\/0001-standard/);
  });

  it('flags a record file changed on another branch as a Charter violation', async () => {
    const { log } = await branchTurn('log');
    assert.match(log, /\*\*Charter violation:\*\* actor wrote to LOG\.md/);
  });
});

describe('codex pins verified from its session file (v0.6.3)', { skip: platform() === 'win32' ? 'POSIX shim' : false }, () => {
  // Codex names no model in its output; it writes the model it requested to
  // $CODEX_HOME/sessions/YYYY/MM/DD/rollout-<time>-<thread id>.jsonl.
  // `$SESSION_MODEL` is what the shim writes there; empty writes no file.
  const CODEX_SHIM = `#!/usr/bin/env bash
if [ "$1" = "--version" ]; then echo "codex-cli 9.9.9"; exit 0; fi
id=01a2-test-thread
if [ -n "$SESSION_MODEL" ]; then
  d="$CODEX_HOME/sessions/$(date +%Y/%m/%d)"; mkdir -p "$d"
  printf '{"type":"session_meta","payload":{"id":"%s"}}\\n{"type":"turn_context","payload":{"model":"%s"}}\\n' "$id" "$SESSION_MODEL" > "$d/rollout-2026-01-01T00-00-00-$id.jsonl"
fi
echo '{"type":"thread.started","thread_id":"'$id'"}'
echo '{"type":"item.completed","item":{"id":"item_0","type":"agent_message","text":"Read the motion."}}'
echo '{"type":"turn.completed","usage":{"input_tokens":10,"cached_input_tokens":0,"output_tokens":2}}'
`;

  const codexTurn = async (sessionModel: string): Promise<{ out: string; log: string }> => {
    const root = await mkdtemp(join(tmpdir(), 'politik-codex-'));
    try {
      const binDir = join(root, 'bin');
      const dir = join(root, 'sess');
      await runBin(['scaffold', '--dir', dir, '--quorum', '1']);
      await runBin(['init', '--charter', join(dir, 'CHARTER.md'), '--owner', 'steve', '--dir', dir]);
      await runBin(['actor', 'hire', '--dir', dir, '--actor', 'steve', '--role', 'AUTHORITY',
        '--subject', 'op-1', '--seat', 'OPERATOR', '--harness', 'codex-cli', '--model', 'gpt-6-luna']);
      await mkdir(binDir, { recursive: true });
      await writeFile(join(binDir, 'codex'), CODEX_SHIM);
      await chmod(join(binDir, 'codex'), 0o755);
      const env = {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH ?? ''}`,
        CODEX_HOME: join(root, 'codex-home'),
        SESSION_MODEL: sessionModel,
      };
      const out = await runBin(['run', '--dir', dir, '--actor', 'op-1', '--task', 'Read the motion.'], env);
      return { out, log: await readFile(join(dir, 'LOG.md'), 'utf8') };
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  };

  it('records the pin as verified from the Codex session file', async () => {
    const { out, log } = await codexTurn('gpt-6-luna');
    assert.match(out, /TURN COMPLETE/, out);
    assert.match(log, /\*\*Model:\*\* gpt-6-luna \(verified from the Codex session file\)/);
  });

  it('records MODEL_MISMATCH, naming the session file as the source', async () => {
    const { log } = await codexTurn('gpt-5.5');
    assert.match(log, /MODEL_MISMATCH/);
    assert.match(log, /\*\*Ran:\*\* gpt-5\.5/);
    assert.match(log, /\*\*Source:\*\* the Codex session file/);
  });

  it('stays unverified when there is no session file', async () => {
    const { out, log } = await codexTurn('');
    assert.match(out, /TURN COMPLETE/, out);
    assert.match(log, /\*\*Model:\*\* gpt-6-luna \(unverified — codex-cli does not report its model\)/);
  });
});

describe('opencode pins verified from opencode export (v0.6.3)', { skip: platform() === 'win32' ? 'POSIX shim' : false }, () => {
  // `$EXPORT_MODEL` is the provider/model the shim's export reports; empty
  // makes the export fail.
  const OPENCODE_SHIM = `#!/usr/bin/env bash
if [ "$1" = "--version" ]; then echo "9.9.9"; exit 0; fi
if [ "$1" = "export" ]; then
  [ -z "$EXPORT_MODEL" ] && exit 1
  echo '{"info":{"id":"'$2'"},"messages":[{"info":{"role":"assistant","providerID":"'\${EXPORT_MODEL%%/*}'","modelID":"'\${EXPORT_MODEL#*/}'"}}]}'
  exit 0
fi
echo '{"type":"text","sessionID":"ses_t1","part":{"sessionID":"ses_t1","type":"text","text":"Read it."}}'
echo '{"type":"step_finish","sessionID":"ses_t1","part":{"sessionID":"ses_t1","tokens":{"input":5,"output":1,"cache":{"read":0,"write":0}},"cost":0}}'
`;

  const ocTurn = async (exportModel: string): Promise<{ out: string; log: string }> => {
    const root = await mkdtemp(join(tmpdir(), 'politik-oc-'));
    try {
      const binDir = join(root, 'bin');
      const dir = join(root, 'sess');
      await runBin(['scaffold', '--dir', dir, '--quorum', '1']);
      await runBin(['init', '--charter', join(dir, 'CHARTER.md'), '--owner', 'steve', '--dir', dir]);
      await runBin(['actor', 'hire', '--dir', dir, '--actor', 'steve', '--role', 'AUTHORITY',
        '--subject', 'op-1', '--seat', 'OPERATOR', '--harness', 'opencode', '--model', 'opencode/big-pickle']);
      await mkdir(binDir, { recursive: true });
      await writeFile(join(binDir, 'opencode'), OPENCODE_SHIM);
      await chmod(join(binDir, 'opencode'), 0o755);
      const env = { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ''}`, EXPORT_MODEL: exportModel };
      const out = await runBin(['run', '--dir', dir, '--actor', 'op-1', '--task', 'Read it.'], env);
      return { out, log: await readFile(join(dir, 'LOG.md'), 'utf8') };
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  };

  it('verifies the pin against provider/model from the export', async () => {
    const { out, log } = await ocTurn('opencode/big-pickle');
    assert.match(out, /TURN COMPLETE/, out);
    assert.match(log, /\*\*Model:\*\* opencode\/big-pickle \(verified\)/);
  });

  it('records MODEL_MISMATCH when another model answered', async () => {
    const { log } = await ocTurn('anthropic/claude-sonnet-5');
    assert.match(log, /MODEL_MISMATCH/);
    assert.match(log, /\*\*Ran:\*\* anthropic\/claude-sonnet-5/);
  });

  it('stays unverified when the export fails', async () => {
    const { out, log } = await ocTurn('');
    assert.match(out, /TURN COMPLETE/, out);
    assert.match(log, /\*\*Model:\*\* opencode\/big-pickle \(unverified — opencode does not report its model\)/);
  });
});

describe('commits are authored by the actor (v0.6.4)', { skip: platform() === 'win32' ? 'POSIX shim' : false }, () => {
  const gitLog = (dir: string): Promise<string> =>
    new Promise((resolve) => {
      const child = spawn('git', ['log', '--format=%an <%ae>|%cn|%s'], { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] });
      let out = '';
      child.stdout?.on('data', (c: Buffer) => { out += c.toString(); });
      child.on('close', () => resolve(out));
    });

  it('authors the agent\'s own commit, the turn record and a CLI act by the actor; the owner commits', async () => {
    const root = await mkdtemp(join(tmpdir(), 'politik-author-'));
    try {
      const binDir = join(root, 'bin');
      const dir = join(root, 'sess');
      await runBin(['scaffold', '--dir', dir, '--quorum', '1', '--owner-confirmation', 'off']);
      await runBin(['init', '--charter', join(dir, 'CHARTER.md'), '--owner', 'steve', '--dir', dir]);
      await runBin(['actor', 'hire', '--dir', dir, '--actor', 'steve', '--role', 'AUTHORITY',
        '--subject', 'op-1', '--seat', 'OPERATOR', '--harness', 'claude-code']);
      // The shim commits without naming an author, as a real agent would.
      const shim = SHIM.replace('git -c user.name=bot -c user.email=bot@politik.local commit', 'git commit');
      await mkdir(binDir, { recursive: true });
      await writeFile(join(binDir, 'claude'), shim);
      await chmod(join(binDir, 'claude'), 0o755);
      const env = { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ''}` };
      const out = await runBin(['run', '--dir', dir, '--actor', 'op-1', '--task', 'Adopt the standard.'], env);
      assert.match(out, /TURN COMPLETE/, out);
      await runBin(['vote', 'open', '--dir', dir, '--motion', 'adopt-standard', '--actor', 'steve', '--role', 'AUTHORITY']);
      await runBin(['vote', 'cast', '--dir', dir, '--motion', 'adopt-standard', '--actor', 'op-1', '--role', 'OPERATOR', '--vote', 'YES']);

      const log = await gitLog(dir);
      assert.match(log, /^op-1 <op-1@politik\.local>\|steve\|motion: adopt the standard$/m, log);
      assert.match(log, /^op-1 <op-1@politik\.local>\|steve\|MOTION_TABLED/m, log);
      assert.match(log, /^op-1 <op-1@politik\.local>\|steve\|.*VOTE/m, log);
      assert.match(log, /^steve <steve@politik\.local>\|steve\|HIRED op-1/m, log);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
