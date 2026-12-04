# ADR-0013 — Rule-Defined Protocols

**Attribution:** Steve Krisjanovs, Cordfuse

**Status:** Accepted — built (v0.6.0). Supersedes the protocol library in
PROTOCOLS.md, the `mode` field of ADR-0006, and the capability dimensions in
POLITIK-ARCHITECTURE.md § Actor Capability Profile.

---

## Context

With vocabulary gone (ADR-0012), a protocol is only its rule settings. Compared on
those, the twelve shipped protocols collapsed: parliamentary, republic and solo
were identical; monarchy, socialism-collective, emergency-response-ics and
corporate were the default plus squash merges. An engine audit found more:

- `mode` (constitutional / authoritarian / darwinist) had no runtime effect — only
  the SDK linter read it. "Authoritarian" protocols still voted.
- `exit: division` and `exit: none` did nothing.
- `domain_veto` never reached the Charter: the template hardcoded `[]`.
- `immutable_charter` was looked up from the installed protocol file by name, so
  renaming a protocol file silently unlocked every session using it.
- No test proved any protocol behaved differently from the default.
- Scrum is a work process (sprints, backlog, estimation), not a decision rule; a
  thin version would be a strawman in the research.

## Decision

**A protocol ships only if its rules are enforced and a test proves it behaves
differently from every other protocol.**

### The protocol set

| Protocol | resolution | exit | termination | appeals | Charter locked | domain veto |
|---|---|---|---|---|---|---|
| `majority-vote` (default) | majority | vote | objective | yes | no | — |
| `unanimous-vote` | unanimity | none | verdict | yes | no | — |
| `single-decider` | owner | owner | objective | no | no | — |
| `elimination-rounds` | majority | elimination | last-standing | no | yes | — |
| `panel-review` | majority | vote | verdict | yes | no | OPERATOR |
| `adversarial-review` | both-sides | vote | objective | yes | yes | — |

Cut: parliamentary, republic, solo, monarchy, socialism-collective,
emergency-response-ics, corporate, scrum. "One human" is `--quorum 1`.

### Rules

- **Resolution** (how a vote decides): `majority`, `supermajority`, `unanimity`,
  and two new rules. `owner`: no vote can be opened; the owner decides by enacting
  a motion directly. `both-sides`: OPERATOR actors propose and DELEGATE actors
  oppose; a motion carries only if each side votes and carries it by a majority of
  its own votes.
- **Exit** (who can remove an actor): `owner` — the owner alone; `vote` — only a
  carried removal vote (`politik vote open --removes <handle>`), executed by the
  engine on the carry and never counted as a verdict; `elimination` — only the cull
  after each vote; `none` — nobody. Leaving voluntarily is always allowed.
- **A standing veto rejects the motion** at tally. A vetoed tie is not a deadlock.
- **A tie deadlocks only under majority or supermajority.**
- **Breaking a tie** triggers the same effects as a tally: cull, removal vote,
  termination.
- **The Charter lock and domain veto live in the Charter**
  (`session.immutable_charter`, `domain_veto`), copied from the protocol at
  scaffold. The lock is recorded on the SESSION_OPENED entry and enforced from the
  log, so editing CHARTER.md cannot unlock it.
- **`mode` and `no_record` are removed** from the protocol format, with the
  `ephemeral` record mode.
- **Distinctness test:** `tests/protocol-rules.test.ts` runs one scenario under
  every file in `protocols/` and fails if any two produce the same result.

### Actor capability

> **Superseded by ADR-0014 (v0.6.2):** actor profiles and the capability check are
> removed; an actor's harness and model are fixed at hire and recorded in the log.

Archetypes and soft skills are removed: neither gated seating nor reached an agent.
Three dimensions remain — role tier, hard skills, model and knowledge cutoff —
plus mandate.

### Agent turns

- An agent is told its handle (v0.6.1), so it can pass the right `--actor` when it acts.
- An agent is told its role's verbs (`ROLE_VERBS`), plus VETO where the Charter
  gives its role a domain veto, minus ESCALATE where appeals are off.
- A turn that touched only the record is `AGENT_TURN`, not `MOTION_TABLED`.

## Consequences

- Every shipped protocol behaves differently, verified with real agents
  (claude-code, codex-cli) and by the distinctness test.
- Under the default protocol the owner can no longer remove an actor without a
  vote. `elimination-rounds` no longer allows appeals.
- Adding a protocol means adding rules the engine enforces, not words.
