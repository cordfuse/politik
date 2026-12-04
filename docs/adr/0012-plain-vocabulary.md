# ADR-0012 — One Plain Vocabulary

**Attribution:** Steve Krisjanovs, Cordfuse

**Status:** Accepted — built (v0.6.0). Supersedes the vocabulary-translation half of
POLITIK-ARCHITECTURE.md § Protocols and every ADR that names a parliamentary term.

---

## Context

Politik's engine, CLI, help text and documents spoke parliamentary English —
Hansard, Division, Assent, Prorogue, Speaker, Writ Drop, Standing Orders, Point of
Order, Order Paper — whichever protocol a session ran, and parliamentary was the
default protocol. A developer could not read it. POLITIK-ARCHITECTURE.md claimed
the opposite: that every CANON term was "immediately readable by a developer with
no political science background".

Protocols translated part of that vocabulary into their own industry words through
`roles:` and `primitives:` maps. Two problems followed:

1. **The translation was partial.** Any term a protocol left unmapped fell back to
   the CANON term, which was itself parliamentary.
2. **Vocabulary contaminates the research.** Protocol words reach the agents'
   prompts. An agent told to grant "Royal Assent" may behave differently from one
   told to mark work "Accepted as Done". A cross-protocol comparison would then
   measure wording as well as governance.

Nobody uses Politik yet, so a breaking change costs nothing.

## Decision

**Every protocol speaks one plain vocabulary. A protocol is its rules, nothing else.**

| Was | Now |
|---|---|
| Hansard, `HANSARD.md`, `politik hansard` | session log, `LOG.md`, `politik log` |
| Division, `DIVISION_CALLED`, `division call/vote/tally/break` | ballot, `BALLOT_OPENED`, `vote open/cast/tally/break` |
| AYE | YES |
| Assent, `ASSENT_GRANTED`, `session.assent` | enact, `MOTION_ENACTED`, `session.enact`, `politik enact` |
| Prorogue, `PROROGUED`, `politik prorogue` | close, `CLOSED`, `politik close` |
| `SESSION_TIMEOUT` (written on every close) | `SESSION_CLOSED` |
| Speaker, `--speaker`, `speaker_confirmation` | owner, `--owner`, `owner_confirmation` |
| Writ Drop, `WRIT_DROP`, `WRIT.md`, `writ drop:` commits | session opening, `SESSION_OPENED`, `OPENING.md`, `open:` commits |
| Constitutional crisis, `crisis file/check/review` | misconduct, `misconduct report/status/rule` |
| Point of Order, `POINT_OF_ORDER` | escalation, `ESCALATION` |
| Standing Orders | Charter |
| sitting | session |
| Order Paper, `ORDER-PAPER.md` | agenda, `AGENDA.md` |

- Protocol manifests lose `roles:` and `primitives:`; `roleTerm` and `term` are gone.
  Roles are AUTHORITY, DELEGATE, OPERATOR, MEMBER and OBSERVER everywhere.
- `misconduct report` takes no `--against`: the accused is always the owner, read
  from the session opening.
- The scaffold templates (`src/templates/session.ts`) are plain prose.
- `politik integrity` findings are `bad-faith` / `good-faith`, not vice / virtue.

**No backwards compatibility.** The old commands, flags, record types, state values
and file names are removed outright, with no aliases.

## Consequences

- A developer reads every command, file and log entry without a glossary.
- Cross-protocol studies vary the rules and nothing else.
- Earlier ADRs are history: they keep their parliamentary terms and carry a
  "terminology superseded by ADR-0012" note.
- POLITIK-ARCHITECTURE.md is amended in place, by this ADR, for CANON terms and the
  false readability claim.
