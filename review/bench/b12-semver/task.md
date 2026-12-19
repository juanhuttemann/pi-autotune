Implement `semver.py` with SemVer 2.0 parsing and precedence:

- Export `SemVerError` (subclass of `ValueError`) and `parse_version(text)`.
- A version string is exactly `MAJOR.MINOR.PATCH` plus optional `-PRERELEASE` and optional
  `+BUILD` (build may follow prerelease). No leading `v`, no surrounding whitespace.
- `MAJOR`, `MINOR`, `PATCH` are non-negative decimal integers with no leading zeros unless
  the value is exactly `0`.
- `PRERELEASE` is one or more dot-separated non-empty identifiers matching `[0-9A-Za-z-]+`.
  An identifier containing only digits is numeric and must have no leading zeros unless it
  is exactly `0`. `BUILD` is one or more dot-separated non-empty `[0-9A-Za-z-]+` identifiers;
  leading zeros are allowed in build identifiers.
- `parse_version` returns `{"major": int, "minor": int, "patch": int, "prerelease": list,
  "build": list}`. Numeric prerelease identifiers are returned as `int`; other prerelease
  identifiers and all build identifiers are returned as strings. An absent prerelease/build
  is `[]`.
- Invalid input raises `SemVerError`.
- Export `compare_versions(a, b)` accepting two version strings and returning `-1`, `0`, or `1`.
  Precedence: numeric major/minor/patch; a version without prerelease has higher precedence
  than one with it; prerelease identifiers compare left-to-right: numeric identifiers compare
  numerically, alphanumeric identifiers compare lexically by ASCII code, numeric < alphanumeric,
  and if all compared identifiers are equal a shorter prerelease has lower precedence.
  Build metadata is ignored in comparison.
- Export `sort_versions(versions)` returning a new ascending-sorted list of version strings
  without mutating the input list; invalid versions raise `SemVerError`.
- Use only the Python standard library. Add `test_semver.py` covering parse/compare/sort edge cases.
