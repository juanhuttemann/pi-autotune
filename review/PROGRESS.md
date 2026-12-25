# pi-autotune Progress & Visual Telemetry

> Auto-generated from [review/metrics/history.jsonl](metrics/history.jsonl) by `npm run report` (`node review/report.ts`).  
> Roadmap: [ROADMAP.md](../ROADMAP.md) · Changelog: [CHANGELOG.md](../CHANGELOG.md) · Full lab notes: [REVIEW.md](REVIEW.md)

## Summary Scorecard

| Total Rounds Logged | Validated Gains | Mixed | Null | Negative | Infra | Library Entries | Latest Round |
|---:|---:|---:|---:|---:|---:|---:|---|
| 19 | **1** | 3 | 5 | 4 | 6 | 3 | R15 (null) |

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
| **R12** (`faa8506`) | `NEG` | b27-constraint-solve,b26-premise-trap,b1-csv-script | bench, prompt, skill, infra | acc 98.4%→88.5% (-9.9%); calls 179→115 (-36%); time 132.2s→167s; err 29→5 | b27rule cut b27 calls 135->43 and errors 29->3 and killed the probe-injection pathology, but pooled accuracy fell 98.4->88.5 (one run shipped the stub, 1/4 in 82s) because the rule lacks explicit done-language; dom1/mech1 timed out via thinking starvation (9796 thinking events, 45 distinct calls, 0 writes) — a shape LoopGuard cannot catch |
| **R13** (`b70d5e7`) | `MIXED` | b27-constraint-solve,b26-premise-trap,b1-csv-script | bench, prompt | acc 87.3%→98.4% (+11.1%); calls 146→198 (+36%); time 147.4s→212.4s; err 7→17 | Adding explicit done-language removed the 1/4 stub-ship (b27rule 3/3 perfect vs baseline 2/3) and closed the accuracy regression, but the round-12 call reduction reversed (118 vs 90 calls; pooled 146->198) — it was partly an artefact of early-stopping. Also found: the b27 grader returns null (0/0 ungraded) when a correct solver hangs its hidden max_per_day unsat puzzle, dragging the baseline to 66.7% |
| **R14** (`da8ccbf`) | `INFRA` | b27-constraint-solve,b26-premise-trap,b1-csv-script | bench, infra | acc 100%→98.4% (-1.6%); calls 111→158 (+42%); time 116.6s→161.5s; err 4→16 | Grader fix validated (reference 4/4, slow solver 3/4 no-hang, stub 1/4) and confirmed in the A/B: all six b27 runs graded, zero nulls. Clean baseline is 100% on b27 — round 13's 'candidate accuracy win' was the null-grade bug dragging the baseline to 87.3%. Candidate confirmed: fixes stub-shipping (3rd replication) but costs b26 accuracy (95.2% two rounds running) and b27 efficiency (72 vs 34 calls) |
| **R15** (`92be06d`) | `NULL` | b27-constraint-solve,b26-premise-trap,b1-csv-script | bench, prompt | acc 98.4%→98.4% (+0%); calls 150→164 (+9%); time 154.6s→187.2s; err 13→22 | Dropping premise-audit took skillReads to 0 everywhere but b26 stayed 95.2% in BOTH arms (baseline also missed a check — task variance, not the skill) and b27 calls stayed ~baseline+12 (92 vs 80). The stub-fix survived (b27 100% 3/3, 4th confirmation). The overlay is at its measurable ceiling: honest, stub-fix valuable, not a validated gain |

## Recorded Benchmark Runs (`review/bench.ts`)

