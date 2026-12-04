# Plan — Model Pinning, Actor and Role Files Removed

**Attribution:** Steve Krisjanovs, Cordfuse
**Status:** Built on `feat/v0.6.2-model-pinning`; awaiting merge
**Target release:** v0.6.2 (breaking; acceptable pre-1.0 with no users yet)
**Parent:** [`CLAUDE.md`](../../CLAUDE.md) · supersedes the capability half of
[ADR-0013](../adr/0013-rule-defined-protocols.md)

---

## Why

1. **Politik never chooses a model.** `politik run --agent claude-code` spawns the
   CLI with its own default model. No model flag is ever passed: the spawn
   arguments are only the JSON-output and sandbox flags (`src/runner.ts`).
2. **The declared model is an unchecked claim.** `actors/<handle>.md` declares a
   `model`, `politik run` matches it against the seat's `model.required`, and the
   agent then runs whatever model its CLI defaults to. The ledger records the
   model that actually ran (when the CLI reports it), but nothing compares the two.
3. **Actor profiles carry almost nothing else.** After v0.6.0 a profile holds
   `role` (unused), `hard_skills` and `mandate_alignment` (self-declared strings
   nothing can check), `knowledge_cutoff` (implied by the model) and `model`. The
   file is read in one place, the capability check in `politik run`; hiring never
   reads it, so human actors are never checked; its prose reaches no one.
4. **The research depends on it.** H2 asks whether mixing vendors restores
   independence. A study must know, and fix, which model filled each seat. Today a
   vendor can change its CLI default between runs and the experiment changes with
   it, unrecorded.

## Finding that shapes the design

The model must be set **per actor, not per seat**. A Charter seat is one role
with N slots (`constituencies: - role: OPERATOR, slots: 3`). H2's mixed-vendor
arm puts three OPERATORs from three vendors in the same seat, so a single
`model` on the seat cannot express it. The seat can say which models are
**allowed**; each actor says which one it **runs**.

## Decisions

1. **Remove `actors/<handle>.md` and the capability check.** Delete
   `src/capability.ts`, `parseProfile`, `checkCapability`, the `actors/` folder
   from the scaffold, and the Charter seat fields `hard_skills`,
   `mandate_alignment` and `model.preferred` / `knowledge_cutoff_minimum`.
2. **The agent and model are set when the actor is hired, and recorded in the log.**
   `politik actor hire --subject op-1 --seat OPERATOR --agent codex-cli --model gpt-5.5`.
   The ACTOR_HIRED entry gains `Agent` and `Model` fields. The log is append-only,
   so an actor's model cannot change silently mid-session; changing it means a
   recorded exit and re-hire. Human actors are hired with neither.
3. **The Charter seat constrains, the hire chooses.** A seat gets `models:` — a
   list of allowed model ids, or absent for any. The existing seat `agent:` field
   becomes `agents:` (allowed list) for the same reason. Hiring refuses a model or
   agent the seat does not allow. The Charter is sealed at opening, so the
   allowed set cannot change mid-session.
4. **`politik run` takes the agent and model from the hire entry.** `--agent`
   becomes optional and, if given, must match. The model is passed through the
   CLI's own flag:

   | Agent | Flag | Ledger reports the model? |
   |---|---|---|
   | claude-code | `--model` | yes (`modelUsage`) |
   | codex-cli | `-m` | no — parser returns `null`; fix if the JSON stream carries it |
   | gemini-cli | `-m` | yes (`stats.models`) |
   | qwen-code | `-m` | yes (`stats.models`) |
   | opencode | `-m` (`provider/model`) | yes (`modelID`) |
   | antigravity | `--model` | no — usage not parsed yet |
   | copilot | `--model` | no — usage not parsed yet |
   | aider, goose | not installed here; verify before enabling | no |

   An agent with no known flag refuses a hire that names a model, rather than
   pretending to pin it.
5. **Verify after the turn.** When the ledger reports a model, compare it with the
   hired one. A mismatch appends a `MODEL_MISMATCH` entry and the turn counts as
   failed (its acts stand in the log, flagged). When the CLI does not report a
   model, the ledger row says `model: unverified` — never assumed.
