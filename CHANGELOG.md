# Changelog

## [Unreleased]

- Grader details now keep stderr alongside the JSON score line, so benchmark and
  report failures show why a check failed instead of only the last JSON line.
- Held-out verification progress stays on the `verify` step while the library
  ablation runs internal training passes (no checklist rewind).
- The pi child settle watcher now kills a finished-but-lingering process after 5s
  instead of 60s; events are already on disk when `agent_settled` arrives.
- Added a reusable accuracy benchmark (`review/bench.ts`) with held-out task folders
  for comparing harness overlays against an empty baseline; consolidated the system
  prompt/skills to a lean, task-agnostic rewrite.
- `treeDiff` now emits GNU-compatible unified-diff hunk headers (",count" omitted for single
  lines, `0,0` for empty sides), so diffs fed to models and `git apply` are well-formed.
- `/learn --verify` and `--runs` without a value are rejected instead of silently skipping
  the measurement; `--yes` skips the new cost confirmation for `--verify`.
- The session-start snapshot runs under a time budget and leaves no half-written state,
  so the first request of a session never stalls on it.
- Skill-collision checks are refreshed from the live config before every task, so a skill
  created while a `/learn` runs is still caught.
- `runProc` stops accumulating captured output once the cap is reached, instead of building
  the whole stream in memory for callers that only stream it to a file.
- `looksLocal` also recognises 172.16/12 and IPv6 unique-link-local addresses as local.
- The per-provider concurrency limit is documented as applying to both whole runs and
  individual requests; the ledger records a hash of each adopted harness.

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
  probes). Reused entries are revised with new evidence, and contradicted or superseded
  ones are retired. Each report shows how the improvement process learned, and
  `--verify` runs the w/o-library ablation on held-out tasks.
- Per-provider request limit, enforced by a local proxy for every pi process the tool
  starts, subagents included. Asked on first use; defaults to 1 for local servers.
- Validator for structure, portability, scripts and generality, plus an evidence gate on
  the consolidated overlay.
