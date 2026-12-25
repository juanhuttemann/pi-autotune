# Loop quirks — operational knowledge from review rounds 1–11 & M1–M4

Accumulated from `review/REVIEW.md` and M1–M4 engineering. Read before driving jobs or
bench runs; update this file when a round discovers a new quirk.

## Driving jobs (drive-learn.mjs + pi RPC)

- **No RPC lifecycle marker after a background `/learn`.** The report arrives
  as a custom `message_end`; RPC never emits `agent_settled`/`agent_end` for
  the background job. The driver treats the report as completion with a 5s
  grace for the Apply dialog; terminal setup-error notifications / failed
  prompt responses exit 2. Don't wait for a settle event that never comes.
- **Settle grace is 5s** (was 60s in round 5 — a full minute hid in every
  run). Keep it low.
- Model ids: pi session files store `message.model` as `provider/id`
  already; don't rebuild `${provider}/${model}` (round 1's doubled-id bug).
  `--improver` takes `provider/model`.
- Worker+improver default: **`inference-loan/arc-inference/qwen4-35b-a3b-unlocked`**
  (cloud). This is mandatory for every run — the driver pins it into
  `~/.pi/agent/pi-autotune/config.json` (worker+improver) before spawning,
  `settings.json` defaults to it, and bench.ts defaults `--model` to it.
  Verify before long runs: `pi -p 'Reply OK' --mode json --provider
  inference-loan --model arc-inference/qwen4-35b-a3b-unlocked` → OK.
- Do NOT run the driver with no arguments to "test" it — it spawns a real
  pi job and blocks. Use `--no-pin` plus a real taskdir, or test the pin by
  reading `~/.pi/agent/pi-autotune/config.json` after one real run.
- Jobs write to `~/.cache/pi-autotune/job-<stamp>/`; state and reports to
  `~/.pi/agent/pi-autotune/` (library, ledger, reports, backups,
  installed.json). None of these exist until the first job — create nothing
  by hand.
- After a job, check for lingering `pi --mode json` children
  (`pgrep -af 'pi --mode'`); round 1 left two 49-minute-old children.

## Product failure shapes seen so far (check these first)

- **Validator fallback masquerading as "no change".** When the harness changed
  but the proposal is empty, inspect ledger/result for `fellBack: true` and
  the `FALLBACK (validator: …)` marker in notes before believing
  "_None._" (rounds 2–3). The hedge gate validates **only the component
  field** (between the two `->` arrows); evidence prose may freely mention
  dropped/unsupported material. A regex over free-form prose will always find
  new ways to match — fix at the field-scope layer, not by adding prose
  exceptions (round 3 lesson).
- **Overlay-owned vs user-installed skills.** The validator's "already
  installed" collision check must exempt skills the tool itself installed
  (`ValidateOpts.ownedSkills`, round 7 fix), or the consolidator drops
  overlay-owned skills believing the user owns them. Watch for regressions
  here; also `installedContext()` must list only non-owned skills.
- **Progress checklist rewinding.** trainTask stage callbacks once overwrote
  `prog.stage` during the `--verify` library ablation (fixed with a
  `verifying` guard, round 5). If verify-stage progress looks wrong, suspect
  stage-callback ordering first.
- **Grader JSON branch must keep stderr** in `detail` (round 5 fix) — a check
  failure with empty reason means look at the grader's stderr path in
  `src/tasks.ts`.
- **Premise-conflict fixtures are gold.** Round 8's t8 shipped the *fixed*
  implementation while task.md claimed failing tests; the job still produced
  two useful rules. Don't "fix" such a fixture reflexively — note it and keep
  it as a fixture, or rebuild the intended variant deliberately.

## Bench (review/bench.ts)

- Arms: `baseline` (empty overlay), `current` (installed), or
  `--overlay name=file.json`. Alternating order; permutation test pooled only
  for 2-arm runs (`src/stats.ts`).
- **The empty baseline is very strong** (~96–100% on b1–b18 with the default
  model). More rules/skills can *reduce* accuracy and raise latency (rounds
  6, 8). Honest null results are expected outcomes; report them.
- Cost discipline: full 12–18-task 3-arm runs ≈ 90 min+. Use `--only <ids>`
  subsets (2 arms) while iterating; full suite only for release evidence.
