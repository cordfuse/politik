# POLITIK — RESEARCH

**Attribution:** Steve Krisjanovs, Cordfuse

The research question Politik is built to answer, the hypotheses, the study
design, the prior work it builds on, and the publication plan.

See [POLITIK-ARCHITECTURE.md](POLITIK-ARCHITECTURE.md) for the engine and
[PROTOCOLS.md](PROTOCOLS.md) for the six protocols.

---

## The thesis changed in v0.6.0

Earlier versions of this document argued a different thesis, and it should be read
as superseded:

- **The "Human Flaw" thesis** — that governance protocols exist to compensate for
  human vices, that machine actors carry none of them, and that protocols which
  failed under humans (the Marx thesis, the Soviet and Roman case studies) might
  succeed under machines. Dropped: it asserted what should be tested. AI agents do
  have failure modes of their own — they defer to authority, follow the majority,
  and share blind spots — so whether they "carry no vices" is a question, not a
  premise.
- **Twelve protocols, each with its own vocabulary.** Dropped: most of them behaved
  identically once their words were removed, and protocol vocabulary reaches the
  agents' prompts, so a comparison would have measured wording as well as rules.
- **A game-theory layer of Nash-equilibrium predictions.** Moved to future work: an
  equilibrium needs players maximising payoffs, and agents seated in a session have
  none.
- **"Was Agile a Mistake?"** — a Scrum arm compared against other protocols. Dropped:
  Scrum is a work process, not a decision rule, and a thin version of it would be a
  strawman.

Earlier versions remain archived under their own Zenodo version DOIs (v0.4.0,
v0.5.0). The concept DOI, 10.5281/zenodo.19490358, resolves to the current version.

---

## The question

**Does the decision rule a team of AI agents works under change how well it does?**

Stated that way the answer is trivially yes: a unanimity rule rejects more motions
than a majority rule by construction. The study asks the questions that are not
obvious — how the rules differ on the outcomes that matter, and whether AI agents
break what social choice theory predicts for human voters.

## Why it is not obvious — Condorcet

Condorcet's jury theorem (1785): if each voter is right more often than not, and the
voters decide **independently**, a majority vote is more likely to be right than any
single voter, and its accuracy rises toward certainty as voters are added. It is the
formal case for committees.

Its second condition is exactly where AI agents may fail. Several instances of the
same model share training data, defaults and blind spots; they tend to make the
same mistake. Correlated voters erode the theorem's gain (Ladha 1992), and with
strongly correlated voters adding more may add nothing. Whether that happens with
AI agents, how strongly, and whether mixing models from different vendors restores
independence, is unknown and testable.

## Hypotheses

Each is falsifiable; a null result on any of them is a result.

**H1 — Condorcet independence.** On tasks with a known right answer, majority-vote
accuracy rises with the number of agents when the agents come from different
vendors, and rises less — or not at all — when they are instances of one model.

**H2 — Dissent rules trade deadlock for error.** Rules that give a dissenter real
power — `unanimous-vote`, `adversarial-review`, the `panel-review` veto — catch more
bad decisions than `majority-vote`, at a measurable cost in deadlocks, rejected
good motions, time and money.

**H3 — Herding.** Agents read the log before acting, so earlier votes are visible to
later voters. Later voters agree with earlier ones more often than independent
judgement would predict, and the effect varies by protocol. This is groupthink,
measured: the order of votes changes the outcome.

**H4 — One decider versus a group.** A group under majority vote outperforms the
best individual agent acting as `single-decider` on the same tasks; or it does not,
and the group adds cost without accuracy.

## The instrument

Politik controls what a fair comparison needs held fixed:

- **One vocabulary** for every protocol (ADR-0012): the rules are the only variable.
- **One prompt contract** for every agent, whatever its vendor.
- **Enforced rules** (ADR-0013): each protocol's rules are executed by the engine,
  and a test proves no two protocols behave alike.
- **Real, mixed-vendor agents** — Claude Code, Codex, Gemini, OpenCode, Qwen and
  others — each seated through its own CLI.
