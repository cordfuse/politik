# POLITIK
### A Governed Multi-Agent Framework Built on Git

**Framework name: Politik**
**Repo:** `cordfuse/politik`
**Attribution:** Steve Krisjanovs, Cordfuse

**Amendments.** This document is the invention disclosure. It is amended in place only by ADR, and each amended passage says so. The original wording is preserved in git history and in every deposited Zenodo version.

- **ADR-0004** — added the `ENACT` verb (then `ASSENT`) and the `CONFLICT` primitive.
- **ADR-0012** — one plain vocabulary: Hansard → log, Division → vote (`BALLOT`), Assent → enact, Prorogue → close, Speaker → owner, Writ Drop → session opening, Standing Orders → Charter, Point of Order → escalation, constitutional crisis → owner misconduct; corrected the vocabulary note in CANON.
- **ADR-0013** — protocols are rule sets, not vocabulary manifests; `mode` removed; six shipped protocols; actor capability reduced to three dimensions (archetypes, soft skills and the vice/virtue table removed).
- **ADR-0014** — actor capability profiles and `roles/` files removed; each actor's harness (the CLI it runs on) and model are fixed when it is hired and recorded in the log; every turn records the harness version and verifies the model.

---

> **Run local, run free.**  
> **Run OAuth, run far.**  
> **Run API keys, run carefully.**

---

## STATUS
- **Visibility:** Public · DOI: 10.5281/zenodo.19490358 (concept DOI — always resolves to the latest version)
- **Stage:** Architecture locked — reference implementation in progress

---

## PRIORITY 0 — NAMING (Before any scaffolding)

Nothing gets committed to a public repo, npm, Docker Hub, or Homebrew until these are locked.

```
[x] Name the framework — POLITIK
[x] Name the canonical primitive layer — CANON
[x] Name the session unit — SESSION / PROCEEDING
[x] Name the governance protocol system — PROTOCOL
[x] Name the SCM provider abstraction — SCM Provider Interface
[x] Verify npm namespace — @cordfuse/politik
[x] Verify GitHub org/repo name — cordfuse/politik
[x] Verify Docker Hub namespace — cordfuse/politik
```
**Status:** Framework name locked. CANON locked. All namespaces verified.

**Constraints:**
- Cannot contain "GitHub", "git", or any provider trademark
- Cannot contain "Claude", "Gemini", "OpenAI", or any AI provider trademark
- Should reflect governance model, not persistence layer
- Must be available across npm, Docker Hub, GitHub org

---

## THE IDEA

Politik is a **governed multi-agent operating system** where:

- A **human** is the constitutional authority — present but not operational
- **Agents** are CLI processes that spawn, do work, and dispose
- A **SCM repository** (GitHub or any SCM) IS the session — charter, record, state, and invite in one
- A **pluggable transport** is the chamber floor
- **Pluggable governance protocols** map the framework to any industry vocabulary
- **No new infrastructure required** — GitHub already built it

Nobody connected these pieces this way before.

---

## THE TAGLINE

```
Run local, run free.
Run OAuth, run far.
Run API keys, run carefully.
```

---

## CORE CONCEPTS

### The Session Repo
The SCM repository IS the Politik session. It is:
- The charter (protocol Charter)
- The record (log)
- The invite (repo access = taking a Seat)
- The audit trail (git history)
- The notification system (GitHub Actions)
- The debate floor (Discussions)
- The motion system (Pull Requests)
- The escalation system (Issues)

### The Agent Model
Agents are **stateless workers**:
```
Broadcast received
    ↓
Agent spawned
    ↓
Prompt executed
    ↓
Result committed to log
    ↓
Agent disposed
```

No persistent process. No long-lived sessions. State lives in git, not in the agent.

### The Human Role
The owner (human) is **constitutionally present, not operationally present**:
- Drops the Writ (creates session repo)
- Defines Charter (CHARTER.md)
- Receives escalations (SCM Issues + email)
- Rules on escalations (commits ruling to repo)
- Closes the session (closes Milestone)

