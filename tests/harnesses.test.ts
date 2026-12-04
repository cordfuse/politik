import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  HARNESSES,
  buildInvocation,
  canRunHeadless,
  composePrompt,
  findHarness,
} from '../src/harnesses.ts';
import { parseEnvelope, type Envelope } from '../src/envelope.ts';

const ENVELOPE: Envelope = (() => {
  const result = parseEnvelope(
    '# [session-1]\n## target-actor: OPERATOR\n## slots-remaining: 2\n## protocol: majority-vote\n## prompt: |\n  Review motion-003 and file your assessment.\n',
  );
  assert.ok(result.ok);
  return result.envelope;
})();

describe('registry', () => {
  it('carries every agent named in RUNTIME.md § Politik Compatible', () => {
    for (const id of [
      'claude-code',
      'gemini-cli',
      'opencode',
      'qwen-code',
      'codex-cli',
      'antigravity',
      'aider',
      'goose',
      'copilot',
    ]) {
      assert.ok(findHarness(id), `${id} missing from registry`);
    }
  });

  it('excludes IDE-primary tools — they expose no headless prompt', () => {
    // GitHub Copilot's agentic CLI (`copilot -p`) now has a headless prompt, so
    // it is a registry agent — no longer on this list. Cursor/Windsurf/Continue/
    // Roo remain IDE-only.
    for (const id of ['cursor', 'windsurf', 'continue', 'roo']) {
      assert.equal(findHarness(id), null, `${id} must not be a constituency`);
    }
  });

  it('returns null for an unknown agent', () => {
    assert.equal(findHarness('not-an-agent'), null);
  });

  it('gives every agent a distinct id and a command', () => {
    const ids = new Set(HARNESSES.map((a) => a.id));
    assert.equal(ids.size, HARNESSES.length, 'duplicate agent id');
    for (const agent of HARNESSES) {
      assert.ok(agent.command.length > 0, `${agent.id} has no command`);
    }
  });

  it('reports every agent as headless-capable via a non-interactive credential', () => {
    for (const agent of HARNESSES) {
      assert.ok(canRunHeadless(agent), `${agent.id} cannot run headless`);
    }
  });
});

describe('invocation shapes', () => {
  const expected: Record<string, string[]> = {
    'claude-code': ['-p', 'PROMPT'],

    'qwen-code': ['-p', 'PROMPT'],
    'opencode': ['run', 'PROMPT'],
    'goose': ['run', 'PROMPT'],
    'codex-cli': ['exec', 'PROMPT'],
    'gemini-cli': ['--skip-trust', '-p', 'PROMPT'],
    'aider': ['--message', 'PROMPT'],
  };

  for (const [id, args] of Object.entries(expected)) {
    it(`builds ${id} correctly`, () => {
      const agent = findHarness(id);
      assert.ok(agent);
      const invocation = buildInvocation(agent, 'PROMPT');
      assert.equal(invocation.command, agent.command);
      assert.deepEqual([...invocation.args], args);
    });
  }

  it('never returns a shell string — args stay separate', () => {
    const agent = findHarness('claude-code');
    assert.ok(agent);
    const nasty = 'review this; rm -rf / #';
    const invocation = buildInvocation(agent, nasty);
    assert.ok(invocation.args.includes(nasty), 'prompt must survive intact as one arg');
    assert.ok(!invocation.command.includes(';'), 'command must not carry shell syntax');
  });

  it('places extra args before the prompt for flag-style agents', () => {
    const agent = findHarness('claude-code');
    assert.ok(agent);
    const invocation = buildInvocation(agent, 'P', ['--model', 'x']);
    assert.deepEqual([...invocation.args], ['--model', 'x', '-p', 'P']);
  });

  it('places extra args after the subcommand for subcommand-style agents', () => {
    const agent = findHarness('opencode');
    assert.ok(agent);
    const invocation = buildInvocation(agent, 'P', ['--model', 'x']);
    assert.deepEqual([...invocation.args], ['run', '--model', 'x', 'P']);
  });
});

