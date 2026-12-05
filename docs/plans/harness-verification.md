# Plan — Model verification for Codex, Copilot and Antigravity (v0.6.3)

**Attribution:** Steve Krisjanovs, Cordfuse

Follow-up to ADR-0014 (`docs/plans/model-pinning.md`). v0.6.2 pinned each actor's
harness and model and checked the pin against the model the harness reports.
Three harnesses reported none, so their pins were recorded as unverified.

## Findings

- **Codex** prints its session id (`thread.started`, `thread_id`) and writes the
  session to `$CODEX_HOME/sessions/YYYY/MM/DD/rollout-<time>-<thread id>.jsonl`
  (local date; `CODEX_HOME` defaults to `~/.codex`). Each `turn_context` line
  records the model. That is the model Codex sent the request with, not a report
  from the server of what ran. The file layout is Codex's own and undocumented.
- **Copilot** has a JSONL output mode (`--output-format json`). Each
  `model.model_call_success` event carries `copilotUsage.token_details`: token
  counts by type, each naming the model. Assistant messages name the model too.
  It bills in premium requests, not dollars.
- **Antigravity** has a JSON output mode with tokens but no model. Its
  conversation database holds binary records; its debug log names the main model
  only by display label, and showed an alias resolved silently
  (`"Gemini 3.1 Pro (High)" resolved to "Gemini 4 Neon (High)"`).

## Decisions (with Steve)

- **Codex:** read the session file after a pinned turn. Recorded as
  `<model> (verified from the Codex session file)`; a mismatch adds
  `Source: the Codex session file`. Any failure leaves the pin unverified, never
  failed.
- **Copilot:** use JSON output; parse tokens and the model. Pins are verified.
  Cost stays `unmeasured`.
- **Antigravity:** use JSON output for tokens. Pins stay unverified: a debug-log
  display label is too fragile to rest a verification on.
- **OpenCode** (asked by Steve, "What about opencode?"): its output in 1.18
  carries the session id but no model, so v0.6.2 recorded every pinned OpenCode
  turn as unverified while the docs called it verified. Even the old output gave
  only a bare model id, which would never equal a `provider/model` pin. Fix:
  run the documented `opencode export <session>` after a pinned turn and
  compare each assistant message's `providerID/modelID` with the pin. Recorded
  as plain `verified` — the harness's own record through a supported command.
  If the export fails, the pin is unverified.
- **Gemini and Qwen:** not tested live. Gemini CLI rejects personal OAuth logins
  ("This client is no longer supported for Gemini Code Assist for individuals");
  an API key would work but none is configured. There is no Qwen account. Steve
  chose to keep Qwen in the registry, marked untested, rather than drop it.
- Not done: reading other harnesses' private files, or detecting a vendor
  switching models on the server.

## Results

- Typecheck clean; 764 tests. Parsers are tested against trimmed real samples.
  A shim `codex` with a fake `CODEX_HOME` covers verified, mismatch and no-file
  cases through the real binary.
- Real agents, one session:
  - codex-cli pinned to `gpt-6-luna` → `verified from the Codex session file`.
  - copilot pinned to `claude-sonnet-5` → verified; tokens in the ledger.
  - antigravity, default and pinned to `gemini-4-carbon-medium` → unverified;
    tokens in the ledger.
  - The pinned Copilot and Antigravity actors each cast a YES vote from inside
    their turns, so JSON output does not break acting through the CLI.
  - opencode pinned to `opencode/big-pickle` → verified from `opencode export`,
    and it cast a YES vote from inside its turn.
- Found and fixed: separate Codex messages ran together in the recorded answer.
