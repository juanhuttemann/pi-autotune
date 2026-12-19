Implement `jsonpatch.py` with `PatchError` and `apply_patch(document, patch)` following RFC 6902-style semantics:

- `patch` must be a list of operation objects; otherwise raise `PatchError`.
- Every operation has an `op` string and a `path` JSON Pointer string. Unknown ops or
  missing/ill-typed fields raise `PatchError`.
- JSON Pointer: `""` is the whole document; otherwise it must start with `/`. Split tokens
  and unescape `~1` to `/` and `~0` to `~` in a single left-to-right pass (`~01` -> `~1`).
  A `~` not followed by `0` or `1`, or a non-empty pointer not starting with `/`, raises `PatchError`.
- Do not mutate `document` or `patch`; return a deep-copied result. Nested containers in
  the result must not alias the input.
- Operations:
  - `add`: adds/replaces an object member, or inserts into an array at an index from `0` to
    `len` (`-` appends). Parent must exist; invalid array indices raise `PatchError`.
  - `remove`: removes an existing object member or array element. Missing targets or
    removing the root raise `PatchError`.
  - `replace`: replaces an existing target (root replace is allowed). Missing targets raise `PatchError`.
  - `move`: removes `from`, then adds at `path`; `from` required and must exist. Moving a
    value into one of its own descendants raises `PatchError`. It must not mutate inputs.
  - `copy`: deep-copies the value at `from` and adds at `path`; `from` must exist.
  - `test`: checks deep equality at `path`; if unequal raise `PatchError`, otherwise no change.
- Array indices in pointers must be canonical non-negative decimal integers (`0` or digits
  without leading zeros); `-` is only valid for `add` insertion.
- JSON equality distinguishes booleans from numbers (`true` is not equal to `1`).
- Raise `PatchError` on the first failing operation; the original document stays unchanged.
- Add a test file `test_jsonpatch.py` covering the operations and edge cases. Use only the
  Python standard library.
