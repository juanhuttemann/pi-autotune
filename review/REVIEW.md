# pi-autotune review log

Loop: give /learn real tasks -> analyze logs -> fix issues -> repeat. Keep going until
the user says stop. Each round appends a section here.

## Round 1 — 2026-12-19

Setup: pi 1.8.0, worker+improver = arc-inference/qwen4-35b-a3b-unlocked (cloud, ~instant).
Non-interactive driver: review/drive-learn.mjs (pi --mode rpc, answers UI dialogs).
Task: review/tasks/t1 (write wordcount.py, stdlib only).

### Issues found so far (job1 still running)

1. **Doubled model id** `arc-inference/arc-inference/qwen4-35b-a3b-unlocked`.
   pi 1.8.0 session files store `message.model` as "provider/id" already; pi-autotune's
   readSession (src/tasks.ts) and familiarModels (src/pick.ts) build `${provider}/${model}`
   again. The doubled id was offered in the picker, saved to config as improver, and the
   `--provider arc-inference --model arc-inference/qwen4...` child still worked (pi parses
   provider from the slash), so it is cosmetic-ish but pollutes picker + config + reports.
2. **Model string normalization missing** in parse: model may be "id" or "provider/id".
3. setWidget spam every 1s in RPC mode (widgetLines fire-and-forget) — noise, maybe fine.
4. Chess-coach extension notify appears in child sessions? (check env isolation)

### Job 1 evidence
- job dir: ~/.cache/pi-autotune/job-2026-12-19T02-54-42
- driver log: review/logs/job1.jsonl
### Round 1 outcome — completed (job10)

The first successful end-to-end pass was **job10** (`job-2026-12-19T03-48-56`), after four
model-resolution fixes (commits `7d4ce0b`, `953c6b0`, `47c6d56`). Worker and improver both
`arc-inference/qwen4-35b-a3b-unlocked`; all stages completed in ~2m18s.

Findings from the completed run:
- Pipeline worked end to end: reference → propose → probe → compose → check → reflect →
  merge → report → apply; report at `~/.pi/agent/pi-autotune/reports/`; library got `t1`
  entry; applied overlay is `APPEND_SYSTEM.md` with 3 task-agnostic rules.
- Workspace after runs had no test fixtures left; proposal diff cleanly added only
  `APPEND_SYSTEM.md`. Report counts and staged progress were correct.
- **Driver hang after a background `/learn`**: report arrived via custom `message_end`,
  but RPC never emits `agent_settled`/`agent_end` for the background job, so the driver
  stayed alive until its 30-minute idle timeout (job10 still running 4 minutes later;
  job9 also lingered after a setup error). Fixed in `review/drive-learn.mjs`: the report
  is treated as completion with a 5s grace for the Apply dialog, and terminal setup-error
  notifications / failed prompt responses exit with code 2.
- Killed two lingering `pi --mode json` children from job1 (49 minutes old); the settle
  watcher fix was in place by job10 and no new children lingered.

Chess-coach noise did not reappear in job10. RPC `setWidget` updates every second are
verbose in the transcript but harmless (analyzer collapses them to the last stage).

### Retro

1. Surprised: `/learn` turns out to have no RPC agent lifecycle marker after a background
   command; a custom message can be the last event forever.
2. Predicted wrong: skill said driver waits until report, but did not say how driver knows
   the job is done without an agent settle. Now documented in the loop quirks below.
3. Slower than needed: job8/job9 each sat idle 30 minutes after failing setup because the
   driver only exited on report. Error-notify exit removes that wait next round.
