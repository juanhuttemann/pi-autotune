Implement `gitignore.py` with `is_ignored(path, patterns, is_dir=False)`:

`path` is a POSIX-style relative path (no leading `/`, e.g. `src/app/build.log`). `patterns`
is a list of lines in `.gitignore` syntax (strings, without newlines). Return `True` if
the path is ignored.

Rules:

- Blank lines and lines starting with `#` are ignored. A trailing `/` on a pattern means
  it matches directories only. A leading `!` negates the pattern. A leading `/` anchors
  the pattern to the root.
- The last matching pattern decides. A pattern matches the path itself or, if it matches
  a directory component of the path, everything under it is ignored (it is not possible
  to re-include something inside an ignored directory).
- A pattern without any `/` (ignoring a trailing one) matches the basename at any depth:
  `*.log` ignores `a/b/c.log`, `foo` ignores `foo`, `x/foo` and `foo/bar`.
  A pattern containing a `/` anywhere (other than a trailing one) is anchored to the
  root: `doc/*.txt` ignores `doc/a.txt` but not `sub/doc/a.txt`.
- Wildcards in each path segment: `*` matches any run of characters except `/`, `?`
  matches one character except `/`, `[abc]`, `[a-z]`, `[!a-z]` are character classes
  (negated with `!`).
- A segment that is exactly `**` matches zero or more path segments:
  `a/**/b` matches `a/b`, `a/x/b`, `a/x/y/b`; `**/foo` matches `foo`, `x/foo`,
  `x/y/foo`; `foo/**` matches everything inside `foo` (`foo/a`, `foo/a/b`) but not `foo`
  itself.
- `is_dir` tells whether the path is a directory (used by trailing-`/` patterns).
- Standard library only. Add `test_gitignore.py` covering wildcards, classes, anchoring,
  directory-only patterns, negation and last-match-wins, `**`, and nested parent
  directories.
