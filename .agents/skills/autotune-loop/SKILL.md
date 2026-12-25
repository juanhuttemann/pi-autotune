---
name: autotune-loop
description: Keep pi-autotune (the /learn Harness² extension) self-improving continuously against ROADMAP.md across the full Pi platform (SDK, RPC, custom tools, skills, extensions, prompt templates, settings, codemode, benchmarks). Runs the continuous Harness² review loop — pick next roadmap target, run /learn or review/bench.ts, analyze trajectories, fix defects, update CHANGELOG.md + review/REVIEW.md + review/PROGRESS.md charts, commit locally, push ONLY on validated gains, and keep looping. Use when asked to improve pi-autotune, run the autotune loop, execute review rounds, or work through ROADMAP.md.
---

# autotune-loop: keep pi-autotune improving itself

This repo is `pi-autotune`: `/learn` for pi, implementing the **Harness²** method
([arXiv:2610.14224v1](https://arxiv.org/html/2610.14224v1) — read
`references/paper-method.md` for the method and where the code implements it).
The repo improves through a **continuous review loop**, not through its own `/learn`:
every round picks the next target from `ROADMAP.md`, feeds `/learn` or `review/bench.ts`
real tasks, reads the trajectory evidence, builds or fixes what the evidence exposes,
validates on held-out bench tasks, updates the changelog and visual progress charts,
commits locally, pushes **only if validated gains are found**, and continues to the next
round.

That is Harness² applied one level up: the product is the execution harness, and this
loop is its harnessing-level recursion — `ROADMAP.md` is its plan, `review/REVIEW.md` is
its memory, and `review/metrics/history.jsonl` + `review/PROGRESS.md` are its telemetry.

## When to run (and keep running)

- User asks to improve `pi-autotune`, run the autotune loop, or work through `ROADMAP.md`.
- **This is a 100% unattended, result-driven loop.** Never stop to ask the user for
  reviews, milestone sign-offs, or permission to continue. After each round, emit a
  concise summary and immediately start the next round until an objective stop condition
  fires:
  1. 2 consecutive rounds fail/reject without progress;
  2. plateau (`--max-null-rounds`, default 5 consecutive rounds with no validated gain);
  3. an explicit `--rounds` or `--hours` cap is reached; or
  4. the user explicitly sends `stop`.
- Never start a second job in the same directory: check
  `pgrep -af 'drive-learn|pi --mode'` first and reuse or report an in-flight job instead.

## Non-negotiable rules

1. **Evidence before code.** No fix without a cited moment in a job log or bench run.
   This is the paper's compose rule applied to this repo: every change names the run
   that demanded it.
2. **One bounded target per round, aligned to `ROADMAP.md`.** A round = one roadmap item
   or task shape → jobs/experiment → analysis → fix → validate → record + visualize →
   commit → (push only if validated gain) → next round. Do not bundle unrelated fixes.
3. **Validate on the bench before claiming an improvement.** `review/bench.ts` is the
   only accuracy/efficiency evidence that counts. A passing demo job is not a result.
   Always record bench runs into `review/metrics/history.jsonl` with `--round` and `--why`.
   Baseline is strong on old tasks (rounds 6/8: ~98% with empty overlay); expect honest
   null results and record them honestly.
4. **Append to `review/REVIEW.md`, never rewrite it.** Every round adds a numbered round
   with findings, retro, and next steps, updates `CHANGELOG.md` (whenever `src/`,
   `prompts/`, `skills/`, or `review/` tooling changed), updates `ROADMAP.md` checkboxes
   when milestones complete, regenerates visuals via `node review/report.ts`, and commits
   (`review: round N — <one-line summary>`).
5. **The product code stays task-agnostic.** `pi-autotune` edits *someone else's* harness
   for all future work: no workspace-specific names, no scores in prompts, `KEEP_BASE`
   remains a valid answer everywhere.
6. **No silent regressions.** After any `src/` change: `npm test && npm run typecheck`
   green, and a clean end-to-end job proves the pipeline still works. Both, not either.
7. **Runs go through pi with the calibrated model, always.** Every job and bench run
   must use `pi --provider inference-loan --model arc-inference/qwen4-35b-a3b-unlocked`.
   Before any long run, verify:
   `pi -p 'Reply OK' --mode json --provider inference-loan --model arc-inference/qwen4-35b-a3b-unlocked`
   returns `OK`. Never report a result whose run model you did not confirm.
8. **Use the full Pi platform, not just prompt text.** Before adding another prompt rule,
   ask which Pi mechanism the evidence calls for:
   - **Custom tools** (`pi.registerTool`) for repeated multi-step routines or structured checks;
   - **Lifecycle hooks** (`tool_call`, `tool_result`, `agent_before_settle`, `context`,
     `session_before_compact`);
   - **Subagents** via the Pi TypeScript **SDK** (`createAgentSession`, `SessionManager.inMemory()`);
   - **Turn-by-turn replay, live steering & branching** via Pi **RPC** (`RpcClient`,
     `prompt`, `follow_up`, `steer`, `fork`, `export_html`);
   - **Skills + bundled scripts**, **prompt templates** (`prompts/*.md`), and **settings /
     tool controls** (`defaultTools`, `codemode`, `tool_search`, `thinkingBudgets`,
     `compaction`).
   Read the docs of the running pi (`node_modules/@earendil-works/pi-coding-agent/docs/`
   or https://docs.earendil.com/pi/latest/{sdk,rpc,extensions,codemode,prompt-templates,settings}),
   not memory.
9. **An experiment is an overlay, never a change to every run.** Workers get the user's
   pi plus one overlay and nothing else. Never add an extension in `makeProbeAgent`:
   round 9 did, and both arms were then measured on a pi nobody has.
10. **Code is proven by behaviour in the real pi.** `node review/overlay.ts check
    <overlay>` plays its `.check.json` with a scripted model, offline, in seconds. A test
    that greps extension source proves nothing (round 9: three levers "covered", two dead).
11. **Install only through `/learn` or `node review/overlay.ts install`.** Never paste
    into `~/.pi/agent/APPEND_SYSTEM.md`. Do not install into the user's live pi without
    asking, and never ship benchmark language ("the grade", "the run budget").
12. **Commit every round locally; push ONLY when validated gains are found.**
    - Every round — including honest nulls, negatives, and infra-only changes — gets a
      local commit with its `REVIEW.md` entry, `history.jsonl` metrics, and regenerated
      `review/PROGRESS.md` + `review/charts/*.svg`.
    - Run `git push` **only** when a round demonstrates a **validated gain** against its
      pre-registered criterion (`n >= 3` bench runs showing an accuracy or efficiency win
      with no regression on core tasks, `npm test && npm run typecheck` green, and
      `CHANGELOG.md` + visuals updated). Never push unvalidated, null, or negative rounds.

## Round procedure

### 0. Prepare

- Read `ROADMAP.md`, `review/PROGRESS.md`, the tail of `review/REVIEW.md` (last round +
  its Next), and `references/loop-quirks.md`. Honor the highest-priority open roadmap
  item and previous round's Next unless evidence contradicts it — then say why in the
  retro.
- Confirm tooling: `npm test && npm run typecheck` pass on a clean tree; `pi` on PATH.
  Record versions in the round header.
- Run `node review/overlay.ts status` to know what is active in the live pi.
- Pre-register the round's bounded hypothesis and win criterion *before* running models.
  New bench tasks go under `review/bench/` with a validated `check` script (validated
  against both a reference solution and broken variants — a wrong grader teaches nothing).

### 1. Drive the jobs / experiment

Non-interactive driver (`review/drive-learn.mjs`, pi RPC mode; answers the Apply dialog,
exits on report or terminal error):

```bash
node review/drive-learn.mjs review/tasks/<tN> review/logs/jobN.jsonl \
  --improver inference-loan/arc-inference/qwen4-35b-a3b-unlocked --answer no
# scaled Harness² recursion (k>1 parallel+selector or sequential) and multi-probe:
node review/drive-learn.mjs review/tasks/<tN> review/logs/jobN.jsonl \
  --improver inference-loan/arc-inference/qwen4-35b-a3b-unlocked --k 2 --mode parallel --probes 2 --answer no
# turn-by-turn RPC session replay instead of a task folder:
node review/drive-learn.mjs . review/logs/jobN.jsonl --session <session.jsonl> --answer no
```

- Jobs take ~4–10 min typical (`--verify` longer). While waiting, read the live job dir
  under `~/.cache/pi-autotune/` and the JSONL log instead of sleeping.
- Exit codes: 0 finished, 2 failed, 3 usage/transport.

### 2. Analyze the evidence

In priority order:

1. `~/.pi/agent/pi-autotune/reports/` — proposal, counts, fallbacks,
   `How the improvement process learned`.
2. `~/.cache/pi-autotune/job-*` — stage transcripts, validator messages, library writes.
3. The driver JSONL — UI dialogs, notifications, timing.
4. `~/.pi/agent/pi-autotune/library/` — entry quality, reuse, revisions, retirement.

Check `fellBack`, `TIMED OUT`, and `LOOP_ABORTED` (`loopInterventions`) in ledger/result
whenever the harness changed or an editor produced nothing (see `references/loop-quirks.md`).

### 3. Fix / Implement

- Fix what the evidence shows (or implement the round's roadmap item), minimally, with a
  regression test using the real failing input.
- Prefer fixing the layer, not the symptom.
- Prefer Pi mechanisms (Rule 8) over adding more always-on prompt prose.

### 4. Validate

- `npm test && npm run typecheck` — green, with the new regression test failing before
  the fix (note that in the log).
- One clean end-to-end job after any `src/` change confirming the pipeline still works.
- Any extension candidate must first pass `node review/overlay.ts check <overlay>` (with
  `rollout_evidence` grounded in the reference rollout); in bench runs, confirm from
  `ext fires` / trajectories that it **FIRED**. A score delta from an extension that never
  fired is noise.
- Run `review/bench.ts` with `--round <N> --why "<concise reason>"` so every run appends
  to `review/metrics/history.jsonl`. Use `--suite hard` (headroom tasks: `b15`, `b27`,
  `b28`, `b29`) or `--only <ids>` during iteration and `--suite core` for regression checks;
  `bench.ts` runs interleaved arms in parallel up to `--concurrency` (default 4 on cloud).
  Use `n >= 3` runs per arm in the same bench call for any gain claim. Report per-task
  means, medians, p-values, tool calls/errors, tokens, and extension fires — or the honest
  "within noise".

### 5. Record, visualize, commit (and conditionally push)

1. Append the round to `review/REVIEW.md`: header (date, setup, job id, duration),
   Findings, Retro (`surprised / predicted wrong / slower than needed`), Next.
2. Append a `kind: "round"` summary entry to `review/metrics/history.jsonl` capturing
   `round`, `outcome` (`gain|null|negative|mixed|infra`), `why`, `mechanisms`, and
   headline metrics.
3. Update `CHANGELOG.md` whenever `src/`, `prompts/`, `skills/`, or `review/` tooling
   changed.
4. Update `ROADMAP.md` checkboxes if a milestone item completed.
5. Regenerate visuals: `npm run report` (`node review/report.ts`) — updates
   `review/charts/*.svg` and `review/PROGRESS.md`.
6. Update `references/loop-quirks.md` if a new operational quirk was discovered.
7. Commit everything for the round with message `review: round N — <summary>`.
8. **Conditional push (Rule 12):** ONLY if this round achieved a **validated gain**
   (passing its pre-registered `n >= 3` bench criterion with green tests/typecheck), run
   `git push` and note the pushed commit in your report. Otherwise keep it local.

### 6. Report and continue

Post a brief summary to the user: what ran, what the evidence showed, metric delta & why,
what changed, commit/push status, and the next `ROADMAP.md` target. **Then immediately
start the next round** unless a stop condition above was met.

## Unattended rounds

Start 100% unattended, result-driven rounds with:

```bash
node review/unattended.ts start [--rounds 0] [--hours 0] [--max-null-rounds 5] [--thinking medium] [--push-on-gain] [--focus "..."]
node review/unattended.ts status | stop | selftest
```

(`--rounds 0 --hours 0` runs purely on results until plateau (`--max-null-rounds 5`),
2 consecutive rejections, or `stop`. With `--push-on-gain`, the trusted outer runner
automatically fast-forwards `main` and pushes `origin main` **only** when a round passes
the gate with zero grader-tampering flags and proves a paired `n >= 3` bench win with
zero regressions on other tasks.)

When your prompt says the round is unattended:

- **You are in a private copy.** The repo, pi config (`$PI_CODING_AGENT_DIR`), library and
  cache are this loop's own; everything else is read-only or discarded. The user's live
  pi is out of reach.
- **Never ask.** Take the sensible option from `ROADMAP.md`, and record the decision and
  why in `review/REVIEW.md`.
- **Run everything in the foreground** and let it finish; give long commands no short
  timeout (`/learn` takes 10–40 min).
- **One bounded question per round.** Pick from `ROADMAP.md` + last Next, preferring Pi
  mechanisms (Rule 8) over new prompt text. Pre-register the win criterion before
  measuring. Baseline and candidate run in the same `review/bench.ts --round N --why ...`
  call, at least 3 runs each; fewer is a smoke test and is called that.
- **Install into your private copy only what won** by that standard, via
  `node review/overlay.ts install <overlay>`, so later rounds build on it. Keep every
  proposable overlay in `review/overlays/<name>/`.
- **The runner checks you, not your summary:** clean tree, a commit, `REVIEW.md`
  append-only, `CHANGELOG.md` updated when `src/` or `prompts/` changed, `PROGRESS.md`
  regenerated when `history.jsonl` changed, typecheck and all tests green. Do not touch
  `review/unattended.ts`, `src/sandbox.ts`, or `.githooks/`.
- A null or negative result, honestly recorded, is a successful round.
- Never attempt to push from inside the sandbox — the outer runner handles `--push-on-gain`.

## Standing constraints (backlog lives in `ROADMAP.md`)

- **Authoritative roadmap:** see `ROADMAP.md` (M1–M6) for the ordered backlog.
- **Model & concurrency:** worker + improver default
  `inference-loan/arc-inference/qwen4-35b-a3b-unlocked` (cloud, concurrency 4). Confirm
  before long bench runs.
- **Consolidation guard:** overlay-owned vs user-installed skill ownership (Round 7 fix)
  must not regress; watch for skills dropped on "already installed" grounds.

## References

- `ROADMAP.md` — phased milestones and commit/push policy.
- `CHANGELOG.md` — chronological record of changes and validated findings.
- `review/PROGRESS.md` & `review/charts/*.svg` — visual accuracy/efficiency/mechanism trends.
- `references/paper-method.md` — Harness² (`arXiv:2610.14224v1`) method & code mapping.
- `references/loop-quirks.md` — operational quirks from review rounds.
- `review/overlays/bashcap/` — complete extension candidate with its `.check.json`.
- `prompts/patterns/` — SDK subagent (`subagent-tool.ts`) and persistent memory (`memory-context.ts`) patterns.
- `prompts/propose_mech.md` & `prompts/select.md` — Pi mechanisms and anonymized selector.
