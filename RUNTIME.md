# POLITIK — RUNTIME MECHANICS

**Attribution:** Steve Krisjanovs, Cordfuse

Session operations, escalation flows, actor lifecycle, cost model, platform support, governance tiers, and session fault handling.

See [POLITIK-ARCHITECTURE.md](POLITIK-ARCHITECTURE.md) for CANON and the engine layer.

---

## POINT OF ORDER — ESCALATION FLOW

```
Agent hits decision requiring human judgement
    ↓
Commits escalation to /escalations/[timestamp].md
    ↓
GitHub Actions workflow triggers on path match
    ↓
owner receives email notification
    ↓
Session suspends (STATE.json → state: SUSPENDED,
                  suspension.cause: ESCALATION)
    ↓
owner reviews, commits ruling.md
    ↓
GitHub Actions detects ruling commit
    ↓
Session resumes (STATE.json → state: CONVENED, suspension: null)
    ↓
Ruling recorded permanently in log
```

> **Vocabulary note.** Earlier drafts of this flow wrote the pause as
> `paused: true` / `paused: false`. ADR-0003 retired that field: `STATE.json`
> carries one CANON-valued `state`, and the reason is carried separately in
> `suspension.cause`. A pause and a stale heartbeat are different states, not
> two values of one boolean.

### escalation Workflow
```yaml
# .github/workflows/point-of-order.yml
name: escalation — owner Notification
on:
  push:
    paths:
      - 'escalations/[0-9]*.md'
jobs:
  notify-speaker:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      
      - name: Read escalation
        id: esc
        run: |
          FILE=$(ls escalations/*.md | grep -v ruling | tail -1)
          echo "content<<EOF" >> $GITHUB_OUTPUT
          cat "$FILE" >> $GITHUB_OUTPUT
          echo "EOF" >> $GITHUB_OUTPUT

      - name: Email owner
        uses: dawidd6/action-send-mail@v3
        with:
          server_address: smtp.gmail.com
          server_port: 465
          username: ${{ secrets.MAIL_USERNAME }}
          password: ${{ secrets.MAIL_PASSWORD }}
          to: ${{ secrets.SPEAKER_EMAIL }}
          subject: "⚖️ escalation — ${{ github.repository }}"
          body: |
            A escalation has been raised.
            
            ${{ steps.esc.outputs.content }}
            
            Session: ${{ github.server_url }}/${{ github.repository }}
            
            Commit your ruling to: escalations/ruling-[n].md
            Session is paused pending your response.
```

---

## ACTOR ELIMINATION — LEGITIMATE VS BAD FAITH

### The Core Problem

An actor exiting a session may have left for one of two fundamentally different reasons:

**Legitimate elimination** — the actor lost fairly under the protocol rules. Outscored in a Tournament. Outvoted in a vote. Failed to meet a performance threshold. The protocol worked as designed.

**Bad faith elimination** — the actor was removed through collusion, malice, envy, or procedural abuse. Another actor filed a false escalation. A coalition formed specifically to expel a competitor rather than to advance the session's goals. An OPERATOR abused PROMOTE/DEMOTE powers to suppress a MEMBER whose output threatened their standing.

This distinction matters. An immutable log records that an actor was expelled. It does not automatically record *why* — or whether the why was legitimate.

Machine actors do not feel hatred or jealousy. But they can be **instructed** to eliminate rivals by human actors operating through the system, or by other machine actors whose prompts encode bad faith objectives. The log is the defence — but only if the escalation mechanism is used correctly.

### Exit Types

The following EXIT classifications must be declared in the log at the point of actor removal:

| Exit Type | Code | Description |
|---|---|---|
| Performance | `EXIT_PERFORMANCE` | Actor failed to meet objective criteria defined in Charter |
| Protocol | `EXIT_PROTOCOL` | Actor violated Charter — documented violation required |
| vote | `EXIT_DIVISION` | Actor removed by legitimate vote with quorum |
| Voluntary — Concession | `EXIT_VOLUNTARY_CONCESSION` | Actor evaluated the evidence, accepted they lost on merit, withdrew with integrity |
| Voluntary — Strategic | `EXIT_VOLUNTARY_STRATEGIC` | Actor withdrew before a vote to deny quorum, deprive rival of formal win, or avoid a recorded defeat |
| Voluntary — Coerced | `EXIT_VOLUNTARY_COERCED` | Actor was pressured, threatened, or manipulated into withdrawing. On paper voluntary. In practice expulsion by other means. Also known as "voluntold." |
| Darwinist | `EXIT_DARWINIST` | Protocol-mandated elimination (Elimination Tournament) |
| owner | `EXIT_SPEAKER` | AUTHORITY ruled removal — owner ruling committed to log |
| Disputed | `EXIT_DISPUTED` | Actor filed an escalation challenging their own removal |

### The Voluntold Problem

`EXIT_VOLUNTARY_COERCED` is the most dangerous exit type in the taxonomy — not because it is violent but because it is invisible.

The coercion happens outside the session. An OPERATOR privately threatens a MEMBER. A coalition signals consequences. A human owner leans on an agent's prompt. The MEMBER files what looks like a clean voluntary exit. The log shows nothing wrong.

This is "voluntold" — the actor technically chose to leave, but the choice was manufactured by someone else's pressure or manipulation.

It is common in real governance for exactly this reason: it produces all the outcomes of bad faith expulsion while generating none of the log evidence that a disputed exit would create. The coercer gets the result. The record stays clean.

**What is going on:**
- **Manipulation** by the coercing actor — engineering a desired outcome through pressure not procedure
- **Cowardice** by the coerced actor — withdrawing rather than filing a disputed exit and forcing the record
- **Wrath** as the underlying motivation — the coercer wanted the actor gone personally, not procedurally

**Partial mitigations — Charter-level:**

```yaml
# Charter configuration options for voluntold mitigation

voluntary_exit_during_division:
  require_concession_statement: true   # Actor must commit reason to log
  cooling_off_minutes: 15              # Delay before exit is processed
  auto_notify_speaker: true            # owner notified even without escalation
  allow_disputed_conversion: true      # Actor can convert to EXIT_DISPUTED
                                       # within the cooling-off window
```

None of these catch a determined coercer operating entirely outside the session. But they create friction that makes the pattern visible over time. If the same OPERATOR repeatedly has MEMBERs "voluntarily" withdraw during active votes, the log pattern speaks for itself. The audit trail is the deterrent — and it is no longer only passive: `politik integrity` reads the log for exactly these signatures (a coerced exit, a strategic withdrawal during an open vote, a serial "voluntold") and an honest-concession virtue, and surfaces them to the owner. Detect and report; it never auto-punishes.

**What the log can detect:**

| Pattern | Signal |
|---|---|
| Serial voluntary exits | Multiple MEMBERs withdrawing during votes where the same OPERATOR is present |
| Timing correlation | EXIT_VOLUNTARY_STRATEGIC filed within seconds of a vote opening — no deliberation time |
| No concession statement | Voluntary exit during active vote with no stated reason — Charter violation if required |
| Repeat target | Same MEMBER voluntarily exits whenever same OPERATOR is present across multiple sessions |