- b13-cron `MON-1` acceptance and b6-docspec KeyError are standing hard
  failures across all arms. b15-patch-apply is the only high-variance task
  (byte-exact diff apply); the installed overlay made it ~2× slower at n=2 —
  noise, but if it repeats on a hard task, prune threshold rules.
- Long "runs" can be environment suspends (timers don't advance during
  suspend; round 8 saw a 6418s "run"). Also agent-side infinite bash loops in
  cron tests hit the 900s worker timeout — check `next_runs` before blaming
  the harness.
- Validate any new bench task's `check` against a reference implementation
  first; a wrong grader silently teaches nothing.
- Bench reports tool calls and tool errors per arm (round 8) — use them to
  distinguish "more reliable" from "fewer calls".

## Reporting discipline

- Round header: date, pi version, worker+improver models, task id, job id,
  duration. Findings numbered. Retro always has three lines: surprised /
  predicted wrong / slower than needed. End with Next.
- Commit per round: `review: round N — <one-line summary>`. The repo's
  commit-msg hook rejects AI-attribution trailers (Co-Authored-By Claude
  etc.) — write plain messages.
- Never claim an accuracy gain without bench numbers; never present a demo
  job as validation.
## Round 9 operational quirks (2026-12-24)

- **Worker/improver model refs must be registry-qualified `provider/id`.** A
  model id that itself contains a slash (`arc-inference/qwen4-…` under provider
  `inference-loan`) breaks `normalizeModelId`: it returns the id verbatim,
  dropping the real provider, and `runPi` then splits at the first slash and
  passes `--provider arc-inference` (unknown). Fixed in `src/index.ts`
  resolveRole to store `${model.provider}/${model.id}`. Config pins repaired
  to `inference-loan/arc-inference/qwen4-35b-a3b-unlocked`.
- **Bench task workspaces are gitignored** (`review/bench/*/workspace/`). A
  workspace that exists on disk but isn't committed still ships to the model —
  and if you validate by copying a reference solution over the stub, RESTORE
  the stub before calibrating (b27 shipped the full reference solution once).
- **`review/bench.ts --keep`** preserves the job dir (`/tmp/pi-autotune-bench-*`)
  for inspecting trajectories/grades; without it the temp dir is rmrf'd.
- **Arm names must match overlay keys.** `--overlay efficiency=...` registers
  the overlay under key `efficiency`; `--arms eff` then filters it out
  silently (the arm just never runs). Use the same name for both.
- **`pgrep -f bench.ts` matches your own shell command.** Check for actual
  `node` processes, not the pattern, before concluding a run is stuck.
- **The ship-when-correct rule is NOT installed** (removed 2026-12-24, round 10; copy in
  `~/.pi/agent/pi-autotune/backups/hand-placed-rule-2026-12-24/`). It had been pasted in
  by hand, so `installed.json` did not know it, `current` in the bench was empty, and
  reference runs left it out. It cut tool calls on b27; it did not save time or raise
  scores. Source overlay: `review/overlays/shipwhen/overlay.json`.

## Extensions and the sandbox (round 10, 2026-12-24)

- **How a candidate is tested:** `src/extcheck.ts` runs the real pi with
  `src/canary.ts`, a scripted model on loopback, so hooks fire for real. Each case also
  runs without the extension; if every case passes there too, it is rejected.
- **Hooks fail quietly.** pi prints `Extension error (...)` on stderr and carries on.
  Runs record it as `extensionErrors` in `meta.json` and `[HARNESS ERROR]` in the
  trajectory.
- **APIs that do not exist fail quietly too.** `ctx.session?.setActiveToolsByName?.()`
  is a no-op; the call is `pi.setActiveTools([...])`.
- **Match what the agent does, not what you imagine.** Models write `fuzz.py`, then run
  `python3 fuzz.py`; a detector that reads only the command line never fires.
- **A check-passing extension can still be dead code.** t10's mech editor wrote a well-formed
  `tool_result` hook whose `.check.json` passed, but its trigger (an `OK/PASS/FAIL` row table)
  never occurred in the real rollout — the agent printed `MISMATCH ...` / `TOTAL FAILS: n of
  540` instead — so it never fired and the composer dropped it (round 10 addendum 2). Before
  believing an extension candidate, confirm its trigger shape actually appears in a recorded
  trajectory, not just in its own check file.
