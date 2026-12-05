/**
 * Agent compatibility layer.
 *
 * Politik spawns stateless CLI agents: broadcast received, agent spawned,
 * prompt executed, result committed, agent disposed. This module owns the two
 * things that differ per agent — how you invoke it headlessly, and how you hand
 * it a prompt — and nothing else.
 *
 * The registry is a data table transcribed from RUNTIME.md § Politik Compatible
 * rather than a class per agent. Agents differ only in their argv shape and
 * auth story; encoding that as data keeps the whole layer testable without a
 * single CLI installed, and makes adding an agent a one-line change.
 *
 * Attribution: Steve Krisjanovs, Cordfuse
 */

import type { Role, Verb } from './canon.ts';
import type { Envelope } from './envelope.ts';

/* -------------------------------------------------------------------------- */
/* Registry                                                                    */
/* -------------------------------------------------------------------------- */

/** How an agent takes its prompt on the command line. */
export type PromptStyle =
  /** Prompt follows a flag, e.g. `claude -p "..."`. */
  | { readonly kind: 'flag'; readonly flag: string }
  /** Prompt follows a subcommand, e.g. `opencode run "..."`. */
  | { readonly kind: 'subcommand'; readonly subcommand: string }
  /** Prompt is the first bare argument, e.g. `codex "..."`. */
  | { readonly kind: 'positional' };

export type AuthMode = 'oauth' | 'api_key' | 'aws';

export interface HarnessSpec {
  /** Registry key. Stable; used in Charters and record attribution. */
  readonly id: string;
  readonly label: string;
  readonly command: string;
  readonly prompt: PromptStyle;
  /**
   * Args this agent requires to run non-interactively at all — not user
   * preferences. Always injected before the prompt.
   */
  readonly headless_args?: readonly string[];
  /** Auth available when running on a developer machine. */
  readonly auth_local: AuthMode;
  /** Auth available when running headless (CI, VPS, container). */
  readonly auth_headless: AuthMode;
  /** Supports structured JSON over stdio. */
  readonly stdio_json: boolean;
  /**
   * Args that make the agent emit structured output carrying usage data.
   * Without these the LEDGER can record elapsed time but not tokens or cost.
   */
  readonly json_args?: readonly string[];
  /**
   * Args computed per turn from the session being governed. For a harness
   * that sandboxes its own shell, this is where a turn is granted exactly what
   * governing the session needs — no more, and never saved to the user's
   * settings.
   */
  readonly session_args?: (ctx: SessionContext) => readonly string[];
  /**
   * The flag that selects this harness's model for one run, e.g. `--model`.
   * Absent when unverified: an actor hired with a model on such a harness is
   * refused rather than pinned in name only (ADR-0014).
   */
  readonly model_flag?: string;
  readonly notes: string;
}

/** What a turn's harness must be able to reach to act on the record. */
export interface SessionContext {
  /** Absolute git directory of the session: acts commit here. */
  readonly git_dir: string;
  /** Absolute paths the `politik` CLI runs from: read-only is enough. */
  readonly read_paths: readonly string[];
}

/**
 * Agents Politik can spawn as constituencies.
 *
 * Transcribed from RUNTIME.md § Politik Compatible. IDE-primary tools (Cursor,
 * Windsurf, Roo, Continue) are deliberately absent: they expose no headless
 * prompt, so they cannot be a constituency. A developer using one is an OPERATOR
 * in the session, not an agent of it. GitHub Copilot's agentic CLI (`copilot -p`)
 * DOES expose a headless prompt, so it is now included (auth is a persisted
 * OAuth login, same as the other subscription CLIs).
 */