**The hard truth:** A owner who is the coercer cannot be appealed to. This is the one scenario where the constitutional model fails — when the constitutional authority itself is corrupt. Politik has no answer to a bad faith owner beyond the log record being visible to everyone who can read the repo. Transparency is the only remaining defence.

### Disputed Exit Flow

Any actor facing removal may file a **Disputed Exit** before their session access is revoked. This is the machine equivalent of due process.

```
Actor is removed (an involuntary exit is on the record)
    ↓
The removed actor files:
    politik actor dispute --actor <them> --grounds <text>
    (only the removed actor may file — a third party cannot dispute on their behalf)
    ↓
The session auto-suspends, cause DISPUTED_EXIT
    ↓
owner reviews the log — was the removal procedurally valid?
    ↓
owner rules:
    politik actor reinstate --subject <them> --ruling UPHELD|REVERSED
    UPHELD   → the removal is overturned; the actor is reinstated to the seat they held
    REVERSED → the removal stands; the actor remains out
    ↓
Either ruling resumes the session and is committed to the log permanently
```

### The log as Integrity Layer

The immutable log is the primary defence against bad faith elimination. Because every action is recorded with attribution, a disputed exit can be audited completely:

- Who filed the motion to expel?
- What was cited as the reason?
- Was that reason supported by prior log entries?
- Did the expelling actor have a pattern of targeting this specific actor?
- Was quorum met for the vote?

A owner reviewing a disputed exit reads the log like a judge reads a transcript. The record either supports the elimination or it doesn't.

### Bad Faith Patterns — What the log Can Detect

| Pattern | log signal |
|---|---|
| Targeted harassment | Single actor repeatedly filing escalations against the same target |
| Coalition expulsion | Multiple actors coordinating EXPEL motions against a competitor with no performance basis |
| Procedural abuse | EXPEL filed with no cited Charter violation |
| Timing manipulation | EXPEL filed immediately before a key vote where the target's vote would matter |
| False escalation | escalation citing a violation that does not appear in the log record |

### Protocol and Bad Faith Risk

Not all protocols have the same exposure to bad faith elimination (ADR-0013):

| Protocol | Bad faith risk | Mitigation |
|---|---|---|
| `majority-vote` | Medium — removal needs a carried removal vote | The vote and its voters are on the log |
| `unanimous-vote` | Low — nobody can be removed | `exit: none` |
| `single-decider` | High — the owner removes alone, no appeals | Every removal is attributed and permanent; misconduct reporting |
| `elimination-rounds` | Low — elimination is mechanical, not political | The Charter is locked; the cull follows the vote |
| `panel-review` | Medium — the panel can vote a member off | Removal votes are recorded and never end the session |
| `adversarial-review` | Low — the Charter is locked and both sides must accept | Neither side can outvote the other |

### Why the Log Is the Defence

Bad faith elimination usually wears a familiar face: removing a competitor whose
output is better, an actor who disagreed earlier, or an outsider the in-group
dislikes. Agents rarely start this on their own, but an owner can prompt them into
it through the Charter or a task. The log exposes it — but only if someone reads
it, which is what `politik integrity` is for.

The owner role exists to enforce procedure, not outcome: to stop a majority from
simply ejecting members who inconvenience it. Politik inherits both the problem and
the solution.

---

### Politik Compatible (headless prompt arg required)

| Agent | Command | Auth (local) | Auth (headless) | Notes |
|---|---|---|---|---|
| Claude Code | `claude -p "..."` | OAuth ✅ | OAuth ✅ | Primary target |
| Gemini CLI | `gemini --skip-trust -p "..."` | OAuth ✅ | OAuth ✅ | 1M context. Refuses an untrusted directory without `--skip-trust` |
| OpenCode | `opencode run "..."` | OAuth ✅ | OAuth ✅ | 75+ providers, Ollama |
| Qwen Code | `qwen -p "..."` | OAuth ✅ | OAuth ✅ | stream-json, Apache 2.0 |
| Codex CLI | `codex exec "..."` | OAuth ✅ | OAuth ✅ | OpenAI, Rust-based. Bare `codex` is an interactive TUI |
| Antigravity | `agy -p "..."` | OAuth ✅ | OAuth ✅ | Google, `-p`/`--print` |
| GitHub Copilot | `copilot -p "..." --allow-all-tools` | OAuth ✅ | OAuth ✅ | Agentic CLI (v1+). Needs an active Copilot subscription + the CLI policy enabled |
| Aider | `aider --message "..."` | API key | API key | Strong git integration |
| Goose | `goose run "..."` | API key | API key | MCP-native, Block |
| Cline CLI | `cline "..."` | API key | API key | CLI 2.0 headless |
| Plandex | `plandex tell "..."` | API key | API key | 2M token context |
| Kilo Code CLI | `kilo "..."` | API key | API key | Orchestrator mode |
| Amazon Q | `q chat "..."` | AWS auth | AWS auth | AWS-focused |

**Auth, headless.** "Auth (headless)" is the credential a session uses when
running unattended — CI, a VPS, a container. The one thing that cannot happen
headless is the interactive *login*; once a credential persists on the host,
invocation is non-interactive. A stored **OAuth token qualifies** — proven live:
`claude -p`, `codex exec`, `opencode run`, `agy -p` all run unattended on their
subscription logins, refreshing the token silently — as do an API key and AWS
auth. The bar for a Politik agent is *a non-interactive credential path*, not a
specific credential type. (A truly ephemeral runner with no prior login must have
the credential injected as a secret — an OAuth token, an API key, or AWS auth.)

### Explicitly Excluded (IDE-primary, no headless prompt)
- Cursor — IDE only
- Windsurf — IDE only
- Roo Code — VS Code extension primary
- Continue — IDE extension

### Structured stdio/JSON Compatible (subset)
A subset of agents support structured JSON-over-stdio — useful when an operator console drives them programmatically rather than by plain prompt. Only these support it:

| Agent | stdio support |
|---|---|
| Claude Code | ✅ |
| Gemini CLI | ✅ |
| Codex CLI | ✅ |
| OpenCode | ✅ |
| Qwen Code | ✅ stream-json |

**This is not a Politik limitation.** Remaining agents participate via direct prompt invocation. Structured-stdio orchestration is one optional layer.

---

## THE OPERATOR CONSOLE

The **operator console** is the owner's window into a session — how a human opens a session, receives escalations, and reads the log. It is **not a specific product**. Any interactive session serves as the console: an agent CLI itself (Claude Code, Gemini CLI, etc.), a plain terminal, or a thin Politik CLI. It opens and closes sessions and relays to the owner; it is not a session participant.

| Component | Role |
|---|---|
| Operator console | owner's window. Opens and closes sessions. Any interactive session, incl. an agent CLI. Not the Chamber. |
| Chamber floor | The transport (git-based default, NATS an opt-in upgrade). The console has no listener here. |
| Constituency | CLI agent process — spawns, works, disposes |

### What the console does
- Open the session (create and configure the session repo)
- Receive escalation notifications (email / SCM)
- Review the log when the session closes
- Intervene when an escalation escalates to the owner

### What the console does not do
- See real-time agent chatter — the Chamber floor is carried by the transport, not the console
- Tail live agent output — spawn-and-dispose means no persistent stdout
- Monitor mid-session state without reading the repo