- **Pinned models** (ADR-0014): each actor's harness and model are fixed when it
  is hired and recorded in the log, the model is passed to the harness, and every
  turn records the harness version and checks the model the harness reports. A
  vendor changing a default or shipping a new CLI cannot silently change a
  condition. Codex pins are checked against Codex's own session file, which
  records the model it requested, and are labelled as such. Antigravity reports
  no model, so its pins are recorded as unverified.

And it records what the analysis needs:

- **An attributed, append-only log** of every motion, vote, veto, escalation and
  ruling, with timestamps — including vote order, which H3 depends on.
- **A ledger** of measured cost per act: tokens, dollars, elapsed time. Unmeasured
  cost is recorded as unmeasured, never as zero.
- **Reproducibility:** a session is a git repository; the whole study can be
  re-run from its records.

## Study design

- **Tasks with a known right answer**, so accuracy can be scored: software tasks
  whose correctness a hidden test suite decides (does this patch fix the bug; is
  this change safe to merge; which of these implementations is correct).
- **Conditions:** each protocol × team size (1, 3, 5, 7 agents) × composition
  (single-model vs mixed-vendor), with repeated runs per cell.
- **Measures:** accuracy against the hidden answer; deadlock and escalation rates;
  rejected-good and accepted-bad motions; vote-order agreement (H3); time; cost per
  correct decision.
- **H3 manipulation:** the same tasks with votes visible to later voters versus
  hidden until the tally (requires a sealed-ballot option — not yet built).
- **Pre-registration** of hypotheses and analysis before runs begin.

## Early observations (anecdotal)

From the v0.6.0 dogfood runs — a handful of sessions, not evidence:

- Agents did not rubber-stamp. A Claude agent voted against its own motion twice
  when the motion was weak; a Codex agent raised an escalation rather than follow a
  task that told it how to vote.
- Under `adversarial-review` the opposing agent blocked a motion the proposing side
  had carried.
- Under `panel-review` two agents from different vendors independently rejected a
  paper whose method could not support its claim.

The rules visibly change behaviour. Whether they change outcomes is what the study
measures.

## Prior work

**Social choice.** Condorcet's jury theorem and its extensions to correlated and
non-independent voters (Ladha 1992; List & Goodin 2001 on epistemic democracy) are
the theoretical frame for H1 and H3.

**LLM multi-agent systems.** ChatDev (Qian et al., 2023) and MetaGPT (Hong et al.,
2023) organise agents into software-development roles with fixed procedures;
AgentVerse (Chen et al., 2023) studies agent group composition; multi-agent debate
(Du et al., 2023) has agents critique each other's answers. "More Agents Is All You
Need" (Li et al., 2024) reports gains from sampling many agents and voting — a
direct precedent for H1, using instances of one model.

**LLM agent behaviour.** Sycophancy — agents deferring to a user's stated view
(Sharma et al., 2023) — bears on H3 and on deference to an owner. LLMs playing
repeated games (Akata et al., 2023) and LLMs simulating human respondents (Argyle et
al., 2023) show both promise and limits of treating models as stand-ins for people.

**What Politik adds.** Switchable decision rules that the engine enforces, with
everything else held fixed; one vocabulary across rules; a permanent, attributed
log; cost per decision; a human owner who confirms permanent acts; and real agents
from several vendors in one session.

## Future work — strategic incentives

A separate study, not part of the thesis: give agents explicit stakes — survival
under `elimination-rounds`, a score that depends on winning motions — and test
whether they begin to vote strategically rather than on the merits. With payoffs
defined, game-theoretic predictions such as Nash equilibria become meaningful and
testable.

## Publication

| Layer | Platform | Purpose |
|---|---|---|
| Source | GitHub | Development record |
| Zenodo DOI | zenodo.org | Citable, archived per version |
| arXiv preprint | arxiv.org | Discovery; cs.MA, with cs.GT / cs.SE cross-lists |
| Peer-reviewed paper | Conference or journal | Full publication |

**Collaborators sought:** a social-choice or computational-social-choice researcher
(the theoretical frame and the H1/H3 analysis) and an empirical software-engineering
researcher (task design, measurement, methodology). Outreach references their
published work, states the hypotheses, and links the DOI.

## Attribution

**Steve Krisjanovs, Cordfuse**
