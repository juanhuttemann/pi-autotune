# pi-autotune Progress & Visual Telemetry

> Auto-generated from [review/metrics/history.jsonl](metrics/history.jsonl) by `npm run report` (`node review/report.ts`).  
> Roadmap: [ROADMAP.md](../ROADMAP.md) · Changelog: [CHANGELOG.md](../CHANGELOG.md) · Full lab notes: [REVIEW.md](REVIEW.md)

## Summary Scorecard

| Total Rounds Logged | Validated Gains | Mixed | Null | Negative | Infra | Library Entries | Latest Round |
|---:|---:|---:|---:|---:|---:|---:|---|
| 15 | **1** | 2 | 4 | 3 | 5 | 10 | R11 (mixed) |

## 1. Accuracy Over Time

![Accuracy Over Time](charts/accuracy-over-time.svg)

## 2. Efficiency Over Time (Tool Calls, Latency & Errors)

![Efficiency Over Time](charts/efficiency-over-time.svg)

## 3. Loop Timeline, Experience Library & Pi Surface Coverage

![Timeline and Mechanisms](charts/timeline-and-mechanisms.svg)

## Why Metrics Moved (Round-by-Round)

| Round | Outcome | Scope | Mechanisms | Metric Delta | Why (Causal Evidence) |
|---|---|---|---|---|---|
| **R1** (`47c6d56`) | `INFRA` | t1 | infra, prompt | — | Fixed doubled model-id normalization and RPC driver completion detection after background /learn |
| **R2** | `INFRA` | t2 | infra, prompt | — | FALLBACK prefix was stripped by notesOf(); fixed reporting and relaxed hedge regex on contrast prose |
| **R3** | `INFRA` | t3 | infra, prompt | — | Free-form evidence prose kept tripping hedge regex; scoped validation strictly to component field |
| **R4** | `INFRA` | t4 | infra, prompt, skill | — | Component-field gate accepted consolidation on try 1 (rejected: [0]); added new-api-contract skill |
| **R5** | `INFRA` | t6 | infra, prompt, skill | — | Fixed checklist rewind during ablation, preserved grader stderr, cut hidden 60s settle wait to 5s |
| **R6a** | `NEG` | 5 bench tasks | bench, prompt, skill | acc 100%→96.8% (-3.2%); time 25.3s→28.2s | 2.8k-char APPEND + 80-line skill caused over-triggering and hurt both accuracy (100%->96.8%) and speed |
| **R6b** (`6a50cd5`) | `NULL` | b10, b13 | bench, prompt, skill | acc 95.8%→96.2% (+0.4%) | Trimming APPEND to 1,037 chars recovered accuracy (95.8%->96.2%, p=0.67); bare model already near ceiling |
| **R7** | `NULL` | b1-b13 (12 tasks) | bench, infra, prompt, skill | acc 97.8%→98.4% (+0.6%); time 35.7s→46s | v6 neutral-to-slight-up (97.8%->98.4%, slower 35.7s->45.95s); fixed consolidator dropping overlay-owned skills |
| **R8a** (`c3207e0`) | `NULL` | 5 bench tasks | bench, prompt | acc 98.3%→99.1% (+0.8%) | Premise-conflict rules learned from t8; 5-task bench saturated (98.3%->99.1%, 1-check noise) |
| **R8b** (`75d2cce`) | `NEG` | b15-patch-apply | bench, prompt, skill | acc 96.7%→90% (-6.7%); calls 81→150 (+85%); time 203.5s→429s; err 4→9.5 | Threshold rules doubled runtime (203.5s->429s), calls (81->150/run) and errors (4->9.5/run) on hard diff task |
| **R9a** (`530a695`) | `NULL` | b19-b26 | bench, infra | baseline 98.1% | b19-b26 all 98-100% under fair checks (spec complexity != difficulty); fixed provider/id split bug |
| **R9b** (`45589ed`) | `NEG` | b27-constraint-solve | bench, extension, skill | acc 100%→100% (+0%); calls 66→68 (+3%); time 371.8s→900s; err 9→12 | bash-cap killed 900s single-call fuzz hangs (371.8s), but anti-pattern skill caused 4x thinking -> 900s timeout |
| **R9c** (`b03bbb2`) | `GAIN` | b27-constraint-solve | bench, prompt | acc 100%→100% (+0%); calls 36→15 (-58%); time 478.6s→497.4s; err 3.3→0.7 | Always-on ship-when-correct rule stopped fuzz-harness spirals: calls 36->15/run (-58%), errors 3.3->0.7/run (-79%), 100% acc |
| **R10** (`d95db32`) | `MIXED` | t9, t10 | infra, extension, prompt, skill | acc 100%→100% (+0%); calls 7→5 (-29%); time 147.6s→52s; err 0→0 | Shipped real-Pi extcheck & bwrap sandbox; b27 mech timed out (153 calls); t10 mech wrote valid ext that never fired; prompt rule merged |
| **R11** (`a1f93f5`) | `MIXED` | t10, b27 | prompt, extension | — | Trigger-shape step prevented dead code on clean t10 (30s KEEP_BASE), but dirty b27 exposed non-deterministic 270x identical-grep loop |