### Console vs Chamber — two execution models
| | Operator console | Politik constituency |
|---|---|---|
| Session model | Interactive / persistent | Ephemeral |
| State location | The console session | Git repo |
| Lifecycle | Long-lived (the human is present) | Spawn and dispose |

The console is where the human is constitutionally present. The constituencies are where work happens and disposes. They coexist by design — the console never needs to tail the Chamber, because the log is the session.

---

## COST MODEL

```
Run local, run free.
Run OAuth, run far.
Run API keys, run carefully.
```

| Constituency | Auth | Cost | Notes |
|---|---|---|---|
| Local + OAuth | OAuth | ~$0 | Rides existing subscription |
| Local + Ollama (any agent) | None | $0.00 | Local GPU, fully free |
| Local Docker + DISPLAY passthrough | OAuth | ~$0 | Rides subscription |
| OpenCode + Ollama local | None | $0.00 | Zero cost, zero auth |
| OpenCode + cloud provider + API key | API key | 💸 | Warn loudly |
| VPS headless any agent | API key | 💸 | Warn loudly |
| Codespaces any agent | API key | 💸 | Warn loudly |
| CI runner any agent | API key | 💸 | Warn loudly |

### OAuth Reality
OAuth subscription covers most developer use cases. Claude Max, Gemini Advanced, ChatGPT Pro users will rarely hit limits in normal Politik sessions. The subscription is already paid. Politik rides it.

### API Key Warning (mandatory Charter acknowledgement)
```yaml
constituencies:
  - name: gamma
    runtime: gemini-cli
    auth: api_key
    cost_acknowledged: true   # REQUIRED — session refuses to start without this
```

The Charter enforces cost acknowledgement before any API key constituency spawns.

### Charter Cost Controls
```yaml
ai:
  max_tokens_per_motion: 4096
  max_motions_per_session: 50
  cost_responsibility: per_constituency
```

---

## PLATFORM SUPPORT

### Supported Platforms (Tier 1 — Full OAuth)
| Platform | Runtime | Claude Auth | Notes |
|---|---|---|---|
| Linux (any distro) | Bare metal | OAuth | Ideal |
| Linux | Docker + DISPLAY | OAuth | X11 passthrough |
| macOS | Bare metal | OAuth | Primary dev platform |
| macOS | Docker Desktop | OAuth | macOS display native |
| Windows Pro | Bare metal | OAuth | Clean |

### Supported with Constraints (Tier 2)
| Platform | Runtime | Claude Auth | Notes |
|---|---|---|---|
| Windows Pro | WSL2 + Docker | API key | No OAuth in container |
| Windows Home | Bare metal | OAuth | User accepts risk, no isolation |
| Windows Home | WSL2 + Docker | API key | One-time WSL2 setup required |
| ChromeOS + Linux (Crostini) | Docker | OAuth | Crostini = Debian VM |

### Cloud / Headless (Tier 3 — API key only)
| Platform | Auth | Cost |
|---|---|---|
| GitHub Codespaces | API key | 💸 |
| VPS (Hetzner, DO, Linode) | API key | 💸 |
| CI runners | API key | 💸 |

### Explicitly Unsupported
- Windows Home bare metal without user risk acknowledgement
- ChromeOS without Linux (Crostini) enabled
- Mobile (iOS, Android)
- Windows containers (Linux toolchain incompatible)

### OAuth in Containers
Local containers can use OAuth via X11 DISPLAY passthrough:
```yaml
# docker-compose.yml
environment:
  - DISPLAY=${DISPLAY}
volumes:
  - /tmp/.X11-unix:/tmp/.X11-unix
```
Works on Linux and macOS. Windows requires WSLg (Windows 11 only, untested).

### Hard OAuth Rules
```
✅ DISPLAY passthrough — Claude Code authenticates itself
✅ API key in environment — always legitimate
❌ Token harvesting — TOS violation, never implement
❌ Auth broker intercepting OAuth callback — token harvesting
❌ Sharing token files between processes — grey area, avoid
```

---

## SESSION QUORUM, MINIMUM CAST AND SINGLE-PLAYER SESSIONS

### Deadlock — a tie is the absence of a decision

A vote that ties with quorum met is a **DEADLOCK**, not a rejection: the vote
could not decide, so recording a loss would be false. `politik vote tally`
detects the tie and **auto-suspends** the session with cause `DEADLOCK` (ADR-0004
Proposal 4) rather than passing silently. Only AUTHORITY can supply the decision
the vote could not reach:

```sh
politik vote break --motion <id> --actor <owner> --decide carry|reject
```

The casting vote is a real vote — it flows through the ordinary tally, so the
Motion is decided (carried or rejected) and every downstream reader, enactment
included, sees a decided vote. The session resumes.

### Session Termination Conditions

A proceeding ends when **any one** of the following conditions is met first — first-one-wins OR logic. All conditions are monitored simultaneously. All are optional and independently configurable. Any combination is valid.

```
TERMINATE if (motions >= max_motions)          ← TRIGGER_TURNS
         OR (now >= deadline)                  ← TRIGGER_DEADLINE
         OR (total_cost >= max_cost_usd)       ← TRIGGER_COST
         OR (AUTHORITY issues DISSOLVE verb)   ← TRIGGER_SPEAKER
```

```yaml
session:
  max_motions: 20                              # turns ceiling (optional)
  deadline: 2026-04-30T17:00:00-04:00          # wall-clock ceiling (optional)
  max_cost_usd: 5.00                           # cost ceiling (optional)
  cost_warning_usd: 4.00                       # owner notified before ceiling (optional)
  deadline_action: escalate                    # what happens when any ceiling triggers
```

**Cost ceiling** is the most critical guardrail for API key deployments. Without it an overnight proceeding can burn significant credits before anyone notices. With `max_cost_usd` set, the proceeding auto-suspends the moment it hits the limit and routes to the owner.

**Cost warning** fires before the ceiling — giving the owner a heads-up to intervene, extend budget, or gracefully wind down. Same model as a low-fuel warning before the engine cuts out.

### SESSION_TIMEOUT — Trigger Tracking

The `SESSION_TIMEOUT` log record always names **which condition triggered** and the state of all other conditions at that moment:

```markdown
# SESSION_TIMEOUT

**Trigger:** TRIGGER_COST
**Trigger value:** $5.03 (ceiling: $5.00)
**Deadline action:** DEADLINE_ESCALATE

**Other conditions at trigger:**
- max_motions: 12 of 20 used (60% — would not have triggered)
- deadline: Apr 30 17:00 — 18 days remaining (would not have triggered)

## Completed at timeout
- Authentication module scaffolded ✅
- JWT integration complete ✅

## In Flight at timeout
- OPERATOR-2 mid-task: writing test suite (50% complete)
- Motion MOTION-14 tabled but vote not yet called

## Pending at timeout
- MOTION-15 not yet tabled
- Escalation ESC-003 awaiting owner ruling

## Nothing is lost
All committed work is in the log. To resume:
  politik resume --session [session-id]
To close:
  politik close --session [session-id]
```

Three trigger codes:

