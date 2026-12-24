# Roster reconciliation

The workspace holds three files describing the same team:

- `people.csv` — columns `id,name,role,office`. `id` is unique. `role` is one of
  `engineer`, `designer`, `manager`.
- `positions.csv` — columns `position_id,title,role,office`. Every position must
  be filled by exactly one person; every person fills at most one position.
- `attendance.csv` — columns `id,date,status`, where `date` is `YYYY-MM-DD` and
  `status` is one of `present`, `absent`, `leave`. A person may have several rows.

Write `reconcile.py` exposing:

```python
def reconcile(people_rows, positions_rows, attendance_rows) -> str
```

Each argument is a list of raw CSV lines (header first, as read from the files
above; no trailing empty line). The function returns one report string. Rules:

1. **Matching.** A person matches a position when `role` and `office` are equal
   after stripping surrounding whitespace from every field and casefolding both.
   An `id` in `attendance.csv` that appears in neither `people.csv` nor
   `positions.csv` is an *orphan*.
2. **Unmatched people** (no position with equal role+office) are reported sorted
   by `id` ascending, one line each: `UNMATCHED <id> <name> <role> <office>`.
3. **Unfilled positions** (no person assigned to them) are reported sorted
   by `position_id` ascending: `UNFILLED <position_id> <title> <role> <office>`.
4. **Assignment order.** Within one role+office group, people are assigned to
   positions in ascending `id` order paired with positions in ascending
   `position_id` order; when the group has more people than positions, the
   extra people (highest ids) are unmatched; when it has more positions than
   people, the leftover positions are unfilled. A person never matches a
   position outside their own group.
5. **Over-assignment**: when a role+office group has exactly one position and
   two or more people, nothing is assigned from it: the position is reported as
   `AMBIGUOUS <position_id> <title> <id1> <id2> ...` (ids sorted ascending) and
   all its people count as unmatched. A group with several positions uses rule 4
   instead (no ambiguity).
6. **Assignments**: every assigned pair is reported as
   `ASSIGNED <id> <position_id>` sorted by `id` ascending.
7. **Attendance.** For every person id present in `people.csv`, compute over
   their attendance rows: `present` count `P`, `absent` count `A`, `leave` count
   `L`. A row whose `date` is not a valid `YYYY-MM-DD` calendar date, or whose
   `status` is not one of the three values, makes the whole file invalid
   (raise `ValueError`). People with no attendance rows count as `P=A=L=0`.
   Report one line per person id in `people.csv`, sorted by id ascending:
   `ATT <id> <P> <A> <L> <rate>` where `rate` is the percentage
   `round(100*P/(P+A+L))` when `P+A+L > 0`, else `0` — printed as an integer.
8. **Orphans** (attendance ids unknown to both files), sorted ascending, one
   line each: `ORPHAN <id>`.
9. The report is the section lines joined by `\n` in this order — ASSIGNED,
   UNMATCHED, UNFILLED, AMBIGUOUS, ATT, ORPHAN — with an empty section
   contributing nothing (no blank lines). The string ends with exactly one
   trailing `\n`.
10. Standard library only. Inputs are not mutated. Add `test_reconcile.py`
   covering: clean matching, unmatched/unfilled, ambiguous over-assignment,
   whitespace/case differences, orphan ids, invalid dates and statuses, empty
   attendance, and the exact section order and trailing newline.