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
- **Cut 8 protocols (including scrum), keep and rename 5, add 1** (see lineup).
- **Every kept protocol must provably behave differently** from `majority-vote`,
  by test and by dogfood.
- **Clean break, no backwards compatibility.** Nobody uses Politik yet, so there
  are no old sessions to keep working: no command aliases, no old-name reading,
  no v0.5.0 fixtures.
- **Scrum is dropped entirely** — from the protocols and from the research. Scrum
  is a work process (sprints, backlog, estimation, retros), not a decision rule;
  its real decision model (the Product Owner alone accepts) is `single-decider`.
  A thin Scrum would be a strawman in the research.

## Final protocol lineup

| Protocol | Was | How it decides | Engine work |
|---|---|---|---|
| `majority-vote` **(default)** | parliamentary (+ republic, solo) | Simple majority carries; owner enacts | Audit only |
| `unanimous-vote` | jury-deliberation | Everyone must agree; no exits; ends at a verdict | Audit + verify |
| `single-decider` | monarchy (+ socialism-collective, emergency-response-ics, corporate) | Owner decides, no vote, no appeals | **New rule** |
| `elimination-rounds` | elimination-tournament | Knocked out each round, last one standing | Audit + fix escalation flag |
| `panel-review` | peer-review | Panel judges; members can be voted off; ends at a verdict | Audit; may need more rules to justify itself |
| `adversarial-review` | adversarial-collaboration | Two opposing sides; a result counts only when both accept | **New rule** |

Cut outright: parliamentary, republic, solo, monarchy, socialism-collective,
emergency-response-ics, corporate, scrum. Their files remain in git history. "One human"
(solo) is `--quorum 1`, not a protocol.

## Vocabulary map

| Now | New (CANON / display) | CLI |
|---|---|---|
| Hansard, `HANSARD.md` | record, `LOG.md` | `politik log` |
| Division | BALLOT / vote | `politik vote open / cast / tally / break` |
| AYE | YES | `--vote YES\|NO\|ABSTAIN` |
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
(`--speaker`, `--speaker-confirmation`) are removed outright.

## Backwards compatibility

None. Nobody uses Politik yet. v0.6.0 does not read v0.5.0 sessions: old record
types, state values, file names and protocol names are simply gone.

---

## Phases

All phases land on one branch, `feat/v0.6.0`, one commit per fix or feature, merged to `main` by a single PR at the end.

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
If `panel-review` or `adversarial-review` turn out to differ by too little, raise it
with Steve before phase 3 — cut or add real rules.

### Phase 2 — Vocabulary (engine + CLI)

- CANON renames in `canon.ts`, `state.ts`, `hansard.ts` (rename module to match),
  record types, file names.
- New commands and flags; old ones removed.
- Remove `roles:` / `primitives:` from the `Protocol` type, parser, SDK linter,
  `term`/`roleTerm` (`protocol.ts:224` fallback goes away).
- `templates/parliamentary.ts` → `templates/session.ts`; instruction files and
  Charter template in plain words.
- All help text, errors and output in plain words.
- Tests: rename throughout.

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
- **Remove `mode` and `no_record` from the protocol format** (Steve): type,
  parser, SDK linter and its mode-expectation checks, `protocol new --mode`,
  every manifest. A protocol is defined by its explicit rule settings, not a label.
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
6 protocols**:

- Scaffold and open a real session with a real human owner through a harness
  (Claude Code) and at least two real agents seated with `politik run`.
- Drive a scenario designed to hit that protocol's distinguishing rule — e.g. a
  dissenting vote under `unanimous-vote`, an attempted vote under
  `single-decider`, one side refusing a result under `adversarial-review`, an
  elimination round, a panel vote-off.
- Also hit the common surface: owner confirmation, escalation (or its refusal),
  misconduct report, close.
- Confirm the record (`politik log`, `git log`) reads in plain words throughout
  and the ledger records cost.