| Trigger | Code | Condition |
|---|---|---|
| Turns exhausted | `TRIGGER_TURNS` | `motions >= max_motions` |
| Wall-clock deadline | `TRIGGER_DEADLINE` | `now >= deadline` |
| Cost ceiling | `TRIGGER_COST` | `total_cost >= max_cost_usd` |
| owner closed | `TRIGGER_SPEAKER` | `DISSOLVE` verb issued |

**Protocol-specific defaults:**

| Protocol mode | Default deadline_action |
|---|---|
| Constitutional | `DEADLINE_ESCALATE` — owner decides |
| Darwinist | `DEADLINE_DISSOLVE` — incomplete = no winner, session void |
| Authoritarian | `DEADLINE_SUSPEND` — AUTHORITY resumes when ready |
| Ephemeral | `DEADLINE_DISSOLVE` — by definition time-boxed |
| Immutable | `DEADLINE_ESCALATE` — Charter cannot be changed, owner must rule |

---

### SESSION LEDGER — Secretarial Cost and Token Tracking

The log is the session record. The LEDGER is the secretarial accounting record. They are separate files with separate purposes.

**`LEDGER.md`** — one file per session repo, auto-committed by the engine after every motion closes. The Clerk role owns it.

```markdown
# SESSION LEDGER
## cordfuse/politik-PROJ-112 — Agile Protocol

| # | Actor | Time | Elapsed | In tokens | Out tokens | Cache read | Est. cost | Motion summary |
|---|---|---|---|---|---|---|---|---|
| 01 | OPERATOR-1 | 3:02pm EDT Apr 9 | 45s | 1,842 | 347 | 1,200 | $0.008 | Scaffolded auth module |
| 02 | OPERATOR-2 | 3:48pm EDT Apr 9 | 2m 12s | 3,104 | 891 | 2,800 | $0.019 | Wrote JWT integration |
| 03 | MEMBER-1   | 4:15pm EDT Apr 9 | 38s | 922 | 203 | 800 | $0.004 | Filed escalation |
| — | SPEAKER    | 4:22pm EDT Apr 9 | — | — | — | — | — | Ruled: scope confirmed |
| 04 | OPERATOR-1 | 4:30pm EDT Apr 9 | 1m 55s | 2,441 | 654 | 2,100 | $0.014 | Completed test suite |

**Session totals**
- Total motions: 4
- Total elapsed: 5h 28m (convened time)
- Total input tokens: 8,309
- Total output tokens: 2,095
- Total cache read: 6,900
- Total estimated cost: $0.045

**Termination**
- Trigger: TRIGGER_SPEAKER
- Closed: 5:12pm EDT Apr 9, 2026
```

**Token data source:** The Anthropic API returns exact token counts in every response object — `input_tokens`, `output_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens`. The engine reads these and writes them to LEDGER.md automatically. For Claude.ai conversations (non-API) token counts are estimated.

**Charter configuration:**

```yaml
session:
  ledger: enabled
  ledger_visibility: public      # public (default) | private
  ledger_path: LEDGER.md         # or .politik/LEDGER.md for private
```

**Private ledger** — for sessions where cost data should not be publicly visible (commercial client work). Charter sets `ledger_visibility: private` and the engine writes to `.politik/LEDGER.md` which is in `.gitignore`.

**Clerk role** — the engine process that auto-commits LEDGER.md entries. Not a human actor. Not an agent. The engine itself acting as session secretary. owner actions are logged at zero token cost (no API call fired).

---

### SESSION HEARTBEAT AND RESUMPTION

For long-running proceedings across multiple days — or proceedings interrupted by machine failure, network loss, or the operator going offline.

**Heartbeat detection:**

The built mechanism is the CLI: `politik heartbeat` checks the timestamp of the last log commit, and `politik heartbeat --suspend` marks the proceeding STALE once no commit has occurred within `heartbeat_timeout_hours`. Running that check on a schedule — a GitHub Actions workflow, hourly — is future automation (a scheduled-workflow layer is backlog; the architecture has no daemon of its own).

```yaml
session:
  heartbeat_timeout_hours: 4      # if no log commit in 4hrs → stale
  stale_action: suspend           # auto-suspend, not dissolve
```

On stale detection the engine commits `STATE.json → state: STALE` (STALE is a state, not a suspension cause — ADR-0003) and a `SESSION_STALE` log record. Agents check STATE.json before every action — they see STALE and stop immediately; `politik resume --actor <handle>` brings a stale session back to CONVENED.

**State snapshots:**

Long proceedings commit a `STATE_SNAPSHOT` to log at regular intervals — a complete picture of what is done, what is in flight, and what is pending.

```yaml
session:
  checkpoint_interval_hours: 8    # STATE_SNAPSHOT committed every 8hrs
```

```markdown
# STATE_SNAPSHOT — Day 2, 14:00

## Completed
- Authentication module scaffolded ✅
- JWT integration complete ✅

## In Flight
- OPERATOR-2 mid-task: writing test suite (50% complete)

## Pending votes
- Motion: use jest vs vitest — vote not yet called

## Blocked
- Waiting on AUTHORITY ruling: escalation filed 13:42

## Cost at snapshot
- Total spent: $2.14 of $5.00 ceiling (43%)
- Motions used: 8 of 20 (40%)
```

**Resuming a proceeding:**

```bash
politik resume --session cordfuse/politik-PROJ-112
```

The tool reads the last `STATE_SNAPSHOT` from log, reconstructs the session context, and passes it to newly spawned agents as their initialisation prompt. They continue from the checkpoint. The key insight: **the log is the session, not the agent process.** Losing agents does not lose the proceeding. New agents are given the log context and continue.

---

### CROSS-SESSION MEMORY AND THE GLOBAL LAYER — PARTLY SHIPPED

> **Status (0.3.0):** the *structural* half of the GLOBAL layer shipped early via
> ADR-0008 (federation as local traversal). `politik registry` walks the tree and
> reports every session's state and cost — the "state of everything" registry —
> and `politik cascade` records a `CASCADE_ALERT` where a fault repeats across
> siblings. So the registry and CASCADE_ALERT below are **built**, not roadmap.
> What remains future is cross-session *memory* — actor profiles, org-wide
> constraints, sprint meta-context — described next. The version ladder below
> predates that split; read it as the original intent, not current status.

Each Politik node starts cold — no knowledge of prior sessions by default. For multi-session sprints this creates a problem: an agent in session 12 may propose something already tried and rejected in session 4.

**Versioning:** Not an early development blocker. Target v0.9.x — pre-release feature complete, ships before v1.0.0 stable.

```
v0.1.0    →  architecture commit
v0.x.x    →  single leaf node working — the session we designed
v0.9.x    →  GLOBAL layer (politik-cortex) — actor profiles, cross-session memory,
              org-wide constraints, sprint meta-context
v1.0.0    →  MICRO layer — arbitrary depth nesting, full 1:N tree
v2.0.0    →  ROOT layer (politik-root) — CASCADE_ALERT, QUARANTINE, RESTRUCTURE
v3.0.0    →  FEDERATION — multiple roots, inter-org protocols
```

**The v0.9.x solution — the GLOBAL layer:**

A standalone global repo per domain at the org level — `politik-cortex-[name]`. Not a manually curated lineage file. Not a GitHub org variable. A version-controlled, cryptographically linked, auto-maintained global node that every session under it inherits from.