. **Remove `roles/*.md`; describe the roles in `AGENTS.md`.** Scaffold writes one
   prose file per role. The engine never reads them, no agent sees them, and their
   verb lists are hand-written copies of `ROLE_VERBS` that can drift. The session's
   `AGENTS.md` — the file the owner's harness actually reads — gains a roles section
   generated from `ROLE_VERBS` (`src/canon.ts`), so the description cannot disagree
   with the engine. `init` stops creating `roles/`. End state: a session holds no
   actor or role markdown; who plays which seat lives in the log, what each seat
   allows lives in the Charter.

## Decided with Steve

- **POLITIK-ARCHITECTURE.md is amended by ADR-0014**, in place, with an
  amendment-log entry and each amended passage marked: § Actor Capability Profile,
  the "actor capability profile" controlled-variable line in § Research, and
  `roles/*.md` in the session layout and file-sovereignty table.
- **Exact model-name match** between the hire and the ledger's report. A per-agent
  normaliser is added only where a vendor is shown to add a suffix.

## Work

1. **ADR-0014 — Model pinning; actor and role files removed.** Supersedes ADR-0013 §
   Actor capability.
2. **Engine.** Remove capability; hire takes `--agent` / `--model` and validates
   against the seat; ACTOR_HIRED fields; `run` reads the hire entry and passes the
   model flag (registry gains `model_flag` per agent); post-turn check and
   `MODEL_MISMATCH`; codex model parsing if available.
   Remove `roleTemplates`, `ROLE_BODY` and the `roles/` and `actors/` folders from
   `init` / scaffold; `agentsTemplate` renders the roles section from `ROLE_VERBS`.
3. **Charter and template.** Seat `agents:` / `models:` lists; drop removed fields.
4. **Tests.** Hire refuses a disallowed model; run passes the flag (spawn args);
   mismatch is recorded; human hire carries no model; profile files are ignored.
   Scaffold writes no `roles/` or `actors/`; `AGENTS.md` lists exactly the verbs
   in `ROLE_VERBS` for every role.
5. **Docs.** README (hire example with `--model`), RUNTIME.md, RESEARCH.md (method:
   models pinned per actor and verified), CLAUDE.md, ADR-0013 superseded note,
   POLITIK-ARCHITECTURE.md if approved.
6. **Dogfood.** One session with claude-code and codex-cli each pinned to a
   non-default model; confirm the ledger shows the pinned models; force a mismatch
   and confirm it is recorded.

## Out of scope

- Ranking or substituting models ("use the best available").
- Per-turn model changes within one actor.
- Usage parsing for antigravity and copilot (tracked separately).

## Results

Built as decided. Typecheck clean; 746 tests pass (capability tests removed; new
`tests/model-pinning.test.ts`, model-pin end-to-end tests in
`tests/run-turn.test.ts`, reinstate-keeps-model in `tests/actors.test.ts`).

**Dogfood, real agents:**
- claude-code hired with `--model claude-haiku-5-5` — the turn ran Haiku and was
  recorded `claude-haiku-5-5 (verified)`.
- codex-cli hired with `--model gpt-6-luna` — the model was passed; Codex's JSON
  events (`thread.started`, `turn.started`, `item.completed`, `turn.completed`)
  carry no model, so the turn was recorded `unverified`, as designed.
- Forced mismatch: claude-code hired with the alias `haiku` — the agent reported
  `claude-haiku-5-5`, `MODEL_MISMATCH` was appended and the turn failed. The error
  now tells the user to pin the full id; ADR-0014 notes that aliases fail.
- Both agents acted under their own handles. Neither voted, because the test
  motion had no text to review (one declined, one escalated) — a gap in the test
  setup, not the engine.

