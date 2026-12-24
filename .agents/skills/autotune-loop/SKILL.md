---
name: autotune-loop
description: Keep this repo (pi-autotune, the /learn Harness² extension) self-improving. Runs the established review loop — give /learn real tasks, analyze the job logs, fix defects, validate with review/bench.ts, record findings in review/REVIEW.md, repeat. Use when asked to improve pi-autotune, run a review round, continue the autotune loop, or self-improve this repo.
---

# autotune-loop: keep pi-autotune improving itself

This repo is `pi-autotune`: `/learn` for pi, implementing the Harness² method
(arXiv:2610.14224 — read `references/paper-method.md` for the method and where
the code implements it). The repo improves through a review loop, not through
its own `/learn`: every round feeds `/learn` real tasks, reads the job
evidence, fixes what the evidence exposes, validates on held-out bench tasks,
and writes the findings down so later rounds build on them.

That is Harness² applied one level up: the product is the execution harness,
and this loop is its harnessing-level recursion — the REVIEW.md log is this
repo's library, and every round must read it before acting.

## When to run

- User asks to improve pi-autotune, run a review round, continue the loop, or
  stop working on it (each round ends with a report; stop when told).
- Never start a second job in the same directory: check
  `pgrep -af 'drive-learn|pi --mode'` first and reuse or report an in-flight
  job instead.

## Non-negotiable rules

1. **Evidence before code.** No fix without a cited moment in a job log or
   bench run. This is the paper's compose rule applied to this repo: every
   change names the run that demanded it.
2. **One change per round, one job per task shape.** A round = one new task
   shape (or one targeted investigation) → jobs → analysis → fix → validate →
   log. Do not bundle unrelated fixes into one job.
3. **Validate on the bench before claiming an improvement.** `review/bench.ts`
   is the only accuracy evidence that counts. A passing demo job is not a
   result. Baseline is strong here (rounds 6/8: ~98% with empty overlay);
   expect the honest answer to be "no significant gain" and say so.
4. **Append to `review/REVIEW.md`, never rewrite it.** Every round adds a
   numbered round with findings, retro, and next steps, then commits
   (`review: round N — <one-line summary>`). The log is this repo's memory.
5. **The product code stays task-agnostic.** pi-autotune edits *someone
   else's* harness for all future work: no workspace-specific names, no
   scores in prompts, KEEP_BASE remains a valid answer everywhere.
6. **No silent regressions.** After any src/ change: `npm test && npm run
   typecheck` green, and a clean end-to-end job proves the pipeline still
   works. Both, not either.
7. **Runs go through pi with the calibrated model, always.** Every job and
   bench run must use `pi --provider inference-loan --model
   arc-inference/qwen4-35b-a3b-unlocked`. This is pinned three ways: the
   driver writes it into `~/.pi/agent/pi-autotune/config.json` (worker +
   improver) before spawning, `settings.json` defaults to it, and bench.ts
   defaults `--model` to it and warns if a configured model differs. Before
   any long run, verify: `pi -p 'Reply OK' --mode json --provider
   inference-loan --model arc-inference/qwen4-35b-a3b-unlocked` returns OK.
   Never report a result whose run model you did not confirm.

## Round procedure

### 0. Prepare

- Read the tail of `review/REVIEW.md` (last round + its Next) and
  `references/loop-quirks.md`. Honor the previous round's Next unless the
  evidence this round contradicts it — then say why in the retro.
- Confirm tooling: `npm test` and `npm run typecheck` pass on a clean tree;
  `pi` on PATH. Record versions in the round header.
- Pick the round's task shape. Under-used shapes (round 8 backlog): session
  replay (`--session`), other languages (Go/Rust), long multi-file work,
  premise-conflict fixtures. New bench tasks go under `review/bench/` with a
  validated `check` script (validate the check against a reference solution —
  a wrong grader teaches nothing).

### 1. Drive the jobs

Non-interactive driver (`review/drive-learn.mjs`, pi RPC mode; answers the
Apply dialog, exits on report or terminal error):

```bash
node review/drive-learn.mjs review/tasks/<tN> review/logs/jobN.jsonl \
  --improver <provider/model> --answer yes
# session replay instead of a task folder:
node review/drive-learn.mjs . review/logs/jobN.jsonl --session <session.jsonl> ...
```

- Jobs run in the background (~4–10 min typical; `--verify` far longer).
  While waiting, read the live job dir under `~/.cache/pi-autotune/` and the
  JSONL log instead of sleeping.
- Exit codes: 0 finished, 2 failed, 3 usage/transport. A hang with no report
  usually means a setup error the driver missed — check the log tail.

### 2. Analyze the evidence

In priority order:

1. `~/.pi/agent/pi-autotune/reports/` — the report: proposal, counts,
   fallbacks, `How the improvement process learned`.
2. The job dir under `~/.cache/pi-autotune/job-*` — stage transcripts,
   validator messages, library writes.
3. The driver JSONL — UI dialogs, notifications, timing.
4. The library (`~/.pi/agent/pi-autotune/library/`) — was the entry well
   formed? were earlier entries reused and revised with evidence?

Watch for the known failure shapes in `references/loop-quirks.md` — above all
a validator **fallback masquerading as "no change"** (check `fellBack` in
ledger/result whenever the harness changed but the proposal is empty).

### 3. Fix

- Fix what the evidence shows, minimally, with a regression test that uses
  the real failing input (rounds 2–3: synthetic tests missed the real prose).
- Prefer fixing the layer, not the symptom (round 3 lesson: scope validators
  to the field they describe, not free-form prose).
- If the round's finding is a product judgment (e.g. consolidation dropping
  overlay-owned skills), fix the judgment in prompts/ or the validator, and
  add the guard the retro asks for.

### 4. Validate

- `npm test && npm run typecheck` — green, with the new regression test
  failing before the fix (note that in the log).
- One clean end-to-end job after the fix, on the same task shape, confirming
  the failure is gone and nothing else moved.
- Bench only when the round makes an accuracy claim or ships a product
  change: `--only <ids>` subsets during iteration; full suites are for
  release evidence (round 6/8 lesson: a full 12–18-task 3-arm run is ~90 min).
  Report per-task means, medians, and p-values — or the honest "within noise".

### 5. Record and commit

Append the round to `review/REVIEW.md`: header (date, setup, job id,
duration), Findings, Retro (surprised / predicted-wrong / slower-than-needed),
Next. Commit everything for the round with message
`review: round N — <summary>`. Update this skill's quirks reference when a
finding changes how future rounds must run.

### 6. Report

Tell the user: what ran (job id, duration), what the evidence showed, what
changed, validation results, and the next round's proposed shape. Then stop —
or continue while the user asked for sustained autonomous work.

## Standing targets (round 8 backlog)

- Session-replay path (`--session`) is still untested end-to-end.
- b15-patch-apply is the only variance-producing bench task; the installed
  overlay made it ~2× slower (96.7% → 90% at n=2, noise but visible cost).
  If a hard-task regression repeats, prune threshold rules rather than add.
- Consolidation quality: overlay-owned vs user-installed skill ownership
  (round 7 fix) must not regress; watch for skills dropped on "already
  installed" grounds.
- Provider/limits: worker+improver default `arc-inference/qwen4-35b-a3b-unlocked`
  (cloud, concurrency 4). Confirm before long bench runs.

## References

- `references/paper-method.md` — Harness² method summary and its mapping to
  this repo's code (propose/probe/compose, library, reflect, consolidate).
- `references/loop-quirks.md` — operational quirks of the driver, jobs and
  bench, accumulated from the review rounds.