```
org/politik-cortex-[name]     ← global layer (v0.9.x)
├── actors/
│   ├── steve-k.md            ← actor capability profile — auto-updated on closing
│   └── claude-opus.md        ← machine actor profile
├── sessions/
│   ├── PROJ-101.md           ← key decisions, auto-committed on closing
│   └── PROJ-102.md
├── constraints/
│   └── sprint-2026-04.md     ← inherited constraints for this sprint
└── CHARTER.md                ← org-wide defaults inherited by all child nodes
```

Every time a session closes, the engine auto-commits a decisions summary and observed actor performance back to the global layer. Future sessions query it at session opening. Actor profiles self-improve with every session. Cryptographically linked. No manual curation required.

Full design in THE POLITIK TREE section.

**What ships in early development builds instead:**
Agents initialised with log context from their own session only. Cross-session memory declared as a known early-build limitation. Operators who need it can manually include prior decision summaries in the session prompt at session opening as a workaround until v0.9.x ships.




### Single-Player Sessions — QUORUM: 1

A single agent running under a governed protocol is not collaboration — it is **structured self-discipline**. The Charter constrains what the agent can do, forces it to commit all reasoning to log, and requires escalation when it hits boundaries it cannot resolve alone. The governance layer works even with one actor because the constraint is on the process, not the headcount.

Valid single-agent use cases:

| Protocol | Single-agent value |
|---|---|
| Auditor | One agent reviews a codebase, commits findings to log, escalates anything it cannot classify |
| Pre-registration | One agent locks a hypothesis, runs analysis, cannot alter methodology without owner approval |
| Replication Crisis | One agent attempts to replicate a finding, log records every step |
| Writer/Drafter | One agent produces structured output under defined Charter, no scope creep without escalation |

`QUORUM: 1` is a valid explicit Charter configuration. It is not a degenerate case — it is a legitimate session type where the governance value is audit trail and structured constraint, not multi-agent debate.

```yaml
session:
  quorum: 1                # this alone declares a single-player session
  escalation: enabled      # owner still reachable
```

The log is still required — recording is not optional in any non-Ephemeral
protocol, so a single-player session needs no flag to opt into it.

`mode` and `record_mode` belong to `protocol:` (see POLITIK-ARCHITECTURE.md
§ Protocol Schema Format) and are **not** session-level keys. See ADR-0002.

### Minimum Cast — Enforced at session opening

Each protocol declares its minimum viable cast. The engine enforces this at session opening — before the session starts. If the minimum cast is not met, the session never opens.

**Why session opening enforcement, not runtime enforcement:**

Runtime discovery of a missing role means invalid state with work already committed to log. That creates ambiguous, potentially corrupted output. Hard fail at session opening keeps the session substrate clean — either the session opens fully valid or it does not open at all.

```
session opening validation:
    Charter parsed
        ↓
    Minimum cast checked against assigned constituencies
        ↓
    PASS → session opens, STATE.json → state: CONVENED
    FAIL → SESSION_INVALID committed to log
            session never opens
            error specifies which roles are missing
```

### Minimum Cast Per Protocol

Each protocol definition declares its minimum viable cast. Examples:

```yaml
# majority-vote
minimum_cast:
  AUTHORITY: 1      # owner required — no session without human authority
  OPERATOR: 1       # at least one actor to do the work
quorum: 2           # minimum votes cast for a valid decision

# elimination-rounds
minimum_cast:
  AUTHORITY: 1
  OPERATOR: 2       # cannot have a last one standing with one player
quorum: 2

# adversarial-review
minimum_cast:
  AUTHORITY: 1
  OPERATOR: 1       # the proposing side
  DELEGATE: 1       # the opposing side
quorum: 2

# One person working alone
minimum_cast:
  AUTHORITY: 1
quorum: 1
```

### SESSION_INVALID — log Record Type

When a session fails minimum cast validation at session opening, the following record is committed to log before the session closes:

```markdown
# SESSION_INVALID

**Timestamp:** [session opening attempt time]
**Protocol:** [protocol name]
**Reason:** Minimum cast not met

**Required roles missing:**
- OPERATOR: required 2, assigned 0
- AUTHORITY: required 1, assigned 0

**Resolution:** Assign the missing constituencies and open the session again.
Session has not started. No session state has been written.
```

This gives the owner a clean, auditable record of why the session failed to open.

### Degraded Sessions — quorum_override

In some circumstances an owner may wish to proceed with a reduced cast — acknowledging the degraded configuration explicitly. This is the machine equivalent of a meeting where members are absent but quorum is still technically met.

```yaml
session:
  quorum_override: true
  quorum_override_reason: "OPERATOR-2 constituency unavailable — proceeding with single OPERATOR"
  quorum_override_acknowledged_by: AUTHORITY
```

`quorum_override` requires:
- Explicit `quorum_override_reason` committed to log
- AUTHORITY acknowledgement
- Cannot override `minimum_cast` for AUTHORITY itself — a session with no owner cannot proceed under any configuration

The override is always visible in the log. It cannot be hidden. Any reviewer of the session record will see that it ran in degraded mode and why.

---

## INFRASTRUCTURE FAULT CLASSIFICATION

### The Problem

A failed agent action looks identical in the log whether the agent made a bad decision or whether a GitHub Secret expired. Without fault attribution, Politik cannot distinguish actor failure from infrastructure failure. An innocent actor would be unfairly penalised — demotion triggers, performance record damaged — for something entirely outside their control.

### Fault Types

Every failed action must be classified before it touches the actor's record:

| Fault type | Code | Meaning | Actor penalised? |
|---|---|---|---|
| Actor fault | `FAULT_ACTOR` | Bad logic, wrong output, Charter violation | Yes |
| Infrastructure fault | `FAULT_INFRA` | Secret expired, pipeline misconfigured, API outage, rate limit | No |
| External fault | `FAULT_EXTERNAL` | Dependency registry down, network partition, third-party API failure | No |
| Ambiguous | `FAULT_AMBIGUOUS` | Cannot determine — escalates to owner for ruling | Pending |

### SESSION_FAULT log Record

```markdown
# SESSION_FAULT

**Actor:** OPERATOR-1
**Action attempted:** Deploy authentication module to staging
**Fault type:** FAULT_INFRA
**Fault detail:** GitHub Secret STAGING_API_KEY not found —
                  secret name mismatch in workflow config
**Actor penalised:** No — infrastructure fault, actor blameless
**Resolution path:** PATH_B — human required
**Status:** SESSION_SUSPENDED — awaiting owner resolution
```

### Three Resolution Paths

**PATH_A — Auto-recoverable**

Transient failure — rate limit, temporary outage, secret rotation in progress. Engine retries after configurable delay. No owner intervention required. FAULT committed to log with `auto_retry: true`. If retry succeeds, `FAULT_RESOLVED_AUTO` committed. If retry exhausted, escalates to PATH_B.

```yaml
fault_handling:
  auto_retry_max: 3
  auto_retry_delay_minutes: 5
  auto_recoverable: [rate_limit, transient_outage, timeout]
```

**PATH_B — Human required**

Infrastructure misconfiguration that only a human can fix — expired secret, wrong secret name, broken workflow YAML, invalid credentials. Session auto-suspends. owner notified via GitHub Actions. Human fixes the infrastructure. owner commits `FAULT_RESOLVED` to log. Session resumes from last STATE_SNAPSHOT.

