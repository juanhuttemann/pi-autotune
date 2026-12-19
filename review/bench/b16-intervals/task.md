Implement `intervals.py` for half-open numeric intervals `[start, end)`:

Exports:

- `IntervalError(ValueError)`.
- `normalize(intervals)`: validate and merge overlapping or touching intervals, returning a
  new sorted list of `(start, end)` tuples. Input is an iterable of two-item tuples/lists
  of finite ints or floats; each must satisfy `start < end` (otherwise raise
  `IntervalError`). Booleans and non-finite numbers (`nan`, `inf`) are invalid. Do not
  mutate the input; return new tuples. `[(3, 5), (1, 2), (2, 3)]` -> `[(1, 5)]`.
- `contains(intervals, point)`: True if any interval satisfies `start <= point < end`
  (`end` is exclusive), False otherwise. Invalid intervals raise `IntervalError`.
- `intersect(a, b)`: the overlap of two interval lists as a normalized list (may be `[]`).
- `subtract(a, b)`: intervals in `a` with the coverage of `b` removed, as a normalized
  list (may be `[]`). Works on unsorted/overlapping inputs for both arguments.
- `total_length(intervals)`: the measure of the union (a float or int; `0` for empty).
- `gaps(intervals, lo, hi)`: uncovered parts of `[lo, hi)` as a normalized list; `lo < hi`
  required, invalid inputs raise `IntervalError`. Intervals outside `[lo, hi)` are
  clipped, not an error.

Standard library only. Add `test_intervals.py` covering merging/touching, boundaries
(inclusive start, exclusive end), invalid inputs, intersect/subtract/gaps/total_length and
non-mutation.
