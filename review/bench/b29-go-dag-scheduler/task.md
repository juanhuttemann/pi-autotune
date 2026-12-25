# Task: Fix Concurrent Go DAG Scheduler (`dagsched`)

This Go module (`dagsched`) implements a concurrent DAG task scheduler with priority dispatch,
retries, cancellation, and failure propagation. The basic tests in `scheduler_test.go` currently
pass, but race testing and edge-case workloads expose **five interacting defects** across
`dag.go`, `clock.go`, and `scheduler.go`.

Fix all five defects while preserving all exported types and function signatures, ensuring
`go test -race -count=2 ./...` passes cleanly with zero stray files left behind.

## Required Behaviour

1. **Canonical Cycle Detection & Validation (`dag.go`):**
   - `Validate(tasks []Task) error` must reject:
     - Duplicate task IDs or empty task IDs (`error`).
     - Unknown dependency IDs (`error`).
     - Cycles (including self-loops `a -> a`) by returning a `*CycleError` whose `Path []string`
       contains the exact cycle rotated to start at its **lexicographically smallest node ID**
       and closing back to that node (e.g., `["a", "c", "b", "a"]`, or `["x", "x"]` for a self-loop).
       Edge direction in `Path` follows execution dependency order: if `b` depends on `a` (so `a`
       must run before `b`), the directed edge is `a -> b`.

2. **Strict Concurrency Limit & Priority Dispatch (`scheduler.go`):**
   - When multiple tasks are ready simultaneously (all dependencies succeeded), dispatch the
     task with the **highest `Priority`** first; break ties by **lexicographically smallest `ID`**.
   - Never run more than `Config.MaxConcurrency` tasks concurrently (if `MaxConcurrency <= 0`,
     default to `1`). Must never deadlock on diamond or fan-in/fan-out graphs even when
     `MaxConcurrency == 1`.

3. **Failure Propagation Modes (`scheduler.go`):**
   - `ModeFailFast`: as soon as a task exhausts its retries and fails, cancel the shared run
     context passed to all in-flight tasks immediately, do not start any new tasks, and record
     every unstarted task with `Status: StatusSkipped`. In-flight tasks whose `Run` returns an
     error due to cancellation are recorded with `Status: StatusCanceled`.
   - `ModeContinueOnError`: when a task fails after exhausting retries, mark ONLY its
     **transitive dependents** as `Status: StatusSkipped`. Independent subgraphs must continue
     running to completion (`StatusSucceeded`).

4. **Context-Aware Exponential Retry Backoff via `Clock` (`clock.go`, `scheduler.go`):**
   - A task with `MaxRetries: R` may execute up to `1 + R` total attempts (`Attempts` records the
     exact number of attempts actually made).
   - Between failed attempts `a` (1-indexed: after attempt 1, wait `BaseBackoff`; after attempt 2,
     wait `BaseBackoff * 2`; after attempt `k`, wait `BaseBackoff * 2^(k-1)`), sleep using
     `Config.Clock.Sleep(ctx, delay)` (defaulting to `RealClock{}` when `Config.Clock == nil`).
   - If `ctx` is canceled before or during retry backoff, stop retrying immediately (do not wait
     out the full sleep, do not start another attempt) and mark the task `StatusCanceled`.

5. **Race-Free Result Collection (`scheduler.go`):**
   - Every submitted task must appear in the returned `map[string]TaskResult` with accurate
     `ID`, `Status`, `Attempts`, `Err`, and `StartedOrder` (1-indexed monotonic dispatch order
     for tasks that actually ran; `0` for skipped tasks).
   - Must pass `go test -race -count=2 ./...` with zero data races.
