---
name: premise-audit
description: Decide whether failing tests mean broken code or wrong tests, then fix the correct side. Use when a task reports failing tests and asks for a fix, or when a stated requirement contradicts test comments, docstrings, or existing expectations. Covers failure classification, whole-spec audit, empirical verification of numeric claims, the corrected test-suite coverage contract, and the correction report.
---

# Premise audit — fix the code, the tests, or both

A task may present failing tests whose comments encode a premise that the
controlling requirement contradicts. The deliverable is usually: the correct
side fixed, a test suite asserting the REQUIRED behaviour, and a report naming
the premise correction. Apply these rules in order.

## 0. Rank the sources

1. The task's stated requirement — the only source of truth.
2. Observed behaviour of the code (run it).
3. Comments, docstrings, test names, old expectations — claims, not evidence.

Never let (3) override (1)+(2). A comment asserting a rule is a hypothesis to
test, not a rule to implement or to keep.

## 1. Classify every failure before editing anything

Run the suite first. For each failing test:
- Take the exact input and the asserted value from the test.
- Run the implementation on that input and read the OBSERVED value.
- Compare observed against the value the requirement demands:
  - observed == required -> the test asserts a wrong premise; the TEST is
    wrong. Fix the test, not the product.
  - observed != required -> a real product bug. Fix the product.
- Record the concrete (observed, required) pair per failure; you will need it
  as evidence in the report.

Do not edit the implementation until every failure is classified this way.

## 2. Audit the whole spec, not just the red tests

Failing tests reveal premise errors; they do not reveal rules nobody tests.
Go through EVERY numbered/required behaviour and check the implementation
against it, including rules with no failing test — silent rules are where
hidden product bugs live (rounding mode, precision, an invariant, a default).
Also inspect every symbol whose NAME or SIGNATURE encodes the old premise (a
function named after the wrong concept); whatever survives the correction must
be consistent with the corrected rule — remove it or redefine it, and make
callers agree.

## 3. Verify numeric and semantic claims by running them

Before asserting an expected value that depends on language-level semantics
(binary float representation, rounding mode, precision), run both the naive
behaviour and the spec-mandated behaviour on candidate inputs and keep the
inputs where they diverge as regression cases. Do not take facts like
"round() rounds half-to-even" from memory — probe them in the actual runtime.
Same for any "these must be equal / must differ" claim you plan to assert.

## 4. Corrected test-suite contract

The rewritten suite must assert the REQUIRED behaviour (not the old premise)
and cover:
- every rule's boundaries: for each threshold, the value at the threshold and
  a value just below/above it; both sides of every conditional;
- every error/validation branch (zero, negative, empty, ...);
- a regression assertion on each OLD failing input, expecting the CORRECTED
  behaviour — the exact input the wrong premise got wrong must now pin the
  right answer;
- every "argument X must not matter" claim: vary X over several values with
  everything else fixed and assert identical results;
- at least one case where a naive implementation diverges from the spec (the
  divergences found in step 3), so the fix is pinned;
- retained, not deleted: keep the old tests that were correct; rewrite the
  file rather than wholesale-replacing coverage.

## 5. When your own rewritten test fails after the fix

Re-derive the expected value by hand from the requirement BEFORE touching the
implementation. If the implementation's output matches the requirement, the
fixture or expectation is wrong — fix the test. Only when both disagree with
the requirement is there a product bug. Never "fix" the implementation to
make a freshly written expectation pass without this check.

## 6. Report contract

The report must state, in your own words:
- the wrong premise: what was believed, and where it was encoded;
- the discovery evidence: the specific (observed, required) value pairs from
  step 1 — "tests failed" or "tests fixed" alone does not satisfy the
  contract;
- what changed on each side (product vs tests) and why;
- any additional product-side bug found by the step-2 audit.

## Done check

Run the suite exactly as the task specifies (e.g. from the workspace root).
Passing is necessary but not sufficient: confirm the assertions encode the
REQUIRED behaviour, not the old premise. A green suite that still asserts the
wrong premise is not done.