**Full session, real agents** (majority-vote, quorum 2, Charter seat restricted to
`agents: [claude-code, codex-cli]`, `models: [claude-haiku-5-5, gpt-6-luna]`):
- Hiring a model or agent the seat does not allow was refused, naming the allowed set.
- op-1 (claude-code, claude-haiku-5-5) and op-2 (codex-cli, gpt-6-luna) each read a
  real motion (require passing CI before merge) and voted YES from inside their own
  turns, under their own handles. op-1 verified; op-2 unverified.
- Tally: carried 2–0, quorum met. Enacted.
- op-1 removed by a carried removal vote (op-2 and a human member YES, op-1 NO),
  disputed its removal, and was reinstated (UPHELD). The new hire entry kept
  `claude-code` / `claude-haiku-5-5`, and op-1's next turn was verified.
- Cost: $0.0105 measured, ~307k tokens; Codex turns unmeasured (no cost reported).

**README example as written:** hire op-1 with `--agent claude-code --model
claude-opus-5-5`, then `politik run --actor op-1 --task "Draft and commit a motion
to adopt trunk-based development."` — Opus tabled
`motions/0001-adopt-trunk-based-development.md`; turn verified; $0.32.

**Gap found:** a seat's `agents:` and `models:` are independent lists, so a seat
allowing `[claude-code, codex-cli]` and `[claude-haiku-5-5, gpt-6-luna]` also accepts
claude-code with gpt-6-luna. Such a turn would fail at the agent (or be recorded as
a mismatch), so nothing wrong is recorded as right, but the hire should refuse it.
Options in the PR discussion.

## Revision: harness, allowed pairs, version per turn

Decided with Steve after the full session above:

- **"Harness", not "agent"**, for the CLI an actor runs on (`claude-code`): "agent"
  already means the actor. `--harness`, `Harness` on the hire entry,
  `src/harnesses.ts`, `politik doctor` reports harnesses. Supersedes the
  `--agent` / `agents:` wording in the decisions above.
- **Allowed pairs** replace the independent `agents:` / `models:` lists:
  `allow: [{ harness, model? }]`. Closes the pairing gap.
- **Harness version recorded on every turn** (`<command> --version`), beside the
  model. Kept out: path overrides and user-defined harnesses.

Verified: typecheck clean, 747 tests (pair refusals, including claude-code with
another vendor's model; version recorded through the real binary with a shim).
Real agents, rerun under the new names: the crossed pair claude-code +
gpt-6-luna was refused; claude-code (Haiku, verified) and codex-cli (gpt-6-luna,
unverified) each voted YES on a real motion; carried 2-0, enacted. Turns record
`Harness version: 2.1.336 (Claude Code)` and `codex-cli 0.166.0` (a separate field,
since Codex prints its own name). README example as written: Opus, verified.

**Existing bug surfaced:** in the README run Opus committed its motion on a new
branch (`motion/0001-...`, following the Charter's "a motion is a pull request")
and switched back to main. The runner compared only the current branch before
and after a turn, so it recorded "Files touched: none" and AGENT_TURN instead of
MOTION_TABLED. The work existed but the record missed it.

## Fix: work committed on another branch

Steve chose both fixes, in this PR:

- **Template:** the scaffolded Charter now says "a motion is a commit on the
  session's branch (on a hosted session it becomes a pull request)", so a local
  agent has no reason to make a branch.
- **Runner:** every branch's tip is recorded before the turn and compared after.
  A new or moved branch counts as work: its files join `Files touched` and the
  turn entry lists it under `Other branches`. A record file (LOG.md, STATE.json,
  LEDGER.md) changed on another branch is a Charter violation.

Verified: 749 tests (shim agent branching, committing and switching back →
MOTION_TABLED with `Other branches`; LOG.md edited on a branch → violation).
Real agents: the README example as written (Opus) committed on main →
MOTION_TABLED, verified; Haiku told to use `motion/0002-semver` and switch back →
MOTION_TABLED, the branch listed, verified.

## Follow-up

- Codex verification: Codex writes the model to its own session files (keyed by
  the `thread_id` it prints). Reading them would verify Codex pins, but depends
  on another tool's private file layout.
- Usage parsing (and so model verification) for antigravity and copilot.