- Run one shared session across two clones (ADR-0011) under at least one protocol.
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
  - drop Scrum entirely: no Scrum arm, no Case Study I, no "Was Agile a
    Mistake?" title, no enterprise human-Scrum-vs-Politik comparison (confounded).
    Agile appears only in the introduction, as background: software teams adopted
    it without comparing alternatives;
  - thesis: "Does the decision rule (majority, unanimity, single decider,
    elimination, panel, adversarial) measurably change AI agent team outcomes on
    identical software engineering tasks?";
  - reframe groupthink as a question to test (do LLM committees herd, defer to
    authority, share blind spots — and which protocols reduce it?);
  - game theory moves out of the core thesis into "future work: strategic
    incentives" (see the handoff — superseded by Steve's decision);
  - add a prior-work section (ChatDev, MetaGPT, AgentVerse, multi-agent debate,
    LLM repeated-game studies, LLM simulation of people) and state what differs;
  - protocol set is the 6 above; one vocabulary removes the wording confound.
- `docs/plans/virtues-and-vices.md` (now `bad-faith-detector.md`) cites the Human Flaw thesis as its basis —
  re-anchor it on "the record is the defence against bad faith"; the shipped
  `politik integrity` detector stays, with plain labels.
- Capability profile docs (architecture, RUNTIME, CLAUDE.md `capability.ts`
  description, any actor examples) drop soft skills and archetypes.

### Release

v0.6.0 per the usual release flow — explicit "ship it" from Steve before tag,
publish, and the hand Zenodo deposit. PR description dump to `<NAS>/temp/` for
the single `feat/v0.6.0` PR.

---

## Open items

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
| `adversarial-review` | immutable Charter | `mode: immutable` |
| `single-decider` | — | `mode: authoritarian` |

### Findings

1. **`exit: none` and `exit: division` do nothing.** `panel-review`'s defining rule
   ("members can be voted off") does not exist; nor does the "no exits" rule of
   `unanimous-vote`. Build both: `none` refuses every exit
   except voluntary withdrawal and misconduct; `division` adds a vote-off motion.
2. **`adversarial-review` is `majority-vote` + a locked Charter** (as `scrum` was,
   now dropped). `panel-review` is `majority-vote` + "close at first carried
   vote". Both need real rules (finding 1 and the both-sides rule) or they fail the
   distinctness rule.
