---
name: simplest-sufficient
description: Use when implementing an algorithm or solver under a time budget — pick the smallest complete algorithm and validate with a few hand-picked cases, not a fuzz harness.
---

# Simplest sufficient algorithm

Default procedure for any algorithm/solver task:

1. Write the smallest COMPLETE algorithm first (for constraint/scheduling
   puzzles: backtracking with constraint checking — not AC-3 propagation).
2. Validate with 2-3 hand-picked cases: one that must pass, one that must fail
   for the stated reason, one boundary. Each must run in under a few seconds.
3. Ship it. Only add heavier machinery if a specific case proves the simple
   version wrong or too slow, and name that case.

Do not write a second brute-force implementation to test against. Do not build
a random-puzzle fuzz harness. If a test would take more than a few seconds, it
is testing the wrong thing — replace it with hand-picked cases.
