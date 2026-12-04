import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  allowsCharterAmendment,
  allowsEscalation,
  keepsRecord,
  parseProtocol,
  type Protocol,
} from '../src/protocol.ts';
import { ROLES } from '../src/canon.ts';
import {
  LABEL_TAXONOMY,
  charterTemplate,
  scaffoldTemplates,
  roleTemplates,
  orderPaperTemplate,
} from '../src/templates/parliamentary.ts';
import { parseCharter, validateCharter } from '../src/charter.ts';

const here = dirname(fileURLToPath(import.meta.url));
const PARLIAMENTARY = readFileSync(
  join(here, '..', 'protocols', 'parliamentary.yml'),
  'utf8',
);
const parliamentaryProtocol: Protocol = (() => {
  const parsed = parseProtocol(PARLIAMENTARY);
  if (!parsed.ok) throw new Error('parliamentary.yml did not parse');
  return parsed.protocol;
})();

const parseOk = (source: string): Protocol => {
  const result = parseProtocol(source);
  assert.ok(result.ok, `expected parse to succeed: ${JSON.stringify(result)}`);
  return result.protocol;
};

describe('the shipped Parliamentary protocol', () => {
  const protocol = parseOk(PARLIAMENTARY);

  it('parses with no warnings', () => {
    const result = parseProtocol(PARLIAMENTARY);
    assert.ok(result.ok);
    assert.deepEqual(result.warnings, []);
  });

  it('is constitutional with a distributed record', () => {
    assert.equal(protocol.name, 'parliamentary');
    assert.equal(protocol.mode, 'constitutional');
    assert.equal(protocol.record_mode, 'distributed');
  });

  it('permits escalation, keeps a record, allows amendment', () => {
    assert.ok(allowsEscalation(protocol));
    assert.ok(keepsRecord(protocol));
    assert.ok(allowsCharterAmendment(protocol));
  });

  it('grants no domain veto', () => {
    assert.deepEqual([...protocol.domain_veto], []);
  });
});

describe('behavioural flags', () => {
  it('a darwinist protocol can forbid escalation', () => {
    const darwin = parseOk(
      'protocol:\n  name: battle-royale\n  mode: darwinist\n  record_mode: anchored\n  no_escalation: true\n',
    );
    assert.ok(!allowsEscalation(darwin));
  });

  it('an ephemeral protocol keeps no record', () => {
    const ephemeral = parseOk(
      'protocol:\n  name: intel\n  mode: ephemeral\n  record_mode: ephemeral\n  no_record: true\n',
    );
    assert.ok(!keepsRecord(ephemeral));
  });

  it('an immutable protocol forbids mid-session amendment', () => {
    const immutable = parseOk(
      'protocol:\n  name: aviation\n  mode: immutable\n  record_mode: anchored\n  immutable_charter: true\n',
    );
    assert.ok(!allowsCharterAmendment(immutable));
  });

  it('warns when an ephemeral record mode still claims to record', () => {
    const result = parseProtocol(
      'protocol:\n  name: x\n  mode: ephemeral\n  record_mode: ephemeral\n  no_record: false\n',
    );
    assert.ok(result.ok);
    assert.ok(result.warnings.some((w) => w.field === 'record_mode'));
  });
});

describe('rejection', () => {
  it('rejects malformed YAML', () => {
    const result = parseProtocol('protocol: [unclosed');
    assert.ok(!result.ok);
  });

  it('rejects a missing name', () => {
    const result = parseProtocol('protocol:\n  mode: constitutional\n  record_mode: anchored\n');
    assert.ok(!result.ok);
    assert.ok(result.issues.some((i) => i.field === 'name'));
  });

  it('rejects an unknown mode', () => {
    const result = parseProtocol('protocol:\n  name: x\n  mode: monarchy\n  record_mode: anchored\n');
    assert.ok(!result.ok);
    assert.ok(result.issues.some((i) => i.field === 'mode'));
  });

});

describe('Parliamentary templates', () => {
  it('generates a Charter that passes session opening validation', () => {
    const parsed = parseCharter(charterTemplate());
    assert.ok(parsed.ok, 'template Charter failed to parse');
    const result = validateCharter(parsed.charter, {
      name: 'parliamentary',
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

  it('writes one role file per CANON role, named after the role', () => {
    const files = roleTemplates(parliamentaryProtocol);
    assert.equal(files.length, ROLES.length);
    for (const role of ROLES) {
      assert.ok(files.some((f) => f.path === `roles/${role.toLowerCase()}.md`), `no role file for ${role}`);
    }
  });

  it('states that the owner must be human', () => {
    const owner = roleTemplates(parliamentaryProtocol).find((f) => f.path === 'roles/authority.md');
    assert.match(owner?.content ?? '', /always human/i);
  });

  it('bundles Charter, Order Paper and roles', () => {
    const files = scaffoldTemplates(parliamentaryProtocol);
    const paths = files.map((f) => f.path);
    assert.ok(paths.includes('CHARTER.md'));
    assert.ok(paths.includes('ORDER-PAPER.md'));
    assert.equal(paths.filter((p) => p.startsWith('roles/')).length, ROLES.length);
  });
});

describe('every protocol speaks CANON', () => {
  const monarchy = parseOk(
    readFileSync(join(here, '..', 'protocols', 'monarchy.yml'), 'utf8'),
  );

  it('writes the same role files under every protocol', () => {
    assert.deepEqual(roleTemplates(monarchy), roleTemplates(parliamentaryProtocol));
  });

  it('the Order Paper uses plain words, not protocol vocabulary', () => {
    const paper = orderPaperTemplate(monarchy);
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
    const poo = LABEL_TAXONOMY.find((l) => l.name === 'point-of-order');
    assert.match(poo?.description ?? '', /ESCALATION/);
  });

  it('carries the label the escalation workflow files against', () => {
    assert.ok(LABEL_TAXONOMY.some((l) => l.name === 'point-of-order'));
  });
});
