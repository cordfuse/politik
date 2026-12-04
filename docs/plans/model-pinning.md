# Plan — Model Pinning, Actor and Role Files Removed

**Attribution:** Steve Krisjanovs, Cordfuse
**Status:** Scoped, not started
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

## Open questions for Steve

- **POLITIK-ARCHITECTURE.md** describes what this plan removes: § Actor
  Capability Profile, the line in § Research claiming "actor capability profile"
  as a controlled variable, and `roles/*.md` in the session layout and
  file-sovereignty table. Amend it in place by ADR-0014 with an amendment-log
  entry, as for v0.6.0? It needs your explicit go. (RUNTIME.md's `.gitignore`
  example also names `roles/*.md`; that is updated as part of the docs work.)
- **Name match strictness.** Exact string match between the hired model and the
  ledger's report (e.g. `claude-opus-5-5` vs a dated suffix the API may add).
  Proposal: exact match, plus a per-agent normaliser only where a vendor is shown
  to add suffixes.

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
