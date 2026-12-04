# POLITIK — PROTOCOLS

**Attribution:** Steve Krisjanovs, Cordfuse

A protocol is a set of rules: how a vote decides, who can remove an actor, when the
session ends, whether appeals are allowed, whether the Charter is locked, and which
roles hold a veto. Every protocol uses the same plain vocabulary (ADR-0012), so a
protocol is its rules and nothing else (ADR-0013).

Six protocols ship in `protocols/`. A test (`tests/protocol-rules.test.ts`) runs one
scenario under every file there and fails if any two behave alike.

---

## The six protocols

| Protocol | resolution | exit | termination | appeals | Charter locked | domain veto |
|---|---|---|---|---|---|---|
| `majority-vote` (default) | majority | vote | objective | yes | no | — |
| `unanimous-vote` | unanimity | none | verdict | yes | no | — |
| `single-decider` | owner | owner | objective | no | no | — |
| `elimination-rounds` | majority | elimination | last-standing | no | yes | — |
| `panel-review` | majority | vote | verdict | yes | no | OPERATOR |
| `adversarial-review` | both-sides | vote | objective | yes | yes | — |

### `majority-vote` — the default

A simple majority of votes cast carries a motion; the owner enacts it. A member is
removed only by a carried removal vote. Escalations are allowed and the Charter can
be amended. Every other protocol is described by how it differs from this one.

*Like:* committees, boards of directors, open-source projects where a maintainer
merges what the team approves.

### `unanimous-vote` — everyone must agree

A motion carries only if every vote cast is YES. Nobody can be removed. The session
closes the moment a motion carries: a verdict has been reached.

*Like:* criminal juries, consensus decision-making.

### `single-decider` — the owner decides

No vote can be opened. The owner decides by enacting a motion directly, removes
actors alone, and there are no appeals.

*Like:* Scrum's Product Owner, a "benevolent dictator" open-source maintainer, an
incident commander.

### `elimination-rounds` — last one standing

The losing side of every vote is eliminated; abstainers survive; a tie deadlocks for
the owner to break, and the broken tie eliminates too. The session closes when one
actor remains. The Charter is locked and there are no appeals: a result stands.

*Like:* single-elimination tournaments, exhaustive ballots.

### `panel-review` — a panel judges the work

A majority of the panel carries a motion. Panel members (OPERATOR) hold a veto: a
standing veto rejects the motion whatever the votes. Members can be voted off; a
removal vote never counts as the verdict. The session closes at the first carried
motion.

*Like:* academic peer review, grant panels, required code reviewers.

### `adversarial-review` — two opposing sides

OPERATOR actors propose; DELEGATE actors oppose. A motion carries only when both
sides vote and each side carries it by a majority of its own votes — neither side
can win by outnumbering the other. The Charter is locked once the session opens, so
neither side can change the rules after seeing a result. The scaffolded Charter
seats a DELEGATE constituency for the opposing side.

*Like:* adversarial collaboration in science, bilateral negotiation.

---

## The rules a protocol sets

A protocol manifest declares these; `politik scaffold --protocol <name>` copies them
into the Charter, and the engine enforces the Charter's copy.

### `mechanics.resolution` — how a vote decides

| Value | A motion carries when |
|---|---|
| `majority` | YES outnumbers NO |
| `supermajority` | YES is at least two-thirds of decisive votes |
| `unanimity` | every vote cast is YES |
| `owner` | no vote is held; the owner enacts directly |
| `both-sides` | OPERATOR and DELEGATE each vote and each carry it among themselves |

Quorum (`session.quorum`) counts votes cast; abstentions do not count. A tie
deadlocks — suspending the session for the owner's casting vote — only under
`majority` and `supermajority`. A standing veto rejects the motion.

### `mechanics.exit` — who can remove an actor

| Value | Who can remove an actor |
|---|---|
| `owner` | the owner, alone |
| `vote` | only a carried removal vote: `politik vote open --motion <id> --removes <handle>`; the engine removes the actor when it carries |
| `elimination` | only the cull after each vote (the losing side) |
| `none` | nobody |

Under every value, an actor may leave voluntarily. The owner can never be removed
from inside the session — report misconduct instead.

### `mechanics.termination` — when the session ends on its own

| Value | The session closes when |
|---|---|
| `objective` | the owner closes it, or a configured ceiling is hit |
| `verdict` | a motion carries (a removal vote is not a verdict) |
| `last-standing` | one seated actor remains after an elimination |

### Flags

- `no_escalation: true` — no appeals: `politik escalate` is refused, and agents are
  told so.
- `immutable_charter: true` — the Charter is locked when the session opens. The lock
  and the Charter's fingerprint are recorded on the opening log entry; any later
  edit to `CHARTER.md` refuses governance acts (closing still works).
- `domain_veto: [ROLE, …]` — those roles may veto a motion, and agents in them are
  told they hold VETO.
- `record_mode: distributed | anchored` — `distributed` forbids squash merges, which
  would destroy per-commit attribution.

---

## Matches

Competitive sessions can also run 1v1 contests on the `MATCH` primitive (ADR-0009),
which a vote cannot model: `politik pair --format swiss|round-robin|single-elim`
pairs a round, `politik match report` settles a result, `politik standings` scores
the field from the log.

---

## Writing a protocol

`politik protocol new <name>` writes a skeleton; `politik protocol lint` checks it.
A new protocol must behave differently from every shipped one — the distinctness
test will fail otherwise — so it needs a rule the engine enforces, not a new name.
See [protocols/CONTRIBUTING.md](protocols/CONTRIBUTING.md).

---

## Not shipped

Removed in v0.6.0 (ADR-0013): parliamentary, republic and solo (identical to the
default), monarchy, socialism-collective, emergency-response-ics and corporate (the
default plus squash merges — their "authoritarian" mode was never enforced), and
scrum (a work process, not a decision rule; its decision model is `single-decider`).
"One human" is `--quorum 1`, not a protocol.