The owner does not babysit the session. The session governs itself.

---

## CANONICAL PRIMITIVE LAYER (CANON)

The engine speaks these terms. Protocols translate them to industry vocabulary.

### Roles
| Canonical | Description |
|---|---|
| `AUTHORITY` | The owner — sets the rules and makes the final calls. **Always human. Cannot be a machine agent under any Charter configuration.** |
| `DELEGATE` | deputy owner — pre-delegated proxy for AUTHORITY. Human or machine. |
| `OPERATOR` | Elevated trust, broad portfolio. Human or machine. |
| `MEMBER` | Standard trust, scoped verbs. Human or machine. |
| `OBSERVER` | Read-only, no voting or tabling rights. Human or machine. |

**Roles describe trust level and mandate — not whether the actor is human or AI.**

Any role except AUTHORITY can be assigned to a human or a machine agent. A human expert can join as OPERATOR alongside machine agents. A machine can be promoted through performance. The governance layer is species-agnostic by design.

**The one hard constitutional rule:** AUTHORITY is always human. The owner cannot be a machine. A Charter that declares a machine as AUTHORITY is invalid and the session will fail session opening validation. This is the architectural safeguard that keeps human governance in the loop regardless of session autonomy level.

Because roles are not species, the same protocol can seat humans, machines or both, and a study can vary the mix. If OPERATOR meant "machine" by definition, that would be impossible. *(Amended by ADR-0013: this paragraph previously tied the design to the Human Flaw thesis, which RESEARCH.md no longer argues.)*

### Session Primitives
| Canonical | Description |
|---|---|
| `SESSION` | A Proceeding with no children — the leaf node of the Politik tree. Every node is a Proceeding. SESSION is shorthand for a leaf. |
| `PROCEEDING` | The full lifecycle of a Politik workflow — from session opening to Closing. A proceeding contains one or more stretches of activity separated by suspensions. |
| `CHARTER` | The session's rules — sovereign law of the session (`CHARTER.md`) |
| `RECORD` | The session log — append-only and attributed (`LOG.md`) |
| `MOTION` | Tabled business — a PR |
| `BALLOT` | A vote on a motion — PR review |
| `MATCH` | A contest between two contestants that resolves to a single winner — what a vote (an N-actor vote on a Motion) cannot model. Pairs the 1v1 tournament formats: Swiss, round-robin, single-elimination. ADR-0009. |
| `ESCALATION` | A question for the owner to rule on — an Issue |
| `SUSPENSION` | Session pause — proceeding open, agents stopped, resumable |
| `QUORUM` | Minimum actors for valid session |
| `CONFLICT` | Two Motions touch the same lines — mechanical, routine, resolved by any actor holding WRITE. Not a governance failure. |
| `DEADLOCK` | Irreconcilable state — no valid vote outcome. A governance failure, distinct from CONFLICT. |

### Session States
These are the valid states a proceeding can be in at any point:

| State | Code | Meaning |
|---|---|---|
| Convened | `STATE_CONVENED` | Proceeding is actively running — agents are live, motions are being processed |
| Suspended | `STATE_SUSPENDED` | Proceeding is paused — agents stopped, log open, resumable via `politik resume` |
| Closed | `STATE_CLOSED` | Proceeding is permanently closed — log sealed, repo archived |
| Stale | `STATE_STALE` | No log commit in `heartbeat_timeout_hours` — auto-suspension triggered |
| Invalid | `STATE_INVALID` | Session failed session opening validation — never opened |

**Developer plain English:**
- Convened = running
- Suspended = paused
- Closed = done, closed permanently
- Stale = went quiet, auto-paused

**Note on vocabulary:** CANON terms are plain English, readable by a developer with no political science background. *(Amended by ADR-0012: this note previously made the same claim for a vocabulary of Hansard, Division, Assent, Prorogued and Writ Drop, which was not true. Every protocol now uses this one vocabulary.)*