- **The mech editor can enter a degenerate repetition loop — now guarded by `LoopGuard`.**
  On a dirty b27 rollout it ran the SAME grep 270+ times (call #68 to #566) and timed out
  with nothing written (round 11). `src/loopguard.ts` + `runPiRpc()` in `src/pi.ts` now
  watch editor tool calls live over RPC, send a `steer` message after 3 consecutive / 4
  window repeats, and `abort` after persistent loops (`LOOP_ABORTED (...)` in notes,
  `loopInterventions` in ledger). Check `loopInterventions` whenever an editor exits early.
- **Trigger grounding (`rollout_evidence`) catches dead-code extensions before running Pi.**
  In `.check.json`, adding `"rollout_evidence": ["<exact substring from ref1>"]` makes
  `checkExtensions()` verify that the trigger string actually appeared in the reference
  rollout (fixes round 10 addendum 2's dead-code `OK/PASS/FAIL` trigger).
- **Workers AND editors run in bubblewrap** (`"sandbox": false` in the config turns it off):
  the system is read-only, writes to the home folder are discarded, `/tmp` starts empty.
  `auth.json` stays writable so a refreshed login is not lost. Network and reads are
  open, so it protects files, not secrets.
- **Node TypeScript-stripping runtime quirk on this host:** `/usr/bin/node` (Ubuntu
  v22.22.1) is compiled *without* TypeScript support (`ERR_NO_TYPESCRIPT`). Always ensure
  the fnm Node v26 binary (`/home/xh/.local/share/fnm/node-versions/v26.13.1/installation/bin`)
  is first on `PATH` before running `npm test`, `npm run report`, `review/bench.ts`, or
  `review/unattended.ts`.
- **Bench metrics & charts stay in sync automatically:** pass `--round <N> --why "<reason>"`
  to `review/bench.ts` so runs append to `review/metrics/history.jsonl` (including `ext fires`
  and `med in-tok`), then run `npm run report` (`node review/report.ts`) to rebuild
  `review/PROGRESS.md` and `review/charts/*.svg`. Use `--no-record` for throwaway smoke runs.
- **Unattended continuous mode & conditional push:** `review/unattended.ts start` now defaults
  to `--rounds 0` (continuous until `--hours` or `stop`). Pass `--push-on-gain` to let the
  trusted outer runner push `autotune/auto-<stamp>` **only** when `hasValidatedGain()` sees
  both a new `outcome: "gain"` round record AND paired `n >= 3` `bench.ts` data beating baseline.
  Its gate also requires `CHANGELOG.md` updates when `src/` or `prompts/` changed, and
  `review/PROGRESS.md` regeneration when `review/metrics/history.jsonl` changed.
- **Overlay surface includes prompt templates and runtime settings:** `prompts/<name>.md`
  (with `ownedPrompts` collision exemption) and `settings.overlay.json` (allowlisted
  `defaultTools` +/- deltas, `codemode`, `defaultThinkingLevel`, `compaction` merged into
  `settings.json` and restored byte-for-byte on `/learn undo`).
- overlayfs cannot layer over a tmpfs (`/tmp` on WSL): bwrap says `Invalid argument`.
- The npm pi in `node_modules` starts in ~4s, the installed Pi-Bolt in ~0.1s. Tests use
  the npm one; `review/overlay.ts` uses `pi` from PATH.
- **A package can call the model on its own.** pi-memory summarises each session after the
  run. Count agent turns (`turn_start`), not requests.
- **An editor that times out has not decided anything.** Its notes start with `TIMED OUT` and
  the ledger row has `"rc":"timeout"`. The first real trial (b27 rollout, round 10 addendum 1)
  confirmed this: 153 bash calls, ~50 reading the pi API docs, nothing written in 1200s. When a
  mechanism editor times out, read its events before concluding the rollout needed no code.
- **Sandboxes nest only without mounts under home.** The unattended loop therefore lives in
  `/var/tmp/pi-autotune-auto/`, not in `~/.cache`.

## Round 12 operational quirks (2026-12-25)

- **The mechanism editor's FOURTH failure shape is thinking starvation.** On the dirty b27
  rollout, dom1 and mech1 both timed out at 1200s with 34/45 tool calls — ALL DISTINCT (no
  repeat, so LoopGuard stayed silent, correctly) — but 9,796 `message_update` events, nearly
  all `thinking_start`/`thinking_end`: the slow-thinking model consumed the whole editor
  budget reasoning. Nothing was written. Diagnosis: count `message_update` thinking events
  per editor session; a high thinking-event count with few tool calls and zero writes means
  starvation, not looping. Neither prompt rules nor the repeat-call guard reach this shape;
  the candidate fixes are a per-phase wall-clock budget or a thinking-level cap for editor
  sessions.
- **A rule that says what NOT to do but not when to ship makes the model stop early.** The
  b27rule overlay (spec-as-sole-source + standalone-repro) cut b27 calls 68% but one run
  shipped the stub (1/4 in 82s): unlike the round-9 shipwhen rule ("that is DONE. Report
  it."), it had no explicit done-language, so "pin it with one boundary case" read as licence
  to stop after minimal verification. When writing an efficiency rule, pair every prohibition
  with an explicit finish condition.
- **Bench cost on b27:** baseline runs are 420-900s each; a 3-task × 2-arm × 3-run A/B took
  83 min. Use `--only` subsets and expect ~1.5h per paired n=3 A/B on this task.
- **`review/bench.ts` deletes its temp dir without `--keep`** — trajectories of failed runs
  are gone unless you pass `--keep`. Round 12 lost the stub-shipping trajectory that way;
  the grade summary survived in the log. Use `--keep` when a run fails unexpectedly.

## Round 13 operational quirks (2026-12-25)

- **A bench grade can be null ("0/0 ungraded") when the grader itself dies, and that reads as
  a 0% run.** b27's `check` runs hidden puzzles through the solver with no per-puzzle timeout;
  baseline_2's (correct) solver hung the hidden `max_per_day` unsat puzzle, the 300s `runProc`
  timeout killed the grader, `task.check` returned null, and the run was recorded 0/0 — which
  dragged the baseline b27 mean from 100% to 66.7% between two identical-config bench calls.
  When a bench mean moves unexpectedly, check `grades/<task>/<label>.json` for null before
  believing the arm regressed. Fix direction: per-puzzle timeouts in the check script so one
  hard puzzle FAILS, not nulls, the grade.
- **An efficiency win can be an artefact of a different bug.** Round 12's b27rule cut calls
  68% but also shipped a stub (1/4). Round 13's done-language removed the stub — and the call
  reduction vanished (118 vs 90). The cheap runs were cheap because they stopped early, not
  because the rule made the work efficient. Never attribute an efficiency win to a rule until
  the accuracy axis is clean in the SAME run.
- **Bench means are only as stable as the graders behind them.** Two identical-config A/Bs
  (rounds 12 and 13) produced baseline b27 means of 100% and 66.7% purely from grader-side
  variance. Report per-run grades, not just means, when a baseline moves.
- **`--keep` is what made this diagnosable.** Round 12 lost its stub-ship trajectory the same
  way; round 13 kept it and found the grader bug inside it. Always `--keep` when a run fails
  unexpectedly.

## Round 14 operational quirks (2026-12-25)

- **A null grade is not a 0% run, and it silently moves the arm mean.** Confirmed and fixed:
  b27's `check` now runs each hidden puzzle in its own child process with a 20s timeout, so a
  correct-but-slow solver FAILS that puzzle (3/4) instead of hanging the grader and nulling
  the whole grade (0/0). After the fix, all six b27 runs in one A/B graded cleanly. Validate
  any grader change against the reference solution AND a deliberately slow solver AND the
  stub before trusting a bench run.
- **A saturated task makes accuracy-axis claims meaningless in BOTH directions.** b27 is 100%
  for the bare model on clean graders, so "candidate 98.4% vs baseline 87.3%" (round 13) was
  pure grader noise, and "candidate 100% vs baseline 100%" (round 14) carries no accuracy
  signal either. On saturated tasks, only the behavioural/efficiency axes are measurable —
  and a call-count difference must survive a clean-grader re-run before it is believed.
- **Three A/Bs on the same task/task-set are the minimum before calling any b27 movement
  signal.** Rounds 12, 13, 14 each told a different accuracy story; only the third (clean
  grader) was interpretable. Budget for it.
