# ADR-0014 — Harness and Model Pinned at Hire; Actor and Role Files Removed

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
independence, so a study must know, and fix, which model filled each seat — and
which version of the CLI ran it, since a CLI update can change behaviour as much as
a model change. Otherwise a vendor changing a default would change the experiment
without leaving a trace.

`roles/*.md`, one prose file per role, had the same flaw on a smaller scale: no
engine code read them, no agent saw them, and their verb lists were hand-written
copies of `ROLE_VERBS` that could drift from what the engine enforced.

"Agent" was also doing two jobs: the actor taking turns, and the CLI program
(`claude-code`, `codex-cli`) it runs on. ADR-0010 already calls the program the
**harness**.

## Decision

**An actor's harness and model are fixed when it is hired and recorded in the log.
The Charter says which pairs may be chosen. The engine passes the model to the
harness and records what actually ran.**

- **Harness, not agent.** The CLI program an actor runs on is its harness:
  `--harness`, the `Harness` field, `src/harnesses.ts` (`HarnessSpec`,
  `findHarness`). "Agent" means the actor.
- **Per actor, not per seat.** A seat is one role with several slots; a
  mixed-vendor team puts actors from different vendors in the same seat. So the
  seat lists what is allowed and each actor chooses.
- **Hire:** `politik actor hire --subject op-1 --seat OPERATOR --harness codex-cli
  --model gpt-5.5`. The ACTOR_HIRED entry records `Harness` and `Model`
  (`(harness default)` when no model is pinned). The log is append-only, so
  changing an actor's model means a recorded exit and a new hire. A human is hired
  with neither. A reinstated actor returns with the harness and model it was hired
  with.
- **Charter seats list allowed pairs:**

  ```yaml
  allow:
    - { harness: claude-code, model: claude-opus-5-5 }
    - { harness: codex-cli }          # any model, or its default
  ```

  Empty allows any. Hiring refuses a pair the seat does not list, so a harness
  cannot be paired with another vendor's model. `allow` on AUTHORITY makes the
  Charter invalid: the owner is human. The Charter is sealed when the session
  opens, so the allowed pairs cannot change.
- **Run:** `politik run --actor op-1 --task …` takes the harness, model and seat
  from the hire. `--harness` and `--role` are optional and must match. An actor
  that was never hired, or was hired as a human, gets no turn. The model is passed
  through the harness's own flag (`model_flag` in the registry: claude-code
  `--model`; codex-cli, gemini-cli, qwen-code, opencode `-m`; antigravity, copilot
  `--model`). A harness with no known flag refuses a hire that names a model.
- **Record what ran.** Each turn entry records:
  - `Harness: <id>` and `Harness version:` — the harness's own `--version` line,
    e.g. `2.1.336 (Claude Code)`, or `unknown` when it gives none.
  - `Model:` — `<model> (verified)`; `<model> (unverified — <harness> does not
    report its model)`; or a mismatch, which appends `MODEL_MISMATCH` (pinned, ran)
    and fails the turn. Acts recorded during the turn stand, flagged by that entry.
    Matching is exact. Aliases such as Claude Code's `haiku` fail the check — the
    harness reports the full id (`claude-haiku-5-5`) — so pin the full id. A
    per-harness normaliser is added only if a vendor is shown to add a suffix.
- **The registry stays fixed and the binary is found on `PATH`.** No path
  overrides and no user-defined harnesses: each harness needs its own headless
  invocation, prompt passing and usage parsing, which a config entry cannot
  express. Adding one is a code change with tests.
- **Removed:** `actors/<handle>.md`, `src/capability.ts` and the capability check;
  the seat fields `hard_skills`, `mandate_alignment`, `model.*` and `agent`.
- **Roles are described in `AGENTS.md`**, in a section generated from
  `ROLE_VERBS`, so the description cannot disagree with the engine. `roles/*.md`
  are no longer written. `init` creates neither `roles/` nor `actors/`.

## Consequences

- A session holds no actor or role markdown. Who plays which seat, on which
  harness and model, is in the log; what each seat allows is in the Charter.
- Claude Code, Gemini, Qwen and OpenCode report the model they ran, so their pins
  are verified. Codex, Antigravity and Copilot do not report it in their output,
  so their pins are passed but recorded as unverified. (Codex records the model in
  its own session files; reading them is possible but left as follow-up.)

  > **Updated in v0.6.3:** Copilot's JSON output does report the model, so its
  > pins are verified. Codex pins are checked against its session file and
  > recorded as `verified from the Codex session file`: the file holds the
  > model Codex requested, which is weaker than a harness reporting what ran.
  > Antigravity reports no model and stays unverified; it also resolves model
  > aliases silently. OpenCode's output (1.18) no longer names the model, so
  > its pins were in fact unverified in v0.6.2; they are now verified from
  > `opencode export <session>`, which gives each answer's `provider/model` —
  > the form a pin takes. Gemini and Qwen pins are checked against their output,
  > but neither has been run live with a pin: Gemini CLI no longer accepts
  > personal OAuth logins and there is no Qwen account. Plan:
  > `docs/plans/harness-verification.md`.
- A study can state, per actor and per turn, the harness version, the model it was
  hired with and whether the harness confirmed it.
- Each turn spawns the harness once more, for `--version`.
- **Breaking:** `--agent` is now `--harness`; scripts must hire an actor (with
  `--harness`) before `politik run`; Charter seats use `allow:`.
