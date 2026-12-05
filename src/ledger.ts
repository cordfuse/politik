/**
 * LEDGER — the secretarial cost record.
 *
 * The record says what was decided. The LEDGER says what it cost. Together
 * they are the claim that Politik replaces a ticket system: exact measured
 * elapsed time, tokens and dollars per governance act, as a side effect of
 * running the session rather than as something anyone maintains.
 *
 * That claim only holds if the numbers are real. This module therefore records
 * **measured** usage where an agent reports it and says `unmeasured` where it
 * does not — never an estimate dressed as a measurement. A ledger with invented
 * numbers is worse than no ledger, because it is trusted.
 *
 * Append-only, like the record: `LEDGER.md → Clerk appends after every motion,
 * never edited` (POLITIK-ARCHITECTURE.md § File Sovereignty Rules).
 *
 * Attribution: Steve Krisjanovs, Cordfuse
 */

import type { Role } from './canon.ts';

/* -------------------------------------------------------------------------- */
/* Usage                                                                       */
/* -------------------------------------------------------------------------- */

export interface Usage {
  readonly input_tokens: number;
  readonly output_tokens: number;
  readonly cache_read_tokens: number;
  readonly cache_creation_tokens: number;
  /** Exact cost as reported by the agent. Null when the agent does not report. */
  readonly cost_usd: number | null;
  /** Model that did the work, when reported. */
  readonly model: string | null;
  /**
   * Every model the agent reported for the turn, when it reports more than one.
   * Used to verify a pinned model (ADR-0014). Absent means just `model`.
   */
  readonly models?: readonly string[];
}

export const ZERO_USAGE: Usage = Object.freeze({
  input_tokens: 0,
  output_tokens: 0,
  cache_read_tokens: 0,
  cache_creation_tokens: 0,
  cost_usd: null,
  model: null,
});

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/**
 * Extract usage from an agent's structured output.
 *
 * Shapes are per-agent and deliberately narrow. An agent whose output does not
 * match returns null rather than a zero-filled Usage, so "no data" stays
 * distinguishable from "measured zero" — a distinction the whole point of this
 * module depends on.
 */
export const parseUsage = (agentId: string, stdout: string): Usage | null => {
  const trimmed = stdout.trim();
  if (trimmed === '') return null;

  // JSONL agents emit a stream of events; the usage arrives in one of them.
  if (agentId === 'opencode') return parseOpencode(trimmed);
  if (agentId === 'codex-cli') return parseCodex(trimmed);
  if (agentId === 'copilot') return parseCopilot(trimmed);

  if (!trimmed.startsWith('{')) return null;

  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null) return null;
  const doc = raw as Record<string, unknown>;

  // Gemini and Qwen share a CLI lineage and a stats shape: per-model token
  // counts, no cost. Recording tokens with `cost_usd: null` is the honest
  // result — the vendor does not report spend, and inventing a price from a
  // rate card would be an estimate dressed as a measurement.
  if (agentId === 'gemini-cli' || agentId === 'qwen-code') {
    const stats = (doc['stats'] ?? {}) as Record<string, unknown>;
    const models = (stats['models'] ?? {}) as Record<string, unknown>;
    const name = Object.keys(models)[0];
    if (name === undefined) return null;
    const t = ((models[name] as Record<string, unknown>)['tokens'] ?? {}) as Record<string, unknown>;
    return {
      input_tokens: num(t['input']),
      output_tokens: num(t['candidates']),
      cache_read_tokens: num(t['cached']),
      cache_creation_tokens: 0,
      cost_usd: null,
      model: name,
    };
  }

  if (agentId === 'claude-code') {
    const usage = (doc['usage'] ?? {}) as Record<string, unknown>;
    const models = Object.keys((doc['modelUsage'] ?? {}) as Record<string, unknown>);
    return {
      input_tokens: num(usage['input_tokens']),
      output_tokens: num(usage['output_tokens']),
      cache_read_tokens: num(usage['cache_read_input_tokens']),
      cache_creation_tokens: num(usage['cache_creation_input_tokens']),
      cost_usd: typeof doc['total_cost_usd'] === 'number' ? doc['total_cost_usd'] : null,
      model: models[0] ?? null,
      models,
    };
  }

  // Antigravity reports tokens and no model. Its debug log names the model only
  // by display label, after silently resolving aliases, so its pin stays
  // unverified rather than resting on a log line.
  if (agentId === 'antigravity') {
    const usage = doc['usage'];
    if (typeof usage !== 'object' || usage === null) return null;
    const u = usage as Record<string, unknown>;
    return {
      input_tokens: num(u['input_tokens']),
      output_tokens: num(u['output_tokens']),
      cache_read_tokens: num(u['cache_read_tokens']),
      cache_creation_tokens: 0,
      cost_usd: null,
      model: null,
    };
  }

  // Aider and Goose are deferred and open for a PR (see EXECUTION.md § Roadmap).
  // Falling through to null records `unmeasured` — safe, never a fabricated number.
  return null;
};

