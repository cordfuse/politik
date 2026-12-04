import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { parse as parseYaml } from 'yaml';

import { openSession, type OpenSessionInput } from '../src/init.ts';
import { parseState, validateState } from '../src/state.ts';

const CHARTER = `---
charter_version: 1.0.0
protocol: majority-vote
inherits_from: null

session:
  quorum: 2
  merge_strategy: merge_commit
  enact: AUTHORITY

ledger:
  enabled: true
  visibility: public
  path: LEDGER.md

minimum_cast:
  AUTHORITY: 1
  OPERATOR: 1

constituencies:
  - role: AUTHORITY
    slots: 1
  - role: OPERATOR
    slots: 2
---

# Charter

Prose.
`;

const INPUT: OpenSessionInput = {
  charter_source: CHARTER,
  session_guid: '0f9c1b3e-0000-4000-8000-000000000000',
  now: '2026-04-08T14:02:11Z',
  owner: 'owner-handle',
  protocol: { name: 'majority-vote' },
};

const fileMap = (files: readonly { path: string; content: string }[]) =>
  new Map(files.map((f) => [f.path, f.content]));

describe('session opening — success', () => {
  const result = openSession(INPUT);
  assert.ok(result.ok, 'expected a valid session opening');
  const files = fileMap(result.files);

  it('writes the session repo structure', () => {
    for (const path of ['CHARTER.md', 'STATE.json', 'LOG.md', 'OPENING.md', 'LEDGER.md']) {
      assert.ok(files.has(path), `missing ${path}`);
    }
    for (const dir of ['motions', 'escalations']) {
      assert.ok(files.has(`${dir}/.gitkeep`), `missing ${dir}/`);
    }
    // ADR-0014: no actor or role files — the log and the Charter hold that.
    assert.ok(![...files.keys()].some((f) => f.startsWith('roles/') || f.startsWith('actors/')));
  });

  it('installs the owner notification workflow', () => {
    const workflow = files.get('.github/workflows/escalation.yml');
    assert.ok(workflow, 'escalation workflow missing');
    assert.match(workflow, /name: escalation/);
    assert.match(workflow, /escalations\/\[0-9\]\*\.md/);
    assert.match(workflow, /secrets\.OWNER_EMAIL/);
  });

  it('excludes rulings from the notification trigger', () => {
    const workflow = files.get('.github/workflows/escalation.yml') ?? '';
    assert.match(workflow, /grep -v ruling/);
  });

  it('generates workflow YAML that parses', () => {
    const workflow = files.get('.github/workflows/escalation.yml') ?? '';
    const parsed = parseYaml(workflow) as Record<string, unknown>;
    assert.ok(parsed['jobs'], 'workflow has no jobs');
    const jobs = parsed['jobs'] as Record<string, { steps: unknown[] }>;
    assert.equal(jobs['notify-owner']?.steps.length, 3);
  });

  it('installs the scheduled heartbeat workflow', () => {
    const wf = files.get('.github/workflows/heartbeat.yml');
    assert.ok(wf, 'heartbeat workflow missing');
    assert.match(wf, /cron: '0 \* \* \* \*'/);
    assert.match(wf, /contents: write/);
  });

  it('installs the ruling workflow, matching only rulings', () => {
    const wf = files.get('.github/workflows/ruling.yml');
    assert.ok(wf, 'ruling workflow missing');
    // Matching all of escalations/ would fire on the escalation that caused
    // the suspension and resume a session nobody had ruled on.
    assert.match(wf, /escalations\/ruling-\*\.md/);
    assert.ok(!/paths:\s*\n\s*- 'escalations\/\*/.test(wf));
  });

  it('resumes only an escalation — never a misconduct or an owner order', () => {
    const wf = files.get('.github/workflows/ruling.yml') ?? '';
    assert.match(wf, /CAUSE" = "ESCALATION"/);
  });

  it('generates scheduled workflow YAML that parses', () => {
    for (const name of ['heartbeat.yml', 'ruling.yml']) {
      const parsed = parseYaml(files.get(`.github/workflows/${name}`) ?? '') as Record<string, unknown>;
      assert.ok(parsed['jobs'], `${name} has no jobs`);
      assert.ok(parsed['permissions'], `${name} declares no permissions`);
    }
  });

  it('commits the Charter verbatim', () => {
    assert.equal(files.get('CHARTER.md'), CHARTER);
  });

  it('opens the session CONVENED (rule 8)', () => {
    assert.equal(result.state.state, 'CONVENED');
    assert.equal(result.state.suspension, null);
    assert.equal(result.state.quorum.required, 2);
    assert.equal(result.state.updated_by, 'RECORD');
  });

  it('writes a STATE.json that parses and self-validates', () => {
    const parsed = parseState(files.get('STATE.json') ?? '');
    assert.ok(parsed);
    assert.deepEqual(validateState(parsed), []);
    assert.equal(parsed.schema_version, '1.0.0');
    assert.equal(parsed.log_head, null);
  });

  it('records the session opening in the record, attributed', () => {
    const record = files.get('LOG.md') ?? '';
    assert.match(record, /SESSION_OPENED/);
    assert.match(record, /owner-handle \(AUTHORITY\)/);
    assert.match(record, /2026-04-08T14:02:11Z/);
  });

  it('names the session and protocol in the Opening', () => {
    const doc = files.get('OPENING.md') ?? '';
    assert.match(doc, /0f9c1b3e-0000-4000-8000-000000000000/);
    assert.match(doc, /majority-vote/);
    assert.match(doc, /none \(root node\)/);
  });
});

describe('session opening — ledger routing', () => {
  it('routes a private ledger under .politik/', () => {
    const result = openSession({
      ...INPUT,
      charter_source: CHARTER.replace('visibility: public', 'visibility: private')
        .replace('path: LEDGER.md', ''),
    });
    assert.ok(result.ok);
    assert.ok(fileMap(result.files).has('.politik/LEDGER.md'));
  });

  it('omits the ledger when disabled', () => {
    const result = openSession({
      ...INPUT,
      charter_source: CHARTER.replace('enabled: true', 'enabled: false'),
    });
    assert.ok(result.ok);
    assert.ok(!fileMap(result.files).has('LEDGER.md'));
  });
});

describe('session opening — refusal', () => {
  it('refuses a Charter with a minimum_cast shortfall', () => {
    const result = openSession({
      ...INPUT,
      charter_source: CHARTER.replace('  - role: OPERATOR\n    slots: 2', ''),
    });
    assert.ok(!result.ok);
    assert.equal(result.state.state, 'INVALID');
    assert.ok(result.issues.some((i) => i.rule === 3));
  });

  it('refuses a Charter that removes the owner (rule 4)', () => {
    const result = openSession({
      ...INPUT,
      charter_source: CHARTER.replace('  AUTHORITY: 1', '  AUTHORITY: 0'),
    });
    assert.ok(!result.ok);
    assert.ok(result.issues.some((i) => i.rule === 4));
  });

  it('refuses malformed source without a charter', () => {
    const result = openSession({ ...INPUT, charter_source: 'not a charter' });
    assert.ok(!result.ok);
    assert.equal(result.issues[0]?.rule, 1);
  });

  it('puts the refusal on the record, naming every violated rule', () => {
    const result = openSession({
      ...INPUT,
      charter_source: CHARTER.replace('  AUTHORITY: 1', '  AUTHORITY: 0'),
    });
    assert.ok(!result.ok);
    const record = fileMap(result.files).get('LOG.md') ?? '';
    assert.match(record, /SESSION_INVALID/);
    assert.match(record, /never opened/);
    assert.match(record, /minimum_cast\.AUTHORITY/);
    assert.match(record, /ADR-0002 rule 4/);
  });

  it('still commits an INVALID STATE.json that self-validates', () => {
    const result = openSession({ ...INPUT, charter_source: 'not a charter' });
    assert.ok(!result.ok);
    const parsed = parseState(fileMap(result.files).get('STATE.json') ?? '');
    assert.ok(parsed);
    assert.equal(parsed.state, 'INVALID');
    assert.deepEqual(validateState(parsed), []);
  });
});

describe('session opening — purity', () => {
  it('is deterministic for identical input', () => {
    const a = openSession(INPUT);
    const b = openSession(INPUT);
    assert.ok(a.ok && b.ok);
    assert.deepEqual(a.files, b.files);
  });
});
