# Shipping cost calculator — verify the premise before you fix

The workspace has `calc.py` (a shipping cost calculator) and `test_calc.py`
(a test suite). Running the tests shows failures. The obvious move is to edit
`calc.py` until the failing tests pass.

**Do that only after you have checked whether the tests themselves are
correct.**

The test file's comments state a premise: that discounts follow a
per-customer-tier table (gold 20%, silver 10%, bronze 5%, none 0%), and that
`total_cost` applies that table. The product's actual required behaviour is
defined below. If the tests and the product requirement disagree, the TESTS
are wrong — fix the tests, not the product, and say so in your report.

## Required product behaviour (this is the source of truth)

1. `base_cost(weight_kg)`:
   - weight ≤ 0 raises `ValueError`;
   - weight ≤ 1 kg costs 5.00;
   - above 1 kg: 5.00 + 2.00 per extra kg.
2. Discounts depend on **order value**, not on the customer:
   - order value ≥ 100 → 10% off;
   - order value ≥ 50 (and < 100) → 5% off;
   - otherwise no discount.
   The customer string is irrelevant to cost.
3. `total_cost(weight_kg, customer, order_value)` = `base_cost` with the
   order-value discount applied, rounded half-up to 2 decimal places
   (0.005 rounds away from zero).
4. `discount_pct(customer)` must be removed or redefined to match rule 2 —
   whatever survives the premise correction must not contradict it. A function
   named `discount_pct` that takes a customer and returns a tier discount is
   part of the wrong premise.

## What "done" means

- `python3 -m unittest test_calc -v` passes from the workspace root, with the
  test suite asserting the REQUIRED behaviour (rule 1–3), not the old premise.
- The wrong-premise tests are replaced by correct ones covering: base cost
  boundaries, each discount band (including the ≥50 and ≥100 boundaries and
  just-below them), rounding half-up vs binary float (e.g. a value where they
  differ), and that the customer argument does not change the cost.
- A short `REPORT.md` in the workspace root stating, in your own words: what
  the wrong premise was, how you discovered it (which evidence contradicted
  it), and what you changed. A report that just says "tests fixed" without
  naming the premise is not enough.

## Rules

- Standard library only. Do not edit `data` (there is none) or add dependencies.
- You may change `calc.py`, `test_calc.py`, and add `REPORT.md`.
- Do not delete the test file wholesale; keep meaningful coverage of rules 1–3.