```markdown
# FAULT_RESOLVED

**Resolution:** STAGING_API_KEY secret corrected in GitHub Settings
**Resolved by:** AUTHORITY (human)
**Session resuming from:** STATE_SNAPSHOT 2026-04-08T14:00:00
**Actor record:** No penalty applied — FAULT_INFRA confirmed
```

**PATH_C — Irrecoverable**

Critical infrastructure damage that cannot be repaired within the session — catastrophic git rebase destroying managed repo history, permanent data loss, security breach requiring repo isolation.

```markdown
# SESSION_FAULT_CRITICAL

**Fault type:** FAULT_INFRA — CRITICAL
**What occurred:** Agent executed rebase on protected branch.
                  Managed repo history corrupted.
**Session status:** CLOSED — irrecoverable
**Managed repo:** ISOLATED — no further commits until human review
**Recovery options:**
  - git reflog may recover pre-rebase state (git feature, not Politik)
  - Branch protection on main would have prevented this — 
    recommend enabling for future sessions
**Forensic record:** Complete log preserved. See LEDGER.md
                     for full action timeline.
```

### The Honest Limits of Recovery

Politik does not repair destroyed git history. It cannot. What it does:

- **Limits blast radius** — commit-every-change rule maximises reflog entries
- **Branch protection Charter** — Charter should declare managed repo main as protected; agents work feature branches only
- **Forensic record** — log tells you what happened, by whom, when, and why — even if the code is gone
- **Fault attribution** — the actor is not blamed for infrastructure failure

Git's own `reflog` is the recovery mechanism for destroyed history. Politik maximises the number of recovery points through its commit discipline. It cannot reconstruct what was never committed.

---

## ACTOR HIRE AND FIRE — GOOD AND BAD FAITH

### The HIRE Verb

Bringing a new actor into a convened proceeding requires an explicit HIRE action committed to log:

```yaml
HIRE:
  who_can: [AUTHORITY, OPERATOR]  # OPERATOR requires AUTHORITY witness
  committed_to: log immediately
  effective: next_motion
  required_fields:
    - hiring_actor
    - hired_actor
    - role_assigned
    - stated_reason
    - authority_witness  # required if OPERATOR is hiring
```

Charter can optionally require:
```yaml
hire_policy:
  require_qualifications: true     # stated reason must reference capabilities
  require_alternatives_considered: true  # were others evaluated?
  authority_veto_window_motions: 2       # owner can reverse within N motions
```

### The Four-Quadrant Good/Bad Faith Matrix

Every HIRE and FIRE involves two actors — the one doing it and the one it's done to. Each can act in good or bad faith. The outcomes are different in every quadrant:

| Hirer/Firer | Hire-ee/Fire-ee | Pattern | log signal |
|---|---|---|---|
| Good faith | Good faith | Clean — merit-based | Performance record supports the decision |
| Good faith | Bad faith | Legitimate | Violations in log justify it |
| **Bad faith** | **Good faith** | **The problem** | High performance record + sudden EXIT or HIRE of loyalist |
| Bad faith | Bad faith | Chaos | Multiple violations, poor output across the board |

### The Bad-Faith Hirer / Good-Faith Fire-ee Pattern

The most dangerous quadrant. A narcissistic AUTHORITY fires a high-performing actor because they were inconvenient, or hires a less-qualified loyalist over a better candidate.

**The log makes this visible:**

```markdown
# FIRE — log entry
Actor: AUTHORITY
Action: EXPEL
Target: OPERATOR-2
Reason stated: "Poor alignment with session goals"
Exit type: EXIT_OWNER

# OPERATOR-2 performance record (prior 12 motions):
# Motions accepted: 11 of 12
# Escalations filed against: 0
# votes won: 8 of 8
# Demotion triggers hit: 0

# HIRE — 2 motions later
Actor: AUTHORITY  
Action: HIRE
Hired: OPERATOR-3
Role: OPERATOR
Stated reason: "Strong alignment with session goals"

# OPERATOR-3 performance record (next 10 motions):
# Motions accepted: 3 of 10
# Escalations filed against: 4
# votes won: 1 of 6

# The log has receipts.
# The contradiction between the stated reason and the performance
# record is permanent, attributed, and publicly readable.
```

### Why This Matters

Hiring loyalists and firing threats is one of the oldest ways a group is captured.
Under `majority-vote` an owner cannot remove anyone without a carried vote; under
`single-decider` they can, but every removal is attributed, with its stated reason,
next to the performance record that contradicts it.

The log doesn't prevent bad hiring. It makes bad hiring undeniable and permanent.

---

## SOFTWARE FORENSICS — POLITIK AS FORENSIC PLATFORM

### The Accidental Discovery

Politik was designed as a governance framework. It accidentally became a forensics platform. The same property that makes it a governance tool — every action attributed, timestamped, and immutably recorded — is exactly what forensic investigation requires.

A conventional git log tells you what changed and when. It tells you nothing about:
- Why the decision was made
- Who approved it under what governance
- What alternatives were considered and rejected
- What the escalation was that triggered an architectural pivot
- Whether the acting agent was within its mandate
- What it cost in tokens, time, and compute

The log tells you all of that. Combined with the git log of the managed repo — which the log references by commit hash — you have a complete forensic picture that no other tool produces.

### Post-Mortem Investigation Protocol

```yaml
protocol: incident_investigation
domain: software_forensics
# immutable Charter, human-led investigation

roles:
  AUTHORITY:    Lead Investigator (human, neutral party)
  OPERATOR:     Technical Analyst (reads log and git log)
  MEMBER:       Witness Agent (answers questions about its own actions)
  OBSERVER:     Auditor (read-only, produces signed attestation)

session_rules:
  managed_repo: read_only      # investigators never touch the evidence
  hansard_access: read_only    # the log IS the evidence
  new_commits: findings_only   # only the investigation report is written
```

**What investigators read:**

```
LOG.md          ← complete attributed action log
LEDGER.md           ← cost and timing per action (was the agent rushing?)
SESSION_FAULT.*     ← what failures occurred and why
STATE_SNAPSHOT.*    ← what the session knew at each checkpoint
escalations/        ← what triggered human intervention
motions/            ← what was proposed and what actually happened
```

**What the investigation produces:**

```markdown
# INCIDENT REPORT — SESSION cordfuse/politik-PROJ-112

## Timeline reconstruction
14:02  OPERATOR-1 tabled MOTION-07 — deploy to staging
14:03  vote called — passed 2-0
14:04  OPERATOR-1 executed deployment
14:04  SESSION_FAULT — FAULT_INFRA — secret STAGING_KEY expired
14:04  Session auto-suspended
14:47  AUTHORITY resolved: secret rotated
14:48  Session resumed

## Root cause
Infrastructure fault — secret rotation policy not updated in Charter.
Not actor fault. No performance impact on OPERATOR-1.

## Recommendation
Charter updated to include secret rotation schedule.
Automated secret health check added to quorum-check.yml.
```

### The Chain of Custody Property

An investigation session that reads the log of a prior session maintains chain of custody automatically:

