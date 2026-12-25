# Changelog

All notable changes to `pi-autotune` are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Detailed experimental logs live in [review/REVIEW.md](review/REVIEW.md); visual trends live in [review/PROGRESS.md](review/PROGRESS.md).

## [Unreleased]

### Added
- **Editor thinking-starvation fix, parallel `--suite hard` bench & multi-file hard tasks (2026-12-25):**
  - Added `config.editorThinkingLevel` (default `"low"`) passed to `makeEditorAgent` and `runPi --thinking`, plus `LoopGuard.commitNudge` (live RPC `steer` after 25 calls or 40% of editor budget with zero harness writes) to fix Round 12's thinking-starvation timeout and Round 10's orientation spiral.
  - Upgraded `review/bench.ts` to execute interleaved runs concurrently up to `config.concurrency` (`--concurrency N`, cutting 18-run cloud benchmarks ~3–4× faster) and added `--suite hard|core|all` filtering via `task.json`.
  - Tagged `b15-patch-apply` and `b27-constraint-solve` as `"suite": "hard"` and added two new multi-file hard benchmark tasks with two-way validated graders: `b28-event-sourcing-migration` (Python 8-file event-sourced ledger: buggy 2/13, ref 13/13) and `b29-go-dag-scheduler` (Go concurrent DAG scheduler under `-race`: buggy 0/8 with data race, ref 8/8).
- **Round 15 review artifacts (2026-12-25):**
  - Narrowed `review/overlays/b27rule/` to `APPEND_SYSTEM.md` only (dropped the premise-audit skill; its validated core is carried by the prompt paragraph).
  - Recorded the round-15 A/B (b27+b26+b1, n=3 per arm, `--keep`): a null that closed a question — the skill was NOT the b26 cause (the baseline also missed a check; task variance), and dropping it did not recover the efficiency cost (it lives in the verification paragraphs). The stub-fix survived (4th confirmation); outcome `null`.
- **Round 14 review artifacts (2026-12-25):**
  - Fixed `review/bench/b27-constraint-solve/check`: each hidden puzzle now runs in its own child process with a 20s timeout, so a correct-but-slow solver FAILS that puzzle (3/4) instead of hanging the grader and nulling the whole grade (0/0). Validated against the reference solution (4/4), the extracted slow solver (3/4, no hang), and the stub (1/4).
  - Recorded the round-14 A/B (b27+b26+b1, n=3 per arm, `--keep`): zero null grades (fix confirmed), clean baseline 100% on b27 — round 13's "candidate accuracy win" was the null-grade bug dragging the baseline down; outcome `infra` with a decisive negative sub-result for the candidate (b26 95.2% two rounds running, b27 calls 72 vs 34).
  - Documented the null-grade / saturated-task lessons in `references/loop-quirks.md`.
- **Round 13 review artifacts (2026-12-25):**
  - Added explicit done-language to `review/overlays/b27rule/APPEND_SYSTEM.md` (a working solution passing the given input plus 2-3 hand-picked cases is DONE; a stub or partial implementation is not done) — the evidence-authorized fix for round 12's stub-shipping regression.
  - Recorded the round-13 A/B (b27+b26+b1, n=3 per arm, `--keep`): the done-language removed the 1/4 stub-ship (b27rule 3/3 perfect) and closed the accuracy regression, but the round-12 call reduction reversed (efficiency win was partly the early-stop artefact); outcome `mixed`.
  - Documented the b27 grader null-grade defect and the "efficiency win as bug artefact" lesson in `references/loop-quirks.md`.
- **Round 12 review artifacts & candidate (2026-12-25):**
  - Added `review/overlays/b27rule/` — the `/learn` product on the b27 spiral evidence (`APPEND_SYSTEM.md` spec-as-sole-source + standalone-repro rule, plus the `premise-audit` skill), validated with `review/overlay.ts check`.
  - Recorded the round-12 A/B (b27+b26+b1, n=3 per arm): efficiency win on b27 (calls 135→43, errors 29→3, probe-injection pathology eliminated) with an accuracy regression (pooled 98.4%→88.5%, one run shipped the stub) — outcome `negative`, honestly recorded.
  - Documented the mechanism editor's fourth failure shape (thinking starvation: 9,796 thinking events, 45 distinct tool calls, zero writes, LoopGuard correctly silent) in `references/loop-quirks.md`.
