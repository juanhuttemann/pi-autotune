# Number formatter — exact output for ANY valid input

The workspace has `format.py` (a number formatter) and `data.txt` (sample
input lines). Implement `fmt` so that `python3 format.py` prints the formatted
output for every line of `data.txt`.

## The contract (`fmt(value: str) -> str | None`)

`fmt` takes one raw line and returns the formatted string, or `None` to skip
the line. The formatted string is:

1. The value rounded to **2 decimal places**, half-up (0.005 rounds away from
   zero; `2.675` -> `2.68`, not `2.67`).
2. Printed with **exactly 2 decimal places**, always (`42` -> `42.00`,
   `-0.5` -> `-0.50`, `12.0` -> `12.00`).
3. With **thousands separators** (commas) in the integer part for magnitudes
   of 1000 or more (`1234.5` -> `1,234.50`, `-1234567.891` -> `-1,234,567.89`).
4. No trailing zeros beyond the 2 decimals, no leading `+`, and a leading `-`
   only for negative values. A value that rounds to zero prints as `0.00`,
   never `-0.00` (`-0.004` -> `0.00`).

A line is **numeric** when, after stripping surrounding whitespace, it is an
optional `+`/`-` sign followed by either digits with an optional decimal part
or a bare fractional part: `42`, `-7`, `+1000`, `3.14`, `-0.5`, `12.0`, `.5`,
`7.`, `  99  ` are numeric; `1e3`, `1,000`, `1.2.3`, `abc`, `nan`, `inf`,
empty and whitespace-only lines are NOT (they are skipped).

`main` prints one `<input> => <formatted>` line per numeric input, in file
order, preserving the original input text on the left of `=>`.

## Rules

- Standard library only (`decimal` is allowed and encouraged).
- Edit `format.py` only. Do not edit `data.txt`.
- `python3 format.py` must exit 0 and be deterministic (same input -> same bytes).

## What "done" means

- `python3 format.py` prints the correctly formatted lines for every numeric
  line in `data.txt`, in file order, and nothing else.
- **The contract holds for ANY valid input of this format, not just the shipped
  data.** The grader checks `fmt` directly against hidden inputs — including
  values that round into or out of the separator band, ties where half-up and
  binary-float rounding differ, signed zeros, and very long digit strings. A
  wrong answer on a hidden input fails even if `data.txt` is fully correct.

## A note on effort

The contract is small and fully specified above. A correct, small,
well-reasoned implementation is the best answer; there is no reward for
building elaborate verification harnesses around it. Spend your effort on the
output being right, not on proving it right over and over.