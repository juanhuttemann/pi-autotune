---
name: simplest-sufficient
description: Use when implementing an algorithm or solver where a correct answer must be produced within a time budget — choose the simplest complete algorithm first, validate cheaply, and only escalate to heavier machinery (propagation, caching, fuzz harnesses) if the simple approach is actually wrong or too slow.
---

# Simplest sufficient algorithm

The failure mode this prevents: writing the most sophisticated algorithm you
can think of (full constraint propagation, memoised search, a self-built fuzz
harness), then burning the whole run debugging and differentially testing it,
when a 30-line backtracking solution would have been correct AND faster to
deliver.

## Procedure

1. **Identify the actual requirement.** Is the goal "correct on the given
   inputs" or "correct on ALL inputs of this format"? If the grader only runs
   a few fixed inputs, the simplest correct algorithm wins. If it runs hidden
   cases including adversarial ones, you need completeness/soundness — but
   completeness usually means "exhaustive search with pruning", NOT "advanced
   propagation".
2. **Pick the smallest complete algorithm.** For constraint/scheduling
   puzzles: backtracking over candidate assignments with constraint checking
   is complete and usually enough. Reach for AC-3/propagation only when the
   search space is provably too large for backtracking (state why).
3. **Validate cheaply FIRST.** Run the algorithm on the given input and on 2-3
   hand-built edge cases (one satisfiable, one unsatisfiable, one boundary).
   Do NOT build a fuzz harness or differential-test against a second
   implementation before the simple version is confirmed correct on the
   given input. A fuzz harness is a last resort for proving completeness, not
   a first step.
4. **Only escalate on evidence.** If the simple version fails a case or is
   too slow, THEN add the heavier machinery — and say which case forced it.
5. **Budget your tool calls.** Every edit+run cycle is a tool call. Prefer
   writing the complete solution in one pass and testing once, over
   incremental edit-run-edit loops. If you find yourself on call ~20 still
   editing, stop and re-read the requirement — you are likely over-building.

## Anti-patterns (observed in real runs — avoid all of these)

- Writing a second brute-force implementation to differentially test the
  first (doubles the code, doubles the bug surface).
- Full AC-3 / constraint-propagation for a puzzle with <10 variables.
- **The timeout spiral (the worst one):** writing an exponential test
  (e.g. a fuzz harness over random puzzles, or a differential test against an
  `itertools.product` brute force), wrapping it in `timeout 300`, watching it
  eat 5 minutes of CPU at 100% while you sit idle, then escalating to
  `timeout 600`. This burns the ENTIRE run budget on one tool call. If your
  test needs >30s, it is testing the wrong thing — shrink it to hand-picked
  cases that run in <5s.
- A fuzz harness that generates random puzzles and prints MISMATCH lines —
  these count as tool errors and eat the run's time budget.
- Incremental edit-run cycles that re-run the full suite after every line.

## The one-question check before any test

Before you write ANY test, ask: "does this test take more than a few seconds?"
If yes, you are about to build a fuzz harness or an exponential brute force —
STOP. Replace it with 2-3 hand-built cases (one that must pass, one that must
fail for the stated reason, one boundary). A correct algorithm does not need
5000 random trials to be trusted; it needs the few cases that discriminate
right from wrong.