- **Editor reliability, full Pi surface & Harness² `k > 1` parity (M2–M4, 2026-12-25):**
  - Added live RPC repeat-call loop breaker (`src/loopguard.ts` + `runPiRpc()` in `src/pi.ts`) that detects degenerate editor repetition (Round 11's 270× grep loop) and sends `steer` → `abort` over Pi's RPC channel; sandboxed editor & reflector sessions in bubblewrap.
  - Added `rollout_evidence` trigger-grounding validation to `src/extcheck.ts` so extension checks verify their trigger string actually occurred in the reference rollout before running Pi.
  - Added true turn-by-turn RPC session replay (`Task.turns` + `runPiRpc()` in `src/pi.ts`), sending multi-turn session prompts sequentially (`prompt` → `agent_settled` → next turn) instead of flattening all turns into one message.
  - Expanded editable overlay surface (`src/surface.ts`, `src/agentdir.ts`, `src/install.ts`) with Pi prompt templates (`prompts/<name>.md`) and allowlisted runtime settings (`settings.overlay.json` merged into `settings.json`: `defaultTools` +/- deltas incl. `+codemode`/`+tool_search`/`+grep`/`+find`, `codemode`, `defaultThinkingLevel`, `compaction`), backed up & restored cleanly by `/learn undo`.
  - Added Pi SDK subagent (`prompts/patterns/subagent-tool.ts`) and persistent memory (`prompts/patterns/memory-context.ts`) worked patterns, and expanded `REFERENCE_DOCS` to 9 Pi docs (`sdk.md`, `rpc.md`, `codemode.md`, `prompt-templates.md`, `skills.md`, `settings.md`, `extensions.md`, `compaction.md`, `message-types.md`).
  - Implemented Harness² §2.2 task-level recursion (`--k`, `--mode parallel|sequential`) with anonymized selector (`prompts/select.md`) and App. E.6 multi-run probes (`--probes <n>`).
- **Roadmap & visual telemetry (M1, 2026-12-25):**
  - Added phased [ROADMAP.md](ROADMAP.md) covering governance, editor reliability, full Pi platform leverage (SDK/RPC/templates/codemode/settings/subagents), Harness² paper parity (`k > 1`, anonymized selector, 8 components), and unsaturated open-world benchmarks.
  - Added structured append-only benchmark/round metrics log (`review/metrics/history.jsonl`) and shared schema (`review/metrics.ts`); `review/bench.ts` now persists every run automatically (`--round`, `--why`, `--no-record`) and tracks extension fires, extension errors, and input/output tokens.
  - Added zero-dependency visual report generator (`review/report.ts`, `npm run report`) producing `review/charts/accuracy-over-time.svg`, `review/charts/efficiency-over-time.svg`, `review/charts/timeline-and-mechanisms.svg`, and `review/PROGRESS.md` with annotated "why" markers.
- **Mechanism editor & code-checked extensions (Round 10, 2026-12-24):**
  - Added a third editor scope (`prompts/propose_mech.md`) that writes Pi extensions: tools, `tool_call`/`tool_result` hooks, finish checks (`agent_before_settle`), context and compaction hooks. Editors receive the running Pi's docs and worked examples (`prompts/example/`).
  - Extensions ship a `.check.json` and are executed in the real Pi with a scripted canary model (`src/extcheck.ts`, `src/canary.ts`), both with and without the extension, before any model budget is spent.
  - Added Linux `bubblewrap` worker sandboxing (`src/sandbox.ts`, disabled with `"sandbox": false`).
  - Added `review/unattended.ts` to run sandboxed, test-gated review rounds on a local branch (`--rounds 0` for continuous mode, `--push-on-gain` to push only when validated gains are found).
  - Added `review/overlay.ts` (`check`, `install`, `undo`, `status`) and `review/overlays/` candidates (`bashcap`, `efficiency`, `shipwhen`).
- **Benchmark suite & tasks (Rounds 6–10, 2026-12-19 – 2026-12-24):**
  - Added reusable held-out accuracy benchmark (`review/bench.ts`) with alternating arms, permutation tests, tool-call/error metrics, and `--keep` record retention.
  - Added held-out benchmark tasks `b1`–`b27` (including premise-trap `b26` and constraint-solver efficiency task `b27`) and training tasks `t1`–`t10` (including spiral-shape `t10`).
- **Autotune review loop skill (Round 9, 2026-12-24):**
  - Added `.agents/skills/autotune-loop/` (`SKILL.md`, `references/paper-method.md`, `references/loop-quirks.md`) encoding the Harness² self-improvement loop.

### Changed
- **Continuous loop & push-on-gains discipline (2026-12-25):**
  - Updated `autotune-loop` `SKILL.md` to run continuously across roadmap items instead of stopping after one round to ask, to require `CHANGELOG.md` and visual report updates, and to push commits only when validated gains are found.
  - Removed benchmark phrasing ("the grade") from `review/overlays/shipwhen/overlay.json`.
- **Mechanism editor prompt (Round 11, 2026-12-25):**
  - Added session-budget pressure and mandatory rollout trigger-shape verification to `prompts/propose_mech.md` (validated on clean `t10` rollout: stopped dead-code extension; dirty `b27` rollout exposed a non-deterministic repetition loop targeted for M2).
- **Honest worker arms (Round 10, 2026-12-24):**
  - Workers run the user's Pi plus the candidate overlay and nothing else. Moved the bash timeout cap to an ordinary candidate (`review/overlays/bashcap`) and removed the unverified `programmable` layer.
- **Lean consolidation & settle grace (Rounds 5–6, 2026-12-19):**
  - Updated consolidator prompt to prefer lean overlays and concise task-agnostic skills.
  - Reduced Pi child settle watcher grace from 60s to 5s.

### Fixed
- **Registry-qualified model refs (Round 9, 2026-12-24):** `resolveRole` in `src/index.ts` now stores `${model.provider}/${model.id}` so slash-containing model IDs (e.g. `inference-loan/arc-inference/qwen4-35b-a3b-unlocked`) do not drop their real provider.
- **Workspace-less task folders (Round 9, 2026-12-24):** `loadFolderTasks` treats a missing `workspace/` directory as an empty starting directory instead of throwing.
- **Hand-placed `APPEND_SYSTEM.md` tracking (Round 10, 2026-12-24):** A marked block placed in `APPEND_SYSTEM.md` by hand now counts as active in reference runs and is restored by `/learn undo`.
- **Hook errors & editor timeouts (Round 10, 2026-12-24):** Extension hook errors are recorded as `extensionErrors` / `[HARNESS ERROR]`; editors hitting their timeout record `TIMED OUT` instead of masquerading as `KEEP_BASE`; side-requests from `pi-memory` are no longer counted as agent turns in canary checks.
- **Overlay-owned skill collisions (Round 7, 2026-12-19):** Added `ValidateOpts.ownedSkills` so the consolidator no longer drops skills that `pi-autotune` itself installed.
- **Consolidator evidence gate & fallback reporting (Rounds 2–3, 2026-12-19):** Scoped the hedge gate strictly to the component field (between arrows) and extracted `<notes>` before prepending `FALLBACK (validator: ...)` so fallback reasons are never lost.
- **Driver & verification fixes (Rounds 1, 5, 2026-12-19):** `review/drive-learn.mjs` treats the custom report message as completion instead of waiting for idle timeout; `src/tasks.ts` keeps stderr alongside JSON grader output; `src/index.ts` prevents library ablation sub-stages from rewinding the `verify` progress step.
- **Diff headers, arg validation, snapshot budget, live skill refresh (2026-12-18):**
  - `treeDiff` emits GNU-compatible unified-diff hunk headers.
  - `/learn --verify` and `--runs` require values; `--yes` skips `--verify` cost confirmation.
  - Session-start snapshot runs under a 5s budget and cleans up partial state on expiry.
  - Skill-collision checks refresh from the live config before each task.
  - `runProc` stops accumulating stdout once `maxCapture` is reached; `looksLocal` recognizes `172.16/12` and IPv6 ULA; ledger records adopted harness hashes.

### Benchmarks & Validated Findings
- **Round 9 (`shipwhen` rule on `b27`):** Replicated efficiency gain — cut tool calls ~58% (`33→14`, `75→31` over `n=2+1`) and tool errors ~67% (`10→2`) at `100%` accuracy (wall-clock unchanged).
- **Rounds 6–9 (saturation & bloat findings):** Empty baseline scores `96–100%` on `b1`–`b26`; bloated prompt rules hurt accuracy (`100%→96.8%` in R6) and doubled runtime/calls on `b15-patch-apply` (`203s→429s` in R8).

## [0.1.0] - 2026-11-19

First release.

- `/learn`: learns from the session you're in, in the background, and asks before
  applying. The folder's starting state is saved when each session starts, or rebuilt
  for older sessions, so the work can be replayed from where it began. Live progress:
  current step, a checklist of steps, elapsed time.
- `/learn <task-folder>...` learns from task folders instead. `--verify <dir>` measures
  the proposal on held-out task folders (alternating arms, permutation tests) before
  you decide.
- `/learn undo` restores the backup taken before the last apply. `/learn stop` cancels
  a running job.
- An evolving experience library, the paper's harnessing-level recursion. Entries are
  reused selectively and re-verified. Every reuse is tracked (cited, provenance, survived
  the probes). Reused entries are revised with new evidence, and contradicted or superseded
  ones are retired. Each report shows how the improvement process learned, and
  `--verify` runs the w/o-library ablation on held-out tasks.
- Per-provider request limit, enforced by a local proxy for every pi process the tool
  starts, subagents included. Asked on first use; defaults to 1 for local servers.
- Validator for structure, portability, scripts and generality, plus an evidence gate on
  the consolidated overlay.