/**
 * OpenCode emits JSONL events; usage rides on the ones carrying `tokens`.
 * Later events win — the last report of a turn is its total.
 */
const parseOpencode = (stdout: string): Usage | null => {
  let tokens: Record<string, unknown> | null = null;
  let cost: number | null = null;
  let model: string | null = null;

  for (const line of stdout.split('\n')) {
    const t = line.trim();
    if (!t.startsWith('{')) continue;
    let doc: Record<string, unknown>;
    try {
      doc = JSON.parse(t) as Record<string, unknown>;
    } catch {
      continue;
    }
    for (const scope of [doc, (doc['part'] ?? {}) as Record<string, unknown>]) {
      if (typeof scope['tokens'] === 'object' && scope['tokens'] !== null) {
        tokens = scope['tokens'] as Record<string, unknown>;
      }
      if (typeof scope['cost'] === 'number') cost = scope['cost'];
      if (typeof scope['modelID'] === 'string') model = scope['modelID'];
    }
  }

  if (tokens === null) return null;
  const cache = (tokens['cache'] ?? {}) as Record<string, unknown>;
  return {
    input_tokens: num(tokens['input']),
    output_tokens: num(tokens['output']),
    cache_read_tokens: num(cache['read']),
    cache_creation_tokens: num(cache['write']),
    cost_usd: cost,
    model,
  };
};

/** Codex emits JSONL; `turn.completed` carries the usage. */
const parseCodex = (stdout: string): Usage | null => {
  for (const line of stdout.split('\n').reverse()) {
    const t = line.trim();
    if (!t.startsWith('{')) continue;
    let doc: Record<string, unknown>;
    try {
      doc = JSON.parse(t) as Record<string, unknown>;
    } catch {
      continue;
    }
    const usage = doc['usage'];
    if (typeof usage !== 'object' || usage === null) continue;
    const u = usage as Record<string, unknown>;
    return {
      input_tokens: num(u['input_tokens']),
      output_tokens: num(u['output_tokens']),
      cache_read_tokens: num(u['cached_input_tokens']),
      cache_creation_tokens: 0,
      cost_usd: null,
      model: null,
    };
  }
  return null;
};

/**
 * Copilot emits JSONL. Each `model.model_call_success` event carries
 * `copilotUsage.token_details`: token counts by type, each naming the model that
 * did the work. Counts are summed over the turn's calls. Copilot bills in its
 * own units (premium requests), not dollars, so cost is not reported.
 */
const parseCopilot = (stdout: string): Usage | null => {
  const totals = { input: 0, output: 0, cache_read: 0, cache_write: 0 };
  const models: string[] = [];
  let calls = 0;
  for (const line of stdout.split('\n')) {
    const t = line.trim();
    if (!t.startsWith('{')) continue;
    let doc: Record<string, unknown>;
    try {
      doc = JSON.parse(t) as Record<string, unknown>;
    } catch {
      continue;
    }
    const data = (doc['data'] ?? {}) as Record<string, unknown>;
    if (doc['type'] === 'assistant.message' && typeof data['model'] === 'string') models.push(data['model']);
    if (doc['type'] !== 'model.model_call_success') continue;
    calls += 1;
    const details = ((data['copilotUsage'] ?? {}) as Record<string, unknown>)['token_details'];
    if (!Array.isArray(details)) continue;
    for (const d of details as Record<string, unknown>[]) {
      const type = d['token_type'];
      if (type === 'input' || type === 'output' || type === 'cache_read' || type === 'cache_write') {
        totals[type] += num(d['token_count']);
      }
      if (typeof d['model'] === 'string') models.push(d['model']);
    }
  }
  if (calls === 0) return null;
  const unique = [...new Set(models)];
  return {
    input_tokens: totals.input,
    output_tokens: totals.output,
    cache_read_tokens: totals.cache_read,
    cache_creation_tokens: totals.cache_write,
    cost_usd: null,
    model: unique[0] ?? null,
    models: unique,
  };
};

/** The session id on OpenCode's JSONL events (`part.sessionID`), or null. */
export const opencodeSessionId = (stdout: string): string | null => {
  for (const line of stdout.split('\n')) {
    const t = line.trim();
    if (!t.startsWith('{')) continue;
    try {
      const doc = JSON.parse(t) as Record<string, unknown>;
      const part = (doc['part'] ?? {}) as Record<string, unknown>;
      const id = part['sessionID'] ?? doc['sessionID'];
      if (typeof id === 'string' && id !== '') return id;
    } catch {
      continue;
    }
  }
  return null;
};

