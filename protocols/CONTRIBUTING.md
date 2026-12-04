# Contributing a Protocol

**Attribution:** Steve Krisjanovs, Cordfuse

A protocol is a set of rules the engine enforces (ADR-0013). It has no vocabulary
of its own — every protocol speaks CANON (ADR-0012). So a new protocol is not a new
name for an existing rule set: it must decide, remove actors, or end sessions in a
way no shipped protocol does.

---

## The bar

**A new protocol must behave differently from every shipped protocol.**
`tests/protocol-rules.test.ts` runs one scenario under every file in `protocols/`
and fails if any two produce the same result. A protocol that only renames an
existing one fails CI.

If the behaviour you want needs a rule the engine does not have yet — a sealed
ballot, a rotating chair, a quorum that changes mid-session — that is an engine
change: open an issue, then add the rule with its enforcement and tests before the
protocol that uses it.

---

## Quick start

```bash
politik protocol new my-protocol --out protocols
politik protocol lint protocols/my-protocol.yml
```

The skeleton:

```yaml
protocol:
  name: my-protocol
  version: 0.1.0
  record_mode: anchored          # distributed | anchored — distributed forbids squash
  domain_veto: []                # roles that may veto a motion
  no_escalation: false           # true = no appeals
  immutable_charter: false       # true = Charter locked when the session opens
  mechanics:
    resolution: majority         # majority | supermajority | unanimity | owner | both-sides
    exit: vote                   # owner | vote | elimination | none
    termination: objective       # objective | last-standing | verdict
```

What each setting does: [PROTOCOLS.md](../PROTOCOLS.md) § The rules a protocol
sets. `politik scaffold --protocol <name>` copies these into the Charter, and the
engine enforces the Charter's copy.

---

## What the linter and parser check

**Errors** — the protocol will not load:

- `name` is required and must be lower-kebab-case (it is a filename and a Charter key)
- `record_mode` must be `distributed` or `anchored`
- every `domain_veto` entry must be a CANON role

**Warnings** — likely mistakes, not fatal:

- a non-semver `version`
- `AUTHORITY` in `domain_veto` — the owner already holds VETO, so it adds nothing

---

## Two constraints that are not yours to change

**AUTHORITY is always human.** No protocol may change this. A Charter declaring a
machine as AUTHORITY fails when the session opens.

**One vocabulary.** Record types, commands and role names are the same under every
protocol. That is what makes cross-protocol research possible: the rules are the
only variable.

---

## Checklist

- [ ] `politik protocol lint` passes with no errors
- [ ] the file is named `<name>.yml` and `name:` matches it
- [ ] the distinctness test passes with your protocol added
- [ ] the header comment says how the protocol decides, in plain words, and what
      real-world process it resembles
- [ ] `PROTOCOLS.md` and the exact-set test in `tests/protocol-sdk.test.ts` list it

Open a PR against `protocols/`.