export const HARNESSES: readonly HarnessSpec[] = Object.freeze([
  {
    id: 'claude-code',
    label: 'Claude Code',
    command: 'claude',
    model_flag: '--model',
    prompt: { kind: 'flag', flag: '-p' },
    auth_local: 'oauth',
    auth_headless: 'oauth',
    stdio_json: true,
    json_args: ['--output-format', 'json'],
    notes: 'Primary target. --output-format json reports exact tokens and cost.',
  },
  {
    id: 'gemini-cli',
    label: 'Gemini CLI',
    command: 'gemini',
    model_flag: '-m',
    prompt: { kind: 'flag', flag: '-p' },
    headless_args: ['--skip-trust'],
    json_args: ['-o', 'json'],
    auth_local: 'oauth',
    auth_headless: 'oauth',
    stdio_json: true,
    notes: '1M context. Refuses an untrusted directory without --skip-trust. Reports tokens, not cost.',
  },
  {
    id: 'opencode',
    label: 'OpenCode',
    command: 'opencode',
    model_flag: '-m',
    prompt: { kind: 'subcommand', subcommand: 'run' },
    json_args: ['--format', 'json'],
    auth_local: 'oauth',
    auth_headless: 'oauth',
    stdio_json: true,
    notes: '75+ providers, Ollama. Reports tokens and cost.',
  },
  {
    id: 'qwen-code',
    label: 'Qwen Code',
    command: 'qwen',
    model_flag: '-m',
    prompt: { kind: 'flag', flag: '-p' },
    json_args: ['-o', 'json'],
    auth_local: 'oauth',
    auth_headless: 'oauth',
    stdio_json: true,
    notes: 'stream-json, Apache 2.0.',
  },
  {
    id: 'codex-cli',
    label: 'Codex CLI',
    command: 'codex',
    model_flag: '-m',
    prompt: { kind: 'subcommand', subcommand: 'exec' },
    json_args: ['--json'],
    auth_local: 'oauth',
    auth_headless: 'oauth',
    stdio_json: true,
    // `codex exec` defaults to a read-only sandbox, so a seated agent could read
    // the session but not act through the CLI (found dogfooding: no vote could be
    // cast). Per turn only: workspace-write, plus the session's git directory,
    // which an enclosing repo may hold outside the workspace. Nothing is saved.
    session_args: (ctx) => ['--sandbox', 'workspace-write', '--add-dir', ctx.git_dir],
    notes:
      'OpenAI, Rust-based. Bare `codex` is an interactive TUI; `exec` is headless. ' +
      'Requires cwd to be a git repo — always true of a session repo.',
  },
  {
    id: 'antigravity',
    label: 'Antigravity',
    command: 'agy',
    model_flag: '--model',
    prompt: { kind: 'flag', flag: '-p' },
    json_args: ['--output-format', 'json'],
    auth_local: 'oauth',
    auth_headless: 'oauth',
    stdio_json: true,
    // agy's default mode sandboxes the commands it runs: paths outside the
    // workspace are invisible and .git is read-only. An agent that votes
    // through `politik` from inside its turn then cannot load the CLI or
    // commit the act (UAT, PR #38). `--settings` applies to this run
    // only and is never saved; the grant is the session's own .git (write)
    // and the CLI's install (read). The sandbox otherwise stays on.
    session_args: (ctx) => [
      '--settings',
      JSON.stringify({
        permissions: {
          allow: [
            `write_file(${ctx.git_dir})`,
            ...ctx.read_paths.map((p) => `read_file(${p})`),
          ],
        },
      }),
    ],
    notes:
      'Google. -p/--print for headless. Sandboxed shell: granted the session .git per turn. ' +
      'Reports tokens, not the model; resolves model aliases silently, so a pin is unverified.',
  },
  {
    id: 'aider',
    label: 'Aider',
    command: 'aider',
    prompt: { kind: 'flag', flag: '--message' },
    auth_local: 'api_key',
    auth_headless: 'api_key',
    stdio_json: false,
    notes: 'Strong git integration.',
  },
  {
    id: 'goose',
    label: 'Goose',
    command: 'goose',
    prompt: { kind: 'subcommand', subcommand: 'run' },
    auth_local: 'api_key',
    auth_headless: 'api_key',
    stdio_json: false,
    notes: 'MCP-native, Block.',
  },
  {
    id: 'copilot',
    label: 'GitHub Copilot CLI',
    command: 'copilot',
    model_flag: '--model',
    prompt: { kind: 'flag', flag: '-p' },
    headless_args: ['--allow-all-tools'],
    json_args: ['--output-format', 'json'],
    auth_local: 'oauth',
    auth_headless: 'oauth',
    stdio_json: true,
    notes:
      'GitHub, agentic CLI (v1+). `-p --allow-all-tools` is headless. Auth is the ' +
      'persisted GitHub Copilot login; running headless needs an active Copilot ' +
      'subscription with the CLI policy enabled. JSONL reports tokens and the model; ' +
      'it bills in premium requests, so no dollar cost.',
  },
]);

export const findHarness = (id: string): HarnessSpec | null =>
  HARNESSES.find((a) => a.id === id) ?? null;

/* -------------------------------------------------------------------------- */
/* Invocation                                                                  */
/* -------------------------------------------------------------------------- */

export interface Invocation {
  readonly command: string;
  readonly args: readonly string[];
}

/**
 * Build the headless invocation for an agent.
 *
 * Returns command and args separately, never a shell string. The prompt carries
 * a Charter, a record excerpt and arbitrary session text; interpolating that
 * into a shell would be an injection vector on every spawn. Callers must pass
 * this to a non-shell spawn.
 */
export const buildInvocation = (
  agent: HarnessSpec,
  prompt: string,
  extraArgs: readonly string[] = [],
): Invocation => {
  // Required headless args come first: without them the agent will not run
  // non-interactively at all, so a caller must not be able to displace them.
  const args = [...(agent.headless_args ?? []), ...extraArgs];

  switch (agent.prompt.kind) {
    case 'flag':
      return { command: agent.command, args: [...args, agent.prompt.flag, prompt] };
    case 'subcommand':
      return {
        command: agent.command,
        args: [agent.prompt.subcommand, ...args, prompt],
      };
    case 'positional':
      return { command: agent.command, args: [...args, prompt] };
  }
};

