# pi-autotune Roadmap

`pi-autotune` implements **Harness²** (*Recursive Agent Harnessing for an Open World*, [arXiv:2610.14224v1](https://arxiv.org/html/2610.14224v1)) for [Pi](https://docs.earendil.com/pi/latest/), evolving the execution harness around a frozen model without ground-truth verifiers during learning.

This roadmap sequences the work across six milestones so the `autotune-loop` advances systematically instead of reacting round-by-round.

---

## Current Baseline (after Round 12)

- **Working:** `k=1` Propose → Probe → Compose → Reflect → Library → Consolidate pipeline, `--verify` held-out check & w/o-library ablation, bubblewrap worker sandbox, real-Pi canary extension testing (`src/extcheck.ts`), mechanism editor (`prompts/propose_mech.md`), LoopGuard repeat-call breaker, sandboxed editors, `rollout_evidence` trigger grounding.
- **Measured progress:** 1 replicated efficiency gain (`shipwhen` rule on `b27`: tool calls `-58%`, tool errors `-67%`, accuracy unchanged at `100%`). Round 12's `/learn` product on b27 repeated the efficiency win (calls `-68%`, errors `-90%`, probe-injection pathology eliminated) but regressed pooled accuracy `98.4%→88.5%` (one run shipped the stub: the rule lacks explicit done-language). Accuracy gains remain unmeasured because ~25/27 bench tasks are saturated at `96–100%` on the bare model.
- **Open bottlenecks:** mechanism editor thinking starvation (Round 12: 9,796 thinking events, 45 distinct calls, 0 writes — a shape LoopGuard cannot catch), `k=1` only (no parallel/sequential recursion or anonymized selector validated live), 4 of 8 paper harness components missing, Pi SDK/RPC/templates/codemode/settings unused, `--session` untested end-to-end.
- **Visuals & history:** see [review/PROGRESS.md](review/PROGRESS.md) and [review/REVIEW.md](review/REVIEW.md).

---

## Commit & Push Policy

- **Every round commits locally** (`review: round N — <summary>`), including honest null and negative results, updating `review/REVIEW.md`, `review/metrics/history.jsonl`, `review/PROGRESS.md`, `review/charts/*.svg`, and (when code/prompts/tooling changed) `CHANGELOG.md`.
- **Push only on validated gains.** `git push` happens only when a round produces a **validated gain** (a pre-registered benchmark accuracy or efficiency win with `n >= 3`, no regressions, and `npm test && npm run typecheck` green). Null, negative, and unvalidated-infra rounds stay local until gains validate them.

---

## Milestones

### M1 — Loop Governance, Continuous Execution & Visual Telemetry *(active)*
- [x] Authoritative phased `ROADMAP.md` (this file).
- [x] Up-to-date `CHANGELOG.md` enforced per round when product/prompts/tooling change.
- [x] Continuous loop discipline in `.agents/skills/autotune-loop/SKILL.md` (no stopping to ask after one round; push-only-on-gains rule).
- [x] Outer-runner `--push-on-gain` and continuous `--rounds 0` support in `review/unattended.ts`.
- [x] Structured append-only benchmark & round history (`review/metrics/history.jsonl`) written automatically by `review/bench.ts` (including tokens, extension fires, tool calls/errors).
- [x] Zero-dependency SVG chart & scorecard generator (`review/report.ts` → `review/charts/*.svg` + `review/PROGRESS.md`) with annotated "why" inflection points.
- [x] Clean benchmark-language leak from `review/overlays/shipwhen/overlay.json`.

### M2 — Mechanism Editor Reliability & Isolation *(implemented; live bench validation next)*
*Goal: make the mechanism editor reliably write extensions that actually fire and help on real rollouts.*
- [x] **Live repeat-call loop breaker:** `src/loopguard.ts` + RPC `runPiRpc()` monitors editor tool calls in real time and sends `steer` → `abort` when identical calls repeat (breaks Round 11's 270× grep loop).
- [x] **Sandbox editor sessions:** `Job.editor()` and `Job.reflect()` now run inside bubblewrap (`src/sandbox.ts`) alongside workers.
- [x] **Trigger-grounding check in `extcheck.ts`:** `.check.json` supports `rollout_evidence: string[]` verified directly against the reference rollout before executing Pi, preventing dead-code extensions (Round 10 addendum 2).
- [ ] **First validated extension gain:** ship an extension produced by `/learn` that fires in probes and beats baseline on `b27` or a new hard task (`n >= 3`).

### M3 — Full Pi Platform Leverage (`sdk`, `rpc`, tools, skills, templates, settings) *(core implemented; live validation next)*
*Goal: use the full Pi runtime surface documented at `docs.earendil.com/pi/latest/{sdk,rpc,extensions,codemode,prompt-templates,settings}`.*
- [x] **Turn-by-turn RPC session replay:** `src/pi.ts` (`runPiRpc`) + `src/tasks.ts` (`Task.turns`) replay multi-turn sessions sequentially (`prompt` → `agent_settled` → next turn) over strict-LF RPC instead of flattening into one prompt.
- [ ] **End-to-end live `--session` validation + session branching (`fork`)** for targeted divergence probes.
- [x] **Pi TypeScript SDK subagent & memory patterns:** added `prompts/patterns/subagent-tool.ts` (`createAgentSession` + `SessionManager.inMemory()`, paper #7) and `prompts/patterns/memory-context.ts` (`pi.appendEntry` + `context` hook, paper #3) copied into editor context.
- [x] **Expand editable overlay surface (`src/surface.ts`, `src/agentdir.ts`, `src/install.ts`):**
  - **Prompt templates** (`prompts/<name>.md` slash commands with `$1`/`$@` arguments).
  - **Overlay settings patch** (`settings.overlay.json` allowlist merged non-destructively into `settings.json`: `defaultTools` +/- deltas incl. `+codemode`/`+tool_search`/`+grep`/`+find`, `codemode`, `defaultThinkingLevel`, `compaction`), backed up & restored cleanly by `/learn undo`.
- [x] **Full Pi docs in editor context:** expanded `REFERENCE_DOCS` (`src/extcheck.ts`) to `extensions.md`, `sdk.md`, `rpc.md`, `codemode.md`, `compaction.md`, `prompt-templates.md`, `skills.md`, `settings.md`, `message-types.md`.
- [ ] **In-process SDK canary & RPC `export_html` trajectory reports** (optional acceleration & rich HTML trace exports).

### M4 — Harness² Paper Parity (`arXiv:2610.14224v1`) *(engine implemented; live bench validation next)*
*Goal: close every deliberate deviation from the paper that drives its +3–12 pt open-world gains.*
- [x] **Task-level recursion `k > 1` (`--k`, `--mode parallel|sequential`):**
  - *Parallel mode:* `k` independent composers + **anonymized selector** (`prompts/select.md`, hash-ordered `candidate_A`/`candidate_B`, paper §2.2).
  - *Sequential mode:* `k` chained Propose → Probe → Compose steps carrying accumulated history forward with early stop on `KEEP_BASE`.
- [x] **Multi-run probes (`--probes N`):** runs multiple reference and candidate probes per task to mitigate single-run outcome variability (Paper App. E.6).
- [ ] **Live `k > 1` ablation on unsaturated tasks** proving parallel/sequential recursion lift over `k = 1`.

### M5 — Unsaturated Open-World & Multi-Turn Benchmarks
*Goal: build evaluation tasks where the bare model scores ~40–75%, giving real statistical power (`p < 0.05`) to measure accuracy gains.*
- [ ] **Diagnose why existing tasks saturate:** audit `b1`–`b27`; retire or tag saturated smoke tasks separately from headroom tasks (`--suite core|hard|all`).
- [ ] **Open-world multi-file & multi-step tasks** (WorkBuddy-Bench / JobBench / LAB shapes): cross-repo migrations, ambiguous/conflicting specs requiring iterative discovery, long-horizon debugging with real tool chains, and multi-language workspaces (Go, Rust, TypeScript, Python).
- [ ] **Multi-turn RPC session benchmarks:** real recorded sessions with user corrections/steers replayed turn-by-turn with hidden checks.
- [ ] **Calibrate every new task first:** target 40–75% bare-model score across `n >= 3` runs before using it for harness A/Bs.

### M6 — Release `0.2.0`
- [ ] Replicated, statistically significant accuracy and/or efficiency gain on the unsaturated hard benchmark suite (`n >= 5`, `p < 0.05`, no regressions on core suite).
- [ ] Verified `--verify` w/o-library ablation demonstrating positive library lift.
- [ ] Complete `CHANGELOG.md` release entry, updated `README.md` and `review/PROGRESS.md` visuals, pushed and tagged.
