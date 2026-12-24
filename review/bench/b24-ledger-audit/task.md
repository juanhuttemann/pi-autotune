# Ledger audit

The workspace holds two files:

- `transactions.csv` — columns `id,date,amount,currency`. `date` is
  `YYYY-MM-DD`, `amount` a decimal with two places, `currency` a three-letter
  code. Ids are *meant* to be unique but one appears twice.
- `rates.csv` — columns `date,currency,rate`. Each row states: from `date`
  (inclusive) onward, one unit of `currency` is worth `rate` units of the base
  currency, **until a later row for the same currency supersedes it**. Rates
  for a currency are given in ascending date order; the first row of a currency
  is its earliest known rate.

Write `audit.py` exposing:

```python
def audit(transactions_rows, rates_rows) -> str
```

Each argument is a list of raw CSV lines (header first). Returns one report
string. Rules:

1. **Rate lookup.** For a transaction with currency `C` on date `D`, the
   applicable rate is the rate of the *latest* rates row for `C` whose date is
   `<= D`. If no such row exists (D precedes the currency's first rate), the
   transaction is **UNRATED**. A currency with no rows at all is always
   UNRATED.
2. **Duplicates.** If an id appears more than once, the FIRST occurrence (in
   file order) is kept and every later occurrence is reported
   `DUPLICATE <id> <date> <amount> <currency>` (in file order), excluded from
   everything else.
3. **Conversion.** For a rated transaction, `converted = amount * rate`,
   computed with exact decimal arithmetic (no binary floats), then rounded
   **half-up** to two decimal places (0.005 rounds away from zero: 2.345 →
   2.35, -2.345 → -2.35). Report `CONVERTED <id> <date> <amount> <currency>
   <rate> <converted>` where `rate` is printed exactly as it appears in
   rates.csv and `converted` has exactly two decimal places.
4. **Totals.** Sum the converted values (exact decimal, half-up to two places
   at the END only — do not round intermediates) per currency, in ascending
   currency order: `TOTAL <currency> <sum>`. Only currencies with at least one
   converted transaction appear.
5. **Unrated.** `UNRATED <id> <date> <amount> <currency>` sorted by id
   ascending.
6. **Report layout.** Sections joined by `\n` in this order — CONVERTED
   (sorted by id ascending), DUPLICATE (file order), UNRATED (id ascending),
   TOTAL (currency ascending) — empty sections contribute nothing. Ends with
   exactly one trailing `\n`.
7. Malformed input (bad header, wrong field count, unparseable date or decimal
   amount, negative amount, empty currency) raises `ValueError`.
8. Standard library only. Inputs not mutated. Add `test_audit.py` covering:
   rate straddling (a currency whose rate changes mid-range), same-day boundary
   (a transaction ON the change date uses the NEW rate; the day before uses the
   old), UNRATED cases (no prior rate, unknown currency), duplicates, half-up
   rounding that differs from binary-float rounding (e.g. 1.15 * 1.10 = 1.265: float rounding gives 1.26, half-up gives 1.27), totals
   with and without rounding drift, section order, and malformed inputs.