describe('prompt injection format', () => {
  const prompt = composePrompt({
    envelope: ENVELOPE,
    actor: 'op-1',
    role: 'OPERATOR',
    verbs: ['READ', 'WRITE', 'VOTE'],
    protocol: 'majority-vote',
    charter: 'Destructive migrations require a vote.',
    log_excerpt: '## 2026-04-08T14:00:00Z — SESSION_OPENED\n\n**Actor:** owner (AUTHORITY)',
  });

  it('tells the agent its own handle, so it can act as itself', () => {
    assert.match(prompt, /Your handle is `op-1`/);
    assert.match(prompt, /--actor op-1 --role OPERATOR/);
  });

  it('names the role, protocol and session', () => {
    assert.match(prompt, /You are an \*\*OPERATOR\*\*/);
    assert.match(prompt, /\*\*majority-vote\*\* protocol/);
    assert.match(prompt, /session-1/);
  });

  it('states the granted verbs', () => {
    assert.match(prompt, /Verbs granted to your role: READ, WRITE, VOTE/);
  });

  it('routes an ungranted action to an escalation rather than to refusal', () => {
    assert.match(prompt, /escalate/);
  });

  it('carries the Charter', () => {
    assert.match(prompt, /Destructive migrations require a vote/);
  });

  it('supplies the record as context, since the agent is stateless', () => {
    assert.match(prompt, /The record is the session/);
    assert.match(prompt, /SESSION_OPENED/);
  });

  it('carries the envelope business', () => {
    assert.match(prompt, /Review motion-003/);
  });

  it('states the containment rule', () => {
    assert.match(prompt, /Do not traverse above the working directory/);
  });

  it('forbids writing the record at all, not merely editing it', () => {
    // A live agent read "do not edit the record, it is append-only" as
    // permission to append, and committed its own entry. The rule must leave
    // no such reading available.
    assert.match(prompt, /Do not write to LOG\.md, STATE\.json or LEDGER\.md at all/);
    assert.match(prompt, /not even\s+to append/);
    assert.match(prompt, /RECORD agent owns them exclusively/);
  });

  it('says that acting through the politik CLI is how an agent acts', () => {
    // A live agent read "do not write to LOG.md" as forbidding `politik actor
    // veto`, because the command writes the log, and declined a veto it held.
    assert.match(prompt, /Act through the `politik` CLI/);
    assert.match(prompt, /it is not writing the record yourself/);
  });

  it('omits the record section when there is no record yet', () => {
    const fresh = composePrompt({
      envelope: ENVELOPE,
      actor: 'op-1',
      role: 'MEMBER',
      verbs: ['READ'],
      protocol: 'majority-vote',
    });
    assert.ok(!fresh.includes('## Record so far'));
  });

  it('is identical across agents — per-agent tuning would void comparisons', () => {
    const context = {
      envelope: ENVELOPE,
      actor: 'op-1',
      role: 'OPERATOR',
      verbs: ['READ'],
      protocol: 'majority-vote',
    } as const;
    assert.equal(composePrompt(context), composePrompt(context));
  });

  it('handles a role with no verbs', () => {
    const observer = composePrompt({
      envelope: ENVELOPE,
      actor: 'op-1',
      role: 'OBSERVER',
      verbs: [],
      protocol: 'majority-vote',
    });
    assert.match(observer, /Verbs granted to your role: none/);
  });
});

describe('per-turn sandbox grants', () => {
  const ctx = { git_dir: '/work/session/.git', read_paths: ['/opt/politik'] };

  it('grants agy only the session .git (write) and the CLI install (read), for this run only', () => {
    const agy = findHarness('antigravity');
    assert.ok(agy?.session_args, 'antigravity must declare session_args');
    const args = agy.session_args(ctx);
    assert.equal(args[0], '--settings');
    const settings = JSON.parse(args[1] ?? '{}') as { permissions: { allow: string[] } };
    assert.deepEqual(settings.permissions.allow, [
      'write_file(/work/session/.git)',
      'read_file(/opt/politik)',
    ]);
    assert.equal(Object.keys(settings).length, 1, 'no setting beyond the grant');
  });

  it('grants codex workspace-write and the session .git, for this run only', () => {
    const codex = findHarness('codex-cli');
    assert.ok(codex?.session_args, 'codex-cli must declare session_args');
    assert.deepEqual([...codex.session_args(ctx)], ['--sandbox', 'workspace-write', '--add-dir', ctx.git_dir]);
  });

  it('leaves every other agent untouched', () => {
    for (const id of ['claude-code', 'gemini-cli', 'opencode', 'copilot']) {
      assert.equal(findHarness(id)?.session_args, undefined, `${id} should not get session args`);
    }
  });
});