### Verbs
| Canonical | Description |
|---|---|
| `READ` | View files, read log |
| `WRITE` | Commit, table motion |
| `VOTE` | Cast YES, NO or ABSTAIN on a motion |
| `ENACT` | Enact a carried Motion — merge the PR. Distinct from VOTE: the vote decides, the enactment enacts. Invalid unless the Motion carried, the proceeding is CONVENED, and no VETO is outstanding. Defaults to AUTHORITY; grantable by Charter. |
| `ESCALATE` | File escalation |
| `PROMOTE` | Elevate actor trust level |
| `DEMOTE` | Reduce actor trust level |
| `HIRE` | Bring a new actor into a convened proceeding |
| `FIRE` | Remove an actor — attributed, with stated reason committed to log |
| `SUSPEND` | Pause proceeding — agents stop, STATE → suspended |
| `EXPEL` | Remove actor for Charter violation — distinct from FIRE |
| `VETO` | Domain veto — a standing veto rejects the motion at tally (amended by ADR-0013) |
| `SPAWN` | Call sub-session / committee |
| `DISSOLVE` | Close proceeding permanently — STATE → closed |
| `EXIT` | Actor leaves the session — voluntary or forced, classified by exit type |

### Power Inversions (first-class primitives)
Some lower-trust actors hold domain-specific veto power:
- Safety Officer overrides IC on safety grounds
- Patient holds treatment veto in healthcare
- Jury holds final vote in legal protocol
- Panel members hold a veto under `panel-review`
These are `DOMAIN_VETO` primitives — declared in Charter, not inferred.

---

### Actor Harness and Model — Pinned at Hire

*(Amended by ADR-0014. This section described an actor capability profile — five dimensions, reduced to three by ADR-0013: role tier, hard skills, and model / knowledge grade, declared in `actors/<handle>.md` and matched against the seat. Hard skills, mandate and knowledge cutoff were self-declared and nothing could verify them, and the declared model was never checked against the model that actually ran. The profile is removed. The original text is preserved in git history and in every deposited Zenodo version.)*

An actor is defined by its seat and, for a machine actor, by its harness — the CLI program it runs on, such as `claude-code` or `codex-cli` — and its model.

**Role tier** — trust level and verb access, covered in the Roles section: AUTHORITY → DELEGATE → OPERATOR → MEMBER → OBSERVER. The session's `AGENTS.md` lists each role's verbs, generated from the table the engine enforces.

**Harness and model — fixed at hire, recorded in the log.**

```sh
politik actor hire --subject op-1 --seat OPERATOR --harness codex-cli --model gpt-5.5
```