/** Whether an agent can run in the given environment without interactive auth. */
// Headless-capable = the agent has a non-interactive credential path. What a
// headless run cannot do is the one-time interactive *login*; ongoing invocation
// is fine once a credential persists. A stored OAuth token counts — `claude -p`,
// `codex exec`, `opencode run`, `agy -p` all ran unattended on their subscription
// logins with no API key (proven live), refreshing the token non-interactively —
// as do an API key and AWS auth. All three modes qualify; only an interactive-
// only tool with no persistence can't, and those are excluded from the registry.
export const canRunHeadless = (agent: HarnessSpec): boolean =>
  agent.auth_headless === 'oauth' ||
  agent.auth_headless === 'api_key' ||
  agent.auth_headless === 'aws';

/* -------------------------------------------------------------------------- */
/* Prompt injection                                                            */
/* -------------------------------------------------------------------------- */

export interface PromptContext {
  readonly envelope: Envelope;
  /** The handle this agent acts as (`--actor`), as recorded in the log. */
  readonly actor: string;
  /** The role this agent is seated in. */
  readonly role: Role;
  /** Verbs the Charter grants this role. */
  readonly verbs: readonly Verb[];
  /** Protocol vocabulary name, e.g. majority-vote. */
  readonly protocol: string;
  /** Recent record, so a fresh agent has session context. */
  readonly log_excerpt?: string;
  /** Prose of the Charter. */
  readonly charter?: string;
  /**
   * Whether the protocol permits escalation (ADR-0006). Defaults to true. When
   * false — a Darwinist chamber — the agent is told there is no escalation:
   * it decides within its mandate or exits, since an appeal has no resolver.
   */
  readonly escalation_enabled?: boolean;
}

/**
 * Compose the prompt handed to a spawned agent.
 *
 * This is the Politik→agent contract, and it is deliberately uniform across
 * agents: the same text goes to Claude Code and to Goose. Per-agent prompt
 * tuning would make cross-protocol comparisons meaningless, and comparing
 * behaviour under identical conditions is the entire point of the research
 * layer (RESEARCH.md).
 *
 * Structure: who you are, what you may do, what has happened, what to do now.
 */
export const composePrompt = (context: PromptContext): string => {
  const sections: string[] = [
    '# POLITIK SESSION',
    '',
    `You are ${/^[AEIOU]/.test(context.role) ? 'an' : 'a'} **${context.role}** in a governed multi-agent session running the`,
    `**${context.protocol}** protocol. Session: \`${context.envelope.session_guid}\`.`,
    `Your handle is \`${context.actor}\`. Every \`politik\` command you run acts as you: pass \`--actor ${context.actor} --role ${context.role}\`.`,
    '',
    '## Your mandate',
    '',
    `Verbs granted to your role: ${context.verbs.length > 0 ? context.verbs.join(', ') : 'none'}.`,
    'You may not take an action your verbs do not grant.',
    context.escalation_enabled === false
      ? 'This protocol has no escalation: there is no escalation and no appeal. ' +
        'Decide within your mandate, or exit. A decision here is final.'
      : 'If you believe the correct action requires a verb you do not hold, raise an ' +
        'escalation instead of proceeding.',
    '',
    '## Charter',
    '',
    context.charter?.trim() || '_None supplied. Follow CANON defaults._',
    '',
  ];

  if (context.log_excerpt !== undefined && context.log_excerpt.trim() !== '') {
    sections.push(
      '## Record so far',
      '',
      'The record is the session. You are stateless; this is your context.',
      '',
      context.log_excerpt.trim(),
      '',
    );
  }

  sections.push(
    '## Business before you',
    '',
    context.envelope.prompt.trim(),
    '',
    '## Rules of the session',
    '',
    '- Commit your result. Uncommitted work does not exist.',
    '- Do not traverse above the working directory. Doing so is a Charter',
    '  violation, logged to the record and escalated to the owner.',
    '- **Act through the `politik` CLI.** Voting, vetoing, escalating and every',
    '  other governance act is a `politik` command; the command records the act',
    '  for you. Running it is how you act — it is not writing the record yourself.',
    '- **Do not write to LOG.md, STATE.json or LEDGER.md at all** — not even',
    '  to append, and not by any means other than a `politik` command.',
    '  The RECORD agent owns them exclusively, and editing them directly is a',
    '  Charter violation. Your work is recorded for you; state your result in',
    '  your reply and it will be entered in the record.',
    '- When your task is complete, stop. You are disposed after this turn.',
    '',
  );

  return sections.join('\n');
};
