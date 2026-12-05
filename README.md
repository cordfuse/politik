# Politik

[![DOI](https://img.shields.io/badge/DOI-10.5281%2Fzenodo.19490358-blue)](https://doi.org/10.5281/zenodo.19490358)
[![License](https://img.shields.io/badge/license-MIT-green)](LICENSE)

**A governed multi-agent framework built on git.**

Teams of AI agents — and the people working with them — make decisions under a
written rulebook. Every decision is recorded, attributed and costed. A human owner
has the final say. The git repository is the session.

---

## The problem

Multi-agent AI coordination today is:

- **Ungoverned** — agents act without rules, quorum or accountability
- **Unrecorded** — no permanent record of who decided what, and why
- **Uncosted** — no per-decision account of time, tokens or dollars
- **Single-machine** — no way for agents and people on different machines to share a session
- **Human-absent** — humans watch; they do not decide

## What Politik does

- A **human owner** sets the rules and makes the final calls, working through
  whichever AI harness they already use — Claude Code, Codex, agy, opencode — and
  confirming every permanent act themselves.
- **Agents** are stateless CLI workers: seated for one turn, then disposed.
- A **git repository is the session** — rules, log, state and history in one.
- **Six protocols**, each a different decision rule the engine enforces (below).
- **A permanent log** of every act, and a **ledger** of what each act cost.
- **Shared sessions** through any git remote, with no manual merging.
- **Nested sessions** — an Org → Team → Ticket tree in one repository.
- **No new infrastructure** — git already built it.

---

## Install

Politik runs on Node 20+ with no build step (TypeScript, run directly via `tsx`).
Requires git.

```sh
npm install -g @cordfuse/politik
politik doctor        # can this host run a session, and with which agents?
```

Or run without installing: `npx @cordfuse/politik doctor`.

From source:

```sh
git clone git@github.com:cordfuse/politik.git
cd politik && npm install
node bin/politik.js doctor
```

## A first session

**Bring your own AI harness** (ADR-0010). Create the folder, open your harness in
it, and talk to it in plain language:

```sh
politik new q4-planning
cd q4-planning
claude                    # or codex, agy, opencode…
```

The harness walks you through choosing a protocol, editing the Charter (the
session's rules) and opening the session, then turns your requests into `politik`
commands. Reading is free; permanent acts are not. `enact`, `rule` and `close`
requested by a harness or a script are **staged**, and only you can carry them
out, in your own terminal:

```sh
politik pending                 # what is waiting for you
politik confirm enact-3f9a2c    # shows the act, asks you to type its id, then records it
politik reject  enact-3f9a2c    # or discard it
```

Every commit records how it was requested, and for a confirmed act, that the owner
confirmed it. The session's instruction files are sealed when it opens: if an agent
rewrites them, governance stops until they are restored.

### Sharing a session across machines

A session can be shared through any git remote — GitHub, a NAS, anything git can
reach (ADR-0011):

```sh
politik remote git@github.com:acme/q4-planning.git                # the owner shares it
politik join   git@github.com:acme/q4-planning.git q4 --as ada    # someone else joins
```

Every act fetches the latest log first and pushes after; if someone else acted in
between, Politik replays the act on top of theirs, so the log never needs a manual
merge. Offline, governance refuses and reads still work. Staged acts are shared
too, and only the seat an act names can confirm it. For proof rather than names,
set `signed_confirmations: required` in the Charter.

### By hand, or from a script

Every command is a git commit; `git log` in the session directory is the history.

```sh
politik scaffold --dir ./s --quorum 2                      # write a Charter to edit
politik init     --dir ./s --charter ./s/CHARTER.md --owner you
politik vote open  --dir ./s --motion adopt-standard --actor you --role AUTHORITY
politik vote cast  --dir ./s --motion adopt-standard --actor member-1 --role MEMBER --vote YES
politik vote cast  --dir ./s --motion adopt-standard --actor member-2 --role MEMBER --vote YES
politik vote tally --dir ./s --motion adopt-standard            # → Motion CARRIED
politik enact      --dir ./s --motion adopt-standard --actor you --role AUTHORITY
politik log        --dir ./s                               # every act so far
politik close      --dir ./s --actor you --role AUTHORITY
```

Run at your own terminal, `enact` asks you to type `enact` to confirm. For a fully
scripted session (CI, tests), scaffold with `--owner-confirmation off` — the
setting lives in the Charter, which is sealed when the session opens, so it cannot
be switched off later.

Seat a real agent to do the work. Hire it with its harness (the CLI it runs on)
and model — both are recorded in the log and cannot change while it holds the
seat — then give it a turn:

```sh
politik actor hire --dir ./s --subject op-1 --seat OPERATOR \
  --harness claude-code --model claude-opus-5-5 --actor you --role AUTHORITY
politik run --dir ./s --actor op-1 \
  --task "Draft and commit a motion to adopt trunk-based development."
```

Politik passes the model to the harness and, after the turn, records the harness
version and checks the model the harness reports it ran: verified, unverified (the
harness does not report a model), or `MODEL_MISMATCH`, which fails the turn. A
Charter seat can list the harness and model pairs it may be hired with (`allow:`).
Leave `--model` off to use the harness's default; the log says so.

The agent is told its role, its verbs and its handle (`op-1`), so the votes it
casts from inside its turn are recorded under that handle. Use neutral handles for
agents: a human-sounding name can change how a model behaves, and that would show
up in the results as if the protocol caused it.

The turn is captured, its cost measured and the result recorded (`politik ledger`).
An agent acts through the CLI during its turn — casting a vote, vetoing, raising an
escalation — and is told exactly which verbs its role holds. Editing `LOG.md` or
`STATE.json` by hand is not acting: it is recorded as a Charter violation and the
log is restored. Harnesses that sandbox their own shell (agy, Codex) are granted,
for that turn only, write access to the session's `.git` — nothing else.

---

## Protocols

A protocol is a set of rules: how a vote decides, who can remove an actor, and when
the session ends. Every protocol uses the same plain words (ADR-0012), so the rules
are the only difference between them (ADR-0013).

| Protocol | How it decides | Real-world equivalents |
|---|---|---|
| `majority-vote` (default) | A simple majority carries; members are removed only by vote | Committees, boards, open-source maintainers merging what the team approves |
| `unanimous-vote` | Everyone must agree; nobody can be removed; the session ends at its verdict | Criminal juries, consensus decision-making |
| `single-decider` | No vote: the owner decides and removes people alone; no appeals | Scrum's Product Owner, a "benevolent dictator" maintainer, an incident commander |
| `elimination-rounds` | The losing side of each vote is knocked out; last one standing; rules locked; no appeals | Single-elimination tournaments, exhaustive ballots |
| `panel-review` | Panel majority; panel members hold a veto; members can be voted off; ends at its verdict | Peer review, grant panels, required code reviewers |
| `adversarial-review` | Proposing (OPERATOR) and opposing (DELEGATE) sides must each accept; rules locked | Adversarial collaboration in science, bilateral negotiation |

A test runs the same scenario under every protocol and fails if any two behave
alike. Details: [PROTOCOLS.md](PROTOCOLS.md). Competitive sessions can also use
1v1 matches: `politik pair` (Swiss, round-robin, single-elimination),
`politik match report`, `politik standings`.

---

## The log and the ledger

**The log** (`LOG.md`) is the append-only record of the session: every motion,
vote, escalation and ruling, attributed and timestamped. Nobody edits it — every
entry is written by a `politik` command and committed. Each commit is authored by
the actor who acted (`op-1 <op-1@politik.local>`), including the commits an agent
makes in its own turn; the owner's identity stays the committer.

Because the log is the defence against bad faith, `politik integrity` reads it for
signs of coercion — a coerced exit, a member pushed out again and again — and
reports them to the owner. It reports; it never punishes.

**The ledger** (`LEDGER.md`) records what each act cost: elapsed time, tokens,
dollars, model. Measured, never estimated: an agent that reports usage gives exact
figures; one that does not is recorded as `unmeasured`, never as `$0.00`. Claude
Code, Codex, OpenCode, Copilot and agy report usage today (Gemini and Qwen are
parsed too, but not tested live).

---

## How it fits together

**The session repository.** The git repository is the session: Charter, log, state
and history. An SCM provider is optional — point Politik at a GitHub repository
and acts are also projected onto it (a motion becomes a pull request, a vote a
review request, an escalation an issue, enactment a merge). Without one, a session
is complete and correct on git alone.

**The tree.** A session is a standalone repository or a node in a tree — an Org →
Team → Ticket hierarchy as nested directories in one repository, each inheriting
its parent's Charter. `politik registry` reports every session's state and cost;
`politik cascade` flags a fault repeating across sibling sessions.

**Agents** are stateless: spawned for a turn, given the Charter and the recent log,
recorded, disposed. State lives in git.

**Roles:** `AUTHORITY` (the owner, always human) · `DELEGATE` · `OPERATOR` · `MEMBER` · `OBSERVER`.
Architecture: [POLITIK-ARCHITECTURE.md](POLITIK-ARCHITECTURE.md) and [RUNTIME.md](RUNTIME.md).

---

## Research

Politik is also a research instrument. The question: **does the decision rule a
team of AI agents works under change how well it does?** — tested as specific
hypotheses, led by one from social choice theory: Condorcet's jury theorem says a
majority gets more accurate as voters are added, *if* they vote independently. AI
agents on the same model share training and blind spots. Does adding agents still
help, and does mixing vendors restore the gain? See [RESEARCH.md](RESEARCH.md).

**The thesis changed in v0.6.0.** Earlier versions argued that machine actors are
free of human vices (the "Human Flaw" thesis), compared twelve protocols with their
own vocabularies, and framed the analysis around Nash equilibria. That framing was
dropped: it assumed what should be tested, the protocols mostly behaved alike, and
agents with no payoffs have no equilibria to find. Earlier versions remain archived
under their own Zenodo version DOIs (v0.4.0, v0.5.0); they are not the current
thesis. The concept DOI below always resolves to the latest version.

---

**Attribution:** Steve Krisjanovs, Cordfuse
**Docs:** [POLITIK-ARCHITECTURE.md](POLITIK-ARCHITECTURE.md) · [PROTOCOLS.md](PROTOCOLS.md) · [RUNTIME.md](RUNTIME.md) · [RESEARCH.md](RESEARCH.md) · [EXECUTION.md](EXECUTION.md) · [docs/adr/](docs/adr/)
**DOI:** [10.5281/zenodo.19490358](https://doi.org/10.5281/zenodo.19490358) (concept DOI — always resolves to the latest version)
**License:** MIT
