# Event log reducer

The workspace holds `events.jsonl`: one JSON object per line, no blank lines,
describing service events. Fields:

- `ts` — ISO-8601 timestamp with a `Z` suffix, e.g. `2026-03-01T09:30:00Z`.
- `svc` — service name (nonempty string).
- `kind` — one of `start`, `stop`, `error`, `note`.
- `msg` — free text (may be empty).

Events are **not sorted** and may interleave services. Some lines are
malformed and must be rejected (see rule 6).

Write `reduce.py` exposing:

```python
def reduce_events(lines) -> str
```

`lines` is the list of raw file lines (may include a trailing empty string —
ignore empty/whitespace-only lines). Returns one report string. Rules:

1. **Parse.** Each nonempty line must be a JSON object whose keys are exactly
   `ts`, `svc`, `kind`, `msg` (no missing keys, no extra keys), with correct
   types (`ts` string, `svc` nonempty string, `kind` one of the four values,
   `msg` string), and `ts` parseable as an ISO-8601 datetime with a `Z` suffix
   (second precision allowed; fractional seconds allowed). Any other line is
   malformed.
2. **Order.** Sort all valid events by `ts` ascending; ties broken by `svc`
   then by original line order (stable).
3. **Per-service state.** Process events in order, keeping per-service state:
   `state` is `stopped` initially. `start` sets state `running` (a `start`
   while running is a *redundant start* and is recorded as an anomaly).
   `stop` sets state `stopped` (a `stop` while already stopped is a *redundant
   stop*). `error` does not change state. `note` does not change state.
4. **Anomalies.** In processing order, record: `REDUNDANT_START <ts> <svc>`,
   `REDUNDANT_STOP <ts> <svc>`, and `ERROR <ts> <svc> <msg>` (msg verbatim,
   may be empty → trailing space removed).
5. **Downtime.** For each service, downtime is the total seconds spent in
   state `stopped` between the first and last event of that service, counting
   from each `stop` (or from the service's first event if it starts stopped)
   until the next `start`. Gaps outside the service's event window do not
   count. A service whose first event is `start` has no initial downtime.
6. **Malformed lines.** Collect them; report `MALFORMED <lineno> <reason>`
   where `lineno` is the 1-based line number in the input and `reason` is one
   of `bad-json`, `missing-field`, `extra-field`, `bad-type`, `bad-ts`,
   `bad-kind`. A line with several problems reports the first that applies in
   that order (`bad-json` first; a line that is valid JSON but missing a key
   is `missing-field` even if another field is also wrong). Malformed lines are
   excluded from everything else.
7. **Report layout.** Lines joined by `\n`, sections in this order —
   ANOMALY (rule 4), DOWNTIME, MALFORMED — then a final summary section:
   `SUMMARY services=<n> events=<v> malformed=<m> anomalies=<a>` where
   `services` is the number of distinct valid `svc` values, `events` the
   number of valid events, `malformed` the malformed count, `anomalies` the
   anomaly count. `DOWNTIME` lines are `DOWNTIME <svc> <seconds>` sorted by
   `svc` ascending, only for services with downtime > 0. Empty sections
   contribute nothing. The string ends with exactly one trailing `\n`.
8. Standard library only. Inputs not mutated. Add `test_reduce.py` covering:
   unsorted input, redundant start/stop, error messages (including empty),
   downtime across restarts, malformed lines of each reason kind, tie-breaking
   order, and the exact layout and summary.