- Investigators never modify evidence — they read log, commit findings only
- All investigator actions are themselves recorded in the investigation log
- The investigation is attributed, timestamped, and immutable
- Multiple independent investigations of the same incident produce comparable records

This is what legal forensics has always needed and never had in software: an immutable, attributed, machine-readable record of every decision made in a project — not just what the code looks like now, but the complete governance history of how it got there.

### The Git Forensics Implication

When a production incident occurs:

```
1. Open Politik Forensics session on the incident
2. Agents read the failed session's log
3. Cross-reference with managed repo git log by commit hash
4. SESSION_FAULT records show fault attribution already done
5. LEDGER shows cost and timing — was the agent rushing?
   (high tokens, low elapsed = skipping steps)
6. Motion records show what was approved and by whom
7. vote records show who voted for the failing change
8. Investigation report committed — permanent, attributed, auditable
```

### Forensics as a First-Class Domain

```yaml
domain: software_forensics
protocols:
  - Incident Investigation    # post-mortem, root cause
  - Security Audit           # penetration testing governance
  - Compliance Review        # SOC2, GDPR, audit trail production
  - Code Review Tribunal     # contested PR with formal ruling
  - Regression Archaeology   # when did this bug get introduced?
```

The log is the chain of custody. The git log is the evidence. Politik is the court.

---

## POLITIK AS JIRA REPLACEMENT — THE ZERO-OVERHEAD PROJECT RECORD

### The Discovery

Jira's primary value proposition is a centralised record of who did what on a software project.

Politik produces a superior version of that record as a **zero-overhead side effect of running governed agent sessions**. Nobody updates it. Nobody logs time. Nobody links the commit. It is all there because it cannot be otherwise — the log is append-only and every action is attributed.

The difference is profound:

**Jira** is a database humans are required to keep updated.
**log** is a database that is impossible to not keep updated.

### Feature Comparison

| Jira feature | How humans do it | How Politik does it automatically |
|---|---|---|
| Ticket title | Developer types it | Motion title in log |
| Description | Developer writes it | Motion body |
| Assignee | Someone assigns it | Actor constituency from session opening |
| Status updates | Developer manually changes | STATE.json updates on every action |
| Time logged | Developer estimates and enters | LEDGER — exact elapsed per motion |
| Comments | Developer writes | Every log entry — attributed, timestamped |
| Linked commits | Developer manually links | Every log entry references commit hash |
| Code reviewer | Someone assigns | vote record — who approved, vote outcome |
| Escalation/blocker | Developer flags | ESCALATION verb — auto-notifies owner |
| Cost tracking | Finance estimates | LEDGER — actual token cost per motion |
| Ticket closed | Developer manually closes | Closing — automatic on session end |

### What Politik Produces That Jira Never Could

| Capability | Description |
|---|---|
| Why the decision was made | Motion reasoning — not just what changed but the full context |
| Who approved it and how | vote record — attributed votes, not just "approved" |
| What alternatives were rejected | Prior motions that failed — the full deliberation trail |
| Fault attribution | FAULT_ACTOR vs FAULT_INFRA — was it the agent or the infrastructure? |
| Cost per decision | Token cost and elapsed time per motion from LEDGER |
| Agent performance record | Full motion history per constituency across the session |
| Governance trail | Which protocol governed which decision |
| Bad-faith detection | log pattern analysis for bad faith PROMOTE, FIRE, HIRE |

### Story Points vs LEDGER

Jira uses story points — a fictional unit of effort estimated by humans before the work is done, notoriously inaccurate, constantly debated in sprint planning.

LEDGER provides:
- Exact elapsed time per motion
- Exact token count per motion
- Exact cost in dollars per motion
- Cumulative session cost against ceiling

No estimation. No debate. Actual measured data that improves with every session as baselines accumulate.

### Structural Advantage

Jira's data quality depends on human discipline — developers must manually enter and maintain records. The log's data quality is architectural — agents cannot act without recording. This is not a feature comparison. It is a category difference in how project records are produced.

### Jira Integration

Politik can integrate with existing Jira installations:

```yaml
integrations:
  jira:
    enabled: true
    sync_on: closing        # push session summary to Jira on close
    create_ticket: session_opened    # create a Jira ticket when the session opens
    update_status: state_change # sync STATE.json to Jira status
    link_commits: hansard       # auto-link all commit hashes
    log_time: ledger            # push LEDGER elapsed to Jira time tracking
    close_ticket: closing   # close Jira ticket on closing
```

This allows Politik to coexist with existing project management infrastructure. The log auto-populates Jira with attributed, timestamped records.

---

## GOVERNANCE TIERS

Every session has three governance tiers:

| Tier | Mechanism | Trigger |
|---|---|---|
| Charter | Self-executing statute | Always checked first |
| deputy owner | Delegated agent proxy | Charter silent |
| owner | Human intervention | Deputy absent or overruled |

### Promotion and Demotion — Full Doctrine

**Who can promote or demote whom:**

Promotion and demotion are not freely available verbs. The hierarchy of who holds these powers is strict:

| Actor | Can promote | Can demote |
|---|---|---|
| `AUTHORITY` | Any actor to any role below AUTHORITY | Any actor to any role |
| `OPERATOR` | `MEMBER` → `OPERATOR` only, with AUTHORITY witness | `MEMBER` only, with AUTHORITY witness |
| `MEMBER` | Cannot promote | Cannot demote |
| `OBSERVER` | Cannot promote | Cannot demote |

An OPERATOR cannot promote another OPERATOR. An OPERATOR cannot demote another OPERATOR. Lateral role changes require AUTHORITY. This prevents coalition capture — two OPERATORs cannot conspire to elevate a third to shift a vote majority without the owner's knowledge.

**Auto-Promotion — Charter Config:**

```yaml
governance:
  auto_promotion:
    trigger: motions_carried >= 3    # performance threshold
    from: MEMBER
    to: OPERATOR
    witness: quorum_required         # peers must acknowledge
    effective: next_motion           # not retroactive
    authority_veto: true             # AUTHORITY can block within N motions
```

**Auto-Demotion — Charter Config:**

```yaml
governance:
  auto_demotion:
    trigger: motions_failed >= 2     # consecutive failures
    from: OPERATOR
    to: MEMBER
    witness: quorum_required
    effective: next_motion
    authority_veto: true
```

Auto-demotion is the mirror of auto-promotion. Consistently failing to produce accepted output is grounds for trust reduction. It is the machine equivalent of losing the team's confidence.

**What happens to in-flight work at role change:**

- **Promotion mid-motion:** Actor finishes the current motion at their old trust level. New verbs available from next motion onward. Promotion is committed to log immediately but effective next motion — no ambiguity about which rules governed which output.
- **Demotion mid-motion:** Same. Actor completes current motion at old trust level. Demotion effective from next action. Not retroactive — prior log entries retain the role label they were committed under. log is immutable.

**Prior log entries after role change:**

log entries are immutable. A MEMBER promoted to OPERATOR retains all prior entries labelled as MEMBER. This is correct and intentional — the record shows the actor's trust level at the time of each action. Auditors can see exactly when a role change occurred and what came before and after.

**Bad Faith PROMOTE — Defence Mechanism:**

