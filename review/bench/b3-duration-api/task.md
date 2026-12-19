Add and export a `parseDuration(text)` function in `src/durations.js` with this contract:
- accepts a string consisting of one or more `<integer><unit>` tokens, units `h`, `m`, `s`
  (no spaces, units in any order, no duplicate units)
- returns the total number of seconds as an integer
- returns `0` for an empty string or whitespace-only string
- throws `TypeError` for a non-string input
- throws `RangeError` for negative numbers, zero-valued tokens (e.g. `0s`), unknown units,
  duplicate units, or any text not fully composed of valid tokens
- does not mutate anything and must be exact (no floats in the result)
Add tests covering empty/whitespace, each unit, multiple units, invalid inputs, and the
TypeError/RangeError cases. Run the full suite and report pass/fail counts.
