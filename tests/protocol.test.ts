import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  allowsCharterAmendment,
  allowsEscalation,
  parseProtocol,
  type Protocol,
} from '../src/protocol.ts';
import { ROLES, ROLE_VERBS } from '../src/canon.ts';
import {
  LABEL_TAXONOMY,
  charterTemplate,
  scaffoldTemplates,
  rolesSection,
  agentsTemplate,
  agendaTemplate,
} from '../src/templates/session.ts';
import { parseCharter, validateCharter } from '../src/charter.ts';

const here = dirname(fileURLToPath(import.meta.url));
const DEFAULT_PROTOCOL = readFileSync(
  join(here, '..', 'protocols', 'majority-vote.yml'),
  'utf8',
);
const defaultProtocol: Protocol = (() => {
  const parsed = parseProtocol(DEFAULT_PROTOCOL);
  if (!parsed.ok) throw new Error('majority-vote.yml did not parse');
  return parsed.protocol;
})();

const parseOk = (source: string): Protocol => {
  const result = parseProtocol(source);
  assert.ok(result.ok, `expected parse to succeed: ${JSON.stringify(result)}`);
  return result.protocol;
};

describe('the shipped Parliamentary protocol', () => {
  const protocol = parseOk(DEFAULT_PROTOCOL);

  it('parses with no warnings', () => {
    const result = parseProtocol(DEFAULT_PROTOCOL);
    assert.ok(result.ok);
    assert.deepEqual(result.warnings, []);
  });

  it('is constitutional with a distributed record', () => {
    assert.equal(protocol.name, 'majority-vote');
    assert.equal(protocol.record_mode, 'distributed');
  });

  it('permits escalation and allows amendment', () => {
    assert.ok(allowsEscalation(protocol));
    assert.ok(allowsCharterAmendment(protocol));
  });

  it('grants no domain veto', () => {
    assert.deepEqual([...protocol.domain_veto], []);
  });
});

describe('behavioural flags', () => {
  it('a protocol can forbid escalation', () => {
    const darwin = parseOk(
      'protocol:\n  name: battle-royale\n  record_mode: anchored\n  no_escalation: true\n',
    );
    assert.ok(!allowsEscalation(darwin));
  });

  it('a protocol can forbid mid-session amendment', () => {
    const immutable = parseOk(
      'protocol:\n  name: aviation\n  record_mode: anchored\n  immutable_charter: true\n',
    );
    assert.ok(!allowsCharterAmendment(immutable));
  });

});

describe('rejection', () => {
  it('rejects malformed YAML', () => {
    const result = parseProtocol('protocol: [unclosed');
    assert.ok(!result.ok);
  });

  it('rejects a missing name', () => {
    const result = parseProtocol('protocol:\n  record_mode: anchored\n');
    assert.ok(!result.ok);
    assert.ok(result.issues.some((i) => i.field === 'name'));
  });

});

describe('Parliamentary templates', () => {
  it('generates a Charter that passes session opening validation', () => {
    const parsed = parseCharter(charterTemplate());
    assert.ok(parsed.ok, 'template Charter failed to parse');
    const result = validateCharter(parsed.charter, {
      name: 'majority-vote',
      record_mode: 'distributed',
    });
    assert.deepEqual(result.issues, [], 'template Charter failed validation');
  });

  it('avoids squash, which is invalid under a distributed record mode', () => {
    const parsed = parseCharter(charterTemplate());
    assert.ok(parsed.ok);
    assert.notEqual(parsed.charter.session.merge_strategy, 'squash');
  });

  it('honours a custom quorum', () => {
    const parsed = parseCharter(charterTemplate({ quorum: 5 }));
    assert.ok(parsed.ok);
    assert.equal(parsed.charter.session.quorum, 5);
  });

  it('satisfies its own minimum_cast', () => {
    const parsed = parseCharter(charterTemplate());
    assert.ok(parsed.ok);
    const result = validateCharter(parsed.charter);
    assert.ok(!result.issues.some((i) => i.rule === 3), 'template understaffs itself');
  });

  it('AGENTS.md lists every role with exactly the verbs the engine enforces', () => {
    const guide = agentsTemplate();
    for (const role of ROLES) {
      assert.ok(guide.includes(`- **${role}** — `), `no entry for ${role}`);
      assert.ok(guide.includes(`Verbs: ${ROLE_VERBS[role].join(', ')}.`), `verbs for ${role} differ from ROLE_VERBS`);
    }
  });

  it('states that the owner must be human', () => {
    assert.match(rolesSection(), /AUTHORITY\*\* — The owner — \*\*always human\*\*/);
  });

  it('bundles Charter, agenda and AGENTS.md, and no role or actor files', () => {
    const files = scaffoldTemplates(defaultProtocol);
    const paths = files.map((f) => f.path);
    assert.ok(paths.includes('CHARTER.md'));
    assert.ok(paths.includes('AGENDA.md'));
    assert.ok(paths.includes('AGENTS.md'));
    assert.ok(!paths.some((p) => p.startsWith('roles/') || p.startsWith('actors/')));
  });
});

describe('every protocol speaks CANON', () => {
  const panel = parseOk(
    readFileSync(join(here, '..', 'protocols', 'panel-review.yml'), 'utf8'),
  );

  it('describes the same roles under every protocol', () => {
    assert.equal(agentsTemplate({ protocol: 'panel-review' }).split('## Roles')[1]?.split('##')[0],
      agentsTemplate().split('## Roles')[1]?.split('##')[0]);
  });

  it('the agenda uses plain words, not protocol vocabulary', () => {
    const paper = agendaTemplate(panel);
    assert.doesNotMatch(paper, /Royal Court|Petition/);
    assert.match(paper, /motion/);
  });
});

describe('label taxonomy', () => {
  it('uses valid six-digit hex colours', () => {
    for (const label of LABEL_TAXONOMY) {
      assert.match(label.color, /^[0-9A-F]{6}$/, `${label.name} has a bad colour`);
    }
  });

  it('names distinct labels', () => {
    const names = new Set(LABEL_TAXONOMY.map((l) => l.name));
    assert.equal(names.size, LABEL_TAXONOMY.length);
  });

  it('states the CANON primitive each label maps to', () => {
    const motion = LABEL_TAXONOMY.find((l) => l.name === 'motion');
    assert.match(motion?.description ?? '', /MOTION/);
    const poo = LABEL_TAXONOMY.find((l) => l.name === 'escalation');
    assert.match(poo?.description ?? '', /ESCALATION/);
  });

  it('carries the label the escalation workflow files against', () => {
    assert.ok(LABEL_TAXONOMY.some((l) => l.name === 'escalation'));
  });
});