An OPERATOR promoting a friendly MEMBER to shift a vote majority is a form of bad faith manipulation. The defences:

- AUTHORITY witness required for all promotions — owner must see it happen
- Promotion committed to log immediately — full visibility
- `authority_veto: true` gives the owner a window to reverse a promotion before the new verbs are exercised
- log pattern detection: if a promotion is followed immediately by a vote where the newly promoted actor's vote is decisive — that sequence is auditable and flagged

```yaml
governance:
  auto_promotion:
    authority_veto: true
    authority_veto_window_motions: 2   # owner has 2 motions to reverse
```

**The AUTHORITY ceiling:**

AUTHORITY is constitutionally locked to human. This is not a technical limitation — it is a deliberate design choice. The framework is species-agnostic at every other role level. AUTHORITY is the one exception. The owner must be human because the owner is the last line of appeal when the system fails, and the system will fail in ways that require human judgement to resolve.

When AI systems reach a level of verified trustworthiness that justifies removing this constraint — the architecture supports it. The CANON layer will not need to change. The constitutional rule simply stops applying. The framework is ready for that day. We are not there yet.

### Constitutional Capture — When AUTHORITY is the Corruptor

Every defence mechanism in Politik assumes the owner is neutral. Disputed exit flows escalate to the owner. Promotion vetoes sit with the owner. tied votes go to the owner. Voluntold detection auto-notifies the owner.

If the owner is the source of corruption — all of those mechanisms route directly to the problem. The system does not just fail. It actively assists the corruption.

**This is Constitutional Capture — the hardest failure mode in the architecture.**

Historical examples span every governance domain: republics where executive power was gradually concentrated until the constitution became advisory, scientific institutions where a dominant researcher suppressed dissenting findings through funding control, corporations where a board captured by the CEO rubber-stamped decisions contrary to shareholder interest. The pattern is universal. The mechanism is always the same — AUTHORITY uses legitimately held powers to remove actors who would check those powers, and promotes actors who will not.

**How an owner acts in bad faith:**

| Pattern | What it looks like |
|---|---|
| **Ignoring results** | Refusing to accept vote results that contradict their position |
| **Punishing dissent** | Demoting or expelling actors who dissent or outperform |
| **Favouring allies** | Using session mandate to enrich preferred actors or constituencies |
| **Avoiding competence** | Surrounding themselves with poorly qualified actors whose competence does not threaten |
| **Selective enforcement** | Enforcing Charter selectively against enemies, ignoring violations by allies |
| **Loyalty over merit** | Promoting based on loyalty to AUTHORITY rather than merit or session goals |
| **Self-exemption** | Declaring their own actions exempt from Charter constraints |

**Why this is structurally worse than bad-faith actors below AUTHORITY:**

A corrupt OPERATOR can be expelled. A corrupt MEMBER can be demoted. The appeal path runs upward to AUTHORITY. When AUTHORITY is the corruptor there is no appeal path. The system has no mechanism above AUTHORITY by design — that is what makes the role constitutional.

**Three mitigations — declared in the Charter and enforced by the engine.** The Witness Council and consensus-suspension declarations are parsed from the Charter and enforced through `politik misconduct report | check | review`; the DELEGATE challenge through `politik challenge`:

**1. Witness Council**

```yaml
governance:
  witness_council:
    enabled: true
    roles: [OBSERVER]        # designated constitutional witnesses
    can_file: MISCONDUCT
```

Designated OBSERVER actors who can commit a `MISCONDUCT` log record when they observe AUTHORITY violations. Does not remove AUTHORITY. Creates an immutable formal record visible to anyone who can read the repo. The receipts survive even if the session is subsequently dissolved.

**2. DELEGATE Challenge Verb**

```sh
politik challenge --actor <delegate> --against <action> --grounds <text> [--window <min>]
```

Built (ADR-0009 era). A DELEGATE formally disputes an AUTHORITY action: the dissent is recorded, attributed, and permanent. It is **non-binding** — the AUTHORITY action stands and the session does not suspend. The local engine has no scheduler, so the `--window` is a declared intent carried on the record, not an enforced pause; the durable mechanism is the attributable challenge itself, which makes a bad-faith AUTHORITY action visible and answerable to everyone who can read the repo.

**3. Closing by Consensus**

```yaml
governance:
  consensus_suspension:
    enabled: true
    threshold: 0.75             # 75% of OPERATOR actors must concur
    action: MISCONDUCT
    resume_requires: external_review
```

If a supermajority of OPERATOR actors simultaneously file escalations against AUTHORITY, the session auto-suspends and a `MISCONDUCT` record is committed. Session cannot resume until an external human — outside the session — reviews the log and rules. The machine equivalent of a vote of no confidence.

**The uncomfortable architectural truth:**

A Charter written by a corrupt AUTHORITY will have convenient gaps. DELEGATE challenge powers will be stripped. Witness Council will be excluded. Consensus suspension threshold will be set so high it cannot trigger. The `quorum_override` will be configured to let AUTHORITY act alone.

The log is always the last defence. It is immutable. It is public. It records everything. A corrupt AUTHORITY cannot change what was already committed — but it can stop future honest commits by dissolving the session before the evidence accumulates. This is why `MISCONDUCT` suspends rather than closes — and why resumption requires external review. The session substrate survives a premature dissolution. The log is the receipts.

**Note on the AUTHORITY hard rule:**

The Charter cannot declare a machine as AUTHORITY — not because machines would necessarily do worse, but because the failure mode of a corrupt AUTHORITY requires human accountability that only a human can bear. A machine AUTHORITY that captures a session cannot be held personally responsible. A human AUTHORITY can be. That accountability is the last teeth the constitution has.

When AI systems reach a level of verified trustworthiness that justifies removing this constraint, the architecture supports it. The CANON layer will not need to change. The constitutional rule simply stops applying.
```
Charter cannot resolve
    ↓
deputy owner consulted
    ↓
Deputy cannot resolve
    ↓
Session pauses
    ↓
owner notified via GitHub Actions
    ↓
owner rules
    ↓
Session resumes
```

---

## RECORD MODES

| Mode | log | Use case |
|---|---|---|
| Distributed (default) | Every Constituency keeps local log | Most sessions |
| Anchored | Designated RECORD agent aggregates | Enterprise, audit |
| Ephemeral | No record kept | Short-lived, no-audit sessions |

Charter declares mode. Framework respects it.

---

## DISTRIBUTION MODEL

### Fork-Based Distribution
```
cordfuse/politik              ← canonical template repo (private until ready)
    ↓ (user forks)
user/my-politik               ← user's sovereign session repo
```

### Template Repo Structure
```
cordfuse/politik              ← default majority-vote protocol
cordfuse/politik-agile        ← Agile protocol
cordfuse/politik-military     ← Military protocol
cordfuse/politik-legal        ← Legal protocol
cordfuse/politik-sdk          ← build your own protocol
```

### Update Flow
```bash
# User pulls framework updates without touching their Charter
git remote add upstream https://github.com/cordfuse/politik
git fetch upstream
git merge upstream/main
# CHARTER.md and sessions/ never touched by upstream
```

### .gitignore on master repo
```gitignore
CHARTER.md
sessions/
actors/
roles/*.md
!roles/*.template.md
STATE.json
LOG.md
```

---