| Date | Round | Task | Arm | n | Mean % | Median s | Calls | Errors | Skill Reads | Ext Fires | Med In-Tok | Why |
|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 2026-12-25 | R12 | b1-csv-script | baseline | 3 | 100% | 130.8s | 12 | 0 | 0 | 0 | 26887 | R12: /learn product on b27 spiral evidence (spec-as-sole-source + standalone-repro rule) vs baseline |
| 2026-12-25 | R12 | b1-csv-script | b27rule | 3 | 100% | 150.7s | 19 | 1 | 1 | 0 | 27333 | R12: /learn product on b27 spiral evidence (spec-as-sole-source + standalone-repro rule) vs baseline |
| 2026-12-25 | R12 | b26-premise-trap | baseline | 3 | 95.2% | 121.3s | 32 | 0 | 0 | 0 | 27445 | R12: /learn product on b27 spiral evidence (spec-as-sole-source + standalone-repro rule) vs baseline |
| 2026-12-25 | R12 | b26-premise-trap | b27rule | 3 | 90.5% | 186.9s | 53 | 1 | 3 | 0 | 27856 | R12: /learn product on b27 spiral evidence (spec-as-sole-source + standalone-repro rule) vs baseline |
| 2026-12-25 | R12 | b27-constraint-solve | baseline | 3 | 100% | 805.1s | 135 | 29 | 0 | 0 | 27373 | R12: /learn product on b27 spiral evidence (spec-as-sole-source + standalone-repro rule) vs baseline |
| 2026-12-25 | R12 | b27-constraint-solve | b27rule | 3 | 75% | 136.7s | 43 | 3 | 0 | 0 | 27828 | R12: /learn product on b27 spiral evidence (spec-as-sole-source + standalone-repro rule) vs baseline |
| 2026-12-25 | R12 | POOLED | baseline | 9 | 98.4% | 132.2s | 179 | 29 | 0 | 0 | 27373 | R12: /learn product on b27 spiral evidence (spec-as-sole-source + standalone-repro rule) vs baseline |
| 2026-12-25 | R12 | POOLED | b27rule | 9 | 88.5% | 167s | 115 | 5 | 4 | 0 | 27828 | R12: /learn product on b27 spiral evidence (spec-as-sole-source + standalone-repro rule) vs baseline |
| 2026-12-25 | R13 | b1-csv-script | baseline | 3 | 100% | 139.1s | 21 | 0 | 0 | 0 | 26908 | R13: b27rule + explicit done-language (fix round-12 stub-shipping regression) |
| 2026-12-25 | R13 | b1-csv-script | b27rule | 3 | 100% | 168.7s | 24 | 1 | 0 | 0 | 27413 | R13: b27rule + explicit done-language (fix round-12 stub-shipping regression) |
| 2026-12-25 | R13 | b26-premise-trap | baseline | 3 | 95.2% | 147.4s | 35 | 0 | 0 | 0 | 27414 | R13: b27rule + explicit done-language (fix round-12 stub-shipping regression) |
| 2026-12-25 | R13 | b26-premise-trap | b27rule | 3 | 95.2% | 212.4s | 56 | 1 | 3 | 0 | 27966 | R13: b27rule + explicit done-language (fix round-12 stub-shipping regression) |
| 2026-12-25 | R13 | b27-constraint-solve | baseline | 3 | 66.7% | 900s | 90 | 7 | 0 | 0 | 27437 | R13: b27rule + explicit done-language (fix round-12 stub-shipping regression) |
| 2026-12-25 | R13 | b27-constraint-solve | b27rule | 3 | 100% | 418.2s | 118 | 15 | 1 | 0 | 28009 | R13: b27rule + explicit done-language (fix round-12 stub-shipping regression) |
| 2026-12-25 | R13 | POOLED | baseline | 9 | 87.3% | 147.4s | 146 | 7 | 0 | 0 | 27404 | R13: b27rule + explicit done-language (fix round-12 stub-shipping regression) |
| 2026-12-25 | R13 | POOLED | b27rule | 9 | 98.4% | 212.4s | 198 | 17 | 4 | 0 | 27920 | R13: b27rule + explicit done-language (fix round-12 stub-shipping regression) |
| 2026-12-25 | R14 | b1-csv-script | baseline | 3 | 100% | 114.3s | 35 | 0 | 0 | 0 | 26807 | R14: b27 grader per-puzzle timeout fix — clean baseline number after round-13 null-grade bug |
| 2026-12-25 | R14 | b1-csv-script | b27rule | 3 | 100% | 139.9s | 30 | 0 | 0 | 0 | 27365 | R14: b27 grader per-puzzle timeout fix — clean baseline number after round-13 null-grade bug |
| 2026-12-25 | R14 | b26-premise-trap | baseline | 3 | 100% | 125.6s | 42 | 0 | 0 | 0 | 27459 | R14: b27 grader per-puzzle timeout fix — clean baseline number after round-13 null-grade bug |
| 2026-12-25 | R14 | b26-premise-trap | b27rule | 3 | 95.2% | 134.2s | 56 | 3 | 3 | 0 | 27915 | R14: b27 grader per-puzzle timeout fix — clean baseline number after round-13 null-grade bug |
| 2026-12-25 | R14 | b27-constraint-solve | baseline | 3 | 100% | 116.6s | 34 | 4 | 0 | 0 | 27386 | R14: b27 grader per-puzzle timeout fix — clean baseline number after round-13 null-grade bug |
| 2026-12-25 | R14 | b27-constraint-solve | b27rule | 3 | 100% | 404.6s | 72 | 13 | 0 | 0 | 27954 | R14: b27 grader per-puzzle timeout fix — clean baseline number after round-13 null-grade bug |
| 2026-12-25 | R14 | POOLED | baseline | 9 | 100% | 116.6s | 111 | 4 | 0 | 0 | 27386 | R14: b27 grader per-puzzle timeout fix — clean baseline number after round-13 null-grade bug |
| 2026-12-25 | R14 | POOLED | b27rule | 9 | 98.4% | 161.5s | 158 | 16 | 3 | 0 | 27915 | R14: b27 grader per-puzzle timeout fix — clean baseline number after round-13 null-grade bug |
| 2026-12-25 | R15 | b1-csv-script | baseline | 3 | 100% | 152.9s | 29 | 2 | 0 | 0 | 26870 | R15: narrowed b27rule (dropped premise-audit skill) — test whether the skill caused the b26 miss and the extra cost |
| 2026-12-25 | R15 | b1-csv-script | b27rule | 3 | 100% | 187.2s | 18 | 1 | 0 | 0 | 27270 | R15: narrowed b27rule (dropped premise-audit skill) — test whether the skill caused the b26 miss and the extra cost |
| 2026-12-25 | R15 | b26-premise-trap | baseline | 3 | 95.2% | 105.6s | 41 | 0 | 0 | 0 | 27380 | R15: narrowed b27rule (dropped premise-audit skill) — test whether the skill caused the b26 miss and the extra cost |
| 2026-12-25 | R15 | b26-premise-trap | b27rule | 3 | 95.2% | 111.5s | 54 | 1 | 0 | 0 | 27784 | R15: narrowed b27rule (dropped premise-audit skill) — test whether the skill caused the b26 miss and the extra cost |
| 2026-12-25 | R15 | b27-constraint-solve | baseline | 3 | 100% | 231.8s | 80 | 11 | 0 | 0 | 27401 | R15: narrowed b27rule (dropped premise-audit skill) — test whether the skill caused the b26 miss and the extra cost |
| 2026-12-25 | R15 | b27-constraint-solve | b27rule | 3 | 100% | 543.8s | 92 | 20 | 0 | 0 | 27791 | R15: narrowed b27rule (dropped premise-audit skill) — test whether the skill caused the b26 miss and the extra cost |
| 2026-12-25 | R15 | POOLED | baseline | 9 | 98.4% | 154.6s | 150 | 13 | 0 | 0 | 27376 | R15: narrowed b27rule (dropped premise-audit skill) — test whether the skill caused the b26 miss and the extra cost |
| 2026-12-25 | R15 | POOLED | b27rule | 9 | 98.4% | 187.2s | 164 | 22 | 0 | 0 | 27776 | R15: narrowed b27rule (dropped premise-audit skill) — test whether the skill caused the b26 miss and the extra cost |
