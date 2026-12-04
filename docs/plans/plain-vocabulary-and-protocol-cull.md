# Plan — Plain Vocabulary, Protocol Cull, Real Protocol Engines

**Attribution:** Steve Krisjanovs, Cordfuse
**Status:** Scoped, not started
**Target release:** v0.6.0 (breaking; acceptable pre-1.0 with no users yet)
**Parent:** [`CLAUDE.md`](../../CLAUDE.md) · supersedes parts of
[ADR-0006](../adr/0006-protocol-behavioral-enforcement.md) and
[ADR-0007](../adr/0007-protocol-mechanics.md)

---

## Why

Three problems, found together.

1. **Westminster vocabulary everywhere.** The engine, CLI, help text and docs speak
   parliamentary (Hansard, Division, Assent, Prorogue, Speaker, Writ Drop) no
   matter which protocol is chosen, and parliamentary is the default. A developer
   cannot read it. `POLITIK-ARCHITECTURE.md` claims the opposite ("immediately
   readable by a developer"), which is false.

2. **Most protocols are the same protocol.** Strip the vocabulary and compare what
   the engine actually enforces:

   | Behaves as | Protocols |
   |---|---|
   | Parliamentary, identical | parliamentary, republic, solo |
   | Parliamentary + squash allowed | monarchy, socialism-collective, emergency-response-ics, corporate |
   | Actually distinct | jury-deliberation, peer-review, scrum, elimination-tournament, adversarial-collaboration |

   7 of 12 protocols are parliamentary renamed. ADR-0006 named this exact gap and
   closed part of it (escalation, immutable Charter, mechanics), but not all:

   - `mode` (constitutional / authoritarian / darwinist) has **no runtime effect** —
     only the SDK linter reads it (`protocol-sdk.ts:124`). "Authoritarian" protocols
     still vote.
   - `domain_veto` never reaches the Charter — the template hardcodes
     `domain_veto: []` (`templates/parliamentary.ts:89`). Corporate, peer-review and
     ICS declare vetoes that do nothing. **Bug.**
   - `elimination-tournament` is `mode: darwinist` yet ships `no_escalation: false`,
     contradicting ADR-0006's own consequence that Darwinist chambers refuse appeals.
   - The earlier full-surface dogfood verified "all 11 protocols convene + resolve
     with distinct vocabulary" — it tested words, not rules. That is how this was
     missed.

3. **Protocol vocabulary contaminates the research.** Protocol words reach the
   agents' prompts. "Royal Assent" vs "Accepted as Done" can change LLM behaviour,
   so a cross-protocol study would measure wording as well as governance. One
   vocabulary for every protocol leaves rules as the only variable.

## Decisions (locked with Steve)

- **One plain vocabulary for every protocol.** Protocols lose `roles:` and
  `primitives:` entirely. Roles stay AUTHORITY / DELEGATE / OPERATOR / MEMBER /
  OBSERVER everywhere. A protocol is its rules, nothing else.
- **Cut 7 protocols, keep and rename 6, add 1** (see lineup).
- **Every kept protocol must provably behave differently** from `majority-vote`,
  by test and by dogfood.
- **Old commands stay forever as hidden aliases** — old sessions seal their
  harness instruction files at session open, and those files call the old
  commands. Removing aliases would permanently break them.

## Final protocol lineup

| Protocol | Was | How it decides | Engine work |
|---|---|---|---|
| `majority-vote` **(default)** | parliamentary (+ republic, solo) | Simple majority carries; owner enacts | Audit only |
| `unanimous-vote` | jury-deliberation | Everyone must agree; no exits; ends at a verdict | Audit + verify |
| `single-decider` | monarchy (+ socialism-collective, emergency-response-ics, corporate) | Owner decides, no vote, no appeals | **New rule** |
| `elimination-rounds` | elimination-tournament | Knocked out each round, last one standing | Audit + fix escalation flag |
| `panel-review` | peer-review | Panel judges; members can be voted off; ends at a verdict | Audit; may need more rules to justify itself |
| `scrum-agile` | scrum | Locked Charter; no exits; ends when the goal is met | Audit; may need more rules to justify itself |
| `adversarial-review` | adversarial-collaboration | Two opposing sides; a result counts only when both accept | **New rule** |

Cut outright: parliamentary, republic, solo, monarchy, socialism-collective,
emergency-response-ics, corporate. Their files remain in git history. "One human"
(solo) is `--quorum 1`, not a protocol.

## Vocabulary map

| Now | New (CANON / display) | CLI |
|---|---|---|
| Hansard, `HANSARD.md` | record, `LOG.md` | `politik log` |
| Division | BALLOT / vote | `politik vote open / cast / tally / break` |
| AYE | YES (AYE still accepted) | `--vote YES\|NO\|ABSTAIN` |
| Assent | ENACT | `politik enact` |
| Prorogue, `STATE_PROROGUED` | CLOSE, `CLOSED` | `politik close` |
| Speaker | owner (role stays AUTHORITY) | `init --owner`, `--owner-confirmation` |
| Writ Drop, `WRIT.md` | session opening, `OPENING.md` | `politik init` (unchanged) |
| Standing Orders | Charter | — |
| Point of Order | escalation | `politik escalate` (unchanged) |
| Constitutional crisis | misconduct | `politik misconduct report / status / rule` |
| `templates/parliamentary.ts` | `templates/session.ts` | — |

Unchanged: Motion, Ledger, Quorum, and every other command (`new`, `doctor`,
`pending`, `confirm`, `reject`, `remote`, `join`, `sync`, `protocol`, `validate`,
`run`, `rule`, `challenge`, `actor`, `heartbeat`, `snapshot`, `resume`,
`conflict`, `broadcast`, `motion link`, `ledger`, `status`, `integrity`,
`registry`, `cascade`, `standings`, `pair`, `match`).

Old commands (`hansard`, `division`, `assent`, `prorogue`, `crisis`) and flags
(`--speaker`, `--speaker-confirmation`): work, hidden from `--help`, print a
one-line notice naming the new form, never removed.

## Backwards compatibility

Persisted identifiers are read back from session history and state:

- record entry types — `WRIT_DROP`, `DIVISION_CALLED`, crisis types, etc. — which
  also appear in commit messages;
- `STATE.json` state `PROROGUED`;
- files `HANSARD.md`, `WRIT.md`;
- Charter `protocol:` values naming cut or renamed protocols.

Old git history cannot be rewritten (the record is immutable). New sessions write
new names; one alias table in `canon.ts` maps old → new on read. A v0.5.0 session
fixture must open, read, and act under v0.6.0. A Charter naming a cut protocol
resolves to its replacement (`parliamentary`/`republic`/`solo` → `majority-vote`,
`monarchy`/etc. → `single-decider`) with a notice.

---

## Phases

One PR per phase. One commit per fix or feature inside each.

### Phase 1 — Engine audit

Before changing anything, trace every rule of every kept protocol end to end:
manifest → Charter (scaffold) → the code that enforces it → a test that proves it.

For each rule record: declared where, copied where, enforced where, tested where,
or **not enforced**. Specifically verify:

- `resolution: unanimity` really fails a vote without everyone;
- `exit: none` really refuses removals; `exit: division` really removes by vote;
  `exit: elimination` really eliminates;
- `termination: verdict | objective | last-standing` really closes the session;
- `immutable_charter` refusal (`cli.ts:1002`);
- `session.escalation: disabled` refusal paths (ADR-0006);
- `record_mode` — what `anchored` does beyond allowing squash;
- `mode` — confirm it is lint-only.

Output: an audit table appended to this plan, and the list of gaps phase 3 builds.
If `panel-review` or `scrum-agile` turn out to differ by too little, raise it
with Steve before phase 3 — cut or add real rules.

### Phase 2 — Vocabulary (engine + CLI)

- CANON renames in `canon.ts`, `state.ts`, `hansard.ts` (rename module to match),
  record types, file names.
- Old → new alias table for record types, state values, file names, protocol names.
- New commands and flags; old ones as hidden aliases with notice.
- Remove `roles:` / `primitives:` from the `Protocol` type, parser, SDK linter,
  `term`/`roleTerm` (`protocol.ts:224` fallback goes away).
- `templates/parliamentary.ts` → `templates/session.ts`; instruction files and
  Charter template in plain words.
- All help text, errors and output in plain words.
- Tests: rename throughout; v0.5.0 session fixture opens and acts.

### Phase 3 — Protocol set + real engines

- Delete the 7 cut protocol files; rename the 6 kept; update tests that reference
  cut ones (`protocol.test.ts` monarchy, `federation.test.ts`,
  `prorogation.test.ts`, `operator-interface.test.ts` solo/republic).
- Default protocol `parliamentary` → `majority-vote` everywhere it is hardcoded
  (`cli.ts:261`, `cli.ts:1917`, and others).
- **`single-decider`:** owner enacts without a vote; votes refused; no appeals.
  This is what `mode: authoritarian` means at runtime.
- **`adversarial-review`:** two declared opposing sides; a result counts only when
  both accept. Needs a Charter field naming the sides and a guard on enact.
- **`mode`:** either make it drive runtime behaviour (preferred: each mode is a
  defined bundle the engine enforces) or remove it from the format. No inert flags.
- **`domain_veto` bug:** scaffold copies the protocol's `domain_veto` into the
  Charter.
- **`elimination-rounds`:** escalation disabled, per ADR-0006.
- **Actor capability — remove inert dimensions.** `soft_skills` is parsed and never
  read; `archetype` is only name-checked and counted, never gates seating or
  reaches an agent (`src/capability.ts`). Remove both from the profile format,
  parser, tests and templates. Five dimensions become three: role tier, hard
  skills (required / excluded), model + knowledge cutoff — plus mandate.
- **`politik integrity` labels:** the detector stays; its finding kinds `vice` /
  `virtue` become `bad-faith` / `good-faith` (plain vocabulary).
- Fill every gap phase 1 found.
- **Distinctness test rule:** each protocol gets a test that runs the same
  scenario under it and under `majority-vote` and asserts a different outcome.
  `protocol lint` / CI fails a protocol with no such test. A protocol ships only
  with enforced rules and proof.

### Phase 4 — Dogfood every kept protocol

Unit tests prove a rule exists; a real session proves it holds. For **each of the
7 protocols**:

- Scaffold and open a real session with a real human owner through a harness
  (Claude Code) and at least two real agents seated with `politik run`.
- Drive a scenario designed to hit that protocol's distinguishing rule — e.g. a
  dissenting vote under `unanimous-vote`, an attempted vote under
  `single-decider`, one side refusing a result under `adversarial-review`, an
  elimination round, a panel vote-off, a goal reached under `scrum-agile`.
- Also hit the common surface: owner confirmation, escalation (or its refusal),
  misconduct report, close.
- Confirm the record (`politik log`, `git log`) reads in plain words throughout
  and the ledger records cost.
- Run one shared session across two clones (ADR-0011) under at least one protocol.
- Open a v0.5.0 session under the new build and act on it, including its sealed
  harness files calling old commands.
- Log every bug found; one fix commit each; re-run the affected scenario.

Output: a dogfood report per protocol appended to this plan (scenario, expected,
observed, bugs, fixes).

### Phase 5 — Documentation deep scan

Last, so the docs describe what shipped. Every markdown file: README,
POLITIK-ARCHITECTURE, RUNTIME, PROTOCOLS, EXECUTION, RESEARCH, CLAUDE.md,
`protocols/CONTRIBUTING.md`, everything under `docs/`.

- Check every documented command and flag against `politik --help`.
- Check every behavioural claim against the code that enforces it — remove or fix
  claims the engine does not back (the false vocabulary claim at
  `POLITIK-ARCHITECTURE.md:168`; PROTOCOLS.md's Nash/elimination claims flagged in
  ADR-0006; "nobody connected these pieces"-style novelty claims).
- Add what exists in code but is undocumented.
- README pitch rewritten: "translate to any industry vocabulary" is gone; the pitch
  is governance rules that measurably differ.
- New **ADR-0012** (plain vocabulary) and **ADR-0013** (protocol set, enforced
  modes, distinctness rule, three capability dimensions). Existing ADRs are
  history: add "superseded by" notes, do not rewrite.
- **POLITIK-ARCHITECTURE.md — approved by Steve for this scope**, following the
  ADR-0004 precedent: targeted in-place edits only, each authorised by ADR-0012 or
  ADR-0013, which list the exact sections changed and why. In scope: CANON terms,
  the false vocabulary claim (`:168`), five capability dimensions → three, protocol
  descriptions. Everything else stays word for word. Add an amendment log at the
  top ("Amended by ADR-0004, ADR-0012, ADR-0013"). The original disclosure stays
  preserved in git history and every deposited Zenodo version.
- **RESEARCH.md rewrite:**
  - cut the Human Flaw thesis, vice/virtue tables, Marx thesis, Soviet and Republic
    case studies, and "first ever" claims;
  - keep the Scrum baseline, reframed around `scrum-agile` without the vice
    narrative;
  - reframe groupthink as a question to test (do LLM committees herd, defer to
    authority, share blind spots — and which protocols reduce it?);
  - game theory: agents need explicit payoffs or Nash predictions are meaningless;
    fix table rows that describe behaviour rather than equilibria;
  - add a prior-work section (ChatDev, MetaGPT, AgentVerse, multi-agent debate,
    LLM repeated-game studies, LLM simulation of people) and state what differs;
  - protocol set is the 7 above; one vocabulary removes the wording confound.
- `docs/plans/virtues-and-vices.md` cites the Human Flaw thesis as its basis —
  re-anchor it on "the record is the defence against bad faith"; the shipped
  `politik integrity` detector stays, with plain labels.
- Capability profile docs (architecture, RUNTIME, CLAUDE.md `capability.ts`
  description, any actor examples) drop soft skills and archetypes.

### Release

v0.6.0 per the usual release flow — explicit "ship it" from Steve before tag,
publish, and the hand Zenodo deposit. PR description dumps to `<NAS>/temp/` per
phase PR.

---

## Open items

- `panel-review` and `scrum-agile` may be too thin after the audit — cut or extend
  (phase 1 decides, with Steve).
- `mode`: enforce as bundles, or remove from the format (phase 3, recommend enforce).
- Exact shape of the `adversarial-review` Charter field for the two sides.

---

## Phase 1 — Engine audit results

Traced every rule from protocol manifest → Charter (scaffold, `cli.ts:311`) →
enforcement point → test.

### Rule by rule

| Rule | Copied to Charter | Enforced | Tested | Verdict |
|---|---|---|---|---|
| `resolution: majority / supermajority / unanimity` | yes | `tallyDivision` (`cli.ts:1340`) | `division.test.ts` | **Real** |
| `exit: elimination` | yes | `cull` (`division.ts:203`) | `division.test.ts` | **Real** |
| `exit: division` | yes | nothing — `cull` returns `[]` for any policy but `elimination` | — | **Inert** (same as default) |
| `exit: none` | yes | nothing — no command checks it; `actor exit` / fire still work | — | **Inert** |
| `termination: last-standing` | yes | seal after a cull leaves one actor (`cli.ts:1383`) | `prorogation.test.ts` | **Real** |
| `termination: verdict` | yes | seal when a vote carries (`cli.ts:1392`) | `prorogation.test.ts` | **Real** |
| `termination: objective` | yes | nothing — it is the default (owner closes) | — | **Default**, not a rule |
| `immutable_charter` | **no** — read from the installed protocol file by name at act time (`cli.ts:949`, `:1002`) | refuses acts if CHARTER.md changed since opening | `immutable-charter.test.ts` | **Real but fragile** — see finding 3 |
| `no_escalation` → `session.escalation` | yes | `fileEscalation`, CLI, agent-turn (ADR-0006) | `escalation.test.ts` | **Real** |
| `domain_veto` | **no** — template hardcodes `[]` (`templates/parliamentary.ts:89`) | `actors.ts:382` enforces the Charter's copy | `actors.test.ts` (Charter path only) | **Bug** — protocol value never arrives |
| `record_mode` | n/a | only: squash rejected when `distributed` (`charter.ts:536`) | `charter.test.ts` | **Real, narrow**; `anchored` does nothing else |
| `mode` | n/a | SDK lint only (`protocol-sdk.ts:124`) | lint tests | **Inert** at runtime |
| `no_record` | n/a | SDK lint only | lint tests | **Inert** (ADR-0006, by design) |

### What each kept protocol really does today

| Protocol | Real rules beyond `majority-vote` | Inert rules it claims |
|---|---|---|
| `majority-vote` | — (baseline) | — |
| `unanimous-vote` | unanimity; seals at verdict | `exit: none` |
| `elimination-rounds` | elimination; last-standing; immutable Charter | `mode: darwinist` (and escalation left enabled) |
| `panel-review` | seals at first carried vote | `exit: division` (no vote-off exists), `domain_veto: [OPERATOR]` |
| `scrum-agile` | immutable Charter | `exit: none` |
| `adversarial-review` | immutable Charter | `mode: immutable` |
| `single-decider` | — | `mode: authoritarian` |

### Findings

1. **`exit: none` and `exit: division` do nothing.** `panel-review`'s defining rule
   ("members can be voted off") does not exist; nor does the "no exits" rule of
   `unanimous-vote` and `scrum-agile`. Build both: `none` refuses every exit
   except voluntary withdrawal and misconduct; `division` adds a vote-off motion.
2. **`scrum-agile` and `adversarial-review` are each `majority-vote` + a locked
   Charter**, and so identical to each other. `panel-review` is
   `majority-vote` + "close at first carried vote". All three need real rules
   (finding 1, the `adversarial-review` both-sides rule, and see open items) or
   they fail the distinctness rule.
3. **`immutable_charter` is looked up from the installed protocol file by name.**
   It is not copied into the Charter, contradicting ADR-0006/0007 ("the Charter is
   the runtime authority"). Two consequences: a protocol rename (this plan renames
   `scrum` → `scrum-agile`) silently **unlocks** every existing session, because
   the lookup returns null and the guard allows the act; and upgrading Politik can
   change an open session's rules. Fix: copy it into the Charter at scaffold like
   the other mechanics; keep a name-alias fallback for v0.5.0 sessions.
4. **`domain_veto` bug confirmed** — scaffold drops the protocol's value.
5. **`mode` and `no_record` are inert;** `record_mode: anchored` only permits
   squash. Phase 3 decides enforce-or-remove (recommend: `mode` removed from the
   format once each protocol's real rules are explicit Charter settings — the
   rules, not a label, define the protocol).
6. **`elimination-rounds` leaves appeals enabled** despite being Darwinist.
7. **No test proves any protocol differs from the default.** Rule tests exist
   per mechanic, not per protocol.

### Gaps phase 3 must build

- `exit: none` enforcement; `exit: division` vote-off motion.
- `single-decider`: owner enacts without a vote; vote commands refused; no appeals.
- `adversarial-review`: declared opposing sides; enact requires acceptance from both.
- Copy `immutable_charter` and `domain_veto` into the Charter at scaffold; alias
  fallback for old sessions.
- `elimination-rounds`: `no_escalation: true`.
- Remove `mode` (and `no_record`) from the protocol format, or enforce — decide
  with Steve.
- Per-protocol distinctness tests.

### Decision needed from Steve before phase 3

`scrum-agile`, `adversarial-review` and `panel-review` only become distinct once
the gaps above are built. Proposed real rules:

- `panel-review`: `exit: division` (vote-off) + close at verdict + the panel
  (OPERATOR) holds a veto — all three real after phase 3.
- `adversarial-review`: both-sides acceptance + locked Charter.
- `scrum-agile`: locked Charter + `exit: none` (real after phase 3) + close when
  the goal motion carries. Still thin; planning poker (secret simultaneous
  estimates) would make it genuinely Scrum, but CANON has no secret ballot.
