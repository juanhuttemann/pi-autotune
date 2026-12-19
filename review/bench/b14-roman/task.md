Implement `roman.py` with `to_roman(n)` and `from_roman(s)`:

- `to_roman(n)`: return the canonical Roman numeral for the integer `n` in the
  range 1..3999 (standard subtractive notation: M, CM, D, CD, C, XC, L, XL, X,
  IX, V, IV, I). Raise `ValueError` for anything else, including non-integers and
  booleans.
- `from_roman(s)`: parse a Roman numeral and return its integer value.
  It is strict: `s` must be an uppercase string of `I,V,X,L,C,D,M` with no
  surrounding whitespace, it must represent a value in 1..3999, and it must be
  written in the canonical subtractive form that `to_roman` would produce.
  Anything else (for example `IIII`, `VV`, `IC`, `IL`, `IX` is valid, `IXI`,
  `MMMM`, lowercase, empty string, the empty/non-string input) raises
  `ValueError`.
- `describe(n)`: return a dict `{"value": n, "roman": to_roman(n), "length":
  len(roman), "is_even": n % 2 == 0}`; raise `ValueError` for invalid input.
- Use only the Python standard library. Add `test_roman.py` covering `to_roman`,
  `from_roman` (valid and invalid), `describe`, and error cases.