/**
 * Models that answered in an OpenCode session, from `opencode export`: each
 * assistant message's `providerID/modelID` — the same form `-m` takes, so it
 * compares directly with the pin. Anything unexpected yields no models.
 */
export const parseOpencodeExportModels = (json: string): string[] => {
  let doc: unknown;
  try {
    doc = JSON.parse(json);
  } catch {
    return [];
  }
  const messages = (doc as Record<string, unknown> | null)?.['messages'];
  if (!Array.isArray(messages)) return [];
  const models: string[] = [];
  for (const m of messages as Record<string, unknown>[]) {
    const info = (m?.['info'] ?? {}) as Record<string, unknown>;
    if (info['role'] !== 'assistant') continue;
    if (typeof info['providerID'] === 'string' && typeof info['modelID'] === 'string') {
      models.push(`${info['providerID']}/${info['modelID']}`);
    }
  }
  return [...new Set(models)];
};

/** The session id Codex prints first (`thread.started`), or null. */
export const codexThreadId = (stdout: string): string | null => {
  for (const line of stdout.split('\n')) {
    const t = line.trim();
    if (!t.startsWith('{')) continue;
    try {
      const doc = JSON.parse(t) as Record<string, unknown>;
      if (doc['type'] === 'thread.started' && typeof doc['thread_id'] === 'string') return doc['thread_id'];
    } catch {
      continue;
    }
  }
  return null;
};

/**
 * Models named in a Codex session file: each `turn_context` line records the
 * model Codex sent the request with. This is Codex's private format, so
 * anything unexpected yields no models — the pin is then unverified, never
 * failed.
 */
export const parseCodexSessionModels = (text: string): string[] => {
  const models: string[] = [];
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t.startsWith('{')) continue;
    try {
      const doc = JSON.parse(t) as Record<string, unknown>;
      const payload = (doc['payload'] ?? {}) as Record<string, unknown>;
      if (doc['type'] === 'turn_context' && typeof payload['model'] === 'string') models.push(payload['model']);
    } catch {
      continue;
    }
  }
  return [...new Set(models)];
};

/** The agent's actual answer, pulled out of structured output. */
export const parseResultText = (agentId: string, stdout: string): string | null => {
  const trimmed = stdout.trim();
  if (trimmed === '') return null;

  // JSONL agents: the answer is assembled from text events rather than carried
  // in one field.
  if (agentId === 'opencode' || agentId === 'codex-cli') {
    const parts: string[] = [];
    for (const line of trimmed.split('\n')) {
      const t = line.trim();
      if (!t.startsWith('{')) continue;
      try {
        const doc = JSON.parse(t) as Record<string, unknown>;
        const part = (doc['part'] ?? {}) as Record<string, unknown>;
        if (doc['type'] === 'text' && typeof part['text'] === 'string') parts.push(part['text']);
        // A Codex item is a whole message, not a fragment: keep them apart.
        const item = (doc['item'] ?? {}) as Record<string, unknown>;
        if (typeof item['text'] === 'string') parts.push(`${parts.length > 0 ? '\n\n' : ''}${item['text']}`);
      } catch {
        continue;
      }
    }
    return parts.length > 0 ? parts.join('').trim() : null;
  }

  // Copilot: the answer is the last assistant message with text.
  if (agentId === 'copilot') {
    let answer: string | null = null;
    for (const line of trimmed.split('\n')) {
      const t = line.trim();
      if (!t.startsWith('{')) continue;
      try {
        const doc = JSON.parse(t) as Record<string, unknown>;
        const data = (doc['data'] ?? {}) as Record<string, unknown>;
        if (doc['type'] === 'assistant.message' && typeof data['content'] === 'string' && data['content'].trim() !== '') {
          answer = data['content'];
        }
      } catch {
        continue;
      }
    }
    return answer;
  }

  if (!trimmed.startsWith('{')) return null;
  try {
    const doc = JSON.parse(trimmed) as Record<string, unknown>;
    if (agentId === 'claude-code' && typeof doc['result'] === 'string') {
      return doc['result'];
    }
    // Gemini and Qwen carry the answer in `response`.
    if ((agentId === 'gemini-cli' || agentId === 'qwen-code' || agentId === 'antigravity') && typeof doc['response'] === 'string') {
      return doc['response'];
    }
  } catch {
    return null;
  }
  return null;
};

