# Harness² method (arXiv:2610.14224v1) and where pi-autotune implements it

Read this before judging whether a `/learn` run behaved correctly or whether a
proposed change fits the method. Full text: https://arxiv.org/html/2610.14224v1

## The idea in one paragraph

An agent = frozen model M + harness H (prompts, memory, skills, tools,
orchestration; 8 file-mounted components: system prompt, guardrails, memory,
skills, tool guidance, scripts, subagents, middleware plugin). Harness²
recursively improves H on a stream of open-world tasks **without ground-truth
verifiers**, at two coupled levels:

1. **Task-level recursion** — refine the current task's harness with a
   contrastive step Φ: **Propose** (reference execution e0, then k invariant
   candidates "how the agent works" + k domain candidates "what a
   practitioner knows", drafted independently from the same evidence),
   **Probe** (run each candidate on the same task, matched conditions;
   compare trajectories against the reference — behavioral *contrast*, not
   correctness verification), **Compose** (selectively merge/revise/drop;
   every decision must cite a concrete moment in a trajectory; "keep the
   harness" is a valid outcome). Budget k>1: parallel (k compositions from
   one pool, then an anonymized selector) or sequential (k chained steps,
   history accumulates). k=1 reduces to the basic step, no selection.
2. **Harnessing-level recursion** — after each task, **Reflect** on the whole
   improvement record D_t (reference runs, candidates, probes, composition
   decisions) and **Update** the improvement harness:
   `R_{t+1} = Update(R_t, H*_t, D_t)`. The library stores each adopted
   harness tree plus an `EXPERIENCE.md` (situation, lessons with rollout
   evidence, what's unsupported), indexed. Later tasks *selectively reuse and
   adapt* entries (copy components, re-verify earlier facts as hypotheses —
   an earlier task's mapping is a hypothesis here, not a fact). When evidence
   is insufficient, reflection adds nothing.

Key invariants the paper holds everywhere (and pi-autotune must too):

- **No score steers anything.** Nothing is graded during improvement;
  contrasts and model judgment guide edits; correctness is never claimed.
- **Every edit traces to a trajectory moment** ("which run did what, and
  would this text have changed it?"). No citable moment ⇒ speculation.
- **Form matters**: prefer skill (on-demand) > script (deterministic) >
  subagent (bounded, big-in/small-out) > plugin (enforcement in the tool
  loop) > always-on prose (expensive: every token competes on every run).
  Adding prose can *reduce* accuracy (round 6 of REVIEW.md found this
  empirically too).
- **Validation discards whole proposals**: skills need trigger lines named in
  always-on text; every named script must ship in the same proposal; no
  template braces in Jinja-rendered always-on text; deliverable shape belongs
  to the request, not the harness.
- **Improver sessions are agentic and file-based**: evidence arrives as files
  in a working directory, never inlined; a guard refuses directories holding
  grader verdicts/rubrics/scores; invalid trees are retried once with the
  validator's message, then fall back to the starting tree (fallback recorded).
- Library entries are **executable components retained, not prose summaries**.

## Results worth remembering (for calibrating expectations)

- One step beats base harnesses on all 3 benchmarks × 4 configs; +3–12 pts.
  Recursion k=5 adds more. Ablations: removing library −3.1/−1.8, scoping
  −2.9/−3.7, composition −1.6/−1.9 (WB/JobBench).
- Same model as executor and editor still improves (no stronger-editor
  requirement) — relevant since pi-autotune defaults worker == improver.
- Tool-error rates fall after improvement; call counts may rise.
- Failure modes (App. E.6): selector prefers a weaker candidate; wrong premise
  propagates across candidates; outcome variability confounds attribution.
  ⇒ repeated executions and premise-challenging probes; don't over-trust one
  run's contrast.

## Mapping to pi-autotune's code

| Paper concept | Repo location |
|---|---|
| Task folders (q_t, workspace) | `src/tasks.ts`, `review/tasks/`, `review/bench/` |
| Reference execution e0 | `src/engine.ts` (reference stage), replay of the real session |
| Invariant / domain editors (Propose) | `prompts/propose_inv.md`, `prompts/propose_dom.md`, shared `prompts/editor_common.md`; editors run as pi children via `src/pi.ts` |
| Probe | engine probe stage; candidate overlays mounted on a CoW copy of `~/.pi/agent` (`src/agentdir.ts`) |
| Compose | `prompts/compose.md`; component-field evidence validation in `src/engine.ts` |
| Mechanism editor (tools, hooks, finish checks as pi extensions; the paper's "plugin") | `prompts/propose_mech.md`; tested in the real pi by `src/extcheck.ts` + `src/canary.ts`, sandboxed by `src/sandbox.ts` |
| Validator (whole-proposal discard rules) | `src/surface.ts` / validation in engine; `ownedSkills` exempts tool-installed skills from collisions |
| Reflect → library update | `prompts/reflect.md`, `src/library.ts`; library under `~/.pi/agent/pi-autotune/library/` |
| Consolidator (single installable overlay) | `prompts/consolidate.md`, `src/install.ts` (backup + `/learn undo`) |
| w/o-library ablation (`--verify`) | `src/verify.ts`, permutation test in `src/stats.ts` |
| Concurrency limiter (paper omits; deployment need) | `src/proxy.ts` |
| Progress widget / events | `src/widget.ts`, `src/events.ts` |
| Held-out accuracy benchmark (beyond paper) | `review/bench.ts` (arms: baseline/current/overlay, alternating, perm test) |
| Non-interactive job driver (beyond paper) | `review/drive-learn.mjs` |

Known deviations from the paper (deliberate, documented in README):
a third editor scope (mechanism) next to invariant and domain;
k=1 only (no parallel/sequential recursion yet); one replay sends all session
requests as one request; library self-management (confirm/contradict/refine,
retire/archive) goes beyond the paper, per its Appendix G future work.

## The loop itself is the paper's second recursion

The review loop in `review/REVIEW.md` is harnessing-level recursion applied
to the repo that implements the paper: each round's task runs produce
evidence (jobs, benches), the round reflects on it, and the log + fixes are
the library update. Keep that framing when writing retros: name what was
surprised, what was predicted wrong, and what was slower than needed — those
are the lessons worth storing.