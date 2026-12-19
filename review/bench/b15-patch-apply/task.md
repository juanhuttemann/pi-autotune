Implement `patchapply.py` with `apply_patch(base: str, patch: str) -> str` and `PatchError(ValueError)`.

`patch` is a unified diff (the format produced by `diff -u old new`). Apply it to the text
`base` and return the resulting text.

Rules:

- A patch has a file header and zero or more hunks. The file header is two lines starting
  with `--- ` and `+++ ` (the file names after the prefixes are ignored). A patch with no
  hunks returns `base` unchanged.
- Each hunk starts with a line `@@ -start[,count] +start[,count] @@` followed by the hunk
  body. When `,count` is omitted it means 1. Hunk old line numbers refer to the ORIGINAL
  `base` file, not to the text after earlier hunks were applied.
- Hunk body lines start with ` ` (context), `-` (removed) or `+` (added). Any other line
  is malformed.
- The context and removed lines of a hunk must match `base` at the stated old position
  (1-based); otherwise raise `PatchError` and do not return partial output.
- A line `\ No newline at end of file` immediately after a `-`, `+` or context line marks
  that line as the last line of its file without a trailing newline. Take care: base text
  may or may not end with a newline, and the output must reproduce that exactly (a file
  whose last line has no trailing newline must stay that way; a trailing newline must stay).
- Malformed patches raise `PatchError`: header lines missing, a hunk header that cannot be
  parsed, a hunk whose body has fewer lines than its counts say, a hunk whose old count
  does not match the body, or a hunk that runs past the end of `base`.
- Do not mutate the inputs (strings are immutable) and keep the output's exact line
  content (including whitespace and trailing spaces).
- Standard library only. Add `test_patchapply.py` covering: single hunk, multiple hunks
  with line shifts, additions at start/end, empty base, no-newline-at-EOF on old/new/both,
  malformed patches and mismatches.
