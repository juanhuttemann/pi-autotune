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
   contrastive step Φ: **Propose** (reference execution e0, then invariant
   candidates "how the agent works", domain candidates "what a practitioner
   knows", and mechanism candidates "code/tools/hooks around the model",
   drafted independently from the same evidence), **Probe** (run each candidate
   on the same task, matched conditions; compare trajectories against the
   reference — behavioral *contrast*, not correctness verification),
   **Compose** (selectively merge/revise/drop; every decision must cite a
   concrete moment in a trajectory; "keep the harness" is a valid outcome).
   Budget `k > 1`: **parallel** (`k` independent compositions from one pool,
   probed, then an **anonymized selector**) or **sequential** (`k` chained
   steps, accumulated history, early stop on `KEEP_BASE`). `k = 1` reduces to
   the basic step, no selection.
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
  template braces in always-on text; deliverable shape belongs to the request,
  not the harness; extensions must pass real-Pi canary checks and
  `rollout_evidence` trigger grounding.
- **Improver sessions are agentic, sandboxed, and file-based**: evidence
  arrives as files in a working directory, never inlined; a guard refuses
  directories holding grader verdicts/rubrics/scores; invalid trees are retried
  with the validator's message, then fall back to the starting tree (fallback
  recorded); live RPC `LoopGuard` breaks degenerate repetition loops.
- Library entries are **executable components retained, not prose summaries**.

## Results worth remembering (for calibrating expectations)

- One step beats base harnesses on all 3 benchmarks × 4 configs (WorkBuddy-Bench,
  JobBench, LAB); +3–12 pts (up to +11.5 WB, +4.5 JobBench, +11.8 LAB).
  Recursion `k = 5` adds more. Ablations: removing library −3.1/−1.8, scoping
  −2.9/−3.7, composition −1.6/−1.9 (WB/JobBench).
- Same model as executor and editor still improves (no stronger-editor
  requirement) — relevant since pi-autotune defaults worker == improver.
- Tool-error rates fall after improvement; call counts may rise.
- Failure modes (App. E.6): selector prefers a weaker candidate; wrong premise
  propagates across candidates; outcome variability confounds attribution.
  ⇒ repeated executions (`--probes N`) and premise-challenging probes; don't
  over-trust one run's contrast.

## 8-Component Harness Surface Mapping to Pi

| Paper component | Pi overlay surface | Repo implementation |
|---|---|---|
| 1. System prompt | `APPEND_SYSTEM.md` (marked block) | `src/surface.ts`, `src/agentdir.ts` |
| 2. Guardrails | `APPEND_SYSTEM.md` + `tool_call` / `agent_before_settle` hooks | `prompts/propose_mech.md`, `prompts/example/extensions/finish-check.ts` |
| 3. Memory | `pi.appendEntry()` + `context` / `session_before_compact` extension | `prompts/patterns/memory-context.ts` |
| 4. Skills | `skills/<name>/SKILL.md` (on-demand) | `src/surface.ts` (`ownedSkills` exemption) |
| 5. Tool guidance | `settings.overlay.json` (`defaultTools` +/- incl. `+codemode`, `+tool_search`, `defaultThinkingLevel`, `compaction`) + `prompts/<name>.md` templates | `src/surface.ts`, `src/agentdir.ts`, `src/install.ts` |
| 6. Scripts | `skills/<name>/scripts/*` (shebang + syntax checked) | `src/surface.ts` (`checkScripts`) |
| 7. Subagents | Bounded Pi SDK (`createAgentSession`, `SessionManager.inMemory()`) custom tool | `prompts/patterns/subagent-tool.ts` |
| 8. Middleware plugin | `extensions/<name>.ts` + `.check.json` (`rollout_evidence`) | `src/extcheck.ts`, `src/canary.ts`, `src/sandbox.ts` |

## Mapping to pi-autotune's code

| Paper concept | Repo location |
|---|---|
| Task folders & session replay (q_t, workspace) | `src/tasks.ts` (`Task.turns`), `src/pi.ts` (`runPiRpc` turn-by-turn RPC replay), `review/tasks/`, `review/bench/` |
| Reference execution e0 & multi-probe | `src/engine.ts` (`--probes N`, `ref1..refN`) |
| Invariant / domain / mechanism editors (Propose) | `prompts/propose_{inv,dom,mech}.md`, `prompts/editor_common.md`; sandboxed + live `LoopGuard` (`src/loopguard.ts`) over Pi RPC |
| Probe | `src/engine.ts` probe stage; candidate overlays mounted on a CoW copy of `~/.pi/agent` (`src/agentdir.ts`) |
| Compose & `k > 1` scaling | `prompts/compose.md`, `prompts/select.md` (anonymized selector, `parseSelection` in `src/engine.ts`), `--k` / `--mode parallel\|sequential` (`src/args.ts`, `src/config.ts`) |
| Validator (whole-proposal discard rules) | `src/surface.ts`, `src/extcheck.ts` (`rollout_evidence`, canary checks, `REFERENCE_DOCS`) |
| Reflect → library update | `prompts/reflect.md`, `src/library.ts`; library under `~/.pi/agent/pi-autotune/library/` |
| Consolidator (single installable overlay) | `prompts/consolidate.md`, `src/install.ts` (backup + `/learn undo`) |
| w/o-library ablation (`--verify`) | `src/verify.ts`, permutation test in `src/stats.ts` |
| Concurrency limiter (deployment need) | `src/proxy.ts` |
| Progress widget / events | `src/widget.ts`, `src/events.ts` |
| Held-out benchmark & visual telemetry | `review/bench.ts`, `review/metrics.ts`, `review/metrics/history.jsonl`, `review/report.ts`, `review/PROGRESS.md`, `review/charts/*.svg` |
| Non-interactive driver & unattended loop | `review/drive-learn.mjs`, `review/unattended.ts` (`--rounds 0`, `--push-on-gain`) |

Extensions beyond the paper: a dedicated mechanism editor scope next to invariant
and domain; library self-management (confirm/contradict/refine, retire/archive per
Appendix G); real-Pi canary & `rollout_evidence` checks; live RPC repeat-call loop
breaking; bubblewrap sandboxing; and visual time-series telemetry.

## The loop itself is the paper's second recursion

The continuous review loop in `ROADMAP.md` + `review/REVIEW.md` is harnessing-level
recursion applied to the repo that implements the paper: each round runs real tasks,
records structured metrics in `review/metrics/history.jsonl`, updates visuals in
`review/PROGRESS.md`, reflects in `review/REVIEW.md`, commits locally, and pushes
only when validated gains are found.
