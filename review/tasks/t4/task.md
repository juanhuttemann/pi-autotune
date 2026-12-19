Add and export a `median(values)` function in `src/stats.js` with this contract:
- returns `null` for an empty array
- does not mutate the input array
- returns the numeric median (average of the two middle values for even length)
- throws `TypeError` if an entry is not a finite number
Add tests covering empty, odd, even, unsorted, non-mutating, and invalid input cases,
then run the full test suite and report the result.