/* -------------------------------------------------------------------------- */
/* Entries                                                                     */
/* -------------------------------------------------------------------------- */

export interface LedgerEntry {
  readonly at: string;
  readonly actor: string;
  readonly role: Role;
  /** What the cost was incurred doing — a Motion id, or the act's record type. */
  readonly item: string;
  readonly elapsed_ms: number;
  readonly usage: Usage | null;
}

const cell = (v: string | number): string => String(v).replace(/\|/g, '\\|');

/** Render one ledger row. */
export const renderRow = (entry: LedgerEntry): string => {
  const u = entry.usage;
  const tokens =
    u === null
      ? 'unmeasured'
      : String(u.input_tokens + u.output_tokens + u.cache_read_tokens + u.cache_creation_tokens);
  const cost =
    u === null || u.cost_usd === null ? 'unmeasured' : `$${u.cost_usd.toFixed(6)}`;

  return `| ${cell(entry.at)} | ${cell(entry.actor)} (${entry.role}) | ${cell(entry.item)} | ${cell(
    (entry.elapsed_ms / 1000).toFixed(1),
  )}s | ${cell(tokens)} | ${cell(cost)} | ${cell(u?.model ?? '—')} |`;
};

export const LEDGER_HEADER = [
  '| Timestamp | Actor | Item | Elapsed | Tokens | Cost (USD) | Model |',
  '|---|---|---|---|---|---|---|',
].join('\n');

/**
 * Append a row to the LEDGER.
 *
 * Returns the previous document verbatim as a prefix, same guarantee as the
 * record. If the document has no table yet, the header is inserted once.
 */
export const appendLedgerRow = (document: string, entry: LedgerEntry): string => {
  const base = document.endsWith('\n') || document === '' ? document : `${document}\n`;
  const hasHeader = base.includes('| Timestamp | Actor |');
  const row = renderRow(entry);
  // Trim trailing blank lines before appending. The LEDGER template ends its
  // header with a blank line; without this the first row lands one line below
  // the separator, and a blank line inside a markdown table splits it in two —
  // so the cost record renders as a broken table on the platform that hosts it.
  return hasHeader ? `${base.replace(/\n+$/, '\n')}${row}\n` : `${base}\n${LEDGER_HEADER}\n${row}\n`;
};

/* -------------------------------------------------------------------------- */
/* Totals                                                                      */
/* -------------------------------------------------------------------------- */

export interface LedgerTotals {
  readonly rows: number;
  readonly elapsed_ms: number;
  readonly tokens: number;
  readonly cost_usd: number;
  /** Rows whose cost the agent did not report. */
  readonly unmeasured: number;
}

const ROW = /^\|\s*(\S+)\s*\|([^|]*)\|([^|]*)\|\s*([\d.]+)s\s*\|\s*(\S+)\s*\|\s*(\S+)\s*\|/;

/**
 * Total the LEDGER by reading it back.
 *
 * `unmeasured` is reported separately and never folded into the cost. A total
 * that silently omitted unmeasured rows would understate spend while looking
 * authoritative — the failure mode this module exists to avoid.
 */
export const totals = (document: string): LedgerTotals => {
  let rows = 0;
  let elapsed = 0;
  let tokens = 0;
  let cost = 0;
  let unmeasured = 0;

  for (const line of document.split('\n')) {
    const match = ROW.exec(line.trim());
    if (match === null) continue;
    rows += 1;
    elapsed += Math.round(Number.parseFloat(match[4] ?? '0') * 1000);

    const tokenCell = (match[5] ?? '').trim();
    if (tokenCell !== 'unmeasured') tokens += Number.parseInt(tokenCell, 10) || 0;

    const costCell = (match[6] ?? '').trim();
    if (costCell.startsWith('$')) cost += Number.parseFloat(costCell.slice(1)) || 0;
    else unmeasured += 1;
  }

  return { rows, elapsed_ms: elapsed, tokens, cost_usd: cost, unmeasured };
};

/**
 * Has the session passed a cost ceiling or warning line?
 *
 * The cost ceiling is the guardrail that matters for API-key deployments: an
 * overnight proceeding can otherwise burn credits before anyone notices
 * (RUNTIME.md § Session Termination Conditions).
 */
export const checkCostCeiling = (
  document: string,
  maxCostUsd: number | null,
  warningUsd: number | null,
): { readonly exceeded: boolean; readonly warning: boolean; readonly spent: number } => {
  const spent = totals(document).cost_usd;
  return {
    exceeded: maxCostUsd !== null && spent >= maxCostUsd,
    warning:
      warningUsd !== null &&
      spent >= warningUsd &&
      (maxCostUsd === null || spent < maxCostUsd),
    spent,
  };
};