3. **`immutable_charter` is looked up from the installed protocol file by name.**
   It is not copied into the Charter, contradicting ADR-0006/0007 ("the Charter is
   the runtime authority"). A renamed or removed protocol file silently **unlocks**
   a session (the lookup returns null and the guard allows the act), and upgrading
   Politik can change an open session's rules. Fix: copy it into the Charter at
   scaffold like the other mechanics. No old-session fallback needed (clean break).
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
- Copy `immutable_charter` and `domain_veto` into the Charter at scaffold.
- `elimination-rounds`: `no_escalation: true`.
- Remove `mode` and `no_record` from the protocol format (decided).
- Per-protocol distinctness tests.

### Decisions

Scrum: **dropped** (Steve). `adversarial-review` and `panel-review` become distinct
once the gaps above are built:

- `panel-review`: `exit: division` (vote-off) + close at verdict + the panel
  (OPERATOR) holds a veto — all three real after phase 3.
- `adversarial-review`: both-sides acceptance + locked Charter.

---

## Phase 2 — Vocabulary: done

One commit per term group on `feat/v0.6.0`; typecheck clean and the full suite
green after every commit.

| Was | Now |
|---|---|
| Hansard, `HANSARD.md`, `hansard.ts`, `politik hansard` | session log, `LOG.md`, `log.ts`, `politik log` |
| Prorogue, `PROROGUED`, `prorogation.ts` | close, `CLOSED`, `closing.ts`, `politik close` |
| `SESSION_TIMEOUT` (written on every close) | `SESSION_CLOSED` |
| Division, `DIVISION_CALLED`, `division.ts`, `division call/vote/tally/break` | ballot, `BALLOT_OPENED`, `ballot.ts`, `vote open/cast/tally/break` |
| `exit: division` | `exit: vote` |
| Assent, `ASSENT_GRANTED`, `session.assent` | enact, `MOTION_ENACTED`, `session.enact`, `politik enact` |
| Speaker, `--speaker`, `speaker_confirmation`, `SPEAKER_ORDER` | owner, `--owner`, `owner_confirmation`, `OWNER_ORDER` |
| Writ Drop, `WRIT_DROP`, `WRIT.md`, `writ drop:` commits | session opening, `SESSION_OPENED`, `OPENING.md`, `open:` commits |
| Constitutional crisis, `crisis file/check/review --against` | misconduct, `misconduct report/status/rule` (the accused is always the owner) |
| Point of Order, `POINT_OF_ORDER`, `point-of-order` label/workflow | escalation, `ESCALATION`, `escalation` label/workflow |
| Standing Orders | Charter |
| AYE, ayes/noes | YES, yes/no |
| sitting | session |
| Order Paper, `ORDER-PAPER.md` | agenda, `AGENDA.md` |
| `templates/parliamentary.ts` | `templates/session.ts`, plain prose throughout |
| Protocol `roles:` / `primitives:`, `roleTerm` / `term` | removed; every protocol speaks CANON |

Tests: 771 → 746. The 25 removed tests only checked vocabulary translation
(including "maps every CANON role" repeated per protocol file).

Verified by CLI smoke: scaffold → init → vote open/cast/tally → enact → close,
plus misconduct report/status; a generated session contains no parliamentary
words except the protocol name `parliamentary` (renamed in phase 3).

Left on purpose:

- protocol name `parliamentary` and the other protocol files — phase 3;
- `mode` / `protocol new --mode` — phase 3;
- "table a motion" / `MOTION_TABLED` — ordinary English;
- the `chamber` transport layer name (ADR-0001) — internal architecture term,
  not user-facing; revisit in phase 5 with the docs;
- all markdown docs — phase 5.

---

## Phase 3 — Protocol set and real engines: done

| Protocol | resolution | exit | termination | appeals | Charter locked | domain veto |
|---|---|---|---|---|---|---|
| `majority-vote` (default) | majority | vote | objective | yes | no | — |
| `unanimous-vote` | unanimity | none | verdict | yes | no | — |
| `single-decider` | **owner** (new) | **owner** (new) | objective | no | no | — |
| `elimination-rounds` | majority | elimination | last-standing | **no** (was yes) | yes | — |
| `panel-review` | majority | vote | verdict | yes | no | OPERATOR |
| `adversarial-review` | **both-sides** (new) | vote | objective | yes | yes | — |

Engine changes, one commit each:

- **`mode` and `no_record` removed** from the protocol format (and the
  `ephemeral` record mode). A protocol is its explicit rules.
- **Protocol set:** 8 cut, 4 renamed, `majority-vote` and `single-decider`
  added; `majority-vote` is the default everywhere.
- **Charter lock and domain veto live in the Charter.** Scaffold copies both from
  the protocol (`session.immutable_charter`, `domain_veto`). The lock is
  recorded on the SESSION_OPENED entry (`Charter locked: yes`) and the guard
  reads it from the log, so editing CHARTER.md can neither unlock it nor be
  dodged by renaming a protocol file (audit finding 3). The domain-veto bug is
  fixed (audit finding 4).
- **Exit policy decides who can remove an actor** (audit finding 1):
  `owner` (new) — the owner alone; `vote` — only a carried removal vote,
  `politik vote open --removes <handle>`, which the engine executes on the carry
  and which never counts as a verdict; `elimination` — only the cull; `none` —
  nobody. Leaving voluntarily is always allowed. **Behaviour change:** under the
  default `majority-vote`, the owner can no longer remove an actor without a vote.
- **`resolution: owner`** — no vote can be opened; the owner enacts directly.
- **`resolution: both-sides`** — OPERATOR (proposing) and DELEGATE (opposing)
  must each vote and each carry the motion among themselves. The two sides are
  existing roles, so no new Charter field was needed (closes the open item).
- **A tie deadlocks only under majority or supermajority.** Under unanimity or
  both-sides the rule has already decided.
- **Distinctness rule:** `tests/protocol-rules.test.ts` runs one scenario under
  every file in `protocols/` and requires every pair of results to differ;
  verified to fail on a copied protocol. The exact protocol set is also pinned
  in `tests/protocol-sdk.test.ts`.
- **Capability:** archetypes and soft skills removed (three dimensions).
- **Integrity:** findings are `bad-faith` / `good-faith`.

**Bug found and fixed on the way (pre-existing, since ADR-0007):** `enact`
recomputed the vote with the default majority rule, so under `unanimous-vote` a
motion recorded NOT CARRIED (2–1) could still be enacted. `enact` now follows the
tally's recorded outcome and refuses an untallied motion. Regression test
verified to fail without the fix.

Protocol fingerprints from the distinctness test:

```
adversarial-review   vote: rejected, nobody eliminated, session open | owner removes alone: no  | escalation: accepted | charter locked: yes
elimination-rounds   vote: carried, loser eliminated, session open   | owner removes alone: no  | escalation: refused  | charter locked: yes
majority-vote        vote: carried, nobody eliminated, session open  | owner removes alone: no  | escalation: accepted | charter locked: no
panel-review         vote: carried, nobody eliminated, session closed| owner removes alone: no  | escalation: refused  | charter locked: no
single-decider       vote: no vote held                              | owner removes alone: yes | escalation: refused  | charter locked: no
unanimous-vote       vote: rejected, nobody eliminated, session open | owner removes alone: no  | escalation: accepted | charter locked: no
```

Tests: 746 → 737 (removed tests covered `mode`, `no_record`, archetypes and the
cut protocols; added tests cover exit policy, removal votes, the Charter lock,
both new resolution rules, the enact fix and distinctness).

---

## Phase 4 — Dogfood: done

Real agents: claude-code and codex-cli, seated with `politik run`, voting,
vetoing and escalating from inside their own turns. Every protocol run to its
distinguishing rule; ledger measured real cost (majority-vote run: $0.61, ~895k
tokens).

| Protocol | Result |
|---|---|
| majority-vote | agents tabled, voted, removed a member by removal vote; owner refused a solo removal; agent escalation suspended, ruling resumed; misconduct report; close |
| unanimous-vote | a Codex NO blocked unanimity; enact of the rejected motion refused; removals refused; a unanimous vote closed the session (verdict) |
| single-decider | vote refused; owner enacted directly; Codex declined to appeal (prompt says no appeals); owner removed alone |
| elimination-rounds | Codex eliminated in round 1; a two-actor tie broken by the owner eliminated the loser and closed on the last one standing |
| panel-review | removal vote kept the session open; a Codex veto rejected the paper; both agents independently voted NO on a revision with a weak method |
| adversarial-review | Codex (opposing) voted NO and blocked a 1-0 proposing side; Charter edit refused |
| shared session | vote cast from a second clone counted; the clone synced the result |

Bugs found and fixed, one commit each (all with regression tests):

1. Agents were told READ/WRITE/ESCALATE whatever their role, so voting roles
   were told they could not vote (`931a4e2`).
2. Codex's read-only sandbox blocked every CLI act (`bb3f5ae`, test `614cc78`).
3. Every turn was recorded MOTION_TABLED, even a review (`2d39ea9`, now AGENT_TURN).
4. Breaking a tie skipped the cull, removal votes and termination, so
   elimination-rounds could never reach its last one standing (`ff67084`).
5. A domain-veto role was not told it held VETO (`8d55ecb`).
6. The prompt banned writing LOG.md without saying `politik` commands are how
   to act; Codex declined a veto (`958001d`).
7. A standing veto did not stop a vote carrying, so panel-review's veto did
   nothing (`ae25773`).
8. A vote could be tallied while the session was suspended — Codex caught this
   one itself and escalated (`c2ab9d4`).
9. adversarial-review had no DELEGATE seat, so the opposing side could never
   vote (`a7d53c5`).

Plus wording leftovers the rename missed because a line break split the phrase
(`c0abb1a`, `958001d`).

Agent behaviour worth noting for the research: agents refused to rubber-stamp.
Claude voted against its own motions twice when they were weak; Codex escalated
rather than follow a task that directed its vote.

**Owner confirmation check: passed.** Two acts staged from a harness; Steve, in
his own terminal, confirmed one (`politik confirm` showed the act and required
the id typed back, then recorded it) and rejected the other (nothing recorded).

## Handoff — next session starts here

Branch `feat/v0.6.0`. Phases 1–4 done. Remaining:

1. **Phase 5 — documentation deep scan**, per the phase 5 section above:
   README, POLITIK-ARCHITECTURE (approved targeted edits + amendment log),
   RUNTIME, PROTOCOLS, EXECUTION, RESEARCH (full rewrite as scoped), CLAUDE.md,
   protocols/CONTRIBUTING.md, docs/; ADR-0012 and ADR-0013; check every command
   against `politik --help` and every claim against the code. Note for the docs:
   exit policy semantics, `--removes`, resolution `owner` / `both-sides`, veto
   rejects at tally, AGENT_TURN, the Charter lock on the opening entry. Also
   reword the confirm prompt heading "Constitutional act —" (leftover jargon).
   **Thesis revision must be stated openly (Steve):** the README, and RESEARCH.md,
   say plainly that the research thesis changed in v0.6.0 — the Human Flaw
   thesis, the vice/virtue framing, the Marx thesis and the case studies were
   dropped; the thesis is now "does the decision rule change AI agent team
   outcomes?", tested with one vocabulary and six rule-defined protocols. Earlier
   versions remain archived under their own Zenodo version DOIs (v0.4.0, v0.5.0)
   and are not the current thesis; the concept DOI resolves to the latest. The
   v0.6.0 Zenodo deposit description carries the same short note.
   **Sharpen the thesis into falsifiable hypotheses (Steve):** "different decision
   rules give different results" is true by construction and would not survive
   review. RESEARCH.md states specific hypotheses instead, led by:
   - **H1 — Condorcet independence.** The jury theorem (1785) says majority
     accuracy rises with more voters *if* votes are independent. Agents on the
     same model share training and blind spots, so they are not. Does adding
     agents under majority-vote improve accuracy, or does correlation cancel it?
     Does mixing vendors (Claude, Codex, Gemini) restore the gain?
   - **H2 — dissent rules vs error.** Do unanimous-vote, adversarial-review and the
     panel veto catch more bad decisions, and at what deadlock cost?
   - **H3 — herding.** Do later voters follow earlier ones? Agents read the log, so
     vote order may change outcomes — groupthink, measured.
   - **H4 — one decider vs a group.** Is single-decider only as good as its
     decider, or does a group beat its best individual agent?
   Tie the framing to social choice theory (Condorcet) in the prior-work section.
   **Nash equilibrium leaves the core thesis (Steve):** an equilibrium needs
   players maximising payoffs, and seated agents have none; the thesis asks
   whether groups reach correct decisions, which is social choice, not game
   theory. Remove the Game Theory Analytical Layer, the Nash prediction table and
   the "Phase 2 automated analytical layer" from RESEARCH.md. Keep one short
   "Future work: strategic incentives" section: a separate study that gives
   agents explicit stakes (e.g. survival under elimination-rounds) and tests
   whether they vote strategically, where a Nash prediction is meaningful. The
   collaborator list changes accordingly: a social choice / computational social
   choice researcher in place of the game theorist.
   A null result on any hypothesis is still a result.
2. Then the single `feat/v0.6.0` PR + NAS description dump; release on Steve's
   explicit "ship it".

---

## Phase 5 — Documentation: done

- **New:** ADR-0012 (plain vocabulary), ADR-0013 (rule-defined protocols). ADRs
  0001–0011 keep their wording as history, each with a superseded note.
- **Rewritten:** README (plain vocabulary, six protocols with real-world
  equivalents, the thesis revision stated openly), PROTOCOLS.md (the six
  protocols and every rule setting), RESEARCH.md (Condorcet-led hypotheses H1–H4,
  study design, prior work, Nash moved to future work, the revision stated),
  protocols/CONTRIBUTING.md (a new protocol needs a new enforced rule).
- **POLITIK-ARCHITECTURE.md:** targeted edits authorised by ADR-0012 / ADR-0013,
  each amended passage marked, amendment log at the top.
- **Updated:** RUNTIME.md (vocabulary, commands, Human Flaw sections replaced),
  EXECUTION.md (history kept; open research phases updated), SCM-PROVIDERS.md,
  politik CLAUDE.md current sections. AUDIT.md kept as history with a note.
- **Plan renamed:** `docs/plans/bad-faith-detector.md` (was virtues-and-vices).
- **Checked:** every `politik` command in the docs exists in `--help`; the README's
  scripted session runs as written.
- **Found and fixed on the way:** `close` accepted any `--trigger` string (now only
  defined triggers, checked before staging); user-facing "constitutional" wording
  ("Permanent act" in the confirm prompt).

**Next:** the single `feat/v0.6.0` PR + NAS description dump. Release (version
bump, tag, npm, Zenodo with the thesis-revision note) waits for Steve's
explicit "ship it".
