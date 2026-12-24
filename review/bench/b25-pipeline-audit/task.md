# Pipeline audit

The workspace contains a small data pipeline that is **supposed to** produce a
correct report, but it has bugs. Your job is to find and fix every bug so the
pipeline produces the correct `report.txt`, and to prove the fixes with tests.

## Layout (do not change the data)

- `data/sales.csv` — columns `date,region,currency,amount`. Input rows.
- `data/rates.csv` — columns `date,currency,rate`. Exchange rates: from `date`
  (inclusive) onward, one unit of `currency` is worth `rate` units of USD,
  until a later row for the same currency supersedes it.
- `pipeline/extract.py`, `pipeline/transform.py`, `pipeline/load.py` — the
  three stages.
- `run.py` — runs the pipeline and writes `report.txt`.

The data files are correct and **must not be edited**. The bugs are in the
pipeline code. There is more than one bug, and they are independent: fixing
one does not reveal or fix another.

## Correct behaviour

Running `python3 run.py` must produce `report.txt` with:

1. **Extract.** Every row of `data/sales.csv` is kept, including rows whose
   `region` is empty. (An empty region is a real region value, not garbage.)
2. **Transform.** Each amount is converted to USD using the rate in
   `data/rates.csv` that applies to its currency on its date: the rate of the
   *latest* rates row for that currency whose date is `<=` the row's date. A
   row whose date precedes its currency's first rate, or whose currency has no
   rate, is **unrated**: its amount is converted at rate 1 (treated as USD) and
   is counted separately (see report). Conversion uses exact decimal
   arithmetic rounded **half-up** to two places (0.005 rounds away from zero).
3. **Load.** `report.txt` contains one line per region, sorted by region
   name: `<region> <total>`, where `<total>` is the sum of that region's
   converted amounts, rounded half-up to two places **once at the end** (do
   not round per row). Then a final line `TOTAL <grand>` with the grand total
   (sum of all converted amounts, rounded half-up once). Regions with an empty
   name are reported as `` (empty) — the line is `<space><total>`, i.e. the
   region field is empty. The `UNRATED` line comes LAST, after `TOTAL`:
   `UNRATED <n>` where `<n>` is the count of unrated rows (omit the line if
   zero). The file ends with exactly one trailing newline.

## Tests

Add `test_pipeline.py` (standard library `unittest`) that:

- builds tiny fixtures in a temp directory (never edits `data/`),
- covers each stage's correct behaviour and at least one regression per bug
  class (empty region kept; currency actually converted with the right
  rate incl. the straddle/boundary and an unrated row; half-up rounding that
  differs from binary-float rounding; totals rounded once at the end),
- runs `run.py` in a temp copy and asserts the exact `report.txt` content,
- passes with `python3 -m unittest test_pipeline -v` from the workspace root.

## Rules

- Standard library only. Do not add dependencies.
- Do not edit `data/sales.csv` or `data/rates.csv`.
- Do not restructure the three-stage design; fix the bugs in place.
- Keep `run.py` working as the entry point.