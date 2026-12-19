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