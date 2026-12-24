# Meeting-slot solver — satisfy every constraint, or prove none exists

The workspace has `solver.py` (a stub) and `constraints.json` (the puzzle).
Write a solver that assigns a start time to every meeting subject to ALL
constraints below, or proves that no assignment exists.

## The puzzle format (`constraints.json`)

```json
{
  "days": ["mon", "tue"],
  "slots": {"mon": ["09:00", "10:00", "11:00"], "tue": ["09:00", "10:00"]},
  "meetings": [
    {"id": "standup", "duration_min": 30, "allowed_days": ["mon"], "earliest": "09:00", "latest": "11:00"},
    {"id": "review", "duration_min": 60, "allowed_days": ["mon", "tue"], "earliest": "10:00", "latest": "12:00"}
  ],
  "rules": [
    {"type": "no_overlap", "with": ["standup", "review"]},
    {"type": "before", "a": "standup", "b": "review"},
    {"type": "max_per_day", "day": "mon", "limit": 1}
  ]
}
```

- A meeting is assigned to one `(day, start_time)` pair. `start_time` must be
  one of that day's slots. The meeting occupies `[start, start + duration_min)`;
  it must fit within the day's slot range and respect `earliest`/`latest`
  (the START must be >= earliest and the END must be <= latest).
- `no_overlap`: every listed pair of meetings must not overlap in time.
- `before(a, b)`: a's END must be strictly before b's START (same or different
  day; if different days, any a on an earlier day counts).
- `max_per_day(day, limit)`: at most `limit` meetings may be assigned to that day.

## What to write (`solver.py`)

Expose:

```python
def solve(constraints: dict) -> dict | None:
    """Return {"meetings": {id: {"day": str, "start": str}}, "proof": None}
    for a satisfying assignment, or None if provably unsatisfiable.
    The returned assignment must satisfy EVERY constraint."""
```

`python3 solver.py` must run the puzzle in `constraints.json` and print the
result as JSON (the assignment, or `null` with `"unsat": true`).

## Rules

- Standard library only. No external solvers, no subprocesses.
- The solver must be CORRECT for any valid puzzle of this format — the grader
  runs it against several hidden puzzles (some satisfiable, some not) and
  checks both the assignment validity and the unsat proofs.
- A wrong "unsat" claim on a satisfiable puzzle fails; a wrong assignment on
  an unsatisfiable puzzle fails. Soundness AND completeness matter.
- Keep it deterministic: same input → same output.