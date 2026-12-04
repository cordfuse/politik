# ADR-0014 — Model Pinning; Actor and Role Files Removed

**Attribution:** Steve Krisjanovs, Cordfuse

**Status:** Accepted — built (v0.6.2). Supersedes ADR-0013 § Actor capability, and
POLITIK-ARCHITECTURE.md § Actor Capability Profile and the `roles/` entries in its
session layout.

---

## Context

Politik never chose which model an agent ran. `politik run --agent claude-code`
spawned the CLI with its own default model; no model flag was ever passed.

An actor profile (`actors/<handle>.md`) declared a `model`, and `politik run`
matched it against the Charter seat's `model.required`. The declaration was never
checked against what ran: a profile could name one model while the CLI ran
another, and the session treated the seat as correctly filled. The ledger did
record the model an agent reported, but nothing compared the two.

The rest of the profile carried little. `role` was unused; `hard_skills`,
`mandate_alignment` and `knowledge_cutoff` were strings the actor wrote about
itself that nothing could verify. The file was read in one place, `politik run`;
hiring never read it, so human actors were never checked.

The research needs the opposite. H2 asks whether mixing vendors restores
independence, so a study must know, and fix, which model filled each seat. A
vendor that changes its CLI's default model between runs would otherwise change
the experiment without leaving a trace.

`roles/*.md`, one prose file per role, had the same flaw on a smaller scale: no
engine code read them, no agent saw them, and their verb lists were hand-written
copies of `ROLE_VERBS` that could drift from what the engine enforced.

## Decision

**An actor's agent and model are fixed when it is hired and recorded in the log.
The Charter says which may be chosen. The engine passes the model to the agent
and checks what actually ran.**

- **Per actor, not per seat.** A seat is one role with several slots; a mixed-vendor
  team puts actors from different vendors in the same seat. So the seat lists what
  is allowed and each actor chooses.
- **Hire:** `politik actor hire --subject op-1 --seat OPERATOR --agent codex-cli
  --model gpt-5.5`. The ACTOR_HIRED entry records `Agent` and `Model`
  (`(agent default)` when no model is pinned). The log is append-only, so changing
  an actor's model means a recorded exit and a new hire. A human is hired with
  neither. A reinstated actor returns with the agent and model it was hired with.
- **Charter seats** gain `agents:` and `models:` (allowed lists; empty allows any).
  Hiring refuses anything else, and a seat that lists models requires one to be
  pinned. `agents:` on AUTHORITY makes the Charter invalid: the owner is human. The
  Charter is sealed when the session opens, so the allowed set cannot change.
- **Run:** `politik run --actor op-1 --task …` takes the agent, model and seat from
  the hire. `--agent` and `--role` are optional and must match. An actor that was
  never hired, or was hired as a human, gets no turn. The model is passed through
  the agent's own flag (`model_flag` in the registry: claude-code `--model`;
  codex-cli, gemini-cli, qwen-code, opencode `-m`; antigravity, copilot
  `--model`). An agent with no known flag refuses a hire that names a model.
- **Verify:** after the turn the model the agent reported is compared with the
  pinned one, and the turn entry records the result:
  `<model> (verified)`; `<model> (unverified — <agent> did not report its model)`;
  or a mismatch, which appends `MODEL_MISMATCH` (pinned, ran) and fails the turn.
  Acts recorded during the turn stand, flagged by that entry. Matching is exact; a
  per-agent normaliser is added only if a vendor is shown to add a suffix. Aliases
  such as Claude Code's `haiku` fail the check: the agent reports the full id
  (`claude-haiku-5-5`), so pin the full id.
- **Removed:** `actors/<handle>.md`, `src/capability.ts` and the capability check;
  the seat fields `hard_skills`, `mandate_alignment`, `model.required`,
  `model.preferred` and `knowledge_cutoff_minimum`; the seat's single `agent`
  field (now `agents:`).
- **Roles are described in `AGENTS.md`**, in a section generated from
  `ROLE_VERBS`, so the description cannot disagree with the engine. `roles/*.md`
  are no longer written. `init` creates neither `roles/` nor `actors/`.

## Consequences

- A session holds no actor or role markdown. Who plays which seat, with which
  agent and model, is in the log; what each seat allows is in the Charter.
- Claude Code, Gemini, Qwen and OpenCode report the model they ran, so their pins
  are verified. Codex, Antigravity and Copilot do not report it in their output,
  so their pins are passed but recorded as unverified. (Codex records the model in
  its own session files; reading them is possible but left as follow-up.)
- A study can state, per actor, the model it was hired with and whether the agent
  confirmed it — the record a mixed-vendor comparison needs.
- **Breaking:** scripts that ran `politik run --agent X` for an actor that was never
  hired must hire it first, with `--agent`.