The hire entry records the harness and the model (or that the harness's default is used). The log is append-only, so an actor's model cannot change while it holds the seat; changing it is a recorded exit and a new hire. A human actor is hired with neither.

The Charter says which harness and model pairs a seat may be filled with:

```yaml
constituencies:
  - role: OPERATOR
    slots: 3
    allow:                                   # empty = any
      - { harness: claude-code, model: claude-opus-5-5 }
      - { harness: codex-cli,   model: gpt-5.5 }
      - { harness: gemini-cli }              # any model
```

The model is set per actor, not per seat, because one seat can hold actors from several vendors — the composition a mixed-vendor study needs. The Charter is sealed when the session opens, so the allowed set cannot change mid-session. The engine refuses to hire, or to spawn, a pair the seat does not allow, regardless of operator assignment.

**Verification.** The engine passes the pinned model through the harness's own flag. Each turn records the harness version, as the harness reports it, and compares the pinned model with the model the harness reports it ran. The turn is recorded as verified, as unverified (the harness reports no model), or as a `MODEL_MISMATCH`, which fails the turn and flags the acts recorded during it.

**Research use:** the log records, for every actor, the harness and model it was hired with, and for every turn the harness version and whether the model was confirmed, so a study can vary seat composition — for example a single model against a mix of vendors — and measure the effect. See RESEARCH.md.

### Human Traits — Three Tiers of Treatment

Beyond role and model, human actors carry additional traits that influence governance outcomes. Politik treats these in three tiers: configurable variables, research questions, and structural eliminations.

---

#### Tier 1 — Configurable Charter Parameters (measurable, include now)

**ACTOR_STATE — Emotional and Cognitive State**

Humans don't perform consistently. Fear, frustration, excitement, ego bruising from a lost vote — all degrade output quality. A human actor on a bad day produces worse work than the same person in peak state. Machine actors have no emotional state. Their output is consistent across any session length.

```yaml
actor:
  state:
    declared: stable          # stable | stressed | degraded
    auto_detect: true         # infer from fault rate patterns
    degradation_threshold:    # consecutive faults before state downgrades
      faults_in_motions: 3
      window: 5
```

`ACTOR_STATE` is committed to the log. If an actor's fault rate spikes mid-session, the engine flags `STATE_DEGRADED` — triggering an owner notification before a bad vote outcome compounds. For machine actors, `STATE_DEGRADED` may indicate context window saturation or model instability. Both are measurable and both are resolvable.

**SESSION_ENDURANCE — Fatigue and Cognitive Load**

Human cognitive performance degrades over long sessions. Hour 8 of a sprint is measurably worse than hour 1. Machine actors don't fatigue in the human sense — but very long context windows may degrade LLM output quality as the context saturates. This is an open and publishable research question.

```yaml
session:
  endurance:
    max_session_hours: 8          # after which quality checks are mandatory
    checkpoint_quality_gate: true # STATE_SNAPSHOT + quality review at N hours
    human_rest_mandate: true      # human actors must declare breaks
```

**MANDATE_ALIGNMENT — Motivation and Incentive**

*(Amended by ADR-0014: the `mandate_alignment` field below, on actors and on seats, is removed. The risk it describes stands, but a self-declared interest is a claim nothing can verify, and recording it as if checked was misleading. A conflict of interest is raised the way any other concern is: as an escalation, on the record.)*

Humans perform differently based on what they are getting out of it. A salaried employee, an equity holder, and someone who hates their job produce different quality outputs under identical protocols. Misaligned mandates are a Constitutional Capture risk — an actor whose personal incentive conflicts with the session goal will subtly optimise for their interest, not the session's.

```yaml
actor:
  mandate_alignment:
    declared_interest: neutral    # neutral | aligned | potentially_conflicted
    conflict_declaration: true    # actor must declare conflicts at session opening
    owner_review_on_conflict: true
```

Machine actors have one interest: execute the mandate. No personal incentive, no misalignment possible unless the prompt itself encodes conflicting objectives — which is a Charter authoring problem, not an actor problem.

---

#### Tier 2 — Research Questions (document, study in experiments)

These are not Charter configuration items — they are phenomena Politik can observe and measure across sessions, producing publishable findings.

**Cultural Context and Training Bias**

A Japanese-trained model and an American-trained model may behave differently under the same protocol due to cultural norms encoded in their training data around disagreement, hierarchy, and consensus. This is a real and underexplored bias risk. Politik sessions run with models trained on different cultural corpora, under the same protocol, on identical problems — the log records the behavioural differences.

Research question: do LLMs trained on different cultural corpora produce measurably different governance behaviours under Constitutional vs Authoritarian protocols?

**Session Memory and Prior Interaction Bias**

Human actors carry accumulated assumptions and emotional history from prior sessions. A human OPERATOR burned by MEMBER-2 three sprints ago brings that history into the current session. Machine actors start cold. LINEAGE.md provides factual prior session context — not emotional history.

Research question: does providing prior session log summaries via LINEAGE.md affect agent behaviour, and does that effect resemble human prior-interaction bias or something different?

**Seat Composition**

Does a session seated with a mix of models outperform one seated with a single model? *(Amended by ADR-0013: this question previously asked about personality archetypes, which were removed.)*

Research question: what personality composition is optimal for each protocol mode — and does the optimal composition predicted by game theory match the empirical LEDGER results?

---

#### Tier 3 — Structural Eliminations (absent by design, strengthen experimental validity)

These human failure modes do not exist in Politik. They are not variables — they are **controlled-for constants**, eliminated by the headless architecture. Their absence is a feature, not a gap, and it significantly strengthens the experimental design.

**Physical Presence and Status Signalling**

In a human meeting room, governance outcomes are shaped by who sits at the head of the table, who speaks first, who commands the most physical presence, and who intimidates by hierarchy before a word is spoken. Parliamentary procedure attempted to design around this for centuries — formal speaking orders, yielding the floor, points of order — and never fully solved it.

In Politik there is no table head. There is no physical room. Every actor is a text string. Floor rights are determined by Charter, not by physical dominance. Status signalling is structurally absent.

**Anchoring Bias and Speaking Order**

The first person to speak in a human meeting anchors the room. Every subsequent contribution is evaluated relative to that anchor, not on independent merit. The person who frames the problem first has an asymmetric advantage that persists through the entire discussion regardless of whether their framing was correct.

In Politik, motions are tabled as log commits. They are evaluated on content. No actor has an anchoring advantage from speaking order.

**Deadline Panic and Time Perception Distortion**

Humans experience urgency subjectively. A deadline three days away produces different cognitive states in different people — some accelerate productively, some panic and cut corners, some freeze. The same external deadline produces inconsistent internal responses.

In Politik, `deadline` is a Charter parameter. It fires or it doesn't. There is no anxiety, no procrastination, no deadline-driven corner-cutting. The session proceeds at the same cognitive quality on the last motion before the deadline as on the first motion after session opening.

**Paper statement on structural eliminations:**

*(Amended by ADR-0014: "actor capability profile" in the last sentence read as a controlled variable; the profile is removed, and team composition — which harness and model fill each seat, pinned at hire — replaces it.)*

*"The instrument controls for status signalling, physical dominance cues, anchoring bias from speaking order, motivational misalignment, and deadline-driven performance degradation by structural design — not by statistical control. These failure modes are eliminated universally across every session. The only variables that remain are protocol selection, team composition, and model capability. This represents a cleaner experimental design than any governance study conducted with human participants."*

---

---

## GOVERNANCE PROTOCOLS

*(Amended by ADR-0012 and ADR-0013: protocols were previously vocabulary-translation manifests with five modes, and parliamentary was the default. Every protocol now speaks CANON; a protocol is its rules, and `mode` is removed.)*

A protocol is a set of rules the engine enforces: how a vote decides, who can remove an actor, when the session ends, whether appeals are allowed, whether the Charter is locked, and which roles hold a veto. The engine is shared; protocols differ only in these settings. A protocol ships only if a test proves it behaves differently from every other protocol.

### Architecture
```
CANON (engine — one vocabulary)
    ↓
Protocol manifest (rule settings)
    ↓
Charter (the session's copy of the rules — what the engine enforces)
```

### Protocol Schema Format
```yaml
protocol:
  name: majority-vote
  version: 1.0.0
  record_mode: distributed    # distributed | anchored — distributed forbids squash
  domain_veto: []             # roles that may veto a motion
  no_escalation: false        # true = no appeals
  immutable_charter: false    # true = Charter locked when the session opens
  mechanics:
    resolution: majority      # majority | supermajority | unanimity | owner | both-sides
    exit: vote                # owner | vote | elimination | none
    termination: objective    # objective | last-standing | verdict
```

### Shipped Protocols
| Protocol | Decides by | Removal | Ends at |
|---|---|---|---|
| `majority-vote` (default) | majority | vote | owner's close |
| `unanimous-vote` | unanimity | none | verdict |
| `single-decider` | the owner, no vote | owner | owner's close |
| `elimination-rounds` | majority | elimination | last one standing |
| `panel-review` | majority, panel veto | vote | verdict |
| `adversarial-review` | both sides must accept | vote | owner's close |

Full rules: PROTOCOLS.md.

---


## SCM PROVIDER ABSTRACTION

GitHub is the reference implementation. The framework speaks to an interface.

```
SCM Provider Interface
    ├── github     ← reference implementation
    ├── gitlab     ← community contribution
    ├── gitea      ← self-hosted contribution
    ├── forgejo    ← open source contribution
    └── bitbucket  ← enterprise contribution
```

### Interface Methods
```typescript
scm.commit(message, files)
scm.openPR(title, body, branch)
scm.requestReview(pr, actors)
scm.merge(pr, strategy)              // strategy: merge_commit | squash | fast_forward
scm.openIssue(title, body, labels)
scm.openDiscussion(title, body, category)
scm.closeMilestone(id)
scm.notify(actor, message)
scm.triggerWorkflow(name, inputs)
scm.createLabel(name, color)
scm.addCollaborator(handle, permission)
```

---

## SESSION REPO STRUCTURE

```
[session-repo]/
    CHARTER.md              ← sovereign law of this session
    LOG.md              ← append-only session record
    LEDGER.md               ← secretarial cost and token ledger (public default)
    STATE.json              ← current session state (RECORD agent owns this)
    OPENING.md                 ← session identity and session opening record
    
    AGENTS.md               ← guide for an AI harness; lists the roles and their verbs
    
    motions/
        motion-001.md       ← tabled business
        motion-002.md
    
    escalations/
        2026-04-08-001.md   ← escalation filed
        ruling-001.md       ← owner ruling
    
    sessions/
        2026-04-08/
            LOG.md      ← session-specific record
    
    .github/
        workflows/
            point-of-order.yml   ← owner notification
            session-open.yml     ← session opening automation
            session-close.yml    ← Closing automation
            quorum-check.yml     ← Validate before proceeding
        CODEOWNERS               ← role permission enforcement
    
    .politik/
        protocol.yml            ← active governance protocol
        defaults.yml            ← session defaults
        LEDGER.md               ← private ledger (if ledger_visibility: private)
        LINEAGE.md              ← (v0.9.x) cross-session decision context
```

### File Sovereignty Rules

*(Amended by ADR-0014: `roles/*.md` and `actors/*.md` are no longer part of a session. Who plays each seat, on which harness and model, is recorded on the hire entry in LOG.md.)*

```
CHARTER.md          → owner writes, agents read only
AGENTS.md           → sealed when the session opens
motions/*.md        → OPERATOR+ can create, MEMBER can comment
escalations/*.md    → Any actor can file, owner rules
STATE.json          → RECORD agent owns exclusively
LOG.md          → Append only, never edited
LEDGER.md           → Clerk role appends after every motion, never edited
sessions/           → Immutable after session close
```

### Hard Containment Rule
```
Agents MAY NEVER traverse above CWD.

Reading ../anything = Charter violation
Logged to log immediately
Escalated to owner automatically
Session paused pending ruling
```

---

## BROADCAST ENVELOPE

The self-describing motion packet that travels the transport:

```markdown
# [SESSION-GUID]
## target-actor: OPERATOR
## slots-remaining: 3
## protocol: majority-vote
## prompt: |
  Review the authentication refactor in motion-003
  and file your assessment as a PR review.
  You have READ and VOTE verbs for this motion.
```

### Self-Organization Protocol
1. Broadcast received by all peers subscribed to the session
2. Agent checks: do I match `target-actor`?
3. Agent checks: are `slots-remaining` > 0?
4. First agent per Constituency declares participation
5. Slot claimed atomically via log commit
6. Agent spawned, executes prompt, disposes
7. Result committed, slot count updated

### First-Actor-Per-Constituency Rule
On a single machine with multiple agents:
- Local mutex via lockfile prevents race condition
- First agent to acquire lock = Constituency broadcaster
- Subsequent agents on same machine defer to broadcaster
- Broadcaster bow-out = next agent eligible

---

## CHAMBER TRANSPORT

Transport is a **pluggable hook**, not a fixed dependency. The durable substrate is always the session repo — the log is the ordered, attributable source of truth, and slot claims commit there atomically. Transport carries only the *ephemeral real-time nudge* ("a motion is live"); a dropped message loses nothing, since peers fall back to reading the repo.

### Default: git-based transport (zero infrastructure)
- No broker, nothing new to run — the SCM repository that already **is** the session is also the bus
- Broadcast and slot-claim ride the same git substrate as the log
- Latency is the poll/commit cadence — perfectly adequate for governed sessions, which deliberate in minutes, not milliseconds
- This is the reference transport: it keeps the "git already built it — no new infrastructure" promise intact
- (Crosstalk is one such git-based transport implementation)

### Opt-in upgrade: NATS (low-latency)
For latency-sensitive sessions that want real-time nudges instead of poll cadence:
- Single ~15 MB binary, no dependencies, self-hosted
- Pub/sub — Session GUID = subject, envelope = message payload
- **Queue groups deliver each message to exactly one subscriber** — a native primitive for the First-Actor-Per-Constituency rule, with no hand-rolled mutex
- Optional JetStream adds persistence/replay if wanted
- The trade is a broker to run. The durable truth still lives in git — NATS only accelerates the nudge.

### Opt-in upgrade, multi-machine: Tailscale + NATS
- Tailscale handles networking invisibly — stable private addressing, Magic DNS discovery
- No port forwarding, no VPN config, no firewall rules
- The NATS node is simply `nats://<host>:4222`, reachable from anywhere on the tailnet

### Rejected: pure P2P mesh (libp2p gossipsub)
- A DHT / gossip mesh / NAT hole-punching earns its complexity in large, open, permissionless, high-churn swarms — not in small, known, permissioned assemblies
- "No central broker" is illusory: hole-punch failure falls back to relays, which are brokers
- Heavy, churning dependency surface — a poor fit for a lean MIT reference implementation

---

## SEE ALSO

| File | Contents |
|---|---|
| [PROTOCOLS.md](PROTOCOLS.md) | Full protocol library — 35+ protocols across 12 domains |
| [RUNTIME.md](RUNTIME.md) | Session mechanics, escalation flows, cost model, governance tiers |
| [RESEARCH.md](RESEARCH.md) | Research question, hypotheses, study design, publication |
| [EXECUTION.md](EXECUTION.md) | Phases 0–11, Politik Tree hierarchical architecture |

---

## COMMERCIAL IMPLICATIONS

### Open Source Framework (MIT Licence)

Politik is open source. The entire framework — CANON primitive layer, protocol library, session engine, log substrate, CLI tooling, and reference implementation — is MIT licensed.

### GitHub Platform Alignment

Microsoft owns GitHub, GitHub Actions, Azure, VS Code, Copilot, and Teams. Politik runs natively on every layer of this stack because GitHub IS the session substrate.

GitHub Copilot is included in GitHub Enterprise seat licences at flat seat cost — no per-token billing. When Politik runs on GitHub Actions with Copilot as the constituency agent, sessions run at zero marginal inference cost. Other SCM providers (GitLab, Bitbucket) can implement Politik via the SCM provider interface, but require API keys with per-token cost accumulation. The inference economics structurally favour the GitHub platform.

### Jira Replacement Implications

Politik produces a superior project record as a zero-overhead side effect of governed sessions. The log captures everything Jira tickets capture — status, assignments, time, commits, reviews, escalations — with perfect attribution and zero human effort. LEDGER replaces story points with exact measured costs. Full analysis in the JIRA REPLACEMENT section above.

### IDE Agent Compatibility

IDE-first agents (Cursor, Windsurf, GitHub Copilot Workspace) cannot be spawned as Politik constituencies directly. They are not competitors — the developer using an IDE agent is an OPERATOR in the Politik session. The IDE agent produces the code. Politik governs whether it ships via vote, log record, and LEDGER attribution.

---

*Attribution: Steve Krisjanovs, Cordfuse*  
*Status: Architecture locked — reference implementation in progress*
