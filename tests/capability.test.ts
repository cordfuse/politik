import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  checkCapability,
  parseProfile,
  skillMismatch,
  type ActorProfile,
} from '../src/capability.ts';
import type { Constituency } from '../src/charter.ts';

const seat = (over: Partial<Constituency> = {}): Constituency => ({
  role: 'OPERATOR',
  agent: null,
  slots: 1,
  auto_demotion: false,
  hard_skills: { required: [], excluded: [] },
  model: { required: null, preferred: null, knowledge_cutoff_minimum: null },
  mandate_alignment: null,
  ...over,
});

const profile = (over: Partial<ActorProfile> = {}): ActorProfile => ({
  actor: 'alpha',
  role: 'OPERATOR',
  hard_skills: [],
  model: null,
  knowledge_cutoff: null,
  mandate_alignment: null,
  ...over,
});

describe('hard skills', () => {
  it('admits an actor holding every required skill', () => {
    const check = checkCapability(
      profile({ hard_skills: ['a', 'b'] }),
      seat({ hard_skills: { required: ['a'], excluded: [] } }),
    );
    assert.ok(check.ok);
  });

  it('refuses a missing required skill', () => {
    const check = checkCapability(
      profile({ hard_skills: [] }),
      seat({ hard_skills: { required: ['governance_design'], excluded: [] } }),
    );
    assert.ok(!check.ok);
    assert.match(check.issues[0]?.message ?? '', /missing required/);
  });

  it('refuses an excluded skill — confident wrong output is worse than none', () => {
    const check = checkCapability(
      profile({ hard_skills: ['raw_SQL'] }),
      seat({ hard_skills: { required: [], excluded: ['raw_SQL'] } }),
    );
    assert.ok(!check.ok, 'an excluded skill must be a hard failure, not a warning');
  });

  it('names every failing dimension rather than stopping at the first', () => {
    const check = checkCapability(
      profile({ hard_skills: ['raw_SQL'], model: 'haiku', knowledge_cutoff: '2024-01' }),
      seat({
        hard_skills: { required: ['gov'], excluded: ['raw_SQL'] },
        model: { required: 'opus', preferred: null, knowledge_cutoff_minimum: '2025-01' },
      }),
    );
    assert.equal(check.issues.filter((i) => i.severity === 'fail').length, 4);
  });
});

describe('model grade', () => {
  it('admits an exact model match', () => {
    assert.ok(
      checkCapability(
        profile({ model: 'claude-opus-4-8' }),
        seat({ model: { required: 'claude-opus-4-8', preferred: null, knowledge_cutoff_minimum: null } }),
      ).ok,
    );
  });

  it('tolerates a vendor suffix', () => {
    // `claude-opus-4-8[1m]` is the same model with a context variant.
    assert.ok(
      checkCapability(
        profile({ model: 'claude-opus-4-8[1m]' }),
        seat({ model: { required: 'claude-opus-4-8', preferred: null, knowledge_cutoff_minimum: null } }),
      ).ok,
    );
  });

  it('refuses a model that does not satisfy the requirement', () => {
    assert.ok(
      !checkCapability(
        profile({ model: 'claude-haiku-4-5' }),
        seat({ model: { required: 'claude-opus-4-8', preferred: null, knowledge_cutoff_minimum: null } }),
      ).ok,
    );
  });

  it('treats a non-preferred model as a warning, not a failure', () => {
    const check = checkCapability(
      profile({ model: 'claude-sonnet-5' }),
      seat({ model: { required: null, preferred: 'claude-opus-4-8', knowledge_cutoff_minimum: null } }),
    );
    assert.ok(check.ok);
    assert.equal(check.issues[0]?.severity, 'warn');
  });

  it('refuses a knowledge cutoff earlier than required', () => {
    assert.ok(
      !checkCapability(
        profile({ knowledge_cutoff: '2024-06' }),
        seat({ model: { required: null, preferred: null, knowledge_cutoff_minimum: '2025-01' } }),
      ).ok,
    );
  });

  it('admits a later cutoff', () => {
    assert.ok(
      checkCapability(
        profile({ knowledge_cutoff: '2026-01' }),
        seat({ model: { required: null, preferred: null, knowledge_cutoff_minimum: '2025-01' } }),
      ).ok,
    );
  });
});

describe('a seat requiring nothing admits anyone', () => {
  it('passes an empty profile', () => {
    assert.ok(checkCapability(profile(), seat()).ok);
  });
});

describe('profile files', () => {
  const SOURCE = `---
actor: operator-alpha
role: OPERATOR
hard_skills: [governance_design, markdown]
model:
  name: claude-opus-4-8
  knowledge_cutoff: 2025-06
mandate_alignment: quality
---

# Operator Alpha
`;

  it('parses the profile fields', () => {
    const parsed = parseProfile(SOURCE, 'fallback');
    assert.ok(parsed);
    assert.equal(parsed.actor, 'operator-alpha');
    assert.deepEqual([...(parsed.hard_skills ?? [])], ['governance_design', 'markdown']);
    assert.equal(parsed.model, 'claude-opus-4-8');
    assert.equal(parsed.mandate_alignment, 'quality');
  });

  it('falls back to the filename actor when unstated', () => {
    assert.equal(parseProfile('---\nrole: MEMBER\n---\n', 'from-filename')?.actor, 'from-filename');
  });

  it('returns null for a file with no frontmatter', () => {
    assert.equal(parseProfile('# Just prose\n', 'x'), null);
  });

});

describe('skill mismatch', () => {
  it('records a FAULT_ACTOR with the SKILL_MISMATCH subtype', () => {
    const entry = skillMismatch({
      at: '2026-04-08T14:00:00Z',
      actor: 'alpha',
      role: 'OPERATOR',
      observed: 'wrote raw SQL migrations',
      excluded_domain: 'raw_SQL',
      auto_demotion: false,
    });
    assert.equal(entry.type, 'FAULT_ACTOR');
    assert.equal(entry.fields?.['Subtype'], 'SKILL_MISMATCH');
    assert.match(entry.fields?.['Consequence'] ?? '', /escalated to the owner/);
  });

  it('reports auto-demotion when the Charter permits it', () => {
    const entry = skillMismatch({
      at: '2026-04-08T14:00:00Z',
      actor: 'alpha',
      role: 'OPERATOR',
      observed: 'x',
      excluded_domain: 'y',
      auto_demotion: true,
    });
    assert.match(entry.fields?.['Consequence'] ?? '', /auto-demotion/);
  